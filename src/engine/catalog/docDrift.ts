/*
 * The verification report, part 2: where the docs and the code disagree (owner, 2026-12-21: "the code and
 * documentation have evolved at different speeds"). Every check reads the code for the true value and the docs
 * for what they say, and lists each place they differ. Nothing here decides which one is right: a finding is a
 * question for the owner, and CONSTITUTION.md Articles 1 to 6 are only ever reported, never edited.
 *
 * A line that is right as it stands (a dated history note, say) can carry <!-- drift-ok --> to be skipped.
 * Like the catalog, the answer depends only on the files in the repo, so every computer gets the same report.
 */
import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, join, relative } from 'node:path';
import { builtInTypes } from '../producttypes/registry.ts';
import { SettingsSchema } from '../../config/settings.ts';
import { TEXT_PROVIDER_IDS, IMAGE_PROVIDER_IDS } from '../generation/providers.ts';
import { MARKETPLACES } from '../../core/marketplaces.ts';
import { MISSIONS, parseGuide, GUIDE_REL } from '../arcade/missions.ts';

export interface Finding {
  check: string;
  doc: string;
  line: number | null;
  says: string;
  code: string;
  /** In CONSTITUTION.md Articles 1 to 6: only the owner changes it. */
  ownerOnly: boolean;
}

export interface CheckSummary { id: string; title: string; looked: number; findings: number }

export interface DriftReport {
  living: string[];
  historical: string[];
  expectedMissing: string[];
  checks: CheckSummary[];
  findings: Finding[];
  facts: { builtInTypes: number; sidebarScreens: string[]; migrations: number; textProviders: number; imageProviders: number; marketplaces: number; node: string; npmScripts: number };
}

/** Docs that describe the app as it is now. Everything else under docs/ is a dated record and is not checked. */
const LIVING_TOP = ['README.md', 'TASKS.md', 'CONSTITUTION.md', 'SECURITY.md', 'HANDOFF.md'];
const LIVING_DOCS = ['GETTING_STARTED.md', 'ARCHITECTURE.md', 'DATA_MODEL.md', 'WINDOWS.md', 'PUBLIC_ACCESS.md', 'SECURITY_AND_PUBLISHING.md', 'guide/WALKTHROUGH.md'];
/** Docs the owner named as ones that should exist (2026-12-21). */
const EXPECTED = ['README.md', 'HANDOFF.md', 'TASKS.md', 'CONSTITUTION.md', GUIDE_REL];
/** Files this report writes itself. */
const GENERATED = new Set(['docs/PRODUCT_CATALOG.md', 'docs/VERIFICATION_REPORT.md']);

const DRIFT_OK = '<!-- drift-ok -->';
const posix = (p: string) => p.split('\\').join('/');

function walk(dir: string, out: string[] = []): string[] {
  if (!existsSync(dir)) return out;
  for (const name of readdirSync(dir).sort()) {
    const p = join(dir, name);
    if (statSync(p).isDirectory()) walk(p, out);
    else if (name.endsWith('.md')) out.push(p);
  }
  return out;
}

export function docSets(root: string): { living: string[]; historical: string[] } {
  const all = walk(join(root, 'docs')).map((p) => posix(relative(root, p))).filter((p) => !GENERATED.has(p));
  const livingDocs = new Set([...LIVING_DOCS.map((d) => `docs/${d}`), ...all.filter((p) => p.startsWith('docs/manual/') && !p.startsWith('docs/manual/_status/'))]);
  const living = [...LIVING_TOP.filter((f) => existsSync(join(root, f))), ...[...livingDocs].filter((p) => existsSync(join(root, p))).sort()];
  const historical = all.filter((p) => !livingDocs.has(p)).sort();
  return { living, historical };
}

