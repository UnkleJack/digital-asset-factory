import { useState } from 'react';
import { Link } from 'react-router';
import { api, errorText, useApi } from './api.ts';
import { ActionButton, Card, Modal, Pill, useToast } from './ui.tsx';
import { ago, label } from './format.ts';

/**
 * The idea inbox (owner, 2026-12-05). Save is instant: the idea is written down before anything else happens,
 * then made into a product in the background. "Save and add another" keeps the box open for the next one.
 */
export function IdeaButton({ className = '' }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)} title="Write down an idea now; it's made into a product in the background">💡 Idea</button>
      {open && <QuickIdea onClose={() => setOpen(false)} />}
    </>
  );
}

function QuickIdea({ onClose }: { onClose: () => void }) {
  const types = useApi<any[]>('/product-types');
  const toast = useToast();
  const [text, setText] = useState('');
  const [type, setType] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(0);
  const save = async (again: boolean) => {
    setErr(null);
    try {
      await api('/ideas', { body: { text, productType: type || null } });
      toast('Idea saved. It will be made in the background.');
      setSaved((n) => n + 1);
      setText('');
      if (!again) onClose();
    } catch (e) {
      setErr(errorText(e));
    }
  };
  const ok = text.trim().length >= 3;
  return (
    <Modal title="Save an idea" onClose={onClose} footer={<><button onClick={onClose}>Close</button><button disabled={!ok} onClick={() => void save(true)}>Save and add another</button><button className="primary" disabled={!ok} onClick={() => void save(false)}>Save</button></>}>
      <p className="small muted" style={{ marginTop: 0 }}>Write it the way it comes to you. It's saved the moment you press Save, even if the factory is busy, and then made into a product. Leave the type on "Let the AI pick" if you're not sure.</p>
      <label className="f">Your idea<textarea rows={4} value={text} maxLength={2000} autoFocus placeholder="A cozy autumn habit tracker for busy moms, with a gratitude line each day…" onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ok) void save(true); }} /></label>
      <label className="f" style={{ marginTop: 8 }}>Product type<select value={type} onChange={(e) => setType(e.target.value)}><option value="">Let the AI pick (or ask me later)</option>{(types.data ?? []).filter((t: any) => t.id !== 'bundle' && !t.importOnly).map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select></label>
      {saved > 0 && <p className="small" style={{ color: 'var(--ok)' }}>{saved} idea{saved === 1 ? '' : 's'} saved this time. Cmd+Enter saves and keeps this box open.</p>}
      {err && <div className="err" style={{ marginTop: 8 }}>{err}</div>}
    </Modal>
  );
}

const STATUS_TEXT: Record<string, string> = { new: 'Saved, waiting', making: 'Being made', needs_type: 'Needs a type', failed: 'Failed', made: 'Made' };

/** The inbox itself: every idea not yet made, with Make it and Discard. */
export function IdeaInbox() {
  const st = useApi<any[]>('/ideas', { poll: 5000 });
  const types = useApi<any[]>('/product-types');
  const toast = useToast();
  const [pick, setPick] = useState<Record<string, string>>({});
  const list = st.data ?? [];
  if (!list.length) return null;
  const usable = (types.data ?? []).filter((t: any) => t.id !== 'bundle' && !t.importOnly);
  return (
    <Card title={`Idea inbox (${list.length})`} actions={<IdeaButton className="small" />}>
      <table className="t"><tbody>{list.map((i) => (
        <tr key={i.id}>
          <td style={{ width: '50%' }}>{i.text.length > 160 ? `${i.text.slice(0, 160)}…` : i.text}<div className="small muted">{ago(i.created_at)}{i.product_type ? ` · ${label(i.product_type)}` : ''}{i.note ? ` · ${i.note}` : ''}</div></td>
          <td><Pill value={i.status === 'needs_type' || i.status === 'failed' ? 'pending' : i.status === 'made' ? 'approved' : 'closed'} text={STATUS_TEXT[i.status] ?? i.status} /></td>
          <td className="right"><div className="row" style={{ justifyContent: 'flex-end' }}>
            {i.product_id && <Link className="btn small" to={`/products/${i.product_id}`}>Open product</Link>}
            {['needs_type', 'failed', 'new'].includes(i.status) && <>
              <select value={pick[i.id] ?? i.product_type ?? ''} onChange={(e) => setPick({ ...pick, [i.id]: e.target.value })} aria-label="Product type"><option value="">Pick a type…</option>{usable.map((t: any) => <option key={t.id} value={t.id}>{t.name}</option>)}</select>
              <ActionButton className="small primary" disabled={!(pick[i.id] ?? i.product_type)} onClick={async () => { await api(`/ideas/${i.id}/make`, { body: { productType: pick[i.id] ?? i.product_type } }); toast('Production started'); st.reload(); }}>Make it</ActionButton>
            </>}
            {i.status !== 'made' && <ActionButton className="small" confirm="Discard this idea?" onClick={async () => { await api(`/ideas/${i.id}`, { method: 'DELETE' }); st.reload(); }}>Discard</ActionButton>}
          </div></td>
        </tr>
      ))}</tbody></table>
      {st.error && <div className="err">{errorText(st.error)}</div>}
    </Card>
  );
}
