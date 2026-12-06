import { z } from 'zod';
import { createHash } from 'node:crypto';
import { html, type SafeHtml } from '../rendering/html.ts';
import { page } from '../rendering/components.ts';
import { permanent } from '../../core/errors.ts';
import { unityGuid, unityPackage } from '../packaging/unity.ts';
import { inspectModel, type ModelStats } from '../models/inspect.ts';
import type { LoadedModel } from '../models/service.ts';
import type { ProductTypeDefinition, TypeContext } from './types.ts';
import { coverPage, stdFooter, baseHints } from './common.ts';

/*
 * 3D model packs (owner, 2026-12-05, item 9: "3D means importing and packaging the owner's models, not generating
 * them"). The owner's own model files, sold as they came, with a PDF contact sheet whose figures are read from the
 * files themselves, optional pictures the owner made in their own 3D tool, and a Unity package. Nothing is drawn or
 * converted by the app.
 */

const ModelParams = z.object({
  /** Ids from the Imports → 3D models shelf, in this order. */
  models: z.array(z.string().regex(/^mdl_[A-Za-z0-9]+$/)).max(20).default([]),
  cover: z.boolean().default(true),
});
type ModelP = z.infer<typeof ModelParams>;
const ModelContent = z.object({
  coverSubtitle: z.string().min(3).max(90),
  /** Per model, in order: the name shown on the sheet and an optional line about it. Edit these in the product's words. */
  models: z.array(z.object({ name: z.string().min(2).max(60), note: z.string().max(140).default('') })).max(20),
});
type ModelC = z.infer<typeof ModelContent>;

const PER_PAGE = 6;
const FORMAT_LABEL = { glb: 'GLB (glTF binary)', gltf: 'glTF', obj: 'OBJ', fbx: 'FBX' } as const;
const fmt = (n: number | null) => (n === null ? 'not inspected' : n.toLocaleString('en-US'));
const mb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'model';
const packName = (title: string) => title.replace(/[^A-Za-z0-9 ]+/g, '').trim().replace(/\s+/g, ' ') || '3D Models';

async function loadAll(ctx: TypeContext<ModelP>): Promise<LoadedModel[]> {
  if (!ctx.params.models.length) throw permanent('no_models', 'This pack has no models. Make it from the Imports screen.');
  if (!ctx.loadModel) throw permanent('no_model_loader', 'Imported models cannot be read here.');
  return Promise.all(ctx.params.models.map((id) => ctx.loadModel!(id)));
}

/** File names in the pack: the model's name, made unique. */
function fileNames(models: LoadedModel[], content: ModelC): string[] {
  const used = new Set<string>();
  return models.map((m, i) => {
    const base = slug(content.models[i]?.name ?? m.label);
    let name = `${base}.${m.format}`;
    for (let n = 2; used.has(name); n++) name = `${base}-${n}.${m.format}`;
    used.add(name);
    return name;
  });
}

const dataUri = (p: { data: Buffer; mime: string }) => `data:${p.mime};base64,${p.data.toString('base64')}`;

