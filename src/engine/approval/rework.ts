import type { AppContext } from '../../app/context.ts';
import { notFound } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { reviewNotesFor } from '../generation/notes.ts';
import { boxesFor, type ReviewBox } from './reviewBoxes.ts';

/** One check that did not pass, with what it said. The Fix page turns these into plain words (web/src/kickback.ts). */
export type ReworkProblem = { check: string; severity: 'hard' | 'warning'; message: string };
/** The job that gave up on this version, when one did. */
export type ReworkJob = { id: string; type: string; attempts: number; maxAttempts: number; error: string | null };

/** One version on the Fix page (called Rework until December 2026; the code keeps that name). */
export type ReworkItem = {
  versionId: string;
  productId: string;
  title: string;
  productType: string;
  category: string | null;
  versionNo: number;
  versions: number;
  current: boolean;
  status: string;
  /** rejected | revision_requested | regenerate_requested for your decisions; failed | qa_failed for the machine's. */
  reason: string;
  at: string;
  notes: string;
  marketplaces: string[];
  /** QA checks that did not pass on this version's latest checks, without the page or field suffix. */
  checks: string[];
  /** 'hard' when a check failed outright, 'warning' when only warnings, null when QA said nothing. */
  severity: 'hard' | 'warning' | null;
  /** The same checks with their own words, blocking ones first. */
  problems: ReworkProblem[];
  /** The shop listing a failed listing check is about, so the card can open it. */
  listingId: string | null;
  /** The failed job behind a version the factory couldn't finish. */
  job: ReworkJob | null;
  error: string | null;
  /** First page preview, shown only when Preview is pressed. */
  thumb: string | null;
  fixedAt: string | null;
  /** 'auto' when it was marked fixed because a newer version was approved; else who pressed Mark fixed. */
  fixedBy: string | null;
  /** When it was set aside by hand (taken off the list without a reason or a decision), or null. */
  setAsideAt: string | null;
  /** Page previews (asset ids), for the workbench. */
  pages: string[];
  /** The product's newest version number, and its status, so the workbench can say where the fix is. */
  latest: { versionId: string; versionNo: number; status: string; setAside: boolean } | null;
  /** Extra notes written on the Rework page ("Add note"), newest first. */
  myNotes: { id: string; notes: string; at: string }[];
  /** Boxes drawn on the page previews with your reject or revise notes. */
  boxes: ReviewBox[];
  /** Rejected with Start over (owner, 2026-12-14): a fresh version was started straight away; the note is yours only. */
  startedOver: boolean;
};

const YOUR_DECISIONS = "'rejected','revision_requested','regenerate_requested'";
/**
 * Stopped by the machine and already replaced by the version being made (or waiting in Review) now. Making a new
 * version marks the old one superseded; without this it would vanish from the page the moment you press Remake, instead
 * of moving to "Being remade" like the ones you sent back.
 */
const REPLACED = `(v.status = 'superseded' AND (v.error IS NOT NULL OR v.qa_status = 'failed')
      AND EXISTS (SELECT 1 FROM product_versions c WHERE c.id = p.current_version_id AND c.version_no = v.version_no + 1 AND c.status IN ('in_progress','ready')))`;

function qaFlags(app: AppContext, versionId: string): Pick<ReworkItem, 'checks' | 'severity' | 'problems' | 'listingId'> {
  const rows = app.db.all<{ check_code: string; severity: 'hard' | 'warning'; message: string }>(
    `SELECT r.check_code, r.severity, r.message FROM qa_results r JOIN qa_runs q ON q.id = r.qa_run_id
      WHERE q.version_id = ? AND r.passed = 0 AND q.started_at = (SELECT max(q2.started_at) FROM qa_runs q2 WHERE q2.version_id = q.version_id AND q2.kind = q.kind)
      ORDER BY r.severity = 'hard' DESC, r.check_code`,
    versionId,
  );
  const checks = [...new Set(rows.map((r) => r.check_code.replace(/:.*/, '')))];
  const severity = rows.some((r) => r.severity === 'hard') ? 'hard' : rows.length ? 'warning' : null;
  const shop = rows.find((r) => r.severity === 'hard' && r.check_code.startsWith('listing_'))?.check_code.split(':')[1];
  const listingId = shop ? app.db.value<string>('SELECT id FROM listings WHERE version_id = ? AND marketplace = ?', versionId, shop) ?? null : null;
  return { checks, severity, listingId, problems: rows.map((r) => ({ check: r.check_code, severity: r.severity, message: r.message })) };
}

