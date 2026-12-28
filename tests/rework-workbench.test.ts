// The Rework workbench (owner, 2026-12-05): one-click Regenerate and Discard, and an item leaves the list by itself
// once a newer version of the product passes QA and is approved.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide } from '../src/engine/approval/service.ts';
import { reworkList, reworkForProduct } from '../src/engine/approval/rework.ts';
import { reworkRegenerate, reworkDiscard } from '../src/engine/approval/workbench.ts';
import { getProduct, getVersion } from '../src/db/repos.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

let app: App;
let worker: Worker;
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  app.settings.update('scheduler', { retryBaseSeconds: 1 });
  app.settings.update('qa', { spellingEnabled: false }); // the test is about rework, not spelling
  worker = createWorker(app);
  worker.start();
});
after(async () => {
  await worker.stop();
  await app.close();
});

const itemFor = (versionId: string) => app.db.value<string>('SELECT id FROM approval_items WHERE version_id = ?', versionId)!;
const onList = (versionId: string) => [...reworkList(app).machine, ...reworkList(app).yours].some((i) => i.versionId === versionId);

test('reject → regenerate with notes → approve the new version: the old one leaves Rework by itself', async () => {
  const { product, version } = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  const batch = createBatch(app, 'Test', 'manual');
  addToBatch(app, batch, version.id);
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  decide(app, itemFor(version.id), { decision: 'rejected', notes: 'The cover page is too plain' });
  assert.ok(onList(version.id), 'a rejected version is on the Rework list');
  const listed = reworkList(app).yours.find((i) => i.versionId === version.id)!;
  assert.ok(listed.pages.length > 0, 'the workbench gets the page pictures');

  const { newVersionId } = reworkRegenerate(app, version.id, 'Add a bigger title');
  const next = getVersion(app.db, newVersionId);
  assert.equal(next.origin, 'revision');
  assert.equal(next.revision_notes, 'Add a bigger title');
  assert.ok(itemFor(newVersionId), 'the new version is in a review batch');
  await idle(app);
  assert.ok(onList(version.id), 'still waiting until the new version is approved');
  decide(app, itemFor(newVersionId), { decision: 'approved', acceptWarnings: true });
  assert.equal(onList(version.id), false, 'approving the new version fixed the old one');
  const shown = reworkList(app, { showFixed: true }).yours.find((i) => i.versionId === version.id)!;
  assert.equal(shown.fixedBy, 'auto');
  assert.equal(getProduct(app.db, product.id).current_version_id, newVersionId);
});

test('regenerate with no notes is a fresh try with a new seed; discard archives and clears the item', async () => {
  const { product, version } = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  const batch = createBatch(app, 'Test 2', 'manual');
  addToBatch(app, batch, version.id);
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  decide(app, itemFor(version.id), { decision: 'rejected', notes: 'The grid letters are too small to read' });
  const { newVersionId } = reworkRegenerate(app, version.id, '');
  assert.equal(getVersion(app.db, newVersionId).origin, 'regenerate');
  await idle(app);
  reworkDiscard(app, version.id);
  assert.equal(getProduct(app.db, product.id).status, 'archived');
  assert.equal(onList(version.id), false);
  assert.throws(() => reworkRegenerate(app, version.id, ''), /in the archive/);
});

test('the product page knows when a product needs fixing, so it can show Regenerate', async () => {
  const { product, version } = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  const other = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  const batch = createBatch(app, 'Test 3', 'manual');
  addToBatch(app, batch, version.id);
  addToBatch(app, batch, other.version.id);
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  startPipeline(app, other.version.id, { marketplaces: ['etsy'] });
  await idle(app);
  assert.deepEqual(reworkForProduct(app, product.id), [], 'nothing to fix before a decision');
  decide(app, itemFor(version.id), { decision: 'rejected', notes: 'The word list font is too thin to read' });
  decide(app, itemFor(other.version.id), { decision: 'rejected', notes: 'The title on page one is cut off' });
  const items = reworkForProduct(app, product.id);
  assert.deepEqual(items.map((i) => i.versionId), [version.id], 'only this product, not the other rejected one');
  assert.equal(items[0].reason, 'rejected');
  assert.equal(items[0].notes, 'The word list font is too thin to read');

  // The product page's Regenerate uses the Rework route; approving the new version clears the button.
  const { newVersionId } = reworkRegenerate(app, items[0].versionId, items[0].notes);
  await idle(app);
  assert.equal(reworkForProduct(app, product.id).length, 1, 'still shown until the new version is approved');
  decide(app, itemFor(newVersionId), { decision: 'approved', acceptWarnings: true });
  assert.deepEqual(reworkForProduct(app, product.id), []);
  assert.equal(reworkForProduct(app, other.product.id).length, 1);
});
