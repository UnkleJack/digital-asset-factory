// "Speed up DAF's AI steps" (owner, 2026-12-29): the NVIDIA thinking setting, skipping a model that hung, listings
// written at the same time, and the blind "Compare thinking" card.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { z } from 'zod';
import { OpenAICompatibleTextProvider, RoutedTextProvider, thinkingParams, type TextProvider, type StructuredRequest, type StructuredResult } from '../src/engine/generation/providers.ts';
import { Pacer } from '../src/engine/generation/pacing.ts';
import { comparePlan, comparisonView, pickSide, startComparison, stopComparison } from '../src/engine/generation/thinkingCompare.ts';
import { prepareListings } from '../src/engine/listing/service.ts';
import { createProduct } from '../src/engine/specification/service.ts';
import { updateVersion, getVersion } from '../src/db/repos.ts';
import { productType } from '../src/engine/producttypes/registry.ts';
import { ProviderError } from '../src/core/errors.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { seededRandom } from '../src/core/hash.ts';
import { versionContext } from '../src/engine/specification/service.ts';
import { mockServer, type MockReply } from './mockServers.ts';
import { tempDir } from './helpers.ts';

const Schema = z.object({ title: z.string() });
const ULTRA = 'nvidia/nemotron-3-ultra-550b-a55b';
const KEY = 'nvapi-test-1234567890';
const closers: (() => Promise<void>)[] = [];
after(async () => { for (const c of closers) await c(); });

