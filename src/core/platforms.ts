/*
 * Every place something can be posted, for the Live tab (Listings & posting → Live). This is wider than
 * core/marketplaces.ts: that list is the shops the factory writes listings for, this one only names where a thing is up.
 * The owner picked these on 2026-12-30. Any other platform can be typed in by name and needs no change here.
 *
 * No imports: the web screens read this file too.
 */
export interface Platform {
  id: string;
  name: string;
  /** 'shop' sells the item, 'traffic' only sends people to it. */
  kind: 'shop' | 'traffic';
  /** Host names its links use. Null when sellers can use their own web address there, so a link can't be checked. */
  hosts: RegExp | null;
}

export const PLATFORMS: Platform[] = [
  { id: 'gumroad', name: 'Gumroad', kind: 'shop', hosts: null },
  { id: 'etsy', name: 'Etsy', kind: 'shop', hosts: /(^|\.)etsy\.com$/i },
  { id: 'promptbase', name: 'PromptBase', kind: 'shop', hosts: /(^|\.)promptbase\.com$/i },
  { id: 'tpt', name: 'Teachers Pay Teachers', kind: 'shop', hosts: /(^|\.)teacherspayteachers\.com$/i },
  { id: 'payhip', name: 'Payhip', kind: 'shop', hosts: null },
  { id: 'pinterest', name: 'Pinterest', kind: 'traffic', hosts: /(^|\.)pinterest\.[a-z.]{2,6}$|^pin\.it$/i },
  { id: 'tumblr', name: 'Tumblr', kind: 'traffic', hosts: null },
];

export function platformById(id: string): Platform | undefined {
  return PLATFORMS.find((p) => p.id === id);
}

/** The id for what the owner picked or typed: "Teachers Pay Teachers", "TPT" and "tpt" are one platform. */
export function platformKey(input: string): string {
  const t = input.trim().replace(/\s+/g, ' ');
  const low = t.toLowerCase();
  return PLATFORMS.find((p) => p.id === low || p.name.toLowerCase() === low)?.id ?? t;
}

export function platformName(key: string): string {
  return platformById(key)?.name ?? key;
}

/** Which named platform a link is on, by its host name alone. */
export function platformOfUrl(url: string): string | null {
  let host: string;
  try { host = new URL(url).hostname; } catch { return null; }
  if (/(^|\.)gumroad\.com$/i.test(host)) return 'gumroad';
  if (/(^|\.)payhip\.com$/i.test(host)) return 'payhip';
  if (/(^|\.)tumblr\.com$/i.test(host)) return 'tumblr';
  return PLATFORMS.find((p) => p.hosts?.test(host))?.id ?? null;
}

/** A link without the parts that don't change what it points at, so the same page is never listed twice. */
export function linkKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.toLowerCase().replace(/^www\./, '')}${u.pathname.replace(/\/+$/, '').toLowerCase()}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

/** The product part of a Gumroad link ("abc" in https://shop.gumroad.com/l/abc?x=1), or null. */
export function gumroadSlug(url: string | null | undefined): string | null {
  if (!url) return null;
  try { return new URL(url).pathname.match(/^\/l\/([^/]+)/)?.[1].toLowerCase() ?? null; } catch { return null; }
}
