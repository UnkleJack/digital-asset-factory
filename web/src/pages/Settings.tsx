import { useEffect, useState } from 'react';
import { MARKETPLACES } from '../../../src/core/marketplaces.ts';
import { ARCADE_THEMES, OFFICE_THEMES, TEXT_SIZES, currentAppearance, onAppearanceChange, saveAppearance, type Appearance } from '../appearance.ts';
import { PublishingLockBanner, usePublishingLock } from '../lock.tsx';
import { FIELD_HINTS } from '../explain.ts';
import { listTextFor, parseListText } from '../listText.ts';
import { LicenseButton } from '../license.tsx';
import { Link, useSearchParams } from 'react-router';
import { api, errorText, setDefaultPageSize, useApi } from '../api.ts';
import { CompactList } from '../compact.tsx';
import { CompareThinking } from '../compareThinking.tsx';
import { ActionButton, Async, Card, Empty, Modal, PageHead, Pill, Tabs, useToast } from '../ui.tsx';
import { AI_PROVIDER_LABELS, bytes, fmtDate, label, providerLabel } from '../format.ts';

/**
 * Eight tabs instead of sixteen (owner, 2026-12-05: "combine compliance, scoring and QA"; "too many pages, combine
 * and tuck away"). Each tab shows its parts one under another, each with its own Save. Old links (?tab=qa) still
 * work: they open the tab that now holds that part and scroll to it.
 */
const TABS = [
  { id: 'general', label: 'General' }, { id: 'ai', label: 'AI' }, { id: 'integrations', label: 'Integrations' }, { id: 'making', label: 'Making' },
  { id: 'quality', label: 'Quality & rules' }, { id: 'selling', label: 'Selling' }, { id: 'backups', label: 'Backups' }, { id: 'system', label: 'System' },
];

/** The parts each tab holds, in order. A part is a settings section, or one of the special panels below. */
const PARTS: Record<string, string[]> = {
  general: ['general'],
  ai: ['ai', 'generation'],
  integrations: ['integrations'],
  making: ['rendering', 'packing', 'scheduler'],
  quality: ['qa', 'scoring', 'compliance'],
  selling: ['marketplaces', 'pinterest', 'licensing', 'lifecycle', 'analytics'],
  backups: ['backups'],
  system: ['system'],
};

const PART_TITLES: Record<string, string> = {
  ai: 'AI providers and keys', generation: 'Generation', rendering: 'Rendering (PDFs and previews)', packing: 'Packs', scheduler: 'Scheduler',
  qa: 'QA checks: finished products', scoring: 'Scoring: product ideas', compliance: 'Compliance: blocked words', marketplaces: 'Marketplaces and fees',
  pinterest: 'Pinterest boards', licensing: 'License text', lifecycle: 'New editions', analytics: 'Suggestions on Sales',
};

/** Parts drawn by their own panel (no card title of their own), so they get a heading when they share a tab. */
const PANEL_PARTS = new Set(['ai', 'integrations', 'general', 'backups', 'system']);

/** Which tab holds a part: also how an old ?tab=qa link finds its new home. Logs moved to System earlier. */
function tabOf(part: string): string {
  if (part === 'logs') return 'system';
  if (PARTS[part]) return part;
  return Object.keys(PARTS).find((t) => PARTS[t].includes(part)) ?? 'general';
}

const HELP: Record<string, string> = {
  packing: 'How approved products get sorted into packs (only what you approved in Review goes in): how many packs can be in progress at once (default 6), pack size, how closely tags must match to join a pack (products that waited get the looser match), how many packs one product may be in, how long a product rests before going into another pack with mostly the same tags, and whether the app makes room by itself when every slot is taken (Auto unjam).',
  general: 'Shop name appears on every product footer and in the license. The timezone controls when production plans run.',
  generation: 'Which text and image providers to use. Text can be Anthropic, one of five OpenAI-compatible free-tier providers (OpenRouter, Groq, NVIDIA NIM, Cerebras, Together AI), or turned off ("deterministic"). "unconfiguredPolicy" decides what happens when AI is selected but no key is set: use the built-in content library, or fail.',
  rendering: 'Chrome is used to render PDFs and previews. Changing these restarts the renderer.',
  qa: 'Thresholds for near-duplicate detection, spelling and image checks. Add words the spell-checker should accept to the allowlist (one per line).',
  scoring: 'Factor weights and the score/confidence thresholds. These thresholds are starting points — tune them as you learn what sells.',
  marketplaces: 'Fees: the numbers behind the "what you keep" line on listings. Etsy and Gumroad were read from their own pages on 2026-11-17; fees change, so check them again before relying on them, and advertising is not included. The AI disclosure setting controls when Etsy listings get an AI DISCLOSURE paragraph (Etsy requires one for items created with AI). Listing rules per marketplace and default prices per product type (in cents). Rules marked unverified could not be confirmed from official pages; check them against the marketplace.',
  scheduler: 'How often the scheduler checks plans, the catch-up window for runs missed while the app was off, retry policy and concurrency.',
  licensing: 'The license included in a download depends on the license chosen for the product: personal, classroom or commercial. {{shopName}} and {{year}} are filled in automatically. The classroom and commercial texts start as DRAFTS nobody has reviewed. QA warns on any product that ships a draft unchanged, so read them and write what you want buyers to be allowed to do.',
  pinterest: 'The board each product\'s pins go to in the Pin queue (Listings & posting, Posting tab), by product category. Type each name exactly as the board is called on Pinterest. A blank category uses the fallback board. The app never contacts Pinterest: you post the pins yourself and press Mark posted.',
  lifecycle: 'Dated products (monthly calendar, weekly planner, dated daily planner) are listed on Schedule for a new edition once the dates they cover end within this many days, or have already ended.',
  compliance: 'Terms that block a product or listing in QA (trademarks, licensed characters, brands). One per line.',
  analytics: 'Minimum evidence before a recommendation is made.',
};

export function Settings() {
  const [sp, setSp] = useSearchParams();
  const asked = sp.get('tab') ?? 'general';
  const tab = tabOf(asked);
  const st = useApi<any>('/settings');
  const lock = usePublishingLock();
  // An old link to a part that now shares a tab scrolls to that part.
  useEffect(() => {
    if (asked === tab) return;
    const t = setTimeout(() => document.getElementById(`part-${asked}`)?.scrollIntoView({ block: 'start' }), 60);
    return () => clearTimeout(t);
  }, [asked, tab, st.data]);
  const parts = PARTS[tab];
  return (
    <div className="page">
      <PageHead page="/settings" />
      <Tabs tabs={TABS} value={tab} onChange={(t) => setSp({ tab: t })} />
      {(tab === 'selling' || tab === 'integrations') && <PublishingLockBanner lock={lock} onChange={st.reload} />}
      {parts.length > 1 && <p className="small muted part-index">On this tab: {parts.map((p, i) => <span key={p}>{i ? ' · ' : ''}<a href={`#part-${p}`} onClick={(e) => { e.preventDefault(); document.getElementById(`part-${p}`)?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }}>{PART_TITLES[p] ?? label(p)}</a></span>)}</p>}
      {parts.map((part) => (
        <section key={part} id={`part-${part}`} className="settings-part">
          {parts.length > 1 && PANEL_PARTS.has(part) && <h2 className="section-title">{PART_TITLES[part] ?? label(part)}</h2>}
          <Part part={part} st={st} />
        </section>
      ))}
    </div>
  );
}

