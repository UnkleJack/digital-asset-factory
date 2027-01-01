import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorText, useApi } from '../api.ts';
import { CompactList, ShowDone, useReveal } from '../compact.tsx';
import { ActionButton, AssetImg, Async, Card, Empty, Modal, Pill, useToast } from '../ui.tsx';
import { ago, fmtDate, money } from '../format.ts';
import type { usePublishingLock } from '../lock.tsx';
import { PLATFORMS, platformName, platformOfUrl } from '../../../src/core/platforms.ts';

const isDown = (i: any) => i.state === 'removed' || i.state === 'inactive';
const LOCKED = 'Publishing is locked. Unlock it at the top of this page to ask Gumroad.';

/** What the owner sees for a row, in words, and never more certain than what we were told. */
function Status({ item: i }: { item: any }) {
  const said = i.saidBy === 'gumroad';
  const pill = i.state === 'removed' ? <Pill value="failed" text={said ? 'Deleted on Gumroad' : 'Taken down'} />
    : i.state === 'draft' ? <Pill value="pending" text="Draft (buyers can't see it)" />
    : i.state === 'inactive' ? <Pill value="pending" text="Not for sale" />
    : i.state === 'active' && said ? <Pill value="approved" text="Live" />
    : i.notFound ? <Pill value="pending" text="Not found on your Gumroad" />
    : <Pill value="export_prepared" text="Posted, not checked" />;
  const why = i.notFound ? `No product on your account has this link. Asked ${ago(i.checkedAt)}.`
    : said ? `Gumroad says so. Checked ${ago(i.checkedAt)}.`
    : i.state === 'removed' ? `You told the app ${ago(i.removedAt)}.`
    : i.platform === 'gumroad' ? 'You told the app. Press Check to ask Gumroad.' : 'You told the app.';
  return <>{pill}<div className="small muted">{why}</div></>;
}

/** The Live tab of Listings & posting: what is up, on every platform. */
export function Live({ lock }: { lock: ReturnType<typeof usePublishingLock> }) {
  const st = useApi<any[]>('/live');
  const [platform, setPlatform] = useState('');
  const [showDown, setShowDown] = useState(false);
  const [editing, setEditing] = useState<any>(null);
  const [finding, setFinding] = useState(false);
  const toast = useToast();
  const check = async (id?: string) => {
    const r = await api<any>('/live/gumroad/check', { body: id ? { id } : {} });
    if (r.locked) toast('Publishing is locked, so Gumroad was not contacted.', 'bad');
    else if (!id) toast(`Checked ${r.checked} on Gumroad: ${r.changed} changed${r.removed ? `, ${r.removed} deleted or taken down` : ''}${r.unmatched ? `, ${r.unmatched} not found by link` : ''}.`);
    st.reload();
  };
  const down = async (i: any, value: boolean) => { await api('/live/down', { body: { kind: i.kind, id: i.id, down: value } }); st.reload(); };
  return (
    <>
      <details className="how-it-works">
        <summary><b>How the app knows what's live</b></summary>
        <ul>
          <li><b>Gumroad</b> is the only shop the app can ask. <b>Check</b> reads each product and says Live, Draft or Deleted. It changes nothing there.</li>
          <li><b>Everywhere else</b> the list shows what you told the app: listings you recorded on the Posting tab, pins you marked posted, and anything you add here. Press <b>Open</b> to look for yourself.</li>
          <li><b>I took it down</b> only makes a note here. Take it down on the platform too.</li>
          <li>Things you add here don't count in Sales.</li>
        </ul>
      </details>
      <Async state={st}>{(all) => {
        const up = all.filter((i) => !isDown(i));
        const names = [...new Map(all.map((i) => [i.platform, i.platformName])).entries()];
        const shown = (showDown ? all : up).filter((i) => !platform || i.platform === platform);
        const groups = names.map(([id, name]) => ({ id, name, items: shown.filter((i) => i.platform === id) })).filter((g) => g.items.length);
        return (
          <>
            <div className="row" style={{ marginBottom: 14, flexWrap: 'wrap' }}>
              <button className="primary small" onClick={() => setEditing({})}>Add something I posted elsewhere</button>
              <button className="small" disabled={lock.locked} title={lock.locked ? LOCKED : 'Reads your Gumroad product list and shows the ones missing here. You tick which to add.'} onClick={() => setFinding(true)}>Find my other Gumroad products</button>
              <ActionButton className="small" disabled={lock.locked || !all.some((i) => i.platform === 'gumroad')} title={lock.locked ? LOCKED : 'Asks Gumroad about every Gumroad item here. Changes nothing there.'} onClick={() => check()}>Check all on Gumroad</ActionButton>
              {names.length > 1 && <select aria-label="Platform" value={platform} onChange={(e) => setPlatform(e.target.value)} style={{ width: 'auto' }}><option value="">All platforms</option>{names.map(([id, name]) => <option key={id} value={id}>{name}</option>)}</select>}
              {all.length > up.length && <ShowDone value={showDown} onChange={setShowDown} text="Show taken down" />}
            </div>
            {groups.length === 0 ? <Card><Empty title={all.length ? 'Nothing up right now' : 'Nothing recorded as posted yet'}>{all.length ? 'Everything here has been taken down.' : <>Post something from the <Link to="/publishing">Posting</Link> tab, or add something you put up yourself.</>}</Empty></Card>
              : <div className="stack">{groups.map((g) => <Group key={g.id} group={g} locked={lock.locked} onCheck={check} onDown={down} onEdit={setEditing} />)}</div>}
          </>
        );
      }}</Async>
      {editing && <PostModal item={editing.id ? editing : null} onClose={() => setEditing(null)} onDone={() => { setEditing(null); st.reload(); }} />}
      {finding && <FindModal onClose={() => setFinding(false)} onDone={() => { setFinding(false); st.reload(); }} />}
    </>
  );
}

