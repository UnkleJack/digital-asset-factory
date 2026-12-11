// Quick checks (owner, 2026-12-08): the reason check on review notes and "Help me with this" on QA warnings get
// their own fast lane. One try per provider at its main model, a hard time limit across the whole chain, and an
// optional provider (even a paid one) tried first with its own model. Claude also gets room to think on short answers.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { AnthropicTextProvider, OpenAICompatibleTextProvider, RoutedTextProvider, ANTHROPIC_MIN_MAX_TOKENS, type AiTextProviderId, type TextProvider } from '../src/engine/generation/providers.ts';
import { quickCheckMode, quickLane, CUT_OFF_RETRY_TOKENS } from '../src/engine/generation/service.ts';
import { checkReason } from '../src/engine/approval/reasonCheck.ts';
import { ProviderError } from '../src/core/errors.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { SettingsSchema, type Settings } from '../src/config/settings.ts';
import { bootstrap } from '../src/app/bootstrap.ts';
import { mockServer, anthropicMessage } from './mockServers.ts';
import { tempDir } from './helpers.ts';

const Schema = z.object({ title: z.string(), items: z.array(z.string()).min(2) });
const GOOD = JSON.stringify({ title: 'ok', items: ['a', 'b'] });
const servers: { close(): Promise<void> }[] = [];
after(async () => { for (const s of servers) await s.close(); });

function compatCfg(url: string, over: Partial<Settings['generation']['openrouter']> = {}): Settings['generation']['openrouter'] {
  return { model: 'main/model', imageModel: 'x', backupModels: [], baseUrl: url, timeoutMs: 60_000, maxRetries: 2, ...over };
}
function anthropicCfg(url: string, over: Partial<Settings['generation']['anthropic']> = {}): Settings['generation']['anthropic'] {
  return { model: 'claude-opus-5-5', effort: 'medium', maxTokens: 32000, timeoutMs: 60_000, maxRetries: 2, baseUrl: url, serverFallbacks: true, ...over };
}
const chat = (content: string) => ({ model: 'main/model', choices: [{ message: { content }, finish_reason: 'stop' }], usage: { prompt_tokens: 10, completion_tokens: 10 } });
const noSleep = async () => {};

test('defaults: quick checks use the main text AI with a 45 second limit', () => {
  assert.deepEqual(SettingsSchema.parse({}).generation.quickChecks, { checkProvider: 'main', checkModel: '', timeoutSeconds: 45 });
});

test('Claude gets room to think on a short answer, on every call', async () => {
  const srv = await mockServer(() => ({ json: anthropicMessage(GOOD) }));
  servers.push(srv);
  const p = new AnthropicTextProvider(async () => 'sk-ant-test', () => anthropicCfg(srv.url));
  await p.generateStructured({ schema: Schema, system: 's', prompt: 'p', maxTokens: 300 });
  assert.equal(srv.calls[0]!.body.max_tokens, ANTHROPIC_MIN_MAX_TOKENS, 'a 300-token ask is raised to the floor');
  assert.equal(srv.calls[0]!.body.output_config.effort, 'medium', 'normal calls keep the effort setting');
  await p.generateStructured({ schema: Schema, system: 's', prompt: 'p', maxTokens: 20000 });
  assert.equal(srv.calls[1]!.body.max_tokens, 20000, 'longer asks are left alone');
});

test('a quick check on Claude: the checks model, low effort, one try', async () => {
  const srv = await mockServer(() => ({ status: 529, json: { type: 'error', error: { type: 'overloaded_error', message: 'busy' } } }));
  servers.push(srv);
  const p = new AnthropicTextProvider(async () => 'sk-ant-test', () => anthropicCfg(srv.url));
  await assert.rejects(p.generateStructured({ schema: Schema, system: 's', prompt: 'p', maxTokens: 300, quick: { deadline: Date.now() + 10_000, first: 'anthropic', model: 'claude-haiku-5-5' } }), ProviderError);
  assert.equal(srv.calls.length, 1, 'no retries in the quick lane (maxRetries 2 is ignored)');
  assert.equal(srv.calls[0]!.body.model, 'claude-haiku-5-5');
  assert.equal(srv.calls[0]!.body.output_config.effort, 'low');
  assert.equal(srv.calls[0]!.body.max_tokens, ANTHROPIC_MIN_MAX_TOKENS);
});

