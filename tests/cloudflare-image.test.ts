import { test, after } from 'node:test';
import assert from 'node:assert/strict';
import {
  CloudflareImageProvider,
  CLOUDFLARE_IMAGE_MODEL,
  RoutedImageProvider,
  ImagePacer,
  nextUtcMidnight,
  whatToDo,
  allProvidersFailed,
  type ImageProvider,
} from '../src/engine/generation/providers.ts';
import { cloudflareNeurons } from '../src/engine/generation/aiCheck.ts';
import { ProviderError } from '../src/core/errors.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { bootstrap } from '../src/app/bootstrap.ts';
import { mockServer } from './mockServers.ts';
import { tempDir } from './helpers.ts';

const servers: { close(): Promise<void> }[] = [];
after(async () => {
  for (const s of servers) await s.close();
});

const ACCOUNT = '0123456789abcdef0123456789abcdef';

/** A JPEG header that imageSize() can read: Cloudflare sends JPEG, not PNG. */
function fakeJpeg(width = 1024, height = 1024): Buffer {
  const buf = Buffer.alloc(30);
  buf[0] = 0xff; buf[1] = 0xd8;
  buf[2] = 0xff; buf[3] = 0xc0;
  buf.writeUInt16BE(17, 4);
  buf[6] = 8;
  buf.writeUInt16BE(height, 7);
  buf.writeUInt16BE(width, 9);
  buf[11] = 3;
  buf[28] = 0xff; buf[29] = 0xd9;
  return buf;
}

// Reply bodies in the shape Cloudflare's REST API uses ({ result, success, errors, messages }).
const OK = { result: { image: fakeJpeg().toString('base64') }, success: true, errors: [], messages: [] };
const DAILY_CAP = { result: null, success: false, errors: [{ code: 3036, message: 'Account limited: you have used up your daily free allocation of 10,000 neurons, please upgrade to Cloudflare\'s Workers Paid plan if you would like to continue usage.' }], messages: [] };
const OUT_OF_CAPACITY = { result: null, success: false, errors: [{ code: 3040, message: 'Out of capacity' }], messages: [] };

const cfg = (baseUrl: string, over: Partial<{ accountId: string; steps: number; maxRetries: number; atDailyCap: 'wait' | 'use_backups' }> = {}) => ({
  accountId: ACCOUNT, steps: 4, atDailyCap: 'wait' as const, baseUrl, timeoutMs: 5000, maxRetries: 0, ...over,
});

test('Cloudflare: posts the prompt and steps to the FLUX.1 schnell run URL with the token, and reads the JPEG size', async () => {
  const srv = await mockServer(() => ({ json: OK }));
  servers.push(srv);
  const p = new CloudflareImageProvider(async () => 'cf-token-123456', () => cfg(srv.url, { steps: 6 }), async () => {});
  const res = await p.generateImage({ prompt: 'A coloring page of a castle', size: 'portrait' });

  assert.equal(res.widthPx, 1024);
  assert.equal(res.heightPx, 1024);
  assert.equal(res.model, CLOUDFLARE_IMAGE_MODEL);
  assert.equal(CLOUDFLARE_IMAGE_MODEL, '@cf/black-forest-labs/flux-1-schnell', 'schnell (Apache 2.0), never dev (non-commercial)');
  const call = srv.calls[0]!;
  assert.equal(call.path, `/accounts/${ACCOUNT}/ai/run/@cf/black-forest-labs/flux-1-schnell`);
  assert.equal(call.headers.authorization, 'Bearer cf-token-123456');
  assert.deepEqual(call.body, { prompt: 'A coloring page of a castle', steps: 6 }, 'only the two inputs the model takes: no size');
});

test('Cloudflare: a prompt over 2048 characters is cut to fit the model\'s limit', async () => {
  const srv = await mockServer(() => ({ json: OK }));
  servers.push(srv);
  const p = new CloudflareImageProvider(async () => 'cf-token-123456', () => cfg(srv.url), async () => {});
  await p.generateImage({ prompt: 'x'.repeat(3000), size: 'square' });
  assert.equal(srv.calls[0]!.body.prompt.length, 2048);
});

test('Cloudflare: the used-up daily allowance (3036) is a rate limit marked dailyCap, back at 00:00 UTC, and is not retried', async () => {
  const srv = await mockServer(() => ({ status: 429, json: DAILY_CAP }));
  servers.push(srv);
  const now = Date.parse('2026-12-11T13:45:00Z');
  const p = new CloudflareImageProvider(async () => 'cf-token-123456', () => cfg(srv.url, { maxRetries: 3 }), async () => {}, () => now);
  await assert.rejects(p.generateImage({ prompt: 'x', size: 'square' }), (e: any) => {
    assert.ok(e instanceof ProviderError);
    assert.equal(e.kind, 'rate_limit');
    assert.equal(e.dailyCap, true);
    assert.equal(e.retryAt, '2026-12-12T00:00:00.000Z');
    assert.match(e.message, /10,000 Neurons/);
    return true;
  });
  assert.equal(srv.calls.length, 1, 'asking again before the reset only adds failed calls');
});