export const modelPack: ProductTypeDefinition<ModelP, ModelC> = {
  id: 'model-pack',
  name: '3D models pack (your own files)',
  family: 'activity',
  category: 'Game Assets',
  description: 'Your own 3D models (.glb, .gltf, .obj, .fbx) sold as they are, with a PDF contact sheet of facts read from the files, optional pictures from your 3D tool, and a Unity package.',
  paramsSchema: ModelParams,
  contentSchema: ModelContent,
  defaultParams: () => ModelParams.parse({}),
  defaultTitle: (ctx) => (ctx.params.models.length === 1 ? '3D Model' : '3D Models Pack'),
  aiContent: false,
  artwork: 'imported',
  importOnly: true,
  deterministicContent: (ctx) => ({ coverSubtitle: `${ctx.params.models.length} 3D model${ctx.params.models.length === 1 ? '' : 's'} for your games and renders`, models: ctx.params.models.map((_id, i) => ({ name: `Model ${i + 1}`, note: '' })) }),
  async render(ctx, content) {
    const models = await loadAll(ctx);
    const names = fileNames(models, content);
    const pages: SafeHtml[] = [];
    if (ctx.params.cover) pages.push(coverPage(ctx, ctx.title, content.coverSubtitle));
    const style = html`<style>.m-grid{display:grid;grid-template-columns:repeat(2,1fr);gap:4mm;flex:1;min-height:0;align-content:start}.m-card{border:0.3mm solid var(--line);border-radius:2mm;padding:3mm;display:flex;gap:3mm;min-height:0}.m-pic{width:34mm;height:34mm;flex:none;border:0.3mm solid var(--line);border-radius:2mm;display:flex;align-items:center;justify-content:center;background:#fff;overflow:hidden}.m-pic img{max-width:100%;max-height:100%}.m-none{font-size:7pt;color:var(--muted);text-align:center;padding:2mm}.m-facts{font-size:7.5pt;line-height:1.5;color:var(--muted)}.m-facts b{color:var(--text,inherit);font-weight:600}</style>`;
    for (let start = 0; start < models.length; start += PER_PAGE) {
      const cards = models.slice(start, start + PER_PAGE).map((m, k) => {
        const i = start + k;
        const st = m.stats;
        return html`<div class="m-card"><div class="m-pic">${m.preview ? html`<img src="${dataUri(m.preview)}" alt="">` : html`<div class="m-none">No picture supplied</div>`}</div>
          <div style="min-width:0"><div class="h3" style="margin:0">${content.models[i]?.name ?? m.label}</div>
          ${content.models[i]?.note ? html`<div class="small">${content.models[i].note}</div>` : ''}
          <div class="m-facts"><b>${names[i]}</b><br>${FORMAT_LABEL[m.format]} · ${mb(m.data.byteLength)}<br>
          Triangles: ${fmt(st?.triangles ?? null)}${st?.vertices != null ? ` · Vertices: ${fmt(st.vertices)}` : ''}<br>
          ${st && st.materials !== null ? html`Materials: ${fmt(st.materials)} · Textures: ${fmt(st.textures)} · Animations: ${fmt(st.animations)}<br>` : ''}
          ${st?.size ? html`Size: ${st.size.join(' × ')} units<br>` : ''}</div></div></div>`;
      });
      pages.push(page(html`${style}<div class="h2" style="flex:none">${start === 0 ? 'The models' : 'The models (continued)'}</div><div class="small" style="flex:none;margin-bottom:3mm">Figures are read from the files themselves. "Not inspected" means the format cannot be read without its maker's software.</div><div class="m-grid">${cards}</div>${stdFooter(ctx, `Models ${start + 1}–${Math.min(models.length, start + PER_PAGE)}`)}`));
    }
    const has = (f: string) => models.some((m) => m.format === f);
    pages.push(page(html`<div class="h2" style="flex:none">Using these models</div>
      <div class="box" style="flex:none"><div class="label">In Unity</div><ol class="small" style="margin:1mm 0 0 4mm;padding:0;line-height:1.6">
        <li>Open your project, choose Assets → Import Package → Custom Package, pick the .unitypackage file and press Import. The models arrive in Assets/${packName(ctx.title)}.</li>
        ${has('fbx') || has('obj') ? html`<li>.fbx and .obj files import in Unity as they are. Unity creates their import settings itself.</li>` : ''}
        ${has('glb') || has('gltf') ? html`<li>.glb and .gltf files need Unity's glTFast package (Window → Package Manager → Unity Registry). Without it they appear as plain files.</li>` : ''}
      </ol></div>
      <div class="box" style="flex:none;margin-top:4mm"><div class="label">Other tools</div><div class="small" style="line-height:1.6">Blender imports all of these formats (File → Import). Godot reads .glb and .gltf directly. Models come exactly as the seller supplied them: units, scale and orientation are the seller's, so check the size in your own tool.</div></div>
      <div style="flex:1"></div>${stdFooter(ctx, 'How to use')}`));

    const folder = `Assets/${packName(ctx.title)}`;
    const pkg = unityPackage(models.map((m, i) => ({ path: `${folder}/${names[i]}`, guid: unityGuid(`${slug(ctx.title)}:${names[i]}`), data: m.data })));
    return {
      pages,
      extraFiles: [
        ...models.map((m, i) => ({ fileName: names[i], kind: 'model', mime: m.format === 'glb' ? 'model/gltf-binary' : m.format === 'gltf' ? 'model/gltf+json' : 'application/octet-stream', data: m.data, role: 'deliverable' as const, provenance: { generator: 'imported', modelId: ctx.params.models[i], format: m.format, sha256: createHash('sha256').update(m.data).digest('hex') } })),
        { fileName: `${slug(ctx.title)}.unitypackage`, kind: 'unity_package', mime: 'application/gzip', data: pkg, role: 'deliverable' as const },
      ],
    };
  },
  expectedPageCount: (ctx, c) => (ctx.params.cover ? 1 : 0) + Math.ceil(c.models.length / PER_PAGE) + 1,
  consistencyChecks: (ctx, c) => [
    { code: 'artwork_count', severity: 'hard', passed: c.models.length === ctx.params.models.length && c.models.length > 0, message: `${c.models.length} model names for ${ctx.params.models.length} models` },
  ],
  qaText: (c) => [c.coverSubtitle, ...c.models.flatMap((m) => [m.name, m.note])].filter(Boolean),
  listingHints: (ctx) => {
    const n = ctx.params.models.length;
    return baseHints(ctx, ['3d models', 'game assets', '3d asset pack', 'low poly', 'unity assets', 'blender models', 'indie game art'],
      [`${n} 3D model${n === 1 ? '' : 's'}, supplied as they are`, 'Facts read from the files: triangle counts, materials, animations', 'Unity package included'],
      [`${n} model file${n === 1 ? '' : 's'}`, '1 .unitypackage', '1 PDF contact sheet'],
      'In Unity: Assets → Import Package → Custom Package, and pick the .unitypackage. Or open the model files directly in Blender, Godot or any 3D tool.');
  },
};

/** The QA check for a model file in a finished pack: it still reads, and still says the same thing. */
export function modelFileProblem(buf: Buffer, fileName: string): string | null {
  const r = inspectModel(buf, fileName);
  return r.ok ? null : `${fileName}: ${r.error}`;
}
export type { ModelStats };
