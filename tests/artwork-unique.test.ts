import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { writeFileSync } from 'node:fs';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { runDeliverableQa } from '../src/engine/qa/service.ts';
import { getVersion } from '../src/db/repos.ts';
import { sha256 } from '../src/core/hash.ts';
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

const uniqueCheck = (versionId: string) => app.db.get<{ passed: number; severity: string; message: string }>(
  "SELECT r.passed, r.severity, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.check_code = 'artwork_unique' ORDER BY q.rowid DESC LIMIT 1", versionId);

test('QA: a pattern book passes when every page differs, and fails hard when two pages are the same picture', async () => {
  const { version } = createProduct(app, { productType: 'geometric-pattern-art', params: { pages: 4, family: 'fractal', cover: false } });
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  assert.notEqual(getVersion(app.db, version.id).status, 'failed', getVersion(app.db, version.id).error ?? '');
  assert.equal(uniqueCheck(version.id)?.passed, 1, uniqueCheck(version.id)?.message ?? 'no artwork_unique result');

  // Make page 2 a copy of page 1, as the old generator sometimes did.
  const art = app.assets.forVersion(version.id, 'deliverable').filter((a) => a.kind === 'artwork_svg').sort((a, b) => a.rel_path.localeCompare(b.rel_path));
  const bytes = app.assets.read(art[0]);
  writeFileSync(app.assets.pathOf(art[1]), bytes);
  app.db.run('UPDATE assets SET sha256 = ? WHERE id = ?', sha256(bytes), art[1].id);
  await runDeliverableQa(app, version.id);
  const r = uniqueCheck(version.id)!;
  assert.equal(r.passed, 0);
  assert.equal(r.severity, 'hard');
  assert.match(r.message, /pattern-01\.svg = pattern-02\.svg/);
});
