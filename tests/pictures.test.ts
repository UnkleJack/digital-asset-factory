// Pictures that get stuck (owner, 2026-12-29: "I want both of those to be looked at and fixed"): notes asking a mandala
// set for more pages changed nothing, and one refused picture threw away a whole illustrated set.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { countAskedFor, countFromNote } from '../src/core/noteCount.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { retryJob } from '../src/jobs/queue.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createProduct, buildContextFromSpec } from '../src/engine/specification/service.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide } from '../src/engine/approval/service.ts';
import { reworkRegenerate } from '../src/engine/approval/workbench.ts';
import { checkRemakeParams, remakeSettings } from '../src/engine/approval/remakeSettings.ts';
import { generateContent, keptPicturesDir } from '../src/engine/generation/service.ts';
import { productType } from '../src/engine/producttypes/registry.ts';
import { getSpec, getVersion } from '../src/db/repos.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { lineArtPng, mockServer, type MockReply, type MockServer } from './mockServers.ts';
import { tempDir, idle } from './helpers.ts';

/** A real JPEG (a circle, 48 x 48), which is what Cloudflare sends. */
const JPEG = '/9j/4AAQSkZJRgABAQAAAQABAAD/2wBDAA0JCgsKCA0LCgsODg0PEyAVExISEyccHhcgLikxMC4pLSwzOko+MzZGNywtQFdBRkxOUlNSMj5aYVpQYEpRUk//wAALCAAwADABAREA/8QAGgAAAgMBAQAAAAAAAAAAAAAAAAYDBAUCB//EACsQAAEDAwMEAQMFAQAAAAAAAAECAwQABRESITEGExRBIhYkkRUjMkJRYf/aAAgBAQAAPwD06iiiiiisS+XqTEmxbXaYiZdxlJUoBa9KGEDbuOY305I294IBzgGn9GtTvn1Hc513Udy2twssBQ2CktoxpIG3O+SfdH0Rb4nzsMqdaHhvmO+pSHFD+OtKiQoA522zk1PartOZu4sV8aT5PaK481BCUTAk74T/AFWAQSkZ9nYYywUUsdD/AHzFw6gXuq6ylKbJ2UGUEobSoDYEYVxnOdyaZ6KX+uIjkjpl+RHKUSrepM1hajshTZ1E44J06gARjJrZgS259vjTWQpLchpLqAoYICgCM/8Ad6npY6C+0tMmyObPWqU4wdWynEFRWlzTykKCjjnOOaZ6KwutpnidKTkob7r0pHistA4U4tz44SOSQCTgc4rTtcP9PtUOD3O54zCGdeMatKQM49cVapfvNsuLN0bvXT4Y8nSUzIziigTEAfEZ4CxwCR73OBgkPrKySHTHkyFW6UlOpceegsLQPWSr45IIIAOcGu5vWFgiaEpuLUp53IaZifvrcV6SNOQCSQBnGarwYVxvV3au15ZSxAYTrgwF5K0Lzs66OAvHA306vRBJZaKKgmQok9oNTorElsK1BDzYWAf9wfe5/NcQrbAt+vwIMaL3Ma+y0lGrHGcDfk/mrVFf/9k=';
const picture = (n: number): MockReply => ({ json: { result: { image: lineArtPng(256 + n * 8, 256).toString('base64') }, success: true, errors: [], messages: [] } });
const refused: MockReply = { status: 400, json: { result: null, success: false, errors: [{ code: 3030, message: 'AiError: the prompt was turned down' }], messages: [] } };

let app: App;
let worker: Worker;
let images: MockServer;
let answer: (prompt: string, n: number) => MockReply = (_p, n) => picture(n);
before(async () => {
  images = await mockServer((b, n) => answer(String(b.prompt), n));
  const secrets = new MemorySecretStore();
  await secrets.set('cloudflare_api_token', 'cf-token-123456');
  app = bootstrap({ dataDir: tempDir(), secrets, logConsole: false, pacing: false });
  app.settings.update('scheduler', { retryBaseSeconds: 1 });
  const g = app.settings.get('generation');
  app.settings.update('generation', { imageProvider: 'cloudflare', imageFallbackOrder: [], cloudflare: { ...g.cloudflare, accountId: '0123456789abcdef0123456789abcdef', baseUrl: images.url } });
  worker = createWorker(app);
  worker.start();
});
after(async () => {
  await worker.stop();
  await app.close();
  await images.close();
});

