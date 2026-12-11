import { copyFileSync, cpSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, rmdirSync, statSync, utimesSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import type { Db } from '../db/sqlite.ts';
import type { Paths } from '../config/paths.ts';
import { validation } from '../core/errors.ts';
import { safeSegment } from '../storage/assetStore.ts';

/**
 * Backups (owner, 2026-12-05): ONE rolling backup that is brought up to date each time instead of a new full
 * copy every time. The database is copied whole (it is small); the asset files are copied only when they are new
 * or changed, and files deleted from the app are deleted from the backup. So it takes about the space of one copy
 * of your data, and each run after the first is quick.
 *
 * It lives in `data/backups/rolling`, or in a folder you choose (Settings → Backups), such as a cloud-synced
 * folder, so an off-computer copy happens by itself. The Chrome window's cache (`data/chrome-app-profile`) is
 * never backed up: it isn't product data and re-grows by itself.
 *
 * The database copy is checked before it replaces the old one, and the previous copy is kept beside it as
 * `daf.previous.sqlite`, so one bad run can never leave you with only a broken backup.
 */

export const ROLLING_NAME = 'rolling';
const ROLLING_FOLDER_NAME = 'Asset Foundry backup';

export interface BackupInfo {
  name: string;
  createdAt: string;
  products: number;
  assets: number;
  bytes: number;
  /** Rolling backups only: where it is, and what the last run changed. */
  folder?: string;
  rolling?: boolean;
  copied?: number;
  removed?: number;
  unchanged?: number;
}

export interface BackupContents {
  name: string;
  folder: string;
  createdAt: string | null;
  database: { ok: boolean; products: number; versions: number; listings: number; imports: number; error?: string };
  products: { title: string; type: string; status: string; createdAt: string }[];
  folders: { name: string; files: number; bytes: number }[];
  totalFiles: number;
  totalBytes: number;
}

function dirSize(dir: string): number {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    total += e.isDirectory() ? dirSize(p) : statSync(p).size;
  }
  return total;
}

function walkFiles(dir: string, base = dir, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) walkFiles(p, base, out);
    else if (e.isFile()) out.push(relative(base, p));
  }
  return out;
}

function removeEmptyDirs(dir: string, keepRoot = true): void {
  if (!existsSync(dir)) return;
  for (const e of readdirSync(dir, { withFileTypes: true })) if (e.isDirectory()) removeEmptyDirs(join(dir, e.name), false);
  if (!keepRoot && readdirSync(dir).length === 0) rmdirSync(dir);
}

/** Where the rolling backup lives: the chosen folder (a subfolder inside it), or data/backups/rolling. */
export function rollingDir(paths: Paths, folder?: string | null): string {
  const f = (folder ?? '').trim();
  if (!f) return join(paths.backupsDir, ROLLING_NAME);
  if (!isAbsolute(f)) throw validation('The backup folder must be a full path, for example /Users/you/Library/Mobile Documents/com~apple~CloudDocs.');
  if (!existsSync(f)) throw validation(`The backup folder ${f} doesn't exist. Create it first, or pick another.`);
  return join(f, ROLLING_FOLDER_NAME);
}

/** The backup folder saved in Settings, read straight from the database (scripts don't load the full settings). */
export function backupFolderFromDb(db: Db): string {
  const raw = db.value<string>("SELECT value FROM settings WHERE key = 'backups'");
  try {
    return raw ? String((JSON.parse(raw) as { folder?: string }).folder ?? '') : '';
  } catch {
    return '';
  }
}

function integrity(file: string): string {
  const check = new DatabaseSync(file, { readOnly: true });
  try {
    return (check.prepare('PRAGMA integrity_check').get() as { integrity_check: string }).integrity_check;
  } finally {
    check.close();
  }
}

