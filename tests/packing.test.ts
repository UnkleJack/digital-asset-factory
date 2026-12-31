// The packer: products sorted onto up to N open carts by tags, multi-cart membership, the
// backlog and the break, sealing into real bundles, reuse limits and cooldown, and remixing winners.
import { test, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { newId } from '../src/core/ids.ts';
import { feedProduct, runBreak, floor, setExtraTags, productTags, openCart, sealCart, remixWinners, matchScore, onProductFinished, pruneUncleared } from '../src/engine/packing/service.ts';
import { createBundle } from '../src/engine/bundling/service.ts';
import { addPerformance } from '../src/engine/analytics/service.ts';
import { tempDir } from './helpers.ts';

let app: App;
let now = new Date('2026-10-24T12:00:00Z');
const TYPES = ['habit-tracker', 'goal-planner', 'todo-checklist', 'weekly-planner', 'daily-planner', 'budget-planner'];
let n = 0;

beforeEach(() => {
  now = new Date('2026-10-24T12:00:00Z');
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false, clock: { now: () => new Date(now) } });
  app.settings.update('packing', { maxOpenCarts: 3, targetSize: 4, minSize: 3 });
});
afterEach(async () => { await app.close(); });

function theme(name: string): string {
  const id = app.db.value<string>('SELECT id FROM themes WHERE name = ?', name);
  if (id) return id;
  const nid = newId('thm');
  app.db.insert('themes', { id: nid, name, created_at: now.toISOString() });
  return nid;
}

/** A finished, QA-passed, approved product (no rendering needed for packing logic). Packing only takes approved products. */
function finished(title: string, themeName: string | null, opts: { type?: string; extra?: string[]; status?: string; qa?: string } = {}): string {
  const { product, version } = createProduct(app, { productType: opts.type ?? TYPES[n++ % TYPES.length], title, ...(themeName && { themeId: theme(themeName) }) });
  app.db.update('product_versions', version.id, { status: opts.status ?? 'approved', qa_status: opts.qa ?? 'passed' });
  app.assets.write(`products/${product.id}/${version.id}/item.pdf`, '%PDF-1.4 stand-in', { productId: product.id, versionId: version.id, kind: 'pdf', role: 'deliverable', mime: 'application/pdf', pageCount: 3 });
  if (opts.extra) setExtraTags(app, product.id, opts.extra.map((tag) => ({ kind: 'custom' as const, tag })));
  return product.id;
}

test('products sort onto carts by tag; a new theme opens a cart; when every cart is in use the rest wait in the backlog', () => {
  const a = feedProduct(app, finished('Pumpkin habit tracker', 'Halloween'));
  assert.ok(a.opened, 'first product opens a cart');
  const b = feedProduct(app, finished('Spooky goal planner', 'Halloween'));
  assert.deepEqual(b.joined, [a.opened], 'same theme joins the same cart');
  feedProduct(app, finished('Beach planner', 'Summer Beach'));
  feedProduct(app, finished('Snow planner', 'Winter Wonderland'));
  const e = feedProduct(app, finished('Garden planner', 'Spring Garden'));
  assert.equal(e.backlog?.includes('every slot is taken'), true);
  const f = floor(app);
  assert.equal(f.open.length, 3);
  assert.deepEqual(f.open.map((c) => c.slot), [1, 2, 3]);
  assert.equal(f.backlog.length, 1);
  assert.equal(f.open[0].items.length, 2);
});

test('one product can sit in several carts at once through its extra tags', () => {
  const teachers = openCart(app, { tags: [{ kind: 'custom', tag: 'Teachers' }] });
  feedProduct(app, finished('Pumpkin tracker', 'Halloween'));
  const both = feedProduct(app, finished('Classroom Halloween planner', 'Halloween', { extra: ['teachers'] }));
  assert.equal(both.joined.length, 2, 'joined the Halloween cart and the Teachers cart');
  assert.ok(both.joined.includes(teachers));
  assert.ok(productTags(app, both.productId).some((t) => t.tag === 'teachers' && t.source === 'user'));
  assert.ok(productTags(app, both.productId).some((t) => t.tag === 'halloween' && t.source === 'derived'));
  assert.equal(matchScore([{ kind: 'theme', tag: 'halloween' }], [{ kind: 'theme', tag: 'halloween' }, { kind: 'audience', tag: 'teachers' }]), 3 / 4.5);
});