const reply = (content: unknown, model = ULTRA, message: Record<string, unknown> = {}): MockReply => ({ json: { model, choices: [{ message: { role: 'assistant', content: JSON.stringify(content), ...message }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 20 } } });
async function server(h: Parameters<typeof mockServer>[0]) { const s = await mockServer(h); closers.push(() => s.close()); return s; }
type Over = Partial<{ model: string; backupModels: string[]; timeoutMs: number; maxRetries: number; thinking: 'on' | 'low' | 'off' }>;
const provider = (url: string, over: Over = {}, id: 'nvidia' | 'groq' = 'nvidia') =>
  new OpenAICompatibleTextProvider(id, async () => KEY, () => ({ model: ULTRA, backupModels: [], baseUrl: url, timeoutMs: 5000, maxRetries: 3, ...over }), async () => {});
const ask = { schema: Schema, system: 's', prompt: 'p' };

test('thinking: "on" sends nothing extra; off and low send NVIDIA\'s switch, to Nemotron models only', async () => {
  assert.deepEqual(thinkingParams(ULTRA, 'on'), {});
  assert.deepEqual(thinkingParams('minimaxai/minimax-m3.1-flash', 'off'), {});
  assert.deepEqual(thinkingParams('nvidia/nemotron-3-super-120b-a12b', 'low'), { chat_template_kwargs: { enable_thinking: true, low_effort: true } });
  const srv = await server(() => reply({ title: 'x' }));
  await provider(srv.url).generateStructured(ask);
  await provider(srv.url, { thinking: 'off' }).generateStructured(ask);
  await provider(srv.url, { thinking: 'low' }).generateStructured(ask);
  await provider(srv.url, { thinking: 'off' }).generateStructured({ ...ask, thinking: 'on' });
  await provider(srv.url, { thinking: 'off' }, 'groq').generateStructured(ask);
  assert.deepEqual(srv.calls.map((c) => c.body.chat_template_kwargs), [undefined, { enable_thinking: false }, { enable_thinking: true, medium_effort: true }, undefined, undefined]);
});

test('thinking: a model that refuses the switch is asked again without it, and the result says so', async () => {
  const srv = await server((b) => (b.chat_template_kwargs ? { status: 400, json: { error: { message: 'Unknown field chat_template_kwargs' } } } : reply({ title: 'ok' })));
  const r = await provider(srv.url, { thinking: 'off', maxRetries: 0 }).generateStructured(ask);
  assert.equal(r.data.title, 'ok');
  assert.equal(r.thinkingRefused, true);
  assert.equal(srv.calls.length, 2);
});

test('a time limit that runs out after the headers arrive still counts as a timeout', async () => {
  const { createServer } = await import('node:http');
  const s = createServer((_q, res) => { res.writeHead(200, { 'content-type': 'application/json' }); res.write('{'); });
  await new Promise<void>((r) => s.listen(0, '127.0.0.1', () => r()));
  closers.push(() => new Promise((r) => { s.closeAllConnections(); s.close(() => r()); }));
  const p = provider(`http://127.0.0.1:${(s.address() as { port: number }).port}`, { timeoutMs: 150, maxRetries: 0 });
  await assert.rejects(p.generateStructured(ask), (e: unknown) => e instanceof ProviderError && e.kind === 'timeout');
});

const pacer = () => new Pacer(() => ({ minSecondsBetweenCalls: 0, dailyCallLimits: {}, cooldownMinutes: 10 }), () => 0);
function routed(nv: OpenAICompatibleTextProvider, others: Record<string, TextProvider>, order: string[]) {
  nv.restMinutes = () => 10;
  return new RoutedTextProvider({ nvidia: nv, ...others } as never, () => 'nvidia', () => order as never, () => {}, () => true, pacer());
}

test('a provider that hangs gets one try when a free backup is ready, and is then skipped for a while', async () => {
  const nv = await server(() => ({ delayMs: 1500, ...reply({ title: 'late' }) }));
  const gq = await server(() => reply({ title: 'groq' }, 'g'));
  const router = routed(provider(nv.url, { timeoutMs: 120 }), { groq: provider(gq.url, { model: 'g' }, 'groq') }, ['groq']);
  assert.equal((await router.generateStructured(ask)).data.title, 'groq');
  assert.equal(nv.calls.length, 1, 'one wait, not four');
  const second = await router.generateStructured(ask);
  assert.equal(second.provider, 'groq');
  assert.equal(second.servedByFallback, true);
  assert.equal(nv.calls.length, 1, 'not asked again while it rests');
});

test('a resting provider is still asked when the free backups fail, and before a paid one', async () => {
  let hang = true;
  const nv = await server(() => (hang ? { delayMs: 1500, ...reply({ title: 'late' }) } : reply({ title: 'nvidia is back' })));
  let groqDown = false;
  const gq = await server(() => (groqDown ? { status: 404, json: { error: { message: 'gone' } } } : reply({ title: 'groq' }, 'g')));
  let paid = 0;
  const anthropic: TextProvider = { id: 'anthropic', isConfigured: async () => true, model: () => 'claude', generateStructured: async <T,>() => { paid++; return { data: { title: 'paid' } as T, usage: { inputTokens: 1, outputTokens: 1, images: null }, model: 'claude', servedByFallback: false }; } };
  const router = routed(provider(nv.url, { timeoutMs: 400 }), { groq: provider(gq.url, { model: 'g', maxRetries: 0 }, 'groq'), anthropic }, ['anthropic', 'groq']);
  // Paid sits before Groq in the order, so the first call goes to it as the owner's order says.
  await router.generateStructured(ask);
  hang = false; groqDown = true;
  const before = paid;
  assert.equal((await router.generateStructured(ask)).data.title, 'nvidia is back');
  assert.equal(paid, before, 'the paid AI was not used while a free one could answer');
});

test('with no other provider, a hung model keeps its usual tries and is never skipped', async () => {
  const nv = await server((_b, i) => (i < 2 ? { delayMs: 1500, ...reply({ title: 'late' }) } : reply({ title: 'third time' })));
  const router = routed(provider(nv.url, { timeoutMs: 150 }), {}, []);
  assert.equal((await router.generateStructured(ask)).data.title, 'third time');
  assert.equal(nv.calls.length, 3);
});

test('a hung main model rests while its backup model at the same provider answers', async () => {
  const nv = await server((b) => (b.model === ULTRA ? { delayMs: 1500, ...reply({ title: 'late' }) } : reply({ title: 'backup' }, b.model)));
  const p = provider(nv.url, { timeoutMs: 120, backupModels: ['minimaxai/minimax-m3.1-flash'] });
  p.restMinutes = () => 10;
  await p.generateStructured(ask);
  const r = await p.generateStructured(ask);
  assert.equal(r.servedByFallback, true);
  assert.deepEqual(nv.calls.map((c) => c.body.model), [ULTRA, 'minimaxai/minimax-m3.1-flash', 'minimaxai/minimax-m3.1-flash']);
});

const SUPER = 'nvidia/nemotron-3.5-super-vl-120b-a12b';
const MINIMAX = 'minimaxai/minimax-m3.1-flash';
const notFound = { status: 404, json: {} };

test('a main model that is "not found": the current default is asked next, ahead of a hanging backup, and stands in for a while', async () => {
  // The Mac on 2026-12-26: Ultra answered 404 all day, MiniMax hung for 3 minutes, and only then did Super get asked.
  const nv = await server((b) => (b.model === ULTRA ? notFound : b.model === MINIMAX ? { delayMs: 1500, ...reply({ title: 'late' }) } : reply({ title: 'super' }, b.model)));
  const p = provider(nv.url, { timeoutMs: 400, backupModels: [MINIMAX] });
  p.defaultModel = () => SUPER;
  p.restMinutes = () => 10;
  const why: string[] = [];
  p.onRest = (m, _u, w) => why.push(`${m} ${w}`);
  for (let i = 0; i < 2; i++) {
    const r = await p.generateStructured(ask);
    assert.equal(r.data.title, 'super');
    assert.equal(r.servedByFallback, true);
  }
  await p.generateStructured({ ...ask, quick: { deadline: Date.now() + 5000 } as never });
  assert.deepEqual(nv.calls.map((c) => c.body.model), [ULTRA, SUPER, SUPER, SUPER]);
  assert.deepEqual(why, [`${ULTRA} gone`]);
  assert.equal(p.restingUntil(), null, 'the provider itself is fine');
});

test('a missing model is asked again after its rest, so it is used once it is back', async () => {
  let back = false;
  const nv = await server((b) => (b.model === ULTRA && !back ? notFound : reply({ title: b.model }, b.model)));
  const p = provider(nv.url);
  p.defaultModel = () => SUPER;
  p.restMinutes = () => 0.002; // 120 ms
  await p.generateStructured(ask);
  back = true;
  await new Promise((r) => setTimeout(r, 160));
  assert.equal((await p.generateStructured(ask)).data.title, ULTRA);
});

/* ---------- Listings and the comparison, through the app ---------- */

const LISTING = (t: string) => ({ title: t, description: `${t}. A printable page you download and print at home. Nothing is shipped. `.repeat(4), tags: ['planner', 'printable', 'habit'] });

class Scripted implements TextProvider {
  readonly id = 'nvidia';
  open = 0; most = 0;
  seen: StructuredRequest<unknown>[] = [];
  models = [ULTRA];
  answer: (req: StructuredRequest<unknown>) => unknown;
  constructor(answer: (req: StructuredRequest<unknown>) => unknown) { this.answer = answer; }
  async isConfigured() { return true; }
  async isProviderConfigured() { return true; }
  model() { return ULTRA; }
  async candidateModels() { return this.models; }
  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    this.seen.push(req as StructuredRequest<unknown>);
    this.most = Math.max(this.most, ++this.open);
    try {
      await new Promise((r) => setTimeout(r, 30));
      return { data: req.schema.parse(this.answer(req as StructuredRequest<unknown>)), usage: { inputTokens: 100, outputTokens: req.thinking === 'on' ? 900 : 300, images: null }, model: ULTRA, servedByFallback: false, thought: req.thinking === 'on' };
    } finally { this.open--; }
  }
}

