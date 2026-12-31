import type { AppContext } from '../../app/context.ts';
import { reviewItemFor } from './batches.ts';
import { openWarnings, unacceptedApprovals } from './warnings.ts';
import { reworkCounts } from './rework.ts';
import { publishingLocked } from '../publishing/lock.ts';

/*
 * The Review page as one flat list, and the To do page's numbers (owner, 2026-12-26: "easier to navigate, more clearly
 * understood what I am doing"). Before this you opened a batch, then a line in it, and most batches held one product.
 * Batches still exist underneath and are a filter here. Everything is counted by the same rule, so the menu, To do and
 * the list can't disagree.
 */

/** A finished newest version nobody has decided on, on a product that isn't put away, and not set aside by hand. */
const WAITING = `FROM products p JOIN product_versions v ON v.id = p.current_version_id
  WHERE v.status = 'ready' AND p.status = 'active' AND NOT EXISTS (SELECT 1 FROM set_aside s WHERE s.version_id = v.id)`;

export function awaitingReview(app: AppContext): number {
  return app.db.value<number>(`SELECT count(*) ${WAITING}`) ?? 0;
}

export type ReviewRow = {
  itemId: string;
  versionId: string;
  productId: string;
  title: string;
  productType: string;
  versionNo: number;
  finishedAt: string;
  /** How many yellow flags are open, or null when the checks said "with warnings" and the details are gone. */
  warnings: number | null;
  onHold: boolean;
  /** Approved before the warning rule and still waiting for "These are fine". */
  approvedEarlier: boolean;
  /** You sent an earlier version back, rejected it, or it failed: this one replaces it. */
  again: boolean;
  batches: { id: string; name: string }[];
};

export function reviewList(app: AppContext): { waiting: ReviewRow[]; batches: { id: string; name: string; fromPlan: boolean; waiting: number }[] } {
  const rows = app.db.all<{ id: string; product_id: string; title: string; product_type: string; version_no: number; qa_status: string; updated_at: string; held: number; again: number }>(
    `SELECT v.id, v.product_id, p.title, p.product_type, v.version_no, v.qa_status, v.updated_at,
        EXISTS (SELECT 1 FROM research_holds h WHERE h.version_id = v.id) AS held,
        EXISTS (SELECT 1 FROM product_versions o WHERE o.product_id = p.id AND o.version_no < v.version_no
          AND (o.error IS NOT NULL OR o.qa_status = 'failed' OR EXISTS (SELECT 1 FROM approval_decisions d WHERE d.version_id = o.id AND d.decision <> 'approved'))) AS again
      ${WAITING} ORDER BY v.updated_at DESC, v.id DESC`);
  const seen = new Map<string, { id: string; name: string; fromPlan: boolean; waiting: number }>();
  const batchesOf = (versionId: string) => app.db.all<{ id: string; name: string; origin: string }>('SELECT DISTINCT b.id, b.name, b.origin FROM approval_items i JOIN approval_batches b ON b.id = i.batch_id WHERE i.version_id = ? ORDER BY b.created_at DESC', versionId)
    .map((b) => {
      const x = seen.get(b.id) ?? { id: b.id, name: b.name, fromPlan: b.origin === 'scheduler', waiting: 0 };
      x.waiting += 1;
      seen.set(b.id, x);
      return { id: b.id, name: b.name };
    });
  const waiting = rows.map((r): ReviewRow => {
    const itemId = reviewItemFor(app, r.id);
    const open = openWarnings(app, r.id).length;
    return { itemId, versionId: r.id, productId: r.product_id, title: r.title, productType: r.product_type, versionNo: r.version_no, finishedAt: r.updated_at, warnings: open || (r.qa_status === 'passed_with_warnings' ? null : 0), onHold: r.held === 1, approvedEarlier: false, again: r.again === 1, batches: batchesOf(r.id) };
  });
  const earlier = unacceptedApprovals(app).map((r): ReviewRow => {
    const p = app.db.get<{ product_type: string; updated_at: string }>('SELECT p.product_type, v.updated_at FROM product_versions v JOIN products p ON p.id = v.product_id WHERE v.id = ?', r.versionId)!;
    return { itemId: reviewItemFor(app, r.versionId), versionId: r.versionId, productId: r.productId, title: r.title, productType: p.product_type, versionNo: r.versionNo, finishedAt: p.updated_at, warnings: r.warnings || null, onHold: false, approvedEarlier: true, again: false, batches: batchesOf(r.versionId) };
  });
  return { waiting: [...waiting, ...earlier], batches: [...seen.values()] };
}

