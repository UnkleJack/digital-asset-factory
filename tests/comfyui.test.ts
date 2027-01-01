// ComfyUI on this computer (owner, 2026-12-30): DAF drives the owner's own workflows, and a picture on the Imports shelf can
// be built from. Everything here runs against a stand-in ComfyUI that answers the way its server.py does.
import { test, before, after, beforeEach } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { ProviderError } from '../src/core/errors.ts';
import { ComfyClient, ComfyImageProvider } from '../src/engine/generation/comfy/client.ts';
import { closenessOf, fillWorkflow, slotsOf, wordsIn, WorkflowError, type ComfyWorkflow } from '../src/engine/generation/comfy/workflow.ts';
import { shippedWorkflow, type ComfyWorkflowId } from '../src/engine/generation/comfy/workflows.ts';
import { imageGeneratorFor } from '../src/engine/generation/service.ts';
import { provenanceUsedAi } from '../src/engine/listing/service.ts';
import { startBuildFrom, listBuilds, buildOptions } from '../src/engine/references/buildFrom.ts';
import { createProductFromReferences, getReference, importReferenceImage, listReferences, referenceImageAsPng, tagsFor } from '../src/engine/references/service.ts';
import { createWorker } from '../src/jobs/handlers.ts';
import type { Worker } from '../src/jobs/worker.ts';
import { runStage } from '../src/jobs/pipeline.ts';
import type { JobRow } from '../src/jobs/queue.ts';
import { recordStore } from '../src/engine/records/store.ts';
import { APP_COMMIT } from '../src/core/gitVersion.ts';
import { lineArtPng, mockServer, type MockReply, type MockServer } from './mockServers.ts';
import { idle, tempDir } from './helpers.ts';

const CKPT = 'sd_xl_base_1.0.safetensors';
const text = (t: string) => ({ class_type: 'CLIPTextEncode', inputs: { text: t, clip: ['1', 1] } });
const sampler = (positive: string, negative: string, latent: string, denoise: number) => ({ class_type: 'KSampler', inputs: { seed: 5, steps: 30, cfg: 7, sampler_name: 'euler', scheduler: 'normal', denoise, model: ['1', 0], positive: [positive, 0], negative: [negative, positive === negative ? 1 : 0], latent_image: [latent, 0] } });
const shared = { '1': { class_type: 'CheckpointLoaderSimple', inputs: { ckpt_name: CKPT } }, '2': text('a mandala, line art'), '3': text('gray, shading'), '8': { class_type: 'VAEDecode', inputs: { samples: ['5', 0], vae: ['1', 2] } }, '9': { class_type: 'SaveImage', inputs: { images: ['8', 0], filename_prefix: 'x' } } };

/** The three shapes of workflow the owner has: from nothing, through a ControlNet, and redrawing a picture. */
const STAND_INS: Record<ComfyWorkflowId, ComfyWorkflow> = {
  scratch: { ...shared, '4': { class_type: 'EmptyLatentImage', inputs: { width: 1024, height: 1024, batch_size: 1 } }, '5': sampler('2', '3', '4', 1) },
  reference: {
    ...shared, '4': { class_type: 'EmptyLatentImage', inputs: { width: 768, height: 768, batch_size: 1 } }, '5': sampler('7', '7', '4', 1),
    '6': { class_type: 'LoadImage', inputs: { image: 'old.png' } }, '10': { class_type: 'ControlNetLoader', inputs: { control_net_name: 'union.safetensors' } },
    '7': { class_type: 'ControlNetApplyAdvanced', inputs: { strength: 0.8, start_percent: 0, end_percent: 1, positive: ['2', 0], negative: ['3', 0], control_net: ['10', 0], image: ['6', 0] } },
  },
  cleanup: { ...shared, '6': { class_type: 'LoadImage', inputs: { image: 'old.png' } }, '4': { class_type: 'VAEEncode', inputs: { pixels: ['6', 0], vae: ['1', 2] } }, '5': sampler('2', '3', '4', 0.6) },
};

interface Fake { finishAfter: number; error: unknown; reject: MockReply | null; forget: boolean; picture: Buffer; models: string[]; freeGb: number[] | null }
let fake: Fake;
let srv: MockServer;
let app: App;
let worker: Worker;
let asked = 0;

