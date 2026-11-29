import type { StrokePoint } from '../types';
import { distancePointToSegment } from './lassoGeometry';

export const SHAPE_HOLD_DURATION_MS = 450;

export interface Point2D {
  x: number;
  y: number;
}

export type SnappedShape =
  | {
      kind: 'line';
      start: Point2D;
      end: Point2D;
    }
  | {
      kind: 'arrow';
      start: Point2D;
      end: Point2D;
    }
  | {
      kind: 'rectangle';
      /** Anchor corner that stays fixed while dragging the opposite corner */
      anchor: Point2D;
      /** Active corner tracked by the stylus during live drag adjustment */
      corner: Point2D;
    }
  | {
      kind: 'circle';
      center: Point2D;
      radius: number;
      handleAngle: number;
    }
  | {
      kind: 'ellipse';
      center: Point2D;
      rx: number;
      ry: number;
      handleX: number;
      handleY: number;
    }
  | {
      kind: 'triangle';
      /** Base vertices captured at snap time, scaled & rotated around centroid on drag */
      centroid: Point2D;
      baseOffsets: [Point2D, Point2D, Point2D];
      initialHandleDist: number;
      initialHandleAngle: number;
      scale: number;
      rotation: number;
      vertices: [Point2D, Point2D, Point2D];
    };

export function getShapeLabel(shape: SnappedShape): string {
  switch (shape.kind) {
    case 'line':
      return 'Straight Line';
    case 'arrow':
      return 'Arrow';
    case 'rectangle':
      return 'Rectangle';
    case 'circle':
      return 'Circle';
    case 'ellipse':
      return 'Ellipse';
    case 'triangle':
      return 'Triangle';
  }
}

function dist(a: Point2D, b: Point2D): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function polylineLength(pts: Point2D[]): number {
  let len = 0;
  for (let i = 1; i < pts.length; i++) {
    len += dist(pts[i - 1], pts[i]);
  }
  return len;
}

function getBounds(pts: Point2D[]) {
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const p of pts) {
    if (p.x < minX) minX = p.x;
    if (p.y < minY) minY = p.y;
    if (p.x > maxX) maxX = p.x;
    if (p.y > maxY) maxY = p.y;
  }
  const width = Math.max(0.001, maxX - minX);
  const height = Math.max(0.001, maxY - minY);
  return {
    minX,
    minY,
    maxX,
    maxY,
    width,
    height,
    diag: Math.hypot(width, height),
    cx: (minX + maxX) * 0.5,
    cy: (minY + maxY) * 0.5,
  };
}

/**
 * Gentle magnetic angle snapping within +/- 3.5 degrees of horizontal or vertical
 * so straight lines and arrows feel effortless without preventing arbitrary angles.
 */
function snapEndpointAngle(start: Point2D, rawEnd: Point2D): Point2D {
  const dx = rawEnd.x - start.x;
  const dy = rawEnd.y - start.y;
  const length = Math.hypot(dx, dy);
  if (length < 8) return rawEnd;

  const angle = Math.atan2(dy, dx);
  const snapRad = (3.5 * Math.PI) / 180;
  const cardinalAngles = [0, Math.PI / 2, Math.PI, -Math.PI, -Math.PI / 2];

  for (const target of cardinalAngles) {
    if (Math.abs(angle - target) <= snapRad) {
      return {
        x: start.x + Math.cos(target) * length,
        y: start.y + Math.sin(target) * length,
      };
    }
  }
  return rawEnd;
}

/**
 * Ramer-Douglas-Peucker polyline simplification.
 */
function simplifyRDP(pts: Point2D[], epsilon: number): Point2D[] {
  if (pts.length <= 2) return pts.slice();

  let maxDist = 0;
  let maxIdx = 0;
  const first = pts[0];
  const last = pts[pts.length - 1];

  for (let i = 1; i < pts.length - 1; i++) {
    const d = distancePointToSegment(pts[i].x, pts[i].y, first.x, first.y, last.x, last.y);
    if (d > maxDist) {
      maxDist = d;
      maxIdx = i;
    }
  }

  if (maxDist > epsilon) {
    const left = simplifyRDP(pts.slice(0, maxIdx + 1), epsilon);
    const right = simplifyRDP(pts.slice(maxIdx), epsilon);
    return [...left.slice(0, -1), ...right];
  }
  return [first, last];
}

