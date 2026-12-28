import { createContext, lazy, Suspense, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { assetUrl } from './api.ts';
import { useToast } from './ui.tsx';

/**
 * Previews open as tabs inside the app (owner, 2026-12-05: "tabs when previews are opened instead of a new
 * window, no matter where in the app"). Every picture, PDF or file link goes through `openPreview`, so nothing
 * opens a second browser window, and a PDF is shown instead of silently downloading.
 *
 * Downloads go through `downloadFile`: the app fetches the file itself and says what happened ("Saved to
 * Downloads as …" or the real error). A plain link gave no sign at all in the app window, which has no
 * download bar, and Chrome quietly held a second download from the same page behind a hidden prompt.
 */

export type PreviewKind = 'image' | 'pdf' | 'text' | 'other';

export interface PreviewItem {
  /** Same key = same tab: opening it again just switches to it. */
  key: string;
  title: string;
  url: string;
  kind: PreviewKind;
  /** Where Download fetches from, and the name it saves under. Left out = no Download button. */
  downloadUrl?: string;
  fileName?: string;
}

interface PreviewApi {
  openPreview: (item: PreviewItem) => void;
}

const PdfView = lazy(() => import('./pdfView.tsx'));

const Ctx = createContext<PreviewApi>({ openPreview: () => undefined });

export function usePreviews(): PreviewApi {
  return useContext(Ctx);
}

const TEXT_EXT = /\.(txt|csv|md|json|log)$/i;
const IMAGE_EXT = /\.(png|jpe?g|gif|webp|svg)$/i;

export function kindFor(nameOrMime: string): PreviewKind {
  const s = nameOrMime.toLowerCase();
  if (s.includes('pdf')) return 'pdf';
  if (s.startsWith('image/') || IMAGE_EXT.test(s)) return 'image';
  if (s.startsWith('text/') || s.includes('json') || TEXT_EXT.test(s)) return 'text';
  return 'other';
}

/** A preview for a stored file: one of a product's assets. `name` is its file name. */
export function assetPreview(a: { id: string; name?: string; rel_path?: string; mime?: string }, title?: string): PreviewItem {
  const name = a.name ?? a.rel_path?.split('/').pop() ?? a.id;
  const kind = kindFor(a.mime ?? name);
  return { key: `asset:${a.id}`, title: title ?? name, url: assetUrl(a.id), kind, downloadUrl: assetUrl(a.id, true), fileName: name };
}

/** A preview for a picture at a plain URL (sample pages, boxed pages). */
export function imagePreview(url: string, title: string): PreviewItem {
  return { key: `url:${url}`, title, url, kind: 'image' };
}

/** Fetches the file and saves it, so a missing file or an error is said out loud instead of nothing happening. */
export async function downloadFile(url: string, fileName: string, toast: (text: string, kind?: 'ok' | 'bad') => void): Promise<void> {
  let res: Response;
  try {
    res = await fetch(url, { headers: { 'x-daf-client': '1' } });
  } catch {
    toast('The app server is not responding, so the file could not be downloaded.', 'bad');
    return;
  }
  if (!res.ok) {
    let msg = `${res.status} ${res.statusText}`;
    try {
      msg = ((await res.json()) as { error?: { message?: string } }).error?.message ?? msg;
    } catch {
      // not JSON: keep the status line
    }
    toast(res.status === 404 ? `That file is missing from the data folder (${msg}). Re-run the step that makes it.` : `Download failed: ${msg}`, 'bad');
    return;
  }
  const blob = await res.blob();
  const href = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = href;
  a.download = fileName;
  document.body.appendChild(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(href), 60_000);
  toast(`Saved to your Downloads folder as ${fileName}`);
}

/** A file name that opens in a preview tab. Looks like a link; it is a button, so it never opens a window. */
export function FileLink({ item, children, className = '' }: { item: PreviewItem; children?: ReactNode; className?: string }) {
  const { openPreview } = usePreviews();
  return <button type="button" className={`linkish ${className}`} onClick={() => openPreview(item)} title={`Preview ${item.title}`}>{children ?? item.title}</button>;
}

/** A Download button that says whether it worked. */
export function DownloadButton({ url, fileName, className = 'small', children = 'Download' }: { url: string; fileName: string; className?: string; children?: ReactNode }) {
  const toast = useToast();
  const [busy, setBusy] = useState(false);
  return (
    <button type="button" className={className} disabled={busy} onClick={async () => { setBusy(true); try { await downloadFile(url, fileName, toast); } finally { setBusy(false); } }}>
      {busy ? 'Downloading…' : children}
    </button>
  );
}

export function PreviewProvider({ children }: { children: ReactNode }) {
  const [tabs, setTabs] = useState<PreviewItem[]>([]);
  const [active, setActive] = useState<string | null>(null);
  const [minimized, setMinimized] = useState(false);
  // The dark theme dims product pages (owner, 2026-12-28); this shows the open one as it really looks. Back to dimmed
  // on the next load, so a white page never lights up a dark room by itself.
  const [trueColors, setTrueColors] = useState(false);
  const openPreview = useCallback((item: PreviewItem) => {
    setTabs((t) => (t.some((x) => x.key === item.key) ? t : [...t, item]));
    setActive(item.key);
    setMinimized(false);
  }, []);
  const close = (key: string) => {
    setTabs((t) => {
      const next = t.filter((x) => x.key !== key);
      if (active === key) setActive(next.length ? next[next.length - 1].key : null);
      return next;
    });
  };
  useEffect(() => {
    if (!tabs.length || minimized) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMinimized(true); };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [tabs.length, minimized]);
  const api = useMemo(() => ({ openPreview }), [openPreview]);
  const current = tabs.find((t) => t.key === active) ?? tabs[tabs.length - 1];
  return (
    <Ctx.Provider value={api}>
      {children}
      {tabs.length > 0 && (minimized ? (
        <div className="preview-dock min" role="region" aria-label="Previews">
          <button type="button" className="small" onClick={() => setMinimized(false)}>Previews ({tabs.length}) ▲</button>
        </div>
      ) : (
        <div className={`preview-dock${trueColors ? ' true-colors' : ''}`} role="dialog" aria-label="Previews">
          <div className="preview-tabs" role="tablist">
            {tabs.map((t) => (
              <div key={t.key} className={`preview-tab${t.key === current?.key ? ' on' : ''}`} role="tab" aria-selected={t.key === current?.key}>
                <button type="button" className="pt-title" onClick={() => setActive(t.key)} title={t.title}>{t.title}</button>
                <button type="button" className="pt-x" onClick={() => close(t.key)} aria-label={`Close ${t.title}`}>✕</button>
              </div>
            ))}
            <span className="pt-spacer" />
            {current?.downloadUrl && <DownloadButton url={current.downloadUrl} fileName={current.fileName ?? current.title} />}
            {(current?.kind === 'image' || current?.kind === 'pdf') && <button type="button" className="small pt-colors" onClick={() => setTrueColors(!trueColors)} title="The dark theme dims white pages so they're easier on your eyes. The files themselves never change.">{trueColors ? 'Dim it again' : 'Show real colors'}</button>}
            <button type="button" className="small" onClick={() => setMinimized(true)} title="Hide the previews (Esc). They stay open.">Minimize</button>
            <button type="button" className="small" onClick={() => { setTabs([]); setActive(null); }}>Close all</button>
          </div>
          <div className="preview-body">{current && <PreviewBody key={current.key} item={current} />}</div>
        </div>
      ))}
    </Ctx.Provider>
  );
}

function PreviewBody({ item }: { item: PreviewItem }) {
  const [text, setText] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (item.kind !== 'text') return;
    fetch(item.url, { headers: { 'x-daf-client': '1' } })
      .then(async (r) => (r.ok ? setText(await r.text()) : setErr(`${r.status} ${r.statusText}`)))
      .catch(() => setErr('The app server is not responding.'));
  }, [item.url, item.kind]);
  if (item.kind === 'image') return <img className="preview-img" src={item.url} alt={item.title} />;
  if (item.kind === 'pdf') return <Suspense fallback={<div className="preview-pdf-status small">Loading the PDF…</div>}><PdfView url={item.url} title={item.title} /></Suspense>;
  if (item.kind === 'text') return err ? <div className="err">Could not open it: {err}</div> : <pre className="preview-text">{text ?? 'Loading…'}</pre>;
  return (
    <div className="preview-other">
      <p><b>{item.title}</b> can't be shown here (it's a {item.fileName?.split('.').pop()?.toUpperCase() ?? 'file'} file).</p>
      {item.downloadUrl ? <DownloadButton url={item.downloadUrl} fileName={item.fileName ?? item.title} className="primary">Download it</DownloadButton> : null}
    </div>
  );
}
