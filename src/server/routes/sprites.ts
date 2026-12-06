import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { createDrawnPack, previewPoses, previewRedraw, readSpritePack } from '../../engine/sprites/studio.ts';
import { POSES } from '../../engine/generation/poses.ts';
import { RETRO_PALETTE, RETRO_RAMPS, SPRITE_STYLES } from '../../engine/generation/sprites.ts';
import { parse, type P } from './util.ts';

/** The sprite studio (owner, 2026-12-06): read a pack, preview a redraw or poses, start a pack from your own drawings. */
export function registerSpriteRoutes(s: FastifyInstance, { app }: ServerDeps) {
  s.get('/api/sprites/palette', async () => ({ palette: RETRO_PALETTE, ramps: RETRO_RAMPS }));
  s.get('/api/versions/:id/sprites', async (req) => readSpritePack(app, (req.params as P).id));
  s.post('/api/versions/:id/sprites/redraw', async (req) => {
    const b = parse(z.object({ index: z.number().int().min(0).max(15), reroll: z.number().int().min(1).max(1_000_000) }), req.body, 'redraw');
    return previewRedraw(app, (req.params as P).id, b.index, b.reroll);
  });
  s.post('/api/sprites/poses', async (req) => {
    const b = parse(z.object({ px: z.string().max(5000), poses: z.array(z.enum(POSES)).min(1).optional() }), req.body, 'poses');
    return previewPoses(b.px, b.poses);
  });
  s.post('/api/sprites/packs', async (req) => {
    const b = parse(z.object({
      title: z.string().max(120).optional(),
      style: z.enum(SPRITE_STYLES),
      pixelScale: z.union([z.literal(1), z.literal(2), z.literal(4), z.literal(8)]).optional(),
      sprites: z.array(z.object({ name: z.string().min(3, 'Each sprite needs a name of at least 3 letters').max(30), px: z.string().max(5000) })).min(1).max(16),
      marketplaces: z.array(z.string()).optional(),
    }), req.body, 'sprite pack');
    return createDrawnPack(app, b);
  });
}
