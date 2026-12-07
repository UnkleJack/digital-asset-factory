import { lookup } from 'node:dns/promises';
import { lookup as lookupWithCallback } from 'node:dns';
import { request as httpRequest, type IncomingMessage } from 'node:http';
import { request as httpsRequest } from 'node:https';
import { isIP } from 'node:net';
import { Readable } from 'node:stream';
import { AppError } from '../../core/errors.ts';

/*
 * Fetches a picture that was dragged in from a web page (browsers hand over its link, not a file).
 * Only public http(s) addresses, a size cap, a timeout, and the answer must be an image.
 *
 * "Public" is checked twice: on the link before it is used (and on every redirect), and again on the
 * address the connection really goes to (`guardedLookup`). The second check closes the gap where a
 * hostile web address answers with a public address when asked once and a private one when connected to.
 */

export const MAX_FETCH_BYTES = 15 * 1024 * 1024;

/** The eight 16-bit groups of an IPv6 address, or null if it is not one. Handles `::` and a dotted IPv4 tail. */
function ipv6Groups(v: string): number[] | null {
  let s = v;
  const tail = s.match(/(\d+\.\d+\.\d+\.\d+)$/);
  if (tail) {
    const p = tail[1].split('.').map(Number);
    if (p.some((n) => n > 255)) return null;
    s = s.slice(0, s.length - tail[1].length) + ((p[0] << 8) | p[1]).toString(16) + ':' + ((p[2] << 8) | p[3]).toString(16);
  }
  const halves = s.split('::');
  if (halves.length > 2) return null;
  const head = halves[0] ? halves[0].split(':') : [];
  const rest = halves.length === 2 && halves[1] ? halves[1].split(':') : [];
  const fill = 8 - head.length - rest.length;
  if (halves.length === 2 ? fill < 1 : fill !== 0) return null;
  const groups = [...head, ...Array(halves.length === 2 ? fill : 0).fill('0'), ...rest].map((g) => parseInt(g, 16));
  return groups.length === 8 && groups.every((g) => g >= 0 && g <= 0xffff) ? groups : null;
}

/** True for an address that is this computer or a private, reserved or unroutable network. Anything it cannot read counts as private. */
export function privateAddress(ip: string): boolean {
  const v = ip.toLowerCase().replace(/^\[|\]$/g, '');
  const kind = isIP(v);
  if (kind === 6) {
    const g = ipv6Groups(v);
    if (!g) return true;
    const v4 = (hi: number, lo: number) => `${hi >> 8}.${hi & 255}.${lo >> 8}.${lo & 255}`;
    // IPv4 written inside IPv6 is judged as that IPv4 address: ::ffff:127.0.0.1, ::ffff:7f00:1, ::127.0.0.1,
    // the NAT64 form 64:ff9b::a.b.c.d and the 6to4 form 2002:aabb:ccdd::.
    if (g.slice(0, 5).every((x) => x === 0) && g[5] === 0xffff) return privateAddress(v4(g[6], g[7]));
    if (g.slice(0, 6).every((x) => x === 0)) return privateAddress(v4(g[6], g[7]));
    if (g[0] === 0x64 && g[1] === 0xff9b && g.slice(2, 6).every((x) => x === 0)) return privateAddress(v4(g[6], g[7]));
    if (g[0] === 0x2002) return privateAddress(v4(g[1], g[2]));
    return (g[0] & 0xfe00) === 0xfc00 // unique local fc00::/7
      || (g[0] & 0xffc0) === 0xfe80 // link local fe80::/10
      || (g[0] & 0xffc0) === 0xfec0 // old site local fec0::/10
      || (g[0] >> 8) === 0xff; // multicast
  }
  if (kind !== 4) return true;
  const [a, b, c] = v.split('.').map(Number);
  return a === 10 || a === 127 || a === 0 || (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) || (a === 100 && b >= 64 && b <= 127)
    || (a === 192 && b === 0 && c === 0) || (a === 198 && (b === 18 || b === 19)) || a >= 224;
}

const bad = (message: string) => new AppError('bad_request', message, { httpStatus: 400, errorClass: 'permanent' });
const PRIVATE_MESSAGE = 'Links to this computer or a private network are not fetched.';

/**
 * The address lookup the connection itself uses. It refuses the connection when the name leads to any private
 * address, so the check cannot be sidestepped by an answer that changes between the first look and the connect.
 */
