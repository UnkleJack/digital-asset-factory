// Shop images and the marketplace image rules (owner chose "Use the real limits, make 8 images" on 2026-12-09).
// The saved rules asked for 15-99 images, but Gumroad takes at most 8 covers and Etsy at most 20 photos, so every
// listing came out "invalid". Now: rules above a platform's own limit can't be saved, migration 026 brings saved rules
// back inside them, packing draws 8 shop images from the product's pages, and "Re-check invalid listings" fixes old ones.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { marketplaceRuleProblems, PLATFORM_LIMITS, SettingsSchema } from '../src/config/settings.ts';
import { MIGRATIONS_DIR } from '../src/db/migrate.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { getVersion, listingsForVersion } from '../src/db/repos.ts';
import { recheckInvalidListings } from '../src/engine/listing/recheck.ts';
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

test('the built-in rules match what Etsy and Gumroad allow, and packing aims for 8 images', () => {
  const m = SettingsSchema.parse({}).marketplaces;
  assert.equal(m.etsy.rules.imagesMax, 20);
  assert.equal(m.gumroad.rules.imagesMax, 8);
  assert.equal(m.listingImageCount, 8);
  assert.deepEqual(marketplaceRuleProblems(m), [], 'the defaults never break a platform limit');
  assert.equal(PLATFORM_LIMITS.gumroad.imagesMax, 8);
});

test('Settings refuses rules a marketplace can never meet, with a plain reason', () => {
  assert.throws(() => app.settings.update('marketplaces', { gumroad: { rules: { imagesMin: 15, imagesMax: 99 } } }), /Gumroad allows at most 8 for number of images/);
  assert.throws(() => app.settings.update('marketplaces', { etsy: { rules: { titleMax: 198 } } }), /Etsy allows at most 140 for title length/);
  assert.throws(() => app.settings.update('marketplaces', { generic: { rules: { imagesMin: 15, imagesMax: 10 } } }), /minimum images \(15\) is above the maximum \(10\)/);
  assert.equal(app.settings.get('marketplaces').gumroad.rules.imagesMax, 8, 'nothing was saved');
});

test('migration 026 brings the saved 15-99 rules back inside the platform limits and keeps everything else', () => {
  const sql = readFileSync(join(MIGRATIONS_DIR, '026_marketplace_real_limits.sql'), 'utf8');
  const saved = {
    etsy: { enabled: true, rules: { titleMin: 30, titleMax: 198, descriptionMin: 149, descriptionMax: 20000, tagsMin: 5, tagsMax: 35, tagMaxLen: 20, imagesMin: 15, imagesMax: 99, filesMax: 199, fileMaxBytes: 20971518, priceMinCents: 99, unverifiedRules: ['imagesMax', 'filesMax', 'fileMaxBytes', 'priceMinCents'] } },
    gumroad: { enabled: true, rules: { titleMin: 20, titleMax: 199, descriptionMin: 150, descriptionMax: 20000, tagsMin: 5, tagsMax: 35, tagMaxLen: 40, imagesMin: 15, imagesMax: 99, filesMax: 100, fileMaxBytes: 262143894, priceMinCents: 99, unverifiedRules: ['titleMax', 'tagsMax', 'imagesMax'] } },
    aiDisclosure: 'art_and_text',
  };
  app.db.run("INSERT INTO settings (key, value, updated_at) VALUES ('marketplaces', ?, 'x') ON CONFLICT(key) DO UPDATE SET value = excluded.value", JSON.stringify(saved));
  app.db.exec(sql);
  const after = JSON.parse(app.db.value<string>("SELECT value FROM settings WHERE key = 'marketplaces'")!);
  assert.deepEqual([after.gumroad.rules.imagesMin, after.gumroad.rules.imagesMax], [1, 8]);
  assert.deepEqual([after.etsy.rules.imagesMin, after.etsy.rules.imagesMax], [1, 20]);
  assert.deepEqual([after.etsy.rules.titleMax, after.etsy.rules.tagsMax, after.etsy.rules.filesMax], [140, 13, 5]);
  assert.deepEqual([after.etsy.rules.titleMin, after.etsy.rules.tagsMin, after.gumroad.rules.titleMax, after.gumroad.rules.tagsMax], [30, 5, 199, 35], 'other saved rules are untouched');
  assert.deepEqual(after.etsy.rules.unverifiedRules, ['fileMaxBytes', 'priceMinCents']);
  assert.deepEqual(after.gumroad.rules.unverifiedRules, ['titleMax', 'tagsMax']);
  assert.equal(after.aiDisclosure, 'art_and_text');
  app.db.run("DELETE FROM settings WHERE key = 'marketplaces'");
  (app.settings as unknown as { cached: unknown }).cached = null;
});

