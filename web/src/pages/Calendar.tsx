import { useMemo, useState } from 'react';
import { MARKETPLACES } from '../../../src/core/marketplaces.ts';
import { Link, useNavigate } from 'react-router';
import { api, useApi } from '../api.ts';
import { CompactList } from '../compact.tsx';
import { ActionButton, Async, Card, Empty, Modal, PageHead, Pill, useToast } from '../ui.tsx';
import { fmtDate, label, usd } from '../format.ts';

/** Dated products whose dates are over or ending soon, with a button that makes the next edition. */
function RefreshCard() {
  const st = useApi<any>('/lifecycle/refresh', { poll: 30000 });
  const nav = useNavigate();
  const toast = useToast();
  const d = st.data;
  if (!d) return null;
  if (!d.items.length && !d.evergreen.length) {
    return (
      <Card title="Due for a new edition">
        <p className="small muted" style={{ margin: 0 }}>Nothing is due. Dated products (monthly calendars, weekly planners, dated daily planners) appear here once the dates they cover end within {d.leadDays} days. <b>Make next edition</b> then makes the same product with its dates moved on, in its own review batch; <b>Never expires</b> takes a product off this list. The {d.leadDays}-day window is in Settings → Selling → New editions.</p>
      </Card>
    );
  }
  return (
    <Card title={`Due for a new edition${d.items.length ? ` (${d.items.length})` : ''}`}>
      <p className="small muted" style={{ marginTop: 0 }}>Approved dated products whose dates end within {d.leadDays} days or have already ended. A new edition is the same product with its dates moved on by exactly what it covered, in its own review batch. Change the window in Settings → Selling → New editions.</p>
      {d.items.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Nothing is due.</p> : (
        <table className="t"><thead><tr><th>Product</th><th>Covers</th><th>Status</th><th /></tr></thead>
          <tbody>{d.items.map((it: any) => (
            <tr key={it.productId}>
              <td><Link to={`/products/${it.productId}`}><b>{it.title}</b></Link><div className="small muted">{label(it.productType)}</div></td>
              <td className="small">{it.periodStart} to {it.periodEnd}</td>
              <td>{it.nextEditionId ? <Pill value="approved" text="Next edition made" /> : it.state === 'ended' ? <Pill value="failed" text={`Ended ${-it.daysLeft} day${it.daysLeft === -1 ? '' : 's'} ago`} /> : <Pill value="pending" text={`${it.daysLeft} day${it.daysLeft === 1 ? '' : 's'} left`} />}</td>
              <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
                {it.nextEditionId ? <Link className="btn small" to={`/products/${it.nextEditionId}`}>Open it</Link> : <ActionButton className="small primary" onClick={async () => { const r = await api(`/products/${it.productId}/next-edition`, { body: {} }); toast('Next edition is being made'); nav(`/products/${r.productId}`); }}>Make next edition</ActionButton>}
                <ActionButton className="small" onClick={async () => { await api(`/products/${it.productId}/evergreen`, { method: 'PUT', body: { evergreen: true } }); st.reload(); }}>Never expires</ActionButton>
              </div></td>
            </tr>
          ))}</tbody></table>
      )}
      {d.evergreen.length > 0 && <p className="small muted" style={{ marginBottom: 0 }}>Marked as never expiring: {d.evergreen.map((e: any, i: number) => <span key={e.productId}>{i > 0 && ', '}<Link to={`/products/${e.productId}`}>{e.title}</Link></span>)}.</p>}
    </Card>
  );
}

/** The scheduler's own state (owner, 2026-12-05: "scheduler more robust"): on or off, when it last looked, and sleep gaps. */
function SchedulerHealthLine() {
  const st = useApi<any>('/scheduler/health', { poll: 15000 });
  const h = st.data;
  const ago = (iso: string) => { const s = Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 1000)); return s < 90 ? `${s} s ago` : `${Math.round(s / 60)} min ago`; };
  return (
    <div className={`banner ${h && !h.enabled ? 'warn' : 'info'}`}>
      {h ? (h.enabled ? <><b>The scheduler is on.</b> It checks every {h.tickSeconds} s{h.lastTickAt ? `; last check ${ago(h.lastTickAt)}` : ''}. </> : <><b>The scheduler is off</b> (Settings → Making → Scheduler), so no plan runs by itself. Run now still works. </>) : null}
      Plans only run while the app is open. If the computer is off or asleep at a run's time, that run is recorded as missed, and the most recent one is made when the app is back (within the catch-up window).
      {h?.lastWakeAt && <div className="small" style={{ marginTop: 4 }}>The app noticed a {h.lastGapMinutes}-minute gap (computer asleep or app paused), up to {fmtDate(h.lastWakeAt)}. Missed runs from that time show below.</div>}
    </div>
  );
}

