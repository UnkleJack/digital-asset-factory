// Every review note goes through the AI before the action it belongs to happens (owner, 2026-11-09).
// submitWithReason() checks the note now when it can. When the AI can't be reached, the note and its action
// wait in reason_queue, nothing happens to the item, and processReasonQueue() (every 60 seconds) checks
// them once the AI is back: a passing note's action is carried out, a refused one is shown with the reason.
import type { AppContext } from '../../app/context.ts';
import { json } from '../../db/sqlite.ts';
import { newId } from '../../core/ids.ts';
import { validation, conflict, notFound, errorMessage } from '../../core/errors.ts';
import { audit } from '../../logging/logger.ts';
import { quickCheckMode } from '../generation/service.ts';
import { addReviewNote, addLesson, updateLesson, maybeDigest } from '../generation/notes.ts';
import { decide, type Decision } from './service.ts';
import { checkReason, type ReasonKind, type BoxHint, type QaFailure } from './reasonCheck.ts';
import { discardBoxes, whereOnPage } from './reviewBoxes.ts';
import { reworkRegenerate, variationForReview, type VariationRequest } from './workbench.ts';
import { decideRecommendation, getRecommendation } from '../analytics/service.ts';

/** How often the queue is looked at. A note itself waits longer each time it can't be checked (nextTryAt). */
export const RETRY_SECONDS = 60;

/**
 * Tries before a waiting note stops trying by itself (owner's trace, 2026-12-08: two notes had been tried 64 and
 * 23 times a minute apart, each try costing NVIDIA calls, which likely got NVIDIA rate-limited). The wait doubles
 * after each try, from 1 minute up to 1 hour, so 24 tries cover about 18 hours. After that the note stays in the
 * list, marked as stopped, until the owner presses Try again (one more try) or drops it.
 */
export const MAX_AUTO_TRIES = 24;
const MAX_WAIT_SECONDS = 3600;
/** next_try_at of a note that stopped trying by itself. Far enough away that it is never due. */
export const STOPPED_AT = '9999-12-31T00:00:00.000Z';

/** When a note that has now been tried `attempts` times is tried next: later each time, never before the AI is free again. */
export function nextTryAt(attempts: number, retryAt?: string, now = Date.now()): string {
  if (attempts >= MAX_AUTO_TRIES) return STOPPED_AT;
  const wait = Math.min(MAX_WAIT_SECONDS, RETRY_SECONDS * 2 ** Math.max(0, attempts - 1)) * 1000;
  return new Date(Math.max(now + wait, retryAt ? new Date(retryAt).getTime() + 15_000 : 0)).toISOString();
}

export type ReasonAction =
  | { action: 'decision'; itemId: string; decision: Exclude<Decision, 'approved'>; notes: string; boxIds?: string[] }
  | { action: 'note'; versionId: string; notes: string }
  /** Regenerate with notes from the Rework workbench or the product page (owner, 2026-12-08: check these too). */
  | { action: 'rework_regenerate'; versionId: string; notes: string }
  /** Make variation with a note to the AI (owner, 2026-12-08). The note steers the new product's words and listing. */
  | { action: 'variation'; productId: string; notes: string; input: VariationRequest }
  /** Dismiss an Analytics suggestion with a reason (owner, 2026-12-09: optional reason box, checked like the rest). */
  | { action: 'rec_dismiss'; recId: string; notes: string }
  | { action: 'lesson_add'; text: string }
  | { action: 'lesson_edit'; lessonId: string; text: string };

export type Submitted<T = unknown> = { queued: false; result: T } | { queued: true; id: string; message: string };

const QUEUED_MESSAGE = "The AI can't be reached right now, so your note is waiting in line. Nothing has changed yet. It gets checked as soon as the AI is back.";

