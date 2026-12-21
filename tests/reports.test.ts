import { test, after, before } from 'node:test';
import assert from 'node:assert/strict';
import { cpSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { buildServer } from '../src/server/app.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { PROJECT_ROOT } from '../src/config/paths.ts';
import { builtInTypes } from '../src/engine/producttypes/registry.ts';
import { typeCatalog, FALLBACK_PRICE_CENTS } from '../src/engine/catalog/typeCatalog.ts';
import { docDrift, sidebarScreens } from '../src/engine/catalog/docDrift.ts';
import { generateReports } from '../src/engine/catalog/reports.ts';
import { codeFingerprint } from '../src/engine/catalog/testResults.ts';
import { tempDir, idle } from './helpers.ts';

// The generated product catalog and verification report (owner, 2026-12-21).

test('the committed catalog and verification report match the code (run "npm run reports" if this fails)', () => {
  for (const [rel, text] of Object.entries(generateReports(PROJECT_ROOT))) {
    assert.equal(readFileSync(join(PROJECT_ROOT, rel), 'utf8'), text, `${rel} is out of date: run npm run reports and commit it`);
  }
});

test('the catalog lists every built-in type once, with its settings, a price and its pack and platform rules', () => {
  const c = typeCatalog();
  assert.deepEqual(c.types.map((t) => t.id), builtInTypes().map((t) => t.id));
  assert.equal(c.counts.total, builtInTypes().length);
  for (const t of c.types) {
    assert.ok(t.priceCents > 0, `${t.id} has a price`);
    assert.ok(t.platforms.listsOn.length > 0);
    if (t.id === 'bundle') assert.equal(t.pack.canJoinPacks, false);
    else {
      const keys = Object.keys(builtInTypes().find((x) => x.id === t.id)!.defaultParams(new Date()) as object);
      for (const k of keys) assert.ok(t.settings.some((s) => s.key === k), `${t.id}.${k} is in the catalog`);
    }
  }
  // A default that follows today's date is never printed, so the file is the same every day.
  const cal = c.types.find((t) => t.id === 'monthly-calendar')!.settings.find((s) => s.key === 'year')!;
  assert.equal(cal.dateDependent, true);
  assert.equal(cal.defaultValue, null);
});

test("the catalog's last-resort price is the one the listing code uses", () => {
  const src = readFileSync(join(PROJECT_ROOT, 'src/engine/listing/service.ts'), 'utf8');
  assert.match(src, new RegExp(`defaultPriceCents \\?\\? ${FALLBACK_PRICE_CENTS};`));
});

test('the docs check finds wrong counts, missing files, unknown commands and unknown settings, and skips lines marked drift-ok', () => {
  const root = tempDir('daf-drift-');
  for (const rel of ['package.json', '.nvmrc', 'web/src/nav.tsx', 'src/db/migrations']) cpSync(join(PROJECT_ROOT, rel), join(root, rel), { recursive: true });
  const types = builtInTypes().length;
  writeFileSync(join(root, 'README.md'), [
    'Makes 3 product types.',
    'Makes 3 product types. <!-- drift-ok -->',
    'See `src/not-here.ts` and [the guide](docs/missing.md).',
    'Run `npm run no-such-command`.',
    'Set `packing.noSuchSetting`, unlike `packing.maxOpenCarts`.',
    'Needs Node 18.',
    `Makes ${types} product types.`,
  ].join('\n'));
  mkdirSync(join(root, 'docs'), { recursive: true });
  const r = docDrift(root);
  const by = (check: string) => r.findings.filter((f) => f.check === check && f.doc === 'README.md').map((f) => f.line);
  assert.deepEqual(by('type-count'), [1]);
  assert.deepEqual(by('paths'), [3]);
  assert.deepEqual(by('links'), [3]);
  assert.deepEqual(by('npm'), [4]);
  assert.deepEqual(by('settings'), [5]);
  assert.deepEqual(by('node'), [6]);
  assert.ok(r.expectedMissing.includes('HANDOFF.md'));
});

test('the sidebar list is read from the menu code, Dashboard first and without the arcade link', () => {
  const s = sidebarScreens(PROJECT_ROOT);
  assert.equal(s[0]!.label, 'Dashboard');
  assert.ok(!s.some((x) => x.to === '/arcade'));
  assert.ok(s.some((x) => x.to === '/catalog'));
});

test('the code fingerprint ignores line endings', () => {
  const a = tempDir('daf-fp-');
  const b = tempDir('daf-fp-');
  mkdirSync(join(a, 'src'));
  mkdirSync(join(b, 'src'));
  writeFileSync(join(a, 'src/x.ts'), 'one\ntwo\n');
  writeFileSync(join(b, 'src/x.ts'), 'one\r\ntwo\r\n');
  assert.equal(codeFingerprint(a), codeFingerprint(b));
  writeFileSync(join(b, 'src/x.ts'), 'one\ntwo changed\n');
  assert.notEqual(codeFingerprint(a), codeFingerprint(b));
});

const PORT = 4396;
const H = { host: `127.0.0.1:${PORT}`, 'x-daf-client': '1', 'content-type': 'application/json' };
let app: App;
let worker: Worker;
let server: FastifyInstance;

before(async () => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  worker = createWorker(app, {});
  worker.start();
  server = await buildServer({ app, worker, scheduler: null, port: PORT, startedAt: new Date() });
});
after(async () => {
  await server.close();
  await worker.stop();
  await app.close();
});

const get = (url: string) => server.inject({ method: 'GET', url, headers: { host: H.host, 'x-daf-client': '1' } });

test('the app page lists the products made on this computer and what this computer has tested', async () => {
  const before = (await get('/api/verification')).json();
  const ws = before.machine.types.find((t: { id: string }) => t.id === 'word-search');
  assert.equal(ws.state, 'never');
  assert.ok(before.machine.ai.every((a: { state: string }) => a.state === 'never'), 'no AI has been called in a fresh copy');
  assert.equal(before.drift.facts.builtInTypes, builtInTypes().length);

  const made = await server.inject({ method: 'POST', url: '/api/products', headers: H, payload: JSON.stringify({ productType: 'word-search', params: { puzzles: 2 }, marketplaces: ['etsy'] }) });
  assert.equal(made.statusCode, 200);
  await idle(app);

  const cat = (await get('/api/catalog')).json();
  assert.equal(cat.products.length, 1);
  assert.equal(cat.products[0].productType, 'word-search');
  assert.equal(cat.products[0].typeName, 'Word search puzzles');
  assert.equal(cat.pricesHere['word-search'], 349);
  assert.equal(cat.types.length, builtInTypes().length);

  const after = (await get('/api/verification')).json();
  const ws2 = after.machine.types.find((t: { id: string }) => t.id === 'word-search');
  assert.equal(ws2.state, 'done');
  assert.match(ws2.detail, /made 1, passed QA 1/);
  assert.equal(after.machine.marketplaces.find((m: { id: string }) => m.id === 'etsy').state, 'never');
});
