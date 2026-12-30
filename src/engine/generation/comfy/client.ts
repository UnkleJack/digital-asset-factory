import { randomInt } from 'node:crypto';
import { sha256 } from '../../../core/hash.ts';
import { ProviderError } from '../../../core/errors.ts';
import type { Settings } from '../../../config/settings.ts';
import { imageSize, type ImageProvider, type ImageResult } from '../providers.ts';
import { fillWorkflow, slotsOf, WorkflowError, type ComfyWorkflow, type WorkflowValues } from './workflow.ts';
import { shippedWorkflow, type ComfyWorkflowId, type WorkflowSource } from './workflows.ts';

/**
 * ComfyUI, the picture maker that runs on this computer. DAF talks to the same web address ComfyUI's own page uses:
 *   POST /prompt          put a workflow in its line, and get an id back (400 with the reasons when it can't run)
 *   GET  /history/{id}    empty until that one is finished, then how it went and the files it made
 *   GET  /queue           what is running and waiting
 *   GET  /view            one of those files
 *   POST /upload/image    hand it a picture to start from
 *   GET  /object_info/X   what a node accepts, which is also the list of models it can see
 *   GET  /system_stats    version, memory and device
 * Checked against ComfyUI's server.py on 2026-12-30.
 */

/** SDXL draws best at about a million pixels. The portrait size is the closest one to a Letter page. */
const SIZES = { portrait: { width: 896, height: 1152 }, square: { width: 1024, height: 1024 }, landscape: { width: 1152, height: 896 } } as const;

const NAME = 'ComfyUI';
const QUICK_MS = 3_000;
const CALL_MS = 60_000;

export interface ComfyStatus { reachable: boolean; version?: string; device?: string; memoryGb?: number; why?: string }
export interface ComfyMissing { workflow: ComfyWorkflowId; problems: string[] }
export interface ComfyPicture { png: Buffer; widthPx: number; heightPx: number; seed: number; model: string; words: string }

interface HistoryEntry {
  status?: { status_str?: string; completed?: boolean; messages?: [string, Record<string, unknown>][] };
  outputs?: Record<string, { images?: { filename: string; subfolder?: string; type?: string }[] }>;
}

export class ComfyClient {
  private cfg: () => Settings['generation']['comfyui'];
  private source: WorkflowSource;
  private sleep: (ms: number) => Promise<void>;

