// "Check the free AIs" (owner, 2026-12-05, items 30 and 31): every free image AI and picture-reading model gets one
// real call; an AI with no key is listed but not called; a retired model says so; results are kept with "last worked".
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { checkFreeAis, latestChecks, visionCandidates } from '../src/engine/generation/aiCheck.ts';
import { mockServer, lineArtPng, type MockServer } from './mockServers.ts';
import { tempDir } from './helpers.ts';

let app: App;
const servers: MockServer[] = [];
let visionRetired = false;
before(async () => {
  const secrets = new MemorySecretStore();
  app = bootstrap({ dataDir: tempDir(), secrets, logConsole: false, pacing: false });
  const pics = await mockServer(() => ({ raw: lineArtPng(64, 64), headers: { 'content-type': 'image/png' } }));
  const nvidia = await mockServer((body) => visionRetired && body?.model === 'meta/llama-3.2-90b-vision-instruct'
    ? { status: 410, json: { status: 410, title: 'Gone' } }
    : { json: { model: body?.model, choices: [{ message: { content: 'Red.' }, finish_reason: 'stop' }] } });
  servers.push(pics, nvidia);
  const g = app.settings.get('generation');
  app.settings.update('generation', {
    pollinations: { ...g.pollinations, baseUrl: pics.url, maxRetries: 0 },
    nvidia: { ...g.nvidia, baseUrl: nvidia.url },
    vision: { provider: 'nvidia', model: 'meta/llama-3.2-90b-vision-instruct' },
  });
  await secrets.set('nvidia_api_key', 'nvapi-test-key-123456');
});
after(async () => {
  for (const s of servers) await s.close();
  await app.close();
});

test('the chosen picture-reading model is tried first, then the ones seen working', () => {
  const c = visionCandidates(app);
  assert.deepEqual(c[0], { provider: 'nvidia', model: 'meta/llama-3.2-90b-vision-instruct' });
  assert.ok(c.some((x) => x.model === 'nvidia/nemotron-3.5-super-vl-120b-a12b'));
});

test('a check calls each free AI once, skips the ones with no key, and keeps the results', async () => {
  const rows = await checkFreeAis(app);
  const img = (p: string) => rows.find((r) => r.kind === 'image' && r.provider === p)!;
  assert.equal(img('pollinations').outcome, 'ok', img('pollinations').detail);
  assert.match(img('pollinations').detail, /64 × 64 px/);
  assert.match(img('pollinations').detail, /pollinations\.ai" mark/, 'the watermark is pointed out');
  for (const p of ['gemini', 'together', 'huggingface', 'openrouter']) {
    assert.equal(img(p).outcome, 'skipped', p);
    assert.match(img(p).detail, /No .* key is saved/);
  }
  const vis = rows.filter((r) => r.kind === 'vision');
  assert.equal(vis.length, 2);
  assert.ok(vis.every((r) => r.ok), JSON.stringify(vis));
  assert.match(vis[0].detail, /answered "Red\."/);
  const latest = latestChecks(app);
  assert.equal(latest.length, rows.length);
  assert.ok(latest.find((r) => r.provider === 'pollinations')!.last_ok_at);
});

test('a retired model fails with a plain reason, and "last worked" still shows the earlier pass', async () => {
  visionRetired = true;
  await checkFreeAis(app, 'vision');
  const old = latestChecks(app).find((r) => r.kind === 'vision' && r.model === 'meta/llama-3.2-90b-vision-instruct')!;
  assert.equal(old.ok, false);
  assert.match(old.detail, /has retired/);
  assert.ok(old.last_ok_at, 'the earlier pass is remembered');
  const other = latestChecks(app).find((r) => r.kind === 'vision' && r.model === 'nvidia/nemotron-3.5-super-vl-120b-a12b')!;
  assert.equal(other.ok, true);
});

test('nothing is called while AI is paused', async () => {
  app.settings.update('general', { aiPaused: true });
  await assert.rejects(checkFreeAis(app), /AI is paused/);
  app.settings.update('general', { aiPaused: false });
});