function failedJob(app: AppContext, versionId: string): ReworkJob | null {
  return app.db.get<ReworkJob>("SELECT id, type, attempts, max_attempts AS maxAttempts, last_error AS error FROM jobs WHERE version_id = ? AND status = 'failed' ORDER BY updated_at DESC LIMIT 1", versionId) ?? null;
}

function latestOf(app: AppContext, versionId: string | null): ReworkItem['latest'] {
  const r = app.db.get<{ id: string; version_no: number; status: string; aside: number }>('SELECT id, version_no, status, EXISTS (SELECT 1 FROM set_aside s WHERE s.version_id = v.id) AS aside FROM product_versions v WHERE id = ?', versionId ?? '');
  return r ? { versionId: r.id, versionNo: r.version_no, status: r.status, setAside: r.aside === 1 } : null;
}

/**
 * Everything on the Fix page, in two groups: what the factory failed (production or QA) and what you
 * rejected, returned for revision or regenerated. Older versions are included. An item leaves the list when it is
 * marked fixed or set aside by hand; `showFixed` brings both back.
 */
export function reworkList(app: AppContext, opts: { showFixed?: boolean; productId?: string } = {}): { machine: ReworkItem[]; yours: ReworkItem[] } {
  // Set-aside items (taken off by hand, owner 2026-12-12) hide with the fixed ones and come back with "Show done".
  // Archived and retired products are put away, so they don't ask for anything either.
  const fixedFilter = opts.showFixed ? "AND (p.status = 'active' OR m.version_id IS NOT NULL OR s.version_id IS NOT NULL)" : "AND m.version_id IS NULL AND s.version_id IS NULL AND p.status = 'active'";
  // One product only (its detail page). The id is bound, never pasted into the SQL.
  const productFilter = opts.productId ? 'AND v.product_id = ?' : '';
  const productArgs = opts.productId ? [opts.productId] : [];
  const base = (extra = '') => `SELECT ${extra}v.id AS version_id, v.product_id, v.version_no, v.status, v.qa_status, v.error, v.updated_at, p.title, p.product_type, p.current_version_id,
      (SELECT name FROM categories c WHERE c.id = p.category_id) AS category,
      (SELECT count(*) FROM product_versions v2 WHERE v2.product_id = p.id) AS versions,
      (SELECT a.id FROM assets a WHERE a.version_id = v.id AND a.role = 'preview' ORDER BY a.page_index LIMIT 1) AS thumb,
      m.marked_at, m.marked_by, s.set_at AS aside_at
    FROM product_versions v JOIN products p ON p.id = v.product_id LEFT JOIN rework_marks m ON m.version_id = v.id LEFT JOIN set_aside s ON s.version_id = v.id`;
  type Row = { version_id: string; product_id: string; version_no: number; status: string; qa_status: string; error: string | null; updated_at: string; title: string; product_type: string; current_version_id: string | null; category: string | null; versions: number; thumb: string | null; marked_at: string | null; marked_by: string | null; aside_at: string | null };
  const shape = (r: Row, reason: string, at: string, notes: string, marketplaces: string[]): ReworkItem => ({
    versionId: r.version_id, productId: r.product_id, title: r.title, productType: r.product_type, category: r.category, versionNo: r.version_no, versions: r.versions,
    current: r.current_version_id === r.version_id, status: r.status, reason, at, notes, marketplaces, ...qaFlags(app, r.version_id), error: r.error, thumb: r.thumb, fixedAt: r.marked_at, fixedBy: r.marked_by, setAsideAt: r.aside_at, pages: app.db.all<{ id: string }>("SELECT id FROM assets WHERE version_id = ? AND role = 'preview' ORDER BY page_index LIMIT 6", r.version_id).map((a) => a.id), latest: latestOf(app, r.current_version_id), job: reason === 'failed' ? failedJob(app, r.version_id) : null, myNotes: reviewNotesFor(app, r.version_id), boxes: boxesFor(app, r.version_id), startedOver: false,
  });

  const yours = app.db.all<Row & { decision: string; decided_at: string; notes: string; markets: string | null; started_over: number }>(
    `${base('d.decision, d.decided_at, d.notes, d.markets, d.started_over, ')} JOIN (
        SELECT d.version_id, d.decision, d.decided_at, d.notes, d.started_over,
          (SELECT group_concat(DISTINCT d2.marketplace) FROM approval_decisions d2 WHERE d2.version_id = d.version_id AND d2.marketplace IS NOT NULL) AS markets
        FROM approval_decisions d
        WHERE d.decision IN (${YOUR_DECISIONS}) AND d.decided_at = (SELECT max(d3.decided_at) FROM approval_decisions d3 WHERE d3.version_id = d.version_id AND d3.decision IN (${YOUR_DECISIONS}))
        GROUP BY d.version_id
      ) d ON d.version_id = v.id
      WHERE 1 = 1 ${fixedFilter} ${productFilter} ORDER BY d.decided_at DESC`,
    ...productArgs,
  ).map((r) => ({ ...shape(r, r.decision, r.decided_at, r.notes, r.markets ? r.markets.split(',') : []), startedOver: r.started_over === 1 }));

  const machine = app.db.all<Row>(
    `${base()} WHERE (v.status IN ('failed','qa_failed') OR ${REPLACED})
      AND NOT EXISTS (SELECT 1 FROM approval_decisions d WHERE d.version_id = v.id AND d.decision IN (${YOUR_DECISIONS})) ${fixedFilter} ${productFilter}
      ORDER BY v.updated_at DESC`,
    ...productArgs,
  ).map((r) => shape(r, r.status !== 'superseded' ? r.status : r.qa_status === 'failed' ? 'qa_failed' : 'failed', r.updated_at, '', []));

  return { machine, yours };
}

