import { chmodSync, constants, copyFileSync, existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { basename, dirname, extname, join } from 'node:path';
import type { AppContext } from '../../app/context.ts';
import { sha256, stableStringify } from '../../core/hash.ts';
import { AppError, conflict, notFound } from '../../core/errors.ts';
import type { ImageRecord } from './types.ts';

/**
 * Authorship records on disk (owner, 2026-12-28): data/images/DAF-0001/ with
 *   01-sketch.png    the owner's drawing, before any AI
 *   02-generated/    every version the machine made, rejects included
 *   03-edits/        working files and saved stages
 *   04-final.png     what gets published
 *   record.json      who did what, and the fingerprint of every file
 * plus imported/ (a picture brought in from outside) and 05-paperwork/ (signed transfers, registration papers).
 *
 * Nothing is overwritten. A new file never takes an old one's name, and update() refuses a change that alters or drops
 * an entry already in the record. The files are the app's own copies, so remaking or tidying a product can't touch them.
 */

export type FileFolder = 'sketch' | 'generated' | 'edits' | 'final' | 'imported' | 'paperwork';

const FOLDER: Record<FileFolder, string> = { sketch: '', generated: '02-generated', edits: '03-edits', final: '', imported: 'imported', paperwork: '05-paperwork' };
const RECORD_ID = /^DAF-(\d{4,})$/;
const HISTORY = ['machine_steps', 'human_steps', 'log', 'used_in'] as const;
const FIXED = ['id', 'key', 'created', 'slot', 'product'] as const;

export type FileSource = Uint8Array | { path: string };
export interface FileAdder {
  /** Puts a copy in the record and returns its name there. A file the record already has in that place is not stored twice. */
  add(folder: FileFolder, name: string, source: FileSource): string;
}

export interface CheckResult { id: string; ok: boolean; files: number; problems: string[] }

export const recordFolderName = (seq: number) => `DAF-${String(seq).padStart(4, '0')}`;

/** True when `next` still holds everything `old` held: the same facts, the same history, and maybe more at the end. */
export function onlyAdds(old: ImageRecord, next: ImageRecord): string | null {
  for (const k of FIXED) if (stableStringify(old[k]) !== stableStringify(next[k])) return k;
  for (const k of HISTORY) {
    if (next[k].length < old[k].length || old[k].some((e, i) => stableStringify(e) !== stableStringify(next[k][i]))) return k;
  }
  for (const [f, sum] of Object.entries(old.file_hashes)) if (next.file_hashes[f] !== sum) return f;
  return null;
}

function safeFileName(name: string): string {
  const base = basename(name.replace(/\\/g, '/')).replace(/[^A-Za-z0-9._ -]+/g, '_').replace(/^[. ]+/, '').trim();
  const ext = extname(base).slice(0, 12).toLowerCase();
  return `${base.slice(0, base.length - extname(base).length).slice(0, 100) || 'file'}${ext}`;
}

export class RecordStore {
  readonly dir: string;
  private db: AppContext['db'];

  constructor(app: Pick<AppContext, 'db' | 'paths'>) {
    this.dir = app.paths.imagesDir;
    this.db = app.db;
  }

  private folder(id: string): string {
    if (!RECORD_ID.test(id)) throw notFound('Record', id);
    return join(this.dir, id);
  }

  read(id: string): ImageRecord {
    const file = join(this.folder(id), 'record.json');
    if (!existsSync(file)) throw notFound('Record', id);
    return JSON.parse(readFileSync(file, 'utf8')) as ImageRecord;
  }

  byKey(key: string): ImageRecord | null {
    const id = this.db.value<string>('SELECT id FROM image_records WHERE record_key = ?', key);
    return id ? this.read(id) : null;
  }

  private foldersOnDisk(): string[] {
    return readdirSync(this.dir, { withFileTypes: true }).filter((e) => e.isDirectory() && RECORD_ID.test(e.name)).map((e) => e.name);
  }

  create(input: { key: string; slot: string; theme: string; product: ImageRecord['product']; now?: string }): ImageRecord {
    const now = input.now ?? new Date().toISOString();
    // The folders count too, so a number is never used again after an older database is put back.
    let seq = Math.max(this.db.value<number>('SELECT max(seq) FROM image_records') ?? 0, ...this.foldersOnDisk().map((n) => Number(RECORD_ID.exec(n)![1]))) + 1;
    for (;; seq++) {
      try {
        mkdirSync(join(this.dir, recordFolderName(seq)));
        break;
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err;
      }
    }
    const record: ImageRecord = {
      id: recordFolderName(seq),
      theme: input.theme,
      machine_steps: [],
      human_steps: [],
      decision: { kept: null, why: '' },
      publication: { first_published: '', where: '', ai_label: '', registration: '' },
      file_hashes: {},
      final_file: '',
      product: input.product,
      slot: input.slot,
      used_in: [],
      log: [],
      key: input.key,
      created: now,
    };
    this.write(record, now);
    return record;
  }

  /** Changes a record. `change` may add steps, log entries and files, and set the plain fields; anything else is refused. */
  update(id: string, change: (record: ImageRecord, files: FileAdder) => void): ImageRecord {
    const old = this.read(id);
    const next = structuredClone(old);
    change(next, { add: (folder, name, source) => this.addFile(next, folder, name, source) });
    const touched = onlyAdds(old, next);
    if (touched) throw new AppError('record_history', `What is already in ${id} can't be changed (${touched}). Add a new entry instead.`, { httpStatus: 409 });
    if (stableStringify(old) !== stableStringify(next)) this.write(next, new Date().toISOString());
    return next;
  }

  private addFile(record: ImageRecord, where: FileFolder, name: string, source: FileSource): string {
    const root = this.folder(record.id);
    const ext = extname(safeFileName(name));
    const wanted = where === 'sketch' ? `01-sketch${ext}` : where === 'final' ? `04-final${ext}` : safeFileName(name);
    const sub = FOLDER[where];
    const sum = sha256(source instanceof Uint8Array ? source : readFileSync(source.path));
    const stem = wanted.slice(0, wanted.length - ext.length);
    // The same bytes in the same place are the same file, so they are kept once.
    const inPlace = (f: string) => (sub ? f.startsWith(`${sub}/`) : f.startsWith(stem));
    const same = Object.keys(record.file_hashes).find((f) => record.file_hashes[f] === sum && inPlace(f));
    if (same) return same;
    mkdirSync(join(root, sub), { recursive: true });
    for (let i = 1; ; i++) {
      const rel = `${sub ? `${sub}/` : ''}${stem}${i > 1 ? `-${i}` : ''}${ext}`;
      const abs = join(root, rel);
      try {
        // On the Mac's disk this copy shares the original's space until one of them changes.
        if (source instanceof Uint8Array) writeFileSync(abs, source, { flag: 'wx' });
        else copyFileSync(source.path, abs, constants.COPYFILE_EXCL | constants.COPYFILE_FICLONE);
      } catch (err) {
        if ((err as NodeJS.ErrnoException).code === 'EEXIST') continue;
        throw err;
      }
      chmodSync(abs, 0o444);
      if (sha256(readFileSync(abs)) !== sum) throw conflict(`The copy of ${name} in ${record.id} came out different from the original. Check the disk, then try again.`);
      record.file_hashes[rel] = sum;
      return rel;
    }
  }

  private write(record: ImageRecord, now: string): void {
    const file = join(this.folder(record.id), 'record.json');
    const text = `${JSON.stringify(record, null, 2)}\n`;
    const tmp = `${file}.tmp-${process.pid}`;
    writeFileSync(tmp, text);
    renameSync(tmp, file);
    this.index(record, sha256(text), now);
  }

  private index(record: ImageRecord, recordSha: string, now: string): void {
    this.db.tx(() => {
      this.db.run(
        `INSERT INTO image_records (id, seq, record_key, product_id, slot, record_sha, kept, machine_steps, human_steps, created_at, updated_at) VALUES (?,?,?,?,?,?,?,?,?,?,?)
         ON CONFLICT(id) DO UPDATE SET record_sha = excluded.record_sha, kept = excluded.kept, machine_steps = excluded.machine_steps, human_steps = excluded.human_steps, updated_at = excluded.updated_at`,
        record.id, Number(RECORD_ID.exec(record.id)![1]), record.key, record.product?.id ?? null, record.slot, recordSha, record.decision.kept, record.machine_steps.length, record.human_steps.length, record.created, now,
      );
      for (const u of record.used_in) {
        this.db.run('INSERT INTO image_record_links (version_id, picture, sha256, record_id, product_id, file) VALUES (?,?,?,?,?,?) ON CONFLICT DO NOTHING', u.version_id, u.picture, record.file_hashes[u.file] ?? '', record.id, u.product_id, u.file);
      }
    });
  }

  /** Reads in folders the database doesn't know, for example after an older backup of it was put back. Returns how many. */
  reindex(): number {
    let added = 0;
    const known = new Set(this.db.all<{ id: string }>('SELECT id FROM image_records').map((r) => r.id));
    for (const id of this.foldersOnDisk()) {
      const file = join(this.dir, id, 'record.json');
      if (known.has(id) || !existsSync(file)) continue;
      const text = readFileSync(file, 'utf8');
      const record = JSON.parse(text) as ImageRecord;
      if (this.db.get('SELECT 1 FROM image_records WHERE record_key = ?', record.key)) continue;
      this.index(record, sha256(text), statSync(file).mtime.toISOString());
      added++;
    }
    return added;
  }

  /** Works out every file's fingerprint again and compares it with the one written down. */
  check(id: string): CheckResult {
    const problems: string[] = [];
    const record = this.read(id);
    const root = this.folder(id);
    for (const [f, sum] of Object.entries(record.file_hashes)) {
      if (!existsSync(join(root, f))) problems.push(`${f} is missing.`);
      else if (sha256(readFileSync(join(root, f))) !== sum) problems.push(`${f} has changed since it was recorded.`);
    }
    const saved = this.db.value<string>('SELECT record_sha FROM image_records WHERE id = ?', id);
    if (saved !== sha256(readFileSync(join(root, 'record.json')))) problems.push('record.json is not the one the app last saved, so something else changed it.');
    return { id, ok: problems.length === 0, files: Object.keys(record.file_hashes).length, problems };
  }

  /** The full path of a file the record lists. Nothing else in the folder can be asked for. */
  fileOf(id: string, file: string): string {
    if (!Object.hasOwn(this.read(id).file_hashes, file)) throw notFound('File', `${id}/${file}`);
    const abs = join(this.folder(id), file);
    if (!existsSync(abs) || !dirname(abs).startsWith(this.folder(id))) throw notFound('File', `${id}/${file}`);
    return abs;
  }
}

export const recordStore = (app: Pick<AppContext, 'db' | 'paths'>) => new RecordStore(app);
