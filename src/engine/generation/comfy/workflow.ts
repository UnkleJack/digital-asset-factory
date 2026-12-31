/**
 * ComfyUI workflows in its API format (what "Export (API)" saves and POST /prompt takes): node id → what it is and
 * what goes into it. An input is either a value or a link, ["node id", output number].
 *
 * DAF never needs to know node ids. It starts at the sampler, the one node every picture goes through, and follows the
 * links to find where the words, the size and the picture go in. So a workflow can be changed in ComfyUI and exported
 * again without touching this code.
 */

export interface ComfyNode { class_type: string; inputs: Record<string, unknown>; _meta?: { title?: string } }
export type ComfyWorkflow = Record<string, ComfyNode>;

interface Slot { node: string; input: string }

export interface WorkflowSlots {
  words: Slot;
  /** The words to stay away from. Kept as the workflow has them. */
  avoid: Slot | null;
  seed: Slot;
  /** Where the page size goes in, for a workflow that starts from nothing. */
  size: { width: Slot; height: Slot } | null;
  /** Where the starting picture goes in. */
  picture: Slot | null;
  /** How close the result stays to the starting picture: a ControlNet's strength, or 1 minus how much is redrawn. */
  closeness: (Slot & { kind: 'strength' | 'redraw' }) | null;
  output: string;
  checkpoint: string;
}

export class WorkflowError extends Error {}

const isLink = (v: unknown): v is [string, number] => Array.isArray(v) && v.length === 2 && typeof v[0] === 'string' && typeof v[1] === 'number';

function only(w: ComfyWorkflow, what: string, match: (n: ComfyNode) => boolean): string {
  const found = Object.keys(w).filter((id) => match(w[id]!));
  if (found.length !== 1) throw new WorkflowError(`The workflow has ${found.length} ${what} nodes; it needs exactly one.`);
  return found[0]!;
}

/** From a sampler's positive (or negative) input back to the text box, noting a ControlNet passed on the way. */
function followWords(w: ComfyWorkflow, from: unknown, side: 'positive' | 'negative'): { text: Slot | null; control: string | null } {
  let link = from;
  let control: string | null = null;
  for (let hops = 0; hops < 20 && isLink(link); hops++) {
    const id: string = link[0];
    const node = w[id];
    if (!node) break;
    if (typeof node.inputs.text === 'string') return { text: { node: id, input: 'text' }, control };
    if ('control_net' in node.inputs && typeof node.inputs.strength === 'number') control ??= id;
    link = node.inputs[side] ?? node.inputs.conditioning;
  }
  return { text: null, control };
}

/** Finds where everything goes in. Throws a WorkflowError in plain words when the workflow isn't one DAF can drive. */
export function slotsOf(w: ComfyWorkflow): WorkflowSlots {
  const sampler = only(w, 'sampler', (n) => isLink(n.inputs.positive) && isLink(n.inputs.negative) && isLink(n.inputs.latent_image));
  const s = w[sampler]!.inputs;
  const seedInput = 'seed' in s ? 'seed' : 'noise_seed' in s ? 'noise_seed' : null;
  if (!seedInput) throw new WorkflowError('The sampler has no seed.');
  const pos = followWords(w, s.positive, 'positive');
  if (!pos.text) throw new WorkflowError('Could not find the box the words go in.');
  const avoid = followWords(w, s.negative, 'negative').text;

  const latentId = (s.latent_image as [string, number])[0];
  const latent = w[latentId];
  const blank = !!latent && typeof latent.inputs.width === 'number' && typeof latent.inputs.height === 'number' && !Object.values(latent.inputs).some(isLink);
  const pictures = Object.keys(w).filter((id) => w[id]!.class_type === 'LoadImage');
  if (pictures.length > 1) throw new WorkflowError('The workflow loads more than one picture.');

  let closeness: WorkflowSlots['closeness'] = null;
  if (pos.control) closeness = { node: pos.control, input: 'strength', kind: 'strength' };
  else if (!blank && typeof s.denoise === 'number') closeness = { node: sampler, input: 'denoise', kind: 'redraw' };

  const ckpt = Object.values(w).find((n) => typeof n.inputs.ckpt_name === 'string')?.inputs.ckpt_name as string | undefined;
  return {
    words: pos.text,
    avoid,
    seed: { node: sampler, input: seedInput },
    size: blank ? { width: { node: latentId, input: 'width' }, height: { node: latentId, input: 'height' } } : null,
    picture: pictures[0] ? { node: pictures[0], input: 'image' } : null,
    closeness,
    output: only(w, 'Save Image', (n) => n.class_type === 'SaveImage'),
    checkpoint: ckpt ?? 'unknown model',
  };
}