test('packing draws 8 shop images from the product pages, and the listings pass', async () => {
  const { version } = createProduct(app, { productType: 'habit-tracker', params: { months: 2 } });
  startPipeline(app, version.id, { marketplaces: ['etsy', 'gumroad'] });
  await idle(app);
  const v = getVersion(app.db, version.id);
  assert.equal(v.status, 'ready', `version status ${v.status}: ${v.error}`);
  const imgs = app.assets.forVersion(version.id, 'listing_image');
  assert.equal(imgs.length, 8);
  assert.equal(new Set(imgs.map((a) => a.sha256)).size, 8, 'no two images are the same');
  for (const l of listingsForVersion(app.db, version.id)) {
    assert.equal(l.status, 'ready', `${l.marketplace}: ${JSON.stringify(l.validation.issues)}`);
    assert.equal(l.image_asset_ids.length, 8);
  }
});

test('Re-check redraws missing images for stuck listings and puts the product back to ready, without AI', async () => {
  // A product made the old way: 3 shop images, then failed by a rule asking for more.
  app.settings.update('marketplaces', { listingImageCount: 3 });
  const { version } = createProduct(app, { productType: 'todo-checklist' });
  startPipeline(app, version.id, { marketplaces: ['gumroad'] });
  await idle(app);
  assert.equal(app.assets.forVersion(version.id, 'listing_image').length, 3);
  const [l] = listingsForVersion(app.db, version.id);
  app.db.update('listings', l.id, { status: 'invalid', validation: JSON.stringify({ issues: [{ field: 'images', message: 'needs 15-99 images (now 3)' }], notes: [] }) });
  app.db.update('product_versions', version.id, { status: 'qa_failed', qa_status: 'failed', error: 'Release checks failed' });
  app.settings.update('marketplaces', { listingImageCount: 8 });
  const before = { title: l.title, description: l.description, tags: l.tags };

  const r = await recheckInvalidListings(app);
  assert.equal(r.checked, 1);
  assert.equal(r.nowReady, 1, JSON.stringify(r.stillInvalid));
  assert.equal(r.imagesRebuilt, 1);
  const [after] = listingsForVersion(app.db, version.id);
  assert.equal(after.status, 'ready');
  assert.equal(after.image_asset_ids.length, 8);
  assert.deepEqual({ title: after.title, description: after.description, tags: after.tags }, before, 'the words are not touched');
  assert.equal(app.assets.forVersion(version.id, 'listing_image').length, 8);
  const v = getVersion(app.db, version.id);
  assert.equal(v.status, 'ready', `version status ${v.status}: ${v.error}`);
  assert.notEqual(v.qa_status, 'failed');
});

test('Re-check also points a draft listing on the same product at the redrawn pictures, and changes nothing else about it', async () => {
  // Redrawing deletes the version's old shop images. A draft listing next to the invalid one must not be left pointing at them.
  app.settings.update('marketplaces', { listingImageCount: 3 });
  const { version } = createProduct(app, { productType: 'cleaning-schedule' });
  startPipeline(app, version.id, { marketplaces: ['etsy', 'gumroad'] });
  await idle(app);
  assert.equal(getVersion(app.db, version.id).status, 'ready', `version status: ${getVersion(app.db, version.id).error}`);
  const all = listingsForVersion(app.db, version.id);
  const gumroad = all.find((l) => l.marketplace === 'gumroad')!;
  const etsy = all.find((l) => l.marketplace === 'etsy')!;
  assert.equal(etsy.image_asset_ids.length, 3);
  app.db.update('listings', gumroad.id, { status: 'invalid', validation: JSON.stringify({ issues: [{ field: 'images', message: 'needs 15-99 images (now 3)' }], notes: [] }) });
  app.db.update('listings', etsy.id, { status: 'draft' });
  app.settings.update('marketplaces', { listingImageCount: 8 });
  const draftBefore = listingsForVersion(app.db, version.id).find((l) => l.id === etsy.id)!;

  const r = await recheckInvalidListings(app);
  assert.equal(r.checked, 1, 'only the invalid listing counts as checked');
  assert.equal(r.imagesRebuilt, 1);
  const draft = listingsForVersion(app.db, version.id).find((l) => l.id === etsy.id)!;
  const live = app.assets.forVersion(version.id, 'listing_image').map((a) => a.id);
  assert.equal(draft.image_asset_ids.length, 8, 'the draft now has the 8 redrawn pictures');
  assert.ok(draft.image_asset_ids.every((id) => live.includes(id)), 'every picture the draft points at still exists');
  assert.equal(draft.status, 'draft', 'its status is not changed');
  assert.deepEqual({ title: draft.title, description: draft.description, tags: draft.tags, validation: draft.validation }, { title: draftBefore.title, description: draftBefore.description, tags: draftBefore.tags, validation: draftBefore.validation }, 'words and checks are not touched');
});
