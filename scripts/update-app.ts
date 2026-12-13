// npm run update-app: get the newest Asset Foundry from GitHub and start it fresh (owner, 2026-12-13).
// Named update-app, not update, because a mistyped "npm update" (no "run") is a different npm command that
// rewrites package-lock.json.
//  1. stops the server, the same way the Log off button does (not while jobs are running, unless --force)
//  2. git pull --ff-only (git never overwrites your own changes; if they are in the way it stops here)
//  3. npm ci (the exact packages main asks for)
//  4. npm run build:web (the screens; the background service doesn't rebuild them by itself)
//  5. starts the server again (the background service on a Mac) and opens the app
// Options: --force stops running jobs too (they are re-queued and start over next time).
import { spawnSync } from 'node:child_process';
import { resolvePaths } from '../src/config/paths.ts';
import { lockHolder, alive } from '../src/ops/lock.ts';
import { serviceStatus, stopService } from '../src/ops/macService.ts';
import { MAC_APP_OPENS_ON } from '../src/ops/macApp.ts';
import { SUITE_NAME } from '../src/core/brand.ts';

const port = Number(process.env.DAF_PORT ?? 4317);
const base = `http://127.0.0.1:${port}`;
const force = process.argv.includes('--force');
const paths = resolvePaths();
const root = paths.root.replace(/[\\/]$/, '');
const win = process.platform === 'win32';
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

function step(text: string) {
  console.log(`\n== ${text}`);
}

/** Runs a command in the project folder, showing its output. True if it worked. */
function sh(cmd: string, args: string[]): boolean {
  const r = spawnSync(win && cmd === 'npm' ? 'npm.cmd' : cmd, args, { cwd: root, stdio: 'inherit', shell: win });
  return r.status === 0;
}

function out(cmd: string, args: string[]): string {
  const r = spawnSync(cmd, args, { cwd: root, encoding: 'utf8' });
  return r.status === 0 ? r.stdout.trim() : '';
}

async function getJson(path: string): Promise<any | null> {
  try {
    const r = await fetch(`${base}${path}`, { signal: AbortSignal.timeout(3000) });
    return r.ok ? await r.json() : null;
  } catch {
    return null;
  }
}

const serverUp = async () => (await getJson('/api/health')) !== null;

/** Starts the server and opens the app window, the same way the Asset Foundry app does. */
function startApp(): boolean {
  return sh(process.execPath, ['--env-file-if-exists=.env', 'scripts/launch-app.ts', process.platform === 'darwin' ? MAC_APP_OPENS_ON : '/']);
}

// 0. Updates come from main only (Constitution Art. 2).
const branch = out('git', ['rev-parse', '--abbrev-ref', 'HEAD']);
if (branch !== 'main') {
  console.error(`This folder is on "${branch || 'unknown'}", not main. Updates come from main only. Run "git switch main" first, then npm run update-app.`);
  process.exit(1);
}

// 1. Stop the server.
step(`Stopping ${SUITE_NAME}`);
const dash = await getJson('/api/dashboard');
const running: Array<{ type: string }> = dash?.jobs?.running ?? [];
if (running.length && !force) {
  console.error(`${running.length} job${running.length === 1 ? ' is' : 's are'} still running: ${running.map((j) => j.type.replace(/_/g, ' ')).join(', ')}.`);
  console.error('Wait for them to finish (Production jobs page), or run "npm run update-app -- --force" to stop them; they start over next time.');
  process.exit(1);
}
// The Mac background service restarts the server if it stops, so it is unloaded first (it loads again at login).
if (serviceStatus().loaded) {
  if (!stopService()) console.warn('Could not stop the background service; trying to stop the server directly.');
}
const holder = lockHolder(paths.dataDir);
if (holder) {
  try {
    process.kill(holder, 'SIGTERM');
  } catch {
    // Already gone.
  }
}
for (let i = 0; i < 60 && ((holder && alive(holder)) || lockHolder(paths.dataDir) || (await serverUp())); i++) await sleep(500);
if (lockHolder(paths.dataDir) || (await serverUp())) {
  console.error(`${SUITE_NAME} did not stop, so nothing was changed. Use the Log off button in the app, then run npm run update-app again.`);
  process.exit(1);
}
console.log('Stopped.');

// 2. Pull.
step('Getting the newest code from GitHub (main)');
const before = out('git', ['rev-parse', '--short', 'HEAD']);
if (!sh('git', ['pull', '--ff-only'])) {
  console.error('\nThe pull did not go through, so the code was not changed (see git\'s message above).');
  console.error('If it says local changes would be overwritten, run "git status" to see them and decide what to keep.');
  console.error(`Starting ${SUITE_NAME} again on the code you had...`);
  startApp();
  process.exit(1);
}
const after = out('git', ['rev-parse', '--short', 'HEAD']);
console.log(before === after ? `Already up to date (${after}). Restarting fresh anyway.` : `Updated ${before} → ${after}.`);

// 3 and 4. Packages and screens.
step('Installing packages (npm ci)');
if (!sh('npm', ['ci'])) {
  console.error(`\nnpm ci failed (see above). ${SUITE_NAME} is left off, because it may not start with half-installed packages. Fix it, then run npm run update-app again.`);
  process.exit(1);
}
step('Building the screens');
if (!sh('npm', ['run', 'build:web'])) {
  console.error(`\nBuilding the screens failed (see above). ${SUITE_NAME} is left off. Fix it, then run npm run update-app again.`);
  process.exit(1);
}

// 5. Start again.
step(`Starting ${SUITE_NAME}`);
if (!startApp()) process.exit(1);
console.log(`\nDone. ${SUITE_NAME} is running fresh on ${after}.`);
