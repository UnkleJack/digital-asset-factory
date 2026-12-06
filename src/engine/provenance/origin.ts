// Who made a product (owner, 2026-12-05: "distinguish AI vs human-made or imported"). Four labels:
//   ai     — an AI wrote the text on its pages or drew its artwork (the same rule as the Etsy AI disclosure)
//   human  — built from the owner's own pictures brought in through Imports (no AI prompt recorded on them), or
//            sprites the owner drew from a blank grid in the pixel editor
//   app    — the built-in content library or the app's own drawing code (procedural art, puzzles, grids)
//   reference — an item on the Imports shelf itself; never a product, so never returned here
// Worked out from the provenance the factory already records on every version and file, so it is never a guess:
// a product with no AI and no imported pictures is app-made.
import { provenanceUsedAi } from '../listing/service.ts';

export type MadeBy = 'ai' | 'app' | 'human';

export const MADE_BY_LABEL: Record<MadeBy | 'reference', string> = { ai: 'AI-made', app: 'App-made', human: 'Human-made', reference: 'Reference' };

/** Provenance as stored: JSON text, with each `previous` link sometimes still JSON text too. Returns plain objects. */
export function normalizeProvenance(p: unknown, depth = 0): Record<string, unknown> | null {
  if (depth > 10 || p == null) return null;
  let v: unknown = p;
  if (typeof v === 'string') {
    try { v = JSON.parse(v); } catch { return null; }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return null;
  const r = { ...(v as Record<string, unknown>) };
  if (r.previous != null) r.previous = normalizeProvenance(r.previous, depth + 1);
  return r;
}

function chainHasImportedWithoutPrompt(p: Record<string, unknown> | null, depth = 0): boolean {
  if (!p || depth > 10) return false;
  if (p.generator === 'imported' && !(typeof p.prompt === 'string' && p.prompt.trim())) return true;
  // A sprite drawn from a blank grid in the pixel editor (owner, 2026-12-06: "make custom brand new ones").
  // An app-drawn sprite that was only edited keeps its maker, like any other edit.
  if (p.generator === 'hand-drawn@1') return true;
  return chainHasImportedWithoutPrompt(p.previous as Record<string, unknown> | null, depth + 1);
}

/** The label for one version, from its content provenance and its files (listing mockups don't count: they're not the item). */
export function madeBy(contentProvenance: unknown, assets: { role: string; provenance: unknown }[]): MadeBy {
  const content = normalizeProvenance(contentProvenance);
  const files = assets.filter((a) => a.role !== 'listing_image').map((a) => normalizeProvenance(a.provenance));
  if (provenanceUsedAi(content) || files.some((f) => provenanceUsedAi(f))) return 'ai';
  if (chainHasImportedWithoutPrompt(content) || files.some((f) => chainHasImportedWithoutPrompt(f))) return 'human';
  return 'app';
}

/** Labels for many versions at once (one query), keyed by version id. */
export function madeByForVersions(db: { all<T>(sql: string, ...args: unknown[]): T[] }, versionIds: string[]): Map<string, MadeBy> {
  const out = new Map<string, MadeBy>();
  if (!versionIds.length) return out;
  const ids = JSON.stringify(versionIds);
  const versions = db.all<{ id: string; content_provenance: string | null }>('SELECT id, content_provenance FROM product_versions WHERE id IN (SELECT value FROM json_each(?))', ids);
  const assets = db.all<{ version_id: string; role: string; provenance: string }>("SELECT version_id, role, provenance FROM assets WHERE version_id IN (SELECT value FROM json_each(?)) AND role <> 'listing_image'", ids);
  const byVersion = new Map<string, { role: string; provenance: unknown }[]>();
  for (const a of assets) {
    const list = byVersion.get(a.version_id) ?? [];
    list.push(a);
    byVersion.set(a.version_id, list);
  }
  for (const v of versions) out.set(v.id, madeBy(v.content_provenance, byVersion.get(v.id) ?? []));
  return out;
}
