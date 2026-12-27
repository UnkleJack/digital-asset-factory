import { useEffect, useRef, useState } from 'react';
import { api, errorText } from './api.ts';
import { Modal, useToast } from './ui.tsx';
import { label } from './format.ts';

/**
 * The visual editor (owner, 2026-12-05: "overhaul the edit surface"; decided: a visual editor with a live preview, and
 * two clear buttons, Save as new version and Save as a variation). The form is built from the product's own words:
 * every line of text is a box, every list can grow, shrink and be reordered. The pages on the right are redrawn from
 * the edits a moment after each change, with the product's own design and paper; nothing is saved until a Save button.
 */

type Json = string | number | boolean | null | Json[] | { [k: string]: Json };
type Issue = { path: string; message: string };

const words = (k: string) => label(k.replace(/([A-Z])/g, ' $1').toLowerCase());

/** An empty item shaped like an existing one, for "Add". */
function blankLike(v: Json): Json {
  if (typeof v === 'string') return '';
  if (typeof v === 'number') return 0;
  if (typeof v === 'boolean') return false;
  if (Array.isArray(v)) return [];
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, blankLike(x)]));
  return '';
}

function Field({ name, value, path, issues, onChange }: { name: string; value: Json; path: string; issues: Issue[]; onChange: (v: Json) => void }) {
  const mine = issues.filter((i) => i.path === path);
  const err = mine.length ? <span className="ce-err">{mine.map((i) => i.message).join('; ')}</span> : null;
  if (typeof value === 'string') {
    const long = value.length > 70 || value.includes('\n');
    return (
      <label className="f ce-field">{name}{long ? <textarea rows={Math.min(6, Math.ceil(value.length / 70) + 1)} value={value} onChange={(e) => onChange(e.target.value)} /> : <input value={value} onChange={(e) => onChange(e.target.value)} />}{err}</label>
    );
  }
  if (typeof value === 'number') return <label className="f ce-field">{name}<input type="number" value={value} onChange={(e) => onChange(e.target.value === '' ? 0 : Number(e.target.value))} />{err}</label>;
  if (typeof value === 'boolean') return <label className="check ce-field"><input type="checkbox" checked={value} onChange={(e) => onChange(e.target.checked)} />{name}{err}</label>;
  if (Array.isArray(value)) return <ListField name={name} value={value} path={path} issues={issues} onChange={onChange} err={err} />;
  if (value && typeof value === 'object') {
    return (
      <fieldset className="ce-group"><legend>{name}</legend>
        {Object.entries(value).map(([k, v]) => <Field key={k} name={words(k)} value={v} path={path ? `${path}.${k}` : k} issues={issues} onChange={(nv) => onChange({ ...value, [k]: nv })} />)}
        {err}
      </fieldset>
    );
  }
  return null;
}

function ListField({ name, value, path, issues, onChange, err }: { name: string; value: Json[]; path: string; issues: Issue[]; onChange: (v: Json) => void; err: React.ReactNode }) {
  const set = (i: number, v: Json) => onChange(value.map((x, n) => (n === i ? v : x)));
  const move = (i: number, d: -1 | 1) => { const n = [...value]; const [x] = n.splice(i, 1); n.splice(i + d, 0, x); onChange(n); };
  return (
    <fieldset className="ce-group"><legend>{name} <span className="small muted">({value.length})</span></legend>
      {value.map((item, i) => (
        <div key={i} className="ce-item">
          <div className="ce-item-body"><Field name={`${i + 1}.`} value={item} path={`${path}.${i}`} issues={issues} onChange={(v) => set(i, v)} /></div>
          <div className="ce-item-tools">
            <button type="button" className="small ghost" disabled={i === 0} onClick={() => move(i, -1)} aria-label={`Move ${i + 1} up`}>↑</button>
            <button type="button" className="small ghost" disabled={i === value.length - 1} onClick={() => move(i, 1)} aria-label={`Move ${i + 1} down`}>↓</button>
            <button type="button" className="small ghost" onClick={() => onChange(value.filter((_, n) => n !== i))} aria-label={`Remove ${i + 1}`}>✕</button>
          </div>
        </div>
      ))}
      <button type="button" className="small" onClick={() => onChange([...value, value.length ? blankLike(value[value.length - 1]) : ''])}>+ Add</button>
      {err}
    </fieldset>
  );
}

