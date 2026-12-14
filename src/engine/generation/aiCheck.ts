import type { App } from '../../app/bootstrap.ts';
import { newId } from '../../core/ids.ts';
import { errorMessage } from '../../core/errors.ts';
import { SettingsVisionProvider, VISION_LABELS, type VisionProviderId } from './vision.ts';
import { imageSize, type ImageProvider } from './providers.ts';
import { encodePng } from './png.ts';

/*
 * "Check the free AIs" (owner, 2026-12-05, items 30 and 31). One real call to each free image AI and to each
 * picture-reading model worth trying, judged on what comes back (a picture that isn't blank; a model that says
 * "red" for a red square), saved so Settings shows when each was last seen working.
 *
 * What the first live run found (2026-12-06, the owner's keys): Pollinations makes pictures without a key but
 * stamps its name on them and allows one every 45 seconds; Hugging Face now wants prepaid credits for pictures;
 * NVIDIA retired meta/llama-3.2-90b-vision-instruct (HTTP 410), and nvidia/nemotron-3.5-super-vl-120b-a12b
 * read the red square correctly in 1.6 s.
 */

export const FREE_IMAGE_AIS = ['cloudflare', 'gemini', 'together', 'huggingface', 'pollinations', 'openrouter'] as const;
type FreeImageAi = (typeof FREE_IMAGE_AIS)[number];

/** Picture-reading models seen working in a live check, tried alongside whatever is chosen in Settings. */
export const KNOWN_VISION_MODELS: { provider: VisionProviderId; model: string; seen: string }[] = [
  { provider: 'nvidia', model: 'nvidia/nemotron-3.5-super-vl-120b-a12b', seen: '2026-12-06' },
];

const IMAGE_PROMPT = 'A simple black outline of a cat on a white background, coloring book line art.';
const PER_CALL_MS = 120_000;

export interface AiCheckRow {
  kind: 'image' | 'vision';
  provider: string;
  model: string;
  ok: boolean;
  outcome: 'ok' | 'failed' | 'skipped';
  ms: number | null;
  detail: string;
  width?: number | null;
  height?: number | null;
  bytes?: number | null;
  checked_at: string;
}

const LABEL: Record<FreeImageAi, string> = { cloudflare: 'Cloudflare', gemini: 'Gemini', together: 'Together', huggingface: 'Hugging Face', pollinations: 'Pollinations', openrouter: 'OpenRouter' };

function imageProviderOf(app: App, id: FreeImageAi): ImageProvider | undefined {
  const p = app.providers;
  return { cloudflare: p.imageCloudflare, gemini: p.imageGemini, together: p.imageTogether, huggingface: p.imageHuggingFace, pollinations: p.imagePollinations, openrouter: p.imageOpenRouter }[id];
}

/**
 * What one Cloudflare picture of this size costs from the free 10,000 Neurons a day. The price page lists
 * "4.8 per 512x512 tile, 9.6 per step", but the step price is charged per tile too: the live replies on
 * 2026-12-13 said 172.80 Neurons for a 1024x1024 picture at 4 steps and 96.00 at 2 steps, which is
 * tiles x (4.8 + 9.6 x steps). Used only when Cloudflare's own count (the cf-ai-neurons header) is missing.
 */
export function cloudflareNeurons(width: number, height: number, steps: number): number {
  const tiles = Math.ceil(width / 512) * Math.ceil(height / 512);
  return Math.round(tiles * (4.8 + 9.6 * steps) * 10) / 10;
}

function cloudflareCostNote(width: number, height: number, steps: number, charged?: number): string {
  const n = charged ?? cloudflareNeurons(width, height, steps);
  const source = charged ? `Cloudflare charged ${n} Neurons for it` : `by the rate seen on 2026-12-13 that is about ${n} Neurons`;
  return `${source} at ${steps} steps, so about ${Math.floor(10_000 / n)} pictures a day on the free plan`;
}

function withLimit<T>(p: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const limit = new Promise<never>((_, rej) => { timer = setTimeout(() => rej(new Error(`No answer within ${Math.round(ms / 1000)} seconds.`)), ms); });
  return Promise.race([p, limit]).finally(() => clearTimeout(timer));
}

/** A red square on white: a model that really reads pictures says "red". */
export function redSquare(): Buffer {
  const size = 96, data = new Uint8Array(size * size * 4).fill(255);
  for (let y = 32; y < 64; y++) for (let x = 32; x < 64; x++) { const i = (y * size + x) * 4; data[i] = 220; data[i + 1] = 30; data[i + 2] = 30; }
  return encodePng({ width: size, height: size, data });
}

