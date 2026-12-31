import type { AppContext } from '../../app/context.ts';
import { fixEarlierVersions } from './workbench.ts';
import { getProduct, getVersion, listingsForVersion, updateVersion, nameOf } from '../../db/repos.ts';
import { productType } from '../producttypes/registry.ts';
import { remakeChanges } from './remakeSettings.ts';
import { json } from '../../db/sqlite.ts';
import { MARKETPLACE_LABELS, type Marketplace } from '../../core/marketplaces.ts';
import { createVersion } from '../specification/service.ts';
import { startPipeline } from '../../jobs/pipeline.ts';
import { addToBatch, refreshBatch, batchesContaining } from './batches.ts';
import { fingerprintFor, activeApproval } from '../publishing/service.ts';
import { qaReport } from '../qa/service.ts';
import { latestQaResults, openWarnings, warningsCleared } from './warnings.ts';
import { newId } from '../../core/ids.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { onProductFinished } from '../packing/service.ts';
import { completeTasksForVersion } from '../arcade/workspace.ts';
import { attachBoxes, boxesText, boxesForDecision } from './reviewBoxes.ts';
import { withProfit } from '../listing/service.ts';
import { holdFor, clearHold } from './holds.ts';
import { setAsideFor, endSetAside } from './setAside.ts';
import { whyAgain } from './reviewList.ts';
import { recordDecision, safely } from '../records/service.ts';
import { recordBook } from '../records/books.ts';

export { holdForResearch, releaseHold, listHolds } from './holds.ts';
export { setAside, putBack, listSetAside } from './setAside.ts';
export { startOver, startFresh, failureHistory } from './startOver.ts';

export type Decision = 'approved' | 'rejected' | 'revision_requested' | 'regenerate_requested';

/** Batches, newest first. `open` hides batches that are fully decided, unless a status is chosen. */
export function listBatches(app: AppContext, opts: { status?: string; open?: boolean; limit?: number } = {}) {
  const where = opts.status ? 'WHERE b.status = ?' : opts.open ? "WHERE b.status IN ('collecting','ready_for_review')" : '';
  const args = opts.status ? [opts.status] : [];
  const total = app.db.value<number>(`SELECT count(*) FROM approval_batches b ${where}`, ...args) ?? 0;
  const rows = app.db.all<Record<string, unknown>>(`SELECT b.*, (SELECT count(*) FROM approval_items i WHERE i.batch_id = b.id) AS items,
      (SELECT count(*) FROM approval_items i JOIN product_versions v ON v.id = i.version_id WHERE i.batch_id = b.id AND v.status = 'ready' AND NOT EXISTS (SELECT 1 FROM research_holds h WHERE h.version_id = v.id) AND NOT EXISTS (SELECT 1 FROM set_aside s WHERE s.version_id = v.id)) AS awaiting,
      (SELECT count(*) FROM approval_items i JOIN product_versions v ON v.id = i.version_id WHERE i.batch_id = b.id AND v.status = 'ready' AND EXISTS (SELECT 1 FROM research_holds h WHERE h.version_id = v.id) AND NOT EXISTS (SELECT 1 FROM set_aside s WHERE s.version_id = v.id)) AS held,
      (SELECT count(*) FROM approval_items i WHERE i.batch_id = b.id AND EXISTS (SELECT 1 FROM set_aside s WHERE s.version_id = i.version_id)) AS aside
    FROM approval_batches b ${where} ORDER BY b.created_at DESC LIMIT ?`, ...args, opts.limit ?? 200);
  return { rows, total };
}

export { latestQaResults, openWarnings, warningsCleared } from './warnings.ts';

