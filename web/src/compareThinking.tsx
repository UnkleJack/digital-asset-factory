import { useRef, useState, type ReactNode, type UIEvent } from 'react';
import { api, useApi } from './api.ts';
import { ActionButton, Async, Card, Pill } from './ui.tsx';
import { fmtDate, label } from './format.ts';

/** A product's words as a plain list: headings for the parts, bullets for lists, so nobody has to read code. */
function Words({ value }: { value: unknown }) {
  if (value === null || value === undefined || value === '') return null;
  if (Array.isArray(value)) return <ul style={{ margin: '2px 0 8px', paddingLeft: 20 }}>{value.map((v, i) => <li key={i}><Words value={v} /></li>)}</ul>;
  if (typeof value === 'object') return <>{Object.entries(value as Record<string, unknown>).map(([k, v]) => <div key={k}><b>{label(k.replace(/([A-Z])/g, ' $1').toLowerCase())}</b>{typeof v === 'object' ? <Words value={v} /> : <>: <Words value={v} /></>}</div>)}</>;
  return <>{String(value)}</>;
}

const PICK_TEXT: Record<string, string> = { a: 'A is better', b: 'B is better', same: 'About the same' };
const lessName = (against?: string) => (against === 'low' ? 'Thinking low' : 'Thinking off');
const lower = (t: string) => t.charAt(0).toLowerCase() + t.slice(1);
const times = (n: number) => `${n} time${n === 1 ? '' : 's'}`;
const took = (s: number) => (s < 90 ? `${Math.round(s)} second${Math.round(s) === 1 ? '' : 's'}` : `${Math.round(s / 6) / 10} minutes`);
const ago = (iso: string) => { const m = Math.floor((Date.now() - Date.parse(iso)) / 60_000); return m < 1 ? 'less than a minute ago' : `${m} minute${m === 1 ? '' : 's'} ago`; };

/** A and B next to each other. Scrolling one scrolls the other, so the same lines stay side by side. */
function TwoUp({ title, a, b, scroll }: { title: string; a: ReactNode; b: ReactNode; scroll?: boolean }) {
  const boxes = useRef<(HTMLDivElement | null)[]>([null, null]);
  const follow = (i: number) => (e: UIEvent<HTMLDivElement>) => { const o = boxes.current[1 - i]; if (o && Math.abs(o.scrollTop - e.currentTarget.scrollTop) > 1) o.scrollTop = e.currentTarget.scrollTop; };
  return (
    <>
      <h4 style={{ margin: '14px 0 6px' }}>{title}{scroll && <span className="muted small" style={{ fontWeight: 400 }}> (scroll to read them all; both sides move together)</span>}</h4>
      <div className="grid g2">
        {[a, b].map((body, i) => (
          <div key={i} ref={(el) => { boxes.current[i] = el; }} onScroll={scroll ? follow(i) : undefined} className="card small" style={scroll ? { maxHeight: 340, overflowY: 'auto' } : undefined}>
            <b>{'AB'[i]}</b>{body}
          </div>
        ))}
      </div>
    </>
  );
}

const Listing = ({ side }: { side: any }) => (!side?.listing ? <p className="muted">No listing was written.</p>
  : <><p><b>{side.listing.title}</b></p><p style={{ whiteSpace: 'pre-wrap' }}>{side.listing.description}</p><p className="muted">Tags: {side.listing.tags.join(', ')}</p></>);
const PageWords = ({ side }: { side: any }) => (!side || side.words === null ? <p className="muted">No words were written.</p> : <div style={{ marginTop: 6 }}><Words value={side.words} /></div>);