export const wordsIn = (w: ComfyWorkflow): string => { const { words } = slotsOf(w); return String(w[words.node]!.inputs[words.input]); };

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** How close the workflow itself is set to stay to the picture, 0 to 1, or null when it has no such setting. */
export function closenessOf(w: ComfyWorkflow): number | null {
  const c = slotsOf(w).closeness;
  if (!c) return null;
  const v = w[c.node]!.inputs[c.input] as number;
  return clamp(Math.round((c.kind === 'redraw' ? 1 - v : v) * 100) / 100, 0, 1);
}

export interface PageSize { width: number; height: number }

/** The shape of a picture at about as many pixels as `area`. ComfyUI draws in blocks, so both sides are a multiple of 32. */
export function sizeLike(picture: PageSize, area: number): PageSize {
  const scale = Math.sqrt(area / (picture.width * picture.height));
  const side = (n: number) => Math.max(32, Math.round((n * scale) / 32) * 32);
  return { width: side(picture.width), height: side(picture.height) };
}

export interface WorkflowValues { words: string; seed: number; size?: PageSize; picture?: string; pictureSize?: PageSize; closeness?: number }

/** About a million pixels, what SDXL draws best. */
const SDXL_AREA = 1024 * 1024;

/** A copy of the workflow with the words, seed, size and picture put in. The original is not changed. */
export function fillWorkflow(w: ComfyWorkflow, v: WorkflowValues): ComfyWorkflow {
  const slots = slotsOf(w);
  const out = structuredClone(w);
  const put = (s: Slot, value: unknown) => { out[s.node]!.inputs[s.input] = value; };
  put(slots.words, v.words);
  put(slots.seed, v.seed);
  if (v.size && slots.size) { put(slots.size.width, v.size.width); put(slots.size.height, v.size.height); }
  if (slots.picture) {
    if (!v.picture) throw new WorkflowError('This workflow needs a picture to start from.');
    put(slots.picture, v.picture);
    if (v.pictureSize) {
      if (slots.size) {
        // A new page over the picture's lines: same shape as the picture, or the edges of anything not square get cut off.
        const own = (s: Slot) => w[s.node]!.inputs[s.input] as number;
        const { width, height } = v.size ?? sizeLike(v.pictureSize, own(slots.size.width) * own(slots.size.height));
        put(slots.size.width, width);
        put(slots.size.height, height);
      } else {
        // Redrawing works at the picture's own size, and a big print file would fill the computer's memory. So it is
        // brought to a size the model can handle first, with ComfyUI's own scaling node.
        const loader = slots.picture.node;
        const scaler = 'daf-size';
        for (const node of Object.values(out)) for (const [input, value] of Object.entries(node.inputs)) if (isLink(value) && value[0] === loader && value[1] === 0) node.inputs[input] = [scaler, 0];
        out[scaler] = { class_type: 'ImageScale', inputs: { image: [loader, 0], upscale_method: 'lanczos', ...sizeLike(v.pictureSize, SDXL_AREA), crop: 'disabled' }, _meta: { title: 'Size DAF asked for' } };
      }
    }
  }
  if (v.closeness !== undefined && slots.closeness) {
    const c = clamp(v.closeness, 0, 1);
    // Redrawing 0% would hand the same picture back, so at least a little is always redrawn.
    put(slots.closeness, slots.closeness.kind === 'redraw' ? clamp(Math.round((1 - c) * 100) / 100, 0.05, 1) : c);
  }
  return out;
}
