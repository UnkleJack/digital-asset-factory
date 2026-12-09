// When the AI providers fail (owner's bundle attempt, 2026-12-09): retired model names left in saved settings are
// swapped out, a provider that is only resting after a rate limit makes the failure temporary, jobs wait for the
// rest to end without using up their tries, waiting review notes back off and stop, and the error says what the
// owner has to do.
import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import { z } from 'zod';
import { bootstrap } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { SettingsSchema } from '../src/config/settings.ts';
import { retireModels } from '../src/config/retiredModels.ts';
import { OpenAICompatibleTextProvider, RoutedTextProvider, allProvidersFailed, isModelGone, whatToDo } from '../src/engine/generation/providers.ts';
import { Pacer, clockTime } from '../src/engine/generation/pacing.ts';
import { structuredCall } from '../src/engine/generation/service.ts';
import { ProviderError } from '../src/core/errors.ts';
import { enqueue, claim, fail, getJob, MAX_RATE_LIMIT_WAITS } from '../src/jobs/queue.ts';
import { submitWithReason, processReasonQueue, listReasonQueue, retryQueuedNote, nextTryAt, MAX_AUTO_TRIES, STOPPED_AT } from '../src/engine/approval/reasonQueue.ts';
import { mockServer } from './mockServers.ts';
import { tempDir } from './helpers.ts';

const KEY = 'test-key-1234567890';
const Schema = z.object({ title: z.string() });
const servers: { close(): Promise<void> }[] = [];
after(async () => { for (const s of servers) await s.close(); });

const cfg = (url: string, over: Record<string, unknown> = {}) => ({ model: 'm', backupModels: [], baseUrl: url, timeoutMs: 5000, maxRetries: 0, ...over });

// ---- Retired model names ------------------------------------------------------------------------------------

test('retired model names in saved settings are swapped for their replacements, backups included', () => {
  const g = SettingsSchema.parse({ generation: { groq: { model: 'llama-3.3-70b-versatile', backupModels: ['openai/gpt-oss-120b', 'llama-3.3-70b-versatile'] }, vision: { provider: 'nvidia', model: 'meta/llama-3.2-90b-vision-instruct' } } }).generation;
  const { generation, swaps } = retireModels(g);
  assert.equal(generation.groq.model, 'openai/gpt-oss-120b');
  assert.deepEqual(generation.groq.backupModels, [], 'a backup that became the main model is dropped, not tried twice');
  assert.equal(generation.vision.model, 'nvidia/nemotron-3.5-super-vl-120b-a12b');
  assert.deepEqual(swaps.map((s) => s.where), ['groq model', 'groq backup models', 'picture-reading model']);
  // Current names are left alone, and nothing changes when nothing is retired.
  const fresh = SettingsSchema.parse({}).generation;
  assert.equal(retireModels(fresh).generation, fresh);
  assert.deepEqual(retireModels(fresh).swaps, []);
});

test('a saved settings row with a retired model is fixed on load and saved back, once', async () => {
  const dataDir = tempDir();
  const first = bootstrap({ dataDir, secrets: new MemorySecretStore(), logConsole: false });
  first.settings.update('generation', { groq: { model: 'gpt-oss-20b' } });
  // What an older app saved: the full section, with the model that was the default back then.
  const row = JSON.parse(first.db.value<string>("SELECT value FROM settings WHERE key = 'generation'")!);
  row.groq.model = 'llama-3.3-70b-versatile';
  first.db.run("UPDATE settings SET value = ? WHERE key = 'generation'", JSON.stringify(row));
  await first.close();

  const app = bootstrap({ dataDir, secrets: new MemorySecretStore(), logConsole: false });
  try {
    assert.equal(app.settings.get('generation').groq.model, 'openai/gpt-oss-120b');
    assert.equal(JSON.parse(app.db.value<string>("SELECT value FROM settings WHERE key = 'generation'")!).groq.model, 'openai/gpt-oss-120b', 'saved back, so Settings shows it');
    assert.equal(app.settings.takeRetiredModelSwaps().length, 1);
    assert.equal(app.settings.takeRetiredModelSwaps().length, 0, 'reported once');
  } finally {
    await app.close();
  }
});

test('a model the provider says is gone: the current default model is tried once at the same provider', async () => {
  const seen: string[] = [];
  const srv = await mockServer((body) => {
    const model = (body as { model: string }).model;
    seen.push(model);
    if (model === 'old-model') return { status: 404, json: { error: { message: 'The model `old-model` does not exist or you do not have access to it.' } } };
    return { json: { model, choices: [{ message: { content: JSON.stringify({ title: 'ok' }) }, finish_reason: 'stop' }] } };
  });
  servers.push(srv);
  const p = new OpenAICompatibleTextProvider('groq', async () => KEY, () => cfg(srv.url, { model: 'old-model' }), async () => {});
  const swapped: string[] = [];
  p.defaultModel = () => 'openai/gpt-oss-120b';
  p.onRetiredModel = (from, to) => swapped.push(`${from} -> ${to}`);
  const r = await p.generateStructured({ schema: Schema, system: 's', prompt: 'p' });
  assert.equal(r.data.title, 'ok');
  assert.deepEqual(seen, ['old-model', 'openai/gpt-oss-120b']);
  assert.deepEqual(swapped, ['old-model -> openai/gpt-oss-120b']);
  assert.equal(isModelGone(new ProviderError('nvidia', 'bad_request', 'HTTP 410')), true);
  assert.equal(isModelGone(new ProviderError('groq', 'bad_request', 'max_tokens must be at most 8192')), false);
});

