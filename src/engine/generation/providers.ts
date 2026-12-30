import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { ONE_PICTURE_KINDS, ProviderError } from '../../core/errors.ts';
import type { Settings } from '../../config/settings.ts';
import type { SecretName } from '../../config/secrets.ts';
import { clockTime, type Pacer } from './pacing.ts';

export interface Usage {
  inputTokens: number | null;
  outputTokens: number | null;
  images: number | null;
}

export interface StructuredRequest<T> {
  schema: z.ZodType<T>;
  system: string;
  prompt: string;
  maxTokens?: number;
  /** Set for quick checks (Settings → Generation → Quick checks). Unset for every other call. */
  quick?: QuickLane;
  /** How much an NVIDIA Nemotron model thinks first. Unset: Settings → Generation → NVIDIA → Thinking. */
  thinking?: ThinkingLevel;
  /** Ask exactly this provider and model, with no backups and no second wait after a timeout (the thinking comparison). */
  only?: { provider: AiTextProviderId; model: string };
  /** Set by the router: another free provider is ready, so a timeout moves on instead of waiting on this one again. */
  hasBackup?: boolean;
}

export type ThinkingLevel = 'on' | 'low' | 'off';

/**
 * Nemotron models think before they answer unless told not to. NVIDIA's model pages give the switch as
 * `chat_template_kwargs` (read 2026-12-29): enable_thinking on every one, with medium_effort for less thinking on
 * Ultra and Nemotron 3.5, and low_effort on Nemotron 3 Super. 'on' sends nothing, which is how the app always
 * called them. Other models are left alone: they don't know these names.
 */
export function thinkingParams(model: string, level: ThinkingLevel): Record<string, unknown> {
  if (level === 'on' || !/nemotron/i.test(model)) return {};
  if (level === 'off') return { chat_template_kwargs: { enable_thinking: false } };
  return { chat_template_kwargs: { enable_thinking: true, [/nemotron-3-super/i.test(model) ? 'low_effort' : 'medium_effort']: true } };
}

/**
 * The fast lane for small AI calls the owner waits on (owner, 2026-12-08): the reason check on review notes and
 * "Help me with this" on QA warnings. Free providers could each wait 3 minutes per try, with retries, before the
 * backups got a turn, so a check could hang for many minutes. In the quick lane every provider gets one try at
 * its main model, the whole call stops at `deadline`, and the caller treats a miss like any other outage.
 */
export interface QuickLane {
  /** Epoch ms. No provider is started after it, and each call's time limit is cut to fit before it. */
  deadline: number;
  /** Tried before the main chain, even a paid provider: the owner picked it for checks on purpose. */
  first?: AiTextProviderId;
  /** The model for `first`. Empty: that provider's own model setting. Never sent to the backups. */
  model?: string;
}

/** Milliseconds left before a quick call's deadline. Throws a timeout when none are left. */
export function quickTimeLeft(provider: string, quick: QuickLane, now = Date.now()): number {
  const left = quick.deadline - now;
  if (left < 1000) throw new ProviderError(provider, 'timeout', 'The quick-check time limit ran out (Settings → Generation → Quick checks).');
  return left;
}

/**
 * Claude 5.5 models think before they answer, and the thinking counts toward max_tokens. A short answer such
 * as the reason check (300 tokens) could be cut off mid-thought, which the app treats as a failed answer. Only
 * the tokens actually written are billed, so a higher ceiling costs nothing extra when the model doesn't use it.
 */
export const ANTHROPIC_MIN_MAX_TOKENS = 4096;

export interface StructuredResult<T> {
  data: T;
  usage: Usage;
  model: string;
  servedByFallback: boolean;
  /** Which provider answered, when a router picked one of several. */
  provider?: string;
  /** The provider refused the thinking setting, so the answer was made without it. */
  thinkingRefused?: boolean;
  /** The reply carried a thinking trace. */
  thought?: boolean;
}

export interface TextProvider {
  readonly id: string;
  isConfigured(): Promise<boolean>;
  model(): string;
  /** Every model a call might be served by (a routed provider's backups included). Defaults to model(). */
  candidateModels?(): Promise<string[]>;
  /** A routed provider: does this one provider have a key, whether or not it is in the chain? */
  isProviderConfigured?(id: AiTextProviderId): Promise<boolean>;
  /** Epoch ms until which every model here is resting after a timeout, or null when at least one can be asked. */
  restingUntil?(): number | null;
  generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>>;
}

export interface ImageResult {
  png: Buffer;
  widthPx: number;
  heightPx: number;
  usage: Usage;
  model: string;
  provider?: string;
  servedByFallback?: boolean;
  /** Cloudflare only: the Neurons it charged for this picture, from its `cf-ai-neurons` reply header. */
  neurons?: number;
  /** The first words were turned down and this picture came from `reworded`. */
  reworded?: boolean;
  /** The number the picture was drawn from, when the provider says it or the app chose it. */
  seed?: string | number;
  /** What was sent besides the words, for the picture's authorship record. */
  sent?: Record<string, unknown>;
}

export interface ImageProvider {
  readonly id: string;
  isConfigured(): Promise<boolean>;
  model(): string;
  /** `reworded` is only used by RoutedImageProvider, when the first words are turned down. */
  generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape'; reworded?: string }): Promise<ImageResult>;
}

const FALLBACK_MODELS = new Set(['claude-fable-5-1', 'claude-opus-5-5', 'claude-opus-5', 'claude-sonnet-5-5']);

