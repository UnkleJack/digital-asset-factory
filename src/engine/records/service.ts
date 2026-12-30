import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import type { AppContext } from '../../app/context.ts';
import { localDay, type AssetRecord } from '../../storage/assetStore.ts';
import type { ListingRow, ProductRow, SpecRow } from '../../db/repos.ts';
import { getProduct, getSpec, getVersion, nameOf } from '../../db/repos.ts';
import { json } from '../../db/sqlite.ts';
import { sha256 } from '../../core/hash.ts';
import { errorMessage, notFound, validation } from '../../core/errors.ts';
import { MARKETPLACE_LABELS, type Marketplace } from '../../core/marketplaces.ts';
import { APP_COMMIT } from '../../core/gitVersion.ts';
import { recordStore, type FileAdder, type FileFolder, type FileSource, type RecordStore } from './store.ts';
import { HUMAN_ACTIONS, type HumanAction, type HumanStep, type ImageRecord, type LogEntry, type MachineStep } from './types.ts';

/*
 * Authorship records (owner, 2026-12-28). One record per product picture, filled in while the app works:
 *   - when pictures are made (recordVersionArtwork), before a redraw throws old ones away, and for AI pictures that
 *     never made it into a finished set (recordUnusedPictures);
 *   - when a version is kept or turned away (recordDecision);
 *   - when a listing goes live (recordPublication).
 * A record follows one picture slot of one product ("the 3rd mandala of this set") through every remake, so the ones
 * that were turned away sit next to the one that was kept. An imported picture has one record however many products use
 * it. Only product pictures get records (owner, 2026-12-30): not shop images, previews or pins.
 *
 * Nothing in this file adds a human step except addHumanStep, which only the screen calls.
 */

const IS_PICTURE = ['artwork_svg', 'artwork_png'];
/** Read back later from the app's logs, instead of written down as it happened. */
export type Filled = { filledInLater?: boolean };

/** Keeping records must never stop a product from being made, decided on or posted. A failure is logged and can be filled in later. */
export function safely<T>(app: AppContext, what: string, fn: () => T): T | undefined {
  try {
    return fn();
  } catch (err) {
    app.log.warn(`Authorship record not written: ${what}`, { err: errorMessage(err) });
    return undefined;
  }
}

export const isProductPicture = (a: Pick<AssetRecord, 'kind'>) => IS_PICTURE.includes(a.kind);

/** Which picture of the product a file is, whatever version it belongs to. A renamed sprite is still the same sprite. */
export function slotOf(picture: string): string {
  const stem = picture.slice(0, picture.length - extname(picture).length);
  return /^((?:sprite|anim)-\d+)-/.exec(stem)?.[1] ?? stem;
}

const text = (v: unknown): string => (v === undefined || v === null ? '' : typeof v === 'object' ? JSON.stringify(v) : String(v));
/** Provenance that has a box of its own in the step, or that says nothing about how the picture was made. */
const OWN_BOX = new Set(['generator', 'model', 'seed', 'prompt', 'promptHash', 'generationRunId', 'madeAt', 'settings', 'subject', 'restoredWithoutManifest', 'edited']);

function settingsText(p: Record<string, unknown>): string {
  const given = p.settings && typeof p.settings === 'object' ? (p.settings as Record<string, unknown>) : {};
  return Object.entries({ ...Object.fromEntries(Object.entries(p).filter(([k]) => !OWN_BOX.has(k))), ...given })
    .filter(([, v]) => v !== undefined && v !== null && v !== '')
    .map(([k, v]) => `${k}: ${text(v)}`).join(', ');
}

function machineStep(p: Record<string, unknown>, o: { when: string; output: string; input?: string; version?: number } & Filled): MachineStep {
  const [engine, engineVersion] = String(p.generator ?? '').split('@');
  return {
    when: p.restoredWithoutManifest ? '' : text(p.madeAt) || o.when,
    model: text(p.model) || engine!,
    model_version: p.model ? '' : engineVersion ?? '',
    prompt: text(p.prompt),
    settings: settingsText(p),
    seed: text(p.seed),
    input_file: o.input ?? '',
    output_file: o.output,
    score: null,
    daf_version: o.filledInLater ? '' : APP_COMMIT,
    ...(o.version !== undefined && { version: o.version }),
    ...(o.filledInLater && { filled_in_later: true as const }),
  };
}