/** Settings → AI: the same products written with NVIDIA's thinking on and turned down, judged without knowing which is which. */
export function CompareThinking({ nvidia, onChanged }: { nvidia?: { model: string; thinking?: string }; onChanged: () => void }) {
  const [poll, setPoll] = useState(false);
  const st = useApi<{ comparison: any; plan: any }>('/ai/compare-thinking', { poll: poll ? 5000 : undefined });
  const c = st.data?.comparison;
  const plan = st.data?.plan;
  const busy = !!c && c.status === 'running';
  if (busy !== poll && st.data) setPoll(busy);
  const n = plan?.products.length ?? 0;
  const start = (against: 'low' | 'off') => async () => { await api('/ai/compare-thinking', { body: { against } }); await st.reload(); };
  const confirm = c && !busy && c.left > 0 ? `You still have ${c.left} to judge. Starting again takes them off this screen, with the picks you made. Start again anyway?` : undefined;
  const now = nvidia?.thinking ?? 'on';
  const less = lessName(c?.against);
  return (
    <Card title="Compare thinking" actions={busy
      ? <ActionButton className="small" disabled={c.stopping} onClick={async () => { await api('/ai/compare-thinking/stop', { body: {} }); await st.reload(); }}>{c.stopping ? 'Stopping after this product' : 'Stop'}</ActionButton>
      : <>
        <ActionButton className={`${c && c.left > 0 ? '' : 'primary '}small`} disabled={!plan || !!plan.blocked} confirm={confirm} onClick={start('off')}>Test on against off</ActionButton>
        <ActionButton className="small" disabled={!plan || !!plan.blocked} confirm={confirm} onClick={start('low')}>Test on against low</ActionButton>
      </>}>
      <p className="small muted" style={{ marginTop: 0 }}>NVIDIA's Nemotron models think before they answer, and you wait while they do. This test shows whether turning that down makes the writing worse. It writes the same products <b>twice</b>, with thinking on and with it turned down, and shows them as A and B without saying which is which. You pick the better one each time. Then it tells you which was which and how long each took.</p>
      <p className="small muted">Your products don't change. Only NVIDIA is asked, with your own key, so no paid backup is used.{n > 0 && !plan.blocked && <> It will use your {n === 1 ? 'newest product' : `${n} newest products`}, which takes about <b>{n * 4} calls</b> and often several minutes.</>} Your setting now: <b>{label(`Thinking ${now}`)}</b>.</p>
      {plan?.blocked && !busy && <div className="banner warn">{plan.blocked}</div>}
      <Async state={st}>{() => !c ? null : <>
        <p className="small"><b>{fmtDate(c.startedAt)}</b> · Thinking on against {lower(less).replace('thinking ', '')} · {c.model}</p>
        {busy && <div className="banner info"><span className="spinner" /> Writing product {Math.min(c.written + 1, c.total)} of {c.total}. Started {ago(c.startedAt)}. You can leave this page; it keeps going.</div>}
        {c.note && <div className="banner warn">{c.note}</div>}
        {c.error && <div className="banner warn">{c.error}{c.left > 0 ? ` You can still judge the ${c.left} that ${c.left === 1 ? 'was' : 'were'} finished.` : ''}</div>}
        {!busy && c.left > 0 && <p><b>{c.left} still to judge.</b> Open each one, read A and B, and pick.{c.left === 1 && ' This is the last one. After you pick, you see which was which, and your picks are final.'}</p>}
        {c.result && (c.result.counted > 0 || c.result.sums.on.noAnswer + c.result.sums.less.noAnswer > 0) && <Result r={c.result} against={c.against} now={now} onChanged={onChanged} />}
        {!busy && c.pairs.map((p: any) => (
          <details key={p.id} style={{ marginTop: 12 }}>
            <summary><b>{p.title}</b> <span className="muted small">{p.type}</span> {p.leftOut ? <Pill value="archived" text={p.leftOut === 'not written' ? 'Not written' : 'Left out'} /> : p.pick ? <Pill value="ready" text={PICK_TEXT[p.pick]} /> : <Pill value="pending" text="Not judged yet" />}</summary>
            {p.leftOut && <p className="small muted">{p.leftOut === 'not written' ? 'It stopped before this one was written.' : `You don't need to judge this one: ${p.leftOut}.`}</p>}
            {p.a && p.b && <>
              {c.revealed && <p className="small"><b>A</b> was {lower(p.a.thinking === 'on' ? 'Thinking on' : less)}, {took(p.a.seconds)}. <b>B</b> was {lower(p.b.thinking === 'on' ? 'Thinking on' : less)}, {took(p.b.seconds)}.</p>}
              <TwoUp title="Etsy listing" a={<Listing side={p.a} />} b={<Listing side={p.b} />} />
              <TwoUp title="Words on the pages" a={<PageWords side={p.a} />} b={<PageWords side={p.b} />} scroll />
            </>}
            {!c.revealed && !p.leftOut && <div className="row" style={{ marginTop: 10 }}>
              {(['a', 'same', 'b'] as const).map((k) => <ActionButton key={k} className={`small${p.pick === k ? ' primary' : ''}`} onClick={async () => { await api('/ai/compare-thinking/pick', { body: { id: c.id, pairId: p.id, pick: k } }); await st.reload(); }}>{PICK_TEXT[k]}</ActionButton>)}
            </div>}
          </details>
        ))}
        {!busy && c.earlier && <details style={{ marginTop: 16 }}><summary>Your last test of on against {c.earlier.against} ({fmtDate(c.earlier.startedAt)})</summary><Result r={c.earlier.result} against={c.earlier.against} now={now} onChanged={onChanged} /></details>}
      </>}</Async>
    </Card>
  );
}

