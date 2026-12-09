// Recommendations (owner, 2026-12-08): Accept should do the work, not only record a choice.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { generateRecommendations, decideRecommendation } from '../src/engine/analytics/service.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { tempDir } from './helpers.ts';

let app: App;
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
});
after(async () => {
  await app.close();
});

/** Three approved products in one category, none in a bundle. */
function approvedTrio(): { categoryId: string; ids: string[] } {
  const made = ['invoice-template', 'invoice-template', 'invoice-template'].map((t) => createProduct(app, { productType: t }));
  const categoryId = app.db.value<string>('SELECT id FROM categories LIMIT 1')!;
  for (const m of made) {
    app.db.update('products', m.product.id, { category_id: categoryId });
    app.db.update('product_versions', m.version.id, { status: 'approved' });
  }
  return { categoryId, ids: made.map((m) => m.product.id) };
}

test('Accept on a bundle suggestion opens Build a pack with those products picked', () => {
  const { categoryId, ids } = approvedTrio();
  generateRecommendations(app);
  const rec = app.db.get<{ id: string }>("SELECT id FROM recommendations WHERE kind = 'create_bundle' AND subject_id = ? AND status = 'open'", categoryId);
  assert.ok(rec, 'three approved, unbundled products make a bundle suggestion');
  const { action } = decideRecommendation(app, rec.id, 'accepted');
  assert.equal(action.kind, 'open_pack');
  assert.deepEqual(action.kind === 'open_pack' ? [...action.productIds].sort() : [], [...ids].sort());
  assert.equal(app.db.value('SELECT status FROM recommendations WHERE id = ?', rec.id), 'accepted');
});

test('Dismiss starts nothing', () => {
  const rec = app.db.get<{ id: string }>("SELECT id FROM recommendations WHERE status = 'open' LIMIT 1");
  if (!rec) return;
  assert.equal(decideRecommendation(app, rec.id, 'dismissed').action.kind, 'none');
});