export function itemDetail(app: AppContext, itemId: string) {
  const item = app.db.get<{ id: string; batch_id: string; product_id: string; version_id: string; added_at: string }>('SELECT * FROM approval_items WHERE id = ?', itemId);
  if (!item) throw notFound('Batch item', itemId);
  const product = getProduct(app.db, item.product_id);
  const version = getVersion(app.db, item.version_id);
  const assets = app.assets.forVersion(version.id);
  const qa = qaReport(app, version.id);
  const qaResults = latestQaResults(app, version.id);
  const score = product.opportunity_id ? app.db.get<Record<string, unknown>>('SELECT score, confidence, outcome, factors, created_at FROM opportunity_scores WHERE opportunity_id = ? ORDER BY created_at DESC LIMIT 1', product.opportunity_id) : undefined;
  const cost = app.db.get<{ total: number | null; unknown: number; runs: number }>("SELECT sum(cost_usd) AS total, sum(CASE WHEN cost_basis = 'unknown' AND status = 'succeeded' THEN 1 ELSE 0 END) AS unknown, count(*) AS runs FROM generation_runs WHERE version_id = ?", version.id)!;
  const listings = listingsForVersion(app.db, version.id).map((l) => ({ ...withProfit(app, l), approval: activeApproval(app, l), fingerprint: fingerprintFor(version.deliverable_hash, l) }));
  const decisions = app.db.all<{ id: string; decision: string; marketplace: string | null; listing_id: string | null; notes: string; started_over: number; decided_by: string; decided_at: string; invalidated_at: string | null; invalidated_reason: string | null }>('SELECT id, decision, marketplace, listing_id, notes, started_over, decided_by, decided_at, invalidated_at, invalidated_reason FROM approval_decisions WHERE version_id = ? ORDER BY decided_at DESC', version.id)
    .map((d) => ({ ...d, boxes: boxesForDecision(app, d.id) }));
  const members = product.product_type === 'bundle' ? (json<{ members?: unknown[] }>(app.db.value<string>('SELECT params FROM product_specs WHERE id = ?', version.spec_id), {}).members ?? []) : [];
  return {
    item,
    product: { ...product, category: nameOf(app.db, 'categories', product.category_id), audience: nameOf(app.db, 'audiences', product.audience_id), theme: nameOf(app.db, 'themes', product.theme_id) },
    version: { ...version, content: undefined },
    current: product.current_version_id === version.id,
    again: whyAgain(app, product.id, version.version_no),
    previews: assets.filter((a) => a.role === 'preview').map((a) => ({ id: a.id, page: (a.page_index ?? 0) + 1 })),
    listingImages: assets.filter((a) => a.role === 'listing_image').map((a) => a.id),
    files: assets.filter((a) => a.role === 'deliverable').map((a) => ({ id: a.id, name: a.rel_path.split('/').pop(), kind: a.kind, bytes: a.size_bytes, pages: a.page_count })),
    bundleMembers: members,
    qa: { status: version.qa_status, runs: qa.map((r) => ({ id: r.id, kind: r.kind, status: r.status, hard: r.hard_failures, warnings: r.warnings, at: r.started_at })), failures: qaResults.filter((r) => !r.passed && r.severity === 'hard'), warnings: qaResults.filter((r) => !r.passed && r.severity === 'warning') },
    score: score ? { score: score.score, confidence: score.confidence, outcome: score.outcome, factors: json(score.factors, []), at: score.created_at } : null,
    cost: { estimatedUsd: cost.total, runs: cost.runs, unknownCostRuns: cost.unknown, basis: 'Estimated from the price table in Settings; not a provider invoice.' },
    provenance: version.content_provenance,
    listings,
    hold: holdFor(app, version.id),
    setAside: setAsideFor(app, version.id),
    decisions,
    warningsCleared: warningsCleared(app, version.id),
    acceptedWarnings: app.db.all<{ at: string; details: string }>("SELECT at, details FROM audit_events WHERE action = 'approval.warnings_accepted' AND entity_id = ? ORDER BY at DESC", version.id)
      .map((r) => ({ at: r.at, ...json<{ warnings?: { check: string; message: string }[]; notes?: string }>(r.details, {}) })),
    history: app.db.all('SELECT id, version_no, origin, status, qa_status, change_note, revision_notes, created_at FROM product_versions WHERE product_id = ? ORDER BY version_no DESC', product.id),
  };
}

export function batchDetail(app: AppContext, batchId: string) {
  const batch = app.db.get<Record<string, unknown>>('SELECT * FROM approval_batches WHERE id = ?', batchId);
  if (!batch) throw notFound('Batch', batchId);
  const items = app.db.all<{ id: string }>('SELECT id FROM approval_items WHERE batch_id = ? ORDER BY added_at', batchId);
  return { batch, items: items.map((i) => itemDetail(app, i.id)) };
}

/** Why a version that isn't waiting for a decision can't be approved. */
const notApprovable = (status: string) => ({
  rejected: "You rejected this version, so it can't be approved. Remake it from Fix to get a new one.",
  failed: "This one broke before it was finished, so it can't be approved. It's on the Fix list with the reason.",
  qa_failed: "An automatic check stopped this one, so it can't be approved. It's on the Fix list with the reason.",
  superseded: "There's a newer version of this product. Look at that one instead.",
})[status] ?? "This one isn't ready to approve yet.";
/** Listing fields as the owner says them. */
const FIELD_WORDS: Record<string, string> = { title: 'the title', description: 'the description', tags: 'the tags', price: 'the price', images: 'the pictures', files: 'the files' };

type DecideInput = { decision: Decision; marketplaces?: string[]; notes?: string; acceptWarnings?: boolean; warningNote?: string; boxIds?: string[]; /** Settings changed next to a Send back note (page count, detail...). */ params?: Record<string, unknown> };