const cfg = (over = {}) => ({ baseUrl: srv.url, timeoutMinutes: 20, ...over });
const client = (over = {}) => new ComfyClient(() => cfg(over), (id) => STAND_INS[id], async () => {});
const calls = (path: string) => srv.calls.filter((c) => c.path.startsWith(path));
const sent = (): ComfyWorkflow => calls('/prompt').at(-1)!.body.prompt;

before(async () => {
  srv = await mockServer((_b, _i, path): MockReply => {
    if (path === '/system_stats') {
      const free = fake.freeGb && (fake.freeGb.length > 1 ? fake.freeGb.shift()! : fake.freeGb[0]!);
      return { json: { system: { comfyui_version: '0.45.0', ram_total: 16 * 1024 ** 3, ...(free !== null && { ram_free: free * 1024 ** 3 }) }, devices: [{ name: 'mps', type: 'mps' }] } };
    }
    if (path === '/upload/image') return { json: { name: 'daf-abc.png', subfolder: '', type: 'input' } };
    if (path === '/prompt') { asked = 0; return fake.reject ?? { json: { prompt_id: 'job-1', number: 1, node_errors: {} } }; }
    if (path.startsWith('/history/')) {
      if (fake.forget || asked++ < fake.finishAfter) return { json: {} };
      return { json: { 'job-1': fake.error ? { status: { status_str: 'error', completed: false, messages: [fake.error] }, outputs: {} } : { status: { status_str: 'success', completed: true, messages: [] }, outputs: { '9': { images: [{ filename: 'x_00001_.png', subfolder: '', type: 'output' }] } } } } };
    }
    if (path === '/queue') return { json: { queue_running: fake.forget || !calls('/prompt').length ? [] : [[1, 'job-1', {}]], queue_pending: [] } };
    if (path.startsWith('/view')) return { headers: { 'content-type': 'image/png' }, raw: fake.picture };
    if (path.startsWith('/object_info/')) {
      const type = path.split('/').pop()!;
      if (type === 'ControlNetApplyAdvanced') return { json: {} };
      return { json: { [type]: { input: { required: type === 'CheckpointLoaderSimple' ? { ckpt_name: [fake.models] } : type === 'KSampler' ? { sampler_name: ['COMBO', { options: ['euler'] }] } : {} } } } };
    }
    return { status: 200, json: {} };
  });
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false, comfyWorkflows: (id) => STAND_INS[id] });
  app.settings.update('generation', { imageProvider: 'local', imageFallbackOrder: [], comfyui: { baseUrl: srv.url } });
  worker = createWorker(app);
  worker.start();
});
beforeEach(() => { fake = { finishAfter: 0, error: null, reject: null, forget: false, picture: lineArtPng(256, 256), models: [CKPT], freeGb: null }; srv.calls.length = 0; });
after(async () => { await worker.stop(); await app.close(); await srv.close(); });

test('the words, seed, size and picture are found by following the links, whatever the node ids are', () => {
  assert.deepEqual(slotsOf(STAND_INS.scratch).words, { node: '2', input: 'text' });
  assert.equal(slotsOf(STAND_INS.scratch).picture, null);
  assert.deepEqual(slotsOf(STAND_INS.reference).words, { node: '2', input: 'text' }, 'found behind the ControlNet');
  assert.deepEqual(slotsOf(STAND_INS.reference).avoid, { node: '3', input: 'text' });
  assert.equal(wordsIn(STAND_INS.cleanup), 'a mandala, line art');
  assert.equal(closenessOf(STAND_INS.scratch), null, 'nothing to stay close to');
  assert.equal(closenessOf(STAND_INS.reference), 0.8);
  assert.equal(closenessOf(STAND_INS.cleanup), 0.4, '60% redrawn is 40% close');
});

