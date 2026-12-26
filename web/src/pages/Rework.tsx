import { useMemo, useState } from 'react';
import { Link, useSearchParams } from 'react-router';
import { api, assetUrl, useApi } from '../api.ts';
import { usePreviews } from '../previews.tsx';
import { CompactList, CompactRow, PreviewButton, PreviewPane, ShowDone, usePreview } from '../compact.tsx';
import { ActionButton, AssetImg, Async, Card, Empty, PageHead, Pill } from '../ui.tsx';
import { ago, label } from '../format.ts';
import { OldNotes } from '../oldNotes.tsx';
import { SavedBoxes, type SavedBox } from '../reviewBoxes.tsx';
import { useAdvice, useToast } from '../ui.tsx';
import { REWORK_REASON as REASON, regenerateLabel, regenerateReworkItem } from '../regenerate.ts';
import { StartOverWindow } from '../startOver.tsx';

type Item = {
  versionId: string; productId: string; title: string; productType: string; category: string | null; versionNo: number; versions: number; current: boolean;
  status: string; reason: string; startedOver?: boolean; at: string; notes: string; marketplaces: string[]; checks: string[]; severity: 'hard' | 'warning' | null; error: string | null; thumb: string | null; fixedAt: string | null;
  fixedBy: string | null; setAsideAt: string | null; pages: string[]; latest: { versionNo: number; status: string } | null;
  myNotes: { id: string; notes: string; at: string }[];
  boxes: SavedBox[];
};

// Every sort uses something the app already records. Newest first is the default.
const SORTS: { id: string; text: string; key: (i: Item) => string | number }[] = [
  { id: 'date', text: 'Newest first', key: (i) => i.at },
  { id: 'type', text: 'Product type', key: (i) => i.productType },
  { id: 'category', text: 'Category', key: (i) => i.category ?? '~' },
  { id: 'marketplace', text: 'Marketplace', key: (i) => i.marketplaces.join(',') || '~' },
  { id: 'check', text: 'QA check flagged', key: (i) => i.checks.join(',') || '~' },
  { id: 'severity', text: 'Failure before warning', key: (i) => (i.severity === 'hard' ? 0 : i.severity === 'warning' ? 1 : 2) },
  { id: 'versions', text: 'Most versions', key: (i) => i.versions },
  { id: 'notes', text: 'Has your notes', key: (i) => (i.notes ? 0 : 1) },
];

function sorted(items: Item[], by: string): Item[] {
  const s = SORTS.find((x) => x.id === by) ?? SORTS[0];
  const desc = by === 'date' || by === 'versions';
  return [...items].sort((a, b) => {
    const x = s.key(a), y = s.key(b);
    const c = x < y ? -1 : x > y ? 1 : 0;
    return (desc ? -c : c) || b.at.localeCompare(a.at);
  });
}

export function Rework() {
  const [showFixed, setShowFixed] = useState(false);
  const st = useApi<{ machine: Item[]; yours: Item[] }>(`/rework${showFixed ? '?showFixed=1' : ''}`, { poll: 10000 });
  // /rework?type=… shows one product type only (from an accepted "Improve the template" suggestion, owner 2026-12-09).
  const [sp, setSp] = useSearchParams();
  const only = sp.get('type') ?? '';
  const pick = (items: Item[]) => (only ? items.filter((i) => i.productType === only) : items);
  return (
    <div className="page">
      <PageHead title="Rework" sub="Everything rejected or failed. Press Fix it to see the pages beside your notes and fix it in one click." />
      <OldNotes />
      <div className="row" style={{ marginBottom: 12 }}><ShowDone value={showFixed} onChange={setShowFixed} text="Show items marked fixed or set aside" /></div>
      {only && <p className="small">Showing only <b>{label(only)}</b>. <button className="small" onClick={() => setSp(new URLSearchParams())}>Show everything</button></p>}
      <Async state={st}>{(d) => (
        <>
          <Section title="Failed by the machine" help="Production that failed, and versions that failed a hard QA check." items={pick(d.machine)} reload={st.reload} empty="Nothing failed in the factory." />
          <Section title="Rejected by you" help="Things you rejected, returned for revision or regenerated in Batch approval, older versions included." items={pick(d.yours)} reload={st.reload} empty="Nothing rejected." />
        </>
      )}</Async>
    </div>
  );
}

