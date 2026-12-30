// Authorship records filling themselves in as products are made, decided and published (owner, 2026-12-28), and the
// owner's own steps, which only the screen can add.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createProduct, createVersion } from '../src/engine/specification/service.ts';
import { keptPicturesDir } from '../src/engine/generation/service.ts';
import { runStage } from '../src/jobs/pipeline.ts';
import type { JobRow } from '../src/jobs/queue.ts';
import { updateVersion } from '../src/db/repos.ts';
import { recordStore } from '../src/engine/records/store.ts';
import { addCorrection, addHumanStep, addRecordFile, recordDecision, recordPublication, recordUnusedPictures, recordVersionArtwork, safely, setOwnFields, suggestedSteps, unrecordedPictures } from '../src/engine/records/service.ts';
import { claimSummary } from '../src/engine/records/claim.ts';
import { vagueNote } from '../src/core/stepNote.ts';
import { tempDir } from './helpers.ts';

const apps: App[] = [];
after(async () => {
  for (const a of apps) await a.close();
});
function start(): App {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  apps.push(app);
  return app;
}
const stage = (app: App, type: string, versionId: string) => runStage(app, { id: 'job_x', type, version_id: versionId, payload: { versionId } } as unknown as JobRow);
/** A real mandala product, taken as far as its pictures. No Chrome and no AI needed. */
async function mandalas(app: App, pages = 2, extra: Record<string, unknown> = {}) {
  const made = createProduct(app, { productType: 'mandala-coloring', title: 'Dragon Mandalas', params: { pages }, seed: 42, ...extra });
  await stage(app, 'generate_content', made.version.id);
  await stage(app, 'generate_artwork', made.version.id);
  return made;
}
const ids = (app: App) => app.db.all<{ id: string }>('SELECT id FROM image_records ORDER BY seq').map((r) => r.id);

test('making a product writes one record per picture, with what the app really knows', async () => {
  const app = start();
  const theme = app.db.get<{ id: string; name: string }>('SELECT id, name FROM themes LIMIT 1')!;
  const { version } = await mandalas(app, 2, { themeId: theme.id });
  const store = recordStore(app);
  assert.deepEqual(ids(app), ['DAF-0001', 'DAF-0002']);
  const r = store.read('DAF-0001');
  assert.equal(r.theme, theme.name);
  assert.equal(r.machine_steps.length, 1);
  const s = r.machine_steps[0]!;
  assert.equal(s.model, 'procedural-mandala');
  assert.equal(s.model_version, '2');
  assert.match(s.seed, /^\d+$/);
  assert.match(s.settings, /symmetry: \d+/);
  assert.equal(s.prompt, '');
  assert.equal(s.score, null);
  assert.ok(s.when);
  assert.equal(s.output_file, '02-generated/v1-mandala-01.svg');
  assert.match(s.daf_version, /^[0-9a-f]{12}/);
  assert.deepEqual(r.human_steps, [], 'the app never adds a human step');
  assert.equal(r.decision.kept, null);
  const asset = app.assets.forVersion(version.id).find((a) => a.rel_path.endsWith('mandala-01.svg'))!;
  assert.equal(r.file_hashes[s.output_file], asset.sha256);
  assert.equal(unrecordedPictures(app).length, 0);
  assert.equal(recordVersionArtwork(app, version.id), 0, 'recording it again adds nothing');
});

test('a remade product adds its new pictures to the same record and keeps the old ones', async () => {
  const app = start();
  const { version } = await mandalas(app, 1);
  updateVersion(app.db, version.id, { status: 'ready' });
  recordDecision(app, version.id, { kept: false, why: 'Too busy in the middle', by: 'you' });
  const v2 = createVersion(app, { origin: 'regenerate', fromVersionId: version.id, specChanges: { newSeed: true } });
  await stage(app, 'generate_content', v2.id);
  await stage(app, 'generate_artwork', v2.id);
  recordDecision(app, v2.id, { kept: true, why: 'Clean lines', by: 'you' });
  const store = recordStore(app);
  assert.deepEqual(ids(app), ['DAF-0001']);
  const r = store.read('DAF-0001');
  assert.deepEqual(r.machine_steps.map((s) => s.output_file), ['02-generated/v1-mandala-01.svg', '02-generated/v2-mandala-01.svg']);
  assert.deepEqual(r.decision, { kept: true, why: 'Clean lines' });
  assert.equal(r.final_file, '04-final.svg');
  assert.equal(r.file_hashes['04-final.svg'], r.file_hashes['02-generated/v2-mandala-01.svg']);
  assert.deepEqual(r.log.filter((l) => l.what === 'decision').map((l) => [l.version, l.kept, l.note]), [[1, false, 'Too busy in the middle'], [2, true, 'Clean lines']]);
  assert.ok(store.check(r.id).ok);
});