test('filling a workflow changes only what was asked and leaves the original alone', () => {
  const before = structuredClone(STAND_INS.cleanup);
  const out = fillWorkflow(STAND_INS.cleanup, { words: 'a fox', seed: 9, picture: 'p.png', closeness: 1 });
  assert.equal(out['2']!.inputs.text, 'a fox');
  assert.equal(out['3']!.inputs.text, 'gray, shading');
  assert.equal(out['5']!.inputs.seed, 9);
  assert.equal(out['5']!.inputs.denoise, 0.05, 'never 0, which would hand the same picture back');
  assert.equal(out['6']!.inputs.image, 'p.png');
  assert.deepEqual(STAND_INS.cleanup, before);
  assert.equal(fillWorkflow(STAND_INS.cleanup, { words: 'a fox', seed: 9, picture: 'p.png' })['5']!.inputs.denoise, 0.6, 'the workflow keeps its own setting');
  assert.throws(() => fillWorkflow(STAND_INS.cleanup, { words: 'a fox', seed: 9 }), WorkflowError);
  assert.throws(() => slotsOf({ ...STAND_INS.scratch, '50': STAND_INS.scratch['5']! }), /2 sampler nodes/);
});

test("the owner's three workflows, as shipped, can all be driven and keep their own settings", () => {
  assert.equal(slotsOf(shippedWorkflow('scratch')!).picture, null);
  assert.equal(closenessOf(shippedWorkflow('reference')!), 0.85);
  assert.equal(closenessOf(shippedWorkflow('cleanup')!), 0.35);
  for (const id of ['scratch', 'reference', 'cleanup'] as const) {
    const w = shippedWorkflow(id)!;
    const out = fillWorkflow(w, { words: 'a fox', seed: 1, picture: 'p.png' });
    assert.equal(wordsIn(out), 'a fox', id);
    const avoid = slotsOf(w).avoid!;
    assert.match(String(out[avoid.node]!.inputs[avoid.input]), /^color, grey, blurry/, 'the words to stay away from are kept');
  }
  for (const id of ['reference', 'cleanup'] as const) {
    const s = slotsOf(shippedWorkflow(id)!);
    assert.ok(s.picture && s.closeness, id);
  }
});

test('a letter-size print file keeps its shape and is brought down to a size the model can handle', () => {
  const pictureSize = { width: 2550, height: 3300 };
  const traced = fillWorkflow(shippedWorkflow('reference')!, { words: 'a fox', seed: 1, picture: 'p.png', pictureSize });
  const page = Object.values(traced).find((n) => n.class_type === 'EmptyLatentImage')!.inputs;
  assert.deepEqual([page.width, page.height], [672, 864], 'as many pixels as the workflow draws, in the shape of the page');
  const redrawn = fillWorkflow(shippedWorkflow('cleanup')!, { words: 'a fox', seed: 1, picture: 'p.png', pictureSize });
  const [id, scale] = Object.entries(redrawn).find(([, n]) => n.class_type === 'ImageScale')!;
  assert.deepEqual([scale.inputs.width, scale.inputs.height], [896, 1152]);
  assert.equal(redrawn[(scale.inputs.image as [string, number])[0]]!.class_type, 'LoadImage');
  assert.deepEqual(Object.values(redrawn).find((n) => n.class_type === 'VAEEncode')!.inputs.pixels, [id, 0]);
});

test('a picture is not started when the Mac has too little memory, once ComfyUI has let go of its own', async () => {
  fake.freeGb = [3];
  await assert.rejects(client().make('scratch', { words: 'x' }), (e: ProviderError) => /needs about 5 GB and 3 GB is free\. Close other big apps/.test(e.message));
  assert.equal(calls('/prompt').length, 0);
  assert.deepEqual(calls('/free')[0]!.body, { unload_models: true, free_memory: true });
  fake.freeGb = [3, 3, 11];
  await client().make('scratch', { words: 'x' });
  assert.equal(calls('/prompt').length, 1, 'the memory was only ComfyUI holding on to its models');
  srv.calls.length = 0;
  fake.freeGb = [5.8];
  await client().make('scratch', { words: 'x' });
  assert.equal(calls('/free').length, 0);
  srv.calls.length = 0;
  await assert.rejects(client().make('reference', { words: 'x', picture: lineArtPng(64, 64) }), /needs about 7 GB/);
});

