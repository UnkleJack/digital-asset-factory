// Authorship records through the app's real path: made by the worker, approved and posted by the same functions the
// screens call, and AI pictures from a provider that reports its seed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide, startOver } from '../src/engine/approval/service.ts';
import { openWarnings } from '../src/engine/approval/warnings.ts';
import { recordManualPublication } from '../src/engine/publishing/service.ts';
import { generateArtwork, imageGeneratorFor, keptPicturesDir } from '../src/engine/generation/service.ts';
import { productType } from '../src/engine/producttypes/registry.ts';
import { FalImageProvider } from '../src/engine/generation/providers.ts';
import { recordStore } from '../src/engine/records/store.ts';
import { picturesOfVersion } from '../src/engine/records/service.ts';
import { mockServer, lineArtPng } from './mockServers.ts';
import { CHROME, idle, makeContext, tempDir } from './helpers.ts';

let app: App;
let worker: Worker;
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  app.settings.update('scheduler', { retryBaseSeconds: 1 });
  app.settings.update('qa', { spellingEnabled: false });
  app.settings.update('marketplaces', { publishingEnabled: true });
  worker = createWorker(app);
  worker.start();
});
after(async () => {
  await worker.stop();
  await app.close();
});

async function finished(pages = 1) {
  const { version, product } = createProduct(app, { productType: 'mandala-coloring', params: { pages } });
  const batch = createBatch(app, 'Batch', 'manual');
  addToBatch(app, batch, version.id);
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  return { product, versionId: version.id, itemId: app.db.value<string>('SELECT id FROM approval_items WHERE version_id = ?', version.id)! };
}

test('approving sets the finished picture, and posting fills in where it went live', { skip: !CHROME }, async () => {
  const { versionId, itemId } = await finished();
  const id = picturesOfVersion(app, versionId)[0]!.recordId;
  decide(app, itemId, { decision: 'approved', notes: 'Even line weight all round', acceptWarnings: openWarnings(app, versionId).length > 0 || undefined });
  const store = recordStore(app);
  let r = store.read(id);
  assert.deepEqual(r.decision, { kept: true, why: 'Even line weight all round' });
  assert.equal(r.final_file, '04-final.svg');
  assert.equal(r.log.find((l) => l.what === 'decision')!.by, 'you');
  assert.deepEqual(r.human_steps, [], 'approving is a decision, not a drawing');
  const listing = app.db.value<string>("SELECT id FROM listings WHERE version_id = ? AND marketplace = 'etsy'", versionId)!;
  recordManualPublication(app, listing, { externalUrl: 'https://www.etsy.com/listing/123' });
  r = store.read(id);
  assert.match(r.publication.first_published, /^\d{4}-\d\d-\d\d$/);
  assert.equal(r.publication.where, 'Etsy: https://www.etsy.com/listing/123');
  assert.equal(r.publication.ai_label, '', 'the app\'s own drawing engine is not AI, so there was no AI paragraph to note');
});

test('sending one back and starting over are both written down with the reason', { skip: !CHROME }, async () => {
  const a = await finished();
  decide(app, a.itemId, { decision: 'regenerate_requested', notes: 'The centre is a black blob' });
  const r = recordStore(app).read(picturesOfVersion(app, a.versionId)[0]!.recordId);
  assert.deepEqual(r.decision, { kept: false, why: 'The centre is a black blob' });
  await idle(app);
  assert.equal(recordStore(app).read(r.id).machine_steps.length, 2, 'the remake is in the same record');
  const b = await finished();
  startOver(app, b.itemId, 'Back to the drawing board');
  assert.deepEqual(recordStore(app).read(picturesOfVersion(app, b.versionId)[0]!.recordId).decision, { kept: false, why: 'Back to the drawing board' });
});

test('an AI picture\'s provenance carries the exact words, the settings sent, the time and the seed the provider gave', async () => {
  const png = lineArtPng(256, 256);
  const srv = await mockServer((_b, _i, path) => (path.includes('img') ? { headers: { 'content-type': 'image/png' }, raw: png } : { json: { images: [{ url: `${srv.url}/img` }], seed: 123456789 } }));
  try {
    const fal = new FalImageProvider(async () => 'k', () => ({ model: 'flux/schnell', baseUrl: `${srv.url}/fal-ai`, timeoutMs: 5000, maxRetries: 0, extraInput: { num_inference_steps: 4 } }), async () => {});
    const real = app.providers.image;
    app.providers.image = fal;
    app.settings.update('generation', { imageProvider: 'fal' });
    const make = (await imageGeneratorFor(app, {}))!;
    const { provenance: p } = await make('a castle', { size: 'portrait' });
    app.providers.image = real;
    assert.equal(p.prompt, 'a castle');
    assert.equal(p.seed, '123456789');
    assert.ok(p.madeAt);
    assert.deepEqual(p.settings, { size: 'portrait', image_size: 'portrait_4:5', num_inference_steps: 4 });
  } finally {
    await srv.close();
  }
});

test('AI pictures of a version that was dropped halfway are recorded before the app clears them', async () => {
  const { version } = createProduct(app, { productType: 'mandala-coloring', params: { pages: 1 } });
  app.db.run("UPDATE product_versions SET status = 'rejected' WHERE id = ?", version.id);
  const dir = keptPicturesDir(app, version.id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'a-1.png'), 'halfway');
  writeFileSync(join(dir, 'a-1.json'), JSON.stringify({ widthPx: 1, heightPx: 1, provenance: { generator: 'fal', model: 'flux/schnell', prompt: 'a castle' } }));
  const def = productType('illustrated-coloring');
  // Making the next AI set is what clears old ones. This one has nothing to draw with, so it stops right after.
  app.providers.image = { id: 'fal', isConfigured: async () => true, model: () => 'm', generateImage: async () => { throw new Error('stop'); } };
  await generateArtwork(app, def, makeContext(def), def.deterministicContent(makeContext(def), Math.random), { versionId: 'ver_none' }).catch(() => undefined);
  assert.equal(existsSync(dir), false);
  const kept = app.db.value<string>("SELECT id FROM image_records WHERE record_key LIKE 'unused:%'")!;
  assert.equal(recordStore(app).read(kept).machine_steps[0]!.prompt, 'a castle');
});
