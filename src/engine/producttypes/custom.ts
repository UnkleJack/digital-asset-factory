import type { AppContext } from '../../app/context.ts';
import { conflict, notFound, validation } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { renderProduct } from '../rendering/renderProduct.ts';
import { DesignTokensSchema } from '../templates/library.ts';
import { RecipeContent, recipeType, type CustomTypeRow, type RecipeContentT } from './recipe.ts';
import { hasProductType, setCustomTypes } from './registry.ts';
import { z } from 'zod';

/** What the builder sends: the type's name and where it is listed, and the recipe new products start from. */
export const CustomTypeInput = z.object({
  name: z.string().trim().min(3).max(60),
  category: z.string().trim().min(2).max(40),
  description: z.string().trim().max(400).default(''),
  keywords: z.array(z.string().trim().min(2).max(30)).max(8).default([]),
  recipe: RecipeContent,
});
export type CustomTypeInputT = z.infer<typeof CustomTypeInput>;

interface Row { id: string; name: string; category: string; description: string; keywords: string; recipe: string; created_at: string; updated_at: string; archived_at: string | null }

const toType = (r: Row): CustomTypeRow => ({ id: r.id, name: r.name, category: r.category, description: r.description, keywords: JSON.parse(r.keywords), recipe: JSON.parse(r.recipe) as RecipeContentT });

/** Registers every saved type with the factory (at start, and after each change). */
export function loadCustomTypes(app: AppContext): void {
  const rows = app.db.all<Row>('SELECT * FROM custom_product_types ORDER BY created_at');
  setCustomTypes(rows.map((r) => recipeType(toType(r))), rows.filter((r) => r.archived_at).map((r) => r.id));
}

export function listCustomTypes(app: AppContext) {
  return app.db.all<Row>('SELECT * FROM custom_product_types ORDER BY archived_at IS NOT NULL, name').map((r) => ({
    ...toType(r), created_at: r.created_at, updated_at: r.updated_at, archived_at: r.archived_at,
    products: app.db.value<number>('SELECT count(*) FROM products WHERE product_type = ?', r.id) ?? 0,
  }));
}

function parseInput(input: unknown): CustomTypeInputT {
  const p = CustomTypeInput.safeParse(input);
  if (!p.success) throw validation('Some of the product type is not allowed', p.error.issues.map((i) => ({ path: i.path.join('.'), message: i.message })));
  return p.data;
}

function ensureCategory(app: AppContext, name: string) {
  if (!app.db.get('SELECT 1 FROM categories WHERE name = ?', name)) app.db.insert('categories', { id: `cat_${name.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 40)}_${Date.now().toString(36)}`, name, description: 'Added for a product type you built' });
}

export function createCustomType(app: AppContext, input: unknown, actor: AuditActor = 'user') {
  const d = parseInput(input);
  const base = `custom-${d.name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'type'}`;
  let id = base;
  for (let n = 2; hasProductType(id) || app.db.get('SELECT 1 FROM custom_product_types WHERE id = ?', id); n++) id = `${base}-${n}`;
  const now = new Date().toISOString();
  ensureCategory(app, d.category);
  app.db.insert('custom_product_types', { id, name: d.name, category: d.category, description: d.description, keywords: JSON.stringify(d.keywords), recipe: JSON.stringify(d.recipe), created_at: now, updated_at: now, archived_at: null });
  audit(app.db, actor, 'product_type.created', 'product_type', id, { name: d.name, sections: d.recipe.sections.length });
  loadCustomTypes(app);
  return listCustomTypes(app).find((t) => t.id === id)!;
}

/** Changes what NEW products of this type start from; products already made keep their own copy. */
export function updateCustomType(app: AppContext, id: string, input: unknown, actor: AuditActor = 'user') {
  if (!app.db.get('SELECT 1 FROM custom_product_types WHERE id = ?', id)) throw notFound('Product type', id);
  const d = parseInput(input);
  ensureCategory(app, d.category);
  app.db.run('UPDATE custom_product_types SET name = ?, category = ?, description = ?, keywords = ?, recipe = ?, updated_at = ? WHERE id = ?', d.name, d.category, d.description, JSON.stringify(d.keywords), JSON.stringify(d.recipe), new Date().toISOString(), id);
  audit(app.db, actor, 'product_type.updated', 'product_type', id, { name: d.name });
  loadCustomTypes(app);
  return listCustomTypes(app).find((t) => t.id === id)!;
}

export function setCustomTypeArchived(app: AppContext, id: string, archived: boolean, actor: AuditActor = 'user') {
  const r = app.db.get<Row>('SELECT * FROM custom_product_types WHERE id = ?', id);
  if (!r) throw notFound('Product type', id);
  if (!archived && r.archived_at === null) throw conflict('This product type is not archived.');
  app.db.run('UPDATE custom_product_types SET archived_at = ?, updated_at = ? WHERE id = ?', archived ? new Date().toISOString() : null, new Date().toISOString(), id);
  audit(app.db, actor, archived ? 'product_type.archived' : 'product_type.restored', 'product_type', id, {});
  loadCustomTypes(app);
}

/** The builder's live preview: the first pages of a product made from this recipe, in the default design. Nothing is saved. */
export async function previewCustomType(app: AppContext, input: unknown, pages = 4) {
  const d = parseInput(input);
  const def = recipeType({ id: 'custom-preview', name: d.name, category: d.category, description: d.description, keywords: d.keywords, recipe: d.recipe });
  const ds = app.db.get<{ tokens: string }>('SELECT tokens FROM design_systems ORDER BY is_builtin DESC, created_at LIMIT 1');
  const tokens = DesignTokensSchema.parse(JSON.parse(ds!.tokens));
  const base = { params: def.paramsSchema.parse({}), paper: { size: 'letter' as const, orientation: 'portrait' as const, grayscale: false }, tokens, audience: null, theme: null, shopName: app.settings.get('general').shopName, seed: 1, revisionNotes: '' };
  const ctx = { ...base, title: d.name };
  const out = await renderProduct(def, ctx as never, def.contentSchema.parse(d.recipe), [], app.renderer, { fontsDir: app.paths.fontsDir, previewPages: Math.max(1, Math.min(6, pages)), previewDpi: 60 });
  return {
    pages: out.doc.previews.map((png) => `data:image/png;base64,${png.toString('base64')}`),
    pageCount: out.doc.diagnostics.pageCount,
    overflow: out.doc.diagnostics.overflow.filter((o) => o.text).slice(0, 10).map((o) => ({ page: o.page + 1, text: o.text })),
  };
}
