import { z } from 'zod';
import type { AppContext } from '../../app/context.ts';
import { DEFAULT_PRICES, type ListingRules } from '../../config/settings.ts';
import { productType } from '../producttypes/registry.ts';
import { versionContext } from '../specification/service.ts';
import { getListing, listingsForVersion, updateVersion, type ListingRow } from '../../db/repos.ts';
import { textMode, structuredCall, type CallTrace, type Provenance } from '../generation/service.ts';
import { AI_SYSTEM_BASE, briefClause } from '../producttypes/types.ts';
import { hashObject } from '../../core/hash.ts';
import { newId } from '../../core/ids.ts';
import { validation, conflict } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import type { AssetRecord } from '../../storage/assetStore.ts';
import { TEXT_PROVIDER_IDS, IMAGE_PROVIDER_IDS } from '../generation/providers.ts';
import { estimateProfit, profitWarning } from './profit.ts';
import type { LicenseTier } from '../producttypes/types.ts';

import { MARKETPLACES, isMarketplace, type Marketplace } from '../../core/marketplaces.ts';
export { MARKETPLACES, isMarketplace, type Marketplace };

export function rulesFor(app: AppContext, m: Marketplace): ListingRules {
  return app.settings.get('marketplaces')[m].rules;
}

export interface ListingDraft {
  title: string;
  description: string;
  tags: string[];
  price_cents: number;
  image_asset_ids: string[];
  file_asset_ids: string[];
}

export function listingHashOf(l: ListingDraft & { currency: string; attributes: Record<string, unknown> }): string {
  return hashObject({ t: l.title, d: l.description, g: l.tags, p: l.price_cents, c: l.currency, a: l.attributes, i: l.image_asset_ids, f: l.file_asset_ids });
}

