import { copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, utimesSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { sha256, stableStringify } from '../../core/hash.ts';
import { onlyAdds } from './store.ts';
import type { ImageRecord } from './types.ts';
import type { BookRecord } from './books.ts';

/**
 * Copies authorship records from one folder to another, for the backup and for putting one back (owner, 2026-12-30: the
 * backup never deletes a record). It only adds: a file already there stays as it is, and a record.json is replaced only
 * by one that still says everything the old one said. Anything else is left alone and named in `problems`.
 */
export interface RecordCopyResult { copied: number; unchanged: number; problems: string[] }

const isRecordText = (rel: string) => /^(DAF-\d+[\\/]record|books[\\/]BOOK-\d+)\.json$/.test(rel);
const isScratch = (rel: string) => /\.tmp(-\d+)?$|\.copying$/.test(rel);

/** The files in a records folder. Each folder's record.json comes last, so a copy cut short never lists a file it lacks. */
export function recordFiles(dir: string, base = dir): string[] {
  if (!existsSync(dir)) return [];
  const out: string[] = [];
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    if (e.isDirectory()) out.push(...recordFiles(p, base));
    else if (e.isFile() && !isScratch(e.name)) out.push(relative(base, p));
  }
  return out.sort((a, b) => Number(isRecordText(a)) - Number(isRecordText(b)));
}

/** True when `next` still says everything `old` says. */
function extendsRecord(rel: string, old: Buffer, next: Buffer): boolean {
  try {
    const a = JSON.parse(old.toString('utf8'));
    const b = JSON.parse(next.toString('utf8'));
    if (!rel.startsWith('books')) return onlyAdds(a as ImageRecord, b as ImageRecord) === null;
    const x = a as BookRecord;
    const y = b as BookRecord;
    return x.id === y.id && x.product_id === y.product_id && (['editions', 'human_choices'] as const).every((k) => x[k].every((e, i) => stableStringify(e) === stableStringify(y[k][i])));
  } catch {
    return false;
  }
}

const sameStat = (a: { size: number; mtimeMs: number }, b: { size: number; mtimeMs: number }) => a.size === b.size && Math.abs(a.mtimeMs - b.mtimeMs) < 1000;

export function copyRecords(from: string, to: string, o: { keepNewerThere?: boolean } = {}): RecordCopyResult {
  const r: RecordCopyResult = { copied: 0, unchanged: 0, problems: [] };
  for (const rel of recordFiles(from)) {
    const src = join(from, rel);
    const dst = join(to, rel);
    const s = statSync(src, { throwIfNoEntry: false });
    if (!s) continue;
    const d = statSync(dst, { throwIfNoEntry: false });
    if (d) {
      if (sameStat(s, d)) {
        r.unchanged++;
        continue;
      }
      const a = readFileSync(src);
      const b = readFileSync(dst);
      if (sha256(a) === sha256(b)) {
        r.unchanged++;
        continue;
      }
      if (isRecordText(rel)) {
        if (o.keepNewerThere && extendsRecord(rel, a, b)) {
          r.unchanged++;
          continue;
        }
        if (!extendsRecord(rel, b, a)) {
          r.problems.push(`${rel} no longer says everything the saved copy says, so the saved copy was kept.`);
          continue;
        }
      } else {
        r.problems.push(`${rel} is different from the saved copy, so the saved copy was kept.`);
        continue;
      }
    }
    mkdirSync(dirname(dst), { recursive: true });
    const tmp = `${dst}.copying`;
    if (existsSync(tmp)) rmSync(tmp, { force: true });
    copyFileSync(src, tmp);
    utimesSync(tmp, s.atime, s.mtime);
    renameSync(tmp, dst);
    r.copied++;
  }
  return r;
}
