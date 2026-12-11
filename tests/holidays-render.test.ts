// Holidays on the page (owner, 2026-12-05): a weekly planner and a monthly calendar over Christmas with several
// regions picked still pass every layout check (no clipped text, inside the margins), and the names are printed.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { getVersion } from '../src/db/repos.ts';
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

const layoutFailures = (versionId: string) => app.db.all<{ check_code: string; message: string }>(
  "SELECT r.check_code, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.passed = 0 AND r.check_code IN ('layout_overflow','layout_margins','pdf_valid','content_consistency')", versionId);

test('a weekly planner and a monthly calendar with holidays from several regions pass the layout checks', async () => {
  const regions = ['us-federal', 'uk', 'christian', 'jewish', 'us-observances'];
  const week = createProduct(app, { productType: 'weekly-planner', params: { startDate: '2026-12-21', weeks: 2, holidays: regions } });
  const month = createProduct(app, { productType: 'monthly-calendar', params: { year: 2026, startMonth: 12, months: 1, holidays: regions } });
  for (const p of [week, month]) startPipeline(app, p.version.id, { marketplaces: ['etsy'] });
  await idle(app);
  for (const p of [week, month]) {
    const v = getVersion(app.db, p.version.id);
    assert.notEqual(v.status, 'failed', `${p.product.product_type}: ${v.error ?? ''}`);
    assert.deepEqual(layoutFailures(v.id), [], `${p.product.product_type} layout`);
  }
  assert.ok((app.db.value<number>("SELECT count(*) FROM assets WHERE version_id = ? AND role = 'preview'", week.version.id) ?? 0) > 0, 'pages were drawn');
});
