import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, useApi } from '../api.ts';
import { CompactList, CompactRow, PreviewButton, PreviewPane, useReveal, usePreview } from '../compact.tsx';
import { ActionButton, Async, PageHead, useAdvice, useToast } from '../ui.tsx';
import { ago, label } from '../format.ts';
import { OldNotes } from '../oldNotes.tsx';
import { SavedBoxes } from '../reviewBoxes.tsx';
import { earlierLine, FixActions, FixTag, typeLine, WhatHappened, type FixItem } from '../fixCard.tsx';
import { explain, groupByProduct, remakeState, type ProductGroup } from '../kickback.ts';

/*
 * The Fix page (owner, 2026-12-26; it was called Rework). One card per product that needs you, saying what happened,
 * why, and what to do. Products you already sent back sit in "Being remade": nothing to do there, it's only so you can
 * see they're handled. Marked-done and set-aside ones are hidden until you ask.
 */

type Group = ProductGroup<FixItem>;

// Every sort uses something the app already records. Newest first is the default.
const SORTS: { id: string; text: string; key: (i: FixItem) => string | number }[] = [
  { id: 'date', text: 'Newest first', key: (i) => i.at },
  { id: 'reason', text: 'By reason', key: (i) => i.reason },
  { id: 'type', text: 'By product type', key: (i) => i.productType },
  { id: 'category', text: 'By category', key: (i) => i.category ?? '~' },
  { id: 'marketplace', text: 'By shop', key: (i) => i.marketplaces.join(',') || '~' },
  { id: 'check', text: 'By check', key: (i) => i.checks.join(',') || '~' },
  { id: 'versions', text: 'Most versions', key: (i) => i.versions },
  { id: 'notes', text: 'Has your note', key: (i) => (i.notes ? 0 : 1) },
];

function sorted(groups: Group[], by: string): Group[] {
  const s = SORTS.find((x) => x.id === by) ?? SORTS[0];
  const desc = by === 'date' || by === 'versions';
  return [...groups].sort((a, b) => {
    const x = s.key(a.main), y = s.key(b.main);
    const c = x < y ? -1 : x > y ? 1 : 0;
    return (desc ? -c : c) || b.main.at.localeCompare(a.main.at);
  });
}

export function Fix() {
  const [showDone, setShowDone] = useState(false);
  const [by, setBy] = useState('date');
  const st = useApi<{ machine: FixItem[]; yours: FixItem[] }>(`/rework${showDone ? '?showFixed=1' : ''}`, { poll: 10000 });
  // /rework?type=… shows one product type only (from an accepted "Improve the template" suggestion, owner 2026-12-09).
  const [sp, setSp] = useSearchParams();
  const only = sp.get('type') ?? '';
  const { you, remaking, done } = useMemo(() => {
    const all = [...(st.data?.machine ?? []), ...(st.data?.yours ?? [])].filter((i) => !only || i.productType === only);
    const groups = groupByProduct(all.filter((i) => !i.fixedAt && !i.setAsideAt));
    return { you: sorted(groups.filter((g) => g.where === 'you'), by), remaking: sorted(groups.filter((g) => g.where === 'remaking'), 'date'), done: all.filter((i) => i.fixedAt || i.setAsideAt).sort((a, b) => b.at.localeCompare(a.at)) };
  }, [st.data, only, by]);
  const cards = useReveal(you, 25);
  return (
    <div className="page">
      <PageHead page="/rework" />
      <OldNotes />
      {only && <p className="small">Showing only <b>{label(only)}</b>. <button className="small" onClick={() => setSp(new URLSearchParams())}>Show everything</button></p>}
      <Async state={st}>{() => (
        <>
          <div className="spread section-head">
            <h2>Needs you <span className="muted">({you.length})</span></h2>
            {you.length > 1 && <select value={by} onChange={(e) => setBy(e.target.value)} aria-label="Sort">{SORTS.map((s) => <option key={s.id} value={s.id}>{s.text}</option>)}</select>}
          </div>
          {you.length === 0 && <div className="todo-none"><b>Nothing needs fixing.</b> <span>Anything a check stops, or you reject in <Link to="/batches">Review</Link>, shows up here.</span></div>}
          {cards.shown.map((g) => <FixCard key={g.productId} g={g} reload={st.reload} />)}
          {cards.shown.length < cards.total && <button onClick={cards.more}>Show more ({cards.total - cards.shown.length} left)</button>}

          {remaking.length > 0 && <>
            <div className="section-head"><h2>Being remade <span className="muted">({remaking.length}) · nothing to do, just so you know</span></h2></div>
            {remaking.map((g) => <RemakeLine key={g.productId} g={g} reload={st.reload} />)}
          </>}

          <p className="small muted" style={{ marginTop: 22 }}>{showDone ? 'Showing done and set-aside items too.' : 'Done and set-aside items are hidden.'} <button type="button" className="linklike" onClick={() => setShowDone(!showDone)}>{showDone ? 'Hide them' : 'Show them'}</button></p>
          {showDone && <DoneList items={done} reload={st.reload} />}
        </>
      )}</Async>
    </div>
  );
}

const versionsOf = (g: Group) => [g.main, ...g.earlier];

