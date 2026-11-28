import React, { useRef, useState, useEffect, useCallback } from 'react';
import {
  PenLine,
  PenTool,
  Pencil,
  Highlighter,
  Eraser,
  Undo2,
  Redo2,
  Trash2,
  Grid,
  AlignJustify,
  Square,
  CircleDot,
  Download,
  Eye,
  EyeOff,
  RotateCcw,
  ShieldCheck,
  FileText,
  Infinity as InfinityIcon,
  Plus,
  Minus,
  ChevronUp,
  ChevronDown,
  FilePlus,
  Lasso,
  Copy,
  X,
} from 'lucide-react';
import { db } from '../db';
import type {
  HideTapeRegion,
  NoteCanvasMode,
  NotePageBackground,
  NotePageSize,
  NotePaperType,
  Stroke,
  StrokePoint,
  StrokeTool,
} from '../types';
import {
  getStrokeBoundingBox,
  getViewportBounds,
  intersectsBoundingBox,
  screenToWorld,
  type CameraState,
} from '../utils/canvasGeometry';
import { renderSingleStroke, smoothIncomingPoint } from '../utils/inkRenderer';
import { loadHideTapeBoxes, syncHideTapeBoxesToSM2 } from '../utils/hideTapeSync';
import {
  getPageBackgroundColors,
  getPageRect,
  PAGE_DIMENSIONS,
  PAGE_GAP,
  PAGE_TOP_MARGIN,
} from '../utils/noteDefaults';
import {
  clampPointToRect,
  doesSegmentIntersectStroke,
  findContainingPageRect,
  getStrokesSelectionBounds,
  isStrokeSelectedByLasso,
  translateStroke,
  type PageRect,
} from '../utils/lassoGeometry';
import { saveDataUrlToDevice } from '../utils/nativeBridge';
import {
  HideTapeOverlay,
  type HideTapeInteractionMode,
} from '../components/HideTapeOverlay';
import { ColorWheelPicker, type ColorTargetGroup } from '../components/ColorWheelPicker';

interface StylusCanvasProps {
  noteId: string;
  paperType: NotePaperType;
  onChangePaperType: (type: NotePaperType) => void;
  canvasMode?: NoteCanvasMode;
  onChangeCanvasMode?: (mode: NoteCanvasMode) => void;
  pageCount?: number;
  onChangePageCount?: (count: number) => void;
  pageSize?: NotePageSize;
  onChangePageSize?: (size: NotePageSize) => void;
  pageBackground?: NotePageBackground;
  onChangePageBackground?: (bg: NotePageBackground) => void;
  onRequestNewNote?: () => void;
}

type CanvasTool =
  | 'ballpoint'
  | 'fountain'
  | 'pencil'
  | 'highlighter'
  | 'eraser'
  | 'lasso'
  | 'hidetape';

type EraserMode = 'partial' | 'stroke';

type CanvasHistoryEntry =
  | { type: 'add'; strokes: Stroke[] }
  | { type: 'remove'; strokes: Stroke[] }
  | { type: 'replace'; before: Stroke[]; after: Stroke[] };

const DEFAULT_INK_COLOR = '#06b6d4';
const DEFAULT_HIGHLIGHTER_COLOR = '#facc15';

const DEFAULT_INK_SWATCHES = [
  '#fafafa',
  '#06b6d4',
  '#8b5cf6',
  '#10b981',
  '#f59e0b',
  '#f43f5e',
];

const DEFAULT_HIGHLIGHTER_SWATCHES = [
  '#facc15',
  '#4ade80',
  '#38bdf8',
  '#f472b6',
  '#fb923c',
  '#a78bfa',
];

const LS_STYLUS_ONLY = 'studyfey_stylus_only';
const LS_ERASER_MODE = 'studyfey_eraser_mode';
const LS_INK_COLOR = 'studyfey_ink_color';
const LS_HIGHLIGHTER_COLOR = 'studyfey_highlighter_color';
const LS_INK_SWATCHES = 'studyfey_ink_swatches';
const LS_HIGHLIGHTER_SWATCHES = 'studyfey_highlighter_swatches';

function loadSavedSwatches(key: string, fallback: string[]): string[] {
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    if (Array.isArray(parsed) && parsed.length === 6 && parsed.every((x) => typeof x === 'string')) {
      return parsed;
    }
  } catch {
    // ignore invalid localStorage data
  }
  return fallback;
}

function loadSavedColor(key: string, fallback: string): string {
  if (typeof localStorage === 'undefined') return fallback;
  return localStorage.getItem(key) || fallback;
}

function isLargePalmContact(evt: {
  pointerType?: string;
  width?: number;
  height?: number;
}): boolean {
  if (evt.pointerType === 'pen') return false;
  return (evt.width ?? 0) > 20 || (evt.height ?? 0) > 20;
}

