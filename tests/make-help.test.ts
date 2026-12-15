import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { buildServer } from '../src/server/app.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { productTypes } from '../src/engine/producttypes/registry.ts';
import { fallbackPicks, joinBrief, defaultTitleFor, PICK_COUNT, PICK_MAX } from '../src/engine/arcade/makeHelp.ts';
import { BRIEF_MAX } from '../src/engine/producttypes/types.ts';
import { tempDir, idle, withReasonAi } from './helpers.ts';

// The Make it panel's help: suggestion picks (A to C) for the Note for the AI.

const PORT = 4411;
const HOST = `127.0.0.1:${PORT}`;
let app: App;
let worker: Worker;
let server: FastifyInstance;

before(async () => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  worker = createWorker(app, {});
  worker.start();
  server = await buildServer({ app, worker, scheduler: null, port: PORT, startedAt: new Date() });
});
after(async () => {
  await server.close();
  await worker.stop();
  await app.close();
});

async function call(method: string, url: string, body?: unknown) {
  const headers: Record<string, string> = { host: HOST, 'x-daf-client': '1' };
  if (body !== undefined) headers['content-type'] = 'application/json';
  const r = await server.inject({ method: method as 'GET', url, headers, payload: body === undefined ? undefined : JSON.stringify(body) });
  return { status: r.statusCode, body: r.json() as any };
}
async function taskOf(taskType: string) {
  const w = (await call('POST', '/api/arcade/builder/worlds', { name: `World ${taskType}`, milestones: ['First'] })).body;
  const b = (await call('GET', `/api/arcade/builder/worlds/${w.id}`)).body;
  const t = await call('POST', `/api/arcade/builder/worlds/${w.id}/tasks`, { milestoneId: b.milestones[0].id, characterId: 'daf', title: 'Produce 12 US letter month pages.', taskType, difficulty: 'LOW', estimatedEffort: 2 });
  return t.body.id as string;
}

test('every product type has a fixed list of three short, distinct picks that fit the brief together', () => {
  for (const def of productTypes()) {
    const picks = fallbackPicks(def.id);
    assert.equal(picks.length, PICK_COUNT, def.id);
    assert.equal(new Set(picks).size, PICK_COUNT, `${def.id} repeats a pick`);
    for (const p of picks) assert.ok(p.length >= 8 && p.length <= PICK_MAX, `${def.id}: "${p}" is ${p.length} characters`);
  }
});

test('joinBrief keeps picks in order, adds the owner\'s own words last, and never passes the brief limit', () => {
  assert.equal(joinBrief(['One.', 'Two.'], '  Mine.  '), 'One. Two. Mine.');
  assert.equal(joinBrief([], ''), '');
  assert.equal(joinBrief(['x'.repeat(500)], 'y'.repeat(500)).length, BRIEF_MAX);
});

test('picks with no AI: the fixed list for the type, and the panel is told why', async () => {
  const t = await taskOf('monthly-calendar');
  const r = await call('POST', `/api/arcade/tasks/${t}/picks?character=daf`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.source, 'fallback');
  assert.deepEqual(r.body.picks, fallbackPicks('monthly-calendar'));
  assert.match(r.body.notice, /standard ideas/);
  assert.equal((await call('POST', `/api/arcade/tasks/${t}/picks?character=ide`, {})).status, 403, 'another character\'s task');
});

test('picks with the AI: three AI ideas are shown as written, and ideas the owner already saw are not offered again', async () => {
  const t = await taskOf('habit-tracker');
  const first = ['Keep every habit countable and kind.', 'Word it for a busy parent with five spare minutes.', 'Short prompts, no streak pressure.'];
  const r1 = await withReasonAi(app, async () => call('POST', `/api/arcade/tasks/${t}/picks?character=daf`, {}), { suggestions: first } as never);
  assert.equal(r1.body.source, 'ai');
  assert.deepEqual(r1.body.picks, first);
  assert.equal(r1.body.notice, null);
  // Too-long or duplicate answers are not shown; with too few usable picks the fixed list is.
  const bad = await withReasonAi(app, async () => call('POST', `/api/arcade/tasks/${t}/picks?character=daf`, { avoid: first }), { suggestions: [...first, first[0]] } as never);
  assert.equal(bad.body.source, 'fallback', 'everything the AI said was already shown');
});

