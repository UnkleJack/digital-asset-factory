import { useEffect, useState } from 'react';
import { LicenseButton } from '../license.tsx';
import { ContentEditor } from '../contentEditor.tsx';
import { SpriteStudio } from '../spriteStudio.tsx';
import { AuthorshipTab } from '../records.tsx';
import { assetPreview, DownloadButton, FileLink, usePreviews } from '../previews.tsx';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { api, assetUrl, errorText, useApi } from '../api.ts';
import { ActionButton, AssetImg, Async, Card, CheckList, Empty, Modal, PageHead, Pill, Tabs, useAdvice, useToast } from '../ui.tsx';
import { ago, bytes, fmtDate, generatorLabel, label, money, usd } from '../format.ts';
import { ParamsEditor } from './Library.tsx';
import { PackBuilder } from './PackBuilder.tsx';
import { resumeDraftFor, usePackResume } from '../packDraft.tsx';
import { ProductTags } from './Packing.tsx';
import { CompactList, PreviewButton } from '../compact.tsx';
import { ProfitLine } from '../profit.tsx';
import { SavedBoxes } from '../reviewBoxes.tsx';
import { regenerateLabel, regenerateReworkItem } from '../regenerate.ts';
import { useRemakeSettings } from '../remakeSettings.tsx';
import { KickbackBox } from '../fixCard.tsx';
import { explain, fieldProblem } from '../kickback.ts';