function kindOf(a: ReasonAction): ReasonKind {
  return a.action === 'decision' ? a.decision : a.action === 'rec_dismiss' ? 'dismiss' : a.action === 'rework_regenerate' ? 'regenerate_requested' : a.action === 'variation' ? 'revision_requested' : a.action === 'note' ? 'note' : 'lesson';
}
function textOf(a: ReasonAction): string {
  return a.action === 'decision' || a.action === 'note' || a.action === 'rework_regenerate' || a.action === 'variation' || a.action === 'rec_dismiss' ? a.notes : a.text;
}
function targetOf(a: ReasonAction): string | null {
  return a.action === 'decision' ? a.itemId : a.action === 'rec_dismiss' ? a.recId : a.action === 'note' || a.action === 'rework_regenerate' ? a.versionId : a.action === 'variation' ? a.productId : a.action === 'lesson_edit' ? a.lessonId : null;
}

/** Product title and type, and any boxes drawn with the note, so the check knows what the note is about. */
function contextOf(app: AppContext, a: ReasonAction): { title?: string; productType?: string; boxes?: BoxHint[]; qaFailures?: QaFailure[] } {
  const boxes = a.action === 'decision' && a.boxIds?.length
    ? app.db.all<{ page: number; x: number; y: number; w: number; h: number }>('SELECT page, x, y, w, h FROM review_boxes WHERE id IN (SELECT value FROM json_each(?)) ORDER BY page', JSON.stringify(a.boxIds)).map((b) => ({ page: b.page, where: whereOnPage(b) }))
    : [];
  const withBoxes = <T extends object>(o: T) => (boxes.length ? { ...o, boxes } : o);
  if (a.action === 'rec_dismiss') return { title: getRecommendation(app, a.recId).title };
  const versionId = a.action === 'decision'
    ? app.db.value<string>('SELECT version_id FROM approval_items WHERE id = ?', a.itemId)
    : a.action === 'note' || a.action === 'rework_regenerate' ? a.versionId
    : a.action === 'variation' ? app.db.value<string>('SELECT current_version_id FROM products WHERE id = ?', a.productId) : undefined;
  if (!versionId) return withBoxes({});
  const r = app.db.get<{ title: string; product_type: string }>('SELECT p.title, p.product_type FROM product_versions v JOIN products p ON p.id = v.product_id WHERE v.id = ?', versionId);
  const qaFailures = a.action === 'variation' ? [] : failedQaChecks(app, versionId);
  return withBoxes({ ...(r ? { title: r.title, productType: r.product_type } : {}), ...(qaFailures.length ? { qaFailures } : {}) });
}

/** The checks the version failed in its latest QA run of each kind, worst first. */
function failedQaChecks(app: AppContext, versionId: string): QaFailure[] {
  return app.db.all<{ check_code: string; severity: string; message: string }>(
    `SELECT r.check_code, r.severity, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id
      WHERE q.version_id = ? AND r.passed = 0 AND q.started_at = (SELECT max(q2.started_at) FROM qa_runs q2 WHERE q2.version_id = q.version_id AND q2.kind = q.kind)
      ORDER BY r.severity = 'hard' DESC, r.check_code LIMIT 10`, versionId,
  ).map((x) => ({ check: x.check_code, severity: x.severity, message: x.message }));
}

/** How long a refusal in a popup counts as "last time" for the next try on the same version. */
const RETRY_WINDOW_MS = 30 * 60 * 1000;

/**
 * The tip the AI gave when a note on this version was refused in a popup in the last 30 minutes (owner, 2026-12-26).
 * The 2026-12-11 rule (a rewrite that answers the tip passes) only reached Send again on the waiting-notes list; the
 * Reject, Return for revision and Regenerate popups judged every retry from scratch, so each retry got a new ask.
 */
function recentPopupTip(app: AppContext, versionId: string | null): string | undefined {
  if (!versionId) return undefined;
  const since = new Date(Date.now() - RETRY_WINDOW_MS).toISOString();
  const row = app.db.get<{ details: string }>("SELECT details FROM audit_events WHERE action = 'reason.refused' AND entity_type = 'version' AND entity_id = ? AND at >= ? ORDER BY at DESC LIMIT 1", versionId, since);
  if (!row) return undefined;
  const d = json<{ message?: string }>(row.details, {});
  return d.message?.trim() || undefined;
}

