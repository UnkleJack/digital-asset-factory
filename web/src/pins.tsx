import { useState } from 'react';
import { Link } from 'react-router';
import { api, assetUrl, errorText, useApi } from './api.ts';
import { assetPreview, DownloadButton, usePreviews } from './previews.tsx';
import { ActionButton, AssetImg, Async, Card, Empty, Modal, Tabs, useToast } from './ui.tsx';
import { ago, label } from './format.ts';

/**
 * Pin queue (owner chose "A now, B later", 2026-12-08). The Factory's marketing kit already makes three Pinterest pins
 * per product; this lists the ones that can go out (the product has a live listing address), with the full link built,
 * the board from Settings, and copy buttons. The owner posts each pin on Pinterest and ticks "Mark posted".
 * Nothing here posts to Pinterest.
 */
export function PinQueue() {
  const [show, setShow] = useState<'waiting' | 'posted' | 'all'>('waiting');
  const st = useApi<any[]>(`/pins?show=${show}`);
  const [marking, setMarking] = useState<{ product: any; pin: any; listingId: string } | null>(null);
  return (
    <Card title="Pinterest pins">
      <details className="how-it-works" style={{ marginTop: 0 }}>
        <summary><b>How the Pin queue works</b></summary>
        <ul>
          <li>Every packaged product has three pins (1000 × 1500) in its marketing kit. A product shows up here once it has a <b>live listing address</b>: press <b>Record publication</b> above after you post it, or publish it to Gumroad directly.</li>
          <li>For each pin: <b>Download image</b>, then in Pinterest press <b>Create → Pin</b>, drop the image in, and paste the title, description and link with the <b>Copy</b> buttons. The link already has the tracking ending on it, so your shop stats show which pin brought the visit.</li>
          <li>Then press <b>Mark posted</b> here. The app only remembers that you posted it. It never posts anything to Pinterest, so the Publishing lock doesn't apply.</li>
          <li>Board names come from <Link to="/settings?tab=selling#part-pinterest">Settings → Selling → Pinterest boards</Link>. Pinterest treats the same picture with the same link posted twice as repetitive, so post each pin once.</li>
        </ul>
      </details>
      <Tabs tabs={[{ id: 'waiting', label: 'Waiting' }, { id: 'posted', label: 'Posted' }, { id: 'all', label: 'All' }]} value={show} onChange={(t) => setShow(t as typeof show)} />
      <Async state={st}>{(list) => list.length === 0 ? (
        <Empty title={show === 'posted' ? 'No pins marked posted yet' : 'No pins waiting'}>{show === 'posted' ? 'Pins you mark as posted show up here.' : 'Pins show up once a packaged product has a live listing address. Record the publication above first.'}</Empty>
      ) : (
        <div className="stack">{list.map((p) => <ProductPins key={p.versionId} product={p} show={show} onMark={(pin, listingId) => setMarking({ product: p, pin, listingId })} onChanged={st.reload} />)}</div>
      )}</Async>
      {marking && <MarkPostedModal {...marking} onClose={() => setMarking(null)} onDone={() => { setMarking(null); st.reload(); }} />}
    </Card>
  );
}

function CopyButton({ text, what }: { text: string; what: string }) {
  const toast = useToast();
  return <button type="button" className="small" disabled={!text} onClick={async () => { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast(`Could not copy the ${what.toLowerCase()}. Select it and copy it by hand.`); } }}>Copy</button>;
}