async function checkImage(app: App, id: FreeImageAi): Promise<Omit<AiCheckRow, 'checked_at'>> {
  const p = imageProviderOf(app, id);
  if (!p) return { kind: 'image', provider: id, model: '', ok: false, outcome: 'skipped', ms: null, detail: `${LABEL[id]} is not set up in this copy of the app.` };
  const model = p.model();
  if (!(await p.isConfigured())) return { kind: 'image', provider: id, model, ok: false, outcome: 'skipped', ms: null, detail: `No ${LABEL[id]} key is saved, so no call was made.` };
  const started = Date.now();
  try {
    const r = await withLimit(p.generateImage({ prompt: IMAGE_PROMPT, size: 'square' }), PER_CALL_MS);
    const ms = Date.now() - started;
    const dims = imageSize(r.png);
    if (!dims) return { kind: 'image', provider: id, model: r.model, ok: false, outcome: 'failed', ms, detail: 'What came back is not a picture.', bytes: r.png.length };
    const an = await app.renderer.analyzePng(r.png).catch(() => null);
    const blank = an ? an.lightRatio > 0.995 || an.darkRatio > 0.995 : false;
    const notes = [`${dims.width} × ${dims.height} px in ${(ms / 1000).toFixed(1)} s`];
    if (id === 'cloudflare') notes.push(cloudflareCostNote(dims.width, dims.height, app.settings.get('generation').cloudflare.steps, r.neurons));
    if (id === 'pollinations') notes.push('without a Pollinations key its pictures carry a "pollinations.ai" mark, so they are not fit to sell');
    return blank
      ? { kind: 'image', provider: id, model: r.model, ok: false, outcome: 'failed', ms, detail: 'The picture came back blank.', width: dims.width, height: dims.height, bytes: r.png.length }
      : { kind: 'image', provider: id, model: r.model, ok: true, outcome: 'ok', ms, detail: `A picture was made: ${notes.join('; ')}.`, width: dims.width, height: dims.height, bytes: r.png.length };
  } catch (err) {
    return { kind: 'image', provider: id, model, ok: false, outcome: 'failed', ms: Date.now() - started, detail: errorMessage(err) };
  }
}

async function checkVision(app: App, provider: VisionProviderId, model: string): Promise<Omit<AiCheckRow, 'checked_at'>> {
  const v = new SettingsVisionProvider(() => ({ ...app.settings.get('generation'), vision: { provider, model } }), app.secrets);
  const st = await v.status();
  if (!st.ready) return { kind: 'vision', provider, model, ok: false, outcome: 'skipped', ms: null, detail: st.why };
  const started = Date.now();
  try {
    const r = await withLimit(v.describe({ system: 'You describe pictures briefly.', prompt: 'What colour is the square in the middle of this picture? Answer in five words or fewer.', images: [redSquare()], maxTokens: 50 }), PER_CALL_MS);
    const ms = Date.now() - started;
    const said = r.text.replace(/\s+/g, ' ').slice(0, 80);
    return /red/i.test(r.text)
      ? { kind: 'vision', provider, model, ok: true, outcome: 'ok', ms, detail: `Shown a red square, it answered "${said}" in ${(ms / 1000).toFixed(1)} s.` }
      : { kind: 'vision', provider, model, ok: false, outcome: 'failed', ms, detail: `Shown a red square, it answered "${said}", so it may not be reading pictures.` };
  } catch (err) {
    return { kind: 'vision', provider, model, ok: false, outcome: 'failed', ms: Date.now() - started, detail: errorMessage(err) };
  }
}

/** The picture-reading models to try: the one chosen in Settings, then the ones seen working before. */
export function visionCandidates(app: App): { provider: VisionProviderId; model: string }[] {
  const v = app.settings.get('generation').vision;
  const out: { provider: VisionProviderId; model: string }[] = [];
  if (v.provider !== 'off' && v.model) out.push({ provider: v.provider, model: v.model });
  for (const k of KNOWN_VISION_MODELS) if (!out.some((o) => o.provider === k.provider && o.model === k.model)) out.push({ provider: k.provider, model: k.model });
  return out;
}

/** Runs every check at once (each with its own time limit) and saves the results. */
export async function checkFreeAis(app: App, only?: 'image' | 'vision'): Promise<AiCheckRow[]> {
  if (app.settings.get('general').aiPaused) throw new Error('AI is paused (Settings → General → Master switches). Turn it back on to check the AIs.');
  const jobs: Promise<Omit<AiCheckRow, 'checked_at'>>[] = [];
  if (only !== 'vision') for (const id of FREE_IMAGE_AIS) jobs.push(checkImage(app, id));
  if (only !== 'image') for (const c of visionCandidates(app)) jobs.push(checkVision(app, c.provider, c.model));
  const done = await Promise.all(jobs);
  const at = new Date().toISOString();
  const rows = done.map((r) => ({ ...r, checked_at: at }));
  for (const r of rows) {
    app.db.run('INSERT INTO ai_checks (id, kind, provider, model, ok, outcome, ms, detail, width, height, bytes, checked_at) VALUES (?,?,?,?,?,?,?,?,?,?,?,?)',
      newId('aic'), r.kind, r.provider, r.model, r.ok ? 1 : 0, r.outcome, r.ms, r.detail, r.width ?? null, r.height ?? null, r.bytes ?? null, at);
  }
  return rows;
}

/** The latest result for each AI and model, plus when each was last seen working. */
export function latestChecks(app: App): (AiCheckRow & { last_ok_at: string | null; label: string })[] {
  const rows = app.db.all<Omit<AiCheckRow, 'ok'> & { ok: number; last_ok_at: string | null }>(
    `SELECT c.kind, c.provider, c.model, c.ok, c.outcome, c.ms, c.detail, c.width, c.height, c.bytes, c.checked_at,
       (SELECT max(o.checked_at) FROM ai_checks o WHERE o.kind = c.kind AND o.provider = c.provider AND o.model = c.model AND o.ok = 1) AS last_ok_at
     FROM ai_checks c
     WHERE c.checked_at = (SELECT max(x.checked_at) FROM ai_checks x WHERE x.kind = c.kind AND x.provider = c.provider AND x.model = c.model)
     ORDER BY c.kind, c.ok DESC, c.provider, c.model`);
  return rows.map((r) => ({ ...r, ok: !!r.ok, label: r.kind === 'image' ? LABEL[r.provider as FreeImageAi] ?? r.provider : VISION_LABELS[r.provider as VisionProviderId] ?? r.provider }));
}