test('a custom task has no Make it panel, so no picks', async () => {
  const t = await taskOf('custom');
  const r = await call('POST', `/api/arcade/tasks/${t}/picks?character=daf`, {});
  assert.equal(r.status, 422);
});

// ---------- The product's title is never the task's title (owner, 2026-12-15) ----------

test('MAKE IT with an empty Title box: the product gets its type\'s standard title, never the task\'s, and so do the cover and listing', async () => {
  const t = await taskOf('monthly-calendar');
  const r = await call('POST', `/api/arcade/tasks/${t}/make?character=daf`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  const title = app.db.value<string>('SELECT title FROM products WHERE id = ?', r.body.productId)!;
  assert.notEqual(title, 'Produce 12 US letter month pages.');
  assert.equal(title, defaultTitleFor(app, 'monthly-calendar'));
  await idle(app);
  // The cover and the listing are built from the product's title, so the task's words reach neither.
  const listings = app.db.all<{ title: string }>('SELECT l.title FROM listings l JOIN product_versions v ON v.id = l.version_id WHERE v.product_id = ?', r.body.productId);
  assert.ok(listings.length > 0, 'a listing was written');
  for (const l of listings) assert.doesNotMatch(l.title, /Produce 12/);
});

test('MAKE IT with a title the owner typed: that title is the product\'s', async () => {
  const t = await taskOf('habit-tracker');
  const r = await call('POST', `/api/arcade/tasks/${t}/make?character=daf`, { title: 'Gentle Habit Tracker for Busy Parents' });
  assert.equal(app.db.value('SELECT title FROM products WHERE id = ?', r.body.productId), 'Gentle Habit Tracker for Busy Parents');
  await idle(app);
});

test('title idea with no AI: the standard title, and the panel is told why', async () => {
  const t = await taskOf('weekly-planner');
  const r = await call('POST', `/api/arcade/tasks/${t}/title-idea?character=daf`, {});
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.equal(r.body.source, 'fallback');
  assert.equal(r.body.title, defaultTitleFor(app, 'weekly-planner'));
  assert.match(r.body.notice, /standard title/);
});

test('title idea with the AI: a clean sellable title; quotes stripped; a repeat or an overlong one falls back', async () => {
  const t = await taskOf('monthly-calendar');
  const ok1 = await withReasonAi(app, async () => call('POST', `/api/arcade/tasks/${t}/title-idea?character=daf`, { brief: 'Floral, calm.' }), { title: '"Botanical Floral Monthly Calendar"' } as never);
  assert.equal(ok1.body.source, 'ai');
  assert.equal(ok1.body.title, 'Botanical Floral Monthly Calendar');
  const again = await withReasonAi(app, async () => call('POST', `/api/arcade/tasks/${t}/title-idea?character=daf`, { avoid: ['Botanical Floral Monthly Calendar'] }), { title: 'Botanical Floral Monthly Calendar' } as never);
  assert.equal(again.body.source, 'fallback');
  const long = await withReasonAi(app, async () => call('POST', `/api/arcade/tasks/${t}/title-idea?character=daf`, {}), { title: 'x'.repeat(100) } as never);
  assert.equal(long.body.source, 'fallback');
});

test('every product type has a standard title to fall back on', () => {
  for (const def of productTypes()) assert.ok(defaultTitleFor(app, def.id).length >= 3, def.id);
});

test('New product form picks: fixed list with no AI, unknown type refused', async () => {
  const r = await call('POST', '/api/products/picks', { productType: 'goal-planner' });
  assert.equal(r.status, 200, JSON.stringify(r.body));
  assert.deepEqual(r.body.picks, fallbackPicks('goal-planner'));
  assert.equal((await call('POST', '/api/products/picks', { productType: 'nope' })).status, 422);
});