/** Brings the rolling backup up to date. Overwrites the previous backup instead of making a new one. */
export function createBackup(db: Db, paths: Paths, opts: { folder?: string | null } = {}): BackupInfo {
  const dir = rollingDir(paths, opts.folder ?? backupFolderFromDb(db));
  mkdirSync(join(dir, 'assets'), { recursive: true });

  // 1. Database: copy, check, then swap in (keeping the last good copy beside it).
  const fresh = join(dir, 'daf.sqlite.new');
  if (existsSync(fresh)) rmSync(fresh);
  db.backupTo(fresh);
  const ok = integrity(fresh);
  if (ok !== 'ok') {
    rmSync(fresh);
    throw validation(`The database copy failed its check (${ok}); the previous backup was left as it was.`);
  }
  if (existsSync(join(dir, 'daf.sqlite'))) renameSync(join(dir, 'daf.sqlite'), join(dir, 'daf.previous.sqlite'));
  renameSync(fresh, join(dir, 'daf.sqlite'));

  // 2. Assets: copy what's new or changed, remove what the app no longer has.
  const src = paths.assetsDir;
  const dst = join(dir, 'assets');
  const want = new Set(walkFiles(src));
  let copied = 0;
  let unchanged = 0;
  let removed = 0;
  for (const rel of want) {
    const a = statSync(join(src, rel));
    const target = join(dst, rel);
    const b = existsSync(target) ? statSync(target) : null;
    if (b && b.size === a.size && Math.abs(b.mtimeMs - a.mtimeMs) < 1000) {
      unchanged++;
      continue;
    }
    mkdirSync(join(target, '..'), { recursive: true });
    copyFileSync(join(src, rel), target);
    utimesSync(target, a.atime, a.mtime);
    copied++;
  }
  for (const rel of walkFiles(dst)) {
    if (!want.has(rel)) {
      rmSync(join(dst, rel));
      removed++;
    }
  }
  removeEmptyDirs(dst);

  const info: BackupInfo = {
    name: ROLLING_NAME,
    createdAt: new Date().toISOString(),
    products: db.value<number>('SELECT count(*) FROM products') ?? 0,
    assets: db.value<number>('SELECT count(*) FROM assets') ?? 0,
    bytes: 0,
    folder: dir,
    rolling: true,
    copied,
    removed,
    unchanged,
  };
  info.bytes = dirSize(dir);
  writeFileSync(join(dir, 'backup.json'), JSON.stringify(info, null, 2));
  return info;
}

/** The rolling backup (if any) first, then any old full copies still in data/backups. */
export function listBackups(paths: Paths, folder?: string | null): BackupInfo[] {
  const out: BackupInfo[] = [];
  let dir: string | null = null;
  try {
    dir = rollingDir(paths, folder);
  } catch {
    dir = null;
  }
  if (dir && existsSync(join(dir, 'backup.json'))) out.push({ ...(JSON.parse(readFileSync(join(dir, 'backup.json'), 'utf8')) as BackupInfo), name: ROLLING_NAME, rolling: true, folder: dir });
  if (existsSync(paths.backupsDir)) {
    out.push(...readdirSync(paths.backupsDir)
      .filter((n) => n.startsWith('backup-') && existsSync(join(paths.backupsDir, n, 'backup.json')))
      .map((n) => ({ ...(JSON.parse(readFileSync(join(paths.backupsDir, n, 'backup.json'), 'utf8')) as BackupInfo), folder: join(paths.backupsDir, n), rolling: false }))
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt)));
  }
  return out;
}

function backupDir(paths: Paths, name: string, folder?: string | null): string {
  if (name === ROLLING_NAME) return rollingDir(paths, folder);
  safeSegment(name);
  return join(paths.backupsDir, name);
}

