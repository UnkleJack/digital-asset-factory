// Design studio (owner, 2026-12-05: "design systems interactive"): generated palettes are always readable in print,
// and every one is a valid design system.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { MOODS, contrast, hexToHsl, hslToHex, paletteFrom } from '../web/src/designStudio.ts';
import { DesignTokensSchema, BUILTIN_DESIGN_SYSTEMS } from '../src/engine/templates/library.ts';

test('colour maths round-trips', () => {
  for (const hex of ['#7d9b76', '#14213d', '#fc7a57', '#b48ead']) {
    const [h, s, l] = hexToHsl(hex);
    const back = hslToHex(h, s, l);
    const diff = [1, 3, 5].map((i) => Math.abs(parseInt(back.slice(i, i + 2), 16) - parseInt(hex.slice(i, i + 2), 16)));
    assert.ok(Math.max(...diff) <= 1, `${hex} → ${back}`);
  }
});

test('every generated palette reads well on paper, from any starting colour and mood, and is a valid design', () => {
  const starts = ['#ff0000', '#ffff00', '#00ff00', '#00ffff', '#0000ff', '#ff00ff', '#ffffff', '#000000', '#808080', '#c9a66b'];
  const base = BUILTIN_DESIGN_SYSTEMS[0].tokens;
  for (const s of starts) {
    for (const m of MOODS) {
      const p = paletteFrom(s, m.id);
      assert.ok(contrast(p.ink, p.paper) >= 7, `${s} ${m.id}: ink on paper ${contrast(p.ink, p.paper).toFixed(1)}`);
      assert.ok(contrast(p.primary, p.paper) >= 3, `${s} ${m.id}: main colour on paper ${contrast(p.primary, p.paper).toFixed(1)}`);
      assert.ok(DesignTokensSchema.safeParse({ ...base, palette: p }).success, `${s} ${m.id}: valid tokens`);
    }
  }
});
