import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorText, useApi } from '../api.ts';
import { CompactList, CompactRow, PreviewButton, PreviewPane, usePreview, useReveal } from '../compact.tsx';
import { ActionButton, Async, Card, Empty, Modal, PageHead, Pill, useToast } from '../ui.tsx';
import { ago, label } from '../format.ts';

const KINDS = ['theme', 'category', 'audience', 'season', 'style', 'type', 'custom'];

/**
 * The factory floor: finished products are sorted onto up to six carts, each building one pack.
 * Anything that fits no open cart waits in the backlog until the factory takes a break.
 * Plain words on screen (owner, 2026-12-05: "I don't understand what it does"): a cart is a "pack in progress",
 * the backlog is "waiting to be packed", the conveyor is "still being made", a break is "sort the waiting ones".
 */
export function Packing() {
  const st = useApi<any>('/packing', { poll: 6000 });
  const toast = useToast();
  const [opening, setOpening] = useState(false);
  const run = (path: string, ok: (r: any) => string) => async () => { const r = await api(path, { body: {} }); toast(ok(r)); st.reload(); };
  return (
    <div className="page">
      <PageHead
        title="Factory floor"
        sub="Turns approved products into bundles (packs) of similar items, to sell together."
        actions={<>
          <ActionButton onClick={run('/packing/remix', (r) => `New pack started around "${r.tag.tag}" with ${r.added} item(s)`)} title="Start a pack around a tag your best sellers share but haven't been packed under">↻ Pack from best sellers</ActionButton>
          <ActionButton onClick={run('/packing/break', (r) => `Sorted: ${r.placed} placed in packs, ${r.sealed.length} pack(s) finished${r.dissolved.length ? `, ${r.dissolved.length} emptied` : ''}, ${r.stillWaiting} still waiting`)} title="Try again now to place the products waiting to be packed (with a looser match), even if products are still being made. The app does this by itself whenever nothing is being made.">☕ Sort the waiting ones now</ActionButton>
          <button className="primary" onClick={() => setOpening(true)}>New pack</button>
        </>}
      />
      <Async state={st}>{(d) => (
        <>
          <HowItWorks d={d} />
          <div className="floor-status">
            <span title="Products still being made. While any are, waiting products are not re-sorted."><b>{d.conveyor}</b> still being made</span>
            <span><b>{d.open.length}</b> of {d.slots} packs in progress</span>
            <span><b>{d.backlog.length}</b> waiting to be packed</span>
            <span className="muted small">Packs of {d.settings.targetSize} · at least {d.settings.minSize} · {d.settings.autoBuild ? 'a full pack finishes by itself' : 'you finish full packs'} · <Link to="/settings?tab=packing">change</Link></span>
          </div>
          <div className="carts">
            {Array.from({ length: d.slots }, (_, i) => d.open.find((c: any) => c.slot === i + 1)).map((c: any, i: number) => c ? <CartCard key={c.id} cart={c} onChange={st.reload} /> : (
              <div key={`empty${i}`} className="cart empty"><div className="slot-no">Pack {i + 1}</div><p className="muted small">Empty. The next approved product that fits no other pack starts one here.</p></div>
            ))}
          </div>
          <div className="grid g2" style={{ marginTop: 14 }}>
            <Card title={`Waiting to be packed (${d.backlog.length})`}>
              {d.backlog.length === 0 ? <p className="muted small" style={{ margin: 0 }}>Nothing waiting. Every approved product is in a pack in progress or already packed.</p> : <Backlog items={d.backlog} carts={d.open} onDone={st.reload} />}
            </Card>
            <Card title="Packed: now bundles" actions={<span className="small muted">Approve each in Batch approval; then it is ready to sell</span>}>
              {d.closed.length === 0 ? <p className="muted small" style={{ margin: 0 }}>No packs finished yet.</p> : (
                <div className="stack">{d.closed.map((c: any) => (
                  <div key={c.id} className="spread small">
                    <span><b>{c.name}</b> <span className="muted">{c.items} items · {ago(c.closed_at)}</span></span>
                    {c.status === 'built' && c.bundle_product_id ? <Link to={`/products/${c.bundle_product_id}`}><Pill value={c.bundle_status ?? 'in_progress'} /></Link> : <Pill value="closed" text="emptied" />}
                  </div>
                ))}</div>
              )}
            </Card>
          </div>
        </>
      )}</Async>
      {opening && <NewCartModal onClose={() => setOpening(false)} onDone={() => { setOpening(false); st.reload(); }} />}
    </div>
  );
}

