// A bundle's PDF holds every page of every product in it (owner, 2026-12-26), and its "What's inside" pages never
// overflow however many products or files there are.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { PDFArray, PDFDict, PDFDocument, PDFName } from 'pdf-lib';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { unzipSync, strFromU8 } from 'fflate';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { bundleType } from '../src/engine/producttypes/bundle.ts';
import { renderProduct } from '../src/engine/rendering/renderProduct.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { createBundle } from '../src/engine/bundling/service.ts';
import { pagesWithoutLicense } from '../src/engine/bundling/pages.ts';
import { countInternalLinks } from '../src/engine/qa/service.ts';
import { startPipeline } from '../src/jobs/pipeline.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { getVersion } from '../src/db/repos.ts';
import { BUILTIN_DESIGN_SYSTEMS } from '../src/engine/templates/library.ts';
import { CHROME, FONTS_DIR, idle, makeContext, tempDir, testRenderer } from './helpers.ts';

let app: App;
let worker: Worker;
const renderer = testRenderer();
before(() => {
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  worker = createWorker(app);
  worker.start();
});
after(async () => { await worker.stop(); await app.close(); await renderer.close(); });

test('"What\'s inside" fits for 2 to 20 products with long names and lots of files, on every design and paper', async () => {
  const words = 'Wonderful Woodland Animals Mandala Coloring Pages for Grown Ups and Curious Kids with Large Print Borders and Quotes Set';
  const member = (i: number) => ({ productId: `prd_${i}`, versionId: `ver_${i}`, title: words.slice(0, 116) + ` ${i}`, productType: 'mandala-coloring', pageCount: 12, files: ['a.pdf', 'b.xlsx', 'c.csv', ...Array.from({ length: 40 }, (_, k) => `wonderful-woodland-animals-mandala-coloring-page-${k}.svg`)] });
  const blurb = 'Wide generous mandala outlines with matching borders make every single one of these printable pages work well for markers, crayons or gel ink.'.slice(0, 140);
  const papers = [{ size: 'letter' }, { size: 'a5' }, { size: 'half-letter', orientation: 'landscape' }] as const;
  const bad: string[] = [];
  await Promise.all(BUILTIN_DESIGN_SYSTEMS.flatMap((d, design) => papers.map(async (paper) => {
    for (const n of [2, 20]) {
      const ctx = makeContext(bundleType, { design, paper, audience: 'Seniors (large print)', params: { members: Array.from({ length: n }, (_, i) => member(i + 1)) } });
      const content = { coverSubtitle: 'A big pack of printables', blurbs: Array.from({ length: n }, () => blurb) };
      const { doc } = await renderProduct(bundleType, ctx, content, [], renderer, { fontsDir: FONTS_DIR, previewPages: 1, previewDpi: 48 });
      assert.equal(doc.pdfPageCount + n * 12, bundleType.expectedPageCount(ctx, content));
      const inside = doc.diagnostics.overflow.filter((o) => o.page > 0);
      if (inside.length) bad.push(`${d.name} ${JSON.stringify(paper)} ${n}: ${inside.length} overflow, ${inside[0]!.overflowPx}px`);
    }
  })));
  assert.deepEqual(bad, []);
});

