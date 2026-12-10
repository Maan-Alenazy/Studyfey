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
  ChevronLeft,
  ChevronRight,
  FilePlus,
  Lasso,
  Copy,
  X,
  Crosshair,
  ZoomIn,
  ZoomOut,
  Crop,
  Layers,
  ImagePlus,
  Mic,
  Move,
} from 'lucide-react';
import { db } from '../db';
import type {
  BookNavMode,
  CanvasImageItem,
  CanvasVoicePin,
  FlashcardBoundingBox,
  FlashcardSourceRef,
  HideTapeRegion,
  NoteCanvasMode,
  NotePageBackground,
  NotePageSize,
  NotePaperType,
  QuickCardDraft,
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
import {
  renderIncrementalStrokeSegments,
  renderLiveInitialDot,
  renderSingleStroke,
} from '../utils/inkRenderer';
import {
  loadStylusSettings,
  STYLUS_SETTINGS_EVENT,
  type StylusHandwritingSettings,
} from '../utils/stylusSettings';
import {
  beautifyCompletedStroke,
  extractCoalescedPointerEvents,
  initLowLatencyContext,
  resolveEffectivePressure,
  stabilizeIncomingPoint,
} from '../utils/stylusProcessing';
import { loadHideTapeBoxes, syncHideTapeBoxesToSM2 } from '../utils/hideTapeSync';
import {
  getCanonicalPageIndexForY,
  getPageRect,
  getPageVisualOffset,
  getVisualPageRect,
  PAGE_DIMENSIONS,
  PAGE_GAP,
  PAGE_TOP_MARGIN,
} from '../utils/noteDefaults';
import {
  BOOK_NAV_SETTINGS_EVENT,
  loadBookNavSettings,
  saveBookNavSettings,
} from '../utils/bookNavSettings';
import { detectScribbleToErase } from '../utils/scribbleToErase';
import {
  getPaperThemeDefinition,
  loadAutoInvertInk,
  normalizePaperTheme,
  PAPER_SETTINGS_EVENT,
  PAPER_THEME_LIST,
  resolveInkColorForPaper,
  saveAutoInvertInk,
} from '../utils/paperThemes';
import {
  applyCenterLockToCamera,
  computeZoomedCamera,
  getReferencePageWidth,
  loadCenterLockZoom,
  STYLUS_ZOOM_SETTINGS_EVENT,
} from '../utils/canvasZoom';
import {
  loadLaserSettings,
  saveLaserSettings,
  type LaserPointerSettings,
} from '../utils/laserPointer';
import {
  clampPointToRect,
  doesSegmentIntersectStroke,
  getStrokesSelectionBounds,
  isStrokeSelectedByLasso,
  translateStroke,
  type PageRect,
} from '../utils/lassoGeometry';
import {
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
  saveDataUrlToDevice,
} from '../utils/nativeBridge';
import {
  deleteMediaBlob,
  getMediaBlob,
  saveMediaBlob,
} from '../utils/mediaStore';
import { OrientationToggleButton } from '../components/OrientationToggleButton';
import { AudioCaptureControl } from '../components/AudioCaptureControl';
import { CanvasMediaOverlay } from '../components/CanvasMediaOverlay';
import {
  HideTapeOverlay,
  type DraftTapePreview,
  type HideTapeInteractionMode,
} from '../components/HideTapeOverlay';
import {
  TapeToolPopover,
  type TapeToolConfig,
} from '../components/TapeToolPopover';
import { ColorWheelPicker, type ColorTargetGroup } from '../components/ColorWheelPicker';
import { PaperThemeSelector } from '../components/PaperThemeSelector';
import {
  LaserPointerOverlay,
  type LaserOverlayHandle,
} from '../components/LaserPointerOverlay';
import { LaserToolbarControls } from '../components/LaserToolbarControls';
import { EraserPopover, type DualEraserMode } from '../components/EraserPopover';
import {
  SHAPE_HOLD_DURATION_MS,
  adjustSnappedShape,
  detectGeometricShape,
  generateShapePoints,
  getShapeControlHandles,
  getShapeLabel,
  type SnappedShape,
} from '../utils/shapeSnap';
import {
  eraseStrokesPrecisely,
  loadEraserSize,
  saveEraserSize,
} from '../utils/precisionEraser';

interface StylusCanvasProps {
  noteId: string;
  noteTitle?: string;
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
  onCreateFlashcard?: (draft: QuickCardDraft) => void;
  jumpHighlightRef?: FlashcardSourceRef | null;
  pendingLassoCaptureSide?: 'front' | 'back' | null;
  onCompleteLassoCapture?: (side: 'front' | 'back', imageDataUrl: string) => void;
  onCancelLassoCapture?: () => void;
}

type CanvasTool =
  | 'ballpoint'
  | 'fountain'
  | 'pencil'
  | 'highlighter'
  | 'eraser'
  | 'lasso'
  | 'clipcard'
  | 'laser'
  | 'hidetape';

type CanvasHistoryEntry =
  | { type: 'add'; strokes: Stroke[] }
  | { type: 'remove'; strokes: Stroke[] }
  | { type: 'replace'; before: Stroke[]; after: Stroke[] }
  | { type: 'split'; removed: Stroke[]; added: Stroke[] };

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
const STYLUS_ONLY_MODE_EVENT = 'studyfey-stylus-only-changed';
const LS_ERASER_MODE = 'studyfey_eraser_mode';
const LS_INK_COLOR = 'studyfey_ink_color';
const LS_HIGHLIGHTER_COLOR = 'studyfey_highlighter_color';
const LS_INK_SWATCHES = 'studyfey_ink_swatches';
const LS_HIGHLIGHTER_SWATCHES = 'studyfey_highlighter_swatches';
const LS_TAPE_CONFIG = 'studyfey_tape_config';

const DEFAULT_TAPE_CONFIG: TapeToolConfig = {
  shape: 'strip',
  pattern: 'stripes',
  color: '#F59E0B',
  thickness: 28,
};

function loadTapeConfig(): TapeToolConfig {
  if (typeof localStorage === 'undefined') return DEFAULT_TAPE_CONFIG;
  try {
    const raw = localStorage.getItem(LS_TAPE_CONFIG);
    if (!raw) return DEFAULT_TAPE_CONFIG;
    const parsed = JSON.parse(raw) as Partial<TapeToolConfig>;
    return {
      shape: parsed.shape === 'box' ? 'box' : 'strip',
      pattern:
        parsed.pattern === 'solid' ||
        parsed.pattern === 'stripes' ||
        parsed.pattern === 'dots' ||
        parsed.pattern === 'grid'
          ? parsed.pattern
          : 'stripes',
      color: typeof parsed.color === 'string' && parsed.color ? parsed.color : '#F59E0B',
      thickness:
        typeof parsed.thickness === 'number' && parsed.thickness >= 16 && parsed.thickness <= 64
          ? parsed.thickness
          : 28,
    };
  } catch {
    return DEFAULT_TAPE_CONFIG;
  }
}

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

function safeSetPointerCapture(el: Element | null | undefined, pointerId: number): void {
  if (!el || typeof el.setPointerCapture !== 'function') return;
  try {
    el.setPointerCapture(pointerId);
  } catch {
    // Mobile browsers (Samsung Internet / Chrome) can throw InvalidStateError/NotFoundError
  }
}

function safeReleasePointerCapture(el: Element | null | undefined, pointerId: number): void {
  if (!el || typeof el.releasePointerCapture !== 'function') return;
  try {
    if (typeof el.hasPointerCapture !== 'function' || el.hasPointerCapture(pointerId)) {
      el.releasePointerCapture(pointerId);
    }
  } catch {
    // Ignore if browser already released capture on stylus lift
  }
}

function makePlainStrokePoint(
  x: number,
  y: number,
  rawPressure: number | undefined,
  t: number,
  tiltX?: number,
  tiltY?: number
): StrokePoint {
  const safeX = Number.isFinite(x) ? x : 0;
  const safeY = Number.isFinite(y) ? y : 0;
  const safePressure =
    typeof rawPressure === 'number' && Number.isFinite(rawPressure) && rawPressure > 0
      ? Math.min(1, Math.max(0.05, rawPressure))
      : 0.5;
  const pt: StrokePoint = {
    x: safeX,
    y: safeY,
    pressure: safePressure,
    t: Number.isFinite(t) ? t : Date.now(),
  };
  if (typeof tiltX === 'number' && Number.isFinite(tiltX) && tiltX !== 0) {
    pt.tiltX = tiltX;
  }
  if (typeof tiltY === 'number' && Number.isFinite(tiltY) && tiltY !== 0) {
    pt.tiltY = tiltY;
  }
  return pt;
}

const LS_STROKE_FALLBACK_PREFIX = 'studyfey_strokes_fallback_';

function loadFallbackStrokes(noteId: string): Stroke[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(`${LS_STROKE_FALLBACK_PREFIX}${noteId}`);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as Stroke[]) : [];
  } catch {
    return [];
  }
}

function saveFallbackStrokes(noteId: string, strokes: Stroke[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(`${LS_STROKE_FALLBACK_PREFIX}${noteId}`, JSON.stringify(strokes));
  } catch {
    // Ignore quota errors on secondary web fallback
  }
}

function clearFallbackStrokes(noteId: string): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.removeItem(`${LS_STROKE_FALLBACK_PREFIX}${noteId}`);
  } catch {
    // Ignore storage access errors
  }
}