/**
 * Average distance of all raw points to a closed polygon's edges.
 */
function meanDistanceToPolygonEdges(pts: Point2D[], vertices: Point2D[]): number {
  if (pts.length === 0 || vertices.length < 3) return Infinity;
  let sum = 0;
  for (const p of pts) {
    let minD = Infinity;
    for (let i = 0; i < vertices.length; i++) {
      const a = vertices[i];
      const b = vertices[(i + 1) % vertices.length];
      const d = distancePointToSegment(p.x, p.y, a.x, a.y, b.x, b.y);
      if (d < minD) minD = d;
    }
    sum += minD;
  }
  return sum / pts.length;
}

/**
 * Checks whether every edge of the polygon is actually visited by the stroke
 * (prevents an open L-shape or C-arc from falsely matching a closed triangle/rectangle).
 */
function polygonEdgeCoverage(pts: Point2D[], vertices: Point2D[], tol: number): number {
  let coveredEdges = 0;
  for (let i = 0; i < vertices.length; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % vertices.length];
    const mx = (a.x + b.x) * 0.5;
    const my = (a.y + b.y) * 0.5;
    let minMidDist = Infinity;
    for (const p of pts) {
      const d = Math.hypot(p.x - mx, p.y - my);
      if (d < minMidDist) minMidDist = d;
    }
    if (minMidDist <= tol) {
      coveredEdges++;
    }
  }
  return coveredEdges / vertices.length;
}

/**
 * Computes maximum-area inscribed triangle from a set of candidate points (robust fallback
 * when a hand-drawn triangle has a slightly rounded corner or extra RDP vertex).
 */
function findBestTriangleVertices(pts: Point2D[]): [Point2D, Point2D, Point2D] | null {
  if (pts.length < 3) return null;
  // Subsample to <= 36 evenly spaced points for O(1) fast search
  const step = Math.max(1, Math.floor(pts.length / 32));
  const sample: Point2D[] = [];
  for (let i = 0; i < pts.length; i += step) {
    sample.push(pts[i]);
  }
  if (sample.length < 3) return null;

  let bestArea = 0;
  let best: [Point2D, Point2D, Point2D] | null = null;
  const n = sample.length;

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      for (let k = j + 1; k < n; k++) {
        const a = sample[i];
        const b = sample[j];
        const c = sample[k];
        const area = Math.abs((b.x - a.x) * (c.y - a.y) - (c.x - a.x) * (b.y - a.y)) * 0.5;
        if (area > bestArea) {
          bestArea = area;
          best = [a, b, c];
        }
      }
    }
  }
  return best;
}

/**
 * Attempts to recognize a single-stroke hand-drawn arrow:
 * a mostly straight shaft followed by 1 or 2 sharp barb turns at the tip.
 */