// ---- Temporary vs permanent, and what to do ---------------------------------------------------------------

test('a provider resting after a rate limit makes the failure temporary, with the time it is free again', async () => {
  let now = Date.parse('2026-12-09T04:14:00Z');
  const pacer = new Pacer(() => ({ minSecondsBetweenCalls: 0, dailyCallLimits: {}, cooldownMinutes: 10 }), () => 0, () => now);
  pacer.timeZone = () => 'America/Los_Angeles';
  pacer.rateLimited('nvidia');
  const or = await mockServer(() => ({ status: 401, json: { error: { message: 'Invalid API key: this is not an OpenRouter API key. OpenRouter keys start with "sk-or-".' } } }));
  const hf = await mockServer(() => ({ status: 402, json: { error: 'Purchase pre-paid credits to continue using Inference Providers.' } }));
  servers.push(or, hf);
  const router = new RoutedTextProvider(
    {
      nvidia: new OpenAICompatibleTextProvider('nvidia', async () => KEY, () => cfg('http://127.0.0.1:9'), async () => {}),
      openrouter: new OpenAICompatibleTextProvider('openrouter', async () => KEY, () => cfg(or.url), async () => {}),
      huggingface: new OpenAICompatibleTextProvider('huggingface', async () => KEY, () => cfg(hf.url), async () => {}),
    },
    () => 'nvidia', () => ['openrouter', 'huggingface'], () => {}, () => false, pacer,
  );
  await assert.rejects(router.generateStructured({ schema: Schema, system: 's', prompt: 'p' }), (e: unknown) => {
    assert.ok(e instanceof ProviderError);
    assert.equal(e.errorClass, 'transient');
    assert.equal(e.retryAt, '2026-12-09T04:24:00.000Z');
    assert.match(e.message, /cooling down after a rate limit until 8:24 PM PST/);
    assert.match(e.message, /OpenRouter: the saved key isn't an OpenRouter key\. Paste one that starts with "sk-or-"/);
    assert.match(e.message, /It tries again by itself after 8:24 PM PST, but fixing the others gives it backups\./);
    return true;
  });
  now += 11 * 60_000;
  assert.equal(pacer.freeAt('nvidia'), null, 'free again after the rest');
});

test('when nothing is temporary the failure stays permanent and says nothing will work until fixed', () => {
  const e = allProvidersFailed([
    { id: 'openrouter', err: new ProviderError('openrouter', 'auth', 'Key rejected: not an OpenRouter API key. OpenRouter keys start with "sk-or-".') },
    { id: 'huggingface', err: new ProviderError('huggingface', 'bad_request', 'Purchase pre-paid credits to continue using Inference Providers.') },
  ], new ProviderError('huggingface', 'bad_request', 'x'));
  assert.equal(e.errorClass, 'permanent');
  assert.equal(e.retryAt, undefined);
  assert.match(e.message, /Nothing that needs AI works until at least one of these is fixed\./);
  assert.equal(whatToDo('groq', new ProviderError('groq', 'auth', 'Key rejected: bad')).todo, 'Groq: the saved key was refused. Paste a new one (make it at console.groq.com/keys) in Settings → AI providers and keys.');
  assert.equal(clockTime('2026-12-09T04:24:00Z'), '04:24 UTC');
});

// ---- Jobs ------------------------------------------------------------------------------------------------

function rateLimitedAt(at: string): ProviderError {
  const e = new ProviderError('AI', 'rate_limit', 'None of the 4 providers could answer.');
  e.retryAt = at;
  return e;
}

test('a job held up by a rate limit waits for the rest to end and does not use up its tries', async () => {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false });
  try {
    enqueue(app, 'generate_content', { dedupeKey: 'k1' });
    const at = new Date(Date.now() + 10 * 60_000).toISOString();
    let job = claim(app, 'w', ['generate_content'])!;
    const r = fail(app, job, rateLimitedAt(at));
    assert.equal(r.final, false);
    job = getJob(app, job.id);
    assert.equal(job.status, 'queued');
    assert.equal(job.attempts, 0, 'the try is given back');
    assert.ok(job.run_after > at, 'not before the rest ends');

    // A permanent failure still fails at once.
    app.db.run("UPDATE jobs SET run_after = '2000-01-01T00:00:00.000Z'");
    job = claim(app, 'w', ['generate_content'])!;
    assert.equal(fail(app, job, new ProviderError('AI', 'auth', 'Key rejected')).final, true);
  } finally {
    await app.close();
  }
});

