import { existsSync, rmSync } from 'node:fs';
import type { AppContext } from '../../app/context.ts';
import { newId, slugify } from '../../core/ids.ts';
import { sha256 } from '../../core/hash.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { createProduct } from '../specification/service.ts';
import { productType } from '../producttypes/registry.ts';
import { updateVersion } from '../../db/repos.ts';
import { sniffImage } from '../references/images.ts';
import { MAX_MODEL_BYTES, formatOf, inspectModel, type ModelFormat, type ModelStats } from './inspect.ts';

/*
 * The 3D models shelf (owner, 2026-12-05, item 9: "3D means importing and packaging the owner's models, not
 * generating them"). A model is kept exactly as imported; the app reads it only to count what is inside, and a file it
 * cannot read is refused with the reason, so nothing unreadable is ever sold. A picture of the model made in the owner's
 * own 3D tool can be attached for the contact sheet: the app does not draw 3D.
 */

const LOOKS_LIKE_SECRET = /client_secret|credential|secret|token|password|\.pem$|\.key$|\.p12$|id_rsa/i;
export const MAX_PREVIEW_BYTES = 3 * 1024 * 1024;
export const MAX_MODELS_PER_PACK = 20;

export interface ModelRow {
  id: string;
  label: string;
  original_name: string;
  format: ModelFormat;
  rel_path: string;
  size_bytes: number;
  sha256: string;
  stats: ModelStats | null;
  preview_rel_path: string | null;
  preview_mime: string | null;
  notes: string;
  created_at: string;
}

interface RawRow extends Omit<ModelRow, 'stats'> { stats: string | null }
const parse = (r: RawRow): ModelRow => ({ ...r, stats: r.stats ? (JSON.parse(r.stats) as ModelStats) : null });

export type ModelImport = { status: 'imported'; item: ModelRow } | { status: 'duplicate'; item: ModelRow } | { status: 'rejected'; fileName: string; reason: string };

const labelOf = (fileName: string, label?: string) => (label?.trim() || fileName.replace(/\.[a-z0-9]+$/i, '').replace(/[_-]+/g, ' ').trim()).slice(0, 60) || 'Model';

export function getModel(app: AppContext, id: string): ModelRow {
  const r = app.db.get<RawRow>('SELECT * FROM model_files WHERE id = ?', id);
  if (!r) throw notFound('3D model', id);
  return parse(r);
}

export function listModels(app: AppContext): (ModelRow & { used_by: { id: string; title: string }[] })[] {
  return app.db.all<RawRow>('SELECT * FROM model_files ORDER BY created_at DESC').map((r) => ({ ...parse(r), used_by: productsUsingModel(app, r.id) }));
}

export function importModel(app: AppContext, input: { fileName: string; data: Buffer; label?: string; notes?: string; preview?: Buffer }, actor: AuditActor = 'user'): ModelImport {
  const fileName = input.fileName.slice(0, 200);
  if (LOOKS_LIKE_SECRET.test(fileName)) return { status: 'rejected', fileName, reason: 'This looks like a password or key file, not a 3D model. It was not imported.' };
  const format = formatOf(fileName);
  if (!format) return { status: 'rejected', fileName, reason: 'Not a .glb, .gltf, .obj or .fbx file.' };
  if (input.data.byteLength > MAX_MODEL_BYTES) return { status: 'rejected', fileName, reason: `Larger than ${MAX_MODEL_BYTES / 1048576} MB.` };
  const read = inspectModel(input.data, fileName);
  if (!read.ok) return { status: 'rejected', fileName, reason: read.error };
  let previewMime: string | null = null;
  if (input.preview) {
    const img = sniffImage(input.preview);
    if (!img) return { status: 'rejected', fileName, reason: 'The preview picture is not a PNG, JPEG, WebP or GIF image.' };
    if (input.preview.byteLength > MAX_PREVIEW_BYTES) return { status: 'rejected', fileName, reason: `The preview picture is larger than ${MAX_PREVIEW_BYTES / 1048576} MB. Export a smaller one.` };
    previewMime = img.mime;
  }
  const hash = sha256(input.data);
  const existing = app.db.get<RawRow>('SELECT * FROM model_files WHERE sha256 = ?', hash);
  if (existing) return { status: 'duplicate', item: parse(existing) };

  const id = newId('mdl');
  const label = labelOf(fileName, input.label);
  const stem = `references/models/${slugify(label) || 'model'}_${id.slice(-6)}`;
  const rel = `${stem}.${format}`;
  const previewRel = input.preview ? `${stem}-preview.${sniffImage(input.preview)!.ext}` : null;
  app.assets.writeRaw(rel, input.data);
  if (previewRel) app.assets.writeRaw(previewRel, input.preview!);
  const row: RawRow = {
    id, label, original_name: fileName, format, rel_path: rel, size_bytes: input.data.byteLength, sha256: hash, stats: JSON.stringify(read.stats),
    preview_rel_path: previewRel, preview_mime: previewMime, notes: (input.notes ?? '').trim().slice(0, 500), created_at: new Date().toISOString(),
  };
  try {
    app.db.insert('model_files', row as unknown as Record<string, unknown>);
  } catch (err) {
    rmSync(app.assets.resolve(rel), { force: true });
    if (previewRel) rmSync(app.assets.resolve(previewRel), { force: true });
    throw err;
  }
  audit(app.db, actor, 'model.imported', 'model', id, { fileName, format, bytes: row.size_bytes, triangles: read.stats.triangles });
  return { status: 'imported', item: parse(row) };
}

