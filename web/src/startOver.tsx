import { useEffect, useState } from 'react';
import { api, useApi } from './api.ts';
import { ActionButton, Async, Modal, useToast } from './ui.tsx';
import { ago, label } from './format.ts';
import { explainCheck, explainStop } from './kickback.ts';

/*
 * "Start over" window (owner, 2026-12-14). Opens in Review after Start over has rejected a version that kept
 * failing. On top: why it kept failing, one row per version, newest first, showing only what the app recorded (failed
 * QA checks, the error when making it crashed, your decisions and notes, notes the AI had a tip about). A version with none of
 * that says so; nothing is guessed. Below: the design and paper, then Start fresh, which makes a new version with
 * these settings (unchanged is fine), a new random seed and words the AI writes again. Closing leaves the rejected
 * version on Fix.
 */

type Row = {
  versionNo: number; versionId: string; status: string; madeAt: string; changeNote: string;
  qa: { check: string; severity: 'hard' | 'warning'; message: string }[];
  error: string | null;
  decisions: { decision: string; notes: string; startedOver: boolean; at: string }[];
  refused: { text: string; message: string; at: string }[];
  nothingRecorded: boolean;
};
type History = { productTitle: string; productType: string; settings: { designSystemId: string; paper: any }; rows: Row[] };

const DECISION: Record<string, string> = { rejected: 'You rejected it', revision_requested: 'You sent it back', regenerate_requested: 'You sent it back for a fresh try' };

export function FailureHistory({ rows }: { rows: Row[] }) {
  return (
    <div className="failure-history" style={{ maxHeight: 320, overflowY: 'auto', border: '1px solid var(--border)', borderRadius: 6, padding: '6px 10px', marginBottom: 12 }}>
      {rows.map((r) => (
        <div key={r.versionId} style={{ padding: '6px 0', borderBottom: '1px solid var(--border)' }}>
          <div className="small"><b>v{r.versionNo}</b> · {label(r.status)} · made {ago(r.madeAt)}{r.changeNote ? ` · ${r.changeNote.split('\n')[0].slice(0, 80)}` : ''}</div>
          {r.nothingRecorded && <div className="small muted">No failure recorded.</div>}
          {r.error && <div className="small"><b>Making it broke:</b> {explainStop(r.error).why}</div>}
          {r.qa.map((q, i) => <div key={`q${i}`} className="small"><b>{q.severity === 'hard' ? 'A check stopped it' : 'A check flagged it'}, {explainCheck(q).name.toLowerCase()}:</b> {explainCheck(q).why}</div>)}
          {r.decisions.map((d, i) => <div key={`d${i}`} className="small"><b>{d.startedOver ? 'You started over' : DECISION[d.decision] ?? label(d.decision)}</b>{d.notes ? `: “${d.notes}”` : ''}</div>)}
          {r.refused.map((n, i) => <div key={`n${i}`} className="small"><b>Note the AI had a tip about:</b> “{n.text}” <span className="muted">The app said: {n.message}</span></div>)}
        </div>
      ))}
    </div>
  );
}

export function StartOverWindow({ versionId, onClose, onDone }: { versionId: string; onClose: () => void; onDone: () => void }) {
  const toast = useToast();
  const hist = useApi<History>(`/versions/${versionId}/failure-history`);
  const designs = useApi<any[]>('/design-systems');
  const [ds, setDs] = useState<string | null>(null);
  const [paper, setPaper] = useState<any>(null);
  useEffect(() => { if (hist.data && ds === null) { setDs(hist.data.settings.designSystemId); setPaper(hist.data.settings.paper); } }, [hist.data, ds]);
  const start = async () => {
    const h = hist.data!;
    await api(`/versions/${versionId}/start-fresh`, { body: { ...(ds && ds !== h.settings.designSystemId && { designSystemId: ds }), ...(paper && { paper }) } });
    toast('Started fresh. A new version is being made from the brief.');
    onDone();
  };
  return (
    <Modal title="Start over" wide onClose={onClose} footer={<><button onClick={onClose}>Close, decide later</button><ActionButton className="primary" disabled={!hist.data || !ds} onClick={start}>Start fresh</ActionButton></>}>
      <p className="small muted" style={{ marginTop: 0 }}>This version is rejected. Nothing new is made until you press <b>Start fresh</b>. If you close this window, the version waits on Fix.</p>
      <Async state={hist}>{(h) => (
        <>
          <h4 style={{ margin: '4px 0' }}>Why it kept failing</h4>
          <p className="small muted" style={{ marginTop: 0 }}>Every version of “{h.productTitle}”, newest first. Only what the app recorded is shown.</p>
          <FailureHistory rows={h.rows} />
          <h4 style={{ margin: '4px 0' }}>Settings for the fresh start</h4>
          <p className="small muted" style={{ marginTop: 0 }}>Change the look or paper if the failures above point that way, or leave them as they are. Either way the AI writes the words again with a new random seed. Nothing is copied from the old version.</p>
          {paper && <div className="form">
            <label className="f">Design system<select value={ds ?? ''} onChange={(e) => setDs(e.target.value)}>{designs.data?.map((d) => <option key={d.id} value={d.id}>{d.name}</option>)}</select></label>
            <label className="f">Paper<select value={paper.size} onChange={(e) => setPaper({ ...paper, size: e.target.value })}>{['letter', 'a4', 'a5', 'half-letter', 'legal'].map((s) => <option key={s} value={s}>{label(s)}</option>)}</select></label>
            <label className="f">Orientation<select value={paper.orientation} onChange={(e) => setPaper({ ...paper, orientation: e.target.value })}><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></label>
            <label className="check"><input type="checkbox" checked={!!paper.grayscale} onChange={(e) => setPaper({ ...paper, grayscale: e.target.checked })} />Ink-saver grayscale</label>
          </div>}
          {ds && <img src={`/api/design-systems/${ds}/preview.png`} alt="Design preview" style={{ width: 200, marginTop: 12, border: '1px solid var(--border)', borderRadius: 6 }} />}
        </>
      )}</Async>
    </Modal>
  );
}
