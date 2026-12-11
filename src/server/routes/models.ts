import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { createProductFromModels, deleteModel, getModel, importModel, listModels, updateModel, MAX_PREVIEW_BYTES } from '../../engine/models/service.ts';
import { MAX_MODEL_BYTES } from '../../engine/models/inspect.ts';
import { createBatch, addToBatch } from '../../engine/approval/batches.ts';
import { startPipeline } from '../../jobs/pipeline.ts';
import { parse, type P } from './util.ts';

const b64 = (bytes: number) => Math.ceil((bytes * 4) / 3) + 8;

/** The 3D models shelf (owner, 2026-12-05, item 9): import a model, say what is in it, make a pack from some. */
export function registerModelRoutes(s: FastifyInstance, { app }: ServerDeps) {
  s.get('/api/models', async () => listModels(app));
  s.post('/api/models', async (req) => {
    const b = parse(z.object({
      fileName: z.string().min(1).max(255),
      dataBase64: z.string().min(1).max(b64(MAX_MODEL_BYTES)),
      previewBase64: z.string().max(b64(MAX_PREVIEW_BYTES)).optional(),
      label: z.string().max(60).optional(),
      notes: z.string().max(500).optional(),
    }), req.body, 'model');
    const out = importModel(app, { fileName: b.fileName, data: Buffer.from(b.dataBase64, 'base64'), label: b.label, notes: b.notes, preview: b.previewBase64 ? Buffer.from(b.previewBase64, 'base64') : undefined });
    if (out.status === 'rejected') return out;
    const item = out.item;
    return { status: out.status, id: item.id, label: item.label, stats: item.stats };
  });
  s.patch('/api/models/:id', async (req) => updateModel(app, (req.params as P).id, parse(z.object({ label: z.string().max(60).optional(), notes: z.string().max(500).optional() }), req.body, 'model')));
  s.delete('/api/models/:id', async (req) => { deleteModel(app, (req.params as P).id); return { ok: true }; });
  s.get('/api/models/:id/preview', async (req, reply) => {
    const m = getModel(app, (req.params as P).id);
    if (!m.preview_rel_path) return reply.code(404).send({ error: { code: 'not_found', message: 'No picture was supplied for this model.' } });
    reply.header('Content-Type', m.preview_mime ?? 'image/png');
    return reply.send(app.assets.readRaw(m.preview_rel_path));
  });
  s.post('/api/models/products', async (req) => {
    const b = parse(z.object({ modelIds: z.array(z.string()).min(1).max(20), title: z.string().max(120).optional(), cover: z.boolean().optional(), designSystemId: z.string().optional(), marketplaces: z.array(z.string()).optional() }), req.body, 'model pack');
    const { product, version } = createProductFromModels(app, b);
    const batchId = createBatch(app, `Imported — ${product.title}`.slice(0, 120), 'manual');
    addToBatch(app, batchId, version.id);
    startPipeline(app, version.id, { marketplaces: b.marketplaces });
    return { productId: product.id, versionId: version.id, batchId };
  });
}
