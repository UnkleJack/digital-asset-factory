import { YourProductTypes } from '../typeBuilder.tsx';
import { useEffect, useState } from 'react';
import { DENSITIES, MOODS, ORNAMENTS, coloursFromPicture, contrast, hexToHsl, hslToHex, paletteFrom, pick, type Mood, type Palette } from '../designStudio.ts';
import { useSearchParams } from 'react-router';
import { api, errorText, useApi } from '../api.ts';
import { ActionButton, Async, Card, Empty, Modal, PageHead, Pill, Tabs, useToast } from '../ui.tsx';
import { label } from '../format.ts';
import { FontFaces, ParamsEditor, fontPreview } from './Library.tsx';

export function Templates() {
  const [sp, setSp] = useSearchParams();
  const tab = sp.get('tab') ?? 'types';
  const setTab = (t: string) => setSp({ tab: t });
  return (
    <div className="page">
      <PageHead title="Template library" sub="The building blocks every product reuses: what it is, how it looks, who it's for, and its theme." />
      <StartHere onTab={setTab} />
      <Tabs value={tab} onChange={setTab} tabs={[{ id: 'types', label: 'Product types' }, { id: 'designs', label: 'Design systems' }, { id: 'audiences', label: 'Audiences' }, { id: 'themes', label: 'Themes' }, { id: 'categories', label: 'Categories' }]} />
      {tab === 'types' && <Types />}
      {tab === 'designs' && <Designs />}
      {tab === 'audiences' && <Audiences />}
      {tab === 'themes' && <Themes />}
      {tab === 'categories' && <Categories />}
    </div>
  );
}

/**
 * First-run guide (owner, 2026-12-05: "onboarding for the template library"). The four building blocks, what each
 * changes in a finished product, and one thing to try for each. Open until you close it; "Show the guide" brings it
 * back. Remembered on this computer.
 */
const STEPS: { tab: string; title: string; what: string; tryIt: string }[] = [
  { tab: 'types', title: '1. Product types: what it is', what: 'A product type is the kind of printable: a habit tracker, a word search, a monthly calendar. Each has its own settings (months, puzzles, rooms).', tryIt: 'Open a type and press Edit defaults to set what New product starts with.' },
  { tab: 'designs', title: '2. Design systems: how it looks', what: 'Colours, fonts, line weights, corners, ornaments and margins. Any product can use any design system.', tryIt: 'Duplicate a built-in one, then Edit it in the studio: generate colours, borrow them from a picture, try font pairs, and watch the sample page change.' },
  { tab: 'audiences', title: "3. Audiences: who it's for", what: "The reader: tone, reading level, text size and how packed the pages are. The AI writes for them, and text size and spacing follow.", tryIt: 'Add one for a buyer you sell to often, such as "busy teachers".' },
  { tab: 'themes', title: '4. Themes: what it is about', what: 'A topic and its season, with keywords: "autumn harvest" in September to November. Themes steer the words and the listing tags.', tryIt: 'Add a theme for your next season, with its months.' },
];

function StartHere({ onTab }: { onTab: (t: string) => void }) {
  const [open, setOpen] = useState(() => typeof window === 'undefined' || localStorage.getItem('templates:guide') !== 'closed');
  const close = (o: boolean) => { setOpen(o); localStorage.setItem('templates:guide', o ? 'open' : 'closed'); };
  if (!open) return <div style={{ marginBottom: 10 }}><button className="small" onClick={() => close(true)}>Show the guide</button></div>;
  return (
    <Card title="Start here: how products are built" actions={<button className="small" onClick={() => close(false)}>Hide the guide</button>}>
      <p className="small muted" style={{ marginTop: 0 }}>Every product = a <b>product type</b> + a <b>design system</b> + (if you like) an <b>audience</b> and a <b>theme</b>. You pick them on New product; the ones set here are what you can pick from.</p>
      <div className="grid g2">
        {STEPS.map((st) => (
          <div key={st.tab} className="guide-step">
            <b>{st.title}</b>
            <p className="small" style={{ margin: '4px 0' }}>{st.what}</p>
            <p className="small muted" style={{ margin: '0 0 6px' }}><b>Try it:</b> {st.tryIt}</p>
            <button className="small" onClick={() => onTab(st.tab)}>Go to {st.title.replace(/^\d\. /, '').split(':')[0]}</button>
          </div>
        ))}
      </div>
    </Card>
  );
}

