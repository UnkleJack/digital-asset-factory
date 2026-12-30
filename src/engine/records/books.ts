import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, statSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../../app/context.ts';
import { getProduct, getSpec, getVersion, nameOf } from '../../db/repos.ts';
import { sha256, stableStringify } from '../../core/hash.ts';
import { AppError, notFound, validation } from '../../core/errors.ts';
import { recordStore } from './store.ts';
import { picturesOfVersion, type Filled } from './service.ts';

/**
 * The record of a whole set or bundle (owner, 2026-12-28): which pictures went in, which were left out, their order and
 * the layout. One file per product, data/images/books/BOOK-0001.json, with an entry each time a version is approved.
 * Who chose what comes only from the owner, on screen (human_choices). Like picture records, it is only added to.
 */
export const BOOK_CHOICES = ['picked', 'left out', 'ordered', 'laid out'] as const;
export type BookChoiceKind = (typeof BOOK_CHOICES)[number];
export interface BookChoice { when: string; who: string; what: BookChoiceKind; note: string; version: number }

export interface BookEdition {
  when: string;
  version: number;
  version_id: string;
  /** In the order the product shows them. */
  pictures: { order: number; record: string; file: string; picture: string }[];
  /** Pictures made for this product that aren't in this version, with what was said when they were turned away. */
  left_out: { record: string; file: string; version: number; why: string }[];
  /** Bundles only: the products inside, in order. */
  products: { order: number; title: string; pages: number }[];
  layout: { design: string; paper: string; settings: string; chosen_by: string };
  filled_in_later?: true;
}

export interface BookRecord {
  id: string;
  title: string;
  product_id: string;
  type: string;
  created: string;
  editions: BookEdition[];
  human_choices: BookChoice[];
}

const BOOK_ID = /^BOOK-(\d{4,})\.json$/;
const booksDir = (app: Pick<AppContext, 'paths'>) => join(app.paths.imagesDir, 'books');

function save(app: AppContext, next: BookRecord, old: BookRecord | null): BookRecord {
  if (old) {
    for (const k of ['editions', 'human_choices'] as const) {
      if (next[k].length < old[k].length || old[k].some((e, i) => stableStringify(e) !== stableStringify(next[k][i]))) throw new AppError('record_history', `What is already in ${old.id} can't be changed. Add a new entry instead.`, { httpStatus: 409 });
    }
  }
  const dir = booksDir(app);
  mkdirSync(dir, { recursive: true });
  const file = join(dir, `${next.id}.json`);
  const text = `${JSON.stringify(next, null, 2)}\n`;
  writeFileSync(`${file}.tmp`, text);
  renameSync(`${file}.tmp`, file);
  index(app, next, sha256(text), new Date().toISOString());
  return next;
}

function index(app: AppContext, b: BookRecord, sum: string, now: string): void {
  app.db.run(
    `INSERT INTO book_records (id, seq, product_id, record_sha, created_at, updated_at) VALUES (?,?,?,?,?,?)
     ON CONFLICT(id) DO UPDATE SET record_sha = excluded.record_sha, updated_at = excluded.updated_at`,
    b.id, Number(b.id.slice(5)), b.product_id, sum, b.created, now,
  );
}

const onDisk = (app: AppContext) => (existsSync(booksDir(app)) ? readdirSync(booksDir(app)).filter((n) => BOOK_ID.test(n)) : []);

export function bookOf(app: AppContext, productId: string): BookRecord | null {
  const id = app.db.value<string>('SELECT id FROM book_records WHERE product_id = ?', productId);
  if (!id) return null;
  const file = join(booksDir(app), `${id}.json`);
  if (!existsSync(file)) throw notFound('Set record', id);
  return JSON.parse(readFileSync(file, 'utf8')) as BookRecord;
}

/** Reads in set records the database doesn't know (see RecordStore.reindex). */
export function reindexBooks(app: AppContext): number {
  let added = 0;
  for (const name of onDisk(app)) {
    const file = join(booksDir(app), name);
    const text = readFileSync(file, 'utf8');
    const b = JSON.parse(text) as BookRecord;
    if (app.db.get('SELECT 1 FROM book_records WHERE id = ? OR product_id = ?', b.id, b.product_id)) continue;
    index(app, b, sha256(text), statSync(file).mtime.toISOString());
    added++;
  }
  return added;
}

