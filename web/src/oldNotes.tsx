// Notes the AI turned away before the reason check became advice only (owner, 2026-12-26). New notes never land here:
// they get a tip and go through anyway (useAdvice in ui.tsx). This card only shows while old ones are left.
import { useState } from 'react';
import { api, useApi } from './api.ts';
import { ActionButton, Card, Pill, useToast } from './ui.tsx';
import { ago, label } from './format.ts';

type OldNote = { id: string; kind: string; text: string; title: string | null; status: 'refused' | 'failed'; message: string | null; createdAt: string };

const WHAT: Record<string, string> = { dismiss: 'Dismiss suggestion', rejected: 'Reject', revision_requested: 'Send back', regenerate_requested: 'Send back (fresh try)', variation: 'Make variation', note: 'Note on Fix', lesson: 'Lesson' };

export function OldNotes() {
  const st = useApi<OldNote[]>('/reason-queue');
  if (!st.data?.length) return null;
  return (
    <Card title={`Older notes that were never used (${st.data.length})`}>
      <p className="small muted" style={{ marginTop: 0 }}>The AI turned these away, back when it could. Use one as it is, change it first, or clear it.</p>
      {st.data.map((n) => <Row key={n.id} n={n} reload={st.reload} />)}
    </Card>
  );
}

function Row({ n, reload }: { n: OldNote; reload: () => void }) {
  const toast = useToast();
  const [text, setText] = useState(n.text);
  return (
    <div style={{ padding: '8px 0', borderTop: '1px solid var(--border)' }}>
      <div className="small">
        <Pill value={n.status === 'refused' ? 'pending' : 'bad'} text={n.status === 'refused' ? 'Not used' : 'Could not be used'} /> <b>{WHAT[n.kind] ?? label(n.kind)}</b>{n.title ? <> · {n.title}</> : null} · {ago(n.createdAt)}
        {n.message && <div className="muted">{n.message}</div>}
      </div>
      {n.status === 'refused' ? <textarea rows={2} value={text} onChange={(e) => setText(e.target.value)} maxLength={4000} aria-label="The note" style={{ marginTop: 6 }} /> : <div className="small">“{n.text}”</div>}
      <div className="row" style={{ marginTop: 6 }}>
        {n.status === 'refused' && <ActionButton className="small primary" disabled={!text.trim()} onClick={async () => {
          const r = await api<{ status: string; message?: string }>(`/reason-queue/${n.id}/resend`, { body: { text } });
          toast(r.status === 'applied' ? 'Done' : r.message ?? 'It could not be used', r.status === 'applied' ? 'ok' : 'bad');
          reload();
        }}>Use it</ActionButton>}
        <ActionButton className="small" onClick={async () => { await api(`/reason-queue/${n.id}`, { method: 'DELETE' }); reload(); }}>Clear it</ActionButton>
      </div>
    </div>
  );
}
