import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import { Layers, X } from 'lucide-react';
import { cleanupPdfPageProxy, releasePdfCanvas } from '../utils/pdfStreamLoader';
import type {
  FlashcardBoundingBox,
  FlashcardSourceRef,
  QuickCardDraft,
  Stroke,
  StrokePoint,
  StrokeTool,
} from '../types';
import { getPageAnnotation, savePageAnnotation } from '../db/mediaAndTemplatesDb';
import {
  renderIncrementalStrokeSegments,
  renderLiveInitialDot,
  renderSingleStroke,
} from '../utils/inkRenderer';
import {
  extractCoalescedPointerEvents,
  initLowLatencyContext,
} from '../utils/stylusProcessing';
import { loadStylusSettings, type StylusHandwritingSettings } from '../utils/stylusSettings';
import { detectScribbleToErase } from '../utils/scribbleToErase';

export type AnnotatorTool =
  | 'ballpoint'
  | 'fountain'
  | 'pencil'
  | 'highlighter'
  | 'eraser'
  | 'clipcard'
  | 'scroll';
export type EraserKind = 'partial' | 'stroke';
export type EpubPaperMode = 'light' | 'sepia' | 'dark';

function distSq(ax: number, ay: number, bx: number, by: number): number {
  const dx = ax - bx;
  const dy = ay - by;
  return dx * dx + dy * dy;
}

function findHitStrokeIds(strokes: Stroke[], pt: StrokePoint, radius: number): Set<string> {
  const rSq = radius * radius;
  const hits = new Set<string>();
  for (const s of strokes) {
    const pad = radius + s.size * 0.6;
    const padSq = pad * pad;
    for (const p of s.points) {
      if (distSq(p.x, p.y, pt.x, pt.y) <= Math.max(rSq, padSq)) {
        hits.add(s.id);
        break;
      }
    }
  }
  return hits;
}

function erasePartialStrokes(
  strokes: Stroke[],
  pt: StrokePoint,
  radius: number
): { changed: boolean; keptStrokes: Stroke[]; createdStrokes: Stroke[] } {
  let changed = false;
  const keptStrokes: Stroke[] = [];
  const createdStrokes: Stroke[] = [];

  for (const stroke of strokes) {
    const pad = radius + stroke.size * 0.5;
    const padSq = pad * pad;
    let strokeHit = false;
    const segments: StrokePoint[][] = [];
    let currentSeg: StrokePoint[] = [];

    for (const p of stroke.points) {
      if (distSq(p.x, p.y, pt.x, pt.y) <= padSq) {
        strokeHit = true;
        if (currentSeg.length >= 2) {
          segments.push(currentSeg);
        }
        currentSeg = [];
      } else {
        currentSeg.push(p);
      }
    }
    if (currentSeg.length >= 2) {
      segments.push(currentSeg);
    }

    if (!strokeHit) {
      keptStrokes.push(stroke);
    } else {
      changed = true;
      segments.forEach((seg, idx) => {
        createdStrokes.push({
          ...stroke,
          id: `${stroke.id}-p${idx}-${Math.random().toString(36).slice(2, 5)}`,
          points: seg,
        });
      });
    }
  }

  return { changed, keptStrokes, createdStrokes };
}

export interface PageInkActionSignal {
  type: 'undo' | 'redo' | 'clear';
  pageNumber: number;
  nonce: number;
}

interface AnnotatableDocPageProps {
  noteId: string;
  noteTitle: string;
  pageNumber: number;
  totalPages: number;
  sourceFileType: 'pdf' | 'epub';
  pdfDoc: PDFDocumentProxy | null;
  epubChapter: { id: string; title: string; html: string } | null;
  epubPaper: EpubPaperMode;
  zoom: number;
  activeTool: AnnotatorTool;
  eraserKind: EraserKind;
  penColor: string;
  highlighterColor: string;
  strokeSize: number;
  stylusOnly: boolean;
  eager: boolean;
  isActivePage: boolean;
  inkActionSignal: PageInkActionSignal | null;
  highlightBox: FlashcardBoundingBox | null;
  pulseWholePage: boolean;
  isPinchingRef?: React.MutableRefObject<boolean>;
  pinchCooldownUntilRef?: React.MutableRefObject<number>;
  initialDims?: { width: number; height: number };
  snapCenter?: boolean;
  onBaseDimsResolved?: (pageNumber: number, dims: { width: number; height: number }) => void;
  onRegisterCancelTouchStroke?: (pageNumber: number, cancelFn: (() => void) | null) => void;
  onActivatePage: (pageNumber: number) => void;
  onRegisterEl?: (pageNumber: number, el: HTMLDivElement | null) => void;
  onInkStatsChange?: (pageNumber: number, stats: { strokeCount: number; canUndo: boolean; canRedo: boolean }) => void;
  onCreateFlashcard?: (draft: QuickCardDraft) => void;
  onTextSelectionCapture?: (text: string, pageNumber: number) => void;
}

/**
 * Returns true if the pointer is a stylus/S-Pen event (including S-Pen side-button presses
 * or WebView stylus events reporting pressure > 0 with non-touch pointerType).
 */
function isAcceptedStylusPointer(
  pointerType: string,
  pressure: number | undefined
): boolean {
  if (pointerType === 'pen') return true;
  if (
    pointerType !== 'touch' &&
    typeof pressure === 'number' &&
    Number.isFinite(pressure) &&
    pressure > 0
  ) {
    return true;
  }
  return false;
}

