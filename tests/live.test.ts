// The Live tab: what is posted on every platform, the Gumroad check, and the hand-recorded link that used to be
// reported as deleted. Gumroad is a local stand-in server.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createBatch, addToBatch } from '../src/engine/approval/batches.ts';
import { decide } from '../src/engine/approval/service.ts';
import { recordManualPublication } from '../src/engine/publishing/service.ts';
import { refreshGumroadListings, syncGumroadSales } from '../src/engine/publishing/gumroad.ts';
import { addGumroadProducts, addPost, deletePost, editPost, findGumroadProducts, liveItems, setDown } from '../src/engine/publishing/live.ts';
import { linkKey, platformKey, platformOfUrl } from '../src/core/platforms.ts';
import { listingsForVersion } from '../src/db/repos.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { mockServer, type MockServer } from './mockServers.ts';
import { tempDir, idle } from './helpers.ts';

let app: App;
let worker: Worker;
let srv: MockServer;
let products: any[] = [];
let productId = '';

before(async () => {
  srv = await mockServer((_b, _i, path) => {
    if (path === '/products') return { json: { success: true, products } };
    const one = products.find((p) => path === `/products/${p.id}`);
    if (one) return { json: { success: true, product: one } };
    if (path.startsWith('/sales')) return { json: { success: true, sales: [{ id: 's1', product_id: 'REAL1', price: 499, created_at: '2026-12-01T10:00:00Z' }] } };
    return { status: 404, json: { success: false, message: 'not found' } };
  });
  const secrets = new MemorySecretStore();
  await secrets.set('gumroad_token', 'test-token-1234567890');
  app = bootstrap({ dataDir: tempDir(), secrets, logConsole: false, pacing: false });
  app.settings.update('marketplaces', { publishingEnabled: true, gumroad: { apiBaseUrl: srv.url } });
  worker = createWorker(app);
  worker.start();
  const { product, version } = createProduct(app, { productType: 'habit-tracker', params: { months: 1 } });
  productId = product.id;
  addToBatch(app, createBatch(app, 'Live', 'manual'), version.id);
  startPipeline(app, version.id, { marketplaces: ['gumroad'] });
  await idle(app);
  decide(app, app.db.value<string>('SELECT id FROM approval_items WHERE version_id = ?', version.id)!, { decision: 'approved' });
  recordManualPublication(app, listingsForVersion(app.db, version.id)[0].id, { externalUrl: 'https://tester.gumroad.com/l/habits' });
});
after(async () => {
  await worker.stop();
  await app.close();
  await srv.close();
});

test('a Gumroad listing recorded by its link is found on the account, not called deleted', async () => {
  products = [{ id: 'REAL1', name: 'Habits', published: true, short_url: 'https://tester.gumroad.com/l/habits', price: 499, currency: 'usd' }];
  assert.equal(liveItems(app)[0].saidBy, 'user', 'nothing is claimed for Gumroad before it is asked');
  assert.equal(liveItems(app)[0].postedAt, null, 'the day it went up is not known, only when it was recorded');
  assert.deepEqual(await refreshGumroadListings(app), { checked: 1, changed: 1, removed: 0 });
  const [i] = liveItems(app);
  assert.deepEqual([i.state, i.saidBy, i.notFound, i.productId], ['active', 'gumroad', false, productId]);
  assert.equal(app.db.value('SELECT external_id FROM external_listings'), 'REAL1', "Gumroad's own id is saved, so sales match too");
  assert.equal((await syncGumroadSales(app)).imported, 1);
});

test('a row the old check wrongly called deleted is put right, and an unplaced link stays unknown', async () => {
  app.db.run("UPDATE external_listings SET external_id = 'https://tester.gumroad.com/l/habits', state = 'removed'");
  assert.equal((await refreshGumroadListings(app)).removed, 0);
  assert.equal(liveItems(app)[0].state, 'active');
  app.db.run("UPDATE external_listings SET external_id = 'https://tester.gumroad.com/l/habits'");
  const saved = products;
  products = [];
  assert.deepEqual(await refreshGumroadListings(app), { checked: 1, changed: 1, removed: 0, unmatched: 1 });
  assert.deepEqual([liveItems(app)[0].state, liveItems(app)[0].notFound], ['unknown', true]);
  products = saved;
  await refreshGumroadListings(app);
  // With the real id known, a 404 does mean it was deleted.
  products = [];
  await refreshGumroadListings(app);
  assert.deepEqual([liveItems(app)[0].state, liveItems(app)[0].saidBy], ['removed', 'gumroad']);
  products = saved;
  await refreshGumroadListings(app);
  assert.equal(liveItems(app)[0].removedAt, null, 'back up again clears the taken-down day');
});