const later = (o: Filled) => (o.filledInLater ? { filled_in_later: true as const } : {});

function linkFor(app: AppContext, versionId: string, picture: string, sum: string) {
  return app.db.get<{ record_id: string; file: string }>('SELECT record_id, file FROM image_record_links WHERE version_id = ? AND picture = ? AND sha256 = ?', versionId, picture, sum);
}

/** Pictures the app has that no record holds yet: made before records existed, or their record couldn't be written. */
export function unrecordedPictures(app: AppContext): AssetRecord[] {
  return app.db.all<{ id: string }>(
    `SELECT a.id FROM assets a JOIN product_versions v ON v.id = a.version_id
      WHERE a.kind IN ('artwork_svg','artwork_png')
        AND NOT EXISTS (SELECT 1 FROM image_record_links l WHERE l.version_id = a.version_id AND l.sha256 = a.sha256)
      ORDER BY v.created_at, v.version_no, a.page_index, a.rel_path`,
  ).map((r) => app.assets.get(r.id));
}

interface ShelfPicture { id: string; rel_path: string | null; original_name: string; source_tool: string; prompt: string; built_from: string | null; made_at: string; created_at: string }

/**
 * Puts a picture from the Imports shelf in the record and returns its name there. One the app had ComfyUI build from
 * another picture is a machine step, with the picture it started from beside it. Anything else was brought in from
 * outside. Returns '' when it is no longer on the shelf.
 */
function addFromShelf(app: AppContext, r: ImageRecord, files: FileAdder, id: string, o: Filled): string {
  const p = app.db.get<ShelfPicture>('SELECT * FROM reference_items WHERE id = ?', id);
  if (!p?.rel_path || !existsSync(app.assets.resolve(p.rel_path))) return '';
  const path = app.assets.resolve(p.rel_path);
  if (!p.built_from) {
    const file = files.add('imported', p.original_name, { path });
    noteImport(r, file, { when: p.created_at, name: p.original_name, tool: p.source_tool, prompt: p.prompt }, o);
    return file;
  }
  const input = addFromShelf(app, r, files, p.built_from, o);
  const output = files.add('generated', p.original_name, { path });
  if (r.machine_steps.some((m) => m.output_file === output)) return output;
  const run = app.db.get<{ model: string | null; settings: string; started_at: string }>(
    `SELECT g.model, g.settings, g.started_at FROM jobs j JOIN generation_runs g ON g.job_id = j.id AND g.status = 'succeeded'
      WHERE j.type = 'build_from_picture' AND j.status = 'succeeded' AND json_extract(j.result, '$.referenceId') = ? ORDER BY j.finished_at LIMIT 1`, id);
  const { seed, dafVersion, ...settings } = json<Record<string, unknown>>(run?.settings ?? '{}', {});
  r.machine_steps.push({ ...machineStep({ model: run?.model ?? p.source_tool, prompt: p.prompt, seed, settings }, { when: run?.started_at ?? p.created_at, output, input, ...o }), daf_version: text(dafVersion) });
  return output;
}

/** Only what was typed in at import. The app can't know who or what made it, so it adds no step for either. */
function noteImport(r: ImageRecord, file: string, p: { when: string; name: string; tool: string; prompt: string }, o: Filled): void {
  if (r.log.some((l) => l.what === 'imported' && l.file === file)) return;
  r.log.push({ when: p.when, what: 'imported', by: 'you', file, original_name: p.name, source_tool: p.tool === 'unknown' ? '' : p.tool, prompt: p.prompt, ...later(o) });
}