/** Checks that what the note is attached to exists, so a queued note can't point at nothing. */
function mustExist(app: AppContext, a: ReasonAction): void {
  if (a.action === 'decision' && !app.db.value('SELECT 1 FROM approval_items WHERE id = ?', a.itemId)) throw notFound('Batch item', a.itemId);
  if ((a.action === 'note' || a.action === 'rework_regenerate') && !app.db.value('SELECT 1 FROM product_versions WHERE id = ?', a.versionId)) throw notFound('Version', a.versionId);
  if (a.action === 'lesson_edit' && !app.db.value('SELECT 1 FROM note_lessons WHERE id = ?', a.lessonId)) throw notFound('Lesson', a.lessonId);
  if (a.action === 'variation' && !app.db.value('SELECT 1 FROM products WHERE id = ?', a.productId)) throw notFound('Product', a.productId);
  if (a.action === 'rec_dismiss' && getRecommendation(app, a.recId).status !== 'open') throw conflict('This recommendation was already decided.');
}

function apply(app: AppContext, a: ReasonAction): unknown {
  let result: unknown;
  if (a.action === 'decision') result = decide(app, a.itemId, { decision: a.decision, notes: a.notes, boxIds: a.boxIds });
  else if (a.action === 'note') result = addReviewNote(app, a.versionId, a.notes);
  else if (a.action === 'rework_regenerate') result = reworkRegenerate(app, a.versionId, a.notes);
  else if (a.action === 'variation') result = variationForReview(app, a.productId, a.input, a.notes);
  else if (a.action === 'rec_dismiss') result = decideRecommendation(app, a.recId, 'dismissed', 'user', a.notes);
  else if (a.action === 'lesson_add') result = addLesson(app, a.text);
  else result = updateLesson(app, a.lessonId, { text: a.text });
  // A note was written: once 10 have piled up, the AI reads them all in the background.
  if (a.action === 'decision' || a.action === 'note') void maybeDigest(app);
  return result;
}

/** Check the note, then carry out the action; or queue both when the AI can't be reached. A refused note throws. */
export async function submitWithReason<T = unknown>(app: AppContext, a: ReasonAction): Promise<Submitted<T>> {
  mustExist(app, a);
  if (a.action === 'decision' && app.db.value("SELECT 1 FROM reason_queue WHERE status = 'waiting' AND target = ? AND action LIKE '%\"decision\"%'", a.itemId)) {
    throw conflict('A decision on this item is already waiting for the AI to check its note.');
  }
  if (a.action === 'rework_regenerate' && app.db.value("SELECT 1 FROM reason_queue WHERE status = 'waiting' AND target = ? AND action LIKE '%\"rework_regenerate\"%'", a.versionId)) {
    throw conflict('A regenerate for this item is already waiting for the AI to check its notes.');
  }
  if (a.action === 'rec_dismiss' && app.db.value("SELECT 1 FROM reason_queue WHERE status = 'waiting' AND target = ? AND action LIKE '%\"rec_dismiss\"%'", a.recId)) {
    throw conflict('A dismissal of this suggestion is already waiting for the AI to check its reason.');
  }
  const ctx = contextOf(app, a);
  const versionId = a.action === 'decision' ? app.db.value<string>('SELECT version_id FROM approval_items WHERE id = ?', a.itemId) ?? null : a.action === 'note' || a.action === 'rework_regenerate' ? a.versionId : null;
  // A retry after a refusal in a popup is judged against the tip the AI gave last time, like Send again.
  const earlierTip = recentPopupTip(app, versionId);
  const v = await checkReason(app, textOf(a), kindOf(a), { ...ctx, ...(earlierTip ? { earlierTip } : {}) });
  if (v.status === 'refused') {
    // Kept so Start over's "why it kept failing" list can show it (owner, 2026-12-14), and so the next try in the popup
    // is judged against this tip (recentPopupTip).
    if (versionId) audit(app.db, 'user', 'reason.refused', 'version', versionId, { kind: kindOf(a), text: textOf(a).trim().slice(0, 2000), message: v.message });
    throw validation(v.message, [{ field: 'notes', message: v.message }]);
  }
  if (v.status === 'ok') return { queued: false, result: apply(app, a) as T };
  const id = newId('rsq');
  const now = new Date();
  app.db.insert('reason_queue', {
    id, kind: a.action === 'variation' ? 'variation' : kindOf(a), action: JSON.stringify(a), text: textOf(a).trim().slice(0, 4000), target: targetOf(a), title: ctx.title ?? null,
    status: 'waiting', attempts: 1, last_error: v.why, created_at: now.toISOString(), next_try_at: nextTryAt(1, v.retryAt, now.getTime()),
  });
  return { queued: true, id, message: QUEUED_MESSAGE };
}

