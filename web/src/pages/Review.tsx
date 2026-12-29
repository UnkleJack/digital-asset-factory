import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, Navigate, useParams, useSearchParams } from 'react-router';
import { api, useApi } from '../api.ts';
import { assetPreview, FileLink, usePreviews } from '../previews.tsx';
import { CompactList, CompactRow, useReveal } from '../compact.tsx';
import { ActionButton, AssetImg, Async, Card, CheckList, Loading, Modal, PageHead, Pill, useAdvice, useToast } from '../ui.tsx';
import { BoxDrawer, SavedBoxes, type DraftBox } from '../reviewBoxes.tsx';
import { OldNotes } from '../oldNotes.tsx';
import { useRemakeSettings } from '../remakeSettings.tsx';
import { ReasonPicks } from '../reasons.tsx';
import { ago, bytes, generatorLabel, label, money, pct, usd } from '../format.ts';
import { ProfitLine } from '../profit.tsx';
import { StartOverWindow } from '../startOver.tsx';
import { explainCheck, fieldProblem, reasonLabel } from '../kickback.ts';

/*
 * The Review page (owner, 2026-12-26; it was called Batch approval). Everything waiting for a decision is one flat
 * list, newest first, with the picked product beside it. Batches still exist underneath: they're a filter here, and
 * old links to a batch land on it. Nothing leaves the app without an approval on this page.
 */

type Row = { itemId: string; versionId: string; productId: string; title: string; productType: string; versionNo: number; finishedAt: string; warnings: number | null; onHold: boolean; approvedEarlier: boolean; again: boolean; batches: { id: string; name: string }[] };
type List = { waiting: Row[]; batches: { id: string; name: string; fromPlan: boolean; waiting: number }[] };

/** /batches/<id> was a page of its own; now it's this page with that batch picked. */
export function OldBatchLink() {
  const { id } = useParams();
  const [sp] = useSearchParams();
  const n = new URLSearchParams(sp);
  n.set('batch', id ?? '');
  return <Navigate to={`/batches?${n}`} replace />;
}

export function Review() {
  const [sp, setSp] = useSearchParams();
  const st = useApi<List>('/review', { poll: 8000 });
  const batch = sp.get('batch') ?? '';
  const waiting = st.data?.waiting ?? [];
  // Just decided: out of the list right away, without waiting for the next refresh to say so.
  const [gone, setGone] = useState<string[]>([]);
  useEffect(() => setGone([]), [st.data]);
  const list = useMemo(() => waiting.filter((r) => !gone.includes(r.itemId) && (!batch || r.batches.some((b) => b.id === batch))), [waiting, batch, gone]);
  // Which product is open lives in the address, so refreshing, going back, and links from other pages all keep it.
  const version = sp.get('version');
  const sel = sp.get('item') ?? (version ? waiting.find((r) => r.versionId === version)?.itemId : undefined);
  const pick = (item: string | null, replace = false) => {
    const n = new URLSearchParams(sp);
    n.delete('version');
    if (item) n.set('item', item); else n.delete('item');
    setSp(n, { replace });
  };
  // Nothing picked yet: open the first one. It's written into the address, so a new arrival can't swap it under you.
  useEffect(() => { if (st.data && !sel && list.length) pick(list[0].itemId, true); }, [st.data, sel, list]); // eslint-disable-line react-hooks/exhaustive-deps

  const detail = useRef<HTMLDivElement>(null);
  const open = (item: string) => {
    pick(item);
    // On a narrow window the product sits under the list, so bring it into view.
    requestAnimationFrame(() => { const el = detail.current; if (el && el.getBoundingClientRect().top > window.innerHeight * 0.6) el.scrollIntoView({ block: 'start' }); });
  };
  /** After a decision: the next one down the list, or the one above when that was the last. */
  const next = () => {
    const at = list.findIndex((r) => r.itemId === sel);
    pick((list[at + 1] ?? list[at - 1])?.itemId ?? null, true);
    if (sel) setGone((g) => [...g, sel]);
    st.reload();
  };
  // Lives here, not on the product's card, because the card moves on to the next product as soon as this one is decided.
  const [startingOver, setStartingOver] = useState<string | null>(null);
  const batchName = st.data?.batches.find((b) => b.id === batch)?.name;

  return (
    <div className="page">
      <PageHead page="/batches" />
      <OldNotes />
      <Async state={st}>{(d) => (
        <>
          <div className="review">
            <div className="review-side">
              <div className="review-label">Waiting for you ({list.length}) · newest first</div>
              {(d.batches.length > 1 || batch) && (
                <select value={batch} onChange={(e) => { const n = new URLSearchParams(); if (e.target.value) n.set('batch', e.target.value); setSp(n); }} aria-label="Batch or production plan">
                  <option value="">Everything</option>
                  {batch && !batchName && <option value={batch}>One batch</option>}
                  {d.batches.map((b) => <option key={b.id} value={b.id}>{b.name} ({b.waiting}){b.fromPlan ? ', from a plan' : ''}</option>)}
                </select>
              )}
              <WaitingList rows={list} sel={sel} open={open} />
              {list.length === 0 && <div className="todo-none"><b>{batch ? 'Nothing in this batch is waiting.' : 'You\'re all caught up.'}</b> <span>{batch ? <button type="button" className="linklike" onClick={() => setSp(new URLSearchParams())}>Show everything that is</button> : 'Finished products show up here by themselves.'}</span></div>}
            </div>
            <div className="review-main" ref={detail}>
              {sel ? <Picked key={sel} id={sel} onDecided={next} reload={st.reload} onStartOver={setStartingOver} /> : version && !waiting.some((r) => r.versionId === version) && waiting.length > 0 ? <Loading /> : null}
            </div>
          </div>
          {batch && <BatchItems id={batch} sel={sel} open={open} />}
          <SetAsideList open={open} onBack={st.reload} />
          <PastBatches />
        </>
      )}</Async>
      {startingOver && <StartOverWindow versionId={startingOver} onClose={() => setStartingOver(null)} onDone={() => { setStartingOver(null); st.reload(); }} />}
    </div>
  );
}

