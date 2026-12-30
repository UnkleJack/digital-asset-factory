import type { AppContext } from '../../app/context.ts';
import { getProduct, getVersion, getSpec, listingsForVersion, updateVersion } from '../../db/repos.ts';
import { json } from '../../db/sqlite.ts';
import { newId } from '../../core/ids.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { createVersion } from '../specification/service.ts';
import { startPipeline } from '../../jobs/pipeline.ts';
import { refreshBatch, addToBatch, batchesContaining } from './batches.ts';
import { clearHold } from './holds.ts';
import { endSetAside, dropOpenNotes } from './setAside.ts';
import { recordDecision, safely } from '../records/service.ts';

/*
 * "Start over" (owner, 2026-12-14), on Batch approval's Reject popup, for a product that keeps failing and where no
 * single part can be named ("it continually fails, so it needs to go back to the drawing board and start over").
 *
 * Step 1, startOver: rejects the version. No reason is needed and nothing is checked by the AI. It IS a rejection: a
 * 'rejected' decision row is written, so it counts in the stats and the version shows on Rework under "Rejected by
 * you". The row is marked started_over, which keeps it out of everything the AI reads (the recent-notes brief, the
 * Notes for the AI list and the research digest's history), because it names no part and would only teach the AI that
 * the whole product type is bad. The optional note is a record for the owner only.
 *
 * Step 2, startFresh: the Start over window shows why the product kept failing (failureHistory) next to its design
 * and paper settings. "Start fresh" makes a new version with whatever settings are chosen (changing nothing is fine),
 * a new random seed, and words the AI writes again from the brief (nothing is copied from the old version). Closing
 * the window without it leaves the rejected version on Rework, where it can be fixed later.
 */

export function startOver(app: AppContext, itemId: string, noteRaw = '', actor: AuditActor = 'user'): { decisionId: string; versionId: string; droppedNotes: number } {
  const item = app.db.get<{ id: string; batch_id: string; version_id: string }>('SELECT id, batch_id, version_id FROM approval_items WHERE id = ?', itemId);
  if (!item) throw notFound('Batch item', itemId);
  const version = getVersion(app.db, item.version_id);
  const product = getProduct(app.db, version.product_id);
  if (product.current_version_id !== version.id) throw conflict("There's a newer version of this product, so this one can't be decided any more. Look at the newest one instead.");
  if (version.status === 'in_progress') throw conflict("It's still being made. Try again when it's finished.");
  if (version.status === 'rejected') throw conflict('You already rejected this version.');
  const note = noteRaw.trim().slice(0, 2000);
  const now = new Date().toISOString();
  const decisionId = newId('apd');
  let droppedNotes = 0;
  app.db.tx(() => {
    app.db.insert('approval_decisions', { id: decisionId, item_id: item.id, version_id: version.id, decision: 'rejected', notes: note, started_over: 1, decided_by: actor, decided_at: now });
    app.db.run("UPDATE approval_decisions SET invalidated_at = ?, invalidated_reason = 'Version rejected' WHERE version_id = ? AND decision = 'approved' AND invalidated_at IS NULL", now, version.id);
    updateVersion(app.db, version.id, { status: 'rejected' });
    droppedNotes = dropOpenNotes(app, version.id, 'Started over', now);
    audit(app.db, actor, 'approval.started_over', 'version', version.id, { note, droppedNotes });
  });
  clearHold(app, version.id, actor, 'decided');
  endSetAside(app, version.id);
  refreshBatch(app, item.batch_id);
  safely(app, 'your decision', () => recordDecision(app, version.id, { kept: false, why: note, by: actor === 'user' ? 'you' : 'app', when: now }));
  return { decisionId, versionId: version.id, droppedNotes };
}

export function startFresh(app: AppContext, versionId: string, input: { designSystemId?: string; paper?: Record<string, unknown> } = {}, actor: AuditActor = 'user'): { newVersionId: string } {
  const version = getVersion(app.db, versionId);
  if (!app.db.value("SELECT 1 FROM approval_decisions WHERE version_id = ? AND decision = 'rejected' AND started_over = 1", versionId)) throw validation('Start fresh only works right after you press Start over in Review.');
  const markets = listingsForVersion(app.db, versionId).map((l) => l.marketplace);
  let nextId = '';
  app.db.tx(() => {
    // No content and no notes: the AI writes the words again from the brief. createVersion checks this is still the current version.
    nextId = createVersion(app, { origin: 'regenerate', fromVersionId: versionId, changeNote: 'Started over', specChanges: { newSeed: true, ...(input.designSystemId && { designSystemId: input.designSystemId }), ...(input.paper && { paper: input.paper as never }) } }, actor).id;
    // createVersion marks the old version superseded; it was rejected, so keep saying so.
    updateVersion(app.db, versionId, { status: 'rejected' });
    audit(app.db, actor, 'approval.started_fresh', 'version', nextId, { from: versionId, designSystemId: input.designSystemId ?? null, paper: input.paper ?? null });
  });
  startPipeline(app, nextId, { marketplaces: markets.length ? markets : undefined });
  for (const b of batchesContaining(app, versionId)) addToBatch(app, b, nextId);
  return { newVersionId: nextId };
}

