import { useState, type ReactNode } from 'react';

/**
 * Hand-built SVG charts for Analytics (owner, 2026-12-05: "charts"). No chart library: three small forms cover
 * what the page needs. Rules they keep: one y-axis per chart; series colours come in a fixed order and follow the
 * series, never its rank; every chart with two or more series has a legend; text is never coloured like a series;
 * every chart has a hover read-out and a "Show as a table" view, so nothing depends on colour alone.
 * Colours are CSS variables (--series-1..4) stepped separately for light and dark themes in styles.css.
 */

export interface Series {
  name: string;
  values: number[];
  /** 1-4: the fixed colour slot. */
  slot: number;
  /** Drawn dashed, e.g. estimates, so they read differently without relying on colour. */
  dashed?: boolean;
}

const W = 640;
const H = 220;
const PAD = { top: 12, right: 12, bottom: 26, left: 44 };

/** A round step (1, 2 or 5 × 10ⁿ) giving about four gridlines, and the top of the axis as a whole number of steps. */
function scale(v: number): { max: number; step: number } {
  if (v <= 0) return { max: 1, step: 1 };
  const raw = v / 4;
  const p = 10 ** Math.floor(Math.log10(raw));
  const m = raw / p;
  // Counts and cents never get a fractional step below 1.
  const step = Math.max(1, (m <= 1 ? 1 : m <= 2 ? 2 : m <= 5 ? 5 : 10) * p);
  return { max: step * Math.ceil(v / step), step };
}

function ticks({ max, step }: { max: number; step: number }): number[] {
  const out: number[] = [];
  for (let t = 0; t <= max + step / 2; t += step) out.push(t);
  return out;
}

function shortWeek(iso: string): string {
  const d = new Date(`${iso}T12:00:00Z`);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', timeZone: 'UTC' });
}

function Legend({ series }: { series: Series[] }) {
  if (series.length < 2) return null;
  return (
    <div className="chart-legend">
      {series.map((s) => (
        <span key={s.name} className="cl-item">
          <svg width="18" height="10" aria-hidden="true">
            <line x1="1" y1="5" x2="17" y2="5" stroke={`var(--series-${s.slot})`} strokeWidth="3" strokeLinecap="round" strokeDasharray={s.dashed ? '4 3' : undefined} />
          </svg>
          {s.name}
        </span>
      ))}
    </div>
  );
}

function TableView({ labels, series, format }: { labels: string[]; series: Series[]; format: (n: number) => string }) {
  return (
    <details className="chart-table">
      <summary className="small">Show as a table</summary>
      <table className="t">
        <thead><tr><th>Week of</th>{series.map((s) => <th key={s.name} className="right">{s.name}</th>)}</tr></thead>
        <tbody>{labels.map((l, i) => <tr key={l}><td>{shortWeek(l)}</td>{series.map((s) => <td key={s.name} className="right">{format(s.values[i] ?? 0)}</td>)}</tr>)}</tbody>
      </table>
    </details>
  );
}

function Frame({ title, children, legend, table, empty }: { title: string; children: ReactNode; legend?: ReactNode; table?: ReactNode; empty?: ReactNode }) {
  return (
    <figure className="chart">
      <figcaption className="chart-title">{title}</figcaption>
      {empty ?? <>{legend}{children}{table}</>}
    </figure>
  );
}

function Axes({ sc, n, labels, format, band }: { sc: { max: number; step: number }; n: number; labels: string[]; format: (v: number) => string; band: number }) {
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - v / sc.max);
  return (
    <g className="chart-axes">
      {ticks(sc).map((t) => (
        <g key={t}>
          <line x1={PAD.left} x2={W - PAD.right} y1={y(t)} y2={y(t)} className={t === 0 ? 'baseline' : 'grid'} />
          <text x={PAD.left - 6} y={y(t) + 4} textAnchor="end">{format(t)}</text>
        </g>
      ))}
      {labels.map((l, i) => (i % 2 === (n - 1) % 2 ? <text key={l} x={PAD.left + band * i + band / 2} y={H - 8} textAnchor="middle">{shortWeek(l)}</text> : null))}
    </g>
  );
}

