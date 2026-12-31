// The authorship screens' API: files go in without being read into the page, steps come only from these calls, and the
// summary to hand over leaves the private parts out.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { buildServer } from '../src/server/app.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { recordBook } from '../src/engine/records/books.ts';
import { backfillState } from '../src/engine/records/backfill.ts';
import { runStage } from '../src/jobs/pipeline.ts';
import type { JobRow } from '../src/jobs/queue.ts';
import { tempDir } from './helpers.ts';

const PORT = 4398;
let app: App;
let server: FastifyInstance;
let productId: string;
before(async () => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  server = await buildServer({ app, worker: null, scheduler: null, port: PORT, startedAt: new Date() });
  const { product, version } = createProduct(app, { productType: 'mandala-coloring', title: 'Dragon Mandalas', params: { pages: 2 } });
  productId = product.id;
  for (const type of ['generate_content', 'generate_artwork']) await runStage(app, { id: 'job_x', type, version_id: version.id, payload: { versionId: version.id } } as unknown as JobRow);
  recordBook(app, version.id, {});
});
after(async () => {
  await server.close();
  await app.close();
});
const host = `127.0.0.1:${PORT}`;
const call = async (method: string, url: string, body?: unknown) => {
  const r = await server.inject({ method: method as 'GET', url, headers: { host, 'x-daf-client': '1', ...(body !== undefined && { 'content-type': 'application/json' }) }, payload: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.statusCode, body: r.json() };
};
const upload = async (id: string, folder: string, name: string, payload: Buffer) => {
  const r = await server.inject({ method: 'POST', url: `/api/records/${id}/files?folder=${folder}&name=${encodeURIComponent(name)}`, headers: { host, 'x-daf-client': '1', 'content-type': 'application/octet-stream' }, payload });
  return { status: r.statusCode, body: r.json() };
};

test('a product\'s records are listed, with its set record', async () => {
  const { body } = await call('GET', `/api/records/product/${productId}`);
  assert.deepEqual(body.records.map((r: any) => [r.id, r.kept, r.machineSteps, r.humanSteps]), [['DAF-0001', null, 1, 0], ['DAF-0002', null, 1, 0]]);
  assert.match(body.records[0].picture, /^02-generated\//);
  assert.equal(body.book.id, 'BOOK-0001');
  assert.equal(body.unrecorded, 0);
  assert.equal((await call('GET', '/api/records/product/prd_nope')).status, 404);
});

test('a sketch, then a step with before and after, then the summary', async () => {
  const big = Buffer.alloc(26 * 1024 * 1024, 7); // Bigger than any other request the app takes.
  const sketch = await upload('DAF-0001', 'sketch', 'My dragon.PNG', Buffer.from('sketch'));
  assert.equal(sketch.body.file, '01-sketch.png');
  const work = await upload('DAF-0001', 'edits', 'dragon wing.psd', big);
  assert.equal(work.body.file, '03-edits/dragon wing.psd');
  assert.equal((await upload('DAF-0001', 'generated', 'x.png', Buffer.from('x'))).status, 422, 'nobody can add to what the machine made');
  assert.equal((await upload('DAF-0001', 'edits', 'x.png', Buffer.alloc(0))).status, 422);
  assert.deepEqual(readdirSync(app.paths.tmpDir).filter((n) => n.startsWith('record-upload')), [], 'nothing is left behind');

  const step = await call('POST', '/api/records/DAF-0001/steps', { who: 'Jack', action: 'redrew', before_file: '01-sketch.png', after_file: '03-edits/dragon wing.psd', what_changed: 'Redrew the left wing and added scales' });
  assert.equal(step.status, 200);
  assert.equal(step.body.record.human_steps.length, 1);
  assert.equal((await call('POST', '/api/records/DAF-0001/steps', { who: 'Jack', action: 'glanced', before_file: '', after_file: '01-sketch.png', what_changed: 'abc def' })).status, 422);
  await call('POST', '/api/records/DAF-0001/corrections', { step: 1, note: 'It was the right wing' });
  const own = await call('PATCH', '/api/records/DAF-0001', { registration: 'VA 1-234-567' });
  assert.equal(own.body.record.publication.registration, 'VA 1-234-567');
  const d = (await call('GET', '/api/records/DAF-0001')).body;
  assert.match(d.summary.text, /Jack redrew: Redrew the left wing/);
  assert.doesNotMatch(d.summary.text, new RegExp(String(d.record.machine_steps[0].seed)), 'the seed stays private');
  assert.equal((await call('GET', '/api/records/DAF-0001/check')).body.ok, true);
});

test('files are served locked down, and only files the record lists', async () => {
  const get = (name: string) => server.inject({ method: 'GET', url: `/api/records/DAF-0001/file?name=${encodeURIComponent(name)}`, headers: { host } });
  const svg = await get('02-generated/v1-mandala-01.svg');
  assert.equal(svg.statusCode, 200);
  assert.equal(svg.headers['content-type'], 'image/svg+xml');
  assert.match(String(svg.headers['content-security-policy']), /sandbox/);
  assert.match(String((await get('03-edits/dragon wing.psd')).headers['content-disposition']), /^attachment/);
  for (const bad of ['record.json', '../DAF-0002/record.json', '../../daf.sqlite', '__proto__']) assert.equal((await get(bad)).statusCode, 404, bad);
});

test('choices about the set are written down', async () => {
  const r = await call('POST', `/api/records/product/${productId}/choices`, { who: 'Jack', what: 'ordered', note: 'Simple one first' });
  assert.equal(r.body.human_choices[0].note, 'Simple one first');
});

test('the owner\'s name is kept for the next step', async () => {
  assert.equal((await call('PATCH', '/api/settings/records', { yourName: 'Jack' })).status, 200);
  assert.equal((await call('GET', `/api/records/product/${productId}`)).body.yourName, 'Jack');
});

test('old pictures: the list first, then the records, and only for the list that was seen', async () => {
  app.db.exec('DELETE FROM image_record_links; DELETE FROM image_records; DELETE FROM book_records;');
  for (const n of readdirSync(app.paths.imagesDir)) rmSync(join(app.paths.imagesDir, n), { recursive: true, force: true });
  const list = (await call('GET', '/api/records/old')).body;
  assert.equal(list.preview.pictures, 2);
  assert.equal(list.state.running, false);
  assert.equal((await call('POST', '/api/records/old', { seen: 1 })).status, 409);
  assert.equal((await call('POST', '/api/records/old', { seen: 2 })).status, 200);
  for (let i = 0; i < 100 && backfillState(app).running; i++) await new Promise((r) => setTimeout(r, 10));
  const after = (await call('GET', '/api/records/old')).body;
  assert.deepEqual([after.preview.pictures, after.state.done, after.state.running], [0, 2, false]);
});

test('how the backup went can be asked', async () => {
  assert.equal((await call('GET', '/api/backups/status')).body.automatic, false);
});