/** Why a product is back in Review: what happened to the version before this one. Only what was recorded. */
export function whyAgain(app: AppContext, productId: string, versionNo: number): { versionNo: number; decision: string | null; startedOver: boolean; notes: string; at: string; failed: 'check' | 'production' | null } | null {
  const o = app.db.get<{ id: string; version_no: number; error: string | null; qa_status: string; updated_at: string }>(
    'SELECT id, version_no, error, qa_status, updated_at FROM product_versions WHERE product_id = ? AND version_no < ? ORDER BY version_no DESC LIMIT 1', productId, versionNo);
  if (!o) return null;
  const d = app.db.get<{ decision: string; notes: string; started_over: number; decided_at: string }>("SELECT decision, notes, started_over, decided_at FROM approval_decisions WHERE version_id = ? AND decision <> 'approved' ORDER BY decided_at DESC LIMIT 1", o.id);
  if (d) return { versionNo: o.version_no, decision: d.decision, startedOver: d.started_over === 1, notes: d.notes, at: d.decided_at, failed: null };
  if (o.error) return { versionNo: o.version_no, decision: null, startedOver: false, notes: '', at: o.updated_at, failed: 'production' };
  if (o.qa_status === 'failed') return { versionNo: o.version_no, decision: null, startedOver: false, notes: '', at: o.updated_at, failed: 'check' };
  return null;
}

/** Everything the To do page lists. Slower than the menu's counts, so only that page asks for it. */
export function todo(app: AppContext) {
  const { waiting } = reviewList(app);
  const mine = waiting.filter((r) => !r.approvedEarlier);
  const pack = app.settings.get('packing');
  const packs = app.db.all<{ n: number }>("SELECT (SELECT count(*) FROM pack_cart_items i WHERE i.cart_id = c.id) AS n FROM pack_carts c WHERE c.status = 'open'").map((r) => r.n);
  return {
    review: { waiting: mine.length, withWarnings: mine.filter((r) => r.warnings !== 0).length, onHold: mine.filter((r) => r.onHold).length },
    earlierWarnings: waiting.length - mine.length,
    fix: reworkCounts(app),
    packs: { filling: packs.length, full: packs.filter((n) => n >= pack.targetSize).length, size: pack.targetSize, autoBuild: pack.autoBuild, notInOne: app.db.value<number>('SELECT count(*) FROM packing_backlog') ?? 0 },
    // Approved, on the product's newest version, and not up anywhere the app knows of.
    listings: {
      approvedNotPosted: app.db.value<number>(
        `SELECT count(*) FROM listings l JOIN products p ON p.current_version_id = l.version_id WHERE p.status = 'active' AND l.status IN ('ready','export_prepared')
          AND EXISTS (SELECT 1 FROM approval_decisions d WHERE d.listing_id = l.id AND d.version_id = l.version_id AND d.decision = 'approved' AND d.invalidated_at IS NULL)`) ?? 0,
      locked: publishingLocked(app),
    },
    ideas: {
      open: app.db.value<number>("SELECT count(*) FROM opportunities WHERE status IN ('new','evaluating','approved')") ?? 0,
      needType: app.db.value<number>("SELECT count(*) FROM idea_inbox WHERE status IN ('needs_type','failed')") ?? 0,
    },
  };
}
