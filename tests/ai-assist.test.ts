// Edit content → "Ask the AI to rewrite", Change design → "Describe the look", and fresh pages on a note-redo of a
// seed-drawn product (owner, 2026-12-09). The AI is a stand-in here; nothing reaches a real provider.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { buildServer } from '../src/server/app.ts';
import { createProduct, buildContextFromSpec } from '../src/engine/specification/service.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide } from '../src/engine/approval/service.ts';
import { productType } from '../src/engine/producttypes/registry.ts';
import { getSpec, getVersion } from '../src/db/repos.ts';
import { reworkRegenerate } from '../src/engine/approval/workbench.ts';
import { tempDir } from './helpers.ts';

let app: App;
beforeEach(() => { app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false }); });
afterEach(async () => { await app.close(); });

type TextProviderLike = typeof app.providers.text;
function standInAi(answer: (prompt: string, system: string) => unknown): { prompt: string; system: string }[] {
  const calls: { prompt: string; system: string }[] = [];
  const standIn = {
    ...app.providers.text,
    id: 'standin',
    isConfigured: async () => true,
    model: () => 'stand-in-model',
    generateStructured: async (req: { schema: { parse: (x: unknown) => unknown }; prompt: string; system: string }) => {
      calls.push({ prompt: req.prompt, system: req.system });
      return { data: req.schema.parse(answer(req.prompt, req.system)), usage: { inputTokens: 10, outputTokens: 10, images: null }, model: 'stand-in-model', servedByFallback: false };
    },
  } as unknown as TextProviderLike;
  (app as unknown as { providers: { text: TextProviderLike } }).providers = { ...app.providers, text: standIn };
  return calls;
}

/** A finished product with words, made without the AI. */
function finished(productType: string, params: Record<string, unknown>, content: unknown = null) {
  const { product, version } = createProduct(app, { productType, params });
  app.db.run("UPDATE product_versions SET status = 'ready', content = ? WHERE id = ?", content === null ? null : JSON.stringify(content), version.id);
  return { productId: product.id, versionId: version.id };
}

const PLANNER_WORDS = { coverSubtitle: 'One week at a time', weeklyFocus: ['Plan ahead', 'Rest well', 'Drink water', 'Call a friend'] };