/** Waiting products as slim lines, newest first. Pictures only on Preview, one at a time. */
/** Four plain steps, with the owner's own numbers. Open until closed once (remembered on this computer). */
function HowItWorks({ d }: { d: any }) {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || localStorage.getItem('floor:how') !== 'closed');
  return (
    <details className="how-it-works" open={open} onToggle={(e) => { const o = (e.target as HTMLDetailsElement).open; setOpen(o); localStorage.setItem('floor:how', o ? 'open' : 'closed'); }}>
      <summary><b>How the factory floor works</b></summary>
      <ol>
        <li>You <b>approve</b> a product in <Link to="/batches">Batch approval</Link> (with any warnings accepted). Only approved products come here.</li>
        <li>It goes into a <b>pack in progress</b> with products that share its tags: theme, audience, season, style. Related kinds count as a match (for example mandalas and geometric patterns both fit a coloring pack). Up to {d.slots} packs are in progress at once.</li>
        <li>When a pack reaches {d.settings.targetSize} products, it is <b>finished</b>{d.settings.autoBuild ? ' by itself' : ' when you press Pack it'}: it becomes one <b>bundle</b> product, which goes to Batch approval. Once you approve that, it's ready to list and sell.</li>
        <li>A product that fits no pack is <b>waiting to be packed</b>, with the closest pack and what it's missing. When nothing is being made, the app tries again with a looser match, and puts leftovers into a mixed pack.</li>
        {d.settings.autoUnjam && <li>If every pack slot is taken and products are still waiting, the app <b>makes room</b> by itself: it finishes the fullest pack that has at least {d.settings.minSize}, or empties the smallest one when the waiting products would make a bigger pack.</li>}
      </ol>
    </details>
  );
}

function Backlog({ items, carts, onDone }: { items: any[]; carts: any[]; onDone: () => void }) {
  const newest = [...items].reverse();
  const { shown, total, more } = useReveal(newest, 50);
  const preview = usePreview();
  return (
    <CompactList total={total} shown={shown.length} onMore={more} noun="waiting" height={420}>
      {shown.map((b: any) => (
        <CompactRow key={b.id}
          main={<Link to={`/products/${b.id}`}><b>{b.title}</b></Link>}
          sub={<>{b.reason} · tried {b.passes}× · since {ago(b.created_at)}</>}
          actions={<><PreviewButton open={preview.open === b.id} disabled={!b.thumb} onClick={() => preview.toggle(b.id)} />{b.closest && !b.closest.blocked && <PutInClosest productId={b.id} closest={b.closest} onDone={onDone} />}<AddToCart productId={b.id} carts={carts} onDone={onDone} /></>}>
          {preview.open === b.id && <PreviewPane assets={[b.thumb]} alt={b.title} />}
        </CompactRow>
      ))}
    </CompactList>
  );
}