test('the bundle PDF has every page of every product, in order, with working tabs and one license at the end', { skip: !CHROME }, async () => {
  const made = [
    createProduct(app, { productType: 'monthly-calendar', title: 'Tabbed calendar', params: { months: 3, monthTabs: true } }),
    createProduct(app, { productType: 'mandala-coloring', title: 'Mandalas', params: { pages: 5 }, paper: { size: 'a4' } }),
  ];
  for (const m of made) startPipeline(app, m.version.id);
  await idle(app);
  for (const m of made) {
    const v = getVersion(app.db, m.version.id);
    assert.equal(v.status, 'ready', String(v.error));
    app.db.update('product_versions', v.id, { status: 'approved' });
  }
  const pdfOf = (id: string) => app.assets.forVersion(id, 'deliverable').find((a) => a.kind === 'pdf')!;
  const counts = made.map((m) => pagesWithoutLicense(pdfOf(m.version.id)));
  assert.ok(counts.every((c, i) => c === pdfOf(made[i]!.version.id).page_count! - 1), 'each product carries one license page');

  const b = createBundle(app, { productIds: made.map((m) => m.product.id), title: 'Calendar and mandalas' });
  await idle(app);
  const bv = getVersion(app.db, b.versionId);
  assert.equal(bv.status, 'ready', `${bv.error} ${JSON.stringify(app.db.all("SELECT r.check_code, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id WHERE q.version_id = ? AND r.passed = 0", bv.id))}`);
  const bytes = app.assets.read(pdfOf(bv.id));
  const total = 2 + counts[0]! + counts[1]! + 1;
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getPageCount(), total);
  assert.equal(pdfOf(bv.id).page_count, total);

  // Same words, page for page, as the products' own PDFs.
  const texts = async (buf: Uint8Array) => {
    const d = await getDocument({ data: new Uint8Array(buf) }).promise;
    const out: string[] = [];
    for (let i = 1; i <= d.numPages; i++) out.push((await (await d.getPage(i)).getTextContent()).items.map((t) => ('str' in t ? t.str : '')).join(' '));
    return out;
  };
  const all = await texts(bytes);
  const own = await Promise.all(made.map((m) => texts(app.assets.read(pdfOf(m.version.id)))));
  assert.deepEqual(all.slice(2, 2 + counts[0]!), own[0]!.slice(0, counts[0]));
  assert.deepEqual(all.slice(2 + counts[0]!, total - 1), own[1]!.slice(0, counts[1]));
  assert.equal(all.filter((t) => /License & how to use/.test(t)).length, 1);
  assert.match(all.at(-1)!, /License & how to use/);
  assert.match(all[1]!, new RegExp(`Pages 3 to ${2 + counts[0]!}`));
  assert.match(all[1]!, new RegExp(`Pages ${3 + counts[0]!} to ${total - 1}`));

  // The calendar's tabs open the calendar's own pages inside the bundle, and no hidden copies of pages came along.
  const alone = countInternalLinks(await PDFDocument.load(app.assets.read(pdfOf(made[0]!.version.id))));
  assert.ok(alone.total > 0);
  assert.deepEqual(countInternalLinks(doc), alone);
  const refs = doc.getPages().map((p) => p.ref);
  for (const p of doc.getPages()) for (const a of (p.node.Annots()?.asArray() ?? []).map((r) => doc.context.lookup(r, PDFDict))) {
    const dest = a.lookupMaybe(PDFName.of('Dest'), PDFArray);
    if (!dest) continue;
    const at = refs.findIndex((r) => r === dest.get(0));
    assert.ok(at >= 2 && at < 2 + counts[0]!, `a tab opens page ${at + 1}`);
  }
  const pageObjects = doc.context.enumerateIndirectObjects().filter(([, o]) => o instanceof PDFDict && o.get(PDFName.of('Type')) === PDFName.of('Page')).length;
  assert.equal(pageObjects, total);

  // Page pictures show the products too, labelled with the page they are on in the bundle.
  const previews = app.assets.forVersion(bv.id, 'preview').map((a) => a.page_index!);
  assert.ok(previews.includes(2) && previews.includes(2 + counts[0]!), `pictures of pages ${previews.join(', ')}`);

  // The download still has each product in its own folder.
  const zip = unzipSync(app.assets.read(app.assets.forVersion(bv.id).find((a) => a.kind === 'package_zip')!));
  for (const m of made) assert.ok(zip[`${m.product.slug}/${m.product.slug}.pdf`]);
  assert.match(strFromU8(zip['HOW-TO-USE.txt']!), new RegExp(`\\(${total} pages\\)`));
});
