// Products saved before a product type gained or renamed a setting must still be remade. The settings below are the
// ones really stored on the owner's Mac for the planner, mandala and calendar products that crashed (2026-12-28).
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { builtInTypes } from '../src/engine/producttypes/registry.ts';
import { createProduct, createVersion, versionContext } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { getVersion } from '../src/db/repos.ts';
import { CHROME, idle, tempDir } from './helpers.ts';

let app: App;
let worker: Worker;
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  worker = createWorker(app);
  worker.start();
});
after(async () => { await worker.stop(); await app.close(); });

/** A product whose stored settings are exactly `stored`, the way an older version of the app left them. */
function savedLongAgo(productType: string, title: string, stored: Record<string, unknown>) {
  const p = createProduct(app, { productType, title });
  app.db.update('product_specs', p.spec.id, { params: JSON.stringify(stored) });
  return p;
}

const OLD: [string, string, Record<string, unknown>][] = [
  ['weekly-planner', 'Planner from before month tabs and holidays', { startDate: '2027-01-01', weeks: 52, weekStart: 1, cover: true }],
  ['weekly-planner', 'Planner from before holidays', { startDate: '2027-01-01', weeks: 52, weekStart: 1, cover: true, monthTabs: false }],
  ['mandala-coloring', 'Mandalas from before detail levels', { pages: 10, complexity: 'detailed', cover: true }],
  ['monthly-calendar', 'Calendar with the old holidays setting', { year: 2027, startMonth: 1, months: 12, weekStart: 0, holidays: 'none', cover: true, notesPanel: true, monthTabs: false }],
];

for (const [type, title, stored] of OLD) {
  test(`${title}: remaking it works`, { skip: !CHROME }, async () => {
    const p = savedLongAgo(type, title, stored);
    const v = createVersion(app, { origin: 'regenerate', fromVersionId: p.version.id });
    startPipeline(app, v.id);
    await idle(app);
    const done = getVersion(app.db, v.id);
    assert.equal(done.status, 'ready', String(done.error));
  });
}

test('reading saved settings never changes the ones that are already current', () => {
  for (const t of builtInTypes()) {
    const defaults = t.paramsSchema.safeParse(t.defaultParams(new Date('2026-12-28T00:00:00Z')));
    if (!defaults.success) continue; // Packs and imports have no settings of their own to start from.
    assert.deepEqual(t.paramsSchema.parse(defaults.data), defaults.data, t.id);
  }
});

test('settings the product type no longer accepts are left as they were saved', () => {
  const stored = { goals: 'as many as fit' };
  const p = savedLongAgo('goal-planner', 'Goals with a setting nobody recognizes', stored);
  assert.deepEqual(versionContext(app, p.version.id).ctx.params, stored);
});
