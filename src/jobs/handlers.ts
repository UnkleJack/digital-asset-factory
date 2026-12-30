import type { Handler } from './worker.ts';
import type { JobType } from './queue.ts';
import { runStage, onStageFailedFinal, STAGES } from './pipeline.ts';
import { Worker } from './worker.ts';
import type { AppContext } from '../app/context.ts';
import { addPlanRunNote } from '../scheduler/runs.ts';
import { structureIdeaJob } from '../engine/ideas/service.ts';
import { buildFromJob } from '../engine/references/buildFrom.ts';
import { recheckInvalidListings } from '../engine/listing/recheck.ts';

export function createWorker(app: AppContext, extra: Partial<Record<JobType, Handler>> = {}): Worker {
  const handlers: Partial<Record<JobType, Handler>> = { ...extra };
  for (const s of STAGES) handlers[s] = runStage;
  handlers.recheck_listings ??= (a) => recheckInvalidListings(a, 'user');
  handlers.structure_idea ??= (a, job) => structureIdeaJob(a, String((job.payload as { ideaId?: string }).ideaId));
  handlers.build_from_picture ??= buildFromJob;
  return new Worker(app, handlers, {
    onFinalFailure: (a, job, message) => {
      if (STAGES.includes(job.type)) onStageFailedFinal(a, job, message);
      else if (job.type === 'run_production_plan' && job.plan_run_id) {
        a.db.update('plan_runs', job.plan_run_id, { status: 'failed', finished_at: new Date().toISOString() });
        addPlanRunNote(a, job.plan_run_id, `Run failed: ${message}`);
      }
    },
  });
}
