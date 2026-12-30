// Makes one backup away from the app's own thread, so the screens keep working while files are copied (see autoBackup.ts).
import { parentPort, workerData } from 'node:worker_threads';
import { Db } from '../db/sqlite.ts';
import { createBackup } from './backup.ts';
import type { Paths } from '../config/paths.ts';

const { paths, folder } = workerData as { paths: Paths; folder: string };
const db = new Db(paths.dbFile);
try {
  parentPort!.postMessage({ info: createBackup(db, paths, { folder }) });
} catch (err) {
  parentPort!.postMessage({ error: (err as Error).message });
} finally {
  db.close();
}
