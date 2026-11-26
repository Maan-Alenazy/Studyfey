import type { Stroke, StrokePoint } from '../types';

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
 * Smooths raw coalesced stylus coordinates and pressure using a lightweight
 * exponential moving average to remove hardware digitizer jitter without lag.
 */
export function smoothIncomingPoint(
  prev: StrokePoint | undefined,
  raw: StrokePoint
): StrokePoint {
  if (!prev) return raw;
  const dx = raw.x - prev.x;
  const dy = raw.y - prev.y;
  const dist = Math.hypot(dx, dy);

  // Adaptive position smoothing: stronger for slow tiny jitter, snappier for fast sweeps
  const posAlpha = dist < 4 ? 0.55 : dist < 16 ? 0.72 : 0.88;
  const pressureAlpha = 0.38;

  return {
    x: prev.x + dx * posAlpha,
    y: prev.y + dy * posAlpha,
    pressure: prev.pressure + (raw.pressure - prev.pressure) * pressureAlpha,
    t: raw.t,
    tiltX: raw.tiltX,
    tiltY: raw.tiltY,
  };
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

function computeFountainWidths(
  points: StrokePoint[],
  baseSize: number,
  taperEnd: boolean
): number[] {
  const n = points.length;
  const rawWidths: number[] = new Array(n);
  let smoothedVel = 0.5;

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
    const pressureScale = 0.42 + pressure * 1.45;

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
  taperEnd: boolean
) {
  if (points.length < 2) return;
  const widths = computeFountainWidths(points, baseSize, taperEnd);

  ctx.fillStyle = color;
  ctx.globalAlpha = 0.98;

  let prevX = points[0].x;
  let prevY = points[0].y;
  let prevW = widths[0];

  for (let i = 1; i < points.length; i++) {
    const curr = points[i];
    const next = points[i + 1];
    const endX = next ? (curr.x + next.x) / 2 : curr.x;
    const endY = next ? (curr.y + next.y) / 2 : curr.y;
    const endW = next ? (widths[i] + widths[i + 1]) / 2 : widths[i];

    const segDist = Math.hypot(endX - prevX, endY - prevY);
    const steps = Math.max(2, Math.min(28, Math.ceil(segDist / 1.25)));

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

function renderPencilStroke(
  ctx: CanvasRenderingContext2D,
  points: StrokePoint[],
  color: string,
  baseSize: number
) {
  if (points.length < 2) return;

  // Average pressure & tilt sensitivity for graphite darkness and width
  let pressureSum = 0;
  let tiltSum = 0;
  for (const pt of points) {
    pressureSum += pt.pressure || 0.5;
    const tiltMag = Math.hypot(pt.tiltX || 0, pt.tiltY || 0);
    tiltSum += Math.min(1, tiltMag / 60);
  }
  const avgPressure = pressureSum / points.length;
  const avgTilt = tiltSum / points.length;

  const pattern = getPencilPattern(ctx, color);
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = pattern || color;
  ctx.lineWidth = Math.max(1, baseSize * (0.85 + avgTilt * 0.9));
  ctx.globalAlpha = Math.min(0.75, Math.max(0.32, 0.36 + avgPressure * 0.32));

  traceQuadraticMidpointPath(ctx, points);
  ctx.stroke();

  // Subtle core graphite pass so textured edges blend naturally and darken on overlap
  ctx.strokeStyle = color;
  ctx.lineWidth = Math.max(0.6, baseSize * 0.45);
  ctx.globalAlpha = Math.min(0.45, Math.max(0.18, 0.2 + avgPressure * 0.2));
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
  options: { taperEnd?: boolean } = {}
) {
  const { points, tool, color, size } = stroke;
  if (!points || points.length < 2) return;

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
    renderFountainStroke(ctx, points, color, size, options.taperEnd !== false);
  } else if (tool === 'pencil') {
    renderPencilStroke(ctx, points, color, size);
  } else {
    // Ballpoint Pen & legacy 'pen' — consistent crisp uniform width with minimal pressure variation
    let avgP = 0.5;
    for (const p of points) avgP += p.pressure || 0.5;
    avgP = avgP / (points.length + 1);
    const subtleWidth = size * (0.94 + avgP * 0.12);

    ctx.globalAlpha = 0.97;
    ctx.strokeStyle = color;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.lineWidth = subtleWidth;
    traceQuadraticMidpointPath(ctx, points);
    ctx.stroke();
  }

  ctx.restore();
}
