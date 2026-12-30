import { useEffect, useRef, useState } from 'react';
import { MADE_BY, MadeByBadge } from '../madeBy.tsx';
import { LicenseButton } from '../license.tsx';
import { IdeaButton } from '../ideas.tsx';
import { MARKETPLACES } from '../../../src/core/marketplaces.ts';
import { Link, useNavigate, useSearchParams } from 'react-router';
import { api, useApi, usePagedApi, errorText } from '../api.ts';
import { CompactList, CompactRow, PreviewButton, PreviewPane, usePreview } from '../compact.tsx';
import { AssetImg, Async, Empty, Modal, PageHead, Pill, Tabs, useToast } from '../ui.tsx';
import { OldPicturesNote } from '../records.tsx';
import { DrawPackButton } from '../spriteStudio.tsx';
import { ago, label } from '../format.ts';
import { PackBuilder } from './PackBuilder.tsx';
import { resumeDraftFor, usePackResume } from '../packDraft.tsx';
import { SamplePanel, newSeed } from './SamplePanel.tsx';
import { NotePicks } from '../NotePicks.tsx';

export function Library() {
  const [sp, setSp] = useSearchParams();
  const [q, setQ] = useState(sp.get('q') ?? '');
  const type = sp.get('type') ?? '';
  const versionStatus = sp.get('versionStatus') ?? '';
  const status = sp.get('status') ?? 'active';
  const madeBy = sp.get('madeBy') ?? '';
  const qs = new URLSearchParams({ ...(type && { type }), ...(versionStatus && { versionStatus }), ...(status && { status }), ...(madeBy && { madeBy }), ...(sp.get('q') && { q: sp.get('q')! }) });
  // Gallery unless the address asks for a list or carries a filter (links from the Dashboard do).
  const filtered = !!(type || versionStatus || madeBy || sp.get('q') || (sp.get('status') && sp.get('status') !== 'active'));
  const view = sp.get('view') === 'gallery' ? 'gallery' : sp.get('view') === 'list' || filtered ? 'list' : 'gallery';
  const state = usePagedApi<any>(view === 'list' ? `/products?${qs}` : null, { poll: 8000 });
  const preview = usePreview();
  const types = useApi<any[]>('/product-types');
  const [creating, setCreating] = useState(!!sp.get('new'));
  // The menu's New product button is a link to ?new=1, so it has to work when you're already on this page too.
  const asked = sp.get('new');
  useEffect(() => { if (asked) setCreating(true); }, [asked]);
  const [packing, setPacking] = useState(sp.get('pack') === '1' || !!resumeDraftFor('/library'));
  usePackResume(() => setPacking(true));
  const nav = useNavigate();
  const update = (k: string, v: string) => { const n = new URLSearchParams(sp); if (v) n.set(k, v); else n.delete(k); n.delete('new'); n.delete('preset'); n.delete('newCategory'); setSp(n); };
  return (
    <div className="page">
      <PageHead page="/library" actions={<><IdeaButton /><DrawPackButton /><button onClick={() => setPacking(true)}>Build a pack</button><button className="primary" onClick={() => setCreating(true)}>New product</button></>} />
      <OldPicturesNote />
      <Sections types={types.data ?? []} status={status} value={type} onPick={(t) => update('type', t)} />
      <div className="row" style={{ marginBottom: 14 }}>
        <span className="view-switch" role="group" aria-label="View">
          <button className={view === 'gallery' ? 'on' : ''} aria-pressed={view === 'gallery'} onClick={() => update('view', 'gallery')}>Gallery</button>
          <button className={view === 'list' ? 'on' : ''} aria-pressed={view === 'list'} onClick={() => update('view', 'list')}>List</button>
        </span>
      </div>
      {view === 'gallery' ? <Spread types={types.data ?? []} onList={() => update('view', 'list')} /> : (<>
      <div className="row" style={{ marginBottom: 14 }}>
        <form onSubmit={(e) => { e.preventDefault(); update('q', q); }} className="row"><input placeholder="Search titles…" value={q} onChange={(e) => setQ(e.target.value)} /><button>Search</button></form>
        <select value={versionStatus} onChange={(e) => update('versionStatus', e.target.value)} aria-label="Version status"><option value="">Any production status</option>{['in_progress', 'ready', 'approved', 'qa_failed', 'failed', 'rejected'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select>
        <select value={madeBy} onChange={(e) => update('madeBy', e.target.value)} aria-label="Made by" title="Who made it: worked out from what made its text and artwork"><option value="">Made by anyone</option>{(['ai', 'app', 'human'] as const).map((m) => <option key={m} value={m}>{MADE_BY[m].icon} {MADE_BY[m].label}</option>)}</select>
        <select value={status} onChange={(e) => update('status', e.target.value)} aria-label="Product status"><option value="active">Active</option><option value="archived">Archived</option><option value="retired">Retired</option><option value="">All</option></select>
      </div>
      <Async state={state}>{(d) => d.items.length === 0 ? (
        <Empty title="No products here yet" action={<button className="primary" onClick={() => setCreating(true)}>Create a product</button>}>Create one directly, make one from something on Ideas, or let a production plan make them.</Empty>
      ) : (
        <>
          <CompactList total={d.total} shown={d.items.length} onMore={state.more} noun="products">
            {d.items.map((p: any) => (
              <CompactRow key={p.id}
                main={<Link to={`/products/${p.id}`}><b>{p.title}</b></Link>}
                sub={<>{types.data?.find((t) => t.id === p.product_type)?.name ?? p.product_type} · v{p.version_no}{p.category ? ` · ${p.category}` : ''} · updated {ago(p.updated_at)}</>}
                actions={<><MadeByBadge value={p.made_by} /><Pill value={p.version_status} />{p.qa_status !== 'pending' && <Pill value={p.qa_status} text={`QA ${label(p.qa_status)}`} />}{p.published > 0 && <Pill value="published_manual" text="Published" />}<PreviewButton open={preview.open === p.id} disabled={!p.thumb} onClick={() => preview.toggle(p.id)} /></>}>
                {preview.open === p.id && <PreviewPane assets={[p.thumb]} alt={`${p.title} preview`} />}
              </CompactRow>
            ))}
          </CompactList>
        </>
      )}</Async>
      </>)}
      {packing && <PackBuilder initial={(sp.get('picks') ?? '').split(',').filter(Boolean)} onClose={() => { setPacking(false); if (sp.has('pack') || sp.has('picks')) { const n = new URLSearchParams(sp); n.delete('pack'); n.delete('picks'); setSp(n); } }} onDone={(id) => { setPacking(false); nav(`/products/${id}`); }} />}
      {creating && <NewProductModal startCategory={sp.get('newCategory') ?? ''} startPreset={sp.get('preset') ?? ''} startType={sp.get('new') !== '1' ? sp.get('new') ?? '' : ''} onClose={() => { setCreating(false); update('new', ''); }} />}
    </div>
  );
}

/**
 * Sections (owner, 2026-12-05: "product library sections per product type, including new types"): one chip per
 * product type that has products, biggest first, with its count. Types with nothing yet (a new one included) sit
 * behind "+ N more", so a type you just added is never missing from the list.
 */
function Sections({ types, status, value, onPick }: { types: any[]; status: string; value: string; onPick: (type: string) => void }) {
  const st = useApi<any[]>(`/products/sections?status=${encodeURIComponent(status)}`, { poll: 30000 });
  const rows = st.data ?? [];
  const name = (id: string) => types.find((t) => t.id === id)?.name ?? label(id);
  const total = rows.reduce((a, r) => a + r.total, 0);
  const empty = types.filter((t) => !rows.some((r) => r.type === t.id));
  return (
    <div className="sections" role="group" aria-label="Product type sections">
      <button type="button" className={`chip${value ? '' : ' on'}`} aria-pressed={!value} onClick={() => onPick('')}>All types <span className="n">{total}</span></button>
      {rows.map((r) => (
        <button key={r.type} type="button" className={`chip${value === r.type ? ' on' : ''}`} aria-pressed={value === r.type} onClick={() => onPick(r.type)}
          title={`${r.total} ${name(r.type)}: ${r.ai} AI-made, ${r.app} app-made, ${r.human} human-made`}>
          {name(r.type)} <span className="n">{r.total}</span>
        </button>
      ))}
      {empty.length > 0 && (
        <details>
          <summary>+ {empty.length} type{empty.length === 1 ? '' : 's'} with nothing yet</summary>
          <div className="sections" style={{ marginTop: 6 }}>
            {empty.map((t) => <button key={t.id} type="button" className={`chip${value === t.id ? ' on' : ''}`} onClick={() => onPick(t.id)}>{t.name} <span className="n">0</span></button>)}
          </div>
        </details>
      )}
    </div>
  );
}

/** The gallery: the last 5 product types with approved work, the 4 newest approved items of each. */
function Spread({ types, onList }: { types: any[]; onList: () => void }) {
  const st = useApi<any[]>('/products/spread?types=5&per=4', { poll: 30000 });
  return (
    <Async state={st}>{(lanes) => lanes.length === 0 ? (
      <Empty title="Nothing approved yet" action={<button onClick={onList}>Show the full list</button>}>The gallery shows your newest approved work: the last 5 types you made, 4 of each. Approve products in Review and they show up here.</Empty>
    ) : (
      <>
        <p className="muted small" style={{ marginTop: 0 }}>Your newest approved work: the last {lanes.length} type{lanes.length === 1 ? '' : 's'} you made, up to 4 of each. <button className="small" onClick={onList}>See everything as a list</button></p>
        {lanes.map((l) => (
          <section key={l.type} className="lane">
            <h3>{types.find((t) => t.id === l.type)?.name ?? label(l.type)} <span className="small muted">{l.total} approved</span></h3>
            <div className="product-cards">
              {l.items.map((p: any) => (
                <Link key={p.id} to={`/products/${p.id}`} className="pcard">
                  <div className="img">{p.thumb ? <AssetImg id={p.thumb} thumb={200} alt={`${p.title} preview`} /> : <span className="muted small">No preview</span>}</div>
                  <div className="body">
                    <div className="title">{p.title}</div>
                    <div className="small muted">v{p.version_no}{p.category ? ` · ${p.category}` : ''} · {ago(p.created_at)}</div>
                  </div>
                </Link>
              ))}
            </div>
          </section>
        ))}
      </>
    )}</Async>
  );
}

type ParamField = { options?: Array<string | number>; min?: number; max?: number };
type ParamChoice = { values: string[]; multi: boolean; allowCustom: boolean; note?: string; labels?: Record<string, string>; groupOf?: Record<string, string>; emptyText?: string };
type OptionGroup = { id: string; label: string; keys: string[] };

/**
 * A product type's own settings (owner, 2026-12-05): on tabs by what they change, each with a one-line hint, and
 * pick-lists as chips where the type has a known list of ingredients. Only the chosen type's settings appear.
 */
export function ParamsEditor({ value, onChange, defaults, fields = {}, groups, hints = {}, choices = {} }: { value: Record<string, any>; onChange: (v: Record<string, any>) => void; defaults: Record<string, any>; fields?: Record<string, ParamField>; groups?: OptionGroup[]; hints?: Record<string, string>; choices?: Record<string, ParamChoice> }) {
  const keys = [...new Set([...Object.keys(defaults), ...Object.keys(choices)])].filter((k) => k !== 'members');
  const tabs = (groups ?? []).map((g) => ({ ...g, keys: g.keys.filter((k) => keys.includes(k)) })).filter((g) => g.keys.length);
  const [tab, setTab] = useState(tabs[0]?.id ?? '');
  if (!keys.length) return <p className="muted small">This product type has no settings.</p>;
  const current = tabs.find((t) => t.id === tab) ?? tabs[0];
  const shown = current ? current.keys : keys;
  return (
    <div>
      {tabs.length > 1 && <Tabs tabs={tabs.map((t) => ({ id: t.id, label: `${t.label} (${t.keys.length})` }))} value={current?.id ?? ''} onChange={setTab} />}
      <div className="form">
        {shown.map((k) => <ParamField key={k} k={k} value={value} defaults={defaults} fd={fields[k] ?? {}} hint={hints[k]} choice={choices[k]} onChange={onChange} />)}
      </div>
    </div>
  );
}

function ParamField({ k, value, defaults, fd, hint, choice, onChange }: { k: string; value: Record<string, any>; defaults: Record<string, any>; fd: ParamField; hint?: string; choice?: ParamChoice; onChange: (v: Record<string, any>) => void }) {
  const d = defaults[k];
  const v = value[k] ?? d;
  const name = label(k.replace(/([A-Z])/g, ' $1').toLowerCase());
  const [custom, setCustom] = useState('');
  const help = hint ? <span className="small muted field-hint">{hint}</span> : null;
  if (choice?.multi) {
    const picked: string[] = Array.isArray(v) ? v : [];
    const all = [...choice.values, ...picked.filter((p) => !choice.values.includes(p))];
    const toggle = (x: string) => onChange({ ...value, [k]: picked.includes(x) ? picked.filter((p) => p !== x) : [...picked, x] });
    return (
      <div className="f" style={{ gridColumn: '1 / -1' }}>
        <span>{name} {help}</span>
        {(() => {
          const chip = (x: string) => <button key={x} type="button" className={`chip${picked.includes(x) ? ' on' : ''}`} aria-pressed={picked.includes(x)} onClick={() => toggle(x)}>{choice.labels?.[x] ?? x}</button>;
          if (!choice.groupOf) return <div className="chips">{all.map(chip)}</div>;
          const heads = [...new Set(all.map((x) => choice.groupOf![x] ?? 'Other'))];
          return heads.map((h) => <div key={h} style={{ marginTop: 6 }}><div className="small muted">{h}</div><div className="chips">{all.filter((x) => (choice.groupOf![x] ?? 'Other') === h).map(chip)}</div></div>);
        })()}
        {choice.allowCustom && <div className="row" style={{ marginTop: 6 }}><input value={custom} placeholder="Add your own…" maxLength={30} onChange={(e) => setCustom(e.target.value)} /><button type="button" className="small" disabled={custom.trim().length < 2} onClick={() => { toggle(custom.trim()); setCustom(''); }}>Add</button></div>}
        <span className="small muted">{picked.length ? `${picked.length} picked.` : choice.emptyText ?? 'None picked: the usual set is used.'} {choice.note ?? ''} {picked.length > 0 && <button type="button" className="linkish small" onClick={() => onChange({ ...value, [k]: undefined })}>Use the usual set</button>}</span>
      </div>
    );
  }
  if (choice) {
    return (
      <label className="f">{name} {help}
        <input list={`choices-${k}`} value={v ?? ''} placeholder="Pick or type your own" onChange={(e) => onChange({ ...value, [k]: e.target.value === '' ? undefined : e.target.value })} />
        <datalist id={`choices-${k}`}>{choice.values.map((x) => <option key={x} value={x} />)}</datalist>
        {choice.note && <span className="small muted">{choice.note}</span>}
      </label>
    );
  }
  if (fd.options) return <label className="f">{name} {help}<select value={String(v)} onChange={(e) => { const o = fd.options!.find((x) => String(x) === e.target.value); onChange({ ...value, [k]: o }); }}>{fd.options.map((o) => <option key={String(o)} value={String(o)}>{typeof o === 'string' ? label(o) : k === 'weekStart' ? (o === 0 ? 'Sunday' : 'Monday') : k === 'pixelScale' ? `${o}× (${16 * Number(o)} px)` : o}</option>)}</select></label>;
  if (typeof d === 'boolean') return <label className="check"><input type="checkbox" checked={!!v} onChange={(e) => onChange({ ...value, [k]: e.target.checked })} />{name} {help}</label>;
  if (typeof d === 'number') return <label className="f">{name} {help}<input type="number" min={fd.min} max={fd.max} value={v} onChange={(e) => onChange({ ...value, [k]: e.target.value === '' ? undefined : Number(e.target.value) })} /></label>;
  if (typeof d === 'string') return <label className="f">{name} {help}<input value={v} onChange={(e) => onChange({ ...value, [k]: e.target.value })} /></label>;
  return <label className="f">{name} (JSON) {help}<input value={JSON.stringify(v)} onChange={(e) => { try { onChange({ ...value, [k]: JSON.parse(e.target.value) }); } catch { /* keep typing */ } }} /></label>;
}

type Fonts = { heading: string; body: string; accent: string };
type VariationValue = { key: string; text: string; body: Record<string, unknown> };

/** Loads every bundled font under a preview name so font choices can be shown in their own face. */
export function FontFaces({ fonts }: { fonts: { id: string }[] }) {
  return <style>{fonts.map((f) => `@font-face{font-family:'daf-${f.id}';src:url(/api/fonts/${f.id}/sample.woff2) format('woff2');font-display:swap}`).join('\n')}</style>;
}

export function fontPreview(id: string, fallback = 'sans-serif') {
  return { fontFamily: `'daf-${id}', ${fallback}` };
}

const ARTWORK_NOTE: Record<string, string> = { none: 'Layout only, no artwork', procedural: 'Pattern artwork made by the app, no AI needed', 'ai-image': 'AI-drawn pictures, needs an image key', imported: 'Your imported images (make these from Imports)' };

function NewProductModal({ onClose, startPreset = '', startType = '', startCategory = '' }: { onClose: () => void; startPreset?: string; startType?: string; startCategory?: string }) {
  const types = useApi<any[]>('/product-types');
  const designs = useApi<any[]>('/design-systems');
  const audiences = useApi<any[]>('/audiences');
  const themes = useApi<any[]>('/themes');
  const presets = useApi<any[]>('/presets');
  const fontsApi = useApi<any>('/fonts');
  const settingsApi = useApi<any>('/settings');
  const secrets = useApi<any>('/secrets');
  const nav = useNavigate();
  const toast = useToast();
  // A "Produce more …" suggestion accepted on Analytics opens the form on its category (owner, 2026-12-09).
  const [category, setCategory] = useState(startCategory);
  const [typeId, setTypeId] = useState(startType);
  // Opened from Templates → Your product types → Make one: that type, in its category.
  useEffect(() => { const t = startType && types.data?.find((x) => x.id === startType); if (t) setCategory(t.category); }, [types.data, startType]);
  const [params, setParams] = useState<Record<string, any>>({});
  const [briefAll, setBriefAll] = useState('');
  const [f, setF] = useState({ title: '', designSystemId: '', audienceId: '', themeId: '', size: 'letter', orientation: 'portrait', grayscale: false, marketplaces: ['etsy'] as string[], brief: '', customer: '', problem: '', differentiation: '', licenseTier: 'personal' });
  // Start from the defaults in Settings → General → New product defaults (owner, 2026-12-05), once, before any choice is made.
  const [defaultsApplied, setDefaultsApplied] = useState(false);
  useEffect(() => {
    const d = settingsApi.data?.settings?.productDefaults;
    if (!d || defaultsApplied) return;
    setDefaultsApplied(true);
    setF((cur) => ({ ...cur, size: d.paperSize, orientation: d.orientation, grayscale: d.grayscale, designSystemId: d.designSystemId || cur.designSystemId, audienceId: d.audienceId || cur.audienceId, marketplaces: d.marketplaces?.length ? d.marketplaces : cur.marketplaces, licenseTier: d.licenseTier }));
  }, [settingsApi.data, defaultsApplied]);
  const [presetId, setPresetId] = useState('');
  // The seed shown in Try it first. Creating the product with the same seed gives it the designs that were previewed.
  const [seed, setSeed] = useState(newSeed);
  const [pairing, setPairing] = useState('');
  const [custom, setCustom] = useState<Fonts>({ heading: 'playfair-display', body: 'lora', accent: 'playfair-display' });
  const [axis, setAxis] = useState('');
  const [picked, setPicked] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const type = types.data?.find((t) => t.id === typeId);
  useEffect(() => { if (presetId) { setPresetId(''); return; } setParams({}); setAxis(''); setPicked([]); }, [typeId]);
  useEffect(() => setPicked([]), [axis]);

  const fontList: any[] = fontsApi.data?.fonts ?? [];
  const pairings: any[] = fontsApi.data?.pairings ?? [];
  const fonts: Fonts | null = pairing === 'custom' ? custom : pairings.find((p) => p.id === pairing)?.fonts ?? null;
  const baseDesign = designs.data?.find((d) => d.id === f.designSystemId);
  const shownFonts: Fonts | null = fonts ?? baseDesign?.tokens.fonts ?? null;
  const imageKeyMissing = secrets.data && !secrets.data.secrets.find((s: any) => s.name === 'openai_api_key')?.configured;

  const [presetGroup, setPresetGroup] = useState('');
  const categories = [...new Set((types.data ?? []).filter((t) => t.id !== 'bundle' && !t.importOnly).map((t) => t.category as string))];
  const kinds = (types.data ?? []).filter((t) => t.id !== 'bundle' && !t.importOnly && t.category === category);

  // Values a bulk variation can take along each axis this product type supports.
  const axisValues = (a: string): VariationValue[] => {
    if (a === 'design') return (designs.data ?? []).filter((d) => d.id !== f.designSystemId).map((d) => ({ key: d.id, text: d.name, body: { designSystemId: d.id, ...(fonts && { fonts }) } }));
    if (a === 'fonts') return pairings.filter((p) => p.id !== pairing).map((p) => ({ key: p.id, text: p.name, body: { fonts: p.fonts } }));
    if (a === 'audience') return (audiences.data ?? []).filter((x) => x.id !== f.audienceId).map((x) => ({ key: x.id, text: x.name, body: { audienceId: x.id } }));
    if (a === 'theme') return (themes.data ?? []).filter((x) => x.id !== f.themeId).map((x) => ({ key: x.id, text: x.name, body: { themeId: x.id } }));
    if (a === 'paper') return ['letter', 'a4', 'a5', 'half-letter', 'legal'].filter((s) => s !== f.size).map((s) => ({ key: s, text: label(s), body: { paper: { size: s } } }));
    if (a === 'seed') return [2, 3, 4, 5, 6].map((n) => ({ key: String(n), text: `${n} more, each with new random artwork`, body: { newSeed: true, count: n } }));
    const opts = type?.paramFields?.[a]?.options as Array<string | number> | undefined;
    const current = params[a] ?? type?.defaultParams?.[a];
    return (opts ?? []).filter((o) => o !== current).map((o) => ({ key: String(o), text: typeof o === 'string' ? label(o) : a === 'weekStart' ? (o === 0 ? 'Sunday start' : 'Monday start') : String(o), body: { params: { [a]: o } } }));
  };
  const axes: string[] = type ? [...(type.variationAxes as string[]).includes('design') ? ['fonts'] : [], ...(type.variationAxes as string[])].filter((a) => axisValues(a).length > 0) : [];
  const AXIS_NAMES: Record<string, string> = { design: 'Design system', fonts: 'Font pairing', seed: 'New random artwork', paper: 'Paper size' };
  const chosen = axis ? axisValues(axis).filter((v) => picked.includes(v.key)) : [];
  const extraCount = axis === 'seed' ? Number(chosen[0]?.body.count ?? 0) : chosen.length;

  // A preset fills the whole form in one go. Anything it names that doesn't exist any more is left blank.
  const applyPreset = (pr: any) => {
    const t = types.data?.find((x) => x.id === pr.productType);
    if (!t) return;
    const idOf = (list: any[] | null | undefined, name?: string) => (name ? list?.find((x) => x.name === name)?.id ?? '' : '');
    if (t.id !== typeId) setPresetId(pr.id);
    setCategory(t.category);
    setTypeId(t.id);
    setParams({ ...(pr.params ?? {}) });
    setAxis('');
    setPicked([]);
    setPairing('');
    setF((cur) => ({ ...cur, title: '', designSystemId: idOf(designs.data, pr.designSystem), audienceId: idOf(audiences.data, pr.audience), themeId: idOf(themes.data, pr.theme), size: pr.paper?.size ?? 'letter', orientation: pr.paper?.orientation ?? 'portrait', grayscale: pr.paper?.grayscale ?? false, brief: pr.brief ?? '', customer: '', problem: '', differentiation: '', licenseTier: 'personal' }));
  };

  // A mission's TRY IT link (/library?new=1&preset=id) opens the form with that preset already applied, once everything it names has loaded.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || !startPreset || !presets.data || !types.data || !designs.data || !audiences.data || !themes.data) return;
    started.current = true;
    const pr = presets.data.find((x) => x.id === startPreset);
    if (pr) applyPreset(pr);
  }, [startPreset, presets.data, types.data, designs.data, audiences.data, themes.data]);

  const submit = async () => {
    setBusy(true);
    setErr(null);
    try {
      const r = await api('/products', { body: { productType: typeId, title: f.title || undefined, params, designSystemId: f.designSystemId || undefined, audienceId: f.audienceId || null, themeId: f.themeId || null, paper: { size: f.size, orientation: f.orientation, grayscale: f.grayscale }, marketplaces: f.marketplaces, ...(briefAll.trim() && { brief: briefAll.trim() }), ...((f.customer.trim() || f.problem.trim() || f.differentiation.trim()) && { briefFields: { customer: f.customer.trim() || undefined, problem: f.problem.trim() || undefined, differentiation: f.differentiation.trim() || undefined } }), licenseTier: f.licenseTier, ...(fonts && { fonts }), seed } });
      const bodies = axis === 'seed' ? Array.from({ length: extraCount }, () => ({ newSeed: true })) : chosen.map((v) => v.body);
      // The product is saved and queued: go to it now. Variations are asked for in the background, so the form never
      // holds you up while they are sent (owner, 2026-12-05: "don't lose ideas or steam").
      toast(bodies.length ? `Production started. ${bodies.length} variation${bodies.length === 1 ? '' : 's'} on the way.` : 'Production started');
      nav(`/products/${r.productId}`);
      if (bodies.length) {
        void Promise.allSettled(bodies.map((body) => api(`/products/${r.productId}/variations`, { body: { ...body, marketplaces: f.marketplaces } }))).then((res) => {
          const failed = res.filter((x): x is PromiseRejectedResult => x.status === 'rejected');
          if (failed.length) toast(`${failed.length} variation(s) could not be made: ${errorText(failed[0].reason)}`, 'bad');
          else toast(`All ${res.length} variation${res.length === 1 ? '' : 's'} queued`);
        });
      }
    } catch (e) {
      setErr(errorText(e));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal title="New product" onClose={onClose} wide footer={<><button onClick={onClose}>Cancel</button><button className="primary" disabled={!typeId || busy} onClick={submit}>{busy && <span className="spinner" />}{extraCount ? `Create ${extraCount + 1} products` : 'Create and start production'}</button></>}>
      <FontFaces fonts={fontList} />
      <Async state={types}>{() => (
        <div className="stack">
          {(presets.data ?? []).length > 0 && <>
            <h3>Quick start (optional)</h3>
            <p className="small muted" style={{ margin: 0 }}>One click fills in the kind, audience, design, settings and brief below. Change anything you like before you press Create.</p>
            {/* Grouped so a long list of starting points stays short: pick a group, or All. */}
            <div className="chips"><button className={`chip${!presetGroup ? ' on' : ''}`} onClick={() => setPresetGroup('')}>All</button>{[...new Set((presets.data ?? []).map((pr: any) => pr.group as string))].map((g) => <button key={g} className={`chip${g === presetGroup ? ' on' : ''}`} onClick={() => setPresetGroup(g)}>{g}</button>)}</div>
            <div className="chips">{(presets.data ?? []).filter((pr: any) => !presetGroup || pr.group === presetGroup).map((pr: any) => <button key={pr.id} className="chip" title={`${pr.group}${pr.brief ? ' · ' + pr.brief : ''}`} onClick={() => applyPreset(pr)}>{pr.name}</button>)}</div>
          </>}
          <h3>1. What are you making?</h3>
          <div className="chips">{categories.map((c) => <button key={c} className={`chip${c === category ? ' on' : ''}`} onClick={() => { setCategory(c); setTypeId(''); }}>{c}</button>)}</div>
          {category && <>
            <h3>2. Which kind?</h3>
            <div className="choices">{kinds.map((t) => (
              <button key={t.id} className={`choice${t.id === typeId ? ' on' : ''}`} onClick={() => setTypeId(t.id)}>
                <b>{t.name}</b>
                <span className="small muted">{t.description}</span>
                <span className="row" style={{ gap: 4 }}>
                  <Pill value={t.artwork === 'ai-image' ? 'pending' : 'ready'} text={ARTWORK_NOTE[t.artwork] ?? t.artwork} />
                  {t.aiContent && <Pill value="closed" text="AI writes text if a key is set" />}
                </span>
              </button>
            ))}</div>
          </>}
          {type && (
            <>
              {type.artwork === 'ai-image' && imageKeyMissing && <div className="banner warn">This kind needs an OpenAI image key (Settings → AI), and none is set, so production will fail. {kinds.some((k) => k.artwork === 'procedural') && 'The pattern option above works without any key.'}</div>}
              <h3>3. Look and feel</h3>
              <div className="form">
                <label className="f">Title (optional)<input value={f.title} placeholder="Generated from the settings if left blank" onChange={(e) => setF({ ...f, title: e.target.value })} /></label>
                <label className="f">Design system<select value={f.designSystemId} onChange={(e) => setF({ ...f, designSystemId: e.target.value })}><option value="">Template default</option>{designs.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select><span className="field-help"><Link to="/templates?tab=designs">Make your own design system</Link></span></label>
                <label className="f">Fonts<select value={pairing} onChange={(e) => setPairing(e.target.value)}>
                    <option value="">Design system default</option>
                    <optgroup label="── Everyday readable ───────────────">
                      {pairings.filter((p: any) => !p.colorable && !['bungee-fill','outline-letters','inline-pop','roman-elegance','pixel-retro'].includes(p.id)).map((p: any) => <option key={p.id} value={p.id}>{p.name} — {p.mood}</option>)}
                    </optgroup>
                    <optgroup label="── Bold display (color-in friendly) ─">
                      {pairings.filter((p: any) => p.colorable && !['bungee-fill','outline-letters','inline-pop','roman-elegance','pixel-retro'].includes(p.id)).map((p: any) => <option key={p.id} value={p.id}>🎨 {p.name} — {p.mood}</option>)}
                    </optgroup>
                    <optgroup label="── Hollow / outline (letter coloring) ─">
                      {pairings.filter((p: any) => ['bungee-fill','outline-letters','inline-pop'].includes(p.id)).map((p: any) => <option key={p.id} value={p.id}>⬜ {p.name} — {p.mood}</option>)}
                    </optgroup>
                    <optgroup label="── Decorative & specialty ────────────">
                      {pairings.filter((p: any) => ['roman-elegance','pixel-retro'].includes(p.id)).map((p: any) => <option key={p.id} value={p.id}>✦ {p.name} — {p.mood}</option>)}
                    </optgroup>
                    <option value="custom">Pick fonts myself…</option>
                  </select></label>
                {pairing === 'custom' && (['heading', 'body', 'accent'] as const).map((k) => <label key={k} className="f">{label(k)} font<select value={custom[k]} onChange={(e) => setCustom({ ...custom, [k]: e.target.value })}>
                    <optgroup label="Body &amp; UI">
                      {fontList.filter((x: any) => x.category === 'body').map((x: any) => <option key={x.id} value={x.id}>{x.family}</option>)}
                    </optgroup>
                    <optgroup label="Friendly / Rounded">
                      {fontList.filter((x: any) => x.category === 'friendly').map((x: any) => <option key={x.id} value={x.id}>{x.family}</option>)}
                    </optgroup>
                    <optgroup label="Handwritten &amp; Script">
                      {fontList.filter((x: any) => x.category === 'handwritten').map((x: any) => <option key={x.id} value={x.id}>{x.family}</option>)}
                    </optgroup>
                    <optgroup label="🎨 Bold Display (color-in)">
                      {fontList.filter((x: any) => x.category === 'display-bold').map((x: any) => <option key={x.id} value={x.id}>{x.family}</option>)}
                    </optgroup>
                    <optgroup label="🎨 Blocky / Impact (color-in)">
                      {fontList.filter((x: any) => x.category === 'blocky').map((x: any) => <option key={x.id} value={x.id}>{x.family}</option>)}
                    </optgroup>
                    <optgroup label="⬜ Hollow / Outline (letter coloring)">
                      {fontList.filter((x: any) => x.category === 'hollow').map((x: any) => <option key={x.id} value={x.id}>{x.family}</option>)}
                    </optgroup>
                    <optgroup label="✦ Decorative &amp; Specialty">
                      {fontList.filter((x: any) => x.category === 'decorative').map((x: any) => <option key={x.id} value={x.id}>{x.family}</option>)}
                    </optgroup>
                  </select></label>)}
                <label className="f">Audience<select value={f.audienceId} onChange={(e) => setF({ ...f, audienceId: e.target.value })}><option value="">General</option>{audiences.data?.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
                <label className="f">Theme<select value={f.themeId} onChange={(e) => setF({ ...f, themeId: e.target.value })}><option value="">None</option>{themes.data?.map((t) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
                <label className="f">Paper size<select value={f.size} onChange={(e) => setF({ ...f, size: e.target.value })}>{['letter', 'a4', 'a5', 'half-letter', 'legal'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
                <label className="f">Orientation<select value={f.orientation} onChange={(e) => setF({ ...f, orientation: e.target.value })}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
                <label className="f">License<select value={f.licenseTier} onChange={(e) => setF({ ...f, licenseTier: e.target.value })}><option value="personal">Personal use</option><option value="classroom">Classroom use</option><option value="commercial">Commercial use</option></select><span className="field-help">Which license comes in the download. <LicenseButton tier={f.licenseTier} className="linkish">Read it</LicenseButton></span></label>
                <label className="f">Who it is for (optional)<input maxLength={200} value={f.customer} placeholder="e.g. College students juggling four classes" onChange={(e) => setF({ ...f, customer: e.target.value })} /></label>
                <label className="f">The problem it solves (optional)<input maxLength={200} value={f.problem} placeholder="e.g. Missed deadlines" onChange={(e) => setF({ ...f, problem: e.target.value })} /></label>
                <label className="f">What makes it different (optional)<input maxLength={200} value={f.differentiation} placeholder="e.g. Shows which assignment to do first" onChange={(e) => setF({ ...f, differentiation: e.target.value })} /></label>
                <div className="bo-picks" style={{ gridColumn: '1 / -1' }}><NotePicks ask={(avoid) => api('/products/picks', { body: { productType: typeId, title: f.title || undefined, designSystemId: f.designSystemId || undefined, avoid } })} resetKey={typeId} max={600} hint="e.g. Keep the habits countable and kind. Nothing about weight loss." own={f.brief} setOwn={(v) => setF((cur) => ({ ...cur, brief: v }))} onChange={setBriefAll} /><span className="field-help">Wording instructions the AI follows when it writes the text on the pages and the shop listing. It does not change the layout.</span></div>
                <label className="check"><input type="checkbox" checked={f.grayscale} onChange={(e) => setF({ ...f, grayscale: e.target.checked })} />Ink-saver grayscale</label>
              </div>
              {shownFonts && <div className="font-sample">
                <div style={{ ...fontPreview(shownFonts.heading, 'serif'), fontSize: 26 }}>{f.title || type.name}</div>
                <div style={{ ...fontPreview(shownFonts.body), fontSize: 14 }}>Body text looks like this. Plan your week, track habits, and stay on budget.</div>
                <div style={{ ...fontPreview(shownFonts.accent, 'cursive'), fontSize: 16 }}>Accent: notes & labels</div>
                {pairings.find((p: any) => p.id === pairing)?.colorable && <div className="small" style={{ color: 'var(--accent)', marginTop: 4 }}>🎨 Heading font has thick / hollow strokes — great for letter coloring-in art</div>}
                {!fonts && <div className="small muted">These are the fonts of {baseDesign?.name ?? 'the template default design system'}.</div>}
              </div>}
              <h3>4. Settings for {type.name}</h3>
              <ParamsEditor key={type.id} defaults={type.defaultParams} fields={type.paramFields} groups={type.optionGroups} hints={type.paramHints} choices={type.paramChoices} value={params} onChange={setParams} />
              <SamplePanel type={type} form={f} seed={seed} setSeed={setSeed} params={params} setParams={setParams} />
              {axes.length > 0 && <>
                <h3>5. Also make variations (optional)</h3>
                <p className="small muted" style={{ margin: 0 }}>Each variation is its own product, made from the same settings with one thing changed. They all go to Review like any other product.</p>
                <div className="form">
                  <label className="f">Vary by<select value={axis} onChange={(e) => setAxis(e.target.value)}><option value="">No variations</option>{axes.map((a) => <option key={a} value={a}>{AXIS_NAMES[a] ?? label(a.replace(/([A-Z])/g, ' $1').toLowerCase())}</option>)}</select></label>
                </div>
                {axis === 'seed' ? (
                  <div className="row">{axisValues('seed').map((v) => <label key={v.key} className="check"><input type="radio" name="seedcount" checked={picked[0] === v.key} onChange={() => setPicked([v.key])} />{v.text}</label>)}</div>
                ) : axis && (
                  <div className="row" style={{ flexWrap: 'wrap' }}>{axisValues(axis).map((v) => <label key={v.key} className="check" style={axis === 'fonts' ? fontPreview(pairings.find((p) => p.id === v.key)?.fonts.heading ?? '') : undefined}><input type="checkbox" checked={picked.includes(v.key)} disabled={!picked.includes(v.key) && picked.length >= 12} onChange={() => setPicked(picked.includes(v.key) ? picked.filter((x) => x !== v.key) : [...picked, v.key])} />{v.text}</label>)}</div>
                )}
              </>}
              <h3>Prepare listings for</h3>
              <div className="row">{MARKETPLACES.map((m) => <label key={m} className="check"><input type="checkbox" checked={f.marketplaces.includes(m)} onChange={() => setF({ ...f, marketplaces: f.marketplaces.includes(m) ? f.marketplaces.filter((x) => x !== m) : [...f.marketplaces, m] })} />{label(m)}</label>)}</div>
            </>
          )}
          {err && <div className="err">{err}</div>}
        </div>
      )}</Async>
    </Modal>
  );
}
