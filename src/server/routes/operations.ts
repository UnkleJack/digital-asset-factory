import { z } from 'zod';
import { reworkRegenerate, reworkDiscard } from '../../engine/approval/workbench.ts';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { getJob, retryJob, cancelJob, mapJob, JOB_CATEGORY, type JobType } from '../../jobs/queue.ts';
import { listBatches, batchDetail, decide, itemDetail, holdForResearch, releaseHold, listHolds, setAside, putBack, listSetAside, startOver, startFresh, failureHistory } from '../../engine/approval/service.ts';
import { createBatch, addToBatch } from '../../engine/approval/batches.ts';
import { reworkList, reworkCounts, markFixed } from '../../engine/approval/rework.ts';
import { awaitingReview, reviewList, todo } from '../../engine/approval/reviewList.ts';
import { warningHelp } from '../../engine/approval/warningHelp.ts';
import { unacceptedApprovals } from '../../engine/approval/warnings.ts';
import { allNotes, addReviewNote, listLessons, addLesson, updateLesson, deleteLesson, notesStatus, digestNotes, maybeDigest, NOTE_KINDS } from '../../engine/generation/notes.ts';
import { listPlans, createPlan, updatePlan, deletePlan, runPlanNow, nextSlot, dueSlots, getPlan, selectCandidates, schedulerHealth } from '../../scheduler/scheduler.ts';
import { textMode } from '../../engine/generation/service.ts';
import { adapters } from '../../engine/publishing/adapters.ts';
import { json } from '../../db/sqlite.ts';
import { publishListing } from '../../engine/publishing/service.ts';
import { publishingLocked } from '../../engine/publishing/lock.ts';
import { adapterForApp } from '../../engine/publishing/gumroad.ts';
import { errorMessage, validation, conflict } from '../../core/errors.ts';
import { searchBudgetSpent, searchBudgetMessage } from '../../engine/digest/search.ts';
import { int, parse, LIST_MAX, totalHeader, type Q, type P } from './util.ts';
import { submitWithReason, listReasonQueue, useRefusedNote, clearOldNote } from '../../engine/approval/reasonQueue.ts';
import { checkRemakeParams, remakeSettings, RemakeParams } from '../../engine/approval/remakeSettings.ts';
import { createBoxes, describeNow, discardBoxes, boxPicture, MAX_BOXES } from '../../engine/approval/reviewBoxes.ts';

const BoxSchema = z.object({ previewId: z.string().min(1).max(80), x: z.number().min(0).max(1), y: z.number().min(0).max(1), w: z.number().min(0).max(1), h: z.number().min(0).max(1) });

/** Version states that mean the factory finished making it, whatever happened at review. */
const MADE_STATUSES = "'ready','qa_failed','superseded','rejected','approved'";

/**
 * Which provider would answer the next call, and with which model. A routed provider tries the
 * selected one first and then its backups, skipping any without a key, so the first configured
 * one in its chain is the one that answers. Falls back to the selected provider's own id.
 */
async function answeringProvider(p: { id: string; model(): string; isConfigured(): Promise<boolean>; chain?: () => { id: string; model(): string; isConfigured(): Promise<boolean> }[] }, selected: string): Promise<{ provider: string; model: string | null }> {
  for (const c of p.chain ? p.chain() : [p]) if (await c.isConfigured()) return { provider: c.id, model: c.model() };
  return { provider: selected, model: p.model() };
}

