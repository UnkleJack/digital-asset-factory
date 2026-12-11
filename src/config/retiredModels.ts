// Model names a provider has shut down, and what to use instead.
//
// Saving any part of Settings → Generation writes every model name into the database, defaults included. So a
// default that was right on the day you pressed Save stays there after the provider retires it, and the newer
// default in the code never gets a look in. That is how Groq's llama-3.3-70b-versatile and NVIDIA's old Llama
// vision model were still in the Mac's settings on 2026-12-09, months after the code had moved on.
// retireModels() swaps them out every time settings load, so it can't happen again for anything listed here.
//
// Add a line only when the provider itself has said the model is gone and names (or serves) the replacement.
// A model that is only "deprecated" stays off this list until it actually stops answering.
import type { Settings } from './settings.ts';

type Generation = Settings['generation'];

/** Where a model name can sit: a text provider's own settings, or the picture-reading AI. */
export type ModelSlot = 'openrouter' | 'groq' | 'nvidia' | 'cerebras' | 'together' | 'gemini' | 'mistral' | 'github' | 'huggingface' | 'vision:nvidia';

export const RETIRED_MODELS: Partial<Record<ModelSlot, Record<string, { use: string; why: string }>>> = {
  groq: {
    'llama-3.3-70b-versatile': { use: 'openai/gpt-oss-120b', why: 'Groq shut it down on 2026-08-16 and names openai/gpt-oss-120b as the replacement' },
  },
  nvidia: {
    'meta/llama-3.1-70b-instruct': { use: 'nvidia/nemotron-3.5-super-vl-120b-a12b', why: 'NVIDIA retired it (HTTP 410, checked 2026-11-04)' },
  },
  'vision:nvidia': {
    'meta/llama-3.2-90b-vision-instruct': { use: 'nvidia/nemotron-3.5-super-vl-120b-a12b', why: 'NVIDIA retired it (HTTP 410, checked 2026-12-06)' },
  },
};

export interface ModelSwap {
  /** Where in Settings → Generation, in words, e.g. "Groq model" or "NVIDIA NIM backup models". */
  where: string;
  from: string;
  to: string;
  why: string;
}

const TEXT_SLOTS = ['openrouter', 'groq', 'nvidia', 'cerebras', 'together', 'gemini', 'mistral', 'github', 'huggingface'] as const;

/** The current name for a model, or the same name when it isn't known to be retired. */
export function currentModel(slot: ModelSlot, model: string): { model: string; swap?: { to: string; why: string } } {
  const hit = RETIRED_MODELS[slot]?.[model];
  return hit ? { model: hit.use, swap: { to: hit.use, why: hit.why } } : { model };
}

/**
 * Generation settings with every retired model name replaced, and a list of what changed (empty when nothing
 * did). Covers each text provider's model and backup models, the picture-reading model and the quick-check model.
 * Pure: the caller decides whether to save the result.
 */
export function retireModels(g: Generation): { generation: Generation; swaps: ModelSwap[] } {
  const swaps: ModelSwap[] = [];
  const out = { ...g } as Generation;
  for (const id of TEXT_SLOTS) {
    const p = g[id];
    const main = currentModel(id, p.model);
    if (main.swap) swaps.push({ where: `${id} model`, from: p.model, to: main.model, why: main.swap.why });
    const backups = p.backupModels.map((m) => {
      const b = currentModel(id, m);
      if (b.swap) swaps.push({ where: `${id} backup models`, from: m, to: b.model, why: b.swap.why });
      return b.model;
    });
    // A backup that became the same as the main model (or another backup) is dropped rather than tried twice.
    const uniqueBackups = [...new Set(backups)].filter((m) => m !== main.model);
    (out as Record<string, unknown>)[id] = { ...p, model: main.model, backupModels: uniqueBackups };
  }
  if (g.vision.provider === 'nvidia') {
    const v = currentModel('vision:nvidia', g.vision.model);
    if (v.swap) {
      swaps.push({ where: 'picture-reading model', from: g.vision.model, to: v.model, why: v.swap.why });
      out.vision = { ...g.vision, model: v.model };
    }
  }
  const qc = g.quickChecks;
  if (qc.checkModel && qc.checkProvider !== 'main' && qc.checkProvider !== 'anthropic') {
    const q = currentModel(qc.checkProvider, qc.checkModel);
    if (q.swap) {
      swaps.push({ where: 'quick checks model', from: qc.checkModel, to: q.model, why: q.swap.why });
      out.quickChecks = { ...qc, checkModel: q.model };
    }
  }
  return { generation: swaps.length ? out : g, swaps };
}