/** What a waiting product's line says about it. */
function rowState(r: Row): { text: string; tone: string }[] {
  const out: { text: string; tone: string }[] = [];
  if (r.onHold) out.push({ text: 'On hold', tone: 'info' });
  if (r.approvedEarlier) out.push({ text: 'Approved, with something you never looked at', tone: 'warn' });
  else if (r.warnings === 0) out.push({ text: 'Checks passed', tone: 'ok' });
  else out.push({ text: r.warnings === null ? 'Something to look at' : `${r.warnings} thing${r.warnings === 1 ? '' : 's'} to look at`, tone: 'warn' });
  if (r.again) out.push({ text: `Back as v${r.versionNo}`, tone: 'info' });
  return out;
}

function WaitingList({ rows, sel, open }: { rows: Row[]; sel?: string; open: (item: string) => void }) {
  const at = rows.findIndex((r) => r.itemId === sel);
  const { shown, total, more } = useReveal(rows, 50, at + 1);
  return (
    <div className="review-list">
      {shown.map((r) => (
        <button key={r.itemId} type="button" className={`review-row${r.itemId === sel ? ' on' : ''}`} aria-current={r.itemId === sel} onClick={() => open(r.itemId)}>
          <b>{r.title}</b>
          <span className="small muted">{label(r.productType)} · v{r.versionNo} · {ago(r.finishedAt)}</span>
          <span className="review-tags">{rowState(r).map((s) => <span key={s.text} className={`pill ${s.tone}`}>{s.text}</span>)}</span>
        </button>
      ))}
      {shown.length < total && <button className="small" onClick={more}>Show more ({total - shown.length} left)</button>}
    </div>
  );
}

function Picked({ id, onDecided, reload, onStartOver }: { id: string; onDecided: () => void; reload: () => void; onStartOver: (versionId: string) => void }) {
  const st = useApi<any>(`/batch-items/${id}`, { poll: 5000 });
  return <Async state={st}>{(it) => <ItemCard it={it} onDecided={onDecided} reload={() => { st.reload(); reload(); }} onStartOver={onStartOver} />}</Async>;
}

