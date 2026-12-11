import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router';
import { api, errorText, useApi } from './api.ts';
import { ActionButton, Async, Card, Modal, Pill, useToast } from './ui.tsx';

/*
 * "Your product types" (owner, 2026-12-05, item 9: "custom product types"; decided: a "New product type" builder).
 * A type is a list of sections, each a page block (lined, checklist, table, prompts, dot grid, square grid) with a
 * heading and a number of pages. The sample pages redraw as you change it. Saved types appear in New product.
 */

type Section = { block: string; heading: string; pages: number; items: string[] };
interface Recipe { coverSubtitle: string; sections: Section[] }
interface TypeForm { name: string; category: string; description: string; keywords: string[]; recipe: Recipe }
interface Saved extends TypeForm { id: string; archived_at: string | null; products: number; updated_at: string }
interface Block { id: string; label: string; items: string; itemsMax: number }

const STARTER: TypeForm = {
  name: '', category: 'Productivity', description: '', keywords: [],
  recipe: { coverSubtitle: 'A printable planner to make your own', sections: [{ block: 'checklist', heading: 'This week', pages: 1, items: [] }, { block: 'lined', heading: 'Notes', pages: 1, items: [] }] },
};

export function YourProductTypes({ onChanged }: { onChanged: () => void }) {
  const data = useApi<{ types: Saved[]; blocks: Block[] }>('/custom-types');
  const [editing, setEditing] = useState<null | { id?: string; form: TypeForm }>(null);
  const toast = useToast();
  return (
    <Card title="Your product types" actions={<button className="primary small" onClick={() => setEditing({ form: structuredClone(STARTER) })}>+ New product type</button>}>
      <p className="small muted" style={{ marginTop: 0 }}>Build your own printable from page blocks: lined pages, checklists, tables, journal prompts, dot and square grids. It then appears in <b>New product</b> like the built-in types, with every design, paper size and license. Changing a type only changes products made <i>after</i> the change.</p>
      <Async state={data}>{(d) => d.types.length === 0 ? <p className="small" style={{ margin: 0 }}>None yet.</p> : (
        <table className="t"><tbody>{d.types.map((t) => (
          <tr key={t.id}>
            <td><b>{t.name}</b>{t.archived_at && <> <Pill value="closed" text="Archived" /></>}<div className="small muted">{t.recipe.sections.map((s) => s.heading).join(' · ')}</div></td>
            <td className="small">{t.category}</td>
            <td className="small">{t.products} product{t.products === 1 ? '' : 's'}</td>
            <td className="right" style={{ whiteSpace: 'nowrap' }}>
              {!t.archived_at && <Link className="button small" to={`/library?new=${encodeURIComponent(t.id)}`}>Make one</Link>}{' '}
              <button className="small" onClick={() => setEditing({ id: t.id, form: { name: t.name, category: t.category, description: t.description, keywords: t.keywords, recipe: t.recipe } })}>Edit</button>{' '}
              <ActionButton className="small" confirm={t.archived_at ? undefined : `Archive "${t.name}"? It stops appearing in New product; products already made keep working.`} onClick={async () => { await api(`/custom-types/${t.id}/archive`, { body: { archived: !t.archived_at } }); data.reload(); onChanged(); toast(t.archived_at ? 'Restored' : 'Archived'); }}>{t.archived_at ? 'Restore' : 'Archive'}</ActionButton>
            </td>
          </tr>
        ))}</tbody></table>
      )}</Async>
      {editing && data.data && <TypeBuilder blocks={data.data.blocks} id={editing.id} initial={editing.form} onClose={() => setEditing(null)} onSaved={() => { setEditing(null); data.reload(); onChanged(); }} />}
    </Card>
  );
}