/** Adds what is in this version to the product's set record. Products with a single picture don't need one. */
export function recordBook(app: AppContext, versionId: string, o: { when?: string } & Filled): BookRecord | null {
  const v = getVersion(app.db, versionId);
  const product = getProduct(app.db, v.product_id);
  const spec = getSpec(app.db, v.spec_id);
  const members = (spec.params.members ?? []) as { versionId: string; title: string; pageCount: number }[];
  const linked = picturesOfVersion(app, versionId);
  // In page order: a bundle's products one after the other, and each product's pictures as they come in it.
  const pageOf = new Map(app.assets.forVersion(versionId).concat(members.flatMap((m) => app.assets.forVersion(m.versionId))).map((a) => [`${a.version_id}/${a.rel_path.split('/').pop()}`, a.page_index ?? 0]));
  const place = [versionId, ...members.map((m) => m.versionId)];
  const pics = linked.sort((a, b) => place.indexOf(a.versionId) - place.indexOf(b.versionId) || (pageOf.get(`${a.versionId}/${a.picture}`) ?? 0) - (pageOf.get(`${b.versionId}/${b.picture}`) ?? 0));
  if (pics.length < 2 && !members.length) return null;

  const old = bookOf(app, product.id);
  const pictures = pics.map((p, i) => ({ order: i + 1, record: p.recordId, file: p.file, picture: p.picture }));
  if (old?.editions.some((e) => e.version_id === versionId && stableStringify(e.pictures) === stableStringify(pictures))) return old;

  const store = recordStore(app);
  const used = new Set(pictures.map((p) => `${p.record}/${p.file}`));
  const others = app.db.all<{ record_id: string; file: string; version_no: number }>('SELECT l.record_id, l.file, v.version_no FROM image_record_links l JOIN product_versions v ON v.id = l.version_id WHERE l.product_id = ? AND l.version_id <> ? ORDER BY v.version_no, l.picture', product.id, versionId);
  const left_out = [...new Map(others.filter((x) => !used.has(`${x.record_id}/${x.file}`)).map((x) => [`${x.record_id}/${x.file}`, x])).values()].map((x) => ({
    record: x.record_id, file: x.file, version: x.version_no,
    why: store.read(x.record_id).log.filter((l) => l.what === 'decision' && l.version === x.version_no && !l.kept).at(-1)?.note ?? '',
  }));
  const when = o.when ?? new Date().toISOString();
  const edition: BookEdition = {
    when, version: v.version_no, version_id: versionId, pictures, left_out,
    products: members.map((m, i) => ({ order: i + 1, title: m.title, pages: m.pageCount })),
    layout: {
      design: nameOf(app.db, 'design_systems', spec.design_system_id) ?? '',
      paper: `${spec.paper.size} ${spec.paper.orientation}${spec.paper.grayscale ? ' grayscale' : ''}`,
      settings: Object.entries(spec.params).filter(([k]) => k !== 'members').map(([k, x]) => `${k}: ${typeof x === 'object' ? JSON.stringify(x) : x}`).join(', '),
      chosen_by: '',
    },
    ...(o.filledInLater && { filled_in_later: true as const }),
  };
  if (old) return save(app, { ...old, editions: [...old.editions, edition] }, old);
  const seq = Math.max(0, app.db.value<number>('SELECT max(seq) FROM book_records') ?? 0, ...onDisk(app).map((n) => Number(BOOK_ID.exec(n)![1]))) + 1;
  return save(app, { id: `BOOK-${String(seq).padStart(4, '0')}`, title: product.title, product_id: product.id, type: product.product_type, created: when, editions: [edition], human_choices: [] }, null);
}

/** What a person chose about the set. Only the screen calls this. */
export function addBookChoice(app: AppContext, productId: string, c: { who: string; what: BookChoiceKind; note: string }): BookRecord {
  const old = bookOf(app, productId);
  if (!old) throw notFound('Set record for this product');
  if (!c.who.trim()) throw validation('Say who chose it.');
  if (!BOOK_CHOICES.includes(c.what)) throw validation(`Pick one of: ${BOOK_CHOICES.join(', ')}.`);
  if (c.note.trim().length < 3) throw validation('Say what was chosen.');
  return save(app, { ...old, human_choices: [...old.human_choices, { when: new Date().toISOString(), who: c.who.trim(), what: c.what, note: c.note.trim(), version: old.editions.at(-1)?.version ?? 0 }] }, old);
}
