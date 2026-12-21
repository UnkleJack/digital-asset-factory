/*
 * The product catalog, part 1: every product type the factory can make, read straight from the code
 * (owner, 2026-12-21: "an automatically generated product catalog"). Nothing here is typed by hand: names,
 * settings, defaults, pack rules, platforms and prices all come from the registry, the settings schema and the
 * packing and listing code. The same data feeds docs/PRODUCT_CATALOG.md and the Catalog page in the app.
 *
 * It must give the same answer on every computer and every day, because the build rewrites the docs file: a
 * different answer on the Mac would leave a changed file in its git folder and stop the next update. So it only
 * reads built-in types (never ones made in the app), and defaults that follow today's date are reported as
 * "depends on the date" instead of being printed.
 */
import { builtInTypes, describeType } from '../producttypes/registry.ts';
import type { ProductTypeDefinition } from '../producttypes/types.ts';
import { DEFAULT_PRICES, SettingsSchema } from '../../config/settings.ts';
import { CATEGORY_FAMILIES, familyOf, normTag } from '../packing/service.ts';
import { MARKETPLACES, MARKETPLACE_LABELS } from '../../core/marketplaces.ts';

/** Where a type's starting price comes from: Settings' built-in table, the type itself, or the listing code's last resort. */
export type PriceSource = 'settings_table' | 'type' | 'fallback';
export const FALLBACK_PRICE_CENTS = 499; // must match the last resort in src/engine/listing/service.ts (a test checks)

export interface CatalogSetting {
  key: string;
  group: string;
  hint: string | null;
  /** The default as text, or null when it follows today's date. */
  defaultValue: string | null;
  dateDependent: boolean;
  /** Allowed values (from the schema or the pick-list), possibly shortened. */
  choices: string[];
  moreChoices: number;
  min: number | null;
  max: number | null;
}

export interface CatalogType {
  id: string;
  name: string;
  category: string;
  family: string;
  description: string;
  aiText: boolean;
  artwork: string;
  importOnly: boolean;
  /** Picked by the app on its own (ideas, schedules, suggestions). */
  plannable: boolean;
  variationAxes: string[];
  settings: CatalogSetting[];
  priceCents: number;
  priceSource: PriceSource;
  pack: { canJoinPacks: boolean; packFamily: string; sharesPacksWith: string[]; note: string };
  platforms: { listsOn: string[]; etsyAiDisclosure: string };
}

export interface PackRules {
  needs: string[];
  minSize: number;
  targetSize: number;
  maxSameTypePerCart: number;
  maxPacksPerProduct: number;
  maxCartsPerProduct: number;
  cooldownDays: number;
  maxOpenCarts: number;
  marketplaces: string[];
  families: { family: string; categories: string[] }[];
}

export interface PlatformRules {
  marketplaces: { id: string; label: string }[];
  newProductDefault: string[];
  aiDisclosureDefault: string;
}

export interface TypeCatalog {
  types: CatalogType[];
  packRules: PackRules;
  platformRules: PlatformRules;
  counts: { total: number; byCategory: { category: string; count: number }[]; importOnly: number; withAiText: number };
}

const MAX_CHOICES = 12;
// Two dates far apart: a default that differs between them follows the date the product is made.
const DATE_A = new Date('2026-01-15T12:00:00Z');
const DATE_B = new Date('2031-07-20T12:00:00Z');

const show = (v: unknown): string => {
  if (v === undefined) return '(none)';
  if (typeof v === 'string') return v === '' ? '(blank)' : v;
  if (Array.isArray(v)) return v.length ? v.map(show).join(', ') : '(none)';
  if (v && typeof v === 'object') return JSON.stringify(v);
  return String(v);
};

function settingsOf(t: ProductTypeDefinition): CatalogSetting[] {
  if (t.id === 'bundle') return [];
  const d = describeType(t);
  const a = t.defaultParams(DATE_A) as Record<string, unknown>;
  const b = t.defaultParams(DATE_B) as Record<string, unknown>;
  const groupOf = new Map(d.optionGroups.flatMap((g) => g.keys.map((k) => [k, g.label] as const)));
  const keys = [...new Set([...Object.keys(a), ...Object.keys(d.paramChoices)])];
  return keys.map((key) => {
    const field = d.paramFields[key] ?? {};
    const pick = d.paramChoices[key];
    const raw = pick?.values ?? (field.options ?? []).map(String);
    const values = pick?.labels ? raw.map((v) => pick.labels![v] ?? v) : raw;
    const dateDependent = JSON.stringify(a[key]) !== JSON.stringify(b[key]);
    return {
      key,
      group: groupOf.get(key) ?? "What's on the pages",
      hint: d.paramHints[key] ?? null,
      defaultValue: dateDependent ? null : show(a[key]),
      dateDependent,
      choices: values.slice(0, MAX_CHOICES),
      moreChoices: Math.max(0, values.length - MAX_CHOICES),
      min: field.min ?? null,
      max: field.max ?? null,
    };
  });
}

