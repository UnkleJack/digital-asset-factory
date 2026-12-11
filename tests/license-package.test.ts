// The license goes with every package (owner, 2026-12-05): LICENSE.txt and HOW-TO-USE.txt in the ZIP, a license
// page at the end of the PDF, and a hard QA failure ("needs repackaging with correct license") when the license
// text in Settings changes after packaging. Repackaging replaces the license page; it never stacks a second one.
import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { unzipSync, strFromU8 } from 'fflate';
import { PDFDocument } from 'pdf-lib';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { getVersion } from '../src/db/repos.ts';
import { qaReport } from '../src/engine/qa/service.ts';
import { licenseStatus, versionsNeedingRepackaging, NEEDS_REPACKAGING } from '../src/engine/packaging/licenseCheck.ts';
import { licensePageMark } from '../src/engine/packaging/licensePage.ts';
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

const pdfOf = (versionId: string) => app.assets.forVersion(versionId, 'deliverable').find((a) => a.kind === 'pdf')!;
// The newest release QA run's result for one check.
const releaseCheck = (versionId: string, code: string) => {
  const run = qaReport(app, versionId).find((r) => r.kind === 'release');
  const row = (run?.results as { check_code: string; passed: number | boolean; message: string }[] | undefined)?.find((x) => x.check_code === code);
  return row ? { passed: !!row.passed, message: row.message } : undefined;
};

test('every package carries the license in LICENSE.txt, the ZIP and a last page of the PDF', async () => {
  const { version } = createProduct(app, { productType: 'habit-tracker', params: { months: 1 } });
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  const v = getVersion(app.db, version.id);
  assert.equal(v.status, 'ready', `version status ${v.status}: ${v.error}`);

  const pdf = pdfOf(version.id);
  const mark = licensePageMark(pdf);
  assert.ok(mark, 'the PDF records its license page');
  const doc = await PDFDocument.load(app.assets.read(pdf));
  assert.equal(doc.getPageCount(), mark.basePages + mark.pages, 'the license section is added after the product pages');
  assert.equal(pdf.page_count, doc.getPageCount(), 'the asset page count includes the license page');

  const zip = unzipSync(app.assets.read(app.assets.forVersion(version.id, 'deliverable').find((a) => a.kind === 'package_zip')!));
  assert.ok(zip['LICENSE.txt'] && zip['HOW-TO-USE.txt'], 'the ZIP has LICENSE.txt and HOW-TO-USE.txt');
  assert.match(strFromU8(zip['LICENSE.txt']), /Test|license|personal/i);
  assert.deepEqual(licenseStatus(app, version.id), { ok: true, problems: [] });
  assert.equal(releaseCheck(version.id, 'license_current')?.passed, true);
});

test('changing the license text marks the product, and repackaging fixes it without stacking pages', async () => {
  const { version } = createProduct(app, { productType: 'todo-checklist' });
  startPipeline(app, version.id, { marketplaces: ['etsy'] });
  await idle(app);
  const before = licensePageMark(pdfOf(version.id))!;

  app.settings.update('licensing', { licenseText: 'Personal use only. Changed on purpose by a test, {{year}}, {{shopName}}.' });
  const stale = licenseStatus(app, version.id);
  assert.equal(stale.ok, false);
  assert.ok(stale.problems.some((p) => /LICENSE\.txt/.test(p)) && stale.problems.some((p) => /PDF/.test(p)), stale.problems.join('; '));
  assert.ok(versionsNeedingRepackaging(app).some((x) => x.versionId === version.id), 'listed as needing repackaging');
  assert.equal(NEEDS_REPACKAGING, 'needs repackaging with correct license');

  startPipeline(app, version.id, { from: 'package', marketplaces: ['etsy'] });
  await idle(app);
  const after = licensePageMark(pdfOf(version.id))!;
  assert.deepEqual(licenseStatus(app, version.id), { ok: true, problems: [] }, 'repackaged with the new text');
  assert.equal(after.basePages, before.basePages, 'the old license page was replaced, not kept as a product page');
  assert.notEqual(after.licenseSha, before.licenseSha);
  assert.equal((await PDFDocument.load(app.assets.read(pdfOf(version.id)))).getPageCount(), after.basePages + after.pages);
  assert.equal(releaseCheck(version.id, 'license_current')?.passed, true);
  assert.ok(!versionsNeedingRepackaging(app).some((x) => x.versionId === version.id));
});
