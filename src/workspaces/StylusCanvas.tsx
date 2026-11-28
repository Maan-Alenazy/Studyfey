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
  | 'hidetape';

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
  const [undoStack, setUndoStack] = useState<Stroke[]>([]);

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

  // Touch & middle-mouse pan/pinch tracking
  const navPointersRef = useRef<Map<number, { x: number; y: number }>>(new Map());
  const mousePanPointerIdRef = useRef<number | null>(null);
  const mousePanLastRef = useRef<{ x: number; y: number } | null>(null);
  const pinchStartRef = useRef<{
    distance: number;
    zoom: number;
    midWorldX: number;
    midWorldY: number;
  } | null>(null);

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
          setUndoStack([]);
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

      for (const stroke of strokeList) {
        if (!stroke.points || stroke.points.length < 2) continue;
        const bbox = getStrokeBoundingBox(stroke);
        if (!intersectsBoundingBox(bbox, viewBounds)) continue;

        if (stroke.tool === 'highlighter') {
          renderSingleStroke(hCtx, stroke, { taperEnd: true });
        } else if (stroke.tool === 'eraser') {
          renderSingleStroke(hCtx, stroke);
          renderSingleStroke(iCtx, stroke);
        } else {
          renderSingleStroke(iCtx, stroke, { taperEnd: true });
        }
      }

      // Composite paged sheets first (when paged), then highlight layer, then crisp ink layer on top
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawPagedSheets(ctx, dpr, cam, viewWidth, viewHeight);
      ctx.drawImage(layers.highlightCanvas, 0, 0);
      ctx.drawImage(layers.inkCanvas, 0, 0);
    },
    [ensureLayerBuffers, drawPagedSheets]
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
        activeTool === 'hidetape' ? lastWritingToolRef.current : activeTool;

      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawPagedSheets(ctx, dpr, cam, viewWidth, viewHeight);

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
    },
    [activeTool, currentColor, drawPagedSheets, ensureLayerBuffers, strokeSize]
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

    redrawAll(strokes, cameraRef.current);
  }, [strokes, redrawAll]);

  useEffect(() => {
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    return () => window.removeEventListener('resize', resizeCanvas);
  }, [resizeCanvas]);

  useEffect(() => {
    redrawAll(strokes, camera);
  }, [strokes, camera, redrawAll]);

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

  // Track 2-finger pinch / pan touch pointers
  const registerTouchNavPointer = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;

    navPointersRef.current.set(e.pointerId, { x: sx, y: sy });

    if (navPointersRef.current.size === 2) {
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

  // Pointer Handlers with True Palm Rejection, Stylus-Only Lock, and 2-Finger Pinch/Pan
  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current;
    if (!canvas) return;

    // 1. Strict palm / large contact area rejection (width > 20 || height > 20)
    if (isLargePalmContact(e)) {
      return;
    }

    // 2. Ignore stray touch touches while an active stylus stroke is in progress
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

    // 4. Handle Touch Events: allow 2-finger pinch/pan while keeping single-finger/palm blocked when Stylus Only is ON
    if (e.pointerType === 'touch') {
      if (stylusOnlyMode) {
        // Strictly ignore non-pen drawing; only register touch for 2-finger pinch/pan navigation
        canvas.setPointerCapture(e.pointerId);
        registerTouchNavPointer(e);
        return;
      }

      // Even when Stylus Only is OFF, landing a 2nd finger cancels drawing and starts 2-finger pinch/pan
      if (navPointersRef.current.size >= 1) {
        if (isDrawingRef.current) {
          isDrawingRef.current = false;
          activeDrawPointerIdRef.current = null;
          currentPointsRef.current = [];
          tapeDragStartRef.current = null;
          setDraftTapeBox(null);
          redrawAll(strokes, cameraRef.current);
        }
        canvas.setPointerCapture(e.pointerId);
        registerTouchNavPointer(e);
        return;
      }

      // Track first finger in case a 2nd finger lands right after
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

    canvas.setPointerCapture(e.pointerId);
    const rect = canvas.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;
    const world = screenToWorld(screenX, screenY, cameraRef.current);

    if (activeTool === 'hidetape') {
      isDrawingRef.current = true;
      activeDrawPointerIdRef.current = e.pointerId;
      tapeDragStartRef.current = { x: world.x, y: world.y };
      setDraftTapeBox({ x: world.x, y: world.y, width: 0, height: 0 });
      return;
    }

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
      updateCamera({
        ...cameraRef.current,
        x: cameraRef.current.x + dx,
        y: cameraRef.current.y + dy,
      });
      return;
    }

    // 2-Finger Pinch & Pan Navigation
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

        updateCamera({ x: nextX, y: nextY, zoom: nextZoom });
        return;
      }

      // Single finger in Stylus Only Mode must NEVER pan or draw
      if (stylusOnlyMode) {
        return;
      }
    }

    if (!isDrawingRef.current || activeDrawPointerIdRef.current !== e.pointerId) return;

    // Enforce Stylus Only Mode strictly during pointermove
    if (stylusOnlyMode && e.pointerType !== 'pen') return;

    // Hide Tape drag preview
    if (activeTool === 'hidetape' && tapeDragStartRef.current) {
      const world = screenToWorld(
        e.clientX - rect.left,
        e.clientY - rect.top,
        cameraRef.current
      );
      const start = tapeDragStartRef.current;
      setDraftTapeBox({
        x: Math.min(start.x, world.x),
        y: Math.min(start.y, world.y),
        width: Math.abs(world.x - start.x),
        height: Math.abs(world.y - start.y),
      });
      return;
    }

    // Read high-frequency coalesced stylus events + apply smoothing
    const nativeEvt = e.nativeEvent as PointerEvent;
    const rawCoalesced =
      typeof nativeEvt.getCoalescedEvents === 'function'
        ? nativeEvt.getCoalescedEvents()
        : [];
    const eventsToProcess = rawCoalesced.length > 0 ? rawCoalesced : [nativeEvt];
    const cam = cameraRef.current;

    let addedAny = false;
    for (const evt of eventsToProcess) {
      if (isLargePalmContact(evt)) continue;
      if (stylusOnlyMode && evt.pointerType !== 'pen') continue;

      const sx = evt.clientX - rect.left;
      const sy = evt.clientY - rect.top;
      const world = screenToWorld(sx, sy, cam);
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

      if (
        !prevPt ||
        Math.hypot(smoothed.x - prevPt.x, smoothed.y - prevPt.y) >= 0.35
      ) {
        currentPointsRef.current.push(smoothed);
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
    }

    // Strict Stylus Only Mode & Palm Contact gate on pointerup
    if (isLargePalmContact(e) || (stylusOnlyMode && e.pointerType !== 'pen')) {
      if (activeDrawPointerIdRef.current === e.pointerId) {
        isDrawingRef.current = false;
        activeDrawPointerIdRef.current = null;
        currentPointsRef.current = [];
        tapeDragStartRef.current = null;
        setDraftTapeBox(null);
      }
      return;
    }

    if (!isDrawingRef.current || activeDrawPointerIdRef.current !== e.pointerId) return;
    isDrawingRef.current = false;
    activeDrawPointerIdRef.current = null;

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

    const updatedStrokes = [...strokes, newStroke];
    setStrokes(updatedStrokes);
    setUndoStack([]);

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
    }
    if (activeDrawPointerIdRef.current === e.pointerId) {
      isDrawingRef.current = false;
      activeDrawPointerIdRef.current = null;
      currentPointsRef.current = [];
      tapeDragStartRef.current = null;
      setDraftTapeBox(null);
      redrawAll(strokes, cameraRef.current);
    }
  };

  // Mouse wheel / trackpad navigation:
  // In Paged mode: scroll vertically through pages; Ctrl/Cmd + wheel zooms at cursor.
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
      const minY = Math.min(24, rect.height - totalWorldHeight * cam.zoom - 100);
      const maxY = 120;
      const nextY = Math.min(maxY, Math.max(minY, cam.y - e.deltaY));
      const nextX = cam.x - e.deltaX;
      updateCamera({ ...cam, x: nextX, y: nextY });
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
    if (tool === 'ballpoint' || tool === 'fountain' || tool === 'pencil') {
      lastWritingToolRef.current = tool;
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

  // Undo / Redo / Clear / Export
  const handleUndo = async () => {
    if (strokes.length === 0) return;
    const last = strokes[strokes.length - 1];
    const newStrokes = strokes.slice(0, -1);
    setStrokes(newStrokes);
    setUndoStack((prev) => [...prev, last]);

    try {
      await db.strokes.delete(last.id);
    } catch (err) {
      console.warn('Failed to undo stroke:', err);
    }
  };

  const handleRedo = async () => {
    if (undoStack.length === 0) return;
    const restored = undoStack[undoStack.length - 1];
    setUndoStack((prev) => prev.slice(0, -1));
    const newStrokes = [...strokes, restored];
    setStrokes(newStrokes);

    try {
      await db.strokes.add(restored);
    } catch (err) {
      console.warn('Failed to redo stroke:', err);
    }
  };

  const handleClear = async () => {
    if (strokes.length === 0 && hideTapeBoxes.length === 0) return;
    if (window.confirm('Clear all stylus drawings and Hide Tape boxes on this note?')) {
      setStrokes([]);
      setUndoStack([]);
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
    const a = document.createElement('a');
    a.href = url;
    a.download = `studyfey-note-${noteId}.png`;
    a.click();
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
              className={`p-1.5 rounded-lg transition ${
                activeTool === 'eraser'
                  ? 'bg-zinc-700 text-white shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Eraser"
              aria-label="Eraser"
            >
              <Eraser className="w-4 h-4" />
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

          {/* Stylus Only Mode Toggle (Palm Rejection & Touch Lock) */}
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
                ? 'Stylus Only Mode ON: Only S-Pen draws; palm & single finger blocked; 2-finger pinch/pan active'
                : 'Stylus Only Mode OFF: Stylus, mouse, and single-finger small touch draw (large palm still rejected)'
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
            disabled={strokes.length === 0}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover disabled:opacity-30 transition"
            title="Undo"
          >
            <Undo2 className="w-4 h-4" />
          </button>
          <button
            onClick={handleRedo}
            disabled={undoStack.length === 0}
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
          className="absolute inset-0 w-full h-full touch-none cursor-crosshair"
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
