// The Rework workbench (owner, 2026-12-05: "rework the Rework page"; decided: a fix-it workbench with one-click
// Regenerate, Edit, Variation and Discard, and Mark fixed happening by itself once a new version passes and is approved).
import type { AppContext } from '../../app/context.ts';
import { getProduct, getVersion, listingsForVersion } from '../../db/repos.ts';
import { conflict, notFound } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { createVersion } from '../specification/service.ts';
import { startPipeline } from '../../jobs/pipeline.ts';
import { addToBatch, batchesContaining, createBatch } from './batches.ts';
import { createVariation, setProductStatus } from '../bundling/service.ts';
import { markFixed, reworkList } from './rework.ts';
import { productType } from '../producttypes/registry.ts';
import { remakeChanges } from './remakeSettings.ts';

/**
 * Makes a new version of the product from the Fix page and starts producing it. With notes, the notes (plus the
 * boxes drawn on the pages, already in them) guide the next version, like Send back in Review. Without notes it is a
 * fresh try with a new seed, like Send back with no note. The new version goes into the review batch the old one was in, or a new
 * "Remake" batch, so it shows up in Review. The Fix item stays on the list until that version is approved.
 */
export function reworkRegenerate(app: AppContext, versionId: string, notes = '', actor: AuditActor = 'user', params?: Record<string, unknown>): { newVersionId: string } {
  const old = getVersion(app.db, versionId);
  const product = getProduct(app.db, old.product_id);
  if (product.status !== 'active') throw conflict('This product is in the archive. Open it from Products and press Restore, then try again.');
  if (!product.current_version_id) throw notFound('Current version of', product.title);
  const current = getVersion(app.db, product.current_version_id);
  if (current.status === 'in_progress') throw conflict("A newer version of this product is being made right now. It comes to Review when it's ready.");
  const text = notes.trim().slice(0, 4000);
  const withSettings = (newSeed: boolean) => remakeChanges(newSeed, params);
  const next = text.length >= 3
    // On kinds whose pages come from a random seed and not from AI-written words (mandalas, mazes, patterns...), the note
    // only reaches the listing, so keeping the seed would draw the same pages again. Roll new ones (owner, 2026-12-09).
    ? createVersion(app, { origin: 'revision', fromVersionId: current.id, revisionNotes: text, changeNote: 'Remade with your note', ...withSettings(!productType(product.product_type).aiContent) }, actor)
    : createVersion(app, { origin: 'regenerate', fromVersionId: current.id, changeNote: 'Remade: fresh try', ...withSettings(true) }, actor);
  const markets = listingsForVersion(app.db, current.id).map((l) => l.marketplace);
  startPipeline(app, next.id, { marketplaces: markets.length ? markets : undefined });
  const batches = batchesContaining(app, current.id);
  // A product that was never on the Rework list (the product page's "Redo with a note" on a finished product) and is
  // in no batch gets a "Redo" batch, so Batch approval doesn't call it rework.
  const onRework = old.status === 'failed' || old.status === 'qa_failed' || !!app.db.value("SELECT 1 FROM approval_decisions WHERE version_id = ? AND decision IN ('rejected','revision_requested','regenerate_requested')", old.id);
  const targets = batches.length ? batches : [createBatch(app, `Remake: ${product.title}`.slice(0, 120), 'manual')];
  for (const b of targets) addToBatch(app, b, next.id);
  audit(app.db, actor, 'rework.regenerated', 'version', next.id, { from: versionId, withNotes: text.length >= 3 });
  return { newVersionId: next.id };
}

/** Discard: archive the product (nothing is deleted; it can be restored in the library) and take it off the Rework list. */
export function reworkDiscard(app: AppContext, versionId: string, actor: AuditActor = 'user'): { productId: string } {
  const v = getVersion(app.db, versionId);
  // One card per product on the Fix page, so letting it go covers its older versions too.
  const { machine, yours } = reworkList(app, { productId: v.product_id });
  setProductStatus(app, v.product_id, 'archived', actor);
  for (const i of [...machine, ...yours]) markFixed(app, i.versionId, true, actor);
  markFixed(app, versionId, true, actor);
  return { productId: v.product_id };
}

/**
 * Called when a version is approved: every earlier version of the same product still waiting on the Rework page is
 * marked fixed, by the system, because a newer version passed QA and was approved. Returns how many were marked.
 */
export function fixEarlierVersions(app: AppContext, approvedVersionId: string): number {
  const v = getVersion(app.db, approvedVersionId);
  const waiting = app.db.all<{ id: string }>(
    `SELECT v.id FROM product_versions v WHERE v.product_id = ? AND v.version_no < ?
      AND NOT EXISTS (SELECT 1 FROM rework_marks m WHERE m.version_id = v.id)
      AND (v.status IN ('failed','qa_failed') OR EXISTS (SELECT 1 FROM approval_decisions d WHERE d.version_id = v.id AND d.decision IN ('rejected','revision_requested','regenerate_requested')))`,
    v.product_id, v.version_no,
  );
  const now = new Date().toISOString();
  for (const w of waiting) app.db.run("INSERT OR IGNORE INTO rework_marks (version_id, marked_at, marked_by) VALUES (?, ?, 'auto')", w.id, now);
  if (waiting.length) audit(app.db, 'system', 'rework.fixed_by_approval', 'version', approvedVersionId, { fixed: waiting.map((w) => w.id) });
  return waiting.length;
}

/** What Make variation sends: the same fields as createVariation, plus an optional note to the AI. */
export type VariationRequest = Omit<Parameters<typeof createVariation>[2], 'note' | 'edition'>;

/** Makes a variation and puts it in its own review batch, so it shows up in Batch approval. */
export function variationForReview(app: AppContext, productId: string, input: VariationRequest, note = '', actor: AuditActor = 'user'): { productId: string; versionId: string; axes: string[]; batchId: string } {
  const r = createVariation(app, productId, { ...input, note }, actor);
  const batchId = createBatch(app, `Variation — ${getProduct(app.db, r.productId).title}`.slice(0, 120), 'manual');
  addToBatch(app, batchId, r.versionId);
  return { ...r, batchId };
}
