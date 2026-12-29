// Every review note gets a quick look from the AI before the action it belongs to happens. It is advice only
// (owner, 2026-12-26: "NOTHING i write EVER passes it"): a vague note comes back once with a tip, and the same request
// with `anyway` goes through as written. When the AI can't be reached there is no tip and the note goes straight
// through. Until 2026-12-26 a vague note was refused outright, and a note written while the AI was down waited in
// reason_queue. Nothing is added to that table any more; the second half of this file clears what is left in it.
import type { AppContext } from '../../app/context.ts';
import { json } from '../../db/sqlite.ts';
import { AppError, validation, conflict, notFound, errorMessage } from '../../core/errors.ts';
import { audit } from '../../logging/logger.ts';
import { addReviewNote, addLesson, updateLesson, maybeDigest } from '../generation/notes.ts';
import { decide, type Decision } from './service.ts';
import { checkReason, type ReasonKind, type BoxHint, type QaFailure } from './reasonCheck.ts';
import { whereOnPage } from './reviewBoxes.ts';
import { reworkRegenerate, variationForReview, type VariationRequest } from './workbench.ts';
import { decideRecommendation, getRecommendation } from '../analytics/service.ts';

export type ReasonAction =
  | { action: 'decision'; itemId: string; decision: Exclude<Decision, 'approved'>; notes: string; boxIds?: string[]; params?: Record<string, unknown> }
  | { action: 'note'; versionId: string; notes: string }
  /** Regenerate with notes from the Rework workbench or the product page (owner, 2026-12-08: check these too). */
  | { action: 'rework_regenerate'; versionId: string; notes: string; params?: Record<string, unknown> }
  /** Make variation with a note to the AI (owner, 2026-12-08). The note steers the new product's words and listing. */
  | { action: 'variation'; productId: string; notes: string; input: VariationRequest }
  /** Dismiss an Analytics suggestion with a reason (owner, 2026-12-09: optional reason box, checked like the rest). */
  | { action: 'rec_dismiss'; recId: string; notes: string }
  | { action: 'lesson_add'; text: string }
  | { action: 'lesson_edit'; lessonId: string; text: string };

/** passed: the AI had nothing to add. anyway: sent as written after a tip. unchecked: the AI couldn't be reached. */
export type Submitted<T = unknown> = { result: T; check: 'passed' | 'anyway' | 'unchecked' };

/** Error code of a tip, so the app can offer "send it anyway" instead of a plain error. */
export const REASON_TIP = 'reason_tip';
export const reasonTip = (message: string) => new AppError(REASON_TIP, message, { httpStatus: 422, details: [{ field: 'notes', message }] });

