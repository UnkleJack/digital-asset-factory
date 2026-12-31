// The settings next to a "send it back" note (owner, 2026-12-29). A number of pages in the note fills in the setting,
// in plain sight, so what you ask for and what gets made are the same thing.
import { useState, type ReactNode } from 'react';
import { countFromNote } from '../../src/core/noteCount.ts';
import { useApi } from './api.ts';
import { ParamsEditor } from './pages/Library.tsx';

type Settings = {
  typeName: string; drawn: boolean; countKey: string | null; current: Record<string, unknown>;
  fields: Record<string, { options?: Array<string | number>; min?: number; max?: number }>; hints: Record<string, string>;
};

/** `params` goes with the note when it's sent (undefined when nothing changes); `box` is the part to show under it. */
export function useRemakeSettings(versionId: string | null | undefined, note: string): { params?: Record<string, unknown>; box: ReactNode } {
  const st = useApi<Settings>(versionId ? `/versions/${versionId}/remake-settings` : null);
  const [picked, setPicked] = useState<{ versionId: string | null | undefined; values: Record<string, unknown> }>({ versionId, values: {} });
  const s = st.data;
  if (st.error) return { box: <p className="small" style={{ color: 'var(--warn)', margin: 0 }}>The settings for this product couldn't be loaded, so the new version keeps the ones it has. A note can't change its number of pages.</p> };
  if (!s || !Object.keys(s.current).length) return { box: null };
  const mine = picked.versionId === versionId ? picked.values : {};
  const set = Object.fromEntries(Object.entries(mine).filter(([, v]) => v !== undefined && v !== ''));
  // What you pick yourself wins over the number read from the note.
  const fromNote = s.countKey && !(s.countKey in set) ? countFromNote(note, s) : null;
  const value = { ...(fromNote?.value !== undefined && { [s.countKey!]: fromNote.value }), ...set };
  const changed = Object.fromEntries(Object.entries(value).filter(([k, v]) => v !== s.current[k]));
  return {
    params: Object.keys(changed).length ? changed : undefined,
    box: (
      <div className="remake-settings">
        <p className="small" style={{ margin: '0 0 8px' }}><b>{s.drawn ? 'What the new pages are drawn from.' : 'How many.'}</b> {s.drawn
          ? `The Factory draws a ${s.typeName.toLowerCase().replace(/ pages$/, ' page').replace(/ set$/, '')} itself, so a note can't change how it looks. These settings do.`
          : "A note can't change this by itself, so check it here."}</p>
        {fromNote && <p className="small" role="status" style={{ margin: '0 0 8px' }}>{fromNote.say}</p>}
        <ParamsEditor defaults={s.current} fields={s.fields} hints={s.hints} value={value} onChange={(v) => setPicked({ versionId, values: Object.fromEntries(Object.entries(v).filter(([k, x]) => k in mine || x !== value[k])) })} />
      </div>
    ),
  };
}
