import { z } from 'zod';
import { estimateProfit } from '../../engine/listing/profit.ts';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { getListing, mapListing } from '../../db/repos.ts';
import { updateListing, prepareListings, isMarketplace, withProfit } from '../../engine/listing/service.ts';
import { directPublishIsOn, prepareExport, publishListing, recordManualPublication, reconcileListing, publicationStatus, activeApproval } from '../../engine/publishing/service.ts';
import { adapters } from '../../engine/publishing/adapters.ts';
import { MARKETPLACES } from '../../core/marketplaces.ts';
import { publishingLocked } from '../../engine/publishing/lock.ts';
import { pinQueue, markPinPosted, unmarkPinPosted, type PinFilter } from '../../engine/publishing/pins.ts';
import { adapterForApp, gumroadClientFor, syncGumroadSales, refreshGumroadListings } from '../../engine/publishing/gumroad.ts';
import { liveItems, addPost, editPost, deletePost, setDown, findGumroadProducts, addGumroadProducts } from '../../engine/publishing/live.ts';
import { runReleaseQa } from '../../engine/qa/service.ts';
import { rerunReleaseChecks } from '../../engine/listing/recheck.ts';
import { enqueue } from '../../jobs/queue.ts';
import { validation, errorMessage } from '../../core/errors.ts';
import { int, parse, type Q, type P, LIST_MAX, totalHeader } from './util.ts';

