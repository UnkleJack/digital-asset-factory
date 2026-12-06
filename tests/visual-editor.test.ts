// The visual editor (owner, 2026-12-05: "overhaul the edit surface"): a live preview drawn from edited words with
// nothing saved, field-by-field errors, and the two saves: a new version, or a variation (a new product) with the words.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { previewEdit } from '../src/engine/specification/editPreview.ts';
import { createVariation } from '../src/engine/bundling/service.ts';
import { getProduct, getVersion } from '../src/db/repos.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

let app: App;
let worker: Worker;
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  app.settings.update('scheduler', { retryBaseSeconds: 1 });
  worker = createWorker(app);
  worker.start();
});
after(async () => {
  await worker.stop();
  await app.close();
});

test('preview draws the edited words and saves nothing; a bad edit names the field', async () => {
  const { product, version } = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  const v = getVersion(app.db, version.id);
  const edited = structuredClone(v.content) as { coverSubtitle: string; puzzles: { title: string; words: string[] }[] };
  edited.puzzles[0].title = 'Garden Friends';
  const before = app.db.value<number>('SELECT count(*) FROM product_versions');
  const p = await previewEdit(app, version.id, edited, 2);
  assert.ok(p.pages.length >= 1 && p.pages[0].startsWith('data:image/png;base64,'));
  assert.ok(p.pageCount >= 2);
  assert.deepEqual(p.overflow, []);
  assert.equal(app.db.value<number>('SELECT count(*) FROM product_versions'), before, 'nothing saved');
  assert.equal(getProduct(app.db, product.id).current_version_id, version.id);

  edited.puzzles[0].words[0] = 'NOT A WORD!';
  await assert.rejects(previewEdit(app, version.id, edited), (e: { details?: { path: string }[] }) => e.details?.[0]?.path === 'puzzles.0.words.0');
});

test('save as a variation makes a new product with the edited words; the original is untouched', async () => {
  const { product, version } = createProduct(app, { productType: 'word-search', params: { puzzles: 1 } });
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  const original = getVersion(app.db, version.id).content as { coverSubtitle: string };
  const edited = { ...(structuredClone(getVersion(app.db, version.id).content) as object), coverSubtitle: 'Twelve calm puzzles for quiet evenings' };
  const r = createVariation(app, product.id, { axes: {}, content: edited });
  assert.deepEqual(r.axes, ['words']);
  await idle(app);
  const nv = getVersion(app.db, r.versionId);
  assert.equal((nv.content as { coverSubtitle: string }).coverSubtitle, 'Twelve calm puzzles for quiet evenings', 'the AI or library did not overwrite the edit');
  assert.notEqual(nv.status, 'failed', nv.error ?? '');
  assert.equal((nv.content_provenance as { generator: string }).generator, 'user_edit');
  assert.equal((getVersion(app.db, version.id).content as { coverSubtitle: string }).coverSubtitle, original.coverSubtitle, 'original unchanged');
  assert.throws(() => createVariation(app, product.id, { axes: {} }), /must change at least one/);
});
