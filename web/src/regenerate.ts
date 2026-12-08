// One Regenerate action for every place that fixes a Rework item: the Rework workbench and the product page
// (owner, 2026-12-07: "there should be a regenerate button on every item that needs to be edited, on their
// individual page when you click open"). Both call the same server route, so the rules stay in one place.
import { api } from './api.ts';

/** Why an item is on the Rework list, in words. */
export const REWORK_REASON: Record<string, string> = { failed: 'Production failed', qa_failed: 'Failed QA', rejected: 'Rejected', revision_requested: 'Returned for revision', regenerate_requested: 'Regenerated' };

/** Notes of 3 characters or more guide the new version; anything shorter is a fresh try with a new seed. */
const withNotes = (notes: string) => notes.trim().length >= 3;

export const regenerateLabel = (notes: string) => (withNotes(notes) ? 'Regenerate with these notes' : 'Regenerate (fresh try)');

/**
 * Makes a new version from a Rework item. It goes through QA and lands in Batch approval. Notes are checked by the AI
 * first (owner, 2026-12-08): a refused note throws with the AI's tip and nothing is made; when the AI can't be reached
 * the regenerate waits in line (shown under "Waiting for the AI") and newVersionId is null. Returns the toast text.
 */
export async function regenerateReworkItem(versionId: string, notes: string): Promise<{ newVersionId: string | null; message: string }> {
  const r = await api<{ newVersionId?: string; queued?: boolean; message?: string }>(`/rework/${versionId}/regenerate`, { body: { notes } });
  if (r.queued) return { newVersionId: null, message: r.message ?? 'Waiting for the AI to check your notes. Nothing has been made yet.' };
  return { newVersionId: r.newVersionId ?? null, message: withNotes(notes) ? 'Making a new version with your notes. It will be in Batch approval.' : 'Making a fresh version. It will be in Batch approval.' };
}
