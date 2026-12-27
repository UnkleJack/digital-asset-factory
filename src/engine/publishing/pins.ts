import type { AppContext } from '../../app/context.ts';
import { buyerTitle } from '../../core/titles.ts';
import type { AuditActor } from '../../logging/logger.ts';
import { audit } from '../../logging/logger.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { pinBoardKey } from '../../config/settings.ts';
import { hasProductType, productType } from '../producttypes/registry.ts';
import { parsePinterestCopy, withTracking } from '../packaging/marketing.ts';

/*
 * The Pin queue (owner chose "A now, B later", 2026-12-08). Option A: the Factory hands over finished pins and the
 * owner posts each one on Pinterest by hand, then ticks "Mark posted". Nothing in here contacts Pinterest.
 *
 * A pin needs somewhere to send people, so only products with a published listing that has a live address are in the
 * queue: the address recorded under Listings & posting → Posting → "I posted it myself", or the one Gumroad returned. The pin images and
 * their text are the marketing kit's (src/engine/packaging/marketing.ts), unchanged.
 */

export interface PinLink {
  listingId: string;
  marketplace: string;
  /** The live listing address with this pin's tracking ending on it. */
  url: string;
}

export interface QueuedPin {
  pinNo: number;
  assetId: string;
  title: string;
  description: string;
  links: PinLink[];
  posted: { listingId: string; board: string; link: string; pinUrl: string | null; postedAt: string } | null;
}

export interface QueuedProduct {
  productId: string;
  productTitle: string;
  versionId: string;
  versionNo: number;
  category: string;
  /** The board from Settings → Selling → Pinterest boards for this category, or the fallback; '' when neither is set. */
  board: string;
  keywords: string[];
  publishedAt: string;
  pins: QueuedPin[];
}

/** pinterest.com and its country sites, and the pin.it short links Pinterest's share button gives. */
const PIN_HOSTS = /^(([a-z0-9-]+\.)*pinterest\.(com|ca|co\.uk|com\.au|com\.mx|de|fr|es|it|ie|nz|at|ch|pt|se|dk|cl|ph|jp|in)|pin\.it)$/i;

export type PinFilter = 'waiting' | 'posted' | 'all';

interface LiveRow { listing_id: string; marketplace: string; version_id: string; product_id: string; title: string; product_type: string; version_no: number; external_url: string; published_at: string }

function liveListings(app: AppContext, versionId?: string): LiveRow[] {
  return app.db.all<LiveRow>(`SELECT l.id AS listing_id, l.marketplace, l.version_id, l.product_id, p.title, p.product_type, v.version_no, e.external_url, e.created_at AS published_at
      FROM listings l JOIN products p ON p.id = l.product_id JOIN product_versions v ON v.id = l.version_id JOIN external_listings e ON e.listing_id = l.id
      WHERE e.external_url IS NOT NULL AND e.external_url != '' AND e.state NOT IN ('removed','inactive')
        AND l.status IN ('published_manual','published_verified') ${versionId ? 'AND l.version_id = ?' : ''}
      ORDER BY e.created_at DESC, l.marketplace`, ...(versionId ? [versionId] : []));
}

export function boardFor(app: AppContext, category: string): string {
  const s = app.settings.get('pinterest');
  return (s.boards[pinBoardKey(category)] ?? '').trim() || s.fallbackBoard.trim();
}

function pinsOf(app: AppContext, versionId: string): { assets: { id: string; pinNo: number }[]; copy: ReturnType<typeof parsePinterestCopy> } {
  const internal = app.assets.forVersion(versionId, 'internal');
  const assets = internal.filter((a) => a.kind === 'marketing_pin').map((a) => ({ id: a.id, pinNo: (a.page_index ?? 0) + 1 })).sort((a, b) => a.pinNo - b.pinNo);
  const copyAsset = internal.find((a) => a.kind === 'marketing_text' && a.rel_path.endsWith('/pinterest-copy.txt'));
  const copy = copyAsset && app.assets.exists(copyAsset) ? parsePinterestCopy(app.assets.read(copyAsset).toString('utf8')) : { pins: [], keywords: [] };
  return { assets, copy };
}

function safeTracked(url: string, tracking: string): string {
  try {
    return withTracking(url, tracking);
  } catch {
    return url;
  }
}