test('ComfyUI gives its memory back after the last picture of a set, on a Mac', async () => {
  fake.freeGb = [9];
  const quick = new ComfyClient(() => cfg(), (id) => STAND_INS[id], async () => {}, 300);
  await quick.make('scratch', { words: 'one' });
  await quick.make('scratch', { words: 'two' });
  assert.equal(calls('/free').length, 0, 'not between two pages');
  await new Promise((r) => setTimeout(r, 700));
  assert.equal(calls('/free').length, 1);
});

test('as a picture AI: sends the words at a page shape, waits, and brings the picture back with its seed', async () => {
  fake.finishAfter = 3;
  const r = await new ComfyImageProvider(client()).generateImage({ prompt: 'a castle', size: 'portrait' });
  assert.equal(sent()['2']!.inputs.text, 'a castle');
  assert.equal(sent()['4']!.inputs.width, 896);
  assert.equal(sent()['4']!.inputs.height, 1152);
  assert.equal(r.seed, sent()['5']!.inputs.seed);
  assert.equal(r.model, CKPT);
  assert.equal(r.widthPx, 256);
  assert.deepEqual(r.png, fake.picture);
  assert.ok(calls('/history/').length >= 4);
});

test('a missing model says which one and is not tried again and again', async () => {
  fake.reject = { status: 400, json: { error: { type: 'prompt_outputs_failed_validation', message: 'Prompt outputs failed validation' }, node_errors: { '1': { class_type: 'CheckpointLoaderSimple', errors: [{ message: 'Value not in list', details: `ckpt_name: '${CKPT}' not in []` }] } } } };
  await assert.rejects(client().make('scratch', { words: 'x' }), (e: ProviderError) => e.kind === 'unconfigured' && e.errorClass === 'permanent' && e.message.includes(CKPT));
});

test('an error while drawing, a restart, and ComfyUI not running each say so', async () => {
  fake.error = ['execution_error', { node_type: 'KSampler', exception_message: 'MPS backend out of memory' }];
  await assert.rejects(client().make('scratch', { words: 'x' }), /in KSampler: MPS backend out of memory/);
  fake.error = null;
  fake.forget = true;
  await assert.rejects(client().make('scratch', { words: 'x' }), /probably restarted/);
  const off = client({ baseUrl: 'http://127.0.0.1:9' });
  assert.equal(await new ComfyImageProvider(off).isConfigured(), false);
  assert.match((await off.status()).why!, /Nothing answers at http:\/\/127\.0\.0\.1:9\. Start ComfyUI/);
});

test('a picture that takes too long is stopped in ComfyUI, and only that one', async () => {
  fake.finishAfter = Infinity;
  await assert.rejects(client({ timeoutMinutes: 0 }).make('scratch', { words: 'x' }), (e: ProviderError) => e.kind === 'timeout');
  assert.deepEqual(calls('/interrupt')[0]!.body, { prompt_id: 'job-1' });
  assert.deepEqual(calls('/queue').at(-1)!.body, { delete: ['job-1'] });
});

test('Check ComfyUI lists the nodes and models that are missing, and makes no picture', async () => {
  assert.deepEqual(await client().missing('scratch'), []);
  fake.models = ['other.safetensors'];
  assert.deepEqual(await client().missing('scratch'), [`"${CKPT}" is not there (ckpt_name in CheckpointLoaderSimple).`]);
  fake.models = [CKPT];
  assert.deepEqual(await client().missing('reference'), ['The "ControlNetApplyAdvanced" node is not installed.']);
  assert.equal(calls('/prompt').length, 0);
});

test('a product picture from ComfyUI costs nothing, keeps its seed, and counts as AI-made', async () => {
  const costs: (number | null)[] = [];
  const make = await imageGeneratorFor(app, { budget: { check: (usd) => { costs.push(usd); }, record: () => {} } });
  const r = await make!('a castle', { size: 'square' });
  assert.deepEqual(costs, [0]);
  assert.equal(r.provenance.provider, 'local');
  assert.equal(r.provenance.seed, sent()['5']!.inputs.seed);
  assert.equal(provenanceUsedAi(r.provenance), true);
});

