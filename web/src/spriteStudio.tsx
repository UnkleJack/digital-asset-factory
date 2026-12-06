import { useEffect, useState } from 'react';
import { useNavigate } from 'react-router';
import { api, errorText, useApi } from './api.ts';
import { ActionButton, Async, Card, Modal, useToast } from './ui.tsx';
import { PixelEditor, SpriteThumb, blankPixels } from './pixelEditor.tsx';

/*
 * The sprite studio (owner, 2026-12-06): on a sprite pack's page, every sprite with Edit pixels, Redraw this one and
 * Add poses; Draw a new sprite; animation strips to play and touch up frame by frame. Changes collect here until
 * "Save as new version", which makes a new version that is drawn, checked and goes to approval like any edit.
 */

type Art = { px: string; from: 'edited' | 'drawn' } | null;
type Anim = { sprite: number; pose: string; name: string; frames: string[] };
interface Pack {
  versionId: string; status: string; style: '8-bit' | '16-bit'; cell: number; colourLimit: number;
  palette: string[] | null; ramps: { name: string; colours: string[] }[] | null;
  sprites: { index: number; name: string; px: string; from: 'app' | 'edited' | 'drawn'; kind: string; reroll: number }[];
  animations: Anim[]; poses: { id: string; label: string }[];
  content: { coverSubtitle: string; names: string[]; art?: Art[]; reroll?: (number | null)[]; animations?: Anim[] };
}
interface Draft { names: string[]; px: string[]; art: Art[]; reroll: number[]; animations: Anim[] }

const FROM_LABEL = { app: 'Drawn by the app', edited: 'Edited by you', drawn: 'Drawn by you' } as const;

function draftOf(p: Pack): Draft {
  return { names: p.sprites.map((s) => s.name), px: p.sprites.map((s) => s.px), art: p.sprites.map((s) => p.content.art?.[s.index] ?? null), reroll: p.sprites.map((s) => s.reroll), animations: p.animations.map((a) => ({ ...a, frames: [...a.frames] })) };
}

/** Plays an animation strip's frames in a loop. */
function Player({ frames, size = 72 }: { frames: string[]; size?: number }) {
  const [i, setI] = useState(0);
  useEffect(() => { const t = setInterval(() => setI((k) => (k + 1) % Math.max(1, frames.length)), 1000 / 6); return () => clearInterval(t); }, [frames.length]);
  return <SpriteThumb px={frames[i % frames.length]} size={size} title="Playing at 6 frames a second" />;
}

