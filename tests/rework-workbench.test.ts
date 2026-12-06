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
import { reworkList } from '../src/engine/approval/rework.ts';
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
  assert.throws(() => reworkRegenerate(app, version.id, ''), /discarded/);
});