export function normalizeTags(tags: string[], rules: ListingRules): { tags: string[]; notes: string[] } {
  const notes: string[] = [];
  const out: string[] = [];
  for (const raw of tags) {
    const t = raw.toLowerCase().replace(/[^a-z0-9 &'-]/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t) continue;
    if (t.length > rules.tagMaxLen) {
      notes.push(`Dropped tag longer than ${rules.tagMaxLen} characters: "${t}"`);
      continue;
    }
    if (!out.includes(t)) out.push(t);
  }
  if (out.length > rules.tagsMax) notes.push(`Kept the first ${rules.tagsMax} of ${out.length} tags`);
  return { tags: out.slice(0, rules.tagsMax), notes };
}

export function fitTitle(parts: string[], max: number): string {
  let title = '';
  for (const p of parts) {
    const next = title ? `${title} | ${p}` : p;
    if (next.length > max) break;
    title = next;
  }
  if (!title) title = parts[0].slice(0, max).replace(/\s+\S*$/, '');
  return title;
}

export function validateListing(rules: ListingRules, l: ListingDraft, files: AssetRecord[], images: AssetRecord[]): { field: string; message: string }[] {
  const issues: { field: string; message: string }[] = [];
  if (l.title.length < rules.titleMin || l.title.length > rules.titleMax) issues.push({ field: 'title', message: `must be ${rules.titleMin}-${rules.titleMax} characters (now ${l.title.length})` });
  if (l.description.length < rules.descriptionMin || l.description.length > rules.descriptionMax) issues.push({ field: 'description', message: `must be ${rules.descriptionMin}-${rules.descriptionMax} characters (now ${l.description.length})` });
  if (l.tags.length < rules.tagsMin || l.tags.length > rules.tagsMax) issues.push({ field: 'tags', message: `needs ${rules.tagsMin}-${rules.tagsMax} tags (now ${l.tags.length})` });
  const longTags = l.tags.filter((t) => t.length > rules.tagMaxLen);
  if (longTags.length) issues.push({ field: 'tags', message: `tags longer than ${rules.tagMaxLen} characters: ${longTags.join(', ')}` });
  if (new Set(l.tags).size !== l.tags.length) issues.push({ field: 'tags', message: 'duplicate tags' });
  if (l.price_cents < rules.priceMinCents) issues.push({ field: 'price', message: `must be at least ${(rules.priceMinCents / 100).toFixed(2)}` });
  if (images.length < rules.imagesMin || images.length > rules.imagesMax) issues.push({ field: 'images', message: `needs ${rules.imagesMin}-${rules.imagesMax} images (now ${images.length})` });
  if (files.length < 1 || files.length > rules.filesMax) issues.push({ field: 'files', message: `needs 1-${rules.filesMax} files (now ${files.length})` });
  const big = files.filter((f) => f.size_bytes > rules.fileMaxBytes);
  if (big.length) issues.push({ field: 'files', message: `files over ${Math.round(rules.fileMaxBytes / 1048576)} MB: ${big.map((f) => f.rel_path.split('/').pop()).join(', ')}` });
  return issues;
}

function chooseFiles(assets: AssetRecord[], rules: ListingRules): AssetRecord[] {
  const deliverables = assets.filter((a) => a.role === 'deliverable');
  const zip = deliverables.find((a) => a.kind === 'package_zip');
  const pdf = deliverables.find((a) => a.kind === 'pdf');
  const primary = deliverables.filter((a) => !['package_zip', 'license', 'instructions'].includes(a.kind));
  if (primary.length === 1 && pdf && zip && rules.filesMax >= 2) return [pdf, zip];
  return zip ? [zip] : primary.slice(0, rules.filesMax);
}

/*
 * AI disclosure. Etsy's Creativity Standards (etsy.com/legal/creativity) say: "Sellers must disclose
 * within their listing description if an item is created with the use of AI." The policy does not say
 * whether AI-written text on a code-drawn page counts, so the owner picks the level in Settings →
 * Marketplaces → aiDisclosure. Only Etsy listings get the paragraph.
 */
export const AI_DISCLOSURE_HEADING = 'AI DISCLOSURE';

export interface AiUsage { text: boolean; images: boolean }
export type AiDisclosureLevel = 'art_only' | 'art_and_text';

const AI_GENERATORS = new Set<string>([...TEXT_PROVIDER_IDS, ...IMAGE_PROVIDER_IDS]);

/** True when a provenance record (or the one it was edited or copied from) came from an AI provider. */
export function provenanceUsedAi(p: unknown, depth = 0): boolean {
  if (!p || typeof p !== 'object' || depth > 10) return false;
  const r = p as Record<string, unknown>;
  if (typeof r.generator === 'string' && AI_GENERATORS.has(r.generator)) return true;
  // Pictures brought in through Imports carry the prompt they were made with when an AI tool made them.
  if (r.generator === 'imported' && typeof r.prompt === 'string' && r.prompt.trim()) return true;
  return provenanceUsedAi(r.previous, depth + 1);
}

/** What AI made in this item: the text printed on its pages, and/or its artwork (listing mockups and the listing copy are not the item). */
export function aiUsageOf(contentProvenance: unknown, assets: AssetRecord[]): AiUsage {
  return {
    text: provenanceUsedAi(contentProvenance),
    images: assets.some((a) => a.role !== 'listing_image' && provenanceUsedAi(a.provenance)),
  };
}

/** The disclosure paragraph for an Etsy listing, or null when the chosen level says none is needed. */
export function aiDisclosure(u: AiUsage, level: AiDisclosureLevel = 'art_only'): string | null {
  const parts: string[] = [];
  if (u.images) parts.push('create the artwork');
  if (u.text && level === 'art_and_text') parts.push('write the text on the pages');
  if (!parts.length) return null;
  const list = parts.length === 1 ? parts[0] : `${parts[0]} and ${parts[1]}`;
  return `${AI_DISCLOSURE_HEADING}\nThis item was made with the help of AI tools. AI was used to ${list}.`;
}

export function withAiDisclosure(description: string, disclosure: string | null): string {
  if (!disclosure || description.includes(disclosure)) return description;
  return `${description.trimEnd()}\n\n${disclosure}`;
}

const ListingCopy = z.object({
  title: z.string().min(5).max(255),
  description: z.string().min(50).max(8000),
  tags: z.array(z.string().min(2).max(60)).min(3).max(25),
});

/** The "please note" line about what the buyer may do, which depends on the product's license. */
export function licenseNote(tier: LicenseTier | undefined): string {
  if (tier === 'classroom') return '• Classroom use license: for the teacher who buys it and the students in their own classroom. See the license file included with your download.';
  if (tier === 'commercial') return '• Commercial use license: you may use it in your own business as the license file describes. See the license file included with your download.';
  return '• For personal use. See the license file included with your download.';
}

export function deterministicCopy(title: string, hints: ReturnType<ReturnType<typeof productType>['listingHints']>, rules: ListingRules, typeName: string, tier?: LicenseTier): z.infer<typeof ListingCopy> {
  const kw = hints.keywords.map((k) => k.replace(/\b\w/g, (m) => m.toUpperCase()));
  const description = [
    `${title} — printable ${typeName.toLowerCase()}, ready to download and use today.`, '',
    "WHAT'S INCLUDED", ...hints.included.map((i) => `• ${i}`), '',
    'FEATURES', ...hints.features.map((f) => `• ${f}`), '',
    'HOW IT WORKS', hints.usage, '',
    'PLEASE NOTE',
    '• This is a digital download. No physical item will be shipped.',
    '• Colors may look slightly different depending on your screen and printer.',
    licenseNote(tier),
  ].join('\n');
  return { title: fitTitle([title, ...kw.slice(0, 4)], rules.titleMax), description, tags: hints.keywords };
}

/** What the AI is asked for one marketplace's listing. Also used by the thinking comparison, so both ask the same thing. */
export function listingRequest(app: AppContext, m: Marketplace, def: ReturnType<typeof productType>, ctx: ReturnType<typeof versionContext>['ctx'], version: ReturnType<typeof versionContext>['version']) {
  const rules = rulesFor(app, m);
  const hints = def.listingHints(ctx, version.content);
  return {
    purpose: `listing:${m}`,
    schema: ListingCopy,
    system: `${AI_SYSTEM_BASE}\n- Describe the product honestly. Never claim it is a bestseller, popular, award-winning, or guaranteed to produce results.\n- State clearly that it is a digital download and no physical item ships.${ctx.licenseTier && ctx.licenseTier !== 'personal' ? `\n- Say plainly that it comes with a ${ctx.licenseTier} use license (the license file is included in the download). Do not describe what the license allows beyond that.` : ''}\n- Do not mention AI or how the item was made.`,
    prompt: `Write a ${m === 'generic' ? 'web shop' : m} listing for a digital product.
Product title: ${ctx.title}
Type: ${def.name}. Paper: ${ctx.paper.size} ${ctx.paper.orientation}.
Audience: ${ctx.audience?.name ?? 'general adults'}. Theme: ${ctx.theme?.name ?? 'none'}.
Features: ${hints.features.join('; ')}
Included files: ${hints.included.join('; ')}
How to use: ${hints.usage}
Candidate search keywords: ${hints.keywords.join(', ')}
Constraints: title at most ${rules.titleMax} characters and front-loaded with the most important search phrase; description ${rules.descriptionMin}-${Math.min(rules.descriptionMax, 3000)} characters with short sections (What's included, Features, How it works, Please note); exactly ${Math.min(rules.tagsMax, 13)} tags, each at most ${rules.tagMaxLen} characters, lowercase, no repeated words from the title where avoidable.${version.revision_notes ? `\nReviewer notes to apply: ${version.revision_notes}` : ''}${briefClause(ctx.brief)}`,
    maxTokens: 6000,
  };
}

/** Could the next text call land on a model with a price above zero? A model with no known price counts as free, as in the cost limit itself. */
async function mayCost(app: AppContext): Promise<boolean> {
  const prices = app.settings.get('generation').textPrices;
  const models = (await app.providers.text.candidateModels?.()) ?? [app.providers.text.model()];
  return models.some((m) => (prices[m]?.inputPerMTok ?? 0) > 0 || (prices[m]?.outputPerMTok ?? 0) > 0);
}

export async function prepareListings(app: AppContext, versionId: string, marketplaces: Marketplace[], trace: CallTrace = {}, actor: AuditActor = 'worker'): Promise<ListingRow[]> {
  const { version, product, ctx } = versionContext(app, versionId);
  const def = productType(product.product_type);
  if (!version.content) throw validation('This version has no words yet, so there is no listing to write. Wait for it to finish.');
  const hints = def.listingHints(ctx, version.content);
  const assets = app.assets.forVersion(versionId);
  const images = assets.filter((a) => a.role === 'listing_image').sort((a, b) => (a.page_index ?? 0) - (b.page_index ?? 0));
  const s = app.settings.all();
  // Settings saved before a type existed have no price for it; use the type's built-in default, not a flat 499.
  const price = s.marketplaces.defaultPriceCents[product.product_type] ?? DEFAULT_PRICES[product.product_type] ?? productType(product.product_type).defaultPriceCents ?? 499;
  const mode = await textMode(app);
  const out: ListingRow[] = [];
  const wanted = [...new Set(marketplaces)].filter((m) => s.marketplaces[m].enabled);
  const ask = (m: Marketplace) => structuredCall(app, { ...listingRequest(app, m, def, ctx, version), trace: { ...trace, versionId } })
    .then((r) => ({ ok: true as const, r }), (err: unknown) => ({ ok: false as const, err }));
  // Every marketplace's copy is written at the same time (owner, 2026-12-29): it used to be one after the other, so
  // two shops took twice as long. The rows below are still checked and saved one by one, in order, as before.
  // Except when a paid AI could answer inside a run with a cost limit: the limit is checked before each call against
  // what the calls before it cost, so those still go one at a time.
  const copies = new Map<Marketplace, ReturnType<typeof ask>>();
  if (mode.mode === 'ai') {
    const oneAtATime = !!trace.budget && (await mayCost(app));
    for (const m of wanted) {
      const answer = ask(m);
      copies.set(m, answer);
      if (oneAtATime && !(await answer).ok) break;
    }
    // Wait for all of them before saving anything, so a failure never leaves a call running behind a finished job.
    await Promise.all(copies.values());
  }
  let failed: { err: unknown } | null = null;
  for (const m of wanted) {
    const rules = rulesFor(app, m);
    let copy: z.infer<typeof ListingCopy>;
    let provenance: Provenance;
    if (mode.mode === 'ai') {
      // One shop failing doesn't throw away what was written for the others: those are saved, then the step fails.
      const answer = await copies.get(m);
      if (!answer) continue; // never asked: an earlier shop failed while going one at a time
      if (!answer.ok) { failed ??= { err: answer.err }; continue; }
      const r = answer.r;
      copy = r.data;
      provenance = r.provenance;
    } else {
      copy = deterministicCopy(ctx.title, hints, rules, def.name, ctx.licenseTier);
      provenance = { generator: 'deterministic', library: 'listing-template@1', note: mode.reason };
    }
    const notes: string[] = [];
    let title = copy.title.trim();
    if (title.length > rules.titleMax) {
      title = title.slice(0, rules.titleMax).replace(/\s+\S*$/, '').replace(/[|,\-\s]+$/, '');
      notes.push(`Title shortened to ${rules.titleMax} characters`);
    }
    const nt = normalizeTags(copy.tags, rules);
    notes.push(...nt.notes);
    const files = chooseFiles(assets, rules);
    const disclosure = m === 'etsy' ? aiDisclosure(aiUsageOf(version.content_provenance, assets), s.marketplaces.aiDisclosure) : null;
    const draft: ListingDraft = { title, description: withAiDisclosure(copy.description.trim(), disclosure), tags: nt.tags, price_cents: price, image_asset_ids: images.slice(0, rules.imagesMax).map((i) => i.id), file_asset_ids: files.map((f) => f.id) };
    const attributes = { listingType: 'digital download', whoMade: 'I did', whatIsIt: 'A finished product', category: def.category, paper: `${ctx.paper.size} ${ctx.paper.orientation}`, ...(disclosure && { aiDisclosure: disclosure }) };
    const issues = validateListing(rules, draft, files, images.slice(0, rules.imagesMax));
    const lowProfit = profitWarning(app, { marketplace: m, price_cents: price, currency: s.general.currency });
    if (lowProfit) notes.push(lowProfit);
    const hash = listingHashOf({ ...draft, currency: s.general.currency, attributes });
    const now = new Date().toISOString();
    const existing = app.db.get<{ id: string; listing_hash: string }>('SELECT id, listing_hash FROM listings WHERE version_id = ? AND marketplace = ?', versionId, m);
    const row = {
      ...draft,
      tags: JSON.stringify(draft.tags),
      image_asset_ids: JSON.stringify(draft.image_asset_ids),
      file_asset_ids: JSON.stringify(draft.file_asset_ids),
      attributes: JSON.stringify(attributes),
      currency: s.general.currency,
      listing_hash: hash,
      provenance: JSON.stringify(provenance),
      validation: JSON.stringify({ issues, notes }),
      status: issues.length ? 'invalid' : 'ready',
      updated_at: now,
    };
    if (existing) {
      app.db.update('listings', existing.id, row);
      if (existing.listing_hash !== hash) invalidateApprovals(app, existing.id, 'Listing regenerated', actor);
      out.push(getListing(app.db, existing.id));
    } else {
      const id = newId('lst');
      const account = app.db.value<string>('SELECT id FROM marketplace_accounts WHERE marketplace = ? LIMIT 1', m) ?? null;
      app.db.insert('listings', { id, product_id: product.id, version_id: versionId, marketplace: m, account_id: account, created_at: now, ...row });
      out.push(getListing(app.db, id));
    }
  }
  if (failed) throw failed.err;
  updateVersion(app.db, versionId, { stage: 'listing_prepared' });
  return out;
}

export function invalidateApprovals(app: AppContext, listingId: string, reason: string, actor: AuditActor): number {
  const now = new Date().toISOString();
  const n = app.db.run("UPDATE approval_decisions SET invalidated_at = ?, invalidated_reason = ? WHERE listing_id = ? AND decision = 'approved' AND invalidated_at IS NULL", now, reason, listingId).changes;
  if (n) audit(app.db, actor, 'approval.invalidated', 'listing', listingId, { reason, decisions: n });
  return n;
}

export const ListingPatch = z.object({
  title: z.string().min(1).max(300).optional(),
  description: z.string().min(1).max(60000).optional(),
  tags: z.array(z.string().min(1).max(80)).max(40).optional(),
  price_cents: z.number().int().min(0).max(10_000_000).optional(),
}).strict();

export function updateListing(app: AppContext, listingId: string, patchInput: unknown, actor: AuditActor = 'user'): ListingRow {
  const parsed = ListingPatch.safeParse(patchInput);
  if (!parsed.success) throw validation("Some of that can't be saved on a listing. Check the highlighted boxes.", parsed.error.issues);
  const l = getListing(app.db, listingId);
  if (l.status === 'needs_reconciliation') throw conflict("We don't know yet if this listing went up. Check the shop and tell the app what you see on Listings & posting, then edit it.");
  const rules = rulesFor(app, l.marketplace as Marketplace);
  const p = parsed.data;
  const notes: string[] = [];
  let tags = l.tags;
  if (p.tags) {
    const nt = normalizeTags(p.tags, rules);
    tags = nt.tags;
    notes.push(...nt.notes);
  }
  const draft: ListingDraft = { title: p.title?.trim() ?? l.title, description: p.description?.trim() ?? l.description, tags, price_cents: p.price_cents ?? l.price_cents, image_asset_ids: l.image_asset_ids, file_asset_ids: l.file_asset_ids };
  const files = l.file_asset_ids.map((id) => app.assets.get(id));
  const images = l.image_asset_ids.map((id) => app.assets.get(id));
  const issues = validateListing(rules, draft, files, images);
  const disclosure = typeof l.attributes.aiDisclosure === 'string' ? l.attributes.aiDisclosure : null;
  if (disclosure && !draft.description.includes(disclosure)) {
    const msg = 'AI disclosure missing: this item was made with AI, so the description must keep the AI DISCLOSURE paragraph.';
    if (l.marketplace === 'etsy') issues.push({ field: 'description', message: `${msg} Etsy requires it.` });
    else notes.push(msg);
  }
  const lowProfit = profitWarning(app, { marketplace: l.marketplace, price_cents: draft.price_cents, currency: l.currency });
  if (lowProfit) notes.push(lowProfit);
  const hash = listingHashOf({ ...draft, currency: l.currency, attributes: l.attributes });
  if (hash === l.listing_hash) return l;
  const published = l.status === 'published_manual' || l.status === 'published_verified';
  if (published) notes.push('Local changes are not yet on the marketplace: re-approve, then update the live listing.');
  app.db.update('listings', listingId, {
    title: draft.title, description: draft.description, tags: JSON.stringify(draft.tags), price_cents: draft.price_cents, listing_hash: hash,
    validation: JSON.stringify({ issues, notes }), status: published ? l.status : issues.length ? 'invalid' : 'ready',
    provenance: JSON.stringify({ ...l.provenance, editedBy: actor, editedAt: new Date().toISOString() }), updated_at: new Date().toISOString(),
  });
  invalidateApprovals(app, listingId, 'Listing edited after approval', actor);
  audit(app.db, actor, 'listing.edited', 'listing', listingId, { fields: Object.keys(p) });
  return getListing(app.db, listingId);
}

/** A listing with what it would earn after the marketplace's fees. */
export function withProfit<T extends { marketplace: string; price_cents: number; currency: string }>(app: AppContext, l: T): T & { profit: ReturnType<typeof estimateProfit> } {
  return { ...l, profit: estimateProfit(app, l) };
}

export { listingsForVersion };
