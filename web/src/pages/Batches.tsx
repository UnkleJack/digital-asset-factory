import { useState } from 'react';
import { assetPreview, FileLink } from '../previews.tsx';
import { Link, useParams, useSearchParams } from 'react-router';
import { api, assetUrl, useApi, usePagedApi } from '../api.ts';
import { CompactList, CompactRow, PreviewButton, PreviewPane, ShowDone, usePreview, useReveal } from '../compact.tsx';
import { ActionButton, Async, Card, CheckList, Empty, Modal, PageHead, Pill, useAdvice, useToast } from '../ui.tsx';
import { BoxDrawer, SavedBoxes, type DraftBox } from '../reviewBoxes.tsx';
import { OldNotes } from '../oldNotes.tsx';
import { ReasonPicks } from '../reasons.tsx';
import { ago, bytes, fmtDate, generatorLabel, label, money, pct, usd } from '../format.ts';
import { ProfitLine } from '../profit.tsx';
import { StartOverWindow } from '../startOver.tsx';

export function Batches() {
  const [status, setStatus] = useState('');
  const [done, setDone] = useState(false);
  const st = usePagedApi<any[]>(`/batches${status ? `?status=${status}` : done ? '' : '?open=1'}`, { poll: 8000 });
  return (
    <div className="page">
      <PageHead title="Batch approval" sub="Approve or reject finished products. Nothing leaves the app without an approval here." />
      <div className="row" style={{ marginBottom: 12 }}><select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status"><option value="">All batches</option><option value="ready_for_review">Ready for review</option><option value="collecting">Still producing</option><option value="closed">Closed</option></select>{!status && <ShowDone value={done} onChange={setDone} text="Show closed batches" />}</div>
      <OldNotes />
      <WarningsToAccept />
      <OnHold />
      <SetAsideList />
      <Card>
        <Async state={st}>{(list) => list.length === 0 ? <Empty title={status || done ? 'No batches yet' : 'Nothing waiting for review'}>{status || done ? 'Production plans create a batch per run; manually created products get their own batch.' : 'Closed batches are hidden. Tick “Show closed batches” to see them.'}</Empty> : (
          <CompactList total={st.total} shown={list.length} onMore={st.more} noun="batches">
          <table className="t">
            <thead><tr><th>Batch</th><th>Status</th><th>Items</th><th>Awaiting decision</th><th>Created</th></tr></thead>
            <tbody>{list.map((b) => <tr key={b.id}><td><Link to={`/batches/${b.id}`}><b>{b.name}</b></Link><div className="small muted">{b.origin === 'scheduler' ? 'From a production plan' : 'Manual'}</div></td><td><Pill value={b.status} /></td><td>{b.items}</td><td>{b.awaiting}{b.held > 0 && <span className="small muted"> · {b.held} on hold</span>}{b.aside > 0 && <span className="small muted"> · {b.aside} set aside</span>}</td><td className="small">{ago(b.created_at)}</td></tr>)}</tbody>
          </table>
          </CompactList>
        )}</Async>
      </Card>
    </div>
  );
}

/** Items approved before the warning gate whose yellow flags were never accepted. They can't be packed or published yet. */
function WarningsToAccept() {
  const st = useApi<any[]>('/warnings-to-accept', { poll: 15000 });
  const list = st.data ?? [];
  if (!list.length) return null;
  return (
    <Card title={`${list.length} approved item${list.length === 1 ? '' : 's'} with warnings you haven't accepted`}>
      <p className="small muted" style={{ marginTop: 0 }}>These were approved before the warning gate. They stay approved, but they can't be packed or published until you review the warnings and tick "I accept these warnings" (or fix them).</p>
      <CompactList total={list.length} shown={list.length} noun="items" height={240}>
        {list.map((r) => (
          <CompactRow key={r.versionId} main={<><Link to={`/products/${r.productId}`}><b>{r.title}</b></Link> <span className="muted small">v{r.versionNo}</span></>} sub={`${r.warnings || 'Some'} warning${r.warnings === 1 ? '' : 's'}`}
            actions={r.batchId ? <Link className="btn small primary" to={`/batches/${r.batchId}?item=${r.itemId}`}>Review</Link> : <span className="small muted">Not in a batch</span>} />
        ))}
      </CompactList>
    </Card>
  );
}

