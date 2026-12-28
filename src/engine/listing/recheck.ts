import type { AppContext } from '../../app/context.ts';
import { listingsForVersion, getVersion, updateVersion } from '../../db/repos.ts';
import { audit, type AuditActor } from '../../logging/logger.ts';
import { isMarketplace, rulesFor, validateListing, listingHashOf, invalidateApprovals, type ListingDraft } from './service.ts';
import { rebuildListingImages, listingImageTarget } from '../packaging/service.ts';
import { runReleaseQa } from '../qa/service.ts';
import { onPipelineEnded } from '../../jobs/pipeline.ts';

/** Runs the release checks again, and puts a version that failed only on them back to "ready" once they pass. */
export async function rerunReleaseChecks(app: AppContext, versionId: string): Promise<void> {
  if (!app.assets.forVersion(versionId).some((a) => a.kind === 'package_zip')) return;
  await runReleaseQa(app, versionId);
  const v = getVersion(app.db, versionId);
  if (v.status === 'qa_failed' && v.qa_status !== 'failed') {
    updateVersion(app.db, versionId, { status: 'ready', error: null });
    onPipelineEnded(app, versionId, null);
  }
}

export interface RecheckResult {
  checked: number;
  nowReady: number;
  stillInvalid: { id: string; title: string; marketplace: string; issues: string[] }[];
  imagesRebuilt: number;
  skippedVersions: number;
}

/**
 * Re-checks every "invalid" listing against the rules as they are now (owner asked 2026-12-09, after the image rule was
 * brought back to what Gumroad and Etsy allow). Versions with fewer shop images than the target get them drawn again
 * from their preview pages first. Never calls the AI: titles, descriptions and tags are kept exactly as they were.
 * A version is left alone (no new images) when any of its listings is approved, exported or on a marketplace,
 * because those point at the images they were approved or posted with.
 */
export async function recheckInvalidListings(app: AppContext, actor: AuditActor = 'user'): Promise<RecheckResult> {
  const invalid = app.db.all<{ id: string; version_id: string }>("SELECT id, version_id FROM listings WHERE status = 'invalid' ORDER BY updated_at");
  const target = listingImageTarget(app);
  const result: RecheckResult = { checked: 0, nowReady: 0, stillInvalid: [], imagesRebuilt: 0, skippedVersions: 0 };
  const versions = [...new Set(invalid.map((r) => r.version_id))];
  for (const versionId of versions) {
    const siblings = listingsForVersion(app.db, versionId);
    const locked = siblings.some((l) => !['invalid', 'ready', 'draft', 'failed'].includes(l.status))
      || !!app.db.get("SELECT 1 FROM approval_decisions WHERE version_id = ? AND decision = 'approved' AND invalidated_at IS NULL", versionId);
    const have = app.assets.forVersion(versionId, 'listing_image').length;
    if (have < target) {
      if (locked) result.skippedVersions++;
      else {
        try {
          if (await rebuildListingImages(app, versionId)) result.imagesRebuilt++;
        } catch (err) {
          app.log.warn('Could not redraw listing images', { versionId, err: (err as Error).message });
        }
      }
    }
    let touched = false;
    const images = app.assets.forVersion(versionId, 'listing_image').sort((a, b) => (a.page_index ?? 0) - (b.page_index ?? 0));
    for (const l of listingsForVersion(app.db, versionId)) {
      if (l.status !== 'invalid' && !(l.status === 'ready' && !locked)) {
        // A draft or failed listing is not re-checked, but redrawing the version's images deleted the ones it pointed at.
        // Aim it at the new pictures (nothing else about it changes: status, words and checks stay as they were).
        if (!locked && isMarketplace(l.marketplace) && images.length && l.image_asset_ids.some((id) => !app.db.get('SELECT 1 FROM assets WHERE id = ?', id))) {
          const ids = images.slice(0, rulesFor(app, l.marketplace).imagesMax).map((a) => a.id);
          const hash = listingHashOf({ title: l.title, description: l.description, tags: l.tags, price_cents: l.price_cents, image_asset_ids: ids, file_asset_ids: l.file_asset_ids, currency: l.currency, attributes: l.attributes });
          app.db.update('listings', l.id, { image_asset_ids: JSON.stringify(ids), listing_hash: hash, updated_at: new Date().toISOString() });
        }
        continue;
      }
      if (!isMarketplace(l.marketplace)) continue;
      const rules = rulesFor(app, l.marketplace);
      // Keep the old picture list when this version's images could not be redrawn (it may still point at the right files).
      const stillThere = l.image_asset_ids.every((id) => app.db.get('SELECT 1 FROM assets WHERE id = ?', id));
      const imageIds = locked && stillThere ? l.image_asset_ids : images.slice(0, rules.imagesMax).map((a) => a.id);
      const files = l.file_asset_ids.filter((id) => app.db.get('SELECT 1 FROM assets WHERE id = ?', id)).map((id) => app.assets.get(id));
      const draft: ListingDraft = { title: l.title, description: l.description, tags: l.tags, price_cents: l.price_cents, image_asset_ids: imageIds, file_asset_ids: files.map((f) => f.id) };
      const issues = validateListing(rules, draft, files, imageIds.map((id) => app.assets.get(id)));
      const hash = listingHashOf({ ...draft, currency: l.currency, attributes: l.attributes });
      const status = issues.length ? 'invalid' : 'ready';
      const notes = [...l.validation.notes.filter((n) => !n.startsWith('Re-checked')), `Re-checked ${new Date().toISOString().slice(0, 10)} against the current rules`];
      app.db.update('listings', l.id, { image_asset_ids: JSON.stringify(imageIds), file_asset_ids: JSON.stringify(draft.file_asset_ids), listing_hash: hash, validation: JSON.stringify({ issues, notes }), status, updated_at: new Date().toISOString() });
      if (hash !== l.listing_hash) invalidateApprovals(app, l.id, 'Listing re-checked with new images', actor);
      touched = true;
      if (l.status !== 'invalid') continue;
      result.checked++;
      if (status === 'ready') result.nowReady++;
      else result.stillInvalid.push({ id: l.id, title: l.title, marketplace: l.marketplace, issues: issues.map((i) => `${i.field} ${i.message}`) });
    }
    if (touched) await rerunReleaseChecks(app, versionId);
  }
  audit(app.db, actor, 'listings.rechecked', 'listing', null, { checked: result.checked, nowReady: result.nowReady, stillInvalid: result.stillInvalid.length, imagesRebuilt: result.imagesRebuilt, skippedVersions: result.skippedVersions });
  return result;
}