test('Cloudflare: other failures map to the usual kinds', async () => {
  const srv = await mockServer((_b, _i, path) => {
    if (path.includes('/bad-token/')) return { status: 401, json: { success: false, errors: [{ code: 10000, message: 'Authentication error' }] } };
    if (path.includes('/busy/')) return { status: 429, json: OUT_OF_CAPACITY };
    if (path.includes('/down/')) return { status: 503, json: { success: false, errors: [{ code: 3007, message: 'Server error' }] } };
    if (path.includes('/no-image/')) return { json: { result: {}, success: true, errors: [] } };
    return { status: 400, json: { success: false, errors: [{ code: 5006, message: 'Bad input' }] } };
  });
  servers.push(srv);
  const make = (sub: string) => new CloudflareImageProvider(async () => 'cf-token-123456', () => cfg(`${srv.url}/${sub}`), async () => {});
  await assert.rejects(make('bad-token').generateImage({ prompt: 'x', size: 'square' }), (e: any) => e.kind === 'auth' && /Workers AI/.test(e.message));
  await assert.rejects(make('busy').generateImage({ prompt: 'x', size: 'square' }), (e: any) => e.kind === 'rate_limit' && !e.dailyCap, 'out of capacity is a short rest, not the daily cap');
  await assert.rejects(make('down').generateImage({ prompt: 'x', size: 'square' }), (e: any) => e.kind === 'server');
  await assert.rejects(make('no-image').generateImage({ prompt: 'x', size: 'square' }), (e: any) => e.kind === 'invalid_output');
  await assert.rejects(make('bad').generateImage({ prompt: 'x', size: 'square' }), (e: any) => e.kind === 'bad_request' && /Bad input/.test(e.message));
});

test('Cloudflare: needs both the token and the account ID', async () => {
  const noToken = new CloudflareImageProvider(async () => null, () => cfg('http://127.0.0.1:9'), async () => {});
  const noAccount = new CloudflareImageProvider(async () => 'cf-token-123456', () => cfg('http://127.0.0.1:9', { accountId: '' }), async () => {});
  assert.equal(await noToken.isConfigured(), false);
  assert.equal(await noAccount.isConfigured(), false);
  await assert.rejects(noAccount.generateImage({ prompt: 'x', size: 'square' }), (e: any) => e.kind === 'unconfigured' && /account ID/.test(e.message));
});

function fakeProvider(id: string, fn: () => Promise<never> | never | 'ok'): ImageProvider & { calls: number } {
  const p = {
    id,
    calls: 0,
    isConfigured: async () => true,
    model: () => id,
    generateImage: async () => {
      p.calls++;
      const r = fn();
      if (r === 'ok') return { png: fakeJpeg(512, 512), widthPx: 512, heightPx: 512, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: id };
      return r;
    },
  };
  return p;
}

function capError(): ProviderError {
  const e = new ProviderError('cloudflare', 'rate_limit', 'used up today\'s free allowance');
  e.dailyCap = true;
  e.retryAt = nextUtcMidnight();
  return e;
}

test('Router, "wait" at the daily cap: Pollinations is not used, and later calls wait without asking Cloudflare again', async () => {
  const cf = fakeProvider('cloudflare', () => { throw capError(); });
  const poll = fakeProvider('pollinations', () => 'ok');
  const pacer = new ImagePacer();
  const router = new RoutedImageProvider({ cloudflare: cf, pollinations: poll }, () => 'cloudflare', () => ['pollinations'], () => {}, () => false, pacer, (id) => id === 'cloudflare');

  for (let i = 0; i < 2; i++) {
    await assert.rejects(router.generateImage({ prompt: 'x', size: 'portrait' }), (e: any) => e.dailyCap === true && e.retryAt === nextUtcMidnight());
  }
  assert.equal(cf.calls, 1, 'the second picture is held by the pacer until the reset, with no call');
  assert.equal(poll.calls, 0, 'no watermarked backup picture');
});

test('Router, "use backups" at the daily cap: Pollinations fills in, and Cloudflare is held until the reset', async () => {
  const cf = fakeProvider('cloudflare', () => { throw capError(); });
  const poll = fakeProvider('pollinations', () => 'ok');
  const router = new RoutedImageProvider({ cloudflare: cf, pollinations: poll }, () => 'cloudflare', () => ['pollinations'], () => {}, () => false, new ImagePacer(), () => false);
  const a = await router.generateImage({ prompt: 'x', size: 'portrait' });
  const b = await router.generateImage({ prompt: 'x', size: 'portrait' });
  assert.equal(a.provider, 'pollinations');
  assert.equal(b.provider, 'pollinations');
  assert.equal(cf.calls, 1);
});

