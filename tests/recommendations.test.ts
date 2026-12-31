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
  // Its own category: the first one's bundle card was accepted above, and an accepted card isn't made again.
  const { ids } = approvedTrio();
  const categoryId = newId('cat');
  app.db.insert('categories', { id: categoryId, name: 'Dismiss test', description: '' });
  for (const id of ids) app.db.update('products', id, { category_id: categoryId });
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

test('a dismissal reason gets a tip first and goes through anyway; with no AI it goes straight through', async () => {
  const id = addRec('run_experiment', 'Try a small run of x', null, null, { untried: ['x'] });
  const status = (r: string) => app.db.value('SELECT status FROM recommendations WHERE id = ?', r);
  await assert.rejects(submitWithReason(app, { action: 'rec_dismiss', recId: id, notes: 'asdfasdf' }), /random letters/);
  assert.equal(status(id), 'open');
  await submitWithReason(app, { action: 'rec_dismiss', recId: id, notes: 'asdfasdf' }, { anyway: true });
  assert.equal(status(id), 'dismissed');
  const other = addRec('run_experiment', 'Try a small run of y', null, null, { untried: ['y'] });
  await submitWithReason(app, { action: 'rec_dismiss', recId: other, notes: 'Kids products are not my market, I sell to adults' });
  assert.equal(status(other), 'dismissed', 'no AI provider in tests, so nothing to wait for');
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

// ---- Owner, 2026-12-09: "1a 2c 6 yes" ----

test('Accept on Produce more / Try a small run opens the New product window filled in, and makes nothing', () => {
  const cat = app.db.get<{ id: string; name: string }>('SELECT id, name FROM categories LIMIT 1')!;
  const before = app.db.value<number>('SELECT count(*) FROM products');
  assert.deepEqual(decideRecommendation(app, addRec('produce_more', `Produce more ${cat.name}`, 'category', cat.id), 'accepted').action, { kind: 'open_new', category: cat.name });
  assert.deepEqual(decideRecommendation(app, addRec('run_experiment', 'Try a small run of a, b', null, null, { untried: ['reading-log', 'timetable'] }), 'accepted').action, { kind: 'open_new', productType: 'reading-log' });
  assert.equal(app.db.value('SELECT count(*) FROM products'), before, 'nothing is made until Start');
});

test('Accept on Improve the template adds a pinned rule for the AI and shows that type on Rework', () => {
  const id = addRec('improve_template', 'Review why invoice-template products are sent back', 'product_type', 'invoice-template', { decisions: 8, sentBack: 5 });
  const { action } = decideRecommendation(app, id, 'accepted');
  assert.equal(action.kind, 'open_rework');
  const lesson = app.db.get<{ text: string; pinned: number }>('SELECT text, pinned FROM note_lessons WHERE text LIKE ?', '%5 of 8 reviews sent this type back%');
  assert.ok(lesson, 'the rule is written from what the app saw');
  assert.equal(lesson.pinned, 1);
  assert.ok(learningBrief(app).includes('5 of 8 reviews sent this type back'), 'and every prompt gets it');
});

test('one card per thing: a refresh updates the open card, merges copies, and removes cards whose reason went away', () => {
  app.db.run("DELETE FROM recommendations WHERE status = 'open'");
  // Three approved, unbundled products in a fresh category make a real bundle suggestion.
  const catId = newId('cat');
  app.db.insert('categories', { id: catId, name: 'Cleanup test', description: '' });
  for (let i = 0; i < 3; i++) {
    const m = createProduct(app, { productType: 'invoice-template' });
    app.db.update('products', m.product.id, { category_id: catId });
    app.db.update('product_versions', m.version.id, { status: 'approved' });
  }
  const old1 = addRec('create_bundle', 'Bundle 2 approved Cleanup test products', 'category', catId);
  const old2 = addRec('create_bundle', 'Bundle 1 approved Cleanup test products', 'category', catId);
  const stale = addRec('retire_product', 'Consider retiring "gone"', 'listing', 'lst_gone');
  generateRecommendations(app);
  const cards = app.db.all<{ id: string; title: string }>("SELECT id, title FROM recommendations WHERE status = 'open' AND kind = 'create_bundle' AND subject_id = ?", catId);
  assert.equal(cards.length, 1, 'one card, not three');
  assert.equal(cards[0].title, 'Bundle 3 approved Cleanup test products', 'with today\'s numbers');
  assert.ok([old1, old2].includes(cards[0].id), 'the existing card was kept and updated');
  assert.equal(app.db.value('SELECT count(*) FROM recommendations WHERE id = ?', stale), 0, 'a card whose reason no longer holds goes away');
  generateRecommendations(app);
  assert.equal(app.db.value<number>("SELECT count(*) FROM recommendations WHERE status = 'open' AND kind = 'create_bundle' AND subject_id = ?", catId), 1, 'still one after another refresh');
});