function detectArrow(pts: Point2D[], totalLen: number): SnappedShape | null {
  if (pts.length < 8 || totalLen < 38) return null;

  const start = pts[0];
  // Find the point farthest from start — on a single-stroke arrow, this is the arrowhead tip!
  let tipIdx = 0;
  let maxDistFromStart = 0;
  for (let i = 1; i < pts.length; i++) {
    const d = dist(start, pts[i]);
    if (d > maxDistFromStart) {
      maxDistFromStart = d;
      tipIdx = i;
    }
  }

  // Tip must occur in the latter half of the stroke, with a meaningful barb tail remaining
  if (maxDistFromStart < 30) return null;
  if (tipIdx < Math.floor(pts.length * 0.42) || tipIdx >= pts.length - 2) return null;

  const shaftPts = pts.slice(0, tipIdx + 1);
  const barbPts = pts.slice(tipIdx);
  const shaftLen = polylineLength(shaftPts);
  const barbLen = polylineLength(barbPts);

  // Barb should be between 8% and 65% of the shaft length
  if (barbLen < Math.max(10, maxDistFromStart * 0.08) || barbLen > maxDistFromStart * 0.72) {
    return null;
  }

  // Shaft must be quite straight
  if (shaftLen <= 0 || maxDistFromStart / shaftLen < 0.88) return null;

  const tip = pts[tipIdx];
  let maxShaftDev = 0;
  for (const p of shaftPts) {
    const d = distancePointToSegment(p.x, p.y, start.x, start.y, tip.x, tip.y);
    if (d > maxShaftDev) maxShaftDev = d;
  }
  if (maxShaftDev > Math.max(12, maxDistFromStart * 0.1)) return null;

  // Barb must fold backwards relative to shaft direction (dot product < -0.15)
  const shaftDx = (tip.x - start.x) / maxDistFromStart;
  const shaftDy = (tip.y - start.y) / maxDistFromStart;

  let backwardMax = 0;
  let maxLateralFromTip = 0;
  for (const bp of barbPts) {
    const rx = bp.x - tip.x;
    const ry = bp.y - tip.y;
    const proj = rx * shaftDx + ry * shaftDy; // negative means pointing back along shaft
    const lateral = Math.abs(-rx * shaftDy + ry * shaftDx);
    if (-proj > backwardMax) backwardMax = -proj;
    if (lateral > maxLateralFromTip) maxLateralFromTip = lateral;
  }

  // Must actually reverse along the shaft and flare out laterally
  if (
    backwardMax < Math.max(6, maxDistFromStart * 0.05) ||
    maxLateralFromTip < Math.max(4, maxDistFromStart * 0.035) ||
    maxLateralFromTip > maxDistFromStart * 0.48
  ) {
    return null;
  }

  // Ensure the barb stays near the tip end (not looping all the way back to start like a closed shape)
  const endToStart = dist(pts[pts.length - 1], start);
  if (endToStart < maxDistFromStart * 0.45) return null;

  return {
    kind: 'arrow',
    start: { x: start.x, y: start.y },
    end: snapEndpointAngle(start, { x: tip.x, y: tip.y }),
  };
}

/**
 * Analyzes a completed/held pen stroke and returns a clean geometric shape if recognized
 * (straight line, arrow, rectangle, circle/ellipse, or triangle), or null if freeform handwriting.
 */
