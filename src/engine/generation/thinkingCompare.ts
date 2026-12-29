import { randomInt } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { AppContext } from '../../app/context.ts';
import { newId } from '../../core/ids.ts';
import { ProviderError, conflict, errorMessage, notFound, validation } from '../../core/errors.ts';
import { SettingsSchema } from '../../config/settings.ts';
import { productType } from '../producttypes/registry.ts';
import { briefClause } from '../producttypes/types.ts';
import { versionContext } from '../specification/service.ts';
import { listingRequest, normalizeTags, rulesFor, validateListing } from '../listing/service.ts';
import { structuredCall } from './service.ts';
import { isModelGone, type ThinkingLevel } from './providers.ts';

/*
 * "Compare thinking" (owner, 2026-12-29). NVIDIA's Nemotron models think before they answer, which takes time. Before
 * turning that down, the owner wants to know it doesn't cost quality. So: the words and the Etsy listing of up to five
 * real products are written twice, once with thinking on and once with it off (or low), and shown side by side as A and
 * B without saying which is which. Which is which, and the times, are only told after every pair has been judged.
 *
 * Nothing here touches a product. The result is one file in data/ai-compare/, so it survives a restart.
 */

export const MAX_COMPARE_PRODUCTS = 5;

interface Side {
  thinking: ThinkingLevel;
  words: unknown;
  listing: { title: string; description: string; tags: string[] } | null;
  error: string | null;
  seconds: number;
  outputTokens: number | null;
  /** Extra tries because an answer was cut off or didn't fit the form. */
  retries: number;
  models: string[];
  listingIssues: string[];
  refused: boolean;
  thought: boolean;
  /** NVIDIA said the model isn't there. */
  gone?: boolean;
}

export type Pick = 'a' | 'b' | 'same';

interface Pair {
  id: string;
  title: string;
  type: string;
  a: Side | null;
  b: Side | null;
  pick: Pick | null;
}

export interface Comparison {
  id: string;
  model: string;
  against: 'low' | 'off';
  /** stopped: it ended before every product was written. Whatever was written can still be judged. */
  status: 'running' | 'done' | 'stopped';
  /** Why it stopped, in plain words. */
  error: string | null;
  /** Something the owner should know that didn't stop it. */
  note?: string | null;
  startedAt: string;
  finishedAt: string | null;
  pairs: Pair[];
}

const dirOf = (app: AppContext) => join(app.paths.dataDir, 'ai-compare');
const running = new Set<string>();
const stopAsked = new Set<string>();

function save(app: AppContext, c: Comparison): void {
  mkdirSync(dirOf(app), { recursive: true });
  const file = join(dirOf(app), `${c.id}.json`);
  writeFileSync(`${file}.part`, JSON.stringify(c, null, 1));
  renameSync(`${file}.part`, file);
}

/** Every saved comparison, newest first. */
function all(app: AppContext): Comparison[] {
  if (!existsSync(dirOf(app))) return [];
  return readdirSync(dirOf(app)).filter((f) => f.endsWith('.json')).map((f) => {
    try { return JSON.parse(readFileSync(join(dirOf(app), f), 'utf8')) as Comparison; } catch { return null; }
  }).filter((c): c is Comparison => !!c)
    .map((c) => (c.status === 'running' && !running.has(c.id) ? { ...c, status: 'stopped' as const, error: 'The app was restarted while this was being written.' } : c))
    .sort((x, y) => y.startedAt.localeCompare(x.startedAt));
}

