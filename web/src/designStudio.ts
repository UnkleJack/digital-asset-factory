/**
 * The design studio's helpers (owner, 2026-12-05: "design systems interactive": a live sample page, a palette and
 * font-pair generator, start from a picture, mix and remix). Everything here runs in the browser and only changes
 * the form; nothing is saved until you press Create or Save.
 */

export type Palette = { paper: string; ink: string; muted: string; line: string; primary: string; accent: string; soft: string };
export type Mood = 'calm' | 'bright' | 'earthy' | 'playful' | 'mono';

export const MOODS: { id: Mood; text: string }[] = [
  { id: 'calm', text: 'Calm (neighbouring colours)' },
  { id: 'bright', text: 'Bright (opposite colours)' },
  { id: 'playful', text: 'Playful (three-way colours)' },
  { id: 'earthy', text: 'Earthy (soft and warm)' },
  { id: 'mono', text: 'One colour (shades of it)' },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export function hexToHsl(hex: string): [number, number, number] {
  const m = hex.replace('#', '');
  const n = parseInt(m.length === 3 ? m.split('').map((c) => c + c).join('') : m, 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const max = Math.max(r, g, b), min = Math.min(r, g, b), l = (max + min) / 2;
  if (max === min) return [0, 0, l * 100];
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  const h = max === r ? (g - b) / d + (g < b ? 6 : 0) : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return [h * 60, s * 100, l * 100];
}

export function hslToHex(h: number, s: number, l: number): string {
  const hh = ((h % 360) + 360) % 360, ss = clamp(s, 0, 100) / 100, ll = clamp(l, 0, 100) / 100;
  const k = (n: number) => (n + hh / 30) % 12;
  const a = ss * Math.min(ll, 1 - ll);
  const f = (n: number) => ll - a * Math.max(-1, Math.min(k(n) - 3, Math.min(9 - k(n), 1)));
  return `#${[f(0), f(8), f(4)].map((x) => Math.round(x * 255).toString(16).padStart(2, '0')).join('')}`;
}

/**
 * A full, printable palette from one colour. The main colour keeps its hue but is moved into a range that reads on
 * white paper; ink is a near-black of the same hue; paper and soft are near-whites; the accent follows the mood.
 */
export function paletteFrom(base: string, mood: Mood, accentHex?: string): Palette {
  const [h, s0] = hexToHsl(base);
  const s = mood === 'earthy' ? clamp(s0, 18, 45) : mood === 'mono' ? clamp(s0, 20, 70) : clamp(s0, 35, 85);
  const paper = hslToHex(h, mood === 'earthy' ? 30 : 25, 99);
  // Yellows and greens look light even at the same lightness: darken until the main colour reads on paper.
  let pl = mood === 'earthy' ? 42 : 40;
  let primary = hslToHex(h, s, pl);
  while (contrast(primary, paper) < 3.5 && pl > 12) primary = hslToHex(h, s, (pl -= 3));
  const accentHue = mood === 'bright' ? h + 180 : mood === 'playful' ? h + 120 : mood === 'calm' ? h + 32 : mood === 'earthy' ? h + 25 : h;
  const accent = accentHex ?? (mood === 'mono' ? hslToHex(h, s * 0.7, 62) : hslToHex(accentHue, mood === 'earthy' ? s * 0.9 : s, mood === 'bright' ? 55 : 58));
  return {
    paper,
    ink: hslToHex(h, 25, 15),
    muted: hslToHex(h, 10, 46),
    line: hslToHex(h, 18, 82),
    primary,
    accent,
    soft: hslToHex(h, mood === 'earthy' ? 28 : 40, 95),
  };
}

/** Contrast ratio (WCAG) between two colours, to warn when text would be hard to read. */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => {
    const n = parseInt(hex.replace('#', ''), 16);
    const c = [(n >> 16) & 255, (n >> 8) & 255, n & 255].map((v) => { const x = v / 255; return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4; });
    return 0.2126 * c[0] + 0.7152 * c[1] + 0.0722 * c[2];
  };
  const [x, y] = [lum(a), lum(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/**
 * The main colours of a picture: shrinks it, counts colours in coarse buckets, skips near-white, near-black and grey,
 * and returns the most common few, most colourful first. Runs on this computer; the picture is never uploaded.
 */
export async function coloursFromPicture(file: File, count = 4): Promise<string[]> {
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error('That file is not a picture this browser can read.')); i.src = url; });
    const size = 72;
    const c = document.createElement('canvas');
    c.width = size; c.height = size;
    const g = c.getContext('2d')!;
    g.drawImage(img, 0, 0, size, size);
    const px = g.getImageData(0, 0, size, size).data;
    const buckets = new Map<number, { n: number; r: number; g: number; b: number }>();
    for (let i = 0; i < px.length; i += 4) {
      if (px[i + 3] < 128) continue;
      const r = px[i], gg = px[i + 1], b = px[i + 2];
      const [, s, l] = hexToHsl(`#${[r, gg, b].map((x) => x.toString(16).padStart(2, '0')).join('')}`);
      if (l > 93 || l < 8 || s < 12) continue;
      const key = ((r >> 4) << 8) | ((gg >> 4) << 4) | (b >> 4);
      const e = buckets.get(key) ?? { n: 0, r: 0, g: 0, b: 0 };
      e.n++; e.r += r; e.g += gg; e.b += b;
      buckets.set(key, e);
    }
    const top = [...buckets.values()].sort((a, b) => b.n - a.n).slice(0, 24).map((e) => `#${[e.r / e.n, e.g / e.n, e.b / e.n].map((x) => Math.round(x).toString(16).padStart(2, '0')).join('')}`);
    // Keep colours that differ in hue, so the palette isn't four shades of one thing.
    const picked: string[] = [];
    for (const hex of top) {
      const [h] = hexToHsl(hex);
      if (picked.every((p) => Math.min(Math.abs(hexToHsl(p)[0] - h), 360 - Math.abs(hexToHsl(p)[0] - h)) > 24)) picked.push(hex);
      if (picked.length >= count) break;
    }
    return picked.sort((a, b) => hexToHsl(b)[1] - hexToHsl(a)[1]);
  } finally {
    URL.revokeObjectURL(url);
  }
}

export const ORNAMENTS = ['none', 'dots', 'leaf', 'stars', 'waves', 'geometric'] as const;
export const DENSITIES = ['airy', 'balanced', 'compact'] as const;

export const pick = <T,>(list: readonly T[]): T => list[Math.floor(Math.random() * list.length)];
