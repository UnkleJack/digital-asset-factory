import type { AppContext } from '../../app/context.ts';
import { AppError } from '../../core/errors.ts';

/**
 * The master Publishing lock (owner's decision, 2026-12-05). While it is engaged, nothing can leave the app:
 * no direct posting, no export packages, no auto-publish after approval, and no Gumroad sales pull.
 * It is stored as `marketplaces.publishingEnabled`, which is `false` by default (locked) so a fresh or
 * restored install can never post by accident. Recording a publication you made by hand is only
 * bookkeeping, so it is not blocked.
 */
export function publishingLocked(app: AppContext): boolean {
  return !app.settings.get('marketplaces').publishingEnabled;
}

export const PUBLISHING_LOCKED_MESSAGE = 'Publishing is locked. Nothing can be posted or exported until you unlock it (Settings → Selling → Marketplaces, or the Unlock button at the top of Publishing).';

export function assertPublishingUnlocked(app: AppContext, what: string): void {
  if (publishingLocked(app)) throw new AppError('publishing_locked', `${what} is blocked. ${PUBLISHING_LOCKED_MESSAGE}`, { httpStatus: 409 });
}