function CartCard({ cart, onChange }: { cart: any; onChange: () => void }) {
  const toast = useToast();
  const full = cart.items.length >= cart.target_size;
  const pct = Math.min(100, Math.round((cart.items.length / cart.target_size) * 100));
  return (
    <div className={`cart${full ? ' full' : ''}`}>
      <div className="spread"><span className="slot-no">Pack {cart.slot}</span><span className="small muted">{label(cart.origin)}</span></div>
      <div className="cart-name">{cart.name}</div>
      <div className="chips">{cart.tags.length ? cart.tags.map((t: any) => <span key={`${t.kind}${t.tag}`} className="chip on small" title={t.kind}>{t.tag}</span>) : <span className="small muted">takes anything</span>}</div>
      <div className="fill" aria-label={`${cart.items.length} of ${cart.target_size}`}><div style={{ width: `${pct}%` }} /></div>
      <div className="small muted">{cart.items.length} / {cart.target_size} {cart.items.length < cart.min_size ? `(needs ${cart.min_size} to pack)` : ''}</div>
      <div className="cart-items">{cart.items.map((p: any) => (
        <div key={p.id} className="cart-item" title={`${p.title} — match ${Math.round(p.score * 100)}%`}>
          <Link to={`/products/${p.id}`} className="small">{p.title}</Link>
          <button className="small ghost" aria-label={`Take ${p.title} out`} onClick={async () => { await api(`/packing/carts/${cart.id}/items/${p.id}`, { method: 'DELETE' }); onChange(); }}>×</button>
        </div>
      ))}</div>
      <div className="row" style={{ marginTop: 'auto' }}>
        <ActionButton className="primary small" disabled={cart.items.length < Math.max(2, cart.min_size)} onClick={async () => { const r = await api(`/packing/carts/${cart.id}/seal`, { body: {} }); toast('Pack created — it is being made now'); onChange(); return r; }}>Pack it</ActionButton>
        <ActionButton className="small" onClick={async () => { const r = await api(`/packing/carts/${cart.id}/fill`, { body: {} }); toast(`${r.added} matching product(s) added from the library`); onChange(); }} title="Pull matching finished products from the whole library">Fill from library</ActionButton>
        <ActionButton className="small danger" confirm="Empty this pack? Its products go back to waiting to be packed." onClick={async () => { await api(`/packing/carts/${cart.id}/dissolve`, { body: {} }); onChange(); }}>Empty</ActionButton>
      </div>
    </div>
  );
}

/** One click: put a waiting product into the pack it came closest to joining. */
function PutInClosest({ productId, closest, onDone }: { productId: string; closest: { cartId: string; name: string; slot: number | null; score: number }; onDone: () => void }) {
  const toast = useToast();
  return (
    <ActionButton className="small" title={`${Math.round(closest.score * 100)}% match`} onClick={async () => { try { await api(`/packing/carts/${closest.cartId}/items`, { body: { productId } }); toast(`Added to ${closest.name}`); onDone(); } catch (err) { toast(errorText(err)); } }}>
      Put in {closest.slot ? `pack ${closest.slot}` : closest.name}
    </ActionButton>
  );
}

function AddToCart({ productId, carts, onDone }: { productId: string; carts: any[]; onDone: () => void }) {
  const toast = useToast();
  if (!carts.length) return null;
  return (
    <select aria-label="Put into a pack" value="" onChange={async (e) => { try { await api(`/packing/carts/${e.target.value}/items`, { body: { productId } }); onDone(); } catch (err) { toast(errorText(err)); } }}>
      <option value="">Put in a pack…</option>
      {carts.map((c) => <option key={c.id} value={c.id}>{c.slot}. {c.name}</option>)}
    </select>
  );
}

function NewCartModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const tags = useApi<any[]>('/tags');
  const [name, setName] = useState('');
  const [picked, setPicked] = useState<{ kind: string; tag: string }[]>([]);
  const [custom, setCustom] = useState('');
  const [kind, setKind] = useState('custom');
  const [err, setErr] = useState<string | null>(null);
  const has = (t: { kind: string; tag: string }) => picked.some((p) => p.kind === t.kind && p.tag === t.tag);
  const toggle = (t: { kind: string; tag: string }) => setPicked((cur) => (has(t) ? cur.filter((p) => !(p.kind === t.kind && p.tag === t.tag)) : [...cur, t].slice(0, 6)));
  return (
    <Modal title="New pack" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" onClick={async () => { try { await api('/packing/carts', { body: { name: name || undefined, tags: picked } }); onDone(); } catch (e) { setErr(errorText(e)); } }}>Open cart</ActionButton></>}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>A pack collects approved products that share its tags. Leave tags empty for a pack that takes anything you add by hand.</p>
        <label className="f">Name (optional)<input value={name} maxLength={120} placeholder="Made from the tags if left blank" onChange={(e) => setName(e.target.value)} /></label>
        <Async state={tags}>{(list) => list.length === 0 ? <Empty title="No tags yet">Tags appear as products are made.</Empty> : (
          <div className="chips">{list.slice(0, 60).map((t: any) => <button key={`${t.kind}${t.tag}`} className={`chip${has(t) ? ' on' : ''}`} title={`${t.kind} · ${t.products} product(s)`} onClick={() => toggle(t)}>{t.tag} <span className="muted">{t.products}</span></button>)}</div>
        )}</Async>
        <div className="row">
          <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tag kind">{KINDS.map((k) => <option key={k} value={k}>{k}</option>)}</select>
          <input placeholder="Or type a tag" value={custom} onChange={(e) => setCustom(e.target.value)} />
          <button disabled={custom.trim().length < 2} onClick={() => { toggle({ kind, tag: custom.trim().toLowerCase() }); setCustom(''); }}>Add</button>
        </div>
        {err && <div className="err">{err}</div>}
      </div>
    </Modal>
  );
}

/** Tag editor for one product (used on the product page). Derived tags are fixed; yours and AI's can change. */
export function ProductTags({ productId }: { productId: string }) {
  const st = useApi<any[]>(`/products/${productId}/tags`);
  const toast = useToast();
  const [tag, setTag] = useState('');
  const [kind, setKind] = useState('custom');
  const [suggested, setSuggested] = useState<{ kind: string; tag: string }[]>([]);
  const save = async (extra: { kind: string; tag: string }[]) => { await api(`/products/${productId}/tags`, { method: 'PUT', body: { tags: extra } }); st.reload(); };
  return (
    <Card title="Tags" actions={<ActionButton className="small" onClick={async () => { const r = await api(`/products/${productId}/tags/suggest`, { body: {} }); setSuggested(r.tags); if (!r.tags.length) toast('No new tags suggested'); }}>✦ Suggest with AI</ActionButton>}>
      <Async state={st}>{(tags) => {
        const extra = tags.filter((t) => t.source !== 'derived').map((t) => ({ kind: t.kind, tag: t.tag }));
        return (
          <div className="stack">
            <p className="small muted" style={{ margin: 0 }}>Tags decide which packs this product can go into. More tags, more packs it fits.</p>
            <div className="chips">{tags.map((t) => (
              <span key={`${t.kind}${t.tag}`} className={`chip${t.source === 'derived' ? '' : ' on'}`} title={`${t.kind}${t.source === 'derived' ? ' · from the product' : ''}`}>
                {t.tag}{t.source !== 'derived' && <button className="chip-x" aria-label={`Remove ${t.tag}`} onClick={() => save(extra.filter((x) => !(x.kind === t.kind && x.tag === t.tag)))}>×</button>}
              </span>
            ))}</div>
            <div className="row">
              <select value={kind} onChange={(e) => setKind(e.target.value)} aria-label="Tag kind">{KINDS.filter((k) => k !== 'type' && k !== 'category').map((k) => <option key={k} value={k}>{k}</option>)}</select>
              <input placeholder="e.g. teachers, halloween, cottagecore" value={tag} onChange={(e) => setTag(e.target.value)} />
              <button disabled={tag.trim().length < 2} onClick={async () => { await save([...extra, { kind, tag: tag.trim() }]); setTag(''); }}>Add tag</button>
            </div>
            {suggested.length > 0 && (
              <div><div className="small muted">Suggested — click to add</div><div className="chips">{suggested.map((s) => <button key={s.tag} className="chip" onClick={async () => { await save([...extra, s]); setSuggested((cur) => cur.filter((x) => x.tag !== s.tag)); }}>+ {s.tag} <span className="muted">{s.kind}</span></button>)}</div></div>
            )}
          </div>
        );
      }}</Async>
    </Card>
  );
}
