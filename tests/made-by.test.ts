// Who made it (owner, 2026-12-05: "distinguish AI vs human-made or imported"): AI-made, App-made, Human-made,
// worked out from provenance the factory already records. Reference is the Imports shelf, never a product.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { madeBy, normalizeProvenance } from '../src/engine/provenance/origin.ts';

test('an AI anywhere in the text or the artwork makes it AI-made; listing mockups do not count', () => {
  assert.equal(madeBy({ generator: 'nvidia', model: 'x' }, []), 'ai');
  assert.equal(madeBy({ generator: 'deterministic' }, [{ role: 'source', provenance: { generator: 'openai' } }]), 'ai');
  assert.equal(madeBy({ generator: 'deterministic' }, [{ role: 'listing_image', provenance: { generator: 'openai' } }]), 'app', 'a listing mockup is not the item');
  assert.equal(madeBy(JSON.stringify({ generator: 'groq' }), []), 'ai', 'stored as JSON text');
});

test('an edit keeps the original maker, even when the earlier provenance is stored as JSON text', () => {
  const edited = { generator: 'user_edit', previous: JSON.stringify({ generator: 'anthropic' }) };
  assert.equal(madeBy(edited, []), 'ai');
  assert.equal(madeBy({ generator: 'user_edit', previous: JSON.stringify({ generator: 'deterministic' }) }, []), 'app');
  assert.deepEqual(normalizeProvenance(JSON.stringify(edited)), { generator: 'user_edit', previous: { generator: 'anthropic' } });
});

test("the owner's own imported pictures make it human-made; an imported AI picture (prompt recorded) is AI-made", () => {
  const own = { role: 'source', provenance: { generator: 'imported', sourceTool: 'Procreate' } };
  const aiPic = { role: 'source', provenance: { generator: 'imported', sourceTool: 'Midjourney', prompt: 'a fox in a forest' } };
  assert.equal(madeBy({ generator: 'deterministic' }, [own]), 'human');
  assert.equal(madeBy({ generator: 'deterministic' }, [own, aiPic]), 'ai', 'any AI wins, as in the Etsy disclosure');
});

test('built-in library and procedural art are app-made; nothing recorded at all is app-made, not a guess', () => {
  assert.equal(madeBy({ generator: 'deterministic' }, [{ role: 'source', provenance: { generator: 'procedural-mandala@1' } }]), 'app');
  assert.equal(madeBy(null, []), 'app');
  assert.equal(madeBy('not json', [{ role: 'preview', provenance: '{}' }]), 'app');
});