  constructor(cfg: () => Settings['generation']['comfyui'], source: WorkflowSource = shippedWorkflow, sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms))) {
    this.cfg = cfg;
    this.source = source;
    this.sleep = sleep;
  }

  workflow(id: ComfyWorkflowId): ComfyWorkflow | null {
    return this.source(id);
  }

  private get address(): string {
    return this.cfg().baseUrl.replace(/\/$/, '');
  }

  private async call(path: string, init: RequestInit = {}, ms = CALL_MS): Promise<Response> {
    try {
      return await fetch(`${this.address}${path}`, { ...init, signal: AbortSignal.timeout(ms) });
    } catch (err) {
      if ((err as Error)?.name === 'TimeoutError') throw new ProviderError(NAME, 'timeout', `No answer within ${Math.round(ms / 1000)} seconds.`, err);
      throw new ProviderError(NAME, 'connection', `Nothing answers at ${this.address}. Start ComfyUI, then try again.`, err);
    }
  }

  private async json<T>(path: string): Promise<T> {
    const res = await this.call(path);
    if (!res.ok) throw new ProviderError(NAME, 'server', `HTTP ${res.status} from ${path.split('?')[0]}.`);
    return (await res.json()) as T;
  }

  /** Is it running, and on what? Never throws: "not running" is a normal answer. */
  async status(): Promise<ComfyStatus> {
    try {
      const res = await this.call('/system_stats', {}, QUICK_MS);
      if (!res.ok) return { reachable: false, why: `Something answers at ${this.address}, but it isn't ComfyUI (HTTP ${res.status}).` };
      const s = (await res.json()) as { system?: { comfyui_version?: string; ram_total?: number }; devices?: { name?: string }[] };
      if (!s.system) return { reachable: false, why: `Something answers at ${this.address}, but it isn't ComfyUI.` };
      return { reachable: true, version: s.system.comfyui_version, device: s.devices?.[0]?.name, memoryGb: s.system.ram_total ? Math.round(s.system.ram_total / 1024 ** 3) : undefined };
    } catch (err) {
      return { reachable: false, why: err instanceof ProviderError ? err.message.replace(/^ComfyUI: /, '') : `${this.address} gave an answer DAF can't read.` };
    }
  }

  /** Every node and model a workflow asks for that this ComfyUI doesn't have. Makes no picture. */
  async missing(id: ComfyWorkflowId): Promise<string[]> {
    const w = this.source(id);
    if (!w) return ['This workflow has not been added to DAF yet.'];
    const problems: string[] = [];
    const known = new Map<string, Record<string, unknown> | null>();
    for (const node of Object.values(w)) {
      const type = node.class_type;
      if (!known.has(type)) {
        const info = await this.json<Record<string, { input?: { required?: Record<string, unknown>; optional?: Record<string, unknown> } }>>(`/object_info/${encodeURIComponent(type)}`);
        known.set(type, info[type] ? { ...info[type].input?.optional, ...info[type].input?.required } : null);
        if (!info[type]) problems.push(`The "${type}" node is not installed.`);
      }
      const takes = known.get(type);
      if (!takes || type === 'LoadImage') continue;
      for (const [input, value] of Object.entries(node.inputs)) {
        const choices = choicesOf(takes[input]);
        if (typeof value === 'string' && choices && !choices.includes(value)) problems.push(`"${value}" is not there (${input} in ${type}).`);
      }
    }
    return [...new Set(problems)];
  }

  /** Hands ComfyUI a picture to start from. The same picture always gets the same name, so its folder doesn't fill with copies. */
  private async upload(png: Buffer): Promise<string> {
    const form = new FormData();
    form.set('image', new Blob([new Uint8Array(png)], { type: 'image/png' }), `daf-${sha256(png).slice(0, 16)}.png`);
    form.set('overwrite', 'true');
    const res = await this.call('/upload/image', { method: 'POST', body: form });
    if (!res.ok) throw new ProviderError(NAME, 'server', `It would not take the starting picture (HTTP ${res.status}).`);
    const r = (await res.json()) as { name: string; subfolder?: string };
    return r.subfolder ? `${r.subfolder}/${r.name}` : r.name;
  }

  /** Runs one workflow and waits for its picture. */
  async make(id: ComfyWorkflowId, v: Omit<WorkflowValues, 'seed' | 'picture'> & { seed?: number; picture?: Buffer }): Promise<ComfyPicture> {
    const w = this.source(id);
    if (!w) throw new ProviderError(NAME, 'unconfigured', 'This workflow has not been added to DAF yet.');
    const seed = v.seed ?? randomInt(0, 2 ** 47);
    const picture = v.picture ? await this.upload(v.picture) : undefined;
    let ready: ComfyWorkflow;
    let output: string;
    let model: string;
    try {
      ({ output, checkpoint: model } = slotsOf(w));
      ready = fillWorkflow(w, { ...v, seed, picture });
    } catch (err) {
      if (err instanceof WorkflowError) throw new ProviderError(NAME, 'unconfigured', err.message, err);
      throw err;
    }
    const entry = await this.wait(await this.queue(ready));
    const file = entry.outputs?.[output]?.images?.[0];
    if (!file) throw new ProviderError(NAME, 'invalid_output', 'It finished without a picture.');
    const res = await this.call(`/view?${new URLSearchParams({ filename: file.filename, subfolder: file.subfolder ?? '', type: file.type ?? 'output' })}`);
    if (!res.ok) throw new ProviderError(NAME, 'server', `The picture was made, but it would not hand it over (HTTP ${res.status}).`);
    const png = Buffer.from(await res.arrayBuffer());
    const dims = imageSize(png);
    if (!dims) throw new ProviderError(NAME, 'invalid_output', 'What came back is not a picture.');
    return { png, widthPx: dims.width, heightPx: dims.height, seed, model, words: v.words };
  }

  private async queue(prompt: ComfyWorkflow): Promise<string> {
    const res = await this.call('/prompt', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prompt, client_id: 'daf' }) });
    const body = (await res.json().catch(() => ({}))) as { prompt_id?: string; error?: { message?: string }; node_errors?: Record<string, { class_type?: string; errors?: { message?: string; details?: string }[] }> };
    if (res.ok && body.prompt_id) return body.prompt_id;
    const reasons = Object.values(body.node_errors ?? {}).flatMap((n) => (n.errors ?? []).map((e) => `${n.class_type ?? 'a node'}: ${[e.message, e.details].filter(Boolean).join(', ')}`));
    const why = reasons.join('; ') || body.error?.message || `HTTP ${res.status}`;
    // A missing model or node stays missing however often it is asked, so this is not a passing failure.
    throw new ProviderError(NAME, res.status >= 500 ? 'server' : 'unconfigured', `It can't run this workflow. ${why.slice(0, 500)}`);
  }

  private async finished(id: string): Promise<HistoryEntry | null> {
    return (await this.json<Record<string, HistoryEntry>>(`/history/${id}`))[id] ?? null;
  }

  private async waiting(id: string): Promise<boolean> {
    const q = await this.json<{ queue_running?: unknown[][]; queue_pending?: unknown[][] }>('/queue');
    return [...(q.queue_running ?? []), ...(q.queue_pending ?? [])].some((item) => item[1] === id);
  }

  private async wait(id: string): Promise<HistoryEntry> {
    const minutes = this.cfg().timeoutMinutes;
    const deadline = Date.now() + minutes * 60_000;
    for (;;) {
      let entry = await this.finished(id);
      // Neither finished nor in line: it finished between the two questions, or ComfyUI was restarted and forgot it.
      if (!entry && !(await this.waiting(id))) {
        entry = await this.finished(id);
        if (!entry) throw new ProviderError(NAME, 'server', 'The picture was lost. ComfyUI was probably restarted while drawing.');
      }
      if (entry) {
        if (entry.status?.status_str !== 'error') return entry;
        const messages = entry.status.messages ?? [];
        if (messages.some(([kind]) => kind === 'execution_interrupted')) throw new ProviderError(NAME, 'server', 'The picture was stopped in ComfyUI.');
        const e = messages.find(([kind]) => kind === 'execution_error')?.[1];
        throw new ProviderError(NAME, 'server', `It stopped with an error${e?.node_type ? ` in ${String(e.node_type)}` : ''}: ${String(e?.exception_message ?? 'no reason given').trim().slice(0, 400)}`);
      }
      if (Date.now() >= deadline) {
        await this.cancel(id);
        throw new ProviderError(NAME, 'timeout', `The picture was not done after ${minutes} minutes, so DAF stopped it (Settings → AI → Generation → ComfyUI).`);
      }
      await this.sleep(1_000);
    }
  }

  /** Takes DAF's own picture out of ComfyUI's line, or stops it if it is being drawn. Nothing else in the line is touched. */
  private async cancel(id: string): Promise<void> {
    const post = (path: string, body: unknown) => this.call(path, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }).catch(() => null);
    await post('/queue', { delete: [id] });
    await post('/interrupt', { prompt_id: id });
  }
}