export function detectGeometricShape(points: StrokePoint[]): SnappedShape | null {
  if (!points || points.length < 6) return null;

  const pts: Point2D[] = points.map((p) => ({ x: p.x, y: p.y }));
  const totalLen = polylineLength(pts);
  if (totalLen < 28) return null;

  const bounds = getBounds(pts);
  const start = pts[0];
  const end = pts[pts.length - 1];
  const directDist = dist(start, end);

  // 1. Check Arrow first (straight shaft + hooked barb at end)
  const arrow = detectArrow(pts, totalLen);
  if (arrow) return arrow;

  // 2. Check Straight Line (high directness ratio + low perpendicular deviation)
  if (directDist >= 24 && directDist / totalLen >= 0.89) {
    let maxDev = 0;
    for (const p of pts) {
      const d = distancePointToSegment(p.x, p.y, start.x, start.y, end.x, end.y);
      if (d > maxDev) maxDev = d;
    }
    if (maxDev <= Math.max(11, directDist * 0.09)) {
      return {
        kind: 'line',
        start: { x: start.x, y: start.y },
        end: snapEndpointAngle(start, { x: end.x, y: end.y }),
      };
    }
  }

  // 3. Closed shapes (Circle / Ellipse, Triangle, Rectangle)
  const closeThreshold = Math.max(30, bounds.diag * 0.3);
  const isClosed =
    directDist <= closeThreshold &&
    bounds.width >= 16 &&
    bounds.height >= 16 &&
    totalLen >= bounds.diag * 1.45;

  if (!isClosed) return null;

  const rx = bounds.width * 0.5;
  const ry = bounds.height * 0.5;
  const cx = bounds.cx;
  const cy = bounds.cy;

  // 3a. Evaluate Ellipse / Circle radial fit error (normalized to bbox diag)
  let ellipseRadialErrSq = 0;
  for (const p of pts) {
    const nx = (p.x - cx) / rx;
    const ny = (p.y - cy) / ry;
    const r = Math.hypot(nx, ny);
    const diff = r - 1;
    ellipseRadialErrSq += diff * diff;
  }
  const ellipseRmsNorm = Math.sqrt(ellipseRadialErrSq / pts.length);
  // Approximate pixel error for fair comparison against polygon edge distances
  const ellipseAvgPxErr = ellipseRmsNorm * ((rx + ry) * 0.5);

  // 3b. Evaluate Axis-Aligned Rectangle fit error
  const rectVerts: Point2D[] = [
    { x: bounds.minX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.minY },
    { x: bounds.maxX, y: bounds.maxY },
    { x: bounds.minX, y: bounds.maxY },
  ];
  const rectAvgPxErr = meanDistanceToPolygonEdges(pts, rectVerts);
  const rectCoverage = polygonEdgeCoverage(pts, rectVerts, Math.max(14, bounds.diag * 0.14));

  // 3c. Evaluate Triangle fit error (via RDP corners + max-area inscribed triangle)
  const rdp = simplifyRDP(pts, Math.max(7, bounds.diag * 0.06));
  const rdpClean =
    rdp.length >= 2 && dist(rdp[0], rdp[rdp.length - 1]) <= Math.max(22, bounds.diag * 0.18)
      ? rdp.slice(0, -1)
      : rdp;

  const bestTriVerts =
    rdpClean.length === 3
      ? ([rdpClean[0], rdpClean[1], rdpClean[2]] as [Point2D, Point2D, Point2D])
      : findBestTriangleVertices(pts);

  let triAvgPxErr = Infinity;
  let triCoverage = 0;
  if (bestTriVerts) {
    triAvgPxErr = meanDistanceToPolygonEdges(pts, bestTriVerts);
    triCoverage = polygonEdgeCoverage(pts, bestTriVerts, Math.max(14, bounds.diag * 0.14));
  }

  // Check corner sharpness via RDP vertex count to break close ties cleanly
  const maxAllowedErr = Math.max(12, bounds.diag * 0.085);

  // Score candidates (lower error is better)
  type Candidate = { kind: 'ellipse' | 'rectangle' | 'triangle'; score: number };
  const candidates: Candidate[] = [];

  if (ellipseAvgPxErr <= maxAllowedErr * 1.15 && ellipseRmsNorm <= 0.24) {
    // Slight preference for ellipse when RDP produces >= 5 smooth segments
    const bonus = rdpClean.length >= 5 ? 0.88 : 1.05;
    candidates.push({ kind: 'ellipse', score: ellipseAvgPxErr * bonus });
  }

  if (rectAvgPxErr <= maxAllowedErr && rectCoverage >= 0.75) {
    // Slight preference for rectangle when RDP produces 4 clear corners
    const bonus = rdpClean.length === 4 ? 0.86 : 1.0;
    candidates.push({ kind: 'rectangle', score: rectAvgPxErr * bonus });
  }

  if (bestTriVerts && triAvgPxErr <= maxAllowedErr && triCoverage >= 0.99) {
    // Check that triangle isn't degenerate (every side >= 20% of diag)
    const s1 = dist(bestTriVerts[0], bestTriVerts[1]);
    const s2 = dist(bestTriVerts[1], bestTriVerts[2]);
    const s3 = dist(bestTriVerts[2], bestTriVerts[0]);
    const minSide = Math.min(s1, s2, s3);
    if (minSide >= bounds.diag * 0.22) {
      const bonus = rdpClean.length === 3 ? 0.84 : 1.02;
      candidates.push({ kind: 'triangle', score: triAvgPxErr * bonus });
    }
  }

  if (candidates.length === 0) return null;
  candidates.sort((a, b) => a.score - b.score);
  const winner = candidates[0].kind;

  if (winner === 'rectangle') {
    // Snap near-squares cleanly if aspect ratio is within 10%
    let minX = bounds.minX;
    let minY = bounds.minY;
    let maxX = bounds.maxX;
    let maxY = bounds.maxY;
    const aspect = Math.min(bounds.width, bounds.height) / Math.max(bounds.width, bounds.height);
    if (aspect >= 0.9) {
      const side = (bounds.width + bounds.height) * 0.5;
      minX = cx - side * 0.5;
      maxX = cx + side * 0.5;
      minY = cy - side * 0.5;
      maxY = cy + side * 0.5;
    }

    // Pick the corner closest to the current held stylus tip as the live drag corner,
    // and anchor the diagonally opposite corner so live dragging feels immediate and natural!
    const corners: Point2D[] = [
      { x: minX, y: minY },
      { x: maxX, y: minY },
      { x: maxX, y: maxY },
      { x: minX, y: maxY },
    ];
    let nearestIdx = 2;
    let nearestD = Infinity;
    for (let i = 0; i < 4; i++) {
      const d = dist(end, corners[i]);
      if (d < nearestD) {
        nearestD = d;
        nearestIdx = i;
      }
    }
    const oppositeIdx = (nearestIdx + 2) % 4;
    return {
      kind: 'rectangle',
      anchor: corners[oppositeIdx],
      corner: corners[nearestIdx],
    };
  }

  if (winner === 'triangle' && bestTriVerts) {
    const centroid: Point2D = {
      x: (bestTriVerts[0].x + bestTriVerts[1].x + bestTriVerts[2].x) / 3,
      y: (bestTriVerts[0].y + bestTriVerts[1].y + bestTriVerts[2].y) / 3,
    };
    const baseOffsets: [Point2D, Point2D, Point2D] = [
      { x: bestTriVerts[0].x - centroid.x, y: bestTriVerts[0].y - centroid.y },
      { x: bestTriVerts[1].x - centroid.x, y: bestTriVerts[1].y - centroid.y },
      { x: bestTriVerts[2].x - centroid.x, y: bestTriVerts[2].y - centroid.y },
    ];
    const handleDist = Math.max(12, dist(centroid, end));
    const handleAngle = Math.atan2(end.y - centroid.y, end.x - centroid.x);

    return {
      kind: 'triangle',
      centroid,
      baseOffsets,
      initialHandleDist: handleDist,
      initialHandleAngle: handleAngle,
      scale: 1,
      rotation: 0,
      vertices: bestTriVerts,
    };
  }

  // Circle vs Ellipse
  const axisRatio = Math.min(rx, ry) / Math.max(rx, ry);
  if (axisRatio >= 0.82) {
    const radius = (rx + ry) * 0.5;
    const handleAngle = Math.atan2(end.y - cy, end.x - cx);
    return {
      kind: 'circle',
      center: { x: cx, y: cy },
      radius,
      handleAngle,
    };
  }

  return {
    kind: 'ellipse',
    center: { x: cx, y: cy },
    rx,
    ry,
    handleX: end.x,
    handleY: end.y,
  };
}