function ProductPins({ product: p, show, onMark, onChanged }: { product: any; show: string; onMark: (pin: any, listingId: string) => void; onChanged: () => void }) {
  const { openPreview } = usePreviews();
  const [listingId, setListingId] = useState<string>(p.pins[0]?.links[0]?.listingId ?? '');
  const pins = p.pins.filter((pin: any) => show === 'all' || (show === 'posted' ? pin.posted : !pin.posted));
  const file = (n: number) => `${p.productTitle.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 60)}-pin-${n}.png`;
  return (
    <div className="pin-product">
      <div className="spread" style={{ alignItems: 'flex-start', gap: 12, flexWrap: 'wrap' }}>
        <div>
          <b><Link to={`/products/${p.productId}`}>{p.productTitle}</Link></b>
          <div className="small muted">v{p.versionNo} · {p.category || 'No category'} · published {ago(p.publishedAt)}</div>
        </div>
        <div className="row small" style={{ flexWrap: 'wrap' }}>
          <span>Board: {p.board ? <b>{p.board}</b> : <span className="muted">not set (<Link to="/settings?tab=selling#part-pinterest">set it</Link>)</span>}</span>
          {p.board && <CopyButton text={p.board} what="Board name" />}
          {p.pins[0]?.links.length > 1 && <label className="row">Link to<select value={listingId} onChange={(e) => setListingId(e.target.value)}>{p.pins[0].links.map((l: any) => <option key={l.listingId} value={l.listingId}>{label(l.marketplace)}</option>)}</select></label>}
        </div>
      </div>
      {p.keywords.length > 0 && <div className="small muted" style={{ marginTop: 4 }}>Search words to work into the text: {p.keywords.join(', ')}</div>}
      <div className="pin-grid">{pins.map((pin: any) => {
        const link = pin.posted ? pin.posted.link : (pin.links.find((l: any) => l.listingId === listingId) ?? pin.links[0])?.url ?? '';
        return (
          <div key={pin.pinNo} className="pin-card">
            <button type="button" className="thumb thumb-btn" title="Open in a preview tab" onClick={() => openPreview(assetPreview({ id: pin.assetId, name: file(pin.pinNo), mime: 'image/png' }, `Pin ${pin.pinNo}: ${p.productTitle}`))}><AssetImg id={pin.assetId} thumb={240} alt={`Pin ${pin.pinNo}`} /></button>
            <div className="pin-fields small">
              <div className="spread"><b>Pin {pin.pinNo}</b><DownloadButton url={assetUrl(pin.assetId, true)} fileName={file(pin.pinNo)}>Download image</DownloadButton></div>
              <div className="pin-field"><span className="muted">Title</span><span>{pin.title}</span><CopyButton text={pin.title} what="Title" /></div>
              <div className="pin-field"><span className="muted">Description</span><span>{pin.description}</span><CopyButton text={pin.description} what="Description" /></div>
              <div className="pin-field"><span className="muted">Link</span><span className="pin-link">{link}</span><CopyButton text={link} what="Link" /></div>
              {pin.posted ? (
                <div className="spread">
                  <span className="muted">Posted {ago(pin.posted.postedAt)}{pin.posted.board ? ` to ${pin.posted.board}` : ''}{pin.posted.pinUrl && <> · <a href={pin.posted.pinUrl} target="_blank" rel="noreferrer noopener">view pin</a></>}</span>
                  <ActionButton className="small" confirm="Undo Mark posted? This only changes the app's record, not Pinterest." onClick={async () => { await api(`/versions/${p.versionId}/pins/${pin.pinNo}/posted`, { method: 'DELETE' }); onChanged(); }}>Undo</ActionButton>
                </div>
              ) : <div className="right"><button className="small primary" onClick={() => onMark({ ...pin, board: p.board }, listingId || pin.links[0]?.listingId)}>Mark posted</button></div>}
            </div>
          </div>
        );
      })}</div>
    </div>
  );
}

function MarkPostedModal({ product, pin, listingId, onClose, onDone }: { product: any; pin: any; listingId: string; onClose: () => void; onDone: () => void }) {
  const [board, setBoard] = useState<string>(pin.board ?? '');
  const [pinUrl, setPinUrl] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const link = pin.links.find((l: any) => l.listingId === listingId) ?? pin.links[0];
  return (
    <Modal title={`Mark pin ${pin.pinNo} as posted`} onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={async () => { try { await api(`/versions/${product.versionId}/pins/${pin.pinNo}/posted`, { body: { listingId: link.listingId, board, pinUrl: pinUrl || undefined } }); onDone(); } catch (e) { setErr(errorText(e)); } }}>Mark posted</button></>}>
      <p className="small" style={{ marginTop: 0 }}>This only records that you posted <b>{product.productTitle}</b> pin {pin.pinNo} on Pinterest, linking to {label(link.marketplace)}. The app doesn't contact Pinterest.</p>
      <label className="f">Board you posted it to<input value={board} onChange={(e) => setBoard(e.target.value)} placeholder="Board name" /></label>
      <label className="f">Pin address on Pinterest (optional)<input value={pinUrl} onChange={(e) => setPinUrl(e.target.value)} placeholder="https://www.pinterest.com/pin/…" /></label>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}
