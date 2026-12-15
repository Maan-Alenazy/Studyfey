import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy } from 'pdfjs-dist';
import { cleanupPdfPageProxy, openPdfDocumentFromBlob } from '../utils/pdfStreamLoader';
import {
  ChevronLeft,
  ChevronRight,
  PenTool,
  Feather,
  Pencil,
  Highlighter,
  Eraser,
  Undo2,
  Redo2,
  Trash2,
  ZoomIn,
  ZoomOut,
  Hand,
  FileText,
  Eye,
  Edit3,
  RefreshCw,
  AlertCircle,
  PanelRightClose,
  PanelRightOpen,
  Sun,
  Coffee,
  Moon,
  BookOpen,
  Crop,
  Layers,
  X,
  ArrowLeftRight,
  ArrowUpDown,
  PanelTop,
} from 'lucide-react';
import type {
  BookNavMode,
  FlashcardSourceRef,
  QuickCardDraft,
} from '../types';
import {
  getFileBlob,
  getPageAnnotation,
  savePageAnnotation,
} from '../db/mediaAndTemplatesDb';
import { parseEpubFromBlob, type ParsedEpub } from '../utils/epubParser';
import { MarkdownWithMath } from '../utils/katex';
import {
  BOOK_NAV_SETTINGS_EVENT,
  loadBookNavSettings,
  saveBookNavSettings,
} from '../utils/bookNavSettings';
import {
  AnnotatableDocPage,
  type AnnotatorTool,
  type EpubPaperMode,
  type EraserKind,
  type PageInkActionSignal,
} from './AnnotatableDocPage';


interface DocumentNoteAnnotatorProps {
  noteId: string;
  title: string;
  sourceBlobId: string;
  sourceFileType: 'pdf' | 'epub';
  onPageCountResolved?: (count: number) => void;
  onCreateFlashcard?: (draft: QuickCardDraft) => void;
  jumpHighlightRef?: FlashcardSourceRef | null;
}

const PEN_COLORS = ['#ef4444', '#2563eb', '#10b981', '#f59e0b', '#a855f7', '#111827', '#ffffff'];
const HIGHLIGHTER_COLORS = ['#fde047', '#86efac', '#7dd3fc', '#f9a8d4', '#fdba74'];

const MIN_DOC_ZOOM = 0.5;
const MAX_DOC_ZOOM = 3.0;
const DOC_ZOOM_STEP = 0.2;

function clampDocZoom(value: number): number {
  return Math.min(MAX_DOC_ZOOM, Math.max(MIN_DOC_ZOOM, Number(value.toFixed(3))));
}

interface PinchGestureState {
  startDist: number;
  startZoom: number;
  startMidX: number;
  startMidY: number;
  startScrollLeft: number;
  startScrollTop: number;
  rectLeft: number;
  rectTop: number;
}

interface PageLogicalDims {
  width: number;
  height: number;
}

const DEFAULT_DOC_PAGE_DIMS: PageLogicalDims = { width: 820, height: 1060 };

interface DocPageSlotProps {
  pageNumber: number;
  totalPages: number;
  sourceFileType: 'pdf' | 'epub';
  scaledWidth: number;
  scaledHeight: number;
  isHorizontal: boolean;
  onRegisterSlot: (pageNumber: number, el: HTMLDivElement | null) => void;
  children?: React.ReactNode;
}

/**
 * Lightweight fixed-height slot rendered for every page (1..totalPages) in continuous mode.
 * Off-window pages render a static placeholder at the exact zoomed page height so
 * scrollHeight stays locked and never jumps as canvases mount/unmount in the ±2 sliding window.
 */
const DocPageSlot: React.FC<DocPageSlotProps> = React.memo(
  ({
    pageNumber,
    totalPages,
    sourceFileType,
    scaledWidth,
    scaledHeight,
    isHorizontal,
    onRegisterSlot,
    children,
  }) => {
    const slotRef = useRef<HTMLDivElement | null>(null);

    useEffect(() => {
      const el = slotRef.current;
      onRegisterSlot(pageNumber, el);
      return () => {
        onRegisterSlot(pageNumber, null);
      };
    }, [pageNumber, onRegisterSlot]);

    return (
      <div
        ref={slotRef}
        data-doc-page={pageNumber}
        style={{
          width: `${scaledWidth}px`,
          height: `${scaledHeight}px`,
          minHeight: `${scaledHeight}px`,
          overflowAnchor: 'none',
        }}
        className={`relative mx-auto flex-shrink-0 ${isHorizontal ? 'snap-center' : ''}`}
      >
        {children ?? (
          <div
            aria-hidden="true"
            style={{
              width: `${scaledWidth}px`,
              height: `${scaledHeight}px`,
              minHeight: `${scaledHeight}px`,
              overflowAnchor: 'none',
            }}
            className="relative rounded-xl border border-zinc-800/80 bg-zinc-900/70 flex items-center justify-center select-none pointer-events-none"
          >
            <span className="text-xs font-mono text-zinc-500">
              {sourceFileType === 'epub' ? 'Chapter' : 'Page'} {pageNumber} / {totalPages}
            </span>
          </div>
        )}
      </div>
    );
  }
);

