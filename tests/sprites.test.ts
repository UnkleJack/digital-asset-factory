// 2D pixel sprites with a Unity package (owner, 2026-12-05, item 9): the PNG writer and reader agree, sprites are the
// same for the same seed and have see-through backgrounds, the .unitypackage is a real tar.gz in Unity's layout, the
// sheet's .meta slices from the bottom (Unity counts rows upwards), and a whole pack goes through the factory.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { blank, blit, decodePng, encodePng, scaleNearest } from '../src/engine/generation/png.ts';
import { SPRITE_CELL, SPRITE_KINDS, generateSprite } from '../src/engine/generation/sprites.ts';
import { sheetMeta, spriteMeta, tar, unityGuid, unityPackage } from '../src/engine/packaging/unity.ts';
import { unknownWords } from '../src/engine/qa/spelling.ts';
import { SPRITE_NAMES } from '../src/engine/producttypes/library.ts';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { getVersion } from '../src/db/repos.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

/** Reads a plain tar: name, type and contents of each entry (enough to check our own writer). */
function readTar(buf: Buffer): { name: string; type: string; data: Buffer }[] {
  const out: { name: string; type: string; data: Buffer }[] = [];
  let off = 0;
  while (off + 512 <= buf.length) {
    const h = buf.subarray(off, off + 512);
    if (h.every((b) => b === 0)) break;
    const name = h.subarray(0, 100).toString('utf8').replace(/\0.*$/s, '');
    const size = parseInt(h.subarray(124, 136).toString('utf8').replace(/\0.*$/s, '').trim() || '0', 8);
    const type = String.fromCharCode(h[156]);
    // the stored checksum matches the header summed with the checksum field read as spaces
    const copy = Buffer.from(h); copy.fill(0x20, 148, 156);
    const sum = copy.reduce((s, b) => s + b, 0);
    assert.equal(parseInt(h.subarray(148, 154).toString('utf8'), 8), sum, `checksum of ${name}`);
    out.push({ name, type, data: buf.subarray(off + 512, off + 512 + size) });
    off += 512 + Math.ceil(size / 512) * 512;
  }
  return out;
}

test('a PNG written by the app reads back pixel for pixel, scaling and pasting keep pixels sharp', () => {
  const img = blank(3, 2);
  img.data.set([255, 0, 0, 255, 0, 255, 0, 128, 0, 0, 255, 0, 10, 20, 30, 255, 40, 50, 60, 255, 70, 80, 90, 1]);
  const png = encodePng(img);
  assert.deepEqual([...png.subarray(0, 8)], [137, 80, 78, 71, 13, 10, 26, 10], 'PNG signature');
  const back = decodePng(png)!;
  assert.equal(back.width, 3); assert.equal(back.height, 2);
  assert.deepEqual([...back.data], [...img.data]);
  const big = scaleNearest(img, 4);
  assert.equal(big.width, 12); assert.equal(big.height, 8);
  assert.deepEqual([...big.data.subarray(0, 4)], [255, 0, 0, 255]);
  assert.deepEqual([...big.data.subarray(3 * 4, 3 * 4 + 4)], [255, 0, 0, 255], 'pixel 3 still the first source pixel');
  assert.deepEqual([...big.data.subarray(4 * 4, 4 * 4 + 4)], [0, 255, 0, 128], 'pixel 4 is the second source pixel');
  const canvas = blank(20, 20);
  blit(canvas, big, 5, 6);
  assert.deepEqual([...canvas.data.subarray((6 * 20 + 5) * 4, (6 * 20 + 5) * 4 + 4)], [255, 0, 0, 255]);
  assert.equal(canvas.data[3], 0, 'untouched corner stays transparent');
  assert.equal(decodePng(Buffer.from('not a png')), null);
});

test('sprites are the same for the same seed, differ between seeds, and have see-through backgrounds', () => {
  for (const kind of SPRITE_KINDS) {
    const a = generateSprite(kind, 42), b = generateSprite(kind, 42), c = generateSprite(kind, 43);
    assert.equal(a.image.width, SPRITE_CELL); assert.equal(a.image.height, SPRITE_CELL);
    assert.deepEqual([...a.image.data], [...b.image.data], `${kind}: same seed, same sprite`);
    assert.notDeepEqual([...a.image.data], [...c.image.data], `${kind}: new seed, new sprite`);
    const alpha = (x: number, y: number) => a.image.data[(y * SPRITE_CELL + x) * 4 + 3];
    for (const [x, y] of [[0, 0], [15, 0], [0, 15], [15, 15]]) assert.equal(alpha(x, y), 0, `${kind}: corner ${x},${y} transparent`);
    let solid = 0;
    for (let i = 3; i < a.image.data.length; i += 4) {
      assert.ok(a.image.data[i] === 0 || a.image.data[i] === 255, `${kind}: alpha is all or nothing (pixel art)`);
      if (a.image.data[i] === 255) solid++;
    }
    assert.ok(solid >= 20, `${kind}: ${solid} solid pixels`);
  }
});

test('sprite names come from the library and pass the spell check', () => {
  for (const kind of SPRITE_KINDS) {
    const words = [...SPRITE_NAMES[kind].adjectives, ...SPRITE_NAMES[kind].nouns];
    assert.ok(SPRITE_NAMES[kind].adjectives.length >= 8 && SPRITE_NAMES[kind].nouns.length >= 8, `${kind}: enough names`);
    assert.deepEqual(unknownWords(words, []), [], kind);
  }
});

