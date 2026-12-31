import { createReadStream, existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { madeByForVersions } from '../../engine/provenance/origin.ts';
import { basename, join } from 'node:path';
import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { createProduct, resolveParams } from '../../engine/specification/service.ts';
import { sampleProduct } from '../../engine/specification/sample.ts';
import { startPipeline } from '../../jobs/pipeline.ts';
import { createBatch, addToBatch } from '../../engine/approval/batches.ts';
import { editVersion } from '../../engine/approval/service.ts';
import { reworkForProduct } from '../../engine/approval/rework.ts';
import { variationForReview, type VariationRequest } from '../../engine/approval/workbench.ts';
import { submitWithReason } from '../../engine/approval/reasonQueue.ts';
import { createBundle, checkBundleMembers, suggestBundleCopy, relatedProducts, setProductStatus } from '../../engine/bundling/service.ts';
import { productTypes, describeType, productType, hasProductType } from '../../engine/producttypes/registry.ts';
import { suggestPicks } from '../../engine/arcade/makeHelp.ts';
import { DesignTokensSchema, AudienceProfileSchema, BUILTIN_DESIGN_SYSTEMS, PaperSchema, FONTS, FONT_IDS, FONT_PAIRINGS, type FontId } from '../../engine/templates/library.ts';
import { FontChoiceSchema } from '../../engine/templates/designSystems.ts';
import { renderProduct } from '../../engine/rendering/renderProduct.ts';
import { getProduct, getVersion, getSpec, listingsForVersion, nameOf } from '../../db/repos.ts';
import { json } from '../../db/sqlite.ts';
import { qaReport } from '../../engine/qa/service.ts';
import { retryJob } from '../../jobs/queue.ts';
import { seededRandom } from '../../core/hash.ts';
import { newId } from '../../core/ids.ts';
import { makeThumbnail } from '../../storage/thumbnail.ts';
import { validation, notFound, conflict } from '../../core/errors.ts';
import { SettingsSchema } from '../../config/settings.ts';
import { sha256 } from '../../core/hash.ts';
import { licenseTextFor } from '../../engine/packaging/service.ts';
import { previewEdit, previewLook } from '../../engine/specification/editPreview.ts';
import { aiRewriteWords, suggestLook } from '../../engine/specification/aiAssist.ts';

/** Saved with words the AI rewrote in Edit content, so the version says AI helped (provenance). */
const AiAssistSchema = z.object({ model: z.string().max(200), generationRunIds: z.array(z.string().max(60)).max(10), note: z.string().max(500) });
import { audit } from '../../logging/logger.ts';
import { PRESETS } from '../../engine/templates/presets.ts';
import { BRIEF_MAX, BRIEF_FIELD_MAX } from '../../engine/producttypes/types.ts';
import { withProfit } from '../../engine/listing/service.ts';
import { refreshList, makeNextEdition, setEvergreen, productLifecycle } from '../../engine/lifecycle/refresh.ts';
import { versionsNeedingRepackaging, licenseStatus, NEEDS_REPACKAGING } from '../../engine/packaging/licenseCheck.ts';
import { int, parse, LIST_MAX, type Q, type P } from './util.ts';

const CreateBody = z.object({
  productType: z.string(),
  title: z.string().max(120).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  paper: PaperSchema.partial().optional(),
  designSystemId: z.string().optional(),
  audienceId: z.string().nullable().optional(),
  themeId: z.string().nullable().optional(),
  templateId: z.string().optional(),
  marketplaces: z.array(z.string()).optional(),
  batchId: z.string().optional(),
  fonts: FontChoiceSchema.optional(),
  brief: z.string().max(BRIEF_MAX).optional(),
  briefFields: z.object({ customer: z.string().max(BRIEF_FIELD_MAX).optional(), problem: z.string().max(BRIEF_FIELD_MAX).optional(), differentiation: z.string().max(BRIEF_FIELD_MAX).optional() }).optional(),
  licenseTier: z.enum(['personal', 'classroom', 'commercial']).optional(),
  /** The seed shown in the New product sample, so the product gets the designs that were previewed. */
  seed: z.number().int().min(0).max(2 ** 31 - 1).optional(),
});

const SampleBody = z.object({
  productType: z.string(),
  title: z.string().max(120).optional(),
  params: z.record(z.string(), z.unknown()).optional(),
  paper: PaperSchema.partial().optional(),
  designSystemId: z.string().optional(),
  audienceId: z.string().nullable().optional(),
  themeId: z.string().nullable().optional(),
  seed: z.number().int().min(0).max(2 ** 31 - 1),
  /** Also draw the first two pages with Chrome (slower). */
  pages: z.boolean().optional(),
});

const previewCache = new Map<string, Buffer>();

export function registerProductRoutes(s: FastifyInstance, { app }: ServerDeps): void {
  s.get('/api/products', async (req) => {
    const q = req.query as Q;
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.type) { where.push('p.product_type = ?'); args.push(q.type); }
    if (q.status) { where.push('p.status = ?'); args.push(q.status); }
    if (q.versionStatus) { where.push('v.status = ?'); args.push(q.versionStatus); }
    if (q.category) { where.push('p.category_id = ?'); args.push(q.category); }
    if (q.tag) { where.push('EXISTS (SELECT 1 FROM product_tags t WHERE t.product_id = p.id AND t.tag = ?)'); args.push(q.tag); }
    if (q.q) { where.push('(p.title LIKE ? OR p.slug LIKE ?)'); args.push(`%${q.q}%`, `%${q.q}%`); }
    const sql = `FROM products p LEFT JOIN product_versions v ON v.id = p.current_version_id LEFT JOIN categories c ON c.id = p.category_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`;
    const select = `SELECT p.id, p.title, p.slug, p.product_type, p.status, p.updated_at, c.name AS category, v.id AS version_id, v.version_no, v.status AS version_status, v.stage, v.qa_status,
      (SELECT a.id FROM assets a WHERE a.version_id = v.id AND a.role = 'preview' ORDER BY a.page_index LIMIT 1) AS thumb,
      (SELECT count(*) FROM listings l WHERE l.product_id = p.id) AS listings,
      (SELECT count(*) FROM external_listings e JOIN listings l2 ON l2.id = e.listing_id WHERE l2.product_id = p.id) AS published
      ${sql} ORDER BY p.updated_at DESC`;
    const limit = int(q.limit, 50, 1, LIST_MAX);
    const offset = int(q.offset, 0, 0, 1_000_000);
    const label = (rows: Record<string, unknown>[]) => {
      const made = madeByForVersions(app.db, rows.map((r) => r.version_id).filter((x): x is string => typeof x === 'string'));
      return rows.map((r) => ({ ...r, made_by: (r.version_id && made.get(r.version_id as string)) || 'app' }));
    };
    // "Made by" is worked out from provenance, not stored, so that filter is applied here, after the label.
    if (q.madeBy && ['ai', 'app', 'human'].includes(q.madeBy)) {
      const all = label(app.db.all<Record<string, unknown>>(select, ...args)).filter((r) => r.made_by === q.madeBy);
      return { total: all.length, items: all.slice(offset, offset + limit) };
    }
    const total = app.db.value<number>(`SELECT count(*) ${sql}`, ...args) ?? 0;
    return { total, items: label(app.db.all<Record<string, unknown>>(`${select} LIMIT ? OFFSET ?`, ...args, limit, offset)) };
  });

  // The library's sections (owner, 2026-12-05: "sections per product type, including new types"): every product
  // type with how many products it has (by status) and how many of them are AI-, app- and human-made.
  s.get('/api/products/sections', async (req) => {
    const q = req.query as Q;
    const status = q.status ?? 'active';
    const rows = app.db.all<{ product_type: string; version_id: string | null }>(`SELECT p.product_type, p.current_version_id AS version_id FROM products p ${status ? 'WHERE p.status = ?' : ''}`, ...(status ? [status] : []));
    const made = madeByForVersions(app.db, rows.map((r) => r.version_id).filter((x): x is string => !!x));
    const counts = new Map<string, { type: string; total: number; ai: number; app: number; human: number }>();
    for (const r of rows) {
      const c = counts.get(r.product_type) ?? { type: r.product_type, total: 0, ai: 0, app: 0, human: 0 };
      c.total++;
      c[(r.version_id && made.get(r.version_id)) || 'app']++;
      counts.set(r.product_type, c);
    }
    return [...counts.values()].sort((a, b) => b.total - a.total);
  });

  // The library's gallery: the last few product types that had something approved, a few of the newest approved items of each.
  // Approved only: this is the work that cleared review and is ready to package and sell.
  s.get('/api/products/spread', async (req) => {
    const q = req.query as Q;
    const types = int(q.types, 5, 1, 20);
    const per = int(q.per, 4, 1, 20);
    const base = "FROM products p JOIN product_versions v ON v.id = p.current_version_id WHERE v.status = 'approved' AND p.status = 'active'";
    const lanes = app.db.all<{ product_type: string; last: string; total: number }>(`SELECT p.product_type, max(v.created_at) AS last, count(*) AS total ${base} GROUP BY p.product_type ORDER BY last DESC LIMIT ?`, types);
    return lanes.map((l) => ({
      type: l.product_type,
      total: l.total,
      items: app.db.all(`SELECT p.id, p.title, p.product_type, v.version_no, v.created_at, (SELECT name FROM categories c WHERE c.id = p.category_id) AS category,
          (SELECT a.id FROM assets a WHERE a.version_id = v.id AND a.role = 'preview' ORDER BY a.page_index LIMIT 1) AS thumb
        ${base} AND p.product_type = ? ORDER BY v.created_at DESC LIMIT ?`, l.product_type, per),
    }));
  });

  // "Try it first": draws a sample from the New product form's settings. Creates nothing (engine/specification/sample.ts).
  s.post('/api/products/sample', async (req) => {
    const { pages, ...b } = parse(SampleBody, req.body, 'sample');
    return sampleProduct(app, b, pages === true);
  });

  // New product form: ideas A to C for the Brief for the AI (owner, 2026-12-15). Suggestions only, nothing is saved.
  s.post('/api/products/picks', async (req) => {
    const b = parse(z.object({ productType: z.string().min(1).max(80), title: z.string().max(120).optional(), designSystemId: z.string().max(60).optional(), avoid: z.array(z.string().max(300)).max(12).optional() }), req.body ?? {}, 'picks');
    if (!hasProductType(b.productType)) throw validation('Pick a product type first.');
    const designName = b.designSystemId ? app.db.value<string>('SELECT name FROM design_systems WHERE id = ?', b.designSystemId) ?? null : null;
    return suggestPicks(app, { productTypeId: b.productType, taskTitle: '', taskDescription: '', workingTitle: b.title?.trim() || undefined, designName, avoid: b.avoid });
  });
  s.post('/api/products', async (req) => {
    const b = parse(CreateBody, req.body, 'product');
    const { product, version } = createProduct(app, b);
    const batchId = b.batchId ?? createBatch(app, `Manual — ${product.title}`.slice(0, 120), 'manual');
    addToBatch(app, batchId, version.id);
    startPipeline(app, version.id, { marketplaces: b.marketplaces });
    return { productId: product.id, versionId: version.id, batchId };
  });

  // License currency (owner, 2026-12-05): products whose packaged license no longer matches Settings → Selling → License text.
  const repackage = (versionId: string): string => {
    const v = getVersion(app.db, versionId);
    if (v.status === 'in_progress') throw conflict("It's still being made. Wait for it to finish, then repackage.");
    if (['superseded', 'rejected'].includes(v.status)) throw conflict(v.status === 'rejected' ? `You rejected version ${v.version_no}, so there is nothing to repackage.` : `Version ${v.version_no} has been replaced by a newer one. Repackage that one.`);
    const marketplaces = [...new Set(listingsForVersion(app.db, versionId).map((l) => l.marketplace))];
    startPipeline(app, versionId, { from: 'package', marketplaces });
    audit(app.db, 'user', 'version.repackaged', 'version', versionId, { reason: NEEDS_REPACKAGING });
    return versionId;
  };
  // The license a buyer gets, filled in (shop name, year), for the "Read it" pop-up (owner, 2026-12-05: license info as a popup).
  s.get('/api/license/text', async (req) => {
    const tier = String((req.query as Q).tier ?? 'personal');
    if (!['personal', 'classroom', 'commercial'].includes(tier)) throw validation('tier must be personal, classroom or commercial');
    const l = app.settings.get('licensing');
    const raw = tier === 'classroom' ? l.classroomLicenseText : tier === 'commercial' ? l.commercialLicenseText : l.licenseText;
    const draft = (SettingsSchema.parse({}).licensing as Record<string, string>)[tier === 'classroom' ? 'classroomLicenseText' : tier === 'commercial' ? 'commercialLicenseText' : 'licenseText'];
    return { tier, text: licenseTextFor(app, tier as 'personal' | 'classroom' | 'commercial').text, unreviewedDraft: tier !== 'personal' && raw === draft };
  });
  s.get('/api/license/needs-repackaging', async () => ({ label: NEEDS_REPACKAGING, items: versionsNeedingRepackaging(app) }));
  s.get('/api/versions/:id/license', async (req) => ({ label: NEEDS_REPACKAGING, ...licenseStatus(app, (req.params as P).id) }));
  s.post('/api/versions/:id/repackage', async (req) => ({ versionId: repackage((req.params as P).id) }));
  s.post('/api/license/repackage-all', async () => {
    const started: string[] = [];
    const skipped: { versionId: string; reason: string }[] = [];
    for (const item of versionsNeedingRepackaging(app)) {
      try {
        started.push(repackage(item.versionId));
      } catch (err) {
        skipped.push({ versionId: item.versionId, reason: (err as Error).message });
      }
    }
    return { started: started.length, skipped };
  });

  s.get('/api/products/:id', async (req) => {
    const product = getProduct(app.db, (req.params as P).id);
    const versions = app.db.all<Record<string, unknown>>('SELECT id, version_no, origin, status, stage, qa_status, change_note, revision_notes, error, created_at FROM product_versions WHERE product_id = ? ORDER BY version_no DESC', product.id);
    return {
      product: { ...product, category: nameOf(app.db, 'categories', product.category_id), audience: nameOf(app.db, 'audiences', product.audience_id), theme: nameOf(app.db, 'themes', product.theme_id), opportunity: product.opportunity_id ? app.db.get('SELECT id, title, status FROM opportunities WHERE id = ?', product.opportunity_id) : null },
      versions,
      lifecycle: productLifecycle(app, product.id),
      related: relatedProducts(app, product.id),
      batches: app.db.all('SELECT DISTINCT b.id, b.name, b.status FROM approval_items i JOIN approval_batches b ON b.id = i.batch_id WHERE i.product_id = ? ORDER BY b.created_at DESC', product.id),
      // What still waits on the Rework page for this product; the page shows Regenerate when there is any.
      rework: reworkForProduct(app, product.id),
      // What the AI can change on this kind of product, so the note boxes can say so (owner, 2026-12-08). Types
      // without AI-written words (mandalas, mazes, patterns, imports...) only get AI-written listing copy.
      ai: { writesWords: productType(product.product_type).aiContent, artwork: productType(product.product_type).artwork },
    };
  });

  s.patch('/api/products/:id/status', async (req) => {
    const { status } = parse(z.object({ status: z.enum(['active', 'archived', 'retired']) }), req.body);
    setProductStatus(app, (req.params as P).id, status);
    return { ok: true };
  });

  s.get('/api/products/:id/related', async (req) => relatedProducts(app, (req.params as P).id));

  s.post('/api/products/:id/variations', async (req) => {
    const b = parse(z.object({ content: z.unknown().optional(), title: z.string().max(120).optional(), designSystemId: z.string().optional(), audienceId: z.string().nullable().optional(), themeId: z.string().nullable().optional(), paper: PaperSchema.partial().optional(), params: z.record(z.string(), z.unknown()).optional(), marketplaces: z.array(z.string()).optional(), fonts: FontChoiceSchema.optional(), newSeed: z.boolean().optional(), licenseTier: z.enum(['personal', 'classroom', 'commercial']).optional(), note: z.string().max(2000).optional(), anyway: z.boolean().optional() }), req.body, 'variation');
    const productId = (req.params as P).id;
    const { note, anyway, ...rest } = b;
    const input: VariationRequest = { content: rest.content, title: rest.title, marketplaces: rest.marketplaces, fonts: rest.fonts, axes: { designSystemId: rest.designSystemId, audienceId: rest.audienceId, themeId: rest.themeId, paper: rest.paper, params: rest.params, newSeed: rest.newSeed, licenseTier: rest.licenseTier } };
    // The AI looks at a note first and may answer with a tip, like every other note box (owner, 2026-12-08).
    if (note && note.trim().length >= 3) {
      return (await submitWithReason(app, { action: 'variation', productId, notes: note.trim(), input }, { anyway })).result;
    }
    return variationForReview(app, productId, input);
  });

  // Yearly refresh: dated products whose dates are over or ending soon, and the button that makes the next edition.
  s.get('/api/lifecycle/refresh', async () => refreshList(app));
  s.post('/api/products/:id/next-edition', async (req) => makeNextEdition(app, (req.params as P).id));
  s.put('/api/products/:id/evergreen', async (req) => {
    const b = parse(z.object({ evergreen: z.boolean() }), req.body, 'evergreen');
    setEvergreen(app, (req.params as P).id, b.evergreen);
    return { ok: true };
  });

  s.post('/api/bundles/suggest-copy', async (req) => suggestBundleCopy(app, parse(z.object({ productIds: z.array(z.string()).min(2).max(20), theme: z.string().max(200).optional() }), req.body, 'bundle')));

  // Same checks as creating a pack, without creating it: lists what still blocks each picked product.
  s.post('/api/bundles/check', async (req) => {
    const b = parse(z.object({ productIds: z.array(z.string()).max(20) }), req.body, 'bundle');
    return { problems: checkBundleMembers(app, [...new Set(b.productIds)]).problems };
  });

  s.post('/api/bundles', async (req) => {
    const b = parse(z.object({ productIds: z.array(z.string()).min(2).max(20), title: z.string().max(120).optional(), pitch: z.string().max(1200).optional(), designSystemId: z.string().optional(), marketplaces: z.array(z.string()).optional() }), req.body, 'bundle');
    const r = createBundle(app, b);
    const batch = createBatch(app, `Bundle — ${getProduct(app.db, r.productId).title}`.slice(0, 120), 'manual');
    addToBatch(app, batch, r.versionId);
    return { ...r, batchId: batch };
  });

  s.get('/api/versions/:id', async (req) => {
    const version = getVersion(app.db, (req.params as P).id);
    const product = getProduct(app.db, version.product_id);
    const spec = getSpec(app.db, version.spec_id);
    const assets = app.assets.forVersion(version.id);
    return {
      version,
      product: { id: product.id, title: product.title, product_type: product.product_type, current_version_id: product.current_version_id },
      spec: { ...spec, designSystem: nameOf(app.db, 'design_systems', spec.design_system_id), audience: nameOf(app.db, 'audiences', spec.audience_id), theme: nameOf(app.db, 'themes', spec.theme_id) },
      assets: assets.map((a) => ({ id: a.id, kind: a.kind, role: a.role, name: basename(a.rel_path), mime: a.mime, bytes: a.size_bytes, pages: a.page_count, pageIndex: a.page_index, widthPx: a.width_px, heightPx: a.height_px, provenance: a.provenance })),
      qa: qaReport(app, version.id),
      listings: listingsForVersion(app.db, version.id).map((l) => withProfit(app, l)),
      generationRuns: app.db.all('SELECT id, purpose, provider, model, input_tokens, output_tokens, image_count, cost_usd, cost_basis, status, error, started_at FROM generation_runs WHERE version_id = ? ORDER BY started_at', version.id),
      jobs: app.db.all('SELECT id, type, status, attempts, max_attempts, last_error, error_class, created_at, finished_at FROM jobs WHERE version_id = ? ORDER BY created_at', version.id),
      contentSchemaHint: productType(product.product_type).id,
    };
  });

  // The visual editor's live preview: the first pages with the edited words, nothing saved (owner, 2026-12-05).
  s.post('/api/versions/:id/edit-preview', async (req) => {
    const b = parse(z.object({ content: z.unknown(), pages: z.number().int().min(1).max(6).optional() }), req.body, 'edit preview');
    return previewEdit(app, (req.params as P).id, b.content, b.pages);
  });
  // Change design or paper's live preview: this version's first page with the picked design and paper, nothing saved.
  s.get('/api/versions/:id/look-preview.png', async (req, reply) => {
    const id = (req.params as P).id;
    const q = parse(z.object({ ds: z.string().max(80).optional(), size: z.string().max(20).optional(), orientation: z.string().max(20).optional(), grayscale: z.enum(['0', '1']).optional() }), req.query, 'look preview');
    const paper = { ...(q.size && { size: q.size }), ...(q.orientation && { orientation: q.orientation }), ...(q.grayscale && { grayscale: q.grayscale === '1' }) };
    const dsStamp = q.ds ? app.db.value<string>('SELECT updated_at FROM design_systems WHERE id = ?', q.ds) ?? '' : '';
    const key = `look:${id}:${q.ds ?? ''}:${dsStamp}:${JSON.stringify(paper)}`;
    let png = previewCache.get(key);
    if (!png) {
      png = await previewLook(app, id, { designSystemId: q.ds, paper: paper as never });
      if (previewCache.size > 200) previewCache.clear();
      previewCache.set(key, png);
    }
    reply.header('Content-Type', 'image/png');
    return reply.send(png);
  });
  s.post('/api/versions/:id/edit', async (req) => {
    const b = parse(z.object({ content: z.unknown().optional(), params: z.record(z.string(), z.unknown()).optional(), paper: PaperSchema.partial().optional(), designSystemId: z.string().optional(), note: z.string().max(500).optional(), aiAssist: AiAssistSchema.optional() }), req.body, 'edit');
    return editVersion(app, (req.params as P).id, b);
  });

  // Edit content → "Ask the AI to rewrite" and Change design → "Describe the look" (owner, 2026-12-09). Both return a
  // suggestion only; the owner saves it, or changes it first, with the usual buttons.
  s.post('/api/versions/:id/ai-rewrite', async (req) => {
    const b = parse(z.object({ note: z.string().max(1500), content: z.unknown().optional() }), req.body, 'AI rewrite');
    const r = await aiRewriteWords(app, (req.params as P).id, b.note, b.content);
    return { content: r.content, aiAssist: { model: r.provenance.model, generationRunIds: r.provenance.generationRunIds, note: b.note.trim().slice(0, 500) } };
  });
  s.post('/api/versions/:id/suggest-look', async (req) => {
    const b = parse(z.object({ note: z.string().max(1500) }), req.body, 'look');
    return suggestLook(app, (req.params as P).id, b.note);
  });

  s.post('/api/versions/:id/retry', async (req) => {
    const v = getVersion(app.db, (req.params as P).id);
    if (!['failed', 'qa_failed'].includes(v.status)) throw conflict("This version didn't stop, so there's nothing to try again. To get a new version, press Send back in Review.");
    const failed = app.db.get<{ id: string }>("SELECT id FROM jobs WHERE version_id = ? AND status = 'failed' ORDER BY updated_at DESC LIMIT 1", v.id);
    if (!failed) throw conflict("No step broke on this version, so trying again would give the same result. Edit it or remake it from Fix.");
    app.db.update('product_versions', v.id, { status: 'in_progress', error: null, updated_at: new Date().toISOString() });
    return retryJob(app, failed.id);
  });

  s.get('/api/assets/:id/file', async (req, reply) => {
    const a = app.assets.get((req.params as P).id);
    if (!app.assets.exists(a)) throw notFound('File for asset', a.id);
    const name = basename(a.rel_path).replace(/[^A-Za-z0-9._-]/g, '_');
    const download = (req.query as Q).download === '1' || !/^(image\/(png|svg\+xml)|application\/pdf)$/.test(a.mime);
    reply.header('Content-Type', a.mime);
    reply.header('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${name}"`);
    // Every file, PDFs included, is locked down and can't be shown inside a frame. The preview tab draws a PDF's
    // pages itself (web/src/pdfView.tsx) from the fetched bytes, so it never needs Chrome's PDF viewer or a frame.
    reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
    reply.header('Cache-Control', 'private, max-age=60');
    return reply.send(createReadStream(app.assets.pathOf(a)));
  });

  // A small copy of a PNG preview for lists and galleries. Made once, kept in data/tmp/thumbs; the original is untouched.
  s.get('/api/assets/:id/thumb', async (req, reply) => {
    const a = app.assets.get((req.params as P).id);
    if (!app.assets.exists(a)) throw notFound('File for asset', a.id);
    const width = int((req.query as Q).w, 200, 48, 480);
    if (a.mime !== 'image/png') return reply.redirect(`/api/assets/${a.id}/file`);
    const dir = join(app.paths.tmpDir, 'thumbs');
    const file = join(dir, `${a.id.replace(/[^A-Za-z0-9_-]/g, '_')}-w${width}.png`);
    let body: Buffer | null = existsSync(file) ? readFileSync(file) : null;
    if (!body) {
      body = makeThumbnail(app.assets.read(a), width);
      if (!body) return reply.redirect(`/api/assets/${a.id}/file`);
      mkdirSync(dir, { recursive: true });
      writeFileSync(`${file}.part`, body);
      renameSync(`${file}.part`, file);
    }
    reply.header('Content-Type', 'image/png');
    reply.header('Content-Disposition', 'inline');
    reply.header('Content-Security-Policy', "default-src 'none'; sandbox");
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.send(body);
  });

  s.get('/api/presets', async () => PRESETS);
  s.get('/api/product-types', async () => productTypes().map(describeType));

  s.get('/api/fonts', async () => ({
    fonts: FONT_IDS.map((id) => ({ id, family: FONTS[id].family, fallback: FONTS[id].fallback, license: FONTS[id].license, category: FONTS[id].category, colorable: FONTS[id].colorable ?? false })),
    pairings: FONT_PAIRINGS,
  }));

  // Lets the UI show each font in its own face. Only bundled font ids are accepted, so no path is user-controlled.
  s.get('/api/fonts/:id/sample.woff2', async (req, reply) => {
    const id = (req.params as P).id;
    if (!(FONT_IDS as readonly string[]).includes(id)) throw notFound('Font', id);
    reply.header('Content-Type', 'font/woff2');
    reply.header('Cache-Control', 'private, max-age=86400');
    return reply.send(createReadStream(join(app.paths.fontsDir, id, 'files', `${id as FontId}-latin-400-normal.woff2`)));
  });

  s.get('/api/design-systems', async () => app.db.all<Record<string, unknown>>('SELECT * FROM design_systems ORDER BY is_builtin DESC, name').map((d) => ({ ...d, tokens: json(d.tokens, {}), inUse: app.db.value<number>('SELECT count(*) FROM product_specs WHERE design_system_id = ?', d.id) ?? 0 })));

  s.post('/api/design-systems', async (req) => {
    const b = parse(z.object({ name: z.string().trim().min(2).max(60), description: z.string().max(300).default(''), tokens: DesignTokensSchema.optional(), basedOn: z.string().optional() }), req.body, 'design system');
    const base = b.basedOn ? app.db.get<{ tokens: string }>('SELECT tokens FROM design_systems WHERE id = ?', b.basedOn) : undefined;
    const tokens = b.tokens ?? (base ? DesignTokensSchema.parse(JSON.parse(base.tokens)) : BUILTIN_DESIGN_SYSTEMS[0].tokens);
    if (app.db.get('SELECT 1 FROM design_systems WHERE name = ?', b.name)) throw conflict('A design system with that name exists');
    const id = newId('dsn');
    const now = new Date().toISOString();
    app.db.insert('design_systems', { id, name: b.name, description: b.description, tokens: JSON.stringify(tokens), is_builtin: 0, created_at: now, updated_at: now });
    audit(app.db, 'user', 'design_system.created', 'design_system', id, { name: b.name });
    return { id };
  });

  s.patch('/api/design-systems/:id', async (req) => {
    const id = (req.params as P).id;
    const d = app.db.get<{ is_builtin: number }>('SELECT is_builtin FROM design_systems WHERE id = ?', id);
    if (!d) throw notFound('Design system', id);
    if (d.is_builtin) throw conflict('Built-in design systems cannot be changed. Duplicate it first.');
    const b = parse(z.object({ name: z.string().trim().min(2).max(60).optional(), description: z.string().max(300).optional(), tokens: DesignTokensSchema.optional() }), req.body, 'design system');
    app.db.update('design_systems', id, { name: b.name, description: b.description, tokens: b.tokens ? JSON.stringify(b.tokens) : undefined, updated_at: new Date().toISOString() });
    audit(app.db, 'user', 'design_system.updated', 'design_system', id, {});
    return { ok: true };
  });

  s.delete('/api/design-systems/:id', async (req) => {
    const id = (req.params as P).id;
    const d = app.db.get<{ is_builtin: number }>('SELECT is_builtin FROM design_systems WHERE id = ?', id);
    if (!d) throw notFound('Design system', id);
    if (d.is_builtin) throw conflict('Built-in design systems cannot be deleted.');
    if (app.db.get('SELECT 1 FROM product_specs WHERE design_system_id = ? UNION SELECT 1 FROM templates WHERE default_design_system_id = ?', id, id)) throw conflict('This design system is used by products or templates.');
    app.db.run('DELETE FROM design_systems WHERE id = ?', id);
    return { ok: true };
  });

  // One sample page (a habit tracker) drawn with a design system's tokens: the design cards and the live studio preview.
  const drawSample = async (tokensIn: unknown): Promise<Buffer> => {
      const def = productType('habit-tracker');
      const tokens = DesignTokensSchema.parse(tokensIn);
      const base = { params: def.paramsSchema.parse({ year: new Date().getUTCFullYear(), months: 1 }), paper: { size: 'letter' as const, orientation: 'portrait' as const, grayscale: false }, tokens, audience: null, theme: null, shopName: app.settings.get('general').shopName, seed: 1, revisionNotes: '' };
      const ctx = { ...base, title: def.defaultTitle(base) };
      const out = await renderProduct(def, ctx, def.contentSchema.parse(def.deterministicContent(ctx, seededRandom(1))), [], app.renderer, { fontsDir: app.paths.fontsDir, previewPages: 1, previewDpi: 60 });
      return out.doc.previews[0];
  };

  s.get('/api/design-systems/:id/preview.png', async (req, reply) => {
    const id = (req.params as P).id;
    const d = app.db.get<{ tokens: string; updated_at: string }>('SELECT tokens, updated_at FROM design_systems WHERE id = ?', id);
    if (!d) throw notFound('Design system', id);
    const key = `${id}:${d.updated_at}`;
    let png = previewCache.get(key);
    if (!png) {
      png = await drawSample(JSON.parse(d.tokens));
      previewCache.set(key, png);
    }
    reply.header('Content-Type', 'image/png');
    return reply.send(png);
  });

  // The design studio's live sample (owner, 2026-12-05: "design systems interactive"): the same page, drawn from tokens
  // that are not saved yet. Nothing is stored. Invalid tokens get the usual 422 with the field that is wrong.
  s.post('/api/design-systems/preview', async (req, reply) => {
    const b = parse(z.object({ tokens: DesignTokensSchema }), req.body, 'design preview');
    const key = `live:${sha256(JSON.stringify(b.tokens))}`;
    let png = previewCache.get(key);
    if (!png) {
      png = await drawSample(b.tokens);
      if (previewCache.size > 200) previewCache.clear();
      previewCache.set(key, png);
    }
    reply.header('Content-Type', 'image/png');
    return reply.send(png);
  });

  s.get('/api/audiences', async () => app.db.all<Record<string, unknown>>('SELECT * FROM audiences ORDER BY is_builtin DESC, name').map((a) => ({ ...a, profile: json(a.profile, {}) })));
  s.post('/api/audiences', async (req) => {
    const b = parse(z.object({ name: z.string().trim().min(2).max(60), description: z.string().max(300).default(''), profile: AudienceProfileSchema }), req.body, 'audience');
    if (app.db.get('SELECT 1 FROM audiences WHERE name = ?', b.name)) throw conflict('An audience with that name exists');
    const id = newId('aud');
    app.db.insert('audiences', { id, name: b.name, description: b.description, profile: JSON.stringify(b.profile), is_builtin: 0, created_at: new Date().toISOString() });
    return { id };
  });
  s.get('/api/themes', async () => app.db.all<Record<string, unknown>>('SELECT * FROM themes ORDER BY is_builtin DESC, name').map((t) => ({ ...t, keywords: json(t.keywords, []), seasonal_months: json(t.seasonal_months, []) })));
  s.post('/api/themes', async (req) => {
    const b = parse(z.object({ name: z.string().trim().min(2).max(60), description: z.string().max(300).default(''), keywords: z.array(z.string().min(2).max(40)).max(12).default([]), seasonalMonths: z.array(z.number().int().min(1).max(12)).max(12).default([]) }), req.body, 'theme');
    if (app.db.get('SELECT 1 FROM themes WHERE name = ?', b.name)) throw conflict('A theme with that name exists');
    const id = newId('thm');
    app.db.insert('themes', { id, name: b.name, description: b.description, keywords: JSON.stringify(b.keywords), seasonal_months: JSON.stringify(b.seasonalMonths), is_builtin: 0, created_at: new Date().toISOString() });
    return { id };
  });
  s.get('/api/categories', async () => app.db.all('SELECT c.*, (SELECT count(*) FROM products p WHERE p.category_id = c.id) AS products FROM categories c ORDER BY name'));
  s.get('/api/templates', async () => app.db.all<Record<string, unknown>>('SELECT t.*, d.name AS design_system FROM templates t LEFT JOIN design_systems d ON d.id = t.default_design_system_id ORDER BY t.product_type, t.name').map((t) => ({ ...t, default_params: json(t.default_params, {}) })));
  s.patch('/api/templates/:id', async (req) => {
    const id = (req.params as P).id;
    const t = app.db.get<{ product_type: string; revision: number }>('SELECT product_type, revision FROM templates WHERE id = ?', id);
    if (!t) throw notFound('Template', id);
    const b = parse(z.object({ defaultParams: z.record(z.string(), z.unknown()).optional(), defaultDesignSystemId: z.string().optional(), description: z.string().max(300).optional() }), req.body, 'template');
    if (b.defaultDesignSystemId && !app.db.get('SELECT 1 FROM design_systems WHERE id = ?', b.defaultDesignSystemId)) throw validation('Unknown design system');
    const params = b.defaultParams && t.product_type !== 'bundle' ? resolveParams(t.product_type, productType(t.product_type).defaultParams(new Date()) as Record<string, unknown>, b.defaultParams) : undefined;
    app.db.update('templates', id, { default_params: params ? JSON.stringify(params) : undefined, default_design_system_id: b.defaultDesignSystemId, description: b.description, revision: t.revision + 1, updated_at: new Date().toISOString() });
    audit(app.db, 'user', 'template.updated', 'template', id, {});
    return { ok: true };
  });

  s.get('/api/versions/:id/content', async (req) => {
    const v = getVersion(app.db, (req.params as P).id);
    return { content: v.content, provenance: v.content_provenance };
  });
}
