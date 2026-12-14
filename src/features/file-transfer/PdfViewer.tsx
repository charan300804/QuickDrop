import { useEffect, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Spinner } from '@/components/ui/primitives';
import { errorMessage } from '@/lib/utils';

/**
 * PDF preview rendered with pdf.js onto canvases. Used on every platform because Android WebViews
 * cannot display PDFs inline. Pages are rendered lazily, a few at a time.
 */
export function PdfViewer({ data }: { data: ArrayBuffer }) {
  const container = useRef<HTMLDivElement>(null);
  const [pages, setPages] = useState(0);
  const [shown, setShown] = useState(3);
  const [error, setError] = useState<string | null>(null);
  const docRef = useRef<import('pdfjs-dist').PDFDocumentProxy | null>(null);

  useEffect(() => {
    let cancelled = false;
    let task: import('pdfjs-dist').PDFDocumentLoadingTask | null = null;
    (async () => {
      try {
        const pdfjs = await import('pdfjs-dist');
        pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
        task = pdfjs.getDocument({ data: new Uint8Array(data.slice(0)) });
        const doc = await task.promise;
        if (cancelled) return void task.destroy();
        docRef.current = doc;
        setPages(doc.numPages);
      } catch (err) {
        setError(errorMessage(err));
      }
    })();
    return () => {
      cancelled = true;
      docRef.current = null;
      void task?.destroy();
    };
  }, [data]);

  useEffect(() => {
    const doc = docRef.current;
    const host = container.current;
    if (!doc || !host) return;
    let cancelled = false;
    (async () => {
      const width = host.clientWidth || 800;
      for (let i = host.childElementCount + 1; i <= Math.min(shown, pages); i++) {
        const page = await doc.getPage(i);
        if (cancelled) return;
        const base = page.getViewport({ scale: 1 });
        const scale = (width / base.width) * (window.devicePixelRatio || 1);
        const viewport = page.getViewport({ scale });
        const canvas = document.createElement('canvas');
        canvas.width = viewport.width;
        canvas.height = viewport.height;
        canvas.style.width = '100%';
        canvas.className = 'rounded-lg border bg-white shadow-sm';
        canvas.setAttribute('aria-label', `Page ${i}`);
        host.appendChild(canvas);
        await page.render({ canvas, canvasContext: canvas.getContext('2d')!, viewport }).promise;
      }
    })().catch((err) => setError(errorMessage(err)));
    return () => { cancelled = true; };
  }, [pages, shown]);

  if (error) return <p className="text-sm text-destructive">Preview unavailable: {error}</p>;
  return (
    <div className="space-y-3">
      {!pages && <div className="grid h-64 place-items-center"><Spinner /></div>}
      <div ref={container} className="space-y-3" />
      {pages > shown && (
        <div className="flex items-center justify-center gap-3">
          <span className="text-sm text-muted-foreground">Showing {shown} of {pages} pages</span>
          <Button variant="outline" size="sm" onClick={() => setShown((s) => s + 5)}>Load more pages</Button>
        </div>
      )}
    </div>
  );
}