/**
 * Live endpoint / handle drag adjustment while the stylus remains pressed after snapping.
 */
export function adjustSnappedShape(
  shape: SnappedShape,
  worldX: number,
  worldY: number
): SnappedShape {
  switch (shape.kind) {
    case 'line': {
      const snappedEnd = snapEndpointAngle(shape.start, { x: worldX, y: worldY });
      return {
        ...shape,
        end: snappedEnd,
      };
    }

    case 'arrow': {
      const snappedEnd = snapEndpointAngle(shape.start, { x: worldX, y: worldY });
      return {
        ...shape,
        end: snappedEnd,
      };
    }

    case 'rectangle': {
      return {
        ...shape,
        corner: { x: worldX, y: worldY },
      };
    }

    case 'circle': {
      const nextR = Math.max(10, Math.hypot(worldX - shape.center.x, worldY - shape.center.y));
      const nextAngle = Math.atan2(worldY - shape.center.y, worldX - shape.center.x);
      return {
        ...shape,
        radius: nextR,
        handleAngle: nextAngle,
      };
    }

    case 'ellipse': {
      const nextRx = Math.max(10, Math.abs(worldX - shape.center.x));
      const nextRy = Math.max(10, Math.abs(worldY - shape.center.y));
      return {
        ...shape,
        rx: nextRx,
        ry: nextRy,
        handleX: worldX,
        handleY: worldY,
      };
    }

    case 'triangle': {
      const curDist = Math.max(10, Math.hypot(worldX - shape.centroid.x, worldY - shape.centroid.y));
      const curAngle = Math.atan2(worldY - shape.centroid.y, worldX - shape.centroid.x);
      const scale = Math.min(4, Math.max(0.25, curDist / shape.initialHandleDist));
      const rotation = curAngle - shape.initialHandleAngle;
      const cos = Math.cos(rotation);
      const sin = Math.sin(rotation);

      const vertices = shape.baseOffsets.map((off) => ({
        x: shape.centroid.x + (off.x * cos - off.y * sin) * scale,
        y: shape.centroid.y + (off.x * sin + off.y * cos) * scale,
      })) as [Point2D, Point2D, Point2D];

      return {
        ...shape,
        scale,
        rotation,
        vertices,
      };
    }
  }
}

