import { useEffect, useMemo, useState } from 'react';
import { errorText } from './api.ts';

// Note for the AI as options (owner, 2026-12-14): A, B and C are ideas the AI writes fresh for this product (or a fixed
// list when it can't), D is the owner's own box. Picks can be combined. Everything chosen is joined into the one note the
// factory already takes, so nothing downstream changes. Used on the arcade Make it panel and the New product form.
export interface PicksResult { picks: string[]; source: 'ai' | 'fallback'; model: string | null; notice: string | null }
const LETTERS = ['A', 'B', 'C'];

export function NotePicks({ ask, resetKey, max, hint, own, setOwn, onChange }: {
  ask: (avoid: string[]) => Promise<PicksResult>;
  /** Asked once when this changes (a new task or product type), never on its own: the page may refresh itself. */
  resetKey: string;
  max: number;
  hint: string;
  own: string;
  setOwn: (v: string) => void;
  onChange: (brief: string) => void;
}) {
  const [res, setRes] = useState<PicksResult | null>(null);
  const [loading, setLoading] = useState(true);
  const [problem, setProblem] = useState<string | null>(null);
  const [chosen, setChosen] = useState<number[]>([]);
  const load = async (avoid: string[]) => {
    setLoading(true);
    setProblem(null);
    try {
      setRes(await ask(avoid));
      setChosen([]);
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load([]); }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const text = useMemo(() => [...[...chosen].sort((a, b) => a - b).map((i) => res?.picks[i] ?? ''), own.trim()].map((x) => x.trim()).filter(Boolean).join(' '), [chosen, own, res]);
  useEffect(() => { onChange(text); }, [text]); // eslint-disable-line react-hooks/exhaustive-deps
  const over = text.length > max;
  return (
    <fieldset className="note-picks">
      <legend>Note for the AI (optional): pick any, and add your own</legend>
      {loading ? <p className="hint-line field-help blink-slow">The AI is writing ideas...</p> : null}
      {problem ? <p className="form-error" role="alert">{problem}</p> : null}
      {res?.notice ? <p className="fine field-help">{res.notice}</p> : null}
      {(res?.picks ?? []).map((p, i) => {
        const on = chosen.includes(i);
        return (
          <button key={p} type="button" className={`stat-pick pick-option${on ? ' on' : ''}`} data-nav aria-pressed={on} onClick={() => setChosen(on ? chosen.filter((c) => c !== i) : [...chosen, i])}>
            <span className="pick-box" aria-hidden="true">{LETTERS[i]}</span>
            <span className="pick-text"><span className="task-title">{p}</span></span>
          </button>
        );
      })}
      <button type="button" className="arc-btn small" data-nav disabled={loading} onClick={() => void load(res?.picks ?? [])}>New ideas</button>
      <label>D · Your own idea<textarea data-nav value={own} onChange={(e) => setOwn(e.target.value)} rows={2} placeholder={hint || 'e.g. gentle wording for busy parents'} /></label>
      <p className={over ? 'form-error' : 'fine field-help'} role={over ? 'alert' : undefined}>{text.length}/{max} characters{over ? '. Too long: untick a pick or shorten your own idea.' : ''}</p>
    </fieldset>
  );
}

// The product's own title (owner, 2026-12-15): the AI suggests a sellable one, the owner can overwrite it. A task's
// title is never used. Left empty, the factory uses the product type's own default title.
export interface TitleIdeaResult { title: string; source: 'ai' | 'fallback'; model: string | null; notice: string | null }

export function TitleBox({ ask, resetKey, value, setValue, max = 120 }: {
  ask: (avoid: string[]) => Promise<TitleIdeaResult>;
  resetKey: string;
  value: string;
  setValue: (v: string) => void;
  max?: number;
}) {
  const [loading, setLoading] = useState(true);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [seen, setSeen] = useState<string[]>([]);
  const [touched, setTouched] = useState(false);
  const load = async (replace: boolean) => {
    setLoading(true);
    setProblem(null);
    try {
      const r = await ask(seen);
      setNotice(r.notice);
      setSeen((cur) => [...cur, r.title].slice(-9));
      // The first idea fills the box only if the owner hasn't typed; asking again always replaces it.
      if (replace || !touched) setValue(r.title);
    } catch (e) {
      setProblem(errorText(e));
    } finally {
      setLoading(false);
    }
  };
  useEffect(() => { void load(false); }, [resetKey]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <div className="title-box">
      <label>Title (the product's name: on the cover and the listing)
        <input data-nav data-autofocus value={value} maxLength={max} placeholder={loading ? 'The AI is writing a title...' : 'Leave empty for the standard title'} onChange={(e) => { setTouched(true); setValue(e.target.value); }} />
      </label>
      {notice ? <p className="fine field-help">{notice}</p> : null}
      {problem ? <p className="form-error" role="alert">{problem}</p> : null}
      <button type="button" className="arc-btn small" data-nav disabled={loading} onClick={() => void load(true)}>{loading ? 'Writing...' : 'New title idea'}</button>
    </div>
  );
}
