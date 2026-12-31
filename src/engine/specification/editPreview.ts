// The visual editor's live preview (owner, 2026-12-05: "overhaul the edit surface"; decided: a visual editor with a
// live preview, and two clear buttons: Save as new version, Save as a variation). Draws the first pages of a version
// with edited words, using the version's own design, paper and artwork. Nothing is saved.
import type { AppContext } from '../../app/context.ts';
import { productType } from '../producttypes/registry.ts';
import { versionContext, buildContextFromSpec } from './service.ts';
import { getProduct, getSpec, getVersion } from '../../db/repos.ts';
import { PaperSchema, type Paper } from '../templates/library.ts';
import { renderProduct } from '../rendering/renderProduct.ts';
import { loadArtwork } from '../../jobs/pipeline.ts';
import { validation, conflict } from '../../core/errors.ts';

export interface EditPreview {
  /** PNG pages as data URLs. */
  pages: string[];
  /** Pages in the whole document. */
  pageCount: number;
  /** Text that would be cut off or spill out of its space (the same thing QA's layout check fails on). */
  overflow: { page: number; text: string }[];
}

export async function previewEdit(app: AppContext, versionId: string, content: unknown, pages = 3): Promise<EditPreview> {
  const { product, ctx } = versionContext(app, versionId);
  const def = productType(product.product_type);
  const parsed = def.contentSchema.safeParse(content);
  if (!parsed.success) throw validation('Some of the edited text is not allowed', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  const out = await renderProduct(def, ctx, parsed.data, loadArtwork(app, versionId), app.renderer, { fontsDir: app.paths.fontsDir, previewPages: Math.max(1, Math.min(6, pages)), previewDpi: 80 });
  return {
    pages: out.doc.previews.map((png) => `data:image/png;base64,${png.toString('base64')}`),
    pageCount: out.doc.diagnostics.pageCount,
    overflow: out.doc.diagnostics.overflow.filter((o) => o.text).slice(0, 10).map((o) => ({ page: o.page + 1, text: o.text })),
  };
}

/**
 * Change design or paper's live preview (owner, 2026-12-26: "none of the items picked from the pull down menus update
 * the preview"). Draws this version's own first page with the design, paper size, orientation and ink-saver picked in
 * the window, using the words it already has, exactly as "Re-render as new version" would. Nothing is saved.
 */
export async function previewLook(app: AppContext, versionId: string, look: { designSystemId?: string; paper?: Partial<Paper> }): Promise<Buffer> {
  const version = getVersion(app.db, versionId);
  if (version.content === null || version.content === undefined) throw conflict('This version has no words yet, so there is nothing to preview. Wait for it to finish, or remake it from Fix.');
  const product = getProduct(app.db, version.product_id);
  const spec = getSpec(app.db, version.spec_id);
  const paper = PaperSchema.safeParse({ ...spec.paper, ...(look.paper ?? {}) });
  if (!paper.success) throw validation('Invalid paper settings', paper.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  const designSystemId = look.designSystemId || spec.design_system_id;
  if (!app.db.get('SELECT 1 FROM design_systems WHERE id = ?', designSystemId)) throw validation('Unknown design system');
  const def = productType(product.product_type);
  const ctx = buildContextFromSpec(app, { ...spec, paper: paper.data, design_system_id: designSystemId }, product.title, version.revision_notes);
  const content = def.contentSchema.parse(version.content);
  const out = await renderProduct(def, ctx, content, loadArtwork(app, versionId), app.renderer, { fontsDir: app.paths.fontsDir, previewPages: 1, previewDpi: 60 });
  return out.doc.previews[0];
}
