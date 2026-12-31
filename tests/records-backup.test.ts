// The backup and the authorship records (owner, 2026-12-30): it runs by itself once a folder is chosen, and it never
// deletes a record or replaces one with something shorter.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { backupContents, createBackup, restoreBackup, rollingDir } from '../src/ops/backup.ts';
import { autoBackupDue, autoBackupStatus, runAutoBackup } from '../src/ops/autoBackup.ts';
import { recordStore } from '../src/engine/records/store.ts';
import { tempDir } from './helpers.ts';

const apps: App[] = [];
after(async () => {
  for (const a of apps) await a.close();
});
function start(): App {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  apps.push(app);
  return app;
}
function withRecord(app: App, key = 'k', body = 'one') {
  const store = recordStore(app);
  const { id } = store.create({ key, slot: 's', theme: '', product: null });
  store.update(id, (_r, f) => { f.add('generated', 'a.svg', Buffer.from(body)); });
  return id;
}

test('records are backed up, and stay in the backup when they are gone from the computer', () => {
  const app = start();
  const id = withRecord(app);
  createBackup(app.db, app.paths);
  const copy = join(rollingDir(app.paths), 'images', id);
  assert.equal(readFileSync(join(copy, '02-generated/a.svg'), 'utf8'), 'one');
  assert.ok(backupContents(app.paths, 'rolling').folders.some((f) => f.name === 'images' && f.files === 2));
  rmSync(join(app.paths.imagesDir, id), { recursive: true, force: true });
  createBackup(app.db, app.paths);
  assert.ok(existsSync(join(copy, 'record.json')));
  assert.ok(existsSync(join(copy, '02-generated/a.svg')));
});

test('a longer record replaces its copy; a damaged file or a shortened record does not', () => {
  const app = start();
  const id = withRecord(app);
  createBackup(app.db, app.paths);
  const copy = join(rollingDir(app.paths), 'images', id);
  recordStore(app).update(id, (_r, f) => { f.add('generated', 'b.svg', Buffer.from('two')); });
  createBackup(app.db, app.paths);
  assert.match(readFileSync(join(copy, 'record.json'), 'utf8'), /b\.svg/);

  const good = readFileSync(join(copy, 'record.json'), 'utf8');
  const mine = join(app.paths.imagesDir, id);
  const cut = JSON.parse(good);
  cut.file_hashes = {};
  writeFileSync(join(mine, 'record.json'), JSON.stringify(cut));
  chmodSync(join(mine, '02-generated/a.svg'), 0o644);
  writeFileSync(join(mine, '02-generated/a.svg'), 'broken');
  const info = createBackup(app.db, app.paths);
  assert.equal(readFileSync(join(copy, 'record.json'), 'utf8'), good);
  assert.equal(readFileSync(join(copy, '02-generated/a.svg'), 'utf8'), 'one');
  assert.equal(info.recordProblems?.length, 2);
});

test('putting a backup back brings missing records back and keeps newer ones', () => {
  const app = start();
  const first = withRecord(app);
  createBackup(app.db, app.paths);
  const newer = withRecord(app, 'k2');
  rmSync(join(app.paths.imagesDir, first), { recursive: true, force: true });
  restoreBackup(app.paths, 'rolling');
  assert.ok(existsSync(join(app.paths.imagesDir, first, '02-generated/a.svg')));
  assert.ok(existsSync(join(app.paths.imagesDir, newer, 'record.json')));
  // The older database is back in place, and the next start finds the newer record again.
  const again = bootstrap({ dataDir: app.paths.dataDir, secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  apps.push(again);
  assert.equal(recordStore(again).byKey('k2')?.id, newer);
});

test('the backup runs by itself once a day, only when a folder is chosen, and says how it went', async () => {
  const app = start();
  withRecord(app);
  assert.equal(autoBackupDue(app), false, 'no folder chosen, so nothing runs by itself');
  const cloud = tempDir('daf-cloud-');
  app.settings.update('backups', { folder: cloud });
  assert.equal(autoBackupDue(app), true);
  await runAutoBackup(app);
  assert.ok(existsSync(join(cloud, 'Asset Foundry backup', 'images', 'DAF-0001', 'record.json')));
  assert.ok(existsSync(join(cloud, 'Asset Foundry backup', 'daf.sqlite')));
  const s = autoBackupStatus(app);
  assert.equal(s.error, null);
  assert.ok(s.lastOkAt);
  assert.equal(autoBackupDue(app), false);
  assert.equal(autoBackupDue(app, new Date(Date.now() + 25 * 3_600_000)), true);
});

test('a backup that can\'t run says why and tries again in an hour', async () => {
  const app = start();
  const cloud = tempDir('daf-cloud-');
  app.settings.update('backups', { folder: cloud });
  rmSync(cloud, { recursive: true });
  await runAutoBackup(app);
  assert.match(autoBackupStatus(app).error!, /doesn't exist/);
  assert.equal(autoBackupStatus(app).lastOkAt, null);
  assert.equal(autoBackupDue(app), false);
  assert.equal(autoBackupDue(app, new Date(Date.now() + 61 * 60_000)), true);
});

test('no backup starts when the disk hasn\'t room for it', () => {
  const app = start();
  app.assets.write('products/test/a.txt', 'one', { kind: 'note', role: 'internal', mime: 'text/plain' });
  assert.throws(() => createBackup(app.db, app.paths, { freeBytes: () => 10 }), /not enough room/i);
  assert.ok(!existsSync(join(rollingDir(app.paths), 'daf.sqlite')));
  mkdirSync(join(app.paths.backupsDir, 'x'), { recursive: true });
  assert.ok(!readdirSync(rollingDir(app.paths)).includes('daf.sqlite.new'));
});
