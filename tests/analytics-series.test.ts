// Analytics charts (owner, 2026-12-05: "charts"): the last 12 weeks, week by week. Sales stay split by source,
// exactly like the tables, so a CSV import and an estimate are never added together.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { weeklySeries } from '../src/engine/analytics/service.ts';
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
const observe = (source: string, metric: string, value: number, periodEnd: string) =>
  app.db.insert('performance_observations', { id: newId('obs'), period_start: periodEnd, period_end: periodEnd, metric, value, source_kind: source, created_at: new Date().toISOString() });

test('twelve weeks, each starting on a Monday, the last one holding today', () => {
  const s = weeklySeries(app);
  assert.equal(s.weeks.length, 12);
  for (const w of s.weeks) assert.equal(new Date(`${w}T00:00:00Z`).getUTCDay(), 1, `${w} is a Monday`);
  const last = Date.parse(`${s.weeks[11]}T00:00:00Z`);
  const now = app.clock.now().getTime();
  assert.ok(now >= last && now < last + 7 * 86_400_000);
  assert.deepEqual(s.made, new Array(12).fill(0), 'a fresh factory made nothing: real zeros, not guesses');
});

test('sales are counted per source and per week, never added across sources, and old rows fall outside', () => {
  observe('csv_import', 'orders', 3, day(0));
  observe('csv_import', 'orders', 2, day(0));
  observe('estimate', 'orders', 10, day(0));
  observe('csv_import', 'revenue_cents', 1500, day(0));
  observe('manual_entry', 'orders', 7, day(-200));
  const s = weeklySeries(app);
  assert.equal(s.sales.csv_import.orders[11], 5);
  assert.equal(s.sales.estimate.orders[11], 10, 'the estimate stays its own line');
  assert.equal(s.sales.csv_import.revenue_cents[11], 1500);
  assert.equal(s.sales.manual_entry, undefined, 'a row from 200 days ago is not in the last 12 weeks');
});