function Group({ group: g, locked, onCheck, onDown, onEdit }: { group: any; locked: boolean; onCheck: (id: string) => Promise<void>; onDown: (i: any, v: boolean) => Promise<void>; onEdit: (i: any) => void }) {
  const list = useReveal<any>(g.items, 25);
  return (
    <Card title={g.name}>
      <CompactList total={g.items.length} shown={list.shown.length} onMore={list.more} noun={g.items.length === 1 ? 'item' : 'items'}>
        <table className="t live-table">
          <thead><tr><th /><th>Item</th><th>Is it up?</th><th>Price</th><th>Went up</th><th /></tr></thead>
          <tbody>{list.shown.map((i: any) => (
            <tr key={`${i.kind}:${i.id}`}>
              <td>{i.thumb ? <AssetImg id={i.thumb} alt="" thumb={96} className="live-thumb" /> : null}</td>
              <td><b>{i.productId ? <Link to={`/products/${i.productId}`}>{i.title}</Link> : i.title}</b>
                <div className="small muted">{i.origin === 'daf' ? 'Made in DAF' : i.productId ? 'DAF product, added by hand' : i.origin === 'gumroad' ? 'Not from DAF, found on Gumroad' : 'Not from DAF, added by hand'}{i.note ? ` · ${i.note}` : ''}</div>
                {i.url && <div className="small live-url"><a href={i.url} target="_blank" rel="noreferrer noopener">{i.url}</a></div>}</td>
              <td><Status item={i} /></td>
              <td>{i.priceCents === null ? <span className="muted small">{i.kind === 'pin' ? '—' : 'Not known'}</span> : <>{money(i.priceCents, i.currency)}{i.kind === 'listing' && <div className="small muted">as set in DAF</div>}</>}</td>
              <td className="small">{i.postedAt ? fmtDate(i.postedAt.length === 10 ? `${i.postedAt}T12:00:00` : i.postedAt, false) : <span className="muted">Not known<br />Recorded {fmtDate(i.recordedAt, false)}</span>}</td>
              <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
                {i.platform === 'gumroad' && <ActionButton className="small" disabled={locked} title={locked ? LOCKED : 'Asks Gumroad whether this product is live, a draft, or deleted.'} onClick={() => onCheck(i.id)}>Check on Gumroad</ActionButton>}
                {i.kind === 'post' && <button className="small" onClick={() => onEdit(i)}>Edit</button>}
                {i.kind !== 'pin' && (isDown(i) ? <ActionButton className="small" onClick={() => onDown(i, false)}>It's back up</ActionButton> : <ActionButton className="small" title="Makes a note here. It doesn't take anything down on the platform." onClick={() => onDown(i, true)}>I took it down</ActionButton>)}
              </div></td>
            </tr>
          ))}</tbody>
        </table>
      </CompactList>
    </Card>
  );
}

function PostModal({ item, onClose, onDone }: { item: any; onClose: () => void; onDone: () => void }) {
  const products = useApi<{ total: number; items: any[] }>('/products?limit=5000');
  const [f, setF] = useState({ platform: item ? platformName(item.platform) : '', url: item?.url ?? '', title: item?.title ?? '', price: item?.priceCents != null ? (item.priceCents / 100).toFixed(2) : '', productId: item?.productId ?? '', postedOn: item?.postedAt?.slice(0, 10) ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF({ ...f, [k]: e.target.value });
  const save = async () => {
    setErr(null);
    const price = f.price.trim() === '' ? null : Math.round(Number(f.price) * 100);
    if (price !== null && !Number.isFinite(price)) { setErr('The price should be a number, like 4.99. Leave it blank if you don\'t know.'); return; }
    try {
      await api(item ? `/live/posts/${item.id}` : '/live/posts', { method: item ? 'PATCH' : 'POST', body: { platform: f.platform, url: f.url.trim(), title: f.title, priceCents: price, productId: f.productId || null, postedOn: f.postedOn || null } });
      onDone();
    } catch (e) { setErr(errorText(e)); }
  };
  return (
    <Modal title={item ? 'Edit this entry' : 'Add something I posted elsewhere'} onClose={onClose} footer={<>
      {item && <ActionButton className="danger" confirm="Delete this entry? Use this for mistakes. If it came down, press I took it down instead, which keeps the history." onClick={async () => { await api(`/live/posts/${item.id}`, { method: 'DELETE' }); onDone(); }}>Delete entry</ActionButton>}
      <button onClick={onClose}>Cancel</button><button className="primary" disabled={!f.platform.trim() || !f.url.trim() || !f.title.trim()} onClick={save}>Save</button></>}>
      <div className="stack">
        <label className="f">Web address<input value={f.url} placeholder="https://…" onChange={(e) => { const p = platformOfUrl(e.target.value.trim()); setF({ ...f, url: e.target.value, platform: p && !f.platform ? platformName(p) : f.platform }); }} /></label>
        <label className="f">Platform (pick one, or type another name)<input list="live-platforms" value={f.platform} onChange={set('platform')} /></label>
        <datalist id="live-platforms">{PLATFORMS.map((p) => <option key={p.id} value={p.name} />)}</datalist>
        <label className="f">Title<input value={f.title} onChange={set('title')} /></label>
        <label className="f">Price in {item?.currency && item.currency !== 'USD' ? item.currency : 'US dollars'} (leave blank if there isn't one)<input type="number" min={0} step="0.01" value={f.price} onChange={set('price')} /></label>
        <label className="f">Day it went up (leave blank if you don't remember)<input type="date" value={f.postedOn} onChange={set('postedOn')} /></label>
        <label className="f">DAF product, if it is one<select value={f.productId} onChange={(e) => { const p = products.data?.items.find((x) => x.id === e.target.value); setF({ ...f, productId: e.target.value, title: f.title || p?.title || '' }); }}><option value="">Not made in DAF</option>{products.data?.items.map((p) => <option key={p.id} value={p.id}>{p.title}</option>)}</select></label>
        {err && <div className="err">{err}</div>}
      </div>
    </Modal>
  );
}

function FindModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [found, setFound] = useState<{ total: number; products: any[] } | null>(null);
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const toast = useToast();
  const toggle = (id: string) => setPicked((s) => { const n = new Set(s); if (!n.delete(id)) n.add(id); return n; });
  return (
    <Modal title="Find my other Gumroad products" onClose={onClose} footer={<><button onClick={onClose}>Close</button>
      {!!found?.products.length && <ActionButton className="primary" disabled={!picked.size} onClick={async () => { const r = await api('/live/gumroad/add', { body: { ids: [...picked] } }); toast(`Added ${r.added}${r.noLink ? `. ${r.noLink} skipped: Gumroad gave no link for them` : ''}.`); onDone(); }}>Add {picked.size || ''} ticked</ActionButton>}</>}>
      {!found ? <>
        <p style={{ marginTop: 0 }}>This reads the product list on your Gumroad account and shows the ones missing here. It changes nothing on Gumroad, and adds nothing here until you tick it.</p>
        <ActionButton className="primary" onClick={async () => setFound(await api('/live/gumroad/find', { body: {} }))}>Read my Gumroad list</ActionButton>
      </> : found.products.length === 0 ? <Empty title="Nothing missing">{found.total === 0 ? 'Gumroad says there are no products on this account.' : `All ${found.total} products on your Gumroad account are already in the list.`}</Empty> : <>
        <div className="spread" style={{ marginBottom: 8 }}><span className="small muted">{found.products.length} of {found.total} on your account {found.products.length === 1 ? "isn't" : "aren't"} in the list yet.</span><button className="small" onClick={() => setPicked(picked.size === found.products.length ? new Set() : new Set(found.products.map((p) => p.id)))}>{picked.size === found.products.length ? 'Untick all' : 'Tick all'}</button></div>
        <div className="clist" style={{ maxHeight: 360 }}>{found.products.map((p) => (
          <label key={p.id} className="row live-pick"><input type="checkbox" checked={picked.has(p.id)} onChange={() => toggle(p.id)} /><span><b>{p.name || 'Untitled on Gumroad'}</b><span className="small muted"> · {p.published ? 'Live' : 'Draft'}{p.priceCents !== null && p.currency ? ` · ${money(p.priceCents, p.currency)}` : ''}</span></span></label>
        ))}</div>
      </>}
    </Modal>
  );
}