const make = async (productType: string, params: Record<string, unknown>) => {
  const { version } = createProduct(app, { productType, params });
  addToBatch(app, createBatch(app, 'Test', 'manual'), version.id);
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app, 300_000);
  return getVersion(app.db, version.id);
};
const itemFor = (versionId: string) => app.db.value<string>('SELECT id FROM approval_items WHERE version_id = ?', versionId)!;
const paramsOf = (versionId: string) => getSpec(app.db, getVersion(app.db, versionId).spec_id).params as Record<string, unknown>;
const art = (versionId: string) => app.assets.forVersion(versionId).filter((a) => a.kind.startsWith('artwork_'));

test('a note\'s number of pages is read, and numbers that mean something else are not', () => {
  const cases: [string, number | number[] | null][] = [
    ["There are only 10 here. There's supposed to be 25 in each one of these.", 25],
    ['it needs to be redone where it is doing at least 25 images', 25],
    ['i need at least 35 of these images in each', 35],
    ['At least 20', 20],
    ['75 unique mandala images please', 75],
    ['add 5 more pages', 15],
    ['make it 12 and more intricate', 12],
    ['I wanted 25 images, not 10 images', 25],
    ['Either 20 pages or 30 pages', [20, 30]],
    ['There are only 10 pages', null],
    ['The title on page 3 is too small', null],
    ['Lines should be at least 2 mm thick', null],
    ['It should be 8 x 10 and at least 300 dpi', null],
    ['Use at least 12 rings', null],
    ['add more shapes, more intricate', null],
    ['', null],
  ];
  for (const [note, want] of cases) {
    const got = countAskedFor(note, 10);
    assert.deepEqual(got && ('count' in got ? got.count : got.unclear), want, note);
  }
});

test('the number from the note stays inside what the kind can have, and the line under the note says so', () => {
  const s = { countKey: 'pages', current: { pages: 10 }, fields: { pages: { min: 1, max: 50 } } };
  assert.deepEqual(countFromNote('at least 35 images', s), { value: 35, say: "Your note asks for 35 pages, so it's set to 35. It was 10." });
  assert.equal(countFromNote('at least 75 images', s)!.value, 50);
  assert.match(countFromNote('at least 75 images', s)!.say, /most this kind can have is 50/);
  assert.equal(countFromNote('20 pages or 30 pages', s)!.value, undefined, 'two numbers: nothing is guessed');
  assert.equal(countFromNote('keep it at least 10 pages', s), null, 'already so');
});

test('mandalas: Send back with 35 pages and more detail makes 35 different, more detailed pages', async () => {
  const v = await make('mandala-coloring', { pages: 2, detail: 'simple' });
  assert.equal(v.status, 'ready', v.error ?? '');
  const s = remakeSettings(app, v.id);
  assert.equal(s.drawn, true);
  assert.equal(s.countKey, 'pages');
  assert.deepEqual(s.current, { pages: 2, detail: 'simple', symmetry: 'auto', motifSet: 'classic', cover: true });
  assert.equal(s.fields.pages.max, 50);

  const r = decide(app, itemFor(v.id), { decision: 'revision_requested', notes: 'at least 35 of these, more intricate', params: { pages: 35, detail: 'detailed' } });
  await idle(app, 300_000);
  const next = getVersion(app.db, r.newVersionId!);
  assert.equal(next.status, 'ready', next.error ?? '');
  assert.equal(next.qa_status, 'passed');
  assert.deepEqual([paramsOf(next.id).pages, paramsOf(next.id).detail], [35, 'detailed']);
  assert.equal(new Set(art(next.id).map((a) => a.sha256)).size, 35);
  assert.equal(new Set((next.content as { pageTitles: string[] }).pageTitles).size, 35, 'every page has its own name');
  assert.equal(app.assets.forVersion(next.id).find((a) => a.kind === 'pdf')!.page_count, 37, '35 pages, the cover and the license page');
});

test('a mandala saved with the old "complexity" setting shows it as detail, and can be remade with more pages', async () => {
  const { version } = createProduct(app, { productType: 'mandala-coloring', params: { pages: 3 } });
  app.db.run('UPDATE product_specs SET params = ? WHERE id = ?', JSON.stringify({ pages: 3, complexity: 'detailed', cover: true }), version.spec_id);
  app.db.run("UPDATE product_versions SET status = 'failed' WHERE id = ?", version.id);
  assert.equal(remakeSettings(app, version.id).current.detail, 'detailed');
  const { newVersionId } = reworkRegenerate(app, version.id, 'needs 4 pages', 'user', { pages: 4 });
  await idle(app, 300_000);
  assert.equal(getVersion(app.db, newVersionId).status, 'ready');
  assert.equal(art(newVersionId).length, 4);
  assert.equal(paramsOf(newVersionId).detail, 'detailed');
});

