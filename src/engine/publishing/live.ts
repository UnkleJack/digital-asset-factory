import type { AppContext } from '../../app/context.ts';
import { newId } from '../../core/ids.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { PLATFORMS, linkKey, platformById, platformKey, platformName, platformOfUrl } from '../../core/platforms.ts';
import { MARKETPLACE_LABELS, isMarketplace } from '../../core/marketplaces.ts';
import { publishingLocked } from './lock.ts';
import { gumroadClientFor, matchGumroadLink, type GumroadProduct } from './gumroad.ts';

/*
 * The Live tab: what is posted, on every platform (owner, 2026-12-28 and 2026-12-30). It joins three records:
 *   listing  a DAF listing the app posted, or one the owner recorded on the Posting tab (external_listings)
 *   post     something typed in here, or found on Gumroad and ticked (live_posts)
 *   pin      a Pinterest pin marked posted in the Pin queue (pin_posts); read only here
 * A row exists only because one of those says so. What isn't known is null and the screen says so.
 */

export interface LiveItem {
  kind: 'listing' | 'post' | 'pin';
  id: string;
  platform: string;
  platformName: string;
  title: string;
  url: string | null;
  priceCents: number | null;
  currency: string;
  /** 'daf': made here. 'typed' / 'gumroad': added on the Live tab. */
  origin: 'daf' | 'typed' | 'gumroad';
  productId: string | null;
  thumb: string | null;
  state: 'active' | 'draft' | 'inactive' | 'removed' | 'unknown';
  /** Who last said so: Gumroad's own answer, or the owner. */
  saidBy: 'gumroad' | 'user';
  checkedAt: string | null;
  /** Gumroad was asked, and no product on the account has this link. */
  notFound: boolean;
  removedAt: string | null;
  /** The day it went up, when known; otherwise null and `recordedAt` is all there is. */
  postedAt: string | null;
  recordedAt: string;
  note: string;
}

const THUMB = `(SELECT a.id FROM products tp JOIN assets a ON a.version_id = tp.current_version_id AND a.role = 'preview' WHERE tp.id = %P ORDER BY a.page_index LIMIT 1)`;

interface Raw {
  id: string; platform: string; title: string; url: string | null; price_cents: number | null; currency: string; product_id: string | null; thumb: string | null;
  state: LiveItem['state']; last_reconciled_at: string | null; removed_at: string | null; removed_by: string | null; external_id: string | null; created_at: string;
}

const heardBack = (r: Raw) => r.platform === 'gumroad' && !!r.last_reconciled_at && r.state !== 'unknown' && r.removed_by !== 'user';

function base(r: Raw): Pick<LiveItem, 'state' | 'saidBy' | 'checkedAt' | 'notFound' | 'removedAt'> {
  return {
    state: r.state,
    saidBy: heardBack(r) ? 'gumroad' : 'user',
    checkedAt: r.last_reconciled_at,
    notFound: r.platform === 'gumroad' && !!r.last_reconciled_at && r.state === 'unknown',
    removedAt: r.removed_at,
  };
}

