import React, { useEffect, useRef, useState } from 'react';
import {
  GlobalWorkerOptions,
  TextLayer,
  getDocument,
  setLayerDimensions,
  type PDFDocumentProxy,
  type RenderTask,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ChevronLeft, ChevronRight, RefreshCw, AlertCircle } from 'lucide-react';
import { dataUrlToUint8Array } from '../utils/epubParser';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface PdfTocEntry {
  id: string;
  label: string;
  pageNumber: number;
  depth: number;
}

export type ReaderTheme = 'light' | 'sepia' | 'dark';

interface PdfReaderViewProps {
  bookId: string;
  title: string;
  contentOrData: string;
  currentPage: number;
  readerTheme: ReaderTheme;
  fontSize: number;
  onPageChange: (page: number, totalPages: number) => void;
  onOutlineLoaded: (entries: PdfTocEntry[]) => void;
  onSelectionCapture: () => void;
}

export const PdfReaderView: React.FC<PdfReaderViewProps> = ({
  bookId,
  title,
  contentOrData,
  currentPage,
  readerTheme,
  fontSize,
  onPageChange,
  onOutlineLoaded,
  onSelectionCapture,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pdfDocRef = useRef<PDFDocumentProxy | null>(null);
  const loadingTaskRef = useRef<ReturnType<typeof getDocument> | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const textLayerInstanceRef = useRef<TextLayer | null>(null);

  const [numPages, setNumPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState(String(currentPage || 1));

  useEffect(() => {
    setPageInput(String(currentPage || 1));
  }, [currentPage]);

  // Load PDF document from Data URL / Base64
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;

    const loadPdf = async () => {
      setLoading(true);
      setErrorMsg(null);
      try {
        const bytes = dataUrlToUint8Array(contentOrData);
        const task = getDocument({ data: bytes });
        const doc = await task.promise;
        if (cancelled) {
          await doc.cleanup();
          await task.destroy();
          return;
        }
        loadedDoc = doc;
        pdfDocRef.current = doc;
        loadingTaskRef.current = task;
        setNumPages(doc.numPages);
        onPageChange(Math.min(Math.max(1, currentPage || 1), doc.numPages), doc.numPages);

        // Extract PDF outline for Table of Contents
        const rawOutline = await doc.getOutline().catch(() => null);
        const tocEntries: PdfTocEntry[] = [];
        let counter = 0;

        const walkOutline = async (
          items: NonNullable<typeof rawOutline>,
          depth: number
        ) => {
          for (const item of items) {
            let resolvedPage = 1;
            try {
              let dest = item.dest;
              if (typeof dest === 'string') {
                dest = await doc.getDestination(dest);
              }
              if (Array.isArray(dest) && dest[0]) {
                const idx = await doc.getPageIndex(dest[0]);
                resolvedPage = idx + 1;
              }
            } catch {
              // default to page 1
            }
            if (item.title) {
              tocEntries.push({
                id: `pdf-toc-${counter++}`,
                label: item.title,
                pageNumber: resolvedPage,
                depth,
              });
            }
            if (item.items && item.items.length > 0) {
              await walkOutline(item.items, depth + 1);
            }
          }
        };

        if (rawOutline && rawOutline.length > 0) {
          await walkOutline(rawOutline, 0);
        }
        if (!cancelled) {
          onOutlineLoaded(tocEntries);
          setLoading(false);
        }
      } catch (err) {
        if (!cancelled) {
          setErrorMsg((err as Error).message || 'Could not render PDF document.');
          setLoading(false);
        }
      }
    };

    loadPdf();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        loadedDoc.cleanup().catch(() => {});
      }
      if (loadingTaskRef.current) {
        loadingTaskRef.current.destroy().catch(() => {});
        loadingTaskRef.current = null;
      }
      pdfDocRef.current = null;
    };
  }, [bookId, contentOrData]);

  // Render active page + selectable text layer
  useEffect(() => {
    let cancelled = false;

    const renderPage = async () => {
      const doc = pdfDocRef.current;
      const canvas = canvasRef.current;
      const textDiv = textLayerRef.current;
      const container = containerRef.current;
      if (!doc || !canvas || !textDiv || !container) return;

      const safePage = Math.min(Math.max(1, currentPage || 1), doc.numPages);

      try {
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
          renderTaskRef.current = null;
        }
        if (textLayerInstanceRef.current) {
          textLayerInstanceRef.current.cancel();
          textLayerInstanceRef.current = null;
        }

        const page = await doc.getPage(safePage);
        if (cancelled) return;

        // Scale relative to container width and user's fontSize preference
        const baseViewport = page.getViewport({ scale: 1 });
        const availWidth = Math.max(320, container.clientWidth - 48);
        const fitScale = Math.min(1.65, availWidth / baseViewport.width);
        const zoomMultiplier = fontSize / 16;
        const scale = Math.max(0.65, Math.min(2.6, fitScale * zoomMultiplier));

        const viewport = page.getViewport({ scale });
        const dpr = window.devicePixelRatio || 1;

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${Math.floor(viewport.width)}px`;
        canvas.style.height = `${Math.floor(viewport.height)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        const renderTask = page.render({
          canvasContext: ctx,
          canvas,
          viewport,
          transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : undefined,
        });
        renderTaskRef.current = renderTask;
        await renderTask.promise;
        if (cancelled) return;

        // Build selectable DOM text layer directly over rendered PDF canvas
        textDiv.innerHTML = '';
        textDiv.style.width = `${Math.floor(viewport.width)}px`;
        textDiv.style.height = `${Math.floor(viewport.height)}px`;
        textDiv.style.setProperty('--total-scale-factor', String(viewport.scale));
        setLayerDimensions(textDiv, viewport);

        const textContent = await page.getTextContent();
        if (cancelled) return;

        const textLayer = new TextLayer({
          textContentSource: textContent,
          container: textDiv,
          viewport,
        });
        textLayerInstanceRef.current = textLayer;
        await textLayer.render();
      } catch (err) {
        if ((err as { name?: string })?.name !== 'RenderingCancelledException') {
          console.warn('PDF page render warning:', err);
        }
      }
    };

    if (!loading && !errorMsg) {
      renderPage();
    }

    return () => {
      cancelled = true;
    };
  }, [currentPage, fontSize, loading, errorMsg, numPages]);

  const goToPage = (target: number) => {
    const clamped = Math.min(Math.max(1, target), numPages);
    onPageChange(clamped, numPages);
  };

  if (errorMsg) {
    return (
      <div className="w-full h-full flex flex-col gap-3">
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>Using browser PDF fallback ({errorMsg})</span>
        </div>
        <iframe
          src={contentOrData}
          className="w-full flex-1 min-h-[70vh] rounded-xl border border-oled-border bg-white"
          title={title}
        />
      </div>
    );
  }

  const canvasFilter =
    readerTheme === 'dark'
      ? 'invert(0.9) hue-rotate(180deg) contrast(0.94)'
      : readerTheme === 'sepia'
      ? 'sepia(0.32) brightness(0.97) contrast(0.98)'
      : 'none';

  return (
    <div ref={containerRef} className="w-full flex flex-col items-center gap-4">
      {/* Page Navigation Bar */}
      <div className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-oled-panel/90 border border-oled-border text-xs text-zinc-200 shadow-sm">
        <button
          type="button"
          onClick={() => goToPage(currentPage - 1)}
          disabled={currentPage <= 1 || loading}
          className="p-1 rounded-lg hover:bg-oled-hover disabled:opacity-35 transition"
          title="Previous Page"
        >
          <ChevronLeft className="w-4 h-4" />
        </button>

        <form
          onSubmit={(e) => {
            e.preventDefault();
            const parsed = parseInt(pageInput, 10);
            if (!Number.isNaN(parsed)) goToPage(parsed);
          }}
          className="flex items-center gap-1.5"
        >
          <span className="text-oled-muted">Page</span>
          <input
            type="number"
            min={1}
            max={numPages}
            value={pageInput}
            onChange={(e) => setPageInput(e.target.value)}
            onBlur={() => {
              const parsed = parseInt(pageInput, 10);
              if (!Number.isNaN(parsed)) goToPage(parsed);
            }}
            className="w-12 bg-oled-bg border border-oled-border rounded-lg px-1.5 py-0.5 text-center font-mono text-white text-xs focus:outline-none focus:border-brand-500"
          />
          <span className="text-oled-muted font-mono">/ {numPages}</span>
        </form>

        <button
          type="button"
          onClick={() => goToPage(currentPage + 1)}
          disabled={currentPage >= numPages || loading}
          className="p-1 rounded-lg hover:bg-oled-hover disabled:opacity-35 transition"
          title="Next Page"
        >
          <ChevronRight className="w-4 h-4" />
        </button>
      </div>

      {/* Rendered PDF Page + Selectable TextLayer */}
      {loading ? (
        <div className="py-20 flex flex-col items-center gap-2 text-xs text-oled-muted">
          <RefreshCw className="w-5 h-5 animate-spin text-brand-400" />
          <span>Loading PDF pages &amp; text layer...</span>
        </div>
      ) : (
        <div
          className="relative shadow-2xl rounded-lg overflow-hidden border border-black/15"
          onMouseUp={onSelectionCapture}
          onTouchEnd={onSelectionCapture}
        >
          <canvas
            ref={canvasRef}
            style={{ filter: canvasFilter }}
            className="block"
          />
          <div ref={textLayerRef} className="textLayer select-text" />
        </div>
      )}
    </div>
  );
};
