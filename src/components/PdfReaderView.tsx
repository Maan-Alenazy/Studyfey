import React, { useCallback, useEffect, useRef, useState } from 'react';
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
import { getFileBlob } from '../db/mediaAndTemplatesDb';
import type { BookNavMode } from '../types';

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
  blobId?: string;
  currentPage: number;
  readerTheme: ReaderTheme;
  fontSize: number;
  navMode?: BookNavMode;
  onPageChange: (page: number, totalPages: number) => void;
  onOutlineLoaded: (entries: PdfTocEntry[]) => void;
  onSelectionCapture: () => void;
}

interface PdfPageTileProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  availWidth: number;
  fontSize: number;
  canvasFilter: string;
  isDarkBg: boolean;
  eager: boolean;
  onSelectionCapture: () => void;
  onRegisterEl?: (pageNumber: number, el: HTMLDivElement | null) => void;
}

const PdfPageTile: React.FC<PdfPageTileProps> = ({
  pdfDoc,
  pageNumber,
  availWidth,
  fontSize,
  canvasFilter,
  isDarkBg,
  eager,
  onSelectionCapture,
  onRegisterEl,
}) => {
  const tileRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const textLayerInstanceRef = useRef<TextLayer | null>(null);

  const [inView, setInView] = useState(eager);
  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number }>({
    w: Math.max(320, Math.min(720, availWidth)),
    h: Math.round(Math.max(320, Math.min(720, availWidth)) * 1.32),
  });

  useEffect(() => {
    if (eager) setInView(true);
  }, [eager]);

  useEffect(() => {
    const el = tileRef.current;
    onRegisterEl?.(pageNumber, el);
    if (!el) return;

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setInView(true);
          }
        }
      },
      { rootMargin: '600px' }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      onRegisterEl?.(pageNumber, null);
    };
  }, [pageNumber, onRegisterEl]);

  useEffect(() => {
    if (!inView) return;
    let cancelled = false;

    const renderPage = async () => {
      const canvas = canvasRef.current;
      const textDiv = textLayerRef.current;
      if (!canvas || !textDiv) return;

      try {
        if (renderTaskRef.current) {
          renderTaskRef.current.cancel();
          renderTaskRef.current = null;
        }
        if (textLayerInstanceRef.current) {
          textLayerInstanceRef.current.cancel();
          textLayerInstanceRef.current = null;
        }

        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.65, Math.max(300, availWidth) / baseViewport.width);
        const zoomMultiplier = fontSize / 16;
        const scale = Math.max(0.65, Math.min(2.4, fitScale * zoomMultiplier));

        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, 2);

        const cssW = Math.floor(viewport.width);
        const cssH = Math.floor(viewport.height);
        setRenderedSize({ w: cssW, h: cssH });

        canvas.width = Math.floor(viewport.width * dpr);
        canvas.height = Math.floor(viewport.height * dpr);
        canvas.style.width = `${cssW}px`;
        canvas.style.height = `${cssH}px`;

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

        textDiv.innerHTML = '';
        textDiv.style.width = `${cssW}px`;
        textDiv.style.height = `${cssH}px`;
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
          console.warn(`PDF page ${pageNumber} render warning:`, err);
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      if (textLayerInstanceRef.current) {
        try {
          textLayerInstanceRef.current.cancel();
        } catch {
          // ignore
        }
      }
    };
  }, [pdfDoc, pageNumber, availWidth, fontSize, inView]);

  return (
    <div
      ref={tileRef}
      data-pdf-page={pageNumber}
      className="relative flex flex-col items-center flex-shrink-0 snap-center"
    >
      <div
        className={`relative shadow-2xl rounded-lg overflow-hidden border ${
          isDarkBg ? 'border-white/15 bg-zinc-950' : 'border-black/15 bg-white'
        }`}
        style={{
          minWidth: `${renderedSize.w}px`,
          minHeight: `${renderedSize.h}px`,
        }}
        onMouseUp={onSelectionCapture}
        onTouchEnd={onSelectionCapture}
      >
        <canvas ref={canvasRef} style={{ filter: canvasFilter }} className="block" />
        <div ref={textLayerRef} className="textLayer select-text" />
      </div>
      <div
        className={`mt-2 px-2.5 py-0.5 rounded-full border text-[10px] font-mono font-semibold select-none ${
          isDarkBg ? 'floating-nav-bar-light' : 'floating-nav-bar-dark'
        }`}
      >
        Page {pageNumber}
      </div>
    </div>
  );
};

