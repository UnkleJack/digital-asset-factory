// Product settings on the New product form (owner, 2026-12-05): each type's own settings on tabs, each with a
// hint, pick-lists for known ingredients, and the new ingredients make valid products offline.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { productTypes, describeType, productType } from '../src/engine/producttypes/registry.ts';
import { PARAM_HINTS } from '../src/engine/producttypes/options.ts';
import * as library from '../src/engine/producttypes/library.ts';
import { CLEANING, DEFAULT_CLEANING_ROOMS, WORD_LISTS } from '../src/engine/producttypes/library.ts';
import { unknownWords, dictionaryAvailable } from '../src/engine/qa/spelling.ts';
import { makeContext, deterministic } from './helpers.ts';

test('every type shows each of its own settings on exactly one tab, with a hint', () => {
  for (const t of productTypes()) {
    if (t.id === 'bundle') continue;
    const d = describeType(t);
    const keys = new Set([...Object.keys(d.defaultParams as object), ...Object.keys(d.paramChoices)]);
    const onTabs = d.optionGroups.flatMap((g) => g.keys);
    assert.equal(onTabs.length, new Set(onTabs).size, `${t.id}: a setting is on two tabs`);
    assert.deepEqual(new Set(onTabs), keys, `${t.id}: tabs don't cover its settings`);
    for (const k of keys) assert.ok(PARAM_HINTS[k], `${t.id}: no hint for "${k}"`);
  }
});

test('settings that never showed before now have pick-lists', () => {
  assert.ok(describeType(productType('cleaning-schedule')).paramChoices.rooms.multi);
  assert.ok(describeType(productType('home-inventory')).paramChoices.rooms.allowCustom);
  assert.ok(describeType(productType('word-search')).paramChoices.topic.values.includes('farm'));
});

test('the new ingredients make valid products with no AI', () => {
  const clean = productType('cleaning-schedule');
  const usual = deterministic(clean, makeContext(clean)) as { rooms: { room: string }[] };
  assert.equal(usual.rooms.length, DEFAULT_CLEANING_ROOMS, 'no rooms picked: the usual six');
  const picked = deterministic(clean, makeContext(clean, { params: { rooms: ['Dining room', 'Home office', 'Kids room', 'Garage'] } as never })) as { rooms: { room: string }[] };
  assert.deepEqual(picked.rooms.map((r) => r.room), ['Dining room', 'Home office', 'Kids room', 'Garage']);
  assert.ok(CLEANING.length > DEFAULT_CLEANING_ROOMS);

  const ws = productType('word-search');
  for (const topic of ['farm', 'garden', 'school', 'music', 'travel']) {
    assert.equal(WORD_LISTS[topic].length, 16);
    for (const w of WORD_LISTS[topic]) assert.match(w, /^[A-Z]{3,12}$/, `${topic}: ${w}`);
    const c = deterministic(ws, makeContext(ws, { params: { topic, puzzles: 1 } as never })) as { puzzles: { words: string[] }[] };
    assert.ok(c.puzzles[0].words.every((w) => WORD_LISTS[topic].includes(w)), `${topic} puzzle uses ${topic} words`);
  }
});

// A built-in word the spelling check doesn't know puts a yellow flag on every product that happens to use it, which
// blocks approval until someone ticks "I accept these warnings" (found when ROADTRIP made 1 test run in 14 fail).
test('every built-in ingredient passes the spelling check, so the app never flags its own words', { skip: !dictionaryAvailable() && 'no system dictionary' }, () => {
  const strings = (x: unknown): string[] => (typeof x === 'string' ? [x] : Array.isArray(x) ? x.flatMap(strings) : x && typeof x === 'object' ? Object.values(x).flatMap(strings) : []);
  for (const [name, value] of Object.entries(library)) {
    if (typeof value === 'function') continue;
    assert.deepEqual(unknownWords(strings(value), []), [], `${name} has words the spelling check flags`);
  }
});
