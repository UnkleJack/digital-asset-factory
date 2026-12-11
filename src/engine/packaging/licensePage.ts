import { PDFDocument } from 'pdf-lib';
import type { AppContext } from '../../app/context.ts';
import type { AssetRecord } from '../../storage/assetStore.ts';
import type { TypeContext } from '../producttypes/types.ts';
import { html } from '../rendering/html.ts';
import { fontFaces, fontStack, documentHtml, requiredFamilies } from '../rendering/theme.ts';
import { paperDimsMm } from '../templates/library.ts';
import { sha256 } from '../../core/hash.ts';

/**
 * The license and how-to-use page at the end of every PDF (owner, 2026-12-05). A buyer who keeps only the PDF
 * still has the license. It is added when the product is packaged, after the deliverable checks, and it is
 * replaced (never stacked) when the product is packaged again.
 */
export interface LicensePageMark {
  /** sha256 of the license text printed on the page. */
  licenseSha: string;
  /** How many pages the license section added (it may run to two pages for a long license). */
  pages: number;
  /** Page count of the PDF before the license section was added. */
  basePages: number;
}

export function licensePageMark(pdf: AssetRecord): LicensePageMark | null {
  const m = (pdf.provenance as { licensePage?: LicensePageMark }).licensePage;
  return m && typeof m.licenseSha === 'string' && typeof m.pages === 'number' && typeof m.basePages === 'number' ? m : null;
}

function licenseHtml(ctx: TypeContext<unknown>, fontsDir: string, title: string, licenseText: string, usage: string): string {
  const t = ctx.tokens;
  const { w, h } = paperDimsMm(ctx.paper);
  const ink = ctx.paper.grayscale ? '#000' : t.palette.ink;
  const head = ctx.paper.grayscale ? '#000' : t.palette.primary;
  const css = `${fontFaces(fontsDir, [t.fonts.heading, t.fonts.body])}
@page{size:${w}mm ${h}mm;margin:16mm 16mm 18mm}
*{box-sizing:border-box}
body{margin:0;font-family:${fontStack(t.fonts.body)};color:${ink};font-size:10.5pt;line-height:1.45}
h1{font-family:${fontStack(t.fonts.heading)};color:${head};font-size:20pt;margin:0 0 4mm}
h2{font-family:${fontStack(t.fonts.heading)};color:${head};font-size:13pt;margin:7mm 0 2mm}
.sub{margin:0 0 6mm;font-size:9.5pt;opacity:.8}
.text{white-space:pre-wrap;margin:0}
.foot{margin-top:8mm;font-size:9pt;opacity:.8}`;
  const body = html`<section>
    <h1>License &amp; how to use</h1>
    <p class="sub">${title}, from ${ctx.shopName}. This page is part of your download, so the terms stay with the file.</p>
    <h2>How to use</h2>
    <p class="text">${usage}</p>
    <h2>License</h2>
    <p class="text">${licenseText}</p>
    <p class="foot">The same terms are in LICENSE.txt, and HOW-TO-USE.txt has printing tips, in the ZIP download.</p>
  </section>`;
  return documentHtml(css, [body.value], `${title}: license`);
}

/** Adds (or replaces) the license section at the end of the version's PDF and returns the rewritten asset. */
export async function appendLicensePage(app: AppContext, ctx: TypeContext<unknown>, pdf: AssetRecord, title: string, licenseText: string, usage: string): Promise<AssetRecord> {
  const prior = licensePageMark(pdf);
  // Already carries this exact license page: leave the file byte-for-byte alone, so repackaging an unchanged
  // product never changes its fingerprint (and never cancels its approval).
  if (prior && prior.licenseSha === sha256(licenseText) && pdf.page_count === prior.basePages + prior.pages) return pdf;
  // updateMetadata: false keeps pdf-lib from stamping a new modification date, so the same input gives the same bytes.
  const original = await PDFDocument.load(app.assets.read(pdf), { updateMetadata: false });
  // Packaged before: take the old license section off first, so a second packaging never stacks two.
  if (prior && original.getPageCount() === prior.basePages + prior.pages) {
    for (let i = 0; i < prior.pages; i++) original.removePage(original.getPageCount() - 1);
  }
  const basePages = original.getPageCount();
  const { w, h } = paperDimsMm(ctx.paper);
  const rendered = await app.renderer.renderDocument({ html: licenseHtml(ctx, app.paths.fontsDir, title, licenseText, usage), widthMm: w, heightMm: h, previewPages: 0, previewDpi: 96, requiredFamilies: requiredFamilies(ctx.tokens) });
  const extra = await PDFDocument.load(rendered.pdf);
  const copied = await original.copyPages(extra, extra.getPageIndices());
  for (const p of copied) original.addPage(p);
  const out = await original.save();
  const mark: LicensePageMark = { licenseSha: sha256(licenseText), pages: copied.length, basePages };
  return app.assets.write(pdf.rel_path, out, {
    productId: pdf.product_id ?? undefined,
    versionId: pdf.version_id ?? undefined,
    kind: pdf.kind,
    role: pdf.role,
    mime: pdf.mime,
    pageCount: original.getPageCount(),
    widthPt: pdf.width_pt ?? undefined,
    heightPt: pdf.height_pt ?? undefined,
    provenance: { ...pdf.provenance, licensePage: mark },
  });
}
