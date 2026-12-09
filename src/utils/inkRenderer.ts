import type { Stroke, StrokePoint, StrokeTool } from '../types';
import {
  DEFAULT_STYLUS_SETTINGS,
  type StylusHandwritingSettings,
} from './stylusSettings';
import { stabilizeIncomingPoint } from './stylusProcessing';

export interface RenderLayers {
  highlightCanvas: HTMLCanvasElement;
  inkCanvas: HTMLCanvasElement;
}

const pencilPatternCache = new Map<string, CanvasPattern | null>();

function getPencilPattern(
  ctx: CanvasRenderingContext2D,
  color: string
): CanvasPattern | null {
  if (pencilPatternCache.has(color)) {
    return pencilPatternCache.get(color) || null;
  }

  if (typeof document === 'undefined') return null;
  const tile = document.createElement('canvas');
  tile.width = 48;
  tile.height = 48;
  const tctx = tile.getContext('2d');
  if (!tctx) return null;

  // Deterministic pseudo-random graphite grain tile
  tctx.fillStyle = color;
  let seed = 1337;
  const nextRand = () => {
    seed = (seed * 16807) % 2147483647;
    return (seed - 1) / 2147483646;
  };

  for (let y = 0; y < 48; y += 2) {
    for (let x = 0; x < 48; x += 2) {
      const n = nextRand();
      if (n > 0.28) {
        tctx.globalAlpha = 0.35 + n * 0.65;
        tctx.fillRect(x, y, n > 0.72 ? 2 : 1, n > 0.68 ? 2 : 1);
      }
    }
  }

  const pattern = ctx.createPattern(tile, 'repeat');
  pencilPatternCache.set(color, pattern);
  return pattern;
}

/**
 * Backwards-compatible point smoother delegating to configurable stabilization.
 */
export function smoothIncomingPoint(
  prev: StrokePoint | undefined,
  raw: StrokePoint,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS
): StrokePoint {
  return stabilizeIncomingPoint(prev, raw, settings);
}

/**
 * Traces a silky-smooth path through points using quadratic Bezier midpoint interpolation.
 */
export function traceQuadraticMidpointPath(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[]
) {
  if (points.length === 0) return;
  if (points.length === 1) {
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    ctx.lineTo(points[0].x + 0.01, points[0].y + 0.01);
    return;
  }

  ctx.beginPath();
  ctx.moveTo(points[0].x, points[0].y);

  if (points.length === 2) {
    ctx.lineTo(points[1].x, points[1].y);
    return;
  }

  for (let i = 1; i < points.length - 1; i++) {
    const midX = (points[i].x + points[i + 1].x) / 2;
    const midY = (points[i].y + points[i + 1].y) / 2;
    ctx.quadraticCurveTo(points[i].x, points[i].y, midX, midY);
  }

  const last = points[points.length - 1];
  ctx.lineTo(last.x, last.y);
}

/**
 * Computes per-point width for Ballpoint Pen while preserving its crisp, uniform
 * default feel at 50% sensitivity and scaling dynamically from 0% to 100%.
 */
export function computeBallpointPointWidth(
  pressure: number,
  baseSize: number,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS
): number {
  if (!settings.pressureEnabled || settings.pressureSensitivity <= 0) {
    return baseSize;
  }
  const strength = Math.min(1, Math.max(0, settings.pressureSensitivity / 100));
  const clampedP = Math.min(1, Math.max(0.05, pressure || 0.5));
  // At default 50%: span = ~0.38 around 1.0 (0.81x..1.19x) -> preserves crisp ballpoint feel
  // At 100%: span = ~0.95 (0.52x..1.48x) -> expressive width modulation
  const span = 0.08 + strength * 0.85;
  const factor = Math.max(0.35, 1 + (clampedP - 0.5) * span);
  return Math.max(0.55, baseSize * factor);
}

