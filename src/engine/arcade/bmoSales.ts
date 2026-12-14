import type { AppContext } from '../../app/context.ts';
import { MARKETPLACE_LABELS, isMarketplace } from '../../core/marketplaces.ts';
import { WEEKS, weekStart } from '../analytics/service.ts';

/*
 * The Analytics sales numbers, written out for B.M.O. (owner, 2026-12-14: "teach B.M.O. my Analytics numbers").
 *
 * Rules, the same ones the Analytics page follows (Constitution Art. 5.2):
 * - Every line is one product, in one shop, from one source, in one currency. Shops are never added together,
 *   sources are never added together (a CSV import and a number typed in by hand stay apart), and an estimate is
 *   labelled as one.
 * - A metric nobody recorded says "not recorded", never 0, so B.M.O. can tell "no sales" from "no data".
 * - Only rows the owner put in the factory are used. Nothing here reaches out to a shop.
 */

const SOURCE_LABELS: Record<string, string> = {
  marketplace_api: 'from the shop API',
  csv_import: 'from a CSV import',
  manual_entry: 'typed in by hand',
  estimate: 'ESTIMATE, not real sales',
};

const METRICS = ['orders', 'units', 'revenue_cents', 'refunds', 'views', 'favorites'] as const;
type Metric = (typeof METRICS)[number];

/** How many product lines B.M.O. sees; the rest are counted, not dropped silently. */
const MAX_LINES = 30;

export interface SalesGroup {
  productId: string;
  title: string;
  productType: string;
  /** The shop the numbers came from, or null when the row names none. */
  marketplace: string | null;
  sourceKind: string;
  currency: string;
  /** All-time totals; a metric with no rows at all is absent, not 0. */
  all: Partial<Record<Metric, number>>;
  /** The same for rows whose period ended in the last 30 days. */
  last30: Partial<Record<Metric, number>>;
  firstDay: string;
  lastDay: string;
}

/** The recorded sales rows, grouped by product, shop, source and currency. Nothing is added across those. */
export function salesGroups(app: AppContext): SalesGroup[] {
  const fallbackCurrency = app.settings.get('general').currency.toUpperCase();
  const since = new Date(app.clock.now().getTime() - 30 * 86_400_000).toISOString().slice(0, 10);
  const rows = app.db.all<{ product_id: string; title: string; product_type: string; marketplace: string | null; source_kind: string; currency: string | null; metric: Metric; total: number; recent: number | null; first_day: string; last_day: string }>(
    `SELECT o.product_id, p.title, p.product_type, coalesce(o.marketplace, l.marketplace) AS marketplace, o.source_kind, l.currency, o.metric,
        sum(o.value) AS total, sum(CASE WHEN o.period_end >= ? THEN o.value END) AS recent, min(o.period_start) AS first_day, max(o.period_end) AS last_day
      FROM performance_observations o JOIN products p ON p.id = o.product_id LEFT JOIN listings l ON l.id = o.listing_id
      GROUP BY o.product_id, coalesce(o.marketplace, l.marketplace), o.source_kind, l.currency, o.metric`,
    since,
  );
  const groups = new Map<string, SalesGroup>();
  for (const r of rows) {
    const currency = (r.currency ?? fallbackCurrency).toUpperCase();
    const key = [r.product_id, r.marketplace ?? '', r.source_kind, currency].join('|');
    let g = groups.get(key);
    if (!g) {
      g = { productId: r.product_id, title: r.title, productType: r.product_type, marketplace: r.marketplace, sourceKind: r.source_kind, currency, all: {}, last30: {}, firstDay: r.first_day, lastDay: r.last_day };
      groups.set(key, g);
    }
    g.all[r.metric] = (g.all[r.metric] ?? 0) + r.total;
    if (r.recent !== null) g.last30[r.metric] = (g.last30[r.metric] ?? 0) + r.recent;
    if (r.first_day < g.firstDay) g.firstDay = r.first_day;
    if (r.last_day > g.lastDay) g.lastDay = r.last_day;
  }
  // Real sales first, biggest revenue first; estimates last.
  return [...groups.values()].sort((a, b) =>
    Number(a.sourceKind === 'estimate') - Number(b.sourceKind === 'estimate') || (b.all.revenue_cents ?? 0) - (a.all.revenue_cents ?? 0) || (b.all.orders ?? 0) - (a.all.orders ?? 0) || a.title.localeCompare(b.title));
}

export const shopLabel = (m: string | null) => (m === null ? 'shop not recorded' : isMarketplace(m) ? MARKETPLACE_LABELS[m] : m);

export function money(cents: number, currency: string): string {
  const v = (cents / 100).toFixed(2);
  return currency === 'USD' ? `$${v}` : `${v} ${currency}`;
}

function metricText(m: Partial<Record<Metric, number>>, currency: string): string {
  const one = (k: Metric, name: string) => (m[k] === undefined ? `${name} not recorded` : `${name} ${k === 'revenue_cents' ? money(m[k]!, currency) : m[k]}`);
  return [one('orders', 'orders'), one('units', 'units'), one('revenue_cents', 'revenue'), one('refunds', 'refunds'), one('views', 'views'), one('favorites', 'favourites')].join(', ');
}