function Section({ title, help, items, reload, empty }: { title: string; help: string; items: Item[]; reload: () => void; empty: string }) {
  const [by, setBy] = useState('date');
  const [shown, setShown] = useState(50);
  const list = useMemo(() => sorted(items, by), [items, by]);
  const preview = usePreview();
  const [noteFor, setNoteFor] = useState<string | null>(null);
  const [fixing, setFixing] = useState<string | null>(null);
  // Started over on Batch approval and closed before Start fresh: the Start over window opens again from here.
  const [startingOver, setStartingOver] = useState<string | null>(null);
  return (
    <Card className="rework-section" title={<>{title} <span className="small muted">({items.length})</span></>} actions={<select value={by} onChange={(e) => setBy(e.target.value)} aria-label={`Sort ${title}`}>{SORTS.map((s) => <option key={s.id} value={s.id}>{s.text}</option>)}</select>}>
      <p className="small muted" style={{ marginTop: 0 }}>{help}</p>
      {items.length === 0 ? <Empty title={empty} /> : (
        <CompactList total={list.length} shown={Math.min(shown, list.length)} onMore={() => setShown((n) => n + 50)} noun="items">
          {list.slice(0, shown).map((i) => (
            <CompactRow key={i.versionId} className={i.fixedAt || i.setAsideAt ? 'done' : ''}
              main={<><Link to={`/products/${i.productId}`}><b>{i.title}</b></Link> <span className="small muted">v{i.versionNo} of {i.versions}{i.current ? '' : ' (older version)'}</span></>}
              sub={[i.startedOver ? 'Started over' : REASON[i.reason] ?? label(i.reason), ago(i.at), label(i.productType), i.category, i.marketplaces.map(label).join(', '), i.checks.length ? `QA: ${i.checks.map(label).join(', ')}` : null].filter(Boolean).join(' · ')}
              actions={<>
                {i.severity && <Pill value={i.severity === 'hard' ? 'failed' : 'passed_with_warnings'} text={i.severity === 'hard' ? 'Hard failure' : 'Warnings'} />}
                <button className="small" aria-expanded={noteFor === i.versionId} onClick={() => setNoteFor(noteFor === i.versionId ? null : i.versionId)}>{noteFor === i.versionId ? 'Cancel note' : 'Add note'}</button>
                {i.startedOver && i.current && !i.fixedAt && !i.setAsideAt && <button className="small primary" onClick={() => setStartingOver(i.versionId)} title="See why it kept failing, then start fresh with the same or new design and paper.">Start fresh…</button>}
                {!i.fixedAt && !i.setAsideAt && <button className={`small${fixing === i.versionId ? '' : ' primary'}`} aria-expanded={fixing === i.versionId} onClick={() => setFixing(fixing === i.versionId ? null : i.versionId)}>{fixing === i.versionId ? 'Close' : 'Fix it'}</button>}
                <PreviewButton open={preview.open === i.versionId} disabled={!i.thumb} onClick={() => preview.toggle(i.versionId)} />
                <Link className="btn small" to={`/products/${i.productId}`}>Open</Link>
                {i.setAsideAt
                  ? <ActionButton className="small" onClick={async () => { await api(`/versions/${i.versionId}/set-aside`, { method: 'DELETE' }); reload(); }} successText="Put back">Put back</ActionButton>
                  : i.fixedAt
                  ? <ActionButton className="small" onClick={async () => { await api(`/rework/${i.versionId}/fixed`, { method: 'DELETE' }); reload(); }}>Put back</ActionButton>
                  : <>
                    <ActionButton className="small" onClick={async () => { await api(`/rework/${i.versionId}/fixed`, { body: {} }); reload(); }} successText="Marked fixed" title="You fixed it: take it off this list. It also happens by itself once a newer version of the product is approved.">Mark fixed</ActionButton>
                    <ActionButton className="small" onClick={async () => { await api(`/versions/${i.versionId}/set-aside`, { body: {} }); reload(); }} successText="Set aside" title="Not fixed, just stop showing it. No reason needed and nothing is checked. It isn't a rejection, the AI learns nothing from it, and Show done brings it back.">Set aside</ActionButton>
                  </>}
              </>}>
              {(i.notes || i.error) && <div className="small" style={{ marginTop: 4 }}>{i.notes ? <>{i.startedOver ? 'Your note (only for you, the AI never sees it)' : 'Your notes'}: “{i.notes}”</> : <span style={{ color: 'var(--bad)' }}>{i.error}</span>}</div>}
              <SavedBoxes boxes={i.boxes} />
              {i.myNotes.map((n) => <div key={n.id} className="small" style={{ marginTop: 2 }}>Note {ago(n.at)}: “{n.notes}”</div>)}
              {noteFor === i.versionId && <AddNote versionId={i.versionId} onSaved={() => { setNoteFor(null); reload(); }} />}
              {fixing === i.versionId && <Workbench item={i} onDone={() => { setFixing(null); reload(); }} />}
              {i.setAsideAt && <div className="small muted">Set aside by hand {ago(i.setAsideAt)}</div>}
              {i.fixedAt && <div className="small muted">{i.fixedBy === 'auto' ? `Fixed by itself ${ago(i.fixedAt)}: a newer version was approved` : `Marked fixed ${ago(i.fixedAt)}`}</div>}
              {preview.open === i.versionId && <PreviewPane assets={[i.thumb]} alt={i.title} />}
            </CompactRow>
          ))}
        </CompactList>
      )}
      {startingOver && <StartOverWindow versionId={startingOver} onClose={() => setStartingOver(null)} onDone={() => { setStartingOver(null); reload(); }} />}
    </Card>
  );
}