function computeFountainWidths(
  points: StrokePoint[],
  baseSize: number,
  taperEnd: boolean,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS
): number[] {
  const n = points.length;
  const rawWidths: number[] = new Array(n);
  let smoothedVel = 0.5;
  const pStrength = settings.pressureEnabled
    ? Math.min(1, Math.max(0, settings.pressureSensitivity / 100))
    : 0;

  for (let i = 0; i < n; i++) {
    const p = points[i];
    const pressure = Math.min(1, Math.max(0.05, p.pressure || 0.5));

    if (i > 0) {
      const prev = points[i - 1];
      const dist = Math.hypot(p.x - prev.x, p.y - prev.y);
      const dt = Math.max(1, (p.t ?? i * 8) - (prev.t ?? (i - 1) * 8));
      const instantVel = Math.min(3.5, dist / dt);
      smoothedVel = smoothedVel * 0.7 + instantVel * 0.3;
    }

    // Slower strokes produce fuller ink; rapid strokes thin gracefully
    const velocityScale = Math.max(0.55, Math.min(1.28, 1.24 - smoothedVel * 0.28));
    const neutralPressureScale = 0.42 + pressure * 1.45;
    // Blend between flat (1.0) and expressive pressure scale according to sensitivity slider
    const pressureScale =
      1 + (neutralPressureScale - 1) * (0.25 + pStrength * 1.15);

    // Tapered start & end caps for expressive calligraphy
    const startTaper = i < 3 ? 0.32 + (i / 3) * 0.68 : 1;
    const endTaper =
      taperEnd && n > 5 && i >= n - 4 ? 0.25 + ((n - 1 - i) / 4) * 0.75 : 1;

    rawWidths[i] = Math.max(
      0.6,
      baseSize * pressureScale * velocityScale * Math.min(startTaper, endTaper)
    );
  }

  // Light width smoothing across neighbors to avoid abrupt nib jumps
  const smoothed: number[] = new Array(n);
  for (let i = 0; i < n; i++) {
    const prevW = i > 0 ? rawWidths[i - 1] : rawWidths[i];
    const nextW = i < n - 1 ? rawWidths[i + 1] : rawWidths[i];
    smoothed[i] = prevW * 0.22 + rawWidths[i] * 0.56 + nextW * 0.22;
  }
  return smoothed;
}

function renderFountainStroke(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[],
  color: string,
  baseSize: number,
  taperEnd: boolean,
  settings: StylusHandwritingSettings,
  livePreview = false
) {
  if (points.length < 2) return;
  const widths = computeFountainWidths(points, baseSize, taperEnd, settings);

  ctx.fillStyle = color;
  ctx.globalAlpha = 0.98;

  let prevX = points[0].x;
  let prevY = points[0].y;
  let prevW = widths[0];
  const stepSpacing = livePreview && points.length > 140 ? 2.1 : 1.25;
  const maxSteps = livePreview ? 16 : 28;

  for (let i = 1; i < points.length; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const endX = next ? (curr.x + next.x) / 2 : curr.x;
    const endY = next ? (curr.y + next.y) / 2 : curr.y;
    const endW = next ? (widths[i] + widths[i + 1]) / 2 : widths[i];

    const segDist = Math.hypot(endX - prevX, endY - prevY);
    const steps = Math.max(2, Math.min(maxSteps, Math.ceil(segDist / stepSpacing)));

    for (let s = 0; s <= steps; s++) {
      const t = s / steps;
      const omt = 1 - t;
      const x = omt * omt * prevX + 2 * omt * t * curr.x + t * t * endX;
      const y = omt * omt * prevY + 2 * omt * t * curr.y + t * t * endY;
      const w = prevW + (endW - prevW) * t;

      ctx.beginPath();
      ctx.ellipse(x, y, w * 0.52, w * 0.4, -Math.PI / 6, 0, Math.PI * 2);
      ctx.fill();
    }

    prevX = endX;
    prevY = endY;
    prevW = endW;
  }
}

function renderBallpointStroke(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[],
  color: string,
  baseSize: number,
  settings: StylusHandwritingSettings
) {
  if (points.length < 2) return;

  // Check if pressure actually varies across the stroke (real stylus pressure or beautified taper)
  let minP = 1;
  let maxP = 0;
  for (const p of points) {
    const pv = p.pressure || 0.5;
    if (pv < minP) minP = pv;
    if (pv > maxP) maxP = pv;
  }

  const hasDynamicPressure =
    settings.pressureEnabled &&
    settings.pressureSensitivity > 0 &&
    maxP - minP > 0.04;

  ctx.globalAlpha = 0.97;
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  if (!hasDynamicPressure) {
    // Fast single-path render preserving original ballpoint crispness
    const avgP = (minP + maxP) * 0.5;
    ctx.lineWidth = computeBallpointPointWidth(avgP, baseSize, settings);
    traceQuadraticMidpointPath(ctx, points);
    ctx.stroke();
    return;
  }

  // Smooth variable-width quadratic midpoint segments for pressure & nib tapers
  let prevMidX = points[0].x;
  let prevMidY = points[0].y;

  for (let i = 1; i < points.length; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const endX = next ? (curr.x + next.x) / 2 : curr.x;
    const endY = next ? (curr.y + next.y) / 2 : curr.y;

    const prevP = points[i - 1].pressure || 0.5;
    const currP = curr.pressure || 0.5;
    const segWidth = computeBallpointPointWidth((prevP + currP) * 0.5, baseSize, settings);

    ctx.lineWidth = segWidth;
    ctx.beginPath();
    ctx.moveTo(prevMidX, prevMidY);
    if (next) {
      ctx.quadraticCurveTo(curr.x, curr.y, endX, endY);
    } else {
      ctx.lineTo(endX, endY);
    }
    ctx.stroke();

    prevMidX = endX;
    prevMidY = endY;
  }
}

