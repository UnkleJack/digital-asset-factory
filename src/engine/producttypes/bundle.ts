import { z } from 'zod';
import { buyerTitle } from '../../core/titles.ts';
import { html } from '../rendering/html.ts';
import { page, header, ornament } from '../rendering/components.ts';
import { AI_SYSTEM_BASE, audienceLine, revisionClause, type ProductTypeDefinition, type TypeContext } from './types.ts';
import { paperDimsMm } from '../templates/library.ts';
import { coverPage, stdFooter, baseHints } from './common.ts';

const Member = z.object({
  productId: z.string().min(3),
  versionId: z.string().min(3),
  title: z.string().min(2),
  productType: z.string().min(2),
  pageCount: z.number().int().min(0),
  files: z.array(z.string()).min(1),
});

// pitch: the operator's (or AI-suggested, then edited) one-paragraph description of the pack.
const BundleParams = z.object({ members: z.array(Member).min(2).max(20), pitch: z.string().max(1200).optional() });
type BundleP = z.infer<typeof BundleParams>;
const BundleContent = z.object({
  coverSubtitle: z.string().min(3).max(90),
  blurbs: z.array(z.string().min(5).max(140)).min(2).max(20),
});
type BundleC = z.infer<typeof BundleContent>;

type M = BundleP['members'][number];

/** The products split over as many "What's inside" pages as they need, evenly, so no text runs out of its box. */
function contentsPages(ctx: TypeContext<BundleP>): M[][] {
  const { w, h } = paperDimsMm(ctx.paper);
  const m = ctx.tokens.marginsMm;
  const mm = ctx.tokens.baseSizePt * 0.3528;
  // Room for one product: a title and a blurb that may each wrap, the files line, and the box around them.
  const charsPerLine = (w - m.left - m.right - 6) / (mm * 0.56);
  const lines = 1.5 * Math.ceil(120 / (charsPerLine / 1.25)) + 1.2 * Math.ceil(140 / charsPerLine) + 1.2 * Math.ceil(110 / charsPerLine);
  const perPage = Math.max(1, Math.floor((h - m.top - m.bottom - mm * 9) / (lines * mm + 12)));
  const all = ctx.params.members;
  const pages = Math.ceil(all.length / perPage);
  const out: M[][] = [];
  for (let i = 0, at = 0; i < pages; i++) {
    const take = Math.ceil((all.length - at) / (pages - i));
    out.push(all.slice(at, at + take));
    at += take;
  }
  return out;
}

const KINDS: [RegExp, string, string][] = [
  [/\.xlsx$/i, 'spreadsheet', 'spreadsheets'], [/\.csv$/i, 'CSV file', 'CSV files'],
  [/\.(svg|png|jpe?g|webp)$/i, 'picture file', 'picture files'], [/\.pdf$/i, '', ''], [/./, 'other file', 'other files'],
];
/** "1 spreadsheet, 12 picture files": what a product has besides its PDF. Counts, because the names can fill a page. */
function extraFiles(files: string[]): string {
  const counts = KINDS.map(() => 0);
  for (const f of files) counts[KINDS.findIndex(([re]) => re.test(f))]! += 1;
  return KINDS.flatMap(([, one, many], i) => (one && counts[i] ? [`${counts[i]} ${counts[i] === 1 ? one : many}`] : [])).join(', ');
}

const memberPages = (ctx: TypeContext<BundleP>) => ctx.params.members.reduce((a, m) => a + m.pageCount, 0);

export const bundleType: ProductTypeDefinition<BundleP, BundleC> = {
  id: 'bundle',
  name: 'Bundle',
  family: 'bundle',
  category: 'Bundles',
  description: 'A collection of QA-passed products in one PDF, with a cover and a contents page. Each product also comes in its own folder.',
  paramsSchema: BundleParams,
  contentSchema: BundleContent,
  defaultParams: () => ({ members: [] }) as unknown as BundleP,
  defaultTitle: (ctx) => `${ctx.params.members.length}-in-1 Printable Bundle`,
  aiContent: true,
  artwork: 'none',
  contentPrompt: (ctx) => ({
    system: AI_SYSTEM_BASE,
    user: `Write copy for a bundle titled "${ctx.title}". Audience: ${audienceLine(ctx)}.
It contains, in order: ${ctx.params.members.map((m) => `"${buyerTitle(m.title)}" (${m.pageCount} pages)`).join('; ')}.${ctx.params.pitch ? `\nThe seller describes it as: ${ctx.params.pitch}` : ''}
Return coverSubtitle and blurbs: exactly ${ctx.params.members.length} one-sentence descriptions, one per item in the same order, saying what each is useful for.${revisionClause(ctx)}`,
  }),
  deterministicContent: (ctx) => ({
    coverSubtitle: `${ctx.params.members.length} printables in one download`,
    blurbs: ctx.params.members.map((m) => `${buyerTitle(m.title)}: ${m.pageCount} printable page${m.pageCount === 1 ? '' : 's'}${m.files.length > 1 ? ` plus ${m.files.length - 1} extra file${m.files.length > 2 ? 's' : ''}` : ''}.`),
  }),
  render(ctx, content) {
    const total = memberPages(ctx);
    const guide = contentsPages(ctx);
    // The products' own pages are added after these when the bundle is made (bundling/pages.ts).
    let next = 1 + guide.length + 1;
    let no = 0;
    const row = (m: M) => {
      const i = no++;
      const from = next;
      next += m.pageCount;
      const where = m.pageCount === 0 ? '' : m.pageCount === 1 ? `Page ${from}` : `Pages ${from} to ${next - 1}`;
      const extra = extraFiles(m.files);
      return html`<div class="box" style="flex:none"><div class="h3">${i + 1}. ${buyerTitle(m.title)}</div><div class="small">${content.blurbs[i] ?? ''}</div><div class="small">${[where, extra && `also in the download: ${extra}`].filter(Boolean).join(' · ')}</div></div>`;
    };
    return {
      pages: [
        coverPage(ctx, ctx.title, content.coverSubtitle, html`<div class="pill">${total} pages in total</div>`),
        ...guide.map((group) => page(html`${header("What's inside", `${ctx.params.members.length} products`, ornament(ctx.tokens))}<div class="col fill">${group.map(row)}</div>${stdFooter(ctx, ctx.title)}`)),
      ],
    };
  },
  expectedPageCount: (ctx) => 1 + contentsPages(ctx).length + memberPages(ctx),
  consistencyChecks: (ctx, c) => [{ code: 'content_count', severity: 'hard', passed: c.blurbs.length === ctx.params.members.length, message: `${c.blurbs.length} descriptions for ${ctx.params.members.length} items` }],
  qaText: (c) => [c.coverSubtitle, ...c.blurbs],
  listingHints: (ctx) => baseHints(ctx, ['printable bundle', 'planner bundle', 'value bundle'],
    [...(ctx.params.pitch ? [ctx.params.pitch] : []), `${ctx.params.members.length} products in one download`, ...ctx.params.members.slice(0, 5).map((m) => buyerTitle(m.title))], [`1 PDF with all ${memberPages(ctx)} pages`, 'Each product in its own folder too'], 'Unzip the download. Print the whole bundle from the main PDF, or one product at a time from its own folder, at 100% scale. Spreadsheet files open in Excel, Numbers or Google Sheets.'),
};