export const DocumentNoteAnnotator: React.FC<DocumentNoteAnnotatorProps> = ({
  noteId,
  title,
  sourceBlobId,
  sourceFileType,
  onPageCountResolved,
  onCreateFlashcard,
  jumpHighlightRef,
}) => {
  // Document state
  const [loadingDoc, setLoadingDoc] = useState(true);
  const [docError, setDocError] = useState<string | null>(null);
  const [currentPage, setCurrentPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [pageInput, setPageInput] = useState('1');
  const [zoom, setZoom] = useState(1);
  const zoomRef = useRef(1);

  useEffect(() => {
    zoomRef.current = zoom;
  }, [zoom]);

  // Navigation mode for Notes (default: 'vertical' Scroll Down)
  const [navMode, setNavMode] = useState<BookNavMode>(
    () => loadBookNavSettings().notesNavMode
  );

  useEffect(() => {
    const syncNav = () => setNavMode(loadBookNavSettings().notesNavMode);
    window.addEventListener(BOOK_NAV_SETTINGS_EVENT, syncNav);
    return () => window.removeEventListener(BOOK_NAV_SETTINGS_EVENT, syncNav);
  }, []);

  const handleSetNavMode = (mode: BookNavMode) => {
    setNavMode(mode);
    saveBookNavSettings({ notesNavMode: mode });
  };

  // PDF & EPUB parsed state
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const pdfTaskRef = useRef<PDFDocumentLoadingTask | null>(null);
  const [parsedEpub, setParsedEpub] = useState<ParsedEpub | null>(null);
  const [epubPaper, setEpubPaper] = useState<EpubPaperMode>('light');

  // Scroll container, page element registry, IntersectionObserver tracking, and two-finger pinch-to-zoom tracking
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const pageElMapRef = useRef<Map<number, HTMLDivElement>>(new Map());
  const activePageObserverRef = useRef<IntersectionObserver | null>(null);
  const visiblePageMetricsRef = useRef<
    Map<number, { ratio: number; coverage: number; centerDist: number }>
  >(new Map());
  const currentPageRef = useRef<number>(1);
  const programmaticScrollUntilRef = useRef<number>(0);
  const touchPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const isPinchingRef = useRef<boolean>(false);
  const pinchCooldownUntilRef = useRef<number>(0);
  const pinchGestureRef = useRef<PinchGestureState | null>(null);
  const pinchScrollRafRef = useRef<number | null>(null);
  const cancelTouchStrokeMapRef = useRef<Map<number, () => void>>(new Map());

  // Exact 1x logical page dimensions (pre-calculated from Page 1 + per-page overrides for mixed orientations)
  const [defaultPageDims, setDefaultPageDims] = useState<PageLogicalDims>(DEFAULT_DOC_PAGE_DIMS);
  const defaultPageDimsRef = useRef<PageLogicalDims>(DEFAULT_DOC_PAGE_DIMS);
  const [pageDimsOverrides, setPageDimsOverrides] = useState<Record<number, PageLogicalDims>>({});

  useEffect(() => {
    currentPageRef.current = currentPage;
  }, [currentPage]);

  // Per-page ink stats + toolbar action dispatch signal
  const [activePageStats, setActivePageStats] = useState<{
    strokeCount: number;
    canUndo: boolean;
    canRedo: boolean;
  }>({ strokeCount: 0, canUndo: false, canRedo: false });
  const [inkActionSignal, setInkActionSignal] = useState<PageInkActionSignal | null>(null);

  // Per-page typed Markdown/KaTeX notes
  const [typedNotes, setTypedNotes] = useState('');
  const [loadingPageOverlay, setLoadingPageOverlay] = useState(false);
  const pageSaveTimerRef = useRef<number | null>(null);

  // Tool state
  const [activeTool, setActiveTool] = useState<AnnotatorTool>('ballpoint');
  const [eraserKind, setEraserKind] = useState<EraserKind>('stroke');
  const [penColor, setPenColor] = useState('#ef4444');
  const [highlighterColor, setHighlighterColor] = useState('#fde047');
  const [strokeSize, setStrokeSize] = useState(3.5);
  const [stylusOnly, setStylusOnly] = useState(false);

  // Typed annotations side pane state
  const [isNotesPaneOpen, setIsNotesPaneOpen] = useState(true);
  const [notesPaneTab, setNotesPaneTab] = useState<'edit' | 'preview'>('edit');

  // Floating text-selection capture for Make Flashcard
  const [selectedDocText, setSelectedDocText] = useState<{
    text: string;
    pageNumber: number;
  } | null>(null);

  // Temporary animated jump-back highlight
  const [activeJumpHighlight, setActiveJumpHighlight] =
    useState<FlashcardSourceRef | null>(null);
  const jumpTimerRef = useRef<number | null>(null);

  useEffect(() => {
    setPageInput(String(currentPage));
  }, [currentPage]);

  // 1. Load source PDF or EPUB Blob natively from IndexedDB
  useEffect(() => {
    let cancelled = false;
    let loadedPdf: PDFDocumentProxy | null = null;

    const loadSource = async () => {
      setLoadingDoc(true);
      setDocError(null);
      setCurrentPage(1);
      setPdfDoc(null);
      setParsedEpub(null);
      setPageDimsOverrides({});
      visiblePageMetricsRef.current.clear();

      try {
        const record = await getFileBlob(sourceBlobId);
        if (!record?.blob) {
          throw new Error('Original document binary was not found in local IndexedDB storage.');
        }

        if (sourceFileType === 'pdf') {
          const task = await openPdfDocumentFromBlob(record.blob);
          if (cancelled) {
            await task.destroy().catch(() => {});
            return;
          }
          pdfTaskRef.current = task;
          const doc = await task.promise;
          if (cancelled) {
            await doc.cleanup().catch(() => {});
            await task.destroy().catch(() => {});
            return;
          }
          loadedPdf = doc;

          // Pre-calculate exact 1x logical aspect ratio from Page 1 BEFORE rendering slots
          let initialDims = DEFAULT_DOC_PAGE_DIMS;
          try {
            const firstPage = await doc.getPage(1);
            try {
              const vp = firstPage.getViewport({ scale: 1 });
              if (vp.width > 0 && vp.height > 0) {
                const baseScale = 820 / Math.max(1, vp.width);
                initialDims = {
                  width: Math.round(vp.width * baseScale),
                  height: Math.round(vp.height * baseScale),
                };
              }
            } finally {
              cleanupPdfPageProxy(firstPage);
            }
          } catch {
            // fallback to default portrait page dimensions
          }
          if (cancelled) return;

          defaultPageDimsRef.current = initialDims;
          setDefaultPageDims(initialDims);
          setPdfDoc(doc);
          setTotalPages(doc.numPages);
          onPageCountResolved?.(doc.numPages);
        } else {
          const epub = await parseEpubFromBlob(record.blob, sourceBlobId);
          if (cancelled) return;
          defaultPageDimsRef.current = DEFAULT_DOC_PAGE_DIMS;
          setDefaultPageDims(DEFAULT_DOC_PAGE_DIMS);
          setParsedEpub(epub);
          const count = Math.max(1, epub.chapters.length);
          setTotalPages(count);
          onPageCountResolved?.(count);
        }

        if (!cancelled) {
          setLoadingDoc(false);
        }
      } catch (err) {
        if (!cancelled) {
          setDocError((err as Error).message || 'Failed to load source document.');
          setLoadingDoc(false);
        }
      }
    };

    void loadSource();

    return () => {
      cancelled = true;
      if (loadedPdf) {
        loadedPdf.cleanup().catch(() => {});
      }
      if (pdfTaskRef.current) {
        pdfTaskRef.current.destroy().catch(() => {});
        pdfTaskRef.current = null;
      }
    };
  }, [sourceBlobId, sourceFileType, onPageCountResolved]);

  // 2. Load typed notes for currentPage
  useEffect(() => {
    let cancelled = false;
    setLoadingPageOverlay(true);
    getPageAnnotation(noteId, currentPage)
      .then((rec) => {
        if (cancelled) return;
        setTypedNotes(rec?.typedNotes || '');
        setLoadingPageOverlay(false);
      })
      .catch((err) => {
        console.warn('Failed to load page notes:', err);
        if (!cancelled) {
          setTypedNotes('');
          setLoadingPageOverlay(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [noteId, currentPage]);

  // Debounced auto-save for per-page typed notes (preserves latest saved ink strokes)
  const handleTypedNotesChange = (val: string) => {
    setTypedNotes(val);
    if (pageSaveTimerRef.current) window.clearTimeout(pageSaveTimerRef.current);
    const targetPage = currentPage;
    pageSaveTimerRef.current = window.setTimeout(async () => {
      try {
        const existing = await getPageAnnotation(noteId, targetPage);
        await savePageAnnotation({
          noteId,
          pageNumber: targetPage,
          strokes: existing?.strokes || [],
          typedNotes: val,
          updatedAt: Date.now(),
        });
      } catch (err) {
        console.warn('Failed to save page typed notes:', err);
      }
    }, 300);
  };

  useEffect(() => {
    return () => {
      if (pageSaveTimerRef.current) window.clearTimeout(pageSaveTimerRef.current);
      if (jumpTimerRef.current) window.clearTimeout(jumpTimerRef.current);
      if (pinchScrollRafRef.current !== null) window.cancelAnimationFrame(pinchScrollRafRef.current);
    };
  }, []);

  const registerCancelTouchStroke = useCallback(
    (pageNum: number, cancelFn: (() => void) | null) => {
      if (cancelFn) cancelTouchStrokeMapRef.current.set(pageNum, cancelFn);
      else cancelTouchStrokeMapRef.current.delete(pageNum);
    },
    []
  );

  const cancelAllActiveTouchStrokes = useCallback(() => {
    cancelTouchStrokeMapRef.current.forEach((cancelFn) => cancelFn());
  }, []);

  // Prevent browser native zoom/bounce while two fingers are actively pinching inside the viewport
  useEffect(() => {
    const scroller = scrollContainerRef.current;
    if (!scroller) return;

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
        pinchGestureRef.current = null;
        if (touchPointersRef.current.size === 0) {
          if (isPinchingRef.current) {
            pinchCooldownUntilRef.current = Date.now() + 140;
          }
          isPinchingRef.current = false;
        }
      }
    };

    scroller.addEventListener('touchmove', handleNativeTouchMove, { passive: false });
    window.addEventListener('pointerup', handleWindowPointerEnd);
    window.addEventListener('pointercancel', handleWindowPointerEnd);
    return () => {
      scroller.removeEventListener('touchmove', handleNativeTouchMove);
      window.removeEventListener('pointerup', handleWindowPointerEnd);
      window.removeEventListener('pointercancel', handleWindowPointerEnd);
    };
  }, []);

  const handleViewportPointerDownCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (touchPointersRef.current.size >= 2) {
      isPinchingRef.current = true;
      cancelAllActiveTouchStrokes();

      const pts = Array.from(touchPointersRef.current.values());
      const p1 = pts[0];
      const p2 = pts[1];
      const scroller = scrollContainerRef.current;
      const rect = scroller?.getBoundingClientRect();
      pinchGestureRef.current = {
        startDist: Math.max(12, Math.hypot(p2.x - p1.x, p2.y - p1.y)),
        startZoom: zoomRef.current,
        startMidX: (p1.x + p2.x) / 2,
        startMidY: (p1.y + p2.y) / 2,
        startScrollLeft: scroller?.scrollLeft || 0,
        startScrollTop: scroller?.scrollTop || 0,
        rectLeft: rect?.left || 0,
        rectTop: rect?.top || 0,
      };
    }
  };

  const handleViewportPointerMoveCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    if (!touchPointersRef.current.has(e.pointerId)) return;
    touchPointersRef.current.set(e.pointerId, { x: e.clientX, y: e.clientY });

    if (!isPinchingRef.current || touchPointersRef.current.size < 2 || !pinchGestureRef.current) {
      return;
    }

    e.preventDefault();
    const pts = Array.from(touchPointersRef.current.values());
    const p1 = pts[0];
    const p2 = pts[1];
    const start = pinchGestureRef.current;
    const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
    const nextZoom = clampDocZoom(start.startZoom * (dist / start.startDist));

    if (Math.abs(nextZoom - zoomRef.current) < 0.004) return;
    zoomRef.current = nextZoom;
    setZoom(nextZoom);

    const newMidX = (p1.x + p2.x) / 2;
    const newMidY = (p1.y + p2.y) / 2;
    const contentX =
      (start.startScrollLeft + (start.startMidX - start.rectLeft)) / Math.max(0.1, start.startZoom);
    const contentY =
      (start.startScrollTop + (start.startMidY - start.rectTop)) / Math.max(0.1, start.startZoom);
    const targetScrollLeft = Math.max(0, contentX * nextZoom - (newMidX - start.rectLeft));
    const targetScrollTop = Math.max(0, contentY * nextZoom - (newMidY - start.rectTop));

    if (pinchScrollRafRef.current !== null) {
      window.cancelAnimationFrame(pinchScrollRafRef.current);
    }
    pinchScrollRafRef.current = window.requestAnimationFrame(() => {
      pinchScrollRafRef.current = null;
      const scroller = scrollContainerRef.current;
      if (!scroller) return;
      scroller.scrollLeft = targetScrollLeft;
      scroller.scrollTop = targetScrollTop;
    });
  };

  const handleViewportPointerEndCapture = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.pointerType !== 'touch') return;
    touchPointersRef.current.delete(e.pointerId);
    if (touchPointersRef.current.size < 2) {
      pinchGestureRef.current = null;
      if (touchPointersRef.current.size === 0) {
        if (isPinchingRef.current) {
          pinchCooldownUntilRef.current = Date.now() + 140;
        }
        isPinchingRef.current = false;
      }
    }
  };

  const handleBaseDimsResolved = useCallback((pageNumber: number, dims: PageLogicalDims) => {
    const base = defaultPageDimsRef.current;
    if (Math.abs(dims.width - base.width) <= 2 && Math.abs(dims.height - base.height) <= 2) {
      return;
    }
    setPageDimsOverrides((prev) => {
      const existing = prev[pageNumber];
      if (
        existing &&
        Math.abs(existing.width - dims.width) <= 2 &&
        Math.abs(existing.height - dims.height) <= 2
      ) {
        return prev;
      }
      return { ...prev, [pageNumber]: dims };
    });
  }, []);

  const registerPageEl = useCallback((pageNum: number, el: HTMLDivElement | null) => {
    const prevEl = pageElMapRef.current.get(pageNum);
    if (prevEl && prevEl !== el) {
      activePageObserverRef.current?.unobserve(prevEl);
    }
    if (el) {
      pageElMapRef.current.set(pageNum, el);
      activePageObserverRef.current?.observe(el);
    } else {
      pageElMapRef.current.delete(pageNum);
      visiblePageMetricsRef.current.delete(pageNum);
    }
  }, []);

  const scrollToPageEl = useCallback(
    (targetPage: number, smooth = true) => {
      if (navMode === 'floating') return;
      const el = pageElMapRef.current.get(targetPage);
      if (!el) return;
      programmaticScrollUntilRef.current = Date.now() + (smooth ? 700 : 120);

      if (navMode === 'horizontal') {
        const scroller = scrollContainerRef.current;
        if (scroller) {
          const targetLeft = Math.max(
            0,
            el.offsetLeft - Math.max(0, (scroller.clientWidth - el.offsetWidth) / 2)
          );
          scroller.scrollTo({
            left: targetLeft,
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
    [navMode]
  );

  const goToPage = useCallback(
    (target: number, smooth = true) => {
      const clamped = Math.min(Math.max(1, target), Math.max(1, totalPages));
      currentPageRef.current = clamped;
      setCurrentPage(clamped);
      if (navMode !== 'floating') {
        window.requestAnimationFrame(() => scrollToPageEl(clamped, smooth));
      }
    },
    [totalPages, navMode, scrollToPageEl]
  );

  // Sync currentPage + right-hand Page Annotations sidebar smoothly via IntersectionObserver
  // (threshold: 0.4 + high-zoom viewport coverage support) without ever resetting scrollTop.
  useEffect(() => {
    if (loadingDoc || navMode === 'floating') return;
    const scroller = scrollContainerRef.current;
    if (!scroller) return;

    visiblePageMetricsRef.current.clear();

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const pNum = Number((entry.target as HTMLElement).dataset.docPage);
          if (!Number.isFinite(pNum) || pNum < 1) continue;

          if (entry.isIntersecting && entry.intersectionRatio > 0) {
            const rootBounds = entry.rootBounds || scroller.getBoundingClientRect();
            const isHoriz = navMode === 'horizontal';
            const rootExtent = Math.max(1, isHoriz ? rootBounds.width : rootBounds.height);
            const intersectExtent = isHoriz
              ? entry.intersectionRect.width
              : entry.intersectionRect.height;
            const coverage = intersectExtent / rootExtent;
            const rootMid = isHoriz
              ? rootBounds.left + rootBounds.width / 2
              : rootBounds.top + rootBounds.height / 2;
            const entryMid = isHoriz
              ? entry.intersectionRect.left + entry.intersectionRect.width / 2
              : entry.intersectionRect.top + entry.intersectionRect.height / 2;
            visiblePageMetricsRef.current.set(pNum, {
              ratio: entry.intersectionRatio,
              coverage,
              centerDist: Math.abs(entryMid - rootMid),
            });
          } else {
            visiblePageMetricsRef.current.delete(pNum);
          }
        }

        if (Date.now() < programmaticScrollUntilRef.current) return;

        let bestQualifiedPage = -1;
        let bestQualifiedScore = -1;
        let bestQualifiedDist = Infinity;

        let fallbackPage = -1;
        let fallbackScore = -1;
        let fallbackDist = Infinity;

        visiblePageMetricsRef.current.forEach((metric, pNum) => {
          const score = Math.max(metric.ratio, metric.coverage);
          if (metric.ratio >= 0.4 || metric.coverage >= 0.4) {
            if (
              score > bestQualifiedScore + 0.02 ||
              (Math.abs(score - bestQualifiedScore) <= 0.02 &&
                metric.centerDist < bestQualifiedDist)
            ) {
              bestQualifiedScore = score;
              bestQualifiedDist = metric.centerDist;
              bestQualifiedPage = pNum;
            }
          }
          if (
            score > fallbackScore + 0.02 ||
            (Math.abs(score - fallbackScore) <= 0.02 && metric.centerDist < fallbackDist)
          ) {
            fallbackScore = score;
            fallbackDist = metric.centerDist;
            fallbackPage = pNum;
          }
        });

        const nextPage = bestQualifiedPage >= 1 ? bestQualifiedPage : fallbackPage;
        if (nextPage >= 1 && nextPage !== currentPageRef.current) {
          currentPageRef.current = nextPage;
          setCurrentPage(nextPage);
        }
      },
      {
        root: scroller,
        threshold: [0.1, 0.25, 0.4, 0.6, 0.8],
      }
    );

    activePageObserverRef.current = observer;
    pageElMapRef.current.forEach((el) => observer.observe(el));

    return () => {
      observer.disconnect();
      if (activePageObserverRef.current === observer) {
        activePageObserverRef.current = null;
      }
    };
  }, [loadingDoc, navMode, totalPages]);

  // Re-align scroll when navMode switches
  useEffect(() => {
    if (loadingDoc || navMode === 'floating') return;
    const t = window.setTimeout(() => scrollToPageEl(currentPageRef.current, false), 80);
    return () => window.clearTimeout(t);
  }, [navMode, loadingDoc, scrollToPageEl]);

  // 3. Handle Jump-Back from Flashcard Source Reference
  useEffect(() => {
    if (!jumpHighlightRef || jumpHighlightRef.noteId !== noteId || loadingDoc) return;
    const targetPage = Math.min(
      Math.max(1, jumpHighlightRef.pageNumber || 1),
      Math.max(1, totalPages)
    );
    currentPageRef.current = targetPage;
    setCurrentPage(targetPage);
    if (navMode !== 'floating') {
      window.setTimeout(() => scrollToPageEl(targetPage, true), 90);
    }

    setActiveJumpHighlight(jumpHighlightRef);
    if (jumpTimerRef.current) window.clearTimeout(jumpTimerRef.current);
    jumpTimerRef.current = window.setTimeout(() => {
      setActiveJumpHighlight(null);
    }, 3000);
  }, [jumpHighlightRef, noteId, loadingDoc, totalPages, navMode, scrollToPageEl]);

  const handleInkStatsChange = useCallback(
    (
      pageNumber: number,
      stats: { strokeCount: number; canUndo: boolean; canRedo: boolean }
    ) => {
      if (pageNumber === currentPage) {
        setActivePageStats(stats);
      }
    },
    [currentPage]
  );

  const dispatchInkAction = (type: 'undo' | 'redo' | 'clear') => {
    if (
      type === 'clear' &&
      !window.confirm(
        `Clear all stylus ink on ${sourceFileType === 'epub' ? 'Chapter' : 'Page'} ${currentPage}?`
      )
    ) {
      return;
    }
    setInkActionSignal({ type, pageNumber: currentPage, nonce: Date.now() });
  };

  const handleNotesPaneSelection = () => {
    const sel = window.getSelection()?.toString().replace(/\s+/g, ' ').trim();
    if (sel && sel.length >= 2) {
      setSelectedDocText({ text: sel, pageNumber: currentPage });
    }
  };

  const handleMakeCardFromSelectedText = () => {
    if (!selectedDocText || !onCreateFlashcard) return;
    onCreateFlashcard({
      text: selectedDocText.text,
      sourceRef: {
        noteId,
        noteTitle: title,
        pageNumber: selectedDocText.pageNumber,
        kind: sourceFileType,
        excerpt: selectedDocText.text.slice(0, 120),
      },
    });
    setSelectedDocText(null);
    window.getSelection()?.removeAllRanges();
  };

  const palette = activeTool === 'highlighter' ? HIGHLIGHTER_COLORS : PEN_COLORS;
  const activeColor = activeTool === 'highlighter' ? highlighterColor : penColor;
  // Render a lightweight fixed-height placeholder slot for EVERY page (1..totalPages) so the
  // scrollbar represents the entire document accurately; only mount <AnnotatableDocPage>
  // (canvas + S-Pen ink) within currentPage ± 2 (5-page sliding window).
  const allPageNumbers = useMemo(() => {
    const count = Math.max(1, totalPages);
    const pages = new Array<number>(count);
    for (let i = 0; i < count; i++) {
      pages[i] = i + 1;
    }
    return pages;
  }, [totalPages]);

  return (
    <div className="flex flex-col h-full w-full bg-oled-bg overflow-hidden relative">
      {/* Top Annotation & Pagination Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 bg-oled-panel border-b border-oled-border text-xs z-20">
        {/* Left: Pagination + Nav Mode + Zoom */}
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="hidden xl:inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-brand-500/15 border border-brand-500/30 text-brand-300 text-[10px] font-mono font-bold uppercase">
            {sourceFileType === 'epub' ? (
              <BookOpen className="w-3 h-3" />
            ) : (
              <FileText className="w-3 h-3" />
            )}
            {sourceFileType}
          </span>

          {/* Page jump control */}
          <div className="flex items-center gap-1 bg-oled-card border border-oled-border rounded-xl px-1.5 py-1">
            <button
              type="button"
              disabled={currentPage <= 1}
              onClick={() => goToPage(currentPage - 1)}
              className="p-1 rounded-lg text-zinc-300 hover:text-white hover:bg-oled-hover disabled:opacity-30 transition"
              title="Previous page"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
            </button>
            <form
              onSubmit={(e) => {
                e.preventDefault();
                const parsed = parseInt(pageInput, 10);
                if (Number.isFinite(parsed)) goToPage(parsed);
              }}
              className="flex items-center gap-1"
            >
              <input
                type="text"
                inputMode="numeric"
                value={pageInput}
                onChange={(e) => setPageInput(e.target.value)}
                className="w-10 text-center bg-oled-bg border border-oled-border rounded px-1 py-0.5 text-[11px] font-mono text-white focus:outline-none focus:border-brand-500"
              />
              <span className="text-[11px] font-mono text-oled-muted">/ {totalPages}</span>
            </form>
            <button
              type="button"
              disabled={currentPage >= totalPages}
              onClick={() => goToPage(currentPage + 1)}
              className="p-1 rounded-lg text-zinc-300 hover:text-white hover:bg-oled-hover disabled:opacity-30 transition"
              title="Next page"
            >
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {/* 3-Way Navigation Mode Switcher (Default: Scroll Down) */}
          <div
            className="flex items-center gap-0.5 bg-oled-card border border-oled-border rounded-xl p-1"
            title="Page Navigation Mode (also configurable in Settings)"
          >
            {(
              [
                { id: 'vertical', label: 'Scroll', icon: ArrowUpDown, title: 'Scroll Down (Default)' },
                { id: 'horizontal', label: 'Side', icon: ArrowLeftRight, title: 'Side Scrolling' },
                { id: 'floating', label: 'Bar', icon: PanelTop, title: 'Floating Top Bar' },
              ] as const
            ).map((opt) => {
              const Icon = opt.icon;
              const active = navMode === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => handleSetNavMode(opt.id)}
                  className={`flex items-center gap-1 px-1.5 py-1 rounded-lg text-[10px] font-semibold transition ${
                    active
                      ? 'bg-emerald-500 text-white shadow-sm'
                      : 'text-oled-muted hover:text-white'
                  }`}
                  title={opt.title}
                >
                  <Icon className="w-3 h-3" />
                  <span className="hidden lg:inline">{opt.label}</span>
                </button>
              );
            })}
          </div>

          {sourceFileType === 'epub' && parsedEpub && parsedEpub.toc.length > 0 && (
            <select
              value={currentPage}
              onChange={(e) => goToPage(parseInt(e.target.value, 10))}
              className="hidden lg:block max-w-[150px] bg-oled-card border border-oled-border rounded-xl px-2 py-1 text-[11px] text-zinc-200 focus:outline-none focus:border-brand-500"
              title="Jump to EPUB chapter"
            >
              {parsedEpub.toc.map((item) => (
                <option key={item.id} value={item.chapterIndex + 1}>
                  {item.chapterIndex + 1}. {item.label}
                </option>
              ))}
            </select>
          )}

          {/* Zoom Controls (-, Reset 100%, +) synchronized with Pinch-to-Zoom (0.5x – 3.0x) */}
          <div className="flex items-center gap-0.5 bg-oled-card border border-oled-border rounded-xl px-1 py-1">
            <button
              type="button"
              disabled={zoom <= MIN_DOC_ZOOM + 0.001}
              onClick={() => setZoom((z) => clampDocZoom(z - DOC_ZOOM_STEP))}
              className="p-1 rounded-lg text-oled-muted hover:text-white disabled:opacity-35 transition"
              title="Zoom out"
              aria-label="Zoom out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setZoom(1)}
              className={`px-1.5 py-0.5 rounded-lg text-[10px] font-mono transition ${
                Math.abs(zoom - 1) > 0.01
                  ? 'text-brand-300 bg-brand-500/15 hover:bg-brand-500/25 font-semibold'
                  : 'text-zinc-300 hover:text-white hover:bg-oled-hover'
              }`}
              title="Reset zoom to 100%"
              aria-label="Reset zoom to 100%"
            >
              {Math.round(zoom * 100)}%
            </button>
            <button
              type="button"
              disabled={zoom >= MAX_DOC_ZOOM - 0.001}
              onClick={() => setZoom((z) => clampDocZoom(z + DOC_ZOOM_STEP))}
              className="p-1 rounded-lg text-oled-muted hover:text-white disabled:opacity-35 transition"
              title="Zoom in"
              aria-label="Zoom in"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Center: Stylus Ink & Clip-to-Card Tools */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-0.5 bg-oled-card border border-oled-border rounded-xl p-1">
            {(
              [
                { id: 'ballpoint', label: 'Pen', icon: PenTool },
                { id: 'fountain', label: 'Fountain', icon: Feather },
                { id: 'pencil', label: 'Pencil', icon: Pencil },
                { id: 'highlighter', label: 'Highlighter', icon: Highlighter },
                { id: 'eraser', label: 'Eraser', icon: Eraser },
                { id: 'clipcard', label: 'Clip Region to Flashcard', icon: Crop },
                { id: 'scroll', label: 'Scroll / Select Text', icon: Hand },
              ] as const
            ).map((item) => {
              const Icon = item.icon;
              const active = activeTool === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTool(item.id)}
                  className={`p-1.5 rounded-lg transition ${
                    active
                      ? item.id === 'clipcard'
                        ? 'bg-accent-500 text-white shadow-sm'
                        : 'bg-brand-500 text-white shadow-sm'
                      : 'text-oled-muted hover:text-white hover:bg-oled-hover'
                  }`}
                  title={item.label}
                >
                  <Icon className="w-3.5 h-3.5" />
                </button>
              );
            })}
          </div>

          {activeTool === 'eraser' && (
            <div className="flex items-center gap-0.5 bg-oled-card border border-oled-border rounded-xl p-1 text-[10px]">
              <button
                type="button"
                onClick={() => setEraserKind('stroke')}
                className={`px-2 py-0.5 rounded-md font-semibold ${
                  eraserKind === 'stroke'
                    ? 'bg-brand-500 text-white'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                Stroke
              </button>
              <button
                type="button"
                onClick={() => setEraserKind('partial')}
                className={`px-2 py-0.5 rounded-md font-semibold ${
                  eraserKind === 'partial'
                    ? 'bg-brand-500 text-white'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                Partial
              </button>
            </div>
          )}

          {activeTool !== 'eraser' && activeTool !== 'scroll' && activeTool !== 'clipcard' && (
            <div className="flex items-center gap-1 bg-oled-card border border-oled-border rounded-xl px-2 py-1">
              {palette.map((c) => (
                <button
                  key={c}
                  type="button"
                  onClick={() =>
                    activeTool === 'highlighter' ? setHighlighterColor(c) : setPenColor(c)
                  }
                  className={`w-4 h-4 rounded-full border transition ${
                    activeColor === c
                      ? 'scale-110 ring-2 ring-brand-400 border-white'
                      : 'border-zinc-600'
                  }`}
                  style={{ backgroundColor: c }}
                  title={`Color ${c}`}
                />
              ))}
              <input
                type="range"
                min={1.5}
                max={10}
                step={0.5}
                value={strokeSize}
                onChange={(e) => setStrokeSize(parseFloat(e.target.value))}
                className="w-14 accent-brand-500 ml-1"
                title={`Stroke size: ${strokeSize}px`}
              />
            </div>
          )}

          {/* Undo / Redo / Clear Active Page Ink */}
          <div className="flex items-center gap-0.5 bg-oled-card border border-oled-border rounded-xl p-1">
            <button
              type="button"
              disabled={!activePageStats.canUndo}
              onClick={() => dispatchInkAction('undo')}
              className="p-1 rounded-lg text-zinc-300 hover:text-white disabled:opacity-30"
              title="Undo stroke on active page"
            >
              <Undo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={!activePageStats.canRedo}
              onClick={() => dispatchInkAction('redo')}
              className="p-1 rounded-lg text-zinc-300 hover:text-white disabled:opacity-30"
              title="Redo stroke on active page"
            >
              <Redo2 className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              disabled={activePageStats.strokeCount === 0}
              onClick={() => dispatchInkAction('clear')}
              className="p-1 rounded-lg text-zinc-400 hover:text-red-400 disabled:opacity-30"
              title="Clear stylus ink on active page"
            >
              <Trash2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {/* Right: Palm Rejection, EPUB paper theme, Typed Annotations Toggle */}
        <div className="flex items-center gap-1.5">
          {sourceFileType === 'epub' && (
            <div className="hidden sm:flex items-center gap-0.5 bg-oled-card border border-oled-border rounded-xl p-1">
              {(
                [
                  { id: 'light', icon: Sun, title: 'Light paper' },
                  { id: 'sepia', icon: Coffee, title: 'Sepia paper' },
                  { id: 'dark', icon: Moon, title: 'Dark paper' },
                ] as const
              ).map((t) => {
                const Icon = t.icon;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setEpubPaper(t.id)}
                    className={`p-1 rounded-lg ${
                      epubPaper === t.id
                        ? 'bg-brand-500 text-white'
                        : 'text-oled-muted hover:text-white'
                    }`}
                    title={t.title}
                  >
                    <Icon className="w-3.5 h-3.5" />
                  </button>
                );
              })}
            </div>
          )}

          <button
            type="button"
            onClick={() => setStylusOnly((s) => !s)}
            className={`px-2 py-1 rounded-xl border text-[11px] font-medium transition ${
              stylusOnly
                ? 'bg-accent-500/20 border-accent-500/40 text-accent-300'
                : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
            }`}
            title="When enabled, finger touch pans/scrolls pages while S-Pen draws ink"
          >
            {stylusOnly ? 'Stylus Only' : 'Pen & Finger'}
          </button>

          <button
            type="button"
            onClick={() => setIsNotesPaneOpen((prev) => !prev)}
            className={`flex items-center gap-1 px-2.5 py-1 rounded-xl border text-[11px] font-semibold transition ${
              isNotesPaneOpen
                ? 'bg-brand-500/20 border-brand-500/40 text-brand-300'
                : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
            }`}
            title="Toggle per-page typed Markdown/KaTeX annotations"
          >
            {isNotesPaneOpen ? (
              <PanelRightClose className="w-3.5 h-3.5" />
            ) : (
              <PanelRightOpen className="w-3.5 h-3.5" />
            )}
            <span className="hidden md:inline">Page Notes</span>
          </button>
        </div>
      </div>

      {/* Main Split Area: Document + Transparent Ink Overlay | Per-Page Typed Annotations */}
      <div className="flex-1 min-h-0 min-w-0 flex overflow-hidden relative">
        {/* Document + Ink Canvas Column (Keeps Floating / Side-Scroll Bars Centered & Scrollable Viewport Unclipped) */}
        <div className="flex-1 min-w-0 min-h-0 flex flex-col bg-[#0c0d10] relative overflow-hidden">
          {/* Adaptive High-Contrast Floating Top Bar (Mode 3: Floating Top Bar) */}
          {!loadingDoc && !docError && navMode === 'floating' && (
            <div className="pt-3 pb-1 z-30 flex justify-center w-full flex-shrink-0">
              <div className="inline-flex items-center gap-2 px-3 py-1.5 rounded-full backdrop-blur-md border text-xs shadow-2xl select-none floating-nav-bar-light">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => goToPage(currentPage - 1)}
                  className="flex items-center gap-0.5 px-2.5 py-1 rounded-full disabled:opacity-35 font-semibold transition"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                  <span>Back</span>
                </button>
                <span className="px-2.5 border-x nav-bar-divider font-mono text-[11px] font-semibold">
                  {sourceFileType === 'epub' ? 'Ch' : 'Page'} {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => goToPage(currentPage + 1)}
                  className="flex items-center gap-0.5 px-2.5 py-1 rounded-full disabled:opacity-35 font-semibold transition"
                >
                  <span>Forward</span>
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Adaptive Side-Scrolling Bar Indicator (Mode 1: Side Scrolling) */}
          {!loadingDoc && !docError && navMode === 'horizontal' && totalPages > 1 && (
            <div className="pt-3 pb-1 z-30 flex justify-center w-full flex-shrink-0">
              <div className="inline-flex items-center gap-2 px-3 py-1 rounded-full border text-[11px] font-semibold shadow-md select-none floating-nav-bar-light">
                <button
                  type="button"
                  disabled={currentPage <= 1}
                  onClick={() => goToPage(currentPage - 1)}
                  className="p-0.5 rounded disabled:opacity-30 transition"
                  title="Previous page"
                >
                  <ChevronLeft className="w-3.5 h-3.5" />
                </button>
                <span className="font-mono">
                  Side Scroll · {sourceFileType === 'epub' ? 'Ch' : 'Page'} {currentPage} / {totalPages}
                </span>
                <button
                  type="button"
                  disabled={currentPage >= totalPages}
                  onClick={() => goToPage(currentPage + 1)}
                  className="p-0.5 rounded disabled:opacity-30 transition"
                  title="Next page"
                >
                  <ChevronRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>
          )}

          {/* Scrollable Pages Viewport with Native Vertical Scrolling & Two-Finger Pinch-to-Zoom */}
          <div
            ref={scrollContainerRef}
            onPointerDownCapture={handleViewportPointerDownCapture}
            onPointerMoveCapture={handleViewportPointerMoveCapture}
            onPointerUpCapture={handleViewportPointerEndCapture}
            onPointerCancelCapture={handleViewportPointerEndCapture}
            onWheel={(e) => {
              if (e.ctrlKey || e.metaKey) {
                e.preventDefault();
                const delta = e.deltaY < 0 ? 0.12 : -0.12;
                setZoom((z) => clampDocZoom(z + delta));
                return;
              }
              if (navMode !== 'horizontal') return;
              const scroller = scrollContainerRef.current;
              if (!scroller) return;
              if (Math.abs(e.deltaY) > Math.abs(e.deltaX) && Math.abs(e.deltaY) > 0) {
                const canScrollXLeft = scroller.scrollLeft > 0;
                const canScrollXRight =
                  scroller.scrollLeft + scroller.clientWidth < scroller.scrollWidth - 2;
                const canScrollY = scroller.scrollHeight > scroller.clientHeight + 8;
                const atTopY = scroller.scrollTop <= 0;
                const atBottomY =
                  scroller.scrollTop + scroller.clientHeight >= scroller.scrollHeight - 4;
                if (
                  (!canScrollY || (e.deltaY < 0 && atTopY) || (e.deltaY > 0 && atBottomY)) &&
                  ((e.deltaY < 0 && canScrollXLeft) || (e.deltaY > 0 && canScrollXRight))
                ) {
                  scroller.scrollLeft += e.deltaY;
                }
              }
            }}
            style={{
              WebkitOverflowScrolling: 'touch',
              overflowAnchor: 'none',
              touchAction: activeTool === 'scroll' || stylusOnly ? 'pan-x pan-y' : 'none',
            }}
            className={`flex-1 min-w-0 min-h-0 p-4 sm:p-6 relative ${
              navMode === 'horizontal'
                ? 'overflow-x-auto overflow-y-auto flex flex-row items-start gap-6 snap-x snap-mandatory overscroll-x-contain'
                : 'overflow-y-auto overflow-x-auto flex flex-col items-start gap-6'
            }`}
          >

          {loadingDoc ? (
            <div className="m-auto flex flex-col items-center gap-3 text-xs text-oled-muted">
              <RefreshCw className="w-6 h-6 animate-spin text-brand-400" />
              <span>Loading {sourceFileType.toUpperCase()} document from local IndexedDB...</span>
            </div>
          ) : docError ? (
            <div className="m-auto max-w-md p-4 rounded-2xl bg-red-500/10 border border-red-500/30 text-xs text-red-300 flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 flex-shrink-0 mt-0.5" />
              <div>
                <div className="font-bold">Unable to open {title}</div>
                <p className="mt-1 opacity-90">{docError}</p>
              </div>
            </div>
          ) : navMode === 'floating' ? (
            <AnnotatableDocPage
              key={`doc-single-${noteId}-${currentPage}`}
              noteId={noteId}
              noteTitle={title}
              pageNumber={currentPage}
              totalPages={totalPages}
              sourceFileType={sourceFileType}
              pdfDoc={pdfDoc}
              epubChapter={
                sourceFileType === 'epub' && parsedEpub
                  ? parsedEpub.chapters[
                      Math.min(Math.max(0, currentPage - 1), parsedEpub.chapters.length - 1)
                    ] || null
                  : null
              }
              epubPaper={epubPaper}
              zoom={zoom}
              activeTool={activeTool}
              eraserKind={eraserKind}
              penColor={penColor}
              highlighterColor={highlighterColor}
              strokeSize={strokeSize}
              stylusOnly={stylusOnly}
              eager
              isActivePage
              inkActionSignal={inkActionSignal}
              highlightBox={
                activeJumpHighlight &&
                activeJumpHighlight.pageNumber === currentPage &&
                activeJumpHighlight.boundingBox
                  ? activeJumpHighlight.boundingBox
                  : null
              }
              pulseWholePage={Boolean(
                activeJumpHighlight &&
                  activeJumpHighlight.pageNumber === currentPage &&
                  !activeJumpHighlight.boundingBox
              )}
              isPinchingRef={isPinchingRef}
              pinchCooldownUntilRef={pinchCooldownUntilRef}
              initialDims={pageDimsOverrides[currentPage] || defaultPageDims}
              onBaseDimsResolved={handleBaseDimsResolved}
              onRegisterCancelTouchStroke={registerCancelTouchStroke}
              onActivatePage={setCurrentPage}
              onInkStatsChange={handleInkStatsChange}
              onCreateFlashcard={onCreateFlashcard}
              onTextSelectionCapture={(text, pNum) =>
                setSelectedDocText({ text, pageNumber: pNum })
              }
            />
          ) : (
            allPageNumbers.map((pNum) => {
              const baseDims = pageDimsOverrides[pNum] || defaultPageDims;
              const scaledWidth = Math.max(1, Math.round(baseDims.width * zoom));
              const scaledHeight = Math.max(1, Math.round(baseDims.height * zoom));
              const isInSlidingWindow = Math.abs(pNum - currentPage) <= 2;

              return (
                <DocPageSlot
                  key={`doc-slot-${noteId}-${pNum}`}
                  pageNumber={pNum}
                  totalPages={totalPages}
                  sourceFileType={sourceFileType}
                  scaledWidth={scaledWidth}
                  scaledHeight={scaledHeight}
                  isHorizontal={navMode === 'horizontal'}
                  onRegisterSlot={registerPageEl}
                >
                  {isInSlidingWindow ? (
                    <AnnotatableDocPage
                      key={`doc-multi-${noteId}-${pNum}`}
                      noteId={noteId}
                      noteTitle={title}
                      pageNumber={pNum}
                      totalPages={totalPages}
                      sourceFileType={sourceFileType}
                      pdfDoc={pdfDoc}
                      epubChapter={
                        sourceFileType === 'epub' && parsedEpub
                          ? parsedEpub.chapters[pNum - 1] || null
                          : null
                      }
                      epubPaper={epubPaper}
                      zoom={zoom}
                      activeTool={activeTool}
                      eraserKind={eraserKind}
                      penColor={penColor}
                      highlighterColor={highlighterColor}
                      strokeSize={strokeSize}
                      stylusOnly={stylusOnly}
                      eager
                      isActivePage={pNum === currentPage}
                      inkActionSignal={inkActionSignal}
                      highlightBox={
                        activeJumpHighlight &&
                        activeJumpHighlight.pageNumber === pNum &&
                        activeJumpHighlight.boundingBox
                          ? activeJumpHighlight.boundingBox
                          : null
                      }
                      pulseWholePage={Boolean(
                        activeJumpHighlight &&
                          activeJumpHighlight.pageNumber === pNum &&
                          !activeJumpHighlight.boundingBox
                      )}
                      isPinchingRef={isPinchingRef}
                      pinchCooldownUntilRef={pinchCooldownUntilRef}
                      initialDims={baseDims}
                      snapCenter={navMode === 'horizontal'}
                      onBaseDimsResolved={handleBaseDimsResolved}
                      onRegisterCancelTouchStroke={registerCancelTouchStroke}
                      onActivatePage={setCurrentPage}
                      onInkStatsChange={handleInkStatsChange}
                      onCreateFlashcard={onCreateFlashcard}
                      onTextSelectionCapture={(text, pageNum) =>
                        setSelectedDocText({ text, pageNumber: pageNum })
                      }
                    />
                  ) : undefined}
                </DocPageSlot>
              );
            })
          )}
          </div>
        </div>

        {/* Floating "Make Flashcard" Action Pill for Selected Text */}
        {selectedDocText && onCreateFlashcard && (
          <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-3 py-2 rounded-2xl bg-black/90 backdrop-blur-md border border-brand-500/50 shadow-2xl text-xs">
            <span className="max-w-[180px] truncate text-zinc-300 italic">
              "{selectedDocText.text}"
            </span>
            <button
              type="button"
              onClick={handleMakeCardFromSelectedText}
              className="flex items-center gap-1.5 px-3 py-1 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-bold transition"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Make Flashcard</span>
            </button>
            <button
              type="button"
              onClick={() => setSelectedDocText(null)}
              className="p-1 text-zinc-400 hover:text-white"
              title="Dismiss"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {/* Synchronized Per-Page Typed Annotations Side Pane ({ noteId, pageNumber }) */}
        {isNotesPaneOpen && (
          <aside className="w-72 md:w-80 lg:w-96 bg-oled-panel border-l border-oled-border flex flex-col h-full flex-shrink-0">
            <div className="px-3.5 py-2.5 border-b border-oled-border flex items-center justify-between gap-2">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white truncate">
                  {sourceFileType === 'epub' ? 'Chapter' : 'Page'} {currentPage} Annotations
                </div>
                <div className="text-[10px] text-oled-muted">
                  Saved separately · Source {sourceFileType.toUpperCase()} stays untouched
                </div>
              </div>
              <div className="flex items-center gap-0.5 bg-oled-card border border-oled-border rounded-lg p-0.5">
                <button
                  type="button"
                  onClick={() => setNotesPaneTab('edit')}
                  className={`p-1 rounded ${
                    notesPaneTab === 'edit'
                      ? 'bg-brand-500 text-white'
                      : 'text-oled-muted hover:text-white'
                  }`}
                  title="Edit Markdown & KaTeX"
                >
                  <Edit3 className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() => setNotesPaneTab('preview')}
                  className={`p-1 rounded ${
                    notesPaneTab === 'preview'
                      ? 'bg-brand-500 text-white'
                      : 'text-oled-muted hover:text-white'
                  }`}
                  title="Preview KaTeX"
                >
                  <Eye className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <div
              className="flex-1 overflow-y-auto p-3.5"
              onMouseUp={handleNotesPaneSelection}
              onTouchEnd={handleNotesPaneSelection}
            >
              {loadingPageOverlay ? (
                <div className="text-xs text-oled-muted py-6 text-center">
                  Loading page notes...
                </div>
              ) : notesPaneTab === 'edit' ? (
                <textarea
                  value={typedNotes}
                  onChange={(e) => handleTypedNotesChange(e.target.value)}
                  onMouseUp={handleNotesPaneSelection}
                  placeholder={`Type Markdown or KaTeX equations ($E=mc^2$) for ${
                    sourceFileType === 'epub' ? 'Chapter' : 'Page'
                  } ${currentPage}...`}
                  className="w-full h-full min-h-[260px] bg-oled-card/50 border border-oled-border rounded-xl p-3 text-xs text-zinc-200 font-mono leading-relaxed resize-none focus:outline-none focus:border-brand-500"
                  spellCheck="false"
                />
              ) : typedNotes.trim() ? (
                <div className="text-xs leading-relaxed">
                  <MarkdownWithMath content={typedNotes} />
                </div>
              ) : (
                <div className="text-xs text-oled-muted italic py-6 text-center">
                  No typed annotations on this page yet. Switch to Edit to add Markdown or KaTeX
                  math.
                </div>
              )}
            </div>
          </aside>
        )}
      </div>
    </div>
  );
};
