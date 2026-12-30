import { createReadStream, createWriteStream, rmSync } from 'node:fs';
import { basename, extname, join } from 'node:path';
import { Transform, type Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import type { FastifyInstance } from 'fastify';
import { z } from 'zod';
import type { ServerDeps } from '../app.ts';
import { AppError, validation } from '../../core/errors.ts';
import { newId } from '../../core/ids.ts';
import { getProduct } from '../../db/repos.ts';
import { audit } from '../../logging/logger.ts';
import { recordStore } from '../../engine/records/store.ts';
import { HUMAN_ACTIONS } from '../../engine/records/types.ts';
import { addCorrection, addHumanStep, addRecordFile, picturesOfVersion, setOwnFields, suggestedSteps, unrecordedPictures } from '../../engine/records/service.ts';
import { BOOK_CHOICES, addBookChoice, bookOf } from '../../engine/records/books.ts';
import { backfillPreview, backfillState, startBackfill } from '../../engine/records/backfill.ts';
import { claimSummary } from '../../engine/records/claim.ts';
import { parse, type P, type Q } from './util.ts';

/** A layered working file can be far bigger than anything else sent to the app. */
const MAX_UPLOAD = 500 * 1024 * 1024;
const SHOWN: Record<string, string> = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp', '.svg': 'image/svg+xml', '.pdf': 'application/pdf' };
/** Where the owner can put a file. What the machine made and what was imported is only ever written by the app. */
const OWN_FOLDERS = ['sketch', 'edits', 'final', 'paperwork'] as const;

/** Authorship records (owner, 2026-12-28; src/engine/records/). Human steps come only from here, pressed on screen. */
export function registerRecordRoutes(s: FastifyInstance, { app }: ServerDeps): void {
  const store = recordStore(app);
  const detail = (id: string) => {
    const record = store.read(id);
    return { record, suggested: suggestedSteps(record), summary: claimSummary(record) };
  };

  s.get('/api/records/product/:productId', async (req) => {
    const product = getProduct(app.db, (req.params as P).productId!);
    const ids = new Set(app.db.all<{ id: string }>('SELECT id FROM image_records WHERE product_id = ? UNION SELECT record_id FROM image_record_links WHERE product_id = ?', product.id, product.id).map((r) => r.id));
    if (product.current_version_id) for (const p of picturesOfVersion(app, product.current_version_id)) ids.add(p.recordId);
    const records = [...ids].sort((a, b) => Number(a.slice(4)) - Number(b.slice(4))).map((id) => {
      const r = store.read(id);
      const pictures = Object.keys(r.file_hashes).filter((f) => SHOWN[extname(f)]?.startsWith('image/'));
      return {
        id, slot: r.slot, kept: r.decision.kept, why: r.decision.why, machineSteps: r.machine_steps.length, humanSteps: r.human_steps.length,
        waiting: suggestedSteps(r).length, firstPublished: r.publication.first_published,
        picture: (pictures.includes(r.final_file) ? r.final_file : r.used_in.at(-1)?.file) || pictures.at(-1) || null,
      };
    });
    return { records, book: bookOf(app, product.id), unrecorded: unrecordedPictures(app).filter((a) => a.product_id === product.id).length, yourName: app.settings.get('records').yourName };
  });

  s.post('/api/records/product/:productId/choices', async (req) => {
    const b = parse(z.object({ who: z.string().max(200), what: z.enum(BOOK_CHOICES), note: z.string().max(4000) }), req.body, 'choice');
    return addBookChoice(app, (req.params as P).productId!, b);
  });

  // Pictures from before records existed: a list to look at, then a separate press that makes the records.
  s.get('/api/records/old', async () => ({ preview: backfillPreview(app), state: backfillState(app) }));
  s.post('/api/records/old', async (req) => {
    const { seen } = parse(z.object({ seen: z.number().int().min(1) }), req.body, 'request');
    void startBackfill(app, { seen });
    audit(app.db, 'user', 'records.filled_in', 'records', 'old-pictures', { pictures: seen });
    return backfillState(app);
  });

  s.get('/api/records/:id', async (req) => detail((req.params as P).id!));
  s.get('/api/records/:id/check', async (req) => store.check((req.params as P).id!));

  s.patch('/api/records/:id', async (req) => {
    const id = (req.params as P).id!;
    const text = z.string().max(2000).optional();
    setOwnFields(app, id, parse(z.object({ registration: text, first_published: text, ai_label: text }).strict(), req.body, 'record'));
    return detail(id);
  });

  s.post('/api/records/:id/steps', async (req) => {
    const id = (req.params as P).id!;
    addHumanStep(app, id, parse(z.object({ who: z.string().max(200), action: z.enum(HUMAN_ACTIONS), before_file: z.string().max(300).default(''), after_file: z.string().max(300), what_changed: z.string().max(4000) }), req.body, 'step'));
    return detail(id);
  });

  s.post('/api/records/:id/corrections', async (req) => {
    const id = (req.params as P).id!;
    const b = parse(z.object({ step: z.number().int().min(1), note: z.string().max(4000) }), req.body, 'correction');
    addCorrection(app, id, b.step, b.note);
    return detail(id);
  });

  s.get('/api/records/:id/file', async (req, reply) => {
    const wanted = (req.query as Q).name ?? '';
    const file = store.fileOf((req.params as P).id!, wanted);
    const mime = SHOWN[extname(file).toLowerCase()];
    const download = (req.query as Q).download === '1' || !mime;
    reply.header('Content-Type', mime ?? 'application/octet-stream');
    reply.header('Content-Disposition', `${download ? 'attachment' : 'inline'}; filename="${(req.params as P).id}-${basename(file).replace(/[^A-Za-z0-9._-]/g, '_')}"`);
    // Locked down like every product file (routes/products.ts): an uploaded picture can't run anything.
    reply.header('Content-Security-Policy', "default-src 'none'; style-src 'unsafe-inline'; img-src data:; sandbox");
    reply.header('Cache-Control', 'private, max-age=60');
    return reply.send(createReadStream(file));
  });

  // The file is the whole body and goes straight to disk, so a 300 MB working file never sits in memory as text.
  s.addContentTypeParser('application/octet-stream', (_req, body, done) => done(null, body));
  s.post('/api/records/:id/files', { bodyLimit: MAX_UPLOAD }, async (req) => {
    const id = (req.params as P).id!;
    const q = parse(z.object({ folder: z.enum(OWN_FOLDERS), name: z.string().min(1).max(300), note: z.string().max(2000).default('') }), req.query, 'file');
    store.read(id);
    const body = req.body as Readable | undefined;
    if (typeof body?.pipe !== 'function') throw validation('No file arrived.');
    const tmp = join(app.paths.tmpDir, `record-upload-${newId('up')}`);
    let size = 0;
    const count = new Transform({
      transform(chunk: Buffer, _enc, done) {
        size += chunk.length;
        done(size > MAX_UPLOAD ? new AppError('too_big', `That file is over ${MAX_UPLOAD / 1048576} MB. Save a smaller copy and add that.`, { httpStatus: 413 }) : null, chunk);
      },
    });
    try {
      await pipeline(body, count, createWriteStream(tmp));
      if (!size) throw validation('That file is empty.');
      const { file, inProduct } = addRecordFile(app, id, q.folder, q.name, { path: tmp }, q.note);
      return { file, inProduct, ...detail(id) };
    } finally {
      rmSync(tmp, { force: true });
    }
  });
}