function Types() {
  const types = useApi<any[]>('/product-types');
  const templates = useApi<any[]>('/templates');
  const designs = useApi<any[]>('/design-systems');
  const [editing, setEditing] = useState<any>(null);
  return (
    <Async state={types}>{(list) => (
      <>
      <YourProductTypes onChanged={types.reload} />
      <div className="grid g2">{list.filter((t) => !t.id.startsWith('custom-')).map((t) => {
        const tpl = templates.data?.find((x) => x.product_type === t.id);
        return (
          <Card key={t.id} title={t.name} actions={tpl && t.id !== 'bundle' && <button className="small" onClick={() => setEditing({ tpl, type: t })}>Edit defaults</button>}>
            <p style={{ marginTop: 0 }}>{t.description}</p>
            <div className="row" style={{ marginBottom: 8 }}><Pill value="new" text={t.category} />{t.aiContent ? <Pill value="primary" text="AI content (local fallback)" /> : <Pill value="ready" text="Generated locally" />}{t.artwork === 'ai-image' && <Pill value="pending" text="Needs image AI" />}{t.artwork === 'procedural' && <Pill value="ready" text="Procedural artwork" />}</div>
            {t.variationAxes.length > 0 && <div className="small muted">Variation axes: {t.variationAxes.join(', ')}</div>}
            {tpl && <div className="small muted">Default design: {tpl.design_system ?? '—'} · template revision {tpl.revision}</div>}
          </Card>
        );
      })}
      {editing && <TemplateEditor tpl={editing.tpl} type={editing.type} designs={designs.data ?? []} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); templates.reload(); }} />}
      </div>
      </>
    )}</Async>
  );
}

function TemplateEditor({ tpl, type, designs, onClose, onSaved }: { tpl: any; type: any; designs: any[]; onClose: () => void; onSaved: () => void }) {
  const [params, setParams] = useState<Record<string, any>>(tpl.default_params);
  const [ds, setDs] = useState(tpl.default_design_system_id);
  const toast = useToast();
  return (
    <Modal title={`Defaults for ${type.name}`} wide onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" onClick={async () => { await api(`/templates/${tpl.id}`, { method: 'PATCH', body: { defaultParams: params, defaultDesignSystemId: ds } }); toast('Template saved'); onSaved(); }}>Save</ActionButton></>}>
      <label className="f">Default design system<select value={ds} onChange={(e) => setDs(e.target.value)}>{designs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
      <h3 style={{ marginTop: 14 }}>Default settings</h3>
      <ParamsEditor key={type.id} defaults={type.defaultParams} fields={type.paramFields} groups={type.optionGroups} hints={type.paramHints} choices={type.paramChoices} value={params} onChange={setParams} />
    </Modal>
  );
}

function Designs() {
  const designs = useApi<any[]>('/design-systems');
  const [editing, setEditing] = useState<any>(null);
  const toast = useToast();
  return (
    <Async state={designs}>{(list) => (
      <>
        <div className="spread" style={{ marginBottom: 12 }}>
          <p className="small muted" style={{ margin: 0 }}>A design system sets colors, fonts, line weights, ornaments and margins. Built-in ones are read-only; make your own to change them.</p>
          <button className="primary" onClick={() => setEditing({ isNew: true, name: '', description: '', basedOn: list[0]?.id, tokens: structuredClone(list[0]?.tokens) })}>New design system</button>
        </div>
        <div className="product-cards">{list.map((d) => (
          <div key={d.id} className="pcard">
            <div className="img" style={{ aspectRatio: '8.5/11' }}><img src={`/api/design-systems/${d.id}/preview.png?v=${encodeURIComponent(d.updated_at)}`} alt={`${d.name} preview`} loading="lazy" /></div>
            <div className="body">
              <div className="title">{d.name}</div>
              <div className="small muted">{d.description}</div>
              <div className="row">{Object.values(d.tokens.palette).map((c: any, i) => <span key={i} title={c} style={{ width: 16, height: 16, borderRadius: 4, background: c, border: '1px solid var(--border)' }} />)}</div>
              <div className="small muted">{d.is_builtin ? 'Built-in' : 'Custom'} · used by {d.inUse} product version(s)</div>
              <div className="row">
                <ActionButton className="small" onClick={async () => { const name = window.prompt('Name for the copy', `${d.name} copy`); if (!name) return; await api('/design-systems', { body: { name, basedOn: d.id, description: `Based on ${d.name}` } }); designs.reload(); }}>Duplicate</ActionButton>
                {!d.is_builtin && <button className="small" onClick={() => setEditing(d)}>Edit</button>}
                {!d.is_builtin && d.inUse === 0 && <ActionButton className="small danger" confirm={`Delete ${d.name}?`} onClick={async () => { await api(`/design-systems/${d.id}`, { method: 'DELETE' }); toast('Deleted'); designs.reload(); }}>Delete</ActionButton>}
              </div>
            </div>
          </div>
        ))}</div>
        {editing && <DesignTokensEditor design={editing} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); designs.reload(); }} />}
      </>
    )}</Async>
  );
}

