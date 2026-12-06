// "Add poses" (owner, 2026-12-06: "additional panels of that character in different poses and positions"): frames of
// the same character made by moving its own pixels, so any sprite works, drawn by the app or by hand, and every
// frame keeps the sprite's colours (an 8-bit sprite stays within its 3). Side and back views can't be worked out from
// a front view; those are drawn by hand in the pixel editor.
import { blank, type Rgba } from './png.ts';

export const POSES = ['idle', 'walk', 'jump', 'hurt', 'attack'] as const;
export type Pose = (typeof POSES)[number];
export const POSE_LABEL: Record<Pose, string> = { idle: 'Idle (2 frames)', walk: 'Walk (4 frames)', jump: 'Jump (3 frames)', hurt: 'Hurt (2 frames)', attack: 'Attack (3 frames)' };

interface Box { x0: number; y0: number; x1: number; y1: number }

const solid = (img: Rgba, x: number, y: number) => x >= 0 && y >= 0 && x < img.width && y < img.height && img.data[(y * img.width + x) * 4 + 3] > 0;

function bounds(img: Rgba): Box | null {
  let x0 = img.width, y0 = img.height, x1 = -1, y1 = -1;
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) if (solid(img, x, y)) { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); }
  return x1 < 0 ? null : { x0, y0, x1, y1 };
}

const copy = (img: Rgba): Rgba => ({ width: img.width, height: img.height, data: new Uint8Array(img.data) });

/** Moves the pixels picked by `which` by (dx, dy); the rest stay. Pixels pushed off the edge are lost. */
function move(img: Rgba, dx: number, dy: number, which: (x: number, y: number) => boolean = () => true): Rgba {
  const out = copy(img);
  const moved: [number, number, number][] = [];
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (!solid(img, x, y) || !which(x, y)) continue;
    const o = (y * img.width + x) * 4;
    moved.push([x, y, o]);
    out.data[o + 3] = 0;
  }
  for (const [x, y, o] of moved) {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || ny < 0 || nx >= img.width || ny >= img.height) continue;
    out.data.set(img.data.subarray(o, o + 4), (ny * img.width + nx) * 4);
  }
  return out;
}

/** Closes one-pixel gaps left when part of a sprite moves (a see-through pixel with solid above and below). */
function mend(img: Rgba): Rgba {
  const out = copy(img);
  for (let y = 1; y < img.height - 1; y++) for (let x = 0; x < img.width; x++) {
    if (solid(img, x, y) || !solid(img, x, y - 1) || !solid(img, x, y + 1)) continue;
    const below = ((y + 1) * img.width + x) * 4;
    out.data.set(img.data.subarray(below, below + 4), (y * img.width + x) * 4);
  }
  return out;
}

/** How far the sprite can move each way without leaving the cell. */
function room(img: Rgba, b: Box) {
  return { up: b.y0, down: img.height - 1 - b.y1, left: b.x0, right: img.width - 1 - b.x1 };
}

/** The darkest and lightest colours the sprite already uses (so poses add none). */
function extremes(img: Rgba): { dark: [number, number, number]; light: [number, number, number] } {
  let dark: [number, number, number] = [0, 0, 0], light: [number, number, number] = [255, 255, 255], dl = Infinity, ll = -Infinity;
  for (let i = 0; i < img.width * img.height; i++) {
    const o = i * 4;
    if (!img.data[o + 3]) continue;
    const l = img.data[o] * 0.3 + img.data[o + 1] * 0.59 + img.data[o + 2] * 0.11;
    if (l < dl) { dl = l; dark = [img.data[o], img.data[o + 1], img.data[o + 2]]; }
    if (l > ll) { ll = l; light = [img.data[o], img.data[o + 1], img.data[o + 2]]; }
  }
  return { dark, light };
}

/** Squashes the sprite one row shorter, keeping its feet on the ground (drops the row a third of the way up). */
function squash(img: Rgba, b: Box): Rgba {
  const out = blank(img.width, img.height);
  const cut = b.y1 - Math.max(1, Math.round((b.y1 - b.y0) / 3));
  for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
    if (y === cut) continue;
    const ny = y < cut ? y + 1 : y;
    if (ny >= img.height) continue;
    const s = (y * img.width + x) * 4;
    if (img.data[s + 3]) out.data.set(img.data.subarray(s, s + 4), (ny * img.width + x) * 4);
  }
  return out;
}

/** The frames for one pose. An empty sprite gives no frames. */
export function makePose(img: Rgba, pose: Pose): Rgba[] {
  const b = bounds(img);
  if (!b) return [];
  const r = room(img, b);
  const h = b.y1 - b.y0 + 1;
  const mid = (b.x0 + b.x1) / 2;
  const legTop = b.y1 - Math.max(1, Math.round(h / 4)); // the bottom quarter counts as legs or base
  const isLeg = (side: 'left' | 'right') => (x: number, y: number) => y > legTop && (side === 'left' ? x < mid : x > mid);
  const notLegs = (_x: number, y: number) => y <= legTop;
  switch (pose) {
    case 'idle':
      // breathe: the body sinks one pixel onto its legs, then back
      return [copy(img), move(img, 0, 1, notLegs)];
    case 'walk': {
      // step: the body and one leg rise a pixel while the other leg stays planted, then the other way
      const step = (side: 'left' | 'right') => mend(r.up > 0 ? move(img, 0, -1, (x, y) => y <= legTop || isLeg(side)(x, y)) : move(img, 0, -1, isLeg(side)));
      return [copy(img), step('left'), copy(img), step('right')];
    }
    case 'jump': {
      const rise = Math.min(2, r.up), peak = Math.min(3, r.up);
      return [squash(img, b), move(img, 0, -rise), move(move(img, 0, -1, (x, y) => y > legTop), 0, -peak)];
    }
    case 'hurt': {
      // flash: everything inside the outline takes the sprite's own lightest colour; then knocked back a pixel
      const { light } = extremes(img);
      const flash = copy(img);
      for (let y = 0; y < img.height; y++) for (let x = 0; x < img.width; x++) {
        if (!solid(img, x, y)) continue;
        const edge = !solid(img, x - 1, y) || !solid(img, x + 1, y) || !solid(img, x, y - 1) || !solid(img, x, y + 1);
        if (!edge) flash.data.set(light, (y * img.width + x) * 4);
      }
      return [flash, move(img, r.left > 0 ? -1 : 0, 0)];
    }
    case 'attack': {
      // wind up (the top leans back), strike (the top lunges forward), recover
      const topHalf = (_x: number, y: number) => y <= b.y0 + Math.floor(h / 2);
      const back = r.left > 0 ? -1 : 0, fwd = Math.min(2, r.right);
      return [move(img, back, 0, topHalf), move(move(img, Math.min(1, r.right), 0), Math.max(0, fwd - 1), 0, topHalf), copy(img)];
    }
  }
}