test('a full cart becomes a real pack, frees its slot, and its products wait out the cooldown before a similar pack', () => {
  const ids = ['habit-tracker', 'goal-planner', 'todo-checklist', 'habit-tracker'].map((type, i) => finished(`Halloween ${i}`, 'Halloween', { type }));
  const results = ids.map((id) => feedProduct(app, id));
  const built = results.at(-1)!.built;
  assert.equal(built.length, 1, 'the fourth item filled the cart and it was packed');
  assert.equal(app.db.value<number>('SELECT count(*) FROM bundle_items WHERE bundle_product_id = ?', built[0]), 4);
  assert.equal(app.db.value('SELECT product_type FROM products WHERE id = ?', built[0]), 'bundle');
  const f = floor(app);
  assert.equal(f.open.length, 0);
  assert.equal(f.closed[0].status, 'built');
  // Same theme straight away: cooldown keeps the old items out, a new item opens a fresh cart alone.
  const again = feedProduct(app, ids[0]);
  assert.equal(again.joined.length + (again.opened ? 1 : 0), 1);
  const fresh = feedProduct(app, finished('Halloween E', 'Halloween'));
  assert.equal(fresh.joined.length, 1);
  now = new Date(now.getTime() + 31 * 86_400_000);
});

test('the backlog waits while products are still being made, then the break re-sorts it loosely and gathers leftovers into a variety pack', () => {
  app.settings.update('packing', { maxOpenCarts: 2, targetSize: 6, minSize: 3 });
  feedProduct(app, finished('Halloween A', 'Halloween'));
  feedProduct(app, finished('Beach A', 'Summer Beach'));
  const waiting = ['Garden', 'Snow', 'Autumn'].map((t) => finished(`${t} planner`, `${t} theme`));
  for (const id of waiting) assert.ok(feedProduct(app, id).backlog);
  createProduct(app, { productType: 'habit-tracker', title: 'Still rendering' });
  assert.equal(runBreak(app).ran, false, 'nothing re-sorts while the conveyor is busy');
  app.db.run("UPDATE product_versions SET status = 'failed' WHERE status = 'in_progress'");

  // Carts left untouched past staleHours: too small to pack, so they empty back into the backlog.
  now = new Date(now.getTime() + 80 * 3_600_000);
  const r = runBreak(app);
  assert.equal(r.ran, true);
  assert.equal(r.dissolved.length, 2, 'two stale, under-filled carts were emptied');
  const f = floor(app);
  assert.ok(f.open.length >= 1);
  assert.equal(f.open.reduce((s, c) => s + c.items.length, 0) + f.backlog.length >= 5, true, 'nothing was lost');
});

test('leftovers that match nothing become a variety cart at the break', () => {
  app.settings.update('packing', { maxOpenCarts: 2, targetSize: 8, minSize: 3, staleHours: 700 });
  openCart(app, { tags: [{ kind: 'custom', tag: 'nothing matches this' }] });
  for (const t of ['Garden', 'Snow', 'Autumn', 'Space']) feedProduct(app, finished(`${t} planner`, `${t} theme`));
  // One themed cart opened from the first product, then both slots are used; the rest wait.
  assert.equal(floor(app).backlog.length, 3);
  app.db.run("UPDATE pack_carts SET status = 'dissolved', slot = NULL WHERE name LIKE 'Nothing%'");
  const r = runBreak(app);
  assert.ok(r.variety, 'a variety cart was opened');
  const variety = floor(app).open.find((c) => c.id === r.variety)!;
  assert.equal(variety.origin, 'variety');
  assert.ok(variety.items.length >= 3);
});