export function liveItems(app: AppContext): LiveItem[] {
  const out: LiveItem[] = [];
  const links = new Set<string>();
  const listings = app.db.all<Raw & { verification: string }>(`SELECT e.id, e.marketplace AS platform, l.title, e.external_url AS url, l.price_cents, l.currency, l.product_id, ${THUMB.replace('%P', 'l.product_id')} AS thumb,
      e.state, e.last_reconciled_at, e.removed_at, e.removed_by, e.external_id, e.verification, e.created_at
    FROM external_listings e JOIN listings l ON l.id = e.listing_id`);
  for (const r of listings) {
    // "Other shops" is one bucket to the listing writer; here the link says which shop it really is.
    const platform = r.platform === 'generic' ? (r.url && platformOfUrl(r.url)) || 'generic' : r.platform;
    if (r.url) links.add(linkKey(r.url));
    out.push({ kind: 'listing', id: r.id, platform, platformName: platformById(platform)?.name ?? (isMarketplace(platform) ? MARKETPLACE_LABELS[platform] : platform), title: r.title, url: r.url, priceCents: r.price_cents, currency: r.currency, origin: 'daf', productId: r.product_id, thumb: r.thumb, ...base(r), postedAt: r.verification === 'api_verified' ? r.created_at : null, recordedAt: r.created_at, note: '' });
  }
  const posts = app.db.all<Raw & { source: 'typed' | 'gumroad'; posted_on: string | null }>(`SELECT p.*, ${THUMB.replace('%P', 'p.product_id')} AS thumb FROM live_posts p`);
  for (const r of posts) {
    // Recorded on the Posting tab as well since it was added here: one page, one row.
    if (r.url && links.has(linkKey(r.url))) continue;
    out.push({ kind: 'post', id: r.id, platform: r.platform, platformName: platformName(r.platform), title: r.title, url: r.url, priceCents: r.price_cents, currency: r.currency, origin: r.source, productId: r.product_id, thumb: r.thumb, ...base(r), postedAt: r.posted_on, recordedAt: r.created_at, note: '' });
  }
  const pins = app.db.all<{ version_id: string; pin_no: number; board: string; pin_url: string | null; posted_at: string; title: string; product_id: string; thumb: string | null }>(`SELECT n.version_id, n.pin_no, n.board, n.pin_url, n.posted_at, p.title, p.id AS product_id, ${THUMB.replace('%P', 'p.id')} AS thumb
    FROM pin_posts n JOIN product_versions v ON v.id = n.version_id JOIN products p ON p.id = v.product_id`);
  for (const r of pins) {
    out.push({ kind: 'pin', id: `${r.version_id}:${r.pin_no}`, platform: 'pinterest', platformName: 'Pinterest', title: `${r.title} (pin ${r.pin_no})`, url: r.pin_url, priceCents: null, currency: 'USD', origin: 'daf', productId: r.product_id, thumb: r.thumb, state: 'unknown', saidBy: 'user', checkedAt: null, notFound: false, removedAt: null, postedAt: null, recordedAt: r.posted_at, note: r.board ? `Board: ${r.board}` : '' });
  }
  const order = (k: string) => { const i = PLATFORMS.findIndex((p) => p.id === k); return i < 0 ? PLATFORMS.length : i; };
  return out.sort((a, b) => order(a.platform) - order(b.platform) || a.platformName.localeCompare(b.platformName) || (b.postedAt ?? b.recordedAt).localeCompare(a.postedAt ?? a.recordedAt));
}

export interface PostInput { platform: string; url: string; title: string; priceCents?: number | null; productId?: string | null; postedOn?: string | null }

