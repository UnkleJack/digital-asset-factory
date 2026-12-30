import { useEffect, useRef, useState } from 'react';
import { vagueNote } from '../../src/core/stepNote.ts';
import type { HumanAction, HumanStep, ImageRecord, LogEntry, MachineStep } from '../../src/engine/records/types.ts';
import { ApiError, api, errorText, useApi } from './api.ts';
import { ActionButton, Async, Card, Empty, Modal, useToast } from './ui.tsx';
import { CompactList, CompactRow, useReveal } from './compact.tsx';
import { bytes, fmtDate, label } from './format.ts';
import { FileLink, kindFor, type PreviewItem } from './previews.tsx';

/**
 * Authorship records (owner, 2026-12-28): who made what in every product picture. The app writes down what the machine
 * did by itself. What a person did is only written here, by the person, when they do it.
 */
interface Row { id: string; slot: string; kept: boolean | null; why: string; machineSteps: number; humanSteps: number; waiting: number; firstPublished: string; picture: string | null }
interface Book { id: string; editions: { version: number; when: string; pictures: { order: number; record: string }[]; left_out: { record: string; version: number; why: string }[]; products: { order: number; title: string }[]; layout: { design: string; paper: string; settings: string } }[]; human_choices: { when: string; who: string; what: string; note: string }[] }
interface ProductRecords { records: Row[]; book: Book | null; unrecorded: number; yourName: string }
interface Detail { record: ImageRecord; suggested: { action: HumanAction; before_file: string; after_file: string }[]; summary: { claim: string[]; disclose: string[]; missing: string[]; text: string } }

const ACTIONS: { id: HumanAction; words: string }[] = [
  { id: 'drew', words: 'Drew it from nothing' },
  { id: 'redrew', words: 'Redrew part of it' },
  { id: 'added', words: 'Added something' },
  { id: 'removed', words: 'Removed something' },
  { id: 'arranged', words: 'Arranged it' },
];
const LOG_WORDS: Record<LogEntry['what'], string> = {
  imported: 'Imported', drawn_on_screen: 'Drawn in the pixel editor', edited_on_screen: 'Changed in the pixel editor', not_used: 'Made but not used', decision: 'Decision', final: 'Finished picture',
  published: 'Posted', registration: 'Registration', first_published: 'First published', ai_label: 'AI label', file_added: 'File added', correction: 'Correction',
};

const fileUrl = (id: string, name: string, download = false) => `/api/records/${id}/file?name=${encodeURIComponent(name)}${download ? '&download=1' : ''}`;
const preview = (id: string, name: string): PreviewItem => ({ key: `record:${id}:${name}`, title: `${id} ${name}`, url: fileUrl(id, name), kind: kindFor(name), downloadUrl: fileUrl(id, name, true), fileName: `${id}-${name.split('/').pop()}` });
const isImage = (name: string) => kindFor(name) === 'image';
const keptWords = (kept: boolean | null) => (kept === true ? 'kept' : kept === false ? 'turned away' : 'not decided yet');

/** Sends a file as it is, straight to disk on the server, so a big working file doesn't fill up the page's memory. */
async function uploadFile(id: string, folder: string, file: File): Promise<Detail & { file: string; inProduct: boolean }> {
  let res: Response;
  try {
    res = await fetch(`/api/records/${id}/files?folder=${folder}&name=${encodeURIComponent(file.name)}`, { method: 'POST', headers: { 'x-daf-client': '1', 'content-type': 'application/octet-stream' }, body: file });
  } catch {
    throw new ApiError('The file could not be sent. Is the app still running?', 0, 'offline', null);
  }
  const data = await res.json().catch(() => null);
  if (!res.ok) throw new ApiError(data?.error?.message ?? `${res.status} ${res.statusText}`, res.status, data?.error?.code ?? 'error', data?.error?.details);
  return data;
}