type Row = { id: string; kind: string; action: string; text: string; target: string | null; title: string | null; status: string; attempts: number; last_error: string | null; message: string | null; created_at: string; next_try_at: string; finished_at: string | null };

let running = false;

/**
 * Every 60 seconds: if the AI is reachable, check the waiting notes that are due. Each note waits longer after
 * every try it fails (nextTryAt), never before the AI's rest after a rate limit ends, and stops trying by itself
 * after MAX_AUTO_TRIES. When one note can't be checked, the others due this round aren't sent either: they'd
 * fail the same way and only spend more of the free tier. They move to the same next time, without using a try.
 */
export async function processReasonQueue(app: AppContext): Promise<{ applied: number; refused: number; failed: number; stillWaiting: number; stopped: number }> {
  const out = { applied: 0, refused: 0, failed: 0, stillWaiting: 0, stopped: 0 };
  if (running) return out;
  running = true;
  try {
    const now = () => new Date().toISOString();
    const due = app.db.all<Row>("SELECT * FROM reason_queue WHERE status = 'waiting' AND next_try_at <= ? ORDER BY created_at", now());
    if (!due.length) return out;
    const mode = await quickCheckMode(app).catch(() => ({ mode: 'deterministic' as const }));
    if (mode.mode !== 'ai') {
      // No AI set up (or paused): nothing was tried, so no try is used up. Look again in a minute.
      app.db.run("UPDATE reason_queue SET next_try_at = ? WHERE status = 'waiting' AND next_try_at <= ?", new Date(Date.now() + RETRY_SECONDS * 1000).toISOString(), now());
      out.stillWaiting = due.length;
      return out;
    }
    for (const [i, r] of due.entries()) {
      const a = json<ReasonAction>(r.action, null as unknown as ReasonAction);
      const v = await checkReason(app, textOf(a), kindOf(a), contextOf(app, a));
      if (v.status === 'unavailable') {
        const next = nextTryAt(r.attempts + 1, v.retryAt);
        app.db.run('UPDATE reason_queue SET attempts = attempts + 1, last_error = ?, next_try_at = ? WHERE id = ?', v.why, next, r.id);
        if (next === STOPPED_AT) {
          out.stopped += 1;
          app.log.warn('A waiting review note stopped trying by itself; press Try again on it, or drop it', { id: r.id, tries: r.attempts + 1, err: v.why });
        } else out.stillWaiting += 1;
        // The rest wait too, until the AI is back: the soonest of this note's next try and an hour from now.
        const rest = due.slice(i + 1);
        if (rest.length) {
          const until = next === STOPPED_AT ? nextTryAt(1, v.retryAt) : next;
          for (const o of rest) app.db.run("UPDATE reason_queue SET next_try_at = ? WHERE id = ? AND status = 'waiting'", until, o.id);
          out.stillWaiting += rest.length;
        }
        break;
      }
      if (v.status === 'refused') {
        if (a.action === 'decision' && a.boxIds?.length) discardBoxes(app, a.boxIds);
        app.db.run("UPDATE reason_queue SET status = 'refused', attempts = attempts + 1, message = ?, finished_at = ? WHERE id = ?", v.message, now(), r.id);
        out.refused += 1;
        continue;
      }
      try {
        apply(app, a);
        app.db.run("UPDATE reason_queue SET status = 'applied', attempts = attempts + 1, finished_at = ? WHERE id = ?", now(), r.id);
        out.applied += 1;
      } catch (err) {
        // e.g. a newer version was made meanwhile. The note passed; what it was for can't be done any more.
        app.db.run("UPDATE reason_queue SET status = 'failed', attempts = attempts + 1, message = ?, finished_at = ? WHERE id = ?", errorMessage(err).slice(0, 500), now(), r.id);
        out.failed += 1;
      }
    }
    if (out.applied || out.refused || out.failed) app.log.info('Checked waiting review notes', out);
    return out;
  } finally {
    running = false;
  }
}

