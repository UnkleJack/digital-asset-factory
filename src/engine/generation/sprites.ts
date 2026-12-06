// Procedural 2D pixel sprites (owner, 2026-12-05: "2D sprites for Unity"; decided: 2D sprites as the first coded custom
// type). Each sprite comes from a shape template for its kind, mirrored left to right, filled at random from its
// seed, outlined, then shaded top-lit. Same seed, same sprite, every time. Original code; the templates are our own.
import { blank, type Rgba } from './png.ts';

export const SPRITE_KINDS = ['creature', 'ship', 'potion', 'robot', 'gem'] as const;
export type SpriteKind = (typeof SPRITE_KINDS)[number];

/** The art is 12 × 12 inside a 16 × 16 cell, leaving room for the outline. */
export const SPRITE_CELL = 16;
const ART = 12;
const PAD = 2;

// Half templates, 12 rows × 6 columns, mirrored into 12 columns.
//   .  always empty      ?  body half the time      #  always body
//   *  body, half the time in the accent colour      o  an eye or window (light)
const TEMPLATES: Record<SpriteKind, string[]> = {
  creature: ['......', '....??', '...?##', '..?#o#', '..?###', '.??##*', '?###**', '?##?##', '..##.#', '..#..#', '.??.??', '......'],
  ship: ['.....#', '.....#', '....?#', '....##', '...?#o', '..?##*', '.?###*', '?####*', '?##??#', '?#...#', '......', '......'],
  potion: ['......', '....##', '....?#', '....##', '...?##', '..?***', '.?****', '.?****', '.?****', '..?***', '...###', '......'],
  robot: ['.....#', '...###', '..?#o#', '..####', '...?##', '.?####', '?#*###', '?#*###', '.?####', '..#..#', '..#..#', '.##.##'],
  gem: ['......', '...###', '..?*##', '.?**##', '?***##', '?**###', '.?####', '..?###', '...?##', '....?#', '.....#', '......'],
};

/** A small, fast, seeded random number generator (mulberry32). */
export function seeded(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

function hsl(h: number, s: number, l: number): [number, number, number] {
  const hh = ((h % 360) + 360) % 360, ss = Math.min(1, Math.max(0, s)), ll = Math.min(1, Math.max(0, l));
  const k = (n: number) => (n + hh / 30) % 12;
  const a = ss * Math.min(ll, 1 - ll);
  const f = (n: number) => ll - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return [Math.round(f(0) * 255), Math.round(f(8) * 255), Math.round(f(4) * 255)];
}

export interface SpriteStats { kind: SpriteKind; seed: number; body: number; outline: number; hue: number }

/** One 16 × 16 RGBA sprite with a transparent background. Tries the next seeds if a draw comes out too sparse. */
export function generateSprite(kind: SpriteKind, seed: number): { image: Rgba; stats: SpriteStats } {
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = seeded(seed + attempt * 7919);
    const tpl = TEMPLATES[kind];
    // 0 empty, 1 body, 2 accent, 3 eye
    const cells: number[][] = tpl.map((row) => {
      const half = [...row].map((ch) => (ch === '#' ? 1 : ch === '?' ? (r() < 0.5 ? 1 : 0) : ch === '*' ? (r() < 0.5 ? 2 : 1) : ch === 'o' ? 3 : 0));
      return [...half, ...[...half].reverse()];
    });
    const body = cells.flat().filter((c) => c > 0).length;
    if (body < 18) continue;
    const hue = Math.floor(r() * 360);
    const sat = 0.55 + r() * 0.3;
    const accentHue = hue + (r() < 0.5 ? 150 : 200);
    const img = blank(SPRITE_CELL, SPRITE_CELL);
    const put = (x: number, y: number, c: [number, number, number]) => { const i = (y * SPRITE_CELL + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255; };
    const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < ART && y < ART && cells[y][x] > 0;
    for (let y = 0; y < ART; y++) {
      for (let x = 0; x < ART; x++) {
        const c = cells[y][x];
        if (!c) continue;
        const light = 0.62 - (y / ART) * 0.24; // lit from the top
        const edge = !filled(x - 1, y) || !filled(x + 1, y) ? -0.06 : 0;
        put(x + PAD, y + PAD, c === 3 ? [245, 245, 235] : c === 2 ? hsl(accentHue, 0.7, light + 0.04) : hsl(hue, sat, light + edge));
      }
    }
    // Outline: every empty pixel touching the sprite becomes a dark line, so it reads on any background.
    const dark = hsl(hue, 0.4, 0.12);
    let outline = 0;
    for (let y = -1; y <= ART; y++) {
      for (let x = -1; x <= ART; x++) {
        if (filled(x, y)) continue;
        if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) { put(x + PAD, y + PAD, dark); outline++; }
      }
    }
    return { image: img, stats: { kind, seed: seed + attempt * 7919, body, outline, hue } };
  }
  throw new Error(`Could not draw a ${kind} sprite from seed ${seed}`);
}

/** The sprite as SVG squares, for the printed contact sheet (crisp at any size). */
export function spriteSvg(img: Rgba): string {
  const rects: string[] = [];
  for (let y = 0; y < img.height; y++) {
    for (let x = 0; x < img.width; x++) {
      const i = (y * img.width + x) * 4;
      if (img.data[i + 3] === 0) continue;
      const hex = `#${[img.data[i], img.data[i + 1], img.data[i + 2]].map((v) => v.toString(16).padStart(2, '0')).join('')}`;
      rects.push(`<rect x="${x}" y="${y}" width="1.02" height="1.02" fill="${hex}"/>`);
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${img.width} ${img.height}" shape-rendering="crispEdges">${rects.join('')}</svg>`;
}