test('rate-limit waits are limited, then the normal tries count again', async () => {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false });
  try {
    enqueue(app, 'generate_content', { dedupeKey: 'k2', maxAttempts: 1 });
    let final = false;
    let waits = 0;
    while (!final && waits < 50) {
      app.db.run("UPDATE jobs SET run_after = '2000-01-01T00:00:00.000Z'");
      const job = claim(app, 'w', ['generate_content'])!;
      final = fail(app, job, rateLimitedAt(new Date().toISOString())).final;
      waits++;
    }
    assert.equal(waits, MAX_RATE_LIMIT_WAITS + 1, 'free waits, then the one real try');
  } finally {
    await app.close();
  }
});

// ---- Waiting review notes --------------------------------------------------------------------------------

test('waiting notes back off from 1 minute to 1 hour, respect the rest, and stop after the cap', () => {
  const now = Date.parse('2026-12-09T04:00:00Z');
  const mins = (iso: string) => (Date.parse(iso) - now) / 60_000;
  assert.equal(mins(nextTryAt(1, undefined, now)), 1);
  assert.equal(mins(nextTryAt(2, undefined, now)), 2);
  assert.equal(mins(nextTryAt(5, undefined, now)), 16);
  assert.equal(mins(nextTryAt(12, undefined, now)), 60, 'never more than an hour apart');
  assert.ok(mins(nextTryAt(1, '2026-12-09T04:24:00Z', now)) > 24, 'not before the rest ends');
  assert.equal(nextTryAt(MAX_AUTO_TRIES, undefined, now), STOPPED_AT);
});

test('one AI call per round when the AI is down, and a note stops by itself after the cap until Try again', async () => {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  try {
    let calls = 0;
    let up = false;
    const standIn = {
      ...app.providers.text, id: 'standin', isConfigured: async () => true, model: () => 'm',
      generateStructured: async (req: { schema: { parse: (x: unknown) => unknown } }) => {
        calls++;
        if (!up) throw new ProviderError('AI', 'server', 'down');
        return { data: req.schema.parse({ intelligible: true, usable: true, tip: '' }), usage: { inputTokens: 1, outputTokens: 1, images: null }, model: 'm', servedByFallback: false };
      },
    };
    (app as unknown as { providers: unknown }).providers = { ...app.providers, text: standIn };
    await submitWithReason(app, { action: 'lesson_add', text: 'Keep checklist items under 8 words' });
    await submitWithReason(app, { action: 'lesson_add', text: 'Keep page titles under 4 words' });
    calls = 0;
    app.db.run("UPDATE reason_queue SET next_try_at = '2000-01-01T00:00:00.000Z'");
    const out = await processReasonQueue(app);
    assert.equal(calls, 1, 'the second note is not sent: it would fail the same way');
    assert.equal(out.stillWaiting, 2);
    assert.deepEqual(app.db.all<{ attempts: number }>('SELECT attempts FROM reason_queue ORDER BY created_at').map((r) => r.attempts), [2, 1], 'only the tried note used a try');

    app.db.run('UPDATE reason_queue SET attempts = ?', MAX_AUTO_TRIES - 1);
    app.db.run("UPDATE reason_queue SET next_try_at = '2000-01-01T00:00:00.000Z'");
    assert.equal((await processReasonQueue(app)).stopped, 1);
    const stopped = listReasonQueue(app).find((q) => q.stopped)!;
    assert.equal(stopped.nextTryAt, null);
    assert.match(stopped.lastError!, /down/);

    up = true;
    assert.deepEqual(await retryQueuedNote(app, stopped.id), { status: 'applied' });
    assert.equal(app.db.value('SELECT count(*) FROM note_lessons'), 1);
  } finally {
    await app.close();
  }
});

// ---- Cut-off answers -------------------------------------------------------------------------------------

test('an answer cut off at a small token limit is asked again with room to finish', async () => {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false });
  try {
    const limits: number[] = [];
    const standIn = {
      ...app.providers.text, id: 'standin', isConfigured: async () => true, model: () => 'm',
      generateStructured: async (req: { maxTokens: number; schema: { parse: (x: unknown) => unknown } }) => {
        limits.push(req.maxTokens);
        if (req.maxTokens < 1000) throw new ProviderError('nvidia', 'invalid_output', 'The response was cut off at the max_tokens limit.');
        return { data: req.schema.parse({ title: 'ok' }), usage: { inputTokens: 1, outputTokens: 1, images: null }, model: 'm', servedByFallback: false };
      },
    };
    (app as unknown as { providers: unknown }).providers = { ...app.providers, text: standIn };
    const r = await structuredCall(app, { purpose: 'test', schema: Schema, system: 's', prompt: 'p', maxTokens: 300, trace: {} });
    assert.equal(r.data.title, 'ok');
    assert.deepEqual(limits, [300, 4096]);
  } finally {
    await app.close();
  }
});
