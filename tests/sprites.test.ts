// 2D pixel sprites with a Unity package (owner, 2026-12-05, item 9): the PNG writer and reader agree, sprites are the
// same for the same seed and have see-through backgrounds, the .unitypackage is a real tar.gz in Unity's layout, the
// sheet's .meta slices from the bottom (Unity counts rows upwards), and a whole pack goes through the factory.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { blank, blit, decodePng, encodePng, scaleNearest } from '../src/engine/generation/png.ts';
import { SPRITE_CELL, SPRITE_KINDS, RETRO_PALETTE, generateSprite } from '../src/engine/generation/sprites.ts';
import { colourCount, decodePixels, encodePixels, isPixelError } from '../src/engine/generation/pixels.ts';
import { POSES, makePose } from '../src/engine/generation/poses.ts';
import { createDrawnPack, previewPoses, previewRedraw, readSpritePack } from '../src/engine/sprites/studio.ts';
import { editVersion } from '../src/engine/approval/service.ts';
import { madeBy } from '../src/engine/provenance/origin.ts';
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

test('sprite pixels as text round-trip exactly, and bad text says what is wrong', () => {
  for (const style of ['8-bit', '16-bit'] as const) {
    const img = generateSprite('robot', 5, style).image;
    const text = encodePixels(img);
    const back = decodePixels(text);
    assert.ok(!isPixelError(back));
    assert.deepEqual([...(back as typeof img).data], [...img.data], style);
  }
  const ok = decodePixels('2x1;ff0000;0.');
  assert.ok(!isPixelError(ok) && ok.data[3] === 255 && ok.data[7] === 0);
  assert.match((decodePixels('2x2;ff0000;0.') as { error: string }).error, /2 pixels for a 2 × 2 sprite \(needs 4\)/);
  assert.match((decodePixels('1x1;ff0000;1') as { error: string }).error, /only 1 colour/);
  assert.match((decodePixels('nonsense') as { error: string }).error, /format/);
});

test('8-bit sprites are 16 × 16 in exactly 3 colours from the shared palette; 16-bit are 32 × 32 within 15', () => {
  for (const kind of SPRITE_KINDS) for (const seed of [1, 2, 3]) {
    const a = generateSprite(kind, seed, '8-bit');
    assert.equal(a.image.width, 16);
    assert.equal(colourCount(a.image), 3, `${kind} ${seed}`);
    for (let i = 0; i < 256; i++) {
      if (!a.image.data[i * 4 + 3]) continue;
      const hex = [...a.image.data.subarray(i * 4, i * 4 + 3)].map((v) => v.toString(16).padStart(2, '0')).join('');
      assert.ok(RETRO_PALETTE.includes(hex), `${hex} is in the retro palette`);
    }
    const b = generateSprite(kind, seed, '16-bit');
    assert.equal(b.image.width, 32);
    assert.ok(colourCount(b.image) <= 15 && colourCount(b.image) >= 5, `${kind} ${seed}: ${colourCount(b.image)} colours`);
    for (const [x, y] of [[0, 0], [31, 0], [0, 31], [31, 31]]) assert.equal(b.image.data[(y * 32 + x) * 4 + 3], 0);
  }
});

