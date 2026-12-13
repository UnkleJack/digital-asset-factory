import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import type { FastifyInstance } from 'fastify';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { buildServer } from '../src/server/app.ts';
import { enqueue } from '../src/jobs/queue.ts';
import { LOG_OFF_DELAY_MS } from '../src/server/routes/system.ts';
import { SERVICE_LABEL, serviceStatus, startService, stopService, serviceInstalled, servicePlistPath, type Run } from '../src/ops/macService.ts';
import { tempDir } from './helpers.ts';

const PORT = 4398;
const H = { host: `127.0.0.1:${PORT}`, 'x-daf-client': '1', 'content-type': 'application/json' };
let app: App;
let server: FastifyInstance;
let bare: FastifyInstance;
let logOffs = 0;

before(async () => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  server = await buildServer({ app, worker: null, scheduler: null, port: PORT, startedAt: new Date('2026-12-13T10:00:00Z'), logOff: () => void logOffs++ });
  bare = await buildServer({ app, worker: null, scheduler: null, port: PORT, startedAt: new Date() });
});
after(async () => {
  await server.close();
  await bare.close();
  await app.close();
});

const post = (s: FastifyInstance, body: unknown, headers: Record<string, string> = H) => s.inject({ method: 'POST', url: '/api/system/log-off', headers, payload: JSON.stringify(body) });
const wait = () => new Promise((r) => setTimeout(r, LOG_OFF_DELAY_MS + 100));

test('log off: asks for a confirm, refuses while a job runs unless forced, then stops after replying', async () => {
  const info = (await server.inject({ method: 'GET', url: '/api/system/log-off', headers: { host: H.host } })).json();
  assert.equal(info.available, true);
  assert.deepEqual(info.running, []);
  assert.equal(info.startedAt, '2026-12-13T10:00:00.000Z');

  assert.equal((await post(server, {})).statusCode, 400, 'no confirm, no log off');
  assert.equal((await post(server, { confirm: 'yes' })).statusCode, 400, 'only a real true confirms');

  const job = enqueue(app, 'refresh_recommendations', { dedupeKey: 'logoff-test' });
  app.db.run("UPDATE jobs SET status = 'running' WHERE id = ?", job.id);
  const busy = await post(server, { confirm: true });
  assert.equal(busy.statusCode, 409);
  assert.equal(busy.json().error.code, 'jobs_running');
  assert.equal(busy.json().running[0].type, 'refresh_recommendations');
  assert.equal((await server.inject({ method: 'GET', url: '/api/system/log-off', headers: { host: H.host } })).json().running.length, 1);
  await wait();
  assert.equal(logOffs, 0, 'nothing stopped while refused');

  const forced = await post(server, { confirm: true, force: true });
  assert.equal(forced.statusCode, 200);
  assert.equal(forced.json().stopping, true);
  assert.equal(forced.json().interrupted, 1);
  assert.equal(logOffs, 0, 'the reply goes out before the server stops');
  await wait();
  assert.equal(logOffs, 1);
  app.db.run("UPDATE jobs SET status = 'succeeded' WHERE id = ?", job.id);
});

test('log off: only from this computer, only with the client header, and only in the running app', async () => {
  const before = logOffs;
  assert.equal((await post(server, { confirm: true }, { ...H, 'x-forwarded-for': '203.0.113.9' })).statusCode, 403, 'through a tunnel = not this computer');
  const noHeader = { ...H } as Record<string, string>;
  delete noHeader['x-daf-client'];
  assert.equal((await post(server, { confirm: true }, noHeader)).statusCode, 403, 'CSRF guard');
  assert.equal((await post(server, { confirm: true }, { ...H, origin: 'https://evil.example' })).statusCode, 403, 'cross-origin refused');
  const notRunning = await post(bare, { confirm: true });
  assert.equal(notRunning.statusCode, 501);
  assert.equal((await bare.inject({ method: 'GET', url: '/api/system/log-off', headers: { host: H.host } })).json().available, false);
  await wait();
  assert.equal(logOffs, before);
});

/** A fake launchctl that records calls and fails the commands listed in `fail`. */
function fakeLaunchctl(o: { print?: string; fail?: string[] } = {}) {
  const calls: string[] = [];
  const run: Run = (cmd, args) => {
    calls.push(`${cmd} ${args.join(' ')}`);
    if (o.fail?.includes(args[0]!)) throw new Error(`${args[0]} failed`);
    return args[0] === 'print' ? (o.print ?? '') : '';
  };
  return { calls, run };
}

test('Mac service: reads launchd state, stops with bootout, starts with bootstrap or kickstart', () => {
  const home = '/Users/test';
  const plist = servicePlistPath(home);
  assert.equal(plist, `/Users/test/Library/LaunchAgents/${SERVICE_LABEL}.plist`);
  const base = { platform: 'darwin' as const, home, uid: 501, exists: (p: string) => p === plist };

  const loaded = fakeLaunchctl({ print: `gui/501/${SERVICE_LABEL} = {\n\tactive count = 1\n\tstate = running\n\tpid = 4242\n}` });
  assert.deepEqual(serviceStatus({ ...base, run: loaded.run }), { loaded: true, pid: 4242 });
  assert.deepEqual(loaded.calls, [`launchctl print gui/501/${SERVICE_LABEL}`]);
  assert.deepEqual(serviceStatus({ ...base, run: fakeLaunchctl({ print: 'state = not running' }).run }), { loaded: true, pid: null });
  assert.deepEqual(serviceStatus({ ...base, run: fakeLaunchctl({ fail: ['print'] }).run }), { loaded: false, pid: null }, 'not loaded (after Log off)');

  const stop = fakeLaunchctl();
  assert.equal(stopService({ ...base, run: stop.run }), true);
  assert.deepEqual(stop.calls, [`launchctl bootout gui/501/${SERVICE_LABEL}`]);

  const fresh = fakeLaunchctl();
  assert.equal(startService({ ...base, run: fresh.run }), true);
  assert.deepEqual(fresh.calls, [`launchctl bootstrap gui/501 ${plist}`]);
  const stillLoaded = fakeLaunchctl({ fail: ['bootstrap'] });
  assert.equal(startService({ ...base, run: stillLoaded.run }), true);
  assert.deepEqual(stillLoaded.calls.at(-1), `launchctl kickstart gui/501/${SERVICE_LABEL}`);
  assert.equal(startService({ ...base, run: fakeLaunchctl({ fail: ['bootstrap', 'kickstart'] }).run }), false);

  // Not installed, or not a Mac: nothing is run, and the launcher falls back to starting a plain copy.
  const none = fakeLaunchctl();
  assert.equal(serviceInstalled({ ...base, exists: () => false }), false);
  assert.equal(startService({ ...base, exists: () => false, run: none.run }), false);
  assert.equal(serviceStatus({ ...base, platform: 'linux', run: none.run }).loaded, false);
  assert.equal(stopService({ ...base, platform: 'win32', run: none.run }), false);
  assert.deepEqual(none.calls, []);
});