/** Items parked with "Hold for research". Not decided, not rejected: they wait here until you release or decide them. */
function OnHold() {
  const st = useApi<any[]>('/holds', { poll: 15000 });
  const toast = useToast();
  const list = st.data ?? [];
  if (!list.length) return null;
  const release = async (itemId: string) => { await api(`/batch-items/${itemId}/hold`, { method: 'DELETE' }); toast('Taken off hold'); st.reload(); };
  return (
    <Card title={`${list.length} item${list.length === 1 ? '' : 's'} on hold for research`}>
      <p className="small muted" style={{ marginTop: 0 }}>Held items are not approved and not rejected, and nothing about them changes. Approving, rejecting or sending one back also ends the hold.</p>
      <CompactList total={list.length} shown={list.length} noun="items" height={240}>
        {list.map((r) => (
          <CompactRow key={r.item_id} main={<><Link to={`/products/${r.product_id}`}><b>{r.title}</b></Link> <span className="muted small">{r.batch_name}</span></>} sub={<>Waiting to find out: {r.note} <span className="muted">· held {ago(r.held_at)}</span></>}
            actions={<><Link className="btn small" to={`/batches/${r.batch_id}?item=${r.item_id}`}>Open</Link> <ActionButton className="small" onClick={() => release(r.item_id)}>Release</ActionButton></>} />
        ))}
      </CompactList>
    </Card>
  );
}

/**
 * The manual override (owner, 2026-12-12): items taken off the list by hand with "Set aside". Folded away by default,
 * because the point is to stop seeing them. Not decided, not rejected, nothing deleted: Put back returns them.
 */
function SetAsideList() {
  const st = useApi<any[]>('/set-aside', { poll: 15000 });
  const [open, setOpen] = useState(false);
  const toast = useToast();
  const list = st.data ?? [];
  if (!list.length) return null;
  const back = async (versionId: string) => { await api(`/versions/${versionId}/set-aside`, { method: 'DELETE' }); toast('Put back'); st.reload(); };
  return (
    <Card title={`${list.length} item${list.length === 1 ? '' : 's'} set aside`} actions={<button className="small" aria-expanded={open} onClick={() => setOpen(!open)}>{open ? 'Hide' : 'Show'}</button>}>
      <p className="small muted" style={{ marginTop: 0, marginBottom: open ? undefined : 0 }}>Taken off Batch approval and Rework by hand. They aren't approved or rejected, the AI learns nothing from them, and nothing was deleted. Put one back to see it in its list again.</p>
      {open && (
        <CompactList total={list.length} shown={list.length} noun="items" height={280}>
          {list.map((r) => (
            <CompactRow key={r.version_id} main={<><Link to={`/products/${r.product_id}`}><b>{r.title}</b></Link> <span className="muted small">v{r.version_no}{r.current ? '' : ' (older version)'}{r.batch_name ? ` · ${r.batch_name}` : ''}</span></>}
              sub={<>{label(r.product_type)} · {label(r.status)} · set aside {ago(r.set_at)}{r.note ? <> · “{r.note}”</> : null}</>}
              actions={<>{r.item_id && <Link className="btn small" to={`/batches/${r.batch_id}?item=${r.item_id}`}>Open</Link>} <ActionButton className="small" onClick={() => back(r.version_id)}>Put back</ActionButton></>} />
          ))}
        </CompactList>
      )}
    </Card>
  );
}

export function BatchReview() {
  const { id } = useParams();
  const st = useApi<any>(`/batches/${id}`, { poll: 5000 });
  return (
    <div className="page">
      <Async state={st}>{(d) => (
        <>
          <PageHead title={d.batch.name} sub={<><Pill value={d.batch.status} /> · {d.items.length} item(s) · created {fmtDate(d.batch.created_at)}</>} actions={<Link className="btn" to="/batches">All batches</Link>} />
          {d.batch.status === 'collecting' && <div className="banner info"><span className="spinner" /> Some items are still being produced. Finished items can be reviewed now.</div>}
          {d.items.length === 0 ? <Empty title="This batch is empty" /> : <BatchItems items={d.items} reload={st.reload} />}
        </>
      )}</Async>
    </div>
  );
}

