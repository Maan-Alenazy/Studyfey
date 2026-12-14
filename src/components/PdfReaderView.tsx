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
import { ChevronLeft, ChevronRight, RefreshCw, AlertCircle, ZoomIn, ZoomOut } from 'lucide-react';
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

interface PageBaseDims {
  width: number;
  height: number;
}

const MAX_OUTLINE_ENTRIES = 400;
// Cap DPR to 1.5x so high-DPI Android WebView tablets stay sharp without allocating huge textures
const MAX_PDF_DPR = 1.5;
const INITIAL_WINDOW_PAGES = 30;
const WINDOW_EXTEND_STEP = 30;
const PAGE_COUNTER_THROTTLE_MS = 120;
const MIN_PDF_ZOOM = 0.5;
const MAX_PDF_ZOOM = 3.0;
const PDF_ZOOM_STEP = 0.2;

function clampPdfZoom(value: number): number {
  return Math.min(MAX_PDF_ZOOM, Math.max(MIN_PDF_ZOOM, Number(value.toFixed(3))));
}

// Default US Letter aspect ratio before Page 1 viewport metadata resolves
const FALLBACK_PAGE_DIMS: PageBaseDims = { width: 612, height: 792 };

/**
 * Computes exact rendered CSS width, fixed aspect-ratio height, and pdf.js scale
 * from a page's `getViewport({ scale: 1 })` base dimensions and available container width.
 */
function computeExactPageBox(
  baseDims: PageBaseDims,
  containerWidth: number,
  fontSize: number
): { width: number; height: number; scale: number } {
  const safeBaseW = Math.max(1, baseDims.width);
  const safeBaseH = Math.max(1, baseDims.height);
  const fitScale = Math.min(1.65, Math.max(280, containerWidth) / safeBaseW);
  const zoomMultiplier = fontSize / 16;
  const rawScale = Math.max(0.65, Math.min(2.2, fitScale * zoomMultiplier));
  const width = Math.max(1, Math.floor(safeBaseW * rawScale));
  const scale = width / safeBaseW;
  const height = Math.max(1, Math.round(width * (safeBaseH / safeBaseW)));
  return { width, height, scale };
}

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

interface PdfPageCanvasProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  renderWidth: number;
  renderHeight: number;
  renderScale: number;
  canvasFilter: string;
  onBaseDimsResolved: (pageNumber: number, dims: PageBaseDims) => void;
}

/**
 * Mounted ONLY while a page slot is within the IntersectionObserver pre-render margin.
 * Automatically cancels in-flight renders, calls `page.cleanup()`, clears textLayer DOM,
 * and zeroes canvas dimensions on unmount so off-screen pages consume zero WebView GPU RAM.
 */
const PdfPageCanvas: React.FC<PdfPageCanvasProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    renderWidth,
    renderHeight,
    renderScale,
    canvasFilter,
    onBaseDimsResolved,
  }) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const textLayerRef = useRef<HTMLDivElement | null>(null);
    const renderTaskRef = useRef<RenderTask | null>(null);
    const textLayerInstanceRef = useRef<TextLayer | null>(null);
    const pageProxyRef = useRef<PDFPageProxy | null>(null);

    useEffect(() => {
      let cancelled = false;

      const cleanupResources = (releaseMemory: boolean) => {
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
        if (releaseMemory) {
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

        cleanupResources(false);

        try {
          const page = await pdfDoc.getPage(pageNumber);
          if (cancelled) {
            cleanupPdfPageProxy(page);
            return;
          }
          pageProxyRef.current = page;

          const baseViewport = page.getViewport({ scale: 1 });
          onBaseDimsResolved(pageNumber, {
            width: baseViewport.width,
            height: baseViewport.height,
          });

          const viewport = page.getViewport({ scale: renderScale });
          const dpr = Math.min(window.devicePixelRatio || 1, MAX_PDF_DPR);

          const cssW = Math.max(1, Math.floor(viewport.width));
          const cssH = Math.max(1, Math.floor(viewport.height));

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

          // Release internal PDF.js operator/font caches once painted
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
        cleanupResources(true);
      };
    }, [pdfDoc, pageNumber, renderWidth, renderHeight, renderScale, onBaseDimsResolved]);

    return (
      <>
        <canvas
          ref={canvasRef}
          style={{
            filter: canvasFilter,
            width: `${renderWidth}px`,
            height: `${renderHeight}px`,
          }}
          className="block"
        />
        <div ref={textLayerRef} className="textLayer select-text" />
      </>
    );
  }
);

