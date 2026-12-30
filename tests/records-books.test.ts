// The record of a whole set (owner, 2026-12-28): which pictures went in, which were left out, the order and the layout.
// And the list of older pictures, which is shown before anything is written.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createProduct, createVersion } from '../src/engine/specification/service.ts';
import { runStage } from '../src/jobs/pipeline.ts';
import type { JobRow } from '../src/jobs/queue.ts';
import { recordStore } from '../src/engine/records/store.ts';
import { recordDecision, unrecordedPictures } from '../src/engine/records/service.ts';
import { addBookChoice, bookOf, recordBook } from '../src/engine/records/books.ts';
import { backfillPreview, backfillState, startBackfill } from '../src/engine/records/backfill.ts';
import { newId } from '../src/core/ids.ts';
import { tempDir } from './helpers.ts';

const apps: App[] = [];
after(async () => {
  for (const a of apps) await a.close();
});
function start(): App {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  apps.push(app);
  return app;
}
const stage = (app: App, type: string, versionId: string) => runStage(app, { id: 'job_x', type, version_id: versionId, payload: { versionId } } as unknown as JobRow);
async function draw(app: App, versionId: string) {
  await stage(app, 'generate_content', versionId);
  await stage(app, 'generate_artwork', versionId);
}
async function mandalas(app: App, pages: number) {
  const made = createProduct(app, { productType: 'mandala-coloring', title: 'Dragon Mandalas', params: { pages } });
  await draw(app, made.version.id);
  return made;
}
/** Takes every record away, as if the pictures were made before records existed. */
function forget(app: App) {
  app.db.exec('DELETE FROM image_record_links; DELETE FROM image_records; DELETE FROM book_records;');
  for (const n of readdirSync(app.paths.imagesDir)) rmSync(join(app.paths.imagesDir, n), { recursive: true, force: true });
}
const decision = (app: App, versionId: string, what: string, notes: string, at: string) => {
  const batch = newId('bat');
  const item = newId('api');
  const v = app.db.get<{ product_id: string }>('SELECT product_id FROM product_versions WHERE id = ?', versionId)!;
  app.db.insert('approval_batches', { id: batch, name: 'b', origin: 'manual', status: 'closed', created_at: at, updated_at: at });
  app.db.insert('approval_items', { id: item, batch_id: batch, product_id: v.product_id, version_id: versionId, added_at: at });
  app.db.insert('approval_decisions', { id: newId('apd'), item_id: item, version_id: versionId, decision: what, notes, decided_by: 'user', decided_at: at });
};

test('approving a set writes which pictures went in, in order, and which were left out and why', async () => {
  const app = start();
  const { product, version } = await mandalas(app, 2);
  recordDecision(app, version.id, { kept: false, why: 'Too busy', by: 'you' });
  const v2 = createVersion(app, { origin: 'regenerate', fromVersionId: version.id, specChanges: { newSeed: true } });
  await draw(app, v2.id);
  recordDecision(app, v2.id, { kept: true, why: '', by: 'you' });
  recordBook(app, v2.id, {});
  recordBook(app, v2.id, {});
  const b = bookOf(app, product.id)!;
  assert.equal(b.id, 'BOOK-0001');
  assert.equal(b.editions.length, 1, 'the same set approved twice is one entry');
  const e = b.editions[0]!;
  assert.deepEqual(e.pictures.map((p) => [p.order, p.record, p.picture]), [[1, 'DAF-0001', 'mandala-01.svg'], [2, 'DAF-0002', 'mandala-02.svg']]);
  assert.deepEqual(e.left_out.map((p) => [p.record, p.version, p.why]), [['DAF-0001', 1, 'Too busy'], ['DAF-0002', 1, 'Too busy']]);
  assert.ok(e.layout.design);
  assert.equal(e.layout.chosen_by, '', 'the app doesn\'t guess who chose the layout');
  assert.deepEqual(b.human_choices, []);
  assert.ok(existsSync(join(app.paths.imagesDir, 'books', 'BOOK-0001.json')));
});

test('one picture on its own needs no set record', async () => {
  const app = start();
  const { product, version } = await mandalas(app, 1);
  recordBook(app, version.id, {});
  assert.equal(bookOf(app, product.id), null);
});

test('the owner writes down their own choices, and they are only ever added to', async () => {
  const app = start();
  const { product, version } = await mandalas(app, 2);
  recordBook(app, version.id, {});
  assert.throws(() => addBookChoice(app, product.id, { who: '', what: 'picked', note: 'x y z' }), /who/i);
  assert.throws(() => addBookChoice(app, product.id, { who: 'Jack', what: 'picked', note: '' }), /what/i);
  addBookChoice(app, product.id, { who: 'Jack', what: 'picked', note: 'Picked the two calmest of twelve' });
  const b = addBookChoice(app, product.id, { who: 'Jack', what: 'ordered', note: 'Simple one first, hardest last' });
  assert.deepEqual(b.human_choices.map((c) => [c.who, c.what]), [['Jack', 'picked'], ['Jack', 'ordered']]);
});

