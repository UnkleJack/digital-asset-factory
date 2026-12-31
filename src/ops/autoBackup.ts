import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { Worker } from 'node:worker_threads';
import type { AppContext } from '../app/context.ts';
import { validation } from '../core/errors.ts';
import type { BackupInfo } from './backup.ts';

/**
 * The backup that runs by itself (owner, 2026-12-30): once a day while the app is open, and only when a backup folder is
 * chosen in Settings → Backups. A copy beside the data on the same disk protects nothing, so without a folder it stays a
 * button. One runs at a time, the button included. How it went is kept in data/backup-status.json.
 */
export interface BackupStatus { folder: string; lastTryAt: string | null; lastOkAt: string | null; error: string | null; recordProblems: string[] }

const DAY = 24 * 3_600_000;
const RETRY = 3_600_000;
const EMPTY: BackupStatus = { folder: '', lastTryAt: null, lastOkAt: null, error: null, recordProblems: [] };
const running = new WeakMap<object, Promise<BackupInfo>>();
const statusFile = (app: AppContext) => join(app.paths.dataDir, 'backup-status.json');
const folderOf = (app: AppContext) => app.settings.get('backups').folder;

/** How the last backup to the folder now chosen went. */
export function autoBackupStatus(app: AppContext): BackupStatus & { automatic: boolean; running: boolean } {
  let s = EMPTY;
  try {
    if (existsSync(statusFile(app))) s = { ...EMPTY, ...(JSON.parse(readFileSync(statusFile(app), 'utf8')) as BackupStatus) };
  } catch {
    // A damaged note only means a backup runs sooner.
  }
  if (s.folder !== folderOf(app)) s = { ...EMPTY, folder: folderOf(app) };
  return { ...s, automatic: !!folderOf(app), running: running.has(app.db) };
}

export function autoBackupDue(app: AppContext, now = new Date()): boolean {
  const s = autoBackupStatus(app);
  if (!s.automatic || s.running) return false;
  const since = (at: string | null) => (at ? now.getTime() - Date.parse(at) : Infinity);
  return since(s.lastOkAt) >= DAY && since(s.lastTryAt) >= RETRY;
}

/** Makes a backup now. If one is already running, waits for that one instead of starting a second. */
export function runBackup(app: AppContext): Promise<BackupInfo> {
  const busy = running.get(app.db);
  if (busy) return busy;
  const folder = folderOf(app);
  const before = autoBackupStatus(app);
  const lastTryAt = new Date().toISOString();
  const note = (s: Partial<BackupStatus>) => {
    const next: BackupStatus = { folder, lastTryAt, lastOkAt: before.lastOkAt, error: null, recordProblems: [], ...s };
    writeFileSync(`${statusFile(app)}.tmp`, JSON.stringify(next, null, 2));
    renameSync(`${statusFile(app)}.tmp`, statusFile(app));
  };
  const job = new Promise<BackupInfo>((resolve, reject) => {
    const w = new Worker(new URL('./backupWorker.ts', import.meta.url), { workerData: { paths: app.paths, folder } });
    w.once('message', (m: { info?: BackupInfo; error?: string }) => (m.info ? resolve(m.info) : reject(validation(m.error ?? 'The backup failed.'))));
    w.once('error', reject);
    w.once('exit', () => reject(new Error('The backup stopped before it was done.')));
  }).then(
    (info) => {
      note({ lastOkAt: new Date().toISOString(), recordProblems: info.recordProblems ?? [] });
      return info;
    },
    (err: Error) => {
      note({ error: err.message });
      throw err;
    },
  ).finally(() => running.delete(app.db));
  running.set(app.db, job);
  return job;
}

/** The daily run: writes what happened in the log and never throws. */
export async function runAutoBackup(app: AppContext): Promise<void> {
  try {
    const info = await runBackup(app);
    app.log.info('Daily backup done', { folder: info.folder, copied: info.copied, removed: info.removed });
    if (info.recordProblems) app.log.warn('Some authorship records differ from their backup; the backup kept its copies', { records: info.recordProblems });
  } catch (err) {
    app.log.warn('Daily backup failed', { err: (err as Error).message });
  }
}