function Part({ part, st }: { part: string; st: any }) {
  if (part === 'ai') return <AiProviders settings={st} onChanged={st.reload} />;
  if (part === 'integrations') return <Integrations onChanged={st.reload} />;
  if (part === 'general') return <GeneralTab onSaved={st.reload} />;
  if (part === 'backups') return <Backups />;
  if (part === 'system') return <><System /><div style={{ marginTop: 14 }}><LogButtons /></div><div style={{ marginTop: 14 }}><RemoteAccess /></div></>;
  const editor = <Async state={st}>{(d: any) => <SectionEditor key={part} section={part} value={d.settings[part]} onSaved={st.reload} />}</Async>;
  if (part === 'licensing') return <><div className="row" style={{ marginBottom: 10 }}><span className="small muted">What a buyer gets, filled in:</span>{['personal', 'classroom', 'commercial'].map((t) => <LicenseButton key={t} tier={t} />)}</div><LicenseRepackaging /><div style={{ marginTop: 14 }}>{editor}</div></>;
  if (part === 'marketplaces') return <><FeeCalculator /><div style={{ marginTop: 14 }}>{editor}</div></>;
  return editor;
}

/**
 * "What would I keep?" in plain words (owner, 2026-12-05: "fees and profit clarity"). Type a price; it shows what each
 * marketplace takes and what is left, from the fee numbers below, the same calculation as the line on each listing.
 */
function FeeCalculator() {
  const [price, setPrice] = useState('5.00');
  const cents = Math.max(0, Math.round(Number(price || 0) * 100));
  const st = useApi<any[]>(`/fees/estimate?price=${Number.isFinite(cents) ? cents : 0}`);
  const dollars = (c: number) => `$${(c / 100).toFixed(2)}`;
  return (
    <Card title="What would I keep?">
      <p className="small muted" style={{ marginTop: 0 }}>Type a price to see what each marketplace takes from one sale and what is left for you. This is <b>after the marketplace's published fees only</b>: advertising, sales tax, currency conversion, refunds and what the product cost you to make are not included, so it is not your profit. The fee numbers are the ones in the form below.</p>
      <label className="f" style={{ maxWidth: 200 }}>Sale price (US dollars)<input type="number" min={0} step="0.01" value={price} onChange={(e) => setPrice(e.target.value)} /></label>
      <Async state={st}>{(list) => (
        <div className="grid g3" style={{ marginTop: 12 }}>
          {list.map((m: any) => (
            <div key={m.marketplace} className="fee-box">
              <b>{m.marketplace === 'generic' ? 'Your own web shop' : label(m.marketplace)}</b>
              {!m.available ? <p className="small muted">{m.reason}</p> : m.scenarios.map((sc: any) => (
                <div key={sc.label} className="small" style={{ marginTop: 6 }}>
                  <div className="muted">{sc.label}</div>
                  {sc.breakdown.map((b: any) => <div key={b.label} className="spread"><span>{b.label}</span><span>−{dollars(b.cents)}</span></div>)}
                  <div className="spread fee-keep"><span>You keep</span><span>{dollars(sc.netCents)}{sc.netShare != null ? ` (${Math.round(sc.netShare * 100)}%)` : ''}</span></div>
                </div>
              ))}
              {m.available && m.oneTimeCents > 0 && <div className="small muted" style={{ marginTop: 6 }}>Plus {dollars(m.oneTimeCents)} once per listing (not per sale).</div>}
              {m.available && m.notes?.map((n: string) => <div key={n} className="small muted" style={{ marginTop: 4 }}>{n}</div>)}
            </div>
          ))}
        </div>
      )}</Async>
    </Card>
  );
}

function SectionEditor({ section, value, onSaved }: { section: string; value: any; onSaved: () => void }) {
  const [draft, setDraft] = useState<any>(value);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => setDraft(value), [value]);
  return (
    <Card title={PART_TITLES[section] ?? label(section)} actions={<>
      <ActionButton className="small" confirm="Reset this section to its defaults?" onClick={async () => { await api(`/settings/${section}/reset`, { body: {} }); toast('Reset to defaults'); onSaved(); }}>Reset to defaults</ActionButton>
      <button className="primary small" onClick={async () => { setErr(null); try { await api(`/settings/${section}`, { method: 'PATCH', body: draft }); toast('Saved'); onSaved(); } catch (e) { setErr(errorText(e)); } }}>Save</button>
    </>}>
      {HELP[section] && <p className="small muted" style={{ marginTop: 0 }}>{HELP[section]}</p>}
      <ObjectFields value={draft} onChange={setDraft} path={[section]} />
      {err && <div className="err" style={{ marginTop: 10 }}>{err}</div>}
    </Card>
  );
}

const JSON_KEYS = new Set(['textPrices', 'imagePricePerImageUsd', 'defaultPriceCents']);
// Settings that are kept only so old saved settings still load. feedOn: packing always waits for your approval now.
const HIDDEN_KEYS = new Set(['feedOn']);
// Price tables for AI calls. Only used to estimate cost and enforce the budget limit, so they sit under "Advanced".
const ADVANCED_KEYS = new Set(['textPrices', 'imagePricePerImageUsd']);

function ObjectFields({ value, onChange, path }: { value: any; onChange: (v: any) => void; path: string[] }) {
  const prims = Object.entries(value).filter(([k, v]) => (typeof v !== 'object' || v === null || Array.isArray(v)) && !JSON_KEYS.has(k) && !HIDDEN_KEYS.has(k));
  const nested = Object.entries(value).filter(([k, v]) => typeof v === 'object' && v !== null && !Array.isArray(v) && !JSON_KEYS.has(k));
  const jsons = Object.entries(value).filter(([k]) => JSON_KEYS.has(k) && !ADVANCED_KEYS.has(k));
  const advanced = Object.entries(value).filter(([k]) => ADVANCED_KEYS.has(k));
  const set = (k: string, v: any) => onChange({ ...value, [k]: v });
  return (
    <div className="stack">
      {prims.length > 0 && <div className="form">{prims.map(([k, v]) => <Field key={k} name={k} value={v} onChange={(nv) => set(k, nv)} long={/licenseText$/i.test(k)} hint={FIELD_HINTS[[...path, k].join('.')]} />)}</div>}
      {jsons.map(([k, v]) => <JsonField key={k} name={k} value={v} onChange={(nv) => set(k, nv)} />)}
      {nested.map(([k, v]) => <fieldset key={k} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}><legend className="small muted" style={{ padding: '0 6px' }}>{label(k.replace(/([A-Z])/g, ' $1').toLowerCase())}</legend><ObjectFields value={v} onChange={(nv) => set(k, nv)} path={[...path, k]} /></fieldset>)}
      {advanced.length > 0 && <details className="advanced"><summary className="small">Advanced: AI price table</summary><p className="small muted">Only used to estimate what paid AI calls cost and to enforce the budget limit. Free models are listed at 0, so you can leave this alone.</p>{advanced.map(([k, v]) => <JsonField key={k} name={k} value={v} onChange={(nv) => set(k, nv)} />)}</details>}
    </div>
  );
}

const SELECT_OPTIONS: Record<string, string[]> = {
  textProvider: ['nvidia', 'gemini', 'openrouter', 'cerebras', 'mistral', 'github', 'together', 'groq', 'huggingface', 'anthropic', 'deterministic'],
  imageProvider: ['cloudflare', 'local', 'pollinations', 'together', 'huggingface', 'gemini', 'openai', 'replicate', 'fal', 'grok', 'none'],
  unconfiguredPolicy: ['deterministic', 'fail'],
  // Generation → Cloudflare: what happens when the free daily Neurons run out (owner, 2026-12-11).
  atDailyCap: ['wait', 'use_backups'],
  effort: ['low', 'medium', 'high', 'xhigh', 'max'],
  quality: ['low', 'medium', 'high'],
  aiDisclosure: ['art_only', 'art_and_text'],
  // Generation → NVIDIA: how much a Nemotron model thinks first (owner, 2026-12-29).
  thinking: ['on', 'low', 'off'],
  // Generation → Vision: the picture-reading AI for boxes on reject notes.
  provider: ['off', 'nvidia', 'gemini', 'anthropic', 'openrouter', 'github', 'mistral', 'together', 'groq', 'huggingface', 'cerebras'],
  // Generation → Quick checks: the reason check and "Help me with this" (owner, 2026-12-08).
  checkProvider: ['main', 'anthropic', 'nvidia', 'gemini', 'openrouter', 'cerebras', 'mistral', 'github', 'together', 'groq', 'huggingface'],
};

