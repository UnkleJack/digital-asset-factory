/*
 * The parts of the catalog and the verification report that only this computer knows (owner, 2026-12-21):
 * the products actually made, the types built in the app, this computer's prices, and what this computer has
 * really done (made each type, heard back from each AI, exported to each marketplace, backed up, run the tests).
 * All of it is read from the live database at the moment the page asks; none of it is written to the repo,
 * because data/ never leaves the Mac (Constitution Art. 2).
 */
import type { AppContext } from '../../app/context.ts';
import { builtInTypes, isCustomType, productTypes } from '../producttypes/registry.ts';
import { DEFAULT_PRICES } from '../../config/settings.ts';
import { TEXT_PROVIDER_IDS, IMAGE_PROVIDER_IDS } from '../generation/providers.ts';
import { MARKETPLACES, MARKETPLACE_LABELS } from '../../core/marketplaces.ts';
import { listBackups } from '../../ops/backup.ts';
import { typeCatalog, FALLBACK_PRICE_CENTS } from './typeCatalog.ts';
import { docDrift } from './docDrift.ts';
import { codeFingerprint, readTestRecord, PLATFORM_NAMES } from './testResults.ts';
import { testStatus } from './markdown.ts';

export interface LiveProduct {
  id: string;
  title: string;
  productType: string;
  typeName: string;
  category: string;
  status: string;
  versionNo: number | null;
  versionStatus: string | null;
  qaStatus: string | null;
  listings: { marketplace: string; status: string }[];
  createdAt: string;
  updatedAt: string;
}

export function liveCatalog(app: AppContext) {
  const names = new Map(productTypes().map((t) => [t.id, t] as const));
  const rows = app.db.all<{ id: string; title: string; product_type: string; status: string; created_at: string; updated_at: string; version_no: number | null; v_status: string | null; qa_status: string | null }>(
    `SELECT p.id, p.title, p.product_type, p.status, p.created_at, p.updated_at, v.version_no, v.status AS v_status, v.qa_status
     FROM products p LEFT JOIN product_versions v ON v.id = p.current_version_id ORDER BY p.created_at DESC`,
  );
  const listings = new Map<string, { marketplace: string; status: string }[]>();
  for (const l of app.db.all<{ product_id: string; marketplace: string; status: string }>(
    `SELECT l.product_id, l.marketplace, l.status FROM listings l JOIN products p ON p.id = l.product_id WHERE l.version_id = p.current_version_id ORDER BY l.marketplace`,
  )) listings.set(l.product_id, [...(listings.get(l.product_id) ?? []), { marketplace: l.marketplace, status: l.status }]);
  const products: LiveProduct[] = rows.map((r) => {
    const t = names.get(r.product_type);
    return {
      id: r.id,
      title: r.title,
      productType: r.product_type,
      typeName: t?.name ?? `${r.product_type} (no longer in the code)`,
      category: t?.category ?? '-',
      status: r.status,
      versionNo: r.version_no,
      versionStatus: r.v_status,
      qaStatus: r.qa_status,
      listings: listings.get(r.id) ?? [],
      createdAt: r.created_at,
      updatedAt: r.updated_at,
    };
  });
  const prices = app.settings.get('marketplaces').defaultPriceCents;
  const custom = productTypes().filter((t) => isCustomType(t.id)).map((t) => ({ id: t.id, name: t.name, category: t.category, description: t.description }));
  return {
    ...typeCatalog(),
    // This computer's price for each type (Settings can change them), next to the built-in one in the catalog.
    pricesHere: Object.fromEntries(builtInTypes().map((t) => [t.id, prices[t.id] ?? DEFAULT_PRICES[t.id] ?? t.defaultPriceCents ?? FALLBACK_PRICE_CENTS])),
    customTypes: custom,
    products,
  };
}

export type CheckState = 'done' | 'partly' | 'never';
export interface MachineCheck { id: string; label: string; state: CheckState; detail: string; lastAt: string | null }

const at = (s: string | null | undefined) => s ?? null;

