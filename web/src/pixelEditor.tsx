import { useEffect, useMemo, useRef, useState } from 'react';
import { Modal } from './ui.tsx';

/*
 * The pixel editor (owner, 2026-12-06: "I would like to be able to edit or make custom brand new ones"). One sprite
 * on a grid: pencil, eraser, fill and colour picker, a mirror for symmetric drawing, flip, nudge, undo and redo.
 * In the 8-bit style the colours come from the pack's shared retro palette and the editor warns past 3 per sprite,
 * the limit that makes 8-bit art look the part; 16-bit allows any colour up to 15.
 *
 * Pixels travel as the same short text the server keeps (see src/engine/generation/pixels.ts):
 *   "16x16;1a1c2c,5d275d;..00.." — size; colours; one character per pixel ('.' see-through).
 */

const DIGITS = '0123456789abcdefghijklmnopqrstuvwxyz';
export type Grid = { w: number; h: number; px: (string | null)[] }; // each pixel a hex colour, or null for see-through

export function parsePixels(text: string): Grid {
  const [size, pal, px] = text.split(';');
  const [w, h] = size.split('x').map(Number);
  const palette = pal ? pal.split(',') : [];
  return { w, h, px: [...(px ?? '')].map((c) => (c === '.' ? null : palette[DIGITS.indexOf(c)] ?? null)) };
}

export function formatPixels(g: Grid): string {
  const palette: string[] = [];
  let out = '';
  for (const c of g.px) {
    if (!c) { out += '.'; continue; }
    let k = palette.indexOf(c);
    if (k < 0) { k = palette.length; palette.push(c); }
    out += DIGITS[k];
  }
  return `${g.w}x${g.h};${palette.join(',')};${out}`;
}

export const blankPixels = (size: number) => formatPixels({ w: size, h: size, px: new Array(size * size).fill(null) });
export const coloursIn = (g: Grid) => [...new Set(g.px.filter((c): c is string => !!c))];

/** Draws a sprite onto a canvas at `zoom` screen pixels per art pixel, over a checkerboard. */
export function drawSprite(canvas: HTMLCanvasElement | null, g: Grid, zoom: number, opts: { grid?: boolean; checker?: boolean } = {}) {
  if (!canvas) return;
  canvas.width = g.w * zoom;
  canvas.height = g.h * zoom;
  const ctx = canvas.getContext('2d')!;
  ctx.imageSmoothingEnabled = false;
  const check = Math.max(4, zoom);
  if (opts.checker !== false) {
    for (let y = 0; y < canvas.height; y += check) for (let x = 0; x < canvas.width; x += check) {
      ctx.fillStyle = ((x + y) / check) % 2 ? '#e8e8ec' : '#ffffff';
      ctx.fillRect(x, y, check, check);
    }
  } else ctx.clearRect(0, 0, canvas.width, canvas.height);
  g.px.forEach((c, i) => { if (!c) return; ctx.fillStyle = `#${c}`; ctx.fillRect((i % g.w) * zoom, Math.floor(i / g.w) * zoom, zoom, zoom); });
  if (opts.grid && zoom >= 8) {
    ctx.strokeStyle = 'rgba(0,0,0,0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x <= g.w; x++) { ctx.beginPath(); ctx.moveTo(x * zoom + 0.5, 0); ctx.lineTo(x * zoom + 0.5, canvas.height); ctx.stroke(); }
    for (let y = 0; y <= g.h; y++) { ctx.beginPath(); ctx.moveTo(0, y * zoom + 0.5); ctx.lineTo(canvas.width, y * zoom + 0.5); ctx.stroke(); }
  }
}

/** A small sprite picture (the studio's thumbnails and frames). */
export function SpriteThumb({ px, size = 64, title }: { px: string; size?: number; title?: string }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const g = useMemo(() => parsePixels(px), [px]);
  useEffect(() => drawSprite(ref.current, g, Math.max(1, Math.floor(size / g.w))), [g, size]);
  return <canvas ref={ref} title={title} style={{ width: size, height: size, imageRendering: 'pixelated', borderRadius: 4, display: 'block' }} />;
}

type Tool = 'pencil' | 'eraser' | 'fill' | 'picker';
const TOOL_LABEL: Record<Tool, string> = { pencil: '✏️ Pencil (B)', eraser: '🧽 Eraser (E)', fill: '🪣 Fill (G)', picker: '💧 Pick colour (I)' };