// A key can name its field ("thinking.off") when the same word means something else in another field.
const OPTION_LABELS: Record<string, string> = {
  'thinking.on': 'On (NVIDIA\'s normal)',
  'thinking.low': 'Low (thinks less)',
  'thinking.off': 'Off (answers straight away)',
  main: 'Same as the main text AI (and its backups)',
  art_only: 'Etsy AI disclosure: only when AI made the artwork',
  art_and_text: 'Etsy AI disclosure: also when AI wrote the page text',
  ...AI_PROVIDER_LABELS,
  cloudflare: 'Cloudflare Workers AI (FLUX.1 schnell, free daily allowance, pictures you may sell)',
  pollinations: 'Pollinations.ai (FLUX / SD, 100% Free, no key)',
  local: 'ComfyUI on this computer (free, no key; ComfyUI has to be running)',
  wait: 'Wait for the 00:00 UTC reset (no backups)',
  use_backups: 'Move on to the image backups',
  together: 'Together AI (FLUX / SDXL, free / fast)',
  huggingface: 'Hugging Face (FLUX / SD, free tier)',
  gemini: 'Google Gemini / Imagen (free tier)',
  openai: 'OpenAI (DALL-E 3, paid)',
  replicate: 'Replicate (FLUX, paid/metered)',
  fal: 'Fal.ai (FLUX, paid/metered)',
  grok: 'xAI Grok Imagine (paid)',
  deterministic: 'Deterministic (no AI)',
  off: 'Off (boxes are saved, nobody looks at them)',
};

function Field({ name, value, onChange, long, hint }: { name: string; value: any; onChange: (v: any) => void; long?: boolean; hint?: string }) {
  const el = FieldInput({ name, value, onChange, long });
  if (!hint) return el;
  // A plain-English line under the field (owner, 2026-12-05: "QA and rendering clarity", "fees clarity").
  return <div className={`field-with-hint${Array.isArray(value) || long ? ' wide' : ''}`}>{el}<span className="field-hint">{hint}</span></div>;
}

function FieldInput({ name, value, onChange, long }: { name: string; value: any; onChange: (v: any) => void; long?: boolean }) {
  const text = label(name.replace(/([A-Z])/g, ' $1').toLowerCase());
  if (typeof value === 'boolean') return <label className="check"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{text}</label>;
  if (typeof value === 'number') return <label className="f">{text}<input type="number" step="any" value={value} onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))} /></label>;
  if (Array.isArray(value)) return <ListField text={text} value={value} onChange={onChange} />;
  if (long) return <label className="f" style={{ gridColumn: '1 / -1' }}>{text}<textarea rows={12} value={value ?? ''} onChange={(e) => onChange(e.target.value)} /></label>;
  if (SELECT_OPTIONS[name]) return <label className="f">{text}<select value={value ?? ''} onChange={(e) => onChange(e.target.value)}>{SELECT_OPTIONS[name].map((o) => <option key={o} value={o}>{OPTION_LABELS[`${name}.${o}`] ?? OPTION_LABELS[o] ?? label(o)}</option>)}</select></label>;
  return <label className="f">{text}<input value={value ?? ''} onChange={(e) => onChange(e.target.value)} /></label>;
}

// The box holds its own text so Enter and spaces survive while typing; only the saved list is trimmed.
// (It used to rebuild the box from the cleaned list on every key, which ate new lines and trailing spaces.)
function ListField({ text, value, onChange }: { text: string; value: string[]; onChange: (v: string[]) => void }) {
  const [draft, setDraft] = useState(value.join('\n'));
  const saved = value.join('\n');
  useEffect(() => setDraft((cur) => listTextFor(cur, value)), [saved]);
  return <label className="f" style={{ gridColumn: '1 / -1' }}>{text} <span className="field-help">one per line</span><textarea rows={Math.min(10, Math.max(3, draft.split('\n').length + 1))} value={draft} onChange={(e) => { setDraft(e.target.value); onChange(parseListText(e.target.value)); }} /></label>;
}

function JsonField({ name, value, onChange }: { name: string; value: any; onChange: (v: any) => void }) {
  const [text, setText] = useState(JSON.stringify(value, null, 2));
  const [bad, setBad] = useState(false);
  return <label className="f">{label(name.replace(/([A-Z])/g, ' $1').toLowerCase())} (JSON){bad && <span style={{ color: 'var(--bad)' }}> — not valid JSON yet</span>}<textarea rows={8} className="mono" value={text} onChange={(e) => { setText(e.target.value); try { onChange(JSON.parse(e.target.value)); setBad(false); } catch { setBad(true); } }} /></label>;
}

const AI_KEYS: Record<string, string> = {
  groq_api_key: 'Groq (text, free tier)',
  gemini_api_key: 'Google Gemini (text & Imagen, free tier)',
  openrouter_api_key: 'OpenRouter (text, free models)',
  cerebras_api_key: 'Cerebras (text, free credit — may ask for a card)',
  together_api_key: 'Together AI (text & images, free tier)',
  nvidia_api_key: 'NVIDIA NIM (text, free trial credits)',
  mistral_api_key: 'Mistral (text, free tier — terms have been changing)',
  github_models_token: 'GitHub Models (text, free daily allowance; a token with "Models: read")',
  huggingface_token: 'Hugging Face (text & images, free tier)',
  cloudflare_api_token: 'Cloudflare Workers AI (images, free daily allowance; a token with "Workers AI" permission, plus the account ID in Settings → AI → Generation → Cloudflare)',
  anthropic_api_key: 'Anthropic (text, paid — a backup only if "allow paid fallback" is on)',
  openai_api_key: 'OpenAI (images / DALL-E, paid)',
  replicate_api_key: 'Replicate (images, paid/metered)',
  fal_api_key: 'Fal.ai (images, paid/metered)',
  grok_api_key: 'xAI Grok Imagine (paid)',
};

const INTEGRATION_KEYS: Record<string, string> = {
  gumroad_token: 'Gumroad access token (posts products, reads sales)',
  tavily_api_key: 'Tavily (web search, free, no card)',
  exa_api_key: 'Exa (web search, free monthly credit, no card)',
  brave_search_api_key: 'Brave Search (web search, free credit, needs a card)',
  smtp_password: 'Gmail app password (sends the research digest)',
  etsy_api_key: 'Etsy API key (not used yet)',
  etsy_oauth: 'Etsy OAuth token (not used yet)',
};

/** Write-only key fields with a "get a key" link; saved values are never shown again. */
function SecretList({ names, onChanged }: { names: Record<string, string>; onChanged?: () => void }) {
  const st = useApi<any>('/secrets');
  const toast = useToast();
  const [values, setValues] = useState<Record<string, string>>({});
  return (
    <Async state={st}>{(d) => (
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>Stored in: <b>{d.store === 'keychain' ? 'macOS Keychain' : d.store === 'dpapi' ? 'Windows (encrypted for your Windows account)' : d.store === 'environment' ? 'environment variables (read-only)' : d.store}</b>. Saved keys are never displayed again.</p>
        {Object.keys(names).map((name) => d.secrets.find((x: any) => x.name === name)).filter(Boolean).map((s: any) => (
          <div key={s.name} className="stack" style={{ gap: 4 }}>
            <div className="spread"><span className="small"><b>{names[s.name]}</b>{s.keyUrl && <> · <a href={s.keyUrl} target="_blank" rel="noopener noreferrer">{s.name === 'smtp_password' ? 'Create one' : s.keyIsFree ? 'Get a free key' : 'Get a key (paid)'} ↗</a></>}</span>{s.configured ? <Pill value="ready" text={`Saved (${s.source})`} /> : <Pill value="pending" text="Not set" />}</div>
            <div className="row">
              <input type="password" autoComplete="off" placeholder={s.configured ? 'Enter a new key to replace it' : 'Paste key'} value={values[s.name] ?? ''} onChange={(e) => setValues({ ...values, [s.name]: e.target.value })} style={{ flex: 1 }} />
              <ActionButton className="small primary" disabled={!values[s.name]} onClick={async () => { await api(`/secrets/${s.name}`, { method: 'PUT', body: { value: values[s.name] } }); setValues({ ...values, [s.name]: '' }); toast('Key saved'); st.reload(); onChanged?.(); }}>Save</ActionButton>
              {s.configured && s.source === 'keychain' && <ActionButton className="small danger" confirm="Remove this key from the Keychain?" onClick={async () => { await api(`/secrets/${s.name}`, { method: 'DELETE' }); st.reload(); onChanged?.(); }}>Remove</ActionButton>}
            </div>
          </div>
        ))}
      </div>
    )}</Async>
  );
}