function appWith(ai: Scripted): App {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false, textProvider: ai });
  app.settings.update('generation', { nvidia: { model: ULTRA } });
  closers.push(() => app.close());
  return app;
}
function readyProduct(app: App, type = 'habit-tracker'): string {
  const { version } = createProduct(app, { productType: type });
  const { ctx } = versionContext(app, version.id);
  const def = productType(type);
  updateVersion(app.db, version.id, { content: def.contentSchema.parse(def.deterministicContent(ctx, seededRandom(1))), status: 'ready' });
  return version.id;
}
const shop = (r: StructuredRequest<unknown>) => (/Write a etsy/.test(r.prompt) ? 'Etsy copy here' : 'Gumroad copy here');

test('both shops\' listings are written at the same time, and each shop keeps its own copy', async () => {
  const ai = new Scripted((r) => LISTING(shop(r)));
  const app = appWith(ai);
  const rows = await prepareListings(app, readyProduct(app), ['etsy', 'gumroad']);
  assert.equal(ai.most, 2);
  assert.deepEqual(rows.map((r) => [r.marketplace, r.title]), [['etsy', 'Etsy copy here'], ['gumroad', 'Gumroad copy here']]);
});

test('one shop failing keeps the other shop\'s finished listing and still fails the step', async () => {
  const ai = new Scripted((r) => { if (/gumroad/.test(r.prompt)) throw new ProviderError('nvidia', 'server', 'down'); return LISTING('Etsy copy here'); });
  const app = appWith(ai);
  const id = readyProduct(app);
  await assert.rejects(prepareListings(app, id, ['etsy', 'gumroad']), /down/);
  assert.deepEqual(app.db.all<{ marketplace: string }>('SELECT marketplace FROM listings WHERE version_id = ?', id).map((r) => r.marketplace), ['etsy']);
  assert.equal(ai.open, 0, 'no call left running');
});

