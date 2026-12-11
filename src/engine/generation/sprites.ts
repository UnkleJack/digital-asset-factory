// Procedural 2D pixel sprites (owner, 2026-12-05: "2D sprites for Unity"; decided: 2D sprites as the first coded custom
// type). Each sprite comes from a shape template for its kind, mirrored left to right, filled at random from its
// seed, outlined, then coloured in one of two retro styles (owner, 2026-12-06: "8-bit and 16-bit sprites for game
// designers of retro style graphics"). Same seed, same sprite, every time. Original code; the templates are our own.
import { blank, type Rgba } from './png.ts';

export const SPRITE_KINDS = ['creature', 'ship', 'potion', 'robot', 'gem'] as const;
export type SpriteKind = (typeof SPRITE_KINDS)[number];

/** 8-bit art is 12 × 12 inside a 16 × 16 cell, leaving room for the outline; 16-bit doubles it to 24 × 24 in 32 × 32. */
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

export const SPRITE_STYLES = ['8-bit', '16-bit'] as const;
export type SpriteStyle = (typeof SPRITE_STYLES)[number];
/** Cell size per style: 8-bit sprites are 16 × 16, 16-bit sprites 32 × 32. */
export const cellOf = (style: SpriteStyle) => (style === '16-bit' ? 32 : 16);
/**
 * The default most colours one sprite may use in each style (see-through not counted). The owner chose a loose limit on
 * 2026-12-06: real 8-bit consoles allowed 3 colours per sprite palette but games stacked sprites to show more, and 16-bit
 * consoles allowed 15. Each pack can set its own (Colours per sprite).
 */
export const COLOUR_LIMIT: Record<SpriteStyle, number> = { '8-bit': 8, '16-bit': 15 };
export const colourLimitFor = (style: SpriteStyle, setting?: number | null) => setting ?? COLOUR_LIMIT[style];

/**
 * The 8-bit style's fixed palette: ten ramps of dark, mid and light, chosen for this app (not copied from any
 * console). The app draws each 8-bit sprite from one ramp, so a pack shares one 30-colour palette and each sprite it
 * draws has 3 colours plus see-through. You can mix ramps by hand, up to the pack's colour limit.
 */
export const RETRO_RAMPS: { name: string; colours: [string, string, string] }[] = [
  { name: 'red', colours: ['3b1220', 'a8323a', 'f0a080'] },
  { name: 'orange', colours: ['4a1e0e', 'd0651e', 'f6c46b'] },
  { name: 'yellow', colours: ['3f3510', 'c9a227', 'f7ef8a'] },
  { name: 'green', colours: ['0f3a24', '3c9a4a', 'a6e07a'] },
  { name: 'teal', colours: ['0c3236', '1f9a8f', '8fe8d4'] },
  { name: 'blue', colours: ['141f4a', '3366cc', '9cc8f5'] },
  { name: 'purple', colours: ['2a1440', '7a3fb0', 'd2a6f0'] },
  { name: 'pink', colours: ['451330', 'c2478a', 'f5b0d0'] },
  { name: 'brown', colours: ['2b1a10', '8a5a32', 'd9b07a'] },
  { name: 'grey', colours: ['1c1c24', '6b6f80', 'c8ccd8'] },
];
export const RETRO_PALETTE: string[] = RETRO_RAMPS.flatMap((r) => r.colours);

const rgb = (hex: string): [number, number, number] => [parseInt(hex.slice(0, 2), 16), parseInt(hex.slice(2, 4), 16), parseInt(hex.slice(4, 6), 16)];

export interface SpriteStats { kind: SpriteKind; seed: number; body: number; outline: number; hue: number; style: SpriteStyle; colours: number; ramp?: string }

/** The template filled at random: 0 empty, 1 body, 2 accent, 3 eye. Null if the draw came out too sparse. */
function fillTemplate(kind: SpriteKind, r: () => number): number[][] | null {
  const cells: number[][] = TEMPLATES[kind].map((row) => {
    const half = [...row].map((ch) => (ch === '#' ? 1 : ch === '?' ? (r() < 0.5 ? 1 : 0) : ch === '*' ? (r() < 0.5 ? 2 : 1) : ch === 'o' ? 3 : 0));
    return [...half, ...[...half].reverse()];
  });
  return cells.flat().filter((c) => c > 0).length < 18 ? null : cells;
}

/** Scale2x (the classic edge-preserving doubling): stair-steps become smooth diagonals. */
function scale2x(g: number[][]): number[][] {
  const h = g.length, w = g[0].length;
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= w || y >= h ? 0 : g[y][x]);
  const out = Array.from({ length: h * 2 }, () => new Array<number>(w * 2).fill(0));
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const E = g[y][x], B = at(x, y - 1), D = at(x - 1, y), F = at(x + 1, y), H = at(x, y + 1);
    out[y * 2][x * 2] = D === B && B !== F && D !== H ? D : E;
    out[y * 2][x * 2 + 1] = B === F && B !== D && F !== H ? F : E;
    out[y * 2 + 1][x * 2] = D === H && D !== B && H !== F ? D : E;
    out[y * 2 + 1][x * 2 + 1] = H === F && D !== H && B !== F ? F : E;
  }
  return out;
}

