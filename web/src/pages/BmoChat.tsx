import { useState, type FormEvent } from 'react';
import { Link } from 'react-router';
import { api, errorText, useApi } from '../api.ts';
import { Card } from '../ui.tsx';

// B.M.O. on the Dashboard (owner request, 2026-12-10): the same advisor as the arcade's B.M.O. screen, in back-office
// form. It calls the same server routes (/api/arcade/bmo/...), so the same rules hold: answers come only from the
// factory's real rows, and a suggested action runs only when the owner presses Yes on that one card, once.
// The conversation lives in this page only and is not saved, as in the arcade. Saved ideas are shared with the arcade.

type BmoAction =
  | { kind: 'create_world'; name: string; description: string; milestones: string[] }
  | { kind: 'add_task'; worldId: string; milestoneId: string; title: string; characterId: string; taskType: string; difficulty: string; estimatedEffort: number }
  | { kind: 'make_product'; productType: string; title: string; brief: string };
type AnswerState = 'done' | 'skipped' | 'saved' | 'failed';
interface Proposal { action: BmoAction; why: string; proposalId: string; state?: AnswerState; note?: string }
interface Turn { role: 'owner' | 'bmo'; text: string; actions?: Proposal[] }
interface SavedIdea { id: string; action: BmoAction; why: string; savedAt: string }

const CHARACTER: Record<string, string> = { ide: 'GAGE', 'ai-chatbot': 'B.M.O.', daf: 'SPARKS' };

function describe(a: BmoAction): string {
  if (a.kind === 'create_world') return `Make a world "${a.name}" with milestones: ${a.milestones.join(', ')}`;
  if (a.kind === 'add_task') return `Add a task "${a.title}" for ${CHARACTER[a.characterId] ?? a.characterId} (${a.taskType}, ${a.difficulty}, ${a.estimatedEffort} pts)`;
  return `Start making "${a.title}" (${a.productType})`;
}

const STATE_TEXT: Record<AnswerState, string> = { done: 'Done', saved: 'Saved for later', skipped: 'Skipped', failed: "Didn't work" };

// The server takes at most 30 turns and reads the last 12, so a long chat keeps working.
const MAX_TURNS_SENT = 30;

const STARTERS =['What should I make next?', 'Which product types have I never tried?', 'What keeps failing QA?', 'How are sales going?'];