type AiAssist = { model: string; generationRunIds: string[]; note: string };

/**
 * "Ask the AI to rewrite" (owner, 2026-12-09, option B): type what should change, the AI puts its version of the words
 * in the form, and nothing is saved until you press a Save button. Undo puts back the words from before.
 */
function AiRewrite({ versionId, current, onWords }: { versionId: string; current: () => Json | undefined; onWords: (content: Json, assist: AiAssist | null) => void }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [undo, setUndo] = useState<Json | null>(null);
  const toast = useToast();
  const run = async () => {
    const before = current();
    if (before === undefined) return;
    setErr(null);
    setBusy(true);
    try {
      const r = await api<{ content: Json; aiAssist: AiAssist }>(`/versions/${versionId}/ai-rewrite`, { body: { note, content: before } });
      setUndo(before);
      onWords(r.content, r.aiAssist);
      toast("The AI's words are in the form. Check them, then save.");
    } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  return (
    <div className="ce-ai">
      <label className="f">Ask the AI to rewrite <span className="field-help">Say what should change. The AI rewrites the words in the form below and keeps the rest. Nothing is saved until you press Save. It can't change the page layout.</span>
        <textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1500} placeholder="e.g. make the weekly focus lines about fitness and healthy eating" />
      </label>
      <div className="row" style={{ gap: 8, marginTop: 6 }}>
        <button type="button" className="small primary" disabled={busy || note.trim().length < 3} onClick={run}>{busy ? <><span className="spinner" /> The AI is rewriting…</> : 'Rewrite with the AI'}</button>
        {undo !== null && !busy && <button type="button" className="small" onClick={() => { onWords(undo, null); setUndo(null); }}>Undo the AI's rewrite</button>}
      </div>
      {err && <div className="err" style={{ marginTop: 6 }}>{err}</div>}
    </div>
  );
}

export function ContentEditor({ version, product, aiWritesWords, onClose, onDone, onVariation }: { version: any; product: { id: string; title: string }; aiWritesWords?: boolean; onClose: () => void; onDone: (newVersionId: string) => void; onVariation: (productId: string) => void }) {
  const [assist, setAssist] = useState<AiAssist | null>(null);
  const [content, setContent] = useState<Json>(structuredClone(version.content));
  const [rawMode, setRawMode] = useState(false);
  const [raw, setRaw] = useState('');
  const [note, setNote] = useState('');
  const [issues, setIssues] = useState<Issue[]>([]);
  const [err, setErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [preview, setPreview] = useState<{ pages: string[]; pageCount: number; overflow: { page: number; text: string }[] } | null>(null);
  const [drawing, setDrawing] = useState(false);
  const toast = useToast();
  const seq = useRef(0);
  const changed = JSON.stringify(content) !== JSON.stringify(version.content);

  // Redraw the first pages a moment after each change.
  useEffect(() => {
    const mine = ++seq.current;
    setDrawing(true);
    const t = setTimeout(async () => {
      try {
        const r = await api(`/versions/${version.id}/edit-preview`, { body: { content, pages: 3 } });
        if (mine !== seq.current) return;
        setPreview(r);
        setIssues([]);
      } catch (e: any) {
        if (mine !== seq.current) return;
        setIssues(Array.isArray(e?.details) ? e.details : []);
      } finally {
        if (mine === seq.current) setDrawing(false);
      }
    }, 700);
    return () => clearTimeout(t);
  }, [JSON.stringify(content)]); // eslint-disable-line react-hooks/exhaustive-deps

  const current = (): Json | undefined => {
    if (!rawMode) return content;
    try { return JSON.parse(raw); } catch { setErr('The raw text is not valid JSON yet.'); return undefined; }
  };
  const saveVersion = async () => {
    setErr(null);
    const c = current();
    if (c === undefined) return;
    setBusy(true);
    try { const r = await api(`/versions/${version.id}/edit`, { body: { content: c, note: note || (assist ? `Words rewritten by the AI: ${assist.note}`.slice(0, 500) : 'Words edited'), ...(assist && { aiAssist: assist }) } }); toast('Saved as a new version. It is being drawn and checked now.'); onDone(r.newVersionId); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };
  const saveVariation = async () => {
    setErr(null);
    const c = current();
    if (c === undefined) return;
    setBusy(true);
    try { const r = await api(`/products/${product.id}/variations`, { body: { content: c } }); toast('Saved as a variation: a new product with these words, in Review as soon as it is made.'); onVariation(r.productId); } catch (e) { setErr(errorText(e)); } finally { setBusy(false); }
  };

  return (
    <Modal title={`Edit the words: ${product.title}`} wide onClose={onClose} footer={<>
      <button onClick={onClose}>Cancel</button>
      <button disabled={busy || (!changed && !rawMode)} onClick={saveVariation} title="Keep this product as it is, and make a new product with these words">Save as a variation</button>
      <button className="primary" disabled={busy || (!changed && !rawMode)} onClick={saveVersion} title="Replace this product's words: a new version of the same product">Save as new version</button>
    </>}>
      <p className="small muted" style={{ marginTop: 0 }}><b>Save as new version</b> changes this product (any approval of it is withdrawn until you approve the new one). <b>Save as a variation</b> leaves this product alone and makes a new product with these words. Either way it is drawn again and checked by QA.</p>
      <div className="ce">
        <div className="ce-form">
          {aiWritesWords && <AiRewrite versionId={version.id} current={current} onWords={(c, a) => { if (rawMode) setRaw(JSON.stringify(c, null, 2)); setContent(c); setAssist(a); }} />}
          {rawMode ? (
            <textarea rows={22} value={raw} onChange={(e) => setRaw(e.target.value)} className="mono" spellCheck={false} />
          ) : content && typeof content === 'object' && !Array.isArray(content)
            ? Object.entries(content).map(([k, v]) => <Field key={k} name={words(k)} value={v} path={k} issues={issues} onChange={(nv) => setContent({ ...(content as object), [k]: nv })} />)
            : <Field name="Content" value={content} path="" issues={issues} onChange={setContent} />}
          <label className="f" style={{ marginTop: 10 }}>What changed (optional)<input value={note} onChange={(e) => setNote(e.target.value)} placeholder="e.g. friendlier weekly prompts" /></label>
          <button type="button" className="linkish small" style={{ marginTop: 6 }} onClick={() => { if (rawMode) { try { setContent(JSON.parse(raw)); setRawMode(false); } catch { setErr('The raw text is not valid JSON yet.'); } } else { setRaw(JSON.stringify(content, null, 2)); setRawMode(true); } }}>{rawMode ? 'Back to the form' : 'Advanced: edit as raw text (JSON)'}</button>
          {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
        </div>
        <div className="ce-preview">
          <div className="small muted" style={{ marginBottom: 6 }}>{rawMode ? 'Preview follows the form (switch back to see raw edits drawn)' : drawing ? 'Redrawing…' : preview ? `First ${preview.pages.length} of ${preview.pageCount} pages, with your edits` : 'Drawing…'}</div>
          {issues.length > 0 && <div className="banner warn">Not drawn yet: {issues.length} box{issues.length === 1 ? '' : 'es'} {issues.length === 1 ? 'needs' : 'need'} fixing (marked in red).</div>}
          {preview && preview.overflow.length > 0 && <div className="banner warn">Some text would be cut off: {preview.overflow.slice(0, 3).map((o) => `page ${o.page} ("${o.text.slice(0, 30)}…")`).join(', ')}. QA would stop this version; shorten it.</div>}
          {preview?.pages.map((src, i) => <img key={i} src={src} alt={`Page ${i + 1} with your edits`} className={drawing ? 'stale' : ''} />)}
        </div>
      </div>
    </Modal>
  );
}
