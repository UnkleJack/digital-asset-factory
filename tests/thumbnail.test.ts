import { test } from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { drawIcon, encodePng as encodeSquare } from '../src/ops/macIcon.ts';
import { decodePng, encodePng, makeThumbnail, resize } from '../src/storage/thumbnail.ts';

// Library thumbnails: small copies of page previews, made without an image library.

test('a large RGBA PNG shrinks to the asked width, keeps its shape and gets much smaller', () => {
  const src = encodeSquare(drawIcon());
  const thumb = makeThumbnail(src, 128);
  assert.ok(thumb);
  const img = decodePng(thumb);
  assert.equal(img?.width, 128);
  assert.equal(img?.height, 128);
  assert.ok(thumb.length < src.length / 4, `thumbnail ${thumb.length} bytes vs original ${src.length}`);
});

test('the shrink averages colours and never enlarges', () => {
  const data = new Uint8Array(4 * 2 * 3);
  data.fill(0, 0, 12); // left half black
  data.fill(255, 12); // right half white
  const img = { width: 4, height: 2, channels: 3 as const, data };
  for (let y = 0; y < 2; y++) for (let x = 0; x < 4; x++) data.fill(x < 2 ? 0 : 255, (y * 4 + x) * 3, (y * 4 + x) * 3 + 3);
  const small = resize(img, 2);
  assert.deepEqual([...small.data], [0, 0, 0, 255, 255, 255]);
  assert.equal(resize(img, 10), img);
  const round = decodePng(encodePng(img));
  assert.deepEqual([...round!.data], [...data]);
});

test('files it cannot read give null, so the server falls back to the original', () => {
  assert.equal(makeThumbnail(Buffer.from('not a png'), 100), null);
});

test('the thumb route serves a small cached copy and leaves the original alone', async () => {
  const { bootstrap } = await import('../src/app/bootstrap.ts');
  const { MemorySecretStore } = await import('../src/config/secrets.ts');
  const { buildServer } = await import('../src/server/app.ts');
  const { tempDir } = await import('./helpers.ts');
  const { existsSync } = await import('node:fs');
  const { join } = await import('node:path');
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  const server = await buildServer({ app, worker: null as never, scheduler: null, port: 4397, startedAt: new Date() });
  try {
    const src = encodeSquare(drawIcon());
    const a = app.assets.write('test/preview.png', src, { kind: 'preview_png', role: 'preview', mime: 'image/png' });
    const headers = { host: '127.0.0.1:4397', 'x-daf-client': '1' };
    const r = await server.inject({ method: 'GET', url: `/api/assets/${a.id}/thumb?w=100`, headers });
    assert.equal(r.statusCode, 200);
    assert.equal(r.headers['content-type'], 'image/png');
    assert.equal(decodePng(r.rawPayload)?.width, 100);
    assert.ok(existsSync(join(app.paths.tmpDir, 'thumbs', `${a.id}-w100.png`)));
    assert.deepEqual(app.assets.read(app.assets.get(a.id)), src);
    const again = await server.inject({ method: 'GET', url: `/api/assets/${a.id}/thumb?w=100`, headers });
    assert.deepEqual(again.rawPayload, r.rawPayload);
  } finally {
    await server.close();
    await app.close();
  }
});

// Alert found on 2026-12-06: a small PNG that unpacks to far more than its size says could fill the computer's memory.

function chunk(kind: string, data: Buffer): Buffer {
  const head = Buffer.alloc(8);
  head.writeUInt32BE(data.length, 0);
  head.write(kind, 4, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([head.subarray(4), data])), 0);
  return Buffer.concat([head, data, crc]);
}
function pngWith(width: number, height: number, packed: Buffer): Buffer {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8 bits
  ihdr[9] = 2; // RGB
  return Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), chunk('IHDR', ihdr), chunk('IDAT', packed), chunk('IEND', Buffer.alloc(0))]);
}

test('a PNG that says it is tiny but unpacks to 50 MB is refused, and a damaged one is too', () => {
  const honest = pngWith(100, 100, deflateSync(Buffer.alloc(100 * (100 * 3 + 1))));
  assert.equal(decodePng(honest)?.width, 100, 'an honest picture still reads');
  const bomb = pngWith(100, 100, deflateSync(Buffer.alloc(50_000_000)));
  assert.ok(bomb.length < 100_000, `the bomb is only ${bomb.length} bytes`);
  assert.equal(decodePng(bomb), null);
  assert.equal(makeThumbnail(bomb, 50), null);
  const damaged = pngWith(100, 100, Buffer.from('this is not deflate data at all'));
  assert.equal(decodePng(damaged), null);
});