/** Any decision ends a "Hold for research" or a "Set aside" on the item. If the decision is refused, both stay. */
export function decide(app: AppContext, itemId: string, input: DecideInput, actor: AuditActor = 'user'): { decisionIds: string[]; newVersionId?: string } {
  const result = decideNow(app, itemId, input, actor);
  const versionId = app.db.value<string>('SELECT version_id FROM approval_items WHERE id = ?', itemId);
  if (versionId) clearHold(app, versionId, actor, 'decided');
  // Deciding a set-aside item (opened from the Set aside list) brings it back under the normal rules.
  if (versionId) endSetAside(app, versionId);
  if (versionId) {
    const when = app.db.value<string>('SELECT decided_at FROM approval_decisions WHERE id = ?', result.decisionIds[0]);
    safely(app, 'your decision', () => recordDecision(app, versionId, { kept: input.decision === 'approved', why: (input.notes ?? '').trim(), by: actor === 'user' ? 'you' : 'app', when }));
    if (input.decision === 'approved') safely(app, 'what went into the set', () => recordBook(app, versionId, { when }));
  }
  // A newer version passed QA and is approved: its older versions leave the Rework page by themselves.
  if (versionId && input.decision === 'approved') fixEarlierVersions(app, versionId);
  return result;
}

function decideNow(app: AppContext, itemId: string, input: DecideInput, actor: AuditActor): { decisionIds: string[]; newVersionId?: string } {
  const item = app.db.get<{ id: string; batch_id: string; product_id: string; version_id: string }>('SELECT * FROM approval_items WHERE id = ?', itemId);
  if (!item) throw notFound('Batch item', itemId);
  const product = getProduct(app.db, item.product_id);
  const version = getVersion(app.db, item.version_id);
  if (product.current_version_id !== version.id) throw conflict("There's a newer version of this product, so this one can't be decided any more. Look at the newest one instead.");
  if (version.status === 'in_progress') throw conflict("It's still being made. Try again when it's finished.");
  const notes = (input.notes ?? '').trim().slice(0, 4000);
  const now = new Date().toISOString();
  const ids: string[] = [];

  if (input.decision === 'approved') {
    if (version.qa_status === 'failed' || version.qa_status === 'pending') throw validation(version.qa_status === 'failed' ? "An automatic check stopped this one, so it can't be approved. It's on the Fix list with the reason." : "The automatic checks haven't finished on this one, so it can't be approved yet.");
    if (!['ready', 'approved'].includes(version.status)) throw validation(notApprovable(version.status));
    if (!version.deliverable_hash) throw validation("Its download files aren't built yet, so it can't be approved. Press Repackage on the product's page, or wait for production to finish.");
    // Yellow flags block approval until you look at them and tick the box that accepts them.
    const warnings = openWarnings(app, version.id);
    const hasWarnings = warnings.length > 0 || version.qa_status === 'passed_with_warnings';
    if (hasWarnings && input.acceptWarnings !== true) throw validation(`${warnings.length ? `${warnings.length} thing${warnings.length === 1 ? ' needs' : 's need'}` : 'Something here needs'} a look first. Fix ${warnings.length === 1 ? 'it' : 'them'}, or tick the box that says you're fine with ${warnings.length === 1 ? 'it' : 'them'}, then approve.`);
    const accepted = hasWarnings ? warnings.map((w) => ({ check: w.check_code, message: w.message })) : undefined;
    const listings = listingsForVersion(app.db, version.id).filter((l) => !input.marketplaces?.length || input.marketplaces.includes(l.marketplace));
    if (!listings.length) throw validation('Tick at least one shop to sell it on.');
    const bad = listings.filter((l) => l.status === 'invalid' || l.validation.issues.length);
    if (bad.length) throw validation(`${bad.map((l) => `The ${MARKETPLACE_LABELS[l.marketplace as Marketplace] ?? l.marketplace} listing breaks that shop's rules: ${[...new Set(l.validation.issues.map((i) => FIELD_WORDS[i.field] ?? i.field))].join(' and ')}.`).join(' ')} Edit the listing, or untick that shop.`);
    app.db.tx(() => {
      for (const l of listings) {
        const fp = fingerprintFor(version.deliverable_hash, l);
        if (app.db.get("SELECT 1 FROM approval_decisions WHERE listing_id = ? AND fingerprint = ? AND decision = 'approved' AND invalidated_at IS NULL", l.id, fp)) continue;
        const id = newId('apd');
        app.db.insert('approval_decisions', { id, item_id: item.id, version_id: version.id, listing_id: l.id, marketplace: l.marketplace, decision: 'approved', fingerprint: fp, notes, decided_by: actor, decided_at: now });
        ids.push(id);
      }
      updateVersion(app.db, version.id, { status: 'approved' });
      audit(app.db, actor, 'approval.approved', 'version', version.id, { listings: listings.map((l) => l.id), marketplaces: listings.map((l) => l.marketplace), notes, ...(accepted && { acceptedWarnings: accepted }) });
      // The warning note stays here (not in the decision notes) so it isn't fed into generation prompts as style advice.
      if (accepted) audit(app.db, actor, 'approval.warnings_accepted', 'version', version.id, { warnings: accepted, notes: (input.warningNote ?? '').trim().slice(0, 2000) });
    });
    refreshBatch(app, item.batch_id);
    onProductFinished(app, version.id, 'approved');
    // HAPPY DAFFY: an arcade task whose asset this is completes now, whichever screen approved it.
    completeTasksForVersion(app, version.id);
    return { decisionIds: ids };
  }

  if (input.decision === 'rejected') {
    // Everything turned away gets a reason, so the Factory can learn from it (owner, 2026-11-09).
    if (notes.length < 3) throw validation("Say why you're rejecting it: which part is wrong, and what's wrong with it.");
    const id = newId('apd');
    app.db.tx(() => {
      app.db.insert('approval_decisions', { id, item_id: item.id, version_id: version.id, decision: 'rejected', notes, decided_by: actor, decided_at: now });
      attachBoxes(app, input.boxIds ?? [], id, version.id);
      app.db.run("UPDATE approval_decisions SET invalidated_at = ?, invalidated_reason = 'Version rejected' WHERE version_id = ? AND decision = 'approved' AND invalidated_at IS NULL", now, version.id);
      updateVersion(app.db, version.id, { status: 'rejected' });
      audit(app.db, actor, 'approval.rejected', 'version', version.id, { notes });
    });
    refreshBatch(app, item.batch_id);
    return { decisionIds: [id] };
  }

  if (input.decision === 'revision_requested' && notes.length < 3) throw validation('Write a few words on what should change, so the next version can fix it.');
  const id = newId('apd');
  app.db.insert('approval_decisions', { id, item_id: item.id, version_id: version.id, decision: input.decision, notes, decided_by: actor, decided_at: now });
  attachBoxes(app, input.boxIds ?? [], id, version.id);
  // What the picture-reading AI saw in each box (or just where the box is, while it waits) goes to the next version too.
  const boxed = boxesText(app, input.boxIds ?? []);
  const withBoxes = boxed ? `${notes}${notes ? '\n' : ''}${boxed}` : notes;
  const markets = listingsForVersion(app.db, version.id).map((l) => l.marketplace);
  const next = input.decision === 'revision_requested'
    // Seed-drawn kinds (mandala, maze, patterns...): the notes only reach the listing, so keeping the seed would draw the
    // same pages again. Roll new ones, like Redo with a note (owner, 2026-12-09).
    ? createVersion(app, { origin: 'revision', fromVersionId: version.id, revisionNotes: withBoxes, changeNote: 'Returned for revision', ...remakeChanges(!productType(getProduct(app.db, version.product_id).product_type).aiContent, input.params) }, actor)
    : createVersion(app, { origin: 'regenerate', fromVersionId: version.id, changeNote: withBoxes || 'Regenerated', ...remakeChanges(true, input.params) }, actor);
  startPipeline(app, next.id, { marketplaces: markets });
  for (const b of new Set([item.batch_id, ...batchesContaining(app, version.id)])) addToBatch(app, b, next.id);
  return { decisionIds: [id], newVersionId: next.id };
}

export function editVersion(app: AppContext, versionId: string, input: { content?: unknown; params?: Record<string, unknown>; paper?: Record<string, unknown>; designSystemId?: string; note?: string; aiAssist?: { model: string; generationRunIds: string[]; note: string } }, actor: AuditActor = 'user'): { newVersionId: string } {
  const version = getVersion(app.db, versionId);
  if (version.status === 'in_progress') throw conflict("It's being made right now. Edit it once it's done.");
  if (input.content === undefined && !input.params && !input.paper && !input.designSystemId) throw validation("You didn't change anything, so there's nothing to save.");
  const specChanges = input.params || input.paper || input.designSystemId ? { params: input.params, paper: input.paper as never, designSystemId: input.designSystemId } : undefined;
  const next = createVersion(app, { origin: 'edit', fromVersionId: versionId, changeNote: input.note ?? 'Edited', content: input.content, aiAssist: input.content !== undefined ? input.aiAssist : undefined, copyContent: input.content === undefined && !input.params, specChanges }, actor);
  const markets = listingsForVersion(app.db, versionId).map((l) => l.marketplace);
  startPipeline(app, next.id, { marketplaces: markets.length ? markets : undefined });
  for (const b of batchesContaining(app, versionId)) addToBatch(app, b, next.id);
  return { newVersionId: next.id };
}
