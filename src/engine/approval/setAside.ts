import type { AppContext } from '../../app/context.ts';
import { notFound } from '../../core/errors.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { refreshBatchesForVersion } from './batches.ts';
import { clearHold } from './holds.ts';

/*
 * "Set aside" (owner, 2026-12-12): "there needs to be a manual override to remove things from the queue ... the things
 * that repeatedly still get denied no matter what response I put ... I need a way to manually remove that item from the
 * list it's in."
 *
 * Setting an item aside takes it off Batch approval and off Rework straight away. No reason is asked for and nothing is
 * checked by the AI. It is NOT a decision: it writes no approval_decisions row, so it is never counted as a rejection,
 * never reaches the notes the AI reads, and never invalidates an approval. Nothing is deleted and the product is not
 * archived. Notes still waiting for, or refused by, the reason check for this item are dropped with it, so they don't
 * sit in the Waiting notes list or go through later. "Put back" brings the item back exactly as it was. Deciding the
 * item later (from the Set aside list) also ends it.
 */

export interface SetAsideInfo { note: string; setBy: string; setAt: string }

const DROP_REASON = 'Item set aside by hand';

export function setAsideFor(app: AppContext, versionId: string): SetAsideInfo | null {
  const r = app.db.get<{ note: string; set_by: string; set_at: string }>('SELECT note, set_by, set_at FROM set_aside WHERE version_id = ?', versionId);
  return r ? { note: r.note, setBy: r.set_by, setAt: r.set_at } : null;
}

/**
 * Drops the notes still waiting for, or refused by, the reason check for one version (decisions are queued against
 * its batch items; notes and Rework regenerates against the version), so they don't go through later. Used by Set
 * aside and Start over. Returns how many were dropped.
 */
export function dropOpenNotes(app: AppContext, versionId: string, reason: string, now = new Date().toISOString()): number {
  return app.db.run(
    `UPDATE reason_queue SET status = 'dismissed', drop_reason = ?, finished_at = ?
      WHERE status IN ('waiting','refused') AND kind NOT IN ('lesson','dismiss','variation')
        AND (target = ? OR target IN (SELECT id FROM approval_items WHERE version_id = ?))`,
    reason, now, versionId, versionId,
  ).changes;
}

/** Takes a version off Batch approval and Rework. The optional note is only a reminder for you: never checked, never sent to the AI. */
export function setAside(app: AppContext, versionId: string, noteRaw = '', actor: AuditActor = 'user'): SetAsideInfo & { droppedNotes: number } {
  if (!app.db.value('SELECT 1 FROM product_versions WHERE id = ?', versionId)) throw notFound('Version', versionId);
  const note = noteRaw.trim().slice(0, 500);
  const now = new Date().toISOString();
  let droppedNotes = 0;
  app.db.tx(() => {
    app.db.run('INSERT INTO set_aside (version_id, note, set_by, set_at) VALUES (?, ?, ?, ?) ON CONFLICT(version_id) DO UPDATE SET note = excluded.note, set_by = excluded.set_by, set_at = excluded.set_at', versionId, note, actor, now);
    droppedNotes = dropOpenNotes(app, versionId, DROP_REASON, now);
    audit(app.db, actor, 'approval.set_aside', 'version', versionId, { note, droppedNotes });
  });
  clearHold(app, versionId, actor, 'released');
  refreshBatchesForVersion(app, versionId);
  return { note, setBy: actor, setAt: now, droppedNotes };
}

/** Puts a set-aside version back where it was. Returns false when it wasn't set aside. */
export function putBack(app: AppContext, versionId: string, actor: AuditActor = 'user'): boolean {
  if (!app.db.value('SELECT 1 FROM product_versions WHERE id = ?', versionId)) throw notFound('Version', versionId);
  const changed = app.db.run('DELETE FROM set_aside WHERE version_id = ?', versionId).changes > 0;
  if (changed) {
    audit(app.db, actor, 'approval.put_back', 'version', versionId, {});
    refreshBatchesForVersion(app, versionId);
  }
  return changed;
}

/** A decision on the item ends the set-aside quietly (the decision is the record). */
export function endSetAside(app: AppContext, versionId: string): void {
  app.db.run('DELETE FROM set_aside WHERE version_id = ?', versionId);
}

/** Everything set aside, newest first, for the folded list on Batch approval. */
export function listSetAside(app: AppContext) {
  return app.db.all<{ version_id: string; version_no: number; status: string; product_id: string; title: string; product_type: string; current: number; note: string; set_by: string; set_at: string; item_id: string | null; batch_id: string | null; batch_name: string | null }>(
    `SELECT s.version_id, v.version_no, v.status, p.id AS product_id, p.title, p.product_type, (p.current_version_id = v.id) AS current, s.note, s.set_by, s.set_at,
        i.id AS item_id, i.batch_id, (SELECT b.name FROM approval_batches b WHERE b.id = i.batch_id) AS batch_name
       FROM set_aside s JOIN product_versions v ON v.id = s.version_id JOIN products p ON p.id = v.product_id
       LEFT JOIN approval_items i ON i.id = (SELECT i2.id FROM approval_items i2 WHERE i2.version_id = v.id ORDER BY i2.added_at DESC LIMIT 1)
      ORDER BY s.set_at DESC LIMIT 500`);
}