function recordOne(app: AppContext, store: RecordStore, a: AssetRecord, ctx: { product: ProductRow; spec: SpecRow; versionNo: number }, o: Filled): boolean {
  const picture = basename(a.rel_path);
  if (linkFor(app, a.version_id!, picture, a.sha256) || !app.assets.exists(a)) return false;
  const p = a.provenance;
  const slot = slotOf(picture);
  const imported = p.generator === 'imported';
  const key = imported && p.referenceId ? `import:${text(p.referenceId)}` : `${ctx.product.id}/${slot}`;
  const record = store.byKey(key) ?? store.create({
    key, slot, theme: nameOf(app.db, 'themes', ctx.spec.theme_id) ?? '',
    product: imported ? null : { id: ctx.product.id, title: ctx.product.title, type: ctx.product.product_type },
  });
  const drawn = String(p.generator ?? '').startsWith('hand-drawn');
  const edited = p.edited === true;
  store.update(record.id, (r, files) => {
    const built = imported && p.builtFrom ? addFromShelf(app, r, files, text(p.referenceId), o) : '';
    const folder: FileFolder = built ? 'generated' : imported ? 'imported' : drawn || edited ? 'edits' : 'generated';
    const file = files.add(folder, imported ? text(p.originalName) || picture : `v${ctx.versionNo}-${picture}`, { path: app.assets.pathOf(a) });
    const before = r.used_in.at(-1)?.file ?? '';
    r.used_in.push({ product_id: ctx.product.id, version_id: a.version_id!, product: ctx.product.title, version: ctx.versionNo, picture, file });
    if (built) return;
    if (imported) {
      noteImport(r, file, { when: a.created_at, name: text(p.originalName), tool: text(p.sourceTool), prompt: text(p.prompt) }, o);
    } else if (drawn || edited) {
      const from = edited ? `Started from the app's own ${text(p.generator).split('@')[0]}, seed ${text(p.seed)}.` : 'Drawn in the pixel editor.';
      r.log.push({ when: a.created_at, what: edited ? 'edited_on_screen' : 'drawn_on_screen', by: 'you', version: ctx.versionNo, file, before_file: before === file ? '' : before, note: from, ...later(o) });
    } else {
      // An animation is made from one sprite of the same pack, which has its own record.
      const base = typeof p.sprite === 'number' ? app.db.get<{ record_id: string; file: string }>('SELECT record_id, file FROM image_record_links WHERE version_id = ? AND picture LIKE ? LIMIT 1', a.version_id, `sprite-${String(p.sprite + 1).padStart(2, '0')}-%`) : undefined;
      r.machine_steps.push(machineStep(p, { when: a.created_at, output: file, input: base ? `${base.record_id}/${base.file}` : '', version: ctx.versionNo, ...o }));
    }
  });
  return true;
}

/** Records every picture of a version that has no record yet. Returns how many it added. */
export function recordVersionArtwork(app: AppContext, versionId: string, o: Filled = {}): number {
  const pictures = app.assets.forVersion(versionId).filter(isProductPicture).sort((a, b) => (a.page_index ?? 0) - (b.page_index ?? 0));
  if (!pictures.length) return 0;
  const v = getVersion(app.db, versionId);
  const ctx = { product: getProduct(app.db, v.product_id), spec: getSpec(app.db, v.spec_id), versionNo: v.version_no };
  const store = recordStore(app);
  return pictures.filter((a) => recordOne(app, store, a, ctx, o)).length;
}

/**
 * AI pictures that were made for a version but aren't in its finished set: the set was dropped halfway, or a picture
 * was replaced. Called just before the app clears them, so "every version, rejects included" stays true.
 */
export function recordUnusedPictures(app: AppContext, versionId: string, dir = join(app.paths.dataDir, 'pictures-in-progress', versionId)): number {
  if (!existsSync(dir)) return 0;
  const used = new Set(app.assets.forVersion(versionId).filter(isProductPicture).map((a) => a.sha256));
  const store = recordStore(app);
  const v = app.db.get<{ product_id: string; version_no: number; spec_id: string }>('SELECT product_id, version_no, spec_id FROM product_versions WHERE id = ?', versionId);
  let added = 0;
  for (const name of readdirSync(dir).filter((f) => f.endsWith('.json')).sort()) {
    const png = join(dir, name.replace(/\.json$/, '.png'));
    if (!existsSync(png)) continue;
    const sum = sha256(readFileSync(png));
    const key = `unused:${sum}`;
    if (used.has(sum) || store.byKey(key)) continue;
    const { provenance } = JSON.parse(readFileSync(join(dir, name), 'utf8')) as { provenance: Record<string, unknown> };
    const product = v ? getProduct(app.db, v.product_id) : null;
    const record = store.create({ key, slot: 'unused', theme: v ? nameOf(app.db, 'themes', getSpec(app.db, v.spec_id).theme_id) ?? '' : '', product: product && { id: product.id, title: product.title, type: product.product_type } });
    store.update(record.id, (r, files) => {
      const file = files.add('generated', `${v ? `v${v.version_no}-` : ''}not-used.png`, { path: png });
      r.machine_steps.push(machineStep(provenance, { when: '', output: file, version: v?.version_no }));
      r.log.push({ when: new Date().toISOString(), what: 'not_used', by: 'app', file, version: v?.version_no, note: 'Made for this product, but not in the finished set.' });
    });
    added++;
  }
  return added;
}

