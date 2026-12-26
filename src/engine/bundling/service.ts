import type { AppContext } from '../../app/context.ts';
import { variationTitle, type VariationAxis } from '../../core/titles.ts';
import { createProduct, contentSignature } from '../specification/service.ts';
import { startPipeline } from '../../jobs/pipeline.ts';
import { getProduct, getVersion, getSpec, updateVersion } from '../../db/repos.ts';
import { newId } from '../../core/ids.ts';
import { validation, conflict } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { jaccard } from '../qa/service.ts';
import { productType } from '../producttypes/registry.ts';
import type { Paper } from '../templates/library.ts';
import { designSystemWithFonts, type FontChoice } from '../templates/designSystems.ts';
import { z } from 'zod';
import { structuredCall, textMode } from '../generation/service.ts';
import { AI_SYSTEM_BASE, type LicenseTier } from '../producttypes/types.ts';
import { ProviderError } from '../../core/errors.ts';
import { pagesWithoutLicense } from './pages.ts';
import { warningsCleared } from '../approval/warnings.ts';

/** One thing standing between a product and a bundle, with where to go to fix it. */
export interface BundleProblem {
  productId: string;
  title: string;
  /** Why it can't go in: not_approved and warnings are fixed in Batch review; qa on the product's own page; other can't be fixed here. */
  reason: 'not_approved' | 'warnings' | 'qa' | 'other';
  message: string;
  /** The Batch review item for the product's current version, when it is in a batch. */
  batchId: string | null;
  itemId: string | null;
}

/** Checks every product picked for a bundle and lists everything wrong, so the owner can fix them all, not one per try. */
export function checkBundleMembers(app: AppContext, productIds: string[]) {
  const problems: BundleProblem[] = [];
  const members: { productId: string; versionId: string; title: string; productType: string; pageCount: number; files: string[] }[] = [];
  for (const id of productIds) {
    const p = getProduct(app.db, id);
    const bad = (reason: BundleProblem['reason'], message: string, versionId?: string | null) => {
      const item = versionId ? app.db.get<{ id: string; batch_id: string }>('SELECT id, batch_id FROM approval_items WHERE version_id = ? ORDER BY added_at DESC LIMIT 1', versionId) : undefined;
      problems.push({ productId: p.id, title: p.title, reason, message, batchId: item?.batch_id ?? null, itemId: item?.id ?? null });
    };
    if (p.product_type === 'bundle') { bad('other', 'Bundles cannot contain other bundles'); continue; }
    if (!p.current_version_id) { bad('other', `"${p.title}" has no version`); continue; }
    const v = getVersion(app.db, p.current_version_id);
    if (!['passed', 'passed_with_warnings'].includes(v.qa_status)) { bad('qa', `"${p.title}" must pass QA before it can be bundled`, v.id); continue; }
    if (v.status !== 'approved') { bad('not_approved', `"${p.title}" must be approved in batch review before it can be bundled (any QA warnings have to be accepted first)`, v.id); continue; }
    if (!warningsCleared(app, v.id)) { bad('warnings', `"${p.title}" has QA warnings you haven't accepted yet. Tick "I accept these warnings" in batch review before bundling it.`, v.id); continue; }
    const files = app.assets.forVersion(v.id, 'deliverable').filter((a) => !['package_zip', 'license', 'instructions'].includes(a.kind));
    const pdf = files.find((a) => a.kind === 'pdf');
    members.push({ productId: p.id, versionId: v.id, title: p.title, productType: p.product_type, pageCount: pdf ? pagesWithoutLicense(pdf) : 0, files: files.map((f) => f.rel_path.split('/').pop()!) });
  }
  return { members, problems };
}

export function createBundle(app: AppContext, input: { productIds: string[]; title?: string; pitch?: string; designSystemId?: string; marketplaces?: string[] }, actor: AuditActor = 'user') {
  const ids = [...new Set(input.productIds)];
  if (ids.length < 2) throw validation('A bundle needs at least two products');
  const { members, problems } = checkBundleMembers(app, ids);
  // The message is the first problem's; the details carry all of them so the screen can link each one to where it is fixed.
  if (problems.length) throw validation(problems[0]!.message, { problems });
  const { product, version } = createProduct(app, { productType: 'bundle', title: input.title, params: { members, ...(input.pitch?.trim() && { pitch: input.pitch.trim().slice(0, 1200) }) }, designSystemId: input.designSystemId }, actor);
  app.db.tx(() => {
    members.forEach((m, i) => {
      app.db.insert('bundle_items', { bundle_product_id: product.id, member_product_id: m.productId, position: i });
      app.db.run('INSERT OR IGNORE INTO product_relationships (id, from_product_id, to_product_id, kind, details, created_at) VALUES (?, ?, ?, ?, ?, ?)', newId('rel'), product.id, m.productId, 'bundle_member', JSON.stringify({ versionId: m.versionId, position: i }), new Date().toISOString());
    });
  });
  startPipeline(app, version.id, { marketplaces: input.marketplaces });
  audit(app.db, actor, 'bundle.created', 'product', product.id, { members: ids });
  return { productId: product.id, versionId: version.id };
}