/** The newest products whose words an AI can write, one per product type first, so the five differ from each other. */
export function compareCandidates(app: AppContext): { versionId: string; title: string; type: string }[] {
  const rows = app.db.all<{ id: string; title: string; product_type: string }>(
    `SELECT v.id, p.title, p.product_type FROM product_versions v JOIN products p ON p.id = v.product_id
     WHERE v.content IS NOT NULL AND v.status IN ('ready','approved') ORDER BY v.created_at DESC LIMIT 200`);
  const usable = rows.filter((r) => {
    try { const d = productType(r.product_type); return !!d.aiContent && !!d.contentPrompt; } catch { return false; }
  });
  const first: typeof usable = [], rest: typeof usable = [], types = new Set<string>(), titles = new Set<string>();
  for (const r of usable) {
    if (titles.has(r.title)) continue;
    titles.add(r.title);
    (types.has(r.product_type) ? rest : first).push(r);
    types.add(r.product_type);
  }
  return [...first, ...rest].slice(0, MAX_COMPARE_PRODUCTS).map((r) => ({ versionId: r.id, title: r.title, type: productType(r.product_type).name }));
}

async function writeSide(app: AppContext, versionId: string, thinking: ThinkingLevel, model: string): Promise<Side> {
  const side: Side = { thinking, words: null, listing: null, error: null, seconds: 0, outputTokens: null, retries: 0, models: [], listingIssues: [], refused: false, thought: false };
  const started = Date.now();
  // Not tied to the product's version: these answers are thrown away, so they must not count as how it was made.
  // The usual purposes are kept: they decide which of the owner's style examples the AI is shown.
  const how = { thinking, only: { provider: 'nvidia' as const, model }, trace: {} };
  const note = (r: { provenance: { model?: string; generationRunIds?: string[] }; reply: { thinkingRefused: boolean; thought: boolean } }) => {
    const ids = r.provenance.generationRunIds ?? [];
    side.retries += ids.length - 1;
    const last = app.db.get<{ output_tokens: number | null }>('SELECT output_tokens FROM generation_runs WHERE id = ?', ids.at(-1) ?? '');
    if (last?.output_tokens != null) side.outputTokens = (side.outputTokens ?? 0) + last.output_tokens;
    if (r.provenance.model && !side.models.includes(r.provenance.model)) side.models.push(r.provenance.model);
    side.refused ||= r.reply.thinkingRefused;
    side.thought ||= r.reply.thought;
  };
  try {
    const { version, product, ctx } = versionContext(app, versionId);
    const def = productType(product.product_type);
    const p = def.contentPrompt!(ctx);
    const words = await structuredCall(app, { ...how, purpose: `content:${def.id}`, schema: def.contentSchema, system: p.system, prompt: p.user + briefClause(ctx.brief), maxTokens: p.maxTokens });
    note(words);
    side.words = words.data;
    // Both listings describe the product as it is now, so they differ only in how much the AI thought.
    const listing = await structuredCall(app, { ...listingRequest(app, 'etsy', def, ctx, version), ...how });
    note(listing);
    const rules = rulesFor(app, 'etsy');
    const tags = normalizeTags(listing.data.tags, rules);
    side.listing = { title: listing.data.title.trim(), description: listing.data.description.trim(), tags: tags.tags };
    const textOnly = new Set(['title', 'description', 'tags']);
    side.listingIssues = [
      ...validateListing(rules, { ...side.listing, price_cents: rules.priceMinCents, image_asset_ids: [], file_asset_ids: [] }, [], []).filter((i) => textOnly.has(i.field)).map((i) => `${i.field} ${i.message}`),
      ...tags.notes,
    ];
  } catch (err) {
    side.error = errorMessage(err);
    side.gone = err instanceof ProviderError && isModelGone(err);
  }
  side.seconds = Math.round((Date.now() - started) / 100) / 10;
  return side;
}

/** What a comparison would use, or why it can't run. The card shows this before anything is pressed. */
export async function comparePlan(app: AppContext): Promise<{ model: string; products: { versionId: string; title: string; type: string }[]; blocked: string | null }> {
  const model = app.settings.get('generation').nvidia.model;
  const products = compareCandidates(app);
  const blocked = app.settings.get('general').aiPaused ? 'AI is paused. Turn it back on in Settings → General → Master switches.'
    : !(await app.providers.text.isProviderConfigured?.('nvidia')) ? 'This needs an NVIDIA key. Add one in the AI keys card above.'
      : !/nemotron/i.test(model) ? `The thinking setting only works on NVIDIA's Nemotron models, and yours is set to ${model}.`
        : !products.length ? 'There is no finished product with AI-written words to compare yet. Make one first.' : null;
  return { model, products, blocked };
}

