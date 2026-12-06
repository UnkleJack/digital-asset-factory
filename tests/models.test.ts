// 3D model packs (owner, 2026-12-05, item 9: "3D means importing and packaging the owner's models, not generating
// them"): files are read for true facts, unreadable ones are refused with the reason, and a pack goes through the
// factory with the models shipped byte for byte, a Unity package, and a contact sheet that passes QA.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { gunzipSync } from 'node:zlib';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { getVersion } from '../src/db/repos.ts';
import { inspectModel } from '../src/engine/models/inspect.ts';
import { createProductFromModels, deleteModel, importModel, listModels } from '../src/engine/models/service.ts';
import { madeBy } from '../src/engine/provenance/origin.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { lineArtPng } from './mockServers.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

/** A real, minimal .glb: one triangle mesh with a material and an animation, built to the glTF 2.0 layout. */
function makeGlb(opts: { version?: number; trimBy?: number; withBin?: boolean } = {}): Buffer {
  const positions = Buffer.alloc(36);
  [0, 0, 0, 2, 0, 0, 0, 3, 1].forEach((v, i) => positions.writeFloatLE(v, i * 4));
  const bin = positions;
  const json = Buffer.from(JSON.stringify({
    asset: { version: '2.0' },
    buffers: [{ byteLength: bin.length }],
    accessors: [{ count: 3, min: [0, 0, 0], max: [2, 3, 1], componentType: 5126, type: 'VEC3' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    materials: [{}], textures: [], animations: [{}],
  }));
  const pad = (b: Buffer, fill: number) => Buffer.concat([b, Buffer.alloc((4 - (b.length % 4)) % 4, fill)]);
  const j = pad(json, 0x20), bn = pad(bin, 0);
  const chunk = (len: number, type: number, data: Buffer) => { const h = Buffer.alloc(8); h.writeUInt32LE(len, 0); h.writeUInt32LE(type, 4); return Buffer.concat([h, data]); };
  const body = Buffer.concat([chunk(j.length, 0x4e4f534a, j), ...(opts.withBin === false ? [] : [chunk(bn.length, 0x004e4942, bn)])]);
  const head = Buffer.alloc(12);
  head.write('glTF', 0, 'latin1');
  head.writeUInt32LE(opts.version ?? 2, 4);
  head.writeUInt32LE(12 + body.length, 8); // the stated length is always the whole file; trimming then cuts it short
  const out = Buffer.concat([head, body]);
  return opts.trimBy ? out.subarray(0, out.length - opts.trimBy) : out;
}

const CUBE_OBJ = Buffer.from(`# cube\nmtllib cube.mtl\n${['0 0 0', '1 0 0', '1 1 0', '0 1 0', '0 0 2', '1 0 2', '1 1 2', '0 1 2'].map((v) => `v ${v}`).join('\n')}\nf 1 2 3 4\nf 5 6 7 8\nf 1 2 6 5\nf 2 3 7 6\nf 3 4 8 7\nf 4 1 5 8\n`);
const fbx = (version = 7400) => { const b = Buffer.alloc(64); b.write('Kaydara FBX Binary  \u0000', 0, 'latin1'); b.writeUInt32LE(version, 23); b.write('model body', 30); return b; };

test('a .glb is read for what is in it: triangles, vertices, materials, animations, size', () => {
  const r = inspectModel(makeGlb(), 'tree.glb');
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.deepEqual({ ...r.stats, notes: [] }, { format: 'glb', triangles: 1, vertices: 3, materials: 1, textures: 0, animations: 1, size: [2, 3, 1], notes: [] });
});

test('an .obj is counted (quads become two triangles) and says its materials are not included', () => {
  const r = inspectModel(CUBE_OBJ, 'crate.obj');
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.stats.triangles, 12);
  assert.equal(r.stats.vertices, 8);
  assert.deepEqual(r.stats.size, [1, 1, 2]);
  assert.match(r.stats.notes[0], /separate \.mtl file/);
});

test('an FBX gets its version and an honest "not inspected"', () => {
  const r = inspectModel(fbx(7500), 'rig.fbx');
  assert.ok(r.ok);
  if (!r.ok) return;
  assert.equal(r.stats.fbxVersion, 7500);
  assert.equal(r.stats.triangles, null);
  assert.match(r.stats.notes[0], /not inspected/);
});

test('files that cannot be sold are refused with the reason', () => {
  const why = (buf: Buffer, name: string) => { const r = inspectModel(buf, name); assert.equal(r.ok, false); return (r as { error: string }).error; };
  assert.match(why(makeGlb({ trimBy: 8 }), 'cut.glb'), /cut short/);
  assert.match(why(makeGlb({ version: 1 }), 'old.glb'), /version 1/);
  assert.match(why(Buffer.from('not a model at all, just words'), 'words.glb'), /glTF header/);
  assert.match(why(Buffer.from('# empty\n'), 'empty.obj'), /no faces/);
  assert.match(why(Buffer.from('hello'), 'x.fbx'), /not look like an FBX/);
  assert.match(why(Buffer.from('x'), 'model.stl'), /Not a \.glb/);
  const external = Buffer.from(JSON.stringify({ asset: { version: '2.0' }, buffers: [{ uri: 'scene.bin' }], meshes: [], accessors: [] }));
  assert.match(why(external, 'scene.gltf'), /separate files \(scene\.bin\)/);
});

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

test('the shelf keeps files as they came, refuses duplicates and unreadable files, and finds what uses a model', () => {
  const glb = makeGlb();
  const a = importModel(app, { fileName: 'Oak_Tree.glb', data: glb, preview: lineArtPng(64, 64) });
  assert.equal(a.status, 'imported');
  assert.equal(importModel(app, { fileName: 'copy.glb', data: glb }).status, 'duplicate');
  const bad = importModel(app, { fileName: 'broken.glb', data: makeGlb({ trimBy: 4 }) });
  assert.equal(bad.status, 'rejected');
  assert.equal(importModel(app, { fileName: 'my_password.obj', data: CUBE_OBJ }).status, 'rejected');
  assert.equal(importModel(app, { fileName: 'Crate.obj', data: CUBE_OBJ }).status, 'imported');
  const list = listModels(app);
  assert.deepEqual(list.map((m) => m.label).sort(), ['Crate', 'Oak Tree']);
  assert.equal(list.find((m) => m.label === 'Oak Tree')!.preview_rel_path !== null, true);
  assert.equal(app.assets.readRaw(list.find((m) => m.label === 'Oak Tree')!.rel_path).equals(glb), true, 'the file is stored byte for byte');
  assert.throws(() => createProduct(app, { productType: 'model-pack' }), /made from the Imports screen/);
});

test('a model pack goes through the factory: files shipped byte for byte, Unity package, QA passes, Human-made', async () => {
  const glb = makeGlb();
  const models = listModels(app);
  const oak = models.find((m) => m.label === 'Oak Tree')!, crate = models.find((m) => m.label === 'Crate')!;
  const made = createProductFromModels(app, { modelIds: [oak.id, crate.id], title: 'Forest Props' });
  startPipeline(app, made.version.id, { marketplaces: ['etsy'] });
  await idle(app);
  const v = getVersion(app.db, made.version.id);
  assert.notEqual(v.status, 'failed', v.error ?? '');
  const failed = app.db.all<{ check_code: string; message: string }>("SELECT r.check_code, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.passed = 0 AND r.severity = 'hard'", v.id);
  assert.deepEqual(failed, []);
  const rows = app.db.all<{ id: string; rel_path: string; kind: string; role: string; provenance: string }>('SELECT id, rel_path, kind, role, provenance FROM assets WHERE version_id = ?', v.id);
  const files = rows.filter((r) => r.kind === 'model');
  assert.deepEqual(files.map((f) => f.rel_path.split('/').pop()).sort(), ['crate.obj', 'oak-tree.glb']);
  assert.equal(app.assets.readRaw(files.find((f) => f.rel_path.endsWith('.glb'))!.rel_path).equals(glb), true, 'shipped byte for byte');
  assert.equal(madeBy(v.content_provenance, rows), 'human', 'the owner\'s own files are Human-made');
  // The Unity package is a real gzipped tar holding both models at their Assets paths.
  const pkg = rows.find((r) => r.kind === 'unity_package')!;
  const tar = gunzipSync(app.assets.readRaw(pkg.rel_path)).toString('latin1');
  assert.match(tar, /Assets\/Forest Props\/oak-tree\.glb/);
  assert.match(tar, /Assets\/Forest Props\/crate\.obj/);
  // Contact sheet: cover + one page of models + how-to, plus the license page every PDF ends with.
  assert.equal(app.db.value<number>("SELECT page_count FROM assets WHERE version_id = ? AND mime = 'application/pdf' AND role = 'deliverable'", v.id), 4);
  // A model in use cannot be deleted.
  assert.throws(() => deleteModel(app, oak.id), /used by "Forest Props"/);
});