function TestResult({ r }: { r: any }) {
  if (!r) return null;
  return r.ok ? <span className="small"><Pill value="ready" text="Working" /> {r.account ?? r.model ?? r.to ?? ''}{r.ms ? ` · ${r.ms} ms` : ''}{r.warning && <span style={{ color: 'var(--warn)' }}> — {r.warning}</span>}</span> : <span className="small" style={{ color: 'var(--bad)' }}>{r.error}</span>;
}

/** `settings` is the page's own copy, so a Save in the Generation card shows up here at once. */
function AiProviders({ settings, onChanged }: { settings: any; onChanged: () => void }) {
  const [tests, setTests] = useState<Record<string, any>>({});
  return (
    <>
    <div className="grid g2">
      <Card title="AI keys">
        <p className="small muted" style={{ marginTop: 0 }}>Add as many free providers as you like. Every AI task tries your chosen provider first, then the others in <b>Generation → Fallback order</b>, so one that is rate-limited or out of credit doesn't stop the work. Free limits change on the providers' side; check their pages when you sign up.</p>
        <SecretList names={AI_KEYS} onChanged={onChanged} />
      </Card>
      <Card title="Test the connection">
        <p className="small muted" style={{ marginTop: 0 }}>Each test makes one <b>real API call</b> and checks the answer. If your chosen provider fails, the test says which backup answered instead.</p>
        <Async state={settings}>{(d: any) => {
          const g = d.settings.generation;
          const activeCfg = g.textProvider === 'deterministic' ? null : g[g.textProvider];
          return <div className="kv" style={{ marginBottom: 12 }}>
            <span>Text (first choice)</span><span>{g.textProvider === 'deterministic' ? 'Deterministic (no AI)' : providerLabel(g.textProvider)}{activeCfg ? ` · ${[activeCfg.model, ...(activeCfg.backupModels ?? [])].join(' → ')}` : ' (turned off)'}</span>
            <span>Backups, in order</span><span>{g.fallbackOrder.filter((x: string) => x !== g.textProvider).map(providerLabel).join(' → ') || 'none'}</span>
            <span>Images (first choice)</span><span>{g.imageProvider} · {g[g.imageProvider]?.model ?? g[g.imageProvider]?.imageModel ?? 'routed'}</span>
            <span>Image backups, in order</span><span>{(g.imageFallbackOrder ?? []).filter((x: string) => x !== g.imageProvider).join(' → ') || 'none'}</span>
            <span>Quick checks</span><span>{!g.quickChecks || g.quickChecks.checkProvider === 'main' ? 'Same as the main text AI' : `${providerLabel(g.quickChecks.checkProvider)} first · ${g.quickChecks.checkModel || 'its own model'}`}{g.quickChecks ? `, ${g.quickChecks.timeoutSeconds} s limit` : ''} <span className="muted small">(reason check and "Help me with this")</span></span>
            <span>Picture-reading AI</span><span>{g.vision?.provider && g.vision.provider !== 'off' ? `${providerLabel(g.vision.provider)} · ${g.vision.model || 'no model typed yet'}` : 'Off'} <span className="muted small">(reads the boxes you draw on reject notes)</span></span>
            <span>If no AI key works</span><span>{g.unconfiguredPolicy === 'deterministic' ? 'use the built-in content library' : 'fail the job'}</span>
          </div>;
        }}</Async>
        {(['text', 'image', 'vision'] as const).map((p) => (
          <div key={p} className="row" style={{ marginBottom: 8 }}>
            <ActionButton onClick={async () => { const r = await api('/providers/test', { body: { provider: p } }); setTests({ ...tests, [p]: r }); }}>{p === 'vision' ? 'Test picture-reading AI' : `Test ${p} provider`}</ActionButton>
            <TestResult r={tests[p]} />
          </div>
        ))}
        <p className="small muted">Change the first choice, backup order and models under the Generation tab. The picture-reading AI is under Generation → Vision: pick a provider and type a model that can read pictures.</p>
      </Card>
    </div>
    <ComfyCheck />
    <FreeAiCheck vision={settings.data?.settings?.generation?.vision} onChanged={onChanged} />
    <CompareThinking nvidia={settings.data?.settings?.generation?.nvidia} onChanged={onChanged} />
    </>
  );
}

const COMFY_WORKFLOWS: Record<string, string> = { scratch: '01 Mandala from scratch', reference: '02 Mandala from reference', cleanup: '03 Coloring page cleanup' };

/** "Check ComfyUI": is it running, and does it have what the three workflows need. Makes no picture. */
function ComfyCheck() {
  const [r, setR] = useState<any>(null);
  return (
    <Card title="ComfyUI on this computer" actions={<ActionButton className="primary small" onClick={async () => setR(await api('/comfyui/check', { body: {} }))}>Check ComfyUI</ActionButton>}>
      <p className="small muted" style={{ marginTop: 0 }}>ComfyUI draws pictures on this computer, with no key and no daily limit. Start ComfyUI yourself first; DAF doesn't start it. To use it for coloring pages, pick it under <b>Generation → Image provider</b>. It also does <b>Build from this picture</b> on Imports. The check makes no picture, so it only takes a moment.</p>
      {r && (r.reachable ? (
        <div className="stack">
          <span className="small"><Pill value="ready" text="Running" /> {[r.version && `ComfyUI ${r.version}`, r.device, r.memoryGb && `${r.memoryGb} GB memory${r.freeGb !== undefined ? `, ${r.freeGb} GB free` : ''}`].filter(Boolean).join(' · ')}</span>
          {r.workflows.map((w: any) => <div key={w.id} className="small"><Pill value={w.problems.length ? 'failed' : 'passed'} text={w.problems.length ? 'Not ready' : 'Ready'} /> <b>{COMFY_WORKFLOWS[w.id] ?? w.id}</b>{w.problems.length > 0 && <> {w.problems.join(' ')}</>}</div>)}
        </div>
      ) : <span className="small"><Pill value="failed" text="Not running" /> {r.why}</span>)}
    </Card>
  );
}