/** One sprite with a transparent background, in the chosen style. Tries the next seeds if a draw comes out too sparse. */
export function generateSprite(kind: SpriteKind, seed: number, style: SpriteStyle = '8-bit'): { image: Rgba; stats: SpriteStats } {
  for (let attempt = 0; attempt < 8; attempt++) {
    const r = seeded(seed + attempt * 7919);
    const cells = fillTemplate(kind, r);
    if (!cells) continue;
    const used = seed + attempt * 7919;
    return style === '16-bit' ? draw16(kind, used, cells, r) : draw8(kind, used, cells, r);
  }
  throw new Error(`Could not draw a ${kind} sprite from seed ${seed}`);
}

function draw8(kind: SpriteKind, seed: number, cells: number[][], r: () => number): { image: Rgba; stats: SpriteStats } {
  const ramp = RETRO_RAMPS[Math.floor(r() * RETRO_RAMPS.length)];
  const [dark, mid, light] = ramp.colours.map(rgb);
  const img = blank(SPRITE_CELL, SPRITE_CELL);
  const put = (x: number, y: number, c: [number, number, number]) => { const i = (y * SPRITE_CELL + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255; };
  const filled = (x: number, y: number) => x >= 0 && y >= 0 && x < ART && y < ART && cells[y][x] > 0;
  let body = 0;
  for (let y = 0; y < ART; y++) for (let x = 0; x < ART; x++) {
    const c = cells[y][x];
    if (!c) continue;
    body++;
    // Three colours only: the dark one outlines, accents, eyes and the lit top edge take the light one.
    put(x + PAD, y + PAD, c === 3 ? dark : c === 2 || !filled(x, y - 1) ? light : mid);
  }
  let outline = 0;
  for (let y = -1; y <= ART; y++) for (let x = -1; x <= ART; x++) {
    if (filled(x, y)) continue;
    if (filled(x - 1, y) || filled(x + 1, y) || filled(x, y - 1) || filled(x, y + 1)) { put(x + PAD, y + PAD, dark); outline++; }
  }
  return { image: img, stats: { kind, seed, body, outline, hue: RETRO_RAMPS.indexOf(ramp) * 36, style: '8-bit', colours: 3, ramp: ramp.name } };
}

function draw16(kind: SpriteKind, seed: number, cells: number[][], r: () => number): { image: Rgba; stats: SpriteStats } {
  const big = scale2x(cells);
  const N = big.length, CELL = 32, P = (CELL - N) / 2;
  const hue = Math.floor(r() * 360);
  const sat = 0.5 + r() * 0.3;
  const accentHue = hue + (r() < 0.5 ? 150 : 200);
  // Four body tones, three accent tones, an eye white and pupil, and one outline: 10 colours, under the 15 limit.
  const bodyTone = [hsl(hue, sat, 0.3), hsl(hue, sat, 0.45), hsl(hue, sat, 0.6), hsl(hue, sat * 0.6, 0.8)];
  const accentTone = [hsl(accentHue, 0.65, 0.35), hsl(accentHue, 0.7, 0.52), hsl(accentHue, 0.75, 0.7)];
  const eyeWhite: [number, number, number] = [245, 245, 235];
  const pupil = hsl(hue, 0.5, 0.1);
  const outlineColour = hsl(hue, 0.45, 0.1);
  const img = blank(CELL, CELL);
  const put = (x: number, y: number, c: [number, number, number]) => { const i = (y * CELL + x) * 4; img.data[i] = c[0]; img.data[i + 1] = c[1]; img.data[i + 2] = c[2]; img.data[i + 3] = 255; };
  const at = (x: number, y: number) => (x < 0 || y < 0 || x >= N || y >= N ? 0 : big[y][x]);
  let top = N;
  for (let y = 0; y < N && top === N; y++) if (big[y].some((c) => c > 0)) top = y;
  let body = 0;
  for (let y = 0; y < N; y++) for (let x = 0; x < N; x++) {
    const c = big[y][x];
    if (!c) continue;
    body++;
    if (c === 3) {
      // A 2 × 2 eye: white with the pupil at the lower right.
      put(x + P, y + P, at(x + 1, y) === 3 || at(x, y + 1) === 3 ? eyeWhite : pupil);
      continue;
    }
    const tones = c === 2 ? accentTone : bodyTone;
    const shadow = !at(x + 1, y) || !at(x, y + 1) || !at(x + 1, y + 1);
    const lit = !at(x - 1, y) || !at(x, y - 1);
    const upper = y < top + (N - top) * 0.4;
    let t = shadow ? 0 : lit ? 2 : 1;
    if (lit && upper && c === 1 && !shadow) t = 3; // the top-left rim catches the light
    if (!shadow && !lit && y > top + (N - top) * 0.7) t = 0; // the underside sits in shadow
    put(x + P, y + P, tones[Math.min(t, tones.length - 1)]);
  }
  let outline = 0;
  for (let y = -1; y <= N; y++) for (let x = -1; x <= N; x++) {
    if (at(x, y)) continue;
    if (at(x - 1, y) || at(x + 1, y) || at(x, y - 1) || at(x, y + 1)) { put(x + P, y + P, outlineColour); outline++; }
  }
  const colours = new Set<string>();
  for (let i = 0; i < CELL * CELL; i++) if (img.data[i * 4 + 3]) colours.add(`${img.data[i * 4]},${img.data[i * 4 + 1]},${img.data[i * 4 + 2]}`);
  return { image: img, stats: { kind, seed, body, outline, hue, style: '16-bit', colours: colours.size } };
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
