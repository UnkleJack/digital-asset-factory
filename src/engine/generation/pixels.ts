// A sprite's pixels as a short line of text, so hand edits, redraws and poses live in a product's content and
// every change is a new version (owner, 2026-12-06: "edit or make custom brand new ones").
//
//   16x16;1a1c2c,5d275d,b13e53;....0000....
//   └size┘└──── colours ─────┘└─ one character per pixel, row by row: '.' see-through, 0-9 a-z a colour ─┘
//
// At most 36 colours, far more than the 16-bit style's 15.
import { blank, type Rgba } from './png.ts';

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
export const PIXELS_RE = /^(\d{1,2})x(\d{1,2});((?:[0-9a-f]{6})(?:,[0-9a-f]{6}){0,35})?;([.0-9a-z]+)$/;

export function encodePixels(img: Rgba): string {
  const palette: string[] = [];
  const index = new Map<string, number>();
  let out = '';
  for (let i = 0; i < img.width * img.height; i++) {
    const o = i * 4;
    if (img.data[o + 3] < 128) { out += '.'; continue; }
    const hex = [img.data[o], img.data[o + 1], img.data[o + 2]].map((v) => v.toString(16).padStart(2, '0')).join('');
    let k = index.get(hex);
    if (k === undefined) {
      if (palette.length >= DIGITS.length) throw new Error(`More than ${DIGITS.length} colours in one sprite`);
      k = palette.length;
      palette.push(hex);
      index.set(hex, k);
    }
    out += DIGITS[k];
  }
  return `${img.width}x${img.height};${palette.join(',')};${out}`;
}

/** The pixels back as an image, or a reason it can't be read. */
export function decodePixels(text: string): Rgba | { error: string } {
  const m = PIXELS_RE.exec(text);
  if (!m) return { error: 'not in the sprite pixel format' };
  const w = Number(m[1]), h = Number(m[2]);
  const palette = m[3] ? m[3].split(',') : [];
  const px = m[4];
  if (w < 1 || h < 1 || w > 64 || h > 64) return { error: `size ${w} × ${h} is outside 1 to 64` };
  if (px.length !== w * h) return { error: `${px.length} pixels for a ${w} × ${h} sprite (needs ${w * h})` };
  const img = blank(w, h);
  for (let i = 0; i < px.length; i++) {
    if (px[i] === '.') continue;
    const k = DIGITS.indexOf(px[i]);
    if (k < 0 || k >= palette.length) return { error: `pixel ${i + 1} uses colour ${px[i]}, but only ${palette.length} colour(s) are listed` };
    const hex = palette[k];
    const o = i * 4;
    img.data[o] = parseInt(hex.slice(0, 2), 16);
    img.data[o + 1] = parseInt(hex.slice(2, 4), 16);
    img.data[o + 2] = parseInt(hex.slice(4, 6), 16);
    img.data[o + 3] = 255;
  }
  return img;
}

export const isPixelError = (x: Rgba | { error: string }): x is { error: string } => 'error' in x;

/** How many different solid colours an image uses (see-through pixels don't count). */
export function colourCount(img: Rgba): number {
  const seen = new Set<number>();
  for (let i = 0; i < img.width * img.height; i++) {
    const o = i * 4;
    if (img.data[o + 3] < 128) continue;
    seen.add((img.data[o] << 16) | (img.data[o + 1] << 8) | img.data[o + 2]);
  }
  return seen.size;
}

/** Shrinks a crisply scaled-up image back to its pixel art (takes the top-left pixel of each block). */
export function shrinkNearest(img: Rgba, factor: number): Rgba {
  const w = Math.floor(img.width / factor), h = Math.floor(img.height / factor);
  const out = blank(w, h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const s = ((y * factor) * img.width + x * factor) * 4, d = (y * w + x) * 4;
    out.data.set(img.data.subarray(s, s + 4), d);
  }
  return out;
}
