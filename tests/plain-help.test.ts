// Plain-English help stays in step with the code (owner, 2026-12-05: "fees and profit clarity", "QA and rendering
// clarity"): a new QA check or a new rendering, QA or fee setting can't ship without its explanation.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { QA_CHECKS, FIELD_HINTS, checkHelp } from '../web/src/explain.ts';
import { SettingsSchema } from '../src/config/settings.ts';

test('every QA check the factory runs has a plain-English explanation', () => {
  const src = readFileSync(new URL('../src/engine/qa/service.ts', import.meta.url), 'utf8');
  const codes = new Set([...src.matchAll(/add\((?:'|`)([a-z_]+)/g)].map((m) => m[1]));
  assert.ok(codes.size > 20, 'found the checks');
  for (const c of codes) assert.ok(QA_CHECKS[c], `QA check "${c}" has no entry in web/src/explain.ts`);
  assert.equal(checkHelp('listing_rules:etsy')?.name, QA_CHECKS.listing_rules.name, 'per-marketplace checks find their help');
});

test('every rendering, QA and fee setting has a one-line hint', () => {
  const s = SettingsSchema.parse({});
  const keys = (prefix: string, o: Record<string, unknown>): string[] =>
    Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' && !Array.isArray(v) ? keys(`${prefix}.${k}`, v as Record<string, unknown>) : [`${prefix}.${k}`]));
  const wanted = [...keys('rendering', s.rendering), ...keys('qa', s.qa), ...keys('marketplaces.fees', s.marketplaces.fees)];
  for (const k of wanted) assert.ok(FIELD_HINTS[k], `setting ${k} has no hint in web/src/explain.ts`);
});