test('rejecting a later version doesn\'t undo the one that was kept', async () => {
  const app = start();
  const { version } = await mandalas(app, 1);
  recordDecision(app, version.id, { kept: true, why: 'Good', by: 'you' });
  const v2 = createVersion(app, { origin: 'regenerate', fromVersionId: version.id, specChanges: { newSeed: true } });
  await stage(app, 'generate_content', v2.id);
  await stage(app, 'generate_artwork', v2.id);
  recordDecision(app, v2.id, { kept: false, why: 'Worse', by: 'you' });
  assert.deepEqual(recordStore(app).read('DAF-0001').decision, { kept: true, why: 'Good' });
});

test('a redraw of the same version records the old picture before it is thrown away', async () => {
  const app = start();
  const { version } = await mandalas(app, 1);
  // As if the version was made before records existed.
  app.db.exec('DELETE FROM image_record_links; DELETE FROM image_records;');
  const { rmSync } = await import('node:fs');
  rmSync(join(app.paths.imagesDir, 'DAF-0001'), { recursive: true, force: true });
  await stage(app, 'generate_artwork', version.id);
  const r = recordStore(app).read('DAF-0001');
  assert.equal(r.machine_steps[0]!.filled_in_later, true);
  assert.equal(r.machine_steps[0]!.daf_version, '', 'which app version made it is not known, so it stays empty');
});

test('an AI picture keeps its model, words, settings and seed; one that never made it into the set is kept too', async () => {
  const app = start();
  const { product, version } = await mandalas(app, 1);
  const provenance = { generator: 'fal', provider: 'fal', model: 'fal-ai/flux/schnell', promptHash: 'x', generationRunId: 'gen_1', prompt: 'a dragon', seed: 99, settings: { size: 'portrait', steps: 4 }, madeAt: '2026-12-30T01:02:03.000Z', subject: 'dragon' };
  app.assets.write('products/x/coloring-05.png', Buffer.from('png'), { productId: product.id, versionId: version.id, kind: 'artwork_png', role: 'deliverable', mime: 'image/png', pageIndex: 4, provenance });
  assert.equal(recordVersionArtwork(app, version.id), 1);
  const s = recordStore(app).byKey(`${product.id}/coloring-05`)!.machine_steps[0]!;
  assert.equal(s.model, 'fal-ai/flux/schnell');
  assert.equal(s.model_version, '');
  assert.equal(s.prompt, 'a dragon');
  assert.equal(s.seed, '99');
  assert.equal(s.when, '2026-12-30T01:02:03.000Z');
  assert.equal(s.settings, 'provider: fal, size: portrait, steps: 4');

  const dir = keptPicturesDir(app, version.id);
  mkdirSync(dir, { recursive: true });
  for (const [n, png] of [['a-1', 'png'], ['b-1', 'other']]) {
    writeFileSync(join(dir, `${n}.png`), png!);
    writeFileSync(join(dir, `${n}.json`), JSON.stringify({ widthPx: 1, heightPx: 1, provenance }));
  }
  assert.equal(recordUnusedPictures(app, version.id), 1, 'the one already in the set is not recorded again');
  const spare = recordStore(app).read(ids(app).at(-1)!);
  assert.equal(spare.machine_steps[0]!.prompt, 'a dragon');
  assert.equal(spare.log[0]!.what, 'not_used');
  assert.equal(spare.decision.kept, null);
});

test('an imported picture is one record however many products use it, and nobody is said to have made it', async () => {
  const app = start();
  const a = await mandalas(app, 1);
  const b = await mandalas(app, 1);
  const provenance = { generator: 'imported', referenceId: 'ref_1', sourceTool: 'Procreate', originalName: 'dragon.png', sha256: 'z' };
  for (const [i, m] of [a, b].entries()) {
    app.assets.write(`products/i${i}/page-art-01.png`, Buffer.from('pic'), { productId: m.product.id, versionId: m.version.id, kind: 'artwork_png', role: 'deliverable', mime: 'image/png', pageIndex: 9, provenance });
    recordVersionArtwork(app, m.version.id);
  }
  const r = recordStore(app).byKey('import:ref_1')!;
  assert.deepEqual(r.machine_steps, []);
  assert.deepEqual(r.human_steps, []);
  assert.equal(r.used_in.length, 2);
  assert.equal(r.log[0]!.what, 'imported');
  assert.equal(r.log[0]!.source_tool, 'Procreate');
  assert.ok(Object.keys(r.file_hashes)[0]!.startsWith('imported/'));
});