/** "Check the free AIs" (items 30, 31): one real call to each free image AI and picture-reading model, and when each last worked. */
function FreeAiCheck({ vision, onChanged }: { vision?: { provider: string; model: string }; onChanged: () => void }) {
  const checks = useApi<any[]>('/ai/checks');
  const toast = useToast();
  const rows = checks.data ?? [];
  const section = (kind: 'image' | 'vision', title: string) => {
    const list = rows.filter((r) => r.kind === kind);
    if (!list.length) return null;
    return <>
      <h3 style={{ margin: '12px 0 6px' }}>{title}</h3>
      <table className="t"><thead><tr><th>AI</th><th>Model</th><th>Last check</th><th>What happened</th><th>Last worked</th>{kind === 'vision' && <th></th>}</tr></thead>
        <tbody>{list.map((r) => {
          const chosen = kind === 'vision' && vision?.provider === r.provider && vision?.model === r.model;
          return <tr key={`${r.provider}:${r.model}`}>
            <td>{r.label}</td>
            <td className="small mono">{r.model || '—'}</td>
            <td><Pill value={r.outcome === 'ok' ? 'passed' : r.outcome === 'skipped' ? 'pending' : 'failed'} text={r.outcome === 'ok' ? 'Working' : r.outcome === 'skipped' ? 'No key' : 'Failed'} /></td>
            <td className="small">{r.detail}</td>
            <td className="small">{r.last_ok_at ? fmtDate(r.last_ok_at) : 'never'}</td>
            {kind === 'vision' && <td>{chosen ? <span className="small muted">In use</span> : r.ok ? <ActionButton className="small" onClick={async () => { await api('/settings/generation', { method: 'PATCH', body: { vision: { provider: r.provider, model: r.model } } }); toast(`Picture-reading AI is now ${r.label} · ${r.model}`); onChanged(); }}>Use this one</ActionButton> : null}</td>}
          </tr>;
        })}</tbody></table>
    </>;
  };
  return (
    <Card title="Check the free AIs" actions={<ActionButton className="primary small" onClick={async () => { await api('/ai/checks', { body: {} }); checks.reload(); }}>Check them now</ActionButton>}>
      <p className="small muted" style={{ marginTop: 0 }}>Makes <b>one real call</b> to each free picture-making AI (asking for a simple cat outline) and to each picture-reading model (showing it a red square), then keeps the result. Free services change without notice, so check again when pictures or review boxes stop working. An AI with no key saved is listed but not called. Takes up to two minutes.</p>
      <Async state={checks}>{() => rows.length ? <>{section('image', 'Making pictures')}{section('vision', 'Reading pictures (review boxes)')}</> : <Empty title="Not checked yet">Press <b>Check them now</b>.</Empty>}</Async>
    </Card>
  );
}

function Integrations({ onChanged }: { onChanged: () => void }) {
  const settings = useApi<any>('/settings');
  const toast = useToast();
  const [tests, setTests] = useState<Record<string, any>>({});
  const [email, setEmail] = useState<any>(null);
  const [gum, setGum] = useState<any>(null);
  useEffect(() => { if (settings.data) { setEmail(settings.data.settings.email); setGum(settings.data.settings.marketplaces.gumroad); } }, [settings.data]);
  return (
    <div className="grid g2">
      <Card title="Keys for selling, search and email">
        <SecretList names={INTEGRATION_KEYS} onChanged={onChanged} />
      </Card>
      <div className="stack">
        <Card title="Gumroad">
          {gum && <div className="stack">
            <label className="check"><input type="checkbox" checked={gum.autoPublishEnabled} onChange={(e) => setGum({ ...gum, autoPublishEnabled: e.target.checked })} />Allow posting products to Gumroad from this app</label>
            <label className="check"><input type="checkbox" checked={gum.autoPublishOnApproval} disabled={!gum.autoPublishEnabled} onChange={(e) => setGum({ ...gum, autoPublishOnApproval: e.target.checked })} />Post automatically when I approve something in Review</label>
            <label className="check"><input type="checkbox" checked={gum.publishLive} onChange={(e) => setGum({ ...gum, publishLive: e.target.checked })} />Publish immediately (off = create as a hidden draft that I switch on in Gumroad)</label>
            <p className="small muted" style={{ margin: 0 }}>Direct posting is new and has not yet been confirmed against a live Gumroad account. Try it on one product first and check it in your Gumroad dashboard. Cover images can't be set through Gumroad's API; add one there if you want it.</p>
            <div className="row">
              <ActionButton className="primary small" onClick={async () => { await api('/settings/marketplaces', { method: 'PATCH', body: { gumroad: gum } }); toast('Saved'); settings.reload(); }}>Save</ActionButton>
              <ActionButton className="small" onClick={async () => setTests({ ...tests, gumroad: await api('/integrations/gumroad/test', { body: {} }) })}>Test token</ActionButton>
              <ActionButton className="small" onClick={async () => { const r = await api('/integrations/gumroad/sync-sales', { body: {} }); toast(`Sales checked: ${r.imported} new, ${r.seen} seen${r.unmatched ? `, ${r.unmatched} not from this app` : ''}`); }}>Pull sales now</ActionButton>
              <ActionButton className="small" title="Reads back whether each Gumroad product in the Live tab is live, a draft, or deleted there. Changes nothing on Gumroad." onClick={async () => { const r = await api('/integrations/gumroad/refresh', { body: {} }); toast(r.locked ? 'Publishing is locked, so Gumroad was not contacted.' : `Checked ${r.checked} listing${r.checked === 1 ? '' : 's'} on Gumroad: ${r.changed} changed${r.removed ? `, ${r.removed} deleted there` : ''}${r.unmatched ? `, ${r.unmatched} not found by link` : ''}. See Listings & posting → Live.`); }}>Check listings on Gumroad</ActionButton>
            </div>
            <TestResult r={tests.gumroad} />
          </div>}
        </Card>
        <Card title="Email (research digest)">
          {email && <div className="stack">
            <p className="small muted" style={{ margin: 0 }}>Use a Gmail account made for this business. In that Google account turn on 2-Step Verification, then create an <a href="https://myaccount.google.com/apppasswords" target="_blank" rel="noopener noreferrer">app password ↗</a> and save it as "Gmail app password" on the left.</p>
            <div className="form">
              <label className="f">Sending Gmail address<input type="email" value={email.smtpUser} placeholder="yourshop@gmail.com" onChange={(e) => setEmail({ ...email, smtpUser: e.target.value })} /></label>
              <label className="f">From name<input value={email.fromName} onChange={(e) => setEmail({ ...email, fromName: e.target.value })} /></label>
            </div>
            <div className="row">
              <ActionButton className="primary small" onClick={async () => { await api('/settings/email', { method: 'PATCH', body: email }); toast('Saved'); settings.reload(); }}>Save</ActionButton>
              <ActionButton className="small" onClick={async () => setTests({ ...tests, email: await api('/integrations/email/test', { body: {} }) })}>Send a test email</ActionButton>
            </div>
            <TestResult r={tests.email} />
            <p className="small muted" style={{ margin: 0 }}>The digest goes to the address set on the Digest page.</p>
          </div>}
        </Card>
      </div>
    </div>
  );
}

/**
 * General (owner, 2026-12-05: "overall general preferences and standard options"): appearance, the shop,
 * what a new product starts with, how lists behave, and the master switches.
 */