/** Everything in the picked batch, decided ones too. */
function BatchItems({ id, sel, open }: { id: string; sel?: string; open: (item: string) => void }) {
  const st = useApi<any>(`/batches/${id}`, { poll: 15000 });
  const [show, setShow] = useState(false);
  const d = st.data;
  if (!d) return st.error ? <p className="small muted">{st.error}</p> : null;
  return (
    <Card title={`Everything in "${d.batch.name}" (${d.items.length})`} actions={<button className="small" aria-expanded={show} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>}>
      <p className="small muted" style={{ margin: 0 }}>{d.batch.status === 'collecting' ? 'Some of it is still being made.' : `Started ${ago(d.batch.created_at)}.`} Decided ones are here too.</p>
      {show && <div style={{ marginTop: 10 }}><CompactList total={d.items.length} shown={d.items.length} noun="products" height={360}>
        {d.items.map((it: any) => {
          const decided = it.decisions.find((x: any) => !x.invalidated_at);
          return <CompactRow key={it.item.id} className={it.item.id === sel ? 'on' : ''} main={<><b>{it.product.title}</b> <span className="small muted">v{it.version.version_no}</span></>}
            sub={decided ? `${decided.decision === 'approved' ? 'You approved it' : reasonLabel({ reason: decided.decision, startedOver: !!decided.started_over })} ${ago(decided.decided_at)}` : label(it.version.status)}
            actions={<button className="small" onClick={() => open(it.item.id)}>Open</button>} />;
        })}
      </CompactList></div>}
    </Card>
  );
}

/**
 * Taken off by hand with "Set aside" (owner, 2026-12-12). Folded away, because the point is to stop seeing them. Not
 * decided, not rejected, nothing deleted: Put back returns them.
 */
function SetAsideList({ open, onBack }: { open: (item: string) => void; onBack: () => void }) {
  const st = useApi<any[]>('/set-aside', { poll: 15000 });
  const [show, setShow] = useState(false);
  const toast = useToast();
  const list = st.data ?? [];
  if (!list.length) return null;
  const back = async (versionId: string) => { await api(`/versions/${versionId}/set-aside`, { method: 'DELETE' }); toast('Put back'); st.reload(); onBack(); };
  return (
    <Card title={`Set aside (${list.length})`} actions={<button className="small" aria-expanded={show} onClick={() => setShow(!show)}>{show ? 'Hide' : 'Show'}</button>}>
      <p className="small muted" style={{ margin: 0 }}>You took these off Review and Fix by hand. Nothing was decided or deleted, and the AI learns nothing from them.</p>
      {show && (
        <div style={{ marginTop: 10 }}><CompactList total={list.length} shown={list.length} noun="items" height={280}>
          {list.map((r) => (
            <CompactRow key={r.version_id} main={<><Link to={`/products/${r.product_id}`}><b>{r.title}</b></Link> <span className="muted small">v{r.version_no}{r.current ? '' : ' (older version)'}</span></>}
              sub={<>{label(r.product_type)} · set aside {ago(r.set_at)}{r.note ? <> · "{r.note}"</> : null}</>}
              actions={<>{r.item_id && <button className="small" onClick={() => open(r.item_id)}>Open</button>} <ActionButton className="small" onClick={() => back(r.version_id)}>Put back</ActionButton></>} />
          ))}
        </CompactList></div>
      )}
    </Card>
  );
}

/** Finished batches, for looking something up. Only loaded when opened. */
function PastBatches() {
  const [show, setShow] = useState(false);
  return (
    <details className="numbers" onToggle={(e) => setShow((e.target as HTMLDetailsElement).open)}>
      <summary>Look up an older batch</summary>
      {show && <PastBatchList />}
    </details>
  );
}
function PastBatchList() {
  const st = useApi<any[]>('/batches');
  return <Async state={st}>{(all) => all.length === 0 ? <p className="muted small">No batches yet. Every scheduled run makes one, and so does each product you make yourself.</p> : (
    <CompactList total={all.length} shown={all.length} noun="batches" height={320}>
      {all.map((b) => <CompactRow key={b.id} main={<Link to={`/batches?batch=${b.id}`}><b>{b.name}</b></Link>} sub={`${b.items} product${b.items === 1 ? '' : 's'}${b.awaiting ? `, ${b.awaiting} waiting for you` : ''} · ${b.origin === 'scheduler' ? 'from a production plan · ' : ''}${ago(b.created_at)}`} />)}
    </CompactList>
  )}</Async>;
}