function renderPencilStroke(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[],
  color: string,
  baseSize: number,
  settings: StylusHandwritingSettings
) {
  if (points.length < 2) return;

  let pressureSum = 0;
  let tiltSum = 0;
  for (const pt of points) {
    pressureSum += pt.pressure || 0.5;
    const tiltMag = Math.hypot(pt.tiltX || 0, pt.tiltY || 0);
    tiltSum += Math.min(1, tiltMag / 60);
  }
  const avgPressure = settings.pressureEnabled ? pressureSum / points.length : 0.5;
  const avgTilt = tiltSum / points.length;
  const strength = settings.pressureEnabled ? settings.pressureSensitivity / 100 : 0;

  const pattern = getPencilPattern(ctx, color);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = pattern || color;
  ctx.lineWidth = Math.max(
    1,
    baseSize * (0.85 + avgTilt * 0.9 + (avgPressure - 0.5) * 0.45 * strength)
  );
  ctx.globalAlpha = Math.min(0.82, Math.max(0.28, 0.36 + avgPressure * (0.2 + 0.35 * strength)));

  traceQuadraticMidpointPath(ctx, points);
  ctx.stroke();

  // Subtle core graphite pass so textured edges blend naturally and darken on overlap
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.6, baseSize * 0.45);
  ctx.globalAlpha = Math.min(0.48, Math.max(0.18, 0.2 + avgPressure * 0.22));
  traceQuadraticMidpointPath(ctx, points);
  ctx.stroke();
}

/**
 * Renders any individual stroke (ballpoint, fountain, pencil, highlighter, eraser, or legacy pen)
 * using quadratic Bezier smoothing onto the given 2D canvas context.
 */
export function renderSingleStroke(
  ctx: CanvasRenderingContext2D,
  stroke: Pick<Stroke, 'points' | 'tool' | 'color' | 'size'>,
  options: {
    taperEnd?: boolean;
    stylusSettings?: StylusHandwritingSettings;
    livePreview?: boolean;
  } = {}
) {
  const { points, tool, color, size } = stroke;
  if (!points || points.length < 2) return;
  const settings = options.stylusSettings ?? DEFAULT_STYLUS_SETTINGS;

  ctx.save();

  if (tool === 'eraser') {
    ctx.globalCompositeOperation = 'destination-out';
    ctx.strokeStyle = 'rgba(0,0,0,1)';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 5;
    traceQuadraticMidpointPath(ctx, points);
    ctx.stroke();
  } else if (tool === 'highlighter') {
    ctx.globalAlpha = 0.3;
    ctx.strokeStyle = color;
    ctx.lineCap = 'butt';
    ctx.lineJoin = 'round';
    ctx.lineWidth = size * 4.2;
    traceQuadraticMidpointPath(ctx, points);
    ctx.stroke();
  } else if (tool === 'fountain') {
    renderFountainStroke(
      ctx,
      points,
      color,
      size,
      options.taperEnd !== false,
      settings,
      Boolean(options.livePreview)
    );
  } else if (tool === 'pencil') {
    renderPencilStroke(ctx, points, color, size, settings);
  } else {
    renderBallpointStroke(ctx, points, color, size, settings);
  }

  ctx.restore();
}

/**
 * Ultra-low-latency incremental segment renderer for the dedicated active stroke canvas.
 * Draws ONLY the newly appended segment(s) starting from `startIndex` in O(1) time per sample
 * without re-rendering prior strokes or the static base canvas.
 */