export class AnthropicTextProvider implements TextProvider {
  readonly id = 'anthropic';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['anthropic'];

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['anthropic']) {
    this.getKey = getKey;
    this.cfg = cfg;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().model;
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('anthropic', 'unconfigured', 'No Anthropic API key is configured (Settings → AI).');
    const cfg = this.cfg();
    const q = req.quick;
    // Quick checks: one try, cut to the time left, the checks model when this provider was picked for checks,
    // and low effort (a yes/no judgement doesn't need deep thinking, and low is the fastest and cheapest level).
    const model = (q?.first === 'anthropic' && q.model) || cfg.model;
    const timeout = q ? Math.min(cfg.timeoutMs, quickTimeLeft('anthropic', q)) : cfg.timeoutMs;
    const client = new Anthropic({ apiKey: key, authToken: null, baseURL: cfg.baseUrl, timeout, maxRetries: q ? 0 : cfg.maxRetries });
    const useFallbacks = cfg.serverFallbacks && FALLBACK_MODELS.has(model) && new URL(cfg.baseUrl).hostname === 'api.anthropic.com';
    try {
      const res = await client.beta.messages.parse({
        model,
        max_tokens: Math.max(req.maxTokens ?? cfg.maxTokens, ANTHROPIC_MIN_MAX_TOKENS),
        system: req.system,
        messages: [{ role: 'user', content: req.prompt }],
        output_config: { effort: q ? 'low' : cfg.effort, format: betaZodOutputFormat(req.schema) },
        ...(useFallbacks ? { betas: ['server-side-fallback-2026-07-01'], fallbacks: 'default' as const } : {}),
      });
      if (res.stop_reason === 'refusal') {
        throw new ProviderError('anthropic', 'refusal', `The model declined this request (category: ${res.stop_details?.category ?? 'unspecified'}).`);
      }
      if (res.stop_reason === 'max_tokens') throw new ProviderError('anthropic', 'invalid_output', 'The response was cut off at the max_tokens limit.');
      const checked = req.schema.safeParse(res.parsed_output);
      if (!checked.success) {
        throw new ProviderError('anthropic', 'invalid_output', `Structured output failed validation: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
      }
      const servedByFallback = (res.usage as { iterations?: { type?: string }[] }).iterations?.some((e) => e.type === 'fallback_message') ?? false;
      return { data: checked.data, usage: { inputTokens: res.usage.input_tokens, outputTokens: res.usage.output_tokens, images: null }, model: res.model, servedByFallback };
    } catch (err) {
      throw mapAnthropicError(err);
    }
  }
}

export function mapAnthropicError(err: unknown): ProviderError {
  if (err instanceof ProviderError) return err;
  if (err instanceof Anthropic.AuthenticationError || err instanceof Anthropic.PermissionDeniedError) return new ProviderError('anthropic', 'auth', 'The API key was rejected. Check it in Settings → AI.', err);
  if (err instanceof Anthropic.RateLimitError) return new ProviderError('anthropic', 'rate_limit', 'Rate limited by the API; the job will retry later.', err);
  if (err instanceof Anthropic.APIConnectionTimeoutError) return new ProviderError('anthropic', 'timeout', 'The request timed out.', err);
  if (err instanceof Anthropic.APIConnectionError) return new ProviderError('anthropic', 'connection', 'Could not reach the API (offline or blocked network).', err);
  if (err instanceof Anthropic.BadRequestError || err instanceof Anthropic.NotFoundError || err instanceof Anthropic.UnprocessableEntityError) {
    return new ProviderError('anthropic', 'bad_request', `The API rejected the request: ${(err as Error).message.slice(0, 300)}`, err);
  }
  if (err instanceof Anthropic.APIError) {
    const status = (err as { status?: number }).status ?? 0;
    return new ProviderError('anthropic', status >= 500 ? 'server' : 'bad_request', `API error ${status}: ${err.message.slice(0, 200)}`, err);
  }
  if (err instanceof Anthropic.AnthropicError || err instanceof SyntaxError) return new ProviderError('anthropic', 'invalid_output', `Could not parse the model output: ${(err as Error).message.slice(0, 200)}`, err);
  return new ProviderError('anthropic', 'server', (err as Error)?.message ?? String(err), err);
}

/**
 * Other fast-inference providers that speak the same OpenAI-compatible `/chat/completions`
 * shape, each with a free tier as of when this was wired up. All of them are optional
 * alternatives to Anthropic for text generation; "free" model availability and exact names
 * can change on the provider's side, so the model is just a setting, editable in
 * Settings → AI → Generation.
 */
export const TEXT_PROVIDER_IDS = ['anthropic', 'openrouter', 'groq', 'nvidia', 'cerebras', 'together', 'gemini', 'mistral', 'github', 'huggingface'] as const;
export type AiTextProviderId = (typeof TEXT_PROVIDER_IDS)[number];

export const TEXT_PROVIDER_META: Record<Exclude<AiTextProviderId, 'anthropic'>, { label: string; secretName: 'openrouter_api_key' | 'groq_api_key' | 'nvidia_api_key' | 'cerebras_api_key' | 'together_api_key' | 'gemini_api_key' | 'mistral_api_key' | 'github_models_token' | 'huggingface_token'; keysUrl: string }> = {
  openrouter: { label: 'OpenRouter', secretName: 'openrouter_api_key', keysUrl: 'https://openrouter.ai/keys' },
  groq: { label: 'Groq', secretName: 'groq_api_key', keysUrl: 'https://console.groq.com/keys' },
  nvidia: { label: 'NVIDIA NIM', secretName: 'nvidia_api_key', keysUrl: 'https://build.nvidia.com' },
  cerebras: { label: 'Cerebras', secretName: 'cerebras_api_key', keysUrl: 'https://cloud.cerebras.ai' },
  together: { label: 'Together AI', secretName: 'together_api_key', keysUrl: 'https://api.together.ai/settings/api-keys' },
  gemini: { label: 'Google Gemini', secretName: 'gemini_api_key', keysUrl: 'https://aistudio.google.com/apikey' },
  mistral: { label: 'Mistral', secretName: 'mistral_api_key', keysUrl: 'https://console.mistral.ai/api-keys' },
  github: { label: 'GitHub Models', secretName: 'github_models_token', keysUrl: 'https://github.com/settings/personal-access-tokens/new' },
  huggingface: { label: 'Hugging Face', secretName: 'huggingface_token', keysUrl: 'https://huggingface.co/settings/tokens' },
};

/** Where to create each API key, shown next to the key field in Settings → AI. `free` marks providers with a free tier. */
export const SECRET_KEY_LINKS: Partial<Record<SecretName, { url: string; free: boolean }>> = {
  anthropic_api_key: { url: 'https://console.anthropic.com', free: false },
  ...Object.fromEntries(Object.values(TEXT_PROVIDER_META).map((m) => [m.secretName, { url: m.keysUrl, free: true }])),
  openai_api_key: { url: 'https://platform.openai.com/api-keys', free: false },
  replicate_api_key: { url: 'https://replicate.com/account/api-tokens', free: true },
  fal_api_key: { url: 'https://fal.ai/dashboard/keys', free: true },
  gemini_api_key: { url: 'https://aistudio.google.com/app/apikey', free: true },
  grok_api_key: { url: 'https://console.x.ai/', free: false },
  huggingface_token: { url: 'https://huggingface.co/settings/tokens', free: true },
  cloudflare_api_token: { url: 'https://dash.cloudflare.com/profile/api-tokens', free: true },
  gumroad_token: { url: 'https://app.gumroad.com/settings/advanced', free: true },
  tavily_api_key: { url: 'https://app.tavily.com', free: true },
  exa_api_key: { url: 'https://dashboard.exa.ai/api-keys', free: true },
  brave_search_api_key: { url: 'https://api-dashboard.search.brave.com', free: true },
  smtp_password: { url: 'https://myaccount.google.com/apppasswords', free: true },
};

export interface OpenAICompatibleConfig {
  model: string;
  /** Tried in order at this same provider (same key) after `model` fails, before the router moves on. */
  backupModels?: readonly string[];
  baseUrl: string;
  timeoutMs: number;
  maxRetries: number;
  /** NVIDIA only. */
  thinking?: ThinkingLevel;
}

/**
 * A text provider for any OpenAI-compatible `/chat/completions` API (OpenRouter, Groq,
 * NVIDIA NIM, Cerebras, Together AI, ...). Structured output is requested with
 * `response_format: {type:'json_object'}` (the most widely supported mode across these
 * providers) plus the target JSON Schema spelled out in the system prompt; the response is
 * then validated against the real Zod schema, and invalid output is reported the same way
 * as an Anthropic parse failure so the caller's retry-and-reask loop (structuredCall) applies
 * uniformly across providers.
 */
export class OpenAICompatibleTextProvider implements TextProvider {
  readonly id: Exclude<AiTextProviderId, 'anthropic'>;
  private label: string;
  private getKey: () => Promise<string | null>;
  private cfg: () => OpenAICompatibleConfig;
  private sleep: (ms: number) => Promise<void>;

  constructor(id: Exclude<AiTextProviderId, 'anthropic'>, getKey: () => Promise<string | null>, cfg: () => OpenAICompatibleConfig, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.id = id;
    this.label = TEXT_PROVIDER_META[id].label;
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().model;
  }

  /** The main model, then the backup models, each once. */
  models(): string[] {
    const cfg = this.cfg();
    return [...new Set([cfg.model, ...(cfg.backupModels ?? [])])];
  }

  async candidateModels(): Promise<string[]> {
    return this.models();
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    const key = await this.getKey();
    if (!key) throw new ProviderError(this.id, 'unconfigured', `No ${this.label} API key is configured (Settings → AI).`);
    const q = req.quick;
    // Quick checks: one try at one model (the checks model when this provider was picked for checks), cut to
    // the time left. Moving on to the next provider is the retry.
    const cfg = q ? { ...this.cfg(), maxRetries: 0, timeoutMs: Math.min(this.cfg().timeoutMs, quickTimeLeft(this.id, q)) } : this.cfg();
    const wanted = q ? (q.first === this.id && q.model) || cfg.model : req.only ? req.only.model : cfg.model;
    const models = q ? [this.standIn(wanted)] : req.only ? [wanted] : this.awakeModels();
    let lastErr: ProviderError | null = null;
    for (let i = 0; i < models.length; i++) {
      const model = models[i]!;
      try {
        const res = await this.withRetries(key, { ...cfg, model }, req, i < models.length - 1);
        // A short quick check getting through says nothing about long answers, so only a normal call ends a rest.
        if (!q && !req.only) this.resting.delete(model);
        return model !== wanted ? { ...res, servedByFallback: true } : res;
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError(this.id, 'server', String(err), err);
        if (lastErr.kind === 'timeout' && !q && !req.only) this.rest(model);
        // The provider says this model is gone. Before giving up on the provider, try the model the app
        // currently ships as this provider's default, once: a saved setting can be older than the code.
        const current = req.only ? undefined : this.defaultModel?.();
        if (isModelGone(lastErr) && current && !models.includes(current)) {
          // Straight after the missing one, ahead of the backups: on 2026-12-26 it stood behind a backup that hung,
          // so every answer cost 3 extra minutes.
          models.splice(i + 1, 0, current);
          this.onRetiredModel(model, current, lastErr);
        }
        if (isModelGone(lastErr) && !req.only) this.rest(model, true);
        if (i === models.length - 1 || !shouldTryNextModel(lastErr)) break;
        this.onModelFallback(model, lastErr);
      }
    }
    throw lastErr!;
  }

  /**
   * Models to leave alone for a while, and until when. Without this every call ran into the same trouble again:
   * on 2026-12-20 and 21 about 12 minutes each (4 tries of 3 minutes), and on 2026-12-26 about 3 minutes each,
   * because the main model answered "not found" and the first backup then hung. `gone`: the provider said "not
   * found", so the app's current default stands in for it. Kept in memory only, and tried again after the rest:
   * a model can come back.
   */
  private resting = new Map<string, { until: number; gone: boolean }>();
  /** Minutes a model rests after a timeout or a "not found". 0: never. The app sets it to Settings → Generation → pacing → cooldown. */
  restMinutes: () => number = () => 0;
  /** Called when a model starts resting. */
  onRest: (model: string, untilMs: number, why: 'hung' | 'gone') => void = () => {};

  private rest(model: string, gone = false): void {
    const mins = this.restMinutes();
    if (!(mins > 0)) return;
    const until = Date.now() + mins * 60_000;
    this.resting.set(model, { until, gone });
    this.onRest(model, until, gone ? 'gone' : 'hung');
  }

  private restOf(model: string): { until: number; gone: boolean } | null {
    const r = this.resting.get(model);
    return r && r.until > Date.now() ? r : null;
  }

  /** The app's current default in place of a model the provider lately said it doesn't have, otherwise the model itself. */
  private standIn(model: string): string {
    return (this.restOf(model)?.gone && this.defaultModel?.()) || model;
  }

  /** The owner's models in order, with the stand-in for any that is missing. */
  private lineUp(): string[] {
    const own = this.models();
    return [...new Set(own.map((m) => { const s = this.standIn(m); return s !== m && own.includes(s) ? m : s; }))];
  }

  /** The models worth asking now, in order. When all of them are resting, all of them: better a slow try than none. */
  private awakeModels(): string[] {
    const all = this.lineUp();
    const awake = all.filter((m) => !this.restOf(m));
    return awake.length ? awake : all;
  }

  /** When every model here is resting: the time the first one is back. Otherwise null. */
  restingUntil(): number | null {
    const rests = this.lineUp().map((m) => this.restOf(m)?.until ?? 0);
    return rests.every((t) => t > 0) ? Math.min(...rests) : null;
  }

  /** The app's current default model for this provider, tried once when a saved model turns out to be retired. */
  defaultModel: (() => string) | null = null;

  /** Called when one model fails and the next model at this provider is tried. */
  onModelFallback: (model: string, err: ProviderError) => void = () => {};

  /** Called when the provider says a saved model no longer exists and the current default is tried instead. */
  onRetiredModel: (model: string, replacement: string, err: ProviderError) => void = () => {};

  /**
   * `hasNextModel`: a backup model is waiting, so a timeout moves on to it instead of waiting on this model again.
   * The same goes when another provider is ready (req.hasBackup): asking a model that just hung for its full time
   * limit again, up to four times over, held the backups up for 12 minutes.
   */
  private async withRetries<T>(key: string, cfg: OpenAICompatibleConfig, req: StructuredRequest<T>, hasNextModel = false): Promise<StructuredResult<T>> {
    let lastErr: ProviderError | null = null;
    let jsonMode = true;
    const thinking = this.id === 'nvidia' ? thinkingParams(cfg.model, req.thinking ?? cfg.thinking ?? 'on') : {};
    let sendThinking = Object.keys(thinking).length > 0;
    let thinkingRefused = false;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(20_000, 500 * 2 ** attempt));
      try {
        const res = await this.once(key, cfg, req, jsonMode, sendThinking ? thinking : {});
        return thinkingRefused ? { ...res, thinkingRefused } : res;
      } catch (err) {
        // The thinking switch is an extra some models may refuse. Ask again without it rather than fail the work.
        if (sendThinking && err instanceof ProviderError && err.kind === 'bad_request' && /chat_template|enable_thinking|(low|medium)_effort|extra (inputs|fields)/i.test(err.message)) {
          sendThinking = false;
          thinkingRefused = true;
          attempt--;
          continue;
        }
        // Some models served by these providers reject JSON mode outright. The schema is in the
        // prompt anyway, so turn it off and ask again (once; this does not use up a retry).
        if (jsonMode && err instanceof ProviderError && err.kind === 'bad_request' && /response_format|json_object|json mode/i.test(err.message)) {
          jsonMode = false;
          attempt--;
          continue;
        }
        lastErr = err instanceof ProviderError ? err : new ProviderError(this.id, 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
        if (lastErr.kind === 'timeout' && (hasNextModel || req.hasBackup || req.only)) break;
      }
    }
    throw lastErr!;
  }

  private async once<T>(key: string, cfg: OpenAICompatibleConfig, req: StructuredRequest<T>, jsonMode: boolean, extra: Record<string, unknown> = {}): Promise<StructuredResult<T>> {
    const jsonSchema = z.toJSONSchema(req.schema as z.ZodType, { io: 'input', unrepresentable: 'any' });
    const system = `${req.system}\n\nRespond with ONLY one JSON object (no markdown code fences, no commentary before or after) that strictly matches this JSON Schema:\n${JSON.stringify(jsonSchema)}`;
    let res: Response;
    let text: string;
    try {
      res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.model,
          messages: [{ role: 'system', content: system }, { role: 'user', content: req.prompt }],
          max_tokens: req.maxTokens,
          ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
          temperature: 0.7,
          ...extra,
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
      // Read inside the same try: the time limit can also run out after the headers arrive, and that used to be
      // filed as a server error, which asks the same stuck model again.
      text = await res.text();
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError(this.id, 'timeout', 'The request timed out.', err);
      throw new ProviderError(this.id, 'connection', 'Could not reach the API (offline, blocked network, or wrong base URL).', err);
    }
    let body: { choices?: { message?: { content?: string; reasoning_content?: string | null; reasoning?: string | null }; finish_reason?: string }[]; error?: { message?: string } | string; usage?: { prompt_tokens?: number; completion_tokens?: number }; model?: string } = {};
    try {
      body = text ? JSON.parse(text) : {};
    } catch {
      if (res.ok) throw new ProviderError(this.id, 'invalid_output', 'The API returned a non-JSON response.');
    }
    if (!res.ok) {
      const msg = (typeof body.error === 'string' ? body.error : body.error?.message)?.slice(0, 200) ?? `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new ProviderError(this.id, 'auth', `Key rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError(this.id, 'rate_limit', msg);
      if (res.status >= 500) throw new ProviderError(this.id, 'server', msg);
      throw new ProviderError(this.id, 'bad_request', msg);
    }
    const choice = body.choices?.[0];
    const content = choice?.message?.content;
    // Check the cut-off first: a reasoning model can spend the whole max_tokens budget thinking and
    // return empty content, and "no message content" alone hid that.
    if (choice?.finish_reason === 'length') throw new ProviderError(this.id, 'invalid_output', 'The response was cut off at the max_tokens limit.');
    if (!content) throw new ProviderError(this.id, 'invalid_output', 'The response had no message content.');
    let parsed: unknown;
    try {
      parsed = JSON.parse(stripCodeFence(content));
    } catch {
      throw new ProviderError(this.id, 'invalid_output', 'The model did not return valid JSON.');
    }
    const checked = req.schema.safeParse(parsed);
    if (!checked.success) {
      throw new ProviderError(this.id, 'invalid_output', `Structured output failed validation: ${checked.error.issues.slice(0, 3).map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`);
    }
    return {
      data: checked.data,
      usage: { inputTokens: body.usage?.prompt_tokens ?? null, outputTokens: body.usage?.completion_tokens ?? null, images: null },
      model: body.model || cfg.model,
      servedByFallback: false,
      ...((choice?.message?.reasoning_content || choice?.message?.reasoning) ? { thought: true } : {}),
    };
  }
}

/**
 * After one model at a provider has failed (its own retries already used up), should the next
 * model at the SAME provider, with the SAME key, be tried? `true` tries the next model; `false`
 * gives up on this provider, and the router moves on to the next provider in fallbackOrder.
 *
 * err.kind is one of: 'auth' (key rejected), 'rate_limit' (HTTP 429), 'timeout', 'connection'
 * (could not reach the host), 'server' (HTTP 5xx), 'bad_request' (other 4xx, including a retired
 * or unknown model: 404/410), 'invalid_output' (bad JSON or failed the schema), 'refusal',
 * 'unconfigured', 'budget_exceeded'.
 */
export function shouldTryNextModel(err: ProviderError): boolean {
  switch (err.kind) {
    // Problems with this one model: another model on the same key may well answer.
    case 'bad_request': // retired or unknown model (404/410), or a request this model can't take
    case 'timeout': // a big model can be slow when a smaller one answers quickly
    case 'server': // one model's servers down
    case 'refusal':
      return true;
    // Problems with the key or the connection: every model here would fail the same way.
    // rate_limit stays here to protect the key: where a free tier counts calls per key, more
    // models only spend more of it. The router cools this provider down and moves on.
    default:
      return false;
  }
}

/**
 * The provider says the model itself is gone or unknown (retired, renamed, never existed), as opposed to the
 * request being wrong. Wording differs per provider: Groq "does not exist or you do not have access to it",
 * OpenAI-style "model_not_found", NVIDIA a bare HTTP 404/410.
 */
export function isModelGone(err: ProviderError): boolean {
  return err.kind === 'bad_request' && /does not exist|model_not_found|model not found|no such model|unknown model|not a valid model|decommissioned|no longer (available|supported|served)|has been (retired|removed|deprecated)|HTTP 404|HTTP 410/i.test(err.message);
}

/** Some OpenAI-compatible models wrap JSON mode output in ```json fences despite instructions; strip it. */
function stripCodeFence(s: string): string {
  const m = s.trim().match(/^```(?:json)?\s*([\s\S]*?)\s*```$/i);
  return m ? m[1] : s;
}

/**
 * The single `TextProvider` the rest of the app uses. It tries the provider selected in settings
 * first, then the backup providers in `fallbackOrder`, skipping any without a key and moving on
 * when one is rate-limited, down, or rejects the request — so one capped free tier does not stop
 * production. Invalid structured output is not a reason to switch: structuredCall asks the same
 * provider again with the validation error, which fixes most of those.
 * The result says which provider actually answered, so provenance and cost records stay honest.
 */
/** Providers billed per call with no free tier. They are never an automatic backup unless allowed. */
export const PAID_TEXT_PROVIDERS: readonly AiTextProviderId[] = ['anthropic'];

/** Where to buy more credits, for the providers whose billing page is known. */
const BILLING_URLS: Record<string, string> = {
  huggingface: 'huggingface.co/settings/billing',
  openrouter: 'openrouter.ai/settings/credits',
  anthropic: 'platform.claude.com',
};

const TEMPORARY_KINDS: ReadonlySet<string> = new Set(['rate_limit', 'timeout', 'server', 'connection']);

/**
 * What the owner has to do about one provider's failure, in plain words, and whether it fixes itself
 * (a rest after a rate limit, an outage) or needs them (a bad key, no credits, a model that's gone).
 */
export function whatToDo(id: string, err: unknown, opts: { freeAt?: string | null; timeZone?: string } = {}): { temporary: boolean; todo: string } {
  const label = providerLabel(id);
  const keysUrl = (TEXT_PROVIDER_META as Record<string, { keysUrl: string }>)[id]?.keysUrl?.replace(/^https:\/\//, '');
  const e = err instanceof ProviderError ? err : null;
  const msg = err instanceof Error ? err.message : String(err);
  const when = opts.freeAt ? `after ${clockTime(opts.freeAt, opts.timeZone)}` : null;
  if (e?.kind === 'rate_limit') {
    if (e.dailyCap) return { temporary: true, todo: `${label} used up today's free allowance. Nothing to do: it's used again ${when ?? 'after 00:00 UTC'}.` };
    if (/today's limit/.test(msg)) return { temporary: true, todo: `${label} used up the daily cap set in Settings → Generation → pacing. Nothing to do: it's used again ${when ?? 'tomorrow'}.` };
    return { temporary: true, todo: `${label} is resting after too many calls. Nothing to do: it's tried again ${when ?? 'in a few minutes'}.` };
  }
  if (e && TEMPORARY_KINDS.has(e.kind)) return { temporary: true, todo: `${label} was down or too slow to answer. Nothing to do: it's tried again later.` };
  if (e?.kind === 'auth') {
    if (id === 'openrouter' && /sk-or-/i.test(msg)) return { temporary: false, todo: `OpenRouter: the saved key isn't an OpenRouter key. Paste one that starts with "sk-or-" (make it at openrouter.ai/keys) in Settings → AI providers and keys.` };
    return { temporary: false, todo: `${label}: the saved key was refused. Paste a new one${keysUrl ? ` (make it at ${keysUrl})` : ''} in Settings → AI providers and keys.` };
  }
  if (/credits?\b|quota|billing|payment|insufficient (balance|funds)|HTTP 402/i.test(msg)) {
    return { temporary: false, todo: `${label} is out of credits. Add some${BILLING_URLS[id] ? ` at ${BILLING_URLS[id]}` : ' on its website'}, or take ${label} out of the backup order in Settings → Generation.` };
  }
  if (e && isModelGone(e)) return { temporary: false, todo: `${label}: the model saved in Settings → Generation → ${label} doesn't exist there any more. Pick a current one from ${label}'s model list.` };
  if (e?.kind === 'budget_exceeded') return { temporary: false, todo: `${label}: the spending limit set in Settings was reached. Raise it, or wait for the next period.` };
  return { temporary: false, todo: `${label}: check its settings in Settings → Generation → ${label}.` };
}

/**
 * Every provider in the chain failed. Thrown in place of the last provider's error alone, which
 * named only the final backup (say, Hugging Face out of credits) and hid why the main provider and
 * the other backups failed.
 *
 * It ends with what the owner has to do about each one. And it is temporary whenever ANY provider failed for a
 * temporary reason (resting after a rate limit, down, too slow): the last error alone used to decide that, so
 * Hugging Face's "buy credits" made a job fail for good while NVIDIA was only resting for ten minutes. When
 * every temporary failure says when it's free again, retryAt is the earliest of those times.
 */
/** A provider's name for people: the text providers' labels, plus the providers that only make pictures. */
function providerLabel(id: string): string {
  if (id === 'anthropic') return 'Anthropic';
  if (id === 'cloudflare') return 'Cloudflare';
  if (id === 'pollinations') return 'Pollinations';
  return (TEXT_PROVIDER_META as Record<string, { label: string }>)[id]?.label ?? id;
}

export function allProvidersFailed(failures: { id: string; err: unknown }[], lastErr: unknown, opts: { freeAt?: (id: string) => string | null; timeZone?: string } = {}): ProviderError {
  const label = providerLabel;
  const reason = (id: string, err: unknown) => {
    const msg = err instanceof Error ? err.message : String(err);
    const own = msg.startsWith(`${id}: `) ? msg.slice(id.length + 2) : msg;
    return own.length > 160 ? `${own.slice(0, 157)}...` : own;
  };
  const lines = failures.map((f) => `${label(f.id)}: ${reason(f.id, f.err)}`);
  const ownRetryAt = (err: unknown) => (err instanceof ProviderError ? err.retryAt ?? null : null);
  const advice = failures.map((f) => ({ ...f, freeAt: opts.freeAt?.(f.id) ?? ownRetryAt(f.err) })).map((f) => ({ ...f, ...whatToDo(f.id, f.err, { freeAt: f.freeAt, timeZone: opts.timeZone }) }));
  const temporary = advice.filter((a) => a.temporary);
  const last = lastErr instanceof ProviderError ? lastErr : null;
  const tempKind = temporary.find((a) => a.err instanceof ProviderError && a.err.kind === 'rate_limit') ? 'rate_limit' : (temporary[0]?.err as ProviderError | undefined)?.kind;
  const kind = tempKind ?? last?.kind ?? 'server';
  const times = temporary.map((a) => a.freeAt);
  const retryAt = temporary.length && times.every((t): t is string => !!t) ? times.sort()[0]! : undefined;
  const fixes = advice.filter((a) => !a.temporary);
  const ending = temporary.length
    ? ` It tries again by itself${retryAt ? ` after ${clockTime(retryAt, opts.timeZone)}` : ''}${fixes.length ? ', but fixing the others gives it backups' : ''}.`
    : ' Nothing that needs AI works until at least one of these is fixed.';
  const todo = ` What to do: ${advice.map((a) => a.todo).join(' ')}${ending}`;
  const out = new ProviderError('AI', kind, `None of the ${failures.length} providers could answer. ${lines.join(' | ')}.${todo}`, lastErr);
  if (retryAt) out.retryAt = retryAt;
  return out;
}

export class RoutedTextProvider implements TextProvider {
  private providers: Partial<Record<AiTextProviderId, TextProvider>>;
  private activeId: () => AiTextProviderId;
  private fallbackOrder: () => readonly AiTextProviderId[];
  private onFallback: (from: string, err: unknown) => void;
  private allowPaidFallback: () => boolean;
  readonly pacer: Pacer | null;

  constructor(
    providers: Partial<Record<AiTextProviderId, TextProvider>>,
    activeId: () => AiTextProviderId,
    fallbackOrder: () => readonly AiTextProviderId[] = () => [],
    onFallback: (from: string, err: unknown) => void = () => {},
    allowPaidFallback: () => boolean = () => false,
    pacer: Pacer | null = null,
  ) {
    this.pacer = pacer;
    this.providers = providers;
    this.activeId = activeId;
    this.fallbackOrder = fallbackOrder;
    this.onFallback = onFallback;
    this.allowPaidFallback = allowPaidFallback;
  }

  /** Models of every configured provider a call could land on, for worst-case cost checks. */
  async candidateModels(): Promise<string[]> {
    const out: string[] = [];
    for (const p of this.chain()) if (await p.isConfigured()) out.push(...(p.candidateModels ? await p.candidateModels() : [p.model()]));
    return out;
  }

  get id(): string {
    return this.active().id;
  }

  model(): string {
    return this.active().model();
  }

  async isConfigured(): Promise<boolean> {
    for (const p of this.chain()) if (await p.isConfigured()) return true;
    return false;
  }

  async generateStructured<T>(req: StructuredRequest<T>): Promise<StructuredResult<T>> {
    let lastErr: unknown = null;
    let tried = 0;
    const failures: { id: string; err: unknown }[] = [];
    const q = req.quick;
    if (req.only) {
      const p = this.providers[req.only.provider];
      if (!p || !(await p.isConfigured())) throw new ProviderError(req.only.provider, 'unconfigured', `No ${providerLabel(req.only.provider)} API key is configured (Settings → AI).`);
      const held = this.pacer?.blocked(p.id);
      if (held) throw this.skipped(p.id, held);
      await this.pacer?.wait(p.id);
      try {
        return { ...(await p.generateStructured(req)), provider: p.id };
      } catch (err) {
        if (err instanceof ProviderError && err.kind === 'rate_limit') this.pacer?.rateLimited(p.id);
        throw err;
      }
    }
    const ready: TextProvider[] = [];
    for (const p of this.chain(q?.first)) if (await p.isConfigured()) ready.push(p);
    // A provider whose models all hung lately goes to the back of the line while a free one is ready, and is
    // still asked if those fail. A paid provider is never a reason to hurry past a free one.
    const free = (p: TextProvider) => !(PAID_TEXT_PROVIDERS as readonly string[]).includes(p.id) && !this.pacer?.blocked(p.id);
    const resting = q ? [] : ready.filter((p) => p.restingUntil?.());
    const awake = ready.filter((p) => !resting.includes(p));
    const line = resting.length && awake.some(free) ? [...awake.filter((p) => free(p)), ...resting, ...awake.filter((p) => !free(p))] : ready;
    for (const [i, p] of line.entries()) {
      tried++;
      if (q && q.deadline - Date.now() < 1000) {
        // Out of time: stop here rather than start another provider the owner would have to wait on.
        lastErr = new ProviderError(p.id, 'timeout', 'skipped: the quick-check time limit ran out.');
        failures.push({ id: p.id, err: lastErr });
        break;
      }
      const held = this.pacer?.blocked(p.id);
      if (held) {
        lastErr = this.skipped(p.id, held);
        failures.push({ id: p.id, err: lastErr });
        this.onFallback(p.id, lastErr);
        continue;
      }
      try {
        await this.pacer?.wait(p.id);
        const hasBackup = !q && line.slice(i + 1).some((n) => free(n) && !n.restingUntil?.());
        const res = await p.generateStructured(hasBackup ? { ...req, hasBackup } : req);
        const intended = (q?.first && this.providers[q.first]) || this.active();
        return { ...res, provider: res.provider ?? p.id, servedByFallback: res.servedByFallback || p !== intended };
      } catch (err) {
        if (err instanceof ProviderError && err.kind === 'invalid_output') throw err;
        if (err instanceof ProviderError && err.kind === 'rate_limit') {
          this.pacer?.rateLimited(p.id);
          err.retryAt ??= this.pacer?.freeAt(p.id) ?? undefined;
        }
        lastErr = err;
        failures.push({ id: p.id, err });
        this.onFallback(p.id, err);
      }
    }
    if (failures.length > 1) throw allProvidersFailed(failures, lastErr, { freeAt: (id) => this.pacer?.freeAt(id) ?? null, timeZone: this.pacer?.timeZone() });
    if (lastErr) throw lastErr;
    throw new ProviderError(this.activeId(), 'unconfigured', tried ? 'No text provider answered.' : 'No AI text provider has an API key (Settings → AI).');
  }

  /** A provider skipped because the pacer is holding it back; says when it's free again. */
  private skipped(id: string, why: string): ProviderError {
    const err = new ProviderError(id, 'rate_limit', `skipped: ${why}`);
    const at = this.pacer?.freeAt(id);
    if (at) err.retryAt = at;
    return err;
  }

  /** Per configured provider in the chain: today's usage against its daily ceiling. Null when pacing is off. */
  async headroom(): Promise<{ id: string; limit: number; used: number; coolingUntil: string | null }[] | null> {
    if (!this.pacer) return null;
    const out: { id: string; limit: number; used: number; coolingUntil: string | null }[] = [];
    for (const p of this.chain()) if (await p.isConfigured()) out.push({ id: p.id, ...this.pacer.usage(p.id) });
    return out;
  }

  /** Does this one provider have a key? (Quick checks can pick a provider that isn't in the chain.) */
  async isProviderConfigured(id: AiTextProviderId): Promise<boolean> {
    return (await this.providers[id]?.isConfigured()) ?? false;
  }

  /**
   * The selected provider, then the backups, each once. `first` (quick checks) goes ahead of them all, paid or
   * not, because the owner picked it for checks; the backups after it still follow the paid-fallback switch.
   */
  chain(first?: AiTextProviderId): TextProvider[] {
    const active = this.activeId();
    const paidOk = this.allowPaidFallback();
    const ids = [...(first ? [first] : []), active, ...this.fallbackOrder().filter((id) => paidOk || !PAID_TEXT_PROVIDERS.includes(id))];
    const out: TextProvider[] = [];
    for (const id of ids) {
      const p = this.providers[id];
      if (p && !out.includes(p)) out.push(p);
    }
    if (!out.length) out.push(this.active());
    return out;
  }

  private active(): TextProvider {
    return this.providers[this.activeId()] ?? this.providers.anthropic!;
  }
}

export function imageSize(buf: Buffer): { width: number; height: number } | null {
  if (!buf || buf.length < 24) return null;
  // PNG: signature 0x89504e47 0x0d0a1a0a
  if (buf.readUInt32BE(0) === 0x89504e47 && buf.toString('ascii', 12, 16) === 'IHDR') {
    return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
  }
  // JPEG: 0xff 0xd8
  if (buf[0] === 0xff && buf[1] === 0xd8) {
    let offset = 2;
    while (offset < buf.length - 8) {
      if (buf[offset] !== 0xff) { offset++; continue; }
      const marker = buf[offset + 1];
      if (marker === 0xc0 || marker === 0xc1 || marker === 0xc2) {
        return {
          height: buf.readUInt16BE(offset + 5),
          width: buf.readUInt16BE(offset + 7),
        };
      }
      if (marker === 0xd9 || marker === 0xda) break;
      const len = buf.readUInt16BE(offset + 2);
      if (len <= 0) break;
      offset += 2 + len;
    }
  }
  // WebP: RIFF ... WEBP
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') {
    const chunkHeader = buf.toString('ascii', 12, 16);
    if (chunkHeader === 'VP8 ') {
      return { width: buf.readUInt16LE(26) & 0x3fff, height: buf.readUInt16LE(28) & 0x3fff };
    }
    if (chunkHeader === 'VP8L') {
      const b0 = buf[21], b1 = buf[22], b2 = buf[23], b3 = buf[24];
      return { width: 1 + (((b1 & 0x3f) << 8) | b0), height: 1 + (((b3 & 0x0f) << 10) | (b2 << 2) | ((b1 & 0xc0) >> 6)) };
    }
  }
  return null;
}
export const pngSize = imageSize;

const SIZES = { portrait: '1024x1536', square: '1024x1024', landscape: '1536x1024' } as const;

export class OpenAIImageProvider implements ImageProvider {
  readonly id = 'openai';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['openai'];
  private sleep: (ms: number) => Promise<void>;

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['openai'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().imageModel;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('openai', 'unconfigured', 'No OpenAI API key is configured (Settings → AI).');
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(30_000, 1000 * 2 ** attempt));
      try {
        return await this.once(key, cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('openai', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(key: string, cfg: Settings['generation']['openai'], req: { prompt: string; size: keyof typeof SIZES }): Promise<ImageResult> {
    let res: Response;
    try {
      res = await fetch(`${cfg.baseUrl.replace(/\/$/, '')}/images/generations`, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.imageModel, prompt: req.prompt, size: SIZES[req.size], quality: cfg.quality, n: 1 }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('openai', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('openai', 'connection', 'Could not reach the image API.', err);
    }
    const text = await res.text();
    let body: { data?: { b64_json?: string }[]; error?: { message?: string; code?: string }; usage?: { input_tokens?: number; output_tokens?: number } } = {};
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ProviderError('openai', 'invalid_output', 'The image API returned a non-JSON response.');
    }
    if (!res.ok) {
      const msg = body.error?.message?.slice(0, 200) ?? `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new ProviderError('openai', 'auth', `Key rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError('openai', 'rate_limit', msg);
      if (res.status >= 500) throw new ProviderError('openai', 'server', msg);
      if (body.error?.code === 'content_policy_violation' || /safety|policy/i.test(msg)) throw new ProviderError('openai', 'refusal', msg);
      throw new ProviderError('openai', 'bad_request', msg);
    }
    const b64 = body.data?.[0]?.b64_json;
    if (!b64) throw new ProviderError('openai', 'invalid_output', 'The image API response contained no image data.');
    const png = Buffer.from(b64, 'base64');
    const dims = pngSize(png);
    if (!dims) throw new ProviderError('openai', 'invalid_output', 'The returned image is not a valid PNG.');
    return { png, widthPx: dims.width, heightPx: dims.height, usage: { inputTokens: body.usage?.input_tokens ?? null, outputTokens: body.usage?.output_tokens ?? null, images: 1 }, model: cfg.imageModel, sent: { size: SIZES[req.size], quality: cfg.quality } };
  }
}

export function estimateTextCostUsd(model: string, inputTokens: number | null, outputTokens: number | null, prices: Settings['generation']['textPrices']): { usd: number | null; basis: 'estimate_from_price_table' | 'unknown' } {
  const p = prices[model];
  if (!p || inputTokens === null || outputTokens === null) return { usd: null, basis: 'unknown' };
  return { usd: (inputTokens * p.inputPerMTok + outputTokens * p.outputPerMTok) / 1_000_000, basis: 'estimate_from_price_table' };
}

export function estimateImageCostUsd(model: string, images: number, prices: Settings['generation']['imagePricePerImageUsd']): { usd: number | null; basis: 'estimate_from_price_table' | 'unknown' } {
  const p = prices[model];
  return p === undefined ? { usd: null, basis: 'unknown' } : { usd: p * images, basis: 'estimate_from_price_table' };
}

const REPLICATE_SIZES = { portrait: '1024x1536', square: '1024x1024', landscape: '1536x1024' } as const;

export class ReplicateImageProvider implements ImageProvider {
  readonly id = 'replicate';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['replicate'];
  private sleep: (ms: number) => Promise<void>;

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['replicate'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().model;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('replicate', 'unconfigured', 'No Replicate API key is configured (Settings → AI).');
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(key, cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('replicate', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(key: string, cfg: Settings['generation']['replicate'], req: { prompt: string; size: keyof typeof REPLICATE_SIZES }): Promise<ImageResult> {
    const modelUrl = `https://api.replicate.com/v1/models/${cfg.model}/predictions`;
    let res: Response;
    try {
      res = await fetch(modelUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: {
            prompt: req.prompt,
            aspect_ratio: req.size === 'square' ? '1:1' : req.size === 'portrait' ? '2:3' : '3:2',
            output_format: 'png',
            output_quality: 100,
            ...(cfg.extraInput ?? {}),
          },
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('replicate', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('replicate', 'connection', 'Could not reach the Replicate API.', err);
    }
    const text = await res.text();
    let body: { id?: string; status?: string; output?: string[]; error?: string; logs?: string } = {};
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ProviderError('replicate', 'invalid_output', 'The Replicate API returned a non-JSON response.');
    }
    if (!res.ok) {
      const msg = body.error?.slice(0, 200) ?? `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new ProviderError('replicate', 'auth', `Key rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError('replicate', 'rate_limit', msg);
      if (res.status >= 500) throw new ProviderError('replicate', 'server', msg);
      throw new ProviderError('replicate', 'bad_request', msg);
    }
    if (body.status !== 'succeeded') {
      throw new ProviderError('replicate', 'server', `Prediction ${body.id} status: ${body.status}. Logs: ${body.logs?.slice(0, 500)}`);
    }
    const outputUrl = body.output?.[0];
    if (!outputUrl) throw new ProviderError('replicate', 'invalid_output', 'The prediction succeeded but returned no output URL.');
    let imgRes: Response;
    try {
      imgRes = await fetch(outputUrl, { signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      throw new ProviderError('replicate', 'connection', 'Could not download the generated image.', err);
    }
    const png = Buffer.from(await imgRes.arrayBuffer());
    const dims = pngSize(png);
    if (!dims) throw new ProviderError('replicate', 'invalid_output', 'The returned image is not a valid PNG.');
    return { png, widthPx: dims.width, heightPx: dims.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: cfg.model };
  }
}

const FAL_SIZES = { portrait: 'portrait_4:5', square: 'square_hd', landscape: 'landscape_16:9' } as const;

/** Fal puts its reason in `detail` (a string, or a list of validation errors), not in `error.message`. */
function falErrorDetail(body: { error?: { message?: string }; detail?: unknown }): string | null {
  if (body.error?.message) return body.error.message;
  if (typeof body.detail === 'string') return body.detail;
  if (Array.isArray(body.detail)) {
    const parts = body.detail.map((d) => (d && typeof d === 'object' && 'msg' in d ? String((d as { msg: unknown }).msg) : String(d)));
    return parts.length ? parts.join('; ') : null;
  }
  return null;
}

export class FalImageProvider implements ImageProvider {
  readonly id = 'fal';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['fal'];
  private sleep: (ms: number) => Promise<void>;

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['fal'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().model;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('fal', 'unconfigured', 'No Fal.ai API key is configured (Settings → AI).');
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(key, cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('fal', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(key: string, cfg: Settings['generation']['fal'], req: { prompt: string; size: keyof typeof FAL_SIZES }): Promise<ImageResult> {
    const modelUrl = `${cfg.baseUrl.replace(/\/+$/, '')}/${cfg.model}`;
    let res: Response;
    try {
      res = await fetch(modelUrl, {
        method: 'POST',
        headers: { Authorization: `Key ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: req.prompt,
          image_size: FAL_SIZES[req.size],
          num_images: 1,
          enable_safety_checker: false,
          ...(cfg.extraInput ?? {}),
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('fal', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('fal', 'connection', 'Could not reach the Fal.ai API.', err);
    }
    const text = await res.text();
    let body: { images?: { url: string }[]; error?: { message?: string }; detail?: unknown } = {};
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ProviderError('fal', 'invalid_output', 'The Fal.ai API returned a non-JSON response.');
    }
    if (!res.ok) {
      const msg = (falErrorDetail(body) ?? `HTTP ${res.status}`).slice(0, 200);
      // Fal answers 403 both for a bad key and for an account that has run out of balance.
      // The second is not a key problem, so it is reported as out of credit and the router moves on.
      if (res.status === 403 && /balance|locked|billing/i.test(msg)) throw new ProviderError('fal', 'budget_exceeded', `Out of credit on the Fal.ai account: ${msg}`);
      if (res.status === 401 || res.status === 403) throw new ProviderError('fal', 'auth', `Key rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError('fal', 'rate_limit', msg);
      if (res.status >= 500) throw new ProviderError('fal', 'server', msg);
      throw new ProviderError('fal', 'bad_request', msg);
    }
    // Read from the text, not the parsed number: Fal's seeds can be longer than a JavaScript number holds exactly.
    const seed = /"seed"\s*:\s*(\d+)/.exec(text)?.[1];
    const imageUrl = body.images?.[0]?.url;
    if (!imageUrl) throw new ProviderError('fal', 'invalid_output', 'The Fal.ai API response contained no image URL.');
    let imgRes: Response;
    try {
      imgRes = await fetch(imageUrl, { signal: AbortSignal.timeout(30_000) });
    } catch (err) {
      throw new ProviderError('fal', 'connection', 'Could not download the generated image.', err);
    }
    const png = Buffer.from(await imgRes.arrayBuffer());
    const dims = pngSize(png);
    if (!dims) throw new ProviderError('fal', 'invalid_output', 'The returned image is not a valid PNG.');
    return { png, widthPx: dims.width, heightPx: dims.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: cfg.model, ...(seed && { seed }), sent: { image_size: FAL_SIZES[req.size], ...(cfg.extraInput ?? {}) } };
  }
}

const GEMINI_SIZES = { portrait: '1024x1536', square: '1024x1024', landscape: '1536x1024' } as const;

export class GeminiImageProvider implements ImageProvider {
  readonly id = 'gemini';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['geminiImage'];
  private sleep: (ms: number) => Promise<void>;

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['geminiImage'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().model;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('gemini', 'unconfigured', 'No Google AI Studio API key is configured (Settings → AI).');
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(key, cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('gemini', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(key: string, cfg: Settings['generation']['geminiImage'], req: { prompt: string; size: keyof typeof GEMINI_SIZES }): Promise<ImageResult> {
    const modelUrl = `https://generativelanguage.googleapis.com/v1beta/models/${cfg.model}:generateContent?key=${key}`;
    let res: Response;
    try {
      res = await fetch(modelUrl, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{ role: 'user', parts: [{ text: req.prompt }] }],
          generationConfig: {
            temperature: cfg.temperature ?? 0.7,
            maxOutputTokens: cfg.maxTokens ?? 8192,
            responseModalities: ['IMAGE'],
          },
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('gemini', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('gemini', 'connection', 'Could not reach the Google AI Studio API.', err);
    }
    const text = await res.text();
    let body: { candidates?: { content?: { parts?: { inlineData?: { data: string; mimeType: string } }[] } }[]; error?: { message?: string; code?: number } } = {};
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ProviderError('gemini', 'invalid_output', 'The Google AI Studio API returned a non-JSON response.');
    }
    if (!res.ok) {
      const msg = body.error?.message?.slice(0, 200) ?? `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new ProviderError('gemini', 'auth', `Key rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError('gemini', 'rate_limit', msg);
      if (res.status >= 500) throw new ProviderError('gemini', 'server', msg);
      throw new ProviderError('gemini', 'bad_request', msg);
    }
    const parts = body.candidates?.[0]?.content?.parts;
    const imagePart = parts?.find(p => p.inlineData?.mimeType?.startsWith('image/'));
    if (!imagePart?.inlineData?.data) throw new ProviderError('gemini', 'invalid_output', 'The Google AI Studio API response contained no image data.');
    const png = Buffer.from(imagePart.inlineData.data, 'base64');
    const dims = pngSize(png);
    if (!dims) throw new ProviderError('gemini', 'invalid_output', 'The returned image is not a valid PNG.');
    return { png, widthPx: dims.width, heightPx: dims.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: cfg.model };
  }
}

const GROK_SIZES = { portrait: '1024x1536', square: '1024x1024', landscape: '1536x1024' } as const;

export class GrokImageProvider implements ImageProvider {
  readonly id = 'grok';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['grok'];
  private sleep: (ms: number) => Promise<void>;

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['grok'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().model;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('grok', 'unconfigured', 'No xAI API key is configured (Settings → AI).');
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(key, cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('grok', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(key: string, cfg: Settings['generation']['grok'], req: { prompt: string; size: keyof typeof GROK_SIZES }): Promise<ImageResult> {
    const modelUrl = `${cfg.baseUrl.replace(/\/$/, '')}/images/generations`;
    let res: Response;
    try {
      res = await fetch(modelUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ model: cfg.model, prompt: req.prompt, size: GROK_SIZES[req.size], n: 1, response_format: 'b64_json' }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('grok', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('grok', 'connection', 'Could not reach the xAI API.', err);
    }
    const text = await res.text();
    let body: { data?: { b64_json?: string }[]; error?: { message?: string; code?: string }; usage?: { input_tokens?: number; output_tokens?: number } } = {};
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ProviderError('grok', 'invalid_output', 'The xAI API returned a non-JSON response.');
    }
    if (!res.ok) {
      const msg = body.error?.message?.slice(0, 200) ?? `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new ProviderError('grok', 'auth', `Key rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError('grok', 'rate_limit', msg);
      if (res.status >= 500) throw new ProviderError('grok', 'server', msg);
      if (body.error?.code === 'content_policy_violation' || /safety|policy/i.test(msg)) throw new ProviderError('grok', 'refusal', msg);
      throw new ProviderError('grok', 'bad_request', msg);
    }
    const b64 = body.data?.[0]?.b64_json;
    if (!b64) throw new ProviderError('grok', 'invalid_output', 'The xAI API response contained no image data.');
    const png = Buffer.from(b64, 'base64');
    const dims = pngSize(png);
    if (!dims) throw new ProviderError('grok', 'invalid_output', 'The returned image is not a valid PNG.');
    return { png, widthPx: dims.width, heightPx: dims.height, usage: { inputTokens: body.usage?.input_tokens ?? null, outputTokens: body.usage?.output_tokens ?? null, images: 1 }, model: cfg.model };
  }
}

const TOGETHER_SIZES = { portrait: { width: 768, height: 1024 }, square: { width: 1024, height: 1024 }, landscape: { width: 1024, height: 768 } } as const;

export class TogetherImageProvider implements ImageProvider {
  readonly id = 'together';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['togetherImage'];
  private sleep: (ms: number) => Promise<void>;

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['togetherImage'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().model;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('together', 'unconfigured', 'No Together AI API key is configured (Settings → AI).');
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(key, cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('together', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(key: string, cfg: Settings['generation']['togetherImage'], req: { prompt: string; size: keyof typeof TOGETHER_SIZES }): Promise<ImageResult> {
    const modelUrl = `${cfg.baseUrl.replace(/\/$/, '')}/images/generations`;
    const dims = TOGETHER_SIZES[req.size];
    let res: Response;
    try {
      res = await fetch(modelUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.model,
          prompt: req.prompt,
          width: dims.width,
          height: dims.height,
          n: 1,
          response_format: 'b64_json',
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('together', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('together', 'connection', 'Could not reach the Together AI API.', err);
    }
    const text = await res.text();
    let body: { data?: { b64_json?: string; url?: string }[]; error?: { message?: string } } = {};
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ProviderError('together', 'invalid_output', 'The Together AI API returned a non-JSON response.');
    }
    if (!res.ok) {
      const msg = body.error?.message?.slice(0, 200) ?? `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new ProviderError('together', 'auth', `Key rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError('together', 'rate_limit', msg);
      if (res.status >= 500) throw new ProviderError('together', 'server', msg);
      throw new ProviderError('together', 'bad_request', msg);
    }
    let png: Buffer | null = null;
    const b64 = body.data?.[0]?.b64_json;
    if (b64) {
      png = Buffer.from(b64, 'base64');
    } else if (body.data?.[0]?.url) {
      const imgRes = await fetch(body.data[0].url);
      png = Buffer.from(await imgRes.arrayBuffer());
    }
    if (!png) throw new ProviderError('together', 'invalid_output', 'The Together AI response contained no image data.');
    const measured = imageSize(png);
    if (!measured) throw new ProviderError('together', 'invalid_output', 'The returned image is not valid.');
    return { png, widthPx: measured.width, heightPx: measured.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: cfg.model };
  }
}

export class HuggingFaceImageProvider implements ImageProvider {
  readonly id = 'huggingface';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['huggingfaceImage'];
  private sleep: (ms: number) => Promise<void>;

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['huggingfaceImage'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().model;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('huggingface', 'unconfigured', 'No Hugging Face token is configured (Settings → AI).');
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(key, cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('huggingface', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(key: string, cfg: Settings['generation']['huggingfaceImage'], req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    // The old address (api-inference.huggingface.co) no longer resolves (checked live 2026-12-06); the same
    // service now answers at router.huggingface.co/hf-inference/models.
    const base = cfg.baseUrl.replace(/\/$/, '').replace(/^https:\/\/api-inference\.huggingface\.co\/models$/, 'https://router.huggingface.co/hf-inference/models');
    const modelUrl = `${base}/${cfg.model}`;
    let res: Response;
    try {
      res = await fetch(modelUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({ inputs: req.prompt }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('huggingface', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('huggingface', 'connection', 'Could not reach the Hugging Face API.', err);
    }
    if (!res.ok) {
      const text = await res.text();
      let msg = text.slice(0, 200);
      try { const j = JSON.parse(text); msg = j.error ?? msg; } catch {}
      if (res.status === 401 || res.status === 403) throw new ProviderError('huggingface', 'auth', `Token rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError('huggingface', 'rate_limit', msg);
      if (res.status === 402) throw new ProviderError('huggingface', 'budget_exceeded', 'Hugging Face now needs prepaid credits or a PRO plan to make pictures. Pick another image AI, or add credits on huggingface.co.');
      if (res.status === 410) throw new ProviderError('huggingface', 'bad_request', `Hugging Face no longer serves "${cfg.model}" for free. Pick another image AI.`);
      if (res.status >= 500) throw new ProviderError('huggingface', 'server', msg);
      throw new ProviderError('huggingface', 'bad_request', msg);
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new ProviderError('huggingface', 'invalid_output', 'Hugging Face returned an empty response.');
    const dims = imageSize(buf);
    if (!dims) throw new ProviderError('huggingface', 'invalid_output', 'The returned image format is not valid.');
    return { png: buf, widthPx: dims.width, heightPx: dims.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: cfg.model };
  }
}

const POLLINATIONS_SIZES = { portrait: { width: 768, height: 1024 }, square: { width: 1024, height: 1024 }, landscape: { width: 1024, height: 768 } } as const;

export class PollinationsImageProvider implements ImageProvider {
  readonly id = 'pollinations';
  private cfg: () => Settings['generation']['pollinations'];
  private sleep: (ms: number) => Promise<void>;

  constructor(cfg: () => Settings['generation']['pollinations'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return true; // 100% free, no key required
  }

  model(): string {
    return this.cfg().model;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('pollinations', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(cfg: Settings['generation']['pollinations'], req: { prompt: string; size: keyof typeof POLLINATIONS_SIZES }): Promise<ImageResult> {
    const dims = POLLINATIONS_SIZES[req.size];
    const seed = Math.floor(Math.random() * 1_000_000_000);
    const url = `${cfg.baseUrl.replace(/\/$/, '')}/prompt/${encodeURIComponent(req.prompt)}?model=${encodeURIComponent(cfg.model)}&width=${dims.width}&height=${dims.height}&nologo=true&seed=${seed}`;
    let res: Response;
    try {
      res = await fetch(url, { signal: AbortSignal.timeout(cfg.timeoutMs) });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('pollinations', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('pollinations', 'connection', 'Could not reach Pollinations.ai.', err);
    }
    if (!res.ok) {
      const text = await res.text();
      if (res.status === 429) throw new ProviderError('pollinations', 'rate_limit', text.slice(0, 200));
      // Seen live 2026-12-06: HTTP 402 FREE_LIMIT, "1 image every 45 seconds per IP" without a key.
      if (res.status === 402) throw new ProviderError('pollinations', 'rate_limit', /FREE_LIMIT/.test(text) ? 'Pollinations allows one free picture every 45 seconds from this computer. Try again in a minute.' : text.slice(0, 200));
      if (res.status >= 500) throw new ProviderError('pollinations', 'server', text.slice(0, 200));
      throw new ProviderError('pollinations', 'bad_request', text.slice(0, 200));
    }
    const buf = Buffer.from(await res.arrayBuffer());
    if (!buf.length) throw new ProviderError('pollinations', 'invalid_output', 'Pollinations returned an empty response.');
    const measured = imageSize(buf);
    if (!measured) throw new ProviderError('pollinations', 'invalid_output', 'The returned image format is not valid.');
    return { png: buf, widthPx: measured.width, heightPx: measured.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: cfg.model, seed, sent: { ...dims } };
  }
}

/** Cloudflare's FLUX.1 [schnell]. Apache 2.0, so its pictures may be sold. Never FLUX.1 [dev] (non-commercial). */
export const CLOUDFLARE_IMAGE_MODEL = '@cf/black-forest-labs/flux-1-schnell';
/** Cloudflare's input schema caps the prompt at 2048 characters (read 2026-12-11). */
const CLOUDFLARE_MAX_PROMPT = 2048;

/** The next 00:00 UTC after `now`, when Cloudflare's free daily Neurons come back. */
export function nextUtcMidnight(now = Date.now()): string {
  const d = new Date(now);
  return new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() + 1)).toISOString();
}

/**
 * Cloudflare Workers AI (owner, 2026-12-11: a free picture maker whose output can be sold).
 * POST {baseUrl}/accounts/{accountId}/ai/run/@cf/black-forest-labs/flux-1-schnell with { prompt, steps };
 * the reply is { result: { image: base64 JPEG }, success, errors }. The model takes no size, so every size
 * request gets the same square picture, and the page layout fits it.
 * Free plan: 10,000 Neurons a day, reset 00:00 UTC; past that Cloudflare answers HTTP 429 with error 3036.
 * That is thrown as a rate limit marked dailyCap, with retryAt at the reset, and is not retried here.
 */
export class CloudflareImageProvider implements ImageProvider {
  readonly id = 'cloudflare';
  private getToken: () => Promise<string | null>;
  private cfg: () => Settings['generation']['cloudflare'];
  private sleep: (ms: number) => Promise<void>;
  private now: () => number;

  constructor(getToken: () => Promise<string | null>, cfg: () => Settings['generation']['cloudflare'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms)), now = () => Date.now()) {
    this.getToken = getToken;
    this.cfg = cfg;
    this.sleep = sleep;
    this.now = now;
  }

  async isConfigured(): Promise<boolean> {
    return !!this.cfg().accountId && !!(await this.getToken());
  }

  model(): string {
    return CLOUDFLARE_IMAGE_MODEL;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const token = await this.getToken();
    const cfg = this.cfg();
    if (!token) throw new ProviderError('cloudflare', 'unconfigured', 'No Cloudflare API token is saved (Settings → AI providers and keys).');
    if (!cfg.accountId) throw new ProviderError('cloudflare', 'unconfigured', 'No Cloudflare account ID is saved (Settings → AI → Generation → Cloudflare).');
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(token, cfg, req.prompt);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('cloudflare', 'server', String(err), err);
        // The day's allowance won't come back in a few seconds: asking again only adds failed calls.
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output' || lastErr.dailyCap) break;
      }
    }
    throw lastErr!;
  }

  private async once(token: string, cfg: Settings['generation']['cloudflare'], prompt: string): Promise<ImageResult> {
    const url = `${cfg.baseUrl.replace(/\/$/, '')}/accounts/${encodeURIComponent(cfg.accountId)}/ai/run/${CLOUDFLARE_IMAGE_MODEL}`;
    let res: Response;
    try {
      res = await fetch(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` },
        body: JSON.stringify({ prompt: prompt.slice(0, CLOUDFLARE_MAX_PROMPT), steps: cfg.steps }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('cloudflare', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('cloudflare', 'connection', 'Could not reach Cloudflare.', err);
    }
    const text = await res.text();
    let body: { result?: { image?: string } | null; success?: boolean; errors?: { code?: number; message?: string }[] } = {};
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ProviderError('cloudflare', 'invalid_output', 'Cloudflare returned a non-JSON response.');
    }
    const errors = Array.isArray(body.errors) ? body.errors : [];
    const said = errors.map((e) => [e.code, e.message].filter((x) => x !== undefined && x !== '').join(': ')).join('; ') || text.slice(0, 200);
    if (errors.some((e) => e.code === 3036) || /daily free allocation/i.test(said)) {
      const err = new ProviderError('cloudflare', 'rate_limit', `used up today's free allowance of 10,000 Neurons. It comes back at 00:00 UTC. (Cloudflare said: ${said.slice(0, 160)})`);
      err.retryAt = nextUtcMidnight(this.now());
      err.dailyCap = true;
      throw err;
    }
    if (!res.ok || body.success === false) {
      if (res.status === 401 || res.status === 403) throw new ProviderError('cloudflare', 'auth', `Cloudflare refused the token or account ID. Check that the token has the "Workers AI" permission and the account ID matches. (${said.slice(0, 160)})`);
      if (res.status === 429) throw new ProviderError('cloudflare', 'rate_limit', said);
      if (res.status >= 500) throw new ProviderError('cloudflare', 'server', said);
      throw new ProviderError('cloudflare', 'bad_request', `HTTP ${res.status}: ${said}`);
    }
    const b64 = body.result?.image;
    if (!b64) throw new ProviderError('cloudflare', 'invalid_output', 'The Cloudflare response contained no image data.');
    const buf = Buffer.from(b64, 'base64');
    const measured = imageSize(buf);
    if (!measured) throw new ProviderError('cloudflare', 'invalid_output', 'The returned image format is not valid.');
    // Cloudflare's own count of what this picture cost. Seen live 2026-12-13: 172.80 at 4 steps, 96.00 at 2 steps.
    const neurons = Number(res.headers.get('cf-ai-neurons'));
    return { png: buf, widthPx: measured.width, heightPx: measured.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: CLOUDFLARE_IMAGE_MODEL, sent: { steps: cfg.steps }, ...(Number.isFinite(neurons) && neurons > 0 && { neurons }) };
  }
}

const OPENROUTER_IMAGE_SIZES = { portrait: '1024x1536', square: '1024x1024', landscape: '1536x1024' } as const;

export class OpenRouterImageProvider implements ImageProvider {
  readonly id = 'openrouter';
  private getKey: () => Promise<string | null>;
  private cfg: () => Settings['generation']['openrouter'];
  private sleep: (ms: number) => Promise<void>;

  constructor(getKey: () => Promise<string | null>, cfg: () => Settings['generation']['openrouter'], sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.getKey = getKey;
    this.cfg = cfg;
    this.sleep = sleep;
  }

  async isConfigured(): Promise<boolean> {
    return !!(await this.getKey());
  }

  model(): string {
    return this.cfg().imageModel ?? 'google/gemini-2.5-flash-image';
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const key = await this.getKey();
    if (!key) throw new ProviderError('openrouter', 'unconfigured', 'No OpenRouter API key is configured (Settings → AI).');
    const cfg = this.cfg();
    let lastErr: ProviderError | null = null;
    for (let attempt = 0; attempt <= cfg.maxRetries; attempt++) {
      if (attempt > 0) await this.sleep(Math.min(60_000, 2000 * 2 ** attempt));
      try {
        return await this.once(key, cfg, req);
      } catch (err) {
        lastErr = err instanceof ProviderError ? err : new ProviderError('openrouter', 'server', String(err), err);
        if (lastErr.errorClass !== 'transient' || lastErr.kind === 'invalid_output') break;
      }
    }
    throw lastErr!;
  }

  private async once(key: string, cfg: Settings['generation']['openrouter'], req: { prompt: string; size: keyof typeof OPENROUTER_IMAGE_SIZES }): Promise<ImageResult> {
    const modelUrl = `${cfg.baseUrl.replace(/\/$/, '')}/images/generations`;
    let res: Response;
    try {
      res = await fetch(modelUrl, {
        method: 'POST',
        headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: cfg.imageModel ?? 'google/gemini-2.5-flash-image',
          prompt: req.prompt,
          size: OPENROUTER_IMAGE_SIZES[req.size],
          n: 1,
          response_format: 'b64_json',
        }),
        signal: AbortSignal.timeout(cfg.timeoutMs),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('openrouter', 'timeout', 'The image request timed out.', err);
      throw new ProviderError('openrouter', 'connection', 'Could not reach the OpenRouter API.', err);
    }
    const text = await res.text();
    let body: { data?: { b64_json?: string }[]; error?: { message?: string } } = {};
    try {
      body = JSON.parse(text);
    } catch {
      if (res.ok) throw new ProviderError('openrouter', 'invalid_output', 'The OpenRouter API returned a non-JSON response.');
    }
    if (!res.ok) {
      const msg = body.error?.message?.slice(0, 200) ?? `HTTP ${res.status}`;
      if (res.status === 401 || res.status === 403) throw new ProviderError('openrouter', 'auth', `Key rejected: ${msg}`);
      if (res.status === 429) throw new ProviderError('openrouter', 'rate_limit', msg);
      if (res.status >= 500) throw new ProviderError('openrouter', 'server', msg);
      throw new ProviderError('openrouter', 'bad_request', msg);
    }
    const b64 = body.data?.[0]?.b64_json;
    if (!b64) throw new ProviderError('openrouter', 'invalid_output', 'The OpenRouter API response contained no image data.');
    const png = Buffer.from(b64, 'base64');
    const dims = pngSize(png);
    if (!dims) throw new ProviderError('openrouter', 'invalid_output', 'The returned image is not a valid PNG.');
    return { png, widthPx: dims.width, heightPx: dims.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: cfg.imageModel ?? 'google/gemini-2.5-flash-image' };
  }
}

const LOCAL_IMAGE_SIZES = { portrait: { width: 768, height: 1024 }, square: { width: 1024, height: 1024 }, landscape: { width: 1024, height: 768 } } as const;

export class LocalImageProvider implements ImageProvider {
  readonly id = 'local';
  private baseUrl: string;

  constructor(baseUrl = 'http://127.0.0.1:7861') {
    this.baseUrl = baseUrl.replace(/\/$/, '');
  }

  async isConfigured(): Promise<boolean> {
    try {
      const res = await fetch(`${this.baseUrl}/health`, { signal: AbortSignal.timeout(3000) });
      if (!res.ok) return false;
      const body = await res.json();
      return !!body.model_loaded;
    } catch {
      return false;
    }
  }

  model(): string {
    return 'sdxl-base-local';
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const dims = LOCAL_IMAGE_SIZES[req.size];
    let res: Response;
    try {
      res = await fetch(`${this.baseUrl}/generate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt: req.prompt,
          width: dims.width,
          height: dims.height,
          steps: 30,
          guidance_scale: 7.5,
        }),
        signal: AbortSignal.timeout(300000),
      });
    } catch (err) {
      const name = (err as Error)?.name;
      if (name === 'TimeoutError' || name === 'AbortError') throw new ProviderError('local', 'timeout', 'Local image request timed out.', err);
      throw new ProviderError('local', 'connection', 'Could not reach local image server at ' + this.baseUrl, err);
    }
    if (!res.ok) {
      const text = await res.text();
      throw new ProviderError('local', 'bad_request', `Local server returned HTTP ${res.status}: ${text.slice(0, 200)}`);
    }
    const body = await res.json();
    if (!body.image_url) throw new ProviderError('local', 'invalid_output', 'Local server returned no image URL.');
    const dataUrl = body.image_url;
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) throw new ProviderError('local', 'invalid_output', 'Local server returned malformed image URL.');
    const b64 = dataUrl.slice(commaIdx + 1);
    const png = Buffer.from(b64, 'base64');
    const measured = imageSize(png);
    if (!measured) throw new ProviderError('local', 'invalid_output', 'The returned image is not valid.');
    return { png, widthPx: measured.width, heightPx: measured.height, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: body.model ?? 'sdxl-base-local', ...(body.seed !== undefined && body.seed !== null && { seed: body.seed }), sent: { ...dims, steps: 30, guidance_scale: 7.5 } };
  }
}

export const IMAGE_PROVIDER_IDS = [
  'openai', 'cloudflare', 'gemini', 'together', 'huggingface', 'pollinations', 'replicate', 'fal', 'grok', 'openrouter', 'local'
] as const;
export type AiImageProviderId = (typeof IMAGE_PROVIDER_IDS)[number];

export const PAID_IMAGE_PROVIDERS: readonly AiImageProviderId[] = ['openai', 'replicate', 'fal', 'grok'];

export class ImagePacer {
  private cooldowns = new Map<string, number>();
  private caps = new Map<string, ProviderError>();

  rateLimited(provider: string, cooldownMs = 60_000): void {
    this.cooldowns.set(provider, Date.now() + cooldownMs);
  }

  /** The provider's free daily allowance ran out: hold it until the error's retryAt (the reset), not one minute. */
  capped(provider: string, err: ProviderError): void {
    const until = err.retryAt ? new Date(err.retryAt).getTime() : NaN;
    this.cooldowns.set(provider, Number.isFinite(until) ? until : Date.now() + 60_000);
    this.caps.set(provider, err);
  }

  /** The daily-cap error a held provider is waiting out, or null when it isn't held for its daily cap. */
  capOf(provider: string): ProviderError | null {
    const err = this.caps.get(provider);
    if (!err) return null;
    if (!this.blocked(provider)) {
      this.caps.delete(provider);
      return null;
    }
    return err;
  }

  blocked(provider: string): string | null {
    const until = this.cooldowns.get(provider);
    if (!until) return null;
    if (Date.now() >= until) {
      this.cooldowns.delete(provider);
      this.caps.delete(provider);
      return null;
    }
    const secs = Math.ceil((until - Date.now()) / 1000);
    return `rate-limited for another ${secs}s`;
  }
}

export class RoutedImageProvider implements ImageProvider {
  private providers: Partial<Record<AiImageProviderId, ImageProvider>>;
  private activeId: () => AiImageProviderId;
  private fallbackOrder: () => readonly AiImageProviderId[];
  private onFallback: (from: string, err: unknown) => void;
  private allowPaidFallback: () => boolean;
  private waitAtDailyCap: (id: string) => boolean;
  readonly pacer: ImagePacer | null;

  /**
   * waitAtDailyCap: when this provider's free daily allowance is used up, stop and wait for its reset (the error
   * carries retryAt, so the job queue waits until then) instead of moving on to the backups. Owner, 2026-12-11:
   * a backup like Pollinations stamps its name on pictures, so running out of free Cloudflare pictures for the day
   * should pause the work, while an outage at Cloudflare still moves on to the backups.
   */
  constructor(
    providers: Partial<Record<AiImageProviderId, ImageProvider>>,
    activeId: () => AiImageProviderId,
    fallbackOrder: () => readonly AiImageProviderId[] = () => [],
    onFallback: (from: string, err: unknown) => void = () => {},
    allowPaidFallback: () => boolean = () => false,
    pacer: ImagePacer | null = null,
    waitAtDailyCap: (id: string) => boolean = () => false,
  ) {
    this.waitAtDailyCap = waitAtDailyCap;
    this.pacer = pacer;
    this.providers = providers;
    this.activeId = activeId;
    this.fallbackOrder = fallbackOrder;
    this.onFallback = onFallback;
    this.allowPaidFallback = allowPaidFallback;
  }

  get id(): string {
    return this.active().id;
  }

  model(): string {
    return this.active().model();
  }

  async isConfigured(): Promise<boolean> {
    for (const p of this.chain()) if (await p.isConfigured()) return true;
    return false;
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape'; reworded?: string }): Promise<ImageResult> {
    let lastErr: unknown = null;
    let tried = 0;
    const failures: { id: string; err: unknown }[] = [];
    for (const p of this.chain()) {
      if (!(await p.isConfigured())) continue;
      tried++;
      const held = this.pacer?.blocked(p.id);
      if (held) {
        const cap = this.pacer?.capOf(p.id);
        if (cap && this.waitAtDailyCap(p.id)) throw cap;
        lastErr = new ProviderError(p.id, 'rate_limit', `skipped: ${held}`);
        if (cap?.retryAt) (lastErr as ProviderError).retryAt = cap.retryAt;
        failures.push({ id: p.id, err: lastErr });
        this.onFallback(p.id, lastErr);
        continue;
      }
      try {
        const res = await this.askTwice(p, req);
        return { ...res, provider: res.provider ?? p.id, servedByFallback: res.servedByFallback || p !== this.active() };
      } catch (err) {
        if (err instanceof ProviderError && err.dailyCap) {
          this.pacer?.capped(p.id, err);
          if (this.waitAtDailyCap(p.id)) throw err;
        } else if (err instanceof ProviderError && (err.kind === 'rate_limit' || err.kind === 'budget_exceeded')) {
          this.pacer?.rateLimited(p.id);
        }
        lastErr = err;
        failures.push({ id: p.id, err });
        this.onFallback(p.id, err);
      }
    }
    if (failures.length > 1) throw allProvidersFailed(failures, lastErr);
    if (lastErr) throw lastErr;
    throw new ProviderError(this.activeId(), 'unconfigured', tried ? 'No image provider answered.' : 'No AI image provider is configured (Settings → AI).');
  }

  /**
   * A free provider that turns one picture down, or sends back something that isn't a picture, is asked once more before
   * a backup is, in other words when it turned the first ones down. Seen live 2026-12-29: Cloudflare's filter called "a
   * symmetrical mandala made of flower petals" NSFW once, and drew it from the same words the next three times. The backup may be the one that stamps its name on pictures. Paid
   * providers aren't asked twice, since they may charge for both.
   */
  private async askTwice(p: ImageProvider, req: { prompt: string; size: 'portrait' | 'square' | 'landscape'; reworded?: string }): Promise<ImageResult> {
    const { reworded, ...first } = req;
    try {
      return await p.generateImage(first);
    } catch (err) {
      if (!(err instanceof ProviderError) || !ONE_PICTURE_KINDS.has(err.kind) || (PAID_IMAGE_PROVIDERS as readonly string[]).includes(p.id)) throw err;
      if (err.kind === 'invalid_output' || !reworded) return p.generateImage(first);
      return { ...(await p.generateImage({ ...first, prompt: reworded })), reworded: true };
    }
  }

  chain(): ImageProvider[] {
    const active = this.activeId();
    const paidOk = this.allowPaidFallback();
    const ids = [active, ...this.fallbackOrder().filter((id) => paidOk || !PAID_IMAGE_PROVIDERS.includes(id))];
    const out: ImageProvider[] = [];
    for (const id of ids) {
      const p = this.providers[id];
      if (p && !out.includes(p)) out.push(p);
    }
    if (!out.length) {
      const p = this.active();
      if (p) out.push(p);
    }
    return out;
  }

  private active(): ImageProvider {
    return this.providers[this.activeId()] ?? this.providers.pollinations ?? this.providers.openai!;
  }
}