/** The lines B.M.O. reads, starting with what is and isn't recorded at all. */
export function salesFacts(app: AppContext, extra?: (g: SalesGroup) => string | null): string[] {
  const groups = salesGroups(app);
  if (!groups.length) return ['NO SALES DATA RECORDED. Nothing has been imported or typed in on the Analytics page, so there is nothing to say about sales, revenue or what was kept.'];
  const shops = new Set(groups.map((g) => g.marketplace ?? ''));
  const silent = (Object.keys(MARKETPLACE_LABELS) as (keyof typeof MARKETPLACE_LABELS)[]).filter((m) => !shops.has(m)).map((m) => MARKETPLACE_LABELS[m]);
  const lines = [
    'Each line is one product, one shop, one source and one currency. Never add lines from different shops, sources or currencies together. "not recorded" means no number was entered, which is not the same as 0.',
    `First recorded day ${groups.reduce((a, g) => (g.firstDay < a ? g.firstDay : a), groups[0].firstDay)}, last ${groups.reduce((a, g) => (g.lastDay > a ? g.lastDay : a), groups[0].lastDay)}. "Last 30 days" counts rows whose period ended on or after ${new Date(app.clock.now().getTime() - 30 * 86_400_000).toISOString().slice(0, 10)}.`,
  ];
  if (silent.length) lines.push(`No sales rows at all for: ${silent.join(', ')}.`);
  for (const g of groups.slice(0, MAX_LINES)) {
    const recent = Object.keys(g.last30).length ? metricText(g.last30, g.currency) : 'nothing recorded';
    const more = extra?.(g);
    lines.push(`- "${g.title}" (${g.productType}) | ${shopLabel(g.marketplace)} | ${SOURCE_LABELS[g.sourceKind] ?? g.sourceKind} | ${g.currency}. All time: ${metricText(g.all, g.currency)}. Last 30 days: ${recent}.${more ? ` ${more}` : ''}`);
  }
  if (groups.length > MAX_LINES) lines.push(`(${groups.length - MAX_LINES} more product lines are not shown here. Say so if asked about a product that is not listed, and point the owner to the Analytics page.)`);
  return lines;
}

/**
 * Week by week, the last 12 weeks (owner, 2026-12-14: "add the week to week"), the same weeks as the Analytics
 * charts: Monday to Sunday, and a row counts in the week its period ends. Orders and revenue only, like the charts.
 * One line per shop, source and currency, never added together. A week with no rows shows "-", because nothing
 * recorded is not the same as no sales.
 */
export function weeklyFacts(app: AppContext): string[] {
  const fallbackCurrency = app.settings.get('general').currency.toUpperCase();
  const first = weekStart(app.clock.now());
  first.setUTCDate(first.getUTCDate() - 7 * (WEEKS - 1));
  const weeks = Array.from({ length: WEEKS }, (_, i) => new Date(first.getTime() + i * 7 * 86_400_000).toISOString().slice(0, 10));
  const rows = app.db.all<{ marketplace: string | null; source_kind: string; currency: string | null; metric: 'orders' | 'revenue_cents'; at: string; n: number }>(
    `SELECT coalesce(o.marketplace, l.marketplace) AS marketplace, o.source_kind, l.currency, o.metric, o.period_end AS at, o.value AS n
      FROM performance_observations o LEFT JOIN listings l ON l.id = o.listing_id WHERE o.metric IN ('orders','revenue_cents') AND o.period_end >= ?`,
    weeks[0],
  );
  if (!rows.length) return [`No orders or revenue recorded in the ${WEEKS} weeks starting ${weeks[0]}.`];
  const series = new Map<string, { label: string; currency: string; orders: (number | null)[]; revenue: (number | null)[]; estimate: boolean }>();
  for (const r of rows) {
    const i = Math.floor((Date.parse(`${r.at.slice(0, 10)}T12:00:00.000Z`) - first.getTime()) / (7 * 86_400_000));
    if (i < 0 || i >= WEEKS) continue;
    const currency = (r.currency ?? fallbackCurrency).toUpperCase();
    const key = [r.marketplace ?? '', r.source_kind, currency].join('|');
    let s = series.get(key);
    if (!s) {
      s = { label: `${shopLabel(r.marketplace)} | ${SOURCE_LABELS[r.source_kind] ?? r.source_kind} | ${currency}`, currency, orders: new Array(WEEKS).fill(null), revenue: new Array(WEEKS).fill(null), estimate: r.source_kind === 'estimate' };
      series.set(key, s);
    }
    const arr = r.metric === 'orders' ? s.orders : s.revenue;
    arr[i] = (arr[i] ?? 0) + r.n;
  }
  const show = (v: (number | null)[], cur?: string) => v.map((x) => (x === null ? '-' : cur ? money(x, cur) : String(x))).join(', ');
  const lines = [`Weeks (each starts on the Monday shown): ${weeks.join(', ')}. "-" means nothing was recorded that week.`];
  for (const s of [...series.values()].sort((a, b) => Number(a.estimate) - Number(b.estimate) || a.label.localeCompare(b.label))) {
    lines.push(`- ${s.label}. Orders: ${show(s.orders)}. Revenue: ${show(s.revenue, s.currency)}.`);
  }
  return lines;
}
