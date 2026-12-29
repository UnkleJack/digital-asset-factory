import { useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { api, assetUrl } from './api.ts';
import { ActionButton, AssetImg, useAdvice, useToast } from './ui.tsx';
import { ago, label } from './format.ts';
import { usePreviews } from './previews.tsx';
import { SavedBoxes, type SavedBox } from './reviewBoxes.tsx';
import { StartOverWindow } from './startOver.tsx';
import { regenerateLabel, regenerateReworkItem } from './regenerate.ts';
import { useRemakeSettings } from './remakeSettings.tsx';
import { explain, type Fix, type Kickback, type Problem } from './kickback.ts';

/*
 * The card for something that got kicked back (owner, 2026-12-26). The Fix page shows one per product, and the
 * product's own page shows the same one at the top, so the reason reads the same wherever you meet it.
 */

export type FixItem = {
  versionId: string; productId: string; title: string; productType: string; category: string | null; versionNo: number; versions: number; current: boolean;
  status: string; reason: string; startedOver?: boolean; at: string; notes: string; marketplaces: string[]; checks: string[]; severity: 'hard' | 'warning' | null;
  problems: Problem[]; job: { id: string; type: string; attempts: number; maxAttempts: number; error: string | null } | null; listingId: string | null;
  error: string | null; thumb: string | null; fixedAt: string | null; fixedBy: string | null; setAsideAt: string | null; pages: string[];
  latest: { versionId: string; versionNo: number; status: string; setAside: boolean } | null;
  myNotes: { id: string; notes: string; at: string }[];
  boxes: SavedBox[];
};

/** What happened / Why / What to do, as three rows. */
export function WhatHappened({ k, children }: { k: Kickback; children?: ReactNode }) {
  const many = (lines: string[]) => (lines.length === 1 ? lines[0] : <ul>{lines.map((l) => <li key={l}>{l}</li>)}</ul>);
  return (
    <div className="what-why">
      <b>What happened</b><span>{k.what}</span>
      <b>Why</b><div>{many(k.why)}{children}</div>
      <b>What to do</b><div>{many(k.todo)}</div>
    </div>
  );
}

export function FixTag({ k }: { k: Kickback }) {
  return <span className={`tag tag-${k.tone}`}>{k.label}</span>;
}

/** "Show the technical detail": exactly what the app recorded, word for word. */
function Technical({ lines }: { lines: string[] }) {
  return <div className="tech-detail">{lines.map((l) => <div key={l}>{l}</div>)}</div>;
}

/**
 * The buttons under a card, and whatever they open. `onProductPage` hides the links back to the same page, and opens
 * the product page's own windows through `openWindow` instead of leaving it.
 */
export function FixActions({ item, k, onDone, openWindow, extra }: { item: FixItem; k: Kickback; onDone: () => void; openWindow?: (w: 'content' | 'design') => void; extra?: ReactNode }) {
  const toast = useToast();
  const [redo, setRedo] = useState(false);
  const [tech, setTech] = useState(false);
  const [startingOver, setStartingOver] = useState(false);
  const busy = item.latest?.status === 'in_progress';
  const wrote = !!item.notes || item.myNotes.length > 0;
  const page = (w: 'content' | 'design', text: string, cls: string) => (openWindow
    ? <button key={w} className={cls} onClick={() => openWindow(w)}>{text}</button>
    : <Link key={w} className={`btn ${cls}`} to={`/products/${item.productId}?open=${w}`}>{text}</Link>);
  const button = (f: Fix, first: boolean): ReactNode => {
    const cls = first ? 'primary' : '';
    switch (f) {
      case 'retry': return <ActionButton key={f} className={cls} disabled={busy} onClick={async () => { await api(`/versions/${item.versionId}/retry`, { body: {} }); toast('Trying again from where it stopped.'); onDone(); }}>Try again</ActionButton>;
      case 'redo': return <button key={f} className={cls} aria-expanded={redo} onClick={() => setRedo(!redo)}>{redo ? 'Close the note' : wrote ? 'Remake with my note' : 'Remake with a note'}</button>;
      case 'fresh': return <ActionButton key={f} className={cls} disabled={busy} title="A fresh try with nothing changed on purpose. The new version is checked and comes to Review." onClick={async () => { toast((await regenerateReworkItem(item.versionId, '', false)).message); onDone(); }}>Remake as is</ActionButton>;
      case 'words': return page('content', 'Edit the words', cls);
      case 'design': return page('design', 'Change design or paper', cls);
      case 'listing': return <Link key={f} className={`btn ${cls}`} to={item.listingId ? `/listings?open=${item.listingId}` : '/listings'}>Edit the listing</Link>;
      case 'repackage': return <ActionButton key={f} className={cls} disabled={busy} onClick={async () => { await api(`/versions/${item.versionId}/repackage`, { body: {} }); toast('Packing the files again. It comes back to Review when it passes.'); onDone(); }}>Repackage</ActionButton>;
      case 'startfresh': return <button key={f} className={cls} onClick={() => setStartingOver(true)}>Start fresh…</button>;
      case 'ai': return <Link key={f} className={`btn ${cls}`} to="/settings?tab=ai">Open Settings → AI</Link>;
      case 'rendering': return <Link key={f} className={`btn ${cls}`} to="/settings?tab=rendering">Open Settings → Rendering</Link>;
    }
  };
  return (
    <>
      <div className="row fix-actions">
        {[k.primary, ...k.others.slice(0, 3)].map((f, i) => button(f, i === 0 && !redo))}
      </div>
      <div className="row fix-quiet">
        {extra}
        <ActionButton className="small" confirm={`Let "${item.title}" go? It's put away with the archived products, not deleted. You can bring it back from Products.`} onClick={async () => { await api(`/rework/${item.versionId}/discard`, { body: {} }); toast('Let go. It\'s with the archived products if you want it back.'); onDone(); }}>Let it go</ActionButton>
        {k.technical.length > 0 && <button type="button" className="small quiet tech-toggle" aria-expanded={tech} onClick={() => setTech(!tech)}>{tech ? 'Hide' : 'Show'} the technical detail</button>}
      </div>
      {tech && <Technical lines={k.technical} />}
      {redo && <RemakeBox item={item} onDone={() => { setRedo(false); onDone(); }} />}
      {startingOver && <StartOverWindow versionId={item.versionId} onClose={() => setStartingOver(false)} onDone={() => { setStartingOver(false); onDone(); }} />}
    </>
  );
}

/**
 * Remake with a note (the fix-it workbench, owner 2026-12-05): the pages and your boxes on one side, the note on the
 * other. It makes a new version, which is checked and comes to Review; once you approve it, this card clears itself.
 */
function RemakeBox({ item, onDone }: { item: FixItem; onDone: () => void }) {
  const toast = useToast();
  const advise = useAdvice();
  const { openPreview } = usePreviews();
  const [notes, setNotes] = useState([item.startedOver ? '' : item.notes, ...item.myNotes.map((n) => n.notes)].filter(Boolean).join('\n'));
  const busy = item.latest?.status === 'in_progress';
  const settings = useRemakeSettings(item.versionId, notes);
  return (
    <div className="workbench">
      <div className="wb-pages">
        {item.pages.length ? item.pages.map((id, n) => (
          <button key={id} type="button" className="wb-page" onClick={() => openPreview({ key: `asset:${id}`, title: `${item.title}, page ${n + 1}`, url: assetUrl(id), kind: 'image' })} title="Open larger">
            <AssetImg id={id} thumb={220} alt={`${item.title} page ${n + 1}`} />
          </button>
        )) : <p className="small muted">{item.error ? 'No page pictures: it stopped before the pages were drawn.' : 'No page pictures for this version.'}</p>}
        <SavedBoxes boxes={item.boxes} />
      </div>
      <div className="wb-actions">
        {busy && <div className="banner info">A newer version is being made right now. It comes to Review when it's ready.</div>}
        <label className="f">What should change? <span className="field-help">Say which part and what's wrong with it. Any boxes you drew go along too. Leave it empty for a fresh try.</span>
          <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} />
        </label>
        {settings.box}
        <div className="row">
          <ActionButton className="primary" disabled={busy} onClick={async () => { toast((await advise((anyway) => regenerateReworkItem(item.versionId, notes, anyway, settings.params), 'Remake it anyway')).message); onDone(); }}>{regenerateLabel(notes)}</ActionButton>
          <Link className="btn" to={`/products/${item.productId}?open=variation`} title="Makes a separate product based on this one. This one stays as it is.">Make a variation instead</Link>
        </div>
        <p className="small muted" style={{ margin: 0 }}><b>What happens next:</b> a new version is made, checked, and waits for you in Review. When you approve it, this card clears by itself.</p>
      </div>
    </div>
  );
}

/** The top of a product's own page when it's on the Fix page: the same card, with the same buttons. */
export function KickbackBox({ items, onDone, openWindow }: { items: FixItem[]; onDone: () => void; openWindow: (w: 'content' | 'design') => void }) {
  const item = items.find((i) => i.current);
  if (!item) return null;
  const k = explain(item);
  return (
    <section className={`card fix-card fix-${k.tone}`} aria-label="Why this product is on the Fix page">
      <div className="fix-head"><b className="fix-title">This one needs you</b><FixTag k={k} /><span className="small muted fix-when">v{item.versionNo} · {ago(item.at)}</span></div>
      <WhatHappened k={k}><SavedBoxes boxes={item.boxes} /></WhatHappened>
      <FixActions item={item} k={k} onDone={onDone} openWindow={openWindow} />
    </section>
  );
}

/** One line for an older version of the same product: what became of it. */
export function earlierLine(i: FixItem): string {
  const k = explain(i);
  const note = i.notes && !i.startedOver ? `: "${i.notes}"` : i.reason === 'failed' || i.reason === 'qa_failed' ? `. ${k.why[0]}` : '';
  return `v${i.versionNo}, ${ago(i.at)}. ${k.label}${note}`;
}

export const typeLine = (i: FixItem) => [label(i.productType), i.category].filter(Boolean).join(' · ');
