import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { createCustomType, listCustomTypes, previewCustomType, setCustomTypeArchived, updateCustomType } from '../../engine/producttypes/custom.ts';
import { BLOCKS, BLOCK_INFO } from '../../engine/producttypes/recipe.ts';
import { parse, type P } from './util.ts';

/** "Your product types" (owner, 2026-12-05, item 9): build, preview, change and archive product types in the app. */
export function registerCustomTypeRoutes(s: FastifyInstance, { app }: ServerDeps) {
  s.get('/api/custom-types', async () => ({ types: listCustomTypes(app), blocks: BLOCKS.map((b) => ({ id: b, ...BLOCK_INFO[b] })) }));
  s.post('/api/custom-types', async (req) => createCustomType(app, req.body));
  s.put('/api/custom-types/:id', async (req) => updateCustomType(app, (req.params as P).id, req.body));
  s.post('/api/custom-types/:id/archive', async (req) => {
    const { archived } = parse(z.object({ archived: z.boolean() }), req.body, 'archive');
    setCustomTypeArchived(app, (req.params as P).id, archived);
    return { ok: true };
  });
  s.post('/api/custom-types/preview', async (req) => previewCustomType(app, req.body));
}
