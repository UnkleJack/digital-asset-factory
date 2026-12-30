import type { AppContext } from '../../app/context.ts';
import { conflict, permanent, validation } from '../../core/errors.ts';
import { audit } from '../../logging/logger.ts';
import { enqueue, mapJob, type JobRow } from '../../jobs/queue.ts';
import { recordRun } from '../generation/service.ts';
import { closenessOf, wordsIn, WorkflowError } from '../generation/comfy/workflow.ts';
import { getReference, importReferenceImage, referenceImageAsPng } from './service.ts';
import { sha256 } from '../../core/hash.ts';
import { APP_COMMIT } from '../../core/gitVersion.ts';

/**
 * "Build from this picture" (owner, 2026-12-30): a picture on the Imports shelf goes to ComfyUI on this computer, and
 * the new picture lands on the same shelf. The starting picture is never changed. Drawing takes minutes, so it is a job.
 */
export const WAYS = {
  reference: { name: 'New picture with the same shapes', help: 'Follows the lines of your picture and draws something new on them, from your words.' },
  cleanup: { name: 'Redraw as clean outlines', help: 'Redraws your picture as clean black outlines for coloring.' },
} as const;
export type Way = keyof typeof WAYS;
export const MAX_WORDS = 1000;

interface BuildPayload { referenceId: string; way: Way; words: string; closeness?: number }

/** What the window needs: is ComfyUI there, and what each way starts from. */
export async function buildOptions(app: AppContext) {
  const comfy = app.providers.comfy;
  const status = comfy ? await comfy.status() : { reachable: false, why: 'ComfyUI is not set up in this copy of the app.' };
  const ways = (Object.keys(WAYS) as Way[]).map((id) => {
    const w = comfy?.workflow(id);
    if (!w) return { id, ...WAYS[id], ready: false, words: '', closeness: null };
    try {
      return { id, ...WAYS[id], ready: true, words: wordsIn(w), closeness: closenessOf(w) };
    } catch (err) {
      if (!(err instanceof WorkflowError)) throw err;
      return { id, ...WAYS[id], ready: false, words: '', closeness: null };
    }
  });
  return { status, ways };
}

export async function startBuildFrom(app: AppContext, input: { referenceId: string; way: Way; words: string; closeness?: number }): Promise<{ jobId: string }> {
  const r = getReference(app, input.referenceId);
  if (r.kind !== 'image') throw validation('Only a picture can be built from.');
  if (app.settings.get('general').aiPaused) throw conflict('AI is paused (Settings → General → Master switches). Turn it back on to use this.');
  const words = input.words.trim();
  // The words also mark the result as AI-made, for the badge and the Etsy disclosure, so they can't be left empty.
  if (words.length < 3) throw validation('Say what to draw.');
  const { status, ways } = await buildOptions(app);
  if (!status.reachable) throw conflict(status.why ?? 'ComfyUI is not running.');
  if (!ways.find((w) => w.id === input.way)?.ready) throw conflict(`The ComfyUI workflow for "${WAYS[input.way].name}" has not been added to DAF yet.`);
  const payload: BuildPayload = { referenceId: r.id, way: input.way, words, ...(input.closeness !== undefined && { closeness: input.closeness }) };
  // One try: a picture can take many minutes, and the owner decides whether another go is worth it.
  const { id } = enqueue(app, 'build_from_picture', { dedupeKey: `build_from:${sha256(JSON.stringify(payload))}`, payload: { ...payload }, maxAttempts: 1 });
  audit(app.db, 'user', 'reference.build_started', 'reference', r.id, { way: input.way, jobId: id });
  return { jobId: id };
}

export async function buildFromJob(app: AppContext, job: JobRow): Promise<unknown> {
  const p = job.payload as unknown as BuildPayload;
  const comfy = app.providers.comfy;
  if (!comfy) throw permanent('comfy_missing', 'ComfyUI is not set up in this copy of the app.');
  const from = getReference(app, p.referenceId);
  const { png } = await referenceImageAsPng(app, from.id);
  const startedAt = new Date().toISOString();
  const run = { trace: { jobId: job.id }, purpose: 'build_from_picture', provider: 'local', promptHash: sha256(p.words), costUsd: 0, costBasis: 'estimate_from_price_table', startedAt };
  let made;
  try {
    made = await comfy.make(p.way, { words: p.words, picture: png, closeness: p.closeness });
  } catch (err) {
    recordRun(app, { ...run, model: null, settings: { way: p.way, closeness: p.closeness ?? null }, usage: null, status: 'failed', error: err instanceof Error ? err.message : String(err) });
    throw err;
  }
  recordRun(app, { ...run, model: made.model, settings: { way: p.way, closeness: p.closeness ?? null, seed: made.seed, dafVersion: APP_COMMIT }, usage: { inputTokens: null, outputTokens: null, images: 1 }, status: 'succeeded' });
  const out = importReferenceImage(app, {
    fileName: `${from.label}-${p.way}.png`,
    data: made.png,
    label: from.label === 'image' ? undefined : from.label,
    sourceTool: 'ComfyUI',
    prompt: p.words,
    notes: `${WAYS[p.way].name}, from ${from.rel_path?.split('/').pop() ?? from.label}. Model ${made.model}, seed ${made.seed}${p.closeness !== undefined ? `, closeness ${Math.round(p.closeness * 100)}%` : ''}.`,
    builtFrom: from.id,
    tags: tagsOf(app, from.id),
  }, 'system');
  if (out.status === 'rejected') throw permanent('build_from_rejected', `The new picture could not be saved: ${out.reason}`);
  return { referenceId: out.status === 'imported' ? out.item.id : out.existing.id };
}

const tagsOf = (app: AppContext, id: string) => app.db.all<{ tag: string }>('SELECT tag FROM reference_tags WHERE reference_id = ?', id).map((t) => t.tag);

/** Pictures being drawn now, and the ones that failed in the last day, for the Imports page. */
export function listBuilds(app: AppContext) {
  const since = new Date(Date.now() - 86_400_000).toISOString();
  return app.db.all<Record<string, unknown>>("SELECT * FROM jobs WHERE type = 'build_from_picture' AND (status IN ('queued','running') OR (status = 'failed' AND finished_at > ?)) ORDER BY created_at DESC LIMIT 20", since)
    .map(mapJob)
    .map((j) => {
      const p = j.payload as unknown as BuildPayload;
      const label = app.db.value<string>('SELECT label FROM reference_items WHERE id = ?', p.referenceId) ?? 'a deleted picture';
      return { id: j.id, status: j.status, way: WAYS[p.way]?.name ?? p.way, label, error: j.status === 'failed' ? j.last_error : null, createdAt: j.created_at };
    });
}