export function BmoChat() {
  const [turns, setTurns] = useState<Turn[]>([]);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const saved = useApi<{ ideas: SavedIdea[] }>('/arcade/bmo/saved');

  const send = async (question: string) => {
    const q = question.trim();
    if (!q || busy) return;
    const next: Turn[] = [...turns, { role: 'owner', text: q }];
    setTurns(next);
    setText('');
    setBusy(true);
    setProblem(null);
    try {
      const r = await api<{ reply: string; actions: Proposal[] }>('/arcade/bmo/chat', { body: { messages: next.slice(-MAX_TURNS_SENT).map((t) => ({ role: t.role, text: t.text })) } });
      setTurns([...next, { role: 'bmo', text: r.reply, actions: r.actions }]);
    } catch (err) {
      setProblem(errorText(err));
    } finally {
      setBusy(false);
    }
  };
  const ask = (e: FormEvent) => { e.preventDefault(); void send(text); };

  const answer = async (ti: number, ai: number, choice: 'yes' | 'no' | 'save') => {
    const a = turns[ti]!.actions![ai]!;
    let state: AnswerState = 'skipped';
    let note = '';
    if (choice === 'yes') {
      try { await api('/arcade/bmo/act', { body: { proposalId: a.proposalId } }); state = 'done'; } catch (err) { state = 'failed'; note = errorText(err); }
    } else if (choice === 'save') {
      try { await api('/arcade/bmo/save', { body: { proposalId: a.proposalId } }); state = 'saved'; await saved.reload(); } catch (err) { state = 'failed'; note = errorText(err); }
    } else {
      await api('/arcade/bmo/decline', { body: { proposalId: a.proposalId } }).catch(() => undefined);
    }
    setTurns((cur) => cur.map((x, i) => (i === ti ? { ...x, actions: x.actions!.map((y, j) => (j === ai ? { ...y, state, note } : y)) } : x)));
  };

  const doSaved = async (s: SavedIdea) => {
    setSavedNote(null);
    try { await api(`/arcade/bmo/saved/${s.id}/act`, { body: {} }); setSavedNote(`Done: ${describe(s.action)}`); } catch (err) { setSavedNote(`Didn't work: ${errorText(err)}`); }
    await saved.reload();
  };
  const discardSaved = (s: SavedIdea) => void api(`/arcade/bmo/saved/${s.id}`, { method: 'DELETE' }).then(() => saved.reload(), (err) => setSavedNote(errorText(err)));

  const ideas = saved.data?.ideas ?? [];
  return (
    <Card title="Ask B.M.O." className="bmo-chat" actions={<Link to="/arcade">Open in the arcade</Link>}>
      <p className="small muted" style={{ marginTop: 0 }}>
        Your advisor. B.M.O. answers only from what the factory has recorded and says when it has no data. It can suggest an action; nothing happens until you press <b>Yes</b> on it. The chat isn't saved when you leave this page.
      </p>

      {ideas.length > 0 && (
        <details className="bmo-saved">
          <summary>Saved ideas ({ideas.length})</summary>
          {ideas.map((s) => (
            <div key={s.id} className="bmo-proposal">
              <div><b>{describe(s.action)}</b></div>
              {s.why && <div className="small muted">{s.why} · saved {s.savedAt.slice(0, 10)}</div>}
              <div className="row" style={{ marginTop: 6 }}>
                <button type="button" className="small primary" onClick={() => void doSaved(s)}>Do it</button>
                <button type="button" className="small" onClick={() => discardSaved(s)}>Discard</button>
              </div>
            </div>
          ))}
        </details>
      )}
      {savedNote && <p className={`small ${savedNote.startsWith('Done') ? '' : 'bad-text'}`} role="status">{savedNote}</p>}

      {turns.length > 0 && (
        <ol className="bmo-log" aria-live="polite">
          {turns.map((t, ti) => (
            <li key={ti} className={`bmo-turn ${t.role}`}>
              <div className="bmo-who">{t.role === 'owner' ? 'You' : 'B.M.O.'}</div>
              <div className="bmo-text">{t.text}</div>
              {t.actions?.map((a, ai) => (
                <div key={ai} className="bmo-proposal">
                  <div><b>{describe(a.action)}</b></div>
                  {a.why && <div className="small muted">{a.why}</div>}
                  {a.state ? (
                    <div className={`small ${a.state === 'failed' ? 'bad-text' : 'muted'}`} style={{ marginTop: 6 }}>{STATE_TEXT[a.state]}{a.note ? `: ${a.note}` : ''}</div>
                  ) : (
                    <div className="row" style={{ marginTop: 6 }}>
                      <button type="button" className="small primary" onClick={() => void answer(ti, ai, 'yes')}>Yes, do it</button>
                      <button type="button" className="small" onClick={() => void answer(ti, ai, 'save')}>Save for later</button>
                      <button type="button" className="small" onClick={() => void answer(ti, ai, 'no')}>No</button>
                    </div>
                  )}
                </div>
              ))}
            </li>
          ))}
          {busy && <li className="bmo-turn bmo muted">B.M.O. is thinking…</li>}
        </ol>
      )}

      {problem && <div className="banner bad" role="alert" style={{ marginTop: 10 }}>{problem}{/AI provider|AI text/i.test(problem) && <> <Link to="/settings?tab=ai">Open Settings → AI</Link></>}</div>}

      {turns.length === 0 && (
        <div className="row" style={{ marginBottom: 10 }}>
          {STARTERS.map((s) => <button key={s} type="button" className="small" disabled={busy} onClick={() => void send(s)}>{s}</button>)}
        </div>
      )}
      <form className="bmo-ask" onSubmit={ask}>
        <textarea aria-label="Ask B.M.O." value={text} onChange={(e) => setText(e.target.value)} rows={2} maxLength={4000} placeholder="Ask about your products, QA, packs, worlds or sales"
          onKeyDown={(e) => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); void send(text); } }} />
        <div className="row">
          <button type="submit" className="primary" disabled={busy || !text.trim()}>{busy ? 'Asking…' : 'Ask'}</button>
          {turns.length > 0 && <button type="button" disabled={busy} onClick={() => { setTurns([]); setProblem(null); }}>New chat</button>}
          <span className="small muted">Enter sends, Shift+Enter for a new line.</span>
        </div>
      </form>
    </Card>
  );
}