/** The records of a version's pictures, with the file that is this version's. A bundle's pictures are its products' pictures. */
export function picturesOfVersion(app: AppContext, versionId: string): { recordId: string; file: string; picture: string; versionId: string }[] {
  const v = app.db.get<{ spec_id: string }>('SELECT spec_id FROM product_versions WHERE id = ?', versionId);
  if (!v) return [];
  const members = (getSpec(app.db, v.spec_id).params.members ?? []) as { versionId?: string }[];
  const all = [versionId, ...members.map((m) => m.versionId).filter((x): x is string => !!x)];
  return all.flatMap((id) => app.db.all<{ recordId: string; file: string; picture: string; versionId: string }>('SELECT record_id AS recordId, file, picture, version_id AS versionId FROM image_record_links WHERE version_id = ? ORDER BY picture', id));
}

/** Kept if any version of it is kept; otherwise what was said last. */
function settleDecision(r: ImageRecord): void {
  const byVersion = new Map<number | undefined, LogEntry>();
  for (const l of r.log) if (l.what === 'decision') byVersion.set(l.version, l);
  const said = [...byVersion.values()].sort((a, b) => a.when.localeCompare(b.when));
  const now = said.filter((l) => l.kept).at(-1) ?? said.at(-1);
  if (now) r.decision = { kept: now.kept ?? null, why: now.note ?? '' };
}

/** Writes down that a version was kept or turned away. Keeping one also makes its picture the finished one (04-final). */
export function recordDecision(app: AppContext, versionId: string, d: { kept: boolean; why: string; by: 'you' | 'app'; when?: string } & Filled): void {
  const when = d.when ?? new Date().toISOString();
  const versionNo = getVersion(app.db, versionId).version_no;
  const store = recordStore(app);
  for (const pic of picturesOfVersion(app, versionId).filter((p) => p.versionId === versionId)) {
    store.update(pic.recordId, (r, files) => {
      if (r.log.some((l) => l.what === 'decision' && l.version === versionNo && l.when === when && l.file === pic.file)) return;
      r.log.push({ when, what: 'decision', by: d.by, version: versionNo, kept: d.kept, note: d.why, file: pic.file, ...later(d) });
      settleDecision(r);
      if (!d.kept) return;
      const final = files.add('final', pic.picture, { path: store.fileOf(r.id, pic.file) });
      if (r.final_file === final) return;
      r.final_file = final;
      r.log.push({ when, what: 'final', by: d.by, version: versionNo, file: final, ...later(d) });
    });
  }
}

/** Writes down where a listing went live, for every picture in it. */
export function recordPublication(app: AppContext, listing: Pick<ListingRow, 'version_id' | 'marketplace' | 'attributes'>, p: { url: string | null; when?: string; confirmed: boolean } & Filled): void {
  const when = p.when ?? new Date().toISOString();
  const place = MARKETPLACE_LABELS[listing.marketplace as Marketplace] ?? listing.marketplace;
  const url = p.url ?? '';
  const label = typeof listing.attributes.aiDisclosure === 'string' ? listing.attributes.aiDisclosure : '';
  const store = recordStore(app);
  for (const id of new Set(picturesOfVersion(app, listing.version_id).map((x) => x.recordId))) {
    store.update(id, (r) => {
      if (r.log.some((l) => l.what === 'published' && l.place === place && l.url === url)) return;
      r.log.push({ when, what: 'published', by: p.confirmed ? 'app' : 'you', place, url, ai_label: label, note: p.confirmed ? 'The shop confirmed it.' : 'You told the app it was live.', ...later(p) });
      const all = r.log.filter((l) => l.what === 'published');
      // A date the owner typed in stays: they may have posted it before they told the app.
      if (!r.log.some((l) => l.what === 'first_published')) r.publication.first_published = localDay(all.map((l) => l.when).sort()[0]!);
      r.publication.where = [...new Set(all.map((l) => (l.url ? `${l.place}: ${l.url}` : l.place!)))].join('; ');
      r.publication.ai_label = label || r.publication.ai_label;
    });
  }
}

// ---- What only the owner can add, from the screen ----

export interface HumanStepInput { who: string; action: HumanAction; before_file: string; after_file: string; what_changed: string }