interface PdfPageSlotProps {
  pdfDoc: PDFDocumentProxy;
  pageNumber: number;
  slotWidth: number;
  slotHeight: number;
  zoom: number;
  renderScale: number;
  canvasFilter: string;
  isDarkBg: boolean;
  alwaysMounted?: boolean;
  onSelectionCapture: () => void;
  onBaseDimsResolved: (pageNumber: number, dims: PageBaseDims) => void;
  onRegisterSlot?: (
    pageNumber: number,
    el: HTMLDivElement | null,
    onVisibilityChange: (visible: boolean) => void
  ) => void;
}

/**
 * Fixed-aspect-ratio page container.
 * Always locks `height` and `minHeight` (multiplied by `zoom`) BEFORE canvas/textLayer renders
 * and wraps content inside a shared `transform: scale(zoom)` container so scrollbars stay exact
 * and pinch-to-zoom is 60fps smooth with zero scrollHeight jumps.
 */
const PdfPageSlot: React.FC<PdfPageSlotProps> = React.memo(
  ({
    pdfDoc,
    pageNumber,
    slotWidth,
    slotHeight,
    zoom,
    renderScale,
    canvasFilter,
    isDarkBg,
    alwaysMounted = false,
    onSelectionCapture,
    onBaseDimsResolved,
    onRegisterSlot,
  }) => {
    const slotRef = useRef<HTMLDivElement | null>(null);
    const [shouldRenderCanvas, setShouldRenderCanvas] = useState<boolean>(alwaysMounted);

    useEffect(() => {
      if (alwaysMounted) {
        setShouldRenderCanvas(true);
        return;
      }
      const el = slotRef.current;
      if (!el || !onRegisterSlot) return;

      const handleVisibility = (visible: boolean) => {
        setShouldRenderCanvas((prev) => (prev === visible ? prev : visible));
      };
      onRegisterSlot(pageNumber, el, handleVisibility);
      return () => {
        onRegisterSlot(pageNumber, null, handleVisibility);
      };
    }, [alwaysMounted, pageNumber, onRegisterSlot]);

    const scaledWidth = Math.max(1, Math.round(slotWidth * zoom));
    const scaledHeight = Math.max(1, Math.round(slotHeight * zoom));

    return (
      <div
        ref={slotRef}
        data-pdf-page={pageNumber}
        style={{ overflowAnchor: 'none' }}
        className="relative mx-auto flex flex-col items-center flex-shrink-0 snap-center"
      >
        <div
          className={`relative shadow-2xl rounded-lg overflow-hidden border ${
            isDarkBg ? 'border-white/15 bg-zinc-950' : 'border-black/15 bg-white'
          }`}
          style={{
            width: `${scaledWidth}px`,
            height: `${scaledHeight}px`,
            minHeight: `${scaledHeight}px`,
            overflowAnchor: 'none',
          }}
          onMouseUp={onSelectionCapture}
          onTouchEnd={onSelectionCapture}
        >
          <div
            style={{
              width: `${slotWidth}px`,
              height: `${slotHeight}px`,
              transform: `scale(${zoom})`,
              transformOrigin: 'top left',
              willChange: 'transform',
            }}
            className="relative"
          >
            {shouldRenderCanvas ? (
              <PdfPageCanvas
                pdfDoc={pdfDoc}
                pageNumber={pageNumber}
                renderWidth={slotWidth}
                renderHeight={slotHeight}
                renderScale={renderScale}
                canvasFilter={canvasFilter}
                onBaseDimsResolved={onBaseDimsResolved}
              />
            ) : (
              <div
                aria-hidden="true"
                className="w-full h-full flex items-center justify-center select-none pointer-events-none"
              >
                <span
                  className={`text-[11px] font-mono ${
                    isDarkBg ? 'text-zinc-700' : 'text-zinc-300'
                  }`}
                >
                  Page {pageNumber}
                </span>
              </div>
            )}
          </div>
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
  }
);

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
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const loadingTaskRef = useRef<PDFDocumentLoadingTask | null>(null);

  // Slot DOM registry & per-slot IntersectionObserver callbacks (avoids parent re-renders on scroll)
  const pageElMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const slotVisibilityListenersRef = useRef<Map<number, (visible: boolean) => void>>(new Map());
  const preRenderObserverRef = useRef<IntersectionObserver | null>(null);
  const activePageObserverRef = useRef<IntersectionObserver | null>(null);
  const visibleRatiosRef = useRef<Map<number, number>>(new Map());
  const pageCounterThrottleRef = useRef<number | null>(null);
  const lastCounterEmitRef = useRef<number>(0);

  // Suppress scroll-counter updates during programmatic jumps (TOC / bookmark / input)
  const programmaticScrollUntilRef = useRef<number>(0);
  // Tracks the last page reported BY scroll/observer so parent prop round-trip never jumps scrollTop
  const lastReportedPageRef = useRef<number>(currentPage || 1);
  const pendingScrollTargetRef = useRef<{ page: number; smooth: boolean } | null>(null);

  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState(1);
  const [loading, setLoading] = useState(true);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [pageInput, setPageInput] = useState(String(currentPage || 1));
  const [availWidth, setAvailWidth] = useState(640);
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  // Two-finger pinch-to-zoom pointer tracking (`Map<pointerId, {x, y}>` for touch)
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const isPinchingRef = useRef(false);
  const pinchStartRef = useRef<{ dist: number; zoom: number } | null>(null);

  // Continuous auto-extending slot count (extended seamlessly by bottom/right sentinel IntersectionObserver)
  const [renderedPageCount, setRenderedPageCount] = useState(INITIAL_WINDOW_PAGES);

  // Exact base (scale=1) viewport dimensions: default from Page 1 + per-page overrides for mixed orientations
  const [defaultPageDims, setDefaultPageDims] = useState<PageBaseDims>(FALLBACK_PAGE_DIMS);
  const defaultPageDimsRef = useRef<PageBaseDims>(FALLBACK_PAGE_DIMS);
  const [pageDimsOverrides, setPageDimsOverrides] = useState<Record<number, PageBaseDims>>({});

  const onPageChangeRef = useRef(onPageChange);
  useEffect(() => {
    onPageChangeRef.current = onPageChange;
  }, [onPageChange]);

  const onOutlineLoadedRef = useRef(onOutlineLoaded);
  useEffect(() => {
    onOutlineLoadedRef.current = onOutlineLoaded;
  }, [onOutlineLoaded]);

  const currentPageRef = useRef(currentPage || 1);
  useEffect(() => {
    currentPageRef.current = currentPage || 1;
    setPageInput(String(currentPage || 1));
  }, [currentPage]);

  const numPagesRef = useRef(numPages);
  useEffect(() => {
    numPagesRef.current = numPages;
  }, [numPages]);

  // Measure available width responsively (debounced gently via rAF to avoid jitter)
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;
    let rafId = 0;
    const measure = () => {
      if (rafId) window.cancelAnimationFrame(rafId);
      rafId = window.requestAnimationFrame(() => {
        const parentW = el.clientWidth || window.innerWidth - 64;
        const w = Math.max(280, Math.floor(parentW - (navMode === 'horizontal' ? 48 : 32)));
        setAvailWidth((prev) => (Math.abs(prev - w) >= 2 ? w : prev));
      });
    };
    measure();
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => {
      ro.disconnect();
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [navMode]);

  const handleBaseDimsResolved = useCallback((pageNumber: number, dims: PageBaseDims) => {
    const base = defaultPageDimsRef.current;
    const baseRatio = base.height / Math.max(1, base.width);
    const pageRatio = dims.height / Math.max(1, dims.width);
    // Only store an override if this page genuinely differs in aspect ratio or width (e.g., landscape diagram)
    if (
      Math.abs(pageRatio - baseRatio) > 0.01 ||
      Math.abs(dims.width - base.width) > 4
    ) {
      setPageDimsOverrides((prev) => {
        const existing = prev[pageNumber];
        if (
          existing &&
          Math.abs(existing.width - dims.width) < 1 &&
          Math.abs(existing.height - dims.height) < 1
        ) {
          return prev;
        }
        return { ...prev, [pageNumber]: dims };
      });
    }
  }, []);

  // Stream PDF metadata from IndexedDB Blob via range requests (zero full-file ArrayBuffer load)
  useEffect(() => {
    let cancelled = false;
    let loadedDoc: PDFDocumentProxy | null = null;
    let activeTask: PDFDocumentLoadingTask | null = null;

    const loadPdf = async () => {
      setLoading(true);
      setErrorMsg(null);
      setPdfDoc(null);
      setPageDimsOverrides({});
      pageElMapRef.current.clear();
      slotVisibilityListenersRef.current.clear();
      visibleRatiosRef.current.clear();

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

        // Pre-calculate exact aspect ratio from Page 1 BEFORE rendering any page slots
        let initialDims = FALLBACK_PAGE_DIMS;
        try {
          const firstPage = await doc.getPage(1);
          try {
            const vp = firstPage.getViewport({ scale: 1 });
            if (vp.width > 0 && vp.height > 0) {
              initialDims = { width: vp.width, height: vp.height };
            }
          } finally {
            cleanupPdfPageProxy(firstPage);
          }
        } catch {
          // fallback to US Letter ratio
        }
        if (cancelled) return;

        defaultPageDimsRef.current = initialDims;
        setDefaultPageDims(initialDims);
        setPdfDoc(doc);
        setNumPages(doc.numPages);

        const clampedInitial = Math.min(Math.max(1, currentPageRef.current || 1), doc.numPages);
        const initialCount = Math.min(
          doc.numPages,
          Math.max(INITIAL_WINDOW_PAGES, clampedInitial + 15)
        );
        setRenderedPageCount(initialCount);
        lastReportedPageRef.current = clampedInitial;
        onPageChangeRef.current(clampedInitial, doc.numPages);

        if (clampedInitial > 1) {
          pendingScrollTargetRef.current = { page: clampedInitial, smooth: false };
        }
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

  // Prevent browser scroll/rubber-band while two fingers are actively pinching on the PDF viewer
  useEffect(() => {
    const el = containerRef.current;
    if (!el) return;

    const handleNativeTouchMove = (ev: TouchEvent) => {
      if (ev.touches.length >= 2 || isPinchingRef.current) {
        ev.preventDefault();
      }
    };

    const handleWindowPointerEnd = (ev: PointerEvent) => {
      if (ev.pointerType !== 'touch') return;
      if (!touchPointersRef.current.has(ev.pointerId)) return;
      touchPointersRef.current.delete(ev.pointerId);
      if (touchPointersRef.current.size < 2) {
        pinchStartRef.current = null;
        if (touchPointersRef.current.size === 0) {
          isPinchingRef.current = false;
        }
      }
    };

    el.addEventListener('touchmove', handleNativeTouchMove, { passive: false });
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
    return () => {
      el.removeEventListener('touchmove', handleNativeTouchMove);
      window.removeEventListener('pointerup', handleWindowPointerEnd);
      window.removeEventListener('pointercancel', handleWindowPointerEnd);
    };
  }, []);

  const handlePinchPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (touchPointersRef.current.size >= 2) {
      isPinchingRef.current = true;
      const pts = Array.from(touchPointersRef.current.values());
      pinchStartRef.current = {
        dist: Math.max(12, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
        zoom: zoomRef.current,
      };
    }
  };

  const handlePinchPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch' || !touchPointersRef.current.has(e.pointerId)) return;
    touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (!isPinchingRef.current || touchPointersRef.current.size < 2 || !pinchStartRef.current) {
      return;
    }
    e.preventDefault();
    const pts = Array.from(touchPointersRef.current.values());
    const dist = Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y);
    const nextZoom = clampPdfZoom(pinchStartRef.current.zoom * (dist / pinchStartRef.current.dist));
    if (Math.abs(nextZoom - zoomRef.current) >= 0.005) {
      zoomRef.current = nextZoom;
      setZoom(nextZoom);
    }
  };

  const handlePinchPointerEnd = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    touchPointersRef.current.delete(e.pointerId);
    if (touchPointersRef.current.size < 2) {
      pinchStartRef.current = null;
      if (touchPointersRef.current.size === 0) {
        isPinchingRef.current = false;
      }
    }
  };

  // Throttled emitter for active page counter (updates top toolbar without re-rendering page list)
  const schedulePageCounterUpdate = useCallback(() => {
    if (Date.now() < programmaticScrollUntilRef.current) return;

    const emitBestVisiblePage = () => {
      pageCounterThrottleRef.current = null;
      lastCounterEmitRef.current = Date.now();
      if (Date.now() < programmaticScrollUntilRef.current) return;

      let bestPage = -1;
      let bestRatio = 0;
      visibleRatiosRef.current.forEach((ratio, pNum) => {
        if (ratio > bestRatio || (ratio === bestRatio && bestPage !== -1 && pNum < bestPage)) {
          bestRatio = ratio;
          bestPage = pNum;
        }
      });

      if (bestPage >= 1 && bestPage !== currentPageRef.current) {
        lastReportedPageRef.current = bestPage;
        currentPageRef.current = bestPage;
        setPageInput(String(bestPage));
        onPageChangeRef.current(bestPage, numPagesRef.current);
      }
    };

    const elapsed = Date.now() - lastCounterEmitRef.current;
    if (elapsed >= PAGE_COUNTER_THROTTLE_MS) {
      if (pageCounterThrottleRef.current !== null) {
        window.clearTimeout(pageCounterThrottleRef.current);
      }
      emitBestVisiblePage();
    } else if (pageCounterThrottleRef.current === null) {
      pageCounterThrottleRef.current = window.setTimeout(
        emitBestVisiblePage,
        PAGE_COUNTER_THROTTLE_MS - elapsed
      );
    }
  }, []);

  // Setup shared IntersectionObservers for:
  // 1) Pre-rendering canvases ~2 screens ahead/behind (`rootMargin: '600px 0px'`) & unloading off-screen canvases
  // 2) Updating the top toolbar page counter without any `onScroll` pixel listener
  useEffect(() => {
    if (loading || !pdfDoc || navMode === 'floating') return;

    const scrollRoot =
      navMode === 'horizontal' ? horizontalStripRef.current : getVerticalScrollParent();
    visibleRatiosRef.current.clear();

    const preRenderMargin = navMode === 'horizontal' ? '0px 600px' : '600px 0px';
    const preRenderObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pNum = Number((entry.target as HTMLElement).dataset.pdfPage);
          if (!Number.isFinite(pNum) || pNum < 1) continue;
          const listener = slotVisibilityListenersRef.current.get(pNum);
          if (listener) {
            listener(entry.isIntersecting);
          }
        }
      },
      {
        root: scrollRoot,
        rootMargin: preRenderMargin,
        threshold: 0,
      }
    );

    const activeMargin =
      navMode === 'horizontal' ? '0px -20% 0px -20%' : '-20% 0px -20% 0px';
    const activePageObserver = new IntersectionObserver(
      (entries) => {
        let changed = false;
        for (const entry of entries) {
          const pNum = Number((entry.target as HTMLElement).dataset.pdfPage);
          if (!Number.isFinite(pNum) || pNum < 1) continue;
          if (entry.isIntersecting && entry.intersectionRatio > 0) {
            visibleRatiosRef.current.set(pNum, entry.intersectionRatio);
            changed = true;
          } else if (visibleRatiosRef.current.has(pNum)) {
            visibleRatiosRef.current.delete(pNum);
            changed = true;
          }
        }
        if (changed) {
          schedulePageCounterUpdate();
        }
      },
      {
        root: scrollRoot,
        rootMargin: activeMargin,
        threshold: [0, 0.15, 0.4, 0.75],
      }
    );

    preRenderObserverRef.current = preRenderObserver;
    activePageObserverRef.current = activePageObserver;

    // Observe all currently registered page slots
    pageElMapRef.current.forEach((el) => {
      preRenderObserver.observe(el);
      activePageObserver.observe(el);
    });

    return () => {
      preRenderObserver.disconnect();
      activePageObserver.disconnect();
      preRenderObserverRef.current = null;
      activePageObserverRef.current = null;
      if (pageCounterThrottleRef.current !== null) {
        window.clearTimeout(pageCounterThrottleRef.current);
        pageCounterThrottleRef.current = null;
      }
    };
  }, [loading, pdfDoc, navMode, getVerticalScrollParent, schedulePageCounterUpdate]);

  // Auto-extend rendered slot window smoothly via IntersectionObserver on the bottom/right sentinel
  useEffect(() => {
    if (loading || !pdfDoc || navMode === 'floating') return;
    if (renderedPageCount >= numPages) return;
    const sentinelEl = sentinelRef.current;
    if (!sentinelEl) return;

    const scrollRoot =
      navMode === 'horizontal' ? horizontalStripRef.current : getVerticalScrollParent();
    const sentinelMargin = navMode === 'horizontal' ? '0px 1200px' : '1200px 0px';

    const sentinelObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) {
            setRenderedPageCount((prev) =>
              prev >= numPages ? prev : Math.min(numPages, prev + WINDOW_EXTEND_STEP)
            );
            break;
          }
        }
      },
      {
        root: scrollRoot,
        rootMargin: sentinelMargin,
        threshold: 0,
      }
    );

    sentinelObserver.observe(sentinelEl);
    return () => sentinelObserver.disconnect();
  }, [loading, pdfDoc, navMode, renderedPageCount, numPages, getVerticalScrollParent]);

  const registerSlot = useCallback(
    (
      pageNumber: number,
      el: HTMLDivElement | null,
      onVisibilityChange: (visible: boolean) => void
    ) => {
      const prevEl = pageElMapRef.current.get(pageNumber);
      if (prevEl) {
        preRenderObserverRef.current?.unobserve(prevEl);
        activePageObserverRef.current?.unobserve(prevEl);
      }

      if (el) {
        pageElMapRef.current.set(pageNumber, el);
        slotVisibilityListenersRef.current.set(pageNumber, onVisibilityChange);
        preRenderObserverRef.current?.observe(el);
        activePageObserverRef.current?.observe(el);
      } else {
        pageElMapRef.current.delete(pageNumber);
        slotVisibilityListenersRef.current.delete(pageNumber);
        visibleRatiosRef.current.delete(pageNumber);
      }
    },
    []
  );

  const scrollToPageSlot = useCallback(
    (targetPage: number, smooth: boolean) => {
      if (navMode === 'floating') return;
      const el = pageElMapRef.current.get(targetPage);
      if (!el) return;
      programmaticScrollUntilRef.current = Date.now() + 450;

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

  // Flush any pending programmatic jump once the target slot is mounted in the continuous window
  useEffect(() => {
    const pending = pendingScrollTargetRef.current;
    if (!pending || loading || !pdfDoc || navMode === 'floating') return;
    if (pending.page > renderedPageCount) {
      setRenderedPageCount((prev) =>
        Math.max(prev, Math.min(numPages, pending.page + 15))
      );
      return;
    }
    pendingScrollTargetRef.current = null;
    const raf = window.requestAnimationFrame(() => {
      scrollToPageSlot(pending.page, pending.smooth);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [renderedPageCount, loading, pdfDoc, navMode, numPages, scrollToPageSlot]);

  // Sync ONLY genuine external currentPage jumps (TOC / bookmarks / toolbar jump) into scroll position
  useEffect(() => {
    if (loading || !pdfDoc || navMode === 'floating') return;
    const safeTarget = Math.min(Math.max(1, currentPage || 1), numPages);
    if (safeTarget === lastReportedPageRef.current) {
      return;
    }
    const delta = Math.abs(safeTarget - lastReportedPageRef.current);
    lastReportedPageRef.current = safeTarget;
    const smooth = delta <= 2;

    if (safeTarget > renderedPageCount) {
      pendingScrollTargetRef.current = { page: safeTarget, smooth: false };
      setRenderedPageCount((prev) =>
        Math.max(prev, Math.min(numPages, safeTarget + 15))
      );
    } else {
      scrollToPageSlot(safeTarget, smooth);
    }
  }, [currentPage, loading, pdfDoc, navMode, numPages, renderedPageCount, scrollToPageSlot]);

  // Align active page cleanly when switching between floating / horizontal / vertical modes
  useEffect(() => {
    if (loading || !pdfDoc || navMode === 'floating') return;
    const target = Math.min(Math.max(1, currentPageRef.current || 1), numPages);
    lastReportedPageRef.current = target;
    if (target > renderedPageCount) {
      pendingScrollTargetRef.current = { page: target, smooth: false };
      setRenderedPageCount((prev) => Math.max(prev, Math.min(numPages, target + 15)));
      return;
    }
    const raf = window.requestAnimationFrame(() => {
      scrollToPageSlot(target, false);
    });
    return () => window.cancelAnimationFrame(raf);
  }, [navMode, loading, pdfDoc, numPages, scrollToPageSlot]);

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

  const goToPage = (target: number) => {
    const clamped = Math.min(Math.max(1, target), numPages);
    const delta = Math.abs(clamped - currentPageRef.current);
    lastReportedPageRef.current = clamped;
    currentPageRef.current = clamped;
    setPageInput(String(clamped));
    onPageChangeRef.current(clamped, numPages);

    if (navMode !== 'floating') {
      const smooth = delta <= 2;
      if (clamped > renderedPageCount) {
        pendingScrollTargetRef.current = { page: clamped, smooth: false };
        setRenderedPageCount((prev) => Math.max(prev, Math.min(numPages, clamped + 15)));
      } else {
        scrollToPageSlot(clamped, smooth);
      }
    }
  };

  const safeCurrent = Math.min(Math.max(1, currentPage || 1), numPages);

  // Build stable list of fixed-height page slot numbers `1..renderedPageCount`
  const visibleWindowPages = useMemo(() => {
    const count = Math.min(numPages, Math.max(1, renderedPageCount));
    const arr: number[] = new Array(count);
    for (let i = 0; i < count; i++) {
      arr[i] = i + 1;
    }
    return arr;
  }, [numPages, renderedPageCount]);

  // Pre-calculated default slot geometry (vertical & horizontal)
  const effectiveSlotContainerWidth =
    navMode === 'horizontal' ? Math.min(availWidth, 720) : availWidth;
  const defaultBox = useMemo(
    () => computeExactPageBox(defaultPageDims, effectiveSlotContainerWidth, fontSize),
    [defaultPageDims, effectiveSlotContainerWidth, fontSize]
  );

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
      className={`sticky top-2 z-30 flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-full backdrop-blur-md border text-xs shadow-2xl select-none ${navBarContrastClass}`}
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

      {/* Synchronized Zoom Controls (-, Reset 100%, +) */}
      <div className="flex items-center gap-0.5 pl-2 border-l nav-bar-divider">
        <button
          type="button"
          disabled={zoom <= MIN_PDF_ZOOM + 0.001}
          onClick={() => setZoom((z) => clampPdfZoom(z - PDF_ZOOM_STEP))}
          className="p-1 rounded-full disabled:opacity-35 transition"
          title="Zoom out"
          aria-label="Zoom out"
        >
          <ZoomOut className="w-3.5 h-3.5" />
        </button>
        <button
          type="button"
          onClick={() => setZoom(1)}
          className="px-1.5 py-0.5 rounded-full font-mono text-[10px] font-semibold transition"
          title="Reset zoom to 100%"
          aria-label="Reset zoom to 100%"
        >
          {Math.round(zoom * 100)}%
        </button>
        <button
          type="button"
          disabled={zoom >= MAX_PDF_ZOOM - 0.001}
          onClick={() => setZoom((z) => clampPdfZoom(z + PDF_ZOOM_STEP))}
          className="p-1 rounded-full disabled:opacity-35 transition"
          title="Zoom in"
          aria-label="Zoom in"
        >
          <ZoomIn className="w-3.5 h-3.5" />
        </button>
      </div>
    </div>
  );

  const getBoxForPage = (pNum: number) => {
    const override = pageDimsOverrides[pNum];
    if (!override) return defaultBox;
    return computeExactPageBox(override, effectiveSlotContainerWidth, fontSize);
  };

  return (
    <div
      ref={containerRef}
      onPointerDownCapture={handlePinchPointerDown}
      onPointerMoveCapture={handlePinchPointerMove}
      onPointerUpCapture={handlePinchPointerEnd}
      onPointerCancelCapture={handlePinchPointerEnd}
      onWheel={(e) => {
        if (e.ctrlKey || e.metaKey) {
          e.preventDefault();
          setZoom((z) => clampPdfZoom(z + (e.deltaY < 0 ? 0.12 : -0.12)));
        }
      }}
      style={{ overflowAnchor: 'none', touchAction: 'pan-x pan-y' }}
      className="w-full min-w-0 flex flex-col items-center gap-4 relative"
    >
      {navMode === 'floating' && renderPageJumpPill()}
      {navMode === 'horizontal' && !loading && renderPageJumpPill('Side Scroll ·')}
      {navMode === 'vertical' && !loading && renderPageJumpPill('Page')}

      {loading || !pdfDoc ? (
        <div className="py-20 flex flex-col items-center gap-2 text-xs text-oled-muted">
          <RefreshCw className="w-5 h-5 animate-spin text-brand-400" />
          <span>Opening PDF stream...</span>
        </div>
      ) : navMode === 'floating' ? (
        (() => {
          const box = getBoxForPage(safeCurrent);
          return (
            <div className="w-full overflow-x-auto flex flex-col items-start pb-4">
              <PdfPageSlot
                key={`pdf-single-${bookId}-${safeCurrent}`}
                pdfDoc={pdfDoc}
                pageNumber={safeCurrent}
                slotWidth={box.width}
                slotHeight={box.height}
                zoom={zoom}
                renderScale={box.scale}
                canvasFilter={canvasFilter}
                isDarkBg={isDarkBg}
                alwaysMounted
                onSelectionCapture={onSelectionCapture}
                onBaseDimsResolved={handleBaseDimsResolved}
              />
            </div>
          );
        })()
      ) : navMode === 'horizontal' ? (
        <div
          ref={horizontalStripRef}
          onWheel={handleHorizontalWheel}
          style={{
            WebkitOverflowScrolling: 'touch',
            touchAction: 'pan-x pan-y',
            overflowAnchor: 'none',
          }}
          className="w-full min-w-0 flex flex-row items-start gap-6 overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain pb-6 px-4"
        >
          {visibleWindowPages.map((pNum) => {
            const box = getBoxForPage(pNum);
            return (
              <PdfPageSlot
                key={`pdf-h-${bookId}-${pNum}`}
                pdfDoc={pdfDoc}
                pageNumber={pNum}
                slotWidth={box.width}
                slotHeight={box.height}
                zoom={zoom}
                renderScale={box.scale}
                canvasFilter={canvasFilter}
                isDarkBg={isDarkBg}
                onSelectionCapture={onSelectionCapture}
                onBaseDimsResolved={handleBaseDimsResolved}
                onRegisterSlot={registerSlot}
              />
            );
          })}
          {renderedPageCount < numPages && (
            <div
              ref={sentinelRef}
              aria-hidden="true"
              className="flex-shrink-0 w-4 h-4 self-center"
            />
          )}
        </div>
      ) : (
        <div
          style={{ overflowAnchor: 'none' }}
          className="w-full overflow-x-auto flex flex-col items-start gap-6 pb-8"
        >
          {visibleWindowPages.map((pNum) => {
            const box = getBoxForPage(pNum);
            return (
              <PdfPageSlot
                key={`pdf-v-${bookId}-${pNum}`}
                pdfDoc={pdfDoc}
                pageNumber={pNum}
                slotWidth={box.width}
                slotHeight={box.height}
                zoom={zoom}
                renderScale={box.scale}
                canvasFilter={canvasFilter}
                isDarkBg={isDarkBg}
                onSelectionCapture={onSelectionCapture}
                onBaseDimsResolved={handleBaseDimsResolved}
                onRegisterSlot={registerSlot}
              />
            );
          })}
          {renderedPageCount < numPages && (
            <div
              ref={sentinelRef}
              aria-hidden="true"
              className="w-full h-1"
            />
          )}
        </div>
      )}
    </div>
  );
};
