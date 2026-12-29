// One "remake" action for every place that fixes something: the Fix page and the product page
// (owner, 2026-12-07: "there should be a regenerate button on every item that needs to be edited, on their
// individual page when you click open"). Both call the same server route, so the rules stay in one place.
import { api } from './api.ts';

/** Notes of 3 characters or more guide the new version; anything shorter is a fresh try with a new seed. */
const withNotes = (notes: string) => notes.trim().length >= 3;

export const regenerateLabel = (notes: string) => (withNotes(notes) ? 'Remake with this note' : 'Remake it (fresh try)');

/**
 * Makes a new version from an item on Fix. It goes through the checks and lands in Review. The AI looks at the notes
 * first (owner, 2026-12-08) and may answer with a tip: call this through useAdvice(). Returns the toast text.
 */
export async function regenerateReworkItem(versionId: string, notes: string, anyway: boolean, params?: Record<string, unknown>): Promise<{ newVersionId: string | null; message: string }> {
  const r = await api<{ newVersionId?: string }>(`/rework/${versionId}/regenerate`, { body: { notes, anyway, ...(params && { params }) } });
  return { newVersionId: r.newVersionId ?? null, message: withNotes(notes) ? "Making a new version with your note. It comes to Review when it's ready." : "Making a fresh version. It comes to Review when it's ready." };
}