/** What the next run of a plan would make, chosen exactly as a real run chooses, with nothing made. */
function PlanPreview({ plan, onClose }: { plan: any; onClose: () => void }) {
  const st = useApi<any>(`/plans/${plan.id}/preview`);
  return (
    <Modal title={`What "${plan.name}" would make next`} onClose={onClose} footer={<button onClick={onClose}>Close</button>}>
      <Async state={st}>{(d) => (
        <>
          <p className="small muted" style={{ marginTop: 0 }}>Chosen the way a real run chooses: open ideas in Research that pass this plan's minimum score ({plan.min_score}) and confidence, not made in the last 30 days, up to {plan.quota} per run and {plan.per_category_max} per category. Nothing is made until the run.</p>
          {d.picked.length ? (
            <table className="t"><thead><tr><th>Idea</th><th>Product type</th><th>Category</th><th className="right">Score</th></tr></thead>
              <tbody>{d.picked.map((c: any) => <tr key={c.id}><td><Link to={`/research?open=${c.id}`}>{c.title}</Link></td><td className="small">{label(c.productType)}</td><td className="small">{c.category}</td><td className="right">{c.score ?? '—'}</td></tr>)}</tbody></table>
          ) : <Empty title="The next run would make nothing">{d.notes.join(' ') || 'No open idea passes this plan right now.'}</Empty>}
          {d.picked.length > 0 && d.notes.length > 0 && <p className="small muted">{d.notes.join(' ')}</p>}
          <p className="small muted" style={{ marginBottom: 0 }}>Looked at {d.considered} open idea{d.considered === 1 ? '' : 's'}.</p>
        </>
      )}</Async>
    </Modal>
  );
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DOW = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];

