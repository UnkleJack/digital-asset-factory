// npm run verify: run the type check and every test, record the outcome in docs/generated/test-results.json,
// then rewrite docs/PRODUCT_CATALOG.md and docs/VERIFICATION_REPORT.md (owner, 2026-12-21: "a single current
// verification report"). Run it before opening a pull request, and commit the three files with the change.
// It takes as long as the test suite (several minutes), which is why the build does not run it.
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { codeFingerprint, TEST_RESULTS_REL, type TestRecord } from '../src/engine/catalog/testResults.ts';
import { generateReports } from '../src/engine/catalog/reports.ts';

const root = fileURLToPath(new URL('../', import.meta.url));
const win = process.platform === 'win32';
const fingerprint = codeFingerprint(root); // taken before the run, so edits made while it runs show as "changed since"

// Bring the two docs up to date before the tests run. One test compares them with the code, and without this
// step it would fail on every run after a code change, just because the last run was recorded on older code.
for (const [rel, text] of Object.entries(generateReports(root))) writeFileSync(join(root, rel), text);

console.log('== Type check (npm run typecheck)');
const tc = spawnSync(win ? 'npm.cmd' : 'npm', ['run', 'typecheck'], { cwd: root, encoding: 'utf8', shell: win });
process.stdout.write(tc.stdout ?? '');
process.stderr.write(tc.stderr ?? '');
const errorLines = `${tc.stdout ?? ''}\n${tc.stderr ?? ''}`.split(/\r?\n/).filter((l) => /error TS\d+/.test(l)).slice(0, 50);

console.log('\n== Tests (the same run as npm test)');
const out = join(mkdtempSync(join(tmpdir(), 'daf-verify-')), 'results.json');
const t = spawnSync(process.execPath, ['--test', '--test-concurrency=1', '--test-reporter=spec', '--test-reporter-destination=stdout', `--test-reporter=${join(root, 'scripts/test-recorder.ts')}`, `--test-reporter-destination=${out}`, 'tests/'], { cwd: root, stdio: 'inherit' });

let counts: TestRecord['tests'] & { failures: TestRecord['failures'] };
try {
  counts = JSON.parse(readFileSync(out, 'utf8'));
} catch {
  console.error('The test run ended without results, so nothing was recorded.');
  process.exit(1);
}
const record: TestRecord = {
  recordedAt: new Date().toISOString(),
  platform: process.platform,
  nodeVersion: process.version,
  codeFingerprint: fingerprint,
  typecheck: { ok: tc.status === 0, errorLines },
  tests: { total: counts.total, passed: counts.passed, failed: counts.failed, skipped: counts.skipped, todo: counts.todo, cancelled: counts.cancelled, durationMs: counts.durationMs, files: counts.files },
  failures: counts.failures,
};
const path = join(root, TEST_RESULTS_REL);
mkdirSync(dirname(path), { recursive: true });
writeFileSync(path, `${JSON.stringify(record, null, 2)}\n`);
for (const [rel, text] of Object.entries(generateReports(root))) writeFileSync(join(root, rel), text);

console.log(`\n== Recorded: ${record.tests.passed} passed, ${record.tests.failed} failed, ${record.tests.skipped} skipped; type check ${record.typecheck.ok ? 'clean' : 'has errors'}.`);
console.log(`Wrote ${TEST_RESULTS_REL}, docs/PRODUCT_CATALOG.md and docs/VERIFICATION_REPORT.md. Commit them with your change.`);
process.exit(tc.status === 0 && t.status === 0 ? 0 : 1);
