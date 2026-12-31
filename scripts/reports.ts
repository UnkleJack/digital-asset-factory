// npm run reports: write docs/PRODUCT_CATALOG.md and docs/VERIFICATION_REPORT.md from the code (owner, 2026-12-21).
// It also runs as the first step of every web build (npm start, npm run build:web, npm run update-app).
//
// --build  the build's own run. It never stops the build: a problem is printed and the build goes on. On the
//          main branch it writes nothing, because the Mac's folder only takes code from GitHub (Constitution
//          Art. 2): a file rewritten there would block the next `git pull`. The app's Catalog & checks page
//          works the same report out live, so nothing is lost.
// --check  write nothing; exit 1 if either file is out of date (what tests/reports.test.ts checks too).
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const build = process.argv.includes('--build');
const check = process.argv.includes('--check');
const root = fileURLToPath(new URL('../', import.meta.url));

function branch(): string | null {
  const r = spawnSync('git', ['rev-parse', '--abbrev-ref', 'HEAD'], { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : null;
}

try {
  if (build && branch() === 'main') {
    console.log('Reports: on main, so the docs from GitHub are kept as they are (the app page shows the live version).');
    process.exit(0);
  }
  // Loaded here, not at the top, so even a broken import can't stop the build.
  const { generateReports } = await import('../src/engine/catalog/reports.ts');
  const files = generateReports(root);
  let stale = 0;
  for (const [rel, text] of Object.entries(files)) {
    const path = join(root, rel);
    const old = existsSync(path) ? readFileSync(path, 'utf8') : null;
    if (old === text) continue;
    stale++;
    if (check) {
      console.error(`${rel} is out of date. Run: npm run reports`);
      continue;
    }
    mkdirSync(dirname(path), { recursive: true });
    writeFileSync(path, text);
    console.log(`Reports: wrote ${rel}`);
  }
  if (check && stale) process.exit(1);
  if (!stale) console.log('Reports: both files are already up to date.');
} catch (err) {
  console.error(`Reports: could not write the catalog and verification report: ${err instanceof Error ? err.message : String(err)}`);
  if (!build) process.exit(1);
  console.error('The build carries on without them.');
}