export type FailureRow = {
  versionNo: number;
  versionId: string;
  status: string;
  madeAt: string;
  changeNote: string;
  /** Failed QA checks from the version's latest check run, with each check's own message. */
  qa: { check: string; severity: 'hard' | 'warning'; message: string }[];
  /** The error recorded when making the version crashed. */
  error: string | null;
  /** What you decided on it (not approvals), with your note. */
  decisions: { decision: string; notes: string; startedOver: boolean; at: string }[];
  /** Notes the AI had a tip about, with the tip. */
  refused: { text: string; message: string; at: string }[];
  /** True when nothing above was recorded for this version. */
  nothingRecorded: boolean;
};

/** Every version of the product, newest first, with only what the app actually recorded about how it went wrong. */
export function failureHistory(app: AppContext, versionId: string): { productTitle: string; productType: string; settings: { designSystemId: string; paper: Record<string, unknown> }; rows: FailureRow[] } {
  const version = getVersion(app.db, versionId);
  const product = getProduct(app.db, version.product_id);
  const spec = getSpec(app.db, version.spec_id);
  const versions = app.db.all<{ id: string; version_no: number; status: string; created_at: string; change_note: string; error: string | null }>('SELECT id, version_no, status, created_at, change_note, error FROM product_versions WHERE product_id = ? ORDER BY version_no DESC', product.id);
  const rows = versions.map((v): FailureRow => {
    const qa = app.db.all<{ check_code: string; severity: 'hard' | 'warning'; message: string }>(
      `SELECT r.check_code, r.severity, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id
        WHERE q.version_id = ? AND r.passed = 0 AND q.started_at = (SELECT max(q2.started_at) FROM qa_runs q2 WHERE q2.version_id = q.version_id AND q2.kind = q.kind)
        ORDER BY r.severity = 'hard' DESC, r.check_code`, v.id,
    ).map((r) => ({ check: r.check_code, severity: r.severity, message: r.message }));
    const decisions = app.db.all<{ decision: string; notes: string; started_over: number; decided_at: string }>(
      "SELECT decision, notes, started_over, min(decided_at) AS decided_at FROM approval_decisions WHERE version_id = ? AND decision <> 'approved' GROUP BY decision, notes, started_over ORDER BY decided_at", v.id,
    ).map((d) => ({ decision: d.decision, notes: d.notes, startedOver: d.started_over === 1, at: d.decided_at }));
    // Tips given in a popup (kept in the audit log since 2026-12-14), and old notes refused from the waiting line.
    const now = app.db.all<{ details: string; at: string }>("SELECT details, at FROM audit_events WHERE action = 'reason.refused' AND entity_type = 'version' AND entity_id = ? ORDER BY at", v.id)
      .map((r) => { const d = json<{ text?: string; message?: string }>(r.details, {}); return { text: d.text ?? '', message: d.message ?? '', at: r.at }; });
    const queued = app.db.all<{ text: string; message: string; created_at: string }>(
      `SELECT text, message, created_at FROM reason_queue WHERE message IS NOT NULL AND message <> '' AND status IN ('refused','dismissed')
        AND kind NOT IN ('lesson','dismiss','variation') AND (target = ? OR target IN (SELECT id FROM approval_items WHERE version_id = ?)) ORDER BY created_at`, v.id, v.id,
    ).map((r) => ({ text: r.text, message: r.message, at: r.created_at }));
    const refused = [...now, ...queued].sort((a, b) => a.at.localeCompare(b.at));
    const error = v.error?.trim() ? v.error : null;
    return { versionNo: v.version_no, versionId: v.id, status: v.status, madeAt: v.created_at, changeNote: v.change_note, qa, error, decisions, refused, nothingRecorded: !qa.length && !error && !decisions.length && !refused.length };
  });
  return { productTitle: product.title, productType: product.product_type, settings: { designSystemId: spec.design_system_id, paper: spec.paper as unknown as Record<string, unknown> }, rows };
}
