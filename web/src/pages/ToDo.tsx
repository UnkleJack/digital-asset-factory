import { Link } from 'react-router';
import { IdeaButton } from '../ideas.tsx';
import { useApi } from '../api.ts';
import { Async, Card, PageHead, Pill } from '../ui.tsx';
import { ago, fmtDate, label, providerLabel, usd } from '../format.ts';
import { stepName } from '../kickback.ts';
import { count, quietLines, todoLines, type Line, type Todo } from '../todo.ts';
import { BmoChat } from './BmoChat.tsx';

/*
 * The home page (owner, 2026-12-26). It used to be a panel of big buttons for every screen, with a wall of numbers
 * under it. Now it answers one question, "what needs me?": one line per thing that is waiting, most urgent first, each
 * with one button. The factory's numbers are still here, folded away at the bottom.
 */

export function ToDo() {
  const state = useApi<any>('/dashboard', { poll: 5000 });
  const todo = useApi<Todo>('/todo', { poll: 10000 });
  return (
    <div className="page">
      <PageHead page="/" actions={<IdeaButton />} />
      <Async state={state}>{(d) => (
        <>
          {!d.providers.chrome && <div className="banner bad"><b>The factory can't find Google Chrome, and Chrome draws every page.</b> Nothing can be finished until you install it, or say where it is in <Link to="/settings?tab=rendering">Settings → Making → Rendering</Link>.</div>}
          <Async state={todo}>{(t) => {
            const lines = todoLines(t, d.counts.needsReconciliation);
            const quiet = quietLines(t);
            return (
              <>
                {lines.length ? <div className="todo">{lines.map((x) => <TodoLine key={x.text} x={x} />)}</div>
                  : <div className="todo-none"><b>Nothing needs you right now.</b> <span>Make something new, or let the <Link to="/calendar">Schedule</Link> do it for you.</span></div>}
                {quiet.length > 0 && <><h2 className="section-title">Moving along by itself</h2><div className="todo quiet">{quiet.map((x) => <TodoLine key={x.text} x={x} />)}</div></>}
              </>
            );
          }}</Async>
          <div className="now-strip">
            <div><span>Making now</span><b>{d.jobs.running.length ? <Link to="/jobs">{[...new Set(d.jobs.running.map((j: any) => stepName(j.type)))].join(', ')}</Link> : d.jobs.queued ? <Link to="/jobs">{count(d.jobs.queued, 'step')} waiting to start</Link> : 'Nothing'}</b></div>
            <div><span>AI for words</span><b>{d.providers.text.mode === 'ai' ? aiLabel(d.providers.text) : <Link to="/settings?tab=ai" title={d.providers.text.reason ?? undefined}>Not on, so the built-in library writes them</Link>}</b></div>
            <div><span>Schedule</span><b><Link to="/calendar">{d.nextRun ? `${d.nextRun.plan}, ${fmtDate(d.nextRun.at)}` : 'No plans running'}</Link></b></div>
          </div>
          <BmoChat />
          <FactoryNumbers d={d} />
        </>
      )}</Async>
    </div>
  );
}

function TodoLine({ x }: { x: Line }) {
  return (
    <div className="todo-line">
      <span className="todo-n" aria-hidden="true">{x.n}</span>
      <span className="todo-text"><b>{x.text}</b><span>{x.sub}</span></span>
      <Link className="btn" to={x.to}>{x.go}</Link>
    </div>
  );
}

/** The old Dashboard's numbers, for when you want them. Remembers whether you left it open. */
function FactoryNumbers({ d }: { d: any }) {
  return (
    <details className="numbers" open={localStorage.getItem('todo:numbers') === 'open'} onToggle={(e) => localStorage.setItem('todo:numbers', (e.target as HTMLDetailsElement).open ? 'open' : 'closed')}>
      <summary>Factory numbers</summary>
      <div className="grid g4">
        <Stat value={d.counts.products} label="Products" to="/library" />
        <Stat value={d.counts.inProduction} label="Being made" to="/jobs" />
        <Stat value={d.counts.approved} label="Approved" to="/library?versionStatus=approved" />
        <Stat value={d.counts.publishedManual + d.counts.publishedVerified} label="Listings up in shops" to="/publishing" />
      </div>
      <div className="grid g2" style={{ marginTop: 14 }}>
        <Card title="Recent stops" actions={<Link to="/jobs">Jobs log</Link>}>
          <div className="kv"><span>AI cost, 30 days</span><span>{usd(d.cost30?.usd ?? 0, 2)} estimated{d.cost30?.unknown ? ` (+${d.cost30.unknown} calls with unknown cost)` : ''}</span></div>
          {d.jobs.recentFailures.length === 0 ? <p className="muted small" style={{ marginBottom: 0 }}>No failed steps on record.</p> : d.jobs.recentFailures.map((j: any) => <div key={j.id} className="small" style={{ marginTop: 6 }}><b>{j.title ?? label(j.type)}</b>: stopped while {stepName(j.type)} <span className="muted">({ago(j.updated_at)})</span></div>)}
        </Card>
        <Card title="Recent scheduled runs" actions={<Link to="/calendar">Schedule</Link>}>
          {d.recentRuns.length > 0 ? <table className="t"><tbody>{d.recentRuns.map((r: any) => <tr key={r.id}><td>{r.plan}</td><td><Pill value={r.status} /></td><td className="muted small">{r.slot.startsWith('manual:') ? `by hand ${fmtDate(r.slot.slice(7))}` : fmtDate(r.slot)}</td><td className="right small">{r.products_created} made{r.items_skipped ? `, ${r.items_skipped} skipped` : ''}</td></tr>)}</tbody></table> : <p className="muted small" style={{ marginTop: 0 }}>None yet.</p>}
          <p className="muted small" style={{ marginBottom: 0 }}>Scheduled runs only happen while this app is running. Missed runs are recorded, and the latest is caught up at start-up.</p>
        </Card>
        <Card title="Connections">
          <div className="kv">
            <span>Text AI</span><span>{d.providers.text.mode === 'ai' ? <Pill value="ready" text={aiLabel(d.providers.text)} /> : <Pill value="pending" text="Not active" />}</span>
            <span>Image AI</span><span>{d.providers.image.configured ? <Pill value="ready" text={aiLabel(d.providers.image)} /> : <Pill value="pending" text="Not set up" />}</span>
            <span>Drawing pages</span><span>{d.providers.chrome ? <Pill value="ready" text="Chrome found" /> : <Pill value="failed" text="Chrome missing" />}</span>
            {d.marketplaces.map((m: any) => <span key={m.id} style={{ display: 'contents' }}><span>{m.name}</span><span>{m.directPublishing ? <Pill value="ready" text="Posts for you" /> : <Pill value="export_prepared" text="You post it, using an export" />}</span></span>)}
          </div>
        </Card>
      </div>
    </details>
  );
}

function Stat({ value, label: text, to }: { value: number; label: string; to: string }) {
  return <Link to={to} className="card" style={{ color: 'inherit', textDecoration: 'none' }}><div className="stat">{value ?? 0}</div><div className="stat-label">{text}</div></Link>;
}

/** "NVIDIA NIM · model", plus "(backup)" when the selected provider has no key and a backup will answer instead. */
function aiLabel(p: { provider: string; model: string | null; selected: string }): string {
  const name = providerLabel(p.provider);
  const base = p.model ? `${name} · ${p.model}` : name;
  return p.selected && p.selected !== p.provider ? `${base} (backup for ${providerLabel(p.selected)})` : base;
}
