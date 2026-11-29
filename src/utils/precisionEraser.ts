import type { Stroke, StrokePoint } from '../types';
import { getStrokeBoundingBox } from './canvasGeometry';
import { distancePointToSegment } from './lassoGeometry';

export const LS_ERASER_SIZE = 'studyfey_eraser_size';
export const DEFAULT_ERASER_SIZE = 18;
export const MIN_ERASER_SIZE = 6;
export const MAX_ERASER_SIZE = 60;

export function loadEraserSize(): number {
  if (typeof localStorage === 'undefined') return DEFAULT_ERASER_SIZE;
  const raw = parseInt(localStorage.getItem(LS_ERASER_SIZE) || '', 10);
  if (Number.isFinite(raw) && raw >= MIN_ERASER_SIZE && raw <= MAX_ERASER_SIZE) {
    return raw;
  }
  return DEFAULT_ERASER_SIZE;
}

export function saveEraserSize(size: number): number {
  const clamped = Math.min(MAX_ERASER_SIZE, Math.max(MIN_ERASER_SIZE, Math.round(size)));
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(LS_ERASER_SIZE, String(clamped));
    } catch {
      // ignore storage errors
    }
  }
  return clamped;
}

/**
 * Subdivides long straight spans locally so geometric shapes and fast strokes clip
 * smoothly right on the exact eraser circle radius.
 */
function densifyPointsNearEraser(
  points: StrokePoint[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number
): StrokePoint[] {
  const maxStep = Math.max(2.2, Math.min(6, radius * 0.3));
  const nearThreshold = radius + 24;
  const result: StrokePoint[] = [points[0]];

  for (let i = 1; i < points.length; i++) {
    const prev = points[i - 1];
    const curr = points[i];
    const segLen = Math.hypot(curr.x - prev.x, curr.y - prev.y);

    if (segLen > maxStep) {
      // Only subdivide segments whose midpoint or endpoints are close to the eraser capsule
      const mx = (prev.x + curr.x) * 0.5;
      const my = (prev.y + curr.y) * 0.5;
      const minD = Math.min(
        distancePointToSegment(prev.x, prev.y, x1, y1, x2, y2),
        distancePointToSegment(curr.x, curr.y, x1, y1, x2, y2),
        distancePointToSegment(mx, my, x1, y1, x2, y2)
      );
      if (minD <= nearThreshold + segLen * 0.5) {
        const steps = Math.min(48, Math.ceil(segLen / maxStep));
        for (let s = 1; s < steps; s++) {
          const t = s / steps;
          result.push({
            x: prev.x + (curr.x - prev.x) * t,
            y: prev.y + (curr.y - prev.y) * t,
            pressure: prev.pressure + (curr.pressure - prev.pressure) * t,
            t:
              prev.t !== undefined && curr.t !== undefined
                ? prev.t + (curr.t - prev.t) * t
                : curr.t,
            tiltX: prev.tiltX,
            tiltY: prev.tiltY,
          });
        }
      }
    }
    result.push(curr);
  }
  return result;
}

/**
 * Binary-searches the exact crossing point along segment a -> b where distance to
 * eraser capsule (x1,y1)-(x2,y2) equals `radius`, placing clipped endpoints right on the boundary.
 */
function findBoundaryPoint(
  outsidePt: StrokePoint,
  insidePt: StrokePoint,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  radius: number
): StrokePoint {
  let lo = 0; // outside
  let hi = 1; // inside
  for (let iter = 0; iter < 6; iter++) {
    const mid = (lo + hi) * 0.5;
    const mx = outsidePt.x + (insidePt.x - outsidePt.x) * mid;
    const my = outsidePt.y + (insidePt.y - outsidePt.y) * mid;
    if (distancePointToSegment(mx, my, x1, y1, x2, y2) <= radius) {
      hi = mid;
    } else {
      lo = mid;
    }
  }
  const t = lo;
  return {
    x: outsidePt.x + (insidePt.x - outsidePt.x) * t,
    y: outsidePt.y + (insidePt.y - outsidePt.y) * t,
    pressure: outsidePt.pressure + (insidePt.pressure - outsidePt.pressure) * t,
    t:
      outsidePt.t !== undefined && insidePt.t !== undefined
        ? outsidePt.t + (insidePt.t - outsidePt.t) * t
        : outsidePt.t,
    tiltX: outsidePt.tiltX,
    tiltY: outsidePt.tiltY,
  };
}

function chainLength(pts: StrokePoint[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y);
  }
  return len;
}