function TypeBuilder({ blocks, id, initial, onClose, onSaved }: { blocks: Block[]; id?: string; initial: TypeForm; onClose: () => void; onSaved: () => void }) {
  const [form, setForm] = useState<TypeForm>(initial);
  const [preview, setPreview] = useState<{ pages: string[]; pageCount: number; overflow: { page: number; text: string }[] } | null>(null);
  const [previewErr, setPreviewErr] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const seq = useRef(0);
  const toast = useToast();
  const info = (b: string) => blocks.find((x) => x.id === b)!;
  const setSection = (i: number, patch: Partial<Section>) => setForm({ ...form, recipe: { ...form.recipe, sections: form.recipe.sections.map((s, k) => (k === i ? { ...s, ...patch } : s)) } });
  const move = (i: number, by: number) => { const s = [...form.recipe.sections]; const [x] = s.splice(i, 1); s.splice(i + by, 0, x); setForm({ ...form, recipe: { ...form.recipe, sections: s } }); };
  const ready = form.name.trim().length >= 3 && form.recipe.sections.length > 0;

  // Redraw the sample pages a moment after each change (nothing is saved).
  useEffect(() => {
    if (!ready) return;
    const n = ++seq.current;
    const t = setTimeout(async () => {
      setBusy(true);
      try { const r = await api('/custom-types/preview', { body: form }); if (n === seq.current) { setPreview(r); setPreviewErr(null); } } catch (e) { if (n === seq.current) setPreviewErr(errorText(e)); } finally { if (n === seq.current) setBusy(false); }
    }, 700);
    return () => clearTimeout(t);
  }, [JSON.stringify(form)]); // eslint-disable-line react-hooks/exhaustive-deps

  const pages = 1 + form.recipe.sections.reduce((n, s) => n + s.pages, 0);
  return (
    <Modal title={id ? `Edit product type: ${initial.name}` : 'New product type'} onClose={onClose} wide>
      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0, 1.1fr) minmax(0, 1fr)', gap: 16 }}>
        <div>
          <div className="row" style={{ gap: 8, flexWrap: 'wrap' }}>
            <label className="f" style={{ flex: 2 }}>Name <input value={form.name} onChange={(e) => setForm({ ...form, name: e.target.value })} placeholder="Teacher's weekly planner" /></label>
            <label className="f" style={{ flex: 1 }}>Category <input value={form.category} onChange={(e) => setForm({ ...form, category: e.target.value })} list="type-categories" /></label>
            <datalist id="type-categories">{['Productivity', 'Planners', 'Education', 'Finance', 'Home', 'Wellness', 'Kids', 'Business'].map((c) => <option key={c} value={c} />)}</datalist>
          </div>
          <label className="f">Cover line <input value={form.recipe.coverSubtitle} onChange={(e) => setForm({ ...form, recipe: { ...form.recipe, coverSubtitle: e.target.value } })} /></label>
          <label className="f">Description (shown in New product) <input value={form.description} onChange={(e) => setForm({ ...form, description: e.target.value })} placeholder="What it is and who it's for" /></label>
          <label className="f">Listing search words (comma between) <input value={form.keywords.join(', ')} onChange={(e) => setForm({ ...form, keywords: e.target.value.split(',').map((x) => x.trim()).filter(Boolean).slice(0, 8) })} placeholder="teacher planner, lesson plan" /></label>
          <h3 style={{ margin: '12px 0 6px' }}>Sections, in page order <span className="small muted">({pages} pages with the cover)</span></h3>
          {form.recipe.sections.map((s, i) => {
            const b = info(s.block);
            return (
              <div key={i} className="card" style={{ padding: 10, margin: '0 0 8px' }}>
                <div className="row" style={{ gap: 6, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                  <label className="f" style={{ flex: 1, minWidth: 130 }}>Block <select value={s.block} onChange={(e) => setSection(i, { block: e.target.value, items: info(e.target.value).itemsMax ? s.items.slice(0, info(e.target.value).itemsMax) : [] })}>{blocks.map((x) => <option key={x.id} value={x.id}>{x.label}</option>)}</select></label>
                  <label className="f" style={{ flex: 2, minWidth: 160 }}>Heading <input value={s.heading} onChange={(e) => setSection(i, { heading: e.target.value })} /></label>
                  <label className="f" style={{ width: 80 }}>Pages <input type="number" min={1} max={30} value={s.pages} onChange={(e) => setSection(i, { pages: Math.max(1, Math.min(30, Number(e.target.value) || 1)) })} /></label>
                </div>
                {b.itemsMax > 0 && <label className="f">{b.items} <textarea rows={Math.min(6, Math.max(2, s.items.length + 1))} value={s.items.join('\n')} onChange={(e) => setSection(i, { items: e.target.value.split('\n').map((x) => x.slice(0, 80)).filter((x, k, all) => x.trim() || k === all.length - 1).slice(0, b.itemsMax) })} /></label>}
                <div className="row" style={{ gap: 4 }}>
                  <button className="small" disabled={i === 0} onClick={() => move(i, -1)}>↑</button>
                  <button className="small" disabled={i === form.recipe.sections.length - 1} onClick={() => move(i, 1)}>↓</button>
                  <button className="small" onClick={() => setForm({ ...form, recipe: { ...form.recipe, sections: [...form.recipe.sections.slice(0, i + 1), structuredClone(s), ...form.recipe.sections.slice(i + 1)] } })} disabled={form.recipe.sections.length >= 12}>Duplicate</button>
                  <button className="small" disabled={form.recipe.sections.length === 1} onClick={() => setForm({ ...form, recipe: { ...form.recipe, sections: form.recipe.sections.filter((_x, k) => k !== i) } })}>Remove</button>
                </div>
              </div>
            );
          })}
          {form.recipe.sections.length < 12 && <button className="small" onClick={() => setForm({ ...form, recipe: { ...form.recipe, sections: [...form.recipe.sections, { block: 'lined', heading: 'Notes', pages: 1, items: [] }] } })}>+ Add a section</button>}
        </div>
        <div>
          <div className="row" style={{ justifyContent: 'space-between', alignItems: 'center' }}><h3 style={{ margin: '0 0 6px' }}>Sample pages</h3>{busy && <span className="small muted"><span className="spinner" /> drawing…</span>}</div>
          {!ready && <p className="small muted">Type a name (3 letters or more) to see sample pages.</p>}
          {previewErr && <div className="banner bad small">{previewErr}</div>}
          {preview?.overflow.length ? <div className="banner warn small">Text would be cut off on page {preview.overflow.map((o) => o.page).join(', ')}: shorten it or move items to another section.</div> : null}
          {preview && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(2, 1fr)', gap: 8, opacity: busy ? 0.6 : 1 }}>{preview.pages.map((src, i) => <img key={i} src={src} alt={`Sample page ${i + 1}`} style={{ width: '100%', border: '1px solid var(--line)', borderRadius: 4, background: '#fff' }} />)}</div>}
          {preview && <p className="small muted">The first {preview.pages.length} of {preview.pageCount} pages, in the default design on Letter paper. Each product can use any design and paper.</p>}
        </div>
      </div>
      {err && <div className="banner bad">{err}</div>}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="primary" disabled={!ready} onClick={async () => {
          setErr(null);
          const body = { ...form, recipe: { ...form.recipe, sections: form.recipe.sections.map((s) => ({ ...s, items: s.items.map((x) => x.trim()).filter(Boolean) })) } };
          try { await api(id ? `/custom-types/${id}` : '/custom-types', { method: id ? 'PUT' : 'POST', body }); toast(id ? 'Saved. New products of this type use the change.' : 'Saved. It is in New product now.'); onSaved(); } catch (e) { setErr(errorText(e)); }
        }}>{id ? 'Save changes' : 'Save product type'}</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}
