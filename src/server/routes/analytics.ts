import { z } from 'zod';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { metrics, addPerformance, importPerformanceCsv, generateRecommendations, decideRecommendation, listRecommendations, undoDismiss, suggestionChoices } from '../../engine/analytics/service.ts';
import { submitWithReason } from '../../engine/approval/reasonQueue.ts';
import { parse, type Q, type P } from './util.ts';
import { MARKETPLACES } from '../../core/marketplaces.ts';

export function registerAnalyticsRoutes(s: FastifyInstance, { app }: ServerDeps): void {
  s.get('/api/analytics', async () => metrics(app));
  s.post('/api/analytics/entries', async (req) => ({ id: addPerformance(app, req.body) }));
  s.post('/api/analytics/import', async (req) => {
    const b = parse(z.object({ filename: z.string().min(1).max(200), content: z.string().min(1).max(20_000_000), marketplace: z.enum(MARKETPLACES) }), req.body, 'import');
    return importPerformanceCsv(app, b.filename, b.content, b.marketplace);
  });
  s.get('/api/recommendations', async (req) => listRecommendations(app, ['open', 'accepted', 'dismissed'].includes(String((req.query as Q).status)) ? String((req.query as Q).status) : undefined));
  s.post('/api/recommendations/refresh', async () => generateRecommendations(app));
  s.post('/api/recommendations/:id/decision', async (req) => {
    const { status, reason } = parse(z.object({ status: z.enum(['accepted', 'dismissed']), reason: z.string().max(1000).optional() }), req.body, 'decision');
    const id = (req.params as P).id;
    // A dismissal's reason is optional (owner, 2026-12-09). When one is given it is checked by the AI first,
    // like every other reason box, and waits in line while the AI can't be reached.
    if (status === 'dismissed' && reason?.trim()) {
      const r = await submitWithReason(app, { action: 'rec_dismiss', recId: id, notes: reason });
      return r.queued ? { ok: true, queued: true, message: r.message, action: { kind: 'none' } } : { ok: true, ...(r.result as object) };
    }
    return { ok: true, ...decideRecommendation(app, id, status) };
  });
  // What the AI is told about the owner's Accept/Dismiss choices (Notes for the AI page).
  s.get('/api/ai-notes/suggestions', async () => suggestionChoices(app));
  s.post('/api/recommendations/:id/undo', async (req) => {
    undoDismiss(app, (req.params as P).id);
    return { ok: true };
  });
}