export function ProductDetail() {
  const { id } = useParams();
  const prod = useApi<any>(`/products/${id}`, { poll: 5000 });
  const [versionId, setVersionId] = useState<string | null>(null);
  const vid = versionId ?? prod.data?.product.current_version_id ?? null;
  const ver = useApi<any>(vid ? `/versions/${vid}` : null, { poll: 4000 });
  const [tab, setTab] = useState('overview');
  const [sp, setSp] = useSearchParams();
  const asked = sp.get('open');
  // A link from the Fix page (?open=…) opens that window; otherwise an unfinished pack resumes its window.
  const [modal, setModal] = useState<null | 'content' | 'design' | 'variation' | 'bundle' | 'regen'>(() => (asked === 'content' || asked === 'design' || asked === 'variation' ? asked : resumeDraftFor(window.location.pathname) ? 'bundle' : null));
  usePackResume(() => setModal('bundle'));
  const nav = useNavigate();
  useEffect(() => setVersionId(null), [id]);
  // Opened from the Fix page with ?open=…: the window is open; drop the word from the address.
  useEffect(() => { if (asked) { const n = new URLSearchParams(sp); n.delete('open'); setSp(n, { replace: true }); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="page">
      <Async state={prod}>{(p) => { const needsFix = p.product.status === 'active' && p.rework?.some((i: any) => i.current); return (
        <>
          <PageHead title={p.product.title} doing="Look over one product: its pages, words, checks, listings and files." next="Changing the words, design or paper makes a new version, which is checked and waits for you in Review." sub={<>{label(p.product.product_type)} · {p.product.category ?? 'Uncategorized'}{p.product.audience ? ` · ${p.product.audience}` : ''}{p.product.theme ? ` · ${p.product.theme}` : ''} · <Pill value={p.product.status} /></>}
            actions={<>
              {/* Every active product can be remade with a note (owner, 2026-12-08), on the Fix page or not. */}
              {p.product.status === 'active' && <button className={needsFix ? '' : 'primary'} onClick={() => setModal('regen')} title="Makes a new version with your note to the AI. It's checked, then waits for you in Review.">Remake with a note</button>}
              <button onClick={() => setModal('content')} disabled={!ver.data?.version.content}>Edit the words</button>
              <button onClick={() => setModal('design')}>Change design or paper</button>
              <button onClick={() => setModal('variation')}>Make variation</button>
              {p.product.product_type !== 'bundle' && <button onClick={() => setModal('bundle')}>Bundle with…</button>}
              {p.product.status === 'active'
                ? <ActionButton confirm="Archive this product? It stays in the library under Archived." onClick={async () => { await api(`/products/${p.product.id}/status`, { method: 'PATCH', body: { status: 'archived' } }); prod.reload(); }}>Archive</ActionButton>
                : <ActionButton onClick={async () => { await api(`/products/${p.product.id}/status`, { method: 'PATCH', body: { status: 'active' } }); prod.reload(); }}>Restore</ActionButton>}
            </>} />
          {/* The same card as on the Fix page, so a stopped or rejected product says why right here (owner, 2026-12-26). */}
          {needsFix && <KickbackBox items={p.rework} openWindow={setModal} onDone={() => { setVersionId(null); prod.reload(); ver.reload(); }} />}
          <Lifecycle p={p} reload={prod.reload} />
          {p.product.current_version_id && <LicenseBanner versionId={p.product.current_version_id} reload={prod.reload} />}
          {p.product.opportunity && <p className="small muted" style={{ marginTop: -8 }}>From the idea <Link to={`/research?open=${p.product.opportunity.id}`}>{p.product.opportunity.title}</Link></p>}
          <div className="row" style={{ marginBottom: 12 }}>
            <span className="small muted">Version:</span>
            {/* One dropdown instead of a button per version, so a product with many versions stays one line. */}
            <select value={vid ?? ''} onChange={(e) => setVersionId(e.target.value)} aria-label="Version">{p.versions.map((v: any) => <option key={v.id} value={v.id}>v{v.version_no} · {label(v.status)}{v.id === p.product.current_version_id ? ' (current)' : ''}</option>)}</select>
            <span className="small muted">{p.versions.length} version{p.versions.length === 1 ? '' : 's'}</span>
          </div>
          <Async state={ver}>{(v) => (
            <>
              {v.version.id !== p.product.current_version_id && <div className="banner info">You are viewing an older version. The current version is v{p.versions[0]?.version_no}.</div>}
              {v.version.status === 'in_progress' && <div className="banner info"><span className="spinner" /> It's being made right now ({label(v.version.stage).toLowerCase()}). This page updates by itself.</div>}
              {/* The card above covers the newest version. An older one, or one you marked done, still says why it stopped. */}
              {['failed', 'qa_failed'].includes(v.version.status) && !(needsFix && v.version.id === p.product.current_version_id) && <StoppedNote v={v} />}
              <Tabs value={tab} onChange={setTab} tabs={[...(p.product.product_type === 'pixel-sprites' ? [{ id: 'sprites', label: 'Sprite studio' }] : []), { id: 'overview', label: 'Overview' }, { id: 'qa', label: `Checks (${label(v.version.qa_status).toLowerCase()})` }, { id: 'listings', label: `Listings (${v.listings.length})` }, { id: 'provenance', label: 'Provenance & cost' }, { id: 'authorship', label: 'Authorship' }, { id: 'history', label: 'History & related' }]} />
              {tab === 'sprites' && p.product.product_type === 'pixel-sprites' && <SpriteStudio versionId={v.version.id} isCurrent={v.version.id === p.product.current_version_id} onSaved={(nid) => { setVersionId(nid); prod.reload(); }} />}
              {tab === 'overview' && <Overview v={v} />}
              {tab === 'qa' && <QaTab v={v} />}
              {tab === 'listings' && <ListingsTab v={v} />}
              {tab === 'provenance' && <ProvenanceTab v={v} />}
              {tab === 'authorship' && <AuthorshipTab productId={p.product.id} />}
              {tab === 'history' && <HistoryTab p={p} />}
              {modal === 'content' && <ContentEditor version={v.version} product={p.product} aiWritesWords={p.ai?.writesWords} onClose={() => setModal(null)} onDone={(nid) => { setModal(null); setVersionId(nid); prod.reload(); }} onVariation={(pid) => { setModal(null); nav(`/products/${pid}`); }} />}
              {modal === 'design' && <DesignEditor version={v.version} spec={v.spec} ai={p.ai} typeName={label(p.product.product_type)} onClose={() => setModal(null)} onDone={(nid) => { setModal(null); setVersionId(nid); prod.reload(); }} />}
              {modal === 'variation' && <VariationEditor product={p.product} ai={p.ai} spec={v.spec} onClose={() => setModal(null)} onDone={(pid) => { setModal(null); if (pid) nav(`/products/${pid}`); }} />}
              {modal === 'regen' && <RegenerateWindow items={p.rework} ai={p.ai} typeName={label(p.product.product_type)} current={p.versions.find((x: any) => x.id === p.product.current_version_id)} onClose={() => setModal(null)} onDone={(nid) => { setModal(null); if (nid) setVersionId(nid); prod.reload(); }} />}
              {modal === 'bundle' && <PackBuilder initial={[p.product.id]} onClose={() => setModal(null)} onDone={(pid) => { setModal(null); nav(`/products/${pid}`); }} />}
            </>
          )}</Async>
        </>
      ); }}</Async>
    </div>
  );
}

/** What the AI can and can't change on this kind of product. Shown in every note-to-the-AI box (owner, 2026-12-08). */
type AiScope = { writesWords: boolean; artwork: string };

function AiScopeNote({ ai, typeName, inVariation }: { ai?: AiScope; typeName: string; inVariation?: boolean }) {
  if (!ai) return null;
  const text = !ai.writesWords
    ? `On a ${typeName.toLowerCase()} the AI only writes the listing (title, description, tags). The pages come from the Factory's own maker, so a note can't steer them. ${inVariation ? 'To change the pages, change the settings below.' : 'Every remake draws new pages; the settings above say how many and what kind.'}`
    : ai.artwork === 'ai-image'
      ? 'The AI rewrites the words (including the picture descriptions the images are drawn from) and the listing. It can\'t change the page layout: page count, boxes and headers come from the product\'s settings.'
      : 'The AI rewrites the words and the listing. It can\'t change the page layout: page count, dates, boxes, headers and footers come from the product\'s settings.';
  return <p className="small muted" style={{ margin: '4px 0 12px' }}><b>What the AI can change here:</b> {text}</p>;
}

/** Why an older version stopped, in the same words as the Fix page. */
function StoppedNote({ v }: { v: any }) {
  const failed = v.jobs?.find((j: any) => j.status === 'failed');
  const problems = (v.qa ?? []).flatMap((r: any) => r.results).filter((r: any) => !r.passed && r.severity === 'hard').map((r: any) => ({ check: r.check_code, severity: 'hard' as const, message: r.message }));
  const k = explain({ status: v.version.status, reason: v.version.status, error: v.version.error, problems, job: failed ? { type: failed.type, attempts: failed.attempts, maxAttempts: failed.max_attempts, error: failed.last_error } : null });
  return <div className="banner bad"><b>{k.label}.</b> {k.why.join(' ')}</div>;
}

/**
 * Remake from the product page (owner, 2026-12-07): the same route, notes and boxes as the Fix page, and the new
 * version goes to Review. When it is approved the Fix card clears itself. Every other product gets the same window
 * (owner, 2026-12-08: "there is no free typing box that I can write something to the AI"). The AI may answer with a
 * tip first, as everywhere else.
 */
function RegenerateWindow({ items, ai, typeName, current, onClose, onDone }: { items: any[]; ai?: AiScope; typeName: string; current: any; onClose: () => void; onDone: (newVersionId: string | null) => void }) {
  const toast = useToast();
  const advise = useAdvice();
  const [notes, setNotes] = useState(() => [...new Set(items.flatMap((i) => [i.notes, ...i.myNotes.map((n: any) => n.notes)]).filter(Boolean))].join('\n'));
  const busy = current?.status === 'in_progress';
  const onFix = items.length > 0;
  const versionId = items[0]?.versionId ?? current?.id;
  const settings = useRemakeSettings(versionId, notes);
  return (
    <Modal title="Remake with a note" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" disabled={busy || !versionId} onClick={async () => { const r = await advise((anyway) => regenerateReworkItem(versionId, notes, anyway, settings.params), 'Remake it anyway'); toast(r.message); onDone(r.newVersionId); }}>{regenerateLabel(notes)}</ActionButton></>}>
      {onFix && <>
        <p className="small muted" style={{ marginTop: 0 }}>Why it came back:</p>
        <ul className="small" style={{ marginTop: 0 }}>
          {items.map((i) => <li key={i.versionId}><b>{explain(i).label}</b> · v{i.versionNo}{i.current ? '' : ' (older version)'} · {ago(i.at)}. {explain(i).why.join(' ')}<SavedBoxes boxes={i.boxes} /></li>)}
        </ul>
      </>}
      {!onFix && <p className="small muted" style={{ marginTop: 0 }}>Makes a new version of v{current?.version_no} using your note. The current version stays as it is until you approve the new one.</p>}
      {busy && <div className="banner info">A newer version is being made right now. It comes to Review when it's ready.</div>}
      <label className="f">What should change? <span className="field-help">Say which part and what's wrong with it.{onFix ? ' Any boxes you drew go along too.' : ''} Leave it empty for a fresh try.</span>
        <textarea rows={4} value={notes} onChange={(e) => setNotes(e.target.value)} maxLength={4000} placeholder="e.g. make the prompts on every page about fitness and healthy eating" />
      </label>
      {settings.box}
      <AiScopeNote ai={ai} typeName={typeName} />
      <p className="small muted" style={{ marginBottom: 0 }}><b>What happens next:</b> the new version is checked and waits for you in Review.{onFix ? ' When you approve it, this product leaves the Fix page by itself.' : ''}</p>
    </Modal>
  );
}

/** Shown when the packaged license no longer matches Settings → Selling → License text (owner, 2026-12-05). */
function LicenseBanner({ versionId, reload }: { versionId: string; reload: () => void }) {
  const st = useApi<{ ok: boolean; problems: string[]; label: string }>(`/versions/${versionId}/license`);
  const toast = useToast();
  const d = st.data;
  // A version not packaged yet has no license to check; that is normal while it is being made.
  if (!d || d.ok || d.problems.includes('There is no LICENSE.txt')) return null;
  return (
    <div className="banner bad" style={{ marginBottom: 12 }}>
      <div className="spread" style={{ gap: 8 }}>
        <span><b>This product {d.label}.</b> {d.problems.join('. ')}. Repackaging puts the current license in the PDF and the ZIP; the new files need your OK in Review again before they can be sold.</span>
        <ActionButton className="small primary" onClick={async () => { await api(`/versions/${versionId}/repackage`, { body: {} }); toast('Repackaging with the current license'); st.reload(); reload(); }}>Repackage</ActionButton>
      </div>
    </div>
  );
}

/** Dated products: says when the dates end, offers the next edition, and lets you mark a product as never expiring. */
function Lifecycle({ p, reload }: { p: any; reload: () => void }) {
  const nav = useNavigate();
  const toast = useToast();
  const lc = p.lifecycle;
  if (!lc?.dated) return null;
  const covers = lc.daysLeft < 0 ? `Its dates ended ${fmtDate(lc.periodEnd, false)}.` : `Its dates run to ${fmtDate(lc.periodEnd, false)} (${lc.daysLeft} day${lc.daysLeft === 1 ? '' : 's'} left).`;
  return (
    <div className={`banner ${lc.due && !lc.nextEditionId ? 'info' : ''}`} style={{ marginBottom: 12 }}>
      <div className="spread" style={{ gap: 8 }}>
        <span>{lc.evergreen ? 'Marked as never expiring, so it is left out of the new-edition reminders.' : lc.nextEditionId ? <>{covers} A next edition was made: <Link to={`/products/${lc.nextEditionId}`}>open it</Link>.</> : lc.due ? `${covers} It is due for a new edition.` : covers}</span>
        <span className="row">
          {lc.due && !lc.nextEditionId && !lc.evergreen && <ActionButton className="small primary" onClick={async () => { const r = await api(`/products/${p.product.id}/next-edition`, { body: {} }); toast('Next edition is being made'); nav(`/products/${r.productId}`); }}>Make next edition</ActionButton>}
          <ActionButton className="small" onClick={async () => { await api(`/products/${p.product.id}/evergreen`, { method: 'PUT', body: { evergreen: !lc.evergreen } }); reload(); }}>{lc.evergreen ? 'Track its end date again' : 'Never expires'}</ActionButton>
        </span>
      </div>
    </div>
  );
}

function Overview({ v }: { v: any }) {
  const { openPreview } = usePreviews();
  const [showPages, setShowPages] = useState(false);
  const [showListing, setShowListing] = useState(false);
  const previews = v.assets.filter((a: any) => a.role === 'preview');
  const listingImgs = v.assets.filter((a: any) => a.role === 'listing_image');
  const files = v.assets.filter((a: any) => a.role === 'deliverable');
  return (
    <>
      <Card title="Page previews" actions={previews.length ? <PreviewButton open={showPages} onClick={() => setShowPages(!showPages)} label={`Show ${previews.length} page preview${previews.length === 1 ? '' : 's'}`} /> : undefined}>
        {!previews.length ? <Empty title="No previews yet">They appear once the product is rendered.</Empty>
          : showPages ? <div className="thumbs">{previews.map((a: any) => <button type="button" key={a.id} className="thumb thumb-btn" title="Open in a preview tab" onClick={() => openPreview(assetPreview({ id: a.id, name: `page-${a.pageIndex + 1}.png`, mime: 'image/png' }, `Page ${a.pageIndex + 1}`))}><AssetImg id={a.id} thumb={240} alt={`Page ${a.pageIndex + 1}`} /></button>)}</div>
          : <p className="small muted" style={{ margin: 0 }}>Previews load only when you press the button, to keep the page light.</p>}
      </Card>
      <div className="grid g2" style={{ marginTop: 14 }}>
        <Card title="Files">
          {files.length ? <table className="t"><tbody>{files.map((a: any) => <tr key={a.id}><td><FileLink item={assetPreview({ id: a.id, name: a.name, mime: a.mime })}>{a.name}</FileLink><div className="small muted">{label(a.kind)}{a.pages ? ` · ${a.pages} pages` : ''}</div></td><td className="right small">{bytes(a.bytes)}</td><td className="right"><DownloadButton url={assetUrl(a.id, true)} fileName={a.name} /></td></tr>)}</tbody></table> : <p className="muted">No files yet.</p>}
          <div className="kv" style={{ marginTop: 12 }}><span>Design</span><span>{v.spec.designSystem}</span><span>Paper</span><span>{label(v.spec.paper.size)} · {v.spec.paper.orientation}{v.spec.paper.grayscale ? ' · grayscale' : ''}</span><span>Seed</span><span className="mono">{v.spec.seed}</span><span>License</span><span>{label(v.spec.license_tier ?? 'personal')} use <LicenseButton tier={v.spec.license_tier ?? 'personal'}>Read it</LicenseButton></span>{(v.spec.brief_fields?.customer || v.spec.brief_fields?.problem || v.spec.brief_fields?.differentiation) && <><span>Brief</span><span className="small">{[['Who it is for', v.spec.brief_fields.customer], ['Problem it solves', v.spec.brief_fields.problem], ['What makes it different', v.spec.brief_fields.differentiation]].filter(([, x]) => x).map(([k, x]) => <div key={k as string}><b>{k}:</b> {x}</div>)}</span></>}</div>
        </Card>
        <Card title="Production steps">
          <table className="t"><tbody>{v.jobs.map((j: any) => <tr key={j.id}><td>{label(j.type)}</td><td><Pill value={j.status} /></td><td className="small muted">attempt {j.attempts}/{j.max_attempts}{j.last_error ? <div style={{ color: 'var(--bad)' }}>{j.last_error}</div> : null}</td></tr>)}</tbody></table>
          {!v.jobs.length && <p className="muted">No production jobs yet.</p>}
        </Card>
      </div>
      {v.product?.id && <div style={{ marginTop: 14 }}><ProductTags productId={v.product.id} /></div>}
      {listingImgs.length > 0 && <Card title="Listing images" className="" actions={<PreviewButton open={showListing} onClick={() => setShowListing(!showListing)} label={`Show ${listingImgs.length} listing image${listingImgs.length === 1 ? '' : 's'}`} />}>{showListing ? <div className="thumbs">{listingImgs.map((a: any, i: number) => <button type="button" key={a.id} className="thumb sq thumb-btn" title="Open in a preview tab" onClick={() => openPreview(assetPreview({ id: a.id, name: `listing-image-${i + 1}.png`, mime: 'image/png' }, `Listing image ${i + 1}`))}><AssetImg id={a.id} alt="Listing image" /></button>)}</div> : <p className="small muted" style={{ margin: 0 }}>Hidden until you ask for them.</p>}</Card>}
      <MarketingKit assets={v.assets} />
    </>
  );
}

/** Pins and promotion text made with the product. Never part of the customer's download. */
function MarketingKit({ assets }: { assets: any[] }) {
  const { openPreview } = usePreviews();
  const [show, setShow] = useState(false);
  const pins = assets.filter((a) => a.kind === 'marketing_pin');
  const texts = assets.filter((a) => a.kind === 'marketing_text');
  if (!pins.length && !texts.length) return null;
  return (
    <Card title="Marketing kit" actions={pins.length ? <PreviewButton open={show} onClick={() => setShow(!show)} label={`Show ${pins.length} Pinterest pin${pins.length === 1 ? '' : 's'}`} /> : undefined}>
      <p className="small muted" style={{ marginTop: 0 }}>For promoting this product. None of it goes into the customer's download. Built from the product's real contents; it makes no claims about sales or reviews.</p>
      {show && <div className="thumbs" style={{ marginBottom: 10 }}>{pins.map((a, i) => <button type="button" key={a.id} className="thumb thumb-btn" title="Open in a preview tab" onClick={() => openPreview(assetPreview({ id: a.id, name: `pin-${i + 1}.png`, mime: 'image/png' }, `Pinterest pin ${i + 1}`))}><AssetImg id={a.id} thumb={240} alt="Pinterest pin" /></button>)}</div>}
      <div className="row" style={{ flexWrap: 'wrap' }}>{[...pins, ...texts].map((a) => <button type="button" key={a.id} className="small" onClick={() => openPreview(assetPreview({ id: a.id, name: a.name, mime: a.mime }))}>{a.name}</button>)}</div>
    </Card>
  );
}

function QaTab({ v }: { v: any }) {
  if (!v.qa.length) return <Empty title="The checks haven't run yet" />;
  return <>{v.qa.map((r: any) => <Card key={r.id} title={<>{r.kind === 'release' ? 'Checks on the download and listings' : 'Checks on the pages'} <Pill value={r.status} /></>} actions={<span className="small muted">{fmtDate(r.started_at)} · {r.hard_failures} stopped it, {r.warnings} to look at</span>}><CheckList results={r.results} /></Card>)}</>;
}

function ListingsTab({ v }: { v: any }) {
  if (!v.listings.length) return <Empty title="No listings yet">Listings are drafted after packaging.</Empty>;
  return <>{v.listings.map((l: any) => (
    <Card key={l.id} title={<>{label(l.marketplace)} <Pill value={l.status} /></>} actions={<Link to={`/listings?open=${l.id}`}>Edit listing</Link>}>
      <div className="kv"><span>Title</span><span>{l.title}</span><span>Price</span><span>{money(l.price_cents, l.currency)}<ProfitLine profit={l.profit} /></span><span>Tags</span><span>{l.tags.join(', ')}</span><span>Copy written by</span><span>{generatorLabel(l.provenance.generator, l.provenance.model)}</span></div>
      {l.validation.issues.length > 0 && <div className="err" style={{ marginTop: 10 }}>{l.validation.issues.map((i: any) => fieldProblem(i.field, i.message, label(l.marketplace))).join(' ')}</div>}
      {l.validation.notes.length > 0 && <p className="small muted">{l.validation.notes.join(' · ')}</p>}
    </Card>
  ))}</>;
}

function ProvenanceTab({ v }: { v: any }) {
  const prov = v.version.content_provenance;
  const total = v.generationRuns.reduce((a: number, r: any) => a + (r.cost_usd ?? 0), 0);
  return (
    <>
      <Card title="Content">
        {prov ? <div className="kv"><span>Generator</span><span>{prov.generator === 'deterministic' ? `Built-in library (${prov.library ?? 'deterministic'})` : generatorLabel(prov.generator, prov.model)}</span>{prov.note && <><span>Note</span><span>{prov.note}</span></>}{prov.copiedFromVersion && <><span>Copied from</span><span className="mono">{prov.copiedFromVersion}</span></>}{prov.promptHash && <><span>Prompt hash</span><span className="mono">{prov.promptHash.slice(0, 16)}…</span></>}</div> : <p className="muted">No content yet.</p>}
      </Card>
      <Card title="AI generation runs" actions={<span className="small muted">Estimated total {usd(total)} — from the price table in Settings, not an invoice</span>}>
        {v.generationRuns.length ? <CompactList total={v.generationRuns.length} shown={v.generationRuns.length} noun="AI calls" height={320}><table className="t"><thead><tr><th>When</th><th>Purpose</th><th>Model</th><th>Tokens in/out</th><th>Est. cost</th><th>Status</th></tr></thead><tbody>{v.generationRuns.map((r: any) => <tr key={r.id}><td className="small">{fmtDate(r.started_at)}</td><td>{r.purpose}</td><td>{r.provider} · {r.model}</td><td>{r.input_tokens ?? '—'} / {r.output_tokens ?? '—'}</td><td>{r.cost_basis === 'unknown' ? 'unknown' : usd(r.cost_usd)}</td><td><Pill value={r.status} />{r.error && <div className="small" style={{ color: 'var(--bad)' }}>{r.error}</div>}</td></tr>)}</tbody></table></CompactList> : <p className="muted">No AI calls were made for this version.</p>}
      </Card>
      <Card title="File provenance"><details><summary className="small">Where each of the {v.assets.length} files came from (raw detail)</summary><CompactList total={v.assets.length} shown={v.assets.length} noun="files" height={320}><table className="t"><tbody>{v.assets.map((a: any) => <tr key={a.id}><td>{a.name}</td><td className="small mono">{JSON.stringify(a.provenance)}</td></tr>)}</tbody></table></CompactList></details></Card>
    </>
  );
}

function HistoryTab({ p }: { p: any }) {
  return (
    <div className="grid g2">
      <Card title="Versions"><CompactList total={p.versions.length} shown={p.versions.length} noun="versions" height={320}><table className="t"><tbody>{p.versions.map((v: any) => <tr key={v.id}><td>v{v.version_no}</td><td>{label(v.origin)}</td><td><Pill value={v.status} /></td><td className="small">{v.revision_notes || v.change_note}</td><td className="small muted">{ago(v.created_at)}</td></tr>)}</tbody></table></CompactList></Card>
      <Card title="Related products">
        {p.related.relationships.map((r: any, i: number) => <div key={i} className="small">{label(r.kind)}: <Link to={`/products/${r.from_product_id === p.product.id ? r.to_product_id : r.from_product_id}`}>{r.from_product_id === p.product.id ? r.to_title : r.from_title}</Link></div>)}
        {p.related.mergeCandidates.length > 0 && <><h3 style={{ marginTop: 10 }}>Very similar (consider merging)</h3>{p.related.mergeCandidates.map((m: any) => <div key={m.id} className="small"><Link to={`/products/${m.id}`}>{m.title}</Link> — {Math.round(m.similarity * 100)}% similar text</div>)}</>}
        <h3 style={{ marginTop: 10 }}>Same category</h3>
        {p.related.sameCategory.length ? p.related.sameCategory.map((r: any) => <div key={r.id} className="small"><Link to={`/products/${r.id}`}>{r.title}</Link></div>) : <p className="small muted">None yet.</p>}
        <h3 style={{ marginTop: 10 }}>Batches it was made in</h3>
        {p.batches.map((b: any) => <div key={b.id} className="small"><Link to={`/batches/${b.id}`}>{b.name}</Link> <Pill value={b.status} /></div>)}
      </Card>
    </div>
  );
}

function DesignEditor({ version, spec, onClose, onDone }: { version: any; spec: any; ai?: AiScope; typeName?: string; onClose: () => void; onDone: (id: string) => void }) {
  const designs = useApi<any[]>('/design-systems');
  const [ds, setDs] = useState(spec.design_system_id);
  const [paper, setPaper] = useState(spec.paper);
  const toast = useToast();
  // "Describe the look" (owner, 2026-12-09, option B): the AI picks a design and paper; you accept or change them.
  const [look, setLook] = useState('');
  const [asking, setAsking] = useState(false);
  const [why, setWhy] = useState<string | null>(null);
  const [lookErr, setLookErr] = useState<string | null>(null);
  const suggest = async () => {
    setLookErr(null);
    setAsking(true);
    try {
      const r = await api<{ designSystemId: string; designSystemName: string; paper: any; why: string }>(`/versions/${version.id}/suggest-look`, { body: { note: look } });
      setDs(r.designSystemId);
      setPaper(r.paper);
      setWhy(`${r.designSystemName}, ${label(r.paper.size)} ${r.paper.orientation}${r.paper.grayscale ? ', ink-saver' : ''}. ${r.why}`);
    } catch (e) { setLookErr(errorText(e)); } finally { setAsking(false); }
  };
  return (
    <Modal title="Change design or paper" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" onClick={async () => { const r = await api(`/versions/${version.id}/edit`, { body: { designSystemId: ds !== spec.design_system_id ? ds : undefined, paper, note: 'Design/paper changed' } }); toast('New version in production'); onDone(r.newVersionId); }}>Make a new version with this look</ActionButton></>}>
      <p className="small muted" style={{ marginTop: 0 }}>The content is kept; only the look or paper changes.</p>
      <label className="f">Describe the look (optional) <span className="field-help">The AI picks a design and paper to match. It only fills in the boxes below; change them if you like, then press Make a new version.</span>
        <textarea rows={2} value={look} onChange={(e) => setLook(e.target.value)} maxLength={1500} placeholder="e.g. soft and cozy for a winter gift, and save ink" />
      </label>
      <div className="row" style={{ gap: 8, margin: '6px 0 12px' }}>
        <button type="button" className="small" disabled={asking || look.trim().length < 3} onClick={suggest}>{asking ? <><span className="spinner" /> Picking…</> : 'Suggest a look'}</button>
        {why && !asking && <span className="small"><b>The AI picked:</b> {why}</span>}
      </div>
      {lookErr && <div className="err" style={{ marginBottom: 8 }}>{lookErr}</div>}
      <div className="form">
        <label className="f">Design system<select value={ds} onChange={(e) => setDs(e.target.value)}>{designs.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="f">Paper<select value={paper.size} onChange={(e) => setPaper({ ...paper, size: e.target.value })}>{['letter', 'a4', 'a5', 'half-letter', 'legal'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
        <label className="f">Orientation<select value={paper.orientation} onChange={(e) => setPaper({ ...paper, orientation: e.target.value })}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
        <label className="check"><input type="checkbox" checked={paper.grayscale} onChange={(e) => setPaper({ ...paper, grayscale: e.target.checked })} />Ink-saver grayscale</label>
      </div>
      <LookPreview versionId={version.id} ds={ds} paper={paper} />
    </Modal>
  );
}

// Change design or paper's live preview (owner, 2026-12-26): this product's own first page, redrawn whenever the design,
// paper, orientation or ink-saver changes. It used to show a stock habit-tracker sample of the design only.
function LookPreview({ versionId, ds, paper }: { versionId: string; ds: string; paper: { size: string; orientation: string; grayscale: boolean } }) {
  const src = `/api/versions/${versionId}/look-preview.png?${new URLSearchParams({ ds: ds ?? '', size: paper.size, orientation: paper.orientation, grayscale: paper.grayscale ? '1' : '0' })}`;
  const [loaded, setLoaded] = useState<string | null>(null);
  const [failed, setFailed] = useState<string | null>(null);
  const loading = loaded !== src && failed !== src;
  return (
    <div style={{ marginTop: 12 }}>
      <div className="small muted" style={{ marginBottom: 4 }}>{loading ? <><span className="spinner" /> Drawing the first page with these choices…</> : failed === src ? 'The preview could not be drawn. Re-render still works.' : 'First page with these choices (preview only, nothing is saved)'}</div>
      {failed !== src && <img src={src} alt="First page with the chosen design and paper" onLoad={() => setLoaded(src)} onError={() => setFailed(src)} style={{ maxWidth: paper.orientation === 'landscape' ? 320 : 220, maxHeight: 320, border: '1px solid var(--border)', borderRadius: 6, opacity: loading ? 0.5 : 1 }} />}
    </div>
  );
}

function VariationEditor({ product, ai, spec, onClose, onDone }: { product: any; ai?: AiScope; spec: any; onClose: () => void; onDone: (id: string | null) => void }) {
  const advise = useAdvice();
  const [note, setNote] = useState('');
  const designs = useApi<any[]>('/design-systems');
  const audiences = useApi<any[]>('/audiences');
  const themes = useApi<any[]>('/themes');
  const types = useApi<any[]>('/product-types');
  const [f, setF] = useState({ title: '', designSystemId: spec.design_system_id, audienceId: spec.audience_id ?? '', themeId: spec.theme_id ?? '', paper: spec.paper, params: {} as Record<string, any>, licenseTier: spec.license_tier ?? 'personal' });
  const type = types.data?.find((t) => t.id === product.product_type);
  return (
    <Modal title="Make a variation" wide onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" onClick={async () => {
      const r = await advise((anyway) => api<{ productId?: string }>(`/products/${product.id}/variations`, { body: { title: f.title || undefined, designSystemId: f.designSystemId, audienceId: f.audienceId || null, themeId: f.themeId || null, paper: f.paper, params: Object.keys(f.params).length ? f.params : undefined, licenseTier: f.licenseTier, note: note.trim().length >= 3 ? note.trim() : undefined, anyway } }), 'Create it anyway');
      onDone(r.productId ?? null);
    }}>Create variation</ActionButton></>}>
      <p className="small muted" style={{ marginTop: 0 }}>A variation is a separate product linked to this one. It must differ in design, audience, theme, paper, license, settings or a note to the AI — a new title alone is not a variation.</p>
      <label className="f">Note to the AI (optional)<span className="field-help">Tells the AI how the new product's words and listing should differ. Saying which part and what to change works best.</span>
        <textarea rows={3} value={note} onChange={(e) => setNote(e.target.value)} maxLength={2000} placeholder="e.g. write it for new parents: prompts about sleep, feeding and small wins" />
      </label>
      <AiScopeNote ai={ai} typeName={label(product.product_type)} inVariation />
      <div className="form">
        <label className="f">Title (optional)<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label className="f">Design system<select value={f.designSystemId} onChange={(e) => setF({ ...f, designSystemId: e.target.value })}>{designs.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
        <label className="f">Audience<select value={f.audienceId} onChange={(e) => setF({ ...f, audienceId: e.target.value })}><option value="">General</option>{audiences.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="f">Theme<select value={f.themeId} onChange={(e) => setF({ ...f, themeId: e.target.value })}><option value="">None</option>{themes.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="f">Paper<select value={f.paper.size} onChange={(e) => setF({ ...f, paper: { ...f.paper, size: e.target.value } })}>{['letter', 'a4', 'a5', 'half-letter', 'legal'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
        <label className="f">Orientation<select value={f.paper.orientation} onChange={(e) => setF({ ...f, paper: { ...f.paper, orientation: e.target.value } })}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
        <label className="f">License<select value={f.licenseTier} onChange={(e) => setF({ ...f, licenseTier: e.target.value })}><option value="personal">Personal use</option><option value="classroom">Classroom use</option><option value="commercial">Commercial use</option></select></label>
      </div>
      {type && <><h3 style={{ marginTop: 14 }}>Settings (changed values only)</h3><ParamsEditor defaults={spec.params} fields={type.paramFields} value={f.params} onChange={(params) => setF({ ...f, params })} /></>}
    </Modal>
  );
}