test('the list of old pictures writes nothing, and matches what is then made', async () => {
  const app = start();
  const { version } = await mandalas(app, 2);
  const v2 = createVersion(app, { origin: 'regenerate', fromVersionId: version.id, specChanges: { newSeed: true } });
  await draw(app, v2.id);
  forget(app);
  decision(app, version.id, 'rejected', 'Lines too thin', '2026-11-01T00:00:00.000Z');
  decision(app, v2.id, 'approved', 'Lovely', '2026-11-02T00:00:00.000Z');
  // One file is gone from the disk.
  const gone = app.assets.forVersion(version.id).find((a) => a.rel_path.endsWith('mandala-02.svg'))!;
  rmSync(app.assets.pathOf(gone));

  const p = backfillPreview(app);
  assert.deepEqual({ products: p.products.length, pictures: p.pictures, records: p.records, missing: p.missing }, { products: 1, pictures: 3, records: 2, missing: 1 });
  assert.ok(p.bytes > 0);
  assert.equal(readdirSync(app.paths.imagesDir).length, 0, 'looking writes nothing');

  assert.throws(() => startBackfill(app, { seen: 99 }), /list has changed/i);
  await startBackfill(app, { seen: 3 });
  const s = backfillState(app);
  assert.deepEqual({ running: s.running, done: s.done, failed: s.failed.length }, { running: false, done: 3, failed: 0 });
  const store = recordStore(app);
  const r = store.read('DAF-0001');
  assert.equal(r.machine_steps.length, 2);
  assert.ok(r.machine_steps.every((m) => m.filled_in_later && m.daf_version === '' && m.seed));
  assert.deepEqual(r.human_steps, [], 'old pictures never get a human step from the app');
  assert.deepEqual(r.decision, { kept: true, why: 'Lovely' });
  assert.equal(r.final_file, '04-final.svg');
  assert.equal(bookOf(app, version.product_id)!.editions[0]!.filled_in_later, true);
  // Only the picture whose file is gone still has no record, and it says so instead of making something up.
  assert.equal(unrecordedPictures(app).length, 1);
  assert.equal(backfillPreview(app).pictures, 0);

  const before = readFileSync(join(store.dir, 'DAF-0001/record.json'), 'utf8');
  await startBackfill(app, { seen: 0 });
  assert.equal(readFileSync(join(store.dir, 'DAF-0001/record.json'), 'utf8'), before, 'doing it again changes nothing');
});

test('a bundle\'s record lists its products in order, and posting the bundle counts for their pictures', async () => {
  const app = start();
  const a = await mandalas(app, 2);
  const b = await mandalas(app, 1);
  const members = [b, a].map((m) => ({ productId: m.product.id, versionId: m.version.id, title: m.product.title, productType: 'mandala-coloring', pageCount: 3, files: ['a.pdf'] }));
  const bundle = createProduct(app, { productType: 'bundle', title: 'Both', params: { members } });
  forget(app);
  const at = '2026-11-03T12:00:00.000Z';
  decision(app, bundle.version.id, 'approved', '', at);
  app.db.insert('listings', { id: 'lst_b', product_id: bundle.product.id, version_id: bundle.version.id, marketplace: 'gumroad', title: 't', description: '', tags: '[]', price_cents: 100, currency: 'USD', image_asset_ids: '[]', file_asset_ids: '[]', attributes: '{}', validation: '{}', provenance: '{}', listing_hash: 'h', status: 'published_verified', created_at: at, updated_at: at });
  app.db.insert('external_listings', { id: 'ext_b', listing_id: 'lst_b', marketplace: 'gumroad', external_id: 'x', external_url: 'https://j.gumroad.com/l/x', verification: 'api_verified', state: 'active', created_at: at, updated_at: at });
  await startBackfill(app, { seen: 3 });
  assert.deepEqual(backfillState(app).failed, []);
  const e = bookOf(app, bundle.product.id)!.editions[0]!;
  assert.equal(e.products.length, 2);
  assert.equal(e.pictures.length, 3);
  assert.equal(recordStore(app).read(e.pictures[0]!.record).product!.id, b.product.id, 'the first product comes first');
  assert.ok(e.pictures.every((p) => recordStore(app).read(p.record).publication.first_published === '2026-11-03'));
});