/**
 * A waiting note as the list shows it. `stopped`: it gave up trying by itself after MAX_AUTO_TRIES (nextTryAt is
 * then null). `lastError`: why the AI couldn't check it last time, with what to do about it.
 */
export type QueuedNote = { id: string; kind: string; text: string; target: string | null; title: string | null; status: string; attempts: number; message: string | null; lastError: string | null; createdAt: string; nextTryAt: string | null; stopped: boolean; finishedAt: string | null };

/** Notes still waiting, plus refused or failed ones you haven't dismissed. */
export function listReasonQueue(app: AppContext): QueuedNote[] {
  return app.db.all<Row>("SELECT * FROM reason_queue WHERE status IN ('waiting','refused','failed') ORDER BY created_at DESC LIMIT 200")
    .map((r) => {
      const stopped = r.status === 'waiting' && r.next_try_at >= STOPPED_AT;
      return { id: r.id, kind: r.kind, text: r.text, target: r.target, title: r.title, status: r.status, attempts: r.attempts, message: r.message, lastError: r.status === 'waiting' ? r.last_error : null, createdAt: r.created_at, nextTryAt: stopped ? null : r.next_try_at, stopped, finishedAt: r.finished_at };
    });
}

/**
 * Try a waiting note now: one try, straight away (the Try again button, mainly for a note that stopped trying by
 * itself). Passing carries out its action, a refusal shows the reason, and an AI that still can't be reached puts
 * it back in line, stopped again if it has used up its tries.
 */
export async function retryQueuedNote(app: AppContext, id: string): Promise<{ status: 'applied' | 'refused' | 'waiting' | 'failed'; message?: string }> {
  const r = openRow(app, id, ['waiting']);
  // The queue checks notes on its own beat; never check (and carry out) the same note twice at once.
  if (running) throw conflict('Waiting notes are being checked right now. Try again in a moment.');
  running = true;
  try {
    return await retryOne(app, r);
  } finally {
    running = false;
  }
}

async function retryOne(app: AppContext, r: Row): Promise<{ status: 'applied' | 'refused' | 'waiting' | 'failed'; message?: string }> {
  const id = r.id;
  const a = json<ReasonAction>(r.action, null as unknown as ReasonAction);
  const v = await checkReason(app, textOf(a), kindOf(a), contextOf(app, a));
  const now = new Date().toISOString();
  if (v.status === 'unavailable') {
    const next = nextTryAt(r.attempts + 1, v.retryAt);
    app.db.run('UPDATE reason_queue SET attempts = attempts + 1, last_error = ?, next_try_at = ? WHERE id = ?', v.why, next, id);
    return { status: 'waiting', message: next === STOPPED_AT ? "The AI still can't be reached. Fix what the note says below, then press Try again." : QUEUED_MESSAGE };
  }
  if (v.status === 'refused') {
    if (a.action === 'decision' && a.boxIds?.length) discardBoxes(app, a.boxIds);
    app.db.run("UPDATE reason_queue SET status = 'refused', attempts = attempts + 1, message = ?, finished_at = ? WHERE id = ?", v.message, now, id);
    return { status: 'refused', message: v.message };
  }
  try {
    apply(app, a);
  } catch (err) {
    app.db.run("UPDATE reason_queue SET status = 'failed', attempts = attempts + 1, message = ?, finished_at = ? WHERE id = ?", errorMessage(err).slice(0, 500), now, id);
    return { status: 'failed', message: errorMessage(err).slice(0, 500) };
  }
  app.db.run("UPDATE reason_queue SET status = 'applied', attempts = attempts + 1, finished_at = ? WHERE id = ?", now, id);
  return { status: 'applied' };
}

/** A note that couldn't be used because what it was for changed meanwhile (not the note's fault): acknowledge it. */
export function acknowledgeFailedNote(app: AppContext, id: string): void {
  const r = app.db.get<{ status: string }>('SELECT status FROM reason_queue WHERE id = ?', id);
  if (!r) throw notFound('Waiting note', id);
  if (r.status !== 'failed') throw validation('Only a note that could not be used can be cleared this way. Rewrite a refused note, or drop it with a reason.');
  app.db.run("UPDATE reason_queue SET status = 'dismissed', finished_at = coalesce(finished_at, ?) WHERE id = ?", new Date().toISOString(), id);
}

