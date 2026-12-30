// Authorship records (owner, 2026-12-28): one folder per product picture with its record.json. Nothing in it is ever
// overwritten: a change is a new file and a new entry, and each file's fingerprint proves it hasn't changed since.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { sha256 } from '../src/core/hash.ts';
import { recordStore } from '../src/engine/records/store.ts';
import { tempDir } from './helpers.ts';

const apps: App[] = [];
after(async () => {
  for (const a of apps) await a.close();
});
function start(dataDir = tempDir()): App {
  const app = bootstrap({ dataDir, secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  apps.push(app);
  return app;
}
const step = (output_file: string) => ({ when: '2026-12-30T00:00:00.000Z', model: 'procedural-mandala', model_version: '2', prompt: '', settings: '', seed: '7', input_file: '', output_file, score: null, daf_version: '' });

test('a record is a numbered folder whose record.json has the owner\'s fields', () => {
  const store = recordStore(start());
  const a = store.create({ key: 'prd_1/mandala-01', slot: 'mandala-01', theme: 'dragons', product: { id: 'prd_1', title: 'Dragons', type: 'mandala-coloring' } });
  const b = store.create({ key: 'prd_1/mandala-02', slot: 'mandala-02', theme: '', product: null });
  assert.equal(a.id, 'DAF-0001');
  assert.equal(b.id, 'DAF-0002');
  const onDisk = JSON.parse(readFileSync(join(store.dir, 'DAF-0001', 'record.json'), 'utf8'));
  assert.equal(onDisk.id, 'DAF-0001');
  assert.equal(onDisk.theme, 'dragons');
  assert.deepEqual(onDisk.machine_steps, []);
  assert.deepEqual(onDisk.human_steps, []);
  assert.deepEqual(onDisk.decision, { kept: null, why: '' });
  assert.deepEqual(onDisk.publication, { first_published: '', where: '', ai_label: '', registration: '' });
  assert.deepEqual(onDisk.file_hashes, {});
});

test('a second file with the same name gets its own name, and the same picture is not stored twice', () => {
  const store = recordStore(start());
  const { id } = store.create({ key: 'k', slot: 's', theme: '', product: null });
  const names: string[] = [];
  const r = store.update(id, (_r, files) => {
    names.push(files.add('generated', 'v1-a.svg', Buffer.from('one')));
    names.push(files.add('generated', 'v1-a.svg', Buffer.from('two')));
    names.push(files.add('generated', 'v2-a.svg', Buffer.from('one')));
    names.push(files.add('sketch', 'my drawing.JPG', Buffer.from('sketch')));
    names.push(files.add('final', 'a.svg', Buffer.from('one')));
    names.push(files.add('final', 'a.svg', Buffer.from('two')));
    names.push(files.add('edits', '../../evil.psd', Buffer.from('layers')));
  });
  assert.deepEqual(names, ['02-generated/v1-a.svg', '02-generated/v1-a-2.svg', '02-generated/v1-a.svg', '01-sketch.jpg', '04-final.svg', '04-final-2.svg', '03-edits/evil.psd']);
  assert.equal(readFileSync(join(store.dir, id, '02-generated/v1-a.svg'), 'utf8'), 'one');
  assert.equal(r.file_hashes['02-generated/v1-a-2.svg'], sha256('two'));
  assert.equal(Object.keys(r.file_hashes).length, 6);
});

test('old entries can\'t be changed or taken out, whatever asks for it', () => {
  const store = recordStore(start());
  const { id } = store.create({ key: 'k', slot: 's', theme: '', product: null });
  store.update(id, (r, files) => { r.machine_steps.push(step(files.add('generated', 'a.svg', Buffer.from('one')))); });
  assert.throws(() => store.update(id, (r) => { r.machine_steps[0]!.seed = '8'; }), /can't be changed/);
  assert.throws(() => store.update(id, (r) => { r.machine_steps.length = 0; }), /can't be changed/);
  assert.throws(() => store.update(id, (r) => { r.file_hashes['02-generated/a.svg'] = 'x'; }), /can't be changed/);
  assert.throws(() => store.update(id, (r) => { r.key = 'other'; }), /can't be changed/);
  store.update(id, (r) => { r.machine_steps.push(step('02-generated/a.svg')); });
  assert.equal(store.read(id).machine_steps.length, 2);
  assert.equal(store.read(id).machine_steps[0]!.seed, '7');
});

test('checking a record finds a changed file, a missing file and a record.json edited by hand', () => {
  const store = recordStore(start());
  const { id } = store.create({ key: 'k', slot: 's', theme: '', product: null });
  store.update(id, (_r, files) => { files.add('generated', 'a.svg', Buffer.from('one')); files.add('generated', 'b.svg', Buffer.from('two')); });
  assert.deepEqual(store.check(id), { id, ok: true, files: 2, problems: [] });
  const a = join(store.dir, id, '02-generated/a.svg');
  chmodSync(a, 0o644);
  writeFileSync(a, 'ONE');
  rmSync(join(store.dir, id, '02-generated/b.svg'));
  const file = join(store.dir, id, 'record.json');
  writeFileSync(file, readFileSync(file, 'utf8').replace('"theme": ""', '"theme": "x"'));
  const c = store.check(id);
  assert.equal(c.ok, false);
  assert.equal(c.problems.length, 3);
  assert.match(c.problems.join(' '), /a\.svg has changed/);
  assert.match(c.problems.join(' '), /b\.svg is missing/);
  assert.match(c.problems.join(' '), /record\.json/);
});

test('after an older database is put back, folders it doesn\'t know are read in and numbers are never reused', () => {
  const data = tempDir();
  const app = start(data);
  const store = recordStore(app);
  store.create({ key: 'k1', slot: 's', theme: '', product: null });
  store.update('DAF-0001', (r, files) => { const f = files.add('generated', 'v1-a.svg', Buffer.from('one')); r.used_in.push({ product_id: 'p', version_id: 'ver_1', product: 'T', version: 1, picture: 'a.svg', file: f }); });
  app.db.exec('DELETE FROM image_record_links; DELETE FROM image_records;');
  mkdirSync(join(store.dir, 'DAF-0007'));
  assert.equal(store.reindex(), 1);
  assert.equal(store.byKey('k1')?.id, 'DAF-0001');
  assert.equal(app.db.value('SELECT record_id FROM image_record_links WHERE version_id = ?', 'ver_1'), 'DAF-0001');
  assert.equal(store.create({ key: 'k2', slot: 's', theme: '', product: null }).id, 'DAF-0008');
  assert.ok(existsSync(join(store.dir, 'DAF-0008', 'record.json')));
});

test('only files the record lists can be opened', () => {
  const store = recordStore(start());
  const { id } = store.create({ key: 'k', slot: 's', theme: '', product: null });
  store.update(id, (_r, files) => { files.add('generated', 'a.svg', Buffer.from('one')); });
  assert.equal(readFileSync(store.fileOf(id, '02-generated/a.svg'), 'utf8'), 'one');
  assert.throws(() => store.fileOf(id, '../../daf.sqlite'), /not found/i);
  assert.throws(() => store.read('../x'), /not found/i);
});
