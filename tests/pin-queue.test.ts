// Pin queue (owner chose "A now, B later", 2026-12-08): pins from the marketing kit, linked to the live listing,
// with a board from Settings and a "Mark posted" record. Nothing contacts Pinterest.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { PIN_BOARD_CATEGORIES, pinBoardKey } from '../src/config/settings.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide } from '../src/engine/approval/service.ts';
import { recordManualPublication } from '../src/engine/publishing/service.ts';
import { pinQueue, markPinPosted, unmarkPinPosted } from '../src/engine/publishing/pins.ts';
import { parsePinterestCopy, pinterestCopy, withTracking } from '../src/engine/packaging/marketing.ts';
import { productTypes } from '../src/engine/producttypes/registry.ts';
import { getVersion, listingsForVersion } from '../src/db/repos.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

let app: App;
let worker: Worker;
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  worker = createWorker(app);
  worker.start();
});
after(async () => {
  await worker.stop();
  await app.close();
});

test('pin copy reads back exactly what the marketing kit writes', () => {
  const text = pinterestCopy({ title: 'Habit Tracker: Daily Wins', shopName: 'Shop', slug: 'habit-tracker', features: ['31-day grid', 'Notes box', 'Monthly review'], included: ['PDF', 'Letter and A4'], usage: 'Print it.', keywords: ['habit tracker', 'printable', 'daily'], pageCount: 4, paperLabel: 'US Letter', previewCount: 4 });
  const { pins, keywords } = parsePinterestCopy(text);
  assert.equal(pins.length, 3);
  assert.equal(pins[0].title, 'Habit Tracker: Daily Wins');
  assert.match(pins[1].description, /31-day grid\. Notes box\. Monthly review\./);
  assert.equal(pins[2].tracking, '?utm_source=pinterest&utm_medium=pin&utm_campaign=habit-tracker-pin-3');
  assert.deepEqual(keywords, ['habit tracker', 'printable', 'daily']);
});

test('the tracking ending joins any link, keeping what the link already has', () => {
  assert.equal(withTracking('https://shop.gumroad.com/l/abc', '?utm_source=pinterest&utm_medium=pin'), 'https://shop.gumroad.com/l/abc?utm_source=pinterest&utm_medium=pin');
  assert.equal(withTracking('https://www.etsy.com/listing/123/x?ref=shop', '?utm_source=pinterest'), 'https://www.etsy.com/listing/123/x?ref=shop&utm_source=pinterest');
});

test('every product category has a board box in Settings', () => {
  const keys = Object.keys(app.settings.get('pinterest').boards);
  for (const t of productTypes()) assert.ok(PIN_BOARD_CATEGORIES.includes(t.category), `${t.id}: category "${t.category}" has no board box`);
  assert.deepEqual(keys.sort(), PIN_BOARD_CATEGORIES.map(pinBoardKey).sort());
  assert.equal(pinBoardKey('Calendars & Planners'), 'calendars-and-planners');
});

test('pins join the queue once the listing is live, link to it with tracking, and can be marked posted and undone', async () => {
  const { product, version } = createProduct(app, { productType: 'habit-tracker', params: { months: 1 } });
  addToBatch(app, createBatch(app, 'Pins', 'manual'), version.id);
  startPipeline(app, version.id, { marketplaces: ['gumroad'] });
  await idle(app);
  assert.equal(getVersion(app.db, version.id).status, 'ready');
  const listing = listingsForVersion(app.db, version.id)[0];

  assert.equal(pinQueue(app, 'all').length, 0, 'not in the queue before it is published');

  decide(app, app.db.value<string>('SELECT id FROM approval_items WHERE version_id = ?', version.id)!, { decision: 'approved' });
  recordManualPublication(app, listing.id, { externalUrl: 'https://myshop.gumroad.com/l/habits' });
  app.settings.update('pinterest', { boards: { productivity: 'Printable Planners' }, fallbackBoard: 'Everything' });

  const [q] = pinQueue(app);
  assert.equal(q.productId, product.id);
  assert.equal(q.category, 'Productivity');
  assert.equal(q.board, 'Printable Planners');
  assert.equal(q.pins.length, 3);
  assert.equal(q.pins[0].links[0].url, `https://myshop.gumroad.com/l/habits?utm_source=pinterest&utm_medium=pin&utm_campaign=${product.slug}-pin-1`);
  assert.ok(q.pins.every((p) => p.title && p.description && !p.posted));

  app.settings.update('pinterest', { boards: { productivity: '' } });
  assert.equal(pinQueue(app)[0].board, 'Everything', 'a blank category uses the fallback board');

  assert.throws(() => markPinPosted(app, version.id, 1, { listingId: listing.id, pinUrl: 'https://pinterest.com.evil.example/pin/1' }), /pinterest\.com/);
  assert.throws(() => markPinPosted(app, version.id, 1, { listingId: 'lst_nope' }), /isn't live for this version/);
  assert.throws(() => markPinPosted(app, version.id, 9, { listingId: listing.id }), /not found/i);

  const posted = markPinPosted(app, version.id, 2, { listingId: listing.id, board: 'Everything', pinUrl: 'https://www.pinterest.com/pin/12345/' });
  assert.equal(posted.posted?.board, 'Everything');
  assert.match(posted.posted!.link, /utm_campaign=.*-pin-2$/);
  assert.throws(() => markPinPosted(app, version.id, 2, { listingId: listing.id }), /already marked/);
  assert.equal(app.db.value<number>("SELECT count(*) FROM audit_events WHERE action = 'pin.marked_posted'"), 1);

  assert.deepEqual(pinQueue(app, 'posted')[0].pins.filter((p) => p.posted).map((p) => p.pinNo), [2]);
  assert.equal(pinQueue(app, 'waiting').length, 1, 'still waiting: two pins left');

  // Repackaging writes the kit again with new file records; the posted pin stays posted.
  const { packageVersion } = await import('../src/engine/packaging/service.ts');
  await packageVersion(app, version.id);
  assert.ok(pinQueue(app, 'all')[0].pins.find((p) => p.pinNo === 2)!.posted);

  for (const n of [1, 3]) markPinPosted(app, version.id, n, { listingId: listing.id });
  assert.equal(pinQueue(app, 'waiting').length, 0, 'all posted, nothing waiting');

  unmarkPinPosted(app, version.id, 3);
  assert.equal(pinQueue(app, 'waiting')[0].pins.filter((p) => !p.posted).length, 1);
  assert.throws(() => unmarkPinPosted(app, version.id, 3), /not found/i);
});