test('a pack finished on Packs gets its place in Review, the same as one built by hand', () => {
  app.settings.update('packing', { autoBuild: false });
  for (const t of ['A', 'B', 'C']) feedProduct(app, finished(`Halloween ${t}`, 'Halloween'));
  const { bundleProductId } = sealCart(app, floor(app).open[0].id);
  const items = app.db.all('SELECT i.id FROM approval_items i JOIN products p ON p.current_version_id = i.version_id WHERE p.id = ?', bundleProductId);
  assert.equal(items.length, 1, 'before 2026-12-27 it counted as waiting but could not be opened or approved');
});

test('a pack needs at least min-size usable items, and rejected members are dropped before packing', () => {
  app.settings.update('packing', { autoBuild: false });
  const ids = ['A', 'B', 'C'].map((t) => finished(`Halloween ${t}`, 'Halloween'));
  for (const id of ids) feedProduct(app, id);
  const cart = floor(app).open[0];
  app.db.run("UPDATE product_versions SET status = 'rejected' WHERE id = (SELECT current_version_id FROM products WHERE id = ?)", ids[0]);
  assert.throws(() => sealCart(app, cart.id), /has 2 products that can go in\. A pack needs at least/);
});

test('remixing winners opens a cart around a tag the best sellers share and fills it from the library', () => {
  const a = finished('Teacher tracker', 'Back to School', { extra: ['teachers'] });
  const b = finished('Teacher planner', 'Classroom', { extra: ['teachers'] });
  finished('Teacher checklist', 'Fall', { extra: ['teachers'] });
  for (const id of [a, b]) addPerformance(app, { productId: id, metric: 'revenue_cents', value: 2500, periodStart: '2026-10-01', periodEnd: '2026-10-20', sourceKind: 'manual_entry' });
  const r = remixWinners(app);
  assert.equal(r.tag.tag, 'teachers');
  assert.equal(r.added, 3, 'all three teacher products, winners first');
  assert.equal(floor(app).open.find((c) => c.id === r.cartId)!.origin, 'remix');
});

