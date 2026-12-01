import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { Layers, X } from 'lucide-react';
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
  renderPredictedStrokeTip,
  renderSingleStroke,
} from '../utils/inkRenderer';
import { initLowLatencyContext } from '../utils/stylusProcessing';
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
  onActivatePage: (pageNumber: number) => void;
  onRegisterEl?: (pageNumber: number, el: HTMLDivElement | null) => void;
  onInkStatsChange?: (pageNumber: number, stats: { strokeCount: number; canUndo: boolean; canRedo: boolean }) => void;
  onCreateFlashcard?: (draft: QuickCardDraft) => void;
  onTextSelectionCapture?: (text: string, pageNumber: number) => void;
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
  onActivatePage,
  onRegisterEl,
  onInkStatsChange,
  onCreateFlashcard,
  onTextSelectionCapture,
}) => {
  const wrapperRef = useRef<HTMLDivElement | null>(null);
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const pdfRenderTaskRef = useRef<RenderTask | null>(null);
  const epubSurfaceRef = useRef<HTMLDivElement | null>(null);
  const inkLayerContainerRef = useRef<HTMLDivElement | null>(null);
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const liveCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const predictedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const predictedCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const lastDrawnIndexRef = useRef<number>(0);
  const predictedDirtyRectRef = useRef<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const highlighterDirtyRectRef = useRef<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);
  const activeStylusSettingsRef = useRef<StylusHandwritingSettings>(loadStylusSettings());

  const [inView, setInView] = useState(eager);
  const [pageDims, setPageDims] = useState<{ width: number; height: number }>({
    width: 820,
    height: 1060,
  });

  // Per-page strokes + undo/redo
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const [undoStack, setUndoStack] = useState<Stroke[][]>([]);
  const [redoStack, setRedoStack] = useState<Stroke[][]>([]);
  const strokesRef = useRef<Stroke[]>([]);
  const typedNotesCacheRef = useRef<string>('');

  // Drawing & clip-region refs/state (zero React setState during pointermove)
  const isDrawingRef = useRef(false);
  const activePointerIdRef = useRef<number | null>(null);
  const currentPointsRef = useRef<StrokePoint[]>([]);
  const clipStartRef = useRef<{ x: number; y: number } | null>(null);
  const [clipRect, setClipRect] = useState<FlashcardBoundingBox | null>(null);
  const [clipFinished, setClipFinished] = useState(false);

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
    if (!el) return;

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
  }, [pageNumber, onRegisterEl]);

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

  // Render PDF page background canvas
  useEffect(() => {
    if (sourceFileType !== 'pdf' || !pdfDoc || !inView) return;
    let cancelled = false;

    const renderPdfPage = async () => {
      const canvas = pdfCanvasRef.current;
      if (!canvas) return;

      if (pdfRenderTaskRef.current) {
        try {
          pdfRenderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }

      try {
        const page = await pdfDoc.getPage(pageNumber);
        if (cancelled) return;

        const baseViewport = page.getViewport({ scale: 1 });
        const baseScale = 820 / Math.max(1, baseViewport.width);
        const logicalWidth = Math.round(baseViewport.width * baseScale);
        const logicalHeight = Math.round(baseViewport.height * baseScale);
        setPageDims({ width: logicalWidth, height: logicalHeight });

        const dpr = Math.min(window.devicePixelRatio || 1, 2);
        const renderViewport = page.getViewport({ scale: baseScale * zoom * dpr });

        canvas.width = Math.round(renderViewport.width);
        canvas.height = Math.round(renderViewport.height);
        canvas.style.width = `${Math.round(logicalWidth * zoom)}px`;
        canvas.style.height = `${Math.round(logicalHeight * zoom)}px`;

        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        ctx.save();
        ctx.fillStyle = '#ffffff';
        ctx.fillRect(0, 0, canvas.width, canvas.height);
        ctx.restore();

        const task = page.render({ canvasContext: ctx, viewport: renderViewport, canvas });
        pdfRenderTaskRef.current = task;
        await task.promise;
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
    };
  }, [sourceFileType, pdfDoc, pageNumber, zoom, inView]);

  // Measure EPUB chapter height so transparent ink canvas matches 1:1
  useEffect(() => {
    if (sourceFileType !== 'epub' || !inView) return;
    const el = epubSurfaceRef.current;
    if (!el) return;

    const updateSize = () => {
      const rect = el.getBoundingClientRect();
      const unzoomedWidth = Math.max(600, Math.round(rect.width / Math.max(0.25, zoom)));
      const unzoomedHeight = Math.max(880, Math.round(el.scrollHeight));
      setPageDims({ width: unzoomedWidth, height: unzoomedHeight });
    };

    updateSize();
    const ro = new ResizeObserver(updateSize);
    ro.observe(el);
    return () => ro.disconnect();
  }, [sourceFileType, epubChapter, zoom, inView]);

  const clearLiveLayer = useCallback(() => {
    inkLayerContainerRef.current?.parentElement?.classList.remove('stylus-active-drawing');
    lastDrawnIndexRef.current = 0;
    predictedDirtyRectRef.current = null;
    highlighterDirtyRectRef.current = null;

    const liveCanvas = liveCanvasRef.current;
    const liveCtx = liveCtxRef.current || (liveCanvas ? initLowLatencyContext(liveCanvas).ctx : null);
    if (liveCanvas && liveCtx) {
      liveCtxRef.current = liveCtx;
      liveCtx.setTransform(1, 0, 0, 1, 0, 0);
      liveCtx.clearRect(0, 0, liveCanvas.width, liveCanvas.height);
    }

    const predCanvas = predictedCanvasRef.current;
    const predCtx = predictedCtxRef.current || (predCanvas ? initLowLatencyContext(predCanvas).ctx : null);
    if (predCanvas && predCtx) {
      predictedCtxRef.current = predCtx;
      predCtx.setTransform(1, 0, 0, 1, 0, 0);
      predCtx.clearRect(0, 0, predCanvas.width, predCanvas.height);
    }
  }, []);

  // Redraw bottom committed ink canvas ONLY on commit, undo/redo, erase, page resize, or zoom change
  const redrawCommittedCanvas = useCallback(() => {
    const committedCanvas = committedCanvasRef.current;
    const liveCanvas = liveCanvasRef.current;
    const predCanvas = predictedCanvasRef.current;
    if (!committedCanvas) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const cssW = Math.round(pageDims.width * zoom);
    const cssH = Math.round(pageDims.height * zoom);
    const pixelW = Math.max(1, Math.round(cssW * dpr));
    const pixelH = Math.max(1, Math.round(cssH * dpr));

    if (committedCanvas.width !== pixelW || committedCanvas.height !== pixelH) {
      committedCanvas.width = pixelW;
      committedCanvas.height = pixelH;
    }

    if (liveCanvas) {
      if (liveCanvas.width !== pixelW || liveCanvas.height !== pixelH) {
        liveCanvas.width = pixelW;
        liveCanvas.height = pixelH;
      }
      if (!liveCtxRef.current) {
        liveCtxRef.current = initLowLatencyContext(liveCanvas).ctx;
      }
    }

    if (predCanvas) {
      if (predCanvas.width !== pixelW || predCanvas.height !== pixelH) {
        predCanvas.width = pixelW;
        predCanvas.height = pixelH;
      }
      if (!predictedCtxRef.current) {
        predictedCtxRef.current = initLowLatencyContext(predCanvas).ctx;
      }
    }

    const ctx = committedCanvas.getContext('2d');
    if (!ctx) return;

    ctx.save();
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, committedCanvas.width, committedCanvas.height);
    ctx.scale(zoom * dpr, zoom * dpr);

    for (const stroke of strokesRef.current) {
      renderSingleStroke(ctx, stroke);
    }
    ctx.restore();
  }, [pageDims.width, pageDims.height, zoom]);

  useEffect(() => {
    redrawCommittedCanvas();
  }, [strokes, pageDims, zoom, redrawCommittedCanvas]);

  // Synchronous direct-to-canvas incremental live stroke renderer (invoked directly in pointerdown/pointermove)
  const renderLiveStrokeIncremental = useCallback(
    (predicted: StrokePoint[] = []) => {
      if (!isDrawingRef.current) return;
      const pts = currentPointsRef.current;
      const liveCanvas = liveCanvasRef.current;
      if (!liveCanvas || pts.length === 0) return;

      if (!liveCtxRef.current) {
        liveCtxRef.current = initLowLatencyContext(liveCanvas).ctx;
      }
      const liveCtx = liveCtxRef.current;
      if (!liveCtx || liveCanvas.width <= 0 || liveCanvas.height <= 0) return;

      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      const scale = zoom * dpr;
      const tool = activeTool as StrokeTool;
      const color = tool === 'highlighter' ? highlighterColor : penColor;
      const size = tool === 'highlighter' ? Math.max(14, strokeSize * 4) : strokeSize;
      const settings = activeStylusSettingsRef.current;

      // Semi-transparent highlighter: clear ONLY the tight previous bounding box (never full canvas)
      if (tool === 'highlighter') {
        const prevRect = highlighterDirtyRectRef.current;
        if (prevRect) {
          liveCtx.setTransform(1, 0, 0, 1, 0, 0);
          liveCtx.clearRect(prevRect.x, prevRect.y, prevRect.w, prevRect.h);
        }

        liveCtx.save();
        liveCtx.setTransform(scale, 0, 0, scale, 0, 0);
        if (pts.length === 1) {
          renderLiveInitialDot(liveCtx, pts[0], 'highlighter', color, size, settings);
        } else {
          renderSingleStroke(
            liveCtx,
            { points: pts, tool: 'highlighter', color, size },
            { taperEnd: false, stylusSettings: settings }
          );
          if (predicted.length > 0) {
            renderPredictedStrokeTip(liveCtx, pts, predicted, 'highlighter', color, size, settings);
          }
        }
        liveCtx.restore();

        let minX = pts[0].x;
        let maxX = pts[0].x;
        let minY = pts[0].y;
        let maxY = pts[0].y;
        for (let i = 1; i < pts.length; i++) {
          const p = pts[i];
          if (p.x < minX) minX = p.x;
          if (p.x > maxX) maxX = p.x;
          if (p.y < minY) minY = p.y;
          if (p.y > maxY) maxY = p.y;
        }
        for (let i = 0; i < predicted.length; i++) {
          const pp = predicted[i];
          if (pp.x < minX) minX = pp.x;
          if (pp.x > maxX) maxX = pp.x;
          if (pp.y < minY) minY = pp.y;
          if (pp.y > maxY) maxY = pp.y;
        }
        const padPx = Math.ceil((size * 2.5 + 14) * scale);
        const rx = Math.max(0, Math.floor(minX * scale) - padPx);
        const ry = Math.max(0, Math.floor(minY * scale) - padPx);
        const rx2 = Math.min(liveCanvas.width, Math.ceil(maxX * scale) + padPx);
        const ry2 = Math.min(liveCanvas.height, Math.ceil(maxY * scale) + padPx);
        highlighterDirtyRectRef.current =
          rx2 > rx && ry2 > ry ? { x: rx, y: ry, w: rx2 - rx, h: ry2 - ry } : null;
        lastDrawnIndexRef.current = pts.length;
        return;
      }

      // 1. Clear ONLY the previous ephemeral tip dirty rect on predictedCanvasRef (zero GPU readbacks)
      const predCanvas = predictedCanvasRef.current;
      if (predCanvas && !predictedCtxRef.current) {
        predictedCtxRef.current = initLowLatencyContext(predCanvas).ctx;
      }
      const predCtx = predictedCtxRef.current;
      const prevDirty = predictedDirtyRectRef.current;
      if (predCtx && prevDirty) {
        predCtx.setTransform(1, 0, 0, 1, 0, 0);
        predCtx.clearRect(prevDirty.x, prevDirty.y, prevDirty.w, prevDirty.h);
        predictedDirtyRectRef.current = null;
      }

      // 2. Draw ONLY newly arrived real coalesced segments directly onto the live canvas
      if (pts.length === 1 && lastDrawnIndexRef.current === 0) {
        liveCtx.save();
        liveCtx.setTransform(scale, 0, 0, scale, 0, 0);
        renderLiveInitialDot(liveCtx, pts[0], tool, color, size, settings);
        liveCtx.restore();
        lastDrawnIndexRef.current = 1;
      } else {
        const startIdx = Math.max(1, lastDrawnIndexRef.current);
        if (pts.length > startIdx) {
          liveCtx.save();
          liveCtx.setTransform(scale, 0, 0, scale, 0, 0);
          renderIncrementalStrokeSegments(liveCtx, pts, startIdx, tool, color, size, settings);
          liveCtx.restore();
          lastDrawnIndexRef.current = pts.length;
        }
      }

      // 3. Render final real half-segment + OS predicted lookahead on ephemeral predictedCanvasRef
      if (predCanvas && predCtx && (pts.length >= 2 || predicted.length > 0)) {
        const lastReal = pts[pts.length - 1];
        const prevReal = pts.length >= 2 ? pts[pts.length - 2] : lastReal;
        const anchorX = (prevReal.x + lastReal.x) * 0.5;
        const anchorY = (prevReal.y + lastReal.y) * 0.5;

        let minX = Math.min(anchorX, lastReal.x);
        let maxX = Math.max(anchorX, lastReal.x);
        let minY = Math.min(anchorY, lastReal.y);
        let maxY = Math.max(anchorY, lastReal.y);
        for (let i = 0; i < predicted.length; i++) {
          const pp = predicted[i];
          if (pp.x < minX) minX = pp.x;
          if (pp.x > maxX) maxX = pp.x;
          if (pp.y < minY) minY = pp.y;
          if (pp.y > maxY) maxY = pp.y;
        }

        const padPx = Math.ceil((size * 3.5 + 14) * scale);
        const rx = Math.max(0, Math.floor(minX * scale) - padPx);
        const ry = Math.max(0, Math.floor(minY * scale) - padPx);
        const rx2 = Math.min(predCanvas.width, Math.ceil(maxX * scale) + padPx);
        const ry2 = Math.min(predCanvas.height, Math.ceil(maxY * scale) + padPx);
        if (rx2 > rx && ry2 > ry) {
          predictedDirtyRectRef.current = { x: rx, y: ry, w: rx2 - rx, h: ry2 - ry };
        }

        predCtx.save();
        predCtx.setTransform(scale, 0, 0, scale, 0, 0);
        renderPredictedStrokeTip(predCtx, pts, predicted, tool, color, size, settings);
        predCtx.restore();
      }
    },
    [activeTool, highlighterColor, penColor, strokeSize, zoom]
  );

  const toLogicalPoint = (
    clientX: number,
    clientY: number,
    rawPressure: number | undefined,
    pointerType: string,
    rect: DOMRect
  ): StrokePoint => {
    const x = (clientX - rect.left) / Math.max(0.1, zoom);
    const y = (clientY - rect.top) / Math.max(0.1, zoom);
    const pressure =
      pointerType === 'pen' &&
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

  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    onActivatePage(pageNumber);
    if (activeTool === 'scroll') return;
    if (stylusOnly && activeTool !== 'clipcard' && e.pointerType === 'touch') return;
    if (e.button !== 0 && e.pointerType === 'mouse') return;

    const surface = inkLayerContainerRef.current || e.currentTarget;
    if (!surface) return;

    e.preventDefault();
    try {
      surface.setPointerCapture(e.pointerId);
    } catch {
      // Mobile browsers (Samsung Internet / Chrome) may throw InvalidStateError/NotFoundError
    }
    activePointerIdRef.current = e.pointerId;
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

    if (activeTool === 'eraser') {
      applyEraserAtPoint(pt);
    } else {
      inkLayerContainerRef.current?.parentElement?.classList.add('stylus-active-drawing');
      renderLiveStrokeIncremental([]);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    const surface = inkLayerContainerRef.current || e.currentTarget;
    if (!surface) return;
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

    if (activeTool === 'eraser') {
      const pt = toLogicalPoint(e.clientX, e.clientY, e.pressure, e.pointerType, rect);
      applyEraserAtPoint(pt);
      return;
    }

    // Collect high-frequency coalesced events directly & draw synchronously onto the desynchronized live canvas
    const nativeEvt = e.nativeEvent as PointerEvent;
    let rawCoalesced: PointerEvent[] = [];
    try {
      if (typeof nativeEvt.getCoalescedEvents === 'function') {
        rawCoalesced = nativeEvt.getCoalescedEvents() || [];
      }
    } catch {
      rawCoalesced = [];
    }
    const samples = rawCoalesced.length > 0 ? rawCoalesced : [nativeEvt];
    let addedAny = false;
    for (const sEvt of samples) {
      const effType = sEvt.pointerType || e.pointerType;
      if (stylusOnly && effType === 'touch') continue;
      currentPointsRef.current.push(
        toLogicalPoint(sEvt.clientX, sEvt.clientY, sEvt.pressure, effType, rect)
      );
      addedAny = true;
    }

    // Collect ephemeral 1-frame predicted events (never saved)
    const predictedPts: StrokePoint[] = [];
    try {
      if (typeof nativeEvt.getPredictedEvents === 'function') {
        const rawPredicted = nativeEvt.getPredictedEvents() || [];
        for (const pEvt of rawPredicted) {
          predictedPts.push(
            toLogicalPoint(
              pEvt.clientX,
              pEvt.clientY,
              pEvt.pressure,
              pEvt.pointerType || e.pointerType,
              rect
            )
          );
        }
      }
    } catch {
      // Ignore partial Pointer Events Level 3 implementations
    }

    if (addedAny || predictedPts.length > 0) {
      renderLiveStrokeIncremental(predictedPts);
    }
  };

  const handlePointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (activePointerIdRef.current !== e.pointerId) return;
    activePointerIdRef.current = null;
    const surface = inkLayerContainerRef.current || e.currentTarget;
    try {
      surface.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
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
    inkLayerContainerRef.current?.parentElement?.classList.remove('stylus-active-drawing');

    if (activeTool === 'eraser') {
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

  const handlePointerLeave = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    const surface = inkLayerContainerRef.current || e.currentTarget;
    let captured = false;
    try {
      captured = surface.hasPointerCapture(e.pointerId);
    } catch {
      captured = false;
    }
    if (!captured) {
      handlePointerUp(e);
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

  const cssWidth = Math.round(pageDims.width * zoom);
  const cssHeight = Math.round(pageDims.height * zoom);

  return (
    <div
      ref={wrapperRef}
      data-doc-page={pageNumber}
      onPointerDown={() => onActivatePage(pageNumber)}
      className={`relative flex flex-col items-center flex-shrink-0 snap-center transition-all ${
        pulseWholePage
          ? 'ring-4 ring-amber-400 rounded-2xl shadow-[0_0_32px_rgba(251,191,36,0.5)]'
          : ''
      }`}
    >
      <div
        className={`relative shadow-sm rounded-xl overflow-hidden border ${
          isActivePage ? 'border-brand-500/50' : 'border-zinc-800'
        }`}
        style={{
          width: `${cssWidth}px`,
          minHeight: `${cssHeight}px`,
        }}
      >
        {/* Layer 1: Underlying Document Page (Read-Only Source Blob) */}
        {sourceFileType === 'pdf' ? (
          <canvas ref={pdfCanvasRef} className="block bg-white" />
        ) : (
          <div
            ref={epubSurfaceRef}
            onMouseUp={handleEpubSelectionCapture}
            onTouchEnd={handleEpubSelectionCapture}
            className={`${epubSurfaceClass} p-8 sm:p-10 select-text transition-colors`}
            style={{
              width: `${pageDims.width}px`,
              transform: `scale(${zoom})`,
              transformOrigin: 'top left',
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

        {/* Layer 2: Dual-Layer Interactive Stylus Ink Surface (committedCanvasRef + desynchronized liveCanvasRef) */}
        <div
          ref={inkLayerContainerRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerUp}
          onPointerLeave={handlePointerLeave}
          style={{
            width: `${cssWidth}px`,
            height: `${cssHeight}px`,
            touchAction:
              activeTool === 'scroll' || (stylusOnly && activeTool !== 'clipcard')
                ? 'pan-x pan-y'
                : 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
            pointerEvents: activeTool === 'scroll' ? 'none' : 'auto',
          }}
          className="absolute inset-0 z-10 cursor-crosshair"
        >
          <canvas
            ref={committedCanvasRef}
            style={{
              width: `${cssWidth}px`,
              height: `${cssHeight}px`,
              pointerEvents: 'none',
            }}
            className="absolute inset-0 pointer-events-none"
          />
          <canvas
            ref={liveCanvasRef}
            style={{
              width: `${cssWidth}px`,
              height: `${cssHeight}px`,
              pointerEvents: 'none',
            }}
            className="absolute inset-0 pointer-events-none"
          />
          <canvas
            ref={predictedCanvasRef}
            style={{
              width: `${cssWidth}px`,
              height: `${cssHeight}px`,
              pointerEvents: 'none',
            }}
            className="absolute inset-0 pointer-events-none"
          />
        </div>

        {/* Layer 3: Clip-Region-to-Card Selection Box & Floating Action */}
        {clipRect && (
          <div
            className="absolute z-30 border-2 border-dashed border-brand-400 bg-brand-500/15 rounded-lg pointer-events-none"
            style={{
              left: `${clipRect.x * zoom}px`,
              top: `${clipRect.y * zoom}px`,
              width: `${Math.max(4, clipRect.width * zoom)}px`,
              height: `${Math.max(4, clipRect.height * zoom)}px`,
            }}
          >
            {clipFinished && onCreateFlashcard && (
              <div
                className="absolute -bottom-11 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-xl bg-black/90 border border-brand-400/60 shadow-2xl pointer-events-auto whitespace-nowrap"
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

        {/* Layer 4: Jump-Back Animated Highlight Outline */}
        {highlightBox && (
          <div
            className="absolute z-30 border-2 border-amber-400 bg-amber-400/20 rounded-xl pointer-events-none animate-pulse shadow-[0_0_26px_rgba(251,191,36,0.65)]"
            style={{
              left: `${highlightBox.x * zoom}px`,
              top: `${highlightBox.y * zoom}px`,
              width: `${Math.max(24, highlightBox.width * zoom)}px`,
              height: `${Math.max(24, highlightBox.height * zoom)}px`,
            }}
          />
        )}

        {/* Subtle Page Badge */}
        <div className="absolute bottom-2 right-2 z-20 px-2 py-0.5 rounded-md bg-black/65 text-[10px] font-mono text-zinc-200 pointer-events-none">
          {sourceFileType === 'epub' ? 'Ch' : 'p.'} {pageNumber}/{totalPages} · {strokes.length}{' '}
          ink stroke{strokes.length === 1 ? '' : 's'}
        </div>
      </div>
    </div>
  );
};