/** Products whose pins can be posted, newest publication first. */
export function pinQueue(app: AppContext, filter: PinFilter = 'waiting'): QueuedProduct[] {
  const byVersion = new Map<string, LiveRow[]>();
  for (const r of liveListings(app)) byVersion.set(r.version_id, [...(byVersion.get(r.version_id) ?? []), r]);
  const out: QueuedProduct[] = [];
  for (const [versionId, rows] of byVersion) {
    const first = rows[0];
    const { assets, copy } = pinsOf(app, versionId);
    if (!assets.length) continue;
    const posts = new Map(app.db.all<{ pin_no: number; listing_id: string; board: string; link: string; pin_url: string | null; posted_at: string }>('SELECT * FROM pin_posts WHERE version_id = ?', versionId).map((p) => [p.pin_no, p]));
    const category = hasProductType(first.product_type) ? productType(first.product_type).category : '';
    const pins: QueuedPin[] = assets.map(({ id, pinNo }) => {
      const c = copy.pins[pinNo - 1] ?? { title: buyerTitle(first.title).slice(0, 100), description: '', tracking: `?utm_source=pinterest&utm_medium=pin&utm_campaign=pin-${pinNo}` };
      const p = posts.get(pinNo);
      return {
        pinNo, assetId: id, title: c.title, description: c.description,
        links: rows.map((r) => ({ listingId: r.listing_id, marketplace: r.marketplace, url: safeTracked(r.external_url, c.tracking) })),
        posted: p ? { listingId: p.listing_id, board: p.board, link: p.link, pinUrl: p.pin_url, postedAt: p.posted_at } : null,
      };
    });
    const waiting = pins.some((p) => !p.posted);
    if (filter === 'waiting' && !waiting) continue;
    if (filter === 'posted' && !pins.some((p) => p.posted)) continue;
    out.push({ productId: first.product_id, productTitle: first.title, versionId, versionNo: first.version_no, category, board: category ? boardFor(app, category) : app.settings.get('pinterest').fallbackBoard.trim(), keywords: copy.keywords, publishedAt: first.published_at, pins });
  }
  return out;
}

/** "Mark posted": records that the owner posted this pin on Pinterest. Posts nothing anywhere. */
export function markPinPosted(app: AppContext, versionId: string, pinNo: number, input: { listingId: string; board?: string; pinUrl?: string }, actor: AuditActor = 'user'): QueuedPin {
  const live = liveListings(app, versionId);
  if (!live.length) throw validation('This product has no live listing yet, so there is no address for the pin to point at. Record it on Listings & posting first.');
  const listing = live.find((r) => r.listing_id === input.listingId);
  if (!listing) throw validation("That listing isn't live for this version of the product.");
  const { assets, copy } = pinsOf(app, versionId);
  if (!assets.some((a) => a.pinNo === pinNo)) throw notFound('Pin', `${versionId} #${pinNo}`);
  if (app.db.get('SELECT 1 FROM pin_posts WHERE version_id = ? AND pin_no = ?', versionId, pinNo)) throw conflict('This pin is already marked as posted. Undo that first if you want to change it.');
  let pinUrl: string | null = null;
  if (input.pinUrl?.trim()) {
    let u: URL;
    try {
      u = new URL(input.pinUrl.trim());
    } catch {
      throw validation('The pin address is not a web address. Leave it blank, or paste the address of the pin on Pinterest.');
    }
    if (u.protocol !== 'https:' || !PIN_HOSTS.test(u.hostname)) throw validation('The pin address must be a pinterest.com (or pin.it) address starting with https://.');
    pinUrl = u.toString();
  }
  const board = (input.board ?? '').trim().slice(0, 200);
  const tracking = copy.pins[pinNo - 1]?.tracking ?? `?utm_source=pinterest&utm_medium=pin&utm_campaign=pin-${pinNo}`;
  const link = safeTracked(listing.external_url, tracking);
  const postedAt = app.clock.now().toISOString();
  app.db.insert('pin_posts', { version_id: versionId, pin_no: pinNo, listing_id: listing.listing_id, board, link, pin_url: pinUrl, posted_at: postedAt });
  audit(app.db, actor, 'pin.marked_posted', 'version', versionId, { pinNo, listingId: listing.listing_id, board, link, pinUrl });
  return pinQueue(app, 'all').find((p) => p.versionId === versionId)!.pins.find((p) => p.pinNo === pinNo)!;
}

/** Undo "Mark posted". It does not touch the pin on Pinterest. */
export function unmarkPinPosted(app: AppContext, versionId: string, pinNo: number, actor: AuditActor = 'user'): void {
  const row = app.db.get('SELECT 1 FROM pin_posts WHERE version_id = ? AND pin_no = ?', versionId, pinNo);
  if (!row) throw notFound('Posted pin', `${versionId} #${pinNo}`);
  app.db.run('DELETE FROM pin_posts WHERE version_id = ? AND pin_no = ?', versionId, pinNo);
  audit(app.db, actor, 'pin.unmarked_posted', 'version', versionId, { pinNo });
}
