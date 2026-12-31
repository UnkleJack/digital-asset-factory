import { PDFArray, PDFDict, PDFDocument, PDFHexString, PDFName, PDFString, type PDFObject } from 'pdf-lib';
import type { AppContext } from '../../app/context.ts';
import type { AssetRecord } from '../../storage/assetStore.ts';
import { licensePageMark } from '../packaging/licensePage.ts';
import { permanent } from '../../core/errors.ts';

/**
 * A bundle's PDF holds every page of every product in it (owner, 2026-12-26): its own cover and "What's inside"
 * first, then each product in order. Each product's license page is left out, because packaging puts the bundle's
 * own license at the end.
 */
export interface BundleMember { productId: string; versionId: string; title: string; pageCount: number }

function memberPdf(app: AppContext, versionId: string): AssetRecord | undefined {
  return app.assets.forVersion(versionId, 'deliverable').find((a) => a.kind === 'pdf');
}

/** Pages of a packaged PDF without the license section at its end. */
export function pagesWithoutLicense(pdf: AssetRecord): number {
  const mark = licensePageMark(pdf);
  const all = pdf.page_count ?? 0;
  return mark && all === mark.basePages + mark.pages ? mark.basePages : all;
}

/** The bundle's settings with each product's page count read from its PDF as it is now. */
export function withMemberPageCounts(app: AppContext, params: Record<string, unknown>): Record<string, unknown> {
  const members = params.members as BundleMember[] | undefined;
  if (!members?.length) return params;
  return { ...params, members: members.map((m) => { const pdf = memberPdf(app, m.versionId); return pdf ? { ...m, pageCount: pagesWithoutLicense(pdf) } : m; }) };
}

const DEST = PDFName.of('Dest');

/**
 * Takes the page-to-page links (clickable planner tabs) off a PDF's first `count` pages and returns where each one
 * went. Copying a page would otherwise drag along a hidden second copy of every page it links to, and the links
 * would open those instead of the real pages.
 */
function detachLinks(doc: PDFDocument, count: number): { page: number; annot: number; target: number; view: PDFObject[] }[] {
  const pages = doc.getPages();
  const named = doc.catalog.lookup(PDFName.of('Dests'));
  const out: { page: number; annot: number; target: number; view: PDFObject[] }[] = [];
  pages.slice(0, count).forEach((page, pi) => {
    const annots = page.node.Annots();
    if (!annots) return;
    for (let i = 0; i < annots.size(); i++) {
      const a = annots.lookup(i);
      if (!(a instanceof PDFDict)) continue;
      a.delete(PDFName.of('P'));
      let dest = a.lookup(DEST);
      a.delete(DEST);
      if (named instanceof PDFDict && (dest instanceof PDFName || dest instanceof PDFString || dest instanceof PDFHexString)) dest = named.lookup(PDFName.of(dest.decodeText()));
      if (dest instanceof PDFDict) dest = dest.lookup(PDFName.of('D'));
      if (!(dest instanceof PDFArray) || !dest.size()) continue;
      const target = pages.findIndex((p) => p.ref === (dest as PDFArray).get(0));
      if (target >= 0 && target < count) out.push({ page: pi, annot: i, target, view: dest.asArray().slice(1) });
    }
  });
  return out;
}

export interface MergedBundle {
  pdf: Buffer;
  pageCount: number;
  /** Where each product starts in the finished PDF (0-based) and how many pages it has. */
  sections: { versionId: string; start: number; pages: number }[];
}

/** Adds every member's pages after the bundle's own pages. */
export async function addMemberPages(app: AppContext, own: Buffer, members: BundleMember[]): Promise<MergedBundle> {
  const doc = await PDFDocument.load(own, { updateMetadata: false });
  const sections: MergedBundle['sections'] = [];
  for (const m of members) {
    const asset = memberPdf(app, m.versionId);
    if (!asset || !app.assets.exists(asset)) throw permanent('bundle_member_missing', `The PDF of "${m.title}" is missing, so its pages can't go in the bundle. Make that product again, then make the bundle again.`);
    const src = await PDFDocument.load(app.assets.read(asset), { updateMetadata: false });
    const count = Math.min(pagesWithoutLicense(asset), src.getPageCount());
    const links = detachLinks(src, count);
    const start = doc.getPageCount();
    const copied = await doc.copyPages(src, Array.from({ length: count }, (_, i) => i));
    for (const p of copied) doc.addPage(p);
    for (const l of links) {
      const annot = copied[l.page]!.node.Annots()!.lookup(l.annot, PDFDict);
      // The view is a zoom name and a few numbers, which need no copying between files.
      annot.set(DEST, doc.context.obj([copied[l.target]!.ref, ...l.view]));
    }
    sections.push({ versionId: m.versionId, start, pages: count });
  }
  return { pdf: Buffer.from(await doc.save()), pageCount: doc.getPageCount(), sections };
}

/** Most page pictures a bundle keeps, its own cover and contents pages included. Every product gets at least one. */
const MAX_PREVIEWS = 24;

/** Page pictures of the products, taken from the ones they already have, with the page each one is in the bundle. */
export function memberPreviews(app: AppContext, sections: MergedBundle['sections'], ownPreviews: number): { page: number; png: Buffer; from: string }[] {
  const each = Math.max(1, Math.floor((MAX_PREVIEWS - ownPreviews) / Math.max(1, sections.length)));
  return sections.flatMap((s) => app.assets.forVersion(s.versionId, 'preview')
    .filter((a) => (a.page_index ?? 0) < s.pages && app.assets.exists(a))
    .sort((a, b) => (a.page_index ?? 0) - (b.page_index ?? 0))
    .slice(0, each)
    .map((a) => ({ page: s.start + (a.page_index ?? 0), png: app.assets.read(a), from: s.versionId })));
}
