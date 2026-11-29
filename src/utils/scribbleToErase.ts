import type { Stroke, StrokePoint } from '../types';

export interface ScribbleEraseResult {
  isScribble: boolean;
  hitStrokeIds: Set<string>;
}

interface BBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

function computePointsBBox(points: StrokePoint[]): BBox {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of points) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  return { minX, minY, maxX, maxY };
}

function boxesOverlap(a: BBox, b: BBox, pad: number): boolean {
  return (
    a.maxX + pad >= b.minX &&
    a.minX - pad <= b.maxX &&
    a.maxY + pad >= b.minY &&
    a.minY - pad <= b.maxY
  );
}

function pointToSegmentDistSq(
  px: number,
  py: number,
  x1: number,
  y1: number,
  x2: number,
  y2: number
): number {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 1e-6) {
    const ex = px - x1;
    const ey = py - y1;
    return ex * ex + ey * ey;
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  const ex = px - projX;
  const ey = py - projY;
  return ex * ex + ey * ey;
}

function segmentsIntersect(
  ax: number,
  ay: number,
  bx: number,
  by: number,
  cx: number,
  cy: number,
  dx: number,
  dy: number
): boolean {
  const orient = (px: number, py: number, qx: number, qy: number, rx: number, ry: number) =>
    (qx - px) * (ry - py) - (qy - py) * (rx - px);
  const o1 = orient(ax, ay, bx, by, cx, cy);
  const o2 = orient(ax, ay, bx, by, dx, dy);
  const o3 = orient(cx, cy, dx, dy, ax, ay);
  const o4 = orient(cx, cy, dx, dy, bx, by);
  return (o1 > 0) !== (o2 > 0) && (o3 > 0) !== (o4 > 0);
}

/**
 * Downsample a raw pointer trace into coarse spatial waypoints separated by at least `minStep`
 * world units so micro-jitter never registers as a direction reversal.
 */
function simplifyByStep(points: StrokePoint[], minStep: number): StrokePoint[] {
  if (points.length <= 2) return points;
  const out: StrokePoint[] = [points[0]];
  let last = points[0];
  const minStepSq = minStep * minStep;
  for (let i = 1; i < points.length; i++) {
    const p = points[i];
    const dx = p.x - last.x;
    const dy = p.y - last.y;
    if (dx * dx + dy * dy >= minStepSq) {
      out.push(p);
      last = p;
    }
  }
  const tail = points[points.length - 1];
  if (out[out.length - 1] !== tail) {
    out.push(tail);
  }
  return out;
}

/**
 * Detect whether a just-completed ink stroke is a deliberate back-and-forth "scribble to erase"
 * gesture over one or more existing strokes.
 *
 * Tuned to avoid false positives on normal cursive letters while triggering reliably on
 * quick scratch-out strokes drawn on top of existing ink.
 */
export function detectScribbleToErase(
  points: StrokePoint[],
  existingStrokes: Stroke[]
): ScribbleEraseResult {
  const empty: ScribbleEraseResult = { isScribble: false, hitStrokeIds: new Set() };
  if (points.length < 10 || existingStrokes.length === 0) {
    return empty;
  }

  // Optional duration check: deliberate scratch-outs are relatively brisk (<= 3.2s)
  const firstT = points[0].t;
  const lastT = points[points.length - 1].t;
  if (
    typeof firstT === 'number' &&
    typeof lastT === 'number' &&
    lastT > firstT &&
    lastT - firstT > 3200
  ) {
    return empty;
  }

  const bbox = computePointsBBox(points);
  const bw = bbox.maxX - bbox.minX;
  const bh = bbox.maxY - bbox.minY;
  const diag = Math.hypot(bw, bh);
  if (diag < 18) {
    return empty;
  }

  // Compute raw path length
  let pathLength = 0;
  for (let i = 1; i < points.length; i++) {
    pathLength += Math.hypot(points[i].x - points[i - 1].x, points[i].y - points[i - 1].y);
  }
  if (pathLength < 80) {
    return empty;
  }

  // Density ratio: normal handwriting moves progressively (ratio ~1.1-2.0);
  // scratching back-and-forth over the same region produces a high length-to-diagonal ratio.
  const densityRatio = pathLength / Math.max(1, diag);
  if (densityRatio < 2.35) {
    return empty;
  }

  // Count sharp directional reversals along spatially simplified segments
  const step = Math.max(6, Math.min(14, diag * 0.1));
  const simplified = simplifyByStep(points, step);
  if (simplified.length < 5) {
    return empty;
  }

  let reversals = 0;
  let prevUx = 0;
  let prevUy = 0;
  let hasPrev = false;

  for (let i = 1; i < simplified.length; i++) {
    const dx = simplified[i].x - simplified[i - 1].x;
    const dy = simplified[i].y - simplified[i - 1].y;
    const len = Math.hypot(dx, dy);
    if (len < 3) continue;
    const ux = dx / len;
    const uy = dy / len;
    if (hasPrev) {
      const dot = prevUx * ux + prevUy * uy;
      if (dot < -0.22) {
        reversals++;
      }
    }
    prevUx = ux;
    prevUy = uy;
    hasPrev = true;
  }

  // Require at least 3 sharp direction reversals (at least 2 full back-and-forth passes)
  if (reversals < 3) {
    return empty;
  }

  // Find existing strokes genuinely crossed/covered by the scribble path
  const scribbleSegs = simplifyByStep(points, 8);
  const hitStrokeIds = new Set<string>();

  for (const stroke of existingStrokes) {
    if (!stroke.points || stroke.points.length === 0) continue;
    const sBox = computePointsBBox(stroke.points);
    const pad = Math.max(10, stroke.size * 1.8);
    if (!boxesOverlap(bbox, sBox, pad)) continue;

    const hitDistSq = pad * pad;
    const targetPts = simplifyByStep(stroke.points, 8);
    let hit = false;

    if (targetPts.length === 1) {
      const tp = targetPts[0];
      for (let i = 1; i < scribbleSegs.length; i++) {
        if (
          pointToSegmentDistSq(
            tp.x,
            tp.y,
            scribbleSegs[i - 1].x,
            scribbleSegs[i - 1].y,
            scribbleSegs[i].x,
            scribbleSegs[i].y
          ) <= hitDistSq
        ) {
          hit = true;
          break;
        }
      }
    } else {
      outer: for (let i = 1; i < scribbleSegs.length; i++) {
        const ax = scribbleSegs[i - 1].x;
        const ay = scribbleSegs[i - 1].y;
        const bx = scribbleSegs[i].x;
        const by = scribbleSegs[i].y;

        for (let j = 1; j < targetPts.length; j++) {
          const cx = targetPts[j - 1].x;
          const cy = targetPts[j - 1].y;
          const dx = targetPts[j].x;
          const dy = targetPts[j].y;

          if (
            segmentsIntersect(ax, ay, bx, by, cx, cy, dx, dy) ||
            pointToSegmentDistSq(cx, cy, ax, ay, bx, by) <= hitDistSq ||
            pointToSegmentDistSq(dx, dy, ax, ay, bx, by) <= hitDistSq ||
            pointToSegmentDistSq(ax, ay, cx, cy, dx, dy) <= hitDistSq
          ) {
            hit = true;
            break outer;
          }
        }
      }
    }

    if (hit) {
      hitStrokeIds.add(stroke.id);
    }
  }

  if (hitStrokeIds.size === 0) {
    return empty;
  }

  return { isScribble: true, hitStrokeIds };
}