export const StylusCanvas: React.FC<StylusCanvasProps> = ({
  noteId,
  paperType,
  onChangePaperType,
  canvasMode = 'infinite',
  onChangeCanvasMode,
  pageCount = 1,
  onChangePageCount,
  pageSize = 'a4',
  onChangePageSize,
  pageBackground = 'dark',
  onChangePageBackground,
  onRequestNewNote,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasAreaRef = useRef<HTMLDivElement | null>(null);

  // Offscreen layered canvases so highlighters always render behind dark ink
  const highlightLayerRef = useRef<HTMLCanvasElement | null>(null);
  const inkLayerRef = useRef<HTMLCanvasElement | null>(null);

  const [activeTool, setActiveTool] = useState<CanvasTool>('ballpoint');
  const [eraserMode, setEraserMode] = useState<EraserMode>(() => {
    if (typeof localStorage === 'undefined') return 'partial';
    return localStorage.getItem(LS_ERASER_MODE) === 'stroke' ? 'stroke' : 'partial';
  });
  const lastWritingToolRef = useRef<'ballpoint' | 'fountain' | 'pencil'>('ballpoint');

  // True Palm Rejection & Touch Lock — enabled by default
  const [stylusOnlyMode, setStylusOnlyMode] = useState<boolean>(() => {
    if (typeof localStorage === 'undefined') return true;
    return localStorage.getItem(LS_STYLUS_ONLY) !== 'false';
  });

  // Independent colors & 6-slot favorite swatches for Pens/Pencil vs Highlighter
  const [inkColor, setInkColor] = useState<string>(() =>
    loadSavedColor(LS_INK_COLOR, DEFAULT_INK_COLOR)
  );
  const [highlighterColor, setHighlighterColor] = useState<string>(() =>
    loadSavedColor(LS_HIGHLIGHTER_COLOR, DEFAULT_HIGHLIGHTER_COLOR)
  );
  const [inkSwatches, setInkSwatches] = useState<string[]>(() =>
    loadSavedSwatches(LS_INK_SWATCHES, DEFAULT_INK_SWATCHES)
  );
  const [highlighterSwatches, setHighlighterSwatches] = useState<string[]>(() =>
    loadSavedSwatches(LS_HIGHLIGHTER_SWATCHES, DEFAULT_HIGHLIGHTER_SWATCHES)
  );

  const [strokeSize, setStrokeSize] = useState<number>(3);
  const [strokes, setStrokes] = useState<Stroke[]>([]);
  const strokesRef = useRef<Stroke[]>([]);
  const [historyUndoStack, setHistoryUndoStack] = useState<CanvasHistoryEntry[]>([]);
  const [historyRedoStack, setHistoryRedoStack] = useState<CanvasHistoryEntry[]>([]);

  // Lasso selection state
  const [selectedStrokeIds, setSelectedStrokeIds] = useState<Set<string>>(() => new Set());
  const selectedStrokeIdsRef = useRef<Set<string>>(new Set());
  const lassoPathRef = useRef<Array<{ x: number; y: number }>>([]);
  const lassoDragStartRef = useRef<{
    worldX: number;
    worldY: number;
    initialStrokes: Stroke[];
  } | null>(null);
  const lassoDragDeltaRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  // Stroke Eraser state
  const strokeEraserLastWorldRef = useRef<{ x: number; y: number } | null>(null);
  const strokeEraserCursorRef = useRef<{ x: number; y: number } | null>(null);
  const strokeEraserErasedRef = useRef<Stroke[]>([]);

  // Active page bounds lock for Normal Paged Notes
  const activeStrokePageRectRef = useRef<PageRect | null>(null);

  // Auto-add page feedback toast & cooldown
  const [autoPageToast, setAutoPageToast] = useState<string | null>(null);
  const lastAutoAddPageTimeRef = useRef<number>(0);
  const autoPageToastTimerRef = useRef<number | null>(null);

  // Hide Tape state
  const [hideTapeBoxes, setHideTapeBoxes] = useState<HideTapeRegion[]>([]);
  const [hideTapeMode, setHideTapeMode] = useState<HideTapeInteractionMode>(() => {
    const saved =
      typeof localStorage !== 'undefined'
        ? localStorage.getItem('studyfey_hidetape_mode')
        : null;
    return saved === 'peek' ? 'peek' : 'toggle';
  });
  const [draftTapeBox, setDraftTapeBox] = useState<{
    x: number;
    y: number;
    width: number;
    height: number;
  } | null>(null);

  // Camera pan & zoom state
  const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, zoom: 1 });
  const cameraRef = useRef<CameraState>({ x: 0, y: 0, zoom: 1 });

  const isDrawingRef = useRef(false);
  const activeDrawPointerIdRef = useRef<number | null>(null);
  const activePenPointerIdRef = useRef<number | null>(null);
  const currentPointsRef = useRef<StrokePoint[]>([]);
  const tapeDragStartRef = useRef<{ x: number; y: number } | null>(null);

  // Touch & middle-mouse pan/pinch tracking (1-finger scroll + 2-finger pinch/pan)
  const navPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const singleTouchLastRef = useRef<{ pointerId: number; x: number; y: number } | null>(null);
  const mousePanPointerIdRef = useRef<number | null>(null);
  const mousePanLastRef = useRef<{ x: number; y: number } | null>(null);
  const pinchStartRef = useRef<{
    distance: number;
    zoom: number;
    midWorldX: number;
    midWorldY: number;
  } | null>(null);

  useEffect(() => {
    strokesRef.current = strokes;
  }, [strokes]);

  useEffect(() => {
    selectedStrokeIdsRef.current = selectedStrokeIds;
  }, [selectedStrokeIds]);

  useEffect(() => {
    return () => {
      if (autoPageToastTimerRef.current) {
        window.clearTimeout(autoPageToastTimerRef.current);
      }
    };
  }, []);

  const activeColorGroup: ColorTargetGroup =
    activeTool === 'highlighter' ? 'highlighter' : 'ink';
  const currentColor =
    activeColorGroup === 'highlighter' ? highlighterColor : inkColor;
  const currentSwatches =
    activeColorGroup === 'highlighter' ? highlighterSwatches : inkSwatches;

  const updateCamera = useCallback((next: CameraState) => {
    cameraRef.current = next;
    setCamera(next);
  }, []);

  const ensureLayerBuffers = useCallback((width: number, height: number) => {
    if (width <= 0 || height <= 0) return null;
    if (!highlightLayerRef.current) {
      highlightLayerRef.current = document.createElement('canvas');
    }
    if (!inkLayerRef.current) {
      inkLayerRef.current = document.createElement('canvas');
    }
    if (
      highlightLayerRef.current.width !== width ||
      highlightLayerRef.current.height !== height
    ) {
      highlightLayerRef.current.width = width;
      highlightLayerRef.current.height = height;
    }
    if (inkLayerRef.current.width !== width || inkLayerRef.current.height !== height) {
      inkLayerRef.current.width = width;
      inkLayerRef.current.height = height;
    }
    return {
      highlightCanvas: highlightLayerRef.current,
      inkCanvas: inkLayerRef.current,
    };
  }, []);

  // Load strokes & Hide Tape boxes for note from IndexedDB
  useEffect(() => {
    let isMounted = true;
    const loadNoteCanvasData = async () => {
      try {
        const [loadedStrokes, loadedBoxes] = await Promise.all([
          db.strokes.where('noteId').equals(noteId).toArray(),
          loadHideTapeBoxes(noteId),
        ]);
        if (isMounted) {
          setStrokes(loadedStrokes);
          strokesRef.current = loadedStrokes;
          setHistoryUndoStack([]);
          setHistoryRedoStack([]);
          setSelectedStrokeIds(new Set());
          setHideTapeBoxes(loadedBoxes);
        }
      } catch (err) {
        console.warn('Could not load canvas data for note', noteId, err);
      }
    };
    loadNoteCanvasData();
    return () => {
      isMounted = false;
    };
  }, [noteId]);

  const safePageCount = Math.max(1, pageCount || 1);

  // Helper to compute ideal centered camera for Paged mode
  const getDefaultCameraForMode = useCallback((): CameraState => {
    if (canvasMode !== 'paged') {
      return { x: 0, y: 0, zoom: 1 };
    }
    const area = canvasAreaRef.current || containerRef.current;
    const viewWidth = area ? area.clientWidth : 900;
    const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
    const padding = 48;
    const fitZoom = Math.min(1, Math.max(0.45, (viewWidth - padding) / dim.width));
    const centeredX = Math.round((viewWidth - dim.width * fitZoom) / 2);
    return { x: centeredX, y: 12, zoom: fitZoom };
  }, [canvasMode, pageSize]);

  // Center camera cleanly when switching notes, canvasMode, or pageSize
  useEffect(() => {
    const nextCam = getDefaultCameraForMode();
    updateCamera(nextCam);
  }, [noteId, canvasMode, pageSize, getDefaultCameraForMode, updateCamera]);

  // Draw discrete StarNote/Notability pages in world space when in 'paged' mode
  const drawPagedSheets = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      dpr: number,
      cam: CameraState,
      viewWidth: number,
      viewHeight: number
    ) => {
      if (canvasMode !== 'paged') return;

      const palette = getPageBackgroundColors(pageBackground);
      const viewBounds = getViewportBounds(viewWidth, viewHeight, cam);

      ctx.save();
      ctx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        cam.x * dpr,
        cam.y * dpr
      );

      for (let i = 0; i < safePageCount; i++) {
        const page = getPageRect(i, pageSize);
        if (
          page.y + page.height < viewBounds.minY - 80 ||
          page.y > viewBounds.maxY + 80
        ) {
          continue;
        }

        // Subtle sheet drop shadow
        ctx.save();
        ctx.shadowColor = 'rgba(0, 0, 0, 0.32)';
        ctx.shadowBlur = 18;
        ctx.shadowOffsetY = 6;
        ctx.fillStyle = palette.fill;
        ctx.fillRect(page.x, page.y, page.width, page.height);
        ctx.restore();

        // Clipped paper template ruling inside page bounds
        if (paperType !== 'blank') {
          ctx.save();
          ctx.beginPath();
          ctx.rect(page.x, page.y, page.width, page.height);
          ctx.clip();
          ctx.strokeStyle = palette.line;
          ctx.fillStyle = palette.line;
          ctx.lineWidth = 1;

          if (paperType === 'grid') {
            const step = 28;
            ctx.beginPath();
            for (let gx = page.x + step; gx < page.x + page.width; gx += step) {
              ctx.moveTo(gx, page.y);
              ctx.lineTo(gx, page.y + page.height);
            }
            for (let gy = page.y + step; gy < page.y + page.height; gy += step) {
              ctx.moveTo(page.x, gy);
              ctx.lineTo(page.x + page.width, gy);
            }
            ctx.stroke();
          } else if (paperType === 'lined') {
            const step = 32;
            ctx.beginPath();
            for (let gy = page.y + 56; gy < page.y + page.height; gy += step) {
              ctx.moveTo(page.x, gy);
              ctx.lineTo(page.x + page.width, gy);
            }
            ctx.stroke();
            // Subtle vertical margin rule
            ctx.strokeStyle =
              pageBackground === 'dark'
                ? 'rgba(244, 63, 94, 0.25)'
                : 'rgba(244, 63, 94, 0.35)';
            ctx.beginPath();
            ctx.moveTo(page.x + 68, page.y);
            ctx.lineTo(page.x + 68, page.y + page.height);
            ctx.stroke();
          } else if (paperType === 'dotted') {
            const step = 26;
            for (let gy = page.y + step; gy < page.y + page.height; gy += step) {
              for (let gx = page.x + step; gx < page.x + page.width; gx += step) {
                ctx.beginPath();
                ctx.arc(gx, gy, 1.35, 0, Math.PI * 2);
                ctx.fill();
              }
            }
          }
          ctx.restore();
        }

        // Crisp page outline
        ctx.strokeStyle = palette.border;
        ctx.lineWidth = 1.25 / Math.max(0.5, cam.zoom);
        ctx.strokeRect(page.x, page.y, page.width, page.height);

        // Subtle Page number indicator at bottom-right
        ctx.fillStyle = palette.textMuted;
        ctx.font = '600 12px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText(
          `Page ${i + 1} of ${safePageCount}`,
          page.x + page.width - 18,
          page.y + page.height - 14
        );
      }

      ctx.restore();
    },
    [canvasMode, pageBackground, pageSize, paperType, safePageCount]
  );

  // Apply a clipping path covering all valid pages in 'paged' mode so ink NEVER bleeds outside page edges
  const applyPagedClipIfNeeded = useCallback(
    (ctx: CanvasRenderingContext2D, dpr: number, cam: CameraState) => {
      if (canvasMode !== 'paged') return;
      ctx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        cam.x * dpr,
        cam.y * dpr
      );
      ctx.beginPath();
      for (let i = 0; i < safePageCount; i++) {
        const p = getPageRect(i, pageSize);
        ctx.rect(p.x, p.y, p.width, p.height);
      }
      ctx.clip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    },
    [canvasMode, pageSize, safePageCount]
  );

  // Draw Lasso selection bounding box, active freeform lasso polygon, and stroke eraser ring overlay
  const drawToolOverlays = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      dpr: number,
      cam: CameraState,
      strokeList: Stroke[]
    ) => {
      const selIds = selectedStrokeIdsRef.current;
      const dragDelta = lassoDragDeltaRef.current;
      const lassoPts = lassoPathRef.current;
      const eraserCursor = strokeEraserCursorRef.current;

      ctx.save();
      ctx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        cam.x * dpr,
        cam.y * dpr
      );

      // 1. Active Lasso Freeform Polygon
      if (lassoPts.length >= 2) {
        ctx.beginPath();
        ctx.moveTo(lassoPts[0].x, lassoPts[0].y);
        for (let i = 1; i < lassoPts.length; i++) {
          ctx.lineTo(lassoPts[i].x, lassoPts[i].y);
        }
        ctx.closePath();
        ctx.fillStyle = 'rgba(6, 182, 212, 0.12)';
        ctx.fill();
        ctx.strokeStyle = '#06b6d4';
        ctx.lineWidth = 2 / Math.max(0.4, cam.zoom);
        ctx.setLineDash([6 / cam.zoom, 4 / cam.zoom]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      // 2. Selected Strokes Bounding Box
      if (selIds.size > 0) {
        const bounds = getStrokesSelectionBounds(strokeList, selIds);
        if (bounds) {
          const x = bounds.minX + dragDelta.dx;
          const y = bounds.minY + dragDelta.dy;
          const w = bounds.maxX - bounds.minX;
          const h = bounds.maxY - bounds.minY;

          ctx.fillStyle = 'rgba(6, 182, 212, 0.08)';
          ctx.fillRect(x, y, w, h);
          ctx.strokeStyle = '#22d3ee';
          ctx.lineWidth = 1.75 / Math.max(0.4, cam.zoom);
          ctx.setLineDash([7 / cam.zoom, 4 / cam.zoom]);
          ctx.strokeRect(x, y, w, h);
          ctx.setLineDash([]);

          // Corner handles
          const hs = 5 / Math.max(0.5, cam.zoom);
          ctx.fillStyle = '#06b6d4';
          ctx.fillRect(x - hs / 2, y - hs / 2, hs, hs);
          ctx.fillRect(x + w - hs / 2, y - hs / 2, hs, hs);
          ctx.fillRect(x - hs / 2, y + h - hs / 2, hs, hs);
          ctx.fillRect(x + w - hs / 2, y + h - hs / 2, hs, hs);
        }
      }

      // 3. Stroke Eraser active cursor indicator ring
      if (eraserCursor) {
        const r = Math.max(8, strokeSize * 2.5);
        ctx.beginPath();
        ctx.arc(eraserCursor.x, eraserCursor.y, r, 0, Math.PI * 2);
        ctx.fillStyle = 'rgba(244, 63, 94, 0.14)';
        ctx.fill();
        ctx.strokeStyle = '#fb7185';
        ctx.lineWidth = 1.6 / Math.max(0.4, cam.zoom);
        ctx.setLineDash([4 / cam.zoom, 3 / cam.zoom]);
        ctx.stroke();
        ctx.setLineDash([]);
      }

      ctx.restore();
    },
    [strokeSize]
  );

  // Redraw visible strokes using viewport culling + layered highlighter/ink compositing
  const redrawAll = useCallback(
    (strokeList: Stroke[], cam: CameraState) => {
      const canvas = canvasRef.current;
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const layers = ensureLayerBuffers(canvas.width, canvas.height);
      if (!layers) return;

      const hCtx = layers.highlightCanvas.getContext('2d');
      const iCtx = layers.inkCanvas.getContext('2d');
      if (!hCtx || !iCtx) return;

      const dpr = window.devicePixelRatio || 1;
      const viewWidth = canvas.width / dpr;
      const viewHeight = canvas.height / dpr;

      // Clear offscreen layers at identity transform
      hCtx.setTransform(1, 0, 0, 1, 0, 0);
      hCtx.clearRect(0, 0, canvas.width, canvas.height);
      iCtx.setTransform(1, 0, 0, 1, 0, 0);
      iCtx.clearRect(0, 0, canvas.width, canvas.height);

      // Apply camera pan & zoom transform to both layers
      hCtx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        cam.x * dpr,
        cam.y * dpr
      );
      iCtx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        cam.x * dpr,
        cam.y * dpr
      );

      // Compute visible world-space bounds for culling
      const viewBounds = getViewportBounds(viewWidth, viewHeight, cam);
      const selIds = selectedStrokeIdsRef.current;
      const dragDelta = lassoDragDeltaRef.current;
      const isDraggingSelection = Boolean(lassoDragStartRef.current) && (dragDelta.dx !== 0 || dragDelta.dy !== 0);

      for (const stroke of strokeList) {
        if (!stroke.points || stroke.points.length < 2) continue;
        const renderTarget =
          isDraggingSelection && selIds.has(stroke.id)
            ? translateStroke(stroke, dragDelta.dx, dragDelta.dy)
            : stroke;

        const bbox = getStrokeBoundingBox(renderTarget);
        if (!intersectsBoundingBox(bbox, viewBounds)) continue;

        if (renderTarget.tool === 'highlighter') {
          renderSingleStroke(hCtx, renderTarget, { taperEnd: true });
        } else if (renderTarget.tool === 'eraser') {
          renderSingleStroke(hCtx, renderTarget);
          renderSingleStroke(iCtx, renderTarget);
        } else {
          renderSingleStroke(iCtx, renderTarget, { taperEnd: true });
        }
      }

      // Composite paged sheets first (when paged), then clipped highlight & ink layers, then tool overlays
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawPagedSheets(ctx, dpr, cam, viewWidth, viewHeight);

      ctx.save();
      applyPagedClipIfNeeded(ctx, dpr, cam);
      ctx.drawImage(layers.highlightCanvas, 0, 0);
      ctx.drawImage(layers.inkCanvas, 0, 0);
      ctx.restore();

      drawToolOverlays(ctx, dpr, cam, strokeList);
    },
    [ensureLayerBuffers, drawPagedSheets, applyPagedClipIfNeeded, drawToolOverlays]
  );

  // Render active in-progress stroke over cached layers for zero-jitter smooth live ink
  const renderLiveFrame = useCallback(
    (cam: CameraState) => {
      const canvas = canvasRef.current;
      if (!canvas || canvas.width <= 0 || canvas.height <= 0) return;
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const layers = ensureLayerBuffers(canvas.width, canvas.height);
      if (!layers) return;

      const dpr = window.devicePixelRatio || 1;
      const viewWidth = canvas.width / dpr;
      const viewHeight = canvas.height / dpr;
      const pts = currentPointsRef.current;
      const tool: StrokeTool =
        activeTool === 'hidetape' || activeTool === 'lasso'
          ? lastWritingToolRef.current
          : activeTool;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawPagedSheets(ctx, dpr, cam, viewWidth, viewHeight);

      ctx.save();
      applyPagedClipIfNeeded(ctx, dpr, cam);

      if (activeTool !== 'lasso' && !(activeTool === 'eraser' && eraserMode === 'stroke')) {
        if (tool === 'highlighter') {
          ctx.drawImage(layers.highlightCanvas, 0, 0);
          if (pts.length >= 2) {
            ctx.setTransform(
              dpr * cam.zoom,
              0,
              0,
              dpr * cam.zoom,
              cam.x * dpr,
              cam.y * dpr
            );
            renderSingleStroke(
              ctx,
              { points: pts, tool: 'highlighter', color: currentColor, size: strokeSize },
              { taperEnd: false }
            );
            ctx.setTransform(1, 0, 0, 1, 0, 0);
          }
          ctx.drawImage(layers.inkCanvas, 0, 0);
        } else {
          ctx.drawImage(layers.highlightCanvas, 0, 0);
          ctx.drawImage(layers.inkCanvas, 0, 0);
          if (pts.length >= 2) {
            ctx.setTransform(
              dpr * cam.zoom,
              0,
              0,
              dpr * cam.zoom,
              cam.x * dpr,
              cam.y * dpr
            );
            renderSingleStroke(
              ctx,
              { points: pts, tool, color: currentColor, size: strokeSize },
              { taperEnd: false }
            );
          }
        }
      } else {
        ctx.drawImage(layers.highlightCanvas, 0, 0);
        ctx.drawImage(layers.inkCanvas, 0, 0);
      }

      ctx.restore();
      drawToolOverlays(ctx, dpr, cam, strokesRef.current);
    },
    [
      activeTool,
      eraserMode,
      currentColor,
      drawPagedSheets,
      applyPagedClipIfNeeded,
      drawToolOverlays,
      ensureLayerBuffers,
      strokeSize,
    ]
  );

  // Adjust canvas size to container
  const resizeCanvas = useCallback(() => {
    const canvas = canvasRef.current;
    const area = canvasAreaRef.current || containerRef.current;
    if (!canvas || !area) return;

    const rect = area.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;

    canvas.style.width = `${rect.width}px`;
    canvas.style.height = `${rect.height}px`;
    canvas.width = Math.max(1, Math.round(rect.width * dpr));
    canvas.height = Math.max(1, Math.round(rect.height * dpr));

    redrawAll(strokesRef.current, cameraRef.current);
  }, [redrawAll]);

  useEffect(() => {
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    return () => window.removeEventListener('resize', resizeCanvas);
  }, [resizeCanvas]);

  useEffect(() => {
    redrawAll(strokes, camera);
  }, [strokes, camera, selectedStrokeIds, redrawAll]);

  // Auto-add a new page in Normal Notes mode when the user scrolls down far enough past the last page (StarNote style)
  const maybeAutoAddPage = useCallback(
    (nextCam: CameraState, scrollingDown: boolean) => {
      if (canvasMode !== 'paged' || !onChangePageCount || !scrollingDown) return;
      const now = Date.now();
      if (now - lastAutoAddPageTimeRef.current < 750) return;

      const areaHeight = canvasAreaRef.current?.clientHeight || 600;
      const lastPage = getPageRect(safePageCount - 1, pageSize);
      const lastPageBottomScreenY =
        (lastPage.y + lastPage.height) * nextCam.zoom + nextCam.y;

      if (lastPageBottomScreenY < areaHeight - 75) {
        lastAutoAddPageTimeRef.current = now;
        const nextCount = safePageCount + 1;
        onChangePageCount(nextCount);
        setAutoPageToast(`Page ${nextCount} added`);
        if (autoPageToastTimerRef.current) {
          window.clearTimeout(autoPageToastTimerRef.current);
        }
        autoPageToastTimerRef.current = window.setTimeout(() => {
          setAutoPageToast(null);
        }, 1800);
      }
    },
    [canvasMode, onChangePageCount, pageSize, safePageCount]
  );

  // Helper to update Hide Tape boxes and auto-sync SM-2 occlusion flashcards
  const persistHideTapeBoxes = useCallback(
    async (nextBoxes: HideTapeRegion[]) => {
      setHideTapeBoxes(nextBoxes);
      try {
        await syncHideTapeBoxesToSM2(noteId, nextBoxes);
      } catch (err) {
        console.warn('Failed to sync Hide Tape boxes to SM-2 deck:', err);
      }
    },
    [noteId]
  );

  // Track 1-finger scroll & 2-finger pinch/pan touch pointers
  const registerTouchNavPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    navPointersRef.current.set(e.pointerId, { x: sx, y: sy });

    if (navPointersRef.current.size === 1) {
      singleTouchLastRef.current = { pointerId: e.pointerId, x: sx, y: sy };
      pinchStartRef.current = null;
    } else if (navPointersRef.current.size === 2) {
      singleTouchLastRef.current = null;
      const pts = Array.from(navPointersRef.current.values());
      const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
      const midScreenX = (pts[0].x + pts[1].x) / 2;
      const midScreenY = (pts[0].y + pts[1].y) / 2;
      const midWorld = screenToWorld(midScreenX, midScreenY, cameraRef.current);

      pinchStartRef.current = {
        distance: dist,
        zoom: cameraRef.current.zoom,
        midWorldX: midWorld.x,
        midWorldY: midWorld.y,
      };
    }
  };

  // Stroke Eraser sweep helper: deletes any stroke intersected by segment (x1,y1)->(x2,y2)
  const sweepStrokeEraser = useCallback(
    (x1: number, y1: number, x2: number, y2: number) => {
      const eraserRadius = Math.max(8, strokeSize * 2.5);
      const current = strokesRef.current;
      const hitStrokes: Stroke[] = [];

      for (const s of current) {
        if (doesSegmentIntersectStroke(x1, y1, x2, y2, s, eraserRadius)) {
          hitStrokes.push(s);
        }
      }

      if (hitStrokes.length > 0) {
        const hitIds = new Set(hitStrokes.map((s) => s.id));
        const remaining = current.filter((s) => !hitIds.has(s.id));
        strokesRef.current = remaining;
        setStrokes(remaining);
        strokeEraserErasedRef.current.push(...hitStrokes);

        if (selectedStrokeIdsRef.current.size > 0) {
          setSelectedStrokeIds((prev) => {
            const next = new Set(prev);
            hitIds.forEach((id) => next.delete(id));
            return next;
          });
        }

        db.strokes.bulkDelete(Array.from(hitIds)).catch((err) => {
          console.warn('Failed to stroke-erase strokes:', err);
        });
        redrawAll(remaining, cameraRef.current);
      } else {
        renderLiveFrame(cameraRef.current);
      }
    },
    [redrawAll, renderLiveFrame, strokeSize]
  );

  // Pointer Handlers with True Palm Rejection, 1-Finger Scroll, 2-Finger Pinch/Pan, Page Bounds, Lasso & 2-Mode Eraser
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // 1. Strict palm / large contact area rejection (width > 20 || height > 20)
    if (isLargePalmContact(e)) {
      return;
    }

    // 2. Ignore stray touch events while an active stylus stroke is in progress
    if (e.pointerType === 'touch' && activePenPointerIdRef.current !== null) {
      return;
    }

    // 3. Middle mouse button always pans for desktop navigation; ignore right-click drawing
    if (e.pointerType === 'mouse') {
      if (e.button === 1) {
        const rect = canvas.getBoundingClientRect();
        canvas.setPointerCapture(e.pointerId);
        mousePanPointerIdRef.current = e.pointerId;
        mousePanLastRef.current = {
          x: e.clientX - rect.left,
          y: e.clientY - rect.top,
        };
        return;
      }
      if (e.button !== 0) {
        return;
      }
    }

    // 4. Touch Events:
    //    - In Stylus Only Mode: 1-finger touch scrolls/pans smoothly AND 2-finger pinch/zooms (never draws ink!)
    //    - When Stylus Only is OFF: 1-finger draws, landing a 2nd finger cancels drawing and starts 2-finger pinch/pan
    if (e.pointerType === 'touch') {
      if (stylusOnlyMode) {
        canvas.setPointerCapture(e.pointerId);
        registerTouchNavPointer(e);
        return;
      }

      if (navPointersRef.current.size >= 1) {
        if (isDrawingRef.current) {
          isDrawingRef.current = false;
          activeDrawPointerIdRef.current = null;
          activeStrokePageRectRef.current = null;
          currentPointsRef.current = [];
          tapeDragStartRef.current = null;
          lassoPathRef.current = [];
          lassoDragStartRef.current = null;
          lassoDragDeltaRef.current = { dx: 0, dy: 0 };
          strokeEraserLastWorldRef.current = null;
          strokeEraserCursorRef.current = null;
          setDraftTapeBox(null);
          redrawAll(strokesRef.current, cameraRef.current);
        }
        canvas.setPointerCapture(e.pointerId);
        registerTouchNavPointer(e);
        return;
      }

      const rect = canvas.getBoundingClientRect();
      navPointersRef.current.set(e.pointerId, {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    }

    // 5. Strict Stylus Only Mode gate: block ALL drawing events where pointerType !== 'pen'
    if (stylusOnlyMode && e.pointerType !== 'pen') {
      return;
    }

    if (e.pointerType === 'pen') {
      activePenPointerIdRef.current = e.pointerId;
    }

    const rect = canvas.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;
    const world = screenToWorld(screenX, screenY, cameraRef.current);

    // 6. Lasso Tool (StarNote style): drag inside selection box to move, or draw freeform loop to select strokes
    if (activeTool === 'lasso') {
      canvas.setPointerCapture(e.pointerId);
      isDrawingRef.current = true;
      activeDrawPointerIdRef.current = e.pointerId;

      const selIds = selectedStrokeIdsRef.current;
      const selBounds = getStrokesSelectionBounds(strokesRef.current, selIds);
      if (
        selBounds &&
        world.x >= selBounds.minX - 8 &&
        world.x <= selBounds.maxX + 8 &&
        world.y >= selBounds.minY - 8 &&
        world.y <= selBounds.maxY + 8
      ) {
        const initialStrokes = strokesRef.current.filter((s) => selIds.has(s.id));
        lassoDragStartRef.current = {
          worldX: world.x,
          worldY: world.y,
          initialStrokes,
        };
        lassoDragDeltaRef.current = { dx: 0, dy: 0 };
        lassoPathRef.current = [];
      } else {
        setSelectedStrokeIds(new Set());
        selectedStrokeIdsRef.current = new Set();
        lassoDragStartRef.current = null;
        lassoDragDeltaRef.current = { dx: 0, dy: 0 };
        lassoPathRef.current = [{ x: world.x, y: world.y }];
      }
      renderLiveFrame(cameraRef.current);
      return;
    }

    // Clear lasso selection if user switches to drawing/erasing
    if (selectedStrokeIdsRef.current.size > 0) {
      setSelectedStrokeIds(new Set());
      selectedStrokeIdsRef.current = new Set();
    }

    // 7. Normal Paged Notes: strictly disallow starting ink/eraser/hidetape outside page bounds
    if (canvasMode === 'paged') {
      const containingPage = findContainingPageRect(
        world.x,
        world.y,
        safePageCount,
        pageSize
      );
      if (!containingPage) {
        if (e.pointerType === 'pen') {
          activePenPointerIdRef.current = null;
        }
        return;
      }
      activeStrokePageRectRef.current = containingPage;
    } else {
      activeStrokePageRectRef.current = null;
    }

    canvas.setPointerCapture(e.pointerId);

    // 8. Stroke Eraser Mode (StarNote whole-stroke deletion)
    if (activeTool === 'eraser' && eraserMode === 'stroke') {
      isDrawingRef.current = true;
      activeDrawPointerIdRef.current = e.pointerId;
      strokeEraserLastWorldRef.current = { x: world.x, y: world.y };
      strokeEraserCursorRef.current = { x: world.x, y: world.y };
      strokeEraserErasedRef.current = [];
      sweepStrokeEraser(world.x, world.y, world.x, world.y);
      return;
    }

    // 9. Hide Tape Box Drag
    if (activeTool === 'hidetape') {
      isDrawingRef.current = true;
      activeDrawPointerIdRef.current = e.pointerId;
      tapeDragStartRef.current = { x: world.x, y: world.y };
      setDraftTapeBox({ x: world.x, y: world.y, width: 0, height: 0 });
      return;
    }

    // 10. Ink / Partial Eraser Stroke Start
    isDrawingRef.current = true;
    activeDrawPointerIdRef.current = e.pointerId;
    const pressure = e.pressure && e.pressure > 0 ? e.pressure : 0.5;
    currentPointsRef.current = [
      {
        x: world.x,
        y: world.y,
        pressure,
        t: e.timeStamp || performance.now(),
        tiltX: (e.nativeEvent as PointerEvent).tiltX,
        tiltY: (e.nativeEvent as PointerEvent).tiltY,
      },
    ];
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // Ignore large palm contacts across move events
    if (isLargePalmContact(e)) {
      return;
    }

    const rect = canvas.getBoundingClientRect();

    // Middle-mouse desktop pan
    if (mousePanPointerIdRef.current === e.pointerId && mousePanLastRef.current) {
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      const dx = sx - mousePanLastRef.current.x;
      const dy = sy - mousePanLastRef.current.y;
      mousePanLastRef.current = { x: sx, y: sy };
      const nextCam = {
        ...cameraRef.current,
        x: cameraRef.current.x + dx,
        y: cameraRef.current.y + dy,
      };
      updateCamera(nextCam);
      maybeAutoAddPage(nextCam, dy < -2);
      return;
    }

    // Touch Navigation: 2-Finger Pinch/Pan AND 1-Finger Scrolling (Normal & Infinite notes)
    if (navPointersRef.current.has(e.pointerId)) {
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      navPointersRef.current.set(e.pointerId, { x: sx, y: sy });

      if (navPointersRef.current.size >= 2 && pinchStartRef.current) {
        const pts = Array.from(navPointersRef.current.values());
        const dist = Math.max(10, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y));
        const scaleRatio = dist / pinchStartRef.current.distance;
        const nextZoom = Math.min(
          Math.max(pinchStartRef.current.zoom * scaleRatio, 0.35),
          4
        );

        const midScreenX = (pts[0].x + pts[1].x) / 2;
        const midScreenY = (pts[0].y + pts[1].y) / 2;
        const nextX = midScreenX - pinchStartRef.current.midWorldX * nextZoom;
        const nextY = midScreenY - pinchStartRef.current.midWorldY * nextZoom;
        const prevY = cameraRef.current.y;

        const nextCam = { x: nextX, y: nextY, zoom: nextZoom };
        updateCamera(nextCam);
        maybeAutoAddPage(nextCam, nextY < prevY - 1);
        return;
      }

      // 1-Finger Scrolling in Stylus Only Mode (both Normal Paged and Infinite notes)
      if (stylusOnlyMode && navPointersRef.current.size === 1) {
        if (
          singleTouchLastRef.current &&
          singleTouchLastRef.current.pointerId === e.pointerId
        ) {
          const dx = sx - singleTouchLastRef.current.x;
          const dy = sy - singleTouchLastRef.current.y;
          singleTouchLastRef.current = { pointerId: e.pointerId, x: sx, y: sy };
          const prevCam = cameraRef.current;
          const nextCam: CameraState = {
            ...prevCam,
            x: prevCam.x + dx,
            y: prevCam.y + dy,
          };
          updateCamera(nextCam);
          maybeAutoAddPage(nextCam, dy < -1);
        } else {
          singleTouchLastRef.current = { pointerId: e.pointerId, x: sx, y: sy };
        }
        return;
      }
    }

    if (!isDrawingRef.current || activeDrawPointerIdRef.current !== e.pointerId) return;

    // Enforce Stylus Only Mode strictly during pointermove
    if (stylusOnlyMode && e.pointerType !== 'pen') return;

    const cam = cameraRef.current;

    // Lasso Drag or Loop Drawing
    if (activeTool === 'lasso') {
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
      if (lassoDragStartRef.current) {
        let dx = world.x - lassoDragStartRef.current.worldX;
        const dy = world.y - lassoDragStartRef.current.worldY;
        if (canvasMode === 'paged') {
          const selBounds = getStrokesSelectionBounds(
            lassoDragStartRef.current.initialStrokes,
            selectedStrokeIdsRef.current
          );
          if (selBounds) {
            const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
            const minDx = -selBounds.minX;
            const maxDx = dim.width - selBounds.maxX;
            if (minDx <= maxDx) {
              dx = Math.min(maxDx, Math.max(minDx, dx));
            }
          }
        }
        lassoDragDeltaRef.current = { dx, dy };
        redrawAll(strokesRef.current, cam);
      } else {
        const prev = lassoPathRef.current[lassoPathRef.current.length - 1];
        if (!prev || Math.hypot(world.x - prev.x, world.y - prev.y) >= 3) {
          lassoPathRef.current.push({ x: world.x, y: world.y });
          renderLiveFrame(cam);
        }
      }
      return;
    }

    // Stroke Eraser sweep
    if (activeTool === 'eraser' && eraserMode === 'stroke') {
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
      const clamped =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? clampPointToRect(world.x, world.y, activeStrokePageRectRef.current)
          : world;
      const prev = strokeEraserLastWorldRef.current || clamped;
      strokeEraserLastWorldRef.current = clamped;
      strokeEraserCursorRef.current = clamped;
      sweepStrokeEraser(prev.x, prev.y, clamped.x, clamped.y);
      return;
    }

    // Hide Tape drag preview (clamped inside active page when paged)
    if (activeTool === 'hidetape' && tapeDragStartRef.current) {
      const rawWorld = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
      const world =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? clampPointToRect(rawWorld.x, rawWorld.y, activeStrokePageRectRef.current)
          : rawWorld;
      const start = tapeDragStartRef.current;
      setDraftTapeBox({
        x: Math.min(start.x, world.x),
        y: Math.min(start.y, world.y),
        width: Math.abs(world.x - start.x),
        height: Math.abs(world.y - start.y),
      });
      return;
    }

    // Read high-frequency coalesced stylus events + apply smoothing (clamped inside active page in paged mode)
    const nativeEvt = e.nativeEvent as PointerEvent;
    const rawCoalesced =
      typeof nativeEvt.getCoalescedEvents === 'function'
        ? nativeEvt.getCoalescedEvents()
        : [];
    const eventsToProcess = rawCoalesced.length > 0 ? rawCoalesced : [nativeEvt];

    let addedAny = false;
    for (const evt of eventsToProcess) {
      if (isLargePalmContact(evt)) continue;
      if (stylusOnlyMode && evt.pointerType !== 'pen') continue;

      const sx = evt.clientX - rect.left;
      const sy = evt.clientY - rect.top;
      const rawWorld = screenToWorld(sx, sy, cam);
      const world =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? clampPointToRect(rawWorld.x, rawWorld.y, activeStrokePageRectRef.current)
          : rawWorld;
      const pressure = evt.pressure && evt.pressure > 0 ? evt.pressure : 0.5;
      const prevPt = currentPointsRef.current[currentPointsRef.current.length - 1];

      const smoothed = smoothIncomingPoint(prevPt, {
        x: world.x,
        y: world.y,
        pressure,
        t: evt.timeStamp || performance.now(),
        tiltX: evt.tiltX,
        tiltY: evt.tiltY,
      });

      const finalPt =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? {
              ...smoothed,
              ...clampPointToRect(smoothed.x, smoothed.y, activeStrokePageRectRef.current),
            }
          : smoothed;

      if (
        !prevPt ||
        Math.hypot(finalPt.x - prevPt.x, finalPt.y - prevPt.y) >= 0.35
      ) {
        currentPointsRef.current.push(finalPt);
        addedAny = true;
      }
    }

    if (addedAny) {
      renderLiveFrame(cam);
    }
  };

  const handlePointerUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (mousePanPointerIdRef.current === e.pointerId) {
      mousePanPointerIdRef.current = null;
      mousePanLastRef.current = null;
      return;
    }

    if (e.pointerId === activePenPointerIdRef.current) {
      activePenPointerIdRef.current = null;
    }

    if (navPointersRef.current.has(e.pointerId)) {
      navPointersRef.current.delete(e.pointerId);
      if (navPointersRef.current.size < 2) {
        pinchStartRef.current = null;
      }
      if (navPointersRef.current.size === 1) {
        const [remId, remPos] = Array.from(navPointersRef.current.entries())[0];
        singleTouchLastRef.current = { pointerId: remId, x: remPos.x, y: remPos.y };
      } else {
        singleTouchLastRef.current = null;
      }
    }

    // Strict Stylus Only Mode & Palm Contact gate on pointerup
    if (isLargePalmContact(e) || (stylusOnlyMode && e.pointerType !== 'pen')) {
      if (activeDrawPointerIdRef.current === e.pointerId) {
        isDrawingRef.current = false;
        activeDrawPointerIdRef.current = null;
        activeStrokePageRectRef.current = null;
        currentPointsRef.current = [];
        tapeDragStartRef.current = null;
        lassoPathRef.current = [];
        lassoDragStartRef.current = null;
        lassoDragDeltaRef.current = { dx: 0, dy: 0 };
        strokeEraserLastWorldRef.current = null;
        strokeEraserCursorRef.current = null;
        setDraftTapeBox(null);
      }
      return;
    }

    if (!isDrawingRef.current || activeDrawPointerIdRef.current !== e.pointerId) return;
    isDrawingRef.current = false;
    activeDrawPointerIdRef.current = null;
    activeStrokePageRectRef.current = null;

    // Finalize Lasso selection or move
    if (activeTool === 'lasso') {
      if (lassoDragStartRef.current) {
        const { dx, dy } = lassoDragDeltaRef.current;
        const before = lassoDragStartRef.current.initialStrokes;
        lassoDragStartRef.current = null;
        lassoDragDeltaRef.current = { dx: 0, dy: 0 };

        if (Math.hypot(dx, dy) >= 1) {
          const selIds = selectedStrokeIdsRef.current;
          const afterMap = new Map<string, Stroke>();
          const after: Stroke[] = [];
          for (const s of before) {
            const moved = translateStroke(s, dx, dy);
            afterMap.set(moved.id, moved);
            after.push(moved);
          }

          const updatedAll = strokesRef.current.map((s) =>
            selIds.has(s.id) && afterMap.has(s.id) ? afterMap.get(s.id)! : s
          );
          strokesRef.current = updatedAll;
          setStrokes(updatedAll);
          setHistoryUndoStack((prev) => [...prev, { type: 'replace', before, after }]);
          setHistoryRedoStack([]);

          try {
            await db.strokes.bulkPut(after);
          } catch (err) {
            console.warn('Failed to persist moved lasso strokes:', err);
          }
        } else {
          redrawAll(strokesRef.current, cameraRef.current);
        }
        return;
      }

      // Finalize freeform lasso polygon selection
      const polygon = [...lassoPathRef.current];
      lassoPathRef.current = [];
      if (polygon.length >= 3) {
        const matched = new Set<string>();
        for (const s of strokesRef.current) {
          if (isStrokeSelectedByLasso(s, polygon)) {
            matched.add(s.id);
          }
        }
        selectedStrokeIdsRef.current = matched;
        setSelectedStrokeIds(matched);
      }
      redrawAll(strokesRef.current, cameraRef.current);
      return;
    }

    // Finalize Stroke Eraser batch for Undo support
    if (activeTool === 'eraser' && eraserMode === 'stroke') {
      strokeEraserLastWorldRef.current = null;
      strokeEraserCursorRef.current = null;
      const erasedBatch = [...strokeEraserErasedRef.current];
      strokeEraserErasedRef.current = [];
      if (erasedBatch.length > 0) {
        setHistoryUndoStack((prev) => [...prev, { type: 'remove', strokes: erasedBatch }]);
        setHistoryRedoStack([]);
      }
      redrawAll(strokesRef.current, cameraRef.current);
      return;
    }

    // Finalize Hide Tape box
    if (activeTool === 'hidetape' && tapeDragStartRef.current) {
      tapeDragStartRef.current = null;
      const box = draftTapeBox;
      setDraftTapeBox(null);

      if (box && box.width >= 12 && box.height >= 12) {
        const newBox: HideTapeRegion = {
          id: `tape-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          x: Math.round(box.x),
          y: Math.round(box.y),
          width: Math.round(box.width),
          height: Math.round(box.height),
          color: inkColor,
          revealed: false,
        };
        await persistHideTapeBoxes([...hideTapeBoxes, newBox]);
      }
      return;
    }

    const pts = [...currentPointsRef.current];
    currentPointsRef.current = [];

    if (pts.length === 0) return;

    // Allow crisp single-tap dots for writing tools (ballpoint, fountain, pencil)
    const isInkTool =
      activeTool === 'ballpoint' || activeTool === 'fountain' || activeTool === 'pencil';
    if (pts.length === 1) {
      if (!isInkTool) return;
      pts.push({ ...pts[0], x: pts[0].x + 0.08, y: pts[0].y + 0.08 });
    }

    const resolvedTool: StrokeTool =
      activeTool === 'hidetape' ? lastWritingToolRef.current : activeTool;

    const newStroke: Stroke = {
      id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      noteId,
      points: pts,
      tool: resolvedTool,
      color: currentColor,
      size: strokeSize,
      createdAt: Date.now(),
    };

    const updatedStrokes = [...strokesRef.current, newStroke];
    strokesRef.current = updatedStrokes;
    setStrokes(updatedStrokes);
    setHistoryUndoStack((prev) => [...prev, { type: 'add', strokes: [newStroke] }]);
    setHistoryRedoStack([]);

    try {
      await db.strokes.add(newStroke);
    } catch (err) {
      console.warn('Failed to save stroke:', err);
    }
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (canvas && canvas.hasPointerCapture(e.pointerId)) {
      canvas.releasePointerCapture(e.pointerId);
    }

    if (mousePanPointerIdRef.current === e.pointerId) {
      mousePanPointerIdRef.current = null;
      mousePanLastRef.current = null;
    }
    if (e.pointerId === activePenPointerIdRef.current) {
      activePenPointerIdRef.current = null;
    }
    if (navPointersRef.current.has(e.pointerId)) {
      navPointersRef.current.delete(e.pointerId);
      if (navPointersRef.current.size < 2) {
        pinchStartRef.current = null;
      }
      if (navPointersRef.current.size === 0) {
        singleTouchLastRef.current = null;
      }
    }
    if (activeDrawPointerIdRef.current === e.pointerId) {
      isDrawingRef.current = false;
      activeDrawPointerIdRef.current = null;
      activeStrokePageRectRef.current = null;
      currentPointsRef.current = [];
      tapeDragStartRef.current = null;
      lassoPathRef.current = [];
      lassoDragStartRef.current = null;
      lassoDragDeltaRef.current = { dx: 0, dy: 0 };
      strokeEraserLastWorldRef.current = null;
      strokeEraserCursorRef.current = null;
      setDraftTapeBox(null);
      redrawAll(strokesRef.current, cameraRef.current);
    }
  };

  // Mouse wheel / trackpad navigation:
  // In Paged mode: scroll vertically through pages (auto-adding a new page when scrolled far enough down); Ctrl/Cmd + wheel zooms at cursor.
  // In Infinite mode: wheel zooms at cursor.
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const cam = cameraRef.current;

    if (canvasMode === 'paged' && !e.ctrlKey && !e.metaKey) {
      const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
      const totalWorldHeight =
        PAGE_TOP_MARGIN * 2 +
        safePageCount * dim.height +
        Math.max(0, safePageCount - 1) * PAGE_GAP;
      const minY = Math.min(24, rect.height - totalWorldHeight * cam.zoom - 240);
      const maxY = 120;
      const nextY = Math.min(maxY, Math.max(minY, cam.y - e.deltaY));
      const nextX = cam.x - e.deltaX;
      const nextCam = { ...cam, x: nextX, y: nextY };
      updateCamera(nextCam);
      maybeAutoAddPage(nextCam, e.deltaY > 0);
      return;
    }

    const zoomFactor = e.deltaY < 0 ? 1.08 : 0.92;
    const nextZoom = Math.min(Math.max(cam.zoom * zoomFactor, 0.35), 4);
    const world = screenToWorld(sx, sy, cam);

    updateCamera({
      x: sx - world.x * nextZoom,
      y: sy - world.y * nextZoom,
      zoom: nextZoom,
    });
  };

  // Compute current active page index from camera center (1-based)
  const currentPageIndex = (() => {
    if (canvasMode !== 'paged') return 1;
    const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
    const areaHeight = canvasAreaRef.current?.clientHeight || 600;
    const centerWorldY = (areaHeight / 2 - camera.y) / Math.max(0.1, camera.zoom);
    const idx = Math.floor((centerWorldY - PAGE_TOP_MARGIN) / (dim.height + PAGE_GAP));
    return Math.min(safePageCount, Math.max(1, idx + 1));
  })();

  const jumpToPage = (targetOneBasedPage: number) => {
    const clamped = Math.min(safePageCount, Math.max(1, targetOneBasedPage));
    const pageRect = getPageRect(clamped - 1, pageSize);
    const cam = cameraRef.current;
    updateCamera({
      ...cam,
      y: Math.round(24 - pageRect.y * cam.zoom),
    });
  };

  const handleAddPage = () => {
    const nextCount = safePageCount + 1;
    onChangePageCount?.(nextCount);
    const newPageRect = getPageRect(nextCount - 1, pageSize);
    const cam = cameraRef.current;
    updateCamera({
      ...cam,
      y: Math.round(24 - newPageRect.y * cam.zoom),
    });
  };

  const handleRemoveLastPage = () => {
    if (safePageCount <= 1) return;
    if (window.confirm(`Remove Page ${safePageCount}?`)) {
      onChangePageCount?.(safePageCount - 1);
      if (currentPageIndex >= safePageCount) {
        jumpToPage(safePageCount - 1);
      }
    }
  };

  // Tool & Color Helpers
  const selectTool = (tool: CanvasTool) => {
    setActiveTool(tool);
    if (tool !== 'lasso' && selectedStrokeIdsRef.current.size > 0) {
      selectedStrokeIdsRef.current = new Set();
      setSelectedStrokeIds(new Set());
    }
    if (tool === 'ballpoint' || tool === 'fountain' || tool === 'pencil') {
      lastWritingToolRef.current = tool;
    }
  };

  const handleSelectEraserMode = (mode: EraserMode) => {
    setEraserMode(mode);
    setActiveTool('eraser');
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_ERASER_MODE, mode);
    }
  };

  const handleToggleStylusOnly = () => {
    setStylusOnlyMode((prev) => {
      const next = !prev;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_STYLUS_ONLY, String(next));
      }
      return next;
    });
  };

  const handleSelectColor = (hex: string) => {
    if (activeColorGroup === 'highlighter') {
      setHighlighterColor(hex);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_HIGHLIGHTER_COLOR, hex);
      }
    } else {
      setInkColor(hex);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_INK_COLOR, hex);
      }
      if (activeTool === 'eraser') {
        setActiveTool(lastWritingToolRef.current);
      }
    }
  };

  const handleSaveSwatch = (slotIndex: number, hex: string) => {
    if (activeColorGroup === 'highlighter') {
      setHighlighterSwatches((prev) => {
        const next = prev.map((c, i) => (i === slotIndex ? hex : c));
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LS_HIGHLIGHTER_SWATCHES, JSON.stringify(next));
        }
        return next;
      });
    } else {
      setInkSwatches((prev) => {
        const next = prev.map((c, i) => (i === slotIndex ? hex : c));
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(LS_INK_SWATCHES, JSON.stringify(next));
        }
        return next;
      });
    }
  };

  // Lasso Selection Actions (Duplicate, Recolor, Delete, Deselect)
  const handleDuplicateLassoSelection = async () => {
    const selIds = selectedStrokeIdsRef.current;
    if (selIds.size === 0) return;
    const now = Date.now();
    const originals = strokesRef.current.filter((s) => selIds.has(s.id));
    const clones: Stroke[] = originals.map((s, idx) => ({
      ...translateStroke(s, 24, 24),
      id: `stroke-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
      createdAt: now + idx,
    }));
    const updatedAll = [...strokesRef.current, ...clones];
    const nextSel = new Set(clones.map((c) => c.id));
    strokesRef.current = updatedAll;
    setStrokes(updatedAll);
    selectedStrokeIdsRef.current = nextSel;
    setSelectedStrokeIds(nextSel);
    setHistoryUndoStack((prev) => [...prev, { type: 'add', strokes: clones }]);
    setHistoryRedoStack([]);
    try {
      await db.strokes.bulkAdd(clones);
    } catch (err) {
      console.warn('Failed to duplicate lasso strokes:', err);
    }
  };

  const handleRecolorLassoSelection = async (hex: string) => {
    const selIds = selectedStrokeIdsRef.current;
    if (selIds.size === 0) return;
    const before = strokesRef.current.filter((s) => selIds.has(s.id));
    const afterMap = new Map<string, Stroke>();
    const after: Stroke[] = before.map((s) => {
      const updated = { ...s, color: hex };
      afterMap.set(updated.id, updated);
      return updated;
    });
    const updatedAll = strokesRef.current.map((s) => afterMap.get(s.id) || s);
    strokesRef.current = updatedAll;
    setStrokes(updatedAll);
    setHistoryUndoStack((prev) => [...prev, { type: 'replace', before, after }]);
    setHistoryRedoStack([]);
    try {
      await db.strokes.bulkPut(after);
    } catch (err) {
      console.warn('Failed to recolor lasso strokes:', err);
    }
  };

  const handleDeleteLassoSelection = async () => {
    const selIds = selectedStrokeIdsRef.current;
    if (selIds.size === 0) return;
    const removed = strokesRef.current.filter((s) => selIds.has(s.id));
    const remaining = strokesRef.current.filter((s) => !selIds.has(s.id));
    strokesRef.current = remaining;
    setStrokes(remaining);
    selectedStrokeIdsRef.current = new Set();
    setSelectedStrokeIds(new Set());
    setHistoryUndoStack((prev) => [...prev, { type: 'remove', strokes: removed }]);
    setHistoryRedoStack([]);
    try {
      await db.strokes.bulkDelete(removed.map((s) => s.id));
    } catch (err) {
      console.warn('Failed to delete lasso strokes:', err);
    }
  };

  // Full Undo / Redo / Clear / Export (supports draw, stroke-erase, and lasso edits)
  const canUndo = historyUndoStack.length > 0 || strokes.length > 0;

  const handleUndo = async () => {
    if (historyUndoStack.length > 0) {
      const entry = historyUndoStack[historyUndoStack.length - 1];
      setHistoryUndoStack((prev) => prev.slice(0, -1));
      setHistoryRedoStack((prev) => [...prev, entry]);

      if (entry.type === 'add') {
        const removeIds = new Set(entry.strokes.map((s) => s.id));
        const next = strokesRef.current.filter((s) => !removeIds.has(s.id));
        strokesRef.current = next;
        setStrokes(next);
        try {
          await db.strokes.bulkDelete(Array.from(removeIds));
        } catch (err) {
          console.warn('Failed to undo added strokes:', err);
        }
      } else if (entry.type === 'remove') {
        const next = [...strokesRef.current, ...entry.strokes];
        strokesRef.current = next;
        setStrokes(next);
        try {
          await db.strokes.bulkPut(entry.strokes);
        } catch (err) {
          console.warn('Failed to undo removed strokes:', err);
        }
      } else if (entry.type === 'replace') {
        const beforeMap = new Map(entry.before.map((s) => [s.id, s]));
        const next = strokesRef.current.map((s) => beforeMap.get(s.id) || s);
        strokesRef.current = next;
        setStrokes(next);
        try {
          await db.strokes.bulkPut(entry.before);
        } catch (err) {
          console.warn('Failed to undo transformed strokes:', err);
        }
      }
      return;
    }

    // Fallback for strokes loaded from IndexedDB before this session
    if (strokesRef.current.length === 0) return;
    const last = strokesRef.current[strokesRef.current.length - 1];
    const newStrokes = strokesRef.current.slice(0, -1);
    strokesRef.current = newStrokes;
    setStrokes(newStrokes);
    setHistoryRedoStack((prev) => [...prev, { type: 'add', strokes: [last] }]);
    try {
      await db.strokes.delete(last.id);
    } catch (err) {
      console.warn('Failed to undo stroke:', err);
    }
  };

  const handleRedo = async () => {
    if (historyRedoStack.length === 0) return;
    const entry = historyRedoStack[historyRedoStack.length - 1];
    setHistoryRedoStack((prev) => prev.slice(0, -1));
    setHistoryUndoStack((prev) => [...prev, entry]);

    if (entry.type === 'add') {
      const next = [...strokesRef.current, ...entry.strokes];
      strokesRef.current = next;
      setStrokes(next);
      try {
        await db.strokes.bulkPut(entry.strokes);
      } catch (err) {
        console.warn('Failed to redo added strokes:', err);
      }
    } else if (entry.type === 'remove') {
      const removeIds = new Set(entry.strokes.map((s) => s.id));
      const next = strokesRef.current.filter((s) => !removeIds.has(s.id));
      strokesRef.current = next;
      setStrokes(next);
      try {
        await db.strokes.bulkDelete(Array.from(removeIds));
      } catch (err) {
        console.warn('Failed to redo removed strokes:', err);
      }
    } else if (entry.type === 'replace') {
      const afterMap = new Map(entry.after.map((s) => [s.id, s]));
      const next = strokesRef.current.map((s) => afterMap.get(s.id) || s);
      strokesRef.current = next;
      setStrokes(next);
      try {
        await db.strokes.bulkPut(entry.after);
      } catch (err) {
        console.warn('Failed to redo transformed strokes:', err);
      }
    }
  };

  const handleClear = async () => {
    if (strokes.length === 0 && hideTapeBoxes.length === 0) return;
    if (window.confirm('Clear all stylus drawings and Hide Tape boxes on this note?')) {
      strokesRef.current = [];
      setStrokes([]);
      setHistoryUndoStack([]);
      setHistoryRedoStack([]);
      selectedStrokeIdsRef.current = new Set();
      setSelectedStrokeIds(new Set());
      try {
        await db.strokes.where('noteId').equals(noteId).delete();
        await persistHideTapeBoxes([]);
      } catch (err) {
        console.warn('Failed to clear canvas:', err);
      }
    }
  };

  const handleExportPNG = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const url = canvas.toDataURL('image/png');
    void saveDataUrlToDevice(url, `studyfey-note-${noteId}.png`);
  };

  // Hide Tape box actions
  const handleToggleBox = (id: string) => {
    const next = hideTapeBoxes.map((b) =>
      b.id === id ? { ...b, revealed: !b.revealed } : b
    );
    persistHideTapeBoxes(next);
  };

  const handleUpdateTapeLabel = (id: string, label: string) => {
    const next = hideTapeBoxes.map((b) => (b.id === id ? { ...b, label } : b));
    persistHideTapeBoxes(next);
  };

  const handleDeleteTapeBox = (id: string) => {
    const next = hideTapeBoxes.filter((b) => b.id !== id);
    persistHideTapeBoxes(next);
  };

  const allTapeRevealed =
    hideTapeBoxes.length > 0 && hideTapeBoxes.every((b) => Boolean(b.revealed));

  const handleHideOrRevealAll = () => {
    if (hideTapeBoxes.length === 0) return;
    const targetRevealed = !allTapeRevealed;
    const next = hideTapeBoxes.map((b) => ({ ...b, revealed: targetRevealed }));
    persistHideTapeBoxes(next);
  };

  const handleToggleHideTapeMode = () => {
    const nextMode: HideTapeInteractionMode =
      hideTapeMode === 'peek' ? 'toggle' : 'peek';
    setHideTapeMode(nextMode);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('studyfey_hidetape_mode', nextMode);
    }
  };

  // Dynamic paper background aligned with camera pan & zoom (Infinite mode only; Paged mode draws ruling clipped inside each sheet)
  const getPaperBackgroundStyle = (): React.CSSProperties => {
    if (canvasMode === 'paged') {
      return {};
    }
    if (paperType === 'grid') {
      const step = 24 * camera.zoom;
      return {
        backgroundImage:
          'linear-gradient(to right,#27272a 1px,transparent 1px),linear-gradient(to bottom,#27272a 1px,transparent 1px)',
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      };
    }
    if (paperType === 'lined') {
      const step = 28 * camera.zoom;
      return {
        backgroundImage: 'linear-gradient(to bottom,#27272a 1px,transparent 1px)',
        backgroundSize: `100% ${step}px`,
        backgroundPosition: `0px ${camera.y}px`,
      };
    }
    if (paperType === 'dotted') {
      const step = 24 * camera.zoom;
      return {
        backgroundImage: 'radial-gradient(#3f3f46 1.2px, transparent 1.2px)',
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      };
    }
    return {};
  };

  const isCameraMoved =
    canvasMode === 'paged'
      ? Math.abs(camera.zoom - getDefaultCameraForMode().zoom) > 0.03
      : camera.x !== 0 || camera.y !== 0 || Math.abs(camera.zoom - 1) > 0.01;

  return (
    <div className="flex flex-col h-full w-full select-none" ref={containerRef}>
      {/* Floating Stylus Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-2 p-2 bg-oled-card/90 backdrop-blur-md border-b border-oled-border z-20">
        {/* 4 Distinct Writing Tools + Eraser + Hide Tape + Stylus Only Mode */}
        <div className="flex flex-wrap items-center gap-1.5">
          <div className="flex items-center gap-1 bg-oled-bg p-1 rounded-xl border border-oled-border">
            <button
              onClick={() => selectTool('ballpoint')}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                activeTool === 'ballpoint'
                  ? 'bg-brand-500 text-white shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Ballpoint Pen (Crisp uniform ink)"
              aria-label="Ballpoint Pen"
            >
              <PenLine className="w-4 h-4" />
              <span className="hidden xl:inline">Ballpoint</span>
            </button>
            <button
              onClick={() => selectTool('fountain')}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                activeTool === 'fountain'
                  ? 'bg-brand-500 text-white shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Fountain Pen (Calligraphy pressure & velocity width)"
              aria-label="Fountain Pen"
            >
              <PenTool className="w-4 h-4" />
              <span className="hidden xl:inline">Fountain</span>
            </button>
            <button
              onClick={() => selectTool('pencil')}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                activeTool === 'pencil'
                  ? 'bg-zinc-200 text-zinc-950 shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Pencil (Textured graphite grain & tilt sensitivity)"
              aria-label="Pencil"
            >
              <Pencil className="w-4 h-4" />
              <span className="hidden xl:inline">Pencil</span>
            </button>
            <button
              onClick={() => selectTool('highlighter')}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                activeTool === 'highlighter'
                  ? 'bg-amber-500 text-zinc-950 shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Highlighter (Wide translucent stroke behind ink)"
              aria-label="Highlighter"
            >
              <Highlighter className="w-4 h-4" />
              <span className="hidden xl:inline">Highlight</span>
            </button>
            <div className="h-4 w-[1px] bg-oled-border mx-0.5" />
            <button
              onClick={() => selectTool('eraser')}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                activeTool === 'eraser'
                  ? 'bg-rose-500 text-white shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title={
                eraserMode === 'stroke'
                  ? 'Stroke Eraser (Deletes whole touched stroke)'
                  : 'Partial Eraser (Erases exact touched pixels)'
              }
              aria-label="Eraser"
            >
              <Eraser className="w-4 h-4" />
              {activeTool === 'eraser' && (
                <span className="text-[10px] font-bold uppercase hidden sm:inline">
                  {eraserMode === 'stroke' ? 'Stroke' : 'Partial'}
                </span>
              )}
            </button>

            {/* Eraser Mode Sub-Toggle (Partial vs Stroke — StarNote Style) */}
            {activeTool === 'eraser' && (
              <div className="flex items-center gap-0.5 bg-oled-card p-0.5 rounded-lg border border-oled-border">
                <button
                  type="button"
                  onClick={() => handleSelectEraserMode('partial')}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition ${
                    eraserMode === 'partial'
                      ? 'bg-rose-500 text-white shadow-sm'
                      : 'text-oled-muted hover:text-white'
                  }`}
                  title="Partial Eraser: Erases only the area you swipe over"
                >
                  Partial
                </button>
                <button
                  type="button"
                  onClick={() => handleSelectEraserMode('stroke')}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition ${
                    eraserMode === 'stroke'
                      ? 'bg-rose-500 text-white shadow-sm'
                      : 'text-oled-muted hover:text-white'
                  }`}
                  title="Stroke Eraser: Deletes entire strokes on touch (StarNote style)"
                >
                  Stroke
                </button>
              </div>
            )}

            {/* StarNote-Style Lasso Selection Tool */}
            <button
              onClick={() => selectTool('lasso')}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                activeTool === 'lasso'
                  ? 'bg-cyan-500 text-zinc-950 font-semibold shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Lasso Tool (Circle strokes to move, recolor, duplicate, or delete)"
              aria-label="Lasso Tool"
            >
              <Lasso className="w-4 h-4" />
              <span className="hidden xl:inline">Lasso</span>
            </button>

            <button
              onClick={() => selectTool('hidetape')}
              className={`p-1.5 rounded-lg transition ${
                activeTool === 'hidetape'
                  ? 'bg-accent-500 text-white shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Hide Tape (Draw Occlusion Box)"
              aria-label="Hide Tape"
            >
              <EyeOff className="w-4 h-4" />
            </button>
          </div>

          {/* Stylus Only Mode Toggle (Palm Rejection + 1-Finger Scroll + 2-Finger Zoom) */}
          <button
            onClick={handleToggleStylusOnly}
            aria-pressed={stylusOnlyMode}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition ${
              stylusOnlyMode
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
            }`}
            title={
              stylusOnlyMode
                ? 'Stylus Only ON: S-Pen draws; 1-finger scrolls; 2-finger pinch/zoom; palm rejected'
                : 'Stylus Only OFF: Stylus, mouse, and single-finger draw (2-finger scrolls/zooms; large palm rejected)'
            }
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Stylus Only</span>
          </button>
        </div>

        {/* Hide Tape Controls (Mode Toggle & Hide All / Reveal All) */}
        <div className="flex items-center gap-1 bg-oled-bg p-1 rounded-xl border border-oled-border">
          <button
            onClick={handleToggleHideTapeMode}
            className="px-2 py-1 rounded-lg text-[11px] font-medium text-accent-300 hover:bg-oled-hover transition"
            title="Switch Hide Tape interaction between Tap to Peek (hold) and Tap to Toggle"
          >
            {hideTapeMode === 'peek' ? 'Tap to Peek' : 'Tap to Toggle'}
          </button>
          <div className="h-3.5 w-[1px] bg-oled-border" />
          <button
            onClick={handleHideOrRevealAll}
            disabled={hideTapeBoxes.length === 0}
            className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-medium text-zinc-200 hover:bg-oled-hover disabled:opacity-35 transition"
            title="Hide or Reveal all Hide Tape boxes"
          >
            {allTapeRevealed ? (
              <>
                <EyeOff className="w-3.5 h-3.5 text-amber-400" />
                <span>Hide All</span>
              </>
            ) : (
              <>
                <Eye className="w-3.5 h-3.5 text-emerald-400" />
                <span>Reveal All</span>
              </>
            )}
          </button>
        </div>

        {/* Independent Color Wheel & 6 Saved Favorite Slots (Pens/Pencil vs Highlighter) */}
        <ColorWheelPicker
          group={activeColorGroup}
          activeColor={currentColor}
          swatches={currentSwatches}
          onSelectColor={handleSelectColor}
          onSaveSwatch={handleSaveSwatch}
        />

        {/* Stroke Thickness Slider */}
        <div className="hidden sm:flex items-center gap-2 bg-oled-bg px-3 py-1.5 rounded-xl border border-oled-border text-xs text-oled-muted">
          <span>Size</span>
          <input
            type="range"
            min="1"
            max="20"
            value={strokeSize}
            onChange={(e) => setStrokeSize(parseInt(e.target.value, 10))}
            className="w-16 accent-brand-500 cursor-pointer"
          />
          <span className="font-mono text-zinc-300 w-5">{strokeSize}px</span>
        </div>

        {/* Paper Background Style Toggle (Grid / Lined / Dotted / Blank) */}
        <div className="flex items-center gap-1 bg-oled-bg p-1 rounded-xl border border-oled-border">
          <button
            onClick={() => onChangePaperType('grid')}
            className={`p-1.5 rounded-lg transition ${
              paperType === 'grid'
                ? 'bg-brand-500 text-white'
                : 'text-oled-muted hover:text-white'
            }`}
            title="Grid Paper"
          >
            <Grid className="w-4 h-4" />
          </button>
          <button
            onClick={() => onChangePaperType('lined')}
            className={`p-1.5 rounded-lg transition ${
              paperType === 'lined'
                ? 'bg-brand-500 text-white'
                : 'text-oled-muted hover:text-white'
            }`}
            title="Lined Paper"
          >
            <AlignJustify className="w-4 h-4" />
          </button>
          <button
            onClick={() => onChangePaperType('dotted')}
            className={`p-1.5 rounded-lg transition ${
              paperType === 'dotted'
                ? 'bg-brand-500 text-white'
                : 'text-oled-muted hover:text-white'
            }`}
            title="Dotted Paper"
          >
            <CircleDot className="w-4 h-4" />
          </button>
          <button
            onClick={() => onChangePaperType('blank')}
            className={`p-1.5 rounded-lg transition ${
              paperType === 'blank'
                ? 'bg-brand-500 text-white'
                : 'text-oled-muted hover:text-white'
            }`}
            title="Blank Paper"
          >
            <Square className="w-4 h-4" />
          </button>
        </div>

        {/* Canvas Mode Switcher (Pages vs Infinite) + New Note Button */}
        {(onChangeCanvasMode || onRequestNewNote) && (
          <div className="flex items-center gap-1">
            {onChangeCanvasMode && (
              <div className="flex items-center gap-0.5 bg-oled-bg p-1 rounded-xl border border-oled-border">
                <button
                  type="button"
                  onClick={() => onChangeCanvasMode('paged')}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
                    canvasMode === 'paged'
                      ? 'bg-brand-500 text-white shadow'
                      : 'text-oled-muted hover:text-white'
                  }`}
                  title="Normal Paged Notes (A4 / Letter / Wide)"
                >
                  <FileText className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Pages</span>
                </button>
                <button
                  type="button"
                  onClick={() => onChangeCanvasMode('infinite')}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] font-semibold transition ${
                    canvasMode === 'infinite'
                      ? 'bg-accent-500 text-white shadow'
                      : 'text-oled-muted hover:text-white'
                  }`}
                  title="Infinite Canvas Whiteboard"
                >
                  <InfinityIcon className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Infinite</span>
                </button>
              </div>
            )}

            {onRequestNewNote && (
              <button
                type="button"
                onClick={onRequestNewNote}
                className="flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-brand-500/20 border border-brand-500/40 text-brand-300 hover:bg-brand-500/30 text-xs font-semibold transition"
                title="Create a new Paged or Infinite Stylus Note"
              >
                <FilePlus className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">New Note</span>
              </button>
            )}
          </div>
        )}

        {/* Undo / Redo / Reset Camera / Clear / Export */}
        <div className="flex items-center gap-1">
          {isCameraMoved && (
            <button
              onClick={() => updateCamera(getDefaultCameraForMode())}
              className="px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-[10px] font-mono text-brand-300 hover:text-white flex items-center gap-1 transition"
              title="Reset View & Zoom"
            >
              <RotateCcw className="w-3 h-3" />
              <span>{Math.round(camera.zoom * 100)}%</span>
            </button>
          )}
          <button
            onClick={handleUndo}
            disabled={!canUndo}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover disabled:opacity-30 transition"
            title="Undo"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={handleRedo}
            disabled={historyRedoStack.length === 0}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover disabled:opacity-30 transition"
            title="Redo"
          >
            <Redo2 className="w-4 h-4" />
          </button>
          <button
            onClick={handleClear}
            disabled={strokes.length === 0 && hideTapeBoxes.length === 0}
            className="p-1.5 rounded-lg text-oled-muted hover:text-red-400 hover:bg-oled-hover disabled:opacity-30 transition"
            title="Clear Drawing & Hide Tape"
          >
            <Trash2 className="w-4 h-4" />
          </button>
          <button
            onClick={handleExportPNG}
            className="p-1.5 rounded-lg text-oled-muted hover:text-brand-300 hover:bg-oled-hover transition"
            title="Export Canvas to PNG"
          >
            <Download className="w-4 h-4" />
          </button>
        </div>
      </div>

      {/* Drawing Canvas Area with touch-action: none for Stylus Ergonomics */}
      <div
        ref={canvasAreaRef}
        className={`relative flex-1 w-full h-full overflow-hidden ${
          canvasMode === 'paged' ? 'bg-zinc-950/90' : 'bg-oled-bg'
        }`}
        style={getPaperBackgroundStyle()}
        onWheel={handleWheel}
      >
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          onPointerCancel={handlePointerCancel}
          className={`absolute inset-0 w-full h-full touch-none ${
            activeTool === 'lasso' ? 'cursor-move' : 'cursor-crosshair'
          }`}
          style={{ touchAction: 'none' }}
        />

        {/* Hide Tape Occlusion Boxes Overlay */}
        <HideTapeOverlay
          boxes={hideTapeBoxes}
          draftBox={draftTapeBox}
          camera={camera}
          interactionMode={hideTapeMode}
          activeColor={inkColor}
          isHideTapeToolActive={activeTool === 'hidetape'}
          onToggleBox={handleToggleBox}
          onUpdateLabel={handleUpdateTapeLabel}
          onDeleteBox={handleDeleteTapeBox}
        />

        {/* Floating StarNote-Style Lasso Selection Action Bar */}
        {(() => {
          if (selectedStrokeIds.size === 0) return null;
          const selBounds = getStrokesSelectionBounds(strokes, selectedStrokeIds);
          if (!selBounds) return null;
          const screenCenterX =
            ((selBounds.minX + selBounds.maxX) * 0.5) * camera.zoom + camera.x;
          const screenTopY = selBounds.minY * camera.zoom + camera.y;
          const clampedTop = Math.max(12, screenTopY - 48);
          const areaWidth = canvasAreaRef.current?.clientWidth || 800;
          const clampedLeft = Math.min(Math.max(140, screenCenterX), areaWidth - 140);

          return (
            <div
              onPointerDown={(e) => e.stopPropagation()}
              style={{
                left: `${clampedLeft}px`,
                top: `${clampedTop}px`,
              }}
              className="absolute -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-oled-panel/95 backdrop-blur-md border border-cyan-500/50 shadow-2xl text-xs animate-in fade-in zoom-in-95"
            >
              <span className="text-[10px] font-mono font-bold text-cyan-300 pr-1">
                {selectedStrokeIds.size} sel · Drag box
              </span>
              <div className="h-3.5 w-[1px] bg-oled-border" />
              <div className="flex items-center gap-1">
                {DEFAULT_INK_SWATCHES.map((swatch) => (
                  <button
                    key={swatch}
                    type="button"
                    onClick={() => handleRecolorLassoSelection(swatch)}
                    style={{ backgroundColor: swatch }}
                    className="w-4 h-4 rounded-full border border-zinc-500 hover:scale-110 transition"
                    title={`Recolor selection to ${swatch}`}
                  />
                ))}
              </div>
              <div className="h-3.5 w-[1px] bg-oled-border" />
              <button
                type="button"
                onClick={handleDuplicateLassoSelection}
                className="p-1 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition"
                title="Duplicate selected strokes"
              >
                <Copy className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleDeleteLassoSelection}
                className="p-1 rounded-lg text-rose-400 hover:text-rose-300 hover:bg-rose-500/15 transition"
                title="Delete selected strokes"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => {
                  selectedStrokeIdsRef.current = new Set();
                  setSelectedStrokeIds(new Set());
                }}
                className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
                title="Deselect"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          );
        })()}

        {/* Auto-Add Page Toast Indicator */}
        {autoPageToast && (
          <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-30 px-3 py-1 rounded-full bg-brand-500 text-white text-[11px] font-semibold shadow-lg animate-in fade-in slide-in-from-bottom-2">
            {autoPageToast}
          </div>
        )}

        {/* Floating Page Navigator & Sheet Controls (Normal Paged Notes Mode) */}
        {canvasMode === 'paged' && (
          <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex flex-wrap items-center justify-center gap-2 px-3 py-1.5 rounded-2xl bg-oled-panel/95 backdrop-blur-md border border-oled-border shadow-2xl text-xs">
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => jumpToPage(currentPageIndex - 1)}
                disabled={currentPageIndex <= 1}
                className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover disabled:opacity-30 transition"
                title="Previous Page"
              >
                <ChevronUp className="w-4 h-4" />
              </button>
              <span className="font-mono text-[11px] font-semibold text-white px-1.5">
                Page {currentPageIndex} / {safePageCount}
              </span>
              <button
                type="button"
                onClick={() => jumpToPage(currentPageIndex + 1)}
                disabled={currentPageIndex >= safePageCount}
                className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover disabled:opacity-30 transition"
                title="Next Page"
              >
                <ChevronDown className="w-4 h-4" />
              </button>
            </div>

            {onChangePageCount && (
              <>
                <div className="h-4 w-[1px] bg-oled-border" />
                <button
                  type="button"
                  onClick={handleAddPage}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-[11px] transition"
                  title="Append a new blank page"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Page</span>
                </button>
                {safePageCount > 1 && (
                  <button
                    type="button"
                    onClick={handleRemoveLastPage}
                    className="p-1 rounded-lg text-oled-muted hover:text-red-400 hover:bg-oled-hover transition"
                    title="Remove last page"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}

            {onChangePageSize && (
              <>
                <div className="h-4 w-[1px] bg-oled-border hidden sm:block" />
                <div className="hidden sm:flex items-center gap-0.5 bg-oled-bg p-0.5 rounded-lg border border-oled-border">
                  {(Object.keys(PAGE_DIMENSIONS) as NotePageSize[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onChangePageSize(sz)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition ${
                        pageSize === sz
                          ? 'bg-brand-500 text-white'
                          : 'text-oled-muted hover:text-white'
                      }`}
                    >
                      {PAGE_DIMENSIONS[sz].shortLabel}
                    </button>
                  ))}
                </div>
              </>
            )}

            {onChangePageBackground && (
              <>
                <div className="h-4 w-[1px] bg-oled-border hidden md:block" />
                <div className="hidden md:flex items-center gap-1.5" title="Page Paper Tone">
                  {(
                    [
                      { id: 'dark', cls: 'bg-[#111116]', label: 'OLED Dark' },
                      { id: 'paper', cls: 'bg-white', label: 'White Paper' },
                      { id: 'cream', cls: 'bg-[#fbf5e6]', label: 'Warm Cream' },
                    ] as Array<{ id: NotePageBackground; cls: string; label: string }>
                  ).map((tone) => (
                    <button
                      key={tone.id}
                      type="button"
                      onClick={() => onChangePageBackground(tone.id)}
                      title={tone.label}
                      className={`w-4 h-4 rounded-full border transition ${tone.cls} ${
                        pageBackground === tone.id
                          ? 'ring-2 ring-brand-400 border-brand-400 scale-110'
                          : 'border-zinc-500 opacity-75 hover:opacity-100'
                      }`}
                    />
                  ))}
                </div>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