/**
 * The fix-it workbench (owner, 2026-12-05): the pages and your boxed notes on one side, one-click fixes on the other.
 * Regenerate makes a new version (guided by the notes when there are any) and sends it to Batch approval; once you
 * approve it, this item leaves the list by itself.
 */
function Workbench({ item, onDone }: { item: Item; onDone: () => void }) {
  const toast = useToast();
  const advise = useAdvice();
  const { openPreview } = usePreviews();
  const [notes, setNotes] = useState([item.notes, ...item.myNotes.map((n) => n.notes)].filter(Boolean).join('\n'));
  const busy = item.latest?.status === 'in_progress';
  return (
    <div className="workbench">
      <div className="wb-pages">
        {item.pages.length ? item.pages.map((id, n) => (
          <button key={id} type="button" className="wb-page" onClick={() => openPreview({ key: `asset:${id}`, title: `${item.title}, page ${n + 1}`, url: assetUrl(id), kind: 'image' })} title="Open larger">
            <AssetImg id={id} thumb={220} alt={`${item.title} page ${n + 1}`} />
          </button>
        )) : <p className="small muted">No page pictures for this version{item.error ? ': production stopped before pages were drawn.' : '.'}</p>}
        <SavedBoxes boxes={item.boxes} />
      </div>
      <div className="wb-actions">
        {item.latest && !item.current && <p className="small" style={{ marginTop: 0 }}>This is an older version. The product is now on v{item.latest.versionNo} ({label(item.latest.status)}); fixes start from that one.</p>}
        {busy && <div className="banner info">A newer version is being made right now. Check it in Batch approval when it is ready.</div>}
        <label className="f">What should change <span className="field-help">These notes (and the boxes) guide the new version. Saying which part and what is wrong works best. Leave empty for a fresh try.</span>
          <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
        </label>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <ActionButton className="primary" disabled={busy} onClick={async () => { toast((await advise((anyway) => regenerateReworkItem(item.versionId, notes, anyway), 'Regenerate anyway')).message); onDone(); }}>{regenerateLabel(notes)}</ActionButton>
          <Link className="btn" to={`/products/${item.productId}?open=content`}>Edit the words</Link>
          <Link className="btn" to={`/products/${item.productId}?open=design`}>Change design or paper</Link>
          <Link className="btn" to={`/products/${item.productId}?open=variation`}>Make a variation</Link>
          <ActionButton className="danger" confirm={`Discard "${item.title}"? It is archived (not deleted) and can be restored from the Product library.`} onClick={async () => { await api(`/rework/${item.versionId}/discard`, { body: {} }); toast('Discarded (archived)'); onDone(); }}>Discard</ActionButton>
        </div>
        <p className="small muted" style={{ marginBottom: 0 }}>Whichever you pick, the new version is checked by QA and goes to Batch approval. When you approve it, this item leaves the list by itself.</p>
      </div>
    </div>
  );
}

/** A note for the AI about this item. It goes into the notes the AI reads for repeat problems (Notes for the AI page). */
function AddNote({ versionId, onSaved }: { versionId: string; onSaved: () => void }) {
  const [text, setText] = useState('');
  const toast = useToast();
  const advise = useAdvice();
  return (
    <div className="stack" style={{ marginTop: 6, gap: 6 }}>
      <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} placeholder="What's wrong, or what you'd like next time. Be specific: the AI reads all your notes for repeat problems." maxLength={4000} />
      <div className="row"><ActionButton className="small primary" disabled={text.trim().length < 3} onClick={async () => { await advise((anyway) => api(`/rework/${versionId}/note`, { body: { notes: text, anyway } }), 'Save it anyway'); toast('Note saved'); onSaved(); }}>Save note</ActionButton></div>
    </div>
  );
}