/** Why this product is in the list a second time, from what was recorded about the version before it. */
function WhyAgain({ again }: { again: any }) {
  if (!again) return null;
  const { versionNo: v, notes } = again;
  const text = again.startedOver ? `You started over after v${v}, ${ago(again.at)}. This is the fresh version.`
    : again.decision === 'revision_requested' ? `You sent v${v} back ${ago(again.at)}. This is the new version, made with your note.`
    : again.decision === 'regenerate_requested' ? `You asked for a fresh try after v${v}, ${ago(again.at)}. This is it.`
    : again.decision === 'rejected' ? `You rejected v${v} ${ago(again.at)}. This is a newer version of the same product.`
    : again.failed === 'check' ? `An automatic check stopped v${v}. This newer one got through.`
    : `The factory couldn't finish v${v}. This newer one is done.`;
  return <div className="banner info"><b>Why you're seeing this again:</b> {text}{notes && !again.startedOver ? <> Your note was: "{notes}"</> : null}</div>;
}

/** The first pages, small. A pack shows pages from every product in it. */
function Pages({ it }: { it: any }) {
  const { openPreview } = usePreviews();
  const [all, setAll] = useState(it.product.product_type === 'bundle');
  const pages = all ? it.previews : it.previews.slice(0, 4);
  const shop = it.listingImages[0];
  if (!pages.length) return <p className="small muted" style={{ margin: 0 }}>{it.version.status === 'in_progress' ? 'The pages show up here once they are drawn.' : 'There are no page pictures for this version.'}</p>;
  const pic = (id: string, name: string) => <button key={id} type="button" className="thumb thumb-btn" title="Open it larger" onClick={() => openPreview(assetPreview({ id, name: `${name}.png`, mime: 'image/png' }, `${it.product.title}, ${name}`))}><AssetImg id={id} thumb={240} alt={`${it.product.title}, ${name}`} /></button>;
  return (
    <div>
      <div className="thumbs review-pages">{pages.map((p: any) => pic(p.id, `page ${p.page}`))}{shop && pic(shop, 'shop picture')}</div>
      {!all && it.previews.length > 4 && <button type="button" className="linklike small" onClick={() => setAll(true)}>Show all {it.previews.length} page pictures</button>}
    </div>
  );
}