export function registerPublishingRoutes(s: FastifyInstance, { app }: ServerDeps): void {
  // The master Publishing lock, for the banner at the top of every selling page.
  s.get('/api/publishing-lock', async () => ({ locked: publishingLocked(app) }));

  s.get('/api/marketplaces', async () => {
    const m = app.settings.get('marketplaces');
    return adapters().map((x) => adapterForApp(app, x.id)).map((a) => {
      // An adapter with no settings of its own (not in the marketplace list yet) shows as switched off, with no rules.
      const cfg = isMarketplace(a.id) ? m[a.id] : null;
      return { id: a.id, name: a.displayName, verification: a.verification, capabilities: a.capabilities, notes: a.notes, enabled: cfg?.enabled ?? false, directPublishOn: directPublishIsOn(a), rules: cfg?.rules ?? null };
    });
  });

  // Checks the saved Gumroad token with one read-only call; creates nothing.
  s.post('/api/integrations/gumroad/test', async () => {
    try {
      const u = await gumroadClientFor(app).user();
      return { ok: true, account: u.name ?? u.email ?? 'connected' };
    } catch (err) {
      return { ok: false, error: errorMessage(err) };
    }
  });
  s.post('/api/integrations/gumroad/sync-sales', async () => syncGumroadSales(app, { sinceDays: 90 }));
  s.post('/api/integrations/gumroad/refresh', async () => refreshGumroadListings(app));

  // "What would I keep?" for any price (owner, 2026-12-05: "fees and profit clarity"): the same calculation as the
  // line on each listing, from the fee numbers in Settings. USD only, like the listing line.
  s.get('/api/fees/estimate', async (req) => {
    const cents = int((req.query as Q).price, 500, 0, 10_000_000);
    return MARKETPLACES.map((marketplace) => ({ marketplace, ...estimateProfit(app, { marketplace, price_cents: cents, currency: 'USD' }) }));
  });
  s.get('/api/listings', async (req, reply) => {
    const q = req.query as Q;
    const where: string[] = [];
    const args: unknown[] = [];
    if (q.marketplace) { where.push('l.marketplace = ?'); args.push(q.marketplace); }
    if (q.status) { where.push('l.status = ?'); args.push(q.status); }
    if (q.current === '1') where.push('p.current_version_id = l.version_id');
    totalHeader(reply, app.db.value<number>(`SELECT count(*) FROM listings l JOIN products p ON p.id = l.product_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''}`, ...args));
    const rows = app.db.all<Record<string, unknown>>(`SELECT l.*, p.title AS product_title, v.version_no, v.status AS version_status, (p.current_version_id = l.version_id) AS is_current,
        (SELECT e.external_url FROM external_listings e WHERE e.listing_id = l.id LIMIT 1) AS external_url,
        (SELECT e.verification FROM external_listings e WHERE e.listing_id = l.id LIMIT 1) AS verification
      FROM listings l JOIN products p ON p.id = l.product_id JOIN product_versions v ON v.id = l.version_id ${where.length ? 'WHERE ' + where.join(' AND ') : ''} ORDER BY l.updated_at DESC LIMIT ?`, ...args, int(q.limit, 200, 1, LIST_MAX));
    return rows.map((r) => {
      const l = mapListing(r);
      return { ...withProfit(app, l), product_title: r.product_title, version_no: r.version_no, version_status: r.version_status, is_current: !!r.is_current, external_url: r.external_url, verification: r.verification, approved: !!activeApproval(app, l) };
    });
  });
  // Re-check every "invalid" listing against the current rules, drawing missing shop images from the product's pages
  // first. No AI. Runs as a job because redrawing images takes a few seconds per product.
  s.post('/api/listings/recheck', async () => enqueue(app, 'recheck_listings', { dedupeKey: 'recheck_listings', maxAttempts: 1 }));
  s.get('/api/listings/:id', async (req) => {
    const st = publicationStatus(app, (req.params as P).id);
    return { ...st, listing: withProfit(app, st.listing) };
  });
  s.patch('/api/listings/:id', async (req) => {
    const l = updateListing(app, (req.params as P).id, req.body);
    // Fixing the listing is how a product stopped by a listing check gets off the Fix page, so let it through once it passes.
    await rerunReleaseChecks(app, l.version_id);
    return l;
  });
  s.post('/api/versions/:id/listings', async (req) => {
    const b = parse(z.object({ marketplaces: z.array(z.string()).min(1) }), req.body, 'listing request');
    const bad = b.marketplaces.filter((m) => !isMarketplace(m));
    if (bad.length) throw validation(`Unknown marketplaces: ${bad.join(', ')}`);
    const id = (req.params as P).id;
    const out = await prepareListings(app, id, b.marketplaces.filter(isMarketplace), {}, 'user');
    await runReleaseQa(app, id);
    return out;
  });

  s.get('/api/publishing', async (req, reply) => {
    const where = "WHERE p.current_version_id = l.version_id OR l.status IN ('published_manual','published_verified','needs_reconciliation')";
    totalHeader(reply, app.db.value<number>(`SELECT count(*) FROM listings l JOIN products p ON p.id = l.product_id ${where}`));
    const rows = app.db.all<Record<string, unknown>>(`SELECT l.* FROM listings l JOIN products p ON p.id = l.product_id ${where} ORDER BY l.updated_at DESC LIMIT ?`, int((req.query as Q).limit, 300, 1, LIST_MAX));
    return rows.map((r) => {
      const l = mapListing(r);
      const st = publicationStatus(app, l.id);
      return { listing: { ...l, product_title: app.db.value('SELECT title FROM products WHERE id = ?', l.product_id) }, adapter: st.adapter, approval: st.approval, external: st.external, lastAttempt: st.attempts[0] ?? null, exportAssetId: app.db.value('SELECT id FROM assets WHERE version_id = ? AND kind = ? AND rel_path LIKE ? ORDER BY created_at DESC LIMIT 1', l.version_id, 'export_zip', `exports/${l.marketplace}/%`) ?? null };
    });
  });
  s.post('/api/listings/:id/export', async (req) => prepareExport(app, (req.params as P).id));
  s.post('/api/listings/:id/publish', async (req) => publishListing(app, (req.params as P).id));
  s.post('/api/listings/:id/record', async (req) => {
    const b = parse(z.object({ externalUrl: z.string().min(8).max(2000), externalId: z.string().max(300).optional() }), req.body, 'publication record');
    return recordManualPublication(app, (req.params as P).id, b);
  });
  s.post('/api/listings/:id/reconcile', async (req) => {
    const b = parse(z.object({ outcome: z.enum(['published', 'not_published']), externalUrl: z.string().max(2000).optional(), externalId: z.string().max(300).optional() }), req.body, 'reconciliation');
    return reconcileListing(app, (req.params as P).id, b);
  });
  // Pin queue (owner, 2026-12-08: option A). Records only; nothing here contacts Pinterest, so the Publishing lock
  // does not apply.
  s.get('/api/pins', async (req) => {
    const show = (req.query as Q).show;
    return pinQueue(app, (show === 'posted' || show === 'all' ? show : 'waiting') as PinFilter);
  });
  s.post('/api/versions/:id/pins/:no/posted', async (req) => {
    const b = parse(z.object({ listingId: z.string().min(1), board: z.string().max(200).optional(), pinUrl: z.string().max(500).optional() }), req.body, 'pin');
    const p = req.params as P;
    return markPinPosted(app, p.id, int(p.no, 0, 1, 50), b);
  });
  s.delete('/api/versions/:id/pins/:no/posted', async (req) => {
    const p = req.params as P;
    unmarkPinPosted(app, p.id, int(p.no, 0, 1, 50));
    return { ok: true };
  });
  // The Live tab. Only the three /gumroad routes contact Gumroad (read only), and the Publishing lock stops them.
  const PostBody = z.object({ platform: z.string().min(1).max(60), url: z.string().min(8).max(2000), title: z.string().min(1).max(300), priceCents: z.number().int().min(0).max(100_000_000).nullish(), productId: z.string().max(60).nullish(), postedOn: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).nullish() });
  s.get('/api/live', async () => liveItems(app));
  s.post('/api/live/posts', async (req) => ({ id: addPost(app, parse(PostBody, req.body, 'post')) }));
  s.patch('/api/live/posts/:id', async (req) => {
    editPost(app, (req.params as P).id, parse(PostBody, req.body, 'post'));
    return { ok: true };
  });
  s.delete('/api/live/posts/:id', async (req) => {
    deletePost(app, (req.params as P).id);
    return { ok: true };
  });
  s.post('/api/live/down', async (req) => {
    const b = parse(z.object({ kind: z.enum(['listing', 'post']), id: z.string().min(1), down: z.boolean() }), req.body, 'post');
    setDown(app, b.kind, b.id, b.down);
    return { ok: true };
  });
  s.post('/api/live/gumroad/check', async (req) => refreshGumroadListings(app, parse(z.object({ id: z.string().optional() }), req.body, 'check').id));
  s.post('/api/live/gumroad/find', async () => findGumroadProducts(app));
  s.post('/api/live/gumroad/add', async (req) => addGumroadProducts(app, parse(z.object({ ids: z.array(z.string()).min(1).max(5000) }), req.body, 'selection').ids));

  s.get('/api/listings/:id/raw', async (req) => getListing(app.db, (req.params as P).id));
}