/** The only way a human step gets into a record. It is dated now: steps are written when they happen, not afterwards. */
export function addHumanStep(app: AppContext, id: string, input: HumanStepInput): ImageRecord {
  const who = input.who.trim();
  const what = input.what_changed.trim();
  if (!who) throw validation('Say who did it.');
  if (!HUMAN_ACTIONS.includes(input.action)) throw validation(`Pick one of: ${HUMAN_ACTIONS.join(', ')}.`);
  if (what.length < 3) throw validation('Say what changed.');
  const store = recordStore(app);
  return store.update(id, (r) => {
    const has = (f: string) => { if (!Object.hasOwn(r.file_hashes, f)) throw notFound('File', f); };
    if (!input.after_file) throw validation('Pick the file you ended up with (the after file).');
    has(input.after_file);
    if (input.before_file) has(input.before_file);
    else if (input.action !== 'drew') throw validation('Pick the file you started from (the before file). Only something drawn from nothing has none.');
    if (input.before_file && r.file_hashes[input.before_file] === r.file_hashes[input.after_file]) throw validation('The before and after files are the same picture. Pick the file from before your change and the one from after it.');
    const step: HumanStep = { when: new Date().toISOString(), who, action: input.action, before_file: input.before_file, after_file: input.after_file, what_changed: what };
    r.human_steps.push(step);
  });
}

/** Puts one of the owner's files in the record: a sketch, a working file, their own finished picture, or a signed paper. */
export function addRecordFile(app: AppContext, id: string, folder: Exclude<FileFolder, 'generated' | 'imported'>, name: string, source: FileSource, note = ''): { file: string; inProduct: boolean; record: ImageRecord } {
  if (source instanceof Uint8Array && !source.byteLength) throw validation('That file is empty.');
  let file = '';
  let inProduct = true;
  const record = recordStore(app).update(id, (r, files) => {
    const before = new Set(Object.keys(r.file_hashes));
    file = files.add(folder, name, source);
    const when = new Date().toISOString();
    if (!before.has(file)) r.log.push({ when, what: 'file_added', by: 'you', file, original_name: name, note });
    if (folder === 'final') {
      inProduct = r.used_in.some((u) => r.file_hashes[u.file] === r.file_hashes[file]);
      if (r.final_file !== file) {
        r.final_file = file;
        r.log.push({ when, what: 'final', by: 'you', file });
      }
    }
  });
  return { file, inProduct, record };
}

/** The boxes the owner fills in by hand. The old value stays in the log. */
export function setOwnFields(app: AppContext, id: string, f: { registration?: string; first_published?: string; ai_label?: string }): ImageRecord {
  const date = f.first_published?.trim();
  if (date && (!/^\d{4}-\d\d-\d\d$/.test(date) || Number.isNaN(Date.parse(date)))) throw validation('Write the date as year-month-day, for example 2026-12-30.');
  return recordStore(app).update(id, (r) => {
    const when = new Date().toISOString();
    for (const [k, words] of [['registration', 'Registration'], ['first_published', 'First published'], ['ai_label', 'AI label']] as const) {
      const v = f[k]?.trim();
      if (v === undefined || v === r.publication[k]) continue;
      r.log.push({ when, what: k, by: 'you', note: `${words}: "${v}" (was "${r.publication[k]}")` });
      r.publication[k] = v;
    }
  });
}

/** A mistake in a step isn't edited away: the correction is written next to it. `step` counts from 1. */
export function addCorrection(app: AppContext, id: string, step: number, note: string): ImageRecord {
  if (note.trim().length < 3) throw validation('Say what was wrong and what is right.');
  return recordStore(app).update(id, (r) => {
    if (!r.human_steps[step - 1]) throw validation(`There is no step ${step} in this record.`);
    r.log.push({ when: new Date().toISOString(), what: 'correction', by: 'you', step, note: note.trim() });
  });
}

/** Changes made in the pixel editor that no human step covers yet, ready to be filled in. */
export function suggestedSteps(r: ImageRecord): { action: HumanAction; before_file: string; after_file: string }[] {
  return r.log
    .filter((l) => (l.what === 'drawn_on_screen' || l.what === 'edited_on_screen') && l.file && !r.human_steps.some((h) => h.after_file === l.file))
    .map((l) => ({ action: l.what === 'drawn_on_screen' && !l.before_file ? 'drew' : 'redrew', before_file: l.before_file ?? '', after_file: l.file! }));
}
