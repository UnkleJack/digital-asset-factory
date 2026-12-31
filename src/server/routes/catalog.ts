import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { liveCatalog, liveReport } from '../../engine/catalog/live.ts';

/** The Catalog & checks page (owner, 2026-12-21): the product catalog and the verification report, read live. */
export function registerCatalogRoutes(s: FastifyInstance, { app }: ServerDeps): void {
  s.get('/api/catalog', async () => liveCatalog(app));
  s.get('/api/verification', async () => liveReport(app));
}