/** What the picks and the times add up to, in words first, with the buttons to act on it. */
function Result({ r, against, now, onChanged }: { r: any; against: 'low' | 'off'; now: string; onChanged: () => void }) {
  const less = lessName(against);
  const { on, less: down } = r.sums;
  const faster = r.counted && down.seconds > 0 ? on.seconds / down.seconds : 0;
  const speed = !faster ? '' : faster >= 1.2 ? `${less} was about ${Math.round(faster * 10) / 10} times faster. ` : faster <= 0.8 ? `${less} was slower, not faster. ` : 'Both took about the same time. ';
  const advice = !r.counted ? '' : r.noEffect ? `${less} wrote about as much as on, so NVIDIA probably didn't act on it. There's no reason to switch.`
    : r.on > r.less ? 'You liked thinking on better, so keep it on.'
      : faster >= 1.2 ? `You didn't like thinking on better, so ${lower(less)} looks worth switching to.`
        : 'It saves no real time, so there\'s no reason to switch.';
  const set = (to: string) => async () => { await api('/settings/generation', { method: 'PATCH', body: { nvidia: { thinking: to } } }); onChanged(); };
  const per = (x: number) => took(x / r.counted);
  return (
    <>
      <div className="banner info">
        {r.counted > 0 ? <><b>{speed}{advice}</b><br />You picked thinking on {times(r.on)} and {lower(less)} {times(r.less)}, and saw no difference {times(r.same)}.{r.counted < 5 ? ` That's only ${r.counted} product${r.counted === 1 ? '' : 's'}, so treat it as a hint.` : ' Five products is a small test, so treat it as a hint.'}</> : <b>No product got an answer on both sides, so there was nothing to judge.</b>}
        {on.noAnswer + down.noAnswer > 0 && <><br />Got no answer: thinking on {on.noAnswer} of {r.written}, {lower(less)} {down.noAnswer} of {r.written}.</>}
      </div>
      <div className="row" style={{ margin: '10px 0' }}>
        {now === against ? <span className="small">{less} is your setting now.</span> : <ActionButton className={`small${advice.includes('worth switching') ? ' primary' : ''}`} successText={`Saved. New writing uses ${lower(less)}.`} onClick={set(against)}>Switch to {lower(less)}</ActionButton>}
        {now === 'on' ? <span className="small">Thinking on is your setting now.</span> : <ActionButton className="small" successText="Saved. New writing uses thinking on." onClick={set('on')}>Go back to thinking on</ActionButton>}
      </div>
      <table className="t"><thead><tr><th></th><th>Time per product</th><th>Got no answer</th><th>Had to ask again</th><th>Listing problems</th></tr></thead>
        <tbody>{([['Thinking on', on], [less, down]] as const).map(([name, x]) => <tr key={name}><td>{name}</td><td>{r.counted ? per(x.seconds) : 'not known'}</td><td>{x.noAnswer} of {r.written}</td><td>{r.counted ? times(x.retries) : 'not known'}</td><td>{r.counted ? x.issues : 'not known'}</td></tr>)}</tbody></table>
    </>
  );
}