test('the packaging gate: only approved products are fed, packed or bundled, whatever the old feedOn setting says', () => {
  app.settings.update('packing', { feedOn: 'qa_passed' });
  const ready = finished('Halloween ready', 'Halloween', { status: 'ready' });
  const warned = finished('Halloween warned', 'Halloween', { status: 'ready', qa: 'passed_with_warnings' });
  const readyV = app.db.value<string>('SELECT current_version_id FROM products WHERE id = ?', ready)!;
  onProductFinished(app, readyV, 'approved');
  assert.equal(floor(app).open.length, 0, 'a ready (unapproved) product is not fed');
  assert.match(feedProduct(app, warned).backlog ?? '', /not approved yet/, 'ready with warnings cannot pass the gate');
  assert.throws(() => createBundle(app, { productIds: [ready, warned] }), /isn't approved yet\. Approve it in Review/);

  const ok = finished('Halloween approved', 'Halloween');
  onProductFinished(app, app.db.value<string>('SELECT current_version_id FROM products WHERE id = ?', ok)!, 'approved');
  assert.equal(floor(app).open.length, 1, 'approval feeds the packer even with feedOn = qa_passed saved');
});

test('products sitting in carts or the backlog from before the gate are taken out until approved', () => {
  const a = finished('Snow A', 'Winter');
  const b = finished('Snow B', 'Winter');
  const cart = feedProduct(app, a).opened!;
  feedProduct(app, b);
  // Simulate an item that got in under the old rule: its version is only "ready".
  app.db.run('UPDATE product_versions SET status = ? WHERE id = (SELECT current_version_id FROM products WHERE id = ?)', 'ready', b);
  app.db.run("INSERT INTO packing_backlog (product_id, passes, reason, created_at, updated_at) VALUES (?, 1, 'old', ?, ?)", b, now.toISOString(), now.toISOString());
  assert.equal(pruneUncleared(app), 2);
  const f = floor(app);
  assert.deepEqual(f.open.find((c) => c.id === cart)!.items.map((i: any) => i.id), [a]);
  assert.equal(f.backlog.length, 0);
});

test('related categories share a pack: a geometric pattern book joins a coloring cart, and new carts are built around the family', () => {
  const m = feedProduct(app, finished('Mandala book', null, { type: 'mandala-coloring' }));
  assert.ok(m.opened);
  const cart = floor(app).open[0];
  assert.ok(cart.tags.some((t) => t.tag === 'coloring & art'), 'the new cart is built around the family');
  const g = feedProduct(app, finished('Pattern book', null, { type: 'geometric-pattern-art' }));
  assert.deepEqual(g.joined, [m.opened], 'a geometric pattern book joins the coloring cart');
  // A cart built around one category (as older carts are) still takes its relatives, but not unrelated kinds.
  assert.equal(matchScore([{ kind: 'category', tag: 'geometric patterns' }], [{ kind: 'category', tag: 'coloring pages' }]), 1);
  assert.equal(matchScore([{ kind: 'category', tag: 'food & cooking' }], [{ kind: 'category', tag: 'coloring pages' }]), 0);
});

test('a product that fits no cart says which cart came closest and what it is missing', () => {
  app.settings.update('packing', { maxOpenCarts: 1 });
  feedProduct(app, finished('Mandala book', null, { type: 'mandala-coloring' }));
  const r = feedProduct(app, finished('Pantry list', null, { type: 'pantry-inventory' }));
  assert.match(r.backlog ?? '', /every slot is taken\. Closest: ".*", 0% match; it looks for "coloring & art"/);
  const row = floor(app).backlog[0] as { closest: { name: string; score: number } | null };
  assert.equal(row.closest?.score, 0);
});

test('a jammed floor makes room by itself: it packs the fullest cart that is big enough, and the waiting products get a cart', () => {
  app.settings.update('packing', { maxOpenCarts: 2, targetSize: 4, minSize: 3, staleHours: 700 });
  for (const [t, type] of [['Mandala A', 'mandala-coloring'], ['Mandala B', 'mandala-coloring'], ['Patterns', 'geometric-pattern-art']]) feedProduct(app, finished(t, null, { type }));
  feedProduct(app, finished('Sprites', null, { type: 'pixel-sprites' }));
  for (const type of ['pantry-inventory', 'baking-log']) assert.ok(feedProduct(app, finished(type, null, { type })).backlog);
  const r = runBreak(app);
  assert.equal(r.sealed.length, 1, 'the 3-item coloring cart was packed to free its slot');
  assert.equal(r.unjammed, 1);
  const f = floor(app);
  assert.equal(f.backlog.length, 0, 'both waiting products found a cart');
  assert.ok(f.open.some((c) => c.items.length === 2 && c.tags.some((t) => t.tag === 'home & kitchen')));
});

test('a jammed floor empties the smallest cart only when the waiting products would make a bigger pack', () => {
  app.settings.update('packing', { maxOpenCarts: 2, targetSize: 4, minSize: 3, staleHours: 700 });
  feedProduct(app, finished('Sprites', null, { type: 'pixel-sprites' }));
  feedProduct(app, finished('Mandala', null, { type: 'mandala-coloring' }));
  for (const type of ['pantry-inventory', 'baking-log', 'grocery-list']) feedProduct(app, finished(type, null, { type }));
  const r = runBreak(app);
  assert.equal(r.dissolved.length, 1, 'one single-item cart was emptied for three waiting products');
  assert.equal(r.sealed.length, 0, 'nothing was packed below the minimum');
  const f = floor(app);
  assert.ok(f.open.some((c) => c.items.length === 3 && c.tags.some((t) => t.tag === 'home & kitchen')));
  assert.equal(f.backlog.length, 1, 'the emptied cart\'s product waits; one product alone does not force another swap');
});

test('making room can be turned off', () => {
  app.settings.update('packing', { maxOpenCarts: 2, targetSize: 4, minSize: 3, staleHours: 700, autoUnjam: false });
  feedProduct(app, finished('Sprites', null, { type: 'pixel-sprites' }));
  feedProduct(app, finished('Mandala', null, { type: 'mandala-coloring' }));
  for (const type of ['pantry-inventory', 'baking-log', 'grocery-list']) feedProduct(app, finished(type, null, { type }));
  const r = runBreak(app);
  assert.equal(r.dissolved.length + r.sealed.length + r.unjammed, 0);
  assert.equal(floor(app).backlog.length, 3);
});

test('lowering the "at least" setting applies to carts that are already open', () => {
  // The owner's case: carts opened while the minimum was 4, then Settings changed to 3.
  app.settings.update('packing', { maxOpenCarts: 3, targetSize: 8, minSize: 4, autoBuild: false });
  const ids = ['A', 'B', 'C'].map((t) => finished(`Space ${t}`, 'Space Adventure'));
  for (const id of ids) feedProduct(app, id);
  const cart = floor(app).open[0];
  assert.equal(cart.items.length, 3);
  assert.equal(cart.min_size, 4, 'still needs 4 under the old setting');
  assert.throws(() => sealCart(app, cart.id), /needs at least 4/);

  app.settings.update('packing', { minSize: 3 });
  const after = floor(app).open.find((c) => c.id === cart.id)!;
  assert.equal(after.min_size, 3, 'the open cart now shows the new minimum');
  const { bundleProductId } = sealCart(app, cart.id);
  assert.ok(bundleProductId, 'a 3-item cart packs once the setting says 3');
});

test('an open cart never needs more than its own size or fewer than 2', () => {
  app.settings.update('packing', { targetSize: 4, minSize: 3, autoBuild: false });
  const id = openCart(app, { tags: [{ kind: 'custom', tag: 'Teachers' }] });
  app.settings.update('packing', { minSize: 9 });
  assert.equal(floor(app).open.find((c) => c.id === id)!.min_size, 4, 'capped at the pack size');
  app.settings.update('packing', { minSize: 2 });
  assert.equal(floor(app).open.find((c) => c.id === id)!.min_size, 2);
});

test('changing the pack size applies to carts that are already open', () => {
  app.settings.update('packing', { maxOpenCarts: 3, targetSize: 8, minSize: 3, autoBuild: false });
  for (const t of ['A', 'B', 'C', 'D']) feedProduct(app, finished(`Space ${t}`, 'Space Adventure'));
  const id = floor(app).open[0].id;
  assert.equal(floor(app).open[0].target_size, 8);

  app.settings.update('packing', { targetSize: 6 });
  assert.equal(floor(app).open.find((c) => c.id === id)!.target_size, 6, 'the open cart shows the new size');

  // Lowered below what the cart holds: nothing is taken out, the cart is full, and it packs with every item.
  app.settings.update('packing', { targetSize: 3, autoBuild: true });
  const cart = floor(app).open.find((c) => c.id === id)!;
  assert.equal(cart.target_size, 3);
  assert.equal(cart.items.length, 4, 'no item was removed');
  const extra = finished('Space E', 'Space Adventure');
  feedProduct(app, extra);
  const built = app.db.get<{ status: string; bundle_product_id: string }>('SELECT status, bundle_product_id FROM pack_carts WHERE id = ?', id)!;
  assert.equal(built.status, 'built', 'a full cart finishes by itself');
  assert.equal(app.db.value<number>('SELECT count(*) FROM bundle_items WHERE bundle_product_id = ?', built.bundle_product_id), 4, 'all 4 items went into the pack');
});

test('raising the pack size gives a full open cart room again', () => {
  app.settings.update('packing', { maxOpenCarts: 3, targetSize: 3, minSize: 2, autoBuild: false });
  for (const t of ['A', 'B', 'C']) feedProduct(app, finished(`Space ${t}`, 'Space Adventure'));
  const id = floor(app).open[0].id;
  const d = finished('Space D', 'Space Adventure');
  assert.equal(feedProduct(app, d).joined.includes(id), false, 'full at size 3');
  app.settings.update('packing', { targetSize: 8 });
  const e = finished('Space E', 'Space Adventure');
  assert.equal(feedProduct(app, e).joined.includes(id), true, 'room again at size 8');
});