test('Ask the AI to rewrite: returns words with the note applied, from the words in the editor; saves nothing', async () => {
  const server: FastifyInstance = await buildServer({ app, worker: null as never, scheduler: null, port: 4401, startedAt: new Date() });
  try {
    const H = { host: '127.0.0.1:4401', 'x-daf-client': '1', 'content-type': 'application/json' };
    const post = (url: string, body: unknown) => server.inject({ method: 'POST', url, headers: H, payload: JSON.stringify(body) });
    const p = finished('weekly-planner', { startDate: '2027-01-04', weeks: 4 }, PLANNER_WORDS);
    const calls = standInAi((prompt) => {
      const words = JSON.parse(prompt.split('Current words:\n')[1].split('\n\nOwner')[0]);
      return { ...words, weeklyFocus: words.weeklyFocus.map((w: string) => `Fitness: ${w}`) };
    });
    // The owner had already changed the subtitle by hand: the AI starts from that, not from the saved words.
    const edited = { ...PLANNER_WORDS, coverSubtitle: 'My own subtitle' };
    const r = await post(`/api/versions/${p.versionId}/ai-rewrite`, { note: 'Make every weekly focus line about fitness', content: edited });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().content.coverSubtitle, 'My own subtitle');
    assert.equal(r.json().content.weeklyFocus[0], 'Fitness: Plan ahead');
    assert.equal(r.json().aiAssist.model, 'stand-in-model');
    assert.match(calls[0].prompt, /Owner's note: """Make every weekly focus line about fitness"""/);
    assert.match(calls[0].prompt, /covering 4 weeks/, 'the usual content instructions are included');
    assert.equal(app.db.value('SELECT count(*) FROM product_versions WHERE product_id = ?', p.productId), 1, 'nothing saved');

    // Saving the AI's words records that the AI helped.
    const saved = await post(`/api/versions/${p.versionId}/edit`, { content: r.json().content, aiAssist: r.json().aiAssist });
    assert.equal(saved.statusCode, 200, saved.body);
    const prov = JSON.parse(app.db.value<string>('SELECT content_provenance FROM product_versions WHERE id = ?', saved.json().newVersionId)!);
    assert.equal(prov.generator, 'user_edit');
    assert.equal(prov.aiAssist.note, 'Make every weekly focus line about fitness');

    // No note, keyboard-mash, or a kind whose words the AI doesn't write: refused before any AI call.
    const n = calls.length;
    assert.equal((await post(`/api/versions/${saved.json().newVersionId}/ai-rewrite`, { note: ' ' })).statusCode, 422);
    assert.equal((await post(`/api/versions/${saved.json().newVersionId}/ai-rewrite`, { note: 'asdfasdf qwerty' })).statusCode, 422);
    const m = finished('mandala-coloring', {});
    const mr = await post(`/api/versions/${m.versionId}/ai-rewrite`, { note: 'Make the cover subtitle friendlier' });
    assert.equal(mr.statusCode, 422);
    assert.match(mr.body, /does not write the words/);
    assert.equal(calls.length, n);

    // AI switched off: says so instead of making something up.
    (app as unknown as { providers: { text: unknown } }).providers = { ...app.providers, text: { ...app.providers.text, isConfigured: async () => false } };
    const off = await post(`/api/versions/${saved.json().newVersionId}/ai-rewrite`, { note: 'Make every weekly focus line about sleep' });
    assert.equal(off.statusCode, 422);
    assert.match(off.body, /can't help right now/);
  } finally {
    await server.close();
  }
});

test('Describe the look: the AI picks one of the design systems and a paper; nothing is saved', async () => {
  const server: FastifyInstance = await buildServer({ app, worker: null as never, scheduler: null, port: 4402, startedAt: new Date() });
  try {
    const H = { host: '127.0.0.1:4402', 'x-daf-client': '1', 'content-type': 'application/json' };
    const post = (url: string, body: unknown) => server.inject({ method: 'POST', url, headers: H, payload: JSON.stringify(body) });
    const p = finished('weekly-planner', { startDate: '2027-01-04', weeks: 4 }, PLANNER_WORDS);
    const designs = app.db.all<{ id: string; name: string }>('SELECT id, name FROM design_systems ORDER BY name');
    const want = designs[designs.length - 1];
    const calls = standInAi(() => ({ designSystemId: want.id, paper: { size: 'a4', orientation: 'portrait', grayscale: true }, why: 'Warm and calm, and grayscale saves ink.' }));
    const r = await post(`/api/versions/${p.versionId}/suggest-look`, { note: 'soft and cozy for a winter gift, and save ink' });
    assert.equal(r.statusCode, 200, r.body);
    assert.equal(r.json().designSystemId, want.id);
    assert.equal(r.json().designSystemName, want.name);
    assert.deepEqual(r.json().paper, { size: 'a4', orientation: 'portrait', grayscale: true });
    for (const d of designs) assert.ok(calls[0].prompt.includes(`id ${d.id}: ${d.name}`), `lists ${d.name}`);
    assert.equal(app.db.value('SELECT count(*) FROM product_versions WHERE product_id = ?', p.productId), 1, 'nothing saved');

    // A made-up design is refused rather than saved.
    standInAi(() => ({ designSystemId: 'dsn_nope', paper: { size: 'letter', orientation: 'portrait', grayscale: false }, why: 'x' }));
    const bad = await post(`/api/versions/${p.versionId}/suggest-look`, { note: 'something bright and bold' });
    assert.equal(bad.statusCode, 422);
  } finally {
    await server.close();
  }
});

test('redo with a note: seed-drawn kinds get fresh pages; AI-written kinds keep the seed', () => {
  standInAi(() => ({ intelligible: true, usable: true, tip: '' }));
  const seedOf = (versionId: string) => getSpec(app.db, getVersion(app.db, versionId).spec_id).seed;
  const m = finished('mandala-coloring', {});
  const m2 = reworkRegenerate(app, m.versionId, 'Use a winter theme in the listing words');
  assert.notEqual(seedOf(m2.newVersionId), seedOf(m.versionId), 'mandala: new pages');
  const w = finished('word-search', { puzzles: 1 });
  const w2 = reworkRegenerate(app, w.versionId, 'Use animal words in every word list');
  assert.equal(seedOf(w2.newVersionId), seedOf(w.versionId), 'word search: the note changes the words, the seed stays');
});

test('Return for revision in Batch approval: seed-drawn kinds get fresh pages too (owner, 2026-12-09)', () => {
  const seedOf = (versionId: string) => getSpec(app.db, getVersion(app.db, versionId).spec_id).seed;
  const sendBack = (versionId: string, notes: string) => {
    const batch = createBatch(app, 'Test', 'manual');
    addToBatch(app, batch, versionId);
    const item = app.db.value<string>('SELECT id FROM approval_items WHERE version_id = ?', versionId)!;
    return decide(app, item, { decision: 'revision_requested', notes }).newVersionId!;
  };
  const m = finished('mandala-coloring', {});
  assert.notEqual(seedOf(sendBack(m.versionId, 'The mandala lines on page 2 are too thick')), seedOf(m.versionId));
  const w = finished('word-search', { puzzles: 1 });
  assert.equal(seedOf(sendBack(w.versionId, 'The word list on page 1 needs animal words')), seedOf(w.versionId));
});

test('a weekly planner whose first week starts in December shows its own year on the cover', () => {
  const { version, product } = createProduct(app, { productType: 'weekly-planner', params: { startDate: '2027-01-01', weeks: 2, weekStart: 1 } });
  assert.equal(product.title, '2027 Weekly Planner');
  const ctx = buildContextFromSpec(app, getSpec(app.db, version.spec_id), product.title);
  const out = productType('weekly-planner').render(ctx as never, PLANNER_WORDS as never, []) as { pages: { html?: string; body?: unknown }[] };
  const cover = JSON.stringify(out.pages[0]);
  assert.match(cover, /class=\\"big\\">2027</);
  assert.doesNotMatch(cover, />2026</);
  assert.match(JSON.stringify(out.pages[1]), /Dec 28/, 'the first week still starts on Monday Dec 28');
});