test('the .unitypackage is a gzipped tar in Unity layout: a folder per GUID with asset, asset.meta and pathname', () => {
  const png = encodePng(scaleNearest(generateSprite('gem', 1).image, 4));
  const g1 = unityGuid('pack:1:a.png'), g2 = unityGuid('pack:1:b.png');
  assert.match(g1, /^[0-9a-f]{32}$/);
  assert.equal(g1, unityGuid('pack:1:a.png'), 'GUIDs are stable, so re-importing updates instead of duplicating');
  assert.notEqual(g1, g2);
  const pkg = unityPackage([
    { path: 'Assets/Pack/Sprites/a.png', guid: g1, data: png, meta: spriteMeta(g1, 64) },
    { path: 'Assets/Pack/Sprites/b.png', guid: g2, data: png, meta: spriteMeta(g2, 64) },
  ]);
  assert.deepEqual([...pkg.subarray(0, 2)], [0x1f, 0x8b], 'gzip');
  const entries = readTar(gunzipSync(pkg));
  assert.deepEqual(entries.map((e) => `${e.type} ${e.name}`), [
    `5 ${g1}/`, `0 ${g1}/asset`, `0 ${g1}/asset.meta`, `0 ${g1}/pathname`,
    `5 ${g2}/`, `0 ${g2}/asset`, `0 ${g2}/asset.meta`, `0 ${g2}/pathname`,
  ]);
  const byName = new Map(entries.map((e) => [e.name, e.data]));
  assert.deepEqual(byName.get(`${g1}/asset`), png);
  assert.equal(byName.get(`${g1}/pathname`)!.toString(), 'Assets/Pack/Sprites/a.png');
  const meta = byName.get(`${g1}/asset.meta`)!.toString();
  assert.match(meta, new RegExp(`^fileFormatVersion: 2\nguid: ${g1}\n`));
  assert.match(meta, /filterMode: 0/, 'point filtering, so pixels stay sharp');
  assert.match(meta, /spritePixelsToUnits: 64/);
  assert.match(meta, /textureType: 8/, 'imported as a sprite');
  assert.match(meta, /textureCompression: 0/, 'no compression blur');
  // tar() alone: odd sizes are padded to 512 and the archive ends with two empty blocks
  const t = tar([{ name: 'x', data: 'abc' }]);
  assert.equal(t.length, 512 + 512 + 1024);
});

test("the sprite sheet's .meta slices every cell, counting rows from the bottom as Unity does", () => {
  const g = unityGuid('sheet');
  const meta = sheetMeta(g, 64, 128, [
    { name: 'top-left', x: 0, y: 0, width: 64, height: 64 },
    { name: 'bottom-left', x: 0, y: 64, width: 64, height: 64 },
  ]);
  assert.match(meta, /spriteMode: 2/, 'multiple sprites');
  const rect = (name: string) => {
    const i = meta.indexOf(`name: ${name}`);
    assert.ok(i >= 0, name);
    const m = /rect:\s*\n\s*serializedVersion: 2\s*\n\s*x: (\d+)\s*\n\s*y: (\d+)\s*\n\s*width: (\d+)\s*\n\s*height: (\d+)/.exec(meta.slice(i));
    assert.ok(m, `rect for ${name}`);
    return m!.slice(1).map(Number);
  };
  assert.deepEqual(rect('top-left'), [0, 64, 64, 64]);
  assert.deepEqual(rect('bottom-left'), [0, 0, 64, 64]);
});

describeFactory();
function describeFactory() {
  let app: App;
  let worker: Worker;
  before(() => {
    app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
    app.settings.update('scheduler', { retryBaseSeconds: 1 });
    worker = createWorker(app);
    worker.start();
  });
  after(async () => {
    await worker.stop();
    await app.close();
  });

  test('a mixed sprite pack goes through the factory: PNGs, sheet, .meta files, a Unity package and a passing QA', async () => {
    const made = createProduct(app, { productType: 'pixel-sprites', params: { spriteKind: 'mixed', sprites: 10, pixelScale: 2, sheetColumns: 4 } });
    startPipeline(app, made.version.id, { marketplaces: ['etsy'] });
    await idle(app);
    const v = getVersion(app.db, made.version.id);
    assert.notEqual(v.status, 'failed', v.error ?? '');
    const failed = app.db.all<{ check_code: string; message: string }>(
      "SELECT r.check_code, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.passed = 0 AND r.severity = 'hard'", v.id);
    assert.deepEqual(failed, []);
    const passed = app.db.all<{ check_code: string }>(
      "SELECT r.check_code FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.passed = 1", v.id).map((r) => r.check_code);
    for (const code of ['sprite_png', 'sprite_sheet', 'artwork_count']) assert.ok(passed.includes(code), `${code} ran and passed`);
    const names = app.db.all<{ rel_path: string }>('SELECT rel_path FROM assets WHERE version_id = ?', v.id).map((f) => f.rel_path.split('/').pop()!);
    assert.equal(names.filter((n) => /^sprite-\d\d-.*\.png$/.test(n)).length, 10, 'ten sprite PNGs');
    assert.equal(names.filter((n) => /^sprite-\d\d-.*\.png\.meta$/.test(n)).length, 10, 'a .meta beside each');
    assert.ok(names.includes('sprite-sheet.png') && names.includes('sprite-sheet.png.meta'));
    assert.equal(names.filter((n) => n.endsWith('.unitypackage')).length, 1);
  });
}
