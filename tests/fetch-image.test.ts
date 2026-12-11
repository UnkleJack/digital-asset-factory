import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fetchImage, guardedFetch, guardedLookup, privateAddress } from '../src/engine/references/fetchImage.ts';

// Pictures dragged in from web pages arrive as links; the app fetches them with guard rails.

const PUBLIC = 'http://93.184.216.34';
const reply = (body: BodyInit | null, init: ResponseInit) => async () => new Response(body, init);

test('a public picture link is fetched with its file name', async () => {
  const png = Buffer.from([0x89, 0x50, 0x4e, 0x47, 1, 2, 3]);
  const f = await fetchImage(`${PUBLIC}/art/cat%20drawing.png?x=1`, reply(png, { status: 200, headers: { 'content-type': 'image/png' } }) as typeof fetch);
  assert.equal(f.fileName, 'cat drawing.png');
  assert.equal(f.contentType, 'image/png');
  assert.deepEqual(f.bytes, png);
});

test('links to this computer or a private network are refused, even after a redirect', async () => {
  for (const u of ['http://127.0.0.1:4317/api/settings', 'http://192.168.1.5/x.png', 'http://[::1]/x.png', 'http://169.254.169.254/latest', 'file:///etc/passwd']) {
    await assert.rejects(fetchImage(u, reply('x', { status: 200 }) as typeof fetch), Error, u);
  }
  await assert.rejects(fetchImage(`${PUBLIC}/a.png`, reply(null, { status: 302, headers: { location: 'http://10.0.0.2/a.png' } }) as typeof fetch), /private network/);
});

test('a web page instead of a picture gets a clear message', async () => {
  await assert.rejects(fetchImage(`${PUBLIC}/gallery`, reply('<html>', { status: 200, headers: { 'content-type': 'text/html' } }) as typeof fetch), /not a picture/);
});

// Alert found on 2026-12-06: IPv4 written inside IPv6 slipped past the "not this computer" check.

test('the private-address check reads IPv4 hidden inside IPv6, in every way of writing it', () => {
  const blocked = [
    '127.0.0.1', '10.1.2.3', '169.254.169.254', '192.168.0.9', '172.16.0.1', '100.64.0.1', '0.0.0.0', '224.0.0.1', '198.18.0.1',
    '::1', '::', 'fe80::1', 'fd12:3456::1', 'fc00::1', 'ff02::1',
    '::ffff:127.0.0.1', '::ffff:7f00:1', '0:0:0:0:0:ffff:7f00:1', '::ffff:10.0.0.5', '::ffff:169.254.169.254', '::ffff:c0a8:101',
    '::127.0.0.1', '64:ff9b::7f00:1', '2002:7f00:1::', '[::ffff:127.0.0.1]', '::FFFF:7F00:1', 'not an address',
  ];
  for (const ip of blocked) assert.equal(privateAddress(ip), true, ip);
  const allowed = ['93.184.216.34', '8.8.8.8', '2606:4700:4700::1111', '::ffff:93.184.216.34', '::ffff:5db8:d822', '64:ff9b::5db8:d822'];
  for (const ip of allowed) assert.equal(privateAddress(ip), false, ip);
});

test('IPv6-written links to this computer are refused before anything is fetched', async () => {
  for (const u of ['http://[::ffff:127.0.0.1]:4317/api/settings', 'http://[::ffff:7f00:1]/x.png', 'http://[::ffff:169.254.169.254]/latest/meta-data', 'http://[0:0:0:0:0:ffff:c0a8:101]/x.png']) {
    let called = false;
    const fake = (async () => { called = true; return new Response('x'); }) as typeof fetch;
    await assert.rejects(fetchImage(u, fake), /private network/, u);
    assert.equal(called, false, `${u} must not be fetched`);
  }
});

test('the connection itself refuses a name that leads to this computer, whatever the first check saw', async () => {
  // "localhost" stands in for a hostile name that answers with a private address when connected to.
  const lookedUp = await new Promise<NodeJS.ErrnoException | null>((resolve) => guardedLookup('localhost', {}, (err) => resolve(err)));
  assert.equal(lookedUp?.code, 'EPRIVATE');
  // The same refusal through a real request, with nothing listening to receive it.
  await assert.rejects(guardedFetch('http://localhost:9/x.png'), (e: NodeJS.ErrnoException) => e.code === 'EPRIVATE');
  // A public address passes the lookup (an address typed out needs no network to look up).
  const ok = await new Promise<string | undefined>((resolve) => guardedLookup('93.184.216.34', {}, (_e, address) => resolve(address as string)));
  assert.equal(ok, '93.184.216.34');
});