export function renderIncrementalStrokeSegments(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[],
  startIndex: number,
  tool: StrokeTool,
  color: string,
  baseSize: number,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS
) {
  const n = points.length;
  if (n < 2) return;
  const fromIdx = Math.max(1, startIndex);
  if (fromIdx >= n) return;

  ctx.save();

  if (tool === 'highlighter') {
    // Drawn at full opacity onto the dedicated active stroke canvas whose CSS opacity is 0.30,
    // preventing overlapping segment darkening while requiring zero clearRect calls during pointermove.
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = baseSize * 4.2;

    for (let i = fromIdx; i < n; i++) {
      const p0 = i >= 2 ? points[i - 2] : points[0];
      const p1 = points[i - 1];
      const p2 = points[i];

      const startX = i === 1 ? p1.x : (p0.x + p1.x) / 2;
      const startY = i === 1 ? p1.y : (p0.y + p1.y) / 2;
      const endX = (p1.x + p2.x) / 2;
      const endY = (p1.y + p2.y) / 2;

      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(p1.x, p1.y, endX, endY);
      ctx.stroke();
    }
  } else if (tool === 'fountain') {
    const pStrength = settings.pressureEnabled
      ? Math.min(1, Math.max(0, settings.pressureSensitivity / 100))
      : 0;
    ctx.fillStyle = color;
    ctx.globalAlpha = 0.98;

    for (let i = fromIdx; i < n; i++) {
      const p0 = i >= 2 ? points[i - 2] : points[0];
      const p1 = points[i - 1];
      const p2 = points[i];

      const startX = i === 1 ? p1.x : (p0.x + p1.x) / 2;
      const startY = i === 1 ? p1.y : (p0.y + p1.y) / 2;
      const endX = (p1.x + p2.x) / 2;
      const endY = (p1.y + p2.y) / 2;

      const dist = Math.hypot(p2.x - p1.x, p2.y - p1.y);
      const dt = Math.max(1, (p2.t ?? i * 8) - (p1.t ?? (i - 1) * 8));
      const vel = Math.min(3.5, dist / dt);
      const velScale = Math.max(0.55, Math.min(1.28, 1.24 - vel * 0.28));

      const rawP1 = Math.min(1, Math.max(0.05, p1.pressure || 0.5));
      const rawP2 = Math.min(1, Math.max(0.05, p2.pressure || 0.5));
      const scale1 = 1 + (0.42 + rawP1 * 1.45 - 1) * (0.25 + pStrength * 1.15);
      const scale2 = 1 + (0.42 + rawP2 * 1.45 - 1) * (0.25 + pStrength * 1.15);

      const w1 = Math.max(0.6, baseSize * scale1 * velScale);
      const w2 = Math.max(0.6, baseSize * scale2 * velScale);

      const segDist = Math.hypot(endX - startX, endY - startY);
      const steps = Math.max(2, Math.min(20, Math.ceil(segDist / 1.35)));

      for (let s = 0; s <= steps; s++) {
        const t = s / steps;
        const omt = 1 - t;
        const x = omt * omt * startX + 2 * omt * t * p1.x + t * t * endX;
        const y = omt * omt * startY + 2 * omt * t * p1.y + t * t * endY;
        const w = w1 + (w2 - w1) * t;

        ctx.beginPath();
        ctx.ellipse(x, y, w * 0.52, w * 0.4, -Math.PI / 6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else if (tool === 'pencil') {
    const pattern = getPencilPattern(ctx, color);
    const strength = settings.pressureEnabled ? settings.pressureSensitivity / 100 : 0;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = fromIdx; i < n; i++) {
      const p0 = i >= 2 ? points[i - 2] : points[0];
      const p1 = points[i - 1];
      const p2 = points[i];

      const startX = i === 1 ? p1.x : (p0.x + p1.x) / 2;
      const startY = i === 1 ? p1.y : (p0.y + p1.y) / 2;
      const endX = (p1.x + p2.x) / 2;
      const endY = (p1.y + p2.y) / 2;
      const avgP = settings.pressureEnabled
        ? ((p1.pressure || 0.5) + (p2.pressure || 0.5)) * 0.5
        : 0.5;
      const tilt = Math.min(1, Math.hypot(p2.tiltX || 0, p2.tiltY || 0) / 60);

      ctx.strokeStyle = pattern || color;
      ctx.lineWidth = Math.max(
        1,
        baseSize * (0.85 + tilt * 0.9 + (avgP - 0.5) * 0.45 * strength)
      );
      ctx.globalAlpha = Math.min(0.82, Math.max(0.28, 0.36 + avgP * (0.2 + 0.35 * strength)));
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(p1.x, p1.y, endX, endY);
      ctx.stroke();

      ctx.strokeStyle = color;
      ctx.lineWidth = Math.max(0.6, baseSize * 0.45);
      ctx.globalAlpha = Math.min(0.48, Math.max(0.18, 0.2 + avgP * 0.22));
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(p1.x, p1.y, endX, endY);
      ctx.stroke();
    }
  } else {
    // Ballpoint & legacy pen incremental quadratic segments
    ctx.globalAlpha = 0.97;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    for (let i = fromIdx; i < n; i++) {
      const p0 = i >= 2 ? points[i - 2] : points[0];
      const p1 = points[i - 1];
      const p2 = points[i];

      const startX = i === 1 ? p1.x : (p0.x + p1.x) / 2;
      const startY = i === 1 ? p1.y : (p0.y + p1.y) / 2;
      const endX = (p1.x + p2.x) / 2;
      const endY = (p1.y + p2.y) / 2;
      const avgP = ((p1.pressure || 0.5) + (p2.pressure || 0.5)) * 0.5;

      ctx.lineWidth = computeBallpointPointWidth(avgP, baseSize, settings);
      ctx.beginPath();
      ctx.moveTo(startX, startY);
      ctx.quadraticCurveTo(p1.x, p1.y, endX, endY);
      ctx.stroke();
    }
  }

  ctx.restore();
}

/**
 * Draws an immediate single-point contact dot on `pointerdown` so ink appears
 * on the live active stroke canvas with zero delay before the first `pointermove`.
 */
export function renderLiveInitialDot(
  ctx: CanvasRenderingContext2D,
  point: StrokePoint,
  tool: StrokeTool,
  color: string,
  baseSize: number,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS,
  opaqueHighlighter = false
) {
  if (tool === 'eraser') return;
  const radius =
    tool === 'highlighter'
      ? Math.max(2, baseSize * 2.1)
      : Math.max(0.75, computeBallpointPointWidth(point.pressure || 0.5, baseSize, settings) * 0.5);

  ctx.save();
  ctx.fillStyle = color;
  ctx.globalAlpha =
    tool === 'highlighter' ? (opaqueHighlighter ? 1 : 0.3) : tool === 'pencil' ? 0.55 : 0.97;
  ctx.beginPath();
  ctx.arc(point.x, point.y, radius, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

/**
 * Draws the ephemeral tip from the latest committed quadratic midpoint
 * straight to the newest real stylus sample AND through any OS `getPredictedEvents()`
 * lookahead coordinates. Always restored via tight bounding-box `getImageData`/`putImageData`
 * on the next `pointermove` so ink stays glued to the stylus tip with zero doubling.
 * Never persisted to IndexedDB.
 */
export function renderPredictedStrokeTip(
  ctx: CanvasRenderingContext2D,
  realPoints: StrokePoint[],
  predictedPoints: StrokePoint[],
  tool: StrokeTool,
  color: string,
  baseSize: number,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS
) {
  if (realPoints.length === 0) return;
  if (realPoints.length < 2 && predictedPoints.length === 0) return;
  if (tool === 'eraser') return;

  const n = realPoints.length;
  const anchor =
    n >= 2
      ? {
          x: (realPoints[n - 2].x + realPoints[n - 1].x) / 2,
          y: (realPoints[n - 2].y + realPoints[n - 1].y) / 2,
          pressure: realPoints[n - 1].pressure,
        }
      : realPoints[n - 1];

  const tail: StrokePoint[] =
    n >= 2 ? [anchor, realPoints[n - 1], ...predictedPoints] : [anchor, ...predictedPoints];
  if (tail.length < 2) return;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.globalAlpha =
    tool === 'highlighter'
      ? 0.25
      : tool === 'pencil'
      ? 0.55
      : predictedPoints.length > 0
      ? 0.95
      : 0.97;
  ctx.lineWidth =
    tool === 'highlighter'
      ? baseSize * 4.2
      : computeBallpointPointWidth(realPoints[n - 1].pressure || 0.5, baseSize, settings);
  traceQuadraticMidpointPath(ctx, tail);
  ctx.stroke();
  ctx.restore();
}