test('a quick check on a free provider: main model only, no retries, no backup models', async () => {
  const srv = await mockServer(() => ({ status: 503, json: { error: { message: 'down' } } }));
  servers.push(srv);
  const p = new OpenAICompatibleTextProvider('nvidia', async () => 'nvapi-test', () => compatCfg(srv.url, { backupModels: ['backup/one', 'backup/two'] }), noSleep);
  await assert.rejects(p.generateStructured({ schema: Schema, system: 's', prompt: 'p', quick: { deadline: Date.now() + 10_000 } }), ProviderError);
  assert.deepEqual(srv.calls.map((c) => c.body.model), ['main/model']);
  // The same provider outside the quick lane still uses its retries and backup models.
  srv.calls.length = 0;
  await assert.rejects(p.generateStructured({ schema: Schema, system: 's', prompt: 'p' }), ProviderError);
  assert.ok(srv.calls.length > 3, `normal calls retry and move through backups (saw ${srv.calls.length})`);
});

test('the time limit covers the whole chain: a hanging free tier cannot hold a check past it', async () => {
  const slow = await mockServer(() => ({ delayMs: 5000, json: chat(GOOD) }));
  const fast = await mockServer(() => ({ json: chat(GOOD) }));
  servers.push(slow, fast);
  const router = new RoutedTextProvider(
    {
      nvidia: new OpenAICompatibleTextProvider('nvidia', async () => 'k', () => compatCfg(slow.url), noSleep),
      gemini: new OpenAICompatibleTextProvider('gemini', async () => 'k', () => compatCfg(fast.url), noSleep),
    },
    () => 'nvidia',
    () => ['gemini'],
  );
  const started = Date.now();
  await assert.rejects(router.generateStructured({ schema: Schema, system: 's', prompt: 'p', quick: { deadline: started + 1800 } }), (e: unknown) => e instanceof ProviderError && e.kind === 'timeout');
  const took = Date.now() - started;
  assert.ok(took < 3000, `stopped near the 1.8 s limit, not after the 60 s provider timeout (took ${took} ms)`);
  assert.equal(slow.calls.length, 1, 'the slow provider got one try');
  assert.equal(fast.calls.length, 0, 'no provider is started once the time is up');
});

test('with time left, a quick check moves on to the next provider like any call', async () => {
  const slow = await mockServer(() => ({ delayMs: 3000, json: chat(GOOD) }));
  const fast = await mockServer(() => ({ json: chat(GOOD) }));
  servers.push(slow, fast);
  const router = new RoutedTextProvider(
    {
      nvidia: new OpenAICompatibleTextProvider('nvidia', async () => 'k', () => compatCfg(slow.url, { timeoutMs: 1000 }), noSleep),
      gemini: new OpenAICompatibleTextProvider('gemini', async () => 'k', () => compatCfg(fast.url), noSleep),
    },
    () => 'nvidia',
    () => ['gemini'],
  );
  const res = await router.generateStructured({ schema: Schema, system: 's', prompt: 'p', quick: { deadline: Date.now() + 10_000 } });
  assert.equal(res.provider, 'gemini');
  assert.equal(slow.calls.length, 1);
});

test('the provider picked for checks goes first, even a paid one with paid backups off, and only it gets the checks model', async () => {
  const claude = await mockServer(() => ({ status: 500, json: { type: 'error', error: { type: 'api_error', message: 'oops' } } }));
  const nv = await mockServer(() => ({ json: chat(GOOD) }));
  servers.push(claude, nv);
  const router = new RoutedTextProvider(
    {
      anthropic: new AnthropicTextProvider(async () => 'sk-ant-test', () => anthropicCfg(claude.url)),
      nvidia: new OpenAICompatibleTextProvider('nvidia', async () => 'k', () => compatCfg(nv.url), noSleep),
    } as Partial<Record<AiTextProviderId, TextProvider>>,
    () => 'nvidia',
    () => ['anthropic'],
    () => {},
    () => false,
  );
  assert.deepEqual(router.chain().map((p) => p.id), ['nvidia'], 'normally the paid provider is skipped');
  assert.deepEqual(router.chain('anthropic').map((p) => p.id), ['anthropic', 'nvidia']);
  const res = await router.generateStructured({ schema: Schema, system: 's', prompt: 'p', maxTokens: 300, quick: { deadline: Date.now() + 10_000, first: 'anthropic', model: 'claude-haiku-5-5' } });
  assert.equal(claude.calls[0]!.body.model, 'claude-haiku-5-5');
  assert.equal(nv.calls[0]!.body.model, 'main/model', 'the backup keeps its own model');
  assert.equal(res.provider, 'nvidia');
  assert.equal(res.servedByFallback, true);
  assert.equal(await router.isProviderConfigured('anthropic'), true);
  assert.equal(await router.isProviderConfigured('groq'), false);
});

