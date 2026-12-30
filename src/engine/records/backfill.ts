import { statfsSync } from 'node:fs';
import type { AppContext } from '../../app/context.ts';
import { basename } from 'node:path';
import { conflict, errorMessage, validation } from '../../core/errors.ts';
import { json } from '../../db/sqlite.ts';
import { recordBook } from './books.ts';
import { recordDecision, recordPublication, recordVersionArtwork, slotOf, unrecordedPictures } from './service.ts';

/**
 * Records for pictures made before records existed (owner, 2026-12-30: yes, but the list is shown first). backfillPreview
 * only looks. startBackfill does it, and only when told how many pictures the list showed, so it can't run on a list
 * nobody has seen. It copies the pictures the app still has and what its logs say about them. Boxes the logs can't fill
 * stay empty, every step it adds says it was filled in later, and it never adds a step by a person.
 */
export interface BackfillProduct { productId: string; title: string; type: string; versions: number; pictures: number; records: number; missing: number; noSeed: number }
export interface BackfillPreview { products: BackfillProduct[]; pictures: number; records: number; missing: number; noSeed: number; bytes: number; freeBytes: number | null }

/** Room left on the disk afterwards. */
const SPARE_BYTES = 200 * 1024 * 1024;

export function backfillPreview(app: AppContext): BackfillPreview {
  const rows = new Map<string, BackfillProduct & { versionIds: Set<string>; keys: Set<string> }>();
  const keys = new Set<string>();
  let bytes = 0;
  for (const a of unrecordedPictures(app)) {
    const p = app.db.get<{ title: string; product_type: string }>('SELECT title, product_type FROM products WHERE id = ?', a.product_id)!;
    const row = rows.get(a.product_id!) ?? { productId: a.product_id!, title: p.title, type: p.product_type, versions: 0, pictures: 0, records: 0, missing: 0, noSeed: 0, versionIds: new Set<string>(), keys: new Set<string>() };
    rows.set(a.product_id!, row);
    if (!app.assets.exists(a)) {
      row.missing++;
      continue;
    }
    const imported = a.provenance.generator === 'imported';
    const key = imported && a.provenance.referenceId ? `import:${a.provenance.referenceId}` : `${a.product_id}/${slotOf(basename(a.rel_path))}`;
    if (!keys.has(key) && !app.db.get('SELECT 1 FROM image_records WHERE record_key = ?', key)) row.keys.add(key);
    keys.add(key);
    row.versionIds.add(a.version_id!);
    row.pictures++;
    if (!imported && (a.provenance.seed === undefined || a.provenance.seed === null)) row.noSeed++;
    bytes += a.size_bytes;
  }
  const products = [...rows.values()].map(({ versionIds, keys: k, ...r }) => ({ ...r, versions: versionIds.size, records: k.size }));
  const sum = (k: 'pictures' | 'records' | 'missing' | 'noSeed') => products.reduce((n, r) => n + r[k], 0);
  let freeBytes: number | null = null;
  try {
    const s = statfsSync(app.paths.imagesDir);
    freeBytes = s.bavail * s.bsize;
  } catch {
    // Not every disk says.
  }
  return { products, pictures: sum('pictures'), records: sum('records'), missing: sum('missing'), noSeed: sum('noSeed'), bytes, freeBytes };
}

export interface BackfillState { running: boolean; total: number; done: number; startedAt: string | null; finishedAt: string | null; failed: { what: string; error: string }[] }
const states = new WeakMap<object, BackfillState>();
export const backfillState = (app: AppContext): BackfillState => states.get(app.db) ?? { running: false, total: 0, done: 0, startedAt: null, finishedAt: null, failed: [] };

/** Makes the records. `seen` is the number of pictures on the list that was looked at. Resolves when it is finished. */
export function startBackfill(app: AppContext, o: { seen: number }): Promise<void> {
  if (backfillState(app).running) throw conflict('It is already making the records.');
  const plan = backfillPreview(app);
  if (plan.pictures !== o.seen) throw conflict(`The list has changed since you looked: it has ${plan.pictures} pictures now, not ${o.seen}. Look at it again first.`);
  if (plan.freeBytes !== null && plan.freeBytes < plan.bytes + SPARE_BYTES) throw validation(`The disk is too full: this needs about ${Math.ceil((plan.bytes + SPARE_BYTES) / 1048576)} MB free. Clear some space first.`);
  const state: BackfillState = { running: true, total: plan.pictures, done: 0, startedAt: new Date().toISOString(), finishedAt: null, failed: [] };
  states.set(app.db, state);
  const versions = [...new Set(unrecordedPictures(app).map((a) => a.version_id!))];
  return (async () => {
    try {
      for (const id of versions) {
        try {
          state.done += recordVersionArtwork(app, id, { filledInLater: true });
        } catch (err) {
          state.failed.push({ what: id, error: errorMessage(err) });
          app.log.warn('Could not make the record of an older picture', { version: id, err: errorMessage(err) });
        }
        // Lets the app answer the screen between products.
        await new Promise((r) => setImmediate(r));
      }
      // Every version, not only the ones above: a bundle has no pictures of its own, but posting it posted its products'.
      const said = app.db.all<{ id: string }>('SELECT v.id FROM product_versions v WHERE EXISTS (SELECT 1 FROM approval_decisions d WHERE d.version_id = v.id) OR EXISTS (SELECT 1 FROM listings l JOIN external_listings e ON e.listing_id = l.id WHERE l.version_id = v.id) ORDER BY v.created_at, v.version_no');
      for (const { id } of said) {
        try {
          replay(app, id);
        } catch (err) {
          state.failed.push({ what: id, error: errorMessage(err) });
          app.log.warn('Could not add an older decision to its records', { version: id, err: errorMessage(err) });
        }
        await new Promise((r) => setImmediate(r));
      }
    } finally {
      state.running = false;
      state.finishedAt = new Date().toISOString();
    }
  })();
}

/** What was decided and where it was posted, from the app's own logs. Anything already in the record is skipped. */
function replay(app: AppContext, versionId: string): void {
  const decisions = app.db.all<{ decision: string; notes: string; decided_by: string; decided_at: string }>('SELECT decision, notes, decided_by, min(decided_at) AS decided_at FROM approval_decisions WHERE version_id = ? GROUP BY decision, notes, decided_by, decided_at ORDER BY decided_at', versionId);
  for (const d of decisions) {
    recordDecision(app, versionId, { kept: d.decision === 'approved', why: d.notes ?? '', by: d.decided_by === 'user' ? 'you' : 'app', when: d.decided_at, filledInLater: true });
    if (d.decision === 'approved') recordBook(app, versionId, { when: d.decided_at, filledInLater: true });
  }
  for (const l of app.db.all<{ version_id: string; marketplace: string; attributes: string; external_url: string | null; verification: string; created_at: string }>('SELECT l.version_id, l.marketplace, l.attributes, e.external_url, e.verification, e.created_at FROM external_listings e JOIN listings l ON l.id = e.listing_id WHERE l.version_id = ? ORDER BY e.created_at', versionId)) {
    recordPublication(app, { version_id: l.version_id, marketplace: l.marketplace, attributes: json(l.attributes, {}) }, { url: l.external_url, when: l.created_at, confirmed: l.verification === 'api_verified', filledInLater: true });
  }
}