test('pixels drawn or changed on screen are noted, and wait for the owner to say what they did', async () => {
  const app = start();
  const { product, version } = await mandalas(app, 1);
  const put = (body: string, provenance: Record<string, unknown>, v = version.id) => { app.assets.write(`products/s${v}/sprite-01-cat.png`, Buffer.from(body), { productId: product.id, versionId: v, kind: 'artwork_png', role: 'deliverable', mime: 'image/png', pageIndex: 7, provenance }); recordVersionArtwork(app, v); };
  put('one', { generator: 'procedural-sprite@1', seed: 5 });
  const v2 = createVersion(app, { origin: 'edit', fromVersionId: version.id, copyContent: true });
  put('two', { generator: 'procedural-sprite@1', seed: 5, edited: true }, v2.id);
  const store = recordStore(app);
  const r = store.byKey(`${product.id}/sprite-01`)!;
  assert.equal(r.machine_steps.length, 1);
  assert.equal(r.human_steps.length, 0);
  assert.deepEqual(suggestedSteps(r), [{ action: 'redrew', before_file: '02-generated/v1-sprite-01-cat.png', after_file: '03-edits/v2-sprite-01-cat.png' }]);
  addHumanStep(app, r.id, { who: 'Jack', action: 'redrew', before_file: '02-generated/v1-sprite-01-cat.png', after_file: '03-edits/v2-sprite-01-cat.png', what_changed: 'Redrew the tail and gave it stripes' });
  assert.deepEqual(suggestedSteps(store.read(r.id)), []);
});

test('the owner\'s step needs a person, two different files and what changed, and is dated when it is written', async () => {
  const app = start();
  await mandalas(app, 1);
  const id = 'DAF-0001';
  const before = '02-generated/v1-mandala-01.svg';
  const file = addRecordFile(app, id, 'edits', 'dragon wing.psd', Buffer.from('layers')).file;
  assert.equal(file, '03-edits/dragon wing.psd');
  const good = { who: 'Jack', action: 'redrew' as const, before_file: before, after_file: file, what_changed: 'Redrew the left wing and added scales' };
  assert.throws(() => addHumanStep(app, id, { ...good, who: ' ' }), /who/i);
  assert.throws(() => addHumanStep(app, id, { ...good, what_changed: '' }), /what changed/i);
  assert.throws(() => addHumanStep(app, id, { ...good, before_file: '' }), /before/i);
  assert.throws(() => addHumanStep(app, id, { ...good, after_file: before }), /same/i);
  assert.throws(() => addHumanStep(app, id, { ...good, after_file: '03-edits/nope.psd' }), /not found/i);
  const t0 = new Date().toISOString();
  const r = addHumanStep(app, id, good);
  assert.equal(r.human_steps.length, 1);
  assert.ok(r.human_steps[0]!.when >= t0);
  const sketch = addRecordFile(app, id, 'sketch', 'IMG_1.png', Buffer.from('sketch')).file;
  assert.equal(sketch, '01-sketch.png');
  assert.equal(addHumanStep(app, id, { who: 'Jack', action: 'drew', before_file: '', after_file: sketch, what_changed: 'Pencil sketch of the dragon' }).human_steps.length, 2);
  addCorrection(app, id, 1, 'It was the right wing');
  assert.throws(() => addCorrection(app, id, 9, 'x y z'), /step/i);
  const fixed = recordStore(app).read(id);
  assert.equal(fixed.human_steps[0]!.what_changed, good.what_changed, 'the old words stay; the correction is added');
  assert.equal(fixed.log.at(-1)!.what, 'correction');
});

