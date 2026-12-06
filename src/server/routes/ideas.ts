import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { saveIdea, listIdeas, makeIdea, discardIdea, IDEA_MAX } from '../../engine/ideas/service.ts';
import { parse, type P, type Q } from './util.ts';

/** The idea inbox (owner, 2026-12-05): save an idea instantly, make it into a product in the background. */
export function registerIdeaRoutes(s: FastifyInstance, { app }: ServerDeps): void {
  s.get('/api/ideas', async (req) => listIdeas(app, { includeDone: (req.query as Q).all === '1' }));
  s.post('/api/ideas', async (req) => {
    const b = parse(z.object({ text: z.string().max(IDEA_MAX), productType: z.string().nullable().optional(), params: z.record(z.string(), z.unknown()).nullable().optional() }), req.body, 'idea');
    return saveIdea(app, b);
  });
  s.post('/api/ideas/:id/make', async (req) => {
    const b = parse(z.object({ productType: z.string().optional(), marketplaces: z.array(z.string()).optional() }), req.body ?? {}, 'make idea');
    return makeIdea(app, (req.params as P).id, b.productType, b.marketplaces);
  });
  s.delete('/api/ideas/:id', async (req) => {
    discardIdea(app, (req.params as P).id);
    return { ok: true };
  });
}
