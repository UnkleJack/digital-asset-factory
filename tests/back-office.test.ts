// The back-office overhaul (owner, 2026-12-26): Review is one flat list, a sent-back product stops counting as yours
// while a newer version is on its way, every screen agrees on its numbers, and a listing fixed by hand gets unstuck.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide } from '../src/engine/approval/service.ts';
import { reworkCounts, reworkList } from '../src/engine/approval/rework.ts';
import { reworkRegenerate } from '../src/engine/approval/workbench.ts';
import { getProduct, getVersion, listingsForVersion } from '../src/db/repos.ts';
import { buildServer } from '../src/server/app.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

const PORT = 4397;
const H = { host: `127.0.0.1:${PORT}`, 'x-daf-client': '1', 'content-type': 'application/json' };
let app: App;
let worker: Worker;
let server: FastifyInstance;
before(async () => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  app.settings.update('scheduler', { retryBaseSeconds: 1 });
  app.settings.update('qa', { spellingEnabled: false });
  worker = createWorker(app);
  worker.start();
  server = await buildServer({ app, worker, scheduler: null, port: PORT, startedAt: new Date() });
});
after(async () => {
  await server.close();
  await worker.stop();
  await app.close();
});

const get = async (url: string) => (await server.inject({ method: 'GET', url, headers: H })).json();
async function finished() {
  const { product, version } = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  addToBatch(app, createBatch(app, 'Made by hand', 'manual'), version.id);
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  return { productId: product.id, versionId: version.id };
}

test('Review lists what is waiting, no batch to open, and the menu, To do and the list agree on the number', async () => {
  const { productId, versionId } = await finished();
  let r = await get('/api/review');
  const row = r.waiting.find((x: any) => x.versionId === versionId);
  assert.ok(row?.itemId, 'it can be opened straight from the list');
  assert.equal(row.again, false);
  assert.equal(row.batches[0].name, 'Made by hand', 'the batch is still there, as a filter');
  assert.equal((await get('/api/todo')).review.waiting, r.waiting.length);
  assert.equal((await get('/api/dashboard')).counts.awaitingReview, r.waiting.length);

  // Sent back: nothing for you to do until the new version is made, so it isn't in "needs you".
  decide(app, row.itemId, { decision: 'revision_requested', notes: 'The grid on page 1 is too small to read' });
  let c = reworkCounts(app);
  assert.deepEqual([c.needsYou, c.remaking], [0, 1]);
  await idle(app);
  r = await get('/api/review');
  const next = r.waiting.find((x: any) => x.productId === productId);
  assert.equal(next.versionNo, 2);
  assert.equal(next.again, true);
  const { again } = await get(`/api/batch-items/${next.itemId}`);
  assert.deepEqual([again.versionNo, again.decision, again.notes], [1, 'revision_requested', 'The grid on page 1 is too small to read']);

  // Rejected: now it's yours, once, with the older version folded in.
  decide(app, next.itemId, { decision: 'rejected', notes: 'The cover page title is too small to read' });
  c = reworkCounts(app);
  assert.deepEqual([c.needsYou, c.remaking, c.rejected], [1, 0, 1]);
  assert.equal((await get('/api/dashboard')).counts.rework, 1);
  assert.equal((await get('/api/review')).waiting.some((x: any) => x.productId === productId), false);
});

test('something a check stopped moves to Being remade when you remake it, instead of vanishing', async () => {
  const { productId, versionId } = await finished();
  app.db.run("UPDATE product_versions SET status = 'qa_failed', qa_status = 'failed', error = '1 hard QA failure(s)' WHERE id = ?", versionId);
  const before = reworkCounts(app);
  reworkRegenerate(app, versionId, '');
  const mine = () => { const l = reworkList(app); return [...l.machine, ...l.yours].filter((i) => i.productId === productId); };
  assert.deepEqual(mine().map((i) => [i.reason, i.current, i.latest?.versionNo]), [['qa_failed', false, 2]]);
  assert.deepEqual([reworkCounts(app).needsYou, reworkCounts(app).remaking], [before.needsYou - 1, before.remaking + 1]);
  await idle(app);
  assert.equal(mine().length, 1, 'still there while the new one waits in Review');
  const row = (await get('/api/review')).waiting.find((x: any) => x.productId === productId);
  decide(app, row.itemId, { decision: 'approved', marketplaces: ['etsy'] });
  assert.equal(mine().length, 0, 'gone once the new one is approved');
});

test('a product stopped only by its listing goes to Review once the listing is fixed', async () => {
  const { productId, versionId } = await finished();
  const listing = listingsForVersion(app.db, versionId)[0]!;
  const patch = (body: object) => server.inject({ method: 'PATCH', url: `/api/listings/${listing.id}`, headers: H, payload: JSON.stringify(body) });
  // Stopped by the release check, the way an over-long title leaves it.
  assert.equal((await patch({ title: 'x'.repeat(200) })).statusCode, 200);
  assert.equal(getVersion(app.db, versionId).qa_status, 'failed');
  app.db.run("UPDATE product_versions SET status = 'qa_failed' WHERE id = ?", versionId);
  assert.equal((await patch({ title: listing.title })).statusCode, 200);
  assert.equal(getVersion(app.db, versionId).status, 'ready', 'before 2026-12-27 it stayed stopped until you remade it');
  assert.ok((await get('/api/review')).waiting.some((x: any) => x.productId === productId));
  assert.equal(getProduct(app.db, productId).current_version_id, versionId, 'the same version, nothing remade');
});
