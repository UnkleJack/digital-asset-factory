import { z } from 'zod';
import { html, type SafeHtml } from '../rendering/html.ts';
import { page, header, lines, checklist, table, ornament } from '../rendering/components.ts';
import type { ProductTypeDefinition } from './types.ts';
import { coverPage, stdFooter, baseHints, PRINT_USAGE } from './common.ts';

/*
 * Product types the owner builds in the app (owner, 2026-12-05, item 9: "custom product types"; decided: a "New
 * product type" builder). A type is a recipe of sections, each a page block with its own heading and how many pages.
 * Every product keeps its own copy of the recipe in its content, so changing a type later never redraws products
 * already made from it, and each product's headings and items can be edited like any other words.
 */

export const BLOCKS = ['lined', 'checklist', 'table', 'prompts', 'dot-grid', 'graph'] as const;
export type Block = (typeof BLOCKS)[number];

export const BLOCK_INFO: Record<Block, { label: string; items: string; itemsMax: number }> = {
  lined: { label: 'Lined page', items: '', itemsMax: 0 },
  checklist: { label: 'Checklist', items: 'Items to tick (one per line; blank boxes fill the rest of the page)', itemsMax: 24 },
  table: { label: 'Table', items: 'Column headings (one per line, 1 to 6)', itemsMax: 6 },
  prompts: { label: 'Journal prompts', items: 'Prompts (one per line; up to 3 a page, each with lines to write on)', itemsMax: 30 },
  'dot-grid': { label: 'Dot grid', items: '', itemsMax: 0 },
  graph: { label: 'Square grid', items: '', itemsMax: 0 },
};

export const RecipeSection = z.object({
  block: z.enum(BLOCKS),
  heading: z.string().trim().min(2).max(60),
  pages: z.number().int().min(1).max(30),
  items: z.array(z.string().trim().min(1).max(80)).max(30).default([]),
}).superRefine((s, c) => {
  const max = BLOCK_INFO[s.block].itemsMax;
  if (s.items.length > max) c.addIssue({ code: 'custom', path: ['items'], message: max ? `A ${BLOCK_INFO[s.block].label.toLowerCase()} takes at most ${max}` : `A ${BLOCK_INFO[s.block].label.toLowerCase()} has no items` });
  if (s.block === 'table' && s.items.length < 1) c.addIssue({ code: 'custom', path: ['items'], message: 'A table needs at least one column heading' });
});
export type RecipeSectionT = z.infer<typeof RecipeSection>;

export const RecipeContent = z.object({
  coverSubtitle: z.string().trim().min(3).max(90),
  sections: z.array(RecipeSection).min(1).max(12),
});
export type RecipeContentT = z.infer<typeof RecipeContent>;

const RecipeParams = z.object({
  cover: z.boolean().default(true),
  /** How many times the whole set of sections repeats (for example 12 for a year of monthly sets). */
  copies: z.number().int().min(1).max(12).default(1),
});
type RecipeP = z.infer<typeof RecipeParams>;

export interface CustomTypeRow { id: string; name: string; category: string; description: string; keywords: string[]; recipe: RecipeContentT }

const pagesPerCopy = (c: RecipeContentT) => c.sections.reduce((n, s) => n + s.pages, 0);
const PROMPTS_PER_PAGE = 3;

function sectionPage(ctx: Parameters<ProductTypeDefinition['render']>[0], s: RecipeSectionT, k: number, footerRight: string): SafeHtml {
  const top = header(s.heading, s.pages > 1 ? `Page ${k + 1} of ${s.pages}` : undefined, ornament(ctx.tokens));
  let body: SafeHtml;
  switch (s.block) {
    case 'lined':
      body = html`<div class="col fill">${lines(0)}</div>`;
      break;
    case 'checklist':
      body = html`<div class="col fill" style="min-height:0">${checklist(s.items.map((t) => ({ text: t })), Math.max(0, 20 - s.items.length))}</div>`;
      break;
    case 'table': {
      const w = 100 / s.items.length;
      body = html`<div class="col fill" style="min-height:0">${table(s.items.map((label) => ({ label, widthPct: w })), [], 18, 9)}</div>`;
      break;
    }
    case 'prompts': {
      const ps = s.items.length ? s.items.slice((k * PROMPTS_PER_PAGE) % s.items.length, ((k * PROMPTS_PER_PAGE) % s.items.length) + PROMPTS_PER_PAGE) : [];
      body = ps.length
        ? html`<div class="col fill" style="gap:3mm">${ps.map((p) => html`<div class="col fill" style="gap:1mm;min-height:0"><div class="h3">${p}</div>${lines(0)}</div>`)}</div>`
        : html`<div class="col fill">${lines(0)}</div>`;
      break;
    }
    case 'dot-grid':
      body = html`<div class="fill" style="border:0.3mm solid var(--line);border-radius:2mm;background-image:radial-gradient(circle, var(--muted) 0.35mm, transparent 0.4mm);background-size:5mm 5mm;background-position:2.5mm 2.5mm"></div>`;
      break;
    case 'graph':
      body = html`<div class="fill" style="border:0.3mm solid var(--line);background-image:linear-gradient(var(--line) 0.2mm, transparent 0.2mm),linear-gradient(90deg, var(--line) 0.2mm, transparent 0.2mm);background-size:5mm 5mm"></div>`;
      break;
  }
  return page(html`${top}${body}${stdFooter(ctx, footerRight)}`);
}

/** A product type made from a saved recipe. Its id starts with "custom-". */
export function recipeType(row: CustomTypeRow): ProductTypeDefinition<RecipeP, RecipeContentT> {
  return {
    id: row.id,
    name: row.name,
    family: 'printable',
    category: row.category,
    description: row.description || `Your own product type: ${row.recipe.sections.map((s) => s.heading).join(', ')}.`,
    paramsSchema: RecipeParams,
    contentSchema: RecipeContent,
    defaultParams: () => RecipeParams.parse({}),
    defaultTitle: () => row.name,
    aiContent: false,
    artwork: 'none',
    variationAxes: ['design', 'paper'],
    deterministicContent: () => structuredClone(row.recipe),
    render(ctx, content) {
      const pages: SafeHtml[] = [];
      if (ctx.params.cover) pages.push(coverPage(ctx, ctx.title, content.coverSubtitle));
      for (let copy = 0; copy < ctx.params.copies; copy++) {
        for (const s of content.sections) for (let k = 0; k < s.pages; k++) pages.push(sectionPage(ctx, s, k, ctx.params.copies > 1 ? `Set ${copy + 1} of ${ctx.params.copies}` : ''));
      }
      return { pages };
    },
    expectedPageCount: (ctx, c) => (ctx.params.cover ? 1 : 0) + ctx.params.copies * pagesPerCopy(c),
    qaText: (c) => [c.coverSubtitle, ...c.sections.flatMap((s) => [s.heading, ...s.items])],
    listingHints: (ctx, c) => baseHints(ctx, [...row.keywords, `${row.name.toLowerCase()}`, 'printable planner', 'instant download'].slice(0, 10),
      [`${(ctx.params.cover ? 1 : 0) + ctx.params.copies * pagesPerCopy(c)} printable pages`, ...c.sections.slice(0, 4).map((s) => `${s.heading} (${BLOCK_INFO[s.block].label.toLowerCase()}${s.pages > 1 ? `, ${s.pages} pages` : ''})`)],
      ['1 PDF'], PRINT_USAGE),
  };
}