function etsyDisclosure(t: ProductTypeDefinition): string {
  // listing/service.ts checks the pack's own files and text only; the member products' files are not its assets.
  if (t.id === 'bundle') return "Checked on the pack's own files and text only, not on the files of the products inside it";
  if (t.artwork === 'ai-image') return 'Yes when an AI drew the pictures (the usual case for this type)';
  const parts: string[] = [];
  if (t.artwork === 'imported') parts.push('only if an imported picture says it was made with an AI prompt');
  if (t.aiContent) parts.push('only with the "art and text" setting, when an AI wrote the words on the pages');
  return parts.length ? parts.join('; ').replace(/^./, (c) => c.toUpperCase()) : 'Never (no AI pictures or AI-written pages)';
}

export function typeCatalog(): TypeCatalog {
  const settings = SettingsSchema.parse({});
  const all = builtInTypes();
  const plannable = new Set(all.filter((t) => t.id !== 'bundle' && !t.importOnly).map((t) => t.id));
  const catsByFamily = new Map<string, Set<string>>();
  for (const t of all) {
    if (t.id === 'bundle') continue;
    const fam = familyOf(normTag(t.category));
    catsByFamily.set(fam, (catsByFamily.get(fam) ?? new Set()).add(t.category));
  }
  const labels = MARKETPLACES.map((m) => MARKETPLACE_LABELS[m]);
  const types: CatalogType[] = all.map((t) => {
    const fromTable = DEFAULT_PRICES[t.id];
    const priceSource: PriceSource = fromTable !== undefined ? 'settings_table' : t.defaultPriceCents !== undefined ? 'type' : 'fallback';
    const fam = familyOf(normTag(t.category));
    const shares = [...(catsByFamily.get(fam) ?? [])].filter((c) => c !== t.category).sort();
    return {
      id: t.id,
      name: t.name,
      category: t.category,
      family: t.family,
      description: t.description,
      aiText: t.aiContent,
      artwork: t.artwork,
      importOnly: t.importOnly ?? false,
      plannable: plannable.has(t.id),
      variationAxes: t.variationAxes ?? [],
      settings: settingsOf(t),
      priceCents: fromTable ?? t.defaultPriceCents ?? FALLBACK_PRICE_CENTS,
      priceSource,
      pack:
        t.id === 'bundle'
          ? { canJoinPacks: false, packFamily: '-', sharesPacksWith: [], note: 'This is the pack itself. A pack never goes inside another pack.' }
          : { canJoinPacks: true, packFamily: fam, sharesPacksWith: shares, note: fam === normTag(t.category) && !CATEGORY_FAMILIES[fam] ? 'Its category stands alone: packs hold only this category.' : `Packs are built around the "${fam}" family.` },
      platforms: { listsOn: labels, etsyAiDisclosure: etsyDisclosure(t) },
    };
  });
  const byCat = new Map<string, number>();
  for (const t of types) byCat.set(t.category, (byCat.get(t.category) ?? 0) + 1);
  const p = settings.packing;
  return {
    types,
    packRules: {
      needs: [
        'The product passed QA',
        'You approved it in Batch approval',
        'You ticked "I accept these warnings" for any yellow warnings',
      ],
      minSize: Math.min(p.minSize, p.targetSize),
      targetSize: p.targetSize,
      maxSameTypePerCart: p.maxSameTypePerCart,
      maxPacksPerProduct: p.maxPacksPerProduct,
      maxCartsPerProduct: p.maxCartsPerProduct,
      cooldownDays: p.cooldownDays,
      maxOpenCarts: p.maxOpenCarts,
      marketplaces: p.marketplaces.map((m) => MARKETPLACE_LABELS[m]),
      families: Object.entries(CATEGORY_FAMILIES).map(([family, categories]) => ({ family, categories })),
    },
    platformRules: {
      marketplaces: MARKETPLACES.map((m) => ({ id: m, label: MARKETPLACE_LABELS[m] })),
      newProductDefault: settings.productDefaults.marketplaces.map((m) => MARKETPLACE_LABELS[m]),
      aiDisclosureDefault: settings.marketplaces.aiDisclosure,
    },
    counts: {
      total: types.length,
      byCategory: [...byCat].map(([category, count]) => ({ category, count })).sort((x, y) => (x.category < y.category ? -1 : 1)),
      importOnly: types.filter((t) => t.importOnly).length,
      withAiText: types.filter((t) => t.aiText).length,
    },
  };
}
