// "Your product types" (owner, 2026-12-05, item 9: "custom product types"): a type built in the app from page blocks
// is offered in New product, makes products that pass QA, changes only affect products made afterwards, archiving
// hides it without breaking what was made, and saved types come back after a restart.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { getVersion } from '../src/db/repos.ts';
import { createCustomType, listCustomTypes, previewCustomType, setCustomTypeArchived, updateCustomType } from '../src/engine/producttypes/custom.ts';
import { describeType, hasProductType, productType, productTypes, plannableTypes, setCustomTypes } from '../src/engine/producttypes/registry.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { tempDir, idle } from './helpers.ts';

let app: App;
let worker: Worker;
const dir = tempDir();
before(() => {
  app = bootstrap({ dataDir: dir, secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  app.settings.update('scheduler', { retryBaseSeconds: 1 });
  worker = createWorker(app);
  worker.start();
});
after(async () => {
  await worker.stop();
  await app.close();
});

const TEACHER = {
  name: "Teacher's Week",
  category: 'Education',
  description: 'A weekly plan for teachers.',
  keywords: ['teacher planner', 'lesson plan'],
  recipe: {
    coverSubtitle: 'Plan the week, one lesson at a time',
    sections: [
      { block: 'checklist', heading: 'Before Monday', pages: 1, items: ['Print worksheets', 'Check the timetable', 'Email parents'] },
      { block: 'table', heading: 'Lesson plan', pages: 2, items: ['Day', 'Subject', 'Objective', 'Materials'] },
      { block: 'prompts', heading: 'Reflection', pages: 2, items: ['What went well this week?', 'What would I change?', 'Who needs extra help?', 'One thing to try next week'] },
      { block: 'dot-grid', heading: 'Sketches', pages: 1, items: [] },
      { block: 'graph', heading: 'Seating plan', pages: 1, items: [] },
      { block: 'lined', heading: 'Notes', pages: 1, items: [] },
    ],
  },
};

const failures = (versionId: string) => app.db.all<{ check_code: string; message: string }>(
  "SELECT r.check_code, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.passed = 0 AND r.severity = 'hard'", versionId);

test('a type built from every block is offered in New product and makes a product that passes QA', async () => {
  const t = createCustomType(app, TEACHER);
  assert.equal(t.id, 'custom-teacher-s-week');
  assert.ok(hasProductType(t.id));
  assert.ok(productTypes().some((x) => x.id === t.id), 'offered in New product');
  assert.ok(!plannableTypes().some((x) => x.id === t.id), 'but the app never makes one on its own');
  const d = describeType(productType(t.id));
  assert.equal(d.category, 'Education');
  assert.deepEqual(Object.keys(d.defaultParams as object).sort(), ['copies', 'cover']);
  assert.ok(app.db.get("SELECT 1 FROM categories WHERE name = 'Education'"), 'its category exists');

  const made = createProduct(app, { productType: t.id, params: { copies: 2 } });
  startPipeline(app, made.version.id, { marketplaces: ['etsy'] });
  await idle(app);
  const v = getVersion(app.db, made.version.id);
  assert.notEqual(v.status, 'failed', v.error ?? '');
  assert.deepEqual(failures(v.id), [], 'no clipped text, nothing outside the margins, the right page count');
  const pdfPages = app.db.value<number>("SELECT page_count FROM assets WHERE version_id = ? AND mime = 'application/pdf' AND role = 'deliverable'", v.id);
  assert.equal(pdfPages, 1 + 2 * (1 + 2 + 2 + 1 + 1 + 1) + 1, 'cover, two sets of 8 pages, and the license page every PDF ends with');
  assert.equal(made.product.title, "Teacher's Week");
});

test('changing a type changes only products made afterwards', async () => {
  const id = 'custom-teacher-s-week';
  const before = createProduct(app, { productType: id });
  startPipeline(app, before.version.id, { marketplaces: ['etsy'] });
  await idle(app);
  updateCustomType(app, id, { ...TEACHER, recipe: { ...TEACHER.recipe, sections: [{ block: 'lined', heading: 'Just notes', pages: 3, items: [] }] } });
  const old = getVersion(app.db, before.version.id).content as { sections: { heading: string }[] };
  assert.equal(old.sections[0].heading, 'Before Monday', 'the product made earlier keeps its own pages');
  const after = createProduct(app, { productType: id });
  startPipeline(app, after.version.id, { marketplaces: ['etsy'] });
  await idle(app);
  const fresh = getVersion(app.db, after.version.id);
  assert.deepEqual((fresh.content as { sections: { heading: string }[] }).sections.map((s) => s.heading), ['Just notes']);
  assert.deepEqual(failures(fresh.id), []);
});

test('archiving hides a type from New product; its products still work; restoring brings it back', () => {
  const id = 'custom-teacher-s-week';
  setCustomTypeArchived(app, id, true);
  assert.ok(!productTypes().some((x) => x.id === id));
  assert.equal(productType(id).name, "Teacher's Week", 'products made from it still resolve');
  assert.equal(listCustomTypes(app).find((t) => t.id === id)!.products, 3);
  setCustomTypeArchived(app, id, false);
  assert.ok(productTypes().some((x) => x.id === id));
});

test('bad recipes are refused with the reason; names never collide', () => {
  const bad = (sections: unknown[]) => createCustomType(app, { ...TEACHER, name: 'Bad one', recipe: { coverSubtitle: 'x x x', sections } });
  assert.throws(() => bad([{ block: 'table', heading: 'Empty table', pages: 1, items: [] }]), /not allowed/);
  assert.throws(() => bad([{ block: 'checklist', heading: 'Too long', pages: 1, items: Array.from({ length: 25 }, (_, i) => `Item ${i}`) }]), /not allowed/);
  assert.throws(() => bad([]), /not allowed/);
  const again = createCustomType(app, TEACHER);
  assert.equal(again.id, 'custom-teacher-s-week-2');
});

test('the live preview draws sample pages without saving anything', async () => {
  const n = app.db.value<number>('SELECT count(*) FROM products');
  const p = await previewCustomType(app, TEACHER, 3);
  assert.equal(p.pages.length, 3);
  assert.match(p.pages[0], /^data:image\/png;base64,/);
  assert.equal(p.pageCount, 1 + 8);
  assert.deepEqual(p.overflow, []);
  assert.equal(app.db.value<number>('SELECT count(*) FROM products'), n);
});

test('saved types come back after a restart', async () => {
  // Forget them, as a fresh start would; a second app on the same data folder must find them in the database.
  setCustomTypes([]);
  assert.ok(!hasProductType('custom-teacher-s-week'));
  const reopened = bootstrap({ dataDir: dir, secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  try {
    assert.ok(hasProductType('custom-teacher-s-week'));
    assert.ok(hasProductType('custom-teacher-s-week-2'));
  } finally {
    await reopened.close();
  }
});