/**
 * The Fix items still waiting for one product, newest first (owner, 2026-12-07: "there should be a regenerate
 * button on every item that needs to be edited, on their individual page"). Empty when nothing needs fixing, so the
 * product page shows Regenerate only for products on the Fix list.
 */
export function reworkForProduct(app: AppContext, productId: string): ReworkItem[] {
  const { machine, yours } = reworkList(app, { productId });
  return [...machine, ...yours].sort((a, b) => b.at.localeCompare(a.at));
}

const WAITING = `NOT EXISTS (SELECT 1 FROM rework_marks m WHERE m.version_id = v.id)
      AND NOT EXISTS (SELECT 1 FROM set_aside s WHERE s.version_id = v.id)
      AND (v.status IN ('failed','qa_failed') OR EXISTS (SELECT 1 FROM approval_decisions d WHERE d.version_id = v.id AND d.decision IN (${YOUR_DECISIONS})))`;

export interface ReworkCounts {
  /** Products whose newest version is waiting on you: the menu count. */
  needsYou: number;
  /** Products already on a newer version, listed only so you can see they're handled. */
  remaking: number;
  /** needsYou, split by why. */
  stoppedByCheck: number;
  couldntFinish: number;
  rejected: number;
}

/** Counted per product, the way the Fix page shows them: one card each, older versions folded in (owner, 2026-12-26). */
export function reworkCounts(app: AppContext): ReworkCounts {
  const now = app.db.all<{ status: string; mine: number; n: number }>(
    `SELECT v.status, EXISTS (SELECT 1 FROM approval_decisions d WHERE d.version_id = v.id AND d.decision IN (${YOUR_DECISIONS})) AS mine, count(*) AS n
       FROM products p JOIN product_versions v ON v.id = p.current_version_id WHERE p.status = 'active' AND ${WAITING} GROUP BY 1, 2`);
  const sum = (f: (r: { status: string; mine: number }) => boolean) => now.filter(f).reduce((n, r) => n + r.n, 0);
  const remaking = app.db.value<number>(
    `SELECT count(*) FROM products p WHERE p.status = 'active' AND EXISTS (SELECT 1 FROM product_versions v WHERE v.product_id = p.id AND (${WAITING} OR (${REPLACED} AND NOT EXISTS (SELECT 1 FROM rework_marks m WHERE m.version_id = v.id) AND NOT EXISTS (SELECT 1 FROM set_aside s WHERE s.version_id = v.id))))
       AND NOT EXISTS (SELECT 1 FROM product_versions v WHERE v.id = p.current_version_id AND ${WAITING})`) ?? 0;
  return { needsYou: sum(() => true), remaking, stoppedByCheck: sum((r) => !r.mine && r.status === 'qa_failed'), couldntFinish: sum((r) => !r.mine && r.status === 'failed'), rejected: sum((r) => !!r.mine) };
}

export function markFixed(app: AppContext, versionId: string, fixed: boolean, actor: AuditActor = 'user'): { versionId: string; fixed: boolean } {
  if (!app.db.value('SELECT 1 FROM product_versions WHERE id = ?', versionId)) throw notFound('Version', versionId);
  if (fixed) app.db.run('INSERT OR IGNORE INTO rework_marks (version_id, marked_at, marked_by) VALUES (?, ?, ?)', versionId, new Date().toISOString(), actor);
  else app.db.run('DELETE FROM rework_marks WHERE version_id = ?', versionId);
  audit(app.db, actor, fixed ? 'rework.marked_fixed' : 'rework.reopened', 'version', versionId);
  return { versionId, fixed };
}
