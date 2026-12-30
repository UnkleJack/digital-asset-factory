import { basename } from 'node:path';
import { randomUUID } from 'node:crypto';
import type { AppContext } from '../../app/context.ts';
import { AppError } from '../../core/errors.ts';
import { newId } from '../../core/ids.ts';
import { gumroadSlug } from '../../core/platforms.ts';
import { publishingLocked } from './lock.ts';
import { adapterFor, gumroadAdapter, OutcomeUnknownError, type AdapterInput, type MarketplaceAdapter, type PublishResult, type ReconcileResult } from './adapters.ts';

/*
 * Gumroad API v2 client. Endpoints, payload shapes and the upload flow follow Gumroad's own
 * open-source CLI (github.com/antiwork/gumroad-cli v0.5.0, internal/api, internal/upload,
 * internal/cmd/products) because the HTML API docs at gumroad.com/api render client-side only:
 *   - base https://api.gumroad.com/v2, header "Authorization: Bearer <token>"
 *   - errors: HTTP 4xx/5xx, or HTTP 200 with {"success": false, "message": "..."}
 *   - files: POST /files/presign (form: filename, file_size) → {upload_id, key, parts[{part_number, presigned_url}]};
 *            PUT each 100 MB part to its presigned_url, keep the ETag header;
 *            POST /files/complete (JSON {upload_id, key, parts[{part_number, etag}]}) → {file_url}
 *   - POST /products (JSON) with name, native_type, price (cents), description (HTML), tags,
 *            files[{id, url, display_name}] and rich_content embedding those files → {product:{id,...}}
 *   - PUT /products/:id/enable publishes; GET /products/:id → {product:{short_url, published,...}}
 *   Checked again against the CLI's main branch (commit ecf4bd48, 2026-11-30) on 2026-12-06:
 *   - POST /products publishes AT ONCE unless "draft" is sent, so every create sends draft: true and
 *     publishing is a separate PUT /products/:id/enable (this was missing before: "create as a draft"
 *     would have published anyway)
 *   - PUT /products/:id (form): name, price, price_currency_type, description, custom_summary, tags[] (replaces all)
 *   - PUT /products/:id/disable unpublishes; DELETE /products/:id deletes
 *   - GET /products (page_key) → {products:[{id, name, published}], next_page_key}
 *   Field names confirmed on the owner's account the same day (GET /products, read only).
 *   - GET /sales?after=YYYY-MM-DD&page_key=... → {sales:[...], next_page_key}
 * Cover images are not settable through this API (the CLI has no option for them either),
 * so they are added in Gumroad by hand if wanted.
 */

const PART_SIZE = 100 * 1024 * 1024;

export interface GumroadConfig {
  baseUrl: string;
  timeoutMs: number;
}

/** One product on the owner's account. Price and currency are null when Gumroad doesn't send them. */
export interface GumroadProduct { id: string; name: string; published: boolean; shortUrl: string | null; priceCents: number | null; currency: string | null }

export class GumroadError extends AppError {
  readonly status: number;
  constructor(status: number, message: string) {
    const transient = status === 0 || status === 408 || status === 409 || status === 429 || status >= 500;
    super('gumroad_error', `Gumroad: ${message}`, { httpStatus: 502, errorClass: transient ? 'transient' : 'permanent' });
    this.status = status;
  }
}

function friendly(status: number, message: string): string {
  if (status === 401) return 'the access token was rejected. Create a new one in Gumroad → Settings → Advanced → Applications and save it in Settings → Integrations.';
  if (status === 403) return `access denied${message ? ` (${message})` : ''}. Check that the token can edit products.`;
  if (status === 429) return 'Gumroad is rate-limiting requests; try again in a few minutes.';
  return message || `HTTP ${status}`;
}

export class GumroadClient {
  private getToken: () => Promise<string | null>;
  private cfg: () => GumroadConfig;