function GeneralTab({ onSaved }: { onSaved: () => void }) {
  const st = useApi<any>('/settings');
  const designs = useApi<any[]>('/design-systems');
  const audiences = useApi<any[]>('/audiences');
  const lock = usePublishingLock();
  const toast = useToast();
  const [shop, setShop] = useState<any>(null);
  const [defs, setDefs] = useState<any>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (st.data) { setShop(st.data.settings.general); setDefs(st.data.settings.productDefaults); } }, [st.data]);
  const save = async (section: string, body: unknown, done = 'Saved') => {
    setErr(null);
    try { await api(`/settings/${section}`, { method: 'PATCH', body }); toast(done); st.reload(); onSaved(); }
    catch (e) { setErr(errorText(e)); }
  };
  const s = st.data?.settings;
  return (
    <div className="stack">
      <AppearanceCard />
      {err && <div className="err">{err}</div>}
      {s && shop && (
        <Card title="Shop" actions={<button className="primary small" onClick={() => save('general', { shopName: shop.shopName, timezone: shop.timezone, currency: shop.currency, machineName: shop.machineName })}>Save</button>}>
          <div className="grid g2">
            <label className="f">Shop name <span className="small muted">(printed on every footer and in the license)</span><input value={shop.shopName} maxLength={80} onChange={(e) => setShop({ ...shop, shopName: e.target.value })} /></label>
            <label className="f">Time zone <span className="small muted">(when production plans run)</span><input value={shop.timezone} onChange={(e) => setShop({ ...shop, timezone: e.target.value })} /></label>
            <label className="f">Currency <span className="small muted">(3 letters, for example USD)</span><input value={shop.currency} maxLength={3} onChange={(e) => setShop({ ...shop, currency: e.target.value.toUpperCase() })} /></label>
            <label className="f">This computer's name <span className="small muted">(empty = its own name)</span><input value={shop.machineName} maxLength={60} onChange={(e) => setShop({ ...shop, machineName: e.target.value })} /></label>
          </div>
        </Card>
      )}
      {s && defs && (
        <Card title="New product defaults" actions={<button className="primary small" onClick={() => save('productDefaults', defs)}>Save</button>}>
          <p className="small muted" style={{ marginTop: 0 }}>What the New product form starts with. You can still change any of it on each product.</p>
          <div className="grid g2">
            <label className="f">Paper size<select value={defs.paperSize} onChange={(e) => setDefs({ ...defs, paperSize: e.target.value })}>{[['letter', 'US Letter'], ['a4', 'A4'], ['a5', 'A5'], ['half-letter', 'Half Letter'], ['legal', 'US Legal']].map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
            <label className="f">Orientation<select value={defs.orientation} onChange={(e) => setDefs({ ...defs, orientation: e.target.value })}><option value="portrait">Portrait (tall)</option><option value="landscape">Landscape (wide)</option></select></label>
            <label className="f">Design system<select value={defs.designSystemId} onChange={(e) => setDefs({ ...defs, designSystemId: e.target.value })}><option value="">Each product type's own default</option>{(designs.data ?? []).map((d: any) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
            <label className="f">Audience<select value={defs.audienceId} onChange={(e) => setDefs({ ...defs, audienceId: e.target.value })}><option value="">None (general)</option>{(audiences.data ?? []).map((a: any) => <option key={a.id} value={a.id}>{a.name}</option>)}</select></label>
            <label className="f">License<select value={defs.licenseTier} onChange={(e) => setDefs({ ...defs, licenseTier: e.target.value })}><option value="personal">Personal use</option><option value="classroom">Classroom</option><option value="commercial">Commercial</option></select></label>
            <div className="f">Prepare listings for<div className="row">{MARKETPLACES.map((m) => <label key={m} className="check"><input type="checkbox" checked={defs.marketplaces.includes(m)} onChange={(e) => setDefs({ ...defs, marketplaces: e.target.checked ? [...defs.marketplaces, m] : defs.marketplaces.filter((x: string) => x !== m) })} />{m === 'generic' ? 'Other shop' : label(m)}</label>)}</div></div>
          </div>
          <label className="check" style={{ marginTop: 8 }}><input type="checkbox" checked={defs.grayscale} onChange={(e) => setDefs({ ...defs, grayscale: e.target.checked })} />Black and white (grayscale) by default</label>
        </Card>
      )}
      {s && (
        <Card title="Behavior">
          <div className="row" style={{ alignItems: 'center' }}>
            <span>Rows a list shows before "Load more":</span>
            {[25, 50, 100].map((n) => <button key={n} type="button" className={s.behavior.pageSize === n ? 'primary small' : 'small'} aria-pressed={s.behavior.pageSize === n} onClick={async () => { await save('behavior', { pageSize: n }, `Lists now show ${n} rows at a time (reload a page to see it)`); setDefaultPageSize(n); }}>{n}</button>)}
          </div>
        </Card>
      )}
      {s && (
        <Card title="Master switches">
          <div className="stack">
            <div>
              <b>Publishing</b>
              <PublishingLockBanner lock={lock} />
            </div>
            <div className={`banner ${s.general.aiPaused ? 'warn' : 'info'} row`} style={{ justifyContent: 'space-between', gap: 12 }}>
              <span>{s.general.aiPaused ? <><b>AI is PAUSED.</b> No AI calls are made. Products are still made from the built-in content library and the app's own artwork; anything only an AI can do says AI is paused.</> : <><b>AI is ON.</b> Text and image AI are used where they are set up (Settings → AI).</>}</span>
              <ActionButton className="small" onClick={() => save('general', { aiPaused: !s.general.aiPaused }, s.general.aiPaused ? 'AI turned back on' : 'AI paused')}>{s.general.aiPaused ? 'Turn AI back on' : 'Pause AI'}</ActionButton>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}

/** Appearance (owner, 2026-12-05): a theme and a text size for the back office, and separately for the arcade. */
function AppearanceCard() {
  const [look, setLook] = useState(currentAppearance);
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => onAppearanceChange(() => setLook(currentAppearance())), []);
  const change = async (patch: Partial<Appearance>) => {
    setErr(null);
    try {
      setLook(await saveAppearance(patch));
      toast('Saved');
    } catch (e) {
      setErr(errorText(e));
    }
  };
  return (
    <Card title="Appearance">
      <p className="small muted" style={{ marginTop: 0 }}>The back office and the arcade each keep their own look, so they don't have to match. Changes show straight away.</p>
      <div className="grid g2">
        <div className="stack">
          <b>Back office theme</b>
          <div className="choice-grid">{OFFICE_THEMES.map((t) => (
            <button key={t.id} type="button" className={`choice${look.officeTheme === t.id ? ' on' : ''}`} aria-pressed={look.officeTheme === t.id} onClick={() => void change({ officeTheme: t.id })}>
              <span className={`swatch sw-${t.id}`} aria-hidden="true" /><span><b>{t.label}</b><span className="small muted">{t.hint}</span></span>
            </button>
          ))}</div>
          <b>Back office text size</b>
          <div className="row">{TEXT_SIZES.map((t) => <button key={t.id} type="button" className={look.officeText === t.id ? 'primary' : ''} aria-pressed={look.officeText === t.id} onClick={() => void change({ officeText: t.id })}>{t.label}</button>)}</div>
        </div>
        <div className="stack">
          <b>Arcade theme</b>
          <div className="choice-grid">{ARCADE_THEMES.map((t) => (
            <button key={t.id} type="button" className={`choice${look.arcadeTheme === t.id ? ' on' : ''}`} aria-pressed={look.arcadeTheme === t.id} onClick={() => void change({ arcadeTheme: t.id })}>
              <span className={`swatch sw-arc-${t.id}`} aria-hidden="true" /><span><b>{t.label}</b><span className="small muted">{t.hint}</span></span>
            </button>
          ))}</div>
          <b>Arcade text size</b>
          <div className="row">{TEXT_SIZES.map((t) => <button key={t.id} type="button" className={look.arcadeText === t.id ? 'primary' : ''} aria-pressed={look.arcadeText === t.id} onClick={() => void change({ arcadeText: t.id })}>{t.label}</button>)}</div>
          <p className="small muted" style={{ margin: 0 }}>The arcade's own OPTIONS button changes these too.</p>
        </div>
      </div>
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
    </Card>
  );
}

/** Products whose packaged license no longer matches this tab's text (owner, 2026-12-05). */
function LicenseRepackaging() {
  const st = useApi<{ label: string; items: { productId: string; versionId: string; title: string; problems: string[] }[] }>('/license/needs-repackaging', { poll: 10000 });
  const toast = useToast();
  const d = st.data;
  if (!d) return null;
  if (!d.items.length) return <div className="banner info">Every packaged product carries the current license text, in LICENSE.txt, the ZIP and the last page of the PDF.</div>;
  return (
    <Card title={`${d.items.length} product${d.items.length === 1 ? '' : 's'} ${d.label}`} actions={<ActionButton className="small primary" confirm={`Repackage ${d.items.length} product${d.items.length === 1 ? '' : 's'} with the current license? Each one will need approving again before it can be sold.`} onClick={async () => { const r = await api('/license/repackage-all', { body: {} }); toast(`Repackaging ${r.started}${r.skipped.length ? `, ${r.skipped.length} skipped` : ''}`); st.reload(); }}>Repackage all</ActionButton>}>
      <p className="small muted" style={{ marginTop: 0 }}>Each of these was packaged with license wording that differs from what this tab says now, or before every PDF got a license page.</p>
      <table className="t"><tbody>{d.items.map((i) => (
        <tr key={i.versionId}><td><Link to={`/products/${i.productId}`}>{i.title}</Link><div className="small muted">{i.problems.join('; ')}</div></td></tr>
      ))}</tbody></table>
    </Card>
  );
}

/**
 * Backups (owner, 2026-12-05): one rolling backup that is updated in place, a folder you choose for it (a
 * cloud-synced one gives an off-computer copy), a look at what is inside, and a way to clear the old full copies.
 */
function Backups() {
  const st = useApi<any[]>('/backups');
  const auto = useApi<any>('/backups/status', { poll: 30000 });
  const settings = useApi<any>('/settings');
  const toast = useToast();
  const [folder, setFolder] = useState('');
  const [viewing, setViewing] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { if (settings.data) setFolder(settings.data.settings.backups.folder); }, [settings.data]);
  const saved = settings.data?.settings.backups.folder ?? '';
  const list = st.data ?? [];
  const rolling = list.find((b) => b.rolling);
  const old = list.filter((b) => !b.rolling);
  return (
    <div className="stack">
      <Card title="Your backup" actions={<ActionButton className="primary small" onClick={async () => { const b = await api('/backups', { body: {} }); toast(`Backup updated: ${b.copied} file${b.copied === 1 ? '' : 's'} copied, ${b.removed} removed`); st.reload(); auto.reload(); }}>Back up now</ActionButton>}>
        <p className="small muted" style={{ marginTop: 0 }}>There is <b>one</b> backup, brought up to date each time instead of a new copy every time, so it stays about the size of your data. It holds the database, every product file and every authorship record. Records are never deleted from it, even if they go missing here. API keys are not included (they stay in the Keychain), and the Chrome window's cache is skipped.</p>
        {auto.data?.error && <div className="banner bad">The last backup didn't work: {auto.data.error}</div>}
        {auto.data?.recordProblems.length > 0 && <div className="banner warn">The backup kept its own copy of {auto.data.recordProblems.length} authorship file{auto.data.recordProblems.length === 1 ? '' : 's'}, because the one on this computer has lost or changed something: {auto.data.recordProblems.slice(0, 3).join(' ')}</div>}
        {auto.data && <p className="small">{auto.data.automatic ? `Runs by itself once a day while the app is on.${auto.data.running ? ' One is running now.' : auto.data.lastOkAt ? ` Last one that worked: ${fmtDate(auto.data.lastOkAt)}.` : ''}` : 'Only runs when you press the button. Pick a backup folder below and it runs by itself once a day.'}</p>}
        {rolling ? (
          <div className="kv">
            <span>Last updated</span><span>{fmtDate(rolling.createdAt)}</span>
            <span>Where</span><span className="mono small">{rolling.folder}</span>
            <span>Holds</span><span>{rolling.products} products, {rolling.assets} files, {bytes(rolling.bytes)}</span>
            <span>Last run</span><span>{rolling.copied} copied, {rolling.removed} removed, {rolling.unchanged} unchanged</span>
          </div>
        ) : <Empty title="No backup yet">Press Back up now to make the first one.</Empty>}
        {rolling && <div className="row" style={{ marginTop: 10 }}><button className="small" onClick={() => setViewing('rolling')}>See what's inside</button></div>}
        <p className="small muted">To restore: quit the app and run <code>npm run restore -- rolling</code>. Your current data is moved aside, not deleted.</p>
      </Card>
      <Card title="Backup folder">
        <p className="small muted" style={{ marginTop: 0 }}>Leave empty to keep the backup on this computer (in <span className="mono">data/backups/rolling</span>). For a copy off this computer, paste the full path of a cloud-synced folder, for example iCloud Drive: <span className="mono">/Users/you/Library/Mobile Documents/com~apple~CloudDocs</span>. The backup goes in a folder called "Asset Foundry backup" inside it, and then runs by itself once a day.</p>
        <div className="row" style={{ alignItems: 'flex-end' }}>
          <label className="f" style={{ flex: 1 }}>Folder<input value={folder} placeholder="Empty = on this computer" onChange={(e) => setFolder(e.target.value)} /></label>
          <ActionButton className="primary small" disabled={folder.trim() === saved} onClick={async () => { setErr(null); try { await api('/settings/backups', { method: 'PATCH', body: { folder: folder.trim() } }); toast('Saved. The next backup goes there.'); settings.reload(); st.reload(); auto.reload(); } catch (e) { setErr(errorText(e)); } }}>Save</ActionButton>
        </div>
        {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
      </Card>
      {old.length > 0 && (
        <Card title={`Old full copies (${old.length}, ${bytes(old.reduce((t, b) => t + (b.bytes ?? 0), 0))})`}>
          <p className="small muted" style={{ marginTop: 0 }}>Made before the rolling backup, each one a complete copy. Look inside before deleting; once your rolling backup is up to date you probably don't need them.</p>
          <CompactList total={old.length} shown={old.length} noun="backups" height={320}>
            <table className="t"><thead><tr><th>Backup</th><th>Created</th><th>Products</th><th>Size</th><th /></tr></thead><tbody>{old.map((b) => (
              <tr key={b.name}><td className="mono">{b.name}</td><td>{fmtDate(b.createdAt)}</td><td>{b.products}</td><td>{bytes(b.bytes)}</td>
                <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
                  <button className="small" onClick={() => setViewing(b.name)}>See what's inside</button>
                  <ActionButton className="small" confirm={`Delete ${b.name} (${bytes(b.bytes)})? This can't be undone.`} onClick={async () => { const r = await api(`/backups/${b.name}`, { method: 'DELETE' }); toast(`Deleted, ${bytes(r.freedBytes)} freed`); st.reload(); }}>Delete</ActionButton>
                </div></td></tr>
            ))}</tbody></table>
          </CompactList>
        </Card>
      )}
      {viewing && <BackupContentsModal name={viewing} onClose={() => setViewing(null)} />}
    </div>
  );
}

function BackupContentsModal({ name, onClose }: { name: string; onClose: () => void }) {
  const st = useApi<any>(`/backups/${encodeURIComponent(name)}/contents`);
  return (
    <Modal title={name === 'rolling' ? "What's in your backup" : `What's in ${name}`} onClose={onClose} wide footer={<button onClick={onClose}>Close</button>}>
      <Async state={st}>{(d) => (
        <div className="stack">
          {!d.database.ok && <div className="err">The database in this backup could not be read: {d.database.error}</div>}
          <div className="kv">
            <span>Products</span><span>{d.database.products} ({d.database.versions} versions)</span>
            <span>Listings</span><span>{d.database.listings}</span>
            <span>Imports</span><span>{d.database.imports}</span>
            <span>Files</span><span>{d.totalFiles} ({bytes(d.totalBytes)})</span>
          </div>
          <div style={{ maxHeight: '45vh', overflow: 'auto' }}>
            <h4 style={{ margin: '6px 0' }}>Files by folder</h4>
            <table className="t"><tbody>{d.folders.map((f: any) => <tr key={f.name}><td className="mono small">{f.name}</td><td>{f.files} files</td><td>{bytes(f.bytes)}</td></tr>)}</tbody></table>
            <h4 style={{ margin: '12px 0 6px' }}>Products ({d.products.length})</h4>
            <table className="t"><tbody>{d.products.map((p: any, i: number) => <tr key={i}><td>{p.title}</td><td className="small muted">{label(p.type)}</td><td><Pill value={p.status} /></td><td className="small muted">{fmtDate(p.createdAt)}</td></tr>)}</tbody></table>
          </div>
        </div>
      )}</Async>
    </Modal>
  );
}

/**
 * The application log and the audit trail (owner, 2026-12-05): two buttons on the System tab, each opening a
 * scrollable pop-up, instead of a tab of their own. Each log loads only while its pop-up is open.
 */
function LogButtons() {
  const [open, setOpen] = useState<'app' | 'audit' | null>(null);
  return (
    <Card title="Logs">
      <p className="small muted" style={{ marginTop: 0 }}>What the app did (application log) and who changed what (audit trail). Secrets are removed from every entry before it is written.</p>
      <div className="row">
        <button onClick={() => setOpen('app')}>Application log</button>
        <button onClick={() => setOpen('audit')}>Audit trail</button>
      </div>
      {open === 'app' && <AppLogModal onClose={() => setOpen(null)} />}
      {open === 'audit' && <AuditModal onClose={() => setOpen(null)} />}
    </Card>
  );
}

function AppLogModal({ onClose }: { onClose: () => void }) {
  const [level, setLevel] = useState('info');
  const logs = useApi<any>(`/logs?level=${level}&limit=300`, { poll: 5000 });
  return (
    <Modal title="Application log" onClose={onClose} wide footer={<button onClick={onClose}>Close</button>}>
      <label className="f" style={{ maxWidth: 220 }}>Show<select value={level} onChange={(e) => setLevel(e.target.value)}><option value="debug">Everything (debug)</option><option value="info">Info and above</option><option value="warn">Warnings and errors</option><option value="error">Errors only</option></select></label>
      <div style={{ maxHeight: '60vh', overflow: 'auto', marginTop: 8 }}>
        <Async state={logs}>{(d) => d.entries.length ? d.entries.map((e: any, i: number) => <div key={i} className="small" style={{ borderBottom: '1px solid var(--border)', padding: '4px 0' }}><span className="muted">{fmtDate(e.at)}</span> <Pill value={e.level === 'error' ? 'failed' : e.level === 'warn' ? 'pending' : 'closed'} text={e.level} /> {e.msg} {e.outcome && <Pill value={e.outcome === 'succeeded' ? 'succeeded' : 'failed'} text={e.outcome} />}<div className="mono muted">{Object.entries(e).filter(([k]) => !['at', 'level', 'msg', 'outcome'].includes(k)).map(([k, v]) => `${k}=${typeof v === 'object' ? JSON.stringify(v) : v}`).join(' ')}</div></div>) : <Empty title="No log entries" />}</Async>
      </div>
    </Modal>
  );
}

function AuditModal({ onClose }: { onClose: () => void }) {
  const audit = useApi<any[]>('/audit?limit=200');
  return (
    <Modal title="Audit trail" onClose={onClose} wide footer={<button onClick={onClose}>Close</button>}>
      <div style={{ maxHeight: '60vh', overflow: 'auto' }}>
        <Async state={audit}>{(list) => list.length ? <table className="t"><tbody>{list.map((a) => <tr key={a.id}><td className="small muted">{fmtDate(a.at)}</td><td><b>{a.action}</b><div className="small muted">{a.actor} · {a.entity_type} {a.entity_id}</div></td></tr>)}</tbody></table> : <Empty title="No audit events yet" />}</Async>
      </div>
    </Modal>
  );
}

function RemoteAccess() {
  const st = useApi<any>('/remote');
  const toast = useToast();
  const [token, setToken] = useState<string | null>(null);
  return (
    <Card title="Use from another computer">
      <Async state={st}>{(d) => (
        <div className="stack">
          <p className="small" style={{ margin: 0 }}>Turn this on to open the app from your other laptop's browser — for example, review and pack on Windows while this computer makes products. Both computers must be on the same Wi-Fi, or both on <a href="https://tailscale.com/download" target="_blank" rel="noreferrer">Tailscale</a> (free; works from anywhere and encrypts the connection — recommended).</p>
          <label className="check"><input type="checkbox" checked={d.enabled} onChange={async (e) => { await api('/settings/remote', { method: 'PATCH', body: { enabled: e.target.checked } }); toast('Saved. Quit and restart the app for this to take effect.'); st.reload(); }} />Allow other computers (with the access token)</label>
          <div className="row">
            <ActionButton onClick={async () => { const r = await api('/remote/token', { body: {} }); setToken(r.token); st.reload(); }} confirm={d.hasToken ? 'Make a new token? The old one stops working and other computers must sign in again.' : undefined}>{d.hasToken ? 'Make a new access token' : 'Make an access token'}</ActionButton>
            <span className="small muted">{d.hasToken ? 'A token exists.' : 'No token yet — remote access stays off until you make one.'}</span>
          </div>
          {token && <div className="token-box"><div className="small">Copy this now; it is not shown again:</div><code className="mono">{token}</code></div>}
          <div className="kv small"><span>Open on the other computer</span><span>{d.addresses.length ? d.addresses.map((a: string) => <div key={a} className="mono">http://{a}:{d.port}</div>) : 'No network address found'}</span></div>
          <PublicHosts saved={d.publicHosts ?? []} onSaved={st.reload} />
          <label className="check"><input type="checkbox" checked={d.bindAddress === '127.0.0.1'} onChange={async (e) => { await api('/settings/remote', { method: 'PATCH', body: { bindAddress: e.target.checked ? '127.0.0.1' : '0.0.0.0' } }); toast('Saved. Quit and restart the app for this to take effect.'); st.reload(); }} />Only through the web address (not from other computers on this Wi-Fi)</label>
          <p className="small muted" style={{ margin: 0 }}>Addresses starting with 100. are Tailscale. Windows or macOS may ask whether to allow incoming connections the first time; allow it on private networks only. Keep the products, database and production on this one computer — don't copy the data folder into Dropbox or iCloud while the app runs.</p>
        </div>
      )}</Async>
    </Card>
  );
}

/** Web addresses that reach this app through a tunnel (docs/PUBLIC_ACCESS.md). Every visit to one needs the access token. */
function PublicHosts({ saved, onSaved }: { saved: string[]; onSaved: () => void }) {
  const [text, setText] = useState(saved.join('\n'));
  const [err, setErr] = useState<string | null>(null);
  const toast = useToast();
  useEffect(() => setText(saved.join('\n')), [saved.join('\n')]);
  const save = async () => {
    setErr(null);
    try {
      await api('/settings/remote', { method: 'PATCH', body: { publicHosts: text.split('\n').map((x) => x.trim()).filter(Boolean) } });
      toast('Saved'); onSaved();
    } catch (e) { setErr(errorText(e)); }
  };
  return (
    <div className="stack">
      <label className="f">Public web address <span className="field-help">one per line, for example daf.promptpimps.com. Only for a Cloudflare Tunnel set up as in the public access guide; visits to it always ask for the access token.</span><textarea rows={2} className="mono" value={text} onChange={(e) => setText(e.target.value)} /></label>
      <div className="row"><button className="small" onClick={save}>Save web address</button>{err && <span className="err small">{err}</span>}</div>
    </div>
  );
}

function System() {
  const st = useApi<any>('/system');
  return (
    <Card title="System">
      <Async state={st}>{(d) => (
        <div className="kv">
          <span>Node.js</span><span>{d.node}</span>
          <span>Platform</span><span>{d.platform}</span>
          <span>Data folder</span><span className="mono">{d.dataDir}</span>
          <span>Secret storage</span><span>{d.secretStore}</span>
          <span>Chrome</span><span>{d.chrome.available ? <Pill value="ready" text="Found" /> : <Pill value="failed" text="Not found" />} <span className="mono small">{d.chrome.path}</span></span>
          <span>Database schema</span><span>{d.schema.map((s: any) => `${s.name} (${fmtDate(s.applied_at, false)})`).join(', ')}</span>
          <span>Records</span><span>{d.counts.products} products · {d.counts.assets} files · {d.counts.jobs} jobs</span>
        </div>
      )}</Async>
    </Card>
  );
}
