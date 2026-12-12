import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  TextLayer,
  getDocument,
  setLayerDimensions,
  type PDFDocumentLoadingTask,
  type PDFDocumentProxy,
  type PDFPageProxy,
  type RenderTask,
} from 'pdfjs-dist';
import { ChevronLeft, ChevronRight, RefreshCw, AlertCircle } from 'lucide-react';
import { dataUrlToUint8Array } from '../utils/epubParser';
import { getFileBlob } from '../db/mediaAndTemplatesDb';
import {
  cleanupPdfPageProxy,
  openPdfDocumentFromBlob,
  releasePdfCanvas,
} from '../utils/pdfStreamLoader';
import type { BookNavMode } from '../types';

export interface PdfTocEntry {
  id: string;
  label: string;
  pageNumber: number;
  depth: number;
}

export type ReaderTheme = 'light' | 'sepia' | 'dark';

const MAX_OUTLINE_ENTRIES = 400;
// Cap DPR to 1.5x so high-DPI Android WebView tablets never allocate huge 4K textures per page
const MAX_PDF_DPR = 1.5;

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
  isActivePage: boolean;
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
  isActivePage,
  onSelectionCapture,
  onRegisterEl,
}) => {
  const tileRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textLayerRef = useRef<HTMLDivElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const textLayerInstanceRef = useRef<TextLayer | null>(null);
  const pageProxyRef = useRef<PDFPageProxy | null>(null);

  const [renderedSize, setRenderedSize] = useState<{ w: number; h: number }>({
    w: Math.max(300, Math.min(720, availWidth)),
    h: Math.round(Math.max(300, Math.min(720, availWidth)) * 1.32),
  });

  useEffect(() => {
    const el = tileRef.current;
    onRegisterEl?.(pageNumber, el);
    return () => {
      onRegisterEl?.(pageNumber, null);
    };
  }, [pageNumber, onRegisterEl]);

  useEffect(() => {
    let cancelled = false;

    const cleanupCurrentResources = (releaseCanvasMemory: boolean) => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
      if (textLayerInstanceRef.current) {
        try {
          textLayerInstanceRef.current.cancel();
        } catch {
          // ignore
        }
        textLayerInstanceRef.current = null;
      }
      if (pageProxyRef.current) {
        cleanupPdfPageProxy(pageProxyRef.current);
        pageProxyRef.current = null;
      }
      if (releaseCanvasMemory) {
        if (textLayerRef.current) {
          textLayerRef.current.innerHTML = '';
        }
        releasePdfCanvas(canvasRef.current);
      }
    };

    const renderPage = async () => {
      const canvas = canvasRef.current;
      const textDiv = textLayerRef.current;
      if (!canvas || !textDiv) return;

      cleanupCurrentResources(false);

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) {
          cleanupPdfPageProxy(page);
          return;
        }
        pageProxyRef.current = page;

        const baseViewport = page.getViewport({ scale: 1 });
        const fitScale = Math.min(1.65, Math.max(300, availWidth) / Math.max(1, baseViewport.width));
        const zoomMultiplier = fontSize / 16;
        const scale = Math.max(0.65, Math.min(2.2, fitScale * zoomMultiplier));

        const viewport = page.getViewport({ scale });
        const dpr = Math.min(window.devicePixelRatio || 1, MAX_PDF_DPR);

        const cssW = Math.floor(viewport.width);
        const cssH = Math.floor(viewport.height);
        setRenderedSize({ w: cssW, h: cssH });

        canvas.width = Math.max(1, Math.floor(viewport.width * dpr));
        canvas.height = Math.max(1, Math.floor(viewport.height * dpr));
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
        renderTaskRef.current = null;
        if (cancelled) return;

        textDiv.innerHTML = '';
        textDiv.style.width = `${cssW}px`;
        textDiv.style.height = `${cssH}px`;
        textDiv.style.setProperty('--total-scale-factor', String(viewport.scale));
        setLayerDimensions(textDiv, viewport);

        // Only mount text selection layer on the active page (and lightweight neighbors)
        if (isActivePage) {
          const textContent = await page.getTextContent();
          if (cancelled) return;

          const textLayer = new TextLayer({
            textContentSource: textContent,
            container: textDiv,
            viewport,
          });
          textLayerInstanceRef.current = textLayer;
          await textLayer.render();
          textLayerInstanceRef.current = null;
        }

        // Release internal PDF.js operator/font caches for this page once bitmap + text layer are painted
        cleanupPdfPageProxy(page);
        if (pageProxyRef.current === page) {
          pageProxyRef.current = null;
        }
      } catch (err) {
        if ((err as { name?: string })?.name !== 'RenderingCancelledException') {
          console.warn(`PDF page ${pageNumber} render warning:`, err);
        }
      }
    };

    void renderPage();

    return () => {
      cancelled = true;
      cleanupCurrentResources(true);
    };
  }, [pdfDoc, pageNumber, availWidth, fontSize, isActivePage]);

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
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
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

  const onOutlineLoadedRef = useRef(onOutlineLoaded);
  useEffect(() => {
    onOutlineLoadedRef.current = onOutlineLoaded;
  }, [onOutlineLoaded]);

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

  // Stream PDF metadata from IndexedDB Blob via range requests (zero full-file ArrayBuffer load)
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    let activeTask: PDFDocumentLoadingTask | null = null;

    const loadPdf = async () => {
      setLoading(true);
      setErrorMsg(null);
      setPdfDoc(null);
      try {
        let task: PDFDocumentLoadingTask;
        if (blobId) {
          const stored = await getFileBlob(blobId);
          if (!stored?.blob) {
            throw new Error('Stored PDF binary could not be found in IndexedDB.');
          }
          task = await openPdfDocumentFromBlob(stored.blob);
        } else if (contentOrData) {
          const bytes = dataUrlToUint8Array(contentOrData);
          task = getDocument({ data: bytes });
        } else {
          throw new Error('PDF file data is missing for this book.');
        }

        if (cancelled) {
          await task.destroy().catch(() => {});
          return;
        }
        activeTask = task;
        loadingTaskRef.current = task;

        const doc = await task.promise;
        if (cancelled) {
          await doc.cleanup().catch(() => {});
          await task.destroy().catch(() => {});
          return;
        }
        loadedDoc = doc;
        setPdfDoc(doc);
        setNumPages(doc.numPages);
        const clampedInitial = Math.min(Math.max(1, currentPageRef.current || 1), doc.numPages);
        onPageChangeRef.current(clampedInitial, doc.numPages);
        // Unblock active page rendering immediately once metadata (`numPages`) resolves
        setLoading(false);

        // Load PDF outline/bookmarks lazily in the background (capped so 1,000+ page TOCs stay fast)
        void (async () => {
          try {
            const rawOutline = await doc.getOutline().catch(() => null);
            if (cancelled) return;
            const tocEntries: PdfTocEntry[] = [];
            let counter = 0;

            const walkOutline = async (
              items: NonNullable<typeof rawOutline>,
              depth: number
            ) => {
              for (const item of items) {
                if (cancelled || tocEntries.length >= MAX_OUTLINE_ENTRIES) return;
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
                if (
                  item.items &&
                  item.items.length > 0 &&
                  tocEntries.length < MAX_OUTLINE_ENTRIES
                ) {
                  await walkOutline(item.items, depth + 1);
                }
              }
            };

            if (rawOutline && rawOutline.length > 0) {
              await walkOutline(rawOutline, 0);
            }
            if (!cancelled) {
              onOutlineLoadedRef.current(tocEntries);
            }
          } catch {
            if (!cancelled) onOutlineLoadedRef.current([]);
          }
        })();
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
      if (activeTask) {
        activeTask.destroy().catch(() => {});
      }
      if (loadingTaskRef.current === activeTask) {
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
    (targetPage: number, smooth = false) => {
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

  const safeCurrent = Math.min(Math.max(1, currentPage || 1), numPages);

  // Strict ±1 page buffer (at most 3 pages ever mounted in DOM, even for 1,860-page PDFs)
  const bufferedPages = useMemo(() => {
    const start = Math.max(1, safeCurrent - 1);
    const end = Math.min(numPages, safeCurrent + 1);
    const pages: number[] = [];
    for (let p = start; p <= end; p++) {
      pages.push(p);
    }
    return pages;
  }, [safeCurrent, numPages]);

  // Re-center the active page inside the ±1 strip whenever currentPage shifts
  useEffect(() => {
    if (loading || !pdfDoc || navMode === 'floating') return;
    const raf = window.requestAnimationFrame(() => {
      scrollToPageTile(safeCurrent, false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [safeCurrent, loading, pdfDoc, navMode, scrollToPageTile]);

  // Track horizontal swipe between the ±1 buffered neighbor tiles
  const scrollSettleTimerRef = useRef<number | null>(null);
  useEffect(() => {
    return () => {
      if (scrollSettleTimerRef.current !== null) {
        window.clearTimeout(scrollSettleTimerRef.current);
      }
    };
  }, []);

  const handleHorizontalScroll = () => {
    if (Date.now() - programmaticScrollRef.current < 350) return;
    if (scrollSettleTimerRef.current !== null) {
      window.clearTimeout(scrollSettleTimerRef.current);
    }
    scrollSettleTimerRef.current = window.setTimeout(() => {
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
        onPageChangeRef.current(bestPage, numPages);
      }
    }, 120);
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

  // Track active page while scrolling vertically across the ±1 buffer
  useEffect(() => {
    if (navMode !== 'vertical' || loading || !pdfDoc) return;
    const scroller = getVerticalScrollParent();
    if (!scroller) return;

    let timer: number | null = null;
    const handleVerticalScroll = () => {
      if (Date.now() - programmaticScrollRef.current < 350) return;
      if (timer !== null) window.clearTimeout(timer);
      timer = window.setTimeout(() => {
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
          onPageChangeRef.current(bestPage, numPages);
        }
      }, 160);
    };

    scroller.addEventListener('scroll', handleVerticalScroll, { passive: true });
    return () => {
      scroller.removeEventListener('scroll', handleVerticalScroll);
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [navMode, loading, pdfDoc, numPages, getVerticalScrollParent]);

  const goToPage = (target: number) => {
    const clamped = Math.min(Math.max(1, target), numPages);
    programmaticScrollRef.current = Date.now();
    onPageChangeRef.current(clamped, numPages);
  };

  if (errorMsg) {
    return (
      <div className="w-full h-full flex flex-col gap-3">
        <div className="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30 text-xs text-amber-300 flex items-center gap-2">
          <AlertCircle className="w-4 h-4 flex-shrink-0" />
          <span>Could not open PDF ({errorMsg})</span>
        </div>
        {contentOrData && (
          <iframe
            src={contentOrData}
            className="w-full flex-1 min-h-[70vh] rounded-xl border border-oled-border bg-white"
            title={title}
          />
        )}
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

  const renderPageJumpPill = (labelPrefix?: string) => (
    <div
      className={`sticky top-2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full backdrop-blur-md border text-xs shadow-2xl select-none ${navBarContrastClass}`}
    >
      <button
        type="button"
        onClick={() => goToPage(safeCurrent - 1)}
        disabled={safeCurrent <= 1 || loading}
        className="flex items-center gap-0.5 px-2 py-1 rounded-full disabled:opacity-35 font-semibold transition"
        title="Previous Page"
      >
        <ChevronLeft className="w-3.5 h-3.5" />
        <span className="hidden sm:inline">Prev</span>
      </button>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          const parsed = parseInt(pageInput, 10);
          if (!Number.isNaN(parsed)) goToPage(parsed);
        }}
        className="flex items-center gap-1.5 px-2 border-x nav-bar-divider"
      >
        {labelPrefix && (
          <span className="nav-bar-muted font-mono text-[10px] hidden sm:inline">
            {labelPrefix}
          </span>
        )}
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
          className="w-12 border rounded-md px-1 py-0.5 text-center font-mono text-xs focus:outline-none focus:border-brand-400"
        />
        <span className="nav-bar-muted font-mono text-[11px]">/ {numPages}</span>
      </form>

      <button
        type="button"
        onClick={() => goToPage(safeCurrent + 1)}
        disabled={safeCurrent >= numPages || loading}
        className="flex items-center gap-0.5 px-2 py-1 rounded-full disabled:opacity-35 font-semibold transition"
        title="Next Page"
      >
        <span className="hidden sm:inline">Next</span>
        <ChevronRight className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  return (
    <div ref={containerRef} className="w-full min-w-0 flex flex-col items-center gap-4 relative">
      {navMode === 'floating' && renderPageJumpPill()}
      {navMode === 'horizontal' && !loading && numPages > 1 && renderPageJumpPill('Side Scroll ·')}
      {navMode === 'vertical' && !loading && numPages > 1 && renderPageJumpPill('Stream ·')}

      {/* Rendered PDF Content (strictly active page ±1 buffer max) */}
      {loading || !pdfDoc ? (
        <div className="py-20 flex flex-col items-center gap-2 text-xs text-oled-muted">
          <RefreshCw className="w-5 h-5 animate-spin text-brand-400" />
          <span>Opening PDF stream...</span>
        </div>
      ) : navMode === 'floating' ? (
        <PdfPageTile
          key={`pdf-single-${bookId}-${safeCurrent}`}
          pdfDoc={pdfDoc}
          pageNumber={safeCurrent}
          availWidth={availWidth}
          fontSize={fontSize}
          canvasFilter={canvasFilter}
          isDarkBg={isDarkBg}
          isActivePage
          onSelectionCapture={onSelectionCapture}
        />
      ) : navMode === 'horizontal' ? (
        <div
          ref={horizontalStripRef}
          onScroll={handleHorizontalScroll}
          onWheel={handleHorizontalWheel}
          style={{ WebkitOverflowScrolling: 'touch', touchAction: 'pan-x pan-y' }}
          className="w-full min-w-0 flex flex-row items-start gap-6 overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain pb-6 px-4"
        >
          {bufferedPages.map((pNum) => (
            <PdfPageTile
              key={`pdf-h-${bookId}-${pNum}`}
              pdfDoc={pdfDoc}
              pageNumber={pNum}
              availWidth={Math.min(availWidth, 720)}
              fontSize={fontSize}
              canvasFilter={canvasFilter}
              isDarkBg={isDarkBg}
              isActivePage={pNum === safeCurrent}
              onSelectionCapture={onSelectionCapture}
              onRegisterEl={registerPageEl}
            />
          ))}
        </div>
      ) : (
        <div className="w-full flex flex-col items-center gap-6 pb-8">
          {safeCurrent > 2 && (
            <button
              type="button"
              onClick={() => goToPage(safeCurrent - 1)}
              className={`px-3 py-1.5 rounded-full border text-xs font-semibold transition ${navBarContrastClass}`}
            >
              ↑ Load Previous Page ({safeCurrent - 1})
            </button>
          )}
          {bufferedPages.map((pNum) => (
            <PdfPageTile
              key={`pdf-v-${bookId}-${pNum}`}
              pdfDoc={pdfDoc}
              pageNumber={pNum}
              availWidth={availWidth}
              fontSize={fontSize}
              canvasFilter={canvasFilter}
              isDarkBg={isDarkBg}
              isActivePage={pNum === safeCurrent}
              onSelectionCapture={onSelectionCapture}
              onRegisterEl={registerPageEl}
            />
          ))}
          {safeCurrent < numPages - 1 && (
            <button
              type="button"
              onClick={() => goToPage(safeCurrent + 1)}
              className={`px-3 py-1.5 rounded-full border text-xs font-semibold transition ${navBarContrastClass}`}
            >
              ↓ Load Next Page ({safeCurrent + 1})
            </button>
          )}
        </div>
      )}
    </div>
  );
};