/**
 * Geometrically clips/splits a single stroke against an eraser capsule (x1,y1)->(x2,y2)
 * with exact world-space radius `eraserRadius`.
 * Returns `changed: false` with zero allocations when the stroke is untouched.
 */
export function clipStrokeWithEraserSegment(
  stroke: Stroke,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  eraserRadius: number
): { changed: boolean; fragments: Stroke[] } {
  if (!stroke.points || stroke.points.length < 2 || stroke.tool === 'eraser') {
    return { changed: false, fragments: [stroke] };
  }

  // Fast AABB reject
  const bbox = getStrokeBoundingBox(stroke);
  const segMinX = Math.min(x1, x2) - eraserRadius - 4;
  const segMaxX = Math.max(x1, x2) + eraserRadius + 4;
  const segMinY = Math.min(y1, y2) - eraserRadius - 4;
  const segMaxY = Math.max(y1, y2) + eraserRadius + 4;
  if (
    bbox.maxX < segMinX ||
    bbox.minX > segMaxX ||
    bbox.maxY < segMinY ||
    bbox.minY > segMaxY
  ) {
    return { changed: false, fragments: [stroke] };
  }

  const pts = densifyPointsNearEraser(stroke.points, x1, y1, x2, y2, eraserRadius);

  // Quick scan: check if ANY point is inside the eraser capsule
  const insideFlags: boolean[] = new Array(pts.length);
  let anyInside = false;
  for (let i = 0; i < pts.length; i++) {
    const inside = distancePointToSegment(pts[i].x, pts[i].y, x1, y1, x2, y2) <= eraserRadius;
    insideFlags[i] = inside;
    if (inside) anyInside = true;
  }

  if (!anyInside) {
    return { changed: false, fragments: [stroke] };
  }

  // Build surviving outside sub-chains with exact boundary intersection endpoints
  const chains: StrokePoint[][] = [];
  let current: StrokePoint[] = [];

  for (let i = 0; i < pts.length; i++) {
    const curr = pts[i];
    const currIn = insideFlags[i];

    if (!currIn) {
      if (i > 0 && insideFlags[i - 1]) {
        // Re-entering outside from inside -> start chain at exact circle boundary
        const boundary = findBoundaryPoint(curr, pts[i - 1], x1, y1, x2, y2, eraserRadius);
        current = [boundary, curr];
      } else {
        current.push(curr);
      }
    } else {
      if (i > 0 && !insideFlags[i - 1] && current.length > 0) {
        // Transitioning from outside into inside -> close chain right at exact circle boundary
        const boundary = findBoundaryPoint(pts[i - 1], curr, x1, y1, x2, y2, eraserRadius);
        current.push(boundary);
        if (current.length >= 2 && chainLength(current) >= 1.2) {
          chains.push(current);
        }
        current = [];
      }
    }
  }

  if (current.length >= 2 && chainLength(current) >= 1.2) {
    chains.push(current);
  }

  const now = Date.now();
  const fragments: Stroke[] = chains.map((chain, idx) => ({
    ...stroke,
    id: `stroke-clip-${now}-${idx}-${Math.random().toString(36).slice(2, 7)}`,
    points: chain,
  }));

  return { changed: true, fragments };
}

/**
 * Applies Precision Eraser geometric clipping across all canvas strokes for one sweep segment.
 */
export function eraseStrokesPrecisely(
  strokes: Stroke[],
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  eraserRadius: number
): {
  changed: boolean;
  nextStrokes: Stroke[];
  removedStrokes: Stroke[];
  addedFragments: Stroke[];
} {
  let changed = false;
  const nextStrokes: Stroke[] = [];
  const removedStrokes: Stroke[] = [];
  const addedFragments: Stroke[] = [];

  for (const stroke of strokes) {
    const res = clipStrokeWithEraserSegment(stroke, x1, y1, x2, y2, eraserRadius);
    if (!res.changed) {
      nextStrokes.push(stroke);
    } else {
      changed = true;
      removedStrokes.push(stroke);
      for (const frag of res.fragments) {
        nextStrokes.push(frag);
        addedFragments.push(frag);
      }
    }
  }

  return { changed, nextStrokes, removedStrokes, addedFragments };
}