  constructor(getToken: () => Promise<string | null>, cfg: () => GumroadConfig) {
    this.getToken = getToken;
    this.cfg = cfg;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getToken());
  }

  /**
   * One API call. `ambiguous` marks requests that create something: if one of those times out or
   * the connection drops after sending, Gumroad may have acted, so the caller gets an
   * OutcomeUnknownError instead of an ordinary failure.
   */
  async call<T>(method: string, path: string, opts: { form?: Record<string, string> | URLSearchParams; json?: unknown; query?: Record<string, string>; ambiguous?: boolean } = {}): Promise<T> {
    const token = await this.getToken();
    if (!token) throw new GumroadError(401, 'no access token is saved (Settings → Integrations → Gumroad).');
    const cfg = this.cfg();
    const url = new URL(`${cfg.baseUrl.replace(/\/$/, '')}${path}`);
    for (const [k, v] of Object.entries(opts.query ?? {})) url.searchParams.set(k, v);
    const headers: Record<string, string> = { Authorization: `Bearer ${token}`, Accept: 'application/json' };
    let body: string | undefined;
    if (opts.json !== undefined) {
      headers['Content-Type'] = 'application/json';
      body = JSON.stringify(opts.json);
    } else if (opts.form) {
      headers['Content-Type'] = 'application/x-www-form-urlencoded';
      body = new URLSearchParams(opts.form).toString();
    }
    let res: Response;
    let text: string;
    try {
      res = await fetch(url, { method, headers, body, signal: AbortSignal.timeout(cfg.timeoutMs) });
      text = await res.text();
    } catch (err) {
      const name = (err as Error)?.name;
      const what = name === 'TimeoutError' || name === 'AbortError' ? 'timed out' : 'lost its connection';
      if (opts.ambiguous) throw new OutcomeUnknownError(`the request to Gumroad ${what}; Gumroad may or may not have created the product`);
      throw new GumroadError(0, `the request ${what} (offline, or Gumroad is unreachable).`);
    }
    let parsed: Record<string, unknown> = {};
    try {
      parsed = text ? JSON.parse(text) : {};
    } catch {
      if (res.ok) throw new GumroadError(502, 'Gumroad returned a response that is not JSON.');
    }
    const message = typeof parsed.message === 'string' ? parsed.message.slice(0, 300) : '';
    if (!res.ok) {
      if (opts.ambiguous && res.status >= 500) throw new OutcomeUnknownError(`Gumroad answered HTTP ${res.status}; it may or may not have created the product`);
      throw new GumroadError(res.status, friendly(res.status, message));
    }
    if (parsed.success === false) throw new GumroadError(422, message || 'Gumroad rejected the request.');
    return parsed as T;
  }

  /** Uploads one file through Gumroad's presigned multipart flow and returns its file_url. */
  async uploadFile(filename: string, data: Uint8Array): Promise<string> {
    const pre = await this.call<{ upload_id?: string; key?: string; parts?: { part_number: number; presigned_url: string }[] }>('POST', '/files/presign', { form: { filename, file_size: String(data.byteLength) } });
    if (!pre.upload_id || !pre.key || !pre.parts?.length) throw new GumroadError(502, 'the file upload could not be started (incomplete presign response).');
    const cfg = this.cfg();
    const parts: { part_number: number; etag: string }[] = [];
    try {
      for (const p of [...pre.parts].sort((a, b) => a.part_number - b.part_number)) {
        const start = (p.part_number - 1) * PART_SIZE;
        const chunk = data.subarray(start, Math.min(start + PART_SIZE, data.byteLength));
        const put = await fetch(p.presigned_url, { method: 'PUT', body: Buffer.from(chunk.buffer, chunk.byteOffset, chunk.byteLength) as unknown as BodyInit, signal: AbortSignal.timeout(cfg.timeoutMs) });
        const etag = put.headers.get('etag')?.replace(/"/g, '');
        if (!put.ok || !etag) throw new GumroadError(put.status || 502, `uploading part ${p.part_number} of ${filename} failed.`);
        parts.push({ part_number: p.part_number, etag });
      }
    } catch (err) {
      await this.call('POST', '/files/abort', { form: { upload_id: pre.upload_id, key: pre.key } }).catch(() => {});
      throw err instanceof GumroadError ? err : new GumroadError(0, `uploading ${filename} failed: ${(err as Error)?.message ?? err}`);
    }
    const done = await this.call<{ file_url?: string }>('POST', '/files/complete', { json: { upload_id: pre.upload_id, key: pre.key, parts } });
    if (!done.file_url) throw new GumroadError(502, `finishing the upload of ${filename} returned no file URL.`);
    return done.file_url;
  }

  async createProduct(input: { name: string; priceCents: number; currency: string; descriptionHtml: string; summary?: string; tags: string[]; files: { url: string; name: string }[] }): Promise<{ id: string; shortUrl: string | null }> {
    const refs = input.files.map((f) => ({ id: `daf-upload-${randomUUID()}`, uid: randomUUID(), ...f }));
    const body: Record<string, unknown> = {
      name: input.name,
      native_type: 'digital',
      // Without this Gumroad publishes the moment the product is made (see the note at the top).
      draft: true,
      price: String(input.priceCents),
      price_currency_type: input.currency.toLowerCase(),
      description: input.descriptionHtml,
      tags: input.tags,
      files: refs.map((r) => ({ id: r.id, url: r.url, display_name: r.name })),
      rich_content: [{ title: 'Page 1', description: { type: 'doc', content: [...refs.map((r) => ({ type: 'fileEmbed', attrs: { id: r.id, uid: r.uid, collapsed: false } })), { type: 'paragraph' }] } }],
    };
    if (input.summary) body.custom_summary = input.summary;
    const res = await this.call<{ product?: { id?: string; short_url?: string } }>('POST', '/products', { json: body, ambiguous: true });
    if (!res.product?.id) throw new OutcomeUnknownError('Gumroad accepted the request but returned no product id');
    return { id: res.product.id, shortUrl: res.product.short_url ?? null };
  }

  async enableProduct(id: string): Promise<void> {
    await this.call('PUT', `/products/${encodeURIComponent(id)}/enable`);
  }

  async disableProduct(id: string): Promise<void> {
    await this.call('PUT', `/products/${encodeURIComponent(id)}/disable`);
  }

  async deleteProduct(id: string): Promise<void> {
    await this.call('DELETE', `/products/${encodeURIComponent(id)}`);
  }

  /** Changes the words, price and tags of a product already on Gumroad (files are left alone). */
  async updateProduct(id: string, input: { name: string; priceCents: number; currency: string; descriptionHtml: string; summary?: string; tags: string[] }): Promise<void> {
    const form = new URLSearchParams();
    form.set('name', input.name);
    form.set('price', String(input.priceCents));
    form.set('price_currency_type', input.currency.toLowerCase());
    form.set('description', input.descriptionHtml);
    if (input.summary) form.set('custom_summary', input.summary);
    for (const t of input.tags) form.append('tags[]', t);
    await this.call('PUT', `/products/${encodeURIComponent(id)}`, { form });
  }

  /** Every product on the account (id, name, published), following Gumroad's pages. */
  async listProducts(): Promise<GumroadProduct[]> {
    const out: GumroadProduct[] = [];
    let pageKey: string | undefined;
    for (let page = 0; page < 100; page++) {
      const res = await this.call<{ products?: { id: string; name?: string; published?: boolean; short_url?: string; price?: unknown; currency?: unknown }[]; next_page_key?: string }>('GET', '/products', { query: pageKey ? { page_key: pageKey } : {} });
      for (const p of res.products ?? []) out.push({ id: p.id, name: p.name ?? '', published: !!p.published, shortUrl: p.short_url ?? null, priceCents: typeof p.price === 'number' && Number.isInteger(p.price) && p.price >= 0 ? p.price : null, currency: typeof p.currency === 'string' && /^[a-z]{3}$/i.test(p.currency) ? p.currency.toUpperCase() : null });
      if (!res.next_page_key) break;
      pageKey = res.next_page_key;
    }
    return out;
  }

  async getProduct(id: string): Promise<{ id: string; shortUrl: string | null; published: boolean }> {
    const res = await this.call<{ product?: { id: string; short_url?: string; published?: boolean } }>('GET', `/products/${encodeURIComponent(id)}`);
    if (!res.product) throw new GumroadError(404, `product ${id} was not found.`);
    return { id: res.product.id, shortUrl: res.product.short_url ?? null, published: !!res.product.published };
  }

  async user(): Promise<{ name: string | null; email: string | null }> {
    const res = await this.call<{ user?: { name?: string; email?: string } }>('GET', '/user');
    return { name: res.user?.name ?? null, email: res.user?.email ?? null };
  }

  async *sales(after: string): AsyncGenerator<GumroadSale> {
    let pageKey: string | undefined;
    for (let page = 0; page < 200; page++) {
      const res = await this.call<{ sales?: GumroadSale[]; next_page_key?: string }>('GET', '/sales', { query: { after, ...(pageKey && { page_key: pageKey }) } });
      for (const s of res.sales ?? []) yield s;
      if (!res.next_page_key) return;
      pageKey = res.next_page_key;
    }
  }
}