export interface VariationAxes {
  designSystemId?: string;
  audienceId?: string | null;
  themeId?: string | null;
  paper?: Partial<Paper>;
  params?: Record<string, unknown>;
  /** A fresh random seed (new mandala patterns, mazes, puzzle layouts). Every variation gets a new seed; this makes it count as the change. */
  newSeed?: boolean;
  /** A different license for the same product (a classroom or commercial edition). */
  licenseTier?: LicenseTier;
}

export function createVariation(app: AppContext, productId: string, input: { axes: VariationAxes; title?: string; marketplaces?: string[]; fonts?: FontChoice; /** Marks this as the next edition of a dated product (yearly refresh). */ edition?: boolean; /** Edited words (the visual editor's Save as a variation). */ content?: unknown; /** A note to the AI for the new product's words and listing (owner, 2026-12-08). Already checked by the caller. */ note?: string }, actor: AuditActor = 'user') {
  const src = getProduct(app.db, productId);
  if (src.product_type === 'bundle') throw validation('Create a new bundle instead of a bundle variation');
  const v = getVersion(app.db, src.current_version_id!);
  const spec = getSpec(app.db, v.spec_id);
  const ax = input.fonts ? { ...input.axes, designSystemId: designSystemWithFonts(app, input.axes.designSystemId ?? spec.design_system_id, input.fonts, actor) } : input.axes;
  const paper = { ...spec.paper, ...(ax.paper ?? {}) };
  const params = { ...spec.params, ...(ax.params ?? {}) };
  const changed: VariationAxis[] = [];
  if (ax.designSystemId && ax.designSystemId !== spec.design_system_id) changed.push('design');
  if (ax.audienceId !== undefined && ax.audienceId !== spec.audience_id) changed.push('audience');
  if (ax.themeId !== undefined && ax.themeId !== spec.theme_id) changed.push('theme');
  if (JSON.stringify(paper) !== JSON.stringify(spec.paper)) changed.push('paper');
  if (JSON.stringify(params) !== JSON.stringify(spec.params)) changed.push('parameters');
  if (ax.licenseTier && ax.licenseTier !== spec.license_tier) changed.push('license');
  if (ax.newSeed) changed.push('seed');
  // Edited words from the visual editor's "Save as a variation" (owner, 2026-12-05): a new product with those words.
  let words: unknown;
  if (input.content !== undefined) {
    const parsed = productType(src.product_type).contentSchema.safeParse(input.content);
    if (!parsed.success) throw validation('Some of the edited text is not allowed', parsed.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
    words = parsed.data;
    changed.push('words');
  }
  // A note to the AI makes the words different, so it counts as a change, but only on products whose words the AI
  // writes. On the others (mandalas, mazes, patterns, imports...) the AI only writes the listing, so a note alone
  // would make a copy with a new description.
  const note = (input.note ?? '').trim().slice(0, 2000);
  const def = productType(src.product_type);
  if (note.length >= 3 && def.aiContent && words === undefined) changed.push('AI note');
  if (!changed.length) {
    throw validation(note.length >= 3 && !def.aiContent
      ? 'On this kind of product the AI only writes the listing, not the pages, so a note alone is not a variation. Change the design, audience, theme, paper, settings or license as well.'
      : 'A variation must change at least one of: design, audience, theme, paper, parameters, license, seed or the words. A title change alone is not a variation.');
  }
  const { product, version } = createProduct(app, {
    productType: src.product_type, title: input.title, params, paper, designSystemId: ax.designSystemId ?? spec.design_system_id,
    audienceId: ax.audienceId !== undefined ? ax.audienceId : spec.audience_id, themeId: ax.themeId !== undefined ? ax.themeId : spec.theme_id, opportunityId: src.opportunity_id,
    // The brief and the license carry over, so a variation is written to the same instructions as the product it came from.
    brief: spec.brief, briefFields: spec.brief_fields, licenseTier: ax.licenseTier ?? spec.license_tier,
  }, actor);
  if (product.title === src.title) {
    app.db.update('products', product.id, { title: variationTitle(src.title, changed) });
  }
  if (words !== undefined) {
    const vSpec = getSpec(app.db, version.spec_id);
    updateVersion(app.db, version.id, { content: JSON.stringify(words), content_provenance: JSON.stringify({ generator: 'user_edit', basedOnVersion: v.id, previous: v.content_provenance }), content_signature: contentSignature(src.product_type, vSpec, words), stage: 'content_generated' });
  }
  // The note reaches the AI the same way a "Return for revision" note does: the content prompt and the listing prompt
  // both read revision_notes (revisionClause in producttypes/types.ts, and listing/service.ts).
  if (note.length >= 3) updateVersion(app.db, version.id, { revision_notes: note, change_note: 'Variation with a note to the AI' });
  app.db.insert('product_relationships', { id: newId('rel'), from_product_id: product.id, to_product_id: src.id, kind: 'variation_of', details: JSON.stringify({ axes: changed, sourceVersionId: v.id, ...(input.edition && { edition: true }), ...(note.length >= 3 && { note }) }), created_at: new Date().toISOString() });
  startPipeline(app, version.id, { marketplaces: input.marketplaces });
  audit(app.db, actor, 'product.variation_created', 'product', product.id, { from: src.id, axes: changed });
  return { productId: product.id, versionId: version.id, axes: changed };
}

export function relatedProducts(app: AppContext, productId: string) {
  const p = getProduct(app.db, productId);
  const relationships = app.db.all(`SELECT r.kind, r.details, r.from_product_id, r.to_product_id, p1.title AS from_title, p2.title AS to_title FROM product_relationships r
    JOIN products p1 ON p1.id = r.from_product_id JOIN products p2 ON p2.id = r.to_product_id WHERE r.from_product_id = ? OR r.to_product_id = ?`, productId, productId);
  const sameCategory = app.db.all<{ id: string; title: string; product_type: string }>("SELECT id, title, product_type FROM products WHERE category_id IS ? AND id <> ? AND status = 'active' ORDER BY updated_at DESC LIMIT 12", p.category_id, productId);
  const mine = p.current_version_id ? getVersion(app.db, p.current_version_id) : null;
  const def = productType(p.product_type);
  const words = (c: unknown) => new Set((def.qaText(c).join(' ').toLowerCase().match(/[a-z]+/g) ?? []).filter((w) => w.length > 3));
  const mergeCandidates: { id: string; title: string; similarity: number }[] = [];
  if (mine?.content) {
    const a = words(mine.content);
    for (const o of app.db.all<{ id: string; title: string; content: string | null }>("SELECT p.id, p.title, v.content FROM products p JOIN product_versions v ON v.id = p.current_version_id WHERE p.product_type = ? AND p.id <> ? AND p.status = 'active'", p.product_type, productId)) {
      if (!o.content) continue;
      const sim = jaccard(a, words(JSON.parse(o.content)));
      if (sim >= 0.6) mergeCandidates.push({ id: o.id, title: o.title, similarity: Math.round(sim * 100) / 100 });
    }
  }
  return { relationships, sameCategory, mergeCandidates: mergeCandidates.sort((x, y) => y.similarity - x.similarity).slice(0, 5) };
}

export function setProductStatus(app: AppContext, productId: string, status: 'active' | 'archived' | 'retired', actor: AuditActor = 'user'): void {
  const p = getProduct(app.db, productId);
  if (status !== 'active' && app.db.get("SELECT 1 FROM jobs WHERE product_id = ? AND status IN ('queued','running')", productId)) throw conflict('Wait for production to finish first.');
  app.db.update('products', productId, { status, updated_at: new Date().toISOString() });
  if (status === 'retired') app.db.run("UPDATE listings SET status = 'retired', updated_at = ? WHERE product_id = ? AND status NOT IN ('published_manual','published_verified')", new Date().toISOString(), productId);
  audit(app.db, actor, `product.${status}`, 'product', p.id, {});
}

const BundleCopy = z.object({
  titles: z.array(z.string().min(5).max(140)).min(2).max(5),
  pitch: z.string().min(20).max(1200),
});

/**
 * Suggests pack titles and a short description from the chosen products. A draft for the
 * operator to pick from and edit before creating the bundle; nothing is saved here.
 */
export async function suggestBundleCopy(app: AppContext, input: { productIds: string[]; theme?: string }): Promise<{ titles: string[]; pitch: string; model: string | undefined }> {
  const ids = [...new Set(input.productIds)];
  if (ids.length < 2) throw validation('Pick at least two products first');
  const mode = await textMode(app).catch(() => ({ mode: 'deterministic' as const }));
  if (mode.mode !== 'ai') throw new ProviderError(app.settings.get('generation').textProvider, 'unconfigured', 'Title and description suggestions need an AI provider key (Settings → AI).');
  const items = ids.map((id) => {
    const p = getProduct(app.db, id);
    const spec = p.current_version_id ? getSpec(app.db, getVersion(app.db, p.current_version_id).spec_id) : null;
    const theme = spec?.theme_id ? app.db.value<string>('SELECT name FROM themes WHERE id = ?', spec.theme_id) : null;
    const audience = spec?.audience_id ? app.db.value<string>('SELECT name FROM audiences WHERE id = ?', spec.audience_id) : null;
    return `- ${p.title} (${productType(p.product_type).name}${theme ? `, theme ${theme}` : ''}${audience ? `, for ${audience}` : ''})`;
  });
  const r = await structuredCall(app, {
    purpose: 'bundle:suggest-copy',
    schema: BundleCopy,
    system: `${AI_SYSTEM_BASE}
- You name and describe printable bundles for marketplace listings. Titles lead with what a buyer would search for. No prices, ratings or sales claims.`,
    prompt: `These printables are going into one bundle:
${items.join('\n')}
${input.theme ? `The seller's theme for the pack: ${input.theme}\n` : ''}Suggest 3 distinct titles (max 140 characters each) and one pitch: 2-4 sentences saying who it is for and what problem the set solves together.`,
    maxTokens: 1500,
    trace: {},
  });
  return { titles: r.data.titles, pitch: r.data.pitch, model: r.provenance.model };
}