export const StylusCanvas: React.FC<StylusCanvasProps> = ({
  noteId,
  noteTitle,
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
  onCreateFlashcard,
  jumpHighlightRef,
  pendingLassoCaptureSide = null,
  onCompleteLassoCapture,
  onCancelLassoCapture,
}) => {
  // 2-layer low-latency canvas architecture (strict separation of active vs. committed ink):
  // 1) Bottom committedCanvas: static paged sheets + finished strokes (only updated on commit/undo/redo/erase/zoom/page/resize)
  // 2) Top activeCanvas: transparent desynchronized overlay (pointer-events: auto, touch-action: none) dedicated exclusively to the active stroke
  const committedCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const isDesynchronizedRef = useRef<boolean>(false);
  const lastRenderedActiveIdxRef = useRef<number>(0);
  const committedCacheMetaRef = useRef<{
    width: number;
    height: number;
    camX: number;
    camY: number;
    zoom: number;
    canvasMode: NoteCanvasMode;
    pageSize: NotePageSize;
    safePageCount: number;
    notesNavMode: BookNavMode;
    floatingPageIndex: number;
    pageBg: NotePageBackground;
    autoInvertInk: boolean;
  } | null>(null);
  const skipNextRedrawRef = useRef<{
    strokesRef: Stroke[];
    cam: CameraState;
  } | null>(null);

  // Local fallback paper background when parent doesn't supply onChangePageBackground (e.g., Feynman scratchpad)
  const [localPageBg, setLocalPageBg] = useState<NotePageBackground>(pageBackground);
  useEffect(() => {
    setLocalPageBg(pageBackground);
  }, [pageBackground]);
  const effectivePageBackground: NotePageBackground = onChangePageBackground
    ? pageBackground
    : localPageBg;
  const handlePaperBackgroundChange = useCallback(
    (bg: NotePageBackground) => {
      setLocalPageBg(bg);
      onChangePageBackground?.(bg);
    },
    [onChangePageBackground]
  );

  const containerRef = useRef<HTMLDivElement | null>(null);
  const canvasAreaRef = useRef<HTMLDivElement | null>(null);

  // Offscreen layered canvases for the static base layer (highlighters behind dark ink)
  const highlightLayerRef = useRef<HTMLCanvasElement | null>(null);
  const inkLayerRef = useRef<HTMLCanvasElement | null>(null);

  // Configurable stylus pressure, stabilization & beautification settings
  const [stylusSettings, setStylusSettings] = useState<StylusHandwritingSettings>(() =>
    loadStylusSettings()
  );
  const stylusSettingsRef = useRef<StylusHandwritingSettings>(stylusSettings);

  const [activeTool, setActiveTool] = useState<CanvasTool>('ballpoint');
  const [eraserMode, setEraserMode] = useState<DualEraserMode>(() => {
    if (typeof localStorage === 'undefined') return 'precision';
    return localStorage.getItem(LS_ERASER_MODE) === 'stroke' ? 'stroke' : 'precision';
  });
  const eraserModeRef = useRef<DualEraserMode>(eraserMode);
  const [eraserSize, setEraserSize] = useState<number>(() => loadEraserSize());
  const eraserSizeRef = useRef<number>(eraserSize);
  const [isEraserPopoverOpen, setIsEraserPopoverOpen] = useState<boolean>(false);
  const [tapeConfig, setTapeConfig] = useState<TapeToolConfig>(() => loadTapeConfig());
  const tapeConfigRef = useRef<TapeToolConfig>(tapeConfig);
  const [isTapePopoverOpen, setIsTapePopoverOpen] = useState<boolean>(false);
  const lastWritingToolRef = useRef<'ballpoint' | 'fountain' | 'pencil'>('ballpoint');

  // Stylus-Only Palm Rejection: defaults to false on web/mouse/touch until user enables it
  // OR a hardware stylus (`pointerType === 'pen'`) is automatically detected!
  const [stylusOnlyMode, setStylusOnlyMode] = useState<boolean>(() => {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(LS_STYLUS_ONLY) === 'true';
  });
  const stylusOnlyModeRef = useRef<boolean>(stylusOnlyMode);
  const lastPenUpTimeRef = useRef<number>(0);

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

  // Ephemeral Laser Pointer settings & overlay handle (trails never stored in IndexedDB)
  const laserOverlayRef = useRef<LaserOverlayHandle | null>(null);
  const activeLaserPointerIdRef = useRef<number | null>(null);
  const [laserSettings, setLaserSettings] = useState<LaserPointerSettings>(() =>
    loadLaserSettings()
  );

  // Non-destructive ink readability auto-inversion & Center-Lock Zoom preferences
  const [autoInvertInk, setAutoInvertInk] = useState<boolean>(() => loadAutoInvertInk());
  const [centerLockZoom, setCenterLockZoom] = useState<boolean>(() => loadCenterLockZoom());
  const centerLockZoomRef = useRef<boolean>(centerLockZoom);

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

  // Dual Eraser state (Stroke Eraser & Precision Eraser)
  const eraserLastWorldRef = useRef<{ x: number; y: number } | null>(null);
  const eraserCursorRef = useRef<{ x: number; y: number } | null>(null);
  const strokeEraserErasedRef = useRef<Stroke[]>([]);
  const precisionEraseOriginalsRef = useRef<Map<string, Stroke>>(new Map());
  const precisionEraseTempIdsRef = useRef<Set<string>>(new Set());

  // Hold-to-Snap Geometric Shapes state (zero overhead during normal drawing)
  const shapeHoldTimerRef = useRef<number | null>(null);
  const shapeHoldAnchorRef = useRef<{ x: number; y: number } | null>(null);
  const snappedShapeRef = useRef<SnappedShape | null>(null);
  const snappedShapeToolRef = useRef<StrokeTool>('ballpoint');

  // Active page bounds lock & visual-to-canonical page offset for Normal Paged Notes
  const activeStrokePageRectRef = useRef<PageRect | null>(null);
  const activeStrokePageOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  // Notes Page Navigation Mode ('vertical' Scroll Down | 'horizontal' Side Scrolling | 'floating' Floating Top Bar)
  const [notesNavMode, setNotesNavMode] = useState<BookNavMode>(
    () => loadBookNavSettings().notesNavMode
  );
  const notesNavModeRef = useRef<BookNavMode>(notesNavMode);
  const [floatingPageIndex, setFloatingPageIndex] = useState<number>(0);
  const floatingPageIndexRef = useRef<number>(0);

  // Smooth momentum / inertia scrolling state after finger or pan lift
  const inertiaRafRef = useRef<number | null>(null);
  const panVelocitySamplesRef = useRef<Array<{ x: number; y: number; t: number }>>([]);

  // Auto-add page / gesture feedback toast & cooldown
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
  const [draftTapeBox, setDraftTapeBox] = useState<DraftTapePreview | null>(null);

  // Clip-Region-to-Flashcard selection box & jump-back highlight state
  const [clipCardBox, setClipCardBox] = useState<FlashcardBoundingBox | null>(null);
  const [clipCardFinished, setClipCardFinished] = useState(false);
  const clipDragStartRef = useRef<{ x: number; y: number } | null>(null);
  const [activeJumpHighlight, setActiveJumpHighlight] =
    useState<FlashcardBoundingBox | null>(null);
  const jumpHighlightTimerRef = useRef<number | null>(null);

  // Canvas reference images (drawn underneath ink) & voice note pins
  const [canvasImages, setCanvasImages] = useState<CanvasImageItem[]>([]);
  const canvasImagesRef = useRef<CanvasImageItem[]>([]);
  const [canvasVoicePins, setCanvasVoicePins] = useState<CanvasVoicePin[]>([]);
  const [isArrangingImages, setIsArrangingImages] = useState(false);
  const [isVoicePinPopoverOpen, setIsVoicePinPopoverOpen] = useState(false);
  const [canvasImagesVersion, setCanvasImagesVersion] = useState(0);
  const canvasImageInputRef = useRef<HTMLInputElement | null>(null);
  const loadedCanvasImageMapRef = useRef<Map<string, HTMLImageElement>>(new Map());
  const canvasImageUrlMapRef = useRef<Map<string, string>>(new Map());

  // Camera pan & zoom state
  const [camera, setCamera] = useState<CameraState>({ x: 0, y: 0, zoom: 1 });
  const cameraRef = useRef<CameraState>({ x: 0, y: 0, zoom: 1 });

  const isDrawingRef = useRef(false);
  const activeDrawPointerIdRef = useRef<number | null>(null);
  const activePenPointerIdRef = useRef<number | null>(null);
  const currentStrokeRef = useRef<StrokePoint[]>([]);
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
    centerLockZoomRef.current = centerLockZoom;
  }, [centerLockZoom]);

  useEffect(() => {
    stylusSettingsRef.current = stylusSettings;
  }, [stylusSettings]);

  useEffect(() => {
    eraserModeRef.current = eraserMode;
  }, [eraserMode]);

  useEffect(() => {
    eraserSizeRef.current = eraserSize;
  }, [eraserSize]);

  useEffect(() => {
    stylusOnlyModeRef.current = stylusOnlyMode;
  }, [stylusOnlyMode]);

  useEffect(() => {
    tapeConfigRef.current = tapeConfig;
  }, [tapeConfig]);

  const showCanvasToast = useCallback((message: string, durationMs = 1800) => {
    setAutoPageToast(message);
    if (autoPageToastTimerRef.current) {
      window.clearTimeout(autoPageToastTimerRef.current);
    }
    autoPageToastTimerRef.current = window.setTimeout(() => {
      setAutoPageToast(null);
    }, durationMs);
  }, []);

  const cancelShapeHoldTimer = useCallback(() => {
    if (shapeHoldTimerRef.current !== null) {
      window.clearTimeout(shapeHoldTimerRef.current);
      shapeHoldTimerRef.current = null;
    }
    shapeHoldAnchorRef.current = null;
  }, []);

  const autoEnableStylusOnlyFromPen = useCallback(() => {
    if (stylusOnlyModeRef.current) return;
    stylusOnlyModeRef.current = true;
    setStylusOnlyMode(true);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_STYLUS_ONLY, 'true');
    }
    window.dispatchEvent(new CustomEvent(STYLUS_ONLY_MODE_EVENT, { detail: true }));
    showCanvasToast('Stylus detected — Palm Rejection ON', 2000);
  }, [showCanvasToast]);

  useEffect(() => {
    notesNavModeRef.current = notesNavMode;
  }, [notesNavMode]);

  useEffect(() => {
    floatingPageIndexRef.current = floatingPageIndex;
  }, [floatingPageIndex]);

  const stopPanInertia = useCallback(() => {
    if (inertiaRafRef.current !== null) {
      window.cancelAnimationFrame(inertiaRafRef.current);
      inertiaRafRef.current = null;
    }
  }, []);

  useEffect(() => {
    const syncZoomSetting = () => {
      const next = loadCenterLockZoom();
      centerLockZoomRef.current = next;
      setCenterLockZoom(next);
    };
    const syncPaperSetting = () => {
      setAutoInvertInk(loadAutoInvertInk());
    };
    const syncStylusSetting = () => {
      const next = loadStylusSettings();
      stylusSettingsRef.current = next;
      setStylusSettings(next);
    };
    const syncStylusOnlySetting = () => {
      if (typeof localStorage === 'undefined') return;
      const next = localStorage.getItem(LS_STYLUS_ONLY) === 'true';
      stylusOnlyModeRef.current = next;
      setStylusOnlyMode(next);
    };
    const syncNotesNavMode = () => {
      const next = loadBookNavSettings().notesNavMode;
      notesNavModeRef.current = next;
      setNotesNavMode(next);
    };
    window.addEventListener(STYLUS_ZOOM_SETTINGS_EVENT, syncZoomSetting);
    window.addEventListener(PAPER_SETTINGS_EVENT, syncPaperSetting);
    window.addEventListener(STYLUS_SETTINGS_EVENT, syncStylusSetting);
    window.addEventListener(STYLUS_ONLY_MODE_EVENT, syncStylusOnlySetting);
    window.addEventListener(BOOK_NAV_SETTINGS_EVENT, syncNotesNavMode);
    return () => {
      window.removeEventListener(STYLUS_ZOOM_SETTINGS_EVENT, syncZoomSetting);
      window.removeEventListener(PAPER_SETTINGS_EVENT, syncPaperSetting);
      window.removeEventListener(STYLUS_SETTINGS_EVENT, syncStylusSetting);
      window.removeEventListener(STYLUS_ONLY_MODE_EVENT, syncStylusOnlySetting);
      window.removeEventListener(BOOK_NAV_SETTINGS_EVENT, syncNotesNavMode);
      stopPanInertia();
      if (autoPageToastTimerRef.current) {
        window.clearTimeout(autoPageToastTimerRef.current);
      }
      if (jumpHighlightTimerRef.current) {
        window.clearTimeout(jumpHighlightTimerRef.current);
      }
      if (shapeHoldTimerRef.current !== null) {
        window.clearTimeout(shapeHoldTimerRef.current);
      }
    };
  }, [stopPanInertia]);

  // Clear clip box / eraser popover when switching tools
  useEffect(() => {
    if (activeTool !== 'clipcard') {
      setClipCardBox(null);
      setClipCardFinished(false);
      clipDragStartRef.current = null;
    }
    if (activeTool !== 'eraser') {
      setIsEraserPopoverOpen(false);
      eraserCursorRef.current = null;
    }
    if (activeTool !== 'hidetape') {
      setIsTapePopoverOpen(false);
    }
  }, [activeTool]);

  const pendingLassoCaptureSideRef = useRef<'front' | 'back' | null>(pendingLassoCaptureSide);
  useEffect(() => {
    pendingLassoCaptureSideRef.current = pendingLassoCaptureSide;
    if (pendingLassoCaptureSide) {
      setActiveTool('lasso');
      setIsEraserPopoverOpen(false);
      setIsTapePopoverOpen(false);
      selectedStrokeIdsRef.current = new Set();
      setSelectedStrokeIds(new Set());
      redrawAll(strokesRef.current, cameraRef.current);
    }
  }, [pendingLassoCaptureSide]);

  // Render any world-coordinate box (from Lasso or Clip Region tool) into a crisp PNG data URL
  const renderWorldRegionToDataUrl = useCallback(
    (rawBox: FlashcardBoundingBox, strokeSubset?: Stroke[]): { box: FlashcardBoundingBox; imageDataUrl?: string } => {
      const pad = 16;
      const box: FlashcardBoundingBox = {
        x: Math.round(rawBox.x - pad),
        y: Math.round(rawBox.y - pad),
        width: Math.max(40, Math.round(rawBox.width + pad * 2)),
        height: Math.max(40, Math.round(rawBox.height + pad * 2)),
      };

      const maxDim = 1100;
      const scale = Math.min(2, maxDim / Math.max(box.width, box.height));
      const outW = Math.max(40, Math.round(box.width * scale));
      const outH = Math.max(40, Math.round(box.height * scale));

      const off = document.createElement('canvas');
      off.width = outW;
      off.height = outH;
      const ctx = off.getContext('2d');
      let imageDataUrl: string | undefined;

      if (ctx) {
        const themeDef = getPaperThemeDefinition(effectivePageBackground);
        ctx.fillStyle = themeDef.fill;
        ctx.fillRect(0, 0, outW, outH);

        ctx.save();
        ctx.scale(outW / box.width, outH / box.height);
        ctx.translate(-box.x, -box.y);

        const targetStrokes = strokeSubset || strokesRef.current;
        const viewBox = {
          minX: box.x,
          minY: box.y,
          maxX: box.x + box.width,
          maxY: box.y + box.height,
        };

        // Render highlighters behind ink
        const highlighters = targetStrokes.filter((s) => s.tool === 'highlighter');
        const inks = targetStrokes.filter((s) => s.tool !== 'highlighter' && s.tool !== 'eraser');

        for (const s of [...highlighters, ...inks]) {
          const sBox = getStrokeBoundingBox(s);
          if (!intersectsBoundingBox(sBox, viewBox)) continue;
          const displayColor = resolveInkColorForPaper(s.color, effectivePageBackground, autoInvertInk, s.tool);
          renderSingleStroke(
            ctx,
            displayColor === s.color ? s : { ...s, color: displayColor },
            { taperEnd: true, stylusSettings: stylusSettingsRef.current }
          );
        }
        ctx.restore();

        imageDataUrl = off.toDataURL('image/png');
      }

      return { box, imageDataUrl };
    },
    [effectivePageBackground, autoInvertInk]
  );

  // Capture any world-coordinate box (from Lasso or Clip Region tool) into a crisp PNG Flashcard draft
  const captureWorldRegionToFlashcard = useCallback(
    (rawBox: FlashcardBoundingBox, strokeSubset?: Stroke[]) => {
      const { box, imageDataUrl } = renderWorldRegionToDataUrl(rawBox, strokeSubset);

      // If we are in two-sided capture mode for an open draft card, send the captured PNG straight back
      const activeCaptureSide = pendingLassoCaptureSideRef.current;
      if (activeCaptureSide && onCompleteLassoCapture && imageDataUrl) {
        selectedStrokeIdsRef.current = new Set();
        setSelectedStrokeIds(new Set());
        redrawAll(strokesRef.current, cameraRef.current);
        onCompleteLassoCapture(activeCaptureSide, imageDataUrl);
        return;
      }

      if (!onCreateFlashcard) return;

      let resolvedPageNumber: number | undefined;
      if (canvasMode === 'paged') {
        const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
        const centerY = box.y + box.height / 2;
        const idx = Math.floor((centerY - PAGE_TOP_MARGIN) / (dim.height + PAGE_GAP));
        resolvedPageNumber = Math.min(Math.max(1, pageCount), Math.max(1, idx + 1));
      }

      onCreateFlashcard({
        imageDataUrl,
        sourceRef: {
          noteId,
          noteTitle: noteTitle || 'Written Note',
          pageNumber: resolvedPageNumber,
          boundingBox: box,
          kind: 'stylus',
        },
      });
    },
    [
      renderWorldRegionToDataUrl,
      onCompleteLassoCapture,
      onCreateFlashcard,
      canvasMode,
      pageSize,
      pageCount,
      noteId,
      noteTitle,
    ]
  );

  // Jump-Back from Flashcard: pan to exact page/boundingBox and pulse highlight outline
  useEffect(() => {
    if (!jumpHighlightRef || jumpHighlightRef.noteId !== noteId) return;
    const area = canvasAreaRef.current || containerRef.current;
    const viewW = area?.clientWidth || 800;
    const viewH = area?.clientHeight || 600;
    const cam = cameraRef.current;

    if (jumpHighlightRef.boundingBox) {
      const bb = jumpHighlightRef.boundingBox;
      const targetZoom = Math.min(1.6, Math.max(0.75, cam.zoom));
      const centerWorldX = bb.x + bb.width / 2;
      const centerWorldY = bb.y + bb.height / 2;
      const nextCam: CameraState = {
        x: Math.round(viewW / 2 - centerWorldX * targetZoom),
        y: Math.round(viewH / 2 - centerWorldY * targetZoom),
        zoom: targetZoom,
      };
      cameraRef.current = nextCam;
      setCamera(nextCam);
      setActiveJumpHighlight(bb);
    } else if (canvasMode === 'paged' && jumpHighlightRef.pageNumber) {
      const clamped = Math.min(Math.max(1, pageCount), Math.max(1, jumpHighlightRef.pageNumber));
      const pageRect = getPageRect(clamped - 1, pageSize);
      const nextCam: CameraState = {
        ...cam,
        y: Math.round(24 - pageRect.y * cam.zoom),
      };
      cameraRef.current = nextCam;
      setCamera(nextCam);
      setActiveJumpHighlight({
        x: pageRect.x,
        y: pageRect.y,
        width: pageRect.width,
        height: pageRect.height,
      });
    }

    if (jumpHighlightTimerRef.current) window.clearTimeout(jumpHighlightTimerRef.current);
    jumpHighlightTimerRef.current = window.setTimeout(() => {
      setActiveJumpHighlight(null);
    }, 3000);
  }, [jumpHighlightRef, noteId, canvasMode, pageCount, pageSize]);

  const activeColorGroup: ColorTargetGroup =
    activeTool === 'highlighter'
      ? 'highlighter'
      : activeTool === 'laser'
      ? 'laser'
      : 'ink';
  const currentColor =
    activeColorGroup === 'highlighter'
      ? highlighterColor
      : activeColorGroup === 'laser'
      ? laserSettings.color
      : inkColor;
  const currentSwatches =
    activeColorGroup === 'highlighter' ? highlighterSwatches : inkSwatches;

  const updateCamera = useCallback(
    (next: CameraState) => {
      const area = canvasAreaRef.current || containerRef.current;
      const viewWidth = area ? area.clientWidth : 900;
      const pageWidth = getReferencePageWidth(canvasMode, pageSize, viewWidth);
      const allowCenterLock =
        centerLockZoomRef.current &&
        !(canvasMode === 'paged' && notesNavModeRef.current === 'horizontal');
      const finalCam = applyCenterLockToCamera(next, {
        centerLockEnabled: allowCenterLock,
        viewportWidth: viewWidth,
        pageWidth,
      });
      cameraRef.current = finalCam;
      setCamera(finalCam);
    },
    [canvasMode, pageSize]
  );

  // Immediately re-center horizontal position when Center-Lock Zoom is enabled
  useEffect(() => {
    if (centerLockZoom) {
      updateCamera(cameraRef.current);
    }
  }, [centerLockZoom, updateCamera]);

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

  const clearActiveLayer = useCallback(() => {
    const activeCanvas = activeCanvasRef.current;
    if (activeCanvas && !activeCtxRef.current) {
      const res = initLowLatencyContext(activeCanvas, false);
      activeCtxRef.current = res.ctx;
      isDesynchronizedRef.current = res.isDesynchronized;
    }
    const activeCtx = activeCtxRef.current;
    if (activeCanvas) {
      activeCanvas.style.opacity = '1';
      if (activeCtx) {
        activeCtx.setTransform(1, 0, 0, 1, 0, 0);
        activeCtx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
      }
    }
    lastRenderedActiveIdxRef.current = 0;
  }, []);

  // Load strokes & Hide Tape boxes for note from IndexedDB (with web-safe localStorage fallback)
  useEffect(() => {
    let isMounted = true;
    const loadNoteCanvasData = async () => {
      let loadedStrokes: Stroke[] = [];
      let loadedBoxes: HideTapeRegion[] = [];
      try {
        loadedStrokes = await db.strokes.where('noteId').equals(noteId).toArray();
        const fallback = loadFallbackStrokes(noteId);
        if (fallback.length > 0) {
          const existingIds = new Set(loadedStrokes.map((s) => s.id));
          const merged = [...loadedStrokes];
          for (const fs of fallback) {
            if (!existingIds.has(fs.id)) {
              merged.push(fs);
            }
          }
          loadedStrokes = merged;
        }
      } catch (err) {
        console.warn('Could not load strokes from IndexedDB, using localStorage fallback', noteId, err);
        loadedStrokes = loadFallbackStrokes(noteId);
      }

      try {
        loadedBoxes = await loadHideTapeBoxes(noteId);
      } catch (err) {
        console.warn('Could not load Hide Tape boxes for note', noteId, err);
      }

      let loadedCanvasImages: CanvasImageItem[] = [];
      let loadedVoicePins: CanvasVoicePin[] = [];
      try {
        const noteRecord = await db.notes.get(noteId);
        if (noteRecord) {
          if (Array.isArray(noteRecord.canvasImages)) {
            loadedCanvasImages = noteRecord.canvasImages;
          }
          if (Array.isArray(noteRecord.canvasVoicePins)) {
            loadedVoicePins = noteRecord.canvasVoicePins;
          }
        }
      } catch {
        // ignore
      }

      if (isMounted) {
        setStrokes(loadedStrokes);
        strokesRef.current = loadedStrokes;
        setHistoryUndoStack([]);
        setHistoryRedoStack([]);
        setSelectedStrokeIds(new Set());
        setHideTapeBoxes(loadedBoxes);
        setCanvasImages(loadedCanvasImages);
        canvasImagesRef.current = loadedCanvasImages;
        setCanvasVoicePins(loadedVoicePins);
        setIsArrangingImages(false);
        setIsVoicePinPopoverOpen(false);
      }
    };
    committedCacheMetaRef.current = null;
    skipNextRedrawRef.current = null;
    void loadNoteCanvasData();
    clearActiveLayer();
    laserOverlayRef.current?.clear();
    return () => {
      isMounted = false;
    };
  }, [noteId, clearActiveLayer]);

  // Keep canvasImagesRef synced and hydrate HTMLImageElements from IndexedDB mediaStore
  useEffect(() => {
    canvasImagesRef.current = canvasImages;
    let cancelled = false;
    const missing = canvasImages.filter(
      (item) => item.mediaId && !loadedCanvasImageMapRef.current.has(item.mediaId)
    );
    if (missing.length === 0) return;

    void (async () => {
      let loadedAny = false;
      for (const item of missing) {
        const rec = await getMediaBlob(item.mediaId);
        if (cancelled || !rec || !rec.blob) continue;
        const url = URL.createObjectURL(rec.blob);
        canvasImageUrlMapRef.current.set(item.mediaId, url);
        await new Promise<void>((resolve) => {
          const img = new Image();
          img.onload = () => {
            if (!cancelled) {
              loadedCanvasImageMapRef.current.set(item.mediaId, img);
              loadedAny = true;
            }
            resolve();
          };
          img.onerror = () => resolve();
          img.src = url;
        });
      }
      if (!cancelled && loadedAny) {
        setCanvasImagesVersion((v) => v + 1);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [canvasImages]);

  useEffect(() => {
    return () => {
      canvasImageUrlMapRef.current.forEach((url) => URL.revokeObjectURL(url));
      canvasImageUrlMapRef.current.clear();
      loadedCanvasImageMapRef.current.clear();
    };
  }, []);

  const persistCanvasImages = useCallback(
    (next: CanvasImageItem[]) => {
      setCanvasImages(next);
      canvasImagesRef.current = next;
      setCanvasImagesVersion((v) => v + 1);
      void db.notes.update(noteId, { canvasImages: next, updatedAt: Date.now() });
    },
    [noteId]
  );

  const persistCanvasVoicePins = useCallback(
    (next: CanvasVoicePin[]) => {
      setCanvasVoicePins(next);
      void db.notes.update(noteId, { canvasVoicePins: next, updatedAt: Date.now() });
    },
    [noteId]
  );

  const getViewportCenterCanonicalWorld = useCallback((): { x: number; y: number } => {
    const area = canvasAreaRef.current || containerRef.current;
    const w = area?.clientWidth || 700;
    const h = area?.clientHeight || 500;
    const cam = cameraRef.current;
    const visWorld = screenToWorld(w * 0.5, h * 0.45, cam);
    if (canvasMode === 'paged' && notesNavModeRef.current !== 'vertical') {
      const count = Math.max(1, pageCount || 1);
      let targetIdx = 0;
      if (notesNavModeRef.current === 'floating') {
        targetIdx = Math.min(count - 1, Math.max(0, floatingPageIndexRef.current));
      } else {
        const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
        const centerWorldX = (w / 2 - cam.x) / Math.max(0.1, cam.zoom);
        const computedIdx = Math.floor((centerWorldX - PAGE_TOP_MARGIN) / (dim.width + PAGE_GAP));
        targetIdx = Math.min(count - 1, Math.max(0, computedIdx));
      }
      const rect = getPageRect(targetIdx, pageSize);
      return {
        x: Math.round(rect.x + rect.width * 0.5),
        y: Math.round(rect.y + rect.height * 0.35),
      };
    }
    return { x: Math.round(visWorld.x), y: Math.round(visWorld.y) };
  }, [canvasMode, pageSize, pageCount]);

  const handleInsertCanvasImageFile = useCallback(
    async (file: File) => {
      try {
        const saved = await saveMediaBlob(file, {
          kind: 'image',
          name: file.name || 'Reference Image',
          mimeType: file.type || undefined,
        });
        const url = URL.createObjectURL(saved.blob);
        canvasImageUrlMapRef.current.set(saved.id, url);
        const dims = await new Promise<{ w: number; h: number }>((resolve) => {
          const img = new Image();
          img.onload = () => {
            loadedCanvasImageMapRef.current.set(saved.id, img);
            const maxDim = 360;
            const natW = img.naturalWidth || 320;
            const natH = img.naturalHeight || 240;
            const scale = Math.min(1, maxDim / Math.max(natW, natH));
            resolve({
              w: Math.max(100, Math.round(natW * scale)),
              h: Math.max(80, Math.round(natH * scale)),
            });
          };
          img.onerror = () => resolve({ w: 280, h: 200 });
          img.src = url;
        });

        const center = getViewportCenterCanonicalWorld();
        const newItem: CanvasImageItem = {
          id: `cimg-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          mediaId: saved.id,
          x: Math.round(center.x - dims.w / 2),
          y: Math.round(center.y - dims.h / 2),
          width: dims.w,
          height: dims.h,
          name: saved.name,
          createdAt: Date.now(),
        };
        persistCanvasImages([...canvasImagesRef.current, newItem]);
        setIsArrangingImages(true);
        showCanvasToast('Image added under ink — drag or resize, then tap Done', 2600);
      } catch (err) {
        showCanvasToast(
          `Could not insert image: ${(err as Error)?.message || 'error'}`,
          2400
        );
      }
    },
    [getViewportCenterCanonicalWorld, persistCanvasImages, showCanvasToast]
  );

  const handleTriggerCanvasImagePicker = async () => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker('image/*,.png,.jpg,.jpeg,.webp,.gif');
        if (picked) {
          await handleInsertCanvasImageFile(picked);
        }
        return;
      } catch {
        // fallback to input
      }
    }
    canvasImageInputRef.current?.click();
  };

  const handleUpdateCanvasImage = useCallback(
    (id: string, patch: Partial<CanvasImageItem>) => {
      const next = canvasImagesRef.current.map((img) =>
        img.id === id ? { ...img, ...patch } : img
      );
      persistCanvasImages(next);
    },
    [persistCanvasImages]
  );

  const handleDeleteCanvasImage = useCallback(
    (id: string) => {
      const target = canvasImagesRef.current.find((img) => img.id === id);
      const next = canvasImagesRef.current.filter((img) => img.id !== id);
      persistCanvasImages(next);
      if (target?.mediaId) {
        void deleteMediaBlob(target.mediaId);
      }
      if (next.length === 0) setIsArrangingImages(false);
    },
    [persistCanvasImages]
  );

  const handleUpdateCanvasVoicePin = useCallback(
    (id: string, patch: Partial<CanvasVoicePin>) => {
      setCanvasVoicePins((prev) => {
        const next = prev.map((p) => (p.id === id ? { ...p, ...patch } : p));
        void db.notes.update(noteId, { canvasVoicePins: next, updatedAt: Date.now() });
        return next;
      });
    },
    [noteId]
  );

  const handleDeleteCanvasVoicePin = useCallback(
    (id: string) => {
      setCanvasVoicePins((prev) => {
        const target = prev.find((p) => p.id === id);
        const next = prev.filter((p) => p.id !== id);
        void db.notes.update(noteId, { canvasVoicePins: next, updatedAt: Date.now() });
        if (target?.mediaId) {
          void deleteMediaBlob(target.mediaId);
        }
        return next;
      });
    },
    [noteId]
  );

  const safePageCount = Math.max(1, pageCount || 1);

  // Clamp floatingPageIndex whenever note or pageCount changes
  useEffect(() => {
    setFloatingPageIndex((prev) => {
      const clamped = Math.min(safePageCount - 1, Math.max(0, prev));
      floatingPageIndexRef.current = clamped;
      return clamped;
    });
  }, [safePageCount]);

  useEffect(() => {
    floatingPageIndexRef.current = 0;
    setFloatingPageIndex(0);
  }, [noteId]);

  // Helper to compute ideal centered camera for Paged mode across vertical / horizontal / floating layouts
  const getDefaultCameraForMode = useCallback(
    (targetPageIdx = 0): CameraState => {
      if (canvasMode !== 'paged') {
        return { x: 0, y: 0, zoom: 1 };
      }
      const area = canvasAreaRef.current || containerRef.current;
      const viewWidth = area?.clientWidth || 900;
      const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
      const padding = 48;
      const fitZoom = Math.min(1, Math.max(0.45, (viewWidth - padding) / dim.width));
      const mode = notesNavModeRef.current;
      const clampedIdx = Math.min(safePageCount - 1, Math.max(0, targetPageIdx));
      const visualRect = getVisualPageRect(clampedIdx, pageSize, mode);
      const centeredX = Math.round(
        (viewWidth - visualRect.width * fitZoom) / 2 - visualRect.x * fitZoom
      );
      const topOffset = mode === 'floating' ? 54 : 12;
      const startY = Math.round(topOffset - (visualRect.y - PAGE_TOP_MARGIN) * fitZoom);
      return { x: centeredX, y: startY, zoom: fitZoom };
    },
    [canvasMode, pageSize, safePageCount]
  );

  // Center camera cleanly when switching notes, canvasMode, pageSize, or notesNavMode
  useEffect(() => {
    stopPanInertia();
    const nextCam = getDefaultCameraForMode(
      notesNavMode === 'floating' ? floatingPageIndexRef.current : 0
    );
    updateCamera(nextCam);
  }, [noteId, canvasMode, pageSize, notesNavMode, getDefaultCameraForMode, updateCamera, stopPanInertia]);

  // Helper to locate which visual page (and its canonical↔visual offset) contains a visual world point
  const findVisualPageAt = useCallback(
    (
      visualX: number,
      visualY: number
    ): {
      pageIndex: number;
      canonicalRect: PageRect;
      visualRect: PageRect;
      offset: { dx: number; dy: number };
    } | null => {
      const mode = notesNavModeRef.current;
      if (mode === 'floating') {
        const idx = Math.min(safePageCount - 1, Math.max(0, floatingPageIndexRef.current));
        const visualRect = getVisualPageRect(idx, pageSize, 'floating');
        if (
          visualX >= visualRect.x &&
          visualX <= visualRect.x + visualRect.width &&
          visualY >= visualRect.y &&
          visualY <= visualRect.y + visualRect.height
        ) {
          return {
            pageIndex: idx,
            canonicalRect: getPageRect(idx, pageSize),
            visualRect,
            offset: getPageVisualOffset(idx, pageSize, 'floating'),
          };
        }
        return null;
      }

      for (let i = 0; i < safePageCount; i++) {
        const visualRect = getVisualPageRect(i, pageSize, mode);
        if (
          visualX >= visualRect.x &&
          visualX <= visualRect.x + visualRect.width &&
          visualY >= visualRect.y &&
          visualY <= visualRect.y + visualRect.height
        ) {
          return {
            pageIndex: i,
            canonicalRect: getPageRect(i, pageSize),
            visualRect,
            offset: getPageVisualOffset(i, pageSize, mode),
          };
        }
      }
      return null;
    },
    [pageSize, safePageCount]
  );

  // Draw discrete notebook pages in world space when in 'paged' mode (supports vertical, horizontal & floating)
  const drawPagedSheets = useCallback(
    (
      ctx: CanvasRenderingContext2D,
      dpr: number,
      cam: CameraState,
      viewWidth: number,
      viewHeight: number
    ) => {
      if (canvasMode !== 'paged') return;

      const palette = getPaperThemeDefinition(effectivePageBackground);
      const viewBounds = getViewportBounds(viewWidth, viewHeight, cam);
      const mode = notesNavModeRef.current;
      const indices =
        mode === 'floating'
          ? [Math.min(safePageCount - 1, Math.max(0, floatingPageIndexRef.current))]
          : Array.from({ length: safePageCount }, (_, idx) => idx);

      ctx.save();
      ctx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        cam.x * dpr,
        cam.y * dpr
      );

      for (const i of indices) {
        const page = getVisualPageRect(i, pageSize, mode);
        if (
          page.y + page.height < viewBounds.minY - 80 ||
          page.y > viewBounds.maxY + 80 ||
          page.x + page.width < viewBounds.minX - 80 ||
          page.x > viewBounds.maxX + 80
        ) {
          continue;
        }

        // Fast GPU-friendly paper edge shadow (avoids expensive ctx.shadowBlur Gaussian recompositing)
        ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
        ctx.fillRect(page.x + 4, page.y + 5, page.width, page.height);
        ctx.fillStyle = palette.fill;
        ctx.fillRect(page.x, page.y, page.width, page.height);

        // Clipped paper template ruling inside page bounds
        if (paperType !== 'blank') {
          ctx.save();
          ctx.beginPath();
          ctx.rect(page.x, page.y, page.width, page.height);
          ctx.clip();
          ctx.strokeStyle = palette.line;
          ctx.fillStyle = palette.dot;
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
            ctx.strokeStyle = palette.marginLine;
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
    [canvasMode, effectivePageBackground, pageSize, paperType, safePageCount, notesNavMode, floatingPageIndex]
  );

  // Apply a clipping path covering all visible pages in 'paged' mode so ink NEVER bleeds outside page edges
  const applyPagedClipIfNeeded = useCallback(
    (ctx: CanvasRenderingContext2D, dpr: number, cam: CameraState) => {
      if (canvasMode !== 'paged') return;
      const mode = notesNavModeRef.current;
      const indices =
        mode === 'floating'
          ? [Math.min(safePageCount - 1, Math.max(0, floatingPageIndexRef.current))]
          : Array.from({ length: safePageCount }, (_, idx) => idx);
      ctx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        cam.x * dpr,
        cam.y * dpr
      );
      ctx.beginPath();
      for (const i of indices) {
        const p = getVisualPageRect(i, pageSize, mode);
        ctx.rect(p.x, p.y, p.width, p.height);
      }
      ctx.clip();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    },
    [canvasMode, pageSize, safePageCount, notesNavMode, floatingPageIndex]
  );

  // Draw reference images directly onto committedCanvas (on top of paper sheet, STRICTLY underneath S-Pen highlighter & ink strokes)
  const drawCanvasImagesOnCtx = useCallback(
    (ctx: CanvasRenderingContext2D, dpr: number, cam: CameraState) => {
      const imgs = canvasImagesRef.current;
      if (!imgs || imgs.length === 0) return;
      const mode = notesNavModeRef.current;
      const activeFloatingIdx = Math.min(
        safePageCount - 1,
        Math.max(0, floatingPageIndexRef.current)
      );

      ctx.save();
      ctx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        cam.x * dpr,
        cam.y * dpr
      );
      for (const item of imgs) {
        const el = loadedCanvasImageMapRef.current.get(item.mediaId);
        if (!el || !el.complete || el.naturalWidth <= 0) continue;
        let drawX = item.x;
        let drawY = item.y;
        if (canvasMode === 'paged' && mode !== 'vertical') {
          const pIdx = getCanonicalPageIndexForY(item.y, pageSize, safePageCount);
          if (mode === 'floating' && pIdx !== activeFloatingIdx) continue;
          const off = getPageVisualOffset(pIdx, pageSize, mode);
          drawX += off.dx;
          drawY += off.dy;
        }
        ctx.drawImage(el, drawX, drawY, item.width, item.height);
      }
      ctx.restore();
    },
    [canvasMode, pageSize, safePageCount]
  );

  // Draw Lasso selection bounding box, active freeform lasso polygon, and live eraser radius ring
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

      ctx.restore();
    },
    []
  );

  // Redraw visible strokes onto bottom committed canvas (ONLY on commit, undo/redo, erase, page/camera change, or resize)
  const redrawAll = useCallback(
    (strokeList: Stroke[], cam: CameraState) => {
      const canvas = committedCanvasRef.current;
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

      const mode = notesNavModeRef.current;
      const activeFloatingIdx = Math.min(
        safePageCount - 1,
        Math.max(0, floatingPageIndexRef.current)
      );

      for (const stroke of strokeList) {
        if (!stroke.points || stroke.points.length < 2) continue;
        let renderTarget =
          isDraggingSelection && selIds.has(stroke.id)
            ? translateStroke(stroke, dragDelta.dx, dragDelta.dy)
            : stroke;

        // Map canonical page coordinates to visual page position for horizontal/floating modes
        if (canvasMode === 'paged' && mode !== 'vertical') {
          const pIdx = getCanonicalPageIndexForY(
            renderTarget.points[0].y,
            pageSize,
            safePageCount
          );
          if (mode === 'floating' && pIdx !== activeFloatingIdx) {
            continue;
          }
          const off = getPageVisualOffset(pIdx, pageSize, mode);
          if (off.dx !== 0 || off.dy !== 0) {
            renderTarget = translateStroke(renderTarget, off.dx, off.dy);
          }
        }

        const bbox = getStrokeBoundingBox(renderTarget);
        if (!intersectsBoundingBox(bbox, viewBounds)) continue;

        if (renderTarget.tool === 'highlighter') {
          renderSingleStroke(hCtx, renderTarget, {
            taperEnd: true,
            stylusSettings,
          });
        } else if (renderTarget.tool === 'eraser') {
          renderSingleStroke(hCtx, renderTarget);
          renderSingleStroke(iCtx, renderTarget);
        } else {
          const displayColor = resolveInkColorForPaper(
            renderTarget.color,
            effectivePageBackground,
            autoInvertInk,
            renderTarget.tool
          );
          renderSingleStroke(
            iCtx,
            displayColor === renderTarget.color
              ? renderTarget
              : { ...renderTarget, color: displayColor },
            { taperEnd: true, stylusSettings }
          );
        }
      }

      // Composite paged sheets first (when paged), then clipped highlight & ink layers, then static selection box
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      drawPagedSheets(ctx, dpr, cam, viewWidth, viewHeight);

      ctx.save();
      applyPagedClipIfNeeded(ctx, dpr, cam);
      drawCanvasImagesOnCtx(ctx, dpr, cam);
      ctx.drawImage(layers.highlightCanvas, 0, 0);
      ctx.drawImage(layers.inkCanvas, 0, 0);
      ctx.restore();

      drawToolOverlays(ctx, dpr, cam, strokeList);

      // Record committed buffer metadata so single new strokes can stamp in O(1) without redrawing all existing strokes
      if (selIds.size === 0 && lassoPathRef.current.length < 2 && !isDraggingSelection) {
        committedCacheMetaRef.current = {
          width: canvas.width,
          height: canvas.height,
          camX: cam.x,
          camY: cam.y,
          zoom: cam.zoom,
          canvasMode,
          pageSize,
          safePageCount,
          notesNavMode: mode,
          floatingPageIndex: activeFloatingIdx,
          pageBg: effectivePageBackground,
          autoInvertInk,
        };
      } else {
        committedCacheMetaRef.current = null;
      }
    },
    [
      ensureLayerBuffers,
      drawPagedSheets,
      applyPagedClipIfNeeded,
      drawCanvasImagesOnCtx,
      drawToolOverlays,
      canvasMode,
      pageSize,
      safePageCount,
      notesNavMode,
      floatingPageIndex,
      effectivePageBackground,
      autoInvertInk,
      stylusSettings,
      canvasImagesVersion,
    ]
  );

  // O(1) fast commit: stamp a single finished stroke onto committedCanvas & cached layer buffers
  // without re-rendering hundreds of existing strokes on the page. Falls back to redrawAll when cache is stale.
  const stampStrokeToCommittedCanvas = useCallback(
    (newStroke: Stroke, updatedStrokes: Stroke[], cam: CameraState): boolean => {
      if (!newStroke.points || newStroke.points.length < 2) return false;
      if (newStroke.tool === 'eraser') return false;
      if (selectedStrokeIdsRef.current.size > 0 || lassoPathRef.current.length >= 2) {
        return false;
      }

      const canvas = committedCanvasRef.current;
      const meta = committedCacheMetaRef.current;
      if (!canvas || !meta || canvas.width <= 0 || canvas.height <= 0) return false;

      const mode = notesNavModeRef.current;
      const activeFloatingIdx = Math.min(
        safePageCount - 1,
        Math.max(0, floatingPageIndexRef.current)
      );

      if (
        meta.width !== canvas.width ||
        meta.height !== canvas.height ||
        meta.camX !== cam.x ||
        meta.camY !== cam.y ||
        meta.zoom !== cam.zoom ||
        meta.canvasMode !== canvasMode ||
        meta.pageSize !== pageSize ||
        meta.safePageCount !== safePageCount ||
        meta.notesNavMode !== mode ||
        meta.floatingPageIndex !== activeFloatingIdx ||
        meta.pageBg !== effectivePageBackground ||
        meta.autoInvertInk !== autoInvertInk
      ) {
        return false;
      }

      const ctx = canvas.getContext('2d');
      const layers = ensureLayerBuffers(canvas.width, canvas.height);
      if (!ctx || !layers) return false;
      const hCtx = layers.highlightCanvas.getContext('2d');
      const iCtx = layers.inkCanvas.getContext('2d');
      if (!hCtx || !iCtx) return false;

      let renderTarget = newStroke;
      if (canvasMode === 'paged' && mode !== 'vertical') {
        const pIdx = getCanonicalPageIndexForY(
          renderTarget.points[0].y,
          pageSize,
          safePageCount
        );
        if (mode === 'floating' && pIdx !== activeFloatingIdx) {
          skipNextRedrawRef.current = { strokesRef: updatedStrokes, cam };
          return true;
        }
        const off = getPageVisualOffset(pIdx, pageSize, mode);
        if (off.dx !== 0 || off.dy !== 0) {
          renderTarget = translateStroke(renderTarget, off.dx, off.dy);
        }
      }

      const dpr = window.devicePixelRatio || 1;
      const viewWidth = canvas.width / dpr;
      const viewHeight = canvas.height / dpr;
      const settings = stylusSettingsRef.current;

      if (renderTarget.tool === 'highlighter') {
        hCtx.setTransform(
          dpr * cam.zoom,
          0,
          0,
          dpr * cam.zoom,
          cam.x * dpr,
          cam.y * dpr
        );
        renderSingleStroke(hCtx, renderTarget, {
          taperEnd: true,
          stylusSettings: settings,
        });

        // Re-composite cached bitmaps so highlighters always stay underneath ink strokes (O(1) blit)
        ctx.setTransform(1, 0, 0, 1, 0, 0);
        ctx.clearRect(0, 0, canvas.width, canvas.height);
        drawPagedSheets(ctx, dpr, cam, viewWidth, viewHeight);
        ctx.save();
        applyPagedClipIfNeeded(ctx, dpr, cam);
        drawCanvasImagesOnCtx(ctx, dpr, cam);
        ctx.drawImage(layers.highlightCanvas, 0, 0);
        ctx.drawImage(layers.inkCanvas, 0, 0);
        ctx.restore();
      } else {
        const displayColor = resolveInkColorForPaper(
          renderTarget.color,
          effectivePageBackground,
          autoInvertInk,
          renderTarget.tool
        );
        const coloredStroke =
          displayColor === renderTarget.color
            ? renderTarget
            : { ...renderTarget, color: displayColor };

        // 1. Update cached ink offscreen buffer
        iCtx.setTransform(
          dpr * cam.zoom,
          0,
          0,
          dpr * cam.zoom,
          cam.x * dpr,
          cam.y * dpr
        );
        renderSingleStroke(iCtx, coloredStroke, {
          taperEnd: true,
          stylusSettings: settings,
        });

        // 2. Stamp directly onto committedCanvas (ink sits on top of paper, images & highlighters)
        ctx.save();
        applyPagedClipIfNeeded(ctx, dpr, cam);
        ctx.setTransform(
          dpr * cam.zoom,
          0,
          0,
          dpr * cam.zoom,
          cam.x * dpr,
          cam.y * dpr
        );
        renderSingleStroke(ctx, coloredStroke, {
          taperEnd: true,
          stylusSettings: settings,
        });
        ctx.restore();
      }

      skipNextRedrawRef.current = { strokesRef: updatedStrokes, cam };
      return true;
    },
    [
      applyPagedClipIfNeeded,
      autoInvertInk,
      canvasMode,
      drawCanvasImagesOnCtx,
      drawPagedSheets,
      effectivePageBackground,
      ensureLayerBuffers,
      pageSize,
      safePageCount,
    ]
  );

  // Render ephemeral lasso loop & dual-eraser live radius cursor ring on top active canvas without touching committed canvas
  const drawActiveToolOverlay = useCallback((cam: CameraState) => {
    const activeCanvas = activeCanvasRef.current;
    if (!activeCanvas || activeCanvas.width <= 0 || activeCanvas.height <= 0) {
      return;
    }
    if (!activeCtxRef.current) {
      const res = initLowLatencyContext(activeCanvas, false);
      activeCtxRef.current = res.ctx;
      isDesynchronizedRef.current = res.isDesynchronized;
    }
    const activeCtx = activeCtxRef.current;
    if (!activeCtx) return;
    const dpr = window.devicePixelRatio || 1;
    activeCanvas.style.opacity = '1';
    activeCtx.setTransform(1, 0, 0, 1, 0, 0);
    activeCtx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
    lastRenderedActiveIdxRef.current = 0;

    const lassoPts = lassoPathRef.current;
    const eraserCursor = eraserCursorRef.current;
    if (lassoPts.length < 2 && !eraserCursor) return;

    const off = activeStrokePageOffsetRef.current;
    const effX = cam.x + off.dx * cam.zoom;
    const effY = cam.y + off.dy * cam.zoom;

    activeCtx.save();
    activeCtx.setTransform(
      dpr * cam.zoom,
      0,
      0,
      dpr * cam.zoom,
      effX * dpr,
      effY * dpr
    );

    if (lassoPts.length >= 2) {
      activeCtx.beginPath();
      activeCtx.moveTo(lassoPts[0].x, lassoPts[0].y);
      for (let i = 1; i < lassoPts.length; i++) {
        activeCtx.lineTo(lassoPts[i].x, lassoPts[i].y);
      }
      activeCtx.closePath();
      activeCtx.fillStyle = 'rgba(6, 182, 212, 0.12)';
      activeCtx.fill();
      activeCtx.strokeStyle = '#06b6d4';
      activeCtx.lineWidth = 2 / Math.max(0.4, cam.zoom);
      activeCtx.setLineDash([6 / cam.zoom, 4 / cam.zoom]);
      activeCtx.stroke();
      activeCtx.setLineDash([]);
    }

    if (eraserCursor) {
      const r = eraserSizeRef.current;
      const isStroke = eraserModeRef.current === 'stroke';
      activeCtx.beginPath();
      activeCtx.arc(eraserCursor.x, eraserCursor.y, r, 0, Math.PI * 2);
      activeCtx.fillStyle = isStroke
        ? 'rgba(244, 63, 94, 0.15)'
        : 'rgba(34, 211, 238, 0.12)';
      activeCtx.fill();
      activeCtx.strokeStyle = isStroke ? '#fb7185' : '#22d3ee';
      activeCtx.lineWidth = 1.6 / Math.max(0.4, cam.zoom);
      if (isStroke) {
        activeCtx.setLineDash([4 / cam.zoom, 3 / cam.zoom]);
      }
      activeCtx.stroke();
      activeCtx.setLineDash([]);

      // Precision center dot for accurate math/diagram clipping
      if (!isStroke) {
        activeCtx.beginPath();
        activeCtx.arc(
          eraserCursor.x,
          eraserCursor.y,
          1.7 / Math.max(0.5, cam.zoom),
          0,
          Math.PI * 2
        );
        activeCtx.fillStyle = '#22d3ee';
        activeCtx.fill();
      }
    }

    activeCtx.restore();
  }, []);

  // Continuous, zero-clearRect incremental single-stroke renderer on the dedicated activeCanvas.
  // Appends ONLY newly captured coalesced segments onto the active stroke path during pointermove
  // (never clears activeCanvas mid-stroke and never touches committedCanvas until pointerup).
  const renderIncrementalActiveStroke = useCallback(
    (cam: CameraState) => {
      const activeCanvas = activeCanvasRef.current;
      if (!activeCanvas || activeCanvas.width <= 0 || activeCanvas.height <= 0) {
        return;
      }
      if (!activeCtxRef.current) {
        const res = initLowLatencyContext(activeCanvas, false);
        activeCtxRef.current = res.ctx;
        isDesynchronizedRef.current = res.isDesynchronized;
      }
      const activeCtx = activeCtxRef.current;
      if (!activeCtx) {
        return;
      }

      const pts = currentStrokeRef.current;
      if (pts.length === 0) return;

      const dpr = window.devicePixelRatio || 1;
      const tool: StrokeTool =
        activeTool === 'hidetape' ||
        activeTool === 'lasso' ||
        activeTool === 'laser' ||
        activeTool === 'clipcard'
          ? lastWritingToolRef.current
          : activeTool;
      const settings = stylusSettingsRef.current;

      const pageOff = activeStrokePageOffsetRef.current;
      const effCamX = cam.x + pageOff.dx * cam.zoom;
      const effCamY = cam.y + pageOff.dy * cam.zoom;

      const liveColor =
        tool === 'highlighter'
          ? currentColor
          : resolveInkColorForPaper(
              currentColor,
              effectivePageBackground,
              autoInvertInk,
              tool
            );

      const desiredOpacity = tool === 'highlighter' ? '0.3' : '1';
      if (activeCanvas.style.opacity !== desiredOpacity) {
        activeCanvas.style.opacity = desiredOpacity;
      }

      const alreadyRendered = lastRenderedActiveIdxRef.current;

      activeCtx.save();
      applyPagedClipIfNeeded(activeCtx, dpr, cam);
      activeCtx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        effCamX * dpr,
        effCamY * dpr
      );

      if (alreadyRendered === 0) {
        renderLiveInitialDot(
          activeCtx,
          pts[0],
          tool,
          liveColor,
          strokeSize,
          settings,
          tool === 'highlighter'
        );
        if (pts.length > 1) {
          renderIncrementalStrokeSegments(
            activeCtx,
            pts,
            1,
            tool,
            liveColor,
            strokeSize,
            settings
          );
        }
        lastRenderedActiveIdxRef.current = pts.length;
      } else if (pts.length > alreadyRendered) {
        renderIncrementalStrokeSegments(
          activeCtx,
          pts,
          Math.max(1, alreadyRendered),
          tool,
          liveColor,
          strokeSize,
          settings
        );
        lastRenderedActiveIdxRef.current = pts.length;
      }

      activeCtx.restore();
    },
    [
      activeTool,
      currentColor,
      strokeSize,
      effectivePageBackground,
      autoInvertInk,
      applyPagedClipIfNeeded,
    ]
  );

  // Live Hold-to-Snap Geometric Shape preview on the top active canvas (with live drag handles)
  const renderSnappedShapePreview = useCallback(
    (shape: SnappedShape, tool: StrokeTool, cam: CameraState) => {
      const activeCanvas = activeCanvasRef.current;
      if (!activeCanvas || activeCanvas.width <= 0 || activeCanvas.height <= 0) {
        return;
      }
      if (!activeCtxRef.current) {
        const res = initLowLatencyContext(activeCanvas, false);
        activeCtxRef.current = res.ctx;
        isDesynchronizedRef.current = res.isDesynchronized;
      }
      const activeCtx = activeCtxRef.current;
      if (!activeCtx) return;

      const dpr = window.devicePixelRatio || 1;
      activeCanvas.style.opacity = '1';
      activeCtx.setTransform(1, 0, 0, 1, 0, 0);
      activeCtx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
      lastRenderedActiveIdxRef.current = 0;

      const previewPts = generateShapePoints(shape, strokeSize, 0.5);
      const rawColor = tool === 'highlighter' ? highlighterColor : inkColor;
      const liveColor = resolveInkColorForPaper(rawColor, effectivePageBackground, autoInvertInk, tool);

      const shapeOff = activeStrokePageOffsetRef.current;
      activeCtx.save();
      applyPagedClipIfNeeded(activeCtx, dpr, cam);
      activeCtx.setTransform(
        dpr * cam.zoom,
        0,
        0,
        dpr * cam.zoom,
        (cam.x + shapeOff.dx * cam.zoom) * dpr,
        (cam.y + shapeOff.dy * cam.zoom) * dpr
      );
      renderSingleStroke(
        activeCtx,
        {
          points: previewPts,
          tool,
          color: liveColor,
          size: strokeSize,
        },
        { taperEnd: false, stylusSettings: stylusSettingsRef.current }
      );

      // Subtle anchor/endpoint adjustment handles while stylus remains pressed
      const handles = getShapeControlHandles(shape);
      const invZoom = 1 / Math.max(0.45, cam.zoom);
      for (const h of handles) {
        activeCtx.beginPath();
        activeCtx.arc(h.x, h.y, (h.active ? 5.5 : 3.5) * invZoom, 0, Math.PI * 2);
        activeCtx.fillStyle = h.active ? '#22d3ee' : 'rgba(255,255,255,0.75)';
        activeCtx.fill();
        activeCtx.strokeStyle = h.active ? '#ffffff' : 'rgba(6,182,212,0.85)';
        activeCtx.lineWidth = 1.5 * invZoom;
        activeCtx.stroke();
      }

      activeCtx.restore();
    },
    [
      strokeSize,
      highlighterColor,
      inkColor,
      effectivePageBackground,
      autoInvertInk,
      applyPagedClipIfNeeded,
    ]
  );

  // Schedule 450ms stationary hold check for geometric shape snapping (zero cost during active drawing)
  const scheduleShapeHoldCheck = useCallback(
    (worldX: number, worldY: number, cam: CameraState, tool: StrokeTool) => {
      if (snappedShapeRef.current) return;
      if (
        tool !== 'ballpoint' &&
        tool !== 'fountain' &&
        tool !== 'pencil' &&
        tool !== 'highlighter'
      ) {
        return;
      }

      const moveThreshold = Math.max(4.5, 7 / Math.max(0.4, cam.zoom));
      const anchor = shapeHoldAnchorRef.current;
      if (
        anchor &&
        Math.hypot(worldX - anchor.x, worldY - anchor.y) <= moveThreshold
      ) {
        // Still stationary within threshold — keep existing 450ms timer running!
        return;
      }

      shapeHoldAnchorRef.current = { x: worldX, y: worldY };
      if (shapeHoldTimerRef.current !== null) {
        window.clearTimeout(shapeHoldTimerRef.current);
      }
      shapeHoldTimerRef.current = window.setTimeout(() => {
        shapeHoldTimerRef.current = null;
        if (!isDrawingRef.current || snappedShapeRef.current) return;
        const pts = currentStrokeRef.current;
        if (pts.length < 6) return;

        const detected = detectGeometricShape(pts);
        if (!detected) return;

        snappedShapeRef.current = detected;
        snappedShapeToolRef.current = tool;
        lastRenderedActiveIdxRef.current = 0;
        renderSnappedShapePreview(detected, tool, cameraRef.current);
        showCanvasToast(`Snapped: ${getShapeLabel(detected)} · Drag to adjust`, 2100);
      }, SHAPE_HOLD_DURATION_MS);
    },
    [renderSnappedShapePreview, showCanvasToast]
  );

  // Keep bottom committedCanvas and top activeCanvas identically sized across viewport/orientation changes
  const resizeCanvas = useCallback(() => {
    const canvas = committedCanvasRef.current;
    const activeCanvas = activeCanvasRef.current;
    const area = canvasAreaRef.current || containerRef.current;
    if (!canvas || !area) return;

    // Never resize/wipe canvas buffers mid-stroke while S-Pen or pointer is actively writing
    if (isDrawingRef.current) return;

    const rect = area.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const pixelW = Math.max(1, Math.round(rect.width * dpr));
    const pixelH = Math.max(1, Math.round(rect.height * dpr));

    const baseChanged = canvas.width !== pixelW || canvas.height !== pixelH;
    if (baseChanged) {
      canvas.style.width = `${rect.width}px`;
      canvas.style.height = `${rect.height}px`;
      canvas.width = pixelW;
      canvas.height = pixelH;
      committedCacheMetaRef.current = null;
    }

    if (activeCanvas) {
      const activeChanged = activeCanvas.width !== pixelW || activeCanvas.height !== pixelH;
      if (activeChanged) {
        activeCanvas.style.width = `${rect.width}px`;
        activeCanvas.style.height = `${rect.height}px`;
        activeCanvas.width = pixelW;
        activeCanvas.height = pixelH;
      }
      if (!activeCtxRef.current) {
        const { ctx, isDesynchronized } = initLowLatencyContext(activeCanvas, false);
        activeCtxRef.current = ctx;
        isDesynchronizedRef.current = isDesynchronized;
      }
      if (activeChanged) {
        clearActiveLayer();
      }
    }

    if (centerLockZoomRef.current && !(canvasMode === 'paged' && notesNavModeRef.current === 'horizontal')) {
      const pageWidth = getReferencePageWidth(canvasMode, pageSize, rect.width);
      const recentered = applyCenterLockToCamera(cameraRef.current, {
        centerLockEnabled: true,
        viewportWidth: rect.width,
        pageWidth,
      });
      cameraRef.current = recentered;
      setCamera(recentered);
      redrawAll(strokesRef.current, recentered);
    } else if (baseChanged || canvasMode === 'paged' || strokesRef.current.length > 0) {
      redrawAll(strokesRef.current, cameraRef.current);
    }
  }, [canvasMode, pageSize, redrawAll, clearActiveLayer]);

  useEffect(() => {
    resizeCanvas();
    window.addEventListener('resize', resizeCanvas);
    const area = canvasAreaRef.current || containerRef.current;
    let observer: ResizeObserver | null = null;
    if (area && typeof ResizeObserver !== 'undefined') {
      observer = new ResizeObserver(() => {
        resizeCanvas();
      });
      observer.observe(area);
    }
    return () => {
      window.removeEventListener('resize', resizeCanvas);
      observer?.disconnect();
    };
  }, [resizeCanvas]);

  useEffect(() => {
    const skip = skipNextRedrawRef.current;
    if (
      skip &&
      skip.strokesRef === strokes &&
      skip.cam.x === camera.x &&
      skip.cam.y === camera.y &&
      skip.cam.zoom === camera.zoom &&
      selectedStrokeIds.size === 0
    ) {
      skipNextRedrawRef.current = null;
      return;
    }
    skipNextRedrawRef.current = null;
    redrawAll(strokes, camera);
  }, [strokes, camera, selectedStrokeIds, redrawAll]);

  // Auto-add a new page in Normal Notes mode when the user scrolls far enough past the last page
  const maybeAutoAddPage = useCallback(
    (nextCam: CameraState, scrollingForward: boolean) => {
      if (canvasMode !== 'paged' || !onChangePageCount || !scrollingForward) return;
      const mode = notesNavModeRef.current;
      if (mode === 'floating') return;
      const now = Date.now();
      if (now - lastAutoAddPageTimeRef.current < 750) return;

      if (mode === 'horizontal') {
        const areaWidth = canvasAreaRef.current?.clientWidth || 800;
        const lastPage = getVisualPageRect(safePageCount - 1, pageSize, 'horizontal');
        const lastPageRightScreenX =
          (lastPage.x + lastPage.width) * nextCam.zoom + nextCam.x;
        if (lastPageRightScreenX < areaWidth - 75) {
          lastAutoAddPageTimeRef.current = now;
          const nextCount = safePageCount + 1;
          onChangePageCount(nextCount);
          showCanvasToast(`Page ${nextCount} added`, 1800);
        }
        return;
      }

      const areaHeight = canvasAreaRef.current?.clientHeight || 600;
      const lastPage = getPageRect(safePageCount - 1, pageSize);
      const lastPageBottomScreenY =
        (lastPage.y + lastPage.height) * nextCam.zoom + nextCam.y;

      if (lastPageBottomScreenY < areaHeight - 75) {
        lastAutoAddPageTimeRef.current = now;
        const nextCount = safePageCount + 1;
        onChangePageCount(nextCount);
        showCanvasToast(`Page ${nextCount} added`, 1800);
      }
    },
    [canvasMode, onChangePageCount, pageSize, safePageCount, showCanvasToast]
  );

  // Record screen-space pan samples over the last 90ms for momentum/inertia scrolling on release
  const recordPanVelocitySample = useCallback((x: number, y: number) => {
    const now = performance.now();
    const samples = panVelocitySamplesRef.current;
    samples.push({ x, y, t: now });
    const cutoff = now - 95;
    while (samples.length > 2 && samples[0].t < cutoff) {
      samples.shift();
    }
  }, []);

  // Launch smooth exponential-decay inertia scroll after finger/pan release
  const launchPanInertiaIfMoving = useCallback(() => {
    const samples = panVelocitySamplesRef.current;
    panVelocitySamplesRef.current = [];
    if (samples.length < 2) return;

    const now = performance.now();
    const latest = samples[samples.length - 1];
    // If finger paused > 70ms before lifting, do not fling
    if (now - latest.t > 70) return;

    const oldest = samples[0];
    const dt = latest.t - oldest.t;
    if (dt < 8) return;

    let vx = (latest.x - oldest.x) / dt; // px per ms
    let vy = (latest.y - oldest.y) / dt; // px per ms
    const speed = Math.hypot(vx, vy);
    if (speed < 0.08) return;

    // Cap peak fling speed so rapid flicks stay graceful and controllable
    const maxSpeed = 3.2;
    if (speed > maxSpeed) {
      const scale = maxSpeed / speed;
      vx *= scale;
      vy *= scale;
    }

    stopPanInertia();
    let lastTs = performance.now();

    const step = (ts: number) => {
      const frameDt = Math.min(32, Math.max(4, ts - lastTs));
      lastTs = ts;

      const cam = cameraRef.current;
      let nextX = cam.x + vx * frameDt;
      let nextY = cam.y + vy * frameDt;

      // Soft bounds clamping in Paged mode so inertia coasts naturally without flying into void
      if (canvasMode === 'paged') {
        const area = canvasAreaRef.current || containerRef.current;
        const viewW = area?.clientWidth || 800;
        const viewH = area?.clientHeight || 600;
        const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
        const mode = notesNavModeRef.current;

        if (mode === 'vertical') {
          const totalH =
            PAGE_TOP_MARGIN * 2 +
            safePageCount * dim.height +
            Math.max(0, safePageCount - 1) * PAGE_GAP;
          const minY = Math.min(24, viewH - totalH * cam.zoom - 180);
          const maxY = 120;
          if (nextY > maxY) {
            nextY = maxY;
            vy *= 0.25;
          } else if (nextY < minY) {
            nextY = minY;
            vy *= 0.25;
          }
        } else if (mode === 'horizontal') {
          const totalW =
            PAGE_TOP_MARGIN * 2 +
            safePageCount * dim.width +
            Math.max(0, safePageCount - 1) * PAGE_GAP;
          const minX = Math.min(24, viewW - totalW * cam.zoom - 180);
          const maxX = 120;
          if (nextX > maxX) {
            nextX = maxX;
            vx *= 0.25;
          } else if (nextX < minX) {
            nextX = minX;
            vx *= 0.25;
          }
        } else if (mode === 'floating') {
          const minY = Math.min(54, viewH - (PAGE_TOP_MARGIN + dim.height) * cam.zoom - 120);
          const maxY = 120;
          if (nextY > maxY) {
            nextY = maxY;
            vy *= 0.25;
          } else if (nextY < minY) {
            nextY = minY;
            vy *= 0.25;
          }
        }
      }

      const nextCam: CameraState = { ...cam, x: nextX, y: nextY };
      updateCamera(nextCam);

      const mode = notesNavModeRef.current;
      if (mode === 'horizontal' && vx < -0.05) {
        maybeAutoAddPage(nextCam, true);
      } else if (mode === 'vertical' && vy < -0.05) {
        maybeAutoAddPage(nextCam, true);
      }

      // Smooth friction decay (~0.945 per 60Hz frame -> ~0.7-1.1s natural coast)
      const decay = Math.pow(0.945, frameDt / 16.67);
      vx *= decay;
      vy *= decay;

      if (Math.hypot(vx, vy) < 0.025) {
        inertiaRafRef.current = null;
        return;
      }
      inertiaRafRef.current = window.requestAnimationFrame(step);
    };

    inertiaRafRef.current = window.requestAnimationFrame(step);
  }, [canvasMode, pageSize, safePageCount, stopPanInertia, updateCamera, maybeAutoAddPage]);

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
  const registerTouchNavPointer = (e: React.PointerEvent<HTMLDivElement>) => {
    const surface = canvasAreaRef.current || committedCanvasRef.current;
    if (!surface) return;
    const rect = surface.getBoundingClientRect();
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

  // Stroke Eraser sweep helper: removes any entire stroke intersected by segment (x1,y1)->(x2,y2)
  const sweepStrokeEraser = useCallback(
    (x1: number, y1: number, x2: number, y2: number) => {
      const eraserRadius = eraserSizeRef.current;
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
      }
      drawActiveToolOverlay(cameraRef.current);
    },
    [redrawAll, drawActiveToolOverlay]
  );

  // Precision Eraser sweep helper: geometrically clips/splits strokes at the exact eraser cursor radius
  const sweepPrecisionEraser = useCallback(
    (x1: number, y1: number, x2: number, y2: number) => {
      const eraserRadius = eraserSizeRef.current;
      const res = eraseStrokesPrecisely(
        strokesRef.current,
        x1,
        y1,
        x2,
        y2,
        eraserRadius
      );

      if (res.changed) {
        for (const rem of res.removedStrokes) {
          if (precisionEraseTempIdsRef.current.has(rem.id)) {
            precisionEraseTempIdsRef.current.delete(rem.id);
          } else if (!precisionEraseOriginalsRef.current.has(rem.id)) {
            precisionEraseOriginalsRef.current.set(rem.id, rem);
          }
        }
        for (const frag of res.addedFragments) {
          precisionEraseTempIdsRef.current.add(frag.id);
        }

        strokesRef.current = res.nextStrokes;
        setStrokes(res.nextStrokes);
        redrawAll(res.nextStrokes, cameraRef.current);
      }
      drawActiveToolOverlay(cameraRef.current);
    },
    [redrawAll, drawActiveToolOverlay]
  );

  // Pointer Handlers on Interactive Canvas Container (both <canvas> layers are pointer-events-none)
  const handlePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const canvas = canvasAreaRef.current || e.currentTarget;
    if (!canvas) return;

    // Immediately stop any active momentum coast on new touch/pen/mouse input
    stopPanInertia();

    // 0. Auto-enable Strict Stylus-Only Mode whenever a stylus (pointerType === 'pen') touches the canvas
    if (e.pointerType === 'pen') {
      autoEnableStylusOnlyFromPen();
    }

    // 1. Strict palm / large contact area rejection (width > 20 || height > 20)
    if (isLargePalmContact(e)) {
      return;
    }

    // 2. Ignore stray touch/palm events while an active stylus stroke is in progress or during post-pen cooldown
    if (
      e.pointerType === 'touch' &&
      (activePenPointerIdRef.current !== null ||
        (stylusOnlyModeRef.current && performance.now() - lastPenUpTimeRef.current < 140))
    ) {
      return;
    }

    // 3. Middle mouse button always pans for desktop navigation; ignore right-click drawing
    if (e.pointerType === 'mouse') {
      if (e.button === 1) {
        e.preventDefault();
        const rect = canvas.getBoundingClientRect();
        safeSetPointerCapture(canvas, e.pointerId);
        mousePanPointerIdRef.current = e.pointerId;
        const sx = e.clientX - rect.left;
        const sy = e.clientY - rect.top;
        mousePanLastRef.current = { x: sx, y: sy };
        panVelocitySamplesRef.current = [];
        recordPanVelocitySample(sx, sy);
        return;
      }
      if (e.button !== 0) {
        return;
      }
    }

    // 4. Touch Events:
    //    - In Stylus Only Mode: 1-finger touch scrolls/pans smoothly AND 2-finger pinch/zooms (never draws/erases!)
    //    - When Stylus Only is OFF: 1-finger draws, landing a 2nd finger cancels drawing and starts 2-finger pinch/pan
    if (e.pointerType === 'touch') {
      if (stylusOnlyModeRef.current) {
        e.preventDefault();
        safeSetPointerCapture(canvas, e.pointerId);
        const rect = canvas.getBoundingClientRect();
        panVelocitySamplesRef.current = [];
        recordPanVelocitySample(e.clientX - rect.left, e.clientY - rect.top);
        registerTouchNavPointer(e);
        return;
      }

      if (navPointersRef.current.size >= 1) {
        e.preventDefault();
        if (activeLaserPointerIdRef.current !== null) {
          activeLaserPointerIdRef.current = null;
          laserOverlayRef.current?.endPointer();
        }
        if (isDrawingRef.current) {
          cancelShapeHoldTimer();
          snappedShapeRef.current = null;
          isDrawingRef.current = false;
          activeDrawPointerIdRef.current = null;
          activeStrokePageRectRef.current = null;
          currentStrokeRef.current = [];
          tapeDragStartRef.current = null;
          lassoPathRef.current = [];
          lassoDragStartRef.current = null;
          lassoDragDeltaRef.current = { dx: 0, dy: 0 };
          eraserLastWorldRef.current = null;
          eraserCursorRef.current = null;
          setDraftTapeBox(null);
          clearActiveLayer();
          redrawAll(strokesRef.current, cameraRef.current);
        }
        safeSetPointerCapture(canvas, e.pointerId);
        registerTouchNavPointer(e);
        return;
      }

      const rect = canvas.getBoundingClientRect();
      navPointersRef.current.set(e.pointerId, {
        x: e.clientX - rect.left,
        y: e.clientY - rect.top,
      });
    }

    // 5. Strict Stylus Only Mode gate: block ALL drawing/erasing events where pointerType !== 'pen'
    //    (Laser pointer is purely ephemeral and never writes ink, so desktop mouse pointing is also allowed)
    if (
      stylusOnlyModeRef.current &&
      e.pointerType !== 'pen' &&
      !(activeTool === 'laser' && e.pointerType === 'mouse')
    ) {
      return;
    }

    // Prevent mobile browsers (Samsung Internet / Chrome) from hijacking S Pen strokes into scroll/selection/handwriting overlays
    e.preventDefault();

    if (e.pointerType === 'pen') {
      activePenPointerIdRef.current = e.pointerId;
    }

    // Close eraser or tape popovers automatically when beginning to draw or erase on canvas
    if (isEraserPopoverOpen) {
      setIsEraserPopoverOpen(false);
    }
    if (isTapePopoverOpen) {
      setIsTapePopoverOpen(false);
    }

    const rect = canvas.getBoundingClientRect();
    const screenX = e.clientX - rect.left;
    const screenY = e.clientY - rect.top;
    const visualWorld = screenToWorld(screenX, screenY, cameraRef.current);
    let world = visualWorld;

    // 5b. Customizable Ephemeral Laser Pointer (strictly in memory — never writes to IndexedDB)
    if (activeTool === 'laser') {
      safeSetPointerCapture(canvas, e.pointerId);
      activeLaserPointerIdRef.current = e.pointerId;
      laserOverlayRef.current?.beginPointer(visualWorld.x, visualWorld.y);
      return;
    }

    // 6. Lasso Tool: drag inside selection box to move, or draw freeform loop to select strokes
    if (activeTool === 'lasso') {
      safeSetPointerCapture(canvas, e.pointerId);
      isDrawingRef.current = true;
      activeDrawPointerIdRef.current = e.pointerId;
      activeStrokePageOffsetRef.current = { dx: 0, dy: 0 };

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
      drawActiveToolOverlay(cameraRef.current);
      return;
    }

    // 6b. Clip Region to Flashcard drag box
    if (activeTool === 'clipcard') {
      safeSetPointerCapture(canvas, e.pointerId);
      isDrawingRef.current = true;
      activeDrawPointerIdRef.current = e.pointerId;
      activeStrokePageOffsetRef.current = { dx: 0, dy: 0 };
      clipDragStartRef.current = { x: world.x, y: world.y };
      setClipCardFinished(false);
      setClipCardBox({ x: world.x, y: world.y, width: 1, height: 1 });
      return;
    }

    // Clear lasso selection if user switches to drawing/erasing
    if (selectedStrokeIdsRef.current.size > 0) {
      setSelectedStrokeIds(new Set());
      selectedStrokeIdsRef.current = new Set();
    }

    // 7. Normal Paged Notes: map visual page coords back to canonical page coords & lock inside sheet bounds
    if (canvasMode === 'paged') {
      const hitPage = findVisualPageAt(visualWorld.x, visualWorld.y);
      if (!hitPage) {
        if (e.pointerType === 'pen') {
          activePenPointerIdRef.current = null;
        }
        return;
      }
      activeStrokePageRectRef.current = hitPage.canonicalRect;
      activeStrokePageOffsetRef.current = hitPage.offset;
      world = {
        x: visualWorld.x - hitPage.offset.dx,
        y: visualWorld.y - hitPage.offset.dy,
      };
    } else {
      activeStrokePageRectRef.current = null;
      activeStrokePageOffsetRef.current = { dx: 0, dy: 0 };
    }

    safeSetPointerCapture(e.currentTarget, e.pointerId);

    // 8. Dual Eraser Modes: Stroke Eraser (whole-stroke delete) vs Precision Eraser (segment clip/split)
    if (activeTool === 'eraser') {
      isDrawingRef.current = true;
      activeDrawPointerIdRef.current = e.pointerId;
      eraserLastWorldRef.current = { x: world.x, y: world.y };
      eraserCursorRef.current = { x: world.x, y: world.y };

      if (eraserModeRef.current === 'stroke') {
        strokeEraserErasedRef.current = [];
        sweepStrokeEraser(world.x, world.y, world.x, world.y);
      } else {
        precisionEraseOriginalsRef.current = new Map();
        precisionEraseTempIdsRef.current = new Set();
        sweepPrecisionEraser(world.x, world.y, world.x, world.y);
      }
      return;
    }

    // 9. Starnote-Style Masking Tape Strip / Box Drag
    if (activeTool === 'hidetape') {
      isDrawingRef.current = true;
      activeDrawPointerIdRef.current = e.pointerId;
      tapeDragStartRef.current = { x: world.x, y: world.y };
      const cfg = tapeConfigRef.current;
      setDraftTapeBox({
        shape: cfg.shape,
        x: world.x,
        y: world.y,
        width: 0,
        height: 0,
        startX: world.x,
        startY: world.y,
        endX: world.x,
        endY: world.y,
        thickness: cfg.thickness,
        pattern: cfg.pattern,
      });
      return;
    }

    // 10. Continuous Ink Stroke Start on activeCanvas (zero clearRect during subsequent pointermove)
    cancelShapeHoldTimer();
    snappedShapeRef.current = null;
    isDrawingRef.current = true;
    activeDrawPointerIdRef.current = e.pointerId;
    clearActiveLayer();
    const ts = Number.isFinite(e.timeStamp) && e.timeStamp > 0 ? e.timeStamp : performance.now();
    const rawPressure = typeof e.pressure === 'number' && e.pressure > 0 ? e.pressure : 0.5;
    const pressure = resolveEffectivePressure(
      rawPressure,
      e.pointerType,
      world.x,
      world.y,
      ts,
      undefined,
      stylusSettingsRef.current
    );
    const nativeEvt = e.nativeEvent as PointerEvent;
    const firstPt = makePlainStrokePoint(
      world.x,
      world.y,
      pressure,
      ts,
      nativeEvt?.tiltX,
      nativeEvt?.tiltY
    );
    currentStrokeRef.current = [firstPt];
    renderIncrementalActiveStroke(cameraRef.current);
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    const canvas = canvasAreaRef.current || e.currentTarget;
    if (!canvas) return;

    // Auto-enable Stylus Only Palm Rejection even on S-Pen hover detection
    if (e.pointerType === 'pen') {
      autoEnableStylusOnlyFromPen();
    }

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
      recordPanVelocitySample(sx, sy);
      const nextCam = {
        ...cameraRef.current,
        x: cameraRef.current.x + dx,
        y: cameraRef.current.y + dy,
      };
      updateCamera(nextCam);
      maybeAutoAddPage(
        nextCam,
        notesNavModeRef.current === 'horizontal' ? dx < -2 : dy < -2
      );
      return;
    }

    // Touch Navigation: 2-Finger Pinch/Pan AND 1-Finger Scrolling (Normal & Infinite notes)
    if (navPointersRef.current.has(e.pointerId)) {
      const sx = e.clientX - rect.left;
      const sy = e.clientY - rect.top;
      navPointersRef.current.set(e.pointerId, { x: sx, y: sy });

      if (navPointersRef.current.size >= 2 && pinchStartRef.current) {
        panVelocitySamplesRef.current = [];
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
        const prevX = cameraRef.current.x;
        const prevY = cameraRef.current.y;

        const nextCam = { x: nextX, y: nextY, zoom: nextZoom };
        updateCamera(nextCam);
        maybeAutoAddPage(
          nextCam,
          notesNavModeRef.current === 'horizontal' ? nextX < prevX - 1 : nextY < prevY - 1
        );
        return;
      }

      // 1-Finger Scrolling in Stylus Only Mode (both Normal Paged and Infinite notes)
      if (stylusOnlyModeRef.current && navPointersRef.current.size === 1) {
        if (
          singleTouchLastRef.current &&
          singleTouchLastRef.current.pointerId === e.pointerId
        ) {
          const dx = sx - singleTouchLastRef.current.x;
          const dy = sy - singleTouchLastRef.current.y;
          singleTouchLastRef.current = { pointerId: e.pointerId, x: sx, y: sy };
          recordPanVelocitySample(sx, sy);
          const prevCam = cameraRef.current;
          const nextCam: CameraState = {
            ...prevCam,
            x: prevCam.x + dx,
            y: prevCam.y + dy,
          };
          updateCamera(nextCam);
          maybeAutoAddPage(
            nextCam,
            notesNavModeRef.current === 'horizontal' ? dx < -1 : dy < -1
          );
        } else {
          singleTouchLastRef.current = { pointerId: e.pointerId, x: sx, y: sy };
          recordPanVelocitySample(sx, sy);
        }
        return;
      }
    }

    // Ephemeral Laser Pointer motion tracking (strictly in memory)
    if (activeLaserPointerIdRef.current === e.pointerId) {
      const cam = cameraRef.current;
      const nativeEvt = e.nativeEvent as PointerEvent;
      const rawCoalesced =
        typeof nativeEvt.getCoalescedEvents === 'function'
          ? nativeEvt.getCoalescedEvents()
          : [];
      const eventsToProcess = rawCoalesced.length > 0 ? rawCoalesced : [nativeEvt];
      for (const evt of eventsToProcess) {
        if (isLargePalmContact(evt)) continue;
        const world = screenToWorld(evt.clientX - rect.left, evt.clientY - rect.top, cam);
        laserOverlayRef.current?.movePointer(world.x, world.y);
      }
      return;
    }

    // Live hover radius indicator ring when hovering with Eraser tool (pen or mouse)
    if (!isDrawingRef.current) {
      if (
        activeTool === 'eraser' &&
        (e.pointerType === 'pen' || e.pointerType === 'mouse')
      ) {
        const cam = cameraRef.current;
        const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
        eraserCursorRef.current = world;
        drawActiveToolOverlay(cam);
      }
      return;
    }

    if (activeDrawPointerIdRef.current !== e.pointerId) return;

    // Enforce Stylus Only Mode strictly during pointermove
    if (stylusOnlyModeRef.current && e.pointerType !== 'pen') return;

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
          drawActiveToolOverlay(cam);
        }
      }
      return;
    }

    // Dual Eraser sweep (Stroke Eraser & Precision Eraser)
    const activePageOff = activeStrokePageOffsetRef.current;
    if (activeTool === 'eraser') {
      const rawVis = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
      const world = { x: rawVis.x - activePageOff.dx, y: rawVis.y - activePageOff.dy };
      const clamped =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? clampPointToRect(world.x, world.y, activeStrokePageRectRef.current)
          : world;
      const prev = eraserLastWorldRef.current || clamped;
      eraserLastWorldRef.current = clamped;
      eraserCursorRef.current = clamped;
      if (eraserModeRef.current === 'stroke') {
        sweepStrokeEraser(prev.x, prev.y, clamped.x, clamped.y);
      } else {
        sweepPrecisionEraser(prev.x, prev.y, clamped.x, clamped.y);
      }
      return;
    }

    // Clip Region to Flashcard drag preview
    if (activeTool === 'clipcard' && clipDragStartRef.current) {
      const world = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
      const start = clipDragStartRef.current;
      setClipCardBox({
        x: Math.min(start.x, world.x),
        y: Math.min(start.y, world.y),
        width: Math.abs(world.x - start.x),
        height: Math.abs(world.y - start.y),
      });
      return;
    }

    // Starnote-Style Masking Tape drag preview (auto-straightens strips within ±12° of horizontal/vertical)
    if (activeTool === 'hidetape' && tapeDragStartRef.current) {
      const rawVis = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
      const rawWorld = { x: rawVis.x - activePageOff.dx, y: rawVis.y - activePageOff.dy };
      const world =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? clampPointToRect(rawWorld.x, rawWorld.y, activeStrokePageRectRef.current)
          : rawWorld;
      const start = tapeDragStartRef.current;
      const cfg = tapeConfigRef.current;

      if (cfg.shape === 'strip') {
        let endX = world.x;
        let endY = world.y;
        const dx = endX - start.x;
        const dy = endY - start.y;
        const len = Math.hypot(dx, dy);
        if (len > 10) {
          const angle = Math.abs(Math.atan2(dy, dx));
          const snapRad = (12 * Math.PI) / 180;
          if (angle < snapRad || Math.abs(angle - Math.PI) < snapRad) {
            endY = start.y;
          } else if (Math.abs(angle - Math.PI / 2) < snapRad) {
            endX = start.x;
          }
        }
        const halfT = cfg.thickness / 2;
        setDraftTapeBox({
          shape: 'strip',
          x: Math.min(start.x, endX) - halfT,
          y: Math.min(start.y, endY) - halfT,
          width: Math.abs(endX - start.x) + cfg.thickness,
          height: Math.abs(endY - start.y) + cfg.thickness,
          startX: start.x,
          startY: start.y,
          endX,
          endY,
          thickness: cfg.thickness,
          pattern: cfg.pattern,
        });
      } else {
        setDraftTapeBox({
          shape: 'box',
          x: Math.min(start.x, world.x),
          y: Math.min(start.y, world.y),
          width: Math.abs(world.x - start.x),
          height: Math.abs(world.y - start.y),
          pattern: cfg.pattern,
        });
      }
      return;
    }

    // Hold-to-Snap Live Endpoint / Size Drag Adjustment before lifting stylus
    if (snappedShapeRef.current) {
      const rawVis = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
      const rawWorld = { x: rawVis.x - activePageOff.dx, y: rawVis.y - activePageOff.dy };
      const clamped =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? clampPointToRect(rawWorld.x, rawWorld.y, activeStrokePageRectRef.current)
          : rawWorld;
      const adjusted = adjustSnappedShape(snappedShapeRef.current, clamped.x, clamped.y);
      snappedShapeRef.current = adjusted;
      renderSnappedShapePreview(adjusted, snappedShapeToolRef.current, cam);
      return;
    }

    // Accumulate continuous high-frequency S-Pen points via validated getCoalescedEvents()
    e.preventDefault();
    const nativeEvt = e.nativeEvent as PointerEvent;
    const eventsToProcess = extractCoalescedPointerEvents(
      nativeEvt,
      e.clientX,
      e.clientY,
      e.pointerId
    );
    const settings = stylusSettingsRef.current;

    const appendPointerSample = (
      clientX: number,
      clientY: number,
      rawPressureInput: number | undefined,
      pointerTypeStr: string,
      timeStampVal: number | undefined,
      tiltX?: number,
      tiltY?: number
    ): boolean => {
      if (!Number.isFinite(clientX) || !Number.isFinite(clientY)) return false;
      const sx = clientX - rect.left;
      const sy = clientY - rect.top;
      const rawVis = screenToWorld(sx, sy, cam);
      const rawWorld = { x: rawVis.x - activePageOff.dx, y: rawVis.y - activePageOff.dy };
      const world =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? clampPointToRect(rawWorld.x, rawWorld.y, activeStrokePageRectRef.current)
          : rawWorld;
      const ts =
        typeof timeStampVal === 'number' && Number.isFinite(timeStampVal) && timeStampVal > 0
          ? timeStampVal
          : performance.now();
      const prevPt =
        currentStrokeRef.current[currentStrokeRef.current.length - 1];
      const safeRawPressure =
        typeof rawPressureInput === 'number' && Number.isFinite(rawPressureInput) && rawPressureInput > 0
          ? rawPressureInput
          : 0.5;
      const pressure = resolveEffectivePressure(
        safeRawPressure,
        pointerTypeStr,
        world.x,
        world.y,
        ts,
        prevPt,
        settings
      );

      const stabilized = stabilizeIncomingPoint(
        prevPt,
        makePlainStrokePoint(world.x, world.y, pressure, ts, tiltX, tiltY),
        settings
      );

      const clampedPos =
        canvasMode === 'paged' && activeStrokePageRectRef.current
          ? clampPointToRect(stabilized.x, stabilized.y, activeStrokePageRectRef.current)
          : { x: stabilized.x, y: stabilized.y };

      const finalPt = makePlainStrokePoint(
        clampedPos.x,
        clampedPos.y,
        stabilized.pressure,
        stabilized.t ?? ts,
        stabilized.tiltX,
        stabilized.tiltY
      );

      if (
        !prevPt ||
        Math.hypot(finalPt.x - prevPt.x, finalPt.y - prevPt.y) >= 0.2
      ) {
        currentStrokeRef.current.push(finalPt);
        return true;
      }
      return false;
    };

    let addedAny = false;
    let processedAnySample = false;
    for (const evt of eventsToProcess) {
      // Chromium / Samsung WebView coalesced sub-events sometimes omit pointerType ('') — inherit parent pointerType
      const effectiveType = evt.pointerType || e.pointerType;
      if (isLargePalmContact({ pointerType: effectiveType, width: evt.width, height: evt.height })) {
        continue;
      }
      if (stylusOnlyModeRef.current && effectiveType !== 'pen') continue;
      processedAnySample = true;
      if (
        appendPointerSample(
          evt.clientX,
          evt.clientY,
          evt.pressure,
          effectiveType,
          evt.timeStamp,
          evt.tiltX,
          evt.tiltY
        )
      ) {
        addedAny = true;
      }
    }

    // Fallback to the primary React pointermove event if coalesced sub-events yielded nothing
    if (!processedAnySample) {
      if (
        appendPointerSample(
          e.clientX,
          e.clientY,
          e.pressure,
          e.pointerType,
          e.timeStamp,
          nativeEvt?.tiltX,
          nativeEvt?.tiltY
        )
      ) {
        addedAny = true;
      }
    }

    // Synchronous continuous-path append directly onto activeCanvas (zero clearRect, zero rAF throttling)
    if (addedAny) {
      renderIncrementalActiveStroke(cam);
    }

    // Track stationary hold (450ms) at end of pen stroke for geometric shape snapping
    const latestPt =
      currentStrokeRef.current[currentStrokeRef.current.length - 1];
    if (latestPt && currentStrokeRef.current.length >= 6) {
      const currentWritingTool: StrokeTool =
        activeTool === 'ballpoint' ||
        activeTool === 'fountain' ||
        activeTool === 'pencil' ||
        activeTool === 'highlighter'
          ? activeTool
          : lastWritingToolRef.current;
      scheduleShapeHoldCheck(latestPt.x, latestPt.y, cam, currentWritingTool);
    }
  };

  // Defer IndexedDB stroke persistence off the critical pointerup frame so rapid handwriting never stalls
  const persistStrokeAsync = useCallback(
    (strokeToSave: Stroke, targetNoteId: string, fallbackSnapshot: Stroke[]) => {
      const runSave = () => {
        db.strokes.put(strokeToSave).catch((err) => {
          console.warn('IndexedDB save failed, persisting stroke via localStorage fallback:', err);
          saveFallbackStrokes(targetNoteId, fallbackSnapshot);
        });
      };
      const idleCb = (
        globalThis as unknown as {
          requestIdleCallback?: (cb: () => void, opts?: { timeout: number }) => number;
        }
      ).requestIdleCallback;
      if (typeof idleCb === 'function') {
        idleCb(runSave, { timeout: 250 });
      } else {
        globalThis.setTimeout(runSave, 0);
      }
    },
    []
  );

  // Fail-safe shared commit pipeline for freehand ink & snapped shapes (invoked on pointerup / pointercancel / window pointerup)
  const commitActiveInkStroke = useCallback(async () => {
    cancelShapeHoldTimer();
    isDrawingRef.current = false;
    activeDrawPointerIdRef.current = null;
    activeStrokePageRectRef.current = null;

    // 1. Finalize Hold-to-Snap Geometric Shape if active
    const activeSnappedShape = snappedShapeRef.current;
    if (activeSnappedShape) {
      snappedShapeRef.current = null;
      currentStrokeRef.current = [];

      const resolvedTool = snappedShapeToolRef.current;
      const finalPoints = generateShapePoints(activeSnappedShape, strokeSize, 0.5).map((pt) =>
        makePlainStrokePoint(pt.x, pt.y, pt.pressure, pt.t ?? Date.now(), pt.tiltX, pt.tiltY)
      );
      const strokeColor =
        (resolvedTool === 'highlighter' ? highlighterColor : inkColor) || DEFAULT_INK_COLOR;
      const newStroke: Stroke = {
        id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        noteId,
        points: finalPoints,
        tool: resolvedTool,
        color: strokeColor,
        size: strokeSize,
        createdAt: Date.now(),
      };

      const updatedStrokes = [...strokesRef.current, newStroke];
      strokesRef.current = updatedStrokes;
      // Stamp finished shape onto committedCanvas in O(1) BEFORE clearing activeCanvas so ink never flickers
      const stamped = stampStrokeToCommittedCanvas(newStroke, updatedStrokes, cameraRef.current);
      if (!stamped) {
        redrawAll(updatedStrokes, cameraRef.current);
      }
      clearActiveLayer();
      setStrokes(updatedStrokes);
      setHistoryUndoStack((prev) => [...prev, { type: 'add', strokes: [newStroke] }]);
      setHistoryRedoStack([]);

      persistStrokeAsync(newStroke, noteId, updatedStrokes);
      return;
    }

    // 2. Commit accumulated plain serializable points from currentStrokeRef (never depends on pointerup pressure or coalesced events)
    const pts = currentStrokeRef.current.map((pt) =>
      makePlainStrokePoint(pt.x, pt.y, pt.pressure, pt.t ?? Date.now(), pt.tiltX, pt.tiltY)
    );
    currentStrokeRef.current = [];

    if (pts.length === 0) {
      clearActiveLayer();
      return;
    }

    // Guarantee single-tap dots (>= 1 point) have 2 renderable points for renderSingleStroke
    if (pts.length === 1) {
      const p0 = pts[0];
      pts.push(
        makePlainStrokePoint(
          p0.x + 0.08,
          p0.y + 0.08,
          p0.pressure,
          (p0.t ?? Date.now()) + 1,
          p0.tiltX,
          p0.tiltY
        )
      );
    }

    const resolvedTool: StrokeTool =
      activeTool === 'hidetape' ||
      activeTool === 'laser' ||
      activeTool === 'clipcard' ||
      activeTool === 'lasso' ||
      activeTool === 'eraser'
        ? lastWritingToolRef.current
        : activeTool;

    // Optional Scribble-to-Erase: scratch back-and-forth over existing ink to erase without switching tools
    if (
      stylusSettingsRef.current.scribbleToErase &&
      (resolvedTool === 'ballpoint' ||
        resolvedTool === 'fountain' ||
        resolvedTool === 'pencil' ||
        resolvedTool === 'highlighter') &&
      strokesRef.current.length > 0
    ) {
      try {
        const scribble = detectScribbleToErase(pts, strokesRef.current);
        if (scribble.isScribble && scribble.hitStrokeIds.size > 0) {
          const erasedStrokes = strokesRef.current.filter((s) =>
            scribble.hitStrokeIds.has(s.id)
          );
          const remaining = strokesRef.current.filter(
            (s) => !scribble.hitStrokeIds.has(s.id)
          );
          strokesRef.current = remaining;
          redrawAll(remaining, cameraRef.current);
          clearActiveLayer();
          setStrokes(remaining);
          setHistoryUndoStack((prev) => [
            ...prev,
            { type: 'remove', strokes: erasedStrokes },
          ]);
          setHistoryRedoStack([]);
          showCanvasToast(
            `Scribbled out ${erasedStrokes.length} ${
              erasedStrokes.length === 1 ? 'stroke' : 'strokes'
            }`,
            1400
          );
          const idsToDelete = Array.from(scribble.hitStrokeIds);
          window.setTimeout(() => {
            db.strokes.bulkDelete(idsToDelete).catch((err) => {
              console.warn('Failed to persist scribble-erased strokes to IndexedDB:', err);
              saveFallbackStrokes(noteId, remaining);
            });
          }, 0);
          return;
        }
      } catch (err) {
        console.warn('Scribble-to-erase check skipped:', err);
      }
    }

    // Post-stroke Handwriting Beautification (fail-safe: falls back to raw points on any error)
    let finalPoints = pts;
    try {
      const beautified = beautifyCompletedStroke(pts, resolvedTool, stylusSettingsRef.current);
      if (Array.isArray(beautified) && beautified.length >= 2) {
        finalPoints = beautified.map((pt) =>
          makePlainStrokePoint(pt.x, pt.y, pt.pressure, pt.t ?? Date.now(), pt.tiltX, pt.tiltY)
        );
      }
    } catch (err) {
      console.warn('Stroke beautification skipped, committing raw points:', err);
      finalPoints = pts;
    }

    const strokeColor =
      (resolvedTool === 'highlighter' ? highlighterColor : currentColor || inkColor) ||
      DEFAULT_INK_COLOR;

    const newStroke: Stroke = {
      id: `stroke-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
      noteId,
      points: finalPoints,
      tool: resolvedTool,
      color: strokeColor,
      size: strokeSize,
      createdAt: Date.now(),
    };

    const updatedStrokes = [...strokesRef.current, newStroke];
    strokesRef.current = updatedStrokes;
    // Stamp ONLY the new stroke onto committedCanvas in O(1) BEFORE clearing activeCanvas (zero full-page redraw lag!)
    const stamped = stampStrokeToCommittedCanvas(newStroke, updatedStrokes, cameraRef.current);
    if (!stamped) {
      redrawAll(updatedStrokes, cameraRef.current);
    }
    clearActiveLayer();
    setStrokes(updatedStrokes);
    setHistoryUndoStack((prev) => [...prev, { type: 'add', strokes: [newStroke] }]);
    setHistoryRedoStack([]);

    // Persist asynchronously without blocking the UI thread
    persistStrokeAsync(newStroke, noteId, updatedStrokes);
  }, [
    activeTool,
    cancelShapeHoldTimer,
    clearActiveLayer,
    currentColor,
    highlighterColor,
    inkColor,
    noteId,
    persistStrokeAsync,
    redrawAll,
    showCanvasToast,
    stampStrokeToCommittedCanvas,
    strokeSize,
  ]);

  const commitActiveInkStrokeRef = useRef(commitActiveInkStroke);
  useEffect(() => {
    commitActiveInkStrokeRef.current = commitActiveInkStroke;
  }, [commitActiveInkStroke]);

  // Global window pointerup safety net: if mobile browser rejected setPointerCapture and stylus lifts outside canvas, still commit
  useEffect(() => {
    const onWindowPointerUp = (ev: PointerEvent) => {
      if (!isDrawingRef.current || activeDrawPointerIdRef.current !== ev.pointerId) return;
      if (
        canvasAreaRef.current &&
        ev.target instanceof Node &&
        canvasAreaRef.current.contains(ev.target)
      ) {
        return;
      }
      if (ev.pointerId === activePenPointerIdRef.current) {
        activePenPointerIdRef.current = null;
        lastPenUpTimeRef.current = performance.now();
      }
      if (
        currentStrokeRef.current.length > 0 ||
        snappedShapeRef.current
      ) {
        void commitActiveInkStrokeRef.current();
      }
    };
    window.addEventListener('pointerup', onWindowPointerUp);
    return () => window.removeEventListener('pointerup', onWindowPointerUp);
  }, []);

  const handlePointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    safeReleasePointerCapture(e.currentTarget, e.pointerId);

    if (mousePanPointerIdRef.current === e.pointerId) {
      mousePanPointerIdRef.current = null;
      mousePanLastRef.current = null;
      launchPanInertiaIfMoving();
      return;
    }

    if (e.pointerId === activePenPointerIdRef.current) {
      activePenPointerIdRef.current = null;
      lastPenUpTimeRef.current = performance.now();
    }

    if (navPointersRef.current.has(e.pointerId)) {
      const wasSingleTouchPan =
        stylusOnlyModeRef.current &&
        navPointersRef.current.size === 1 &&
        pinchStartRef.current === null;
      navPointersRef.current.delete(e.pointerId);
      if (navPointersRef.current.size < 2) {
        pinchStartRef.current = null;
      }
      if (navPointersRef.current.size === 1) {
        const [remId, remPos] = Array.from(navPointersRef.current.entries())[0];
        singleTouchLastRef.current = { pointerId: remId, x: remPos.x, y: remPos.y };
      } else {
        singleTouchLastRef.current = null;
        if (wasSingleTouchPan) {
          launchPanInertiaIfMoving();
        } else {
          panVelocitySamplesRef.current = [];
        }
      }
    }

    if (activeLaserPointerIdRef.current === e.pointerId) {
      activeLaserPointerIdRef.current = null;
      laserOverlayRef.current?.endPointer();
      return;
    }

    const isMatchingActiveStroke =
      isDrawingRef.current && activeDrawPointerIdRef.current === e.pointerId;

    // Only reject stray non-drawing palm/touch pointerups; NEVER discard an already-validated active drawing stroke on lift
    if (!isMatchingActiveStroke) {
      return;
    }

    // Finalize Lasso selection or move
    if (activeTool === 'lasso') {
      cancelShapeHoldTimer();
      isDrawingRef.current = false;
      activeDrawPointerIdRef.current = null;
      activeStrokePageRectRef.current = null;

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
          redrawAll(updatedAll, cameraRef.current);
          setStrokes(updatedAll);
          setHistoryUndoStack((prev) => [...prev, { type: 'replace', before, after }]);
          setHistoryRedoStack([]);

          try {
            await db.strokes.bulkPut(after);
          } catch (err) {
            console.warn('Failed to persist moved lasso strokes:', err);
            saveFallbackStrokes(noteId, updatedAll);
          }
        } else {
          redrawAll(strokesRef.current, cameraRef.current);
        }
        return;
      }

      // Finalize freeform lasso polygon selection
      const polygon = [...lassoPathRef.current];
      lassoPathRef.current = [];
      clearActiveLayer();
      if (polygon.length >= 3) {
        const matched = new Set<string>();
        for (const s of strokesRef.current) {
          if (isStrokeSelectedByLasso(s, polygon)) {
            matched.add(s.id);
          }
        }

        // Two-sided Lasso Flashcard capture: automatically capture & reopen modal once user circles strokes
        const captureSide = pendingLassoCaptureSideRef.current;
        if (captureSide && onCompleteLassoCapture && matched.size > 0) {
          const selBounds = getStrokesSelectionBounds(strokesRef.current, matched);
          if (selBounds) {
            const subset = strokesRef.current.filter((s) => matched.has(s.id));
            const { imageDataUrl } = renderWorldRegionToDataUrl(
              {
                x: selBounds.minX,
                y: selBounds.minY,
                width: Math.max(24, selBounds.maxX - selBounds.minX),
                height: Math.max(24, selBounds.maxY - selBounds.minY),
              },
              subset
            );
            selectedStrokeIdsRef.current = new Set();
            setSelectedStrokeIds(new Set());
            redrawAll(strokesRef.current, cameraRef.current);
            if (imageDataUrl) {
              onCompleteLassoCapture(captureSide, imageDataUrl);
              return;
            }
          }
        }

        selectedStrokeIdsRef.current = matched;
        setSelectedStrokeIds(matched);
      }
      redrawAll(strokesRef.current, cameraRef.current);
      return;
    }

    // Finalize Dual Eraser batch (Stroke Eraser & Precision Eraser) with atomic Undo/Redo support
    if (activeTool === 'eraser') {
      cancelShapeHoldTimer();
      isDrawingRef.current = false;
      activeDrawPointerIdRef.current = null;
      activeStrokePageRectRef.current = null;
      eraserLastWorldRef.current = null;
      eraserCursorRef.current = null;
      clearActiveLayer();

      if (eraserModeRef.current === 'stroke') {
        const erasedBatch = [...strokeEraserErasedRef.current];
        strokeEraserErasedRef.current = [];
        if (erasedBatch.length > 0) {
          setHistoryUndoStack((prev) => [...prev, { type: 'remove', strokes: erasedBatch }]);
          setHistoryRedoStack([]);
        }
      } else {
        const removedOriginals = Array.from(precisionEraseOriginalsRef.current.values());
        const survivingTempIds = precisionEraseTempIdsRef.current;
        const finalAdded = strokesRef.current.filter((s) => survivingTempIds.has(s.id));
        precisionEraseOriginalsRef.current = new Map();
        precisionEraseTempIdsRef.current = new Set();

        if (removedOriginals.length > 0 || finalAdded.length > 0) {
          setHistoryUndoStack((prev) => [
            ...prev,
            { type: 'split', removed: removedOriginals, added: finalAdded },
          ]);
          setHistoryRedoStack([]);
          try {
            if (removedOriginals.length > 0) {
              await db.strokes.bulkDelete(removedOriginals.map((s) => s.id));
            }
            if (finalAdded.length > 0) {
              await db.strokes.bulkPut(finalAdded);
            }
          } catch (err) {
            console.warn('Failed to persist precision-erased strokes:', err);
            saveFallbackStrokes(noteId, strokesRef.current);
          }
        }
      }

      redrawAll(strokesRef.current, cameraRef.current);
      return;
    }

    // Finalize Clip Region to Flashcard box
    if (activeTool === 'clipcard' && clipDragStartRef.current) {
      cancelShapeHoldTimer();
      isDrawingRef.current = false;
      activeDrawPointerIdRef.current = null;
      activeStrokePageRectRef.current = null;
      clipDragStartRef.current = null;
      setClipCardBox((prev) => {
        if (!prev || prev.width < 16 || prev.height < 16) {
          setClipCardFinished(false);
          return null;
        }
        setClipCardFinished(true);
        return prev;
      });
      return;
    }

    // Finalize Starnote-style Masking Tape strip or box
    if (activeTool === 'hidetape' && tapeDragStartRef.current) {
      cancelShapeHoldTimer();
      isDrawingRef.current = false;
      activeDrawPointerIdRef.current = null;
      activeStrokePageRectRef.current = null;
      tapeDragStartRef.current = null;
      const draft = draftTapeBox;
      setDraftTapeBox(null);
      const cfg = tapeConfigRef.current;

      if (draft) {
        if (
          draft.shape === 'strip' &&
          typeof draft.startX === 'number' &&
          typeof draft.startY === 'number' &&
          typeof draft.endX === 'number' &&
          typeof draft.endY === 'number'
        ) {
          const stripLen = Math.hypot(draft.endX - draft.startX, draft.endY - draft.startY);
          if (stripLen >= 16) {
            const newStrip: HideTapeRegion = {
              id: `tape-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
              shape: 'strip',
              x: Math.round(draft.x),
              y: Math.round(draft.y),
              width: Math.round(Math.max(draft.width, cfg.thickness)),
              height: Math.round(Math.max(draft.height, cfg.thickness)),
              startX: Math.round(draft.startX),
              startY: Math.round(draft.startY),
              endX: Math.round(draft.endX),
              endY: Math.round(draft.endY),
              thickness: cfg.thickness,
              pattern: cfg.pattern,
              color: cfg.color,
              revealed: false,
            };
            await persistHideTapeBoxes([...hideTapeBoxes, newStrip]);
          }
        } else if (draft.width >= 12 && draft.height >= 12) {
          const newBox: HideTapeRegion = {
            id: `tape-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            shape: 'box',
            x: Math.round(draft.x),
            y: Math.round(draft.y),
            width: Math.round(draft.width),
            height: Math.round(draft.height),
            pattern: cfg.pattern,
            color: cfg.color,
            revealed: false,
          };
          await persistHideTapeBoxes([...hideTapeBoxes, newBox]);
        }
      }
      return;
    }

    // Capture final pointerup lift coordinate if valid so the stroke finishes cleanly right at lift-off
    if (
      !snappedShapeRef.current &&
      Number.isFinite(e.clientX) &&
      Number.isFinite(e.clientY) &&
      !(e.clientX === 0 && e.clientY === 0)
    ) {
      const surface = canvasAreaRef.current || e.currentTarget;
      if (surface) {
        const rect = surface.getBoundingClientRect();
        const cam = cameraRef.current;
        const activePageOff = activeStrokePageOffsetRef.current;
        const rawVis = screenToWorld(e.clientX - rect.left, e.clientY - rect.top, cam);
        const rawWorld = { x: rawVis.x - activePageOff.dx, y: rawVis.y - activePageOff.dy };
        const clamped =
          canvasMode === 'paged' && activeStrokePageRectRef.current
            ? clampPointToRect(rawWorld.x, rawWorld.y, activeStrokePageRectRef.current)
            : rawWorld;
        const prevPt = currentStrokeRef.current[currentStrokeRef.current.length - 1];
        if (!prevPt || Math.hypot(clamped.x - prevPt.x, clamped.y - prevPt.y) >= 0.35) {
          currentStrokeRef.current.push(
            makePlainStrokePoint(
              clamped.x,
              clamped.y,
              prevPt?.pressure ?? 0.5,
              Number.isFinite(e.timeStamp) && e.timeStamp > 0 ? e.timeStamp : performance.now()
            )
          );
        }
      }
    }

    // Finalize ink stroke / snapped shape: commit to committedCanvas, then clear activeCanvas
    await commitActiveInkStroke();
  };

  const handlePointerCancel = (e: React.PointerEvent<HTMLDivElement>) => {
    const canvas = canvasAreaRef.current || e.currentTarget;
    safeReleasePointerCapture(canvas, e.pointerId);

    if (mousePanPointerIdRef.current === e.pointerId) {
      mousePanPointerIdRef.current = null;
      mousePanLastRef.current = null;
    }
    if (e.pointerId === activePenPointerIdRef.current) {
      activePenPointerIdRef.current = null;
      lastPenUpTimeRef.current = performance.now();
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
    if (activeLaserPointerIdRef.current === e.pointerId) {
      activeLaserPointerIdRef.current = null;
      laserOverlayRef.current?.endPointer();
    }
    if (activeDrawPointerIdRef.current === e.pointerId) {
      // Mobile browsers (Samsung Internet / Chrome) frequently fire pointercancel on S Pen lift or gesture preemption.
      // Preserve & commit any accumulated ink/highlighter stroke (>= 1 point) or snapped shape instead of discarding it!
      if (
        (currentStrokeRef.current.length >= 1 ||
          snappedShapeRef.current) &&
        activeTool !== 'eraser' &&
        activeTool !== 'lasso' &&
        activeTool !== 'hidetape' &&
        activeTool !== 'clipcard'
      ) {
        void commitActiveInkStroke();
        return;
      }

      cancelShapeHoldTimer();
      snappedShapeRef.current = null;
      isDrawingRef.current = false;
      activeDrawPointerIdRef.current = null;
      activeStrokePageRectRef.current = null;
      currentStrokeRef.current = [];
      tapeDragStartRef.current = null;
      lassoPathRef.current = [];
      lassoDragStartRef.current = null;
      lassoDragDeltaRef.current = { dx: 0, dy: 0 };
      eraserLastWorldRef.current = null;
      eraserCursorRef.current = null;

      // Roll back any uncommitted precision-eraser fragments cleanly on pointercancel
      if (
        precisionEraseOriginalsRef.current.size > 0 ||
        precisionEraseTempIdsRef.current.size > 0
      ) {
        const tempIds = precisionEraseTempIdsRef.current;
        const originals = Array.from(precisionEraseOriginalsRef.current.values());
        const restored = [
          ...strokesRef.current.filter((s) => !tempIds.has(s.id)),
          ...originals,
        ];
        strokesRef.current = restored;
        setStrokes(restored);
        precisionEraseOriginalsRef.current = new Map();
        precisionEraseTempIdsRef.current = new Set();
      }

      setDraftTapeBox(null);
      clearActiveLayer();
      redrawAll(strokesRef.current, cameraRef.current);
    }
  };

  const handlePointerLeave = (_e: React.PointerEvent<HTMLDivElement>) => {
    // Never reset, clear, or prematurely commit an active stroke on stray pointerleave events while drawing.
    // Only clear the hover eraser cursor ring when idle.
    if (!isDrawingRef.current && eraserCursorRef.current) {
      eraserCursorRef.current = null;
      drawActiveToolOverlay(cameraRef.current);
    }
  };

  // Mouse wheel / trackpad navigation:
  // In Paged mode: respects vertical (Scroll Down), horizontal (Side Scrolling), and floating (Floating Top Bar).
  // In Infinite mode: wheel zooms at cursor.
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    const canvas = committedCanvasRef.current;
    if (!canvas) return;
    stopPanInertia();

    const rect = canvas.getBoundingClientRect();
    const sx = e.clientX - rect.left;
    const sy = e.clientY - rect.top;
    const cam = cameraRef.current;

    if (canvasMode === 'paged' && !e.ctrlKey && !e.metaKey) {
      const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
      const mode = notesNavModeRef.current;

      if (mode === 'horizontal') {
        const totalWorldWidth =
          PAGE_TOP_MARGIN * 2 +
          safePageCount * dim.width +
          Math.max(0, safePageCount - 1) * PAGE_GAP;
        const minX = Math.min(24, rect.width - totalWorldWidth * cam.zoom - 240);
        const maxX = 120;
        const primaryDelta =
          Math.abs(e.deltaX) >= Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
        const nextX = Math.min(maxX, Math.max(minX, cam.x - primaryDelta));
        const nextCam = { ...cam, x: nextX };
        updateCamera(nextCam);
        maybeAutoAddPage(nextCam, primaryDelta > 0);
        return;
      }

      if (mode === 'floating') {
        const minY = Math.min(54, rect.height - (PAGE_TOP_MARGIN + dim.height) * cam.zoom - 120);
        const maxY = 120;
        const nextY = Math.min(maxY, Math.max(minY, cam.y - e.deltaY));
        const nextX = cam.x - e.deltaX;
        updateCamera({ ...cam, x: nextX, y: nextY });
        return;
      }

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
    const pageWidth = getReferencePageWidth(canvasMode, pageSize, rect.width);
    updateCamera(
      computeZoomedCamera(cam, cam.zoom * zoomFactor, {
        focalScreenX: sx,
        focalScreenY: sy,
        viewportWidth: rect.width,
        pageWidth,
        centerLockEnabled:
          centerLockZoomRef.current &&
          !(canvasMode === 'paged' && notesNavModeRef.current === 'horizontal'),
      })
    );
  };

  const handleZoomBy = (factor: number) => {
    stopPanInertia();
    const area = canvasAreaRef.current || containerRef.current;
    const viewWidth = area ? area.clientWidth : 900;
    const viewHeight = area ? area.clientHeight : 600;
    const pageWidth = getReferencePageWidth(canvasMode, pageSize, viewWidth);
    updateCamera(
      computeZoomedCamera(cameraRef.current, cameraRef.current.zoom * factor, {
        focalScreenX: viewWidth / 2,
        focalScreenY: viewHeight / 2,
        viewportWidth: viewWidth,
        pageWidth,
        centerLockEnabled:
          centerLockZoomRef.current &&
          !(canvasMode === 'paged' && notesNavModeRef.current === 'horizontal'),
      })
    );
  };

  // Compute current active page index from camera center (1-based) across vertical / horizontal / floating
  const currentPageIndex = (() => {
    if (canvasMode !== 'paged') return 1;
    if (notesNavMode === 'floating') {
      return Math.min(safePageCount, Math.max(1, floatingPageIndex + 1));
    }
    const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
    if (notesNavMode === 'horizontal') {
      const areaWidth = canvasAreaRef.current?.clientWidth || 800;
      const centerWorldX = (areaWidth / 2 - camera.x) / Math.max(0.1, camera.zoom);
      const idx = Math.floor((centerWorldX - PAGE_TOP_MARGIN) / (dim.width + PAGE_GAP));
      return Math.min(safePageCount, Math.max(1, idx + 1));
    }
    const areaHeight = canvasAreaRef.current?.clientHeight || 600;
    const centerWorldY = (areaHeight / 2 - camera.y) / Math.max(0.1, camera.zoom);
    const idx = Math.floor((centerWorldY - PAGE_TOP_MARGIN) / (dim.height + PAGE_GAP));
    return Math.min(safePageCount, Math.max(1, idx + 1));
  })();

  const jumpToPage = (targetOneBasedPage: number) => {
    stopPanInertia();
    const clamped = Math.min(safePageCount, Math.max(1, targetOneBasedPage));
    const mode = notesNavModeRef.current;
    const cam = cameraRef.current;
    const area = canvasAreaRef.current || containerRef.current;
    const viewW = area?.clientWidth || 800;

    if (mode === 'floating') {
      floatingPageIndexRef.current = clamped - 1;
      setFloatingPageIndex(clamped - 1);
      const vis = getVisualPageRect(clamped - 1, pageSize, 'floating');
      updateCamera({
        ...cam,
        x: Math.round((viewW - vis.width * cam.zoom) / 2),
        y: 54,
      });
      return;
    }

    if (mode === 'horizontal') {
      const vis = getVisualPageRect(clamped - 1, pageSize, 'horizontal');
      updateCamera({
        ...cam,
        x: Math.round((viewW - vis.width * cam.zoom) / 2 - vis.x * cam.zoom),
      });
      return;
    }

    const pageRect = getPageRect(clamped - 1, pageSize);
    updateCamera({
      ...cam,
      y: Math.round(24 - pageRect.y * cam.zoom),
    });
  };

  const handleChangeNotesNavMode = (nextMode: BookNavMode) => {
    const activeZeroBased = Math.max(0, currentPageIndex - 1);
    floatingPageIndexRef.current = activeZeroBased;
    setFloatingPageIndex(activeZeroBased);
    notesNavModeRef.current = nextMode;
    setNotesNavMode(nextMode);
    saveBookNavSettings({ notesNavMode: nextMode });
    showCanvasToast(
      nextMode === 'horizontal'
        ? 'Side Scrolling'
        : nextMode === 'floating'
        ? 'Floating Top Bar'
        : 'Scroll Down',
      1200
    );
  };

  const handleAddPage = () => {
    const nextCount = safePageCount + 1;
    onChangePageCount?.(nextCount);
    const mode = notesNavModeRef.current;
    const cam = cameraRef.current;
    const area = canvasAreaRef.current || containerRef.current;
    const viewW = area?.clientWidth || 800;

    if (mode === 'floating') {
      floatingPageIndexRef.current = nextCount - 1;
      setFloatingPageIndex(nextCount - 1);
      const vis = getVisualPageRect(nextCount - 1, pageSize, 'floating');
      updateCamera({
        ...cam,
        x: Math.round((viewW - vis.width * cam.zoom) / 2),
        y: 54,
      });
      return;
    }

    if (mode === 'horizontal') {
      const vis = getVisualPageRect(nextCount - 1, pageSize, 'horizontal');
      updateCamera({
        ...cam,
        x: Math.round((viewW - vis.width * cam.zoom) / 2 - vis.x * cam.zoom),
      });
      return;
    }

    const newPageRect = getPageRect(nextCount - 1, pageSize);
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
    if (tool !== 'eraser') {
      setIsEraserPopoverOpen(false);
    }
    if (tool !== 'hidetape') {
      setIsTapePopoverOpen(false);
    }
    if (tool !== 'lasso' && selectedStrokeIdsRef.current.size > 0) {
      selectedStrokeIdsRef.current = new Set();
      setSelectedStrokeIds(new Set());
    }
    if (tool === 'ballpoint' || tool === 'fountain' || tool === 'pencil') {
      lastWritingToolRef.current = tool;
    }
  };

  const handleEraserButtonClick = () => {
    if (activeTool === 'eraser') {
      setIsEraserPopoverOpen((prev) => !prev);
    } else {
      selectTool('eraser');
      setIsEraserPopoverOpen(false);
    }
  };

  const handleTapeButtonClick = () => {
    if (activeTool === 'hidetape') {
      setIsTapePopoverOpen((prev) => !prev);
    } else {
      selectTool('hidetape');
      setIsTapePopoverOpen(true);
    }
  };

  const handleUpdateTapeConfig = (patch: Partial<TapeToolConfig>) => {
    setTapeConfig((prev) => {
      const next = { ...prev, ...patch };
      tapeConfigRef.current = next;
      if (typeof localStorage !== 'undefined') {
        try {
          localStorage.setItem(LS_TAPE_CONFIG, JSON.stringify(next));
        } catch {
          // ignore
        }
      }
      return next;
    });
  };

  const handleSelectEraserMode = (mode: DualEraserMode) => {
    eraserModeRef.current = mode;
    setEraserMode(mode);
    setActiveTool('eraser');
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_ERASER_MODE, mode);
    }
  };

  const handleChangeEraserSize = (nextSize: number) => {
    const saved = saveEraserSize(nextSize);
    eraserSizeRef.current = saved;
    setEraserSize(saved);
  };

  const handleToggleStylusOnly = () => {
    setStylusOnlyMode((prev) => {
      const next = !prev;
      stylusOnlyModeRef.current = next;
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_STYLUS_ONLY, String(next));
      }
      window.dispatchEvent(new CustomEvent(STYLUS_ONLY_MODE_EVENT, { detail: next }));
      showCanvasToast(
        next
          ? 'Stylus Only ON — Palm Rejection active'
          : 'Stylus Only OFF — Touch & mouse drawing allowed',
        1800
      );
      return next;
    });
  };

  const handleUpdateLaserSettings = (patch: Partial<LaserPointerSettings>) => {
    const next = saveLaserSettings(patch);
    setLaserSettings(next);
  };

  const handleToggleAutoInvertInk = (next: boolean) => {
    setAutoInvertInk(next);
    saveAutoInvertInk(next);
  };

  const handleSelectColor = (hex: string) => {
    if (activeColorGroup === 'highlighter') {
      setHighlighterColor(hex);
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(LS_HIGHLIGHTER_COLOR, hex);
      }
    } else if (activeColorGroup === 'laser') {
      handleUpdateLaserSettings({ color: hex });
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
      } else if (entry.type === 'split') {
        const addedIds = new Set(entry.added.map((s) => s.id));
        const next = [
          ...strokesRef.current.filter((s) => !addedIds.has(s.id)),
          ...entry.removed,
        ];
        strokesRef.current = next;
        setStrokes(next);
        try {
          if (addedIds.size > 0) {
            await db.strokes.bulkDelete(Array.from(addedIds));
          }
          if (entry.removed.length > 0) {
            await db.strokes.bulkPut(entry.removed);
          }
        } catch (err) {
          console.warn('Failed to undo precision-erased strokes:', err);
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
    } else if (entry.type === 'split') {
      const removedIds = new Set(entry.removed.map((s) => s.id));
      const next = [
        ...strokesRef.current.filter((s) => !removedIds.has(s.id)),
        ...entry.added,
      ];
      strokesRef.current = next;
      setStrokes(next);
      try {
        if (removedIds.size > 0) {
          await db.strokes.bulkDelete(Array.from(removedIds));
        }
        if (entry.added.length > 0) {
          await db.strokes.bulkPut(entry.added);
        }
      } catch (err) {
        console.warn('Failed to redo precision-erased strokes:', err);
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
      clearFallbackStrokes(noteId);
      redrawAll([], cameraRef.current);
      try {
        await db.strokes.where('noteId').equals(noteId).delete();
        await persistHideTapeBoxes([]);
      } catch (err) {
        console.warn('Failed to clear canvas:', err);
      }
    }
  };

  const handleExportPNG = () => {
    const committed = committedCanvasRef.current;
    if (!committed || committed.width <= 0 || committed.height <= 0) return;

    const out = document.createElement('canvas');
    out.width = committed.width;
    out.height = committed.height;
    const ctx = out.getContext('2d');
    if (!ctx) return;

    const theme = getPaperThemeDefinition(effectivePageBackground);
    ctx.fillStyle = canvasMode === 'paged' ? '#09090b' : theme.fill;
    ctx.fillRect(0, 0, out.width, out.height);

    // Paint infinite-canvas paper ruling so PNG matches screen appearance
    if (canvasMode !== 'paged' && paperType !== 'blank') {
      const dpr = window.devicePixelRatio || 1;
      const cam = cameraRef.current;
      ctx.save();
      ctx.strokeStyle = theme.line;
      ctx.fillStyle = theme.dot;
      ctx.lineWidth = Math.max(1, dpr);
      if (paperType === 'grid') {
        const step = Math.max(8, 24 * cam.zoom * dpr);
        const offX = ((cam.x * dpr) % step + step) % step;
        const offY = ((cam.y * dpr) % step + step) % step;
        ctx.beginPath();
        for (let x = offX; x < out.width; x += step) {
          ctx.moveTo(x, 0);
          ctx.lineTo(x, out.height);
        }
        for (let y = offY; y < out.height; y += step) {
          ctx.moveTo(0, y);
          ctx.lineTo(out.width, y);
        }
        ctx.stroke();
      } else if (paperType === 'lined') {
        const step = Math.max(10, 28 * cam.zoom * dpr);
        const offY = ((cam.y * dpr) % step + step) % step;
        ctx.beginPath();
        for (let y = offY; y < out.height; y += step) {
          ctx.moveTo(0, y);
          ctx.lineTo(out.width, y);
        }
        ctx.stroke();
      } else if (paperType === 'dotted') {
        const step = Math.max(10, 24 * cam.zoom * dpr);
        const offX = ((cam.x * dpr) % step + step) % step;
        const offY = ((cam.y * dpr) % step + step) % step;
        for (let y = offY; y < out.height; y += step) {
          for (let x = offX; x < out.width; x += step) {
            ctx.beginPath();
            ctx.arc(x, y, 1.3 * dpr, 0, Math.PI * 2);
            ctx.fill();
          }
        }
      }
      ctx.restore();
    }

    ctx.drawImage(committed, 0, 0);
    const url = out.toDataURL('image/png');
    const safeName = (noteTitle || `studyfey-note-${noteId}`)
      .trim()
      .replace(/[^a-z0-9_\-\s]/gi, '')
      .replace(/\s+/g, '_')
      .toLowerCase();
    void saveDataUrlToDevice(url, `${safeName || `studyfey-note-${noteId}`}.png`);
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

  const handleHideAllTapes = () => {
    if (hideTapeBoxes.length === 0) return;
    persistHideTapeBoxes(hideTapeBoxes.map((b) => ({ ...b, revealed: false })));
  };

  const handleRevealAllTapes = () => {
    if (hideTapeBoxes.length === 0) return;
    persistHideTapeBoxes(hideTapeBoxes.map((b) => ({ ...b, revealed: true })));
  };

  const handleSetHideTapeMode = (nextMode: HideTapeInteractionMode) => {
    setHideTapeMode(nextMode);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem('studyfey_hidetape_mode', nextMode);
    }
  };

  const handleToggleHideTapeMode = () => {
    handleSetHideTapeMode(hideTapeMode === 'peek' ? 'toggle' : 'peek');
  };

  // Dynamic paper background aligned with camera pan & zoom (Infinite mode uses independent per-note paper theme)
  const getPaperBackgroundStyle = (): React.CSSProperties => {
    if (canvasMode === 'paged') {
      return {};
    }
    const theme = getPaperThemeDefinition(effectivePageBackground);
    const baseStyle: React.CSSProperties = {
      backgroundColor: theme.fill,
    };
    if (paperType === 'grid') {
      const step = 24 * camera.zoom;
      return {
        ...baseStyle,
        backgroundImage: `linear-gradient(to right,${theme.line} 1px,transparent 1px),linear-gradient(to bottom,${theme.line} 1px,transparent 1px)`,
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      };
    }
    if (paperType === 'lined') {
      const step = 28 * camera.zoom;
      return {
        ...baseStyle,
        backgroundImage: `linear-gradient(to bottom,${theme.line} 1px,transparent 1px)`,
        backgroundSize: `100% ${step}px`,
        backgroundPosition: `0px ${camera.y}px`,
      };
    }
    if (paperType === 'dotted') {
      const step = 24 * camera.zoom;
      return {
        ...baseStyle,
        backgroundImage: `radial-gradient(${theme.dot} 1.25px, transparent 1.25px)`,
        backgroundSize: `${step}px ${step}px`,
        backgroundPosition: `${camera.x}px ${camera.y}px`,
      };
    }
    return baseStyle;
  };

  const isCameraMoved =
    canvasMode === 'paged'
      ? Math.abs(camera.zoom - getDefaultCameraForMode().zoom) > 0.03
      : camera.x !== 0 || camera.y !== 0 || Math.abs(camera.zoom - 1) > 0.01;

  return (
    <div className="flex flex-col h-full w-full select-none" ref={containerRef}>
      {/* Stylus Toolbar: single-row horizontally scrollable strip on phones & portrait tablets (< xl), full wrap on wide desktops */}
      <div
        data-tour="stylus-toolbar"
        className="flex flex-nowrap xl:flex-wrap items-center justify-start xl:justify-between gap-1.5 sm:gap-2 p-1.5 sm:p-2 bg-oled-card border-b border-oled-border z-20 overflow-x-auto xl:overflow-visible whitespace-nowrap no-scrollbar"
      >
        {/* 4 Distinct Writing Tools + Eraser + Tape + Stylus Only Mode */}
        <div className="flex flex-nowrap xl:flex-wrap items-center gap-1.5 shrink-0">
          <div className="flex items-center gap-1 bg-oled-bg p-1 rounded-xl border border-oled-border shrink-0">
            <button
              onClick={() => selectTool('ballpoint')}
              className={`flex items-center justify-center gap-1 px-2 py-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-lg text-xs font-medium transition ${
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
              className={`flex items-center justify-center gap-1 px-2 py-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-lg text-xs font-medium transition ${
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
              className={`flex items-center justify-center gap-1 px-2 py-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-lg text-xs font-medium transition ${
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
              className={`flex items-center justify-center gap-1 px-2 py-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-lg text-xs font-medium transition ${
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
            {/* Dual-Mode Eraser Button + Compact Popover (tap again when active to configure) */}
            <div className="relative">
              <button
                type="button"
                data-eraser-toggle="true"
                onClick={handleEraserButtonClick}
                aria-expanded={activeTool === 'eraser' && isEraserPopoverOpen}
                className={`flex items-center justify-center gap-1 px-2 py-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 rounded-lg text-xs font-medium transition ${
                  activeTool === 'eraser'
                    ? eraserMode === 'stroke'
                      ? 'bg-rose-500 text-white shadow'
                      : 'bg-cyan-500 text-zinc-950 font-semibold shadow'
                    : 'text-oled-muted hover:text-white'
                }`}
                title={
                  activeTool === 'eraser'
                    ? 'Tap again to switch Stroke / Precision Eraser & adjust radius'
                    : eraserMode === 'stroke'
                    ? 'Stroke Eraser (Deletes whole touched stroke — tap again when active for options)'
                    : 'Precision Eraser (Clips stroke segments at exact radius — tap again when active for options)'
                }
                aria-label="Eraser"
              >
                <Eraser className="w-4 h-4" />
                {activeTool === 'eraser' && (
                  <>
                    <span className="text-[10px] font-bold uppercase hidden sm:inline">
                      {eraserMode === 'stroke' ? 'Stroke' : 'Precision'}
                    </span>
                    <ChevronDown className="w-3 h-3 opacity-80" />
                  </>
                )}
              </button>

              <EraserPopover
                isOpen={activeTool === 'eraser' && isEraserPopoverOpen}
                mode={eraserMode}
                eraserSize={eraserSize}
                onSelectMode={handleSelectEraserMode}
                onChangeSize={handleChangeEraserSize}
                onClose={() => setIsEraserPopoverOpen(false)}
              />
            </div>

            {/* Lasso Selection Tool */}
            <button
              data-tour="tool-lasso"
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

            {/* Clip Region to Flashcard Selection Box Tool */}
            {onCreateFlashcard && (
              <button
                type="button"
                onClick={() => selectTool('clipcard')}
                className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                  activeTool === 'clipcard'
                    ? 'bg-accent-500 text-white font-semibold shadow'
                    : 'text-oled-muted hover:text-white'
                }`}
                title="Clip Region to Card (Drag box to capture handwritten diagram/equation as a Flashcard)"
                aria-label="Clip Region to Card"
              >
                <Crop className="w-4 h-4" />
                <span className="hidden xl:inline">Clip Card</span>
              </button>
            )}

            {/* Customizable Ephemeral Laser Pointer Tool */}
            <button
              type="button"
              onClick={() => selectTool('laser')}
              className={`flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium transition ${
                activeTool === 'laser'
                  ? 'bg-rose-500 text-white font-semibold shadow'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Laser Pointer (Ephemeral dot or fading trail — never saved to note)"
              aria-label="Laser Pointer"
            >
              <Crosshair className="w-4 h-4" />
              <span className="hidden xl:inline">Laser</span>
            </button>

            {/* Starnote-Style Masking Tape Tool + Settings Popover */}
            <div className="relative">
              <button
                type="button"
                onClick={handleTapeButtonClick}
                aria-expanded={activeTool === 'hidetape' && isTapePopoverOpen}
                className={`flex items-center gap-1 px-2 py-1.5 min-w-[44px] min-h-[44px] sm:min-w-0 sm:min-h-0 justify-center rounded-lg text-xs font-medium transition ${
                  activeTool === 'hidetape'
                    ? 'bg-amber-500 text-zinc-950 font-semibold shadow'
                    : 'text-oled-muted hover:text-white'
                }`}
                title="Masking Tape Tool (Swipe to cover answers like Starnote — tap again for patterns, colors & width)"
                aria-label="Masking Tape Tool"
              >
                <EyeOff className="w-4 h-4" />
                <span className="hidden lg:inline">Tape</span>
                {activeTool === 'hidetape' && (
                  <ChevronDown className="w-3 h-3 opacity-80" />
                )}
              </button>

              {activeTool === 'hidetape' && isTapePopoverOpen && (
                <TapeToolPopover
                  config={tapeConfig}
                  interactionMode={hideTapeMode}
                  tapeCount={hideTapeBoxes.length}
                  onChangeConfig={handleUpdateTapeConfig}
                  onChangeInteractionMode={handleSetHideTapeMode}
                  onHideAll={handleHideAllTapes}
                  onRevealAll={handleRevealAllTapes}
                  onClose={() => setIsTapePopoverOpen(false)}
                />
              )}
            </div>
          </div>

          {/* Ephemeral Laser Pointer Tail & Fade Timer Controls */}
          {activeTool === 'laser' && (
            <LaserToolbarControls
              settings={laserSettings}
              onUpdateSettings={handleUpdateLaserSettings}
            />
          )}

          {/* Strict Stylus-Only Mode Quick Toggle (Palm Rejection + Auto-Enabled on S-Pen Detection) */}
          <button
            type="button"
            onClick={handleToggleStylusOnly}
            aria-pressed={stylusOnlyMode}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition ${
              stylusOnlyMode
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300 shadow-sm'
                : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
            }`}
            title={
              stylusOnlyMode
                ? 'Stylus Only / Palm Rejection ON: Stylus draws & erases; 1-finger scrolls; 2-finger pinch zooms; palm rejected (auto-enabled on stylus detection)'
                : 'Stylus Only / Palm Rejection OFF: Stylus, mouse, and single-finger draw (auto-enables when stylus is detected)'
            }
          >
            <ShieldCheck className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Stylus Only</span>
            {stylusOnlyMode && (
              <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" aria-hidden="true" />
            )}
          </button>
        </div>

        {/* Hide Tape Controls (Mode Toggle & Hide All / Reveal All) */}
        <div className="flex items-center gap-1 bg-oled-bg p-1 rounded-xl border border-oled-border shrink-0">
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
        <div className="shrink-0">
          <ColorWheelPicker
            group={activeColorGroup}
            activeColor={currentColor}
            swatches={currentSwatches}
            onSelectColor={handleSelectColor}
            onSaveSwatch={handleSaveSwatch}
          />
        </div>

        {/* Stroke Thickness Slider */}
        <div className="hidden sm:flex items-center gap-2 bg-oled-bg px-3 py-1.5 rounded-xl border border-oled-border text-xs text-oled-muted shrink-0">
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
        <div className="flex items-center gap-1 bg-oled-bg p-1 rounded-xl border border-oled-border shrink-0">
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

        {/* Per-Note Paper Theme Selector (Dark #14161A / Light #FFFFFF / Sepia #F4ECD8 + Auto-Invert Ink) */}
        <div className="shrink-0">
          <PaperThemeSelector
            pageBackground={effectivePageBackground}
            onChangePageBackground={handlePaperBackgroundChange}
            autoInvertInk={autoInvertInk}
            onToggleAutoInvertInk={handleToggleAutoInvertInk}
          />
        </div>

        {/* Canvas Mode Switcher (Pages vs Infinite) + New Note Button */}
        {(onChangeCanvasMode || onRequestNewNote) && (
          <div className="flex items-center gap-1 shrink-0">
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

        {/* Zoom Controls (Center-Lock aware) + Undo / Redo / Clear / Export */}
        <div className="flex items-center gap-1 shrink-0">
          <div className="flex items-center gap-0.5 bg-oled-bg p-0.5 rounded-xl border border-oled-border">
            <button
              type="button"
              onClick={() => handleZoomBy(0.85)}
              className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
              title={
                centerLockZoom
                  ? 'Zoom Out (Center-Locked)'
                  : 'Zoom Out'
              }
              aria-label="Zoom Out"
            >
              <ZoomOut className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => updateCamera(getDefaultCameraForMode())}
              className={`px-1.5 py-0.5 rounded-lg text-[10px] font-mono flex items-center gap-0.5 transition ${
                isCameraMoved
                  ? 'text-brand-300 hover:text-white'
                  : 'text-oled-muted hover:text-white'
              }`}
              title={
                centerLockZoom
                  ? 'Reset View & Zoom (Center-Lock ON)'
                  : 'Reset View & Zoom'
              }
            >
              {isCameraMoved && <RotateCcw className="w-2.5 h-2.5" />}
              <span>{Math.round(camera.zoom * 100)}%</span>
            </button>
            <button
              type="button"
              onClick={() => handleZoomBy(1.18)}
              className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
              title={
                centerLockZoom
                  ? 'Zoom In (Center-Locked)'
                  : 'Zoom In'
              }
              aria-label="Zoom In"
            >
              <ZoomIn className="w-3.5 h-3.5" />
            </button>
          </div>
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

          <div className="h-4 w-[1px] bg-oled-border mx-0.5" />

          {/* Insert Reference Image underneath ink strokes + Arrange toggle */}
          <button
            type="button"
            data-testid="canvas_insert_image_button"
            onClick={() => void handleTriggerCanvasImagePicker()}
            className="flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25 text-xs font-semibold transition"
            title="Insert reference image onto canvas underneath S-Pen ink strokes"
          >
            <ImagePlus className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Image</span>
          </button>
          <input
            ref={canvasImageInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={(e) => {
              const f = e.target.files?.[0];
              e.target.value = '';
              if (f) void handleInsertCanvasImageFile(f);
            }}
          />

          {canvasImages.length > 0 && (
            <button
              type="button"
              onClick={() => setIsArrangingImages((prev) => !prev)}
              className={`flex items-center gap-1 px-2 py-1.5 min-h-[34px] rounded-xl border text-xs font-semibold transition ${
                isArrangingImages
                  ? 'bg-emerald-500 border-emerald-400 text-zinc-950 shadow'
                  : 'bg-oled-bg border-oled-border text-emerald-300 hover:bg-oled-hover'
              }`}
              title="Move or resize reference images on canvas"
            >
              <Move className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">
                {isArrangingImages ? 'Done' : 'Arrange'}
              </span>
            </button>
          )}

          {/* Attach Playable Audio Pin onto Canvas */}
          <button
            type="button"
            data-testid="canvas_voice_pin_button"
            onClick={() => setIsVoicePinPopoverOpen((prev) => !prev)}
            className={`flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] rounded-xl border text-xs font-semibold transition ${
              isVoicePinPopoverOpen
                ? 'bg-rose-500 border-rose-400 text-white shadow'
                : 'bg-rose-500/15 border-rose-500/35 text-rose-300 hover:bg-rose-500/25'
            }`}
            title="Record or attach a playable audio pin onto this canvas page"
          >
            <Mic className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Audio</span>
          </button>

          {/* Compact Orientation Lock Toggle (Auto / Landscape / Portrait) */}
          <OrientationToggleButton />
        </div>
      </div>

      {/* Interactive Drawing Canvas Container (touch-action: none; two-layer stacked canvases aligned via position: absolute; inset: 0) */}
      <div
        ref={canvasAreaRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerCancel}
        onPointerLeave={handlePointerLeave}
        className={`relative flex-1 w-full h-full overflow-hidden touch-none select-none ${
          canvasMode === 'paged' ? 'bg-zinc-950/90' : ''
        } ${
          activeTool === 'lasso'
            ? 'cursor-move'
            : activeTool === 'eraser'
            ? 'cursor-none'
            : 'cursor-crosshair'
        }`}
        style={{
          ...getPaperBackgroundStyle(),
          touchAction: 'none',
          userSelect: 'none',
          WebkitUserSelect: 'none',
        }}
        onWheel={handleWheel}
      >
        {/* Bottom Committed Canvas: paged sheets + finished strokes (ONLY updated on commit/undo/redo/erase/zoom/page/resize) */}
        <canvas
          ref={committedCanvasRef}
          className="absolute inset-0 w-full h-full pointer-events-none touch-none select-none"
          style={{
            position: 'absolute',
            inset: 0,
            touchAction: 'none',
            pointerEvents: 'none',
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
        />

        {/* Top Active Stroke Canvas: low-latency desynchronized transparent overlay dedicated exclusively to the active stroke */}
        <canvas
          ref={activeCanvasRef}
          className="absolute inset-0 w-full h-full pointer-events-auto touch-none select-none"
          style={{
            position: 'absolute',
            inset: 0,
            touchAction: 'none',
            pointerEvents: 'auto',
            userSelect: 'none',
            WebkitUserSelect: 'none',
          }}
        />

        {/* Ephemeral Laser Pointer Canvas Overlay (strictly in-memory, requestAnimationFrame) */}
        <LaserPointerOverlay
          ref={laserOverlayRef}
          settings={laserSettings}
          cameraRef={cameraRef}
        />

        {/* Floating Two-Sided Flashcard Canvas Capture Pill */}
        {pendingLassoCaptureSide && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute top-3 left-1/2 -translate-x-1/2 z-40 max-w-[94%] flex flex-wrap items-center justify-center gap-2 px-3.5 py-2 rounded-2xl bg-oled-panel/95 backdrop-blur-md border-2 border-cyan-400/75 shadow-[0_12px_40px_rgba(6,182,212,0.28)] text-xs animate-in fade-in slide-in-from-top-2"
          >
            <div className="flex items-center gap-2">
              <span className="w-7 h-7 rounded-xl bg-cyan-500/20 border border-cyan-400/40 flex items-center justify-center text-cyan-300 shrink-0">
                <Lasso className="w-4 h-4 animate-pulse" />
              </span>
              <div className="leading-tight">
                <p className="font-bold text-white text-xs">
                  Draw a lasso around the{' '}
                  <span
                    className={
                      pendingLassoCaptureSide === 'back'
                        ? 'text-emerald-300 underline decoration-emerald-400/70'
                        : 'text-cyan-300 underline decoration-cyan-400/70'
                    }
                  >
                    {pendingLassoCaptureSide === 'back' ? 'Back' : 'Front'}
                  </span>{' '}
                  for your flashcard
                </p>
                <p className="text-[10px] text-oled-muted">
                  Pan, zoom, or switch pages freely — selection captures automatically
                </p>
              </div>
            </div>

            <div className="flex items-center gap-1.5">
              {selectedStrokeIds.size > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    const selBounds = getStrokesSelectionBounds(strokes, selectedStrokeIds);
                    if (!selBounds) return;
                    const subset = strokes.filter((s) => selectedStrokeIds.has(s.id));
                    captureWorldRegionToFlashcard(
                      {
                        x: selBounds.minX,
                        y: selBounds.minY,
                        width: Math.max(24, selBounds.maxX - selBounds.minX),
                        height: Math.max(24, selBounds.maxY - selBounds.minY),
                      },
                      subset
                    );
                  }}
                  className="px-3 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-zinc-950 text-xs font-extrabold transition min-h-[36px]"
                >
                  Confirm Selection
                </button>
              )}
              {onCancelLassoCapture && (
                <button
                  type="button"
                  onClick={onCancelLassoCapture}
                  className="px-3 py-1.5 rounded-xl bg-oled-card border border-oled-border hover:bg-oled-hover text-zinc-200 hover:text-white text-xs font-semibold transition min-h-[36px]"
                >
                  Cancel
                </button>
              )}
            </div>
          </div>
        )}

        {/* Voice-Note Pin Capture Popover */}
        {isVoicePinPopoverOpen && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className="absolute top-3 right-3 z-40 w-72 p-3 rounded-2xl bg-oled-panel/95 border border-rose-500/50 shadow-2xl space-y-2"
          >
            <div className="flex items-center justify-between">
              <span className="text-xs font-bold text-white flex items-center gap-1.5">
                <Mic className="w-3.5 h-3.5 text-rose-400" />
                Drop Voice-Note Pin
              </span>
              <button
                type="button"
                onClick={() => setIsVoicePinPopoverOpen(false)}
                className="p-1 rounded-lg text-oled-muted hover:text-white"
                aria-label="Close voice pin popover"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
            <p className="text-[11px] text-oled-muted">
              Record or attach audio to pin it on Page {currentPageIndex}. Drag the pin anywhere after placing.
            </p>
            <AudioCaptureControl
              defaultLabel={`Page ${currentPageIndex} Voice`}
              onCaptured={(rec) => {
                const center = getViewportCenterCanonicalWorld();
                const newPin: CanvasVoicePin = {
                  id: `vpin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
                  mediaId: rec.id,
                  x: center.x,
                  y: center.y,
                  label: rec.name || `Page ${currentPageIndex} Voice`,
                  durationMs: rec.durationMs,
                  createdAt: Date.now(),
                };
                persistCanvasVoicePins([...canvasVoicePins, newPin]);
                setIsVoicePinPopoverOpen(false);
                showCanvasToast('Voice pin placed — tap to play or drag to move', 2200);
              }}
            />
          </div>
        )}

        {/* Reference Image Transform Handles & Movable Voice-Note Pins Overlay */}
        <CanvasMediaOverlay
          images={canvasImages}
          voicePins={canvasVoicePins}
          camera={camera}
          canvasMode={canvasMode}
          pageSize={pageSize}
          safePageCount={safePageCount}
          notesNavMode={notesNavMode}
          floatingPageIndex={floatingPageIndex}
          isArrangingImages={isArrangingImages}
          onFinishArrangingImages={() => setIsArrangingImages(false)}
          onUpdateImage={handleUpdateCanvasImage}
          onDeleteImage={handleDeleteCanvasImage}
          onUpdateVoicePin={handleUpdateCanvasVoicePin}
          onDeleteVoicePin={handleDeleteCanvasVoicePin}
        />

        {/* Starnote-Style Masking Tape & Occlusion Overlay */}
        <HideTapeOverlay
          boxes={hideTapeBoxes}
          draftBox={draftTapeBox}
          camera={camera}
          interactionMode={hideTapeMode}
          activeColor={tapeConfig.color}
          isHideTapeToolActive={activeTool === 'hidetape'}
          onToggleBox={handleToggleBox}
          onUpdateLabel={handleUpdateTapeLabel}
          onDeleteBox={handleDeleteTapeBox}
        />

        {/* Floating Lasso Selection Action Bar */}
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
              className="absolute -translate-x-1/2 z-30 flex items-center gap-1.5 px-2.5 py-1.5 rounded-2xl bg-oled-panel border border-cyan-500/50 shadow-sm text-xs max-w-[95%] overflow-x-auto no-scrollbar"
            >
              <span className="text-[10px] font-mono font-bold text-cyan-300 pr-1 whitespace-nowrap">
                {selectedStrokeIds.size} sel · Drag box
              </span>
              <div className="h-3.5 w-[1px] bg-oled-border shrink-0" />
              <div className="flex items-center gap-1 shrink-0">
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
              <div className="h-3.5 w-[1px] bg-oled-border shrink-0" />
              {(onCreateFlashcard || pendingLassoCaptureSide) && (
                <button
                  type="button"
                  onClick={() => {
                    const subset = strokes.filter((s) => selectedStrokeIds.has(s.id));
                    captureWorldRegionToFlashcard(
                      {
                        x: selBounds.minX,
                        y: selBounds.minY,
                        width: Math.max(24, selBounds.maxX - selBounds.minX),
                        height: Math.max(24, selBounds.maxY - selBounds.minY),
                      },
                      subset
                    );
                  }}
                  className="flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-[11px] font-bold transition shadow-sm whitespace-nowrap shrink-0"
                  title="Make Flashcard from Lasso selection"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>
                    {pendingLassoCaptureSide
                      ? `Confirm ${pendingLassoCaptureSide === 'back' ? 'Back' : 'Front'}`
                      : 'Make Flashcard'}
                  </span>
                </button>
              )}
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

        {/* Clip-Region-to-Card Drag Selection Box Overlay */}
        {clipCardBox && (
          <div
            style={{
              left: `${clipCardBox.x * camera.zoom + camera.x}px`,
              top: `${clipCardBox.y * camera.zoom + camera.y}px`,
              width: `${Math.max(4, clipCardBox.width * camera.zoom)}px`,
              height: `${Math.max(4, clipCardBox.height * camera.zoom)}px`,
            }}
            className="absolute z-30 border-2 border-dashed border-accent-400 bg-accent-500/15 rounded-xl pointer-events-none"
          >
            {clipCardFinished && onCreateFlashcard && (
              <div
                onPointerDown={(e) => e.stopPropagation()}
                className="absolute -bottom-11 left-1/2 -translate-x-1/2 flex items-center gap-1.5 px-2 py-1 rounded-xl bg-black/95 border border-accent-400/60 shadow-sm pointer-events-auto whitespace-nowrap"
              >
                <button
                  type="button"
                  onClick={() => {
                    captureWorldRegionToFlashcard(clipCardBox);
                    setClipCardBox(null);
                    setClipCardFinished(false);
                  }}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold transition"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span>Make Flashcard</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setClipCardBox(null);
                    setClipCardFinished(false);
                  }}
                  className="p-1 rounded-lg text-zinc-400 hover:text-white"
                  title="Cancel"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>
        )}

        {/* Jump-Back Animated Highlight Outline */}
        {activeJumpHighlight && (
          <div
            style={{
              left: `${activeJumpHighlight.x * camera.zoom + camera.x}px`,
              top: `${activeJumpHighlight.y * camera.zoom + camera.y}px`,
              width: `${Math.max(28, activeJumpHighlight.width * camera.zoom)}px`,
              height: `${Math.max(28, activeJumpHighlight.height * camera.zoom)}px`,
            }}
            className="absolute z-30 border-2 border-amber-400 bg-amber-400/20 rounded-xl pointer-events-none animate-pulse shadow-[0_0_28px_rgba(251,191,36,0.65)]"
          />
        )}

        {/* Adaptive High-Contrast Top Bar for Floating Bar & Side Scroll Modes (no backdrop-blur over canvas) */}
        {canvasMode === 'paged' && notesNavMode === 'floating' && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`absolute top-3 left-1/2 -translate-x-1/2 z-30 w-max max-w-[calc(100%-1.5rem)] flex items-center gap-2 px-3 py-1.5 rounded-full border shadow-sm text-xs whitespace-nowrap ${
              normalizePaperTheme(effectivePageBackground) === 'dark'
                ? 'floating-nav-bar-light'
                : 'floating-nav-bar-dark'
            }`}
          >
            <button
              type="button"
              onClick={() => jumpToPage(currentPageIndex - 1)}
              disabled={currentPageIndex <= 1}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold disabled:opacity-30 transition"
              title="Previous Page"
            >
              <ChevronLeft className="w-3.5 h-3.5" />
              <span>Back</span>
            </button>
            <span className="font-mono text-[11px] font-bold px-2">
              Page {currentPageIndex} / {safePageCount}
            </span>
            <button
              type="button"
              onClick={() => jumpToPage(currentPageIndex + 1)}
              disabled={currentPageIndex >= safePageCount}
              className="flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold disabled:opacity-30 transition"
              title="Next Page"
            >
              <span>Forward</span>
              <ChevronRight className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {canvasMode === 'paged' && notesNavMode === 'horizontal' && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`absolute top-3 left-1/2 -translate-x-1/2 z-30 w-max max-w-[calc(100%-1.5rem)] flex items-center gap-2 px-3 py-1 rounded-full border shadow-sm text-[11px] font-semibold whitespace-nowrap pointer-events-none ${
              normalizePaperTheme(effectivePageBackground) === 'dark'
                ? 'floating-nav-bar-light'
                : 'floating-nav-bar-dark'
            }`}
          >
            <span>
              Page {currentPageIndex} / {safePageCount} · Side Scroll ↔
            </span>
          </div>
        )}

        {/* Auto-Add Page / Scribble Feedback Toast Indicator */}
        {autoPageToast && (
          <div className="absolute bottom-16 left-1/2 -translate-x-1/2 z-30 w-max max-w-[calc(100%-1.5rem)] px-3 py-1 rounded-full bg-brand-500 text-white text-[11px] font-semibold shadow-sm whitespace-nowrap">
            {autoPageToast}
          </div>
        )}

        {/* Floating Page Navigator & Sheet Controls (Centered relative to canvas container via left-1/2 -translate-x-1/2 w-max) */}
        {canvasMode === 'paged' && (
          <div
            onPointerDown={(e) => e.stopPropagation()}
            className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-30 w-max max-w-[calc(100%-1.5rem)] flex flex-nowrap items-center justify-center gap-1.5 sm:gap-2 px-2.5 sm:px-3 py-1.5 rounded-2xl border shadow-sm text-xs overflow-x-auto whitespace-nowrap no-scrollbar ${
              normalizePaperTheme(effectivePageBackground) === 'dark'
                ? 'floating-nav-bar-light'
                : 'floating-nav-bar-dark'
            }`}
          >
            <div className="flex items-center gap-1 shrink-0">
              <button
                type="button"
                onClick={() => jumpToPage(currentPageIndex - 1)}
                disabled={currentPageIndex <= 1}
                className="p-1 rounded-lg disabled:opacity-30 transition"
                title="Previous Page"
              >
                {notesNavMode === 'vertical' ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronLeft className="w-4 h-4" />
                )}
              </button>
              <span className="font-mono text-[11px] font-semibold px-1.5">
                Page {currentPageIndex} / {safePageCount}
              </span>
              <button
                type="button"
                onClick={() => jumpToPage(currentPageIndex + 1)}
                disabled={currentPageIndex >= safePageCount}
                className="p-1 rounded-lg disabled:opacity-30 transition"
                title="Next Page"
              >
                {notesNavMode === 'vertical' ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </button>
            </div>

            <div className="h-4 w-[1px] border-l nav-bar-divider" />
            <div
              className="flex items-center gap-0.5 nav-bar-subtrack p-0.5 rounded-lg border"
              title="Notes Page Navigation Mode"
            >
              {(
                [
                  { id: 'vertical', label: 'Scroll' },
                  { id: 'horizontal', label: 'Side' },
                  { id: 'floating', label: 'Bar' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleChangeNotesNavMode(m.id)}
                  className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition ${
                    notesNavMode === m.id
                      ? 'nav-bar-accent-btn bg-brand-500 text-white'
                      : 'opacity-75 hover:opacity-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {onChangePageCount && (
              <>
                <div className="h-4 w-[1px] border-l nav-bar-divider" />
                <button
                  type="button"
                  onClick={handleAddPage}
                  className="nav-bar-accent-btn flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 text-white font-semibold text-[11px] transition"
                  title="Append a new blank page"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Page</span>
                </button>
                {safePageCount > 1 && (
                  <button
                    type="button"
                    onClick={handleRemoveLastPage}
                    className="p-1 rounded-lg transition"
                    title="Remove last page"
                  >
                    <Minus className="w-3.5 h-3.5" />
                  </button>
                )}
              </>
            )}

            {onChangePageSize && (
              <>
                <div className="h-4 w-[1px] border-l nav-bar-divider hidden sm:block" />
                <div className="hidden sm:flex items-center gap-0.5 nav-bar-subtrack p-0.5 rounded-lg border">
                  {(Object.keys(PAGE_DIMENSIONS) as NotePageSize[]).map((sz) => (
                    <button
                      key={sz}
                      type="button"
                      onClick={() => onChangePageSize(sz)}
                      className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition ${
                        pageSize === sz
                          ? 'nav-bar-accent-btn bg-brand-500 text-white'
                          : 'opacity-75 hover:opacity-100'
                      }`}
                    >
                      {PAGE_DIMENSIONS[sz].shortLabel}
                    </button>
                  ))}
                </div>
              </>
            )}

            <div className="h-4 w-[1px] border-l nav-bar-divider hidden md:block" />
            <div className="hidden md:flex items-center gap-1.5" title="Paper Theme">
              {PAPER_THEME_LIST.map((theme) => {
                const isActive = normalizePaperTheme(effectivePageBackground) === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => handlePaperBackgroundChange(theme.storedValue)}
                    title={`${theme.label} (${theme.fill})`}
                    style={{ backgroundColor: theme.fill }}
                    className={`w-4 h-4 rounded-full border transition ${
                      isActive
                        ? 'ring-2 ring-brand-400 border-brand-400 scale-110'
                        : 'border-zinc-500 opacity-75 hover:opacity-100'
                    }`}
                  />
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