function checkedPost(app: AppContext, input: PostInput, self?: string) {
  const platform = platformKey(input.platform);
  if (!platform) throw validation('Pick a platform, or type its name.');
  const title = input.title.trim();
  if (!title) throw validation('Give it a title, so you can tell it apart in the list.');
  let u: URL;
  try { u = new URL(input.url.trim()); } catch { throw validation('Paste the full web address, starting with https://'); }
  if (u.protocol !== 'https:') throw validation('Paste the full web address, starting with https://');
  const known = platformById(platform);
  const really = platformOfUrl(u.toString());
  if ((known?.hosts && !known.hosts.test(u.hostname)) || (really && really !== platform)) throw validation(`That address isn't on ${platformName(platform)}${really ? `, it's on ${platformName(really)}` : ''}. Check the link or the platform.`);
  if (input.productId && !app.db.get('SELECT 1 FROM products WHERE id = ?', input.productId)) throw notFound('Product', input.productId);
  const key = linkKey(u.toString());
  if (liveItems(app).some((i) => i.id !== self && i.url && linkKey(i.url) === key)) throw conflict('That address is already in the list.');
  return { platform, title, url: u.toString(), price_cents: input.priceCents ?? null, product_id: input.productId || null, posted_on: input.postedOn || null };
}

/** Something posted without a DAF listing behind it, as the owner typed it. Nothing is contacted. */
export function addPost(app: AppContext, input: PostInput, actor: AuditActor = 'user'): string {
  const row = checkedPost(app, input);
  const id = newId('liv');
  const now = app.clock.now().toISOString();
  app.db.insert('live_posts', { id, ...row, source: 'typed', created_at: now, updated_at: now });
  audit(app.db, actor, 'live.added', 'live_post', id, { platform: row.platform, url: row.url });
  return id;
}

export function editPost(app: AppContext, id: string, input: PostInput, actor: AuditActor = 'user'): void {
  const old = app.db.get<{ url: string; platform: string }>('SELECT url, platform FROM live_posts WHERE id = ?', id);
  if (!old) throw notFound('Post', id);
  const row = checkedPost(app, input, id);
  // A new address is a different page, so what was known about the old one no longer applies.
  const fresh = linkKey(old.url) !== linkKey(row.url) || old.platform !== row.platform ? { external_id: null, state: 'unknown', last_reconciled_at: null, removed_at: null, removed_by: null } : {};
  app.db.update('live_posts', id, { ...row, ...fresh, updated_at: app.clock.now().toISOString() });
  audit(app.db, actor, 'live.edited', 'live_post', id, { platform: row.platform, url: row.url });
}

/** For an entry added by mistake. Something that came down is marked instead, so its history stays. */
export function deletePost(app: AppContext, id: string, actor: AuditActor = 'user'): void {
  const old = app.db.get<{ title: string; url: string }>('SELECT title, url FROM live_posts WHERE id = ?', id);
  if (!old) throw notFound('Post', id);
  app.db.run('DELETE FROM live_posts WHERE id = ?', id);
  audit(app.db, actor, 'live.deleted', 'live_post', id, { ...old });
}

/** "I took it down" and its undo. A note here only: nothing is taken down on the platform. */
export function setDown(app: AppContext, kind: 'listing' | 'post', id: string, down: boolean, actor: AuditActor = 'user'): void {
  const table = kind === 'listing' ? 'external_listings' : 'live_posts';
  if (!app.db.get(`SELECT 1 FROM ${table} WHERE id = ?`, id)) throw notFound('Post', id);
  const now = app.clock.now().toISOString();
  app.db.update(table, id, down ? { state: 'removed', removed_at: now, removed_by: 'user', updated_at: now } : { state: 'unknown', removed_at: null, removed_by: null, last_reconciled_at: null, updated_at: now });
  audit(app.db, actor, down ? 'live.taken_down' : 'live.back_up', kind === 'listing' ? 'external_listing' : 'live_post', id, {});
}

function needUnlocked(app: AppContext): void {
  if (publishingLocked(app)) throw conflict('Publishing is locked, so Gumroad was not contacted. Unlock it at the top of this page.');
}

function unknownOnes(app: AppContext, products: GumroadProduct[]): GumroadProduct[] {
  const rows = app.db.all<{ external_id: string | null; url: string | null }>("SELECT external_id, external_url AS url FROM external_listings WHERE marketplace = 'gumroad' UNION ALL SELECT external_id, url FROM live_posts WHERE platform = 'gumroad'");
  const ids = new Set(rows.flatMap((r) => [r.external_id, matchGumroadLink(products, r.url)?.id]));
  return products.filter((p) => !ids.has(p.id));
}

/** Products on the owner's Gumroad account that aren't in the list yet. Reads Gumroad, saves nothing. */
export async function findGumroadProducts(app: AppContext): Promise<{ total: number; products: GumroadProduct[] }> {
  needUnlocked(app);
  const all = await gumroadClientFor(app).listProducts();
  return { total: all.length, products: unknownOnes(app, all) };
}

/** Adds the ticked ones, with Gumroad's own title, link and price (read again here, not taken from the page). */
export async function addGumroadProducts(app: AppContext, ids: string[], actor: AuditActor = 'user'): Promise<{ added: number; noLink: number }> {
  needUnlocked(app);
  const wanted = unknownOnes(app, await gumroadClientFor(app).listProducts()).filter((p) => ids.includes(p.id));
  const now = app.clock.now().toISOString();
  let added = 0, noLink = 0;
  app.db.tx(() => {
    for (const p of wanted) {
      if (!p.shortUrl) { noLink++; continue; }
      const id = newId('liv');
      app.db.insert('live_posts', { id, platform: 'gumroad', title: p.name || 'Untitled on Gumroad', url: p.shortUrl, price_cents: p.currency ? p.priceCents : null, currency: p.currency ?? 'USD', source: 'gumroad', external_id: p.id, state: p.published ? 'active' : 'draft', last_reconciled_at: now, created_at: now, updated_at: now });
      audit(app.db, actor, 'live.added', 'live_post', id, { platform: 'gumroad', externalId: p.id });
      added++;
    }
  });
  return { added, noLink };
}