test('finding other Gumroad products lists only the missing ones and adds only what is ticked', async () => {
  products = [...products, { id: 'OUT1', name: 'Made elsewhere', published: true, short_url: 'https://tester.gumroad.com/l/outside', price: 300, currency: 'usd' }, { id: 'OUT2', name: 'A draft', published: false, short_url: 'https://tester.gumroad.com/l/draft', price: 100 }];
  const f = await findGumroadProducts(app);
  assert.deepEqual([f.total, f.products.map((p) => p.id)], [3, ['OUT1', 'OUT2']]);
  assert.equal(liveItems(app).length, 1, 'looking saves nothing');
  assert.deepEqual(await addGumroadProducts(app, ['OUT1', 'REAL1', 'NOPE']), { added: 1, noLink: 0 });
  const out = liveItems(app).find((i) => i.title === 'Made elsewhere')!;
  assert.deepEqual([out.origin, out.productId, out.priceCents, out.state, out.postedAt], ['gumroad', null, 300, 'active', null]);
  await addGumroadProducts(app, ['OUT2']);
  assert.equal(liveItems(app).find((i) => i.title === 'A draft')!.priceCents, null, 'a price with no currency is not guessed to be dollars');
  assert.deepEqual((await findGumroadProducts(app)).products, []);
  assert.equal(app.db.value("SELECT count(*) FROM performance_observations WHERE metric = 'orders'"), 1, 'outside items add nothing to Sales');
});

test('things typed in are kept under their platform, checked for the wrong site and for repeats', () => {
  const id = addPost(app, { platform: 'Teachers Pay Teachers', url: 'https://www.teacherspayteachers.com/Product/Abc-1', title: 'Reading log' });
  assert.equal(liveItems(app).find((i) => i.id === id)!.platform, 'tpt');
  assert.throws(() => addPost(app, { platform: 'TPT', url: 'https://teacherspayteachers.com/Product/Abc-1/?ref=x', title: 'Again' }), /already in the list/);
  assert.throws(() => addPost(app, { platform: 'PromptBase', url: 'https://payhip.com/b/x', title: 'Wrong' }), /isn't on PromptBase, it's on Payhip/);
  assert.throws(() => addPost(app, { platform: 'Payhip', url: 'http://payhip.com/b/x', title: 'x' }), /https/);
  const kofi = addPost(app, { platform: '  Ko-fi ', url: 'https://ko-fi.com/s/1', title: 'Pages', productId, priceCents: 250, postedOn: '2026-12-01' });
  const i = liveItems(app).find((x) => x.id === kofi)!;
  assert.deepEqual([i.platformName, i.productId, i.postedAt, i.saidBy, i.state], ['Ko-fi', productId, '2026-12-01', 'user', 'unknown']);
  editPost(app, kofi, { platform: 'Ko-fi', url: 'https://ko-fi.com/s/1', title: 'Pages 2' });
  assert.equal(liveItems(app).find((x) => x.id === kofi)!.title, 'Pages 2');
  deletePost(app, kofi);
  assert.equal(liveItems(app).some((x) => x.id === kofi), false);
});

test('"I took it down" keeps the row, and only Gumroad can overrule it', async () => {
  const tpt = liveItems(app).find((i) => i.platform === 'tpt')!;
  setDown(app, 'post', tpt.id, true);
  assert.deepEqual([liveItems(app).find((i) => i.id === tpt.id)!.state, liveItems(app).find((i) => i.id === tpt.id)!.saidBy], ['removed', 'user']);
  setDown(app, 'post', tpt.id, false);
  assert.equal(liveItems(app).find((i) => i.id === tpt.id)!.state, 'unknown');
  const g = liveItems(app).find((i) => i.kind === 'listing')!;
  setDown(app, 'listing', g.id, true);
  assert.equal((await refreshGumroadListings(app, g.id)).checked, 1);
  assert.equal(liveItems(app).find((i) => i.id === g.id)!.state, 'active', 'Gumroad says it is still up');
});

test('the Publishing lock stops every Gumroad read on the tab', async () => {
  app.settings.update('marketplaces', { publishingEnabled: false });
  const n = srv.calls.length;
  await assert.rejects(findGumroadProducts(app), /locked/);
  await assert.rejects(addGumroadProducts(app, ['OUT1']), /locked/);
  assert.equal((await refreshGumroadListings(app)).locked, true);
  assert.equal(srv.calls.length, n);
});

test('platform names, links and repeats', () => {
  assert.equal(platformKey('teachers pay teachers'), 'tpt');
  assert.equal(platformKey('Creative Fabrica'), 'Creative Fabrica');
  assert.equal(platformOfUrl('https://www.pinterest.co.uk/pin/1'), 'pinterest');
  assert.equal(platformOfUrl('https://notetsy.com/x'), null);
  assert.equal(linkKey('https://www.Etsy.com/listing/1/?ref=2'), linkKey('https://etsy.com/listing/1'));
});