function kindOf(a: ReasonAction): ReasonKind {
  return a.action === 'decision' ? a.decision : a.action === 'rec_dismiss' ? 'dismiss' : a.action === 'rework_regenerate' ? 'regenerate_requested' : a.action === 'variation' ? 'revision_requested' : a.action === 'note' ? 'note' : 'lesson';
}
function textOf(a: ReasonAction): string {
  return a.action === 'decision' || a.action === 'note' || a.action === 'rework_regenerate' || a.action === 'variation' || a.action === 'rec_dismiss' ? a.notes : a.text;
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

/** How long a tip counts as "last time" for the next try on the same version. */
const RETRY_WINDOW_MS = 30 * 60 * 1000;

/** The tip the AI gave on this version in the last 30 minutes, if any (owner, 2026-12-26). */
function recentPopupTip(app: AppContext, versionId: string | null): string | undefined {
  if (!versionId) return undefined;
  const since = new Date(Date.now() - RETRY_WINDOW_MS).toISOString();
  const row = app.db.get<{ details: string }>("SELECT details FROM audit_events WHERE action = 'reason.refused' AND entity_type = 'version' AND entity_id = ? AND at >= ? ORDER BY at DESC LIMIT 1", versionId, since);
  if (!row) return undefined;
  const d = json<{ message?: string }>(row.details, {});
  return d.message?.trim() || undefined;
}

/** Checks that what the note is attached to exists before the AI is asked about it. */
function mustExist(app: AppContext, a: ReasonAction): void {
  if (a.action === 'decision' && !app.db.value('SELECT 1 FROM approval_items WHERE id = ?', a.itemId)) throw notFound('Batch item', a.itemId);
  if ((a.action === 'note' || a.action === 'rework_regenerate') && !app.db.value('SELECT 1 FROM product_versions WHERE id = ?', a.versionId)) throw notFound('Version', a.versionId);
  if (a.action === 'lesson_edit' && !app.db.value('SELECT 1 FROM note_lessons WHERE id = ?', a.lessonId)) throw notFound('Lesson', a.lessonId);
  if (a.action === 'variation' && !app.db.value('SELECT 1 FROM products WHERE id = ?', a.productId)) throw notFound('Product', a.productId);
  if (a.action === 'rec_dismiss' && getRecommendation(app, a.recId).status !== 'open') throw conflict('You already decided on this suggestion.');
}

function apply(app: AppContext, a: ReasonAction): unknown {
  let result: unknown;
  if (a.action === 'decision') result = decide(app, a.itemId, { decision: a.decision, notes: a.notes, boxIds: a.boxIds, params: a.params });
  else if (a.action === 'note') result = addReviewNote(app, a.versionId, a.notes);
  else if (a.action === 'rework_regenerate') result = reworkRegenerate(app, a.versionId, a.notes, 'user', a.params);
  else if (a.action === 'variation') result = variationForReview(app, a.productId, a.input, a.notes);
  else if (a.action === 'rec_dismiss') result = decideRecommendation(app, a.recId, 'dismissed', 'user', a.notes);
  else if (a.action === 'lesson_add') result = addLesson(app, a.text);
  else result = updateLesson(app, a.lessonId, { text: a.text });
  // A note was written: once 10 have piled up, the AI reads them all in the background.
  if (a.action === 'decision' || a.action === 'note') void maybeDigest(app);
  return result;
}

/**
 * Look at the note, then carry out the action. A note the AI finds vague throws a tip and nothing happens yet; the
 * same call with `anyway` skips the look and carries it out. An empty note is never sent.
 */
export async function submitWithReason<T = unknown>(app: AppContext, a: ReasonAction, opts: { anyway?: boolean } = {}): Promise<Submitted<T>> {
  mustExist(app, a);
  if (!textOf(a).trim()) throw validation("Write a few words on what's wrong first.", [{ field: 'notes', message: "Write a few words on what's wrong first." }]);
  if (opts.anyway) return { result: apply(app, a) as T, check: 'anyway' };
  const versionId = a.action === 'decision' ? app.db.value<string>('SELECT version_id FROM approval_items WHERE id = ?', a.itemId) ?? null : a.action === 'note' || a.action === 'rework_regenerate' ? a.versionId : null;
  // A rewrite after a tip is judged against that tip, so the AI doesn't ask for something new each time.
  const earlierTip = recentPopupTip(app, versionId);
  const v = await checkReason(app, textOf(a), kindOf(a), { ...contextOf(app, a), ...(earlierTip ? { earlierTip } : {}) });
  if (v.status === 'refused') {
    // Kept so Start over's "why it kept failing" list can show it (owner, 2026-12-14), and for recentPopupTip.
    if (versionId) audit(app.db, 'user', 'reason.refused', 'version', versionId, { kind: kindOf(a), text: textOf(a).trim().slice(0, 2000), message: v.message });
    throw reasonTip(v.message);
  }
  return { result: apply(app, a) as T, check: v.status === 'ok' ? 'passed' : 'unchecked' };
}

// ---- Notes left over from before 2026-12-26 --------------------------------------------------------------------

type Row = { id: string; kind: string; action: string; text: string; title: string | null; status: string; message: string | null; created_at: string };

function finish(app: AppContext, id: string, a: ReasonAction): 'applied' | 'failed' {
  const now = new Date().toISOString();
  try {
    apply(app, a);
    app.db.run("UPDATE reason_queue SET status = 'applied', text = ?, action = ?, message = NULL, finished_at = ? WHERE id = ?", textOf(a), JSON.stringify(a), now, id);
    return 'applied';
  } catch (err) {
    // e.g. a newer version was made meanwhile, so what the note was for can't be done any more.
    app.db.run("UPDATE reason_queue SET status = 'failed', message = ?, finished_at = ? WHERE id = ?", errorMessage(err).slice(0, 500), now, id);
    return 'failed';
  }
}

/** Run once at startup: a note that was waiting for the AI is used as written. */
export function applyWaitingNotes(app: AppContext): { applied: number; failed: number } {
  const out = { applied: 0, failed: 0 };
  for (const r of app.db.all<Row>("SELECT * FROM reason_queue WHERE status = 'waiting' ORDER BY created_at")) {
    // The AI never passed this note, so an arcade rejection made with it can't count toward a credit.
    app.db.run("UPDATE arcade_reviews SET reason_status = NULL WHERE reason_queue_id = ? AND reason_status = 'waiting'", r.id);
    out[finish(app, r.id, json<ReasonAction>(r.action, null as unknown as ReasonAction))] += 1;
  }
  if (out.applied || out.failed) app.log.info('Used the review notes that were still waiting for the AI', out);
  return out;
}

export type QueuedNote = { id: string; kind: string; text: string; title: string | null; status: string; message: string | null; createdAt: string };

/** Old notes the AI refused, or that couldn't be used, and that you haven't dealt with. */
export function listReasonQueue(app: AppContext): QueuedNote[] {
  return app.db.all<Row>("SELECT * FROM reason_queue WHERE status IN ('refused','failed') ORDER BY created_at DESC LIMIT 200")
    .map((r) => ({ id: r.id, kind: r.kind, text: r.text, title: r.title, status: r.status, message: r.message, createdAt: r.created_at }));
}

function openRow(app: AppContext, id: string, allowed: string): Row {
  const r = app.db.get<Row>('SELECT * FROM reason_queue WHERE id = ?', id);
  if (!r) throw notFound('Note', id);
  if (r.status !== allowed) throw conflict(r.status === 'applied' ? 'That note was already used.' : 'That note was already dealt with.');
  return r;
}

/** Use an old refused note, reworded or exactly as it was. Nothing is checked. */
export function useRefusedNote(app: AppContext, id: string, text: string): { status: 'applied' | 'failed'; message?: string } {
  const r = openRow(app, id, 'refused');
  const t = text.trim().slice(0, 4000);
  if (!t) throw validation("Write a few words on what's wrong first.", [{ field: 'notes', message: "Write a few words on what's wrong first." }]);
  const old = json<ReasonAction>(r.action, null as unknown as ReasonAction);
  const status = finish(app, id, old.action === 'lesson_add' || old.action === 'lesson_edit' ? { ...old, text: t } : { ...old, notes: t });
  return status === 'applied' ? { status } : { status, message: app.db.value<string>('SELECT message FROM reason_queue WHERE id = ?', id) };
}

/** Clear an old note without doing what it was for. */
export function clearOldNote(app: AppContext, id: string): void {
  const r = app.db.get<{ status: string }>('SELECT status FROM reason_queue WHERE id = ?', id);
  if (!r) throw notFound('Note', id);
  app.db.run("UPDATE reason_queue SET status = 'dismissed', finished_at = coalesce(finished_at, ?) WHERE id = ? AND status IN ('refused','failed')", new Date().toISOString(), id);
}