test('the first shop failing keeps the second one\'s finished listing too, except when they go one at a time', async () => {
  const ai = new Scripted((r) => { if (/Write a etsy/.test(r.prompt)) throw new ProviderError('nvidia', 'server', 'down'); return LISTING('Gumroad copy here'); });
  const app = appWith(ai);
  const id = readyProduct(app), saved = () => app.db.all<{ marketplace: string }>('SELECT marketplace FROM listings').map((r) => r.marketplace);
  ai.models = ['claude-sonnet-5-5'];
  await assert.rejects(prepareListings(app, id, ['etsy', 'gumroad'], { budget: { check() {}, record() {} } }), /down/);
  assert.equal(ai.seen.length, 1, 'a paid AI is not asked for more once one has failed');
  assert.deepEqual(saved(), []);
  await assert.rejects(prepareListings(app, id, ['etsy', 'gumroad']), /down/);
  assert.deepEqual(saved(), ['gumroad']);
});

test('inside a run with a cost limit, a priced AI is still asked one shop at a time', async () => {
  const ai = new Scripted((r) => LISTING(shop(r)));
  const app = appWith(ai);
  const budget = { check() {}, record() {} };
  await prepareListings(app, readyProduct(app), ['etsy', 'gumroad'], { budget });
  assert.equal(ai.most, 2, 'free models: together');
  ai.most = 0; ai.models = [ULTRA, 'claude-sonnet-5-5'];
  await prepareListings(app, readyProduct(app), ['etsy', 'gumroad'], { budget });
  assert.equal(ai.most, 1, 'a paid backup could answer: one at a time');
});

