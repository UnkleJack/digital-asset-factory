// The plain-words notes on Fix and To do (owner, 2026-12-26: "a better explained note to what's going on when things
// get kicked back"). Every failure the app records has to come out as what happened, why and what to do, and a message it
// doesn't know must be shown as unknown instead of explained away (Constitution 5.2).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { QA_CHECKS } from '../web/src/explain.ts';
import { explain, explainCheck, explainStop, groupByProduct, remakeState, stepName, REASON_LABEL } from '../web/src/kickback.ts';
import { quietLines, todoLines, type Todo } from '../web/src/todo.ts';
import { onPages } from '../src/engine/qa/service.ts';

const facts = (over: object) => ({ status: 'qa_failed', reason: 'qa_failed', notes: '', error: null, problems: [], job: null, ...over });

test('every automatic check has a plain reason and something to do', () => {
  for (const code of Object.keys(QA_CHECKS)) {
    const e = explainCheck({ check: code, severity: 'hard', message: 'Something.' });
    assert.ok(e.why.length > 10 && e.todo.length > 5, code);
    assert.doesNotMatch(`${e.why} ${e.todo}`, /undefined|NaN|\[object/, code);
  }
});

test('a check that stopped it names the page and offers the button that fixes it', () => {
  const k = explain(facts({ problems: [{ check: 'layout_overflow', severity: 'hard', message: `2 element(s) have clipped or overflowing content${onPages([{ page: 2 }, { page: 2 }])}` }] }));
  assert.equal(k.tone, 'check');
  assert.match(k.label, /Stopped by a check/);
  assert.match(k.why[0]!, /page 3/);
  assert.equal(k.others.includes(k.primary), false, 'the first button is not offered twice');
  assert.match(k.technical[0]!, /layout_overflow \(failed\)/);
  assert.equal(onPages([]), '');
  assert.equal(onPages(Array.from({ length: 8 }, (_, i) => ({ page: i }))), ' on pages 1, 2, 3, 4, 5, 6 and more');
});

test('a listing that breaks a shop rule says which shop, which field and by how much', () => {
  const e = explainCheck({ check: 'listing_rules:etsy', severity: 'hard', message: 'title — must be 1-140 characters (now 153)' });
  assert.match(e.why, /Etsy title is 13 characters too long \(153 of 140\)/);
  assert.equal(e.fix, 'listing');
});

test('a step that gave up says which step, why, and how many tries it took', () => {
  const k = explain(facts({ status: 'failed', reason: 'failed', job: { type: 'generate_content', attempts: 4, maxAttempts: 4, error: 'nvidia: HTTP 429 Too Many Requests' } }));
  assert.equal(k.what, 'The factory stopped while writing the words.');
  assert.match(k.why[0]!, /NVIDIA.*too busy.*tried 4 times/);
  assert.equal(k.primary, 'retry');
  // With no job on record there is nothing to try again, so it offers a remake instead.
  assert.equal(explain(facts({ status: 'failed', reason: 'failed', error: 'render: Interrupted by a restart' })).primary, 'fresh');
});

test('an error it does not know is called unknown, and the exact message is kept', () => {
  const s = explainStop('Zorblatt 7 collapsed');
  assert.match(s.why, /no plain explanation for yet/);
  assert.deepEqual(explain(facts({ reason: 'failed', status: 'failed', error: 'render: Zorblatt 7 collapsed' })).technical, ['render: Zorblatt 7 collapsed']);
  assert.match(explain(facts({})).why[0]!, /aren't on record/);
});

test('your own decisions show your note, or say there was none', () => {
  assert.deepEqual(explain(facts({ reason: 'rejected', status: 'rejected', notes: 'too plain' })).why, ['Your note: "too plain"']);
  assert.deepEqual(explain(facts({ reason: 'rejected', status: 'rejected' })).why, ["You didn't leave a note."]);
  assert.equal(explain(facts({ reason: 'rejected', status: 'rejected', startedOver: true })).primary, 'startfresh');
  for (const reason of Object.keys(REASON_LABEL)) assert.ok(explain(facts({ reason })).label);
});

test('one card per product; it leaves "needs you" once a newer version exists', () => {
  const g = groupByProduct([
    { productId: 'a', versionNo: 1, current: false }, { productId: 'a', versionNo: 2, current: true },
    { productId: 'b', versionNo: 1, current: false },
  ]);
  assert.deepEqual(g.map((x) => [x.productId, x.main.versionNo, x.earlier.length, x.where]), [['a', 2, 1, 'you'], ['b', 1, 0, 'remaking']]);
  assert.match(remakeState({ versionNo: 3, status: 'in_progress', setAside: false }).text, /v3 is being made right now/);
  assert.equal(remakeState({ versionNo: 3, status: 'ready', setAside: false }).ready, true);
  assert.equal(stepName('package'), 'packing the files');
  assert.equal(stepName('something_new'), 'something new', 'an unknown step keeps its own name');
});

test('To do lists only what is waiting, most urgent first, in words that match the count', () => {
  const t: Todo = {
    review: { waiting: 1, withWarnings: 1, onHold: 0 }, earlierWarnings: 0,
    fix: { needsYou: 3, remaking: 1, stoppedByCheck: 1, couldntFinish: 0, rejected: 2 },
    packs: { filling: 2, full: 1, size: 6, autoBuild: true, notInOne: 0 },
    listings: { approvedNotPosted: 0, locked: true }, ideas: { open: 0, needType: 0 },
  };
  const lines = todoLines(t, 1);
  assert.deepEqual(lines.map((l) => l.to), ['/publishing', '/batches', '/rework'], 'zero lines are left out');
  assert.equal(lines[1]!.text, '1 product is waiting for your OK');
  assert.match(lines[2]!.sub, /1 was stopped by a check, 2 you turned down/);
  assert.ok(todoLines({ ...t, packs: { ...t.packs, autoBuild: false } }, 0).some((l) => l.to === '/packing'), 'a full pack only needs you when packs are not finished by themselves');
  assert.deepEqual(quietLines(t).map((l) => l.n), [1, 2]);
});
