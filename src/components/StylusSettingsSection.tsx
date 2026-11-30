import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Eraser,
  PenLine,
  PenTool,
  Pencil,
  RotateCcw,
  Sparkles,
  Zap,
} from 'lucide-react';
import type { StrokePoint, StrokeTool } from '../types';
import {
  DEFAULT_STYLUS_SETTINGS,
  loadStylusSettings,
  resetStylusSettings,
  saveStylusSettings,
  STYLUS_SETTINGS_EVENT,
  type StylusHandwritingSettings,
} from '../utils/stylusSettings';
import {
  beautifyCompletedStroke,
  initLowLatencyContext,
  resolveEffectivePressure,
  stabilizeIncomingPoint,
} from '../utils/stylusProcessing';
import {
  renderIncrementalStrokeSegments,
  renderPredictedStrokeTip,
  renderSingleStroke,
} from '../utils/inkRenderer';
import { detectScribbleToErase } from '../utils/scribbleToErase';

interface PreviewStroke {
  id: string;
  noteId: string;
  createdAt: number;
  points: StrokePoint[];
  tool: 'ballpoint' | 'fountain' | 'pencil';
  color: string;
  size: number;
}

export const StylusSettingsSection: React.FC = () => {
  const [settings, setSettings] = useState<StylusHandwritingSettings>(() =>
    loadStylusSettings()
  );
  const settingsRef = useRef<StylusHandwritingSettings>(settings);
  const [previewTool, setPreviewTool] = useState<'ballpoint' | 'fountain' | 'pencil'>(
    'ballpoint'
  );
  const previewToolRef = useRef<'ballpoint' | 'fountain' | 'pencil'>('ballpoint');
  const [isDesynchronized, setIsDesynchronized] = useState<boolean>(false);
  const [strokeCount, setStrokeCount] = useState<number>(0);
  const [lastPointerInfo, setLastPointerInfo] = useState<string>('Ready for S Pen, touch, or mouse');

  const padContainerRef = useRef<HTMLDivElement | null>(null);
  const baseCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const activeCtxRef = useRef<CanvasRenderingContext2D | null>(null);
  const activeCommittedRef = useRef<HTMLCanvasElement | null>(null);

  const strokesRef = useRef<PreviewStroke[]>([]);
  const activePointsRef = useRef<StrokePoint[]>([]);
  const isDrawingRef = useRef<boolean>(false);
  const activePointerIdRef = useRef<number | null>(null);
  const lastRenderedIdxRef = useRef<number>(0);
  const predictedDirtyRectRef = useRef<{
    x: number;
    y: number;
    w: number;
    h: number;
  } | null>(null);

  useEffect(() => {
    settingsRef.current = settings;
  }, [settings]);

  useEffect(() => {
    previewToolRef.current = previewTool;
  }, [previewTool]);

  useEffect(() => {
    const sync = () => {
      const next = loadStylusSettings();
      settingsRef.current = next;
      setSettings(next);
    };
    window.addEventListener(STYLUS_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(STYLUS_SETTINGS_EVENT, sync);
  }, []);

  const updateSettings = (patch: Partial<StylusHandwritingSettings>) => {
    const next = saveStylusSettings(patch);
    settingsRef.current = next;
    setSettings(next);
  };

  const handleResetDefaults = () => {
    const next = resetStylusSettings();
    settingsRef.current = next;
    setSettings(next);
  };

  const clearActivePadLayer = useCallback(() => {
    const activeCanvas = activeCanvasRef.current;
    const activeCtx = activeCtxRef.current;
    if (activeCanvas && activeCtx) {
      activeCtx.setTransform(1, 0, 0, 1, 0, 0);
      activeCtx.clearRect(0, 0, activeCanvas.width, activeCanvas.height);
    }
    const committed = activeCommittedRef.current;
    if (committed) {
      const cCtx = committed.getContext('2d');
      if (cCtx) {
        cCtx.setTransform(1, 0, 0, 1, 0, 0);
        cCtx.clearRect(0, 0, committed.width, committed.height);
      }
    }
    lastRenderedIdxRef.current = 0;
    predictedDirtyRectRef.current = null;
  }, []);

  const redrawBasePad = useCallback(() => {
    const baseCanvas = baseCanvasRef.current;
    if (!baseCanvas || baseCanvas.width <= 0 || baseCanvas.height <= 0) return;
    const ctx = baseCanvas.getContext('2d');
    if (!ctx) return;

    const dpr = window.devicePixelRatio || 1;
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.clearRect(0, 0, baseCanvas.width, baseCanvas.height);

    // Subtle ruled guide lines inside test pad
    ctx.save();
    ctx.scale(dpr, dpr);
    const w = baseCanvas.width / dpr;
    const h = baseCanvas.height / dpr;
    ctx.strokeStyle = 'rgba(148, 163, 184, 0.14)';
    ctx.lineWidth = 1;
    for (let y = 36; y < h; y += 36) {
      ctx.beginPath();
      ctx.moveTo(0, y);
      ctx.lineTo(w, y);
      ctx.stroke();
    }

    for (const stroke of strokesRef.current) {
      renderSingleStroke(ctx, stroke, {
        taperEnd: true,
        stylusSettings: settingsRef.current,
      });
    }
    ctx.restore();
  }, []);

  const resizePad = useCallback(() => {
    const container = padContainerRef.current;
    const baseCanvas = baseCanvasRef.current;
    const activeCanvas = activeCanvasRef.current;
    if (!container || !baseCanvas || !activeCanvas) return;

    const rect = container.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return;
    const dpr = window.devicePixelRatio || 1;
    const pixelW = Math.max(1, Math.round(rect.width * dpr));
    const pixelH = Math.max(1, Math.round(rect.height * dpr));

    baseCanvas.width = pixelW;
    baseCanvas.height = pixelH;
    activeCanvas.width = pixelW;
    activeCanvas.height = pixelH;

    if (!activeCommittedRef.current) {
      activeCommittedRef.current = document.createElement('canvas');
    }
    activeCommittedRef.current.width = pixelW;
    activeCommittedRef.current.height = pixelH;

    if (!activeCtxRef.current) {
      const { ctx, isDesynchronized: desync } = initLowLatencyContext(activeCanvas);
      activeCtxRef.current = ctx;
      setIsDesynchronized(desync);
    }

    clearActivePadLayer();
    redrawBasePad();
  }, [clearActivePadLayer, redrawBasePad]);

  useEffect(() => {
    resizePad();
    window.addEventListener('resize', resizePad);
    return () => window.removeEventListener('resize', resizePad);
  }, [resizePad]);

  useEffect(() => {
    redrawBasePad();
  }, [settings, redrawBasePad]);

  const handleClearPad = () => {
    strokesRef.current = [];
    setStrokeCount(0);
    clearActivePadLayer();
    redrawBasePad();
  };

  const getPadStrokeColor = () => {
    return previewToolRef.current === 'fountain'
      ? '#38bdf8'
      : previewToolRef.current === 'pencil'
      ? '#e2e8f0'
      : '#22d3ee';
  };

  const getPadStrokeSize = () => {
    return previewToolRef.current === 'fountain' ? 3.8 : 3;
  };

  const handlePadPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = activeCanvasRef.current || e.currentTarget;
    if (!canvas) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;

    e.preventDefault();
    try {
      canvas.setPointerCapture(e.pointerId);
    } catch {
      // Mobile browsers may throw on setPointerCapture
    }
    const rect = canvas.getBoundingClientRect();
    const x = e.clientX - rect.left;
    const y = e.clientY - rect.top;
    const ts = e.timeStamp || performance.now();

    isDrawingRef.current = true;
    activePointerIdRef.current = e.pointerId;
    clearActivePadLayer();

    const pressure = resolveEffectivePressure(
      e.pressure,
      e.pointerType,
      x,
      y,
      ts,
      undefined,
      settingsRef.current
    );

    activePointsRef.current = [
      {
        x,
        y,
        pressure,
        t: ts,
        tiltX: (e.nativeEvent as PointerEvent).tiltX,
        tiltY: (e.nativeEvent as PointerEvent).tiltY,
      },
    ];

    const inputLabel =
      e.pointerType === 'pen'
        ? `S Pen • Pressure ${Math.round((e.pressure || 0.5) * 100)}%`
        : `${e.pointerType === 'touch' ? 'Touch' : 'Mouse'} • Velocity pressure`;
    setLastPointerInfo(inputLabel);
  };

  const handlePadPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;
    const activeCanvas = activeCanvasRef.current || e.currentTarget;
    const activeCtx = activeCtxRef.current;
    const committedCanvas = activeCommittedRef.current;
    const committedCtx = committedCanvas?.getContext('2d') || null;
    if (!activeCanvas || !activeCtx || !committedCanvas || !committedCtx) return;

    const rect = activeCanvas.getBoundingClientRect();
    const dpr = window.devicePixelRatio || 1;
    const nativeEvt = e.nativeEvent as PointerEvent;
    const coalesced =
      typeof nativeEvt.getCoalescedEvents === 'function'
        ? nativeEvt.getCoalescedEvents()
        : [];
    const eventsToProcess = coalesced.length > 0 ? coalesced : [nativeEvt];
    const currentSettings = settingsRef.current;

    let added = false;
    for (const evt of eventsToProcess) {
      const x = evt.clientX - rect.left;
      const y = evt.clientY - rect.top;
      const ts = evt.timeStamp || performance.now();
      const prevPt = activePointsRef.current[activePointsRef.current.length - 1];
      const pressure = resolveEffectivePressure(
        evt.pressure,
        evt.pointerType,
        x,
        y,
        ts,
        prevPt,
        currentSettings
      );
      const stabilized = stabilizeIncomingPoint(
        prevPt,
        {
          x,
          y,
          pressure,
          t: ts,
          tiltX: evt.tiltX,
          tiltY: evt.tiltY,
        },
        currentSettings
      );
      if (!prevPt || Math.hypot(stabilized.x - prevPt.x, stabilized.y - prevPt.y) >= 0.4) {
        activePointsRef.current.push(stabilized);
        added = true;
      }
    }

    // Collect ephemeral 1-frame predicted events (never stored in activePointsRef)
    const predictedPts: StrokePoint[] = [];
    if (typeof nativeEvt.getPredictedEvents === 'function') {
      const lastReal = activePointsRef.current[activePointsRef.current.length - 1];
      for (const pEvt of nativeEvt.getPredictedEvents()) {
        predictedPts.push({
          x: pEvt.clientX - rect.left,
          y: pEvt.clientY - rect.top,
          pressure: lastReal?.pressure ?? 0.5,
          t: pEvt.timeStamp || performance.now(),
        });
      }
    }

    if (!added && predictedPts.length === 0) return;

    // 1. Cleanly restore previous predicted dirty rect
    const prevDirty = predictedDirtyRectRef.current;
    if (prevDirty) {
      activeCtx.setTransform(1, 0, 0, 1, 0, 0);
      activeCtx.clearRect(prevDirty.x, prevDirty.y, prevDirty.w, prevDirty.h);
      activeCtx.drawImage(
        committedCanvas,
        prevDirty.x,
        prevDirty.y,
        prevDirty.w,
        prevDirty.h,
        prevDirty.x,
        prevDirty.y,
        prevDirty.w,
        prevDirty.h
      );
      predictedDirtyRectRef.current = null;
    }

    const tool: StrokeTool = previewToolRef.current;
    const color = getPadStrokeColor();
    const size = getPadStrokeSize();

    // 2. Render only newly appended real segments incrementally
    const startIdx = Math.max(1, lastRenderedIdxRef.current);
    if (activePointsRef.current.length > startIdx) {
      for (const targetCtx of [committedCtx, activeCtx]) {
        targetCtx.save();
        targetCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
        renderIncrementalStrokeSegments(
          targetCtx,
          activePointsRef.current,
          startIdx,
          tool,
          color,
          size,
          currentSettings
        );
        targetCtx.restore();
      }
      lastRenderedIdxRef.current = activePointsRef.current.length;
    }

    // 3. Draw ephemeral 1-frame predicted tip on activeCtx only
    if (predictedPts.length > 0 && activePointsRef.current.length >= 1) {
      activeCtx.save();
      activeCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      renderPredictedStrokeTip(
        activeCtx,
        activePointsRef.current,
        predictedPts,
        tool,
        color,
        size,
        currentSettings
      );
      activeCtx.restore();

      const lastReal = activePointsRef.current[activePointsRef.current.length - 1];
      const prevReal =
        activePointsRef.current.length >= 2
          ? activePointsRef.current[activePointsRef.current.length - 2]
          : lastReal;
      let minX = Math.min(prevReal.x, lastReal.x);
      let maxX = Math.max(prevReal.x, lastReal.x);
      let minY = Math.min(prevReal.y, lastReal.y);
      let maxY = Math.max(prevReal.y, lastReal.y);
      for (const pp of predictedPts) {
        if (pp.x < minX) minX = pp.x;
        if (pp.x > maxX) maxX = pp.x;
        if (pp.y < minY) minY = pp.y;
        if (pp.y > maxY) maxY = pp.y;
      }
      const padPx = Math.ceil((size * 3.5 + 14) * dpr);
      const rx = Math.max(0, Math.floor(minX * dpr) - padPx);
      const ry = Math.max(0, Math.floor(minY * dpr) - padPx);
      const rx2 = Math.min(activeCanvas.width, Math.ceil(maxX * dpr) + padPx);
      const ry2 = Math.min(activeCanvas.height, Math.ceil(maxY * dpr) + padPx);
      if (rx2 > rx && ry2 > ry) {
        predictedDirtyRectRef.current = { x: rx, y: ry, w: rx2 - rx, h: ry2 - ry };
      }
    }
  };

  const finishPadStroke = (e: React.PointerEvent<HTMLCanvasElement>, commit: boolean) => {
    const canvas = activeCanvasRef.current || e.currentTarget;
    try {
      if (canvas && canvas.hasPointerCapture(e.pointerId)) {
        canvas.releasePointerCapture(e.pointerId);
      }
    } catch {
      // Ignore if pointer capture already released
    }
    if (!isDrawingRef.current || activePointerIdRef.current !== e.pointerId) return;

    isDrawingRef.current = false;
    activePointerIdRef.current = null;
    const pts = [...activePointsRef.current];
    activePointsRef.current = [];
    clearActivePadLayer();

    if (!commit || pts.length === 0) return;
    if (pts.length === 1) {
      pts.push({ ...pts[0], x: pts[0].x + 0.1, y: pts[0].y + 0.1 });
    }

    const tool = previewToolRef.current;

    // Optional Scribble-to-Erase live test right inside the Settings preview pad
    if (settingsRef.current.scribbleToErase && strokesRef.current.length > 0) {
      const scribble = detectScribbleToErase(pts, strokesRef.current);
      if (scribble.isScribble && scribble.hitStrokeIds.size > 0) {
        strokesRef.current = strokesRef.current.filter(
          (s) => !scribble.hitStrokeIds.has(s.id)
        );
        setStrokeCount(strokesRef.current.length);
        setLastPointerInfo(
          `Scribbled out ${scribble.hitStrokeIds.size} ${
            scribble.hitStrokeIds.size === 1 ? 'stroke' : 'strokes'
          }`
        );
        redrawBasePad();
        return;
      }
    }

    const beautified = beautifyCompletedStroke(pts, tool, settingsRef.current);
    strokesRef.current = [
      ...strokesRef.current,
      {
        id: `pad-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
        noteId: 'settings-pad',
        createdAt: Date.now(),
        points: beautified,
        tool,
        color: getPadStrokeColor(),
        size: getPadStrokeSize(),
      },
    ];
    setStrokeCount(strokesRef.current.length);
    redrawBasePad();
  };

  const isModifiedFromDefaults =
    settings.pressureEnabled !== DEFAULT_STYLUS_SETTINGS.pressureEnabled ||
    settings.pressureSensitivity !== DEFAULT_STYLUS_SETTINGS.pressureSensitivity ||
    settings.stabilization !== DEFAULT_STYLUS_SETTINGS.stabilization ||
    settings.beautificationEnabled !== DEFAULT_STYLUS_SETTINGS.beautificationEnabled ||
    settings.beautificationIntensity !== DEFAULT_STYLUS_SETTINGS.beautificationIntensity ||
    settings.scribbleToErase !== DEFAULT_STYLUS_SETTINGS.scribbleToErase;

  return (
    <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-5">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <Sparkles className="w-4 h-4 text-brand-400" />
            <span>Stylus &amp; Handwriting</span>
          </h2>
          <p className="text-xs text-oled-muted mt-0.5 leading-relaxed">
            Tune S Pen pressure dynamics, real-time stroke stabilization, and post-stroke handwriting beautification.
          </p>
        </div>

        <div className="flex items-center gap-2">
          <span
            className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full border text-[10px] font-semibold ${
              isDesynchronized
                ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-400'
                : 'bg-oled-card border-oled-border text-oled-muted'
            }`}
            title={
              isDesynchronized
                ? 'Low-latency desynchronized 2D hardware ink buffer is active on this device.'
                : 'Using standard 2D two-layer incremental ink buffer.'
            }
          >
            <Zap className="w-3 h-3" />
            <span>{isDesynchronized ? 'Low-Latency Ink Active' : 'Two-Layer Fast Ink'}</span>
          </span>

          {isModifiedFromDefaults && (
            <button
              type="button"
              onClick={handleResetDefaults}
              className="px-2.5 py-1 rounded-xl bg-oled-card border border-oled-border text-[11px] font-medium text-oled-muted hover:text-white hover:border-zinc-500 transition flex items-center gap-1"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset Defaults</span>
            </button>
          )}
        </div>
      </div>

      {/* Controls Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        {/* Left Column: Sliders & Toggles */}
        <div className="space-y-3.5">
          {/* 1. Pressure Sensitivity */}
          <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">
                  Enable Stylus Pressure Sensitivity
                </div>
                <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                  Uses S Pen hardware pressure with smooth velocity fallback for touch &amp; mouse.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.pressureEnabled}
                aria-label="Enable Stylus Pressure Sensitivity"
                onClick={() =>
                  updateSettings({ pressureEnabled: !settings.pressureEnabled })
                }
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                  settings.pressureEnabled ? 'bg-brand-500' : 'bg-zinc-600'
                }`}
              >
                <span
                  className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
                  style={{
                    transform: settings.pressureEnabled
                      ? 'translateX(22px)'
                      : 'translateX(4px)',
                  }}
                />
              </button>
            </div>

            <div className={settings.pressureEnabled ? 'space-y-1.5' : 'space-y-1.5 opacity-45'}>
              <div className="flex items-center justify-between text-[11px]">
                <label
                  htmlFor="stylus-pressure-slider"
                  className="font-medium text-oled-text"
                >
                  Pressure Sensitivity Curve / Strength
                </label>
                <span className="font-mono text-brand-400 font-semibold">
                  {settings.pressureSensitivity}%
                </span>
              </div>
              <input
                id="stylus-pressure-slider"
                type="range"
                min={0}
                max={100}
                step={5}
                disabled={!settings.pressureEnabled}
                value={settings.pressureSensitivity}
                onChange={(e) =>
                  updateSettings({ pressureSensitivity: Number(e.target.value) })
                }
                className="w-full accent-brand-500 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-oled-muted">
                <span>Uniform (0%)</span>
                <span>Balanced (50%)</span>
                <span>Expressive (100%)</span>
              </div>
            </div>
          </div>

          {/* 2. Stroke Stabilization (Real-Time Jitter Smoothing) */}
          <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-2">
            <div className="flex items-center justify-between text-xs">
              <label
                htmlFor="stylus-stabilization-slider"
                className="font-bold text-white"
              >
                Stroke Stabilization (Real-Time Smoothing)
              </label>
              <span className="font-mono text-brand-400 font-semibold">
                {settings.stabilization}%
              </span>
            </div>
            <p className="text-[11px] text-oled-muted leading-snug">
              Filters hand tremor during drawing using adaptive EMA &amp; pull-string stabilization.
            </p>
            <input
              id="stylus-stabilization-slider"
              type="range"
              min={0}
              max={100}
              step={5}
              value={settings.stabilization}
              onChange={(e) =>
                updateSettings({ stabilization: Number(e.target.value) })
              }
              className="w-full accent-brand-500 cursor-pointer"
            />
            <div className="flex justify-between text-[10px] text-oled-muted">
              <span>Raw Instant (0%)</span>
              <span>Crisp (25%)</span>
              <span>Silky Steady (100%)</span>
            </div>
          </div>

          {/* 3. Handwriting Beautification (Post-Stroke Curve & Taper Refinement) */}
          <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-3">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">
                  Handwriting Beautification
                </div>
                <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                  Applies Chaikin spline smoothing &amp; crisp entry/exit nib tapering on pen lift.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.beautificationEnabled}
                aria-label="Handwriting Beautification"
                onClick={() =>
                  updateSettings({
                    beautificationEnabled: !settings.beautificationEnabled,
                  })
                }
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                  settings.beautificationEnabled ? 'bg-brand-500' : 'bg-zinc-600'
                }`}
              >
                <span
                  className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
                  style={{
                    transform: settings.beautificationEnabled
                      ? 'translateX(22px)'
                      : 'translateX(4px)',
                  }}
                />
              </button>
            </div>

            <div
              className={
                settings.beautificationEnabled ? 'space-y-1.5' : 'space-y-1.5 opacity-45'
              }
            >
              <div className="flex items-center justify-between text-[11px]">
                <label
                  htmlFor="stylus-beautify-slider"
                  className="font-medium text-oled-text"
                >
                  Curve &amp; Taper Refinement Intensity
                </label>
                <span className="font-mono text-brand-400 font-semibold">
                  {settings.beautificationIntensity}%
                </span>
              </div>
              <input
                id="stylus-beautify-slider"
                type="range"
                min={0}
                max={100}
                step={5}
                disabled={!settings.beautificationEnabled}
                value={settings.beautificationIntensity}
                onChange={(e) =>
                  updateSettings({ beautificationIntensity: Number(e.target.value) })
                }
                className="w-full accent-brand-500 cursor-pointer"
              />
              <div className="flex justify-between text-[10px] text-oled-muted">
                <span>Subtle (0%)</span>
                <span>Natural (40%)</span>
                <span>Calligraphic (100%)</span>
              </div>
            </div>
          </div>

          {/* 4. Optional Scribble-to-Erase Gesture */}
          <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border">
            <div className="flex items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white flex items-center gap-1.5">
                  <Eraser className="w-3.5 h-3.5 text-brand-400" />
                  <span>Scribble to Erase</span>
                </div>
                <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                  Scratch back and forth over handwritten ink with your stylus to erase strokes instantly without switching tools.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={settings.scribbleToErase}
                aria-label="Scribble to Erase"
                onClick={() =>
                  updateSettings({ scribbleToErase: !settings.scribbleToErase })
                }
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                  settings.scribbleToErase ? 'bg-brand-500' : 'bg-zinc-600'
                }`}
              >
                <span
                  className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
                  style={{
                    transform: settings.scribbleToErase
                      ? 'translateX(22px)'
                      : 'translateX(4px)',
                  }}
                />
              </button>
            </div>
          </div>
        </div>

        {/* Right Column: Live Test-Stroke Preview Pad */}
        <div className="flex flex-col rounded-xl bg-oled-card border border-oled-border overflow-hidden">
          <div className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 border-b border-oled-border bg-oled-panel/60">
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] font-bold text-white">Live Test Pad</span>
              <span className="text-[10px] text-oled-muted hidden sm:inline">
                ({strokeCount} {strokeCount === 1 ? 'stroke' : 'strokes'})
              </span>
            </div>

            <div className="flex items-center gap-1">
              {(
                [
                  { id: 'ballpoint', label: 'Ballpoint', icon: PenLine },
                  { id: 'fountain', label: 'Fountain', icon: PenTool },
                  { id: 'pencil', label: 'Pencil', icon: Pencil },
                ] as const
              ).map(({ id, label, icon: Icon }) => (
                <button
                  key={id}
                  type="button"
                  onClick={() => setPreviewTool(id)}
                  className={`px-2 py-1 rounded-lg text-[10px] font-semibold flex items-center gap-1 transition ${
                    previewTool === id
                      ? 'bg-brand-500/20 text-brand-300 border border-brand-500/40'
                      : 'text-oled-muted hover:text-white border border-transparent'
                  }`}
                >
                  <Icon className="w-3 h-3" />
                  <span>{label}</span>
                </button>
              ))}

              <button
                type="button"
                onClick={handleClearPad}
                disabled={strokeCount === 0}
                className="ml-1 p-1.5 rounded-lg text-oled-muted hover:text-red-400 hover:bg-oled-hover disabled:opacity-30 transition"
                title="Clear Test Pad"
                aria-label="Clear Test Pad"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          <div
            ref={padContainerRef}
            className="relative flex-1 min-h-[240px] w-full bg-[#14161A] select-none overflow-hidden"
          >
            {strokeCount === 0 && (
              <div className="pointer-events-none absolute inset-0 flex flex-col items-center justify-center text-center px-6">
                <p className="text-xs font-medium text-zinc-400">
                  Write here to test pressure, stabilization &amp; beautification live
                </p>
                <p className="text-[11px] text-zinc-500 mt-1">
                  Uses the same two-layer low-latency engine as Written Notes
                </p>
              </div>
            )}

            <canvas
              ref={baseCanvasRef}
              className="absolute inset-0 w-full h-full pointer-events-none"
            />
            <canvas
              ref={activeCanvasRef}
              onPointerDown={handlePadPointerDown}
              onPointerMove={handlePadPointerMove}
              onPointerUp={(e) => finishPadStroke(e, true)}
              onPointerCancel={(e) => finishPadStroke(e, true)}
              className="absolute inset-0 w-full h-full touch-none cursor-crosshair select-none"
              style={{ touchAction: 'none', userSelect: 'none', WebkitUserSelect: 'none' }}
            />
          </div>

          <div className="px-3.5 py-2 border-t border-oled-border bg-oled-panel/40 flex items-center justify-between text-[10px] text-oled-muted">
            <span className="truncate">{lastPointerInfo}</span>
            <span className="font-mono flex-shrink-0 ml-2">
              touch-action: none
            </span>
          </div>
        </div>
      </div>
    </section>
  );
};