export function PixelEditor({ title, px, limit, palette, ramps, onSave, onClose, saveHint }: {
  title: string;
  px: string;
  /** The style's colour limit per sprite (3 for 8-bit, 15 for 16-bit). */
  limit: number;
  /** 8-bit: the pack's fixed palette, the only colours offered. Null: any colour. */
  palette: string[] | null;
  ramps?: { name: string; colours: string[] }[] | null;
  onSave: (px: string) => void;
  onClose: () => void;
  /** One line under the buttons on when the drawing is really saved. */
  saveHint?: React.ReactNode;
}) {
  const [grid, setGrid] = useState<Grid>(() => parsePixels(px));
  const [undo, setUndo] = useState<Grid[]>([]);
  const [redo, setRedo] = useState<Grid[]>([]);
  const [tool, setTool] = useState<Tool>('pencil');
  const [mirror, setMirror] = useState(false);
  const used = coloursIn(grid);
  const [colour, setColour] = useState<string>(() => used[1] ?? used[0] ?? palette?.[1] ?? '3366cc');
  const canvas = useRef<HTMLCanvasElement>(null);
  const small = useRef<HTMLCanvasElement>(null);
  const dark = useRef<HTMLCanvasElement>(null);
  const painting = useRef(false);
  const zoom = grid.w <= 16 ? 24 : 14;

  useEffect(() => { drawSprite(canvas.current, grid, zoom, { grid: true }); drawSprite(small.current, grid, 4); drawSprite(dark.current, grid, 2, { checker: false }); }, [grid, zoom]);

  const commit = (next: Grid) => { setUndo((u) => [...u.slice(-99), grid]); setRedo([]); setGrid(next); };
  const at = (e: React.PointerEvent) => {
    const r = canvas.current!.getBoundingClientRect();
    const x = Math.floor(((e.clientX - r.left) / r.width) * grid.w), y = Math.floor(((e.clientY - r.top) / r.height) * grid.h);
    return x >= 0 && y >= 0 && x < grid.w && y < grid.h ? { x, y } : null;
  };
  const paint = (g: Grid, x: number, y: number, c: string | null): Grid => {
    const px2 = g.px.slice();
    px2[y * g.w + x] = c;
    if (mirror) px2[y * g.w + (g.w - 1 - x)] = c;
    return { ...g, px: px2 };
  };
  const fill = (g: Grid, x: number, y: number, c: string | null): Grid => {
    const target = g.px[y * g.w + x];
    if (target === c) return g;
    const px2 = g.px.slice();
    const stack = [[x, y]];
    while (stack.length) {
      const [cx, cy] = stack.pop()!;
      if (cx < 0 || cy < 0 || cx >= g.w || cy >= g.h || px2[cy * g.w + cx] !== target) continue;
      px2[cy * g.w + cx] = c;
      stack.push([cx + 1, cy], [cx - 1, cy], [cx, cy + 1], [cx, cy - 1]);
    }
    return { ...g, px: px2 };
  };
  const down = (e: React.PointerEvent) => {
    const p = at(e);
    if (!p) return;
    if (tool === 'picker') { const c = grid.px[p.y * grid.w + p.x]; if (c) { setColour(c); setTool('pencil'); } return; }
    if (tool === 'fill') { commit(fill(grid, p.x, p.y, colour)); return; }
    (e.target as Element).setPointerCapture(e.pointerId);
    painting.current = true;
    commit(paint(grid, p.x, p.y, tool === 'eraser' ? null : colour));
  };
  const move = (e: React.PointerEvent) => {
    if (!painting.current) return;
    const p = at(e);
    if (p) setGrid((g) => paint(g, p.x, p.y, tool === 'eraser' ? null : colour));
  };
  const up = () => { painting.current = false; };
  const back = () => { if (!undo.length) return; setRedo((r) => [...r, grid]); setGrid(undo[undo.length - 1]); setUndo((u) => u.slice(0, -1)); };
  const forward = () => { if (!redo.length) return; setUndo((u) => [...u, grid]); setGrid(redo[redo.length - 1]); setRedo((r) => r.slice(0, -1)); };
  const flip = () => commit({ ...grid, px: grid.px.map((_c, i) => grid.px[Math.floor(i / grid.w) * grid.w + (grid.w - 1 - (i % grid.w))]) });
  const nudge = (dx: number, dy: number) => commit({ ...grid, px: grid.px.map((_c, i) => { const x = (i % grid.w) - dx, y = Math.floor(i / grid.w) - dy; return x < 0 || y < 0 || x >= grid.w || y >= grid.h ? null : grid.px[y * grid.w + x]; }) });

  useEffect(() => {
    const key = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement)?.tagName === 'INPUT') return;
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? forward() : back(); return; }
      const t = ({ b: 'pencil', e: 'eraser', g: 'fill', i: 'picker' } as Record<string, Tool>)[e.key.toLowerCase()];
      if (t) setTool(t);
      if (e.key.toLowerCase() === 'm') setMirror((m) => !m);
    };
    window.addEventListener('keydown', key);
    return () => window.removeEventListener('keydown', key);
  });

  const over = used.length > limit;
  return (
    <Modal title={title} onClose={onClose} wide>
      <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
        <div>
          <canvas ref={canvas} onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerLeave={up}
            style={{ width: grid.w * zoom, height: grid.h * zoom, cursor: 'crosshair', imageRendering: 'pixelated', border: '1px solid var(--line)', borderRadius: 6, touchAction: 'none' }} />
          <p className="small muted" style={{ margin: '6px 0 0' }}>{grid.w} × {grid.h} pixels. Click or drag to draw. Keys: B pencil, E eraser, G fill, I pick, M mirror, ⌘Z undo, ⇧⌘Z redo.</p>
        </div>
        <div style={{ minWidth: 240, flex: 1 }}>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 8 }}>
            {(Object.keys(TOOL_LABEL) as Tool[]).map((t) => <button key={t} className={`small${tool === t ? ' primary' : ''}`} onClick={() => setTool(t)}>{TOOL_LABEL[t]}</button>)}
          </div>
          <div className="row" style={{ flexWrap: 'wrap', gap: 6, marginBottom: 10 }}>
            <label className="check small"><input type="checkbox" checked={mirror} onChange={(e) => setMirror(e.target.checked)} />Mirror (draws both sides)</label>
            <button className="small" onClick={flip} title="Flip left to right">⇋ Flip</button>
            <button className="small" onClick={() => nudge(-1, 0)} title="Move everything left">←</button>
            <button className="small" onClick={() => nudge(0, -1)} title="Move everything up">↑</button>
            <button className="small" onClick={() => nudge(0, 1)} title="Move everything down">↓</button>
            <button className="small" onClick={() => nudge(1, 0)} title="Move everything right">→</button>
            <button className="small" onClick={back} disabled={!undo.length}>↶ Undo</button>
            <button className="small" onClick={forward} disabled={!redo.length}>↷ Redo</button>
            <button className="small" onClick={() => commit({ ...grid, px: grid.px.map(() => null) })}>Clear</button>
          </div>
          <div className="label small" style={{ marginBottom: 4 }}>Colour <span style={{ display: "inline-block", width: 14, height: 14, background: `#${colour}`, borderRadius: 3, verticalAlign: "middle", border: "1px solid var(--line)" }} /> <span className="mono small">#{colour}</span></div>
          {palette
            ? <div style={{ marginBottom: 8 }}>{(ramps ?? [{ name: '', colours: palette }]).map((r) => (
                <div key={r.name} className="row" style={{ gap: 3, marginBottom: 3 }}>
                  {r.colours.map((c) => <button key={c} title={`#${c}${r.name ? ` (${r.name})` : ''}`} onClick={() => { setColour(c); if (tool === 'eraser' || tool === 'picker') setTool('pencil'); }} style={{ width: 24, height: 24, padding: 0, background: `#${c}`, border: c === colour ? '2px solid var(--text)' : '1px solid var(--line)', borderRadius: 4 }} />)}
                </div>))}
                <p className="small muted" style={{ margin: '4px 0 0' }}>8-bit: these {palette.length} colours are the pack's shared palette. You can use up to {limit} in one sprite, from any rows. (The app's own sprites use one row: dark, middle, light.)</p>
              </div>
            : <div className="row" style={{ gap: 4, flexWrap: 'wrap', marginBottom: 8 }}>
                {used.map((c) => <button key={c} title={`#${c}`} onClick={() => setColour(c)} style={{ width: 24, height: 24, padding: 0, background: `#${c}`, border: c === colour ? '2px solid var(--text)' : '1px solid var(--line)', borderRadius: 4 }} />)}
                <label className="small" title="Pick any colour">+ <input type="color" value={`#${colour}`} onChange={(e) => setColour(e.target.value.slice(1).toLowerCase())} style={{ width: 32, height: 24, padding: 0, border: 'none' }} /></label>
              </div>}
          <p className="small" style={{ color: over ? 'var(--warn)' : 'var(--muted)', margin: '0 0 10px' }}>{used.length} colour{used.length === 1 ? '' : 's'} used{over ? ` — more than the ${limit} this style allows. It can still be saved, but QA will warn.` : ` of ${limit}.`}</p>
          <div className="row" style={{ gap: 12, alignItems: 'flex-end', marginBottom: 12 }}>
            <div><canvas ref={small} style={{ imageRendering: 'pixelated', borderRadius: 4, display: 'block' }} /><div className="small muted">4×</div></div>
            <div style={{ background: '#1c1c24', padding: 6, borderRadius: 4 }}><canvas ref={dark} style={{ imageRendering: 'pixelated', display: 'block' }} /><div className="small" style={{ color: '#aaa' }}>On dark</div></div>
          </div>
          <div className="row" style={{ gap: 8 }}>
            <button className="primary" onClick={() => onSave(formatPixels(grid))} disabled={!grid.px.some(Boolean)}>Use this drawing</button>
            <button onClick={onClose}>Cancel</button>
          </div>
          <p className="small muted" style={{ marginTop: 6 }}>{saveHint ?? <>Nothing is saved to the product until you press <b>Save as new version</b> in the sprite studio.</>}</p>
        </div>
      </div>
    </Modal>
  );
}