/**
 * Subdivides a straight segment cleanly and doubles corner vertices so quadratic midpoint
 * rendering keeps razor-sharp corners and precision eraser clips cleanly anywhere along edges.
 */
function appendCrispSegment(
  out: StrokePoint[],
  a: Point2D,
  b: Point2D,
  pressure: number,
  stepPx = 6
) {
  const length = dist(a, b);
  const steps = Math.max(2, Math.ceil(length / stepPx));
  const now = performance.now();

  if (out.length === 0) {
    out.push({ x: a.x, y: a.y, pressure, t: now });
  } else {
    // Double the corner anchor so quadratic midpoint Bezier forms a sharp vertex
    out.push({ x: a.x, y: a.y, pressure, t: now });
  }

  for (let i = 1; i <= steps; i++) {
    const t = i / steps;
    out.push({
      x: a.x + (b.x - a.x) * t,
      y: a.y + (b.y - a.y) * t,
      pressure,
      t: now + i,
    });
  }
}

/**
 * Generates clean, uniform StrokePoint[] representing the snapped geometric shape.
 * 100% compatible with existing Stroke storage, inkRenderer, Lasso, Precision Eraser, and PDF exports.
 */
export function generateShapePoints(
  shape: SnappedShape,
  strokeSize = 3,
  pressure = 0.5
): StrokePoint[] {
  const out: StrokePoint[] = [];

  switch (shape.kind) {
    case 'line': {
      appendCrispSegment(out, shape.start, shape.end, pressure, 6);
      return out;
    }

    case 'arrow': {
      appendCrispSegment(out, shape.start, shape.end, pressure, 6);
      const dx = shape.end.x - shape.start.x;
      const dy = shape.end.y - shape.start.y;
      const len = Math.hypot(dx, dy);
      if (len >= 8) {
        const angle = Math.atan2(dy, dx);
        const headLen = Math.min(Math.max(12, strokeSize * 4.2), len * 0.32);
        const wingAngle = (28 * Math.PI) / 180;
        const leftBarb: Point2D = {
          x: shape.end.x - Math.cos(angle - wingAngle) * headLen,
          y: shape.end.y - Math.sin(angle - wingAngle) * headLen,
        };
        const rightBarb: Point2D = {
          x: shape.end.x - Math.cos(angle + wingAngle) * headLen,
          y: shape.end.y - Math.sin(angle + wingAngle) * headLen,
        };
        // Crisp single-stroke arrowhead barbs returning cleanly to the tip
        appendCrispSegment(out, shape.end, leftBarb, pressure, 4);
        appendCrispSegment(out, leftBarb, shape.end, pressure, 4);
        appendCrispSegment(out, shape.end, rightBarb, pressure, 4);
      }
      return out;
    }

    case 'rectangle': {
      const minX = Math.min(shape.anchor.x, shape.corner.x);
      const maxX = Math.max(shape.anchor.x, shape.corner.x);
      const minY = Math.min(shape.anchor.y, shape.corner.y);
      const maxY = Math.max(shape.anchor.y, shape.corner.y);
      const v0 = { x: minX, y: minY };
      const v1 = { x: maxX, y: minY };
      const v2 = { x: maxX, y: maxY };
      const v3 = { x: minX, y: maxY };
      appendCrispSegment(out, v0, v1, pressure, 6);
      appendCrispSegment(out, v1, v2, pressure, 6);
      appendCrispSegment(out, v2, v3, pressure, 6);
      appendCrispSegment(out, v3, v0, pressure, 6);
      // Extra anchor at closing corner for tight join
      out.push({ x: v0.x, y: v0.y, pressure, t: performance.now() });
      return out;
    }

    case 'triangle': {
      const [v0, v1, v2] = shape.vertices;
      appendCrispSegment(out, v0, v1, pressure, 6);
      appendCrispSegment(out, v1, v2, pressure, 6);
      appendCrispSegment(out, v2, v0, pressure, 6);
      out.push({ x: v0.x, y: v0.y, pressure, t: performance.now() });
      return out;
    }

    case 'circle': {
      const circumference = 2 * Math.PI * shape.radius;
      const segs = Math.max(48, Math.min(144, Math.ceil(circumference / 5)));
      const now = performance.now();
      for (let i = 0; i <= segs; i++) {
        const theta = (i / segs) * Math.PI * 2;
        out.push({
          x: shape.center.x + Math.cos(theta) * shape.radius,
          y: shape.center.y + Math.sin(theta) * shape.radius,
          pressure,
          t: now + i,
        });
      }
      // Slight overlap point so closed curve joins seamlessly
      out.push({
        x: shape.center.x + shape.radius,
        y: shape.center.y,
        pressure,
        t: now + segs + 1,
      });
      return out;
    }

    case 'ellipse': {
      const approxCircumference =
        Math.PI * (3 * (shape.rx + shape.ry) - Math.sqrt((3 * shape.rx + shape.ry) * (shape.rx + 3 * shape.ry)));
      const segs = Math.max(48, Math.min(144, Math.ceil(approxCircumference / 5)));
      const now = performance.now();
      for (let i = 0; i <= segs; i++) {
        const theta = (i / segs) * Math.PI * 2;
        out.push({
          x: shape.center.x + Math.cos(theta) * shape.rx,
          y: shape.center.y + Math.sin(theta) * shape.ry,
          pressure,
          t: now + i,
        });
      }
      out.push({
        x: shape.center.x + shape.rx,
        y: shape.center.y,
        pressure,
        t: now + segs + 1,
      });
      return out;
    }
  }
}

