import { Db } from '../src/db/sqlite.ts';
import { resolvePaths } from '../src/config/paths.ts';
import { createBackup, listBackups, backupFolderFromDb } from '../src/ops/backup.ts';

const paths = resolvePaths();
if (process.argv[2] === '--list') {
  const db = new Db(paths.dbFile);
  const folder = backupFolderFromDb(db);
  db.close();
  for (const b of listBackups(paths, folder)) console.log(`${b.name}  ${b.products} products, ${b.assets} files, ${(b.bytes / 1048576).toFixed(1)} MB`);
} else {
  const db = new Db(paths.dbFile);
  try {
    const info = createBackup(db, paths);
    console.log(`Backup updated: ${info.folder}\n  ${info.products} products, ${info.assets} files, ${(info.bytes / 1048576).toFixed(1)} MB (${info.copied} copied, ${info.removed} removed, ${info.unchanged} unchanged)`);
  } finally {
    db.close();
  }
}
