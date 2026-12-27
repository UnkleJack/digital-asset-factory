// "Start over" (owner, 2026-12-14): for a product that keeps failing. Rejects with no reason and no AI check, shows
// why every version failed (only what was recorded), then Start fresh makes a new version with the chosen settings.
// It counts as a rejection, but the AI never learns from it.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide, itemDetail, startOver, startFresh, failureHistory } from '../src/engine/approval/service.ts';
import { submitWithReason } from '../src/engine/approval/reasonQueue.ts';
import { reworkList } from '../src/engine/approval/rework.ts';
import { learningBrief } from '../src/engine/generation/learning.ts';
import { allNotes } from '../src/engine/generation/notes.ts';
import { getVersion, getSpec } from '../src/db/repos.ts';
import { buildServer } from '../src/server/app.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

const PORT = 4399; // only for the Host header; requests go through server.inject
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
const onRework = (versionId: string) => { const l = reworkList(app); return [...l.machine, ...l.yours].find((i) => i.versionId === versionId); };

async function finished(title: string) {
  const { version } = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  const batch = createBatch(app, title, 'manual');
  addToBatch(app, batch, version.id);
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  return { versionId: version.id, batch };
}

test('Start over rejects with no reason and no AI check; it counts as a rejection but never reaches the AI', async () => {
  const { versionId } = await finished('start over 1');
  const before = learningBrief(app);
  const r = startOver(app, itemFor(versionId), 'it continually fails, so it needs to go back to the drawing board and start over');
  assert.equal(r.versionId, versionId);
  assert.equal(getVersion(app.db, versionId).status, 'rejected');
  const d = app.db.get<{ decision: string; notes: string; started_over: number }>('SELECT decision, notes, started_over FROM approval_decisions WHERE id = ?', r.decisionId)!;
  assert.deepEqual({ ...d }, { decision: 'rejected', notes: 'it continually fails, so it needs to go back to the drawing board and start over', started_over: 1 });
  // A rejection: on Rework under "Rejected by you", labelled as a start-over, and in the analytics count.
  const row = onRework(versionId);
  assert.ok(row, 'on Rework');
  assert.equal(row!.reason, 'rejected');
  assert.equal(row!.startedOver, true);
  assert.equal(app.db.value<number>("SELECT count(*) FROM approval_decisions WHERE decision = 'rejected' AND version_id = ?", versionId), 1);
  // Never reaches the AI: not in the prompt brief, not on Notes for the AI.
  assert.equal(learningBrief(app), before);
  assert.doesNotMatch(learningBrief(app), /drawing board/);
  assert.equal(allNotes(app).rows.some((n) => /drawing board/.test(n.notes)), false);
  // Nothing new is made until Start fresh.
  assert.equal(app.db.value<number>('SELECT count(*) FROM product_versions WHERE product_id = (SELECT product_id FROM product_versions WHERE id = ?)', versionId), 1);
  assert.match(itemDetail(app, itemFor(versionId)).decisions.map((x) => String(x.started_over)).join(), /1/);
  // The note is optional.
  const second = await finished('start over 1b');
  assert.equal(startOver(app, itemFor(second.versionId)).versionId, second.versionId);
  assert.equal(app.db.value<string>("SELECT notes FROM approval_decisions WHERE version_id = ? AND started_over = 1", second.versionId), '');
});

test('Start over drops notes still waiting for, or refused by, the reason check for that item', async () => {
  const { versionId } = await finished('start over 2');
  const item = itemFor(versionId);
  app.db.insert('reason_queue', { id: 'rsq_so_1', kind: 'rejected', action: JSON.stringify({ action: 'decision', itemId: item, decision: 'rejected', notes: 'it is bad' }), text: 'it is bad', target: item, title: 'x', status: 'refused', attempts: 3, message: 'Say which part.', created_at: new Date().toISOString(), next_try_at: new Date().toISOString() });
  assert.equal(startOver(app, item).droppedNotes, 1);
  assert.equal(app.db.value<string>("SELECT status FROM reason_queue WHERE id = 'rsq_so_1'"), 'dismissed');
});

