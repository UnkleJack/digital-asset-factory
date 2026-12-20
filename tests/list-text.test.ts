import { test } from 'node:test';
import assert from 'node:assert/strict';
import { listTextFor, parseListText } from '../web/src/listText.ts';
import { unknownWords, dictionaryAvailable } from '../src/engine/qa/spelling.ts';

test('list boxes: Enter and spaces stay in the box while typing; the saved list is cleaned', () => {
  // Typing "etsy", Enter, then "creative market" one key at a time.
  let box = '';
  let saved: string[] = [];
  for (const key of 'etsy\ncreative market') {
    box += key;
    saved = parseListText(box);
    box = listTextFor(box, saved); // what the box shows after the key
  }
  assert.equal(box, 'etsy\ncreative market');
  assert.deepEqual(saved, ['etsy', 'creative market']);
  // A fresh Enter or a trailing space is kept in the box but not in the saved list.
  assert.equal(listTextFor('etsy\n', parseListText('etsy\n')), 'etsy\n');
  assert.equal(listTextFor('creative ', parseListText('creative ')), 'creative ');
  assert.deepEqual(parseListText('  a \n\n b\n'), ['a', 'b']);
});

test('list boxes: a new saved list from outside (load, Reset to defaults) replaces the box', () => {
  assert.equal(listTextFor('my words\n', ['etsy', 'gumroad']), 'etsy\ngumroad');
  assert.equal(listTextFor('', ["you'd,etsy"]), "you'd,etsy");
});

test('spelling allowlist: a line with commas still counts as separate words', { skip: !dictionaryAvailable() && 'no system dictionary' }, () => {
  assert.deepEqual(unknownWords(['Plan your weeek with this calendr'], ['weeek,calendr']), []);
  assert.deepEqual(unknownWords(['Plan your weeek with this calendr'], ['weeek, calendr']), []);
  assert.deepEqual(unknownWords(['Plan your weeek with this calendr'], ['weeek']), ['calendr']);
});