test('poses move the sprite\'s own pixels: the right number of frames, same size, no new colours', () => {
  const counts = { idle: 2, walk: 4, jump: 3, hurt: 2, attack: 3 }; // each pose is a whole loop
  for (const style of ['8-bit', '16-bit'] as const) {
    const img = generateSprite('creature', 77, style).image;
    const own = new Set<string>();
    for (let i = 0; i < img.width * img.height; i++) if (img.data[i * 4 + 3]) own.add([...img.data.subarray(i * 4, i * 4 + 3)].join());
    for (const pose of POSES) {
      const frames = makePose(img, pose);
      assert.equal(frames.length, counts[pose], `${style} ${pose}`);
      for (const f of frames) {
        assert.equal(f.width, img.width);
        assert.ok(colourCount(f) > 0, `${style} ${pose}: a frame is not empty`);
        for (let i = 0; i < f.width * f.height; i++) if (f.data[i * 4 + 3]) assert.ok(own.has([...f.data.subarray(i * 4, i * 4 + 3)].join()), `${style} ${pose}: only the sprite's own colours`);
      }
    }
  }
  assert.equal(previewPoses(encodePixels(generateSprite('gem', 1).image)).length, POSES.length);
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

  test('the studio: a redraw, a hand edit and poses on a 16-bit pack become a new version that passes QA and ships the strips', async () => {
    const made = createProduct(app, { productType: 'pixel-sprites', params: { style: '16-bit', spriteKind: 'robot', sprites: 4, pixelScale: 2, sheetColumns: 4 } });
    startPipeline(app, made.version.id, { marketplaces: ['etsy'] });
    await idle(app);
    const pack = readSpritePack(app, made.version.id);
    assert.equal(pack.cell, 32);
    assert.equal(pack.sprites.length, 4);
    assert.deepEqual(pack.sprites.map((x) => x.from), ['app', 'app', 'app', 'app']);
    const fresh = generateSprite('robot', 0, '16-bit'); // not the pack's: just a check the px really is the drawn PNG
    assert.notEqual(pack.sprites[0].px, encodePixels(fresh.image));
    const r1 = previewRedraw(app, made.version.id, 1, 1);
    assert.equal(r1.px, previewRedraw(app, made.version.id, 1, 1).px, 'a redraw is repeatable');
    assert.notEqual(r1.px, pack.sprites[1].px, 'and different from before');
    // Edit sprite 0 by hand: blank its top-left 4 × 4 corner area into one colour block.
    const g = decodePixels(pack.sprites[0].px) as ReturnType<typeof generateSprite>['image'];
    for (let y = 12; y < 16; y++) for (let x = 12; x < 16; x++) g.data.set([255, 0, 0, 255], (y * 32 + x) * 4);
    const edited = encodePixels(g);
    const walk = previewPoses(pack.sprites[2].px, ['walk'])[0];
    const content = { ...pack.content, art: [{ px: edited, from: 'edited' }, null, null, null], reroll: [null, 1, null, null], animations: [{ sprite: 2, pose: 'walk', name: 'walk', frames: walk.frames }] };
    const { newVersionId } = editVersion(app, made.version.id, { content, note: 'studio' });
    await idle(app);
    const v = getVersion(app.db, newVersionId);
    assert.notEqual(v.status, 'failed', v.error ?? '');
    const failed = app.db.all<{ check_code: string; message: string }>("SELECT r.check_code, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.passed = 0 AND r.severity = 'hard'", newVersionId);
    assert.deepEqual(failed, []);
    const after = readSpritePack(app, newVersionId);
    assert.equal(after.sprites[0].px, edited, 'the hand edit is what was drawn');
    assert.equal(after.sprites[0].from, 'edited');
    assert.equal(after.sprites[1].px, r1.px, 'the redraw is what was drawn');
    const names = app.db.all<{ rel_path: string }>('SELECT rel_path FROM assets WHERE version_id = ?', newVersionId).map((f) => f.rel_path.split('/').pop()!);
    assert.ok(names.some((n) => /^anim-01-.*-walk\.png$/.test(n)), 'the walk strip');
    assert.ok(names.some((n) => /^anim-01-.*-walk\.png\.meta$/.test(n)), 'with its Unity slicing');
    const strip = app.db.get<{ width_px: number; height_px: number }>("SELECT width_px, height_px FROM assets WHERE version_id = ? AND rel_path LIKE '%anim-01-%' AND rel_path LIKE '%.png'", newVersionId)!;
    assert.deepEqual({ ...strip }, { width_px: 4 * 64, height_px: 64 });
    const prov = app.db.all<{ role: string; provenance: string }>('SELECT role, provenance FROM assets WHERE version_id = ?', newVersionId);
    assert.equal(madeBy(v.content_provenance, prov), 'app', 'editing an app-drawn sprite keeps its maker');
  });

  test('a pack drawn from blank grids is Human-made, drawn exactly as given, and passes QA', async () => {
    const one = '16x16;222222,ffcc00;' + '.'.repeat(16 * 4) + ('....' + '0'.repeat(8) + '....').repeat(8) + ('....' + '1'.repeat(8) + '....').repeat(4);
    assert.ok(!isPixelError(decodePixels(one)));
    assert.throws(() => createDrawnPack(app, { style: '16-bit', sprites: [{ name: 'Gold Box', px: one }] }), /16 × 16; 16-bit sprites are 32 × 32/);
    const r = createDrawnPack(app, { style: '8-bit', title: 'My Boxes', sprites: [{ name: 'Gold Box', px: one }, { name: 'Gold Box Two', px: one }] });
    await idle(app);
    const v = getVersion(app.db, r.versionId);
    assert.notEqual(v.status, 'failed', v.error ?? '');
    const failed = app.db.all<{ check_code: string; message: string }>("SELECT r.check_code, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.passed = 0 AND r.severity = 'hard'", r.versionId);
    assert.deepEqual(failed, []);
    const pack = readSpritePack(app, r.versionId);
    assert.equal(pack.sprites.length, 2);
    assert.deepEqual(pack.sprites.map((x) => x.from), ['drawn', 'drawn']);
    assert.equal(pack.sprites[0].px, one);
    const prov = app.db.all<{ role: string; provenance: string }>('SELECT role, provenance FROM assets WHERE version_id = ?', r.versionId);
    assert.equal(madeBy(v.content_provenance, prov), 'human');
  });

  test('colours per sprite is the owner\'s setting: 8 by default in 8-bit, 15 in 16-bit, and a pack can set its own', async () => {
    const mk = async (params: Record<string, unknown>) => {
      const made = createProduct(app, { productType: 'pixel-sprites', params: { sprites: 4, sheetColumns: 4, pixelScale: 1, ...params } });
      startPipeline(app, made.version.id, { marketplaces: ['etsy'] });
      await idle(app);
      return { id: made.version.id, pack: readSpritePack(app, made.version.id) };
    };
    assert.equal((await mk({ style: '8-bit' })).pack.colourLimit, 8);
    assert.equal((await mk({ style: '16-bit' })).pack.colourLimit, 15);
    const custom = await mk({ style: '8-bit', colourLimit: 4 });
    assert.equal(custom.pack.colourLimit, 4);
    // Paint a sprite with 5 colours: QA warns (a warning, not a failure) and names the limit.
    const g = decodePixels(custom.pack.sprites[0].px) as ReturnType<typeof generateSprite>['image'];
    [[255, 0, 0], [0, 255, 0], [0, 0, 255], [255, 255, 0], [255, 0, 255]].forEach((c, i) => g.data.set([...c, 255], (6 * 16 + 4 + i) * 4));
    const { newVersionId } = editVersion(app, custom.id, { content: { ...custom.pack.content, art: [{ px: encodePixels(g), from: 'edited' }, null, null, null] }, note: 'many colours' });
    await idle(app);
    const warn = app.db.get<{ passed: number; severity: string; message: string }>("SELECT r.passed, r.severity, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.check_code = 'sprite_colours'", newVersionId)!;
    assert.deepEqual({ passed: warn.passed, severity: warn.severity }, { passed: 0, severity: 'warning' });
    assert.match(warn.message, /More than 4 colours/);
    assert.notEqual(getVersion(app.db, newVersionId).status, 'qa_failed', 'more colours never blocks a pack');
  });
}

