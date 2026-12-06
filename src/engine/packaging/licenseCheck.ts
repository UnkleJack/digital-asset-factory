import { unzipSync, strFromU8 } from 'fflate';
import type { AppContext } from '../../app/context.ts';
import { getSpec, getVersion } from '../../db/repos.ts';
import { sha256 } from '../../core/hash.ts';
import { licenseTextFor } from './service.ts';
import { licensePageMark } from './licensePage.ts';

/** The exact words the owner asked for (2026-12-05) on anything whose packaged license is out of date. */
export const NEEDS_REPACKAGING = 'needs repackaging with correct license';

export interface LicenseStatus { ok: boolean; problems: string[] }

/**
 * Whether a packaged version carries the license its tier calls for, as Settings → Selling → License text says it now,
 * in all three places: LICENSE.txt, the LICENSE.txt inside the ZIP, and the license page at the end of the PDF.
 * The year printed is the year it was packaged, so a new calendar year alone never marks a product stale.
 */
export function licenseStatus(app: AppContext, versionId: string): LicenseStatus {
  const tier = getSpec(app.db, getVersion(app.db, versionId).spec_id).license_tier;
  const assets = app.assets.forVersion(versionId, 'deliverable');
  const license = assets.find((a) => a.kind === 'license');
  const problems: string[] = [];
  if (!license || !app.assets.exists(license)) return { ok: false, problems: ['There is no LICENSE.txt'] };
  const year = (license.provenance as { year?: number }).year;
  const expected = licenseTextFor(app, tier, typeof year === 'number' ? year : undefined).text;
  if (app.assets.read(license).toString('utf8') !== expected) problems.push(`LICENSE.txt doesn't match the current ${tier} license text`);
  const zip = assets.find((a) => a.kind === 'package_zip');
  if (zip && app.assets.exists(zip)) {
    try {
      const inZip = unzipSync(app.assets.read(zip), { filter: (f) => f.name === 'LICENSE.txt' })['LICENSE.txt'];
      if (!inZip) problems.push('The ZIP has no LICENSE.txt');
      else if (strFromU8(inZip) !== expected) problems.push(`The LICENSE.txt in the ZIP doesn't match the current ${tier} license text`);
    } catch {
      problems.push('The ZIP could not be opened to check its license');
    }
  }
  const pdf = assets.find((a) => a.kind === 'pdf');
  if (pdf) {
    const mark = licensePageMark(pdf);
    if (!mark) problems.push('The PDF has no license page');
    else if (mark.licenseSha !== sha256(expected)) problems.push(`The license page in the PDF doesn't match the current ${tier} license text`);
  }
  return { ok: problems.length === 0, problems };
}

/**
 * Current versions of active products that have been packaged and whose license is missing or out of date.
 * Shown as "needs repackaging with correct license" in Settings → Selling → License text and on the product page.
 */
export function versionsNeedingRepackaging(app: AppContext): { productId: string; versionId: string; title: string; problems: string[] }[] {
  const rows = app.db.all<{ product_id: string; version_id: string; title: string }>(
    `SELECT p.id AS product_id, v.id AS version_id, p.title FROM products p JOIN product_versions v ON v.id = p.current_version_id
     WHERE p.status = 'active' AND v.status NOT IN ('superseded','rejected','in_progress')
       AND EXISTS (SELECT 1 FROM assets a WHERE a.version_id = v.id AND a.kind = 'package_zip')
     ORDER BY p.title`,
  );
  return rows.map((r) => ({ productId: r.product_id, versionId: r.version_id, title: r.title, problems: licenseStatus(app, r.version_id).problems })).filter((r) => r.problems.length > 0);
}