test('an own final and registration are written down with the date they were added', async () => {
  const app = start();
  await mandalas(app, 1);
  const own = addRecordFile(app, 'DAF-0001', 'final', 'finished.png', Buffer.from('mine'));
  assert.equal(own.file, '04-final.png');
  assert.equal(own.inProduct, false, 'it isn\'t the picture in the product, and the screen says so');
  const r = setOwnFields(app, 'DAF-0001', { registration: 'VA 2-345-678', first_published: '2026-12-01' });
  assert.equal(r.final_file, '04-final.png');
  assert.equal(r.publication.registration, 'VA 2-345-678');
  assert.equal(r.publication.first_published, '2026-12-01');
  assert.ok(r.log.some((l) => l.what === 'registration' && l.note!.includes('VA 2-345-678')));
  assert.throws(() => setOwnFields(app, 'DAF-0001', { first_published: 'last week' }), /date/i);
});

test('publishing fills in when, where and the AI label, once per shop', async () => {
  const app = start();
  const { product, version } = await mandalas(app, 1);
  const now = '2026-12-30T10:00:00.000Z';
  const listing = { id: 'lst_1', product_id: product.id, version_id: version.id, marketplace: 'etsy', attributes: { aiDisclosure: 'AI DISCLOSURE\nMade with AI.' } };
  recordPublication(app, listing, { url: 'https://www.etsy.com/listing/1', when: now, confirmed: false });
  recordPublication(app, listing, { url: 'https://www.etsy.com/listing/1', when: now, confirmed: false });
  recordPublication(app, { ...listing, marketplace: 'gumroad', attributes: {} }, { url: 'https://x.gumroad.com/l/a', when: '2026-12-31T00:00:00.000Z', confirmed: true });
  const r = recordStore(app).read('DAF-0001');
  assert.deepEqual(r.publication, { first_published: '2026-12-30', where: 'Etsy: https://www.etsy.com/listing/1; Gumroad: https://x.gumroad.com/l/a', ai_label: 'AI DISCLOSURE\nMade with AI.', registration: '' });
  assert.equal(r.log.filter((l) => l.what === 'published').length, 2);
});

test('a record that can\'t be written never stops a product from being made', async () => {
  const app = start();
  const real = app.paths.imagesDir;
  app.paths.imagesDir = join(app.paths.dataDir, 'nowhere', 'images');
  const { version } = await mandalas(app, 1);
  assert.equal(app.assets.forVersion(version.id).length, 1, 'the picture was made');
  app.paths.imagesDir = real;
  assert.equal(unrecordedPictures(app).length, 1, 'and it is counted as having no record');
  assert.equal(safely(app, 'test', () => { throw new Error('disk full'); }), undefined);
});

test('the summary to share says what to claim and what to disclose, and never shows prompts or settings', async () => {
  const app = start();
  const { product, version } = await mandalas(app, 1);
  app.assets.write('products/x/coloring-05.png', Buffer.from('png'), { productId: product.id, versionId: version.id, kind: 'artwork_png', role: 'deliverable', mime: 'image/png', pageIndex: 4, provenance: { generator: 'cloudflare', provider: 'cloudflare', model: 'flux-1-schnell', prompt: 'SECRET WORDS', seed: 31337, settings: { steps: 4 } } });
  recordVersionArtwork(app, version.id);
  const id = recordStore(app).byKey(`${product.id}/coloring-05`)!.id;
  assert.match(claimSummary(recordStore(app).read(id)).text, /no step by a person/i);
  const sketch = addRecordFile(app, id, 'sketch', 's.png', Buffer.from('s')).file;
  addHumanStep(app, id, { who: 'Jack', action: 'drew', before_file: '', after_file: sketch, what_changed: 'Drew the dragon and its scales' });
  const c = claimSummary(recordStore(app).read(id));
  assert.deepEqual(c.claim, ['Jack drew: Drew the dragon and its scales']);
  assert.match(c.disclose.join(' '), /flux-1-schnell/);
  assert.doesNotMatch(c.text, /SECRET|31337|steps: 4/);
});

test('a note that says nothing gets a tip', () => {
  assert.ok(vagueNote('cleaned up'));
  assert.ok(vagueNote('Fixed it.'));
  assert.equal(vagueNote('Redrew the left wing and added scales'), null);
});

test('files with nothing in them are refused', async () => {
  const app = start();
  await mandalas(app, 1);
  assert.throws(() => addRecordFile(app, 'DAF-0001', 'edits', 'a.psd', Buffer.alloc(0)), /empty/i);
  assert.ok(!existsSync(join(app.paths.imagesDir, 'DAF-0001/03-edits/a.psd')));
  assert.ok(readFileSync(join(app.paths.imagesDir, 'DAF-0001/record.json')));
});