test('compare thinking: blind until every pair is judged, then it says which was which; products are not touched', async () => {
  const content = (app: App, id: string) => JSON.stringify(getVersion(app.db, id));
  let words: unknown;
  const ai = new Scripted((r) => (/listing for a digital product/.test(r.prompt) ? LISTING('A listing title') : words));
  const app = appWith(ai);
  const ids = [readyProduct(app), readyProduct(app, 'todo-checklist')];
  const habit = getVersion(app.db, ids[0]!).content, todo = getVersion(app.db, ids[1]!).content;
  ai.answer = (r) => (/listing for a digital product/.test(r.prompt) ? LISTING('A listing title') : (() => { try { return r.schema.parse(habit); } catch { return todo; } })());
  const before = ids.map((id) => content(app, id));
  const { finished } = await startComparison(app, 'off');
  await assert.rejects(startComparison(app, 'off'), /already running/);
  await finished;

  assert.equal(ai.seen.length, 8, '2 products x 2 sides x (words + listing)');
  assert.ok(ai.seen.every((r) => r.only?.provider === 'nvidia' && r.only.model === ULTRA), 'no backup may answer');
  const blind = comparisonView(app)!;
  assert.equal(blind.revealed, false);
  assert.doesNotMatch(JSON.stringify(blind.pairs), /thinking|seconds|token|thought|refused|retries/i);

  pickSide(app, blind.id, blind.pairs[0]!.id, 'a');
  assert.equal(comparisonView(app)!.revealed, false);
  pickSide(app, blind.id, blind.pairs[1]!.id, 'same');
  const open = comparisonView(app)!;
  assert.equal(open.revealed, true);
  assert.equal(open.result!.counted, 2);
  assert.equal(open.result!.same, 1);
  assert.equal(open.result!.on + open.result!.less, 1);
  assert.equal(open.result!.sums.on.tokens, 3600);
  assert.equal(open.result!.sums.less.tokens, 1200);
  assert.throws(() => pickSide(app, blind.id, blind.pairs[0]!.id, 'b'), /final/);

  assert.deepEqual(ids.map((id) => content(app, id)), before);
  assert.equal(app.db.value('SELECT count(*) FROM listings'), 0);
  assert.equal(app.db.value('SELECT count(*) FROM generation_runs WHERE version_id IS NOT NULL'), 0);
  assert.equal(readdirSync(join(app.paths.dataDir, 'ai-compare')).length, 1);
});

