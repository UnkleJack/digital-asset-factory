// "Set aside" (owner, 2026-12-12): a manual override that takes a stuck item off Batch approval and Rework with no
// reason and no AI check. It is not a decision, so it is never a rejection and never reaches the AI's notes.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide, listBatches, itemDetail } from '../src/engine/approval/service.ts';
import { setAside, putBack, listSetAside } from '../src/engine/approval/setAside.ts';
import { reworkList, reworkCounts } from '../src/engine/approval/rework.ts';
import { buildServer } from '../src/server/app.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

const PORT = 4398;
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

const itemFor = (versionId: string) => app.db.value<string>('SELECT id FROM approval_items WHERE version_id = ?', versionId)!;
const batchRow = (id: string) => listBatches(app).rows.find((b) => b.id === id)! as { status: string; awaiting: number; aside: number };
const batchStatus = (id: string) => app.db.value<string>('SELECT status FROM approval_batches WHERE id = ?', id);
const decisions = () => app.db.value<number>('SELECT count(*) FROM approval_decisions') ?? 0;
const onRework = (versionId: string, showFixed = false) => { const l = reworkList(app, { showFixed }); return [...l.machine, ...l.yours].find((i) => i.versionId === versionId); };

async function finished(title: string) {
  const { version } = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  const batch = createBatch(app, title, 'manual');
  addToBatch(app, batch, version.id);
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  return { versionId: version.id, batch };
}

/** A note the reason check refused, as the Waiting notes list keeps it. */
function refusedNote(target: string, kind = 'rejected') {
  const id = `rsq_test_${Math.random().toString(36).slice(2)}`;
  app.db.insert('reason_queue', { id, kind, action: JSON.stringify({ action: 'decision', itemId: target, decision: kind, notes: 'it is bad' }), text: 'it is bad', target, title: 'x', status: 'refused', attempts: 3, message: 'Say which part.', created_at: new Date().toISOString(), next_try_at: new Date().toISOString() });
  return id;
}

test('set aside takes a waiting item off Batch approval with no reason, writes no decision, and Put back undoes it', async () => {
  const { versionId, batch } = await finished('Stuck one');
  const itemId = itemFor(versionId);
  assert.equal(batchRow(batch).awaiting, 1);
  const note = refusedNote(itemId);
  const before = decisions();

  const r = setAside(app, versionId);
  assert.equal(r.droppedNotes, 1, 'the refused note for this item is dropped with it');
  assert.equal(app.db.value('SELECT status FROM reason_queue WHERE id = ?', note), 'dismissed');
  assert.equal(app.db.value('SELECT drop_reason FROM reason_queue WHERE id = ?', note), 'Item set aside by hand');
  assert.equal(decisions(), before, 'no decision written, so it is never a rejection and never reaches the AI notes');
  assert.equal(app.db.value('SELECT status FROM product_versions WHERE id = ?', versionId), 'ready', 'the version itself is untouched');
  assert.equal(batchRow(batch).awaiting, 0);
  assert.equal(batchRow(batch).aside, 1);
  assert.equal(batchStatus(batch), 'closed', 'a set-aside item no longer keeps its batch open');
  assert.ok(itemDetail(app, itemId).setAside, 'the review card knows it is set aside');
  assert.ok(listSetAside(app).some((s) => s.version_id === versionId && s.item_id === itemId));

  assert.equal(putBack(app, versionId), true);
  assert.equal(batchRow(batch).awaiting, 1, 'back in the list');
  assert.equal(batchStatus(batch), 'ready_for_review');
  assert.equal(putBack(app, versionId), false, 'putting back twice does nothing');
});

test('set aside takes a rejected item off the Fix list and its count; Show done brings it back', async () => {
  const { versionId } = await finished('Rejected one');
  decide(app, itemFor(versionId), { decision: 'rejected', notes: 'The cover page title is too small to read' });
  assert.ok(onRework(versionId));
  const count = reworkCounts(app).needsYou;
  const before = decisions();
  setAside(app, versionId);
  assert.equal(onRework(versionId), undefined, 'off the Fix list');
  assert.equal(reworkCounts(app).needsYou, count - 1, 'off the menu count');
  assert.ok(onRework(versionId, true)?.setAsideAt, 'Show done lists it, marked as set aside');
  assert.equal(decisions(), before, 'the earlier rejection is not repeated or re-sent');
  putBack(app, versionId);
  assert.ok(onRework(versionId));
});

test('deciding a set-aside item ends the set-aside', async () => {
  const { versionId } = await finished('Decided later');
  setAside(app, versionId);
  decide(app, itemFor(versionId), { decision: 'approved', acceptWarnings: true });
  assert.equal(app.db.value('SELECT 1 FROM set_aside WHERE version_id = ?', versionId), undefined);
});

test('the routes: set aside without a body, list, put back', async () => {
  const { versionId } = await finished('Through the API');
  const set = await server.inject({ method: 'POST', url: `/api/versions/${versionId}/set-aside`, headers: H, payload: '{}' });
  assert.equal(set.statusCode, 200, set.body);
  const list = await server.inject({ method: 'GET', url: '/api/set-aside', headers: { host: H.host } });
  assert.ok((list.json() as { version_id: string }[]).some((s) => s.version_id === versionId));
  const back = await server.inject({ method: 'DELETE', url: `/api/versions/${versionId}/set-aside`, headers: { host: H.host, 'x-daf-client': '1' } });
  assert.equal(back.statusCode, 200, back.body);
  assert.deepEqual(back.json(), { putBack: true });
  const missing = await server.inject({ method: 'POST', url: '/api/versions/nope/set-aside', headers: H, payload: '{}' });
  assert.equal(missing.statusCode, 404);
});
