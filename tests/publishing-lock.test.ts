// The master Publishing lock (owner's decision, 2026-12-05): locked by default, and while it is locked nothing
// can be exported, posted or pulled. Unlocking is a deliberate settings change.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { publishingLocked, assertPublishingUnlocked } from '../src/engine/publishing/lock.ts';
import { prepareExport, publishListing } from '../src/engine/publishing/service.ts';
import { syncGumroadSales } from '../src/engine/publishing/gumroad.ts';
import { tempDir } from './helpers.ts';

let app: App;

before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
});

after(async () => {
  await app.close();
});

test('publishing is locked on a fresh install, and the lock blocks every way out', async () => {
  assert.equal(app.settings.get('marketplaces').publishingEnabled, false);
  assert.equal(publishingLocked(app), true);
  assert.throws(() => assertPublishingUnlocked(app, 'Exporting a package'), /Publishing is locked/);
  // The lock is checked before the listing is even looked up, so a made-up id gets the lock message, not "not found".
  await assert.rejects(prepareExport(app, 'lst_none'), /Publishing is locked/);
  await assert.rejects(publishListing(app, 'lst_none'), /Publishing is locked/);
  assert.deepEqual(await syncGumroadSales(app), { seen: 0, imported: 0, unmatched: 0 }, 'the sales pull does nothing while locked');
});

test('unlocking is a deliberate settings change, and locking again works', () => {
  app.settings.update('marketplaces', { publishingEnabled: true });
  assert.equal(publishingLocked(app), false);
  assert.doesNotThrow(() => assertPublishingUnlocked(app, 'Exporting a package'));
  app.settings.update('marketplaces', { publishingEnabled: false });
  assert.equal(publishingLocked(app), true);
});