export function CalendarPage() {
  const [cursor, setCursor] = useState(() => { const d = new Date(); return new Date(d.getFullYear(), d.getMonth(), 1); });
  const from = new Date(cursor.getFullYear(), cursor.getMonth(), 1 - 7);
  const to = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 7);
  const cal = useApi<any>(`/calendar?from=${from.toISOString()}&to=${to.toISOString()}`, { poll: 15000 });
  const plans = useApi<any[]>('/plans', { poll: 15000 });
  const [editing, setEditing] = useState<any | null>(null);
  const [previewing, setPreviewing] = useState<any | null>(null);
  // Start of today, this week (Sunday, like the grid) and this month, in this computer's time zone.
  const since = useMemo(() => {
    const n = new Date();
    const day = new Date(n.getFullYear(), n.getMonth(), n.getDate());
    const week = new Date(day); week.setDate(day.getDate() - day.getDay());
    const month = new Date(n.getFullYear(), n.getMonth(), 1);
    return [day, week, month].map((d) => d.toISOString()).join(',');
  }, []);
  const made = useApi<number[]>(`/made-counts?since=${encodeURIComponent(since)}`, { poll: 15000 });
  const monthMade = (d: any) => (d.made as string[]).filter((iso) => { const x = new Date(iso); return x.getMonth() === cursor.getMonth() && x.getFullYear() === cursor.getFullYear(); }).length;
  return (
    <div className="page">
      <PageHead title="Production calendar" sub="Daily production plans: what ran, what was missed, what's next." actions={<button className="primary" onClick={() => setEditing({})}>New production plan</button>} />
      <SchedulerHealthLine />
      <div className="made-strip" aria-label="Things made">
        {['Made today', 'Made this week', 'Made this month'].map((t, i) => <div key={t} className="made-box"><div className="made-num">{made.data?.[i] ?? '…'}</div><div className="small muted">{t}</div></div>)}
      </div>
      <p className="small muted" style={{ marginTop: -6 }}>Counts everything the factory finished making, before review, including regenerations and versions that failed QA. Failed production is not counted.</p>
      <Card title={<>{MONTHS[cursor.getMonth()]} {cursor.getFullYear()}{cal.data ? <span className="small muted"> · {monthMade(cal.data)} made</span> : null}</>} actions={<><button className="small" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() - 1, 1))}>‹ Prev</button><button className="small" onClick={() => setCursor(new Date(new Date().getFullYear(), new Date().getMonth(), 1))}>Today</button><button className="small" onClick={() => setCursor(new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1))}>Next ›</button></>}>
        <Async state={cal}>{(d) => <MonthGrid cursor={cursor} data={d} />}</Async>
      </Card>
      <RefreshCard />
      <Card title="Production plans">
        <Async state={plans}>{(list) => list.length === 0 ? <Empty title="No production plans yet" action={<button className="primary" onClick={() => setEditing({})}>Create a plan</button>}>A plan picks eligible opportunities every day (within quotas, category rotation and a cost limit) and puts the results in a review batch.</Empty> : (
          <table className="t">
            <thead><tr><th>Plan</th><th>Schedule</th><th>Quota</th><th>Cost limit</th><th>Next run</th><th>Last runs</th><th /></tr></thead>
            <tbody>{list.map((p) => (
              <tr key={p.id}>
                <td><b>{p.name}</b><div className="small muted">{p.product_types.length ? p.product_types.join(', ') : 'all product types'} · {p.marketplaces.join(', ')}</div></td>
                <td>{p.enabled ? <Pill value="active" text="Enabled" /> : <Pill value="pending" text="Paused" />}<div className="small">{p.run_at} on {p.days_of_week.length === 7 ? 'every day' : p.days_of_week.map((d: number) => DOW[d]).join(', ')}</div></td>
                <td>{p.quota}/run<div className="small muted">max {p.per_category_max} per category</div></td>
                <td>{usd(p.max_cost_usd, 2)}</td>
                <td className="small">{p.enabled && p.nextRun ? fmtDate(p.nextRun) : '—'}</td>
                <td>{p.runs.slice(0, 3).map((r: any) => <div key={r.id} className="small"><Pill value={r.status} /> {r.slot.startsWith('manual:') ? 'manual' : fmtDate(r.slot, false)} · {r.products_created} made{r.batch_id && <> · <Link to={`/batches/${r.batch_id}`}>batch</Link></>}{r.notes?.length ? <div className="muted">{r.notes[r.notes.length - 1]}</div> : null}</div>)}</td>
                <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
                  <ActionButton className="small" onClick={async () => { await api(`/plans/${p.id}/run`, { method: 'POST', body: {} }); plans.reload(); cal.reload(); }} successText="Production run started">Run now</ActionButton>
                  <button className="small" onClick={() => setPreviewing(p)} title="See which ideas the next run would make, without making anything">What would it make?</button>
                  <button className="small" onClick={() => setEditing(p)}>Edit</button>
                  <ActionButton className="small" onClick={async () => { await api(`/plans/${p.id}`, { method: 'PATCH', body: { enabled: !p.enabled } }); plans.reload(); }}>{p.enabled ? 'Pause' : 'Enable'}</ActionButton>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
        )}</Async>
      </Card>
      <Async state={cal}>{(d) => d.seasonal.length ? (
        <Card title="Seasonal opportunities">
          <CompactList total={d.seasonal.length} shown={d.seasonal.length} noun="seasonal ideas" height={320}><table className="t"><tbody>{d.seasonal.map((o: any) => <tr key={o.id}><td>{o.title}</td><td>{o.seasonal_months.map((m: number) => MONTHS[m - 1]).join(', ')}</td><td><Pill value={o.status} /></td></tr>)}</tbody></table></CompactList>
        </Card>
      ) : null}</Async>
      {previewing && <PlanPreview plan={previewing} onClose={() => setPreviewing(null)} />}
      {editing && <PlanEditor plan={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); plans.reload(); cal.reload(); }} />}
    </div>
  );
}

