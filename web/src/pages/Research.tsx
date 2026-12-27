import { useState } from 'react';
import { imagePreview, usePreviews } from '../previews.tsx';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { DigestTab, RunDigestButton } from './Digest.tsx';
import { IdeaButton, IdeaInbox } from '../ideas.tsx';
import { api, errorText, readFileText, useApi, usePagedApi } from '../api.ts';
import { CompactList } from '../compact.tsx';
import { ActionButton, Async, Card, Empty, Evidence, Modal, PageHead, Pill, Tabs, useToast } from '../ui.tsx';
import { fmtDate, label, pct } from '../format.ts';

const FACTORS = ['demand', 'competition', 'differentiation', 'commercial', 'productionCost', 'bundlePotential', 'seasonality', 'risk'];
const FACTOR_LABEL: Record<string, string> = { demand: 'Demand', competition: 'Competition (10 = little)', differentiation: 'Differentiation', commercial: 'Commercial potential', productionCost: 'Production cost (10 = cheap)', bundlePotential: 'Bundle potential', seasonality: 'Seasonality & timing', risk: 'Quality & policy risk (10 = safe)' };
/** The score verdicts in plain words (owner, 2026-12-05: Research needs to be clearer). Thresholds: Settings → Quality & rules → Scoring. */
const VERDICT: Record<string, { text: string; hint: string }> = {
  meets_threshold: { text: "Worth making", hint: 'The score is at or above your minimum, with enough evidence behind it.' },
  below_threshold: { text: "Weak idea", hint: 'Enough evidence, but the score is under your minimum.' },
  insufficient_evidence: { text: "Needs more evidence", hint: 'Too little is known to trust the score. Add research data (keywords, competitor counts) to the idea.' },
  policy_blocked: { text: "Blocked", hint: 'Uses a blocked word (trademark, licensed character or brand) from Settings → Quality & rules → Compliance.' },
};

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

/**
 * Ideas: the old Research & opportunities and Research digest screens as one page (owner, 2026-12-26). /digest still
 * opens it, on the emailed-digest tab, so old links and the emails keep working.
 */
