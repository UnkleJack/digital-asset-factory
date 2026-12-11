// Settings → General (owner, 2026-12-05): the AI master switch, new-product defaults and list size.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { textMode, structuredCall } from '../src/engine/generation/service.ts';
import { tempDir } from './helpers.ts';

let app: App;
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
});
after(async () => {
  await app.close();
});

test('pausing AI makes products use the built-in library and stops every AI call, picture-reading included', async () => {
  app.settings.update('general', { aiPaused: true });
  const m = await textMode(app);
  assert.equal(m.mode, 'deterministic');
  assert.match((m as { reason: string }).reason, /paused/);
  await assert.rejects(structuredCall(app, { purpose: 'test', schema: z.object({ a: z.string() }), system: 's', prompt: 'p', trace: { versionId: null, jobId: null, planRunId: null } as never }), /AI is paused/);
  const v = await app.providers.vision!.status();
  assert.equal(v.ready, false);
  assert.match((v as { why: string }).why, /paused/);
  app.settings.update('general', { aiPaused: false });
  assert.doesNotMatch(((await textMode(app)) as { reason?: string }).reason ?? '', /paused/);
});

test('new-product defaults and list size have safe defaults and refuse nonsense', () => {
  assert.deepEqual(app.settings.get('productDefaults'), { paperSize: 'letter', orientation: 'portrait', grayscale: false, designSystemId: '', audienceId: '', marketplaces: ['etsy'], licenseTier: 'personal' });
  assert.equal(app.settings.get('behavior').pageSize, 50);
  app.settings.update('behavior', { pageSize: 100 });
  assert.equal(app.settings.get('behavior').pageSize, 100);
  assert.throws(() => app.settings.update('behavior', { pageSize: 7 }));
  assert.throws(() => app.settings.update('productDefaults', { paperSize: 'poster' }));
});