test('settings are refused before anything is decided when they are not offered or out of range', async () => {
  const v = await make('maze-activity', { pages: 1 });
  assert.throws(() => checkRemakeParams(app, v.id, { pages: 31 }), /Invalid parameters/);
  assert.throws(() => checkRemakeParams(app, v.id, { colour: 'red' }), /can't be changed here: colour/);
  checkRemakeParams(app, v.id, { pages: 30 });
  const journal = createProduct(app, { productType: 'guided-journal', params: { pages: 5 } });
  const s = remakeSettings(app, journal.version.id);
  assert.deepEqual([s.drawn, s.current], [false, { pages: 5 }], 'where the AI writes the words, only the count is offered');
});

test('illustrated: a picture that is turned down is asked for once more in other words, and the set is finished', async () => {
  let no = 1;
  const from = images.calls.length;
  answer = (_p, n) => (n - from === 1 && no-- > 0 ? refused : picture(n));
  const v = await make('illustrated-coloring', { pages: 3 });
  assert.equal(v.status, 'ready', v.error ?? '');
  assert.equal(images.calls.length - from, 4, 'three pictures, one of them asked for twice');
  const [, first, again] = images.calls.slice(from).map((c) => String((c.body as { prompt: string }).prompt));
  const scene = (v.content as { subjects: string[] }).subjects[1];
  assert.notEqual(first, again, 'the second try uses other words');
  assert.ok(first.includes(scene) && again.includes(scene), 'for the same scene');
  const page = art(v.id).find((a) => a.provenance.subject === scene)!;
  assert.equal(page.provenance.prompt, again, 'the record keeps the words that made the picture');
  assert.equal(existsSync(keptPicturesDir(app, v.id)), false, 'nothing is left over once the set is saved');
});

test('illustrated: when one picture can\'t be made the error names its scene, and trying again only makes what is missing', async () => {
  const from = images.calls.length;
  answer = (_p, n) => (n - from >= 2 ? refused : picture(n));
  const v = await make('illustrated-coloring', { pages: 4 });
  assert.equal(v.status, 'failed');
  const scene = (v.content as { subjects: string[] }).subjects[2];
  assert.ok(v.error!.includes(`Picture 3 of 4 ("${scene}") couldn't be made`), v.error!);
  assert.equal(images.calls.length - from, 4, 'two made, the third asked for twice');

  answer = (_p, n) => picture(n);
  retryJob(app, app.db.value<string>("SELECT id FROM jobs WHERE version_id = ? AND type = 'generate_artwork'", v.id)!);
  await idle(app, 300_000);
  assert.equal(getVersion(app.db, v.id).status, 'ready');
  assert.equal(images.calls.length - from, 6, 'only the last two were made');
  assert.equal(art(v.id).length, 4);
});

test('illustrated: a JPEG from the provider is saved as a real PNG', async () => {
  answer = () => ({ json: { result: { image: JPEG }, success: true, errors: [], messages: [] } });
  const v = await make('illustrated-coloring', { pages: 1 });
  const [a] = art(v.id);
  const file = app.assets.read(a);
  assert.equal(file.toString('hex', 0, 8), '89504e470d0a1a0a');
  assert.deepEqual([a.mime, a.width_px, a.height_px], ['image/png', 48, 48]);
});

test('illustrated: too few scenes stops before any picture is made, and the AI is asked again for the rest', async () => {
  const from = images.calls.length;
  const v = await make('illustrated-coloring', { pages: 8 });
  assert.equal(v.status, 'failed');
  assert.match(v.error!, /needs 8 scenes and has 6, so no pictures were made/);
  assert.equal(images.calls.length, from);

  const def = productType('illustrated-coloring');
  const ctx = buildContextFromSpec(app, getSpec(app.db, v.spec_id), 'Test');
  const scenes = (n: number) => ({ coverSubtitle: 'Pages to color', subjects: Array.from({ length: n }, (_, i) => `a cat number ${i} on a chair`) });
  const asked: number[] = [];
  const real = app.providers.text;
  app.providers.text = { id: 'nvidia', model: () => 'm', isConfigured: async () => true, generateStructured: async (req: any) => {
    asked.push(asked.length);
    const checked = req.schema.safeParse(scenes(asked.length === 1 ? 5 : 8));
    if (!checked.success) { const { ProviderError } = await import('../src/core/errors.ts'); throw new ProviderError('nvidia', 'invalid_output', checked.error.issues[0].message); }
    return { data: checked.data, usage: { inputTokens: 1, outputTokens: 1 }, model: 'm' };
  } } as never;
  try {
    const { content } = await generateContent(app, def, ctx, {});
    assert.equal((content as { subjects: string[] }).subjects.length, 8);
    assert.equal(asked.length, 2, 'five scenes for eight pages counts as a bad answer');
  } finally {
    app.providers.text = real;
  }
});