export function Ideas() {
  const [sp, setSp] = useSearchParams();
  const go = useNavigate();
  const tab = useLocation().pathname.startsWith('/digest') ? 'digest' : ['obs', 'rules'].includes(sp.get('tab') ?? '') ? sp.get('tab')! : 'opps';
  const setTab = (t: string) => go(t === 'digest' ? '/digest' : t === 'opps' ? '/research' : `/research?tab=${t}`);
  const [status, setStatus] = useState('');
  const opps = usePagedApi<any[]>(`/opportunities${status ? `?status=${status}` : ''}`, { poll: 15000 });
  const [adding, setAdding] = useState(false);
  const [suggesting, setSuggesting] = useState(false);
  const open = sp.get('open');
  return (
    <div className="page">
      <PageHead page="/research" actions={tab === 'digest' ? <RunDigestButton /> : <><IdeaButton /><button onClick={() => setSuggesting(true)}>Suggest ideas with AI</button><button className="primary" onClick={() => setAdding(true)}>Add an idea</button></>} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'opps', label: 'Ideas' }, { id: 'digest', label: 'Emailed digest' }, { id: 'obs', label: 'Research data' }, { id: 'rules', label: 'How scoring works' }]} />
      {tab === 'digest' && <DigestTab />}
      {tab === 'opps' && (
        <div className="how-it-works how-inline">
          <b>How to use this page:</b> <span>1. <b>Add ideas</b>: by hand (Add an idea), ask the AI (Suggest ideas with AI), or from the <Link to="/digest">emailed digest</Link>.</span>
          <span>2. Each idea gets a <b>score out of 100</b> from its evidence, and a verdict: <i>Worth making</i>, <i>Weak idea</i>, <i>Needs more evidence</i> or <i>Blocked</i>.</span>
          <span>3. Click an idea to see why, make a free <b>sample preview</b>, or <b>Produce now</b> to turn it into a real product.</span>
        </div>
      )}
      {tab === 'opps' && (
        <>
          <IdeaInbox />
          <div className="row" style={{ marginBottom: 12 }}><select value={status} onChange={(e) => setStatus(e.target.value)} aria-label="Status filter"><option value="">Open (not archived)</option>{['new', 'evaluating', 'approved', 'produced', 'rejected', 'archived'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
            {opps.data && <MakePreviewsButton list={opps.data} onDone={opps.reload} />}</div>
          <Card>
            <Async state={opps}>{(list) => list.length === 0 ? <Empty title="No ideas yet" action={<button className="primary" onClick={() => setAdding(true)}>Add one</button>}>Add ideas by hand, import keyword research, or ask the AI for idea suggestions (stored as hypotheses).</Empty> : (
              <CompactList total={opps.total} shown={list.length} onMore={opps.more} noun="ideas">
              <table className="t">
                <thead><tr><th>Idea</th><th>Product type</th><th>Status</th><th title="Out of 100, from the evidence">Score /100</th><th title="How much of the score rests on real evidence rather than unknowns">How sure</th><th>Verdict</th><th>Came from</th></tr></thead>
                <tbody>{list.map((o) => (
                  <tr key={o.id} className="click" onClick={() => setSp({ open: o.id })}>
                    <td><div className="row-title"><PreviewThumb o={o} /><div><b>{o.title}</b><div className="small muted">{o.keywords.slice(0, 4).join(', ')}{o.seasonal_months.length ? ` · season ${o.seasonal_months.map((m: number) => MONTHS[m - 1]).join(', ')}` : ''}</div></div></div></td>
                    <td className="small">{label(o.product_type)}</td>
                    <td><Pill value={o.status} /></td>
                    <td>{o.score?.score ?? '—'}</td>
                    <td>{o.score ? pct(o.score.confidence) : '—'}</td>
                    <td>{o.score ? <span title={VERDICT[o.score.outcome]?.hint}><Pill value={o.score.outcome} text={VERDICT[o.score.outcome]?.text ?? label(o.score.outcome)} /></span> : <span className="muted small">not scored yet</span>}</td>
                    <td className="small">{o.origin === 'ai_suggestion' ? <Pill value="model_hypothesis" text="AI idea" /> : label(o.origin)}</td>
                  </tr>
                ))}</tbody>
              </table>
              </CompactList>
            )}</Async>
          </Card>
        </>
      )}
      {tab === 'obs' && <Observations />}
      {tab === 'rules' && <Rules />}
      {adding && <OpportunityForm onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); opps.reload(); setSp({ open: id }); }} />}
      {suggesting && <SuggestModal onClose={() => setSuggesting(false)} onDone={() => { setSuggesting(false); opps.reload(); }} />}
      {open && <OpportunityDrawer id={open} onClose={() => { setSp({}); opps.reload(); }} />}
    </div>
  );
}

// Sample previews: page 1 of the idea's product type, drawn offline from the built-in content.
// Always labelled as a sample (Constitution 5.2): it is not the finished product and doesn't show the idea's own extras.

function PreviewThumb({ o }: { o: any }) {
  if (!o.preview) return <div className="opp-thumb none" title={o.previewBlocker ?? 'No preview yet. Open the idea and press Make preview.'} />;
  return (
    <div className={`opp-thumb${o.preview.stale ? ' stale' : ''}`} title={o.preview.stale ? 'Sample preview, out of date: made before this idea was edited' : 'Sample preview, not the final product'}>
      <img src={o.preview.url} alt={`Sample preview for ${o.title}`} loading="lazy" />
      <span className="tag">SAMPLE</span>
    </div>
  );
}

function MakePreviewsButton({ list, onDone }: { list: any[]; onDone: () => void }) {
  const toast = useToast();
  const [progress, setProgress] = useState<string | null>(null);
  const todo = list.filter((o) => !o.previewBlocker && (!o.preview || o.preview.stale));
  if (!todo.length && !progress) return null;
  const run = async () => {
    let failed = 0;
    for (let i = 0; i < todo.length; i++) {
      setProgress(`Making previews… ${i + 1} of ${todo.length}`);
      try { await api(`/opportunities/${todo[i].id}/preview`, { body: {} }); } catch { failed++; }
    }
    setProgress(null);
    toast(failed ? `Made ${todo.length - failed} previews, ${failed} failed` : `Made ${todo.length} previews`);
    onDone();
  };
  return <button className="small" disabled={!!progress} onClick={run} title="Draws a free sample page for each idea in this list that has no preview or an out-of-date one">{progress ?? `Make sample previews (${todo.length})`}</button>;
}