export function AuthorshipTab({ productId }: { productId: string }) {
  const st = useApi<ProductRecords>(`/records/product/${productId}`);
  const [open, setOpen] = useState<string | null>(null);
  const shown = useReveal(st.data?.records);
  useEffect(() => setOpen(null), [productId]);
  return (
    <Async state={st}>{(d) => open ? (
      <RecordView id={open} yourName={d.yourName} onBack={() => { setOpen(null); st.reload(); }} onName={st.reload} />
    ) : (
      <div className="stack">
        <Card title="Who made what">
          <p className="small muted" style={{ marginTop: 0 }}>One record per picture. The app writes down what the machine did. Open a picture to add your sketch, your working files and what you changed by hand. Do it when you do the work: every step gets today's date.</p>
          {d.unrecorded > 0 && <div className="banner info">{d.unrecorded} picture{d.unrecorded === 1 ? '' : 's'} here {d.unrecorded === 1 ? 'has' : 'have'} no record yet. The button for older pictures is on the Products page.</div>}
          {d.records.length === 0 ? <Empty title="No pictures recorded">Records are for product pictures. A product made only of words or boxes has none.</Empty> : (
            <CompactList total={d.records.length} shown={shown.shown.length} onMore={shown.more} noun="pictures">
              {shown.shown.map((r) => (
                <CompactRow key={r.id}
                  main={<span className="row-title">{r.picture && <img className="rec-thumb" src={fileUrl(r.id, r.picture)} alt="" loading="lazy" />}<span><b>{r.id}</b> {label(r.slot)}</span></span>}
                  sub={<>{keptWords(r.kept)}{r.why && ` (${r.why})`} · {r.machineSteps} by the machine · {r.humanSteps} by a person{r.firstPublished && ` · first posted ${r.firstPublished}`}</>}
                  actions={<>{r.waiting > 0 && <span className="pill warn">Say what you drew</span>}<button className="small" onClick={() => setOpen(r.id)}>Open</button></>} />
              ))}
            </CompactList>
          )}
        </Card>
        {d.book && <BookCard book={d.book} productId={productId} yourName={d.yourName} reload={st.reload} />}
      </div>
    )}</Async>
  );
}