function openRow(app: AppContext, id: string, allowed: string[]): Row {
  const r = app.db.get<Row>('SELECT * FROM reason_queue WHERE id = ?', id);
  if (!r) throw notFound('Waiting note', id);
  if (!allowed.includes(r.status)) throw conflict(r.status === 'applied' ? 'That note was already used.' : 'That note is no longer open.');
  return r;
}

/**
 * Rewrite a refused note and send it again (owner, 2026-11-10: a refused note can't just be dismissed).
 * The new wording is checked by the AI now; passing carries out the original action, a refusal keeps it in
 * the list with the new wording and the AI's new reason, and an unreachable AI puts it back in line.
 */
export async function resendQueuedNote(app: AppContext, id: string, text: string): Promise<{ status: 'applied' | 'refused' | 'waiting'; message?: string }> {
  const r = openRow(app, id, ['refused']);
  const old = json<ReasonAction>(r.action, null as unknown as ReasonAction);
  const t = text.trim().slice(0, 4000);
  const a: ReasonAction = old.action === 'decision' || old.action === 'note' || old.action === 'rework_regenerate' || old.action === 'variation' || old.action === 'rec_dismiss' ? { ...old, notes: t } : { ...old, text: t };
  // The tip the AI gave last time goes with the rewrite, so it judges the rewrite against what it asked for.
  const v = await checkReason(app, t, kindOf(a), { ...contextOf(app, a), ...(r.message ? { earlierTip: r.message } : {}) });
  const now = new Date().toISOString();
  if (v.status === 'refused') {
    app.db.run('UPDATE reason_queue SET text = ?, action = ?, message = ?, attempts = attempts + 1 WHERE id = ?', t, JSON.stringify(a), v.message, id);
    throw validation(v.message, [{ field: 'notes', message: v.message }]);
  }
  if (v.status === 'unavailable') {
    // Rewritten wording starts a fresh count of tries.
    app.db.run("UPDATE reason_queue SET status = 'waiting', text = ?, action = ?, message = NULL, last_error = ?, attempts = 1, finished_at = NULL, next_try_at = ? WHERE id = ?", t, JSON.stringify(a), v.why, nextTryAt(1, v.retryAt), id);
    return { status: 'waiting', message: QUEUED_MESSAGE };
  }
  try {
    apply(app, a);
  } catch (err) {
    app.db.run("UPDATE reason_queue SET status = 'failed', text = ?, action = ?, message = ?, attempts = attempts + 1, finished_at = ? WHERE id = ?", t, JSON.stringify(a), errorMessage(err).slice(0, 500), now, id);
    throw err;
  }
  app.db.run("UPDATE reason_queue SET status = 'applied', text = ?, action = ?, message = NULL, attempts = attempts + 1, finished_at = ? WHERE id = ?", t, JSON.stringify(a), now, id);
  return { status: 'applied' };
}

/**
 * Give up on a refused or waiting note's action. The reason is kept as a record of why, but it is NOT checked by
 * the AI or by the keyboard-mash test (owner, 2026-12-11): dropping only clears a stale note, it never changes a
 * product and never reaches the AI's prompts, so nothing about it needs judging. Before this, a drop reason had to
 * pass the AI, and "because I am trying to clear the page" was refused over and over, so the note could never leave.
 * It also works while the AI is down.
 */
export async function dropQueuedNote(app: AppContext, id: string, reason: string): Promise<void> {
  openRow(app, id, ['refused', 'waiting']);
  const why = reason.trim();
  if (!why) throw validation('Write a few words on why you are dropping it. Anything goes; it is only kept as a record.', [{ field: 'reason', message: 'Write a reason first.' }]);
  app.db.run("UPDATE reason_queue SET status = 'dismissed', drop_reason = ?, finished_at = ? WHERE id = ?", why.slice(0, 2000), new Date().toISOString(), id);
}