function OpportunityPreview({ o, onChange }: { o: any; onChange: () => void }) {
  const { openPreview } = usePreviews();
  const p = o.preview;
  const typeName = label(o.product_type);
  if (o.previewBlocker && !p) return <p className="small muted" style={{ margin: 0 }}>No sample preview: {o.previewBlocker}</p>;
  return (
    <div className="opp-preview">
      {p ? p.pages.map((url: string, i: number) => (
        <button type="button" key={url} className={`frame thumb-btn${p.stale ? ' stale' : ''}`} title={`Page ${i + 1}: open full size in a preview tab`} onClick={() => openPreview(imagePreview(url, `Sample: ${o.title}, page ${i + 1}`))}>
          <img src={url} alt={`Sample preview, page ${i + 1} of a ${typeName} titled ${o.title}`} />
          <span className="banner">SAMPLE · PAGE {i + 1}</span>
        </button>
      )) : <div className="frame none small">No preview yet</div>}
      <div className="about">
        <div className="small"><b>Sample preview, not the final product.</b> {p ? (p.pages.length > 1 ? 'These are the first pages' : 'This is page 1') : 'Make preview draws the first pages'} of a {typeName} with this idea's title, audience and theme, using the factory's built-in sample content. It's made offline, so it's free and needs no AI key.</div>
        <div className="small muted">It shows what this kind of product looks like. The idea's own extras, like its differentiation, aren't drawn, and the real product's content is written when you produce it.</div>
        {p?.stale && <div className="small" style={{ color: 'var(--warn)' }}>Out of date: made before this idea's title, type, audience or theme changed.</div>}
        {p && <div className="small muted">Made {fmtDate(p.madeAt)}</div>}
        <div className="row">
          {o.previewBlocker ? <span className="small muted">{o.previewBlocker}</span> : <ActionButton className="small" onClick={async () => { await api(`/opportunities/${o.id}/preview`, { body: {} }); onChange(); }} successText="Preview made">{p ? 'Remake preview' : 'Make preview'}</ActionButton>}
        </div>
      </div>
    </div>
  );
}

function OpportunityForm({ onClose, onSaved, initial }: { onClose: () => void; onSaved: (id: string) => void; initial?: any }) {
  const types = useApi<any[]>('/product-types');
  const audiences = useApi<any[]>('/audiences');
  const themes = useApi<any[]>('/themes');
  const [f, setF] = useState({ title: initial?.title ?? '', description: initial?.description ?? '', productType: initial?.product_type ?? '', audienceId: initial?.audience_id ?? '', themeId: initial?.theme_id ?? '', keywords: (initial?.keywords ?? []).join(', '), seasonalMonths: initial?.seasonal_months ?? [], differentiationNote: initial?.differentiation_note ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setErr(null);
    const body = { title: f.title, description: f.description, productType: f.productType, audienceId: f.audienceId || null, themeId: f.themeId || null, keywords: f.keywords.split(',').map((k: string) => k.trim()).filter(Boolean), seasonalMonths: f.seasonalMonths, differentiationNote: f.differentiationNote };
    try {
      if (initial) { await api(`/opportunities/${initial.id}`, { method: 'PATCH', body }); onSaved(initial.id); }
      else { const r = await api('/opportunities', { body }); onSaved(r.id); }
    } catch (e) { setErr(errorText(e)); }
  };
  return (
    <Modal title={initial ? 'Edit opportunity' : 'Add opportunity'} wide onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" onClick={save}>Save</button></>}>
      <div className="form">
        <label className="f">Title<input value={f.title} onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
        <label className="f">Product type<select value={f.productType} onChange={(e) => setF({ ...f, productType: e.target.value })}><option value="">Choose…</option>{types.data?.filter((t) => t.id !== 'bundle' && !t.importOnly).map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="f">Audience<select value={f.audienceId} onChange={(e) => setF({ ...f, audienceId: e.target.value })}><option value="">General</option>{audiences.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
        <label className="f">Theme<select value={f.themeId} onChange={(e) => setF({ ...f, themeId: e.target.value })}><option value="">None</option>{themes.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
        <label className="f">Search keywords (comma separated)<input value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></label>
      </div>
      <label className="f" style={{ marginTop: 10 }}>Description<textarea rows={3} value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
      <label className="f" style={{ marginTop: 10 }}>What would make it different?<textarea rows={2} value={f.differentiationNote} onChange={(e) => setF({ ...f, differentiationNote: e.target.value })} /></label>
      <h3 style={{ marginTop: 12 }}>Peak season months <span className="muted small">(leave empty if evergreen)</span></h3>
      <div className="row">{MONTHS.map((m, i) => <label key={m} className="check"><input type="checkbox" checked={f.seasonalMonths.includes(i + 1)} onChange={() => setF({ ...f, seasonalMonths: f.seasonalMonths.includes(i + 1) ? f.seasonalMonths.filter((x: number) => x !== i + 1) : [...f.seasonalMonths, i + 1] })} />{m}</label>)}</div>
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </Modal>
  );
}

function SuggestModal({ onClose, onDone }: { onClose: () => void; onDone: () => void }) {
  const [count, setCount] = useState(5);
  const [focus, setFocus] = useState('');
  const toast = useToast();
  return (
    <Modal title="Suggest ideas with AI" onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" onClick={async () => { const r = await api('/opportunities/suggest', { body: { count, focus: focus || undefined } }); toast(`${r.ids.length} idea(s) added`); onDone(); }}>Suggest</ActionButton></>}>
      <div className="banner info" style={{ marginTop: 0 }}>Suggestions are stored as <b>AI hypotheses</b>. They carry no demand data — the AI is told not to invent search volumes or sales. Add real research before relying on them.</div>
      <div className="form"><label className="f">How many<input type="number" min={1} max={10} value={count} onChange={(e) => setCount(Number(e.target.value))} /></label><label className="f">Focus (optional)<input value={focus} placeholder="e.g. teachers, back to school" onChange={(e) => setFocus(e.target.value)} /></label></div>
    </Modal>
  );
}

function OpportunityDrawer({ id, onClose }: { id: string; onClose: () => void }) {
  const st = useApi<any>(`/opportunities/${id}`);
  const nav = useNavigate();
  const toast = useToast();
  const [editing, setEditing] = useState(false);
  const [inputs, setInputs] = useState<Record<string, any> | null>(null);
  return (
    <Modal title="Opportunity" wide onClose={onClose}>
      <Async state={st}>{(d) => {
        const o = d.opportunity;
        const ins = inputs ?? o.inputs ?? {};
        const latest = d.scores[0];
        return (
          <div className="stack">
            <div className="spread"><div><h2 style={{ margin: 0 }}>{o.title}</h2><div className="small muted">{label(o.product_type)} · <Pill value={o.status} /> · {o.origin === 'ai_suggestion' ? 'AI-suggested idea (hypothesis)' : label(o.origin)}</div></div>
              <div className="row">
                <button className="small" onClick={() => setEditing(true)}>Edit</button>
                <ActionButton className="small" onClick={async () => { await api(`/opportunities/${id}/score`, { body: {} }); st.reload(); }}>Re-score</ActionButton>
                {o.status !== 'approved' && <ActionButton className="small" onClick={async () => { await api(`/opportunities/${id}`, { method: 'PATCH', body: { status: 'approved' } }); st.reload(); }} successText="Approved for production">Approve for production</ActionButton>}
                {o.status !== 'rejected' && <ActionButton className="small danger" onClick={async () => { await api(`/opportunities/${id}`, { method: 'PATCH', body: { status: 'rejected' } }); st.reload(); }}>Reject</ActionButton>}
                <ActionButton className="small primary" onClick={async () => { const r = await api(`/opportunities/${id}/produce`, { body: {} }); toast('Production started'); nav(`/products/${r.productId}`); }}>Produce now</ActionButton>
              </div></div>
            {o.description && <p style={{ margin: 0 }}>{o.description}</p>}
            {o.differentiation_note && <p className="small" style={{ margin: 0 }}><b>Differentiation:</b> {o.differentiation_note}</p>}
            <OpportunityPreview o={o} onChange={st.reload} />
            <Card title={latest ? <>Score {latest.score ?? '—'} <span title={VERDICT[latest.outcome]?.hint}><Pill value={latest.outcome} text={VERDICT[latest.outcome]?.text} /></span> <span className="small muted">confidence {pct(latest.confidence)} · {fmtDate(latest.created_at)}</span></> : 'Not scored yet'}>
              {latest ? latest.factors.map((f: any) => (
                <div key={f.factor} className="factor" style={{ marginBottom: 8 }}>
                  <span>{FACTOR_LABEL[f.factor]}</span>
                  <div><div className="bar"><span style={{ width: `${(f.value ?? 0) * 10}%`, opacity: f.value === null ? 0 : 1 }} /></div><div className="small muted">{f.source}{f.note ? ` — ${f.note}` : ''}</div></div>
                  <span className="right">{f.value ?? '—'} <Evidence kind={f.evidence} /></span>
                </div>
              )) : <p className="muted">Press Re-score to compute a score from the evidence below.</p>}
              {latest && <p className="small muted">Thresholds when scored: score ≥ {latest.thresholds.minScore}, confidence ≥ {latest.thresholds.minConfidence}. These are starting points you can change in Settings → Quality & rules → Scoring. Unknown factors are left out of the score and lower the confidence.</p>}
            </Card>
            <Card title="Your ratings" actions={<ActionButton className="small primary" disabled={!inputs} onClick={async () => { await api(`/opportunities/${id}`, { method: 'PATCH', body: { inputs: ins } }); await api(`/opportunities/${id}/score`, { body: {} }); setInputs(null); st.reload(); }}>Save & re-score</ActionButton>}>
              <p className="small muted" style={{ marginTop: 0 }}>Optional. A rating you enter overrides derived values for that factor. Say honestly where it comes from.</p>
              {FACTORS.map((f) => {
                const cur = ins[f];
                return (
                  <div key={f} className="row" style={{ marginBottom: 6 }}>
                    <span style={{ width: 210 }} className="small">{FACTOR_LABEL[f]}</span>
                    <input type="number" min={0} max={10} step={0.5} style={{ width: 80 }} value={cur?.value ?? ''} placeholder="—" onChange={(e) => { const v = e.target.value; const next = { ...ins }; if (v === '') delete next[f]; else next[f] = { value: Number(v), evidence: cur?.evidence ?? 'measured', note: cur?.note }; setInputs(next); }} />
                    <select value={cur?.evidence ?? 'measured'} disabled={!cur} onChange={(e) => setInputs({ ...ins, [f]: { ...cur, evidence: e.target.value } })}><option value="measured">Measured by me</option><option value="external_estimate">External estimate</option><option value="model_hypothesis">AI hypothesis</option></select>
                    <input placeholder="note / source" disabled={!cur} value={cur?.note ?? ''} onChange={(e) => setInputs({ ...ins, [f]: { ...cur, note: e.target.value } })} />
                  </div>
                );
              })}
            </Card>
            <Card title={`Research data (${d.observations.length})`}>{d.observations.length ? <CompactList total={d.observations.length} shown={d.observations.length} noun="observations" height={320}><table className="t"><tbody>{d.observations.map((r: any) => <tr key={r.id}><td>{r.keyword ?? '—'}</td><td>{label(r.metric)}</td><td>{r.value_num ?? r.value_text}</td><td><Evidence kind={r.evidence_kind} /></td><td className="small muted">{r.source} · {r.observed_at}</td></tr>)}</tbody></table></CompactList> : <p className="muted small">No data yet. Add observations in the Research data tab, linked to this opportunity or its keywords.</p>}</Card>
            {d.products.length > 0 && <Card title="Products made from this">{d.products.map((p: any) => <div key={p.id}><Link to={`/products/${p.id}`}>{p.title}</Link> <span className="small muted">{fmtDate(p.created_at)}</span></div>)}</Card>}
            {editing && <OpportunityForm initial={o} onClose={() => setEditing(false)} onSaved={() => { setEditing(false); st.reload(); }} />}
          </div>
        );
      }}</Async>
    </Modal>
  );
}

function Observations() {
  const obs = usePagedApi<any[]>('/observations');
  const opps = useApi<any[]>('/opportunities');
  const rules = useApi<any>('/scoring/rules');
  const toast = useToast();
  const [f, setF] = useState({ keyword: '', opportunityId: '', metric: 'search_volume', value: '', evidenceKind: 'measured', source: '', notes: '' });
  const [importResult, setImportResult] = useState<any>(null);
  const [defaults, setDefaults] = useState({ evidenceKind: 'external_estimate', source: '' });
  return (
    <div className="grid g2">
      <Card title="Add an observation">
        <div className="form">
          <label className="f">Keyword<input value={f.keyword} onChange={(e) => setF({ ...f, keyword: e.target.value })} /></label>
          <label className="f">…or opportunity<select value={f.opportunityId} onChange={(e) => setF({ ...f, opportunityId: e.target.value })}><option value="">—</option>{opps.data?.map((o) => <option key={o.id} value={o.id}>{o.title}</option>)}</select></label>
          <label className="f">Metric<select value={f.metric} onChange={(e) => setF({ ...f, metric: e.target.value })}>{rules.data && Object.entries(rules.data.metrics).map(([k, m]: any) => <option key={k} value={k}>{m.label} ({m.unit})</option>)}</select></label>
          <label className="f">Value<input type="number" value={f.value} onChange={(e) => setF({ ...f, value: e.target.value })} /></label>
          <label className="f">Evidence<select value={f.evidenceKind} onChange={(e) => setF({ ...f, evidenceKind: e.target.value })}><option value="measured">Measured by me</option><option value="external_estimate">External tool estimate</option><option value="model_hypothesis">AI hypothesis</option></select></label>
          <label className="f">Source<input value={f.source} placeholder="e.g. counted on Etsy search, keyword tool" onChange={(e) => setF({ ...f, source: e.target.value })} /></label>
        </div>
        <div style={{ marginTop: 10 }}><ActionButton className="primary" onClick={async () => { await api('/observations', { body: { keyword: f.keyword || undefined, opportunityId: f.opportunityId || undefined, metric: f.metric, value: f.value === '' ? undefined : Number(f.value), evidenceKind: f.evidenceKind, source: f.source, notes: f.notes || undefined } }); toast('Observation saved'); setF({ ...f, value: '', keyword: '' }); obs.reload(); }}>Save observation</ActionButton></div>
      </Card>
      <Card title="Import a CSV">
        <p className="small muted" style={{ marginTop: 0 }}>Columns: <code>keyword, metric, value, unit, evidence_kind, source, observed_at, marketplace, notes</code>. Rows with problems are reported and skipped; good rows are kept.</p>
        <div className="form">
          <label className="f">Default evidence<select value={defaults.evidenceKind} onChange={(e) => setDefaults({ ...defaults, evidenceKind: e.target.value })}><option value="external_estimate">External estimate</option><option value="measured">Measured</option></select></label>
          <label className="f">Default source<input value={defaults.source} onChange={(e) => setDefaults({ ...defaults, source: e.target.value })} /></label>
        </div>
        <input type="file" accept=".csv,text/csv" style={{ marginTop: 10 }} onChange={async (e) => {
          const file = e.target.files?.[0];
          if (!file) return;
          try { const r = await api('/observations/import', { body: { filename: file.name, content: await readFileText(file), evidenceKind: defaults.evidenceKind, source: defaults.source || undefined } }); setImportResult(r); obs.reload(); } catch (err) { toast(errorText(err), 'bad'); }
          e.target.value = '';
        }} />
        {importResult && <div style={{ marginTop: 10 }}><Pill value={importResult.rejected ? 'partial' : 'completed'} text={`${importResult.imported} imported, ${importResult.rejected} rejected`} />{importResult.errors.map((x: any) => <div key={x.row} className="small" style={{ color: 'var(--bad)' }}>Row {x.row}: {x.message}</div>)}</div>}
      </Card>
      <Card title="Recorded research data" className="" >
        <Async state={obs}>{(list) => list.length ? <CompactList total={obs.total} shown={list.length} onMore={obs.more} noun="observations"><table className="t"><thead><tr><th>Keyword / opportunity</th><th>Metric</th><th>Value</th><th>Evidence</th><th>Source</th></tr></thead><tbody>{list.map((r) => <tr key={r.id}><td>{r.keyword ?? r.opportunity}</td><td>{label(r.metric)}</td><td>{r.value_num ?? r.value_text} {r.unit && <span className="muted small">{r.unit}</span>}</td><td><Evidence kind={r.evidence_kind} /></td><td className="small muted">{r.source} · {r.observed_at}</td></tr>)}</tbody></table></CompactList> : <Empty title="No research data yet" />}</Async>
      </Card>
    </div>
  );
}

function Rules() {
  const r = useApi<any>('/scoring/rules');
  return <Async state={r}>{(d) => (
    <Card title="How opportunity scores are calculated">
      <p>Each factor is a 0–10 value with an evidence kind. The score is the weighted average of the factors that have values, scaled to 0–100. Factors with no data are <b>left out</b> and reduce the evidence confidence instead of being guessed.</p>
      <p>Confidence weights evidence by quality: measured 100%, external estimates 80%, AI hypotheses 30%, unknown 0%.</p>
      <table className="t"><tbody>{Object.entries(d.rules).map(([k, v]: any) => <tr key={k}><td><b>{label(k)}</b></td><td>{v}</td></tr>)}</tbody></table>
      <h3 style={{ marginTop: 14 }}>Current weights and thresholds</h3>
      <pre>{JSON.stringify(d.settings, null, 2)}</pre>
      <p className="small muted">Change them in Settings → Quality & rules → Scoring. Thresholds are starting points, not rules.</p>
    </Card>
  )}</Async>;
}
