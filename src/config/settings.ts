import { z } from 'zod';
import type { Db } from '../db/sqlite.ts';
import { validation } from '../core/errors.ts';
import { SUITE_NAME } from '../core/brand.ts';
import { retireModels, type ModelSwap } from './retiredModels.ts';
import { MARKETPLACES } from '../core/marketplaces.ts';

/** A web address as typed or pasted ("https://DAF.example.com/", "daf.example.com:443") down to its bare host name. */
export function normalizeHost(value: string): string {
  return value.trim().toLowerCase().replace(/^[a-z][a-z0-9+.-]*:\/\//, '').replace(/[/?#].*$/, '').replace(/:\d+$/, '').replace(/\.$/, '');
}
const HOSTNAME = /^(?=.{1,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z][a-z0-9-]{0,61}[a-z0-9]$/;

const effort = z.enum(['low', 'medium', 'high', 'xhigh', 'max']);
// More models to try at the same provider, in order, before moving on to the next provider.
// They share that provider's key, so a provider can answer from a second model when the first is retired or busy.
const backupModels = z.array(z.string().trim().min(1)).max(10).default(() => []);

export const ListingRulesSchema = z.object({
  titleMin: z.number().int().min(1).default(10),
  titleMax: z.number().int().min(10),
  descriptionMin: z.number().int().min(0).default(150),
  descriptionMax: z.number().int().min(100).default(10000),
  tagsMin: z.number().int().min(0).default(0),
  tagsMax: z.number().int().min(0),
  tagMaxLen: z.number().int().min(1),
  imagesMin: z.number().int().min(0),
  imagesMax: z.number().int().min(1),
  filesMax: z.number().int().min(1),
  fileMaxBytes: z.number().int().min(1),
  priceMinCents: z.number().int().min(0),
  unverifiedRules: z.array(z.string()).default([]),
});
export type ListingRules = z.infer<typeof ListingRulesSchema>;

const MB = 1024 * 1024;

/*
 * Hard limits set by the marketplaces themselves. A listing rule above one of these can never be met on that platform,
 * so Settings refuses to save it. Read on 2026-12-09 from:
 * - Etsy: help.etsy.com/hc/en-us/articles/115015628707 "How to Create a Listing": up to 20 photos, a title up to 140
 *   characters, up to 13 tags, up to 5 files for a digital item.
 * - Gumroad: gumroad.com/help/article/60-adding-a-cover-image: "You can add up to 8 covers to your product".
 * Platforms change these: check the pages again if a marketplace starts allowing more.
 */
export const PLATFORM_LIMITS: Record<'etsy' | 'gumroad', Partial<Record<'titleMax' | 'tagsMax' | 'imagesMax' | 'filesMax', number>>> = {
  etsy: { titleMax: 140, tagsMax: 13, imagesMax: 20, filesMax: 5 },
  gumroad: { imagesMax: 8 },
};

const RULE_WORDS: Record<string, string> = { titleMax: 'title length', tagsMax: 'number of tags', imagesMax: 'number of images', filesMax: 'number of files' };

/** Plain-language problems with marketplace rules that ask for more than the platform allows, or a minimum above the maximum. */
export function marketplaceRuleProblems(m: { etsy: { rules: ListingRules }; gumroad: { rules: ListingRules }; generic: { rules: ListingRules } }): string[] {
  const out: string[] = [];
  for (const [name, caps] of Object.entries(PLATFORM_LIMITS) as ['etsy' | 'gumroad', Partial<Record<string, number>>][]) {
    const r = m[name].rules as unknown as Record<string, number>;
    const label = name === 'etsy' ? 'Etsy' : 'Gumroad';
    for (const [k, cap] of Object.entries(caps)) {
      if (cap !== undefined && r[k] > cap) out.push(`${label} allows at most ${cap} for ${RULE_WORDS[k]}; the rule asks for up to ${r[k]}.`);
    }
  }
  for (const name of ['etsy', 'gumroad', 'generic'] as const) {
    const r = m[name].rules;
    const label = name === 'etsy' ? 'Etsy' : name === 'gumroad' ? 'Gumroad' : 'Other shop';
    for (const [lo, hi, what] of [['titleMin', 'titleMax', 'title length'], ['descriptionMin', 'descriptionMax', 'description length'], ['tagsMin', 'tagsMax', 'tags'], ['imagesMin', 'imagesMax', 'images']] as const) {
      if (r[lo] > r[hi]) out.push(`${label}: the minimum ${what} (${r[lo]}) is above the maximum (${r[hi]}).`);
    }
  }
  return out;
}

export const DEFAULT_PRICES: Record<string, number> = {
  'monthly-calendar': 499, 'weekly-planner': 599, 'daily-planner': 499, 'habit-tracker': 349,
  'todo-checklist': 299, 'cleaning-schedule': 349, 'home-inventory': 399, 'budget-planner': 599,
  'invoice-template': 499, 'guided-journal': 599, 'goal-planner': 449, 'mandala-coloring': 399,
  'maze-activity': 349, 'word-search': 349, 'illustrated-coloring': 449, bundle: 1299,
  'geometric-pattern-art': 399, 'assignment-tracker': 349, timetable: 299, 'reading-log': 349,
};

const DEFAULT_BLOCKED_TERMS = [
  'disney', 'marvel', 'pixar', 'pokemon', 'pokémon', 'harry potter', 'hogwarts', 'star wars', 'barbie',
  'hello kitty', 'sanrio', 'taylor swift', 'nfl', 'nba', 'mlb', 'nhl', 'nike', 'adidas', 'coca-cola', 'lego',
  'minecraft', 'fortnite', 'roblox', 'peppa pig', 'bluey', 'paw patrol', 'sesame street', 'super mario',
  'nintendo', 'snoopy', 'hello-kitty', 'cricut', 'stanley cup', 'sanrio', 'olympic', 'super bowl',
];

const LICENSE_PERSONAL = `PERSONAL USE LICENSE

Thank you for your purchase from {{shopName}}.

You may: print this product as many times as you like for your own personal, non-commercial use.
You may not: resell, share, redistribute, or claim this product (or any modified version of it) as your own;
sell printed copies; or use it in products for sale.

All designs are copyright {{year}} {{shopName}}. Fonts are licensed under the SIL Open Font License.`;

/*
 * DRAFT wording for the two extra license tiers (2026-11-17). The owner has not written or approved these, and a
 * license decides what a buyer is allowed to do, so QA raises a warning ("license_draft") on any product that ships
 * one of these unchanged. Edit the text in Settings → Selling → License text, and the warning goes away.
 */
export const LICENSE_CLASSROOM_DRAFT = `CLASSROOM USE LICENSE

Thank you for your purchase from {{shopName}}.

You may: print and copy this product for the students in your own classroom or tutoring group, and use it in your own lessons.
You may not: share it with other teachers or schools, post it where others can download it, resell or redistribute it,
or claim it (or any modified version of it) as your own.

All designs are copyright {{year}} {{shopName}}. Fonts are licensed under the SIL Open Font License.`;

export const LICENSE_COMMERCIAL_DRAFT = `COMMERCIAL USE LICENSE

Thank you for your purchase from {{shopName}}.

You may: use this product in your own business, including printing it and selling or giving the finished printed items to your customers.
You may not: resell, share or redistribute the original files (or any editable or modified version of them) as they are,
or claim the files as your own.

All designs are copyright {{year}} {{shopName}}. Fonts are licensed under the SIL Open Font License.`;

/**
 * The product categories that get a board box under Settings → Selling → Pinterest boards. Keep in step with the
 * categories in src/engine/producttypes/ (tests/pin-queue.test.ts checks). A category missing here uses the fallback board.
 */
export const PIN_BOARD_CATEGORIES = [
  'Calendars & Planners', 'Productivity', 'Home Organization', 'Journals & Worksheets', 'Finance & Business',
  'School & Study', 'Coloring Pages', 'Kids Activities', 'Geometric Patterns', 'Game Assets', 'Food & Cooking', 'Health & Fitness', 'Bundles',
];
/** "Calendars & Planners" → "calendars-and-planners": the settings key, which the form shows as "Calendars and planners". */
export const pinBoardKey = (category: string) => category.toLowerCase().replace(/&/g, 'and').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

export const SettingsSchema = z.object({
  general: z.object({
    shopName: z.string().min(1).max(80).default('My Printables Shop'),
    timezone: z.string().default(Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC'),
    currency: z.string().length(3).default('USD'),
    // This computer's name when several share the work (production plans can be pinned to one). Empty = the computer's own name.
    machineName: z.string().trim().max(60).default(''),
    // Master switch (owner, 2026-12-05): pause every AI call. Products still get made from the built-in content
    // library and the app's own artwork; anything that only an AI can do says AI is paused.
    aiPaused: z.boolean().default(false),
  }).prefault({}),
  // What a new product starts with (owner, 2026-12-05: "General: overall preferences and standard options").
  // Empty ids mean the product type's own default. Changeable on every product as before.
  productDefaults: z.object({
    paperSize: z.enum(['letter', 'a4', 'a5', 'half-letter', 'legal']).default('letter'),
    orientation: z.enum(['portrait', 'landscape']).default('portrait'),
    grayscale: z.boolean().default(false),
    designSystemId: z.string().max(80).default(''),
    audienceId: z.string().max(80).default(''),
    marketplaces: z.array(z.enum(MARKETPLACES)).max(MARKETPLACES.length).default(['etsy']),
    licenseTier: z.enum(['personal', 'classroom', 'commercial']).default('personal'),
  }).prefault({}),
  // How lists behave (owner, 2026-12-05).
  behavior: z.object({
    // Rows a list shows before "Load more".
    pageSize: z.union([z.literal(25), z.literal(50), z.literal(100)]).default(50),
  }).prefault({}),
  generation: z.object({
    textProvider: z.enum(['anthropic', 'openrouter', 'groq', 'nvidia', 'cerebras', 'together', 'gemini', 'mistral', 'github', 'huggingface', 'deterministic']).default('nvidia'),
    // Backup providers. Every AI call tries textProvider first, then these in order, moving on
    // when one is rate-limited, down, or has no key — so one capped free tier doesn't stop
    // production. Free-tier providers first; Anthropic last since it's pay-per-use.
    // Owner's order (2026-11-04): NVIDIA first, and Groq is a late backup, never the first one.
    fallbackOrder: z.array(z.enum(['anthropic', 'openrouter', 'groq', 'nvidia', 'cerebras', 'together', 'gemini', 'mistral', 'github', 'huggingface'])).default(['nvidia', 'gemini', 'openrouter', 'cerebras', 'mistral', 'github', 'together', 'groq', 'huggingface', 'anthropic']),
    imageProvider: z.enum(['openai', 'cloudflare', 'gemini', 'together', 'huggingface', 'pollinations', 'replicate', 'fal', 'grok', 'openrouter', 'local', 'none']).default('openai'),
    // Cloudflare first among the backups (2026-12-11): free daily allowance and pictures you may sell. It is skipped
    // until it has a token and an account ID. A saved order from before keeps what it saved; pick Cloudflare as the
    // first choice in Settings → AI → Generation to use it.
    imageFallbackOrder: z.array(z.enum(['openai', 'cloudflare', 'gemini', 'together', 'huggingface', 'pollinations', 'replicate', 'fal', 'grok', 'openrouter', 'local'])).default(['cloudflare', 'gemini', 'together', 'huggingface', 'pollinations', 'openai', 'replicate', 'fal', 'grok', 'local']),
    allowPaidFallback: z.boolean().default(false),
    // Spreads calls out to stay inside free-tier limits. dailyCallLimits: per provider, 0 or absent = no app limit.
    // Defaults sit just under what the free tiers allowed when checked (Groq ~1,000/day per model, OpenRouter free models ~50/day without credit).
    pacing: z.object({
      minSecondsBetweenCalls: z.number().min(0).max(600).default(2),
      dailyCallLimits: z.record(z.string(), z.number().int().min(0).max(1_000_000)).default({ groq: 900, openrouter: 45, gemini: 200, github: 140 }),
      cooldownMinutes: z.number().min(0).max(1440).default(15),
    }).prefault({}),
    unconfiguredPolicy: z.enum(['deterministic', 'fail']).default('deterministic'),
    invalidOutputRetries: z.number().int().min(0).max(5).default(2),
    anthropic: z.object({
      model: z.string().min(1).default('claude-opus-5-5'),
      effort: effort.default('medium'),
      // Longest answer any text AI may write. Raised from 16000 on 2026-12-05 (owner request); longer calls are never cut below this.
      maxTokens: z.number().int().min(256).max(64000).default(32000),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
      baseUrl: z.url().default('https://api.anthropic.com'),
      serverFallbacks: z.boolean().default(true),
    }).prefault({}),
    // These five all speak the same OpenAI-compatible /chat/completions API. Each has had a
    // free tier at some point; check the provider's own pricing page, since that can change.
    // The model name is just a setting — swap it for any model the provider serves.
    openrouter: z.object({
      model: z.string().min(1).default('meta-llama/llama-3.3-70b-instruct:free'),
      backupModels,
      baseUrl: z.url().default('https://openrouter.ai/api/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
      imageModel: z.string().min(1).default('google/gemini-2.5-flash-image'),
    }).prefault({}),
    groq: z.object({
      // llama-3.3-70b-versatile was shut down on 2026-08-16; Groq's deprecations page names
      // openai/gpt-oss-120b as its replacement (checked 2026-11-12).
      model: z.string().min(1).default('openai/gpt-oss-120b'),
      backupModels,
      baseUrl: z.url().default('https://api.groq.com/openai/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(120000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    nvidia: z.object({
      // The old default, meta/llama-3.1-70b-instruct, was retired (HTTP 410). IDs checked against
      // https://integrate.api.nvidia.com/v1/models on 2026-11-04.
      // Owner's choice, 2026-12-09: Nemotron 3.5 Super first, Ultra as the first backup, then MiniMax. NVIDIA lists
      // Super 3.5 only as this vision-language model (the id the picture-reading AI already uses); it takes plain
      // text too, but no text call to it has been seen live yet. Settings → Check the free AIs tries it.
      model: z.string().min(1).default('nvidia/nemotron-3.5-super-vl-120b-a12b'),
      backupModels: backupModels.unwrap().default(() => ['nvidia/nemotron-3-ultra-550b-a55b', 'minimaxai/minimax-m3.1-flash']),
      // How much a Nemotron model thinks before it answers. 'on' is NVIDIA's default and stays the app's default until
      // the owner has compared the results blind (Settings → AI → Compare thinking), as agreed 2026-12-29.
      thinking: z.enum(['on', 'low', 'off']).default('on'),
      baseUrl: z.url().default('https://integrate.api.nvidia.com/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    cerebras: z.object({
      model: z.string().min(1).default('llama-3.3-70b'),
      backupModels,
      baseUrl: z.url().default('https://api.cerebras.ai/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(120000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    together: z.object({
      model: z.string().min(1).default('meta-llama/Llama-3.3-70B-Instruct-Turbo-Free'),
      backupModels,
      baseUrl: z.url().default('https://api.together.xyz/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    // Added later; endpoints from each provider's docs, models are editable. Unverified until a real key is tested.
    gemini: z.object({
      model: z.string().min(1).default('gemini-2.5-flash'),
      backupModels,
      baseUrl: z.url().default('https://generativelanguage.googleapis.com/v1beta/openai'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    mistral: z.object({
      model: z.string().min(1).default('mistral-small-latest'),
      backupModels,
      baseUrl: z.url().default('https://api.mistral.ai/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    github: z.object({
      model: z.string().min(1).default('openai/gpt-4.1-mini'),
      backupModels,
      baseUrl: z.url().default('https://models.github.ai/inference'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    huggingface: z.object({
      model: z.string().min(1).default('meta-llama/Llama-3.3-70B-Instruct'),
      backupModels,
      baseUrl: z.url().default('https://router.huggingface.co/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    openai: z.object({
      imageModel: z.string().min(1).default('gpt-image-1'),
      baseUrl: z.url().default('https://api.openai.com/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(240000),
      maxRetries: z.number().int().min(0).max(6).default(2),
      quality: z.enum(['low', 'medium', 'high']).default('high'),
    }).prefault({}),
    replicate: z.object({
      model: z.string().min(1).default('black-forest-labs/flux-1.1-pro'),
      baseUrl: z.url().default('https://api.replicate.com/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(300000),
      maxRetries: z.number().int().min(0).max(6).default(2),
      extraInput: z.record(z.string(), z.unknown()).optional(),
    }).prefault({}),
    fal: z.object({
      model: z.string().min(1).default('flux-pro/v1.1'),
      baseUrl: z.url().default('https://fal.run/fal-ai'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
      extraInput: z.record(z.string(), z.unknown()).optional(),
    }).prefault({}),
    geminiImage: z.object({
      model: z.string().min(1).default('gemini-3-pro-image'),
      baseUrl: z.url().default('https://generativelanguage.googleapis.com/v1beta'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
      temperature: z.number().min(0).max(2).default(0.7),
      maxTokens: z.number().int().min(256).max(8192).default(8192),
    }).prefault({}),
    grok: z.object({
      model: z.string().min(1).default('grok-imagine'),
      baseUrl: z.url().default('https://api.x.ai/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    togetherImage: z.object({
      model: z.string().min(1).default('black-forest-labs/FLUX.1-schnell-Free'),
      baseUrl: z.url().default('https://api.together.xyz/v1'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    huggingfaceImage: z.object({
      model: z.string().min(1).default('black-forest-labs/FLUX.1-schnell'),
      baseUrl: z.url().default('https://router.huggingface.co/hf-inference/models'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    // Cloudflare Workers AI pictures (owner, 2026-12-11). Model is fixed to FLUX.1 [schnell] (Apache 2.0, sellable
    // output); FLUX.1 [dev] is non-commercial and must not be used. Free plan: 10,000 Neurons a day, back at 00:00 UTC.
    // The model takes only a prompt and a step count and returns a square JPEG; portrait pages fit it with white space.
    cloudflare: z.object({
      // The 32-character account ID from the Cloudflare dashboard (not secret). The API token is saved with the keys.
      accountId: z.string().trim().regex(/^([0-9a-f]{32})?$/i, 'A Cloudflare account ID is 32 letters and digits (0-9, a-f).').default(''),
      // Diffusion steps, 1 to 8. Cost is per 512x512 tile: 4.8 + 9.6 per step. A 1024x1024 picture (4 tiles) cost
      // 172.8 Neurons at 4 steps (about 57 a day free) and 96 at 2 steps, by Cloudflare's own count (2026-12-13).
      steps: z.number().int().min(1).max(8).default(4),
      // 'wait': when the day's free Neurons run out, jobs wait for 00:00 UTC instead of moving to the backups.
      atDailyCap: z.enum(['wait', 'use_backups']).default('wait'),
      baseUrl: z.url().default('https://api.cloudflare.com/client/v4'),
      timeoutMs: z.number().int().min(5000).max(600000).default(120000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    pollinations: z.object({
      model: z.string().min(1).default('flux'),
      baseUrl: z.url().default('https://image.pollinations.ai'),
      timeoutMs: z.number().int().min(5000).max(600000).default(180000),
      maxRetries: z.number().int().min(0).max(6).default(2),
    }).prefault({}),
    // ComfyUI on this computer (owner, 2026-12-30), the 'local' picture AI. No key and no cost per picture.
    comfyui: z.object({
      baseUrl: z.url({ protocol: /^https?$/ }).default('http://127.0.0.1:8188'),
      // How long to wait for one picture, ComfyUI's own waiting line included. The owner's M5 takes under 2 minutes; when
      // memory ran out it froze instead, so it is stopped well before the Mac suffers (measured 2026-12-30).
      timeoutMinutes: z.number().int().min(1).max(120).default(6),
    }).prefault({}),
    // Picture-reading AI: looks at the boxes drawn on page previews in reject and revise notes (review boxes).
    // It uses that provider's key, base address and time limit from its own settings above.
    // Owner's pick (2026-11-10): NVIDIA. Its first model, meta/llama-3.2-90b-vision-instruct, was retired by
    // NVIDIA (HTTP 410, live check 2026-12-06); nvidia/nemotron-3.5-super-vl-120b-a12b read the test picture
    // correctly the same day on the owner's free key. Settings → AI → Check the free AIs re-checks.
    vision: z.object({
      provider: z.enum(['off', 'anthropic', 'openrouter', 'groq', 'nvidia', 'cerebras', 'together', 'gemini', 'mistral', 'github', 'huggingface']).default('nvidia'),
      model: z.string().trim().max(200).default('nvidia/nemotron-3.5-super-vl-120b-a12b'),
    }).prefault({}),
    // Quick checks (owner, 2026-12-08): the small AI calls you wait on while reviewing, namely the reason check on
    // review notes and "Help me with this" on QA warnings. They get one try per provider and a hard time limit,
    // so a slow free tier can't hang them; past the limit a review note waits in the queue as when the AI is down.
    // checkProvider 'main' uses the main text AI and its backups. Any other provider is tried first, even a paid
    // one, with checkModel (empty: that provider's own model). Claude Haiku 5.5 suits this: checks are short.
    quickChecks: z.object({
      checkProvider: z.enum(['main', 'anthropic', 'openrouter', 'groq', 'nvidia', 'cerebras', 'together', 'gemini', 'mistral', 'github', 'huggingface']).default('main'),
      checkModel: z.string().trim().max(200).default(''),
      timeoutSeconds: z.number().int().min(10).max(300).default(45),
    }).prefault({}),
    textPrices: z.record(z.string(), z.object({ inputPerMTok: z.number().min(0), outputPerMTok: z.number().min(0) })).default({
      'claude-opus-5-5': { inputPerMTok: 4, outputPerMTok: 20 },
      'claude-sonnet-5-5': { inputPerMTok: 2, outputPerMTok: 10 },
      'claude-haiku-5-5': { inputPerMTok: 0.1, outputPerMTok: 0.5 },
      'meta-llama/llama-3.3-70b-instruct:free': { inputPerMTok: 0, outputPerMTok: 0 },
      'llama-3.3-70b-versatile': { inputPerMTok: 0, outputPerMTok: 0 },
      'llama-3.3-70b': { inputPerMTok: 0, outputPerMTok: 0 },
      'meta-llama/Llama-3.3-70B-Instruct-Turbo-Free': { inputPerMTok: 0, outputPerMTok: 0 },
    }),
    imagePricePerImageUsd: z.record(z.string(), z.number().min(0)).default({
      'gpt-image-1': 0.05,
      'black-forest-labs/flux-1.1-pro': 0.02,
      'flux-pro/v1.1': 0.02,
      'gemini-3-pro-image': 0.13,
      'grok-imagine': 0.02,
      'black-forest-labs/FLUX.1-schnell-Free': 0,
      'black-forest-labs/FLUX.1-schnell': 0,
      'stabilityai/stable-diffusion-xl-base-1.0': 0,
      'flux': 0,
    }),
  }).prefault({}),
  rendering: z.object({
    // Empty: find Chrome (or Edge) automatically on macOS, Windows or Linux.
    chromePath: z.string().default(''),
    concurrency: z.number().int().min(1).max(6).default(2),
    previewDpi: z.number().int().min(48).max(200).default(150),
    previewPages: z.number().int().min(1).max(20).default(4),
    pageTimeoutMs: z.number().int().min(5000).max(300000).default(90000),
  }).prefault({}),
  qa: z.object({
    nearDuplicateWarn: z.number().min(0).max(1).default(0.8),
    nearDuplicateFail: z.number().min(0).max(1).default(0.97),
    spellingEnabled: z.boolean().default(true),
    spellingAllowlist: z.array(z.string()).default([]),
    minImageDpi: z.number().int().min(72).max(600).default(200),
    lineArtMaxMidtoneRatio: z.number().min(0).max(1).default(0.15),
    marginToleranceMm: z.number().min(0).max(10).default(1),
  }).prefault({}),
  scoring: z.object({
    weights: z.object({
      demand: z.number().min(0).default(0.2),
      competition: z.number().min(0).default(0.15),
      differentiation: z.number().min(0).default(0.15),
      commercial: z.number().min(0).default(0.15),
      productionCost: z.number().min(0).default(0.1),
      bundlePotential: z.number().min(0).default(0.05),
      seasonality: z.number().min(0).default(0.1),
      risk: z.number().min(0).default(0.1),
    }).prefault({}),
    minScore: z.number().min(0).max(100).default(60),
    minConfidence: z.number().min(0).max(1).default(0.35),
  }).prefault({}),
  compliance: z.object({
    blockedTerms: z.array(z.string()).default(DEFAULT_BLOCKED_TERMS),
  }).prefault({}),
  scheduler: z.object({
    enabled: z.boolean().default(true),
    tickSeconds: z.number().int().min(5).max(3600).default(30),
    catchUpWindowHours: z.number().int().min(0).max(24 * 14).default(36),
    jobMaxAttempts: z.number().int().min(1).max(10).default(3),
    retryBaseSeconds: z.number().int().min(1).max(3600).default(15),
    leaseSeconds: z.number().int().min(30).max(3600).default(300),
    // Once a week, while the app is open, remove test folders in verification-output/ that have not changed
    // for 7 days (browser-check copies of the app). Never touches data/. Turn off here. By hand:
    // npm run clean-verification lists what it would remove; add -- --apply to remove it.
    cleanVerificationWeekly: z.boolean().default(true),
    concurrency: z.object({
      ai: z.number().int().min(1).max(8).default(2),
      render: z.number().int().min(1).max(6).default(2),
      default: z.number().int().min(1).max(16).default(4),
    }).prefault({}),
  }).prefault({}),
  marketplaces: z.object({
    // Master Publishing lock (owner's decision, 2026-12-05). false = LOCKED: nothing is posted, exported or pulled.
    // Locked is the default for now; the owner unlocks it deliberately (Listings & posting or Settings → Selling → Marketplaces).
    publishingEnabled: z.boolean().default(false),
    etsy: z.object({
      enabled: z.boolean().default(true),
      rules: ListingRulesSchema.default({
        titleMin: 10, titleMax: 140, descriptionMin: 150, descriptionMax: 10000, tagsMin: 1, tagsMax: 13, tagMaxLen: 20,
        imagesMin: 1, imagesMax: 20, filesMax: 5, fileMaxBytes: 20 * MB, priceMinCents: 20,
        unverifiedRules: ['fileMaxBytes', 'priceMinCents'],
      }),
    }).prefault({}),
    gumroad: z.object({
      enabled: z.boolean().default(true),
      // Off by default: posting creates real, public products in your Gumroad account.
      autoPublishEnabled: z.boolean().default(false),
      // When on (and autoPublishEnabled is on), approving a batch item posts its Gumroad listing right away.
      autoPublishOnApproval: z.boolean().default(false),
      // Off: products are created as unpublished drafts you switch on yourself in Gumroad.
      publishLive: z.boolean().default(true),
      apiBaseUrl: z.url().default('https://api.gumroad.com/v2'),
      timeoutMs: z.number().int().min(5000).max(600000).default(120000),
      rules: ListingRulesSchema.default({
        titleMin: 5, titleMax: 255, descriptionMin: 150, descriptionMax: 20000, tagsMin: 0, tagsMax: 20, tagMaxLen: 40,
        imagesMin: 1, imagesMax: 8, filesMax: 20, fileMaxBytes: 250 * MB, priceMinCents: 0,
        unverifiedRules: ['titleMax', 'tagsMax', 'tagMaxLen', 'filesMax', 'fileMaxBytes', 'priceMinCents'],
      }),
    }).prefault({}),
    generic: z.object({
      enabled: z.boolean().default(true),
      rules: ListingRulesSchema.default({
        titleMin: 5, titleMax: 200, descriptionMin: 50, descriptionMax: 50000, tagsMin: 0, tagsMax: 30, tagMaxLen: 50,
        imagesMin: 0, imagesMax: 30, filesMax: 50, fileMaxBytes: 1024 * MB, priceMinCents: 0, unverifiedRules: [],
      }),
    }).prefault({}),
    // How many shop images packing makes for each product (hero, what's included, detail, then each preview page on its
    // own, then a how-it-works card and a printing card). All drawn from the product's own pages, no AI. Owner chose 8 on
    // 2026-12-09: Gumroad takes at most 8 covers, Etsy at most 20 photos (see PLATFORM_LIMITS).
    listingImageCount: z.number().int().min(3).max(20).default(8),
    defaultPriceCents: z.record(z.string(), z.number().int().min(0)).default(DEFAULT_PRICES),
    // When an Etsy listing gets an "AI DISCLOSURE" paragraph (Etsy's Creativity Standards require one for items
    // "created with the use of AI"). art_only: only when AI-made pictures are part of the product.
    // art_and_text: also when AI wrote the text printed on the pages. Other marketplaces never get one.
    aiDisclosure: z.enum(['art_only', 'art_and_text']).default('art_only'),
    // What each marketplace takes from a sale, used for the "what you keep" line on listings. The defaults were
    // read from the marketplaces' own help pages on 2026-11-17: Etsy (help.etsy.com, listing fee $0.20, transaction
    // fee 6.5%, US Etsy Payments 3% + $0.25 per order) and Gumroad (gumroad.com/pricing, 10% + $0.50 on direct sales,
    // 30% on Discover sales). Fees change: check them again before relying on the numbers. Advertising is not included.
    fees: z.object({
      etsy: z.object({
        listingFeeCents: z.number().int().min(0).default(20),
        transactionPercent: z.number().min(0).max(100).default(6.5),
        processingPercent: z.number().min(0).max(100).default(3),
        processingFixedCents: z.number().int().min(0).default(25),
      }).prefault({}),
      gumroad: z.object({
        directPercent: z.number().min(0).max(100).default(10),
        directFixedCents: z.number().int().min(0).default(50),
        discoverPercent: z.number().min(0).max(100).default(30),
      }).prefault({}),
      // For the generic web shop: tick "known" once you have typed in your own shop's fees.
      generic: z.object({
        known: z.boolean().default(false),
        percent: z.number().min(0).max(100).default(0),
        fixedCents: z.number().int().min(0).default(0),
      }).prefault({}),
    }).prefault({}),
  }).prefault({}),
  pinterest: z.object({
    // Pin queue (owner chose "A now, B later", 2026-12-08): the Factory prepares pins and you post them yourself.
    // The board each product's pins go to, by product category, typed exactly as the board is named on Pinterest.
    // Blank means "use the fallback board". Nothing here contacts Pinterest.
    boards: z.record(z.string(), z.string().trim().max(200)).default(() => Object.fromEntries(PIN_BOARD_CATEGORIES.map((c) => [pinBoardKey(c), '']))),
    // Used for a category left blank above, and for categories added later (custom product types).
    fallbackBoard: z.string().trim().max(200).default(''),
  }).prefault({}),
  licensing: z.object({
    // The license a product ships with is chosen per product: personal (this text), classroom or commercial.
    licenseText: z.string().min(20).default(LICENSE_PERSONAL),
    classroomLicenseText: z.string().min(20).default(LICENSE_CLASSROOM_DRAFT),
    commercialLicenseText: z.string().min(20).default(LICENSE_COMMERCIAL_DRAFT),
  }).prefault({}),
  lifecycle: z.object({
    // A dated product (calendar, weekly or daily planner) is listed for a new edition once the dates it covers end
    // within this many days, or have already ended.
    refreshLeadDays: z.number().int().min(0).max(365).default(90),
  }).prefault({}),
  analytics: z.object({
    minListingsPerCategory: z.number().int().min(1).default(3),
    minOrdersForSignal: z.number().int().min(1).default(5),
    retireAfterDays: z.number().int().min(7).default(90),
    retireMaxViews: z.number().int().min(0).default(25),
    qaFailureRateAlert: z.number().min(0).max(1).default(0.3),
    rejectionRateAlert: z.number().min(0).max(1).default(0.4),
    // How often recommendations are recomputed and Gumroad sales pulled in (takes effect on restart).
    refreshHours: z.number().int().min(1).max(48).default(6),
  }).prefault({}),
  research: z.object({
    digest: z.object({
      enabled: z.boolean().default(false),
      recipientEmail: z.union([z.email(), z.literal('')]).default(''),
      intervalDays: z.number().int().min(1).max(30).default(2),
      // Advanced only after a digest email is confirmed sent, so a crash or the app being off just means the next check catches up.
      lastSentAt: z.string().nullable().default(null),
      platforms: z.array(z.string().min(2).max(40)).max(15).default(['etsy', 'gumroad', 'creative market', 'teachers pay teachers', 'payhip']),
      // What you like and want more of; the idea-vetting pass scores ideas against this.
      tastePreferences: z.string().max(4000).default(''),
      candidateIdeaCount: z.number().int().min(2).max(12).default(8),
      // Web search providers, tried in order; the next one is used when one is out of credit or down.
      // Tavily and Exa have free monthly credit without a card; Brave's free credit needs a card on file.
      searchOrder: z.array(z.enum(['tavily', 'exa', 'brave'])).default(['tavily', 'exa', 'brave']),
      // Hard cap on web searches per calendar month across all providers, to stay inside the free credit.
      monthlySearchBudget: z.number().int().min(10).max(100000).default(900),
      searchesPerPlatform: z.number().int().min(1).max(10).default(3),
    }).prefault({}),
    // family: which kind of product the shop competes in ("Student planners"); the digest looks at 10 shops a time, rotating through the list.
    competitorShops: z.array(z.object({ platform: z.string().min(1).max(40), shopUrl: z.url(), label: z.string().max(80).optional(), family: z.string().trim().max(60).optional() })).max(80).default([]),
    // How many competitors to track per product family before the family counts as covered.
    competitorsPerFamily: z.number().int().min(1).max(30).default(12),
  }).prefault({}),
  packing: z.object({
    // Approved products go to the packer automatically. Nothing unapproved passes the packaging gate.
    autoFeed: z.boolean().default(true),
    // Kept so saved settings still load. Ignored: feeding always waits for approval ('qa_passed' no longer feeds).
    feedOn: z.enum(['qa_passed', 'approved']).default('approved'),
    maxOpenCarts: z.number().int().min(1).max(12).default(6),
    targetSize: z.number().int().min(2).max(20).default(8),
    minSize: z.number().int().min(2).max(20).default(4),
    // How well a product's tags must match a cart's tags (0–1) to join it; the backlog pass uses the relaxed value.
    joinThreshold: z.number().min(0).max(1).default(0.6),
    relaxedThreshold: z.number().min(0).max(1).default(0.35),
    maxCartsPerProduct: z.number().int().min(1).max(6).default(3),
    maxPacksPerProduct: z.number().int().min(1).max(20).default(4),
    maxSameTypePerCart: z.number().int().min(1).max(20).default(3),
    // A product waits this long before going into another pack with mostly the same tags.
    cooldownDays: z.number().int().min(0).max(365).default(30),
    // At a break, carts open longer than this are packed if big enough, or emptied back to the backlog.
    staleHours: z.number().int().min(1).max(24 * 30).default(72),
    // When a cart fills up, build the pack straight away (it still goes through QA and your review).
    autoBuild: z.boolean().default(true),
    // When every slot is taken and approved products still wait, pack the fullest cart that is big enough
    // (or empty the smallest when the waiting ones would make a bigger pack) instead of waiting for staleHours.
    autoUnjam: z.boolean().default(true),
    marketplaces: z.array(z.enum(MARKETPLACES)).min(1).default(['etsy', 'gumroad']),
  }).prefault({}),
  remote: z.object({
    // Hub mode: other computers on your network (or Tailscale) can open this app with the access token. Restart to apply.
    enabled: z.boolean().default(false),
    bindAddress: z.string().trim().min(2).max(60).default('0.0.0.0'),
    // Public web addresses that reach this app through a tunnel on this computer (Cloudflare Tunnel, say),
    // such as daf.promptpimps.com. The tunnel connects from this computer, so without this list its
    // requests would look local. Requests to a listed address always need the access token. See docs/PUBLIC_ACCESS.md.
    publicHosts: z.array(z.string().trim().max(300).transform(normalizeHost).pipe(z.string().regex(HOSTNAME, 'Use a web address like daf.example.com'))).max(10).default(() => []),
  }).prefault({}),
  // Appearance (owner, 2026-12-05): the back office and the arcade each have their own theme and text size.
  appearance: z.object({
    // 'system' follows the computer's light or dark setting.
    officeTheme: z.enum(['system', 'dark', 'light', 'contrast', 'paper']).default('system'),
    officeText: z.enum(['normal', 'large', 'xlarge']).default('normal'),
    // Every arcade theme is dark (spec G1).
    arcadeTheme: z.enum(['classic', 'clean', 'contrast', 'synthwave']).default('classic'),
    arcadeText: z.enum(['normal', 'large', 'xlarge']).default('normal'),
  }).prefault({}),
  backups: z.object({
    // Where the rolling backup goes (owner, 2026-12-05). Empty = data/backups/rolling on this computer. A full path to a
    // cloud-synced folder (iCloud Drive, Google Drive, Dropbox) gives an off-computer copy with no extra steps.
    folder: z.string().trim().max(1000).default(''),
  }).prefault({}),
  records: z.object({
    // Who the steps in authorship records are by, filled in for you on the Authorship tab of a product (owner, 2026-12-28).
    yourName: z.string().trim().max(200).default(''),
  }).prefault({}),
  arcade: z.object({
    // The arcade's credit meter runs on this test number until live provider headroom is wired in
    // (spec milestone 6). The arcade always labels it TEST so it is never mistaken for live data.
    // 0 locks PRESS START, which is how the zero-credit lock is tried out.
    testCredits: z.number().int().min(0).max(99).default(3),
    // The stats ticker on the arcade hub: which stats show at a glance, in order (ids from
    // src/engine/arcade/ticker.ts). The owner picks them with EDIT on the ticker. Ids that no longer
    // exist are ignored when read. Sales stats are one per source, because sources are never added together.
    tickerStats: z.array(z.string().min(1).max(80)).max(16).default(() => [
      'arcade.openTasks', 'listings.published.etsy', 'listings.published.gumroad',
      'sales.orders.marketplace_api', 'sales.orders.csv_import', 'sales.revenue_cents.marketplace_api', 'sales.revenue_cents.csv_import', 'ai.cost30',
    ]),
    // ---- Spec values. LOCKED ones have their spec value as default; TBD ones start blank (null) and
    // do nothing until the owner sets them (Constitution Art. 5.2: nothing is invented). ----
    // Low-credit warning (spec H5 option 3): warn when fewer AI calls than this are left. TBD.
    lowCreditWarning: z.number().int().min(1).max(100_000).nullable().default(null),
    // Rejection reward (spec D4, locked): every `rejectionsPerCredit` qualifying rejections earn `rejectionRewardCredits`.
    rejectionsPerCredit: z.number().int().min(1).max(100).default(5),
    rejectionRewardCredits: z.number().int().min(0).max(100).default(1),
    // Packs (spec B9/D3, locked): a pack qualifies at `qualifyingPackSize` items; every `packsPerBonus` qualifying packs earn the bonus.
    qualifyingPackSize: z.number().int().min(2).max(500).default(15),
    packsPerBonus: z.number().int().min(1).max(100).default(3),
    // The pack bonus amount is TBD in the spec: no bonus is paid until this is set.
    packBonusCredits: z.number().int().min(1).max(100).nullable().default(null),
    // XP (spec D6): every amount is TBD. A blank value records the event with no XP.
    xp: z.object({
      taskLow: z.number().int().min(0).max(100_000).nullable().default(null),
      taskMedium: z.number().int().min(0).max(100_000).nullable().default(null),
      taskHigh: z.number().int().min(0).max(100_000).nullable().default(null),
      tab: z.number().int().min(0).max(100_000).nullable().default(null),
      crossTab: z.number().int().min(0).max(100_000).nullable().default(null),
    }).prefault({}),
    // Laziness failsafe (spec D5, H10 option 2): weighted signals add to a score; stages start at these
    // scores. Every weight and threshold is TBD, so the failsafe stays off until the owner sets them.
    // The 5-second approve hold is locked at 5 seconds by the spec.
    failsafe: z.object({
      streakLength: z.number().int().min(2).max(500).nullable().default(null),
      fastReviewSeconds: z.number().min(1).max(600).nullable().default(null),
      copiedReasonSimilarity: z.number().min(0.5).max(1).nullable().default(null),
      weights: z.object({
        streak: z.number().min(0).max(100).nullable().default(null),
        fast: z.number().min(0).max(100).nullable().default(null),
        empty: z.number().min(0).max(100).nullable().default(null),
        copied: z.number().min(0).max(100).nullable().default(null),
      }).prefault({}),
      // Score where each friction stage starts: 1 shuffled order, 2 moving buttons, 3 "name one thing wrong", 4 the approve hold.
      stageThresholds: z.array(z.number().min(0).max(10_000)).max(4).default([]),
      // How much one genuinely careful review lowers the score.
      cooldownPerCarefulReview: z.number().min(0).max(100).nullable().default(null),
      approveHoldSeconds: z.number().int().min(1).max(30).default(5),
    }).prefault({}),
  }).prefault({}),
  email: z.object({
    // Gmail's SMTP relay: the Gmail address you send from goes here; its app password is the smtp_password secret.
    smtpUser: z.string().max(200).default(''),
    smtpHost: z.string().min(1).default('smtp.gmail.com'),
    smtpPort: z.number().int().min(1).max(65535).default(465),
    fromName: z.string().min(1).max(80).default(SUITE_NAME),
  }).prefault({}),
});

export type Settings = z.infer<typeof SettingsSchema>;
export type SettingsKey = keyof Settings;
export const SETTINGS_KEYS = Object.keys(SettingsSchema.shape) as SettingsKey[];

function isPlainObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function deepMerge(base: unknown, patch: unknown): unknown {
  if (!isPlainObject(base) || !isPlainObject(patch)) return patch;
  const out: Record<string, unknown> = { ...base };
  for (const [k, v] of Object.entries(patch)) out[k] = k in base ? deepMerge(base[k], v) : v;
  return out;
}

export class SettingsService {
  private db: Db;
  private cached: Settings | null = null;
  private retiredSwaps: ModelSwap[] = [];

  constructor(db: Db) {
    this.db = db;
  }

  all(): Settings {
    if (this.cached) return this.cached;
    const raw: Record<string, unknown> = {};
    for (const row of this.db.all<{ key: string; value: string }>('SELECT key, value FROM settings')) {
      try {
        raw[row.key] = JSON.parse(row.value);
      } catch {
        // A corrupted value falls back to defaults rather than blocking startup.
      }
    }
    const parsed = SettingsSchema.safeParse(raw);
    const settings = parsed.success ? parsed.data : SettingsSchema.parse({});
    // A retired model name saved in an older Settings save is swapped for its replacement, and the fix is saved
    // so Settings shows it too (retiredModels.ts). Saving needs a row to fix: defaults are current already.
    const { generation, swaps } = retireModels(settings.generation);
    if (swaps.length) {
      settings.generation = generation;
      // Only when the saved settings parsed: otherwise `settings` is all defaults and must not overwrite the saved row.
      if (parsed.success && raw.generation !== undefined) {
        try {
          this.db.run('UPDATE settings SET value = ?, updated_at = ? WHERE key = ?', JSON.stringify(generation), new Date().toISOString(), 'generation');
          this.retiredSwaps.push(...swaps);
        } catch {
          // Read-only for now (e.g. a busy database): the swap still applies in memory, and the next load saves it.
        }
      }
    }
    this.cached = settings;
    return this.cached;
  }

  /** Retired model names swapped out since the last call (each reported once), for the log. */
  takeRetiredModelSwaps(): ModelSwap[] {
    return this.retiredSwaps.splice(0);
  }

  get<K extends SettingsKey>(key: K): Settings[K] {
    return this.all()[key];
  }

  update<K extends SettingsKey>(key: K, patch: unknown): Settings[K] {
    if (!SETTINGS_KEYS.includes(key)) throw validation(`Unknown settings section: ${String(key)}`);
    const merged = deepMerge(this.get(key), patch);
    const result = SettingsSchema.shape[key].safeParse(merged);
    if (!result.success) throw validation(`Invalid ${String(key)} settings`, result.error.issues);
    if (key === 'marketplaces') {
      const problems = marketplaceRuleProblems(result.data as Settings['marketplaces']);
      if (problems.length) throw validation(`These listing rules can't be met: ${problems.join(' ')}`, problems.map((message) => ({ message })));
    }
    this.db.run(
      'INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at',
      key, JSON.stringify(result.data), new Date().toISOString(),
    );
    this.cached = null;
    return result.data as Settings[K];
  }

  reset<K extends SettingsKey>(key: K): Settings[K] {
    this.db.run('DELETE FROM settings WHERE key = ?', key);
    this.cached = null;
    return this.get(key);
  }
}