export function productsUsingModel(app: AppContext, id: string): { id: string; title: string }[] {
  return app.db.all<{ id: string; title: string }>(
    `SELECT DISTINCT p.id, p.title FROM product_specs s JOIN products p ON p.id = s.product_id WHERE s.product_type = 'model-pack' AND s.params LIKE ?`,
    `%"${id}"%`,
  );
}

export function updateModel(app: AppContext, id: string, patch: { label?: string; notes?: string }): ModelRow {
  const m = getModel(app, id);
  const label = patch.label === undefined ? m.label : labelOf(m.original_name, patch.label);
  const notes = patch.notes === undefined ? m.notes : patch.notes.trim().slice(0, 500);
  app.db.run('UPDATE model_files SET label = ?, notes = ? WHERE id = ?', label, notes, id);
  return getModel(app, id);
}

export function deleteModel(app: AppContext, id: string, actor: AuditActor = 'user'): void {
  const m = getModel(app, id);
  const users = productsUsingModel(app, id);
  if (users.length) throw conflict(`This model is used by ${users.map((u) => `"${u.title}"`).join(', ')}. Archive those products first.`);
  rmSync(app.assets.resolve(m.rel_path), { force: true });
  if (m.preview_rel_path) rmSync(app.assets.resolve(m.preview_rel_path), { force: true });
  app.db.run('DELETE FROM model_files WHERE id = ?', id);
  audit(app.db, actor, 'model.deleted', 'model', id, { label: m.label, format: m.format });
}

export interface LoadedModel { id: string; label: string; fileName: string; format: ModelFormat; data: Buffer; stats: ModelStats | null; notes: string; preview: { data: Buffer; mime: string } | null }

/** The file and what is known about it, for the factory (read when the pack is drawn). */
export async function loadModelFile(app: AppContext, id: string): Promise<LoadedModel> {
  const m = getModel(app, id);
  const abs = app.assets.resolve(m.rel_path);
  if (!existsSync(abs)) throw validation(`The file for "${m.label}" is missing from the Imports folder. Import it again.`);
  const preview = m.preview_rel_path && existsSync(app.assets.resolve(m.preview_rel_path)) ? { data: app.assets.readRaw(m.preview_rel_path), mime: m.preview_mime ?? 'image/png' } : null;
  return { id, label: m.label, fileName: `${slugify(m.label) || 'model'}.${m.format}`, format: m.format, data: app.assets.readRaw(m.rel_path), stats: m.stats, notes: m.notes, preview };
}

/** Makes a model pack from imported models, in the order given. */
export function createProductFromModels(app: AppContext, input: { modelIds: string[]; title?: string; cover?: boolean; designSystemId?: string }, actor: AuditActor = 'user') {
  const ids = [...new Set(input.modelIds)];
  if (!ids.length) throw validation('Pick at least one model.');
  if (ids.length > MAX_MODELS_PER_PACK) throw validation(`At most ${MAX_MODELS_PER_PACK} models per pack.`);
  const rows = ids.map((id) => getModel(app, id));
  const title = input.title?.trim() || (rows.length === 1 ? rows[0].label : `${rows.length} 3D Models Pack`);
  const made = createProduct(app, { productType: 'model-pack', title, params: { models: ids, cover: input.cover ?? true }, designSystemId: input.designSystemId }, actor);
  // Start the words from the names the models were imported with, so files and sheet use them straight away.
  const content = productType('model-pack').contentSchema.parse({ coverSubtitle: `${rows.length} 3D model${rows.length === 1 ? '' : 's'} for your games and renders`, models: rows.map((r) => ({ name: r.label, note: r.notes })) });
  updateVersion(app.db, made.version.id, { content, content_provenance: { generator: 'imported', models: ids } });
  return made;
}