test('Router, "wait": a Cloudflare outage still moves on to the backups', async () => {
  const cf = fakeProvider('cloudflare', () => { throw new ProviderError('cloudflare', 'server', 'Server error'); });
  const poll = fakeProvider('pollinations', () => 'ok');
  const router = new RoutedImageProvider({ cloudflare: cf, pollinations: poll }, () => 'cloudflare', () => ['pollinations'], () => {}, () => false, new ImagePacer(), (id) => id === 'cloudflare');
  const res = await router.generateImage({ prompt: 'x', size: 'portrait' });
  assert.equal(res.provider, 'pollinations');
  assert.equal(res.servedByFallback, true);
});

test('What to do: the daily cap says it fixes itself at the reset; a failed chain keeps the reset time', () => {
  const cap = capError();
  const advice = whatToDo('cloudflare', cap);
  assert.equal(advice.temporary, true);
  assert.match(advice.todo, /^Cloudflare used up today's free allowance/);
  const all = allProvidersFailed([{ id: 'cloudflare', err: cap }, { id: 'pollinations', err: new ProviderError('pollinations', 'bad_request', 'nope') }], cap);
  assert.equal(all.kind, 'rate_limit');
  assert.equal(all.retryAt, cap.retryAt, 'the job waits for the reset, not a guess');
});

test('Neurons estimate matches what Cloudflare charged live (2026-12-13): 172.8 at 4 steps, 96 at 2', () => {
  assert.equal(cloudflareNeurons(1024, 1024, 4), 172.8);
  assert.equal(cloudflareNeurons(1024, 1024, 2), 96);
  assert.equal(cloudflareNeurons(1024, 1024, 8), 326.4);
});

test('Cloudflare: reads its own Neuron count from the cf-ai-neurons header', async () => {
  const srv = await mockServer((_b, _i, path) => (path.includes('/no-header/') ? { json: OK } : { headers: { 'cf-ai-neurons': '172.80' }, json: OK }));
  servers.push(srv);
  const withHeader = new CloudflareImageProvider(async () => 'cf-token-123456', () => cfg(srv.url), async () => {});
  const without = new CloudflareImageProvider(async () => 'cf-token-123456', () => cfg(`${srv.url}/no-header`), async () => {});
  assert.equal((await withHeader.generateImage({ prompt: 'x', size: 'square' })).neurons, 172.8);
  assert.equal((await without.generateImage({ prompt: 'x', size: 'square' })).neurons, undefined);
});

test('Settings: a generation row saved before Cloudflare existed still loads, with Cloudflare defaults filled in', async () => {
  const app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false });
  try {
    // What an older Settings save holds: every field it knew about, no "cloudflare" part, no cloudflare in the order.
    const saved = { ...app.settings.get('generation') } as Record<string, unknown>;
    delete saved.cloudflare;
    saved.imageProvider = 'pollinations';
    saved.imageFallbackOrder = ['gemini', 'together', 'huggingface', 'pollinations'];
    app.db.run('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value', 'generation', JSON.stringify(saved), new Date().toISOString());
    const fresh = bootstrap({ dataDir: app.paths.dataDir, secrets: new MemorySecretStore(), logConsole: false });
    try {
      const g = fresh.settings.get('generation');
      assert.equal(g.imageProvider, 'pollinations', 'the saved first choice is kept, not silently changed');
      assert.deepEqual(g.cloudflare, { accountId: '', steps: 4, atDailyCap: 'wait', baseUrl: 'https://api.cloudflare.com/client/v4', timeoutMs: 120000, maxRetries: 2 });
      assert.throws(() => fresh.settings.update('generation', { cloudflare: { accountId: 'not-an-id' } }), /Invalid generation settings/);
      const updated = fresh.settings.update('generation', { imageProvider: 'cloudflare', cloudflare: { accountId: ` ${ACCOUNT} ` } });
      assert.equal(updated.cloudflare.accountId, ACCOUNT, 'spaces around a pasted ID are trimmed');
    } finally {
      await fresh.close();
    }
  } finally {
    await app.close();
  }
});

test('Bootstrap: with a token and account ID saved and Cloudflare picked, pictures go to Cloudflare first', async () => {
  const secrets = new MemorySecretStore();
  await secrets.set('cloudflare_api_token', 'cf-token-123456');
  const app = bootstrap({ dataDir: tempDir(), secrets, logConsole: false });
  try {
    app.settings.update('generation', { imageProvider: 'cloudflare', cloudflare: { accountId: ACCOUNT } });
    const router = app.providers.image as RoutedImageProvider;
    assert.equal(router.chain()[0]!.id, 'cloudflare');
    assert.equal(await app.providers.imageCloudflare!.isConfigured(), true);
  } finally {
    await app.close();
  }
});
