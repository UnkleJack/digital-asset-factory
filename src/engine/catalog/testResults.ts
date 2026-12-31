/*
 * The verification report, part 1: test results. `npm run verify` runs the type check and the whole test suite
 * and records the outcome in docs/generated/test-results.json (scripts/verify.ts). The report and the app page
 * read that file; they never run the tests themselves, because the suite takes many minutes and the build has to
 * stay quick.
 *
 * Each record carries a fingerprint of the code it was run on, so the report can say plainly when the code has
 * changed since the tests were last run.
 */
import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join, relative } from 'node:path';

export const TEST_RESULTS_REL = 'docs/generated/test-results.json';

export interface TestRecord {
  recordedAt: string;
  platform: string;
  nodeVersion: string;
  codeFingerprint: string;
  typecheck: { ok: boolean; errorLines: string[] };
  tests: { total: number; passed: number; failed: number; skipped: number; todo: number; cancelled: number; durationMs: number; files: number };
  failures: { file: string; name: string }[];
}

/** The folders and files whose contents decide whether recorded results still apply. */
const CODE = ['src', 'web/src', 'tests', 'scripts', 'package.json', 'package-lock.json', 'tsconfig.json', 'web/tsconfig.json'];

function files(root: string, rel: string, out: string[]): void {
  const p = join(root, rel);
  if (!existsSync(p)) return;
  if (statSync(p).isDirectory()) {
    for (const name of readdirSync(p).sort()) {
      if (name === 'node_modules' || name.startsWith('.')) continue;
      files(root, `${rel}/${name}`, out);
    }
  } else out.push(rel);
}

/** A short hash of the code. Line endings are evened out first, so a Windows checkout gets the same answer. */
export function codeFingerprint(root: string): string {
  const list: string[] = [];
  for (const rel of CODE) files(root, rel, list);
  const h = createHash('sha256');
  for (const rel of list.sort()) {
    const body = readFileSync(join(root, rel)).toString('utf8').replace(/\r\n/g, '\n');
    h.update(`${relative(root, join(root, rel)).split('\\').join('/')}\0${body}\0`);
  }
  return h.digest('hex').slice(0, 16);
}

export function readTestRecord(root: string): TestRecord | null {
  try {
    return JSON.parse(readFileSync(join(root, TEST_RESULTS_REL), 'utf8')) as TestRecord;
  } catch {
    return null;
  }
}

export const PLATFORM_NAMES: Record<string, string> = { darwin: 'a Mac', win32: 'Windows', linux: 'Linux (a cloud session)' };