function shelfPicture(): string {
  const o = importReferenceImage(app, { fileName: 'fox.png', data: lineArtPng(300, 200), label: 'fox', tags: ['animals'] });
  return o.status === 'imported' ? o.item.id : (o as { existing: { id: string } }).existing.id;
}

test('Build from this picture: the new one lands on the shelf with its source, words and tags, and the first is untouched', async () => {
  const id = shelfPicture();
  const first = getReference(app, id);
  await startBuildFrom(app, { referenceId: id, way: 'reference', words: 'a fox mandala', closeness: 0.5 });
  await idle(app);
  assert.equal(calls('/upload/image').length, 1);
  assert.equal(sent()['6']!.inputs.image, 'daf-abc.png');
  assert.equal(sent()['7']!.inputs.strength, 0.5);
  assert.equal(sent()['2']!.inputs.text, 'a fox mandala');
  const made = listReferences(app, 'image').find((r) => r.built_from === id)!;
  assert.ok(made, 'the new picture is on the shelf');
  assert.equal(made.source_tool, 'ComfyUI');
  assert.equal(made.prompt, 'a fox mandala');
  assert.match(made.notes, new RegExp(`seed ${String(sent()['5']!.inputs.seed)}, closeness 50%`));
  assert.deepEqual(tagsFor(app, [made.id]).get(made.id), ['animals']);
  assert.deepEqual(getReference(app, id), first);
  const { provenance } = await referenceImageAsPng(app, made.id);
  assert.equal(provenance.builtFrom, id);
  assert.equal(provenanceUsedAi(provenance), true, 'so the badge and the Etsy disclosure say AI');
});

test('its authorship record is a machine step that names the picture it started from', async () => {
  fake.picture = lineArtPng(320, 256); // The shelf keeps one of two identical pictures.
  const id = shelfPicture();
  await startBuildFrom(app, { referenceId: id, way: 'reference', words: 'a fox in ferns', closeness: 0.4 });
  await idle(app);
  const made = listReferences(app, 'image').find((r) => r.prompt === 'a fox in ferns')!;
  const { version } = createProductFromReferences(app, { referenceIds: [made.id] });
  for (const type of ['generate_content', 'generate_artwork']) await runStage(app, { id: 'job_x', type, version_id: version.id, payload: { versionId: version.id } } as unknown as JobRow);
  const r = recordStore(app).byKey(`import:${made.id}`)!;
  assert.equal(r.machine_steps.length, 1);
  const m = r.machine_steps[0]!;
  assert.deepEqual({ model: m.model, prompt: m.prompt, seed: m.seed, input: m.input_file, daf: m.daf_version }, { model: CKPT, prompt: 'a fox in ferns', seed: String(sent()['5']!.inputs.seed), input: 'imported/fox.png', daf: APP_COMMIT });
  assert.match(m.settings, /closeness: 0\.4/);
  assert.ok(m.output_file.startsWith('02-generated/'));
  assert.equal(r.used_in[0]!.file, m.output_file);
  assert.deepEqual(r.log.map((l) => [l.what, l.file]), [['imported', 'imported/fox.png']], 'only the picture that was brought in counts as imported');
  assert.deepEqual(r.human_steps, []);
});

test('Build from this picture says why it cannot start, or why it failed', async () => {
  const id = shelfPicture();
  await assert.rejects(startBuildFrom(app, { referenceId: id, way: 'cleanup', words: ' ' }), /Say what to draw/);
  app.settings.update('generation', { comfyui: { baseUrl: 'http://127.0.0.1:9' } });
  await assert.rejects(startBuildFrom(app, { referenceId: id, way: 'cleanup', words: 'a fox' }), /Start ComfyUI/);
  assert.equal((await buildOptions(app)).status.reachable, false);
  app.settings.update('generation', { comfyui: { baseUrl: srv.url } });
  fake.error = ['execution_error', { node_type: 'KSampler', exception_message: 'out of memory' }];
  await startBuildFrom(app, { referenceId: id, way: 'cleanup', words: 'a fox' });
  await idle(app);
  assert.equal(calls('/prompt').length, 1, 'one try, not three long ones');
  const [failed] = listBuilds(app);
  assert.equal(failed!.status, 'failed');
  assert.match(failed!.error!, /out of memory/);
});
