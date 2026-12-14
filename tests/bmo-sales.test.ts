// B.M.O. learns the Analytics numbers (owner, 2026-12-14). Sales stay split by product, shop, source and currency,
// a number nobody entered says "not recorded" instead of 0, and an estimate is labelled as one.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { salesFacts, salesGroups, weeklyFacts } from '../src/engine/arcade/bmoSales.ts';
import { newId } from '../src/core/ids.ts';
import { tempDir } from './helpers.ts';

let app: App;
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
});
after(async () => {
  await app.close();
});

const day = (offset: number) => new Date(app.clock.now().getTime() + offset * 86_400_000).toISOString().slice(0, 10);

function listing(productId: string, versionId: string, marketplace: string, currency = 'USD'): string {
  const id = newId('lst');
  const now = new Date().toISOString();
  app.db.insert('listings', { id, product_id: productId, version_id: versionId, marketplace, title: 't', description: 'd', price_cents: 500, currency, listing_hash: id, created_at: now, updated_at: now });
  return id;
}

function observe(listingId: string, metric: string, value: number, source = 'csv_import', end = day(0)) {
  const l = app.db.get<{ product_id: string; marketplace: string }>('SELECT product_id, marketplace FROM listings WHERE id = ?', listingId)!;
  app.db.insert('performance_observations', { id: newId('prf'), listing_id: listingId, product_id: l.product_id, marketplace: l.marketplace, period_start: end, period_end: end, metric, value, source_kind: source, created_at: new Date().toISOString() });
}

test('with nothing recorded, B.M.O. is told there is no sales data', () => {
  const lines = salesFacts(app);
  assert.equal(lines.length, 1);
  assert.match(lines[0], /NO SALES DATA RECORDED/);
});

test('shops, sources and currencies are never added together; missing numbers say so', () => {
  const { product, version } = createProduct(app, { productType: 'habit-tracker', title: 'Habit Tracker Deluxe' });
  const etsy = listing(product.id, version.id, 'etsy');
  const gum = listing(product.id, version.id, 'gumroad');
  observe(etsy, 'orders', 3);
  observe(etsy, 'revenue_cents', 1500);
  observe(etsy, 'orders', 2, 'csv_import', day(-90));
  observe(etsy, 'revenue_cents', 1000, 'csv_import', day(-90));
  observe(etsy, 'orders', 40, 'estimate');
  observe(gum, 'revenue_cents', 900, 'manual_entry');

  const groups = salesGroups(app);
  assert.equal(groups.length, 3, 'Etsy CSV, Etsy estimate and Gumroad by hand stay three separate lines');
  const etsyCsv = groups.find((g) => g.marketplace === 'etsy' && g.sourceKind === 'csv_import')!;
  assert.equal(etsyCsv.all.orders, 5);
  assert.equal(etsyCsv.all.revenue_cents, 2500);
  assert.equal(etsyCsv.last30.orders, 3, 'only the recent row counts in the last 30 days');
  assert.equal(groups.at(-1)!.sourceKind, 'estimate', 'estimates come last');

  const text = salesFacts(app).join('\n');
  assert.match(text, /"Habit Tracker Deluxe" \(habit-tracker\) \| Etsy \| from a CSV import \| USD\. All time: orders 5, units not recorded, revenue \$25\.00/);
  assert.match(text, /Gumroad \| typed in by hand \| USD\. All time: orders not recorded, units not recorded, revenue \$9\.00/, 'no orders entered is "not recorded", not 0');
  assert.match(text, /ESTIMATE, not real sales/);
  assert.match(text, /No sales rows at all for: Other shops/);
  assert.doesNotMatch(text, /\$34\.00|orders 45|orders 8\b/, 'nothing is added across shops or sources');
});

test('a listing priced in another currency gets its own line', () => {
  const { product, version } = createProduct(app, { productType: 'habit-tracker', title: 'Euro Tracker' });
  const eur = listing(product.id, version.id, 'etsy', 'EUR');
  observe(eur, 'revenue_cents', 700);
  const text = salesFacts(app).join('\n');
  assert.match(text, /"Euro Tracker" \(habit-tracker\) \| Etsy \| from a CSV import \| EUR\. All time: orders not recorded, units not recorded, revenue 7\.00 EUR/);
});

test('week by week: per shop, source and currency, a week with nothing recorded is "-" and never a 0', () => {
  const lines = weeklyFacts(app);
  const etsyCsv = lines.find((l) => l.startsWith('- Etsy | from a CSV import | USD'));
  assert.ok(etsyCsv, lines.join('\n'));
  // 3 orders and $15.00 this week; the row from 90 days ago falls outside the 12 weeks.
  assert.match(etsyCsv!, /Orders: (-, ){11}3\./);
  assert.match(etsyCsv!, /Revenue: (-, ){11}\$15\.00\./);
  assert.ok(lines.some((l) => l.startsWith('- Etsy | ESTIMATE, not real sales | USD')), 'the estimate keeps its own line');
  assert.ok(lines.some((l) => l.startsWith('- Gumroad | typed in by hand | USD')));
  assert.ok(lines.some((l) => l.startsWith('- Etsy | from a CSV import | EUR')), 'another currency is its own line');
});
