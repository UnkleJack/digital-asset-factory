// The visual editor's live preview (owner, 2026-12-05: "overhaul the edit surface"; decided: a visual editor with a
// live preview, and two clear buttons: Save as new version, Save as a variation). Draws the first pages of a version
// with edited words, using the version's own design, paper and artwork. Nothing is saved.
import type { AppContext } from '../../app/context.ts';
import { productType } from '../producttypes/registry.ts';
import { versionContext } from './service.ts';
import { renderProduct } from '../rendering/renderProduct.ts';
import { loadArtwork } from '../../jobs/pipeline.ts';
import { validation } from '../../core/errors.ts';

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