function DesignTokensEditor({ design, onClose, onSaved }: { design: any; onClose: () => void; onSaved: () => void }) {
  const designs = useApi<any[]>('/design-systems');
  const fontsApi = useApi<any>('/fonts');
  const fontList: any[] = fontsApi.data?.fonts ?? [];
  const pairings: any[] = fontsApi.data?.pairings ?? [];
  const [t, setT] = useState<any>(design.tokens);
  const [meta, setMeta] = useState({ name: design.name, description: design.description ?? '', basedOn: design.basedOn ?? '' });
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  const set = (path: string[], v: any) => { const n = structuredClone(t); let o = n; for (const p of path.slice(0, -1)) o = o[p]; o[path[path.length - 1]] = v; setT(n); };
  const save = async () => {
    setErr(null);
    try {
      if (design.isNew) await api('/design-systems', { body: { name: meta.name, description: meta.description, tokens: t } });
      else await api(`/design-systems/${design.id}`, { method: 'PATCH', body: { name: meta.name, description: meta.description, tokens: t } });
      onSaved();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const inkOnPaper = contrast(t.palette.ink, t.palette.paper);
  return (
    <Modal title={design.isNew ? 'New design system' : `Edit ${design.name}`} wide onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={meta.name.trim().length < 2} onClick={save}>{design.isNew ? 'Create' : 'Save'}</button></>}>
      <FontFaces fonts={fontList} />
      <div className="studio">
        <div className="studio-form">
          <div className="form">
            <label className="f">Name<input value={meta.name} placeholder="e.g. Ocean Calm" onChange={(e) => setMeta({ ...meta, name: e.target.value })} /></label>
            <label className="f">Description<input value={meta.description} onChange={(e) => setMeta({ ...meta, description: e.target.value })} /></label>
            {design.isNew && <label className="f">Start from<select value={meta.basedOn} onChange={(e) => { const b = designs.data?.find((d) => d.id === e.target.value); setMeta({ ...meta, basedOn: e.target.value }); if (b) setT(structuredClone(b.tokens)); }}>{designs.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>}
          </div>
          <StudioTools tokens={t} setTokens={setT} designs={designs.data ?? []} pairings={pairings} onInfo={(m) => toast(m)} />
          <h3 style={{ marginTop: 12 }}>Colors</h3>
          <div className="form">{Object.entries(t.palette).map(([k, v]: any) => <label key={k} className="f">{label(k)}<input type="color" value={v} onChange={(e) => set(['palette', k], e.target.value)} /></label>)}</div>
          {inkOnPaper < 4.5 && <div className="banner warn" style={{ marginTop: 8 }}>Text may be hard to read: ink on paper is only {inkOnPaper.toFixed(1)} to 1 (4.5 or more reads well in print).</div>}
          <h3 style={{ marginTop: 12 }}>Type</h3>
          <div className="form">
            {(['heading', 'body', 'accent'] as const).map((k) => <label key={k} className="f">{label(k)} font<select value={t.fonts[k]} onChange={(e) => set(['fonts', k], e.target.value)}>{fontList.map((f) => <option key={f.id} value={f.id}>{f.family}</option>)}</select><span style={{ ...fontPreview(t.fonts[k]), fontSize: 18 }}>The quick brown fox</span></label>)}
            <label className="f">Base size (pt)<input type="number" step={0.5} min={7} max={16} value={t.baseSizePt} onChange={(e) => set(['baseSizePt'], Number(e.target.value))} /></label>
            <label className="f">Heading scale<input type="number" step={0.1} min={1.2} max={3.5} value={t.headingScale} onChange={(e) => set(['headingScale'], Number(e.target.value))} /></label>
          </div>
          <h3 style={{ marginTop: 12 }}>Layout</h3>
          <div className="form">
            <label className="f">Line weight (pt)<input type="number" step={0.1} min={0.25} max={2.5} value={t.lineWeightPt} onChange={(e) => set(['lineWeightPt'], Number(e.target.value))} /></label>
            <label className="f">Corner radius (pt)<input type="number" step={1} min={0} max={12} value={t.radiusPt} onChange={(e) => set(['radiusPt'], Number(e.target.value))} /></label>
            <label className="f">Ornament<select value={t.ornament} onChange={(e) => set(['ornament'], e.target.value)}>{ORNAMENTS.map((o) => <option key={o} value={o}>{label(o)}</option>)}</select></label>
            <label className="f">Density<select value={t.density} onChange={(e) => set(['density'], e.target.value)}>{DENSITIES.map((o) => <option key={o} value={o}>{label(o)}</option>)}</select></label>
            {(['top', 'right', 'bottom', 'left'] as const).map((k) => <label key={k} className="f">Margin {k} (mm)<input type="number" min={5} max={30} value={t.marginsMm[k]} onChange={(e) => set(['marginsMm', k], Number(e.target.value))} /></label>)}
          </div>
          {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
        </div>
        <LiveSample tokens={t} />
      </div>
    </Modal>
  );
}

/** The sample page, redrawn from the tokens on screen a moment after each change (owner: "live sample page"). */
function LiveSample({ tokens }: { tokens: any }) {
  const [url, setUrl] = useState<string | null>(null);
  const [state, setState] = useState<'idle' | 'drawing' | 'error'>('idle');
  const [msg, setMsg] = useState('');
  const key = JSON.stringify(tokens);
  useEffect(() => {
    let gone = false;
    setState('drawing');
    const timer = setTimeout(async () => {
      try {
        const res = await fetch('/api/design-systems/preview', { method: 'POST', headers: { 'content-type': 'application/json', 'x-daf-client': '1' }, body: JSON.stringify({ tokens }) });
        if (!res.ok) throw new Error(((await res.json().catch(() => null)) as any)?.error?.message ?? `${res.status} ${res.statusText}`);
        const blob = await res.blob();
        if (gone) return;
        setUrl((old) => { if (old) URL.revokeObjectURL(old); return URL.createObjectURL(blob); });
        setState('idle');
      } catch (e) {
        if (gone) return;
        setState('error');
        setMsg((e as Error).message);
      }
    }, 450);
    return () => { gone = true; clearTimeout(timer); };
  }, [key]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="studio-sample">
      <div className="small muted" style={{ marginBottom: 6 }}>Live sample page {state === 'drawing' ? '(drawing…)' : ''}</div>
      {url ? <img src={url} alt="Sample page in this design" className={state === 'drawing' ? 'stale' : ''} /> : <div className="sample-empty small muted">{state === 'error' ? '' : 'Drawing the sample…'}</div>}
      {state === 'error' && <div className="err small" style={{ marginTop: 6 }}>Could not draw the sample: {msg}</div>}
    </div>
  );
}

/** Generators: colours from one colour or a picture, font pairs, mix two designs, and remix (surprise me). */
function StudioTools({ tokens, setTokens, designs, pairings, onInfo }: { tokens: any; setTokens: (t: any) => void; designs: any[]; pairings: any[]; onInfo: (m: string) => void }) {
  const [base, setBase] = useState<string>(tokens.palette.primary);
  const [mood, setMood] = useState<Mood>('calm');
  const [mixA, setMixA] = useState('');
  const [mixB, setMixB] = useState('');
  const [busy, setBusy] = useState(false);
  const withPalette = (p: Palette) => setTokens({ ...structuredClone(tokens), palette: p });
  const withPairing = (pr: any) => setTokens({ ...structuredClone(tokens), fonts: { ...pr.fonts } });
  return (
    <details className="studio-tools" open>
      <summary><b>Studio tools</b> <span className="small muted">generate, borrow from a picture, mix and remix; nothing is saved until you press {'"'}Save{'"'}</span></summary>
      <div className="st-row">
        <span className="st-label">Colours from one colour</span>
        <input type="color" value={base} onChange={(e) => setBase(e.target.value)} aria-label="Base colour" />
        <select value={mood} onChange={(e) => setMood(e.target.value as Mood)} aria-label="Mood">{MOODS.map((m) => <option key={m.id} value={m.id}>{m.text}</option>)}</select>
        <button type="button" className="small" onClick={() => withPalette(paletteFrom(base, mood))}>Make the palette</button>
      </div>
      <div className="st-row">
        <span className="st-label">Colours from a picture</span>
        <input type="file" accept="image/*" disabled={busy} onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (!f) return;
          setBusy(true);
          try {
            const cols = await coloursFromPicture(f);
            if (!cols.length) { onInfo('No clear colours in that picture (it may be mostly white, black or grey).'); return; }
            setBase(cols[0]);
            withPalette(paletteFrom(cols[0], mood, cols[1] ? paletteFrom(cols[1], mood).primary : undefined));
            onInfo(`Palette made from ${cols.length} colour${cols.length === 1 ? '' : 's'} in the picture`);
          } catch (err) {
            onInfo((err as Error).message);
          } finally {
            setBusy(false);
          }
        }} />
        <span className="small muted">Read on this computer; the picture isn't uploaded or kept.</span>
      </div>
      <div className="st-row">
        <span className="st-label">Font pair</span>
        <select value="" onChange={(e) => { const pr = pairings.find((x) => x.id === e.target.value); if (pr) withPairing(pr); }} aria-label="Font pair"><option value="">Pick a pairing…</option>{pairings.map((p) => <option key={p.id} value={p.id}>{p.name} — {p.mood}</option>)}</select>
        <button type="button" className="small" disabled={!pairings.length} onClick={() => withPairing(pick(pairings))}>Surprise me</button>
      </div>
      <div className="st-row">
        <span className="st-label">Mix two designs</span>
        <select value={mixA} onChange={(e) => setMixA(e.target.value)} aria-label="Colours from"><option value="">Colours from…</option>{designs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <select value={mixB} onChange={(e) => setMixB(e.target.value)} aria-label="Fonts and layout from"><option value="">Fonts and layout from…</option>{designs.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select>
        <button type="button" className="small" disabled={!mixA || !mixB} onClick={() => { const a = designs.find((d) => d.id === mixA), b = designs.find((d) => d.id === mixB); if (a && b) setTokens({ ...structuredClone(b.tokens), palette: structuredClone(a.tokens.palette) }); }}>Mix</button>
      </div>
      <div className="st-row">
        <span className="st-label">Remix</span>
        <button type="button" className="small" onClick={() => {
          const n = structuredClone(tokens);
          const from = designs.length ? pick(designs).tokens.palette.primary : tokens.palette.primary;
          const [h, s, l] = hexToHsl(from);
          n.palette = paletteFrom(hslToHex(h + (Math.random() * 60 - 30), s, l), pick(MOODS).id);
          if (pairings.length) n.fonts = { ...pick(pairings).fonts };
          n.ornament = pick(ORNAMENTS);
          n.density = pick(DENSITIES);
          n.radiusPt = pick([0, 2, 4, 6, 8]);
          setTokens(n);
        }}>Surprise me (colours, fonts, ornament)</button>
        <span className="small muted">Press again for another; Cancel throws it all away.</span>
      </div>
    </details>
  );
}

function Audiences() {
  const st = useApi<any[]>('/audiences');
  const [f, setF] = useState({ name: '', description: '', tone: 'warm, practical', readingLevel: 'general', fontScale: 1, density: 'balanced', notes: '' });
  const toast = useToast();
  return (
    <div className="grid g2">
      <Card title="Audiences"><Async state={st}>{(list) => list.length === 0 ? <Empty title="No audiences yet">Add one on the right. An audience tells the AI who it is writing for, and sets text size and spacing.</Empty> : <table className="t"><tbody>{list.map((a) => <tr key={a.id}><td><b>{a.name}</b><div className="small muted">{a.description}</div></td><td className="small">{a.profile.tone} · {a.profile.readingLevel} · text ×{a.profile.fontScale}</td></tr>)}</tbody></table>}</Async></Card>
      <Card title="Add an audience">
        <div className="form">
          <label className="f">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="f">Description<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          <label className="f">Tone<input value={f.tone} onChange={(e) => setF({ ...f, tone: e.target.value })} /></label>
          <label className="f">Reading level<select value={f.readingLevel} onChange={(e) => setF({ ...f, readingLevel: e.target.value })}><option value="early-reader">Early reader</option><option value="general">General</option><option value="professional">Professional</option></select></label>
          <label className="f">Text size multiplier<input type="number" step={0.05} min={0.8} max={1.6} value={f.fontScale} onChange={(e) => setF({ ...f, fontScale: Number(e.target.value) })} /></label>
          <label className="f">Density<select value={f.density} onChange={(e) => setF({ ...f, density: e.target.value })}><option value="airy">Airy</option><option value="balanced">Balanced</option><option value="compact">Compact</option></select></label>
          <label className="f">Notes for content<input value={f.notes} onChange={(e) => setF({ ...f, notes: e.target.value })} /></label>
        </div>
        <div style={{ marginTop: 10 }}><ActionButton className="primary" onClick={async () => { await api('/audiences', { body: { name: f.name, description: f.description, profile: { tone: f.tone, readingLevel: f.readingLevel, fontScale: f.fontScale, density: f.density, notes: f.notes || f.description } } }); toast('Audience added'); st.reload(); }}>Add audience</ActionButton></div>
      </Card>
    </div>
  );
}

function Themes() {
  const st = useApi<any[]>('/themes');
  const [f, setF] = useState({ name: '', description: '', keywords: '', months: '' });
  const toast = useToast();
  return (
    <div className="grid g2">
      <Card title="Themes"><Async state={st}>{(list) => list.length ? <table className="t"><tbody>{list.map((t) => <tr key={t.id}><td><b>{t.name}</b><div className="small muted">{t.description}</div></td><td className="small">{t.keywords.join(', ')}{t.seasonal_months.length ? ` · months ${t.seasonal_months.join(', ')}` : ''}</td></tr>)}</tbody></table> : <Empty title="No themes yet">Add one on the right: a topic, its keywords and the months it sells in (11,12 for the holidays).</Empty>}</Async></Card>
      <Card title="Add a theme">
        <div className="form">
          <label className="f">Name<input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} /></label>
          <label className="f">Description<input value={f.description} onChange={(e) => setF({ ...f, description: e.target.value })} /></label>
          <label className="f">Keywords (comma separated)<input value={f.keywords} onChange={(e) => setF({ ...f, keywords: e.target.value })} /></label>
          <label className="f">Season months (e.g. 11,12)<input value={f.months} onChange={(e) => setF({ ...f, months: e.target.value })} /></label>
        </div>
        <div style={{ marginTop: 10 }}><ActionButton className="primary" onClick={async () => { await api('/themes', { body: { name: f.name, description: f.description, keywords: f.keywords.split(',').map((x) => x.trim()).filter(Boolean), seasonalMonths: f.months.split(',').map((x) => Number(x.trim())).filter((x) => x >= 1 && x <= 12) } }); toast('Theme added'); st.reload(); }}>Add theme</ActionButton></div>
      </Card>
    </div>
  );
}

function Categories() {
  const st = useApi<any[]>('/categories');
  return <Card title="Categories"><Async state={st}>{(list) => <table className="t"><tbody>{list.map((c) => <tr key={c.id}><td><b>{c.name}</b><div className="small muted">{c.description}</div></td><td className="right">{c.products} product(s)</td></tr>)}</tbody></table>}</Async></Card>;
}