export function guardedLookup(
  hostname: string,
  options: { all?: boolean; family?: number; hints?: number },
  callback: (err: NodeJS.ErrnoException | null, address?: string | { address: string; family: number }[], family?: number) => void,
): void {
  lookupWithCallback(hostname, { ...options, all: true }, (err, found) => {
    if (err) return callback(err);
    const list = found as unknown as { address: string; family: number }[];
    if (!list.length || list.some((a) => privateAddress(a.address))) {
      return callback(Object.assign(new Error(PRIVATE_MESSAGE), { code: 'EPRIVATE' }));
    }
    return options.all ? callback(null, list) : callback(null, list[0].address, list[0].family);
  });
}

/** A `fetch` that never follows redirects and only connects to public addresses (see `guardedLookup`). */
export const guardedFetch = ((input: string | URL, init: { signal?: AbortSignal; headers?: Record<string, string> } = {}): Promise<Response> =>
  new Promise((resolve, reject) => {
    const url = new URL(String(input));
    const send = url.protocol === 'https:' ? httpsRequest : httpRequest;
    const req = send(url, { method: 'GET', headers: init.headers, signal: init.signal, lookup: guardedLookup as never }, (res: IncomingMessage) => {
      const headers = new Headers();
      for (const [k, v] of Object.entries(res.headers)) for (const one of Array.isArray(v) ? v : v === undefined ? [] : [v]) headers.append(k, one);
      const status = res.statusCode ?? 502;
      const noBody = status === 204 || status === 205 || status === 304;
      if (noBody) res.resume();
      resolve(new Response(noBody ? null : (Readable.toWeb(res) as ReadableStream), { status, headers }));
    });
    req.on('error', reject);
    req.end();
  })) as unknown as typeof fetch;

async function checkUrl(raw: string): Promise<URL> {
  let url: URL;
  try { url = new URL(raw); } catch { throw bad('That is not a web address.'); }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') throw bad('Only http and https links can be fetched.');
  const host = url.hostname.replace(/^\[|\]$/g, '');
  const addrs = isIP(host) ? [{ address: host }] : await lookup(host, { all: true }).catch(() => { throw bad(`Could not find ${host}.`); });
  if (addrs.some((a) => privateAddress(a.address))) throw bad(PRIVATE_MESSAGE);
  return url;
}

export interface Fetched { bytes: Buffer; contentType: string; fileName: string }

/** Downloads the picture at `raw`, following up to 3 redirects (each one re-checked). */
export async function fetchImage(raw: string, fetcher: typeof fetch = guardedFetch): Promise<Fetched> {
  let url = await checkUrl(raw);
  for (let hop = 0; hop < 4; hop++) {
    const res = await fetcher(url, { redirect: 'manual', signal: AbortSignal.timeout(20_000), headers: { accept: 'image/*,*/*;q=0.5', 'user-agent': 'Mozilla/5.0 (AssetFoundry image import)' } })
      .catch((err: { code?: string }) => { throw bad(err?.code === 'EPRIVATE' ? PRIVATE_MESSAGE : `Could not reach ${url.hostname}.`); });
    if (res.status >= 300 && res.status < 400 && res.headers.get('location')) {
      url = await checkUrl(new URL(res.headers.get('location')!, url).toString());
      continue;
    }
    if (!res.ok) throw bad(`${url.hostname} answered ${res.status}.`);
    const contentType = (res.headers.get('content-type') ?? '').split(';')[0].trim().toLowerCase();
    if (contentType && !contentType.startsWith('image/') && contentType !== 'application/octet-stream') throw bad(`That link is a ${contentType} page, not a picture. Try dragging the picture itself, or right-click it and copy the image address.`);
    if (Number(res.headers.get('content-length') ?? 0) > MAX_FETCH_BYTES) throw bad('That picture is larger than 15 MB.');
    const chunks: Buffer[] = [];
    let size = 0;
    for await (const c of res.body ?? []) {
      size += c.length;
      if (size > MAX_FETCH_BYTES) throw bad('That picture is larger than 15 MB.');
      chunks.push(Buffer.from(c));
    }
    const last = decodeURIComponent(url.pathname.split('/').pop() ?? '').replace(/[^\w.\- ]/g, '').slice(0, 120);
    return { bytes: Buffer.concat(chunks), contentType: contentType || 'application/octet-stream', fileName: last || `${url.hostname}-image` };
  }
  throw bad('Too many redirects.');
}
