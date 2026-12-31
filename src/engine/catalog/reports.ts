import { typeCatalog } from './typeCatalog.ts';
import { docDrift } from './docDrift.ts';
import { catalogMarkdown, reportMarkdown } from './markdown.ts';
import { codeFingerprint, readTestRecord } from './testResults.ts';

export const CATALOG_REL = 'docs/PRODUCT_CATALOG.md';
export const REPORT_REL = 'docs/VERIFICATION_REPORT.md';

/** Both generated docs, as text, for the repo folder at `root`. */
export function generateReports(root: string): { [CATALOG_REL]: string; [REPORT_REL]: string } {
  return {
    [CATALOG_REL]: catalogMarkdown(typeCatalog()),
    [REPORT_REL]: reportMarkdown({ drift: docDrift(root), record: readTestRecord(root), fingerprint: codeFingerprint(root) }),
  };
}
