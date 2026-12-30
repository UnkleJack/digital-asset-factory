import { useEffect, useRef, useState } from 'react';
import { api, useApi } from './api.ts';
import { ActionButton, Async, Modal, useToast } from './ui.tsx';
import { ago } from './format.ts';

/*
 * "Build from this picture" (owner, 2026-12-30). A picture on the Imports shelf goes to ComfyUI on this computer, and the
 * new picture lands on the same shelf. The one you started from is not changed.
 */

type WayInfo = { id: 'reference' | 'cleanup'; name: string; help: string; ready: boolean; words: string; closeness: number | null };
type Options = { status: { reachable: boolean; why?: string }; ways: WayInfo[] };

export function BuildFromWindow({ item, onClose, onStarted }: { item: any; onClose: () => void; onStarted: () => void }) {
  const opts = useApi<Options>('/references/build-options');
  const toast = useToast();
  const [way, setWay] = useState<WayInfo['id'] | null>(null);
  // Kept per way, so switching back and forth doesn't lose what was typed.
  const [words, setWords] = useState<Record<string, string>>({});
  const [close, setClose] = useState<Record<string, number>>({});
  const ways = opts.data?.ways ?? [];
  const chosen = ways.find((w) => w.id === way) ?? ways.find((w) => w.ready) ?? null;
  const text = chosen ? words[chosen.id] ?? chosen.words : '';
  const closeness = chosen ? close[chosen.id] ?? chosen.closeness : null;
  const canStart = !!opts.data?.status.reachable && !!chosen?.ready && text.trim().length >= 3;
  const start = async () => {
    await api(`/references/${item.id}/build`, { body: { way: chosen!.id, words: text, ...(close[chosen!.id] !== undefined && { closeness: close[chosen!.id] }) } });
    toast('ComfyUI is drawing. The new picture shows up here when it is done.');
    onStarted();
  };
  return (
    <Modal title="Build from this picture" wide onClose={onClose} footer={<><button onClick={onClose}>Cancel</button><ActionButton className="primary" disabled={!canStart} onClick={start}>Draw it</ActionButton></>}>
      <Async state={opts}>{(d: Options) => (
        <div className="build-from">
          <img src={`/api/references/${item.id}/file`} alt={item.label} />
          <div className="stack">
            {!d.status.reachable && <div className="err">{d.status.why}</div>}
            {d.ways.map((w) => (
              <label key={w.id} className="check">
                <input type="radio" name="way" checked={chosen?.id === w.id} disabled={!w.ready} onChange={() => setWay(w.id)} />
                <span><b>{w.name}</b><br /><span className="small muted">{w.help}{!w.ready && ' Its ComfyUI workflow has not been added yet.'}</span></span>
              </label>
            ))}
            {chosen && <>
              <label className="f">What to draw<textarea rows={5} maxLength={1000} value={text} onChange={(e) => setWords({ ...words, [chosen.id]: e.target.value })} /></label>
              {closeness !== null && (
                <label className="f">How close to your picture: {Math.round(closeness * 100)}%
                  <input type="range" min={0} max={100} step={5} value={Math.round(closeness * 100)} onChange={(e) => setClose({ ...close, [chosen.id]: Number(e.target.value) / 100 })} />
                  <span className="spread small muted"><span>Looser</span><span>Closer</span></span>
                </label>
              )}
            </>}
            <p className="small muted" style={{ margin: 0 }}>Your picture stays as it is. The new one joins the library with the same tags and is marked AI-made. It is drawn on this computer, so it can take several minutes.</p>
          </div>
        </div>
      )}</Async>
    </Modal>
  );
}

type Build = { id: string; status: string; way: string; label: string; error: string | null; createdAt: string };

/** One line per picture being drawn or that failed today. Tells the library to refresh when one finishes. */
export function BuildsInProgress({ onDone }: { onDone: () => void }) {
  const builds = useApi<Build[]>('/references/builds', { poll: 4000 });
  const seen = useRef<string[]>([]);
  useEffect(() => {
    if (!builds.data) return;
    const active = builds.data.filter((b) => b.status !== 'failed').map((b) => b.id);
    if (seen.current.some((id) => !active.includes(id))) onDone();
    seen.current = active;
  }, [builds.data]);
  if (!builds.data?.length) return null;
  return (
    <div className="stack small" style={{ marginBottom: 10 }}>
      {builds.data.map((b) => b.status === 'failed'
        ? <div key={b.id} className="err">{b.way}, from "{b.label}", didn't work: {b.error}</div>
        : <div key={b.id} className="muted">{b.status === 'running' ? 'Drawing' : 'Waiting to draw'}: {b.way.toLowerCase()}, from "{b.label}" (asked {ago(b.createdAt)})</div>)}
    </div>
  );
}