/** Bars side by side per week, one colour per series (e.g. made / approved). */
export function WeeklyBars({ title, weeks, series, format = String }: { title: string; weeks: string[]; series: Series[]; format?: (n: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = weeks.length;
  const total = series.reduce((a, s) => a + s.values.reduce((x, y) => x + y, 0), 0);
  const sc = scale(Math.max(0, ...series.flatMap((s) => s.values)));
  const max = sc.max;
  const band = (W - PAD.left - PAD.right) / n;
  const gap = 2;
  const barW = Math.max(3, (band * 0.7 - gap * (series.length - 1)) / series.length);
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - v / max);
  return (
    <Frame title={title} legend={<Legend series={series} />} table={<TableView labels={weeks} series={series} format={format} />} empty={total === 0 ? <p className="muted small">Nothing in the last {n} weeks yet.</p> : undefined}>
      <div className="chart-box">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} onMouseLeave={() => setHover(null)}>
          <Axes sc={sc} n={n} labels={weeks} format={format} band={band} />
          {weeks.map((w, i) => {
            const x0 = PAD.left + band * i + (band - (barW * series.length + gap * (series.length - 1))) / 2;
            return (
              <g key={w} onMouseEnter={() => setHover(i)}>
                <rect x={PAD.left + band * i} y={PAD.top} width={band} height={H - PAD.top - PAD.bottom} className={`hit${hover === i ? ' on' : ''}`} />
                {series.map((s, k) => {
                  const v = s.values[i] ?? 0;
                  if (!v) return null;
                  const top = y(v);
                  const h = y(0) - top;
                  const r = Math.min(4, barW / 2, h);
                  const x = x0 + k * (barW + gap);
                  // Rounded at the data end only, square on the baseline.
                  return <path key={s.name} d={`M${x},${y(0)} V${top + r} Q${x},${top} ${x + r},${top} H${x + barW - r} Q${x + barW},${top} ${x + barW},${top + r} V${y(0)} Z`} fill={`var(--series-${s.slot})`} />;
                })}
              </g>
            );
          })}
        </svg>
        {hover !== null && (
          <div className="chart-tip" style={{ left: `${((PAD.left + band * hover + band / 2) / W) * 100}%` }}>
            <b>Week of {shortWeek(weeks[hover])}</b>
            {series.map((s) => <div key={s.name}><i style={{ background: `var(--series-${s.slot})` }} />{s.name}: {format(s.values[hover] ?? 0)}</div>)}
          </div>
        )}
      </div>
    </Frame>
  );
}

/** One line per series (e.g. one per sales source: they are never added together). */
export function WeeklyLines({ title, weeks, series, format = String }: { title: string; weeks: string[]; series: Series[]; format?: (n: number) => string }) {
  const [hover, setHover] = useState<number | null>(null);
  const n = weeks.length;
  const sc = scale(Math.max(0, ...series.flatMap((s) => s.values)));
  const max = sc.max;
  const band = (W - PAD.left - PAD.right) / n;
  const x = (i: number) => PAD.left + band * i + band / 2;
  const y = (v: number) => PAD.top + (H - PAD.top - PAD.bottom) * (1 - v / max);
  const empty = series.length === 0 || series.every((s) => s.values.every((v) => !v));
  return (
    <Frame title={title} legend={<Legend series={series} />} table={<TableView labels={weeks} series={series} format={format} />} empty={empty ? <p className="muted small">No numbers recorded in the last {n} weeks. Import a sales CSV or enter numbers below.</p> : undefined}>
      <div className="chart-box">
        <svg viewBox={`0 0 ${W} ${H}`} role="img" aria-label={title} onMouseLeave={() => setHover(null)}>
          <Axes sc={sc} n={n} labels={weeks} format={format} band={band} />
          {hover !== null && <line x1={x(hover)} x2={x(hover)} y1={PAD.top} y2={H - PAD.bottom} className="crosshair" />}
          {series.map((s) => (
            <g key={s.name}>
              <polyline points={s.values.map((v, i) => `${x(i)},${y(v)}`).join(' ')} fill="none" stroke={`var(--series-${s.slot})`} strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" strokeDasharray={s.dashed ? '6 4' : undefined} />
              {hover !== null && <circle cx={x(hover)} cy={y(s.values[hover] ?? 0)} r="4.5" fill={`var(--series-${s.slot})`} className="ring" />}
            </g>
          ))}
          {weeks.map((w, i) => <rect key={w} x={PAD.left + band * i} y={PAD.top} width={band} height={H - PAD.top - PAD.bottom} className="hit" onMouseEnter={() => setHover(i)} />)}
        </svg>
        {hover !== null && (
          <div className="chart-tip" style={{ left: `${(x(hover) / W) * 100}%` }}>
            <b>Week of {shortWeek(weeks[hover])}</b>
            {series.map((s) => <div key={s.name}><i style={{ background: `var(--series-${s.slot})` }} />{s.name}: {format(s.values[hover] ?? 0)}</div>)}
          </div>
        )}
      </div>
    </Frame>
  );
}

/** Horizontal bars with the value written at the end (e.g. QA failure rate per product type). One series. */
export function RankBars({ title, rows, format, max: fixedMax }: { title: string; rows: { label: string; value: number; note?: string }[]; format: (n: number) => string; max?: number }) {
  const max = fixedMax ?? scale(Math.max(0, ...rows.map((r) => r.value))).max;
  return (
    <Frame title={title} empty={rows.length === 0 ? <p className="muted small">No data yet.</p> : undefined}>
      <div className="rank-bars">
        {rows.map((r) => (
          <div key={r.label} className="rb-row" title={r.note ? `${r.label}: ${format(r.value)} (${r.note})` : `${r.label}: ${format(r.value)}`}>
            <span className="rb-label">{r.label}</span>
            <span className="rb-track"><span className="rb-bar" style={{ width: `${Math.max(r.value > 0 ? 1.5 : 0, (r.value / max) * 100)}%` }} /></span>
            <span className="rb-value">{format(r.value)}{r.note ? <span className="muted"> · {r.note}</span> : null}</span>
          </div>
        ))}
      </div>
    </Frame>
  );
}
