import { useEffect, useRef, useState } from 'react';
import { getDocument, GlobalWorkerOptions, type PDFDocumentLoadingTask } from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

/**
 * Draws a PDF's pages in the preview tab with PDF.js, instead of handing the file to Chrome's own PDF viewer.
 * Chrome's viewer does not show anything inside the app when Chrome is set to "Download PDFs" (owner's setting,
 * 2026-12-06): the tab went grey with a sad-page icon. Drawing the pages ourselves works whatever that setting is.
 * Loaded only when a PDF tab is opened, so the rest of the app doesn't carry it.
 */
GlobalWorkerOptions.workerSrc = workerUrl;

export default function PdfView({ url, title }: { url: string; title: string }) {
  const box = useRef<HTMLDivElement>(null);
  const [state, setState] = useState<{ pages: number; drawn: number; err: string | null }>({ pages: 0, drawn: 0, err: null });

  useEffect(() => {
    let stopped = false;
    let task: PDFDocumentLoadingTask | null = null;
    const holder = box.current;
    if (!holder) return;
    holder.replaceChildren();
    (async () => {
      const res = await fetch(url, { headers: { 'x-daf-client': '1' } });
      if (!res.ok) throw new Error(res.status === 404 ? 'That file is missing from the data folder.' : `${res.status} ${res.statusText}`);
      const data = new Uint8Array(await res.arrayBuffer());
      // No WebAssembly decoders: the app's security policy doesn't allow them, and the factory's PDFs don't need them.
      if (stopped) return;
      task = getDocument({ data, useWasm: false });
      const doc = await task.promise;
      if (stopped) return;
      setState({ pages: doc.numPages, drawn: 0, err: null });
      const width = Math.max(320, holder.clientWidth - 24);
      const ratio = window.devicePixelRatio || 1;
      for (let n = 1; n <= doc.numPages && !stopped; n++) {
        const page = await doc.getPage(n);
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(width / base.width, 2);
        const view = page.getViewport({ scale: scale * ratio });
        const canvas = document.createElement('canvas');
        canvas.className = 'preview-pdf-page';
        canvas.width = Math.floor(view.width);
        canvas.height = Math.floor(view.height);
        canvas.style.width = `${Math.floor(view.width / ratio)}px`;
        canvas.setAttribute('aria-label', `${title}, page ${n} of ${doc.numPages}`);
        holder.appendChild(canvas);
        await page.render({ canvas, viewport: view }).promise;
        page.cleanup();
        if (!stopped) setState((s) => ({ ...s, drawn: n }));
      }
    })().catch((e: unknown) => {
      if (!stopped) setState((s) => ({ ...s, err: e instanceof Error ? e.message : String(e) }));
    });
    return () => {
      stopped = true;
      void task?.destroy();
    };
  }, [url, title]);

  return (
    <div className="preview-pdf">
      {state.err ? <div className="err" style={{ margin: 16 }}>Could not show this PDF: {state.err}. Use Download to open it outside the app.</div>
        : state.drawn < state.pages || !state.pages ? <div className="preview-pdf-status small">{state.pages ? `Drawing page ${state.drawn + 1} of ${state.pages}…` : 'Loading the PDF…'}</div> : null}
      <div ref={box} className="preview-pdf-pages" />
    </div>
  );
}