export function SpriteStudio({ versionId, isCurrent, onSaved }: { versionId: string; isCurrent: boolean; onSaved: (newVersionId: string) => void }) {
  const pack = useApi<Pack>(`/versions/${versionId}/sprites`);
  const toast = useToast();
  const [draft, setDraft] = useState<Draft | null>(null);
  const [editing, setEditing] = useState<null | { kind: 'sprite'; index: number } | { kind: 'frame'; anim: number; frame: number }>(null);
  const [posing, setPosing] = useState<number | null>(null);
  // A sprite just added with "Draw a new sprite": if its first drawing is cancelled, it goes away again.
  const [fresh, setFresh] = useState<number | null>(null);
  const [note, setNote] = useState('');
  useEffect(() => { if (pack.data) setDraft(draftOf(pack.data)); }, [pack.data]);

  return (
    <Async state={pack}>{(p) => {
      const d = draft ?? draftOf(p);
      const dirty = JSON.stringify(d) !== JSON.stringify(draftOf(p));
      const set = (fn: (x: Draft) => Draft) => setDraft(fn(structuredClone(d)));
      const canEdit = isCurrent && p.status !== 'in_progress';
      const save = async () => {
        const content = {
          ...p.content,
          names: d.names,
          art: d.art.some(Boolean) ? d.art : undefined,
          reroll: d.reroll.some(Boolean) ? d.reroll.map((r) => r || null) : undefined,
          animations: d.animations.length ? d.animations : undefined,
        };
        const r = await api(`/versions/${versionId}/edit`, { body: { content, note: note.trim() || 'Sprites changed in the sprite studio' } });
        toast('Saved as a new version. It is being drawn and checked now.');
        setNote('');
        onSaved(r.newVersionId);
      };
      const removeSprite = (i: number) => set((x) => ({
        names: x.names.filter((_n, k) => k !== i), px: x.px.filter((_n, k) => k !== i), art: x.art.filter((_n, k) => k !== i), reroll: x.reroll.filter((_n, k) => k !== i),
        animations: x.animations.filter((a) => a.sprite !== i).map((a) => ({ ...a, sprite: a.sprite > i ? a.sprite - 1 : a.sprite })),
      }));
      return (
        <>
          <Card title={`Sprite studio · ${p.style} · ${d.names.length} of 16 sprites`} actions={<>
            {d.names.length < 16 && canEdit && <button className="small" onClick={() => { set((x) => ({ ...x, names: [...x.names, `New sprite ${x.names.length + 1}`], px: [...x.px, blankPixels(p.cell)], art: [...x.art, { px: blankPixels(p.cell), from: 'drawn' }], reroll: [...x.reroll, 0] })); setEditing({ kind: 'sprite', index: d.names.length }); setFresh(d.names.length); }}>+ Draw a new sprite</button>}
          </>}>
            {!isCurrent && <div className="banner info">This is an older version. Open the current version to change its sprites.</div>}
            {p.status === 'in_progress' && <div className="banner info"><span className="spinner" /> This version is still being made. The studio opens for changes when it's done.</div>}
            <p className="small muted" style={{ marginTop: 0 }}>{p.style === '8-bit' ? `8-bit: ${p.cell} × ${p.cell} pixels, up to ${p.colourLimit} colours each from the pack's shared retro palette.` : `16-bit: ${p.cell} × ${p.cell} pixels, up to ${p.colourLimit} colours each.`} The limit is a warning, not a wall: set it in the pack's settings (Colours per sprite). Changes wait here until you press <b>Save as new version</b>.</p>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))', gap: 12 }}>
              {d.names.map((name, i) => {
                const from = d.art[i]?.from ?? 'app';
                return (
                  <div key={i} className="card" style={{ padding: 8, margin: 0 }}>
                    <div style={{ display: 'flex', justifyContent: 'center', marginBottom: 6 }}><SpriteThumb px={d.px[i]} size={96} title={name} /></div>
                    <input value={name} disabled={!canEdit} onChange={(e) => set((x) => { x.names[i] = e.target.value; return x; })} aria-label={`Name of sprite ${i + 1}`} style={{ width: '100%', marginBottom: 4 }} />
                    <div className="small muted" style={{ marginBottom: 6 }}>{FROM_LABEL[from]}</div>
                    {canEdit && <div className="row" style={{ flexWrap: 'wrap', gap: 4 }}>
                      <button className="small" onClick={() => setEditing({ kind: 'sprite', index: i })}>✎ Edit pixels</button>
                      {from !== 'drawn' && <ActionButton className="small" title="Keeps the others and draws a new one here" onClick={async () => {
                        const r = await api(`/versions/${versionId}/sprites/redraw`, { body: { index: i, reroll: (d.reroll[i] ?? 0) + 1 } });
                        set((x) => { x.px[i] = r.px; x.reroll[i] = r.reroll; x.art[i] = null; return x; });
                      }}>↻ Redraw this one</ActionButton>}
                      <button className="small" onClick={() => setPosing(i)}>✦ Add poses</button>
                      {d.names.length > 1 && <button className="small" title="Take this sprite out of the pack" onClick={() => removeSprite(i)}>Remove</button>}
                    </div>}
                  </div>
                );
              })}
            </div>
          </Card>

          <Card title={`Animations (${d.animations.length})`}>
            {!d.animations.length && <p className="small muted" style={{ margin: 0 }}>None yet. Press <b>✦ Add poses</b> on a sprite to make idle, walk, jump, hurt and attack frames of that character, then touch up any frame by hand. Side and back views can't be worked out from a front view: draw those yourself with <b>+ frame</b>.</p>}
            {d.animations.map((a, k) => (
              <div key={k} className="row" style={{ gap: 10, alignItems: 'center', marginBottom: 10, flexWrap: 'wrap' }}>
                <Player frames={a.frames} />
                <div style={{ minWidth: 150 }}>
                  <div><b>{d.names[a.sprite]}</b></div>
                  {canEdit ? <input value={a.name} onChange={(e) => set((x) => { x.animations[k].name = e.target.value; x.animations[k].pose = 'custom'; return x; })} aria-label="Animation name" style={{ width: 140 }} /> : <div className="small">{a.name}</div>}
                </div>
                {a.frames.map((f, j) => (
                  <button key={j} type="button" className="thumb-btn" disabled={!canEdit} title={canEdit ? `Edit frame ${j + 1}` : `Frame ${j + 1}`} onClick={() => setEditing({ kind: 'frame', anim: k, frame: j })} style={{ padding: 2, border: '1px solid var(--line)', borderRadius: 6, background: 'transparent' }}>
                    <SpriteThumb px={f} size={48} />
                  </button>
                ))}
                {canEdit && <>
                  {a.frames.length < 12 && <button className="small" title="Copy the last frame to the end, ready to change" onClick={() => set((x) => { x.animations[k].frames.push(x.animations[k].frames[x.animations[k].frames.length - 1]); return x; })}>+ frame</button>}
                  {a.frames.length > 1 && <button className="small" onClick={() => set((x) => { x.animations[k].frames.pop(); return x; })}>− last frame</button>}
                  <button className="small" onClick={() => set((x) => { x.animations.splice(k, 1); return x; })}>Delete</button>
                </>}
              </div>
            ))}
          </Card>

          {canEdit && <div className="card row" style={{ gap: 8, position: 'sticky', bottom: 0, zIndex: 2, paddingRight: 170 }}>
            <input value={note} onChange={(e) => setNote(e.target.value)} placeholder="What changed (optional)" style={{ flex: 1 }} aria-label="Change note" />
            <button onClick={() => setDraft(draftOf(p))} disabled={!dirty}>Undo all changes</button>
            <ActionButton className="primary" disabled={!dirty || d.names.some((n) => n.trim().length < 3)} title={d.names.some((n) => n.trim().length < 3) ? 'Every sprite needs a name of at least 3 letters' : undefined} onClick={save}>Save as new version</ActionButton>
          </div>}

          {editing?.kind === 'sprite' && <PixelEditor title={`Edit pixels: ${d.names[editing.index]}`} px={d.px[editing.index]} limit={p.colourLimit} palette={p.palette} ramps={p.ramps}
            onClose={() => { if (fresh === editing.index) removeSprite(editing.index); setFresh(null); setEditing(null); }}
            onSave={(px) => { setFresh(null); set((x) => { x.px[editing.index] = px; x.art[editing.index] = { px, from: x.art[editing.index]?.from === 'drawn' ? 'drawn' : 'edited' }; return x; }); setEditing(null); }} />}
          {editing?.kind === 'frame' && <PixelEditor title={`Frame ${editing.frame + 1} of ${d.animations[editing.anim].name}`} px={d.animations[editing.anim].frames[editing.frame]} limit={p.colourLimit} palette={p.palette} ramps={p.ramps}
            onClose={() => setEditing(null)}
            onSave={(px) => { set((x) => { x.animations[editing.anim].frames[editing.frame] = px; return x; }); setEditing(null); }} />}
          {posing !== null && <PosePicker poses={p.poses} sprite={d.px[posing]} name={d.names[posing]} onClose={() => setPosing(null)}
            onAdd={(made) => { set((x) => { for (const m of made) x.animations.push({ sprite: posing, pose: m.pose, name: m.pose.charAt(0).toUpperCase() + m.pose.slice(1), frames: m.frames }); return x; }); setPosing(null); }} />}
        </>
      );
    }}</Async>
  );
}