export const PdfReaderView: React.FC<PdfReaderViewProps> = ({
  bookId,
  title,
  contentOrData,
  blobId,
  currentPage,
  readerTheme,
  fontSize,
  navMode = 'horizontal',
  onPageChange,
  onOutlineLoaded,
  onSelectionCapture,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const horizontalStripRef = useRef<HTMLDivElement | null>(null);
  const pageElMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const loadingTaskRef = useRef<ReturnType<typeof getDocument> | null>(null);
  const programmaticScrollRef = useRef<number>(0);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState(String(currentPage || 1));
  const [availWidth, setAvailWidth] = useState(640);

  const onPageChangeRef = useRef(onPageChange);
  useEffect(() => {
    onPageChangeRef.current = onPageChange;
  }, [onPageChange]);

  const currentPageRef = useRef(currentPage);
  useEffect(() => {
    currentPageRef.current = currentPage;
    setPageInput(String(currentPage || 1));
  }, [currentPage]);

  // Measure available width responsively
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    const measure = () => {
      const parentW = el.clientWidth || window.innerWidth - 64;
      const w = Math.max(280, parentW - (navMode === 'horizontal' ? 48 : 32));
      setAvailWidth(w);
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [navMode]);

  // Load PDF document from IndexedDB Blob or legacy Data URL
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;

    const loadPdf = async () => {
      setLoading(true);
      setErrorMsg(null);
      setPdfDoc(null);
      try {
        let bytes: Uint8Array;
        if (blobId) {
          const stored = await getFileBlob(blobId);
          if (!stored?.blob) {
            throw new Error('Stored PDF binary could not be found in IndexedDB.');
          }
          bytes = new Uint8Array(await stored.blob.arrayBuffer());
        } else {
          bytes = dataUrlToUint8Array(contentOrData);
        }
        const task = getDocument({ data: bytes });
        const doc = await task.promise;
        if (cancelled) {
          await doc.cleanup();
          await task.destroy();
          return;
        }
        loadedDoc = doc;
        loadingTaskRef.current = task;
        setPdfDoc(doc);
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

    void loadPdf();

    return () => {
      cancelled = true;
      if (loadedDoc) {
        loadedDoc.cleanup().catch(() => {});
      }
      if (loadingTaskRef.current) {
        loadingTaskRef.current.destroy().catch(() => {});
        loadingTaskRef.current = null;
      }
    };
  }, [bookId, contentOrData, blobId]);

  const registerPageEl = useCallback((pageNumber: number, el: HTMLDivElement | null) => {
    if (el) {
      pageElMapRef.current.set(pageNumber, el);
    } else {
      pageElMapRef.current.delete(pageNumber);
    }
  }, []);

  const getVerticalScrollParent = useCallback((): HTMLElement | null => {
    let node: HTMLElement | null = containerRef.current?.parentElement || null;
    while (node) {
      const style = window.getComputedStyle(node);
      if (style.overflowY === 'auto' || style.overflowY === 'scroll') {
        return node;
      }
      node = node.parentElement;
    }
    return null;
  }, []);

  const scrollToPageTile = useCallback(
    (targetPage: number, smooth = true) => {
      if (navMode === 'floating') return;
      const el = pageElMapRef.current.get(targetPage);
      if (!el) return;
      programmaticScrollRef.current = Date.now();
      if (navMode === 'horizontal') {
        const strip = horizontalStripRef.current;
        if (strip) {
          const targetLeft = Math.max(
            0,
            el.offsetLeft - Math.max(0, (strip.clientWidth - el.offsetWidth) / 2)
          );
          strip.scrollTo({
            left: targetLeft,
            behavior: smooth ? 'smooth' : 'auto',
          });
          return;
        }
      } else {
        const scroller = getVerticalScrollParent();
        if (scroller) {
          const sRect = scroller.getBoundingClientRect();
          const eRect = el.getBoundingClientRect();
          const targetTop = Math.max(0, scroller.scrollTop + (eRect.top - sRect.top) - 16);
          scroller.scrollTo({
            top: targetTop,
            behavior: smooth ? 'smooth' : 'auto',
          });
          return;
        }
      }
      el.scrollIntoView({
        behavior: smooth ? 'smooth' : 'auto',
        block: navMode === 'vertical' ? 'start' : 'nearest',
        inline: navMode === 'horizontal' ? 'center' : 'nearest',
      });
    },
    [navMode, getVerticalScrollParent]
  );

  // Sync external currentPage jumps (TOC / bookmarks / mode switch) into scroll position
  const lastExternalPageRef = useRef<number>(currentPage);
  useEffect(() => {
    if (loading || !pdfDoc || navMode === 'floating') return;
    if (lastExternalPageRef.current !== currentPage) {
      lastExternalPageRef.current = currentPage;
      scrollToPageTile(currentPage, true);
    }
  }, [currentPage, loading, pdfDoc, navMode, scrollToPageTile]);

  // Initial align when switching into horizontal or vertical mode
  useEffect(() => {
    if (loading || !pdfDoc || navMode === 'floating') return;
    const t = window.setTimeout(() => {
      const target = Math.min(Math.max(1, currentPageRef.current || 1), numPages);
      lastExternalPageRef.current = target;
      scrollToPageTile(target, false);
    }, 80);
    return () => window.clearTimeout(t);
  }, [navMode, loading, pdfDoc, numPages, scrollToPageTile]);

  // Track active page while scrolling horizontally
  const handleHorizontalScroll = () => {
    if (Date.now() - programmaticScrollRef.current < 450) return;
    const strip = horizontalStripRef.current;
    if (!strip) return;
    const stripRect = strip.getBoundingClientRect();
    const centerX = stripRect.left + stripRect.width / 2;
    let bestPage = currentPageRef.current;
    let bestDist = Infinity;
    pageElMapRef.current.forEach((el, pNum) => {
      const r = el.getBoundingClientRect();
      const d = Math.abs(r.left + r.width / 2 - centerX);
      if (d < bestDist) {
        bestDist = d;
        bestPage = pNum;
      }
    });
    if (bestPage !== currentPageRef.current) {
      lastExternalPageRef.current = bestPage;
      onPageChangeRef.current(bestPage, numPages);
    }
  };

  // Allow mouse wheel / trackpad vertical scroll to glide horizontally in Side Scroll mode
  const handleHorizontalWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const strip = horizontalStripRef.current;
    if (!strip || numPages <= 1) return;
    if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && Math.abs(e.deltaY) > 0) {
      const canScrollLeft = strip.scrollLeft > 0;
      const canScrollRight = strip.scrollLeft + strip.clientWidth < strip.scrollWidth - 2;
      if ((e.deltaY < 0 && canScrollLeft) || (e.deltaY > 0 && canScrollRight)) {
        strip.scrollLeft += e.deltaY;
      }
    }
  };

  // Track active page while scrolling vertically via scroll listener on scrollable ancestor
  useEffect(() => {
    if (navMode !== 'vertical' || loading || !pdfDoc) return;
    const scroller = getVerticalScrollParent();
    if (!scroller) return;

    const handleVerticalScroll = () => {
      if (Date.now() - programmaticScrollRef.current < 450) return;
      const sRect = scroller.getBoundingClientRect();
      const targetLineY = sRect.top + sRect.height * 0.35;
      let bestPage = currentPageRef.current;
      let bestDist = Infinity;
      pageElMapRef.current.forEach((el, pNum) => {
        const r = el.getBoundingClientRect();
        const anchorY = r.top + Math.min(r.height * 0.35, 220);
        const d = Math.abs(anchorY - targetLineY);
        if (d < bestDist) {
          bestDist = d;
          bestPage = pNum;
        }
      });
      if (bestPage !== currentPageRef.current) {
        lastExternalPageRef.current = bestPage;
        onPageChangeRef.current(bestPage, numPages);
      }
    };

    scroller.addEventListener('scroll', handleVerticalScroll, { passive: true });
    return () => scroller.removeEventListener('scroll', handleVerticalScroll);
  }, [navMode, loading, pdfDoc, numPages, getVerticalScrollParent]);

  const goToPage = (target: number) => {
    const clamped = Math.min(Math.max(1, target), numPages);
    lastExternalPageRef.current = clamped;
    onPageChangeRef.current(clamped, numPages);
    if (navMode !== 'floating') {
      scrollToPageTile(clamped, true);
    }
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

  const isDarkBg = readerTheme === 'dark';
  const navBarContrastClass = isDarkBg ? 'floating-nav-bar-light' : 'floating-nav-bar-dark';
  const safeCurrent = Math.min(Math.max(1, currentPage || 1), numPages);
  const pageNumbers = Array.from({ length: numPages }, (_, idx) => idx + 1);

  return (
    <div ref={containerRef} className="w-full min-w-0 flex flex-col items-center gap-4 relative">
      {/* Adaptive High-Contrast Floating Top Bar (White on Dark bg, Black on Light/Sepia bg) */}
      {navMode === 'floating' && (
        <div
          className={`sticky top-2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full backdrop-blur-md border text-xs shadow-2xl select-none ${navBarContrastClass}`}
        >
          <button
            type="button"
            onClick={() => goToPage(safeCurrent - 1)}
            disabled={safeCurrent <= 1 || loading}
            className="flex items-center gap-0.5 px-2.5 py-1 rounded-full disabled:opacity-35 font-semibold transition"
            title="Back Page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>

          <form
            onSubmit={(e) => {
              e.preventDefault();
              const parsed = parseInt(pageInput, 10);
              if (!Number.isNaN(parsed)) goToPage(parsed);
            }}
            className="flex items-center gap-1.5 px-2 border-x nav-bar-divider"
          >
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
              className="w-11 border rounded-md px-1 py-0.5 text-center font-mono text-xs focus:outline-none focus:border-brand-400"
            />
            <span className="nav-bar-muted font-mono text-[11px]">/ {numPages}</span>
          </form>

          <button
            type="button"
            onClick={() => goToPage(safeCurrent + 1)}
            disabled={safeCurrent >= numPages || loading}
            className="flex items-center gap-0.5 px-2.5 py-1 rounded-full disabled:opacity-35 font-semibold transition"
            title="Forward Page"
          >
            <span>Forward</span>
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Adaptive High-Contrast Side Scrolling Indicator */}
      {navMode === 'horizontal' && !loading && numPages > 1 && (
        <div
          className={`flex items-center gap-2 px-3 py-1 rounded-full border text-[11px] font-semibold shadow-md select-none ${navBarContrastClass}`}
        >
          <button
            type="button"
            onClick={() => goToPage(safeCurrent - 1)}
            disabled={safeCurrent <= 1}
            className="p-0.5 rounded disabled:opacity-30 transition"
            title="Scroll left to previous page"
          >
            <ChevronLeft className="w-3.5 h-3.5" />
          </button>
          <span className="font-mono">
            Side Scroll · Page {safeCurrent} / {numPages}
          </span>
          <button
            type="button"
            onClick={() => goToPage(safeCurrent + 1)}
            disabled={safeCurrent >= numPages}
            className="p-0.5 rounded disabled:opacity-30 transition"
            title="Scroll right to next page"
          >
            <ChevronRight className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Rendered PDF Content */}
      {loading || !pdfDoc ? (
        <div className="py-20 flex flex-col items-center gap-2 text-xs text-oled-muted">
          <RefreshCw className="w-5 h-5 animate-spin text-brand-400" />
          <span>Loading PDF pages &amp; text layer...</span>
        </div>
      ) : navMode === 'floating' ? (
        <PdfPageTile
          key={`pdf-single-${safeCurrent}`}
          pdfDoc={pdfDoc}
          pageNumber={safeCurrent}
          availWidth={availWidth}
          fontSize={fontSize}
          canvasFilter={canvasFilter}
          isDarkBg={isDarkBg}
          eager
          onSelectionCapture={onSelectionCapture}
        />
      ) : navMode === 'horizontal' ? (
        <div
          ref={horizontalStripRef}
          onScroll={handleHorizontalScroll}
          onWheel={handleHorizontalWheel}
          style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-x pan-y' }}
          className="w-full min-w-0 flex flex-row items-start gap-6 overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain pb-6 px-4 scroll-smooth"
        >
          {pageNumbers.map((pNum) => (
            <PdfPageTile
              key={`pdf-h-${pNum}`}
              pdfDoc={pdfDoc}
              pageNumber={pNum}
              availWidth={Math.min(availWidth, 720)}
              fontSize={fontSize}
              canvasFilter={canvasFilter}
              isDarkBg={isDarkBg}
              eager={Math.abs(pNum - safeCurrent) <= 1}
              onSelectionCapture={onSelectionCapture}
              onRegisterEl={registerPageEl}
            />
          ))}
        </div>
      ) : (
        <div className="w-full flex flex-col items-center gap-6 pb-8">
          {pageNumbers.map((pNum) => (
            <PdfPageTile
              key={`pdf-v-${pNum}`}
              pdfDoc={pdfDoc}
              pageNumber={pNum}
              availWidth={availWidth}
              fontSize={fontSize}
              canvasFilter={canvasFilter}
              isDarkBg={isDarkBg}
              eager={Math.abs(pNum - safeCurrent) <= 1}
              onSelectionCapture={onSelectionCapture}
              onRegisterEl={registerPageEl}
            />
          ))}
        </div>
      )}
    </div>
  );
};