/** What this computer has actually done, for the "untested here" part of the report. */
export function machineChecks(app: AppContext): { types: MachineCheck[]; ai: MachineCheck[]; marketplaces: MachineCheck[]; other: MachineCheck[] } {
  const typeRows = new Map(
    app.db.all<{ product_type: string; made: number; passed: number; approved: number; listed: number; last: string }>(
      `SELECT p.product_type,
              count(DISTINCT p.id) AS made,
              count(DISTINCT CASE WHEN v.qa_status IN ('passed','passed_with_warnings') THEN p.id END) AS passed,
              count(DISTINCT CASE WHEN v.status = 'approved' THEN p.id END) AS approved,
              count(DISTINCT CASE WHEN l.status IN ('export_prepared','published_manual','published_verified') THEN p.id END) AS listed,
              max(p.created_at) AS last
       FROM products p LEFT JOIN product_versions v ON v.product_id = p.id LEFT JOIN listings l ON l.version_id = v.id
       GROUP BY p.product_type`,
    ).map((r) => [r.product_type, r] as const),
  );
  const types: MachineCheck[] = builtInTypes().map((t) => {
    const r = typeRows.get(t.id);
    if (!r) return { id: t.id, label: t.name, state: 'never', detail: 'Never made on this computer', lastAt: null };
    const steps = [`made ${r.made}`, `passed QA ${r.passed}`, `approved ${r.approved}`, `exported or published ${r.listed}`];
    return { id: t.id, label: t.name, state: r.passed ? 'done' : 'partly', detail: `${steps.join(', ')}${r.passed ? '' : '. None has passed QA here yet'}`, lastAt: at(r.last) };
  });

  const runs = (where: string, id: string) =>
    app.db.get<{ ok: string | null; bad: string | null; fails: number }>(
      `SELECT max(CASE WHEN status = 'succeeded' THEN finished_at END) AS ok, max(CASE WHEN status = 'failed' THEN finished_at END) AS bad, sum(status = 'failed') AS fails
       FROM generation_runs WHERE provider = ? AND ${where}`, id,
    ) ?? { ok: null, bad: null, fails: 0 };
  const checks = (kind: 'image' | 'vision', id?: string) =>
    app.db.get<{ ok: string | null }>(`SELECT max(checked_at) AS ok FROM ai_checks WHERE kind = ? AND ok = 1 ${id ? 'AND provider = ?' : ''}`, ...(id ? [kind, id] : [kind])) ?? { ok: null };
  const aiCheck = (id: string, label: string, r: { ok: string | null; bad: string | null; fails: number }, checkOk: string | null = null): MachineCheck => {
    const ok = [r.ok, checkOk].filter(Boolean).sort().at(-1) ?? null;
    if (ok) return { id, label, state: 'done', detail: `Last answered ${ok.slice(0, 10)}${r.fails ? `; ${r.fails} failed call(s) on record` : ''}`, lastAt: ok };
    if (r.bad) return { id, label, state: 'partly', detail: `Tried ${r.fails} time(s), never answered. Last try ${r.bad.slice(0, 10)}`, lastAt: r.bad };
    return { id, label, state: 'never', detail: 'Never called on this computer', lastAt: null };
  };
  const ai: MachineCheck[] = [
    ...TEXT_PROVIDER_IDS.map((id) => aiCheck(`text:${id}`, `Text AI: ${id}`, runs("purpose NOT IN ('artwork','approval:box-read')", id))),
    ...IMAGE_PROVIDER_IDS.map((id) => aiCheck(`image:${id}`, `Image AI: ${id}`, runs("purpose = 'artwork'", id), checks('image', id).ok)),
    aiCheck('vision', 'Picture-reading AI', app.db.get<{ ok: string | null; bad: string | null; fails: number }>(
      `SELECT max(CASE WHEN status = 'succeeded' THEN finished_at END) AS ok, max(CASE WHEN status = 'failed' THEN finished_at END) AS bad, sum(status = 'failed') AS fails FROM generation_runs WHERE purpose = 'approval:box-read'`,
    ) ?? { ok: null, bad: null, fails: 0 }, checks('vision').ok),
  ];

  const marketplaces: MachineCheck[] = MARKETPLACES.map((m) => {
    const r = app.db.get<{ exported: string | null; published: string | null }>(
      `SELECT max(CASE WHEN a.operation = 'prepare_export' THEN a.finished_at END) AS exported,
              max(CASE WHEN a.operation IN ('publish','record_manual') THEN a.finished_at END) AS published
       FROM publication_attempts a JOIN listings l ON l.id = a.listing_id WHERE l.marketplace = ? AND a.status = 'succeeded'`, m,
    ) ?? { exported: null, published: null };
    const label = MARKETPLACE_LABELS[m];
    if (r.published) return { id: m, label, state: 'done', detail: `Last listing posted or recorded ${r.published.slice(0, 10)}`, lastAt: r.published };
    if (r.exported) return { id: m, label, state: 'partly', detail: `Export package made ${r.exported.slice(0, 10)}; nothing posted or recorded yet`, lastAt: r.exported };
    return { id: m, label, state: 'never', detail: 'No export or listing on this computer yet', lastAt: null };
  });

  const other: MachineCheck[] = [];
  let backups: { createdAt: string }[] = [];
  try {
    backups = listBackups(app.paths, app.settings.get('backups').folder);
  } catch { /* the folder may not exist yet */ }
  const lastBackup = backups.map((b) => b.createdAt).sort().at(-1) ?? null;
  other.push(lastBackup ? { id: 'backup', label: 'Backup', state: 'done', detail: `Last backup ${lastBackup.slice(0, 10)} (${backups.length} kept)`, lastAt: lastBackup } : { id: 'backup', label: 'Backup', state: 'never', detail: 'No backup found in the backup folder', lastAt: null });
  const rec = readTestRecord(app.paths.root);
  const here = PLATFORM_NAMES[process.platform] ?? process.platform;
  other.push(
    !rec
      ? { id: 'tests', label: 'Test suite', state: 'never', detail: 'No recorded test run in this copy', lastAt: null }
      : rec.platform === process.platform
        ? { id: 'tests', label: 'Test suite', state: 'done', detail: `Recorded on ${here} ${rec.recordedAt.slice(0, 10)}`, lastAt: rec.recordedAt }
        : { id: 'tests', label: 'Test suite', state: 'never', detail: `The recorded run was on ${PLATFORM_NAMES[rec.platform] ?? rec.platform}, not on ${here}. Run npm run verify here to check this computer`, lastAt: rec.recordedAt },
  );
  return { types, ai, marketplaces, other };
}

let cached: { at: number; value: ReturnType<typeof docDrift> & { fingerprint: string } } | null = null;

/** The verification report as the app shows it: the docs check (re-read at most once a minute), the tests and this computer's checks. */
export function liveReport(app: AppContext) {
  const now = Date.now();
  if (!cached || now - cached.at > 60_000) cached = { at: now, value: { ...docDrift(app.paths.root), fingerprint: codeFingerprint(app.paths.root) } };
  const { fingerprint, ...drift } = cached.value;
  const record = readTestRecord(app.paths.root);
  return { drift, tests: { record, ...testStatus(record, fingerprint) }, machine: machineChecks(app), platform: process.platform };
}