test('why it kept failing: every version, newest first, only what was recorded, "no failure recorded" when nothing was', async () => {
  const { versionId: v1 } = await finished('history');
  const item1 = itemFor(v1);
  // v1: you regenerated it with a note. v2: making it crashed (recorded error) and a QA check failed.
  const { newVersionId: v2 } = decide(app, item1, { decision: 'regenerate_requested', notes: 'the puzzle grid is too small to read' });
  await idle(app);
  app.db.run("UPDATE product_versions SET error = 'Renderer timed out on page 2' WHERE id = ?", v2!);
  app.db.insert('qa_runs', { id: 'qar_so_1', version_id: v2!, kind: 'deliverable', status: 'failed', hard_failures: 1, warnings: 0, started_at: '2999-01-01T00:00:00.000Z', finished_at: '2999-01-01T00:00:01.000Z' });
  app.db.insert('qa_results', { id: 'qrs_so_1', qa_run_id: 'qar_so_1', check_code: 'margins:page-2', severity: 'hard', passed: 0, message: 'Text runs into the print margin on page 2', details: '{}' });
  // v2: a note the AI refused straight away in the popup is kept for this list.
  const standIn = { ...app.providers.text, id: 'standin', isConfigured: async () => true, model: () => 'stand-in',
    generateStructured: async (req: { schema: { parse: (x: unknown) => unknown } }) => ({ data: req.schema.parse({ intelligible: true, usable: false, tip: 'What part of the planner continually fails?' }), usage: { inputTokens: 1, outputTokens: 1, images: null }, model: 'stand-in', servedByFallback: false }) };
  const real = app.providers;
  (app as unknown as { providers: unknown }).providers = { ...real, text: standIn };
  await assert.rejects(submitWithReason(app, { action: 'decision', itemId: itemFor(v2!), decision: 'rejected', notes: 'it continually fails, so start over' }), /What part of the planner/);
  (app as unknown as { providers: unknown }).providers = real;
  startOver(app, itemFor(v2!), 'back to the drawing board');

  const h = failureHistory(app, v2!);
  assert.deepEqual(h.rows.map((r) => r.versionNo), [2, 1], 'newest first, every version');
  const [r2, r1] = h.rows;
  assert.equal(r2.error, 'Renderer timed out on page 2');
  assert.deepEqual(r2.qa, [{ check: 'margins:page-2', severity: 'hard', message: 'Text runs into the print margin on page 2' }]);
  assert.deepEqual(r2.refused.map((n) => [n.text, n.message]), [['it continually fails, so start over', 'This could be more specific. What part of the planner continually fails?']]);
  assert.deepEqual(r2.decisions.map((d) => [d.decision, d.notes, d.startedOver]), [['rejected', 'back to the drawing board', true]]);
  assert.equal(r2.nothingRecorded, false);
  assert.deepEqual(r1.decisions.map((d) => [d.decision, d.notes]), [['regenerate_requested', 'the puzzle grid is too small to read']]);
  // A clean product: nothing made up.
  const { versionId: clean } = await finished('clean');
  const c = failureHistory(app, clean).rows[0];
  assert.equal(c.nothingRecorded, true);
  assert.deepEqual([c.qa, c.error, c.decisions, c.refused], [[], null, [], []]);
});

test('Start fresh makes a new version with the chosen settings, a new seed and no copied words; the old one stays rejected', async () => {
  const { versionId, batch } = await finished('fresh');
  assert.throws(() => startFresh(app, versionId), /only works right after you press Start over/);
  startOver(app, itemFor(versionId));
  const old = getVersion(app.db, versionId);
  const oldSpec = getSpec(app.db, old.spec_id);
  const otherDesign = app.db.value<string>('SELECT id FROM design_systems WHERE id <> ? LIMIT 1', oldSpec.design_system_id)!;
  const { newVersionId } = startFresh(app, versionId, { designSystemId: otherDesign, paper: { ...oldSpec.paper, orientation: oldSpec.paper.orientation === 'portrait' ? 'landscape' : 'portrait' } });
  const fresh = getVersion(app.db, newVersionId);
  const spec = getSpec(app.db, fresh.spec_id);
  assert.equal(spec.design_system_id, otherDesign);
  assert.notEqual(spec.paper.orientation, oldSpec.paper.orientation);
  assert.notEqual(spec.seed, oldSpec.seed, 'new random seed');
  assert.equal(fresh.content, null, 'nothing copied: the words are made again');
  assert.equal(fresh.change_note, 'Started over');
  assert.equal(getVersion(app.db, versionId).status, 'rejected', 'the old one still says rejected');
  assert.ok(app.db.value('SELECT 1 FROM approval_items WHERE batch_id = ? AND version_id = ?', batch, newVersionId), 'the new version joins the batch');
  await idle(app);
  // Can't start fresh twice from the same old version.
  assert.throws(() => startFresh(app, versionId), /newer version of this product/);
});

test('HTTP: start-over needs no body, failure-history and start-fresh work; a second start-over is refused', async () => {
  const { versionId } = await finished('http');
  const r = await server.inject({ method: 'POST', url: `/api/batch-items/${itemFor(versionId)}/start-over`, headers: H, payload: '{}' });
  assert.equal(r.statusCode, 200, r.body);
  const again = await server.inject({ method: 'POST', url: `/api/batch-items/${itemFor(versionId)}/start-over`, headers: H, payload: '{}' });
  assert.equal(again.statusCode, 409);
  const h = (await server.inject({ method: 'GET', url: `/api/versions/${versionId}/failure-history`, headers: { host: H.host } })).json() as { rows: unknown[]; settings: { designSystemId: string } };
  assert.equal(h.rows.length, 1);
  assert.ok(h.settings.designSystemId);
  const f = await server.inject({ method: 'POST', url: `/api/versions/${versionId}/start-fresh`, headers: H, payload: '{}' });
  assert.equal(f.statusCode, 200, f.body);
  await idle(app);
});
