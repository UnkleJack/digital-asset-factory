// Scheduler robustness (owner, 2026-12-05: "scheduler more robust"): a run whose production job died is closed with
// the reason instead of blocking "Run now" forever, and the scheduler reports when it last looked and any sleep gap.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { bootstrap, type App } from '../src/app/bootstrap.ts';
import { MemorySecretStore } from '../src/config/secrets.ts';
import { createPlan, runPlanNow, reconcileStuckRuns, tick, schedulerHealth } from '../src/scheduler/scheduler.ts';
import { newId } from '../src/core/ids.ts';
import { createBatch } from '../src/engine/approval/batches.ts';
import { tempDir } from './helpers.ts';

let now = new Date('2026-10-20T09:00:00Z');
const clock = { now: () => new Date(now) };
let app: App;
before(() => {
  // No worker: jobs stay where the test puts them.
  app = bootstrap({ dataDir: tempDir(), secrets: new MemorySecretStore(), logConsole: false, pacing: false, clock });
});
after(async () => {
  await app.close();
});

const runStatus = (id: string) => app.db.value<string>('SELECT status FROM plan_runs WHERE id = ?', id);
const runNotes = (id: string) => JSON.parse(app.db.value<string>('SELECT notes FROM plan_runs WHERE id = ?', id) ?? '[]') as string[];

test('a run whose production job failed is closed with the reason, and Run now works again', () => {
  const plan = createPlan(app, { name: 'Stuck', enabled: false, runAt: '06:00', quota: 1, maxCostUsd: 1 });
  const run = runPlanNow(app, plan.id);
  assert.throws(() => runPlanNow(app, plan.id), /already has a run in progress/);
  assert.equal(reconcileStuckRuns(app), 0, 'a queued job is still alive: left alone');
  app.db.run("UPDATE jobs SET status = 'failed', last_error = 'database is locked' WHERE plan_run_id = ?", run);
  assert.equal(reconcileStuckRuns(app), 1);
  assert.equal(runStatus(run), 'failed');
  assert.match(runNotes(run).join(' '), /production job failed: database is locked.*Run now/);
  assert.ok(runPlanNow(app, plan.id), 'Run now is no longer blocked');
  assert.equal(reconcileStuckRuns(app), 0, 'nothing closed twice');
});

test('a run with no job at all is closed only after ten minutes; a run that made a batch is never touched', () => {
  const plan = createPlan(app, { name: 'Orphan', enabled: false, runAt: '06:00', quota: 1, maxCostUsd: 1 });
  const orphan = newId('prn');
  app.db.run("INSERT INTO plan_runs (id, plan_id, slot, trigger, status, created_at) VALUES (?, ?, 'manual:x', 'manual', 'pending', ?)", orphan, plan.id, now.toISOString());
  assert.equal(reconcileStuckRuns(app), 0, 'just started: its job may still be on the way');
  now = new Date(now.getTime() + 11 * 60_000);
  assert.equal(reconcileStuckRuns(app), 1);
  assert.match(runNotes(orphan).join(' '), /production job is missing/);
  const withBatch = newId('prn');
  app.db.run("INSERT INTO plan_runs (id, plan_id, slot, trigger, status, batch_id, created_at) VALUES (?, ?, 'manual:y', 'manual', 'running', ?, ?)", withBatch, plan.id, createBatch(app, 'Made by a run', 'scheduler'), '2026-01-01T00:00:00Z');
  reconcileStuckRuns(app);
  assert.equal(runStatus(withBatch), 'running', "its products decide how it ends");
});

test('the scheduler says when it last looked, and notices a long gap (computer asleep)', () => {
  tick(app);
  const first = schedulerHealth(app);
  assert.equal(first.lastTickAt, now.toISOString());
  assert.equal(typeof first.tickSeconds, 'number');
  now = new Date(now.getTime() + 3 * 3_600_000);
  tick(app);
  const after = schedulerHealth(app);
  assert.equal(after.lastGapMinutes, 180);
  assert.equal(after.lastWakeAt, now.toISOString());
});
