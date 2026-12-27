import { useEffect, useState } from 'react';
import { DownloadButton } from '../previews.tsx';
import { Link } from 'react-router';
import { api, assetUrl, errorText, useApi, usePagedApi } from '../api.ts';
import { CompactList } from '../compact.tsx';
import { ActionButton, Async, Card, Empty, Modal, Pill, useToast } from '../ui.tsx';
import { ago, label } from '../format.ts';
import type { usePublishingLock } from '../lock.tsx';
import { PinQueue } from '../pins.tsx';

/** The Posting tab of Listings & posting. The page around it (title, tabs, lock banner) is Selling.tsx. */
export function Publishing({ lock }: { lock: ReturnType<typeof usePublishingLock> }) {
  const st = usePagedApi<any[]>('/publishing', { poll: 8000 });
  const markets = useApi<any[]>('/marketplaces');
  const [recording, setRecording] = useState<any>(null);
  const [reconciling, setReconciling] = useState<any>(null);
  const toast = useToast();
  // Locking or unlocking at the top of the page changes which buttons work here.
  useEffect(() => { markets.reload(); st.reload(); }, [lock.locked]);
  return (
    <>
      <details className="how-it-works">
        <summary><b>What the buttons on each listing do</b></summary>
        <ul>
          <li><b>Export package</b> makes a ZIP with the product files and the listing text, ready for you to upload to the marketplace yourself. It doesn't download by itself: press <b>Download</b> next to it to save the ZIP to your Downloads folder. Etsy and your own web shop are export-only, because the app has no posting code for them yet.</li>
          <li><b>Publish directly</b> posts the listing for you. Only Gumroad can do this today. It is greyed out when: Publishing is locked (top of the page); the marketplace has no posting code (Etsy, your own shop); Gumroad posting is switched off in Settings → Integrations; the listing isn't approved; or it is already published. Hover the button to see which.</li>
          <li><b>I posted it myself</b> is for something you posted by hand: paste the address of the live listing, and the app marks it published (manual, not verified). It never contacts the marketplace. It checks that the address belongs to that shop, not that the page is live.</li>
        </ul>
      </details>
      <Async state={markets}>{(list) => (
        <div className="grid g3" style={{ marginBottom: 14 }}>{list.map((m) => (
          <Card key={m.id} title={m.name}>
            <div className="row" style={{ marginBottom: 6 }}>{m.verification === 'verified' && m.capabilities.publish ? <Pill value="ready" text="Direct publishing verified" /> : m.directPublishOn ? <Pill value="pending" text="Direct publishing on — not yet live-confirmed" /> : m.capabilities.publish ? <Pill value="export_prepared" text="Direct publishing available — turn on in Settings → Integrations" /> : <Pill value="export_prepared" text="Export package + manual publishing" />}{!m.enabled && <Pill value="pending" text="Disabled" />}</div>
            <p className="small muted" style={{ margin: 0 }}>{m.notes}</p>
          </Card>
        ))}</div>
      )}</Async>
      <Card>
        <Async state={st}>{(list) => list.length === 0 ? <Empty title="Nothing to publish yet">Approve products in Review to prepare export packages.</Empty> : (
          <CompactList total={st.total} shown={list.length} onMore={st.more} noun="listings">
          <table className="t">
            <thead><tr><th>Listing</th><th>Status</th><th>Approval</th><th>Live listing</th><th>Last action</th><th /></tr></thead>
            <tbody>{list.map(({ listing: l, adapter, approval, external, lastAttempt, exportAssetId }) => (
              <tr key={l.id}>
                <td><b>{l.product_title}</b><div className="small muted">{adapter.name} · <Link to={`/listings?open=${l.id}`}>{l.title.slice(0, 60)}{l.title.length > 60 ? '…' : ''}</Link></div></td>
                <td><Pill value={l.status} /></td>
                <td>{approval ? <Pill value="approved" text={`Approved ${ago(approval.decided_at)}`} /> : <span className="small muted">Needs approval</span>}</td>
                <td>{external.length ? external.map((e: any) => <div key={e.id} className="small"><a href={e.external_url} target="_blank" rel="noreferrer noopener">{e.external_url}</a><div><Pill value={e.verification} text={e.verification === 'api_verified' ? 'Verified by API' : 'Recorded manually — not verified by the app'} /></div></div>) : <span className="muted small">—</span>}</td>
                <td className="small">{lastAttempt ? <>{label(lastAttempt.operation)} · <Pill value={lastAttempt.status} /> {ago(lastAttempt.started_at)}{lastAttempt.error && <div style={{ color: 'var(--bad)' }}>{lastAttempt.error}</div>}</> : '—'}</td>
                <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
                  {l.status === 'needs_reconciliation' && <button className="small primary" onClick={() => setReconciling(l)}>Did it go up?</button>}
                  <ActionButton className="small" disabled={lock.locked || !approval || l.status === 'needs_reconciliation'} title={lock.locked ? 'Publishing is locked. Unlock it at the top of this page.' : !approval ? 'Approve this listing first' : ''} onClick={async () => { const r = await api(`/listings/${l.id}/export`, { body: {} }); toast(r.reused ? 'Export package already existed for this approval. Press Download to save it.' : 'Export package ready. Press Download to save it.'); st.reload(); }}>Export package</ActionButton>
                  {exportAssetId && <DownloadButton url={assetUrl(exportAssetId, true)} fileName={`${l.product_title.replace(/[^A-Za-z0-9._-]+/g, '-').slice(0, 80)}-${l.marketplace}-export.zip`} />}
                  {!external.length && <button className="small" disabled={!approval || l.status === 'needs_reconciliation'} onClick={() => setRecording(l)}>I posted it myself</button>}
                  <ActionButton className="small" disabled={lock.locked || !adapter.directPublishOn || !approval || ['published_verified', 'published_manual'].includes(l.status)} title={lock.locked ? 'Publishing is locked. Unlock it at the top of this page.' : !adapter.directPublishOn ? (adapter.capabilities.publish ? 'Turn on direct posting in Settings → Integrations' : 'Direct publishing is not built for this marketplace yet') : !approval ? 'Approve this listing first' : ['published_verified', 'published_manual'].includes(l.status) ? 'This listing is already published' : ''} onClick={async () => { const r = await api(`/listings/${l.id}/publish`, { body: {} }); toast(r.externalUrl ? `Posted: ${r.externalUrl}` : 'Posted'); st.reload(); }}>Publish directly</ActionButton>
                </div></td>
              </tr>
            ))}</tbody>
          </table>
          </CompactList>
        )}</Async>
      </Card>
      <div style={{ marginTop: 14 }}><PinQueue /></div>
      {recording && <RecordModal listing={recording} onClose={() => setRecording(null)} onDone={() => { setRecording(null); st.reload(); }} />}
      {reconciling && <ReconcileModal listing={reconciling} onClose={() => setReconciling(null)} onDone={() => { setReconciling(null); st.reload(); }} />}
    </>
  );
}