function MonthGrid({ cursor, data }: { cursor: Date; data: any }) {
  const cells = useMemo(() => {
    const start = new Date(cursor.getFullYear(), cursor.getMonth(), 1);
    start.setDate(start.getDate() - start.getDay());
    return Array.from({ length: 42 }, (_, i) => new Date(start.getFullYear(), start.getMonth(), start.getDate() + i));
  }, [cursor]);
  const key = (d: Date) => `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
  const byDay = new Map<string, { text: string; tone: string; link?: string }[]>();
  const push = (iso: string, ev: { text: string; tone: string; link?: string }) => {
    const k = key(new Date(iso));
    if (!byDay.has(k)) byDay.set(k, []);
    byDay.get(k)!.push(ev);
  };
  for (const r of data.runs) {
    const at = r.slot.startsWith('manual:') ? r.slot.slice(7) : r.slot;
    const tone = r.status === 'missed' ? 'var(--warn-soft)' : r.status === 'failed' ? 'var(--bad-soft)' : r.status === 'running' || r.status === 'pending' ? 'var(--primary-soft)' : 'var(--ok-soft)';
    push(at, { text: `${r.plan}: ${label(r.status)}${r.products_created ? ` (${r.products_created})` : ''}`, tone, link: r.batch_id ? `/batches/${r.batch_id}` : undefined });
  }
  const madeByDay = new Map<string, number>();
  for (const iso of data.made ?? []) { const k = key(new Date(iso)); madeByDay.set(k, (madeByDay.get(k) ?? 0) + 1); }
  for (const u of data.upcoming) push(u.at, { text: `${u.plan} ${new Date(u.at).toLocaleTimeString([], { hour: 'numeric', minute: '2-digit' })}`, tone: 'var(--surface-2)' });
  const today = key(new Date());
  return (
    <div className="cal">
      {DOW.map((d) => <div key={d} className="dow">{d}</div>)}
      {cells.map((d) => (
        <div key={key(d)} className={`${d.getMonth() !== cursor.getMonth() ? 'out' : ''} ${key(d) === today ? 'today' : ''}`}>
          <span className="spread"><span className="muted">{d.getDate()}</span>{madeByDay.get(key(d)) ? <span className="made" title="Things made this day">{madeByDay.get(key(d))} made</span> : null}</span>
          {(byDay.get(key(d)) ?? []).slice(0, 4).map((e, i) => e.link ? <Link key={i} to={e.link} className="ev" style={{ background: e.tone, color: 'var(--text)' }}>{e.text}</Link> : <span key={i} className="ev" style={{ background: e.tone }}>{e.text}</span>)}
          {(byDay.get(key(d))?.length ?? 0) > 4 && <span className="more-ev" title={(byDay.get(key(d)) ?? []).slice(4).map((e) => e.text).join('\n')}>+{(byDay.get(key(d))?.length ?? 0) - 4} more</span>}
        </div>
      ))}
    </div>
  );
}

function PlanEditor({ plan, onClose, onSaved }: { plan: any; onClose: () => void; onSaved: () => void }) {
  const types = useApi<any[]>('/product-types');
  const cats = useApi<any[]>('/categories');
  const toast = useToast();
  const [f, setF] = useState({
    name: plan.name ?? 'Daily production', enabled: plan.enabled ? true : false, runAt: plan.run_at ?? '06:00', daysOfWeek: plan.days_of_week ?? [0, 1, 2, 3, 4, 5, 6],
    quota: plan.quota ?? 5, perCategoryMax: plan.per_category_max ?? 2, categoryRotation: plan.category_rotation ?? [], productTypes: plan.product_types ?? [],
    marketplaces: plan.marketplaces ?? ['etsy'], maxCostUsd: plan.max_cost_usd ?? 2, minScore: plan.min_score ?? 60, minConfidence: plan.min_confidence ?? 0.35,
    jitterMinutes: plan.jitter_minutes ?? 15, runOn: plan.run_on ?? '',
  });
  const settings = useApi<any>('/settings');
  const set = (k: string, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const toggle = (k: 'daysOfWeek' | 'productTypes' | 'marketplaces' | 'categoryRotation', v: any) => set(k, (f[k] as any[]).includes(v) ? (f[k] as any[]).filter((x) => x !== v) : [...(f[k] as any[]), v]);
  const save = async () => {
    try {
      if (plan.id) await api(`/plans/${plan.id}`, { method: 'PATCH', body: f });
      else await api('/plans', { body: f });
      toast('Plan saved');
      onSaved();
    } catch (e) {
      toast((e as Error).message, 'bad');
    }
  };
  return (
    <Modal title={plan.id ? 'Edit production plan' : 'New production plan'} onClose={onClose} wide footer={<>{plan.id && <ActionButton className="danger" confirm="Delete this plan? Past runs are kept in history only while the plan exists." onClick={async () => { await api(`/plans/${plan.id}`, { method: 'DELETE' }); onSaved(); }}>Delete</ActionButton>}<button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save plan</button></>}>
      <div className="form">
        <label className="f">Name<input value={f.name} onChange={(e) => set('name', e.target.value)} /></label>
        <label className="f">Run at (local time)<input type="time" value={f.runAt} onChange={(e) => set('runAt', e.target.value)} /></label>
        <label className="f">Spread the start (minutes)<input type="number" min={0} max={180} value={f.jitterMinutes} onChange={(e) => set('jitterMinutes', Number(e.target.value))} /><span className="field-help">Starts up to this long after the set time, a different amount each day, so runs don't hit AI providers on the exact minute.</span></label>
        <label className="f">Run on computer<input value={f.runOn} placeholder="Any computer" onChange={(e) => set('runOn', e.target.value)} /><span className="field-help">Leave empty to run on whichever computer has the app open. This one is called “{settings.data?.machine ?? '…'}”.</span></label>
        <label className="f">Products per run<input type="number" min={1} max={50} value={f.quota} onChange={(e) => set('quota', Number(e.target.value))} /></label>
        <label className="f">Max per category per run<input type="number" min={1} max={50} value={f.perCategoryMax} onChange={(e) => set('perCategoryMax', Number(e.target.value))} /></label>
        <label className="f">Cost limit per run (USD, estimated)<input type="number" min={0} step={0.1} value={f.maxCostUsd} onChange={(e) => set('maxCostUsd', Number(e.target.value))} /><span className="field-help">AI calls stop once the estimate would exceed this.</span></label>
        <label className="f">Minimum score (0–100)<input type="number" min={0} max={100} value={f.minScore} onChange={(e) => set('minScore', Number(e.target.value))} /><span className="field-help">A starting point — adjust as you learn.</span></label>
        <label className="f">Minimum evidence confidence (0–1)<input type="number" min={0} max={1} step={0.05} value={f.minConfidence} onChange={(e) => set('minConfidence', Number(e.target.value))} /></label>
        <label className="check" style={{ alignSelf: 'end' }}><input type="checkbox" checked={f.enabled} onChange={(e) => set('enabled', e.target.checked)} /> Enabled</label>
      </div>
      <h3 style={{ marginTop: 16 }}>Days</h3>
      <div className="row">{DOW.map((d, i) => <label key={d} className="check"><input type="checkbox" checked={f.daysOfWeek.includes(i)} onChange={() => toggle('daysOfWeek', i)} />{d}</label>)}</div>
      <h3 style={{ marginTop: 16 }}>Marketplaces for listings</h3>
      <div className="row">{MARKETPLACES.map((m) => <label key={m} className="check"><input type="checkbox" checked={f.marketplaces.includes(m)} onChange={() => toggle('marketplaces', m)} />{label(m)}</label>)}</div>
      <h3 style={{ marginTop: 16 }}>Product types <span className="muted small">(none selected = all)</span></h3>
      <Async state={types}>{(list) => <div className="row">{list.filter((t) => t.id !== 'bundle' && !t.importOnly).map((t) => <label key={t.id} className="check"><input type="checkbox" checked={f.productTypes.includes(t.id)} onChange={() => toggle('productTypes', t.id)} />{t.name}</label>)}</div>}</Async>
      <h3 style={{ marginTop: 16 }}>Category rotation <span className="muted small">(none selected = rotate through all; order follows selection)</span></h3>
      <Async state={cats}>{(list) => <div className="row">{list.map((c) => <label key={c.id} className="check"><input type="checkbox" checked={f.categoryRotation.includes(c.name)} onChange={() => toggle('categoryRotation', c.name)} />{c.name}</label>)}</div>}</Async>
    </Modal>
  );
}