export const AnnotatableDocPage: React.FC<AnnotatableDocPageProps> = ({
  noteId,
  noteTitle,
  pageNumber,
  totalPages,
  sourceFileType,
  pdfDoc,
  epubChapter,
  epubPaper,
  zoom,
  activeTool,
  eraserKind,
  penColor,
  highlighterColor,
  strokeSize,
  stylusOnly,
  eager,
  isActivePage,
  inkActionSignal,
  highlightBox,
  pulseWholePage,
  isPinchingRef,
  pinchCooldownUntilRef,
  initialDims,
  snapCenter = false,
  onBaseDimsResolved,
  onRegisterCancelTouchStroke,
  onActivatePage,
  onRegisterEl,
  onInkStatsChange,
  onCreateFlashcard,
  onTextSelectionCapture,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfRenderTaskRef = useRef<RenderTask | null>(null);
  const pdfPageRef = useRef<PDFPageProxy | null>(null);
  const epubSurfaceRef = useRef<HTMLDivElement | null>(null);
  const inkLayerContainerRef = useRef<HTMLDivElement | null>(null);
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const lastDrawnIndexRef = useRef<number>(0);
  const activeStylusSettingsRef = useRef<StylusHandwritingSettings>(loadStylusSettings());

  const [inView, setInView] = useState(eager);
  const [pageDims, setPageDims] = useState<{ width: number; height: number }>(() =>
    initialDims ? { width: initialDims.width, height: initialDims.height } : { width: 820, height: 1060 }
  );
  // Debounced zoom for sharp PDF raster re-rendering after pinch-to-zoom settles (keeps live pinch 60fps)
  const [settledPdfZoom, setSettledPdfZoom] = useState<number>(zoom);

  // Per-page strokes + undo/redo
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [undoStack, setUndoStack] = useState<Stroke[][]>([]);
  const [redoStack, setRedoStack] = useState<Stroke[][]>([]);
  const strokesRef = useRef<Stroke[]>([]);
  const typedNotesCacheRef = useRef<string>('');

  // Drawing & clip-region refs/state (zero React setState during pointermove)
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const activePointerTypeRef = useRef<string>('');
  const activePenStrokeRef = useRef(false);
  const currentPointsRef = useRef<StrokePoint[]>([]);
  const clipStartRef = useRef<{ x: number; y: number } | null>(null);
  const [clipRect, setClipRect] = useState<FlashcardBoundingBox | null>(null);
  const [clipFinished, setClipFinished] = useState(false);

  // Debounce PDF raster sharpness updates so active pinch-to-zoom scales smoothly via CSS transform
  useEffect(() => {
    const timer = window.setTimeout(() => {
      setSettledPdfZoom((prev) => (Math.abs(prev - zoom) >= 0.08 ? zoom : prev));
    }, 180);
    return () => window.clearTimeout(timer);
  }, [zoom]);

  useEffect(() => {
    strokesRef.current = strokes;
    onInkStatsChange?.(pageNumber, {
      strokeCount: strokes.length,
      canUndo: undoStack.length > 0,
      canRedo: redoStack.length > 0,
    });
  }, [strokes, undoStack.length, redoStack.length, pageNumber, onInkStatsChange]);

  useEffect(() => {
    if (eager) setInView(true);
  }, [eager]);

  // Clear clip box when switching away from clipcard tool
  useEffect(() => {
    if (activeTool !== 'clipcard') {
      setClipRect(null);
      setClipFinished(false);
    }
  }, [activeTool]);

  useEffect(() => {
    const el = wrapperRef.current;
    onRegisterEl?.(pageNumber, el);
    if (!el || eager) {
      return () => {
        onRegisterEl?.(pageNumber, null);
      };
    }

    const io = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setInView(true);
        }
      },
      { rootMargin: '650px' }
    );
    io.observe(el);
    return () => {
      io.disconnect();
      onRegisterEl?.(pageNumber, null);
    };
  }, [pageNumber, eager, onRegisterEl]);

  // Load saved per-page ink annotations from IndexedDB when entering view
  useEffect(() => {
    if (!inView) return;
    let cancelled = false;
    getPageAnnotation(noteId, pageNumber)
      .then((rec) => {
        if (cancelled) return;
        const loaded = rec?.strokes || [];
        strokesRef.current = loaded;
        typedNotesCacheRef.current = rec?.typedNotes || '';
        setStrokes(loaded);
        setUndoStack([]);
        setRedoStack([]);
      })
      .catch((err) => console.warn('Failed to load page ink:', err));
    return () => {
      cancelled = true;
    };
  }, [noteId, pageNumber, inView]);

  const persistInk = useCallback(
    async (nextStrokes: Stroke[]) => {
      try {
        // Read latest typedNotes so we never clobber edits made in the side pane
        const existing = await getPageAnnotation(noteId, pageNumber);
        const typedNotes = existing?.typedNotes ?? typedNotesCacheRef.current;
        typedNotesCacheRef.current = typedNotes;
        await savePageAnnotation({
          noteId,
          pageNumber,
          strokes: nextStrokes,
          typedNotes,
          updatedAt: Date.now(),
        });
      } catch (err) {
        console.warn('Failed to persist page ink:', err);
      }
    },
    [noteId, pageNumber]
  );

  // Handle Undo / Redo / Clear signals dispatched from the parent toolbar
  useEffect(() => {
    if (!inkActionSignal || inkActionSignal.pageNumber !== pageNumber) return;
    if (inkActionSignal.type === 'undo') {
      if (undoStack.length === 0) return;
      const prev = undoStack[undoStack.length - 1];
      setUndoStack((u) => u.slice(0, -1));
      setRedoStack((r) => [...r, strokesRef.current]);
      strokesRef.current = prev;
      setStrokes(prev);
      void persistInk(prev);
    } else if (inkActionSignal.type === 'redo') {
      if (redoStack.length === 0) return;
      const next = redoStack[redoStack.length - 1];
      setRedoStack((r) => r.slice(0, -1));
      setUndoStack((u) => [...u, strokesRef.current]);
      strokesRef.current = next;
      setStrokes(next);
      void persistInk(next);
    } else if (inkActionSignal.type === 'clear') {
      if (strokesRef.current.length === 0) return;
      setUndoStack((u) => [...u.slice(-24), strokesRef.current]);
      setRedoStack([]);
      strokesRef.current = [];
      setStrokes([]);
      void persistInk([]);
    }
  }, [inkActionSignal]);

  // Render PDF page background canvas and immediately clean up PDFPageProxy / GPU textures on unmount
  useEffect(() => {
    if (sourceFileType !== 'pdf' || !pdfDoc || !inView) return;
    let cancelled = false;

    const cleanupPdfResources = (releaseCanvasMemory: boolean) => {
      if (pdfRenderTaskRef.current) {
        try {
          pdfRenderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        pdfRenderTaskRef.current = null;
      }
      if (pdfPageRef.current) {
        cleanupPdfPageProxy(pdfPageRef.current);
        pdfPageRef.current = null;
      }
      if (releaseCanvasMemory) {
        releasePdfCanvas(pdfCanvasRef.current);
      }
    };

    const renderPdfPage = async () => {
      const canvas = pdfCanvasRef.current;
      if (!canvas) return;

      cleanupPdfResources(false);

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) {
          cleanupPdfPageProxy(page);
          return;
        }
        pdfPageRef.current = page;

        const baseViewport = page.getViewport({ scale: 1 });
        const baseScale = 820 / Math.max(1, baseViewport.width);
        const logicalWidth = Math.round(baseViewport.width * baseScale);
        const logicalHeight = Math.round(baseViewport.height * baseScale);
        const nextDims = { width: logicalWidth, height: logicalHeight };
        setPageDims((prev) =>
          prev.width === nextDims.width && prev.height === nextDims.height ? prev : nextDims
        );
        onBaseDimsResolved?.(pageNumber, nextDims);

        // Render PDF canvas at crisp settled DPI inside the 1x logical shared scaled container
        const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
        const qualityMultiplier = Math.min(2.25, Math.max(1, settledPdfZoom) * dpr);
        const renderViewport = page.getViewport({ scale: baseScale * qualityMultiplier });

        canvas.width = Math.max(1, Math.round(renderViewport.width));
        canvas.height = Math.max(1, Math.round(renderViewport.height));
        canvas.style.width = `${logicalWidth}px`;
        canvas.style.height = `${logicalHeight}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        const task = page.render({ canvasContext: ctx, viewport: renderViewport, canvas });
        pdfRenderTaskRef.current = task;
        await task.promise;
        pdfRenderTaskRef.current = null;

        // Release internal PDF.js page resources once painted to canvas
        cleanupPdfPageProxy(page);
        if (pdfPageRef.current === page) {
          pdfPageRef.current = null;
        }
      } catch (err) {
        const errName = (err as { name?: string })?.name;
        if (!cancelled && errName !== 'RenderingCancelledException') {
          console.warn(`PDF page ${pageNumber} render warning:`, err);
        }
      }
    };

    void renderPdfPage();
    return () => {
      cancelled = true;
      cleanupPdfResources(true);
    };
  }, [sourceFileType, pdfDoc, pageNumber, settledPdfZoom, inView]);

  // Release ink canvas backing memory on unmount so flipping pages stays flat in RAM
  useEffect(() => {
    return () => {
      releasePdfCanvas(committedCanvasRef.current);
      releasePdfCanvas(liveCanvasRef.current);
      liveCtxRef.current = null;
    };
  }, []);

  // Measure unscaled 1x EPUB chapter height so transparent ink canvas matches 1:1 inside shared scaled container
  useEffect(() => {
    if (sourceFileType !== 'epub' || !inView) return;
    const el = epubSurfaceRef.current;
    if (!el) return;

    const updateSize = () => {
      const unzoomedWidth = Math.max(600, Math.round(el.offsetWidth || 820));
      const unzoomedHeight = Math.max(880, Math.round(el.scrollHeight));
      const nextDims = { width: unzoomedWidth, height: unzoomedHeight };
      setPageDims((prev) =>
        prev.width === nextDims.width && prev.height === nextDims.height ? prev : nextDims
      );
      onBaseDimsResolved?.(pageNumber, nextDims);
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sourceFileType, epubChapter, inView, pageNumber, onBaseDimsResolved]);

  const clearLiveLayer = useCallback(() => {
    lastDrawnIndexRef.current = 0;

    const liveCanvas = liveCanvasRef.current;
    const liveCtx = liveCtxRef.current || (liveCanvas ? initLowLatencyContext(liveCanvas, false).ctx : null);
    if (liveCanvas) {
      liveCanvas.style.opacity = '1';
      if (liveCtx) {
        liveCtxRef.current = liveCtx;
        liveCtx.setTransform(1, 0, 0, 1, 0, 0);
        liveCtx.clearRect(0, 0, liveCanvas.width, liveCanvas.height);
      }
    }
  }, []);

  // Redraw bottom committed ink canvas in 1x logical coordinates (scaled seamlessly by shared parent transform)
  const redrawCommittedCanvas = useCallback(() => {
    const committedCanvas = committedCanvasRef.current;
    const liveCanvas = liveCanvasRef.current;
    if (!committedCanvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const pixelW = Math.max(1, Math.round(pageDims.width * dpr));
    const pixelH = Math.max(1, Math.round(pageDims.height * dpr));

    if (committedCanvas.width !== pixelW || committedCanvas.height !== pixelH) {
      committedCanvas.width = pixelW;
      committedCanvas.height = pixelH;
    }

    if (liveCanvas && !isDrawingRef.current) {
      if (liveCanvas.width !== pixelW || liveCanvas.height !== pixelH) {
        liveCanvas.width = pixelW;
        liveCanvas.height = pixelH;
      }
      if (!liveCtxRef.current) {
        liveCtxRef.current = initLowLatencyContext(liveCanvas, false).ctx;
      }
    }

    const ctx = committedCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, committedCanvas.width, committedCanvas.height);
    ctx.scale(dpr, dpr);

    for (const stroke of strokesRef.current) {
      renderSingleStroke(ctx, stroke);
    }
    ctx.restore();
  }, [pageDims.width, pageDims.height]);

  useEffect(() => {
    redrawCommittedCanvas();
  }, [strokes, pageDims, redrawCommittedCanvas]);

  const baseTouchAction =
    activeTool === 'scroll' || (stylusOnly && activeTool !== 'clipcard')
      ? 'pan-x pan-y'
      : 'none';

  // Keep ink overlay touchAction synchronized when mode/tool changes
  useEffect(() => {
    const surface = inkLayerContainerRef.current;
    if (!surface || activePenStrokeRef.current) return;
    surface.style.touchAction = baseTouchAction;
  }, [baseTouchAction]);

  // Android WebView / Samsung S-Pen guard: prevent browser scroll-hijack during active pen strokes
  // while leaving single-finger touch scroll completely untouched in Stylus Only mode.
  useEffect(() => {
    const surface = inkLayerContainerRef.current;
    if (!surface) return;

    const handleNativeTouchMove = (ev: TouchEvent) => {
      if (activePenStrokeRef.current) {
        ev.preventDefault();
        return;
      }
      if (isDrawingRef.current && (!stylusOnly || activeTool === 'clipcard')) {
        ev.preventDefault();
      }
    };

    surface.addEventListener('touchmove', handleNativeTouchMove, { passive: false });
    return () => {
      surface.removeEventListener('touchmove', handleNativeTouchMove);
    };
  }, [stylusOnly, activeTool]);

  // Register synchronous touch-stroke cancellation so two-finger pinch-to-zoom never leaves stray ink dots
  const cancelActiveTouchStroke = useCallback(() => {
    if (activePointerTypeRef.current !== 'touch') return;
    const surface = inkLayerContainerRef.current;
    if (surface && activePointerIdRef.current !== null) {
      try {
        surface.releasePointerCapture(activePointerIdRef.current);
      } catch {
        // ignore
      }
    }
    activePointerIdRef.current = null;
    activePointerTypeRef.current = '';
    isDrawingRef.current = false;
    clipStartRef.current = null;
    currentPointsRef.current = [];
    setClipRect(null);
    setClipFinished(false);
    clearLiveLayer();
  }, [clearLiveLayer]);

  useEffect(() => {
    onRegisterCancelTouchStroke?.(pageNumber, cancelActiveTouchStroke);
    return () => {
      onRegisterCancelTouchStroke?.(pageNumber, null);
    };
  }, [pageNumber, cancelActiveTouchStroke, onRegisterCancelTouchStroke]);

  // Continuous, zero-clearRect incremental live stroke renderer (1x logical coords inside shared scaled container)
  const renderLiveStrokeIncremental = useCallback(() => {
    if (!isDrawingRef.current) return;
    const pts = currentPointsRef.current;
    const liveCanvas = liveCanvasRef.current;
    if (!liveCanvas || pts.length === 0) return;

    if (!liveCtxRef.current) {
      liveCtxRef.current = initLowLatencyContext(liveCanvas, false).ctx;
    }
    const liveCtx = liveCtxRef.current;
    if (!liveCtx || liveCanvas.width <= 0 || liveCanvas.height <= 0) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = dpr;
    const tool = activeTool as StrokeTool;
    const color = tool === 'highlighter' ? highlighterColor : penColor;
    const size = tool === 'highlighter' ? Math.max(14, strokeSize * 4) : strokeSize;
    const settings = activeStylusSettingsRef.current;

    const desiredOpacity = tool === 'highlighter' ? '0.3' : '1';
    if (liveCanvas.style.opacity !== desiredOpacity) {
      liveCanvas.style.opacity = desiredOpacity;
    }

    const alreadyDrawn = lastDrawnIndexRef.current;
    if (alreadyDrawn === 0) {
      liveCtx.save();
      liveCtx.setTransform(scale, 0, 0, scale, 0, 0);
      renderLiveInitialDot(liveCtx, pts[0], tool, color, size, settings, tool === 'highlighter');
      if (pts.length > 1) {
        renderIncrementalStrokeSegments(liveCtx, pts, 1, tool, color, size, settings);
      }
      liveCtx.restore();
      lastDrawnIndexRef.current = pts.length;
    } else if (pts.length > alreadyDrawn) {
      liveCtx.save();
      liveCtx.setTransform(scale, 0, 0, scale, 0, 0);
      renderIncrementalStrokeSegments(
        liveCtx,
        pts,
        Math.max(1, alreadyDrawn),
        tool,
        color,
        size,
        settings
      );
      liveCtx.restore();
      lastDrawnIndexRef.current = pts.length;
    }
  }, [activeTool, highlighterColor, penColor, strokeSize]);

  // Convert viewport clientX/Y into 1x logical page coordinates using the live post-transform DOMRect
  // so ink stays 1:1 aligned at every zoom level (0.5x – 3.0x).
  const toLogicalPoint = (
    clientX: number,
    clientY: number,
    rawPressure: number | undefined,
    pointerType: string,
    rect: DOMRect
  ): StrokePoint => {
    const scaleX = rect.width / Math.max(1, pageDims.width);
    const scaleY = rect.height / Math.max(1, pageDims.height);
    const x = (clientX - rect.left) / Math.max(0.01, scaleX);
    const y = (clientY - rect.top) / Math.max(0.01, scaleY);
    const pressure =
      (pointerType === 'pen' || (pointerType !== 'touch' && typeof rawPressure === 'number' && rawPressure > 0)) &&
      typeof rawPressure === 'number' &&
      Number.isFinite(rawPressure) &&
      rawPressure > 0
        ? Math.min(1, Math.max(0.05, rawPressure))
        : 0.5;
    return {
      x: Number.isFinite(x) ? x : 0,
      y: Number.isFinite(y) ? y : 0,
      pressure,
      t: Date.now(),
    };
  };

  const applyEraserAtPoint = (pt: StrokePoint) => {
    const radius = Math.max(10, strokeSize * 3.5);
    const prev = strokesRef.current;

    if (eraserKind === 'stroke') {
      const hitIds = findHitStrokeIds(prev, pt, radius);
      if (hitIds.size > 0) {
        const next = prev.filter((s) => !hitIds.has(s.id));
        setUndoStack((u) => [...u.slice(-24), prev]);
        setRedoStack([]);
        strokesRef.current = next;
        setStrokes(next);
        void persistInk(next);
      }
    } else {
      const res = erasePartialStrokes(prev, pt, radius);
      if (res.changed) {
        const next = [...res.keptStrokes, ...res.createdStrokes];
        setUndoStack((u) => [...u.slice(-24), prev]);
        setRedoStack([]);
        strokesRef.current = next;
        setStrokes(next);
        void persistInk(next);
      }
    }
  };

  const handlePointerEnter = (e: React.PointerEvent<HTMLDivElement>) => {
    const surface = inkLayerContainerRef.current || e.currentTarget;
    if (!surface || activeTool === 'scroll') return;
    // Samsung S-Pen hover detection: disable browser scroll-hijack while S-Pen nib hovers over canvas
    if (e.pointerType === 'pen') {
      surface.style.touchAction = 'none';
    }
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onActivatePage(pageNumber);
    if (activeTool === 'scroll') return;

    const surface = inkLayerContainerRef.current || e.currentTarget;
    if (!surface) return;

    // Never leave stray ink dots from touch events during or immediately after a 2-finger pinch
    if (
      e.pointerType === 'touch' &&
      (isPinchingRef?.current ||
        (pinchCooldownUntilRef && Date.now() < pinchCooldownUntilRef.current))
    ) {
      return;
    }

    // Stylus-Only mode: allow single-finger touch to pan/scroll smoothly; accept S-Pen (including side button)
    if (stylusOnly && activeTool !== 'clipcard') {
      if (!isAcceptedStylusPointer(e.pointerType, e.pressure)) {
        // Restore pan-x pan-y immediately so single-finger touch scrolls smoothly
        if (!activePenStrokeRef.current) {
          surface.style.touchAction = 'pan-x pan-y';
        }
        return;
      }
    }

    // For mouse only, require primary left button; for S-Pen accept primary & side-button presses
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    const isPenInput = isAcceptedStylusPointer(e.pointerType, e.pressure) && e.pointerType !== 'mouse';
    if (isPenInput) {
      activePenStrokeRef.current = true;
      surface.style.touchAction = 'none';
    }

    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Mobile browsers (Samsung Internet / Chrome) may throw InvalidStateError/NotFoundError
    }
    activePointerIdRef.current = e.pointerId;
    activePointerTypeRef.current = e.pointerType;
    const rect = surface.getBoundingClientRect();
    const pt = toLogicalPoint(e.clientX, e.clientY, e.pressure, e.pointerType, rect);

    if (activeTool === 'clipcard') {
      clipStartRef.current = { x: pt.x, y: pt.y };
      setClipFinished(false);
      setClipRect({ x: pt.x, y: pt.y, width: 1, height: 1 });
      return;
    }

    isDrawingRef.current = true;
    clearLiveLayer();
    activeStylusSettingsRef.current = loadStylusSettings();
    currentPointsRef.current = [pt];

    // Treat S-Pen side-button eraser (button 5 / buttons bit 32) or active eraser tool as erasing
    const isPenSideEraser =
      e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);

    if (activeTool === 'eraser' || isPenSideEraser) {
      applyEraserAtPoint(pt);
    } else {
      renderLiveStrokeIncremental();
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const surface = inkLayerContainerRef.current || e.currentTarget;
    if (!surface) return;

    // While hovering with S-Pen in Stylus-Only mode, keep touchAction='none' so pen down never triggers scroll
    if (activePointerIdRef.current === null) {
      if (e.pointerType === 'pen' && activeTool !== 'scroll') {
        surface.style.touchAction = 'none';
      }
      return;
    }

    if (activePointerIdRef.current !== e.pointerId) return;

    // Abort touch drawing immediately if a second finger started pinching
    if (e.pointerType === 'touch' && isPinchingRef?.current) {
      cancelActiveTouchStroke();
      return;
    }

    const rect = surface.getBoundingClientRect();

    if (activeTool === 'clipcard' && clipStartRef.current) {
      e.preventDefault();
      const pt = toLogicalPoint(e.clientX, e.clientY, e.pressure, e.pointerType, rect);
      const sx = clipStartRef.current.x;
      const sy = clipStartRef.current.y;
      setClipRect({
        x: Math.min(sx, pt.x),
        y: Math.min(sy, pt.y),
        width: Math.abs(pt.x - sx),
        height: Math.abs(pt.y - sy),
      });
      return;
    }

    if (!isDrawingRef.current) return;
    e.preventDefault();

    const isPenSideEraser =
      e.pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);

    if (activeTool === 'eraser' || isPenSideEraser) {
      const pt = toLogicalPoint(e.clientX, e.clientY, e.pressure, e.pointerType, rect);
      applyEraserAtPoint(pt);
      return;
    }

    // Collect validated high-frequency coalesced events & append synchronously onto liveCanvas (zero clearRect)
    const nativeEvt = e.nativeEvent as PointerEvent;
    const samples = extractCoalescedPointerEvents(
      nativeEvt,
      e.clientX,
      e.clientY,
      e.pointerId
    );
    let addedAny = false;
    for (const sEvt of samples) {
      const effType = sEvt.pointerType || e.pointerType;
      const effPressure = typeof sEvt.pressure === 'number' ? sEvt.pressure : e.pressure;
      if (stylusOnly && activeTool !== 'clipcard' && !isAcceptedStylusPointer(effType, effPressure)) {
        continue;
      }
      currentPointsRef.current.push(
        toLogicalPoint(sEvt.clientX, sEvt.clientY, effPressure, effType, rect)
      );
      addedAny = true;
    }

    if (addedAny) {
      renderLiveStrokeIncremental();
    }
  };

  const finishPointerStroke = (e: React.PointerEvent<HTMLDivElement>, wasCancelled: boolean) => {
    const surface = inkLayerContainerRef.current || e.currentTarget;
    if (activePointerIdRef.current !== e.pointerId) {
      if (e.pointerType === 'pen' && surface && !activePenStrokeRef.current) {
        surface.style.touchAction = baseTouchAction;
      }
      return;
    }

    const pointerType = activePointerTypeRef.current || e.pointerType;
    activePointerIdRef.current = null;
    activePointerTypeRef.current = '';
    activePenStrokeRef.current = false;
    if (surface) {
      surface.style.touchAction = baseTouchAction;
    }

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }

    // If a touch stroke was cancelled (e.g. second finger started pinch-to-zoom), discard cleanly without stray dots
    if (wasCancelled && pointerType === 'touch') {
      isDrawingRef.current = false;
      clipStartRef.current = null;
      currentPointsRef.current = [];
      clearLiveLayer();
      return;
    }

    if (activeTool === 'clipcard' && clipStartRef.current) {
      clipStartRef.current = null;
      setClipRect((prev) => {
        if (!prev || prev.width < 18 || prev.height < 18) {
          setClipFinished(false);
          return null;
        }
        setClipFinished(true);
        return prev;
      });
      return;
    }

    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    const isPenSideEraser =
      pointerType === 'pen' && (e.button === 5 || (e.buttons & 32) !== 0);

    if (activeTool === 'eraser' || isPenSideEraser) {
      currentPointsRef.current = [];
      clearLiveLayer();
      return;
    }

    const pts = currentPointsRef.current.map((pt) => ({
      x: Number.isFinite(pt.x) ? pt.x : 0,
      y: Number.isFinite(pt.y) ? pt.y : 0,
      pressure:
        typeof pt.pressure === 'number' && Number.isFinite(pt.pressure) && pt.pressure > 0
          ? pt.pressure
          : 0.5,
      t: Number.isFinite(pt.t) ? pt.t : Date.now(),
    }));
    currentPointsRef.current = [];
    if (pts.length === 0) {
      clearLiveLayer();
      return;
    }

    if (pts.length === 1) {
      pts.push({
        ...pts[0],
        x: pts[0].x + 0.08,
        y: pts[0].y + 0.08,
        t: (pts[0].t ?? Date.now()) + 1,
      });
    }

    const prev = strokesRef.current;

    // Optional Scribble-to-Erase gesture when enabled in Stylus Settings
    if (loadStylusSettings().scribbleToErase && prev.length > 0) {
      try {
        const scribble = detectScribbleToErase(pts, prev);
        if (scribble.isScribble && scribble.hitStrokeIds.size > 0) {
          const next = prev.filter((s) => !scribble.hitStrokeIds.has(s.id));
          setUndoStack((u) => [...u.slice(-24), prev]);
          setRedoStack([]);
          strokesRef.current = next;
          redrawCommittedCanvas();
          clearLiveLayer();
          setStrokes(next);
          void persistInk(next);
          return;
        }
      } catch {
        // Ignore scribble check errors and commit stroke normally
      }
    }

    const committed: Stroke = {
      id: `pstroke-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      noteId,
      points: pts,
      tool: activeTool as StrokeTool,
      color: activeTool === 'highlighter' ? highlighterColor : penColor,
      size: activeTool === 'highlighter' ? Math.max(14, strokeSize * 4) : strokeSize,
      createdAt: Date.now(),
    };

    const next = [...prev, committed];
    strokesRef.current = next;
    redrawCommittedCanvas();
    clearLiveLayer();
    setUndoStack((u) => [...u.slice(-24), prev]);
    setRedoStack([]);
    setStrokes(next);
    void persistInk(next);
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    finishPointerStroke(e, false);
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    finishPointerStroke(e, true);
  };

  const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    // Restore pan-x pan-y when hovering S-Pen leaves the page surface without an active stroke
    if (activePointerIdRef.current === null && !activePenStrokeRef.current) {
      const surface = inkLayerContainerRef.current || e.currentTarget;
      if (surface) {
        surface.style.touchAction = baseTouchAction;
      }
    }
  };

  // Capture cropped PNG snapshot of the selected region (PDF canvas + stylus ink, or EPUB ink + excerpt)
  const handleMakeFlashcardFromClip = () => {
    if (!clipRect || !onCreateFlashcard) return;
    const box = clipRect;
    const exportScale = 2;
    const outW = Math.max(40, Math.min(1200, Math.round(box.width * exportScale)));
    const outH = Math.max(40, Math.min(1200, Math.round(box.height * exportScale)));

    const off = document.createElement('canvas');
    off.width = outW;
    off.height = outH;
    const ctx = off.getContext('2d');
    let snapshotDataUrl: string | undefined;

    if (ctx) {
      // Fill paper background
      ctx.fillStyle =
        sourceFileType === 'pdf'
          ? '#ffffff'
          : epubPaper === 'dark'
          ? '#14161A'
          : epubPaper === 'sepia'
          ? '#F4ECD8'
          : '#ffffff';
      ctx.fillRect(0, 0, outW, outH);

      // Composite rendered PDF page slice
      if (sourceFileType === 'pdf' && pdfCanvasRef.current && pdfCanvasRef.current.width > 0) {
        const pdfCanvas = pdfCanvasRef.current;
        const scaleX = pdfCanvas.width / pageDims.width;
        const scaleY = pdfCanvas.height / pageDims.height;
        ctx.drawImage(
          pdfCanvas,
          box.x * scaleX,
          box.y * scaleY,
          box.width * scaleX,
          box.height * scaleY,
          0,
          0,
          outW,
          outH
        );
      }

      // Composite transparent ink overlay strokes inside the clipped box
      ctx.save();
      ctx.scale(outW / Math.max(1, box.width), outH / Math.max(1, box.height));
      ctx.translate(-box.x, -box.y);
      for (const stroke of strokesRef.current) {
        renderSingleStroke(ctx, stroke);
      }
      ctx.restore();

      snapshotDataUrl = off.toDataURL('image/png');
    }

    const epubExcerpt =
      sourceFileType === 'epub' && epubChapter
        ? `${epubChapter.title}`
        : undefined;

    const sourceRef: FlashcardSourceRef = {
      noteId,
      noteTitle,
      pageNumber,
      boundingBox: {
        x: Math.round(box.x),
        y: Math.round(box.y),
        width: Math.round(box.width),
        height: Math.round(box.height),
      },
      kind: sourceFileType,
      excerpt: epubExcerpt,
    };

    onCreateFlashcard({
      text: epubExcerpt,
      imageDataUrl: snapshotDataUrl,
      sourceRef,
    });
    setClipRect(null);
    setClipFinished(false);
  };

  const handleEpubSelectionCapture = () => {
    const sel = window.getSelection()?.toString().replace(/\s+/g, ' ').trim();
    if (sel && sel.length >= 2) {
      onTextSelectionCapture?.(sel, pageNumber);
    }
  };

  const epubSurfaceClass =
    epubPaper === 'light'
      ? 'bg-white text-zinc-900'
      : epubPaper === 'sepia'
      ? 'bg-[#F4ECD8] text-[#3d2e1e]'
      : 'bg-[#14161A] text-zinc-100';

  const scaledWidth = Math.round(pageDims.width * zoom);
  const scaledHeight = Math.round(pageDims.height * zoom);

  return (
    <div
      ref={wrapperRef}
      data-doc-page={pageNumber}
      onPointerDown={() => onActivatePage(pageNumber)}
      style={{ overflowAnchor: 'none' }}
      className={`relative mx-auto flex flex-col items-center flex-shrink-0 ${
        snapCenter ? 'snap-center' : ''
      } ${
        pulseWholePage
          ? 'ring-4 ring-amber-400 rounded-2xl shadow-[0_0_32px_rgba(251,191,36,0.5)]'
          : ''
      }`}
    >
      {/* Outer zoom-sized layout box so scrollbars & scrollWidth/scrollHeight match zoomed page 1:1 */}
      <div
        className={`relative shadow-sm rounded-xl overflow-hidden border ${
          isActivePage ? 'border-brand-500/50' : 'border-zinc-800'
        }`}
        style={{
          width: `${scaledWidth}px`,
          height: `${scaledHeight}px`,
          minHeight: `${scaledHeight}px`,
          overflowAnchor: 'none',
        }}
      >
        {/* Single shared scaled container wrapping BOTH the document page and the S-Pen ink overlay */}
        <div
          style={{
            width: `${pageDims.width}px`,
            height: `${pageDims.height}px`,
            transform: `scale(${zoom})`,
            transformOrigin: 'top left',
            willChange: 'transform',
          }}
          className="relative"
        >
          {/* Layer 1: Underlying Document Page (Read-Only Source Blob in 1x logical coordinates) */}
          {sourceFileType === 'pdf' ? (
            <canvas
              ref={pdfCanvasRef}
              style={{
                width: `${pageDims.width}px`,
                height: `${pageDims.height}px`,
              }}
              className="block bg-white"
            />
          ) : (
            <div
              ref={epubSurfaceRef}
              onMouseUp={handleEpubSelectionCapture}
              onTouchEnd={handleEpubSelectionCapture}
              className={`${epubSurfaceClass} p-8 sm:p-10 select-text transition-colors`}
              style={{
                width: `${pageDims.width}px`,
                minHeight: `${pageDims.height}px`,
              }}
            >
              {epubChapter ? (
                <>
                  <div className="pb-3 mb-5 border-b border-current/15">
                    <div className="text-[11px] font-mono uppercase tracking-wider opacity-60">
                      Chapter {pageNumber} of {totalPages}
                    </div>
                    <h2 className="text-xl font-bold mt-0.5">{epubChapter.title}</h2>
                  </div>
                  <article
                    className="epub-prose leading-relaxed font-serif text-[15px]"
                    dangerouslySetInnerHTML={{ __html: epubChapter.html }}
                  />
                </>
              ) : (
                <p className="text-xs opacity-60">No readable chapter found on this page.</p>
              )}
            </div>
          )}

          {/* Layer 2: Dual-Layer Interactive S-Pen Ink Surface (always pointer-events: auto for drawing tools) */}
          <div
            ref={inkLayerContainerRef}
            onPointerEnter={handlePointerEnter}
            onPointerDown={handlePointerDown}
            onPointerMove={handlePointerMove}
            onPointerUp={handlePointerUp}
            onPointerCancel={handlePointerCancel}
            onPointerLeave={handlePointerLeave}
            onContextMenu={(e) => {
              if (activeTool !== 'scroll') e.preventDefault();
            }}
            style={{
              width: `${pageDims.width}px`,
              height: `${pageDims.height}px`,
              touchAction: baseTouchAction,
              userSelect: 'none',
              WebkitUserSelect: 'none',
              pointerEvents: activeTool === 'scroll' ? 'none' : 'auto',
            }}
            className="absolute inset-0 z-10 cursor-crosshair"
          >
            <canvas
              ref={committedCanvasRef}
              style={{
                width: `${pageDims.width}px`,
                height: `${pageDims.height}px`,
                pointerEvents: 'none',
                touchAction: 'none',
              }}
              className="absolute inset-0 pointer-events-none touch-none"
            />
            <canvas
              ref={liveCanvasRef}
              style={{
                width: `${pageDims.width}px`,
                height: `${pageDims.height}px`,
                pointerEvents: 'none',
                touchAction: 'none',
              }}
              className="absolute inset-0 pointer-events-none touch-none"
            />
          </div>

          {/* Layer 3: Clip-Region-to-Card Selection Box & Floating Action (1x logical coordinates) */}
          {clipRect && (
            <div
              className="absolute z-30 border-2 border-dashed border-brand-400 bg-brand-500/15 rounded-lg pointer-events-none"
              style={{
                left: `${clipRect.x}px`,
                top: `${clipRect.y}px`,
                width: `${Math.max(4, clipRect.width)}px`,
                height: `${Math.max(4, clipRect.height)}px`,
              }}
            >
              {clipFinished && onCreateFlashcard && (
                <div
                  className="absolute -bottom-11 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-xl bg-black/90 border border-brand-400/60 shadow-2xl pointer-events-auto whitespace-nowrap"
                  style={{
                    transform: `translateX(-50%) scale(${Math.min(1.4, Math.max(0.6, 1 / Math.max(0.5, zoom)))})`,
                    transformOrigin: 'top center',
                  }}
                  onPointerDown={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    onClick={handleMakeFlashcardFromClip}
                    className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Make Flashcard</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setClipRect(null);
                      setClipFinished(false);
                    }}
                    className="p-1 rounded-lg text-zinc-400 hover:text-white"
                    title="Cancel selection"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
            </div>
          )}

          {/* Layer 4: Jump-Back Animated Highlight Outline (1x logical coordinates) */}
          {highlightBox && (
            <div
              className="absolute z-30 border-2 border-amber-400 bg-amber-400/20 rounded-xl pointer-events-none animate-pulse shadow-[0_0_26px_rgba(251,191,36,0.65)]"
              style={{
                left: `${highlightBox.x}px`,
                top: `${highlightBox.y}px`,
                width: `${Math.max(24, highlightBox.width)}px`,
                height: `${Math.max(24, highlightBox.height)}px`,
              }}
            />
          )}
        </div>

        {/* Subtle Page Badge (stays crisp at 1x outside scaled inner container) */}
        <div className="absolute bottom-2 right-2 z-20 px-2 py-0.5 rounded-md bg-black/65 text-[10px] font-mono text-zinc-200 pointer-events-none">
          {sourceFileType === 'epub' ? 'Ch' : 'p.'} {pageNumber}/{totalPages} · {strokes.length}{' '}
          ink stroke{strokes.length === 1 ? '' : 's'}
        </div>
      </div>
    </div>
  );
};