/** What is inside a backup: the products its database holds, and its files by folder. Opens nothing for writing. */
export function backupContents(paths: Paths, name: string, folder?: string | null): BackupContents {
  const dir = backupDir(paths, name, folder);
  if (!existsSync(join(dir, 'daf.sqlite'))) throw validation(`Backup "${name}" was not found`);
  const meta = existsSync(join(dir, 'backup.json')) ? (JSON.parse(readFileSync(join(dir, 'backup.json'), 'utf8')) as BackupInfo) : null;
  const database: BackupContents['database'] = { ok: false, products: 0, versions: 0, listings: 0, imports: 0 };
  let products: BackupContents['products'] = [];
  try {
    const d = new DatabaseSync(join(dir, 'daf.sqlite'), { readOnly: true });
    try {
      const count = (sql: string) => {
        try {
          return Number((d.prepare(sql).get() as { n: number }).n);
        } catch {
          return 0;
        }
      };
      database.products = count('SELECT count(*) AS n FROM products');
      database.versions = count('SELECT count(*) AS n FROM product_versions');
      database.listings = count('SELECT count(*) AS n FROM listings');
      database.imports = count('SELECT count(*) AS n FROM reference_items');
      products = (d.prepare('SELECT title, product_type AS type, status, created_at AS createdAt FROM products ORDER BY created_at DESC LIMIT 1000').all() as BackupContents['products']);
      database.ok = true;
    } finally {
      d.close();
    }
  } catch (err) {
    database.error = (err as Error).message;
  }
  const assets = join(dir, 'assets');
  const folders: BackupContents['folders'] = [];
  if (existsSync(assets)) {
    for (const top of readdirSync(assets, { withFileTypes: true })) {
      if (!top.isDirectory()) continue;
      // One row per folder two levels down (for example products/coloring-pages), so the list says what kinds of things are kept.
      for (const sub of readdirSync(join(assets, top.name), { withFileTypes: true })) {
        const p = join(assets, top.name, sub.name);
        if (sub.isDirectory()) folders.push({ name: `${top.name}/${sub.name}`, files: walkFiles(p).length, bytes: dirSize(p) });
      }
      const loose = readdirSync(join(assets, top.name), { withFileTypes: true }).filter((e) => e.isFile());
      if (loose.length) folders.push({ name: top.name, files: loose.length, bytes: loose.reduce((s, e) => s + statSync(join(assets, top.name, e.name)).size, 0) });
    }
  }
  folders.sort((a, b) => b.bytes - a.bytes);
  return {
    name,
    folder: dir,
    createdAt: meta?.createdAt ?? null,
    database,
    products,
    folders,
    totalFiles: folders.reduce((s, f) => s + f.files, 0),
    totalBytes: folders.reduce((s, f) => s + f.bytes, 0),
  };
}

/** Deletes one of the old full copies (never the rolling backup) to free space. */
export function deleteOldBackup(paths: Paths, name: string): { deleted: string; freedBytes: number } {
  if (name === ROLLING_NAME || !name.startsWith('backup-')) throw validation('Only the old full copies (named backup-…) can be deleted here.');
  safeSegment(name);
  const dir = join(paths.backupsDir, name);
  if (!existsSync(join(dir, 'backup.json'))) throw validation(`Backup "${name}" was not found`);
  const freedBytes = dirSize(dir);
  rmSync(dir, { recursive: true, force: true });
  return { deleted: name, freedBytes };
}

export function restoreBackup(paths: Paths, name: string, folder?: string | null): { restored: string; previousDataMovedTo: string } {
  const dir = backupDir(paths, name, folder);
  if (!existsSync(join(dir, 'backup.json')) || !existsSync(join(dir, 'daf.sqlite'))) throw validation(`Backup "${name}" was not found or is incomplete`);
  const ok = integrity(join(dir, 'daf.sqlite'));
  if (ok !== 'ok') throw validation(`Backup database failed its integrity check: ${ok}`);
  const aside = join(paths.dataDir, `pre-restore-${new Date().toISOString().replace(/[:.]/g, '-')}`);
  mkdirSync(aside, { recursive: true });
  for (const f of ['daf.sqlite', 'daf.sqlite-wal', 'daf.sqlite-shm']) if (existsSync(join(paths.dataDir, f))) renameSync(join(paths.dataDir, f), join(aside, f));
  if (existsSync(paths.assetsDir)) renameSync(paths.assetsDir, join(aside, 'assets'));
  cpSync(join(dir, 'daf.sqlite'), paths.dbFile);
  if (existsSync(join(dir, 'assets'))) cpSync(join(dir, 'assets'), paths.assetsDir, { recursive: true });
  else mkdirSync(paths.assetsDir, { recursive: true });
  return { restored: name, previousDataMovedTo: aside };
}