/** A drop-down's choices in either of the two shapes ComfyUI describes them in, or null when the input isn't one. */
function choicesOf(spec: unknown): unknown[] | null {
  if (!Array.isArray(spec)) return null;
  if (Array.isArray(spec[0])) return spec[0];
  const options = spec[0] === 'COMBO' ? (spec[1] as { options?: unknown } | undefined)?.options : null;
  return Array.isArray(options) ? options : null;
}

/** ComfyUI as one of DAF's picture AIs. Its id stays "local" so settings saved before still work. */
export class ComfyImageProvider implements ImageProvider {
  readonly id = 'local';
  private client: ComfyClient;

  constructor(client: ComfyClient) {
    this.client = client;
  }

  async isConfigured(): Promise<boolean> {
    return !!this.client.workflow('scratch') && (await this.client.status()).reachable;
  }

  model(): string {
    const w = this.client.workflow('scratch');
    try {
      return w ? slotsOf(w).checkpoint : 'ComfyUI';
    } catch {
      return 'ComfyUI';
    }
  }

  async generateImage(req: { prompt: string; size: 'portrait' | 'square' | 'landscape' }): Promise<ImageResult> {
    const p = await this.client.make('scratch', { words: req.prompt, size: SIZES[req.size] });
    return { png: p.png, widthPx: p.widthPx, heightPx: p.heightPx, usage: { inputTokens: null, outputTokens: null, images: 1 }, model: p.model, seed: p.seed, sent: { ...SIZES[req.size] } };
  }
}