/** Every item as one slim line. Opening a line shows today's full review card; only one is open at a time. */
function BatchItems({ items, reload }: { items: any[]; reload: () => void }) {
  const [params] = useSearchParams();
  // A link to one item (from the pack window, a warning list or a hold) shows it even past the first 50.
  const linked = items.findIndex((it: any) => it.item.id === params.get('item'));
  const { shown, total, more } = useReveal(items, 50, linked + 1);
  const { open, toggle } = usePreview(params.get('item'));
  return (
    <CompactList total={total} shown={shown.length} onMore={more} noun="items" height={open ? 'none' : 640}>
      {shown.map((it: any) => {
        const decided = it.decisions.find((x: any) => !x.invalidated_at);
        const isOpen = open === it.item.id;
        return (
          <CompactRow key={it.item.id} className={isOpen ? 'on' : ''}
            main={<><Link to={`/products/${it.product.id}`}><b>{it.product.title}</b></Link> <span className="muted small">v{it.version.version_no}</span></>}
            sub={<>{label(it.product.product_type)}{it.product.category ? ` · ${it.product.category}` : ''}{decided ? ` · ${decided.started_over ? 'Started over' : label(decided.decision)} ${ago(decided.decided_at)}` : ''}{it.setAside ? ` · Set aside ${ago(it.setAside.setAt)}` : ''}</>}
            actions={<><Pill value={it.version.status} /><Pill value={it.qa.status} text={`QA ${label(it.qa.status)}`} /><button className={`small${isOpen ? '' : ' primary'}`} aria-expanded={isOpen} onClick={() => toggle(it.item.id)}>{isOpen ? 'Close' : 'Review'}</button></>}>
            {isOpen && <div style={{ marginTop: 8 }}><ItemCard it={it} reload={reload} /></div>}
          </CompactRow>
        );
      })}
    </CompactList>
  );
}

/** Page previews and the main listing image, loaded only when asked for. */
function ItemPreviews({ it }: { it: any }) {
  const [open, setOpen] = useState(false);
  // A bundle shows pages from every product in it; anything else shows its first four.
  const pages = it.product.product_type === 'bundle' ? it.previews : it.previews.slice(0, 4);
  const count = pages.length + (it.listingImages[0] ? 1 : 0);
  return (
    <div>
      <PreviewButton open={open} disabled={!count} onClick={() => setOpen(!open)} label={`Show previews (${count})`} />
      {open && <PreviewPane assets={[...pages.map((p: any) => p.id), it.listingImages[0]]} alt={it.product.title} />}
    </div>
  );
}