/** Pick which poses to make; shows them playing before they're added. */
function PosePicker({ poses, sprite, name, onAdd, onClose }: { poses: { id: string; label: string }[]; sprite: string; name: string; onAdd: (made: { pose: string; frames: string[] }[]) => void; onClose: () => void }) {
  const [picked, setPicked] = useState<string[]>(poses.map((p) => p.id));
  const [made, setMade] = useState<{ pose: string; frames: string[] }[] | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => { api('/sprites/poses', { body: { px: sprite } }).then(setMade, (e) => setErr(errorText(e))); }, [sprite]);
  return (
    <Modal title={`Add poses: ${name}`} onClose={onClose} wide>
      <p className="small muted" style={{ marginTop: 0 }}>Each pose is a complete loop made from this sprite's own pixels and colours. You can edit every frame afterwards, add frames, or draw new ones.</p>
      {err && <div className="banner bad">{err}</div>}
      {!made && !err && <p className="small"><span className="spinner" /> Making the frames…</p>}
      {made && <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 12 }}>
        {poses.map((p) => {
          const m = made.find((x) => x.pose === p.id);
          if (!m) return null;
          return <label key={p.id} className="card" style={{ padding: 8, margin: 0, display: 'flex', gap: 10, alignItems: 'center', cursor: 'pointer' }}>
            <input type="checkbox" checked={picked.includes(p.id)} onChange={(e) => setPicked(e.target.checked ? [...picked, p.id] : picked.filter((x) => x !== p.id))} />
            <Player frames={m.frames} size={64} />
            <span className="small">{p.label}</span>
          </label>;
        })}
      </div>}
      <div className="row" style={{ gap: 8, marginTop: 12 }}>
        <button className="primary" disabled={!made || !picked.length} onClick={() => onAdd((made ?? []).filter((m) => picked.includes(m.pose)))}>Add {picked.length} pose{picked.length === 1 ? '' : 's'}</button>
        <button onClick={onClose}>Cancel</button>
      </div>
    </Modal>
  );
}