/** Starts a comparison and returns at once; the writing goes on in the background. */
export async function startComparison(app: AppContext, against: 'low' | 'off'): Promise<{ id: string; finished: Promise<void> }> {
  const plan = await comparePlan(app);
  if (plan.blocked) throw validation(plan.blocked);
  if (running.size) throw conflict('A comparison is already running. Wait for it to finish, or press Stop.');
  const c: Comparison = { id: newId('cmp'), model: plan.model, against, status: 'running', error: null, note: null, startedAt: new Date().toISOString(), finishedAt: null, pairs: plan.products.map((p) => ({ id: p.versionId, title: p.title, type: p.type, a: null, b: null, pick: null })) };
  running.add(c.id);
  save(app, c);
  const write = async (pair: Pair) => {
    const order: ThinkingLevel[] = randomInt(2) ? ['on', against] : [against, 'on'];
    // Both at once, so a slow or busy moment at NVIDIA hits both the same.
    [pair.a, pair.b] = await Promise.all([writeSide(app, pair.id, order[0]!, c.model), writeSide(app, pair.id, order[1]!, c.model)]);
  };
  const missing = (p: Pair) => !!p.a?.gone && !!p.b?.gone;
  const finished = (async () => {
    try {
      for (const pair of c.pairs) {
        await write(pair);
        const first = pair === c.pairs[0];
        // The saved model isn't at NVIDIA (seen on the Mac on 2026-12-26). The app's current default does the writing
        // then, so that is the one worth comparing.
        const current = SettingsSchema.parse({}).generation.nvidia.model;
        if (first && missing(pair) && current !== c.model && /nemotron/i.test(current)) {
          c.note = `NVIDIA says your main model, ${c.model}, isn't there, so this compares ${current} instead. That's also the one the app falls back to. You can make it your main model in the Generation card below, under Nvidia.`;
          c.model = current;
          await write(pair);
        }
        // No use asking for more, or having the owner read a pair that can't count.
        const less = pair.a!.thinking === 'on' ? pair.b! : pair.a!;
        if (missing(pair)) c.error = `NVIDIA says the model ${c.model} isn't there. Pick another one in the Generation card below, under Nvidia, then start again.`;
        else if (first && less.refused) c.error = `NVIDIA doesn't allow the thinking setting on ${c.model}, so there is nothing to compare. Leave Thinking on.`;
        else if (first && less.thinking === 'off' && less.thought) c.error = `NVIDIA ignored the setting: ${c.model} went on thinking with it off, so there is nothing to compare. Leave Thinking on.`;
        else if (stopAsked.has(c.id) && pair !== c.pairs.at(-1)) c.error = 'You stopped it.';
        if (c.error) break;
        save(app, c);
      }
      c.status = c.error ? 'stopped' : 'done';
    } catch (err) {
      c.status = 'stopped';
      c.error = errorMessage(err);
      app.log.error('Thinking comparison failed', { err: c.error });
    } finally {
      c.finishedAt = new Date().toISOString();
      running.delete(c.id);
      stopAsked.delete(c.id);
      try { save(app, c); } catch (err) { app.log.error('Thinking comparison could not be saved', { err: errorMessage(err) }); }
    }
  })();
  return { id: c.id, finished };
}

/** Stops after the product being written now: a question already sent can't be taken back. */
export function stopComparison(app: AppContext): void {
  const c = all(app)[0];
  if (c?.status !== 'running') throw conflict('Nothing is being written right now.');
  stopAsked.add(c.id);
}