/** The sidebar, read from web/src/nav.tsx (the one list both menus are built from). */
export function sidebarScreens(root: string): { to: string; label: string }[] {
  const src = readFileSync(join(root, 'web/src/nav.tsx'), 'utf8');
  const out: { to: string; label: string }[] = [];
  for (const m of src.matchAll(/\{\s*to:\s*'([^']+)',\s*label:\s*(?:'([^']+)'|`([^`]+)`)/g)) {
    if (m[1] === '/arcade') continue; // the arcade is its own layer, not a back-office screen
    out.push({ to: m[1]!, label: m[2] ?? m[3]! });
  }
  // HOME is defined after the groups but shown first.
  return [...out.filter((s) => s.to === '/'), ...out.filter((s) => s.to !== '/')];
}

const norm = (s: string) => s.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim();
const sameScreen = (docName: string, label: string) => {
  const a = norm(docName);
  const b = norm(label);
  return a === b || b.startsWith(`${a} `) || a.startsWith(`${b} `);
};

function constitutionArticle(lines: string[]): (i: number) => number | null {
  const at: number[] = [];
  let art: number | null = null;
  for (const l of lines) {
    const m = /^## Article (\d+)/.exec(l);
    if (m) art = Number(m[1]);
    else if (/^## Amendment log/i.test(l)) art = null;
    at.push(art ?? 0);
  }
  return (i) => at[i] || null;
}

function settingsPathExists(defaults: Record<string, unknown>, path: string[]): boolean {
  let cur: unknown = defaults;
  for (const key of path) {
    if (!cur || typeof cur !== 'object' || Array.isArray(cur)) return true; // a list or value: nothing further to check
    if (!(key in (cur as Record<string, unknown>))) return false;
    cur = (cur as Record<string, unknown>)[key];
  }
  return true;
}

export function docDrift(root: string): DriftReport {
  const { living, historical } = docSets(root);
  const findings: Finding[] = [];
  const looked: Record<string, number> = {};
  const seen = (id: string, n = 1) => (looked[id] = (looked[id] ?? 0) + n);
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8')) as { scripts: Record<string, string> };
  const nodeMajor = readFileSync(join(root, '.nvmrc'), 'utf8').trim().replace(/^v/, '').split('.')[0]!;
  const migrations = readdirSync(join(root, 'src/db/migrations')).filter((f) => /^\d{3}_.*\.sql$/.test(f)).sort();
  const lastMigration = Number(migrations.at(-1)!.slice(0, 3));
  const types = builtInTypes();
  const screens = sidebarScreens(root);
  const defaults = SettingsSchema.parse({}) as unknown as Record<string, unknown>;
  const settingsTop = new Set(Object.keys(SettingsSchema.shape));

  const add = (check: string, doc: string, line: number | null, says: string, code: string, ownerOnly = false) => findings.push({ check, doc, line, says, code, ownerOnly });

  for (const doc of EXPECTED) {
    seen('expected');
    if (!existsSync(join(root, doc))) add('expected', doc, null, 'The owner expects this doc to exist', 'Not in the repository');
  }

  for (const doc of living) {
    const text = readFileSync(join(root, doc), 'utf8');
    const lines = text.split(/\r?\n/);
    const article = doc === 'CONSTITUTION.md' ? constitutionArticle(lines) : () => null;
    let fence = false;
    lines.forEach((raw, i) => {
      if (/^\s*```/.test(raw)) fence = !fence;
      if (raw.includes(DRIFT_OK)) return;
      const n = i + 1;
      const art = article(i);
      const ownerOnly = art !== null && art <= 6;
      const quote = raw.trim().length > 160 ? `${raw.trim().slice(0, 157)}...` : raw.trim();

      // 1. Files and folders named in backticks, and relative links.
      for (const m of raw.matchAll(/`((?:src|web|docs|scripts|tests)\/[^`\s]+)`/g)) {
        let p = m[1]!.replace(/[),.;:]+$/, '').replace(/:\d+(-\d+)?$/, '').replace(/#.*$/, '');
        if (/[<>*{}…]|\.\.\./.test(p)) continue;
        p = p.replace(/\/$/, '');
        seen('paths');
        if (!existsSync(join(root, p))) add('paths', doc, n, quote, `\`${p}\` does not exist`, ownerOnly);
      }
      if (!fence) {
        for (const m of raw.matchAll(/\]\(([^)\s]+)\)/g)) {
          const target = m[1]!;
          if (/^(https?:|mailto:|#)/.test(target)) continue;
          const file = decodeURI(target.replace(/#.*$/, ''));
          if (!file) continue;
          seen('links');
          if (!existsSync(join(root, dirname(doc), file))) add('links', doc, n, quote, `The link goes to ${file}, which does not exist`, ownerOnly);
        }
      }

      // 2. npm commands.
      for (const m of raw.matchAll(/npm run ([a-z][\w:-]*)/g)) {
        seen('npm');
        if (!(m[1]! in pkg.scripts)) add('npm', doc, n, quote, `There is no "${m[1]}" script in package.json`, ownerOnly);
      }

      // 3. Node version.
      for (const m of raw.matchAll(/\bNode(?:\.js)?\s+(\d{2})(?:\.\d+)*\b/g)) {
        seen('node');
        if (m[1] !== nodeMajor && !/\b(19|20|22|24)\b.*\b(downgrad|old|before)/i.test(raw)) add('node', doc, n, quote, `.nvmrc asks for Node ${nodeMajor}`, ownerOnly);
      }

      // 4. Migration numbers.
      for (const m of raw.matchAll(/\b(0\d\d) to (0\d\d)\b/g)) {
        if (!/migration/i.test(raw)) continue;
        seen('migrations');
        if (Number(m[2]) !== lastMigration) add('migrations', doc, n, quote, `The migrations run 001 to ${String(lastMigration).padStart(3, '0')}`, ownerOnly);
      }
      for (const m of raw.matchAll(/\bmigrations? (0\d\d)\b/gi)) {
        seen('migrations');
        if (Number(m[1]) > lastMigration) add('migrations', doc, n, quote, `Migration ${m[1]} does not exist (the last is ${String(lastMigration).padStart(3, '0')})`, ownerOnly);
      }

      // 5. How many product types.
      for (const m of raw.matchAll(/\b(\d{1,3}) (?:built-in |registered )?product types\b/gi)) {
        seen('type-count');
        if (Number(m[1]) !== types.length && !/\b(new|more|added|adds|extra|other|last|first|up to)\b/i.test(raw.slice(Math.max(0, (m.index ?? 0) - 30), m.index))) add('type-count', doc, n, quote, `The registry has ${types.length} built-in product types`, ownerOnly);
      }

      // 6. How many AI providers.
      for (const m of raw.matchAll(/\b(\d{1,2}) text\b[^.\n]{0,20}?\b(\d{1,2}) image\b/gi)) {
        seen('providers');
        if (Number(m[1]) !== TEXT_PROVIDER_IDS.length || Number(m[2]) !== IMAGE_PROVIDER_IDS.length) add('providers', doc, n, quote, `The code has ${TEXT_PROVIDER_IDS.length} text and ${IMAGE_PROVIDER_IDS.length} image providers`, ownerOnly);
      }
      for (const m of raw.matchAll(/\bAI (text|images?)\b[^|\n]{0,10}?\b(\d{1,2}) providers\b/gi)) {
        seen('providers');
        const want = m[1]!.toLowerCase() === 'text' ? TEXT_PROVIDER_IDS.length : IMAGE_PROVIDER_IDS.length;
        if (Number(m[2]) !== want) add('providers', doc, n, quote, `The code has ${want} ${m[1]!.toLowerCase().startsWith('text') ? 'text' : 'image'} providers`, ownerOnly);
      }

      // 7. Settings named by their key.
      for (const m of raw.matchAll(/`(?:settings\.)?([a-z][A-Za-z]*(?:\.[A-Za-z][A-Za-z0-9]*)+)`/g)) {
        const path = m[1]!.split('.');
        if (!settingsTop.has(path[0]!) || /\.(ts|tsx|md|json|sql|sh|ps1|css)$/.test(m[1]!)) continue;
        seen('settings');
        if (!settingsPathExists(defaults, path)) add('settings', doc, n, quote, `There is no setting \`${m[1]}\``, ownerOnly);
      }

      // 8. Claims about work waiting to merge can't be checked from the code and go stale fast.
      if (/\bnot (yet )?merged( yet)?\b|\bawaits? (the )?owner(?:'s)? merge\b|\bneeds owner merge\b/i.test(raw)) {
        seen('pending');
        add('pending', doc, n, quote, 'Says something is not merged yet. The code can\'t tell if that is still true: check GitHub, then update or remove the line', ownerOnly);
      }

      // 9. Sidebar screen counts.
      for (const m of raw.matchAll(/\b(\d{1,2}) (?:working |back-office |sidebar )?(?:screens|pages) in the sidebar\b|\bsidebar has (\d{1,2}) pages\b/gi)) {
        seen('screens');
        const said = Number(m[1] ?? m[2]);
        if (said !== screens.length) add('screens', doc, n, quote, `The sidebar (web/src/nav.tsx) has ${screens.length} screens, counting the Dashboard and leaving out the arcade link`, ownerOnly);
      }
    });
  }

  // 9. Constitution Article 3's list of screens against the sidebar.
  if (existsSync(join(root, 'CONSTITUTION.md'))) {
    const lines = readFileSync(join(root, 'CONSTITUTION.md'), 'utf8').split(/\r?\n/);
    const i = lines.findIndex((l) => /working screens in the sidebar:/.test(l));
    if (i !== -1) {
      const list = /sidebar:\s*(.+?)\.\s/.exec(lines[i]!)?.[1] ?? '';
      const named = list.split(/,\s*/).map((s) => s.trim()).filter(Boolean);
      seen('screens', screens.length);
      const missing = screens.filter((s) => !named.some((d) => sameScreen(d, s.label)));
      const extra = named.filter((d) => !screens.some((s) => sameScreen(d, s.label)));
      if (missing.length) add('screens', 'CONSTITUTION.md', i + 1, `Article 3 lists ${named.length} screens`, `In the sidebar but not in the list: ${missing.map((s) => s.label).join(', ')}`, true);
      if (extra.length) add('screens', 'CONSTITUTION.md', i + 1, `Article 3 lists ${named.length} screens`, `In the list but not in the sidebar: ${extra.join(', ')}`, true);
    }

    // 10. Constitution Article 4's list of product types against the registry.
    const start = lines.findIndex((l) => /^## Article 4/.test(l));
    const end = lines.findIndex((l, j) => j > start && /^## Article 5/.test(l));
    if (start !== -1) {
      const block = lines.slice(start, end === -1 ? undefined : end).join('\n');
      const listed = new Set([...block.matchAll(/\b([a-z]+(?:-[a-z]+)+|timetable|bundle)\b/g)].map((m) => m[1]!));
      seen('types', types.length);
      const missing = types.filter((t) => !listed.has(t.id)).map((t) => t.id);
      if (missing.length) add('types', 'CONSTITUTION.md', start + 1, 'Article 4 lists the registered product types', `Registered but not listed: ${missing.join(', ')}`, true);
    }
  }

  // 11. Every product type in the manual's product reference.
  const refDir = join(root, 'docs/manual/C-product-reference');
  if (existsSync(refDir)) {
    const ref = walk(refDir).map((p) => readFileSync(p, 'utf8')).join('\n').toLowerCase();
    seen('types', types.length);
    const missing = types.filter((t) => !ref.includes(t.id) && !ref.includes(t.name.toLowerCase()));
    if (missing.length) add('types', 'docs/manual/C-product-reference/', null, 'The product reference covers every product type', `Not mentioned there: ${missing.map((t) => `${t.name} (${t.id})`).join(', ')}`);
  }

  // 12. Every sidebar screen in the walkthrough and in the manual.
  const guidePath = join(root, GUIDE_REL);
  if (existsSync(guidePath)) {
    const guide = readFileSync(guidePath, 'utf8');
    const chapters = [...parseGuide(guide).keys()];
    // A screen counts as covered by a numbered chapter or by any section heading (Missions is a section of Part 2).
    const headings = [...chapters, ...[...guide.matchAll(/^#{2,3} (.+)$/gm)].map((m) => m[1]!.replace(/^\d+\.\s+/, ''))];
    seen('screens', screens.length);
    const missing = screens.filter((s) => !headings.some((c) => sameScreen(c, s.label)));
    if (missing.length) add('screens', GUIDE_REL, null, 'The walkthrough has a chapter for every sidebar screen', `No chapter for: ${missing.map((s) => s.label).join(', ')}`);
    const lost = MISSIONS.filter((m) => !m.locked && !chapters.includes(m.chapter));
    seen('screens', MISSIONS.length);
    if (lost.length) add('screens', GUIDE_REL, null, 'Every mission has its walkthrough chapter', `Missing chapters: ${lost.map((m) => m.chapter).join(', ')}`);
  }
  const manualScreens = join(root, 'docs/manual/B-screens');
  if (existsSync(manualScreens)) {
    const heads = walk(manualScreens).map((p) => /^# (.+)$/m.exec(readFileSync(p, 'utf8'))?.[1] ?? '').map((h) => h.replace(/\s*\(.*\)\s*$/, ''));
    seen('screens', screens.length);
    const missing = screens.filter((s) => !heads.some((h) => sameScreen(h, s.label)));
    if (missing.length) add('screens', 'docs/manual/B-screens/', null, 'The manual has a chapter for every sidebar screen', `No chapter for: ${missing.map((s) => s.label).join(', ')}`);
  }

  const TITLES: Record<string, string> = {
    expected: 'Docs the owner expects to exist',
    paths: 'Files and folders named in the docs exist',
    links: 'Links between docs lead somewhere',
    npm: 'Every `npm run` command in the docs exists',
    node: 'The Node version the docs ask for',
    migrations: 'Migration numbers',
    'type-count': 'How many product types the docs say there are',
    providers: 'How many AI providers the docs say there are',
    settings: 'Settings named in the docs exist',
    screens: 'Sidebar screens: Constitution, walkthrough and manual',
    types: 'Every product type is listed in the Constitution and the manual',
    pending: '"Not merged yet" notes that may be out of date',
  };
  const checks = Object.entries(TITLES).map(([id, title]) => ({ id, title, looked: looked[id] ?? 0, findings: findings.filter((f) => f.check === id).length }));
  return {
    living,
    historical,
    expectedMissing: EXPECTED.filter((d) => !existsSync(join(root, d))),
    checks,
    findings,
    facts: {
      builtInTypes: types.length,
      sidebarScreens: screens.map((s) => s.label),
      migrations: lastMigration,
      textProviders: TEXT_PROVIDER_IDS.length,
      imageProviders: IMAGE_PROVIDER_IDS.length,
      marketplaces: MARKETPLACES.length,
      node: nodeMajor,
      npmScripts: Object.keys(pkg.scripts).length,
    },
  };
}