function FixCard({ g, reload }: { g: Group; reload: () => void }) {
  const i = g.main;
  const k = explain(i);
  const [note, setNote] = useState(false);
  const [pic, setPic] = useState(false);
  const every = async (path: (v: string) => string, method = 'POST') => { for (const v of versionsOf(g)) await api(path(v.versionId), method === 'POST' ? { body: {} } : { method }); reload(); };
  return (
    <section className={`card fix-card fix-${k.tone}`} aria-label={i.title}>
      <div className="fix-head">
        <Link className="fix-title" to={`/products/${i.productId}`}>{i.title}</Link>
        <span className="small muted">v{i.versionNo} · {typeLine(i)}</span>
        <FixTag k={k} />
        <span className="small muted fix-when">{ago(i.at)}</span>
      </div>
      <WhatHappened k={k}>
        <SavedBoxes boxes={i.boxes} />
        {i.myNotes.map((n) => <div key={n.id} className="small">You added {ago(n.at)}: "{n.notes}"</div>)}
      </WhatHappened>
      {g.earlier.length > 0 && <details className="small"><summary>Earlier versions of this one ({g.earlier.length})</summary><ul className="earlier">{g.earlier.map((e) => <li key={e.versionId}>{earlierLine(e)}</li>)}</ul></details>}
      <FixActions item={i} k={k} onDone={reload} extra={
        <>
          <PreviewButton open={pic} disabled={!i.thumb} onClick={() => setPic(!pic)} label="See the first page" />
          <button className="small" aria-expanded={note} onClick={() => setNote(!note)}>{note ? 'Cancel note' : 'Add a note for the AI'}</button>
          <ActionButton className="small" onClick={() => every((v) => `/rework/${v}/fixed`)} successText="Marked done" title="You sorted it out yourself: take it off this page. It also happens by itself once a newer version is approved.">Mark done</ActionButton>
          <ActionButton className="small" onClick={() => every((v) => `/versions/${v}/set-aside`)} successText="Set aside" title="Not sorted, just stop showing it. Nothing is checked, the AI learns nothing from it, and you can put it back any time.">Set aside</ActionButton>
        </>
      } />
      {pic && <PreviewPane assets={[i.thumb]} alt={i.title} />}
      {note && <AddNote versionId={i.versionId} onSaved={() => { setNote(false); reload(); }} />}
    </section>
  );
}

/** Already handled: a newer version is on its way, or waiting in Review. */
function RemakeLine({ g, reload }: { g: Group; reload: () => void }) {
  const i = g.main;
  const k = explain(i);
  const now = remakeState(i.latest);
  return (
    <div className="remake-line">
      <Link className="fix-title" to={`/products/${i.productId}`}>{i.title}</Link>
      <FixTag k={k} />
      <span className="remake-text">
        <b>{now.text}</b>
        {versionsOf(g).map((e) => <span key={e.versionId} className="small muted">{earlierLine(e)}</span>)}
      </span>
      <span className="row">
        {now.ready && i.latest && <Link className="btn" to={`/batches?version=${i.latest.versionId}`}>Go to Review</Link>}
        <ActionButton className="small quiet" onClick={async () => { for (const v of versionsOf(g)) await api(`/rework/${v.versionId}/fixed`, { body: {} }); reload(); }} successText="Cleared" title="Take this line off now. It also clears by itself once the new version is approved.">Clear</ActionButton>
      </span>
    </div>
  );
}

/** Marked done or set aside by hand, or cleared because a newer version was approved. */
function DoneList({ items, reload }: { items: FixItem[]; reload: () => void }) {
  const list = useReveal(items);
  const preview = usePreview();
  if (!items.length) return <p className="muted">Nothing is marked done or set aside.</p>;
  return (
    <CompactList total={list.total} shown={list.shown.length} onMore={list.more} noun="done items">
      {list.shown.map((i) => (
        <CompactRow key={i.versionId} className="done"
          main={<><Link to={`/products/${i.productId}`}><b>{i.title}</b></Link> <span className="small muted">v{i.versionNo}</span></>}
          sub={<>{explain(i).label} · {i.setAsideAt ? `set aside ${ago(i.setAsideAt)}` : i.fixedBy === 'auto' ? `cleared by itself ${ago(i.fixedAt!)}: a newer version was approved` : `marked done ${ago(i.fixedAt!)}`}{i.notes ? ` · "${i.notes}"` : ''}</>}
          actions={<>
            <PreviewButton open={preview.open === i.versionId} disabled={!i.thumb} onClick={() => preview.toggle(i.versionId)} />
            <ActionButton className="small" successText="Put back" onClick={async () => {
              if (i.setAsideAt) await api(`/versions/${i.versionId}/set-aside`, { method: 'DELETE' });
              if (i.fixedAt) await api(`/rework/${i.versionId}/fixed`, { method: 'DELETE' });
              reload();
            }}>Put back</ActionButton>
          </>}>
          {preview.open === i.versionId && <PreviewPane assets={[i.thumb]} alt={i.title} />}
        </CompactRow>
      ))}
    </CompactList>
  );
}

/** A note for the AI about this item. It goes into the notes the AI reads for repeat problems (Notes for the AI page). */
function AddNote({ versionId, onSaved }: { versionId: string; onSaved: () => void }) {
  const [text, setText] = useState('');
  const toast = useToast();
  const advise = useAdvice();
  return (
    <div className="stack" style={{ gap: 6 }}>
      <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} aria-label="Note for the AI" placeholder="What's wrong, or what you'd like next time. The AI reads all your notes to spot repeat problems." maxLength={4000} />
      <div className="row"><ActionButton className="small primary" disabled={text.trim().length < 3} onClick={async () => { await advise((anyway) => api(`/rework/${versionId}/note`, { body: { notes: text, anyway } }), 'Save it anyway'); toast('Note saved'); onSaved(); }}>Save note</ActionButton></div>
    </div>
  );
}