/** Why a pair can't be judged, or null when it can. Known as soon as it is written, so nobody reads a pair that won't count. */
function leftOut(p: Pair): string | null {
  if (!p.a || !p.b) return 'not written';
  const [on, less] = p.a.thinking === 'on' ? [p.a, p.b] : [p.b, p.a];
  const name = `thinking ${less.thinking}`;
  if (on.error && less.error) return `neither side got an answer (${on.error})`;
  if (on.error) return `thinking on got no answer (${on.error})`;
  if (less.error) return `${name} got no answer (${less.error})`;
  if ([...on.models].sort().join() !== [...less.models].sort().join()) return 'the two answers came from different models';
  if (less.refused) return 'NVIDIA refused the thinking setting';
  if (less.thinking === 'off' && less.thought) return 'NVIDIA ignored the setting and thought anyway';
  return null;
}

const blank = () => ({ seconds: 0, tokens: 0, retries: 0, issues: 0, noAnswer: 0 });

function resultOf(c: Comparison) {
  const result = { on: 0, less: 0, same: 0, counted: 0 };
  const sums = { on: blank(), less: blank() };
  for (const p of c.pairs) {
    const counts = !leftOut(p);
    for (const s of [p.a, p.b]) {
      if (!s) continue;
      const t = sums[s.thinking === 'on' ? 'on' : 'less'];
      if (s.error) t.noAnswer++;
      // Times only from products where both sides answered, or a side would look fast for skipping the hard ones.
      if (counts) { t.seconds += s.seconds; t.tokens += s.outputTokens ?? 0; t.retries += s.retries; t.issues += s.listingIssues.length; }
    }
    if (!counts) continue;
    result.counted++;
    if (p.pick) result[p.pick === 'same' ? 'same' : p[p.pick]!.thinking === 'on' ? 'on' : 'less']++;
  }
  const written = c.pairs.filter((p) => p.a && p.b).length;
  // "Low" is a request, and NVIDIA doesn't say whether it was followed. About the same amount written means it probably wasn't.
  const noEffect = c.against === 'low' && result.counted > 0 && sums.on.tokens > 0 && sums.less.tokens >= sums.on.tokens * 0.9;
  return { ...result, written, notCounted: written - result.counted, sums, noEffect };
}

const isOpen = (c: Comparison) => c.status !== 'running' && c.pairs.every((p) => leftOut(p) || p.pick);

/** What the screen may show. Until every pair is judged, nothing about a pair still to judge gives a side away: no times, no tokens. */
export function comparisonView(app: AppContext) {
  const list = all(app);
  const c = list[0];
  if (!c) return null;
  const revealed = isOpen(c);
  // The last finished one of the other kind stays on screen, so "off" and "low" can be weighed together.
  const other = list.slice(1).find((x) => x.against !== c.against && isOpen(x) && resultOf(x).counted > 0);
  const show = (s: Side) => ({ words: s.words, listing: s.listing });
  return {
    id: c.id, model: c.model, against: c.against, status: c.status, error: c.error, note: c.note ?? null, startedAt: c.startedAt, finishedAt: c.finishedAt,
    stopping: stopAsked.has(c.id), written: c.pairs.filter((p) => p.a && p.b).length, total: c.pairs.length, left: c.pairs.filter((p) => !leftOut(p) && !p.pick).length, revealed,
    result: revealed ? resultOf(c) : null,
    earlier: other ? { against: other.against, model: other.model, startedAt: other.startedAt, result: resultOf(other) } : null,
    pairs: c.pairs.map((p) => {
      const why = leftOut(p);
      return { id: p.id, title: p.title, type: p.type, pick: p.pick, leftOut: why, a: revealed ? p.a : why ? null : show(p.a!), b: revealed ? p.b : why ? null : show(p.b!) };
    }),
  };
}

export function pickSide(app: AppContext, id: string, pairId: string, pick: Pick): void {
  const c = all(app)[0];
  if (!c || c.id !== id) throw notFound('Comparison', id);
  if (c.status === 'running') throw conflict('Wait until every product is written, then judge them.');
  const pair = c.pairs.find((p) => p.id === pairId);
  if (!pair || leftOut(pair)) throw validation('There is nothing to judge for that product.');
  if (isOpen(c)) throw conflict('Every pair is judged and the answer is showing, so the picks are final. Start a new comparison to judge again.');
  pair.pick = pick;
  save(app, c);
}