/** Yellow flags: each one in plain words, with optional AI help, then the "These are fine" tick. */
function WarningReview({ it, accept, setAccept, note, setNote }: { it: any; accept: boolean; setAccept: (v: boolean) => void; note: string; setNote: (v: string) => void }) {
  const done = it.version.status === 'approved' && it.warningsCleared;
  const last = it.acceptedWarnings?.[0];
  const n = it.qa.warnings.length;
  return (
    <div className="warn-review">
      <h3 style={{ margin: 0 }}>{n || 'Some'} thing{n === 1 ? '' : 's'} to look at first</h3>
      {it.version.status === 'approved' && !it.warningsCleared && <p className="small" style={{ margin: '4px 0 0' }}>You approved this before the app asked about these, so it can't be packed or posted yet. Tick the box and press Approve again.</p>}
      <div className="stack" style={{ gap: 6, marginTop: 8 }}>
        {it.qa.warnings.map((w: any) => <WarningRow key={w.check_code} versionId={it.version.id} w={w} />)}
        {!n && <p className="small muted" style={{ margin: 0 }}>The checks marked this "passed with warnings", but the details aren't on record any more. Look it over yourself, or remake it to run the checks again.</p>}
      </div>
      {last && <p className="small" style={{ margin: '8px 0 0' }}>You said {last.warnings?.length === 1 ? 'it was' : 'they were'} fine {ago(last.at)}{last.notes ? `: "${last.notes}"` : ''}.</p>}
      {!done && <>
        <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /><b>{n === 1 ? 'This is fine' : 'These are fine'}</b></label>
        {accept && <input type="text" value={note} onChange={(e) => setNote(e.target.value)} aria-label="Why it's fine" placeholder="Why it's fine (optional)" maxLength={2000} style={{ marginTop: 6, width: '100%' }} />}
      </>}
    </div>
  );
}

function WarningRow({ versionId, w }: { versionId: string; w: any }) {
  const [help, setHelp] = useState<null | { meaning: string; fix: string; acceptIf: string }>(null);
  const x = explainCheck({ check: w.check_code, severity: 'warning', message: w.message });
  return (
    <div className="warn-row">
      <div className="spread" style={{ alignItems: 'flex-start', gap: 8 }}>
        <span className="warn-words" title={w.message}><b>{x.name}.</b> {x.why} <span className="muted">{x.todo}</span></span>
        {!help && <ActionButton className="small" onClick={async () => setHelp(await api(`/versions/${versionId}/warning-help`, { body: { check: w.check_code } }))}>Help me with this</ActionButton>}
      </div>
      {help && (
        <div className="kv small" style={{ marginTop: 6 }}>
          <span>What it means</span><span>{help.meaning}</span>
          <span>How to fix it</span><span>{help.fix}</span>
          <span>It's fine if</span><span>{help.acceptIf}</span>
          <span /><span className="muted">AI suggestion only. Nothing was changed.</span>
        </div>
      )}
    </div>
  );
}

type Composer = null | 'send' | 'reject' | 'more' | 'hold';

function ItemCard({ it, onDecided, reload, onStartOver }: { it: any; onDecided: () => void; reload: () => void; onStartOver: (versionId: string) => void }) {
  const toast = useToast();
  const advise = useAdvice();
  const [markets, setMarkets] = useState<string[]>(it.listings.filter((l: any) => !l.validation.issues.length).map((l: any) => l.marketplace));
  const [box, setBox] = useState<Composer>(null);
  const [notes, setNotes] = useState('');
  const [boxes, setBoxes] = useState<DraftBox[]>([]);
  // True while the AI reads the note (and any boxes) after Reject or Send back, so the wait says why.
  const [checking, setChecking] = useState(false);
  const [accept, setAccept] = useState(false);
  const [warningNote, setWarningNote] = useState('');
  const v = it.version;
  const decided = it.decisions.find((x: any) => !x.invalidated_at);
  const busy = v.status === 'in_progress';
  const stopped = it.qa.status === 'failed';
  const hasWarnings = it.qa.warnings.length > 0 || it.qa.status === 'passed_with_warnings';
  const canApprove = it.current && ['ready', 'approved'].includes(v.status) && ['passed', 'passed_with_warnings'].includes(it.qa.status);
  const needsTick = hasWarnings && !accept;
  const close = () => { setBox(null); setNotes(''); setBoxes([]); };
  const toggle = (c: Composer) => { setNotes(c === 'hold' ? it.hold?.note ?? '' : ''); setBoxes([]); setBox(box === c ? null : c); };
  const drawn = { ...(boxes.length && { boxes: boxes.map(({ previewId, x, y, w, h }) => ({ previewId, x, y, w, h })) }) };

  const decide = async (decision: string, extra: Record<string, unknown>, said: string) => {
    const noted = decision !== 'approved' && typeof extra.notes === 'string' && extra.notes.trim() !== '';
    await advise(async (anyway) => {
      if (noted && !anyway) setChecking(true);
      try {
        return await api(`/batch-items/${it.item.id}/decision`, { body: { decision, ...extra, anyway } });
      } finally {
        setChecking(false);
      }
    }, decision === 'rejected' ? 'Reject it anyway' : 'Send it back anyway');
    toast(said);
    onDecided();
  };
  const approve = () => decide('approved', { marketplaces: markets, ...(hasWarnings && { acceptWarnings: accept, warningNote }) }, 'Approved. It goes to Packs, and its listings are ready in Listings & posting.');
  // One button for what used to be "Return for revision" and "Regenerate" (owner, 2026-12-26): a note guides the new
  // version, no note is a fresh try.
  const note = notes.trim();
  const settings = useRemakeSettings(box === 'send' ? v.id : null, notes);
  const changed = settings.params && { params: settings.params };
  const sendBack = () => (note.length >= 3
    ? decide('revision_requested', { notes, ...drawn, ...changed }, 'Sent back. A new version is being made with your note. This one is in Fix under "Being remade".')
    : decide('regenerate_requested', { notes: '', ...drawn, ...changed }, 'Sent back. A fresh version is being made. This one is in Fix under "Being remade".'));
  const reject = () => decide('rejected', { notes, ...drawn }, 'Rejected. It is in Fix with your note, waiting for you to pick what to do.');
  const hold = async () => { await api(`/batch-items/${it.item.id}/hold`, { body: { note: notes } }); toast('On hold. It stays in this list, marked "On hold".'); close(); reload(); };
  const release = async () => { await api(`/batch-items/${it.item.id}/hold`, { method: 'DELETE' }); toast('Off hold'); reload(); };
  // The manual override: off the list now, no reason, no AI check, not a rejection. Put back undoes it.
  const setAside = async () => { await api(`/versions/${v.id}/set-aside`, { body: {} }); toast('Set aside. It\'s under "Set aside" at the bottom of this page if you want it back.'); onDecided(); };
  const putBack = async () => { await api(`/versions/${v.id}/set-aside`, { method: 'DELETE' }); toast('Put back'); reload(); };
  // "Start over" (owner, 2026-12-14): rejects with no reason and no AI check, then opens the window that says why it
  // kept failing and starts a fresh one.
  const startOver = async () => { const r = await api<{ versionId: string }>(`/batch-items/${it.item.id}/start-over`, { body: { note: '' } }); onStartOver(r.versionId); onDecided(); };

  const open = it.current && !busy;
  const why = stopped ? 'An automatic check stopped this one, so it can\'t be approved. The reason is above.'
    : !canApprove ? null
    : needsTick ? `Look at the note${it.qa.warnings.length === 1 ? '' : 's'} above, then tick "${it.qa.warnings.length === 1 ? 'This is fine' : 'These are fine'}" to approve it.`
    : !markets.length ? 'Tick at least one shop to approve it for.' : null;
  return (
    <section className="card review-card" aria-label={it.product.title}>
      <div className="fix-head">
        <h2 className="fix-title"><Link to={`/products/${it.product.id}`}>{it.product.title}</Link></h2>
        <span className="small muted">{label(it.product.product_type)} · v{v.version_no}{it.product.category ? ` · ${it.product.category}` : ''}</span>
        {!['ready', 'in_progress'].includes(v.status) && <Pill value={v.status} />}
      </div>

      {!it.current && <div className="banner info">There's a newer version of this product, so this one can't be decided any more. <Link to={`/products/${it.product.id}`}>See the newest</Link></div>}
      {it.setAside && <div className="banner info"><div className="spread"><span><b>You set this aside</b> {ago(it.setAside.setAt)}. Nothing was decided.</span><ActionButton className="small" onClick={putBack}>Put back</ActionButton></div></div>}
      {it.hold && <div className="banner info"><div className="spread"><span><b>On hold</b> since {ago(it.hold.heldAt)}. You wanted to find out: {it.hold.note}</span><span className="row"><button className="small" onClick={() => toggle('hold')}>Change the note</button><ActionButton className="small" onClick={release}>Take off hold</ActionButton></span></div></div>}
      <WhyAgain again={it.again} />
      {busy && <div className="banner info"><span className="spinner" /> It's still being made ({label(v.stage).toLowerCase()}). You can decide when it's finished.</div>}

      <Pages it={it} />

      {stopped && <div className="stopped"><b>{it.qa.failures.length === 1 ? 'An automatic check stopped it' : `${it.qa.failures.length} automatic checks stopped it`}</b><ul>{it.qa.failures.map((f: any) => { const x = explainCheck({ check: f.check_code, severity: 'hard', message: f.message }); return <li key={f.check_code} title={f.message}>{x.why} <span className="muted">{x.todo}</span></li>; })}</ul></div>}
      {!stopped && !hasWarnings && it.qa.status === 'passed' && <div><span className="pill ok">Checks passed</span> <span className="small muted">Every automatic check passed.</span></div>}
      {hasWarnings && <WarningReview it={it} accept={accept} setAccept={setAccept} note={warningNote} setNote={setWarningNote} />}

      <div>
        <h3>Sell it on</h3>
        {it.listings.length === 0 && <p className="muted small">No listings written yet.</p>}
        {it.listings.map((l: any) => (
          <div key={l.id} className="shop-line">
            <div className="spread">
              <label className="check"><input type="checkbox" disabled={!!l.validation.issues.length} checked={markets.includes(l.marketplace)} onChange={() => setMarkets(markets.includes(l.marketplace) ? markets.filter((m) => m !== l.marketplace) : [...markets, l.marketplace])} /><b>{label(l.marketplace)}</b> <span>{money(l.price_cents, l.currency)}</span></label>
              <span className="row">{l.approval && <Pill value="approved" text="Approved for this version" />}<Link className="small" to={`/listings?open=${l.id}`}>Edit the listing</Link></span>
            </div>
            <div className="small">{l.title}</div>
            <ProfitLine profit={l.profit} />
            <details><summary className="small muted">Description and tags</summary><p className="small">{l.tags.join(', ')}</p><pre>{l.description}</pre></details>
            {l.validation.issues.length > 0 && <div className="err small" style={{ marginTop: 6 }}>{l.validation.issues.map((i: any) => fieldProblem(i.field, i.message, label(l.marketplace))).join(' ')} Edit the listing before you approve it for this shop.</div>}
          </div>
        ))}
      </div>

      {decided && <div className="small"><b>{decided.decision === 'approved' ? 'You approved it' : reasonLabel({ reason: decided.decision, startedOver: !!decided.started_over })}</b> {ago(decided.decided_at)}{decided.notes ? `: "${decided.notes}"` : '.'}<SavedBoxes boxes={decided.boxes} /></div>}
      {it.decisions.some((x: any) => x.invalidated_at) && <div className="small muted">An earlier approval doesn't count any more: {[...new Set(it.decisions.filter((x: any) => x.invalidated_at).map((x: any) => x.invalidated_reason))].join('; ')}</div>}

      <div className={`row review-actions${box ? '' : ' stick'}`}>
        <ActionButton className="primary" disabled={!canApprove || !markets.length || needsTick} title={why ?? (markets.length ? `For ${markets.map(label).join(' and ')}` : undefined)} onClick={approve}>Approve</ActionButton>
        <button disabled={!open} aria-expanded={box === 'send'} onClick={() => toggle('send')}>Send back with a note</button>
        <button className="danger" disabled={!open || v.status === 'rejected'} aria-expanded={box === 'reject'} onClick={() => toggle('reject')}>Reject</button>
        <button disabled={!open} aria-expanded={box === 'more'} onClick={() => toggle('more')}>More…</button>
        <Link className="btn quiet" to={`/products/${it.product.id}`}>Edit it yourself</Link>
      </div>
      {why && <p className="small" style={{ color: stopped ? 'var(--bad)' : 'var(--warn)', margin: 0 }}>{why}</p>}

      {(box === 'send' || box === 'reject') && (
        <div className={`composer${box === 'reject' ? ' bad' : ''}`}>
          <label className="composer-q" htmlFor="review-note">{box === 'send' ? 'What should change?' : 'Why are you turning it down?'}</label>
          <ReasonPicks notes={notes} setNotes={setNotes} />
          <textarea id="review-note" rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} autoFocus placeholder={box === 'send' ? 'Say which part and what, like "make the title on the cover bigger"' : 'Say which part and what\'s wrong, like "the title on the cover is too small to read"'} />
          {box === 'send' && settings.box}
          <BoxDrawer previews={it.previews} boxes={boxes} setBoxes={setBoxes} />
          {checking && <p className="small" role="status" style={{ margin: 0 }}><span className="spinner" /> The AI is reading your note. This usually takes 15 to 30 seconds. If it's too slow or can't be reached, your note goes through without a tip.</p>}
          <p className="small muted" style={{ margin: 0 }}><b>What happens next:</b> {box === 'send'
            ? 'a new version is made using your note and comes back to this list. This one moves to Fix under "Being remade", so you can see it\'s handled. Leave the box empty for a fresh try.'
            : 'this version can never be sold. It goes to Fix with your note, and nothing more happens until you pick what to do there. Your note is saved for the AI to learn from.'}</p>
          <div className="row">
            {box === 'send'
              ? <ActionButton className="primary" disabled={note.length > 0 && note.length < 3} title={note.length > 0 && note.length < 3 ? 'Write a few words, or leave it empty for a fresh try' : undefined} onClick={sendBack}>{note.length ? 'Send back with this note' : boxes.length ? 'Send back with the boxes' : 'Send back for a fresh try'}</ActionButton>
              : <ActionButton className="danger" disabled={note.length < 3} title={note.length < 3 ? 'Write a few words on what\'s wrong first' : undefined} onClick={reject}>Reject this version</ActionButton>}
            <button onClick={close}>Cancel</button>
          </div>
        </div>
      )}
      {box === 'more' && (
        <div className="composer more">
          <div><button disabled={v.status !== 'ready'} onClick={() => toggle('hold')}>{it.hold ? 'Change the hold note' : 'Hold for research'}</button><span className="small muted">Park it with a note while you find something out. Not a decision. It stays here, marked "On hold".</span></div>
          {!it.setAside && <div><ActionButton onClick={setAside}>Set aside</ActionButton><span className="small muted">Take it off this list without deciding. Not a rejection, the AI learns nothing, and you can put it back.</span></div>}
          <div><ActionButton confirm={`Start "${it.product.title}" over? This version is rejected, and then you pick how to make a fresh one.`} onClick={startOver}>Start over</ActionButton><span className="small muted">For one that keeps failing. Rejects this version with no note, shows why every version so far failed, and lets you start fresh with a new design or paper.</span></div>
        </div>
      )}
      {box === 'hold' && (
        <Modal title="Hold for research" onClose={close} footer={<><button onClick={close}>Cancel</button><ActionButton className="primary" disabled={note.length < 3} title={note.length < 3 ? 'Write what you want to find out' : ''} onClick={hold}>Put on hold</ActionButton></>}>
          <p className="small muted" style={{ marginTop: 0 }}>This isn't a decision, and nothing about the product changes. It stays in the list, marked "On hold", until you take it off hold or decide.</p>
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} aria-label="What do you want to find out?" placeholder={'What do you want to find out? Like "what do the top 5 sellers charge for this"'} />
        </Modal>
      )}

      <details className="small more-about">
        <summary>More about this product</summary>
        <div className="kv" style={{ marginTop: 10 }}>
          <span>Made for</span><span>{it.product.audience ?? 'General'}, {it.product.theme ? `${it.product.theme} theme` : 'no theme'}</span>
          <span>Words written by</span><span>{it.provenance ? generatorLabel(it.provenance.generator, it.provenance.model) : 'Unknown'}</span>
          <span>Idea score</span><span>{it.score ? <>{it.score.score ?? 'Unknown'} <Pill value={it.score.outcome} /> evidence confidence {pct(it.score.confidence)}</> : 'It didn\'t come from a saved idea'}</span>
          <span>AI cost (estimate)</span><span>{it.cost.runs ? `${usd(it.cost.estimatedUsd ?? 0)} over ${it.cost.runs} call${it.cost.runs === 1 ? '' : 's'}${it.cost.unknownCostRuns ? `, ${it.cost.unknownCostRuns} with unknown price` : ''}` : 'None (no AI calls)'}</span>
          <span>Files</span><span>{it.files.map((f: any) => <span key={f.id} style={{ marginRight: 10 }}><FileLink item={assetPreview({ id: f.id, name: f.name, mime: f.mime })}>{f.name}</FileLink> <span className="muted">{f.pages ? `${f.pages} pages, ` : ''}{bytes(f.bytes)}</span></span>)}</span>
          {it.bundleMembers.length > 0 && <><span>In this pack</span><span>{it.bundleMembers.map((m: any) => m.title).join(', ')}</span></>}
          <span>Versions so far</span><span>{it.history.map((h: any) => `v${h.version_no} (${label(h.status).toLowerCase()})`).join(', ')}</span>
        </div>
        {(it.qa.failures.length > 0 || it.qa.warnings.length > 0) && <><h3 style={{ marginTop: 14 }}>What the checks said, word for word</h3><CheckList results={[...it.qa.failures, ...it.qa.warnings]} /></>}
      </details>
    </section>
  );
}