function RecordView({ id, yourName, onBack, onName }: { id: string; yourName: string; onBack: () => void; onName: () => void }) {
  const st = useApi<Detail>(`/records/${id}`);
  const toast = useToast();
  const [step, setStep] = useState<null | { action: HumanAction; before_file: string; after_file: string }>(null);
  const [fixing, setFixing] = useState<number | null>(null);
  const [notInProduct, setNotInProduct] = useState(false);
  const files = (r: ImageRecord) => Object.keys(r.file_hashes);
  return (
    <Async state={st}>{(d) => {
      const r = d.record;
      const all = files(r);
      const inFolder = (test: (f: string) => boolean) => all.filter(test);
      const added = async (folder: string, file: File) => {
        const res = await uploadFile(id, folder, file);
        st.setData(res);
        toast(`Saved as ${res.file}`);
        if (folder === 'sketch') setStep({ action: 'drew', before_file: '', after_file: res.file });
        if (folder === 'edits') setStep({ action: 'redrew', before_file: r.used_in.at(-1)?.file ?? '', after_file: res.file });
        if (folder === 'final') setNotInProduct(!res.inProduct);
      };
      return (
        <div className="stack">
          <div className="spread">
            <div className="row"><button className="small" onClick={onBack}>Back to all pictures</button><h2 style={{ margin: 0 }}>{r.id} <span className="muted small">{label(r.slot)}{r.theme && ` · ${r.theme}`}</span></h2></div>
            <ActionButton className="small" title="Works out every file's fingerprint again and compares it with the one written down" onClick={async () => { const c = await api(`/records/${id}/check`); toast(c.ok ? `All ${c.files} files are exactly as recorded` : c.problems.join(' '), c.ok ? 'ok' : 'bad'); }}>Check the files</ActionButton>
          </div>

          <Card title="Files">
            <p className="small muted" style={{ marginTop: 0 }}>Nothing here is ever replaced. A new file gets a new name.</p>
            <FileGroup id={id} title="Your sketch" files={inFolder((f) => f.startsWith('01-sketch'))} button="Add my sketch" folder="sketch" onFile={added}
              note={r.machine_steps.length > 0 && !inFolder((f) => f.startsWith('01-sketch')).length ? 'The machine has already drawn this one, and the record shows the order things were added in.' : undefined} />
            {inFolder((f) => f.startsWith('imported/')).length > 0 && <FileGroup id={id} title="Imported" files={inFolder((f) => f.startsWith('imported/'))} />}
            <FileGroup id={id} title="Made by the machine, rejects too" files={inFolder((f) => f.startsWith('02-generated/'))} />
            <FileGroup id={id} title="Your working files and saved stages" files={inFolder((f) => f.startsWith('03-edits/'))} button="Add a working file" folder="edits" onFile={added} />
            <FileGroup id={id} title="Finished picture" files={inFolder((f) => f.startsWith('04-final'))} current={r.final_file} button="Add my finished picture" folder="final" onFile={added} />
            {notInProduct && <div className="banner warn">This finished picture is in the record, but the product still has the old one. The product's own files don't change from here.</div>}
            <FileGroup id={id} title="Signed papers" files={inFolder((f) => f.startsWith('05-paperwork/'))} button="Add a signed paper" folder="paperwork" onFile={added} />
          </Card>

          <Card title="What a person did" actions={<button className="primary small" onClick={() => setStep({ action: 'redrew', before_file: r.used_in.at(-1)?.file ?? '', after_file: '' })}>Add a step</button>}>
            {d.suggested.map((s) => <div key={s.after_file} className="banner info spread"><span>You drew or changed {s.after_file} in the pixel editor. Say what you did.</span><button className="small" onClick={() => setStep(s)}>Fill it in</button></div>)}
            {r.human_steps.length === 0 ? <p className="small muted" style={{ margin: 0 }}>Nothing yet. The app never adds a step here by itself.</p> : r.human_steps.map((h, i) => (
              <HumanStepRow key={i} id={id} n={i + 1} step={h} fixes={r.log.filter((l) => l.what === 'correction' && l.step === i + 1)} onFix={() => setFixing(i + 1)} />
            ))}
          </Card>

          <Card title="What the machine did">
            {r.machine_steps.length === 0 ? <p className="small muted" style={{ margin: 0 }}>No machine steps.</p> : r.machine_steps.map((m, i) => <MachineStepRow key={i} id={id} n={i + 1} step={m} />)}
          </Card>

          <Publication key={JSON.stringify(r.publication)} record={r} onSaved={st.setData} />

          <Card title="What to claim, and what to say a machine made" actions={<ActionButton className="small" onClick={async () => { await navigator.clipboard.writeText(d.summary.text); toast('Copied'); }}>Copy</ActionButton>}>
            <p className="small muted" style={{ marginTop: 0 }}>For a registration form or a buyer who asks. It leaves out your prompts, settings and seeds, so send this and not the whole record. It isn't legal advice.</p>
            <pre className="rec-text">{d.summary.text}</pre>
          </Card>

          <Card title="Everything that happened">
            <details><summary className="small">{r.log.length} entr{r.log.length === 1 ? 'y' : 'ies'}, oldest first</summary>
              <ul className="small rec-log">{r.log.map((l, i) => <li key={i}><span className="muted">{fmtDate(l.when)}</span> <b>{LOG_WORDS[l.what]}</b>{l.version ? ` (v${l.version})` : ''}{l.what === 'decision' && `: ${keptWords(l.kept ?? null)}`}{l.place && `: ${l.place}`}{l.file && ` ${l.file}`}{l.note && `. ${l.note}`}{l.filled_in_later && <span className="muted"> (filled in later from the app's logs)</span>}</li>)}</ul>
            </details>
          </Card>

          {step && <StepForm record={r} start={step} yourName={yourName} onUpload={(folder, f) => uploadFile(id, folder, f)} onClose={() => setStep(null)} onSaved={(next) => { st.setData(next); setStep(null); onName(); }} />}
          {fixing !== null && <CorrectionForm id={id} step={fixing} onClose={() => setFixing(null)} onSaved={(next) => { st.setData(next); setFixing(null); }} />}
        </div>
      );
    }}</Async>
  );
}

function PickFile({ children, onFile, className = 'small' }: { children: string; onFile: (f: File) => Promise<unknown>; className?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <>
      <input ref={input} type="file" hidden aria-label={children} onChange={async (e) => {
        const f = e.target.files?.[0];
        e.target.value = '';
        if (!f) return;
        setBusy(true);
        try { await onFile(f); } catch (err) { toast(errorText(err), 'bad'); } finally { setBusy(false); }
      }} />
      <button type="button" className={className} disabled={busy} onClick={() => input.current?.click()}>{busy ? 'Saving…' : children}</button>
    </>
  );
}

function FileGroup({ id, title, files, current, button, folder, onFile, note }: { id: string; title: string; files: string[]; current?: string; button?: string; folder?: string; onFile?: (folder: string, f: File) => Promise<void>; note?: string }) {
  return (
    <div className="rec-group">
      <div className="spread"><b className="small">{title}</b>{button && <PickFile onFile={(f) => onFile!(folder!, f)}>{button}</PickFile>}</div>
      {files.length === 0 ? <span className="small muted">None{note && `. ${note}`}</span> : (
        <div className="rec-files">{files.map((f) => (
          <FileLink key={f} item={preview(id, f)} className="rec-file">
            {isImage(f) && <img className="rec-thumb" src={fileUrl(id, f)} alt="" loading="lazy" />}
            <span className="small">{f.split('/').pop()}{current && files.length > 1 && f === current && ' (current)'}</span>
          </FileLink>
        ))}</div>
      )}
    </div>
  );
}

function HumanStepRow({ id, n, step, fixes, onFix }: { id: string; n: number; step: HumanStep; fixes: LogEntry[]; onFix: () => void }) {
  return (
    <div className="rec-step">
      <div className="spread"><span><b>{n}. {step.who} {step.action}</b>: {step.what_changed}</span><button className="small" onClick={onFix}>Correct it</button></div>
      <div className="small muted">{fmtDate(step.when)} · {step.before_file ? <>before <FileLink item={preview(id, step.before_file)}>{step.before_file}</FileLink>, </> : ''}after <FileLink item={preview(id, step.after_file)}>{step.after_file}</FileLink></div>
      {fixes.map((f, i) => <div key={i} className="small">Correction, {fmtDate(f.when)}: {f.note}</div>)}
    </div>
  );
}

function MachineStepRow({ id, n, step: m }: { id: string; n: number; step: MachineStep }) {
  const box = (name: string, v: string) => <><span>{name}</span><span>{v || <span className="muted">not known</span>}</span></>;
  return (
    <div className="rec-step">
      <div><b>{n}. {m.model || 'Not known'}</b>{m.model_version && ` ${m.model_version}`}{m.version ? ` for v${m.version}` : ''}{m.output_file && <>: <FileLink item={preview(id, m.output_file)}>{m.output_file}</FileLink></>}</div>
      <div className="small muted">{m.when ? fmtDate(m.when) : 'Date not known'}{m.filled_in_later && ' · filled in later from the app\'s logs'}</div>
      <details><summary className="small">Seed, settings and prompt (private)</summary>
        <div className="kv rec-kv">{box('Seed', m.seed)}{box('Settings', m.settings)}{box('Prompt', m.prompt)}{m.input_file && box('Made from', m.input_file)}{box('App version', m.daf_version)}</div>
      </details>
    </div>
  );
}

function Publication({ record: r, onSaved }: { record: ImageRecord; onSaved: (d: Detail) => void }) {
  const toast = useToast();
  const p = r.publication;
  const [f, setF] = useState({ first_published: p.first_published, ai_label: p.ai_label, registration: p.registration });
  const changed = (Object.keys(f) as (keyof typeof f)[]).some((k) => f[k].trim() !== p[k]);
  const field = (k: keyof typeof f, name: string, help: string) => <label className="f">{name} <span className="field-help">{help}</span><input value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })} /></label>;
  return (
    <Card title="Decision and publication">
      <div className="kv" style={{ marginBottom: 12 }}>
        <span>Decision</span><span>{label(keptWords(r.decision.kept))}{r.decision.why && `: ${r.decision.why}`}</span>
        <span>Posted at</span><span>{p.where || <span className="muted">nowhere yet</span>}</span>
      </div>
      <div className="grid g3">
        {field('first_published', 'First published', 'The app fills this in when you post it. Year-month-day.')}
        {field('ai_label', 'AI label', 'What the listing says about AI.')}
        {field('registration', 'Registration', 'The number, once you have one.')}
      </div>
      <div className="row" style={{ marginTop: 10 }}><ActionButton className="primary small" disabled={!changed} onClick={async () => { onSaved(await api(`/records/${r.id}`, { method: 'PATCH', body: f })); toast('Saved. The old value stays in the history.'); }}>Save</ActionButton></div>
    </Card>
  );
}

function StepForm({ record, start, yourName, onUpload, onClose, onSaved }: { record: ImageRecord; start: { action: HumanAction; before_file: string; after_file: string }; yourName: string; onUpload: (folder: string, f: File) => Promise<Detail & { file: string }>; onClose: () => void; onSaved: (d: Detail) => void }) {
  const toast = useToast();
  const [r, setR] = useState(record);
  const [f, setF] = useState({ who: yourName, what_changed: '', ...start });
  const [remember, setRemember] = useState(!yourName);
  const [err, setErr] = useState<string | null>(null);
  const names = Object.keys(r.file_hashes).filter((x) => !x.startsWith('05-paperwork/'));
  const tip = vagueNote(f.what_changed);
  const someoneElse = !!yourName && !!f.who.trim() && f.who.trim().toLowerCase() !== yourName.toLowerCase();
  const signed = Object.keys(r.file_hashes).some((x) => x.startsWith('05-paperwork/'));
  const picker = (k: 'before_file' | 'after_file', title: string, help: string, none: string) => (
    <div>
      <label className="f">{title} <span className="field-help">{help}</span>
        <select value={f[k]} onChange={(e) => setF({ ...f, [k]: e.target.value })}><option value="">{none}</option>{names.map((n) => <option key={n} value={n}>{n}</option>)}</select>
      </label>
      <div className="row" style={{ marginTop: 6 }}>
        {f[k] && isImage(f[k]) && <img className="rec-thumb" src={fileUrl(r.id, f[k])} alt="" />}
        <PickFile onFile={async (file) => { const res = await onUpload('edits', file); setR(res.record); setF((x) => ({ ...x, [k]: res.file })); }}>Add a file from my computer</PickFile>
      </div>
    </div>
  );
  const save = async () => {
    setErr(null);
    try {
      const next = await api<Detail>(`/records/${r.id}/steps`, { body: f });
      if (remember && f.who.trim()) await api('/settings/records', { method: 'PATCH', body: { yourName: f.who.trim() } });
      toast('Step saved');
      onSaved(next);
    } catch (e) {
      setErr(errorText(e));
    }
  };
  return (
    <Modal title={`Add a step to ${r.id}`} wide onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" disabled={!f.who.trim() || !f.after_file || f.what_changed.trim().length < 3} onClick={save}>Save this step</ActionButton></>}>
      <div className="stack">
        <p className="small muted" style={{ margin: 0 }}>Only write down what you really did. It gets today's date and can't be changed afterwards, only corrected.</p>
        <div className="grid g2">
          <label className="f">Who did it<input value={f.who} onChange={(e) => setF({ ...f, who: e.target.value })} placeholder="Your name" /></label>
          <label className="f">What kind of step<select value={f.action} onChange={(e) => setF({ ...f, action: e.target.value as HumanAction })}>{ACTIONS.map((a) => <option key={a.id} value={a.id}>{a.words}</option>)}</select></label>
        </div>
        {(!yourName || remember) && <label className="check small"><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> That's me. Fill this name in next time.</label>}
        {someoneElse && !signed && <div className="banner warn">If someone else drew this, their part is theirs until they sign it over to you in writing. Get that paper, then add it under Signed papers.</div>}
        <div className="grid g2">
          {picker('before_file', 'Before', f.action === 'drew' ? 'Leave empty if you started from nothing.' : 'The file you started from.', f.action === 'drew' ? 'Nothing, a blank page' : 'Pick a file')}
          {picker('after_file', 'After', 'The file you ended up with.', 'Pick a file')}
        </div>
        <label className="f">What you changed<textarea rows={3} maxLength={4000} value={f.what_changed} onChange={(e) => setF({ ...f, what_changed: e.target.value })} placeholder="redrew the left wing and added scales" /></label>
        {tip && <div className="small rec-tip">{tip}</div>}
        {err && <div className="err">{err}</div>}
      </div>
    </Modal>
  );
}

function CorrectionForm({ id, step, onClose, onSaved }: { id: string; step: number; onClose: () => void; onSaved: (d: Detail) => void }) {
  const [note, setNote] = useState('');
  return (
    <Modal title={`Correct step ${step}`} onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" disabled={note.trim().length < 3} onClick={async () => onSaved(await api(`/records/${id}/corrections`, { body: { step, note } }))}>Save the correction</ActionButton></>}>
      <p className="small muted" style={{ marginTop: 0 }}>The step stays as it was written, and the correction goes next to it.</p>
      <label className="f">What was wrong, and what is right<textarea rows={3} maxLength={4000} value={note} onChange={(e) => setNote(e.target.value)} /></label>
    </Modal>
  );
}

const CHOICES = [['picked', 'Picked what goes in'], ['left out', 'Left something out'], ['ordered', 'Chose the order'], ['laid out', 'Chose the layout']] as const;

function BookCard({ book, productId, yourName, reload }: { book: Book; productId: string; yourName: string; reload: () => void }) {
  const [f, setF] = useState({ who: yourName, what: 'picked', note: '' });
  const toast = useToast();
  const e = book.editions.at(-1)!;
  return (
    <Card title={`The set as a whole (${book.id})`}>
      <p className="small muted" style={{ marginTop: 0 }}>What went into v{e.version}, which you approved {fmtDate(e.when)}. The app doesn't know who chose the pictures, their order or the layout, so write that here if it was you.</p>
      <div className="kv">
        {e.products.length > 0 && <><span>Products, in order</span><span>{e.products.map((p) => p.title).join(', ')}</span></>}
        <span>Pictures, in order</span><span>{e.pictures.map((p) => p.record).join(', ') || 'none'}</span>
        <span>Left out</span><span>{e.left_out.length ? e.left_out.map((l) => `${l.record} v${l.version}${l.why ? ` (${l.why})` : ''}`).join(', ') : 'nothing'}</span>
        <span>Layout</span><span>{[e.layout.design, e.layout.paper].filter(Boolean).join(', ')}</span>
      </div>
      {book.human_choices.map((c, i) => <div key={i} className="rec-step"><b>{c.who} {c.what}</b>: {c.note} <span className="small muted">{fmtDate(c.when)}</span></div>)}
      <div className="row rec-choice">
        <label className="f">Who<input value={f.who} onChange={(x) => setF({ ...f, who: x.target.value })} /></label>
        <label className="f">What<select value={f.what} onChange={(x) => setF({ ...f, what: x.target.value })}>{CHOICES.map(([id, words]) => <option key={id} value={id}>{words}</option>)}</select></label>
        <label className="f" style={{ flex: 1 }}>What you chose, and why<input value={f.note} maxLength={4000} onChange={(x) => setF({ ...f, note: x.target.value })} placeholder="simple dragons first, the detailed ones last" /></label>
        <ActionButton className="small" disabled={!f.who.trim() || f.note.trim().length < 3} onClick={async () => { await api(`/records/product/${productId}/choices`, { body: f }); setF({ ...f, note: '' }); toast('Saved'); reload(); }}>Save</ActionButton>
      </div>
    </Card>
  );
}

interface OldList { preview: { products: { productId: string; title: string; type: string; versions: number; pictures: number; records: number; missing: number; noSeed: number }[]; pictures: number; records: number; missing: number; noSeed: number; bytes: number; freeBytes: number | null }; state: { running: boolean; total: number; done: number; finishedAt: string | null; failed: { what: string; error: string }[] } }

/** Products page: a line that is only there while pictures without a record exist, and the list behind it. */
export function OldPicturesNote() {
  const st = useApi<OldList>('/records/old');
  const [open, setOpen] = useState(false);
  const n = st.data?.preview.pictures ?? 0;
  if (!n && !open) return null;
  return (
    <>
      <div className="banner info spread"><span>{n} picture{n === 1 ? ' has' : 's have'} no authorship record yet.</span><button className="small" onClick={() => setOpen(true)}>See the list</button></div>
      {open && <OldPictures onClose={() => { setOpen(false); st.reload(); }} />}
    </>
  );
}

function OldPictures({ onClose }: { onClose: () => void }) {
  const [running, setRunning] = useState(false);
  const st = useApi<OldList>('/records/old', { poll: running ? 1000 : undefined });
  useEffect(() => { if (st.data) setRunning(st.data.state.running); }, [st.data]);
  const p = st.data?.preview;
  return (
    <Modal title="Pictures without a record" wide onClose={onClose} footer={<><button onClick={onClose}>Close</button>{p && p.pictures > 0 && !running && <ActionButton className="primary" onClick={async () => { await api('/records/old', { body: { seen: p.pictures } }); setRunning(true); st.reload(); }}>Make {p.records} record{p.records === 1 ? '' : 's'}</ActionButton>}</>}>
      <Async state={st}>{({ preview: l, state: s }) => (
        <div className="stack">
          {s.running && <div className="banner info"><span className="spinner" /> Making records: {s.done} of {s.total} pictures done. You can close this and keep working.</div>}
          {!s.running && s.finishedAt && <div className="banner info">Done. {s.done} picture{s.done === 1 ? '' : 's'} recorded.</div>}
          {s.failed.length > 0 && <div className="banner warn">{s.failed.length} could not be recorded: {s.failed[0]!.error}</div>}
          {!s.running && l.pictures > 0 && <>
            <p className="small" style={{ margin: 0 }}>Nothing has been written yet. The button copies these {l.pictures} pictures into {l.records} record{l.records === 1 ? '' : 's'}: every version of the same picture goes in one record. Your product files stay where they are.</p>
            <p className="small muted" style={{ margin: 0 }}>It fills in what the app's logs know and marks it "filled in later". Anything the logs don't know stays empty, and it adds no steps by a person. Needs about {bytes(l.bytes)}{l.freeBytes !== null && `; ${bytes(l.freeBytes)} is free`}.</p>
          </>}
          {l.missing > 0 && <p className="small muted" style={{ margin: 0 }}>{l.missing} more picture{l.missing === 1 ? '' : 's'} can't be recorded because the file is gone from the disk.</p>}
          {l.products.length > 0 && <CompactList total={l.products.length} shown={l.products.length} noun="products">
            <table className="t"><thead><tr><th>Product</th><th>Versions</th><th>Pictures</th><th>Records</th><th>Seed not known</th><th>File gone</th></tr></thead>
              <tbody>{l.products.map((x) => <tr key={x.productId}><td>{x.title}<div className="small muted">{label(x.type)}</div></td><td>{x.versions}</td><td>{x.pictures}</td><td>{x.records}</td><td>{x.noSeed || ''}</td><td>{x.missing || ''}</td></tr>)}</tbody></table>
          </CompactList>}
          {l.products.length === 0 && !s.finishedAt && <Empty title="Every picture has a record" />}
        </div>
      )}</Async>
    </Modal>
  );
}