export interface GumroadSale {
  id: string;
  product_id?: string;
  product_name?: string;
  price?: number;
  formatted_total_price?: string;
  created_at?: string;
  refunded?: boolean;
  quantity?: number;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

/** Listing descriptions are plain text with blank-line paragraphs; Gumroad wants HTML. */
export function descriptionHtml(text: string): string {
  return text.trim().split(/\n{2,}/).map((p) => `<p>${esc(p).replace(/\n/g, '<br>')}</p>`).join('');
}

export function gumroadClientFor(app: AppContext): GumroadClient {
  return new GumroadClient(() => app.secrets.get('gumroad_token'), () => {
    const g = app.settings.get('marketplaces').gumroad;
    return { baseUrl: g.apiBaseUrl, timeoutMs: g.timeoutMs };
  });
}

/**
 * The Gumroad adapter bound to this app's token, settings and files. Direct publishing is
 * "unverified" until a real product has been created with a real token and checked in the
 * Gumroad dashboard; until then it only runs when the operator has turned on
 * Settings → Selling → Marketplaces → Gumroad → auto publish enabled.
 */
export function boundGumroadAdapter(app: AppContext): MarketplaceAdapter {
  const client = gumroadClientFor(app);
  return {
    ...gumroadAdapter,
    verification: 'unverified',
    capabilities: { manualExport: true, connect: true, publish: true, update: true, reconcile: true },
    notes: 'Direct publishing uses the Gumroad API with your access token: files are uploaded, the product is created as a draft with your title, price, tags and description, then published if "Publish immediately" is on. Changes to the words, price or tags can be sent to Gumroad later, and "Check listings on Gumroad" reads back whether each one is live, a draft or gone. Cover images are not settable through the API; add one in Gumroad if you want it. Checked live on your account on 2026-12-06: reading, uploading a file, creating a hidden draft, finding it again by title, updating its words, price and tags, and deleting it all worked. Switching a product live and matching real sales have not been tried.',
    optedIn: () => app.settings.get('marketplaces').gumroad.autoPublishEnabled,
    publishOnApproval: () => {
      const g = app.settings.get('marketplaces').gumroad;
      return g.autoPublishEnabled && g.autoPublishOnApproval;
    },
    async publish(input: AdapterInput): Promise<PublishResult> {
      const files: { url: string; name: string }[] = [];
      for (const f of input.files) files.push({ url: await client.uploadFile(basename(f.rel_path), app.assets.read(f)), name: basename(f.rel_path) });
      const l = input.listing;
      const created = await client.createProduct({ name: l.title, priceCents: l.price_cents, currency: l.currency, descriptionHtml: descriptionHtml(l.description), tags: l.tags, files });
      const live = app.settings.get('marketplaces').gumroad.publishLive;
      if (live) await client.enableProduct(created.id);
      let url = created.shortUrl;
      if (!url) url = (await client.getProduct(created.id).catch(() => null))?.shortUrl ?? null;
      return { externalId: created.id, externalUrl: url, state: live ? 'active' : 'draft' };
    },
    async update(input: AdapterInput, externalId: string): Promise<PublishResult> {
      const l = input.listing;
      await client.updateProduct(externalId, { name: l.title, priceCents: l.price_cents, currency: l.currency, descriptionHtml: descriptionHtml(l.description), tags: l.tags });
      const now = await client.getProduct(externalId);
      return { externalId, externalUrl: now.shortUrl, state: now.published ? 'active' : 'draft' };
    },
    /** After a create whose answer was lost: Gumroad has no request id, so look for a product with exactly this title. */
    async reconcile(input: AdapterInput): Promise<ReconcileResult> {
      const matches = (await client.listProducts()).filter((p) => p.name === input.listing.title);
      if (matches.length !== 1) return { found: false };
      const m = matches[0];
      return { found: true, externalId: m.id, externalUrl: m.shortUrl, state: m.published ? 'active' : 'draft' };
    },
  };
}

/** The adapter for a marketplace, bound to this app where the adapter needs credentials. */
const BOUND: Record<string, (app: AppContext) => MarketplaceAdapter> = { gumroad: boundGumroadAdapter };

export function adapterForApp(app: AppContext, id: string): MarketplaceAdapter {
  return BOUND[id]?.(app) ?? adapterFor(id);
}

/**
 * Pulls Gumroad sales into performance_observations (source_kind 'marketplace_api'), one order row
 * and one revenue row per sale, matched to the product through the recorded Gumroad listing.
 * Sales already imported are skipped (by sale id), so running it repeatedly is safe.
 */
export async function syncGumroadSales(app: AppContext, opts: { sinceDays?: number } = {}): Promise<{ seen: number; imported: number; unmatched: number }> {
  // The master Publishing lock stops the sales pull too, so nothing talks to Gumroad while it is engaged.
  if (publishingLocked(app)) return { seen: 0, imported: 0, unmatched: 0 };
  const client = gumroadClientFor(app);
  if (!(await client.isConfigured())) return { seen: 0, imported: 0, unmatched: 0 };
  const since = new Date(app.clock.now().getTime() - (opts.sinceDays ?? 30) * 86_400_000).toISOString().slice(0, 10);
  let seen = 0;
  let imported = 0;
  let unmatched = 0;
  for await (const sale of client.sales(since)) {
    seen++;
    const detail = `gumroad:sale:${sale.id}`;
    if (app.db.get('SELECT 1 FROM performance_observations WHERE source_detail = ?', detail)) continue;
    const ext = sale.product_id ? app.db.get<{ listing_id: string; product_id: string }>("SELECT e.listing_id, l.product_id FROM external_listings e JOIN listings l ON l.id = e.listing_id WHERE e.marketplace = 'gumroad' AND e.external_id = ?", sale.product_id) : undefined;
    if (!ext) {
      unmatched++;
      continue;
    }
    const day = (sale.created_at ?? app.clock.now().toISOString()).slice(0, 10);
    const cents = typeof sale.price === 'number' ? sale.price : Math.round(Number((sale.formatted_total_price ?? '').replace(/[^0-9.]/g, '')) * 100) || 0;
    const now = new Date().toISOString();
    const base = { listing_id: ext.listing_id, product_id: ext.product_id, marketplace: 'gumroad', period_start: day, period_end: day, source_kind: 'marketplace_api', source_detail: detail, created_at: now };
    app.db.tx(() => {
      app.db.insert('performance_observations', { id: newId('prf'), ...base, metric: sale.refunded ? 'refunds' : 'orders', value: 1 });
      if (!sale.refunded) app.db.insert('performance_observations', { id: newId('prf'), ...base, metric: 'revenue_cents', value: cents, source_detail: `${detail}:revenue` });
    });
    imported++;
  }
  return { seen, imported, unmatched };
}

/** The product a pasted link points at. The part after /l/ is what Gumroad keeps the same across its link forms. */
export function matchGumroadLink(products: GumroadProduct[], url: string | null): GumroadProduct | null {
  const slug = gumroadSlug(url);
  const hits = slug ? products.filter((p) => gumroadSlug(p.shortUrl) === slug) : [];
  return hits.length === 1 ? hits[0] : null;
}

interface GumroadRow { t: 'external_listings' | 'live_posts'; id: string; external_id: string | null; url: string | null; state: string; removed_by: string | null }

/**
 * Asks Gumroad about each product recorded here: live, draft, or gone (deleted on Gumroad). Read only; it changes
 * nothing on Gumroad. Stopped by the Publishing lock, like the sales pull. `only` checks a single row.
 *
 * Something recorded by hand starts with only its link, not Gumroad's product id. Those are looked up by link in the
 * account's product list, and the real id is saved. A link that matches nothing is counted as `unmatched` and its state
 * stays unknown: a link we can't place is not proof that the product was deleted.
 */
export async function refreshGumroadListings(app: AppContext, only?: string): Promise<{ checked: number; changed: number; removed: number; unmatched?: number; locked?: true }> {
  if (publishingLocked(app)) return { checked: 0, changed: 0, removed: 0, locked: true };
  const client = gumroadClientFor(app);
  const rows = app.db.all<GumroadRow>(`SELECT 'external_listings' AS t, id, external_id, external_url AS url, state, removed_by FROM external_listings WHERE marketplace = 'gumroad'
    UNION ALL SELECT 'live_posts', id, external_id, url, state, removed_by FROM live_posts WHERE platform = 'gumroad'`).filter((r) => !only || r.id === only);
  let changed = 0, removed = 0, unmatched = 0;
  let list: GumroadProduct[] | null = null;
  const now = app.clock.now().toISOString();
  for (const r of rows) {
    let state: string;
    let url: string | null = null;
    let id = r.external_id;
    if (!id || /^https?:/i.test(id)) {
      list ??= await client.listProducts();
      const hit = matchGumroadLink(list, r.url ?? id);
      if (hit) {
        state = hit.published ? 'active' : 'draft';
        const column = r.t === 'live_posts' ? 'platform' : 'marketplace';
        // The id can already be on another row (the same product recorded twice); then this row keeps its link.
        if (!app.db.get(`SELECT 1 FROM ${r.t} WHERE ${column} = 'gumroad' AND external_id = ? AND id <> ?`, hit.id, r.id)) id = hit.id;
      } else {
        unmatched++;
        state = r.removed_by === 'user' ? 'removed' : 'unknown';
      }
    } else {
      try {
        const p = await client.getProduct(id);
        state = p.published ? 'active' : 'draft';
        url = p.shortUrl;
      } catch (err) {
        if (err instanceof GumroadError && err.status === 404) state = 'removed';
        else throw err;
      }
    }
    if (state !== r.state) changed++;
    if (state === 'removed') removed++;
    // Gumroad's answer wins over what was ticked here: if it says the product is up, it is up.
    app.db.run(`UPDATE ${r.t} SET state = ?, external_id = ?, ${r.t === 'live_posts' ? 'url = coalesce(?, url)' : 'external_url = coalesce(?, external_url)'}, last_reconciled_at = ?, updated_at = ?,
      removed_at = CASE WHEN ? = 'removed' THEN coalesce(removed_at, ?) END, removed_by = CASE WHEN ? = 'removed' THEN coalesce(removed_by, 'gumroad') END WHERE id = ?`, state, id, url, now, now, state, now, state, r.id);
  }
  return { checked: rows.length, changed, removed, ...(unmatched ? { unmatched } : {}) };
}
