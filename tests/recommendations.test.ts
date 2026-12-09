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

// ---- Owner, 2026-12-09: Dismiss for good with an optional checked reason, Retire, outcomes, and the AI notes ----

import { undoDismiss, listRecommendations, suggestionChoices } from '../src/engine/analytics/service.ts';
import { submitWithReason } from '../src/engine/approval/reasonQueue.ts';
import { suggestionsBrief, learningBrief } from '../src/engine/generation/learning.ts';
import { newId } from '../src/core/ids.ts';

function addRec(kind: string, title: string, subjectType: string | null, subjectId: string | null, evidence: object = {}): string {
  const id = newId('rec');
  app.db.insert('recommendations', { id, kind, title, rationale: 'test', evidence: JSON.stringify(evidence), confidence: 0.5, subject_type: subjectType, subject_id: subjectId, fingerprint: id, status: 'open', created_at: new Date().toISOString() });
  return id;
}

test('a dismissed suggestion stays gone for good, even when its numbers change; Undo brings it back', () => {
  const { categoryId } = approvedTrio();
  generateRecommendations(app);
  const open = () => app.db.all<{ id: string; title: string }>("SELECT id, title FROM recommendations WHERE kind = 'create_bundle' AND subject_id = ? AND status = 'open'", categoryId);
  const [rec] = open();
  assert.ok(rec);
  decideRecommendation(app, rec.id, 'dismissed');
  // One more approved product changes the title ("Bundle 4 …"), which used to bring it straight back.
  const extra = createProduct(app, { productType: 'invoice-template' });
  app.db.update('products', extra.product.id, { category_id: categoryId });
  app.db.update('product_versions', extra.version.id, { status: 'approved' });
  generateRecommendations(app);
  assert.equal(open().length, 0, 'not back at the next refresh');
  undoDismiss(app, rec.id);
  assert.equal(open().length, 1, 'Undo makes it open again');
});

test('Accept on a retire suggestion marks the listing retired in the Factory', () => {
  const p = createProduct(app, { productType: 'invoice-template' });
  const listingId = newId('lst');
  const now = new Date().toISOString();
  app.db.insert('listings', { id: listingId, product_id: p.product.id, version_id: p.version.id, marketplace: 'etsy', title: 'Old invoice', description: 'x', price_cents: 300, listing_hash: 'h', status: 'published_manual', created_at: now, updated_at: now });
  const id = addRec('retire_product', 'Consider retiring "Old invoice"', 'listing', listingId);
  const { action } = decideRecommendation(app, id, 'accepted');
  assert.deepEqual(action, { kind: 'retired', listingId });
  assert.equal(app.db.value('SELECT status FROM listings WHERE id = ?', listingId), 'retired');
});

test('a dismissal reason is checked first: mash is refused, and with no AI it waits in line and nothing changes', async () => {
  const id = addRec('run_experiment', 'Try a small run of x', null, null, { untried: ['x'] });
  await assert.rejects(submitWithReason(app, { action: 'rec_dismiss', recId: id, notes: 'asdfasdf' }), /real words/);
  const r = await submitWithReason(app, { action: 'rec_dismiss', recId: id, notes: 'Kids products are not my market, I sell to adults' });
  assert.equal(r.queued, true, 'no AI provider in tests, so the reason waits for the check');
  assert.equal(app.db.value('SELECT status FROM recommendations WHERE id = ?', id), 'open', 'still open until the reason passes');
  await assert.rejects(submitWithReason(app, { action: 'rec_dismiss', recId: id, notes: 'Second try at the same thing' }), /already waiting/);
});

test('choices feed the AI notes, and an accepted suggestion counts what came of it since', () => {
  const categoryId = app.db.value<string>('SELECT id FROM categories ORDER BY id DESC LIMIT 1')!;
  const took = addRec('produce_more', 'Produce more Test category', 'category', categoryId);
  decideRecommendation(app, took, 'accepted');
  const later = createProduct(app, { productType: 'invoice-template' });
  // Made after the Accept: count it (a moment later than decided_at).
  app.db.update('products', later.product.id, { category_id: categoryId, created_at: new Date(Date.now() + 1000).toISOString() });
  app.db.update('product_versions', later.version.id, { status: 'approved' });
  const row = listRecommendations(app, 'accepted').find((r) => r.id === took)!;
  assert.deepEqual(row.outcome, { made: 1, approved: 1, orders: 0 });

  const down = addRec('produce_more', 'Produce more Coloring', 'category', 'cat_other');
  decideRecommendation(app, down, 'dismissed', 'user', 'Coloring pages sell at $1, not worth the AI cost');
  const brief = suggestionsBrief(app);
  assert.match(brief, /TOOK UP "Produce more Test category" \(since then: 1 made, 1 approved, 0 recorded orders\)/);
  assert.match(brief, /TURNED DOWN "Produce more Coloring": Coloring pages sell at \$1/);
  assert.ok(learningBrief(app).includes(brief), 'it goes into every prompt with the other notes');
  assert.ok(!suggestionChoices(app).some((c) => c.title.startsWith('Consider retiring')), 'retiring a listing says nothing about what to make');
});