/**
 * Returns subtle visual handle positions to render on the active canvas while the user
 * drags to adjust endpoints/size before lifting the stylus.
 */
export function getShapeControlHandles(
  shape: SnappedShape
): Array<{ x: number; y: number; active?: boolean }> {
  switch (shape.kind) {
    case 'line':
    case 'arrow':
      return [
        { x: shape.start.x, y: shape.start.y },
        { x: shape.end.x, y: shape.end.y, active: true },
      ];
    case 'rectangle':
      return [
        { x: shape.anchor.x, y: shape.anchor.y },
        { x: shape.corner.x, y: shape.corner.y, active: true },
      ];
    case 'circle':
      return [
        { x: shape.center.x, y: shape.center.y },
        {
          x: shape.center.x + Math.cos(shape.handleAngle) * shape.radius,
          y: shape.center.y + Math.sin(shape.handleAngle) * shape.radius,
          active: true,
        },
      ];
    case 'ellipse':
      return [
        { x: shape.center.x, y: shape.center.y },
        { x: shape.handleX, y: shape.handleY, active: true },
      ];
    case 'triangle':
      return [
        { x: shape.centroid.x, y: shape.centroid.y },
        { x: shape.vertices[0].x, y: shape.vertices[0].y, active: true },
        { x: shape.vertices[1].x, y: shape.vertices[1].y },
        { x: shape.vertices[2].x, y: shape.vertices[2].y },
      ];
  }
}