test('end to end: Claude picked for checks runs the reason check even when the main chain has no keys', async () => {
  const claude = await mockServer(() => ({ json: anthropicMessage(JSON.stringify({ intelligible: true, usable: false, tip: 'Which page is blurry?' }), { model: 'claude-haiku-5-5' }) }));
  servers.push(claude);
  const secrets = new MemorySecretStore();
  const app = bootstrap({ dataDir: tempDir(), secrets, logConsole: false, pacing: false });
  try {
    const g = app.settings.get('generation');
    assert.equal((await quickCheckMode(app)).mode, 'deterministic', 'no keys at all: no AI');
    assert.equal((await checkReason(app, 'too blurry', 'rejected')).status, 'unavailable');

    await secrets.set('anthropic_api_key', 'sk-ant-test-key-1234567890');
    app.settings.update('generation', { anthropic: { ...g.anthropic, baseUrl: claude.url }, quickChecks: { checkProvider: 'anthropic', checkModel: 'claude-haiku-5-5', timeoutSeconds: 20 } });
    assert.equal((await quickCheckMode(app)).mode, 'ai');
    const lane = quickLane(app, 1_000);
    assert.deepEqual(lane, { deadline: 21_000, first: 'anthropic', model: 'claude-haiku-5-5' });

    const v = await checkReason(app, 'too blurry', 'rejected');
    assert.equal(v.status, 'refused');
    assert.match(v.status === 'refused' ? v.message : '', /Which page is blurry/);
    assert.equal(claude.calls.length, 1);
    assert.equal(claude.calls[0]!.body.model, 'claude-haiku-5-5');
    assert.equal(claude.calls[0]!.body.output_config.effort, 'low');
    const run = app.db.get<{ provider: string; model: string; settings: string; cost_usd: number | null }>("SELECT provider, model, settings, cost_usd FROM generation_runs WHERE purpose = 'approval:reason-check' AND status = 'succeeded'");
    assert.equal(run?.provider, 'anthropic');
    assert.equal(run?.model, 'claude-haiku-5-5');
    assert.deepEqual(JSON.parse(run!.settings).quick, { timeoutSeconds: 20, first: 'anthropic', model: 'claude-haiku-5-5' });
    assert.ok(run!.cost_usd !== null && run!.cost_usd > 0, 'priced from the Haiku row of the price table');

    // Pause AI still wins over a key picked for checks.
    app.settings.update('general', { aiPaused: true });
    assert.equal((await quickCheckMode(app)).mode, 'deterministic');
  } finally {
    await app.close();
  }
});

test('the reason check asks with room to think from the first try, so a thinking model is not cut off and asked again', async () => {
  // On the Mac (Dec 2026) NVIDIA's Nemotron Ultra was cut off at 300 tokens on almost every first try, which cost
  // 5-15 seconds of the owner's wait before the re-ask. The check now starts at the re-ask's limit, and a quick
  // check is never raised to the long-answer ceiling (32000).
  const nim = await mockServer(() => ({ json: chat(JSON.stringify({ intelligible: true, usable: true, tip: '' })) }));
  servers.push(nim);
  const secrets = new MemorySecretStore();
  const app = bootstrap({ dataDir: tempDir(), secrets, logConsole: false, pacing: false });
  try {
    await secrets.set('nvidia_api_key', 'nvapi-test-key-1234567890');
    const g = app.settings.get('generation');
    app.settings.update('generation', { textProvider: 'nvidia', fallbackOrder: [], nvidia: { ...g.nvidia, baseUrl: nim.url } });
    assert.equal((await checkReason(app, 'the title on the cover is too small to read', 'rejected')).status, 'ok');
    assert.equal(nim.calls.length, 1, 'one try');
    assert.equal(nim.calls[0]!.body.max_tokens, CUT_OFF_RETRY_TOKENS);
  } finally {
    await app.close();
  }
});