/** Yellow flags: each warning with an optional AI explanation, then the "I accept these warnings" tick. */
function WarningReview({ it, accept, setAccept, note, setNote }: { it: any; accept: boolean; setAccept: (v: boolean) => void; note: string; setNote: (v: string) => void }) {
  const done = it.version.status === 'approved' && it.warningsCleared;
  const last = it.acceptedWarnings?.[0];
  return (
    <div className="warn-review">
      <h3 style={{ margin: 0 }}>{it.qa.warnings.length || 'Some'} warning{it.qa.warnings.length === 1 ? '' : 's'} to review</h3>
      {it.version.status === 'approved' && !it.warningsCleared && <p className="small" style={{ margin: '4px 0 0', color: 'var(--warn)' }}>Approved before the warning gate, so it's held back from packing and publishing until you accept these (press Approve again after ticking).</p>}
      <p className="small muted" style={{ margin: '4px 0 8px' }}>Yellow flags have to be looked at before this can be approved or packed. Fix them (Edit, Return for revision, Regenerate), or accept them as they are.</p>
      <div className="stack" style={{ gap: 6 }}>
        {it.qa.warnings.map((w: any) => <WarningRow key={w.check_code} versionId={it.version.id} w={w} />)}
        {!it.qa.warnings.length && <p className="small muted" style={{ margin: 0 }}>QA marked this version "passed with warnings" but the details aren't in the newest run. Check the QA page for this product.</p>}
      </div>
      {last && <p className="small" style={{ margin: '8px 0 0' }}>You accepted {last.warnings?.length ?? 0} warning(s) {ago(last.at)}{last.notes ? ` — “${last.notes}”` : ''}.</p>}
      {!done && <>
        <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={accept} onChange={(e) => setAccept(e.target.checked)} /><b>I accept these warnings</b></label>
        {accept && <input type="text" value={note} onChange={(e) => setNote(e.target.value)} placeholder="Note (optional): why it's fine, or what you'll do about it" maxLength={2000} style={{ marginTop: 6, width: '100%' }} />}
      </>}
    </div>
  );
}

function WarningRow({ versionId, w }: { versionId: string; w: any }) {
  const [help, setHelp] = useState<null | { meaning: string; fix: string; acceptIf: string }>(null);
  return (
    <div className="warn-row">
      <div className="spread" style={{ alignItems: 'flex-start', gap: 8 }}>
        <CheckList results={[w]} />
        {!help && <ActionButton className="small" onClick={async () => setHelp(await api(`/versions/${versionId}/warning-help`, { body: { check: w.check_code } }))}>Help me with this</ActionButton>}
      </div>
      {help && (
        <div className="kv small" style={{ marginTop: 6 }}>
          <span>What it means</span><span>{help.meaning}</span>
          <span>How to fix it</span><span>{help.fix}</span>
          <span>OK to accept if</span><span>{help.acceptIf}</span>
          <span /><span className="muted">AI suggestion only. Nothing was changed.</span>
        </div>
      )}
    </div>
  );
}

function ItemCard({ it, reload }: { it: any; reload: () => void }) {
  const toast = useToast();
  const advise = useAdvice();
  const [markets, setMarkets] = useState<string[]>(it.listings.filter((l: any) => !l.validation.issues.length).map((l: any) => l.marketplace));
  const [modal, setModal] = useState<null | 'revise' | 'reject' | 'regen' | 'hold'>(null);
  const [notes, setNotes] = useState('');
  const [boxes, setBoxes] = useState<DraftBox[]>([]);
  // True while the AI reads the note (and any boxes) after Reject / Send back / Regenerate, so the wait says why.
  const [checking, setChecking] = useState(false);
  const v = it.version;
  const decided = it.decisions.find((x: any) => !x.invalidated_at);
  const busy = v.status === 'in_progress';
  const canApprove = it.current && ['ready', 'approved'].includes(v.status) && ['passed', 'passed_with_warnings'].includes(it.qa.status);
  const qaBlocked = ['failed'].includes(it.qa.status);
  const hasWarnings = it.qa.warnings.length > 0 || it.qa.status === 'passed_with_warnings';
  const [accept, setAccept] = useState(false);
  const [warningNote, setWarningNote] = useState('');
  const warnBlocked = hasWarnings && !accept;
  const decide = async (decision: string, extra: Record<string, unknown> = {}) => {
    const noted = decision !== 'approved' && typeof extra.notes === 'string' && extra.notes.trim() !== '';
    await advise(async (anyway) => {
      if (noted && !anyway) setChecking(true);
      try {
        return await api(`/batch-items/${it.item.id}/decision`, { body: { decision, ...extra, anyway } });
      } finally {
        setChecking(false);
      }
    }, decision === 'rejected' ? 'Reject anyway' : decision === 'revision_requested' ? 'Send back anyway' : 'Regenerate anyway');
    toast(decision === 'approved' ? 'Approved' : decision === 'rejected' ? 'Rejected' : 'New version is being produced');
    setModal(null);
    setNotes('');
    setBoxes([]);
    reload();
  };
  const hold = async () => {
    await api(`/batch-items/${it.item.id}/hold`, { body: { note: notes } });
    toast('Put on hold');
    setModal(null);
    setNotes('');
    reload();
  };
  const release = async () => { await api(`/batch-items/${it.item.id}/hold`, { method: 'DELETE' }); toast('Taken off hold'); reload(); };
  // The manual override: off the list now, no reason, no AI check, not a rejection. Put back undoes it.
  const setAside = async () => { await api(`/versions/${v.id}/set-aside`, { body: {} }); toast('Set aside. It is in the "set aside" list on Batch approval if you want it back.'); reload(); };
  // "Start over" (owner, 2026-12-14): rejects with no reason and no AI check, then opens the Start over window (why it
  // kept failing, design and paper, Start fresh). Whatever is in the reason box is kept as a note for you only.
  const [startingOver, setStartingOver] = useState<string | null>(null);
  const startOver = async () => {
    const r = await api<{ versionId: string }>(`/batch-items/${it.item.id}/start-over`, { body: { note: notes } });
    setModal(null);
    setNotes('');
    setBoxes([]);
    setStartingOver(r.versionId);
    reload();
  };
  const putBack = async () => { await api(`/versions/${v.id}/set-aside`, { method: 'DELETE' }); toast('Put back'); reload(); };
  return (
    <Card title={<><Link to={`/products/${it.product.id}`}>{it.product.title}</Link> <span className="muted small">v{v.version_no}</span></>} actions={<><Pill value={v.status} /><Pill value={it.qa.status} text={`QA ${label(it.qa.status)}`} /></>}>
      {!it.current && <div className="banner info">A newer version exists — review that one instead.</div>}
      {it.setAside && <div className="banner info"><div className="spread"><span><b>Set aside</b> {ago(it.setAside.setAt)}. It's off Batch approval and Rework. Nothing was decided or deleted.</span><ActionButton className="small" onClick={putBack}>Put back</ActionButton></div></div>}
      {it.hold && <div className="banner info"><div className="spread"><span><b>On hold for research</b> {ago(it.hold.heldAt)}. Waiting to find out: {it.hold.note}</span><ActionButton className="small" onClick={release}>Release</ActionButton></div></div>}
      <div className="item-card">
        <div className="stack">
          <ItemPreviews it={it} />
          {busy && <div className="small muted"><span className="spinner" /> {label(v.stage)}…</div>}
        </div>
        <div className="stack">
          <div className="kv">
            <span>Category</span><span>{it.product.category ?? '—'} · {label(it.product.product_type)}</span>
            <span>Audience / theme</span><span>{it.product.audience ?? 'General'} / {it.product.theme ?? 'none'}</span>
            <span>Content by</span><span>{it.provenance ? generatorLabel(it.provenance.generator, it.provenance.model) : '—'}</span>
            <span>Opportunity score</span><span>{it.score ? <>{it.score.score ?? '—'} <Pill value={it.score.outcome} /> <span className="small muted">evidence confidence {pct(it.score.confidence)}</span></> : <span className="muted">No linked opportunity</span>}</span>
            <span>Estimated AI cost</span><span>{it.cost.runs ? `${usd(it.cost.estimatedUsd ?? 0)} over ${it.cost.runs} call(s)${it.cost.unknownCostRuns ? `, ${it.cost.unknownCostRuns} with unknown price` : ''}` : 'None (no AI calls)'}</span>
            <span>Files</span><span>{it.files.map((f: any) => <span key={f.id} className="small" style={{ marginRight: 10 }}><FileLink item={assetPreview({ id: f.id, name: f.name, mime: f.mime })}>{f.name}</FileLink> <span className="muted">{f.pages ? `${f.pages}p · ` : ''}{bytes(f.bytes)}</span></span>)}</span>
            {it.bundleMembers.length > 0 && <><span>Bundle contents</span><span>{it.bundleMembers.map((m: any) => m.title).join(', ')}</span></>}
            <span>History</span><span className="small">{it.history.map((h: any) => `v${h.version_no} ${label(h.origin)} (${label(h.status)})`).join(' → ')}</span>
          </div>

          {it.qa.failures.length > 0 && (
            <details open><summary>{it.qa.failures.length} QA failure(s)</summary><div style={{ marginTop: 8 }}><CheckList results={it.qa.failures} /></div></details>
          )}
          {hasWarnings && <WarningReview it={it} accept={accept} setAccept={setAccept} note={warningNote} setNote={setWarningNote} />}

          <div>
            <h3>Listings — choose where to approve</h3>
            {it.listings.length === 0 && <p className="muted small">No listings prepared yet.</p>}
            {it.listings.map((l: any) => (
              <div key={l.id} className="card" style={{ padding: 10, marginBottom: 8 }}>
                <div className="spread">
                  <label className="check"><input type="checkbox" disabled={!!l.validation.issues.length} checked={markets.includes(l.marketplace)} onChange={() => setMarkets(markets.includes(l.marketplace) ? markets.filter((m) => m !== l.marketplace) : [...markets, l.marketplace])} /><b>{label(l.marketplace)}</b></label>
                  <span className="row">{l.approval ? <Pill value="approved" text="Approved for this version" /> : <Pill value="pending" text="Not approved" />}<Link className="small" to={`/listings?open=${l.id}`}>Edit</Link></span>
                </div>
                <div className="small" style={{ marginTop: 6 }}><b>{l.title}</b> · {money(l.price_cents, l.currency)}</div>
                <div className="small muted">{l.tags.join(', ')}</div>
                <ProfitLine profit={l.profit} />
                <details><summary className="small">Description</summary><pre style={{ marginTop: 6 }}>{l.description}</pre></details>
                {l.validation.issues.length > 0 && <div className="err small" style={{ marginTop: 6 }}>{l.validation.issues.map((i: any) => `${i.field}: ${i.message}`).join('; ')}</div>}
              </div>
            ))}
          </div>

          {decided && <div className="small">Decision: <Pill value={decided.decision} />{decided.started_over ? ' Started over (a fresh version was made; the AI learns nothing from this)' : ''} by {decided.decided_by} {ago(decided.decided_at)}{decided.notes ? ` — “${decided.notes}”` : ''}<SavedBoxes boxes={decided.boxes} /></div>}
          {it.decisions.some((x: any) => x.invalidated_at) && <div className="small muted">Earlier approvals were withdrawn: {it.decisions.filter((x: any) => x.invalidated_at).map((x: any) => x.invalidated_reason).join('; ')}</div>}

          <div className="row">
            <ActionButton className="primary" disabled={!canApprove || !markets.length || qaBlocked || warnBlocked} title={qaBlocked ? 'QA failed — this version cannot be approved' : warnBlocked ? 'Review the warnings and tick "I accept these warnings" first' : !markets.length ? 'Choose at least one marketplace' : ''} onClick={() => decide('approved', { marketplaces: markets, ...(hasWarnings && { acceptWarnings: accept, warningNote }) })}>Approve {markets.length ? `for ${markets.map(label).join(' & ')}` : ''}</ActionButton>
            <button disabled={!it.current || busy} onClick={() => setModal('revise')}>Return for revision</button>
            <button disabled={!it.current || busy} onClick={() => setModal('regen')}>Regenerate</button>
            <button disabled={!it.current || v.status !== 'ready'} title={v.status !== 'ready' ? 'Only a finished version waiting for review can be held' : 'Park it with a note until you have found something out. Not a decision.'} onClick={() => { setNotes(it.hold?.note ?? ''); setModal('hold'); }}>{it.hold ? 'Change hold note' : 'Hold for research'}</button>
            <button className="danger" disabled={!it.current || busy || v.status === 'rejected'} onClick={() => setModal('reject')}>Reject</button>
            <Link className="btn" to={`/products/${it.product.id}`}>Edit…</Link>
            {!it.setAside && <ActionButton onClick={setAside} title="Take it off this list by hand. No reason needed and nothing is checked. It isn't a rejection, the AI learns nothing from it, and you can put it back any time.">Set aside</ActionButton>}
          </div>
          {qaBlocked && <p className="small" style={{ color: 'var(--bad)', margin: 0 }}>This version failed a hard QA check, so it cannot be approved. Edit or regenerate it.</p>}
          {!qaBlocked && warnBlocked && canApprove && <p className="small" style={{ color: 'var(--warn)', margin: 0 }}>Approve unlocks once you tick "I accept these warnings" above.</p>}
        </div>
      </div>
      {modal === 'hold' && (
        <Modal title="Hold for research" onClose={() => setModal(null)} footer={<><button onClick={() => setModal(null)}>Cancel</button><ActionButton className="primary" disabled={notes.trim().length < 3} title={notes.trim().length < 3 ? 'Write what you are waiting to find out' : ''} onClick={hold}>Put on hold</ActionButton></>}>
          <p className="small muted" style={{ marginTop: 0 }}>This is not a decision. It isn't approved or rejected, nothing about the product changes, and the Factory learns nothing from it. It just sits in the "on hold" list on Batch approval until you release it or decide it.</p>
          <textarea rows={3} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={1000} placeholder='What are you waiting to find out? e.g. "check what the top 5 sellers charge for this"' />
        </Modal>
      )}
      {modal && modal !== 'hold' && (
        <Modal title={modal === 'revise' ? 'Return for revision' : modal === 'regen' ? 'Regenerate' : 'Reject'} onClose={() => setModal(null)} footer={<><button onClick={() => setModal(null)}>Cancel</button>{modal === 'reject' && !it.setAside && <ActionButton onClick={async () => { await setAside(); setModal(null); setNotes(''); setBoxes([]); }} title="Don't want to decide this one? Take it off the list instead. No reason needed, and it isn't a rejection.">Set aside instead</ActionButton>}{modal === 'reject' && it.current && !busy && <ActionButton onClick={startOver} title="Keeps failing? Reject this version, see why it kept failing, and start fresh with new settings if you like. No reason needed and nothing is checked. It counts as a rejection, but the AI learns nothing from it.">Start over</ActionButton>}<ActionButton className={modal === 'reject' ? 'danger' : 'primary'} disabled={modal !== 'regen' && notes.trim().length < 3} title={modal !== 'regen' && notes.trim().length < 3 ? 'Write a reason first' : ''} onClick={() => decide(modal === 'revise' ? 'revision_requested' : modal === 'regen' ? 'regenerate_requested' : 'rejected', { notes, ...(boxes.length && { boxes: boxes.map(({ previewId, x, y, w, h }) => ({ previewId, x, y, w, h })) }) })}>{modal === 'revise' ? 'Send back with notes' : modal === 'regen' ? 'Regenerate' : 'Reject version'}</ActionButton></>}>
          <p className="small muted" style={{ marginTop: 0 }}>{modal === 'revise' ? 'Your notes are given to the generator for the next version.' : modal === 'regen' ? 'A fresh version is produced with a new random seed.' : 'The version is marked rejected and can never be published.'}</p>
          {checking && <p className="small" role="status"><span className="spinner" /> The AI is reading your note. This usually takes 15 to 30 seconds. If it's too slow or can't be reached, your note goes through without a tip.</p>}
          <BoxDrawer previews={it.previews} boxes={boxes} setBoxes={setBoxes} />
          {modal === 'reject' && it.current && !busy && <p className="small" style={{ marginTop: 0 }}><b>Keeps failing?</b> Press <b>Start over</b> instead. It rejects this version with no reason needed, then shows you why every version so far failed, so you can change the design or paper and start fresh. Anything you wrote below is kept as a note for you only. It counts as a rejection, but the AI doesn't learn from it.</p>}
          {modal !== 'regen' && <ReasonPicks notes={notes} setNotes={setNotes} />}
          <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} placeholder={modal === 'revise' ? 'What should change? Say which part and what, e.g. "make the title on the cover bigger"' : modal === 'reject' ? 'Why are you rejecting it? Say which part and what is wrong, e.g. "the title on the cover is too small to read"' : 'Notes (optional)'} />
          <p className="small muted" style={{ marginBottom: 0 }}>{modal === 'regen' ? 'Anything you write here guides the next version.' : 'Pick a common reason to start, then finish it in your own words.'} The AI learns most from which part is wrong and what is wrong with it, e.g. “the title on the cover is too small”. If your note is vague you get a tip first, and you can always send it anyway.</p>
        </Modal>
      )}
      {startingOver && <StartOverWindow versionId={startingOver} onClose={() => setStartingOver(null)} onDone={() => { setStartingOver(null); reload(); }} />}
    </Card>
  );
}