test('compare thinking: an unanswered pair is left out, and it needs a Nemotron model', async () => {
  const ai = new Scripted((r) => { if (r.thinking === 'off') throw new ProviderError('nvidia', 'timeout', 'The request timed out.'); return LISTING('A listing title'); });
  const app = appWith(ai);
  const content = getVersion(app.db, readyProduct(app)).content;
  const was = ai.answer;
  ai.answer = (r) => { const x = was(r); return /listing for a digital product/.test(r.prompt) ? x : content; };
  await (await startComparison(app, 'off')).finished;
  const v = comparisonView(app)!;
  assert.equal(v.result!.counted, 0);
  assert.equal(v.result!.notCounted, 1);
  app.settings.update('generation', { nvidia: { model: 'minimaxai/minimax-m3.1-flash' } });
  await assert.rejects(startComparison(app, 'off'), /only works on NVIDIA's Nemotron/);
});

/** An app with finished products and an AI that answers for any of them, unless `odd` says otherwise. */
function compareApp(types: string[], odd: (r: StructuredRequest<unknown>) => void = () => {}) {
  const contents: unknown[] = [];
  const ai = new Scripted((r) => {
    odd(r);
    if (/listing for a digital product/.test(r.prompt)) return LISTING('A listing title');
    return contents.find((c) => r.schema.safeParse(c).success);
  });
  const app = appWith(ai);
  for (const t of types) contents.push(getVersion(app.db, readyProduct(app, t)).content);
  return { ai, app };
}

test('compare thinking: a refused setting stops it after one product, with nothing to judge', async () => {
  const { ai, app } = compareApp(['habit-tracker', 'todo-checklist']);
  const real = ai.generateStructured.bind(ai);
  ai.generateStructured = async (r) => ({ ...(await real(r)), ...(r.thinking === 'off' ? { thinkingRefused: true } : {}) });
  await (await startComparison(app, 'off')).finished;
  const v = comparisonView(app)!;
  assert.equal(ai.seen.length, 4, 'the second product is never written');
  assert.equal(v.status, 'stopped');
  assert.match(v.error!, /doesn't allow the thinking setting/);
  assert.equal(v.left, 0);
  assert.deepEqual(v.pairs.map((p) => p.leftOut), ['NVIDIA refused the thinking setting', 'not written']);
});

test('compare thinking: a side that hangs is counted and named, and that product is not judged', async () => {
  const { app } = compareApp(['habit-tracker', 'todo-checklist'], (r) => { if (r.thinking === 'on' && /To-Do/.test(r.prompt)) throw new ProviderError('nvidia', 'timeout', 'The request timed out.'); });
  await (await startComparison(app, 'off')).finished;
  const v = comparisonView(app)!;
  assert.equal(v.left, 1);
  assert.match(v.pairs.find((p) => p.leftOut)!.leftOut!, /thinking on got no answer/);
  pickSide(app, v.id, v.pairs.find((p) => !p.leftOut)!.id, 'same');
  const r = comparisonView(app)!.result!;
  assert.deepEqual([r.counted, r.written, r.sums.on.noAnswer, r.sums.less.noAnswer], [1, 2, 1, 0]);
});

test('compare thinking: a main model NVIDIA does not have is swapped for the current default, and says so', async () => {
  const { ai, app } = compareApp(['habit-tracker'], (r) => { if (r.only?.model === ULTRA) throw new ProviderError('nvidia', 'bad_request', 'HTTP 404'); });
  await (await startComparison(app, 'off')).finished;
  const v = comparisonView(app)!;
  assert.equal(v.model, SUPER);
  assert.match(v.note!, /isn't there/);
  assert.equal(v.left, 1);
  assert.equal(ai.seen.filter((r) => r.only!.model === SUPER).length, 4);
});

test('compare thinking: Stop ends it after the product being written, and the finished one can be judged', async () => {
  const { ai, app } = compareApp(['habit-tracker', 'todo-checklist']);
  const { finished } = await startComparison(app, 'off');
  stopComparison(app);
  await finished;
  const v = comparisonView(app)!;
  assert.deepEqual([v.status, v.written, v.left, ai.seen.length], ['stopped', 1, 1, 4]);
  assert.throws(() => stopComparison(app), /Nothing is being written/);
});

test('compare thinking: low that writes as much as on is called out, and the last "off" test stays on screen', async () => {
  const { app } = compareApp(['habit-tracker']);
  const judge = async (against: 'low' | 'off') => { await (await startComparison(app, against)).finished; const v = comparisonView(app)!; pickSide(app, v.id, v.pairs[0]!.id, 'same'); return comparisonView(app)!; };
  assert.equal((await judge('off')).earlier, null);
  app.db.run("CREATE TRIGGER same_tokens AFTER INSERT ON generation_runs BEGIN UPDATE generation_runs SET output_tokens = 900 WHERE id = NEW.id; END");
  await new Promise((r) => setTimeout(r, 5));
  const low = await judge('low');
  assert.equal(low.result!.noEffect, true);
  assert.equal(low.earlier!.against, 'off');
});

test('compare thinking: the plan says what it would use, or why it cannot run', async () => {
  const { app } = compareApp([]);
  assert.match((await comparePlan(app)).blocked!, /no finished product/);
  readyProduct(app);
  assert.deepEqual([(await comparePlan(app)).blocked, (await comparePlan(app)).products.length], [null, 1]);
  app.settings.update('general', { aiPaused: true });
  assert.match((await comparePlan(app)).blocked!, /paused/);
});
