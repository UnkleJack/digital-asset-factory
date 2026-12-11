// The idea inbox (owner, 2026-12-05): ideas are saved at once, made into products in the background, and with no
// AI they wait for the owner to pick a type. Nothing about an idea is made up.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { saveIdea, listIdeas, makeIdea, discardIdea, getIdea, structureIdeaJob } from '../src/engine/ideas/service.ts';
import { getProduct } from '../src/db/repos.ts';
import { tempDir } from './helpers.ts';

let app: App;
before(() => {
  // No worker: the test runs the idea job itself, so nothing races it.
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
});
after(async () => {
  await app.close();
});

test('several ideas saved in a row are all kept, each with its own queued job', () => {
  const a = saveIdea(app, { text: 'Cozy autumn habit tracker for busy moms' });
  const b = saveIdea(app, { text: 'Space-themed maze book for 8 year olds', productType: 'maze-activity' });
  const c = saveIdea(app, { text: 'Minimal teacher planner' });
  const ids = listIdeas(app).map((i) => i.id);
  for (const i of [a, b, c]) assert.ok(ids.includes(i.id));
  assert.equal(app.db.value<number>("SELECT count(*) FROM jobs WHERE type = 'structure_idea'"), 3);
  assert.throws(() => saveIdea(app, { text: 'x' }), /few words/);
  assert.throws(() => saveIdea(app, { text: 'a real idea', productType: 'not-a-type' }));
});

test('an idea with a type is made into a product; one without a type waits when there is no AI', async () => {
  const typed = saveIdea(app, { text: 'Space-themed maze book. For kids who love rockets', productType: 'maze-activity' });
  await structureIdeaJob(app, typed.id);
  const made = getIdea(app, typed.id);
  assert.equal(made.status, 'made');
  const p = getProduct(app.db, made.product_id!);
  assert.equal(p.product_type, 'maze-activity');
  assert.equal(p.title, 'Space-themed maze book', 'the title is the first sentence of the idea');

  app.settings.update('generation', { textProvider: 'deterministic' });
  const loose = saveIdea(app, { text: 'Something for wedding planners' });
  await structureIdeaJob(app, loose.id);
  assert.equal(getIdea(app, loose.id).status, 'needs_type');
  const later = makeIdea(app, loose.id, 'todo-checklist');
  assert.equal(later.status, 'made');
  assert.throws(() => makeIdea(app, loose.id, 'todo-checklist'), /already made/);

  const gone = saveIdea(app, { text: 'An idea I changed my mind about' });
  discardIdea(app, gone.id);
  assert.ok(!listIdeas(app).some((i) => i.id === gone.id), 'discarded ideas leave the inbox');
});