/** "Draw your own sprite pack": a new pack from your own drawings (Human-made). */
export function DrawPackButton() {
  const [open, setOpen] = useState(false);
  return <>
    <button onClick={() => setOpen(true)} title="Start a sprite pack from your own drawings">✎ Draw a sprite pack</button>
    {open && <DrawPack onClose={() => setOpen(false)} />}
  </>;
}

function DrawPack({ onClose }: { onClose: () => void }) {
  const ramps = useApi<{ ramps: { name: string; colours: string[] }[]; palette: string[] }>('/sprites/palette');
  const nav = useNavigate();
  const [style, setStyle] = useState<'8-bit' | '16-bit'>('8-bit');
  const [title, setTitle] = useState('');
  const [sprites, setSprites] = useState<{ name: string; px: string }[]>([]);
  const [editing, setEditing] = useState<number | null>(null);
  const cell = style === '16-bit' ? 32 : 16;
  const [err, setErr] = useState<string | null>(null);
  return (
    <Modal title="Draw a sprite pack" onClose={onClose} wide>
      <p className="small muted" style={{ marginTop: 0 }}>Draw each sprite yourself, from a blank grid. The pack is made from your drawings exactly, labelled <b>✋ Human-made</b>, and goes to Batch approval like any product. You can add poses and more sprites afterwards in its sprite studio.</p>
      <div className="row" style={{ gap: 12, marginBottom: 10, flexWrap: 'wrap' }}>
        <label className="f">Style <select value={style} disabled={sprites.length > 0} onChange={(e) => setStyle(e.target.value as '8-bit' | '16-bit')} title={sprites.length ? 'The style is fixed once you have drawn a sprite' : undefined}><option value="8-bit">8-bit (16 × 16, shared palette)</option><option value="16-bit">16-bit (32 × 32, up to 15 colours)</option></select></label>
        <label className="f" style={{ flex: 1 }}>Pack title <input value={title} onChange={(e) => setTitle(e.target.value)} placeholder={`${style} Pixel Sprite Pack`} /></label>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 10, marginBottom: 10 }}>
        {sprites.map((s, i) => (
          <div key={i} className="card" style={{ padding: 8, margin: 0 }}>
            <button type="button" onClick={() => setEditing(i)} style={{ padding: 0, border: 'none', background: 'transparent', display: 'block', margin: '0 auto 6px' }} title="Edit"><SpriteThumb px={s.px} size={80} /></button>
            <input value={s.name} onChange={(e) => setSprites(sprites.map((x, k) => (k === i ? { ...x, name: e.target.value } : x)))} aria-label={`Name of sprite ${i + 1}`} style={{ width: '100%' }} />
            <button className="small" style={{ marginTop: 4 }} onClick={() => setSprites(sprites.filter((_x, k) => k !== i))}>Remove</button>
          </div>
        ))}
        {sprites.length < 16 && <button type="button" className="card" style={{ margin: 0, minHeight: 120 }} onClick={() => { setSprites([...sprites, { name: `Sprite ${sprites.length + 1}`, px: blankPixels(cell) }]); setEditing(sprites.length); }}>+ Draw a sprite</button>}
      </div>
      {err && <div className="banner bad">{err}</div>}
      <div className="row" style={{ gap: 8 }}>
        <ActionButton className="primary" disabled={!sprites.length || sprites.some((s) => !s.px.split(';')[2]?.replace(/\./g, '').length)} onClick={async () => {
          setErr(null);
          try { const r = await api('/sprites/packs', { body: { title: title.trim() || undefined, style, sprites } }); onClose(); nav(`/products/${r.productId}`); } catch (e) { setErr(errorText(e)); }
        }}>Make the pack ({sprites.length} sprite{sprites.length === 1 ? '' : 's'})</ActionButton>
        <button onClick={onClose}>Cancel</button>
      </div>
      {editing !== null && sprites[editing] && <PixelEditor title={`Draw: ${sprites[editing].name}`} px={sprites[editing].px} limit={style === '8-bit' ? 8 : 15}
        palette={style === '8-bit' ? ramps.data?.palette ?? null : null} ramps={style === '8-bit' ? ramps.data?.ramps ?? null : null}
        saveHint={<>Nothing is made until you press <b>Make the pack</b>.</>}
        onClose={() => setEditing(null)} onSave={(px) => { setSprites(sprites.map((x, k) => (k === editing ? { ...x, px } : x))); setEditing(null); }} />}
    </Modal>
  );
}