function RecordModal({ listing, onClose, onDone }: { listing: any; onClose: () => void; onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="Tell the app it's live" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={async () => { try { await api(`/listings/${listing.id}/record`, { body: { externalUrl: url } }); onDone(); } catch (e) { setErr(errorText(e)); } }}>Save</button></>}>
      <p className="small" style={{ marginTop: 0 }}>Once you've put the listing on {label(listing.marketplace)} yourself, paste its web address here. The app checks that the address belongs to that shop, but not that the page is live.</p>
      <label className="f">Web address of the listing<input value={url} placeholder="https://…" onChange={(e) => setUrl(e.target.value)} /></label>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}

function ReconcileModal({ listing, onClose, onDone }: { listing: any; onClose: () => void; onDone: () => void }) {
  const [url, setUrl] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const send = async (outcome: 'published' | 'not_published') => {
    try { await api(`/listings/${listing.id}/reconcile`, { body: { outcome, externalUrl: outcome === 'published' ? url : undefined } }); onDone(); } catch (e) { setErr(errorText(e)); }
  };
  return (
    <Modal title="Did this listing go up?" onClose={onClose}>
      <p className="small" style={{ marginTop: 0 }}>We sent it to the shop but didn't hear back, so we don't know if it went up. Look at {label(listing.marketplace)}, then say what you see. The app won't try again until you do, so you can't end up with two.</p>
      <label className="f">If it's live, paste its web address<input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://…" /></label>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
      <div className="modal-foot"><button onClick={onClose}>Cancel</button><button onClick={() => send('not_published')}>It isn't there</button><button className="primary" disabled={!url} onClick={() => send('published')}>It's live</button></div>
    </Modal>
  );
}