export function registerOperationsRoutes(s: FastifyInstance, deps: ServerDeps): void {
  const { app } = deps;

  s.get('/api/dashboard', async () => {
    const g = app.settings.get('generation');
    const tm = await textMode(app).catch((e: Error) => ({ mode: 'error' as const, reason: e.message }));
    const tz = app.settings.get('general').timezone;
    const plans = listPlans(app).filter((p) => p.enabled);
    const next = plans.map((p) => ({ plan: p.name, at: nextSlot(p, app.clock.now(), tz)?.toISOString() ?? null })).filter((x) => x.at).sort((a, b) => a.at!.localeCompare(b.at!))[0] ?? null;
    const rework = reworkCounts(app);
    return {
      counts: {
        products: app.db.value<number>("SELECT count(*) FROM products WHERE status = 'active'"),
        inProduction: app.db.value<number>("SELECT count(*) FROM product_versions WHERE status = 'in_progress'"),
        awaitingReview: awaitingReview(app),
        approved: app.db.value<number>("SELECT count(*) FROM products p JOIN product_versions v ON v.id = p.current_version_id WHERE v.status = 'approved'"),
        qaFailed: app.db.value<number>("SELECT count(*) FROM products p JOIN product_versions v ON v.id = p.current_version_id WHERE v.status IN ('qa_failed','failed') AND p.status = 'active'"),
        publishedManual: app.db.value<number>("SELECT count(*) FROM external_listings WHERE verification = 'manual_unverified' AND state NOT IN ('removed','inactive')"),
        publishedVerified: app.db.value<number>("SELECT count(*) FROM external_listings WHERE verification = 'api_verified' AND state NOT IN ('removed','inactive')"),
        openOpportunities: app.db.value<number>("SELECT count(*) FROM opportunities WHERE status IN ('new','evaluating','approved')"),
        needsReconciliation: app.db.value<number>("SELECT count(*) FROM listings WHERE status = 'needs_reconciliation'"),
        packingBacklog: app.db.value<number>('SELECT count(*) FROM packing_backlog'),
        rework: rework.needsYou,
        beingRemade: rework.remaking,
      },
      jobs: {
        queued: app.db.value<number>("SELECT count(*) FROM jobs WHERE status = 'queued'"),
        running: app.db.all("SELECT id, type, version_id, attempts, updated_at FROM jobs WHERE status = 'running' ORDER BY updated_at"),
        recentFailures: app.db.all("SELECT j.id, j.type, j.last_error, j.updated_at, p.title FROM jobs j LEFT JOIN products p ON p.id = j.product_id WHERE j.status = 'failed' ORDER BY j.updated_at DESC LIMIT 5"),
      },
      batches: app.db.all("SELECT id, name, status, created_at, (SELECT count(*) FROM approval_items i WHERE i.batch_id = b.id) AS items FROM approval_batches b WHERE status = 'ready_for_review' ORDER BY created_at DESC LIMIT 5"),
      providers: {
        text: { ...(await answeringProvider(app.providers.text, g.textProvider)), selected: g.textProvider, mode: tm.mode, reason: 'reason' in tm ? tm.reason : null },
        image: g.imageProvider === 'none'
          ? { provider: 'none', model: null, selected: 'none', configured: false }
          : { ...(await answeringProvider(app.providers.image, g.imageProvider)), selected: g.imageProvider, configured: await app.providers.image.isConfigured() },
        chrome: app.renderer.available(),
      },
      marketplaces: adapters().map((a) => ({ id: a.id, name: a.displayName, verification: a.verification, directPublishing: a.capabilities.publish && a.verification === 'verified' })),
      nextRun: next,
      recentRuns: app.db.all("SELECT r.id, r.status, r.trigger, r.slot, r.products_created, r.items_skipped, r.cost_usd, p.name AS plan FROM plan_runs r JOIN production_plans p ON p.id = r.plan_id ORDER BY r.created_at DESC LIMIT 5"),
      cost30: app.db.get("SELECT sum(cost_usd) AS usd, sum(CASE WHEN cost_basis = 'unknown' AND status = 'succeeded' THEN 1 ELSE 0 END) AS unknown FROM generation_runs WHERE started_at > ?", new Date(Date.now() - 30 * 86_400_000).toISOString()),
      worker: deps.worker?.stats() ?? null,
    };
  });

  // The To do page, and the Review page's one flat list (owner, 2026-12-26).
  s.get('/api/todo', async () => todo(app));
  s.get('/api/review', async () => reviewList(app));

  s.get('/api/jobs', async (req, reply) => {
    const q = req.query as Q;
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.status) { where.push('j.status = ?'); args.push(q.status); }
    // open=1 hides finished work (succeeded, cancelled) unless a status is chosen.
    else if (q.open === '1') where.push("j.status IN ('queued','running','failed')");
    if (q.type) { where.push('j.type = ?'); args.push(q.type); }
    if (q.versionId) { where.push('j.version_id = ?'); args.push(q.versionId); }
    const w = where.length ? 'WHERE ' + where.join(' AND ') : '';
    const total = app.db.value<number>(`SELECT count(*) FROM jobs j ${w}`, ...args) ?? 0;
    const rows = app.db.all<Record<string, unknown>>(`SELECT j.*, p.title AS product_title FROM jobs j LEFT JOIN products p ON p.id = j.product_id ${w} ORDER BY j.created_at DESC LIMIT ?`, ...args, int(q.limit, 100, 1, LIST_MAX));
    totalHeader(reply, total);
    // Queue position (owner, 2026-12-05): how many waiting jobs of the same kind run before each queued one.
    const waiting = app.db.all<{ id: string; type: string; priority: number; created_at: string; run_after: string }>("SELECT id, type, priority, created_at, run_after FROM jobs WHERE status = 'queued'");
    const ahead = (r: Record<string, unknown>): number | null => {
      if (r.status !== 'queued') return null;
      const cat = JOB_CATEGORY[r.type as JobType] ?? 'default';
      return waiting.filter((w) => w.id !== r.id && (JOB_CATEGORY[w.type as JobType] ?? 'default') === cat && (w.priority < Number(r.priority) || (w.priority === Number(r.priority) && w.created_at < String(r.created_at)))).length;
    };
    return { total, items: rows.map((r) => ({ ...mapJob(r), product_title: r.product_title, ahead: ahead(r) })), counts: app.db.all('SELECT status, count(*) AS n FROM jobs GROUP BY status') };
  });
  s.get('/api/jobs/:id', async (req) => {
    const job = getJob(app, (req.params as P).id);
    return { job, attempts: app.db.all('SELECT * FROM job_attempts WHERE job_id = ? ORDER BY attempt_no', job.id) };
  });
  s.post('/api/jobs/:id/retry', async (req) => {
    const id = (req.params as P).id;
    // A digest retried while the month's searches are spent fails again at once, so say why instead.
    if (getJob(app, id).type === 'research_digest' && searchBudgetSpent(app)) throw conflict(searchBudgetMessage(app));
    return retryJob(app, id);
  });
  s.post('/api/jobs/:id/cancel', async (req) => cancelJob(app, (req.params as P).id));

  s.get('/api/qa', async (req, reply) => {
    const q = req.query as Q;
    totalHeader(reply, app.db.value<number>(`SELECT count(*) FROM qa_runs q ${q.status ? 'WHERE q.status = ?' : ''}`, ...(q.status ? [q.status] : [])));
    const rows = app.db.all<Record<string, unknown>>(`SELECT q.*, v.version_no, v.product_id, p.title, p.product_type FROM qa_runs q JOIN product_versions v ON v.id = q.version_id JOIN products p ON p.id = v.product_id
      ${q.status ? 'WHERE q.status = ?' : ''} ORDER BY q.id DESC LIMIT ?`, ...(q.status ? [q.status] : []), int(q.limit, 100, 1, LIST_MAX));
    return rows.map((r) => ({ ...r, results: app.db.all('SELECT check_code, severity, passed, message FROM qa_results WHERE qa_run_id = ? ORDER BY passed, severity', r.id) }));
  });
  s.get('/api/qa/summary', async () => app.db.all(`SELECT r.check_code, r.severity, sum(CASE WHEN r.passed = 0 THEN 1 ELSE 0 END) AS failed, count(*) AS total FROM qa_results r GROUP BY r.check_code, r.severity ORDER BY failed DESC`));

  s.post('/api/rework/:versionId/note', async (req) => {
    const b = parse(z.object({ notes: z.string().max(4000), anyway: z.boolean().optional() }), req.body, 'note');
    // The AI looks at every note first and may answer with a tip; `anyway` sends it as written (reasonQueue.ts).
    return (await submitWithReason(app, { action: 'note', versionId: (req.params as P).versionId, notes: b.notes }, b)).result;
  });

  // Notes for the AI: every note in one list, and the repeat-problems list the AI writes from them.
  s.get('/api/ai-notes', async (req, reply) => {
    const q = req.query as Q;
    const r = allNotes(app, { kind: NOTE_KINDS.includes(q.kind as never) ? q.kind : undefined });
    totalHeader(reply, r.total);
    return r.rows.slice(0, int(q.limit, 50, 1, LIST_MAX));
  });
  s.get('/api/ai-notes/status', async () => notesStatus(app));
  s.post('/api/ai-notes/digest', async () => digestNotes(app, 'manual'));
  s.get('/api/ai-lessons', async () => listLessons(app));
  s.post('/api/ai-lessons', async (req) => {
    const b = parse(z.object({ text: z.string().max(300), anyway: z.boolean().optional() }), req.body, 'lesson');
    return (await submitWithReason(app, { action: 'lesson_add', text: b.text }, b)).result;
  });
  s.patch('/api/ai-lessons/:id', async (req) => {
    const b = parse(z.object({ text: z.string().max(300).optional(), pinned: z.boolean().optional(), anyway: z.boolean().optional() }), req.body, 'lesson');
    const id = (req.params as P).id;
    if (b.text === undefined) return updateLesson(app, id, { pinned: b.pinned });
    const r = await submitWithReason(app, { action: 'lesson_edit', lessonId: id, text: b.text }, b);
    if (b.pinned !== undefined) updateLesson(app, id, { pinned: b.pinned });
    return r.result;
  });
  s.delete('/api/ai-lessons/:id', async (req) => { deleteLesson(app, (req.params as P).id); return { ok: true }; });

  // Notes refused before the check became advice only (2026-12-26): use one as it is or reworded, or clear it.
  s.get('/api/reason-queue', async () => listReasonQueue(app));
  s.post('/api/reason-queue/:id/resend', async (req) => useRefusedNote(app, (req.params as P).id, parse(z.object({ text: z.string().max(4000) }), req.body, 'note').text));
  s.delete('/api/reason-queue/:id', async (req) => { clearOldNote(app, (req.params as P).id); return { ok: true }; });

  s.get('/api/rework', async (req) => reworkList(app, { showFixed: (req.query as Q).showFixed === '1' }));
  s.post('/api/rework/:versionId/fixed', async (req) => markFixed(app, (req.params as P).versionId, true));
  // The workbench's one-click fixes (owner, 2026-12-05).
  // Regenerate with notes: the AI looks at the notes first, like Batch approval (owner, 2026-12-08), and may answer
  // with a tip. A fresh try (no notes, or under 3 characters, which the workbench treats as none) starts at once.
  s.post('/api/rework/:versionId/regenerate', async (req) => {
    const versionId = (req.params as P).versionId;
    const b = parse(z.object({ notes: z.string().max(4000).optional(), params: RemakeParams, anyway: z.boolean().optional() }), req.body ?? {}, 'regenerate');
    const notes = b.notes ?? '';
    checkRemakeParams(app, versionId, b.params);
    if (notes.trim().length < 3) return reworkRegenerate(app, versionId, '', 'user', b.params);
    return (await submitWithReason(app, { action: 'rework_regenerate', versionId, notes, ...(b.params && { params: b.params }) }, b)).result;
  });
  // The settings shown next to a note: the ones the pages are made from, so a note like "at least 25" can be followed.
  s.get('/api/versions/:versionId/remake-settings', async (req) => remakeSettings(app, (req.params as P).versionId));
  s.post('/api/rework/:versionId/discard', async (req) => reworkDiscard(app, (req.params as P).versionId));
  s.delete('/api/rework/:versionId/fixed', async (req) => markFixed(app, (req.params as P).versionId, false));

  s.get('/api/batches', async (req, reply) => {
    const q = req.query as Q;
    const r = listBatches(app, { status: q.status, open: q.open === '1', limit: int(q.limit, 200, 1, LIST_MAX) });
    totalHeader(reply, r.total);
    return r.rows;
  });
  s.post('/api/batches', async (req) => {
    const b = parse(z.object({ name: z.string().trim().min(2).max(120), versionIds: z.array(z.string()).max(100).default([]) }), req.body, 'batch');
    const id = createBatch(app, b.name, 'manual');
    for (const v of b.versionIds) addToBatch(app, id, v);
    return { id };
  });
  s.get('/api/batches/:id', async (req) => batchDetail(app, (req.params as P).id));
  s.get('/api/batch-items/:id', async (req) => itemDetail(app, (req.params as P).id));
  // A box drawn on a reject or revise note: the cut-out (crop) or the page with the box outlined in red (page).
  s.get('/api/review-boxes/:id/picture', async (req, reply) => {
    const kind = (req.query as Q).kind === 'page' ? 'page' : 'crop';
    const body = boxPicture(app, (req.params as P).id, kind);
    reply.header('Content-Type', 'image/png');
    reply.header('Content-Disposition', 'inline');
    reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.send(body);
  });
  // Approved items whose warnings were never accepted (approved before the warning gate). Blocked from packing and publishing.
  s.get('/api/warnings-to-accept', async () => unacceptedApprovals(app));
  // Suggestion only: explains one open QA warning and how to fix it. Nothing is saved or approved.
  s.post('/api/versions/:id/warning-help', async (req) => {
    const b = parse(z.object({ check: z.string().min(1).max(200) }), req.body, 'warning');
    return warningHelp(app, (req.params as P).id, b.check);
  });
  // "Hold for research": parks a finished item with a note. Not a decision; deciding or releasing it ends the hold.
  s.get('/api/holds', async () => listHolds(app));
  s.post('/api/batch-items/:id/hold', async (req) => {
    const b = parse(z.object({ note: z.string().max(1000) }), req.body, 'hold');
    return holdForResearch(app, (req.params as P).id, b.note);
  });
  s.delete('/api/batch-items/:id/hold', async (req) => ({ released: releaseHold(app, (req.params as P).id) }));
  // "Set aside" (owner, 2026-12-12): the manual override. Takes a version off Batch approval and Rework with no reason
  // and no AI check. Not a decision, never a rejection, never fed to the AI. Put back undoes it; nothing is deleted.
  s.get('/api/set-aside', async () => listSetAside(app));
  s.post('/api/versions/:id/set-aside', async (req) => {
    const b = parse(z.object({ note: z.string().max(500).optional() }), req.body ?? {}, 'set aside');
    return setAside(app, (req.params as P).id, b.note ?? '');
  });
  s.delete('/api/versions/:id/set-aside', async (req) => ({ putBack: putBack(app, (req.params as P).id) }));
  // "Start over" (owner, 2026-12-14): rejects the version with no reason and no AI check; the optional note is a record
  // for you only. It counts as a rejection but the AI never learns from it.
  s.post('/api/batch-items/:id/start-over', async (req) => {
    const b = parse(z.object({ note: z.string().max(2000).optional() }), req.body ?? {}, 'start over');
    return startOver(app, (req.params as P).id, b.note ?? '');
  });
  // The Start over window: why the product kept failing (only what was recorded), then Start fresh with chosen settings.
  s.get('/api/versions/:id/failure-history', async (req) => failureHistory(app, (req.params as P).id));
  s.post('/api/versions/:id/start-fresh', async (req) => {
    const b = parse(z.object({ designSystemId: z.string().max(100).optional(), paper: z.record(z.string(), z.unknown()).optional() }), req.body ?? {}, 'start fresh');
    return startFresh(app, (req.params as P).id, b);
  });
  s.post('/api/batch-items/:id/decision', async (req) => {
    const b = parse(z.object({ decision: z.enum(['approved', 'rejected', 'revision_requested', 'regenerate_requested']), marketplaces: z.array(z.string()).optional(), notes: z.string().max(4000).optional(), acceptWarnings: z.boolean().optional(), warningNote: z.string().max(2000).optional(), boxes: z.array(BoxSchema).max(MAX_BOXES).optional(), params: RemakeParams, anyway: z.boolean().optional() }), req.body, 'decision');
    const itemId = (req.params as P).id;
    if (b.params) {
      if (b.decision !== 'revision_requested' && b.decision !== 'regenerate_requested') throw validation('Settings only go with Send back.');
      checkRemakeParams(app, app.db.value<string>('SELECT version_id FROM approval_items WHERE id = ?', itemId), b.params);
    }
    if (b.decision === 'approved' && b.boxes?.length) throw validation('Boxes go with a Reject or Send back note, not an approval.');
    // Boxes drawn on the page previews: saved (and cut out) first, then looked at by the picture-reading AI when one is ready.
    let boxIds: string[] = [];
    if (b.boxes?.length) {
      const versionId = app.db.value<string>('SELECT version_id FROM approval_items WHERE id = ?', itemId);
      if (!versionId) throw validation("That item isn't in Review any more.");
      boxIds = createBoxes(app, versionId, b.boxes);
      await describeNow(app, boxIds, b.notes ?? '');
    }
    // Reject / Return for revision / Regenerate with a note: the AI looks at the note before anything happens.
    // A vague one throws a tip and leaves the item as it was; `anyway` sends it as written.
    // (Regenerate's note is optional, so an empty one skips the check.)
    if (b.decision !== 'approved' && (b.decision !== 'regenerate_requested' || b.notes?.trim())) {
      try {
        return (await submitWithReason(app, { action: 'decision', itemId, decision: b.decision, notes: b.notes ?? '', ...(boxIds.length && { boxIds }), ...(b.params && { params: b.params }) }, b)).result;
      } catch (err) {
        discardBoxes(app, boxIds);
        throw err;
      }
    }
    const result = decide(app, itemId, { ...b, boxIds });
    // A note was written: once 10 have piled up, the AI reads them all in the background.
    if (b.notes?.trim() || b.warningNote?.trim()) void maybeDigest(app);
    if (b.decision !== 'approved' || publishingLocked(app)) return result;
    // Post approved listings in the background where the marketplace's adapter asks for it (today only Gumroad, when
    // both of its switches are on); the outcome shows on the listing (Listings & posting) and in the log.
    const approved = app.db.all<{ id: string; marketplace: string }>("SELECT l.id, l.marketplace FROM approval_decisions d JOIN listings l ON l.id = d.listing_id WHERE d.id IN (SELECT value FROM json_each(?)) AND l.status NOT IN ('published_verified','published_manual','needs_reconciliation')", JSON.stringify(result.decisionIds));
    const listings = approved.filter((l) => adapterForApp(app, l.marketplace).publishOnApproval?.());
    if (!listings.length) return result;
    for (const l of listings) {
      const name = adapterForApp(app, l.marketplace).displayName;
      publishListing(app, l.id, 'system').then(
        (r) => app.log.info(`Auto-published to ${name} after approval`, { listingId: l.id, url: r.externalUrl }),
        (err) => app.log.error(`Auto-publish to ${name} failed`, { listingId: l.id, err: errorMessage(err) }),
      );
    }
    return { ...result, autoPublishing: listings.map((l) => l.id) };
  });

  s.get('/api/plans', async () => {
    const tz = app.settings.get('general').timezone;
    return listPlans(app).map((p) => ({ ...p, nextRun: nextSlot(p, app.clock.now(), tz)?.toISOString() ?? null, runs: app.db.all('SELECT id, slot, trigger, status, products_created, items_skipped, cost_usd, batch_id, notes, started_at, finished_at FROM plan_runs WHERE plan_id = ? ORDER BY created_at DESC LIMIT 20', p.id).map((r) => ({ ...(r as object), notes: json((r as { notes: string }).notes, []) })) }));
  });
  s.post('/api/plans', async (req) => createPlan(app, req.body));
  s.patch('/api/plans/:id', async (req) => updatePlan(app, (req.params as P).id, req.body));
  s.delete('/api/plans/:id', async (req) => {
    deletePlan(app, (req.params as P).id);
    return { ok: true };
  });
  s.post('/api/plans/:id/run', async (req) => ({ planRunId: runPlanNow(app, (req.params as P).id) }));
  // "What would the next run make?" (owner, 2026-12-05: "scheduler more robust"): the same choice a run makes, with
  // nothing made. Ideas are scored here when their score is over a day old, exactly as a real run would.
  s.get('/api/plans/:id/preview', async (req) => {
    const plan = getPlan(app, (req.params as P).id);
    const r = selectCandidates(app, plan);
    return { considered: r.considered, notes: r.notes, picked: r.picked.map((c) => ({ id: c.id, title: c.title, productType: c.productType, category: c.category, score: c.score })) };
  });
  s.get('/api/scheduler/health', async () => schedulerHealth(app));

  // Totals of things made since each of the given moments (the page sends the start of today, this week and this month in its own time zone).
  s.get('/api/made-counts', async (req) => {
    const since = String((req.query as Q).since ?? '').split(',').filter(Boolean).slice(0, 10);
    return since.map((iso) => {
      const d = new Date(iso);
      if (Number.isNaN(d.getTime())) return 0;
      return app.db.value<number>(`SELECT count(*) FROM product_versions WHERE status IN (${MADE_STATUSES}) AND created_at >= ?`, d.toISOString()) ?? 0;
    });
  });

  s.get('/api/calendar', async (req) => {
    const q = req.query as Q;
    const from = new Date(q.from ?? new Date(Date.now() - 14 * 86_400_000).toISOString());
    const to = new Date(q.to ?? new Date(Date.now() + 31 * 86_400_000).toISOString());
    const tz = app.settings.get('general').timezone;
    const runs = app.db.all("SELECT r.id, r.slot, r.trigger, r.status, r.products_created, r.items_skipped, r.batch_id, r.created_at, p.name AS plan FROM plan_runs r JOIN production_plans p ON p.id = r.plan_id WHERE (r.slot >= ? AND r.slot <= ?) OR (r.slot LIKE 'manual:%' AND r.created_at >= ?) ORDER BY r.slot", from.toISOString(), to.toISOString(), from.toISOString());
    const upcoming: { plan: string; at: string }[] = [];
    for (const p of listPlans(app).filter((x) => x.enabled)) {
      for (const sl of dueSlots(p, to, tz, Math.ceil((to.getTime() - Date.now()) / 86_400_000))) if (sl > app.clock.now() && sl >= from) upcoming.push({ plan: p.name, at: sl.toISOString() });
    }
    const seasonal = app.db.all<{ id: string; title: string; seasonal_months: string; status: string }>("SELECT id, title, seasonal_months, status FROM opportunities WHERE seasonal_months <> '[]' AND status NOT IN ('archived','rejected')").map((o) => ({ ...o, seasonal_months: json<number[]>(o.seasonal_months, []) }));
    // Everything the factory finished making in this window, before anyone passed or rejected it (failed production is not counted).
    const made = app.db.all<{ created_at: string }>(`SELECT created_at FROM product_versions WHERE status IN (${MADE_STATUSES}) AND created_at >= ? AND created_at <= ?`, from.toISOString(), to.toISOString()).map((r) => r.created_at);
    return { from: from.toISOString(), to: to.toISOString(), timezone: tz, runs, made, upcoming: upcoming.sort((a, b) => a.at.localeCompare(b.at)), seasonal, note: 'Scheduled runs only happen while the app is running. Runs missed while the computer was off or asleep are recorded; the most recent one is caught up when the app starts.' };
  });
}
