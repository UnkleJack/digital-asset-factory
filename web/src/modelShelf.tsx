import { useRef, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, errorText, useApi } from './api.ts';
import { ActionButton, Async, Card, Empty, useToast } from './ui.tsx';
import { readBase64 } from './imageImport.ts';

/*
 * The 3D models shelf (owner, 2026-12-05, item 9: "3D means importing and packaging the owner's models, not generating
 * them"). Import a .glb, .gltf, .obj or .fbx; the app reads it for what is inside, and a picture made in your own 3D
 * tool can go with it. Pick some and make a pack: files are sold exactly as imported.
 */

interface Stats { format: string; triangles: number | null; vertices: number | null; materials: number | null; textures: number | null; animations: number | null; size: [number, number, number] | null; notes: string[]; fbxVersion?: number }
interface Model { id: string; label: string; original_name: string; format: string; size_bytes: number; stats: Stats | null; preview_rel_path: string | null; notes: string; used_by: { id: string; title: string }[] }

const mb = (b: number) => (b >= 1048576 ? `${(b / 1048576).toFixed(1)} MB` : `${Math.max(1, Math.round(b / 1024))} KB`);
const n = (v: number | null | undefined) => (v === null || v === undefined ? 'not inspected' : v.toLocaleString('en-US'));

export function ModelShelf() {
  const models = useApi<Model[]>('/models');
  const toast = useToast();
  const nav = useNavigate();
  const file = useRef<HTMLInputElement>(null);
  const pic = useRef<HTMLInputElement>(null);
  const [label, setLabel] = useState('');
  const [notes, setNotes] = useState('');
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [sel, setSel] = useState<string[]>([]);
  const [title, setTitle] = useState('');
  return (
    <Card title="3D models" actions={sel.length > 0 ? <>
      <input placeholder="Pack title (optional)" value={title} onChange={(e) => setTitle(e.target.value)} style={{ width: 200 }} />
      <ActionButton className="primary" onClick={async () => {
        const r = await api<any>('/models/products', { body: { modelIds: sel, title: title || undefined } });
        toast('Pack started. It will appear in Batch approval when it is ready.');
        setSel([]); setTitle(''); models.reload();
        nav(`/products/${r.productId}`);
      }}>Make a pack from {sel.length} selected</ActionButton></> : undefined}>
      <p className="small muted" style={{ marginTop: 0 }}>Your own models, sold exactly as they are (.glb, .gltf, .obj or .fbx, up to 15 MB each). The app doesn't draw or convert 3D: it reads each file to count what is inside, and a picture you made in your own 3D tool can go with it for the contact sheet. A model that can't be read is refused with the reason.</p>
      <div className="row" style={{ gap: 8, flexWrap: 'wrap', alignItems: 'flex-end', marginBottom: 10 }}>
        <label className="f">Model file <input ref={file} type="file" accept=".glb,.gltf,.obj,.fbx" /></label>
        <label className="f">Picture of it (optional) <input ref={pic} type="file" accept="image/png,image/jpeg,image/webp" /></label>
        <label className="f">Name <input value={label} onChange={(e) => setLabel(e.target.value)} placeholder="From the file name" style={{ width: 170 }} /></label>
        <label className="f">Note <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="Shown on the sheet" style={{ width: 220 }} /></label>
        <ActionButton className="primary" onClick={async () => {
          const f = file.current?.files?.[0];
          if (!f) { setMsg({ ok: false, text: 'Choose a model file first.' }); return; }
          setMsg(null);
          try {
            const p = pic.current?.files?.[0];
            const r = await api<any>('/models', { body: { fileName: f.name, dataBase64: await readBase64(f), previewBase64: p ? await readBase64(p) : undefined, label: label || undefined, notes: notes || undefined } });
            if (r.status === 'rejected') setMsg({ ok: false, text: `${r.fileName}: ${r.reason}` });
            else {
              setMsg({ ok: true, text: r.status === 'duplicate' ? `${f.name} is already on the shelf.` : `Imported ${r.label}${r.stats?.triangles != null ? `: ${r.stats.triangles.toLocaleString('en-US')} triangles` : ''}.` });
              if (file.current) file.current.value = '';
              if (pic.current) pic.current.value = '';
              setLabel(''); setNotes('');
              models.reload();
            }
          } catch (e) { setMsg({ ok: false, text: errorText(e) }); }
        }}>Import</ActionButton>
      </div>
      {msg && <div className={`banner ${msg.ok ? 'ok' : 'bad'} small`}>{msg.text}</div>}
      <Async state={models}>{(list) => list.length === 0 ? <Empty title="No models yet">Import a model above.</Empty> : (
        <table className="t">
          <thead><tr><th /><th>Model</th><th>Format</th><th>Inside</th><th /></tr></thead>
          <tbody>{list.map((m) => (
            <tr key={m.id}>
              <td><input type="checkbox" aria-label={`Select ${m.label}`} checked={sel.includes(m.id)} onChange={(e) => setSel(e.target.checked ? [...sel, m.id] : sel.filter((x) => x !== m.id))} /></td>
              <td style={{ display: 'flex', gap: 8, alignItems: 'center' }}>{m.preview_rel_path ? <img src={`/api/models/${m.id}/preview`} alt="" style={{ width: 44, height: 44, objectFit: 'contain', background: '#fff', borderRadius: 4 }} /> : null}<div><b>{m.label}</b><div className="small muted">{m.original_name} · {mb(m.size_bytes)}{m.used_by.length ? ` · in ${m.used_by.map((u) => `"${u.title}"`).join(', ')}` : ''}</div></div></td>
              <td className="small">{m.format.toUpperCase()}</td>
              <td className="small">{m.stats ? <>Triangles {n(m.stats.triangles)}{m.stats.materials !== null ? ` · materials ${n(m.stats.materials)} · animations ${n(m.stats.animations)}` : ''}{m.stats.size ? ` · ${m.stats.size.join(' × ')} units` : ''}{m.stats.notes.map((t, i) => <div key={i} className="muted">{t}</div>)}</> : '—'}</td>
              <td><ActionButton className="small danger" confirm={`Delete "${m.label}" from the shelf?`} disabled={m.used_by.length > 0} title={m.used_by.length ? 'Used by a product: archive that product first' : undefined} onClick={async () => { await api(`/models/${m.id}`, { method: 'DELETE' }); setSel(sel.filter((x) => x !== m.id)); models.reload(); }}>Delete</ActionButton></td>
            </tr>
          ))}</tbody>
        </table>
      )}</Async>
    </Card>
  );
}
