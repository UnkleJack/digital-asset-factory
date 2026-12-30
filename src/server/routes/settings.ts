import { z } from 'zod';
import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { join } from 'node:path';
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import { SETTINGS_KEYS, type SettingsKey } from '../../config/settings.ts';
import { assertSecretName, SECRET_NAMES } from '../../config/secrets.ts';
import { structuredCall } from '../../engine/generation/service.ts';
import { listBackups, backupContents, deleteOldBackup } from '../../ops/backup.ts';
import { autoBackupStatus, runBackup } from '../../ops/autoBackup.ts';
import { validation } from '../../core/errors.ts';
import { errorMessage } from '../../core/errors.ts';
import { audit, type Level } from '../../logging/logger.ts';
import { pngSize, SECRET_KEY_LINKS } from '../../engine/generation/providers.ts';
import { int, parse, type Q, type P } from './util.ts';
import { machineName } from '../../config/machine.ts';
import { encodePng } from '../../storage/thumbnail.ts';
import { resolveChromePath } from '../../config/chrome.ts';
import { checkFreeAis, latestChecks } from '../../engine/generation/aiCheck.ts';
import { comparePlan, comparisonView, pickSide, startComparison, stopComparison } from '../../engine/generation/thinkingCompare.ts';

export function registerSettingsRoutes(s: FastifyInstance, { app }: ServerDeps): void {
  s.get('/api/settings', async () => ({ settings: app.settings.all(), sections: SETTINGS_KEYS, machine: machineName(app) }));
  s.patch('/api/settings/:section', async (req) => {
    const section = (req.params as P).section as SettingsKey;
    if (!SETTINGS_KEYS.includes(section)) throw validation(`Unknown settings section ${section}`);
    const value = app.settings.update(section, req.body);
    audit(app.db, 'user', 'settings.updated', 'settings', section, { keys: Object.keys((req.body as object) ?? {}) });
    if (section === 'rendering') await app.rebuildRenderer();
    return value;
  });
  s.post('/api/settings/:section/reset', async (req) => {
    const section = (req.params as P).section as SettingsKey;
    if (!SETTINGS_KEYS.includes(section)) throw validation(`Unknown settings section ${section}`);
    const value = app.settings.reset(section);
    audit(app.db, 'user', 'settings.reset', 'settings', section, {});
    if (section === 'rendering') await app.rebuildRenderer();
    return value;
  });

  s.get('/api/secrets', async () => ({
    store: app.secrets.kind,
    secrets: (await app.secrets.status()).map((x) => ({ ...x, keyUrl: SECRET_KEY_LINKS[x.name]?.url ?? null, keyIsFree: SECRET_KEY_LINKS[x.name]?.free ?? false })),
  }));
  s.put('/api/secrets/:name', async (req) => {
    const name = (req.params as P).name;
    assertSecretName(name);
    if (name === 'remote_access_token') throw validation('Make a remote access token in Settings → System on the computer running the app.');
    const { value } = parse(z.object({ value: z.string().trim().min(8).max(4096) }), req.body, 'secret');
    // Google shows app passwords in four groups of four letters; the spaces aren't part of it.
    await app.secrets.set(name, name === 'smtp_password' ? value.replace(/\s+/g, '') : value);
    audit(app.db, 'user', 'secret.set', 'secret', name, {});
    return { name, configured: true };
  });
  s.delete('/api/secrets/:name', async (req) => {
    const name = (req.params as P).name;
    assertSecretName(name);
    if (name === 'remote_access_token') throw validation('Turn remote access off in Settings → System instead.');
    await app.secrets.delete(name);
    audit(app.db, 'user', 'secret.deleted', 'secret', name, {});
    return { name, configured: false };
  });

  s.post('/api/providers/test', async (req) => {
    const { provider } = parse(z.object({ provider: z.enum(['text', 'image', 'vision']) }), req.body, 'provider test');
    const started = Date.now();
    try {
      if (provider === 'vision') {
        // A white square with a red square in the middle. A model that really reads pictures says "red".
        const vision = app.providers.vision;
        const st = vision ? await vision.status() : { ready: false as const, why: 'No picture-reading AI is set up.' };
        if (!vision || !st.ready) return { ok: false, provider: 'vision', ms: 0, error: st.ready ? 'No picture-reading AI is set up.' : st.why };
        const size = 96, data = new Uint8Array(size * size * 3).fill(255);
        for (let y = 32; y < 64; y++) for (let x = 32; x < 64; x++) { const i = (y * size + x) * 3; data[i] = 220; data[i + 1] = 30; data[i + 2] = 30; }
        const r = await vision.describe({ system: 'You describe pictures briefly.', prompt: 'What colour is the square in the middle of this picture? Answer in five words or fewer.', images: [encodePng({ width: size, height: size, channels: 3, data })], maxTokens: 50 });
        const saw = /red/i.test(r.text);
        audit(app.db, 'user', 'provider.tested', 'provider', `vision:${r.provider}`, { ok: saw });
        return saw
          ? { ok: true, provider: r.provider, model: r.model, ms: Date.now() - started, note: `A real picture was sent and the model answered "${r.text.slice(0, 80)}".` }
          : { ok: false, provider: r.provider, model: r.model, ms: Date.now() - started, error: `The model answered "${r.text.slice(0, 120)}" for a red square, so it may not be reading the picture. Try another model.` };
      }
      if (provider === 'text') {
        const selected = app.settings.get('generation').textProvider;
        if (selected === 'deterministic') return { ok: false, provider: selected, ms: 0, error: 'Text generation is set to "deterministic" in Settings → AI → Generation; there is no API to test. Pick a provider there first.' };
        const r = await structuredCall(app, { purpose: 'provider-test', schema: z.object({ ok: z.boolean(), word: z.string() }), system: 'Reply with the requested JSON only.', prompt: 'Return ok=true and word="ready".', maxTokens: 2000, trace: {} });
        const servedBy = r.provenance.generator;
        audit(app.db, 'user', 'provider.tested', 'provider', servedBy, { ok: true, selected });
        return { ok: true, provider: servedBy, model: r.provenance.model, ...(servedBy !== selected && { warning: `${selected} did not answer; the backup provider ${servedBy} did. Check the ${selected} key or its limits.` }), ms: Date.now() - started, note: 'A real API call was made and its structured output validated.' };
      }
      const selected = app.settings.get('generation').imageProvider;
      const img = await app.providers.image.generateImage({ prompt: 'A simple black outline of a circle on a white background, coloring book line art.', size: 'square' });
      const servedBy = img.provider ?? app.providers.image.id;
      audit(app.db, 'user', 'provider.tested', 'provider', servedBy, { ok: true, selected });
      return { ok: true, provider: servedBy, model: img.model, ms: Date.now() - started, dims: pngSize(img.png), ...(servedBy !== selected && { warning: `${selected} did not answer; the backup provider ${servedBy} did.` }), note: 'A real image was generated and validated.' };
    } catch (err) {
      audit(app.db, 'user', 'provider.tested', 'provider', provider, { ok: false });
      return { ok: false, provider, ms: Date.now() - started, error: errorMessage(err) };
    }
  });

  // "Check ComfyUI": is it running, on what, and does it have every model and node the workflows ask for. Makes no picture.
  s.post('/api/comfyui/check', async () => {
    const comfy = app.providers.comfy;
    if (!comfy) return { reachable: false, why: 'ComfyUI is not set up in this copy of the app.', workflows: [] };
    const status = await comfy.status();
    if (!status.reachable) return { ...status, workflows: [] };
    const workflows = [];
    for (const id of ['scratch', 'reference', 'cleanup'] as const) {
      workflows.push({ id, problems: await comfy.missing(id).catch((err) => [errorMessage(err)]) });
    }
    return { ...status, workflows };
  });

  // "Check the free AIs": one real call each, results kept so Settings shows when each last worked.
  s.get('/api/ai/checks', async () => latestChecks(app));
  s.post('/api/ai/checks', async (req) => {
    const { only } = parse(z.object({ only: z.enum(['image', 'vision']).optional() }), req.body ?? {}, 'AI check');
    try {
      const rows = await checkFreeAis(app, only);
      audit(app.db, 'user', 'ai.checked', 'provider', only ?? 'all', { ok: rows.filter((r) => r.ok).length, of: rows.length });
    } catch (err) {
      throw validation(errorMessage(err));
    }
    return latestChecks(app);
  });

  // "Compare thinking": the same products written with NVIDIA's thinking on and off (or low), judged blind.
  s.get('/api/ai/compare-thinking', async () => ({ comparison: comparisonView(app), plan: await comparePlan(app) }));
  s.post('/api/ai/compare-thinking/stop', async () => { stopComparison(app); return { comparison: comparisonView(app) }; });
  s.post('/api/ai/compare-thinking', async (req) => {
    const { against } = parse(z.object({ against: z.enum(['low', 'off']) }), req.body, 'thinking comparison');
    const { id } = await startComparison(app, against);
    audit(app.db, 'user', 'ai.compared', 'provider', 'nvidia', { against, id });
    return { comparison: comparisonView(app) };
  });
  s.post('/api/ai/compare-thinking/pick', async (req) => {
    const b = parse(z.object({ id: z.string(), pairId: z.string(), pick: z.enum(['a', 'b', 'same']) }), req.body, 'pick');
    pickSide(app, b.id, b.pairId, b.pick);
    return { comparison: comparisonView(app) };
  });

  s.get('/api/logs', async (req) => {
    const q = req.query as Q;
    const level = (['debug', 'info', 'warn', 'error'].includes(q.level ?? '') ? q.level : undefined) as Level | undefined;
    const recent = app.log.recent(int(q.limit, 200, 1, 1000), level);
    if (recent.length || q.file !== '1') return { source: 'memory', entries: recent };
    const files = existsSync(app.paths.logsDir) ? readdirSync(app.paths.logsDir).filter((f) => f.endsWith('.jsonl')).sort().reverse() : [];
    const lines = files.length ? readFileSync(join(app.paths.logsDir, files[0]), 'utf8').trim().split('\n').slice(-int(q.limit, 200, 1, 1000)).reverse() : [];
    return { source: files[0] ?? null, entries: lines.map((l) => { try { return JSON.parse(l); } catch { return { msg: l }; } }) };
  });
  s.get('/api/audit', async (req) => {
    const q = req.query as Q;
    return app.db.all(`SELECT * FROM audit_events ${q.entityId ? 'WHERE entity_id = ?' : ''} ORDER BY at DESC LIMIT ?`, ...(q.entityId ? [q.entityId] : []), int(q.limit, 200, 1, 1000));
  });

  const backupFolder = () => app.settings.get('backups').folder;
  s.get('/api/backups', async () => listBackups(app.paths, backupFolder()));
  s.get('/api/backups/status', async () => autoBackupStatus(app));
  s.get('/api/backups/:name/contents', async (req) => backupContents(app.paths, (req.params as { name: string }).name, backupFolder()));
  s.delete('/api/backups/:name', async (req) => {
    const r = deleteOldBackup(app.paths, (req.params as { name: string }).name);
    audit(app.db, 'user', 'backup.deleted', 'backup', r.deleted, { freedBytes: r.freedBytes });
    return r;
  });
  s.post('/api/backups', async () => {
    const info = await runBackup(app);
    audit(app.db, 'user', 'backup.created', 'backup', info.name, { bytes: info.bytes });
    return info;
  });

  s.get('/api/system', async () => ({
    node: process.version,
    platform: `${process.platform} ${process.arch}`,
    dataDir: app.paths.dataDir,
    secretStore: app.secrets.kind,
    secretNames: SECRET_NAMES,
    chrome: { path: resolveChromePath(app.settings.get('rendering').chromePath), auto: !app.settings.get('rendering').chromePath, available: app.renderer.available() },
    schema: app.db.all('SELECT version, name, applied_at FROM schema_migrations ORDER BY version'),
    counts: { products: app.db.value('SELECT count(*) FROM products'), assets: app.db.value('SELECT count(*) FROM assets'), jobs: app.db.value('SELECT count(*) FROM jobs') },
  }));
}
