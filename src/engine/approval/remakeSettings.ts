// The settings a version's pages are made from, shown next to every "send it back" note (owner, 2026-12-29). A note only
// steers what the AI writes. The number of pages is a setting on every kind, and on kinds the Factory draws itself
// (mandalas, patterns, mazes) so is everything else on the page, so "at least 25" and "more intricate" changed nothing.
import { z } from 'zod';
import type { AppContext } from '../../app/context.ts';
import { validation } from '../../core/errors.ts';
import { getProduct, getSpec, getVersion } from '../../db/repos.ts';
import { describeType, productType } from '../producttypes/registry.ts';
import { resolveParams } from '../specification/service.ts';

export const RemakeParams = z.record(z.string().max(60), z.unknown()).optional();

/** The setting that says how many pages (or puzzles, or sprites) a kind has. */
const COUNT_KEYS = ['pages', 'puzzles', 'sprites'];

export function remakeSettings(app: AppContext, versionId: string) {
  const version = getVersion(app.db, versionId);
  const product = getProduct(app.db, version.product_id);
  // The new version is made from the newest one, whichever version the note is written on.
  const newest = product.current_version_id ? getVersion(app.db, product.current_version_id) : version;
  const def = productType(product.product_type);
  const type = describeType(def);
  const parsed = def.paramsSchema.safeParse(getSpec(app.db, newest.spec_id).params);
  const now = (parsed.success ? parsed.data : {}) as Record<string, unknown>;
  const drawn = !def.aiContent && def.artwork === 'procedural';
  const countKey = COUNT_KEYS.find((k) => typeof now[k] === 'number') ?? null;
  const keys = drawn ? Object.keys(type.defaultParams).filter((k) => k in now) : countKey ? [countKey] : [];
  return {
    typeName: def.name,
    /** The Factory draws the pages from these settings, so a note can't change them. */
    drawn,
    countKey,
    current: Object.fromEntries(keys.map((k) => [k, now[k]])),
    fields: Object.fromEntries(keys.map((k) => [k, type.paramFields[k] ?? {}])),
    hints: Object.fromEntries(keys.filter((k) => type.paramHints[k]).map((k) => [k, type.paramHints[k]])),
  };
}

/** Refuses a setting that isn't offered next to the note, or a value the type can't use, before anything is decided. */
export function checkRemakeParams(app: AppContext, versionId: string | undefined, params: Record<string, unknown> | undefined): void {
  if (!params) return;
  if (!versionId) throw validation("That item isn't in Review any more.");
  const { current } = remakeSettings(app, versionId);
  const other = Object.keys(params).filter((k) => !(k in current));
  if (other.length) throw validation(`These settings can't be changed here: ${other.join(', ')}. Use Edit on the product's page.`);
  const product = getProduct(app.db, getVersion(app.db, versionId).product_id);
  resolveParams(product.product_type, current, params);
}

/** What createVersion needs to make the pages again from a new seed, with changed settings, or both. */
export function remakeChanges(newSeed: boolean, params?: Record<string, unknown>): { specChanges?: { newSeed?: boolean; params?: Record<string, unknown> } } {
  const changed = params && Object.keys(params).length > 0;
  if (!newSeed && !changed) return {};
  return { specChanges: { ...(newSeed && { newSeed }), ...(changed && { params }) } };
}
