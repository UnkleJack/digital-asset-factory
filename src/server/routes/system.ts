// Log off: stops the app server from the app itself (owner, 2026-12-13), so the next start, such as after a
// git pull, runs fresh code. Only from this computer, only with an explicit confirm, and not while jobs are
// running unless the owner says to stop them anyway (an interrupted job is re-queued and starts over next time).
import type { FastifyInstance } from 'fastify';
import type { ServerDeps } from '../app.ts';
import type { RemoteGate } from '../remote.ts';

export interface RunningJob { id: string; type: string; updated_at: string }

/** How long the reply gets to reach the page before the server starts stopping. */
export const LOG_OFF_DELAY_MS = 300;

export function registerSystemRoutes(server: FastifyInstance, deps: ServerDeps, gate: RemoteGate): void {
  const { app } = deps;
  const running = () => app.db.all<RunningJob>("SELECT id, type, updated_at FROM jobs WHERE status = 'running' ORDER BY updated_at");
  const queued = () => Number(app.db.value<number>("SELECT COUNT(*) FROM jobs WHERE status = 'queued'") ?? 0);
  const localOnly = { error: { code: 'local_only', message: 'Log off only works on the computer running the app.' } };

  server.get('/api/system/log-off', async (req, reply) => {
    if (!gate.isLocal(req)) return reply.code(403).send(localOnly);
    return { available: !!deps.logOff, running: running(), queued: queued(), startedAt: deps.startedAt.toISOString() };
  });

  server.post('/api/system/log-off', async (req, reply) => {
    if (!gate.isLocal(req)) return reply.code(403).send(localOnly);
    if (!deps.logOff) return reply.code(501).send({ error: { code: 'not_available', message: 'Log off only works in the running app.' } });
    const body = (req.body ?? {}) as { confirm?: unknown; force?: unknown };
    if (body.confirm !== true) return reply.code(400).send({ error: { code: 'confirm_required', message: 'Confirm the log off first.' } });
    const jobs = running();
    if (jobs.length && body.force !== true) {
      return reply.code(409).send({
        error: { code: 'jobs_running', message: `${jobs.length} job${jobs.length === 1 ? ' is' : 's are'} still running. Wait for ${jobs.length === 1 ? 'it' : 'them'} to finish, or tick "Stop them anyway".` },
        running: jobs,
      });
    }
    app.log.info('Log off requested from the app', { runningJobs: jobs.map((j) => j.type), queued: queued() });
    const logOff = deps.logOff;
    setTimeout(() => logOff(), LOG_OFF_DELAY_MS);
    return { stopping: true, startedAt: deps.startedAt.toISOString(), interrupted: jobs.length };
  });
}
