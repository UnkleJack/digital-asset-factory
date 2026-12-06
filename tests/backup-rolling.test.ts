// The rolling backup (owner, 2026-12-05): one backup brought up to date in place, copying only new or changed
// files and removing files the app no longer has; an optional folder of the owner's choosing; a look inside.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, existsSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createBackup, listBackups, backupContents, deleteOldBackup, restoreBackup, rollingDir } from '../src/ops/backup.ts';
import { resolvePaths } from '../src/config/paths.ts';
import { Db } from '../src/db/sqlite.ts';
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

test('one backup, updated in place: only new or changed files are copied, deleted files are removed', () => {
  const app = start();
  app.assets.write('products/test/a.txt', 'one', { kind: 'note', role: 'internal', mime: 'text/plain' });
  app.assets.write('products/test/b.txt', 'two', { kind: 'note', role: 'internal', mime: 'text/plain' });
  const first = createBackup(app.db, app.paths);
  assert.equal(first.name, 'rolling');
  assert.equal(first.copied, 2);
  assert.ok(existsSync(join(rollingDir(app.paths), 'daf.sqlite')));

  const second = createBackup(app.db, app.paths);
  assert.equal(second.copied, 0, 'nothing changed, nothing copied');
  assert.equal(second.unchanged, 2);
  assert.ok(existsSync(join(rollingDir(app.paths), 'daf.previous.sqlite')), 'the last good database copy is kept beside the new one');

  rmSync(app.assets.resolve('products/test/b.txt'));
  app.assets.write('products/test/c.txt', 'three', { kind: 'note', role: 'internal', mime: 'text/plain' });
  const third = createBackup(app.db, app.paths);
  assert.equal(third.copied, 1);
  assert.equal(third.removed, 1);
  assert.ok(!existsSync(join(rollingDir(app.paths), 'assets/products/test/b.txt')));

  const all = listBackups(app.paths);
  assert.equal(all.filter((b) => b.rolling).length, 1, 'there is only ever one rolling backup');
});

test('a chosen folder holds the backup, and a missing or relative folder is refused', () => {
  const app = start();
  const cloud = tempDir('daf-cloud-');
  const info = createBackup(app.db, app.paths, { folder: cloud });
  assert.equal(info.folder, join(cloud, 'Asset Foundry backup'));
  assert.ok(existsSync(join(cloud, 'Asset Foundry backup', 'daf.sqlite')));
  assert.throws(() => createBackup(app.db, app.paths, { folder: join(cloud, 'nope') }), /doesn't exist/);
  assert.throws(() => createBackup(app.db, app.paths, { folder: 'relative/path' }), /full path/);
});

test('what is inside a backup can be seen, old full copies can be deleted, and the rolling one restores', () => {
  const app = start();
  app.assets.write('products/coloring-pages/x/page.png', 'png', { kind: 'preview_png', role: 'preview', mime: 'image/png' });
  createBackup(app.db, app.paths);
  const c = backupContents(app.paths, 'rolling');
  assert.equal(c.database.ok, true);
  assert.ok(c.folders.some((f) => f.name === 'products/coloring-pages' && f.files === 1));

  // An old-style full copy, as earlier versions made them.
  const oldDir = join(app.paths.backupsDir, 'backup-2026-11-01T00-00-00-000Z');
  mkdirSync(oldDir, { recursive: true });
  app.db.backupTo(join(oldDir, 'daf.sqlite'));
  writeFileSync(join(oldDir, 'backup.json'), JSON.stringify({ name: 'backup-2026-11-01T00-00-00-000Z', createdAt: '2026-11-01T00:00:00Z', products: 0, assets: 0, bytes: 1 }));
  assert.equal(listBackups(app.paths).filter((b) => !b.rolling).length, 1);
  assert.throws(() => deleteOldBackup(app.paths, 'rolling'), /Only the old full copies/);
  assert.ok(deleteOldBackup(app.paths, 'backup-2026-11-01T00-00-00-000Z').freedBytes > 0);
  assert.equal(existsSync(oldDir), false);

  const target = resolvePaths(tempDir());
  mkdirSync(target.backupsDir, { recursive: true });
  cpSync(rollingDir(app.paths), join(target.backupsDir, 'rolling'), { recursive: true });
  const r = restoreBackup(target, 'rolling');
  assert.ok(existsSync(r.previousDataMovedTo));
  const db = new Db(target.dbFile);
  assert.equal(db.value('SELECT count(*) FROM assets'), app.db.value('SELECT count(*) FROM assets'));
  db.close();
  assert.ok(existsSync(join(target.assetsDir, 'products/coloring-pages/x/page.png')));
});
