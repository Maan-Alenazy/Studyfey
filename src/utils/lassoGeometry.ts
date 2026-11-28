import type { NotePageSize, Stroke } from '../types';
import { getStrokeBoundingBox, type BoundingBox } from './canvasGeometry';
import { getPageRect } from './noteDefaults';

export interface PageRect {
  index: number;
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Returns the page rectangle containing (worldX, worldY), or null if outside all pages.
 */
export function findContainingPageRect(
  worldX: number,
  worldY: number,
  pageCount: number,
  pageSize: NotePageSize
): PageRect | null {
  const safeCount = Math.max(1, pageCount || 1);
  for (let i = 0; i < safeCount; i++) {
    const rect = getPageRect(i, pageSize);
    if (
      worldX >= rect.x &&
      worldX <= rect.x + rect.width &&
      worldY >= rect.y &&
      worldY <= rect.y + rect.height
    ) {
      return { index: i, ...rect };
    }
  }
  return null;
}

/**
 * Clamps a world-space point strictly inside a page rectangle.
 */
export function clampPointToRect(
  x: number,
  y: number,
  rect: { x: number; y: number; width: number; height: number },
  inset = 1
): { x: number; y: number } {
  return {
    x: Math.min(rect.x + rect.width - inset, Math.max(rect.x + inset, x)),
    y: Math.min(rect.y + rect.height - inset, Math.max(rect.y + inset, y)),
  };
}

/**
 * Shortest Euclidean distance from point (px, py) to line segment (x1, y1)-(x2, y2).
 */
export function distancePointToSegment(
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
    return Math.hypot(px - x1, py - y1);
  }
  const t = Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  const projX = x1 + t * dx;
  const projY = y1 + t * dy;
  return Math.hypot(px - projX, py - projY);
}

/**
 * Tests whether a stroke eraser sweep segment intersects a stroke.
 */
export function doesSegmentIntersectStroke(
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke: Stroke,
  eraserRadius: number
): boolean {
  if (!stroke.points || stroke.points.length === 0) return false;
  if (stroke.tool === 'eraser') return false;

  const strokeRadius =
    stroke.tool === 'highlighter'
      ? stroke.size * 2.5
      : stroke.tool === 'fountain'
      ? stroke.size * 1.15
      : stroke.size * 0.85;
  const threshold = Math.max(8, eraserRadius + strokeRadius);

  // Fast bounding-box reject
  const bbox = getStrokeBoundingBox(stroke);
  const segMinX = Math.min(x1, x2) - threshold;
  const segMaxX = Math.max(x1, x2) + threshold;
  const segMinY = Math.min(y1, y2) - threshold;
  const segMaxY = Math.max(y1, y2) + threshold;
  if (
    bbox.maxX < segMinX ||
    bbox.minX > segMaxX ||
    bbox.maxY < segMinY ||
    bbox.minY > segMaxY
  ) {
    return false;
  }

  const pts = stroke.points;
  for (let i = 0; i < pts.length; i++) {
    const p = pts[i];
    if (distancePointToSegment(p.x, p.y, x1, y1, x2, y2) <= threshold) {
      return true;
    }
    if (i > 0) {
      const prev = pts[i - 1];
      // Also check midpoint for long fast segments
      const mx = (prev.x + p.x) * 0.5;
      const my = (prev.y + p.y) * 0.5;
      if (distancePointToSegment(mx, my, x1, y1, x2, y2) <= threshold) {
        return true;
      }
      // Check if either endpoint of eraser sweep is close to stroke segment
      if (
        distancePointToSegment(x2, y2, prev.x, prev.y, p.x, p.y) <= threshold
      ) {
        return true;
      }
    }
  }
  return false;
}

/**
 * Ray-casting point-in-polygon test.
 */
export function isPointInPolygon(
  x: number,
  y: number,
  polygon: Array<{ x: number; y: number }>
): boolean {
  if (polygon.length < 3) return false;
  let inside = false;
  for (let i = 0, j = polygon.length - 1; i < polygon.length; j = i++) {
    const xi = polygon[i].x;
    const yi = polygon[i].y;
    const xj = polygon[j].x;
    const yj = polygon[j].y;

    const intersect =
      yi > y !== yj > y &&
      x < ((xj - xi) * (y - yi)) / (yj - yi + 1e-9) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

/**
 * Returns true if a stroke falls inside a drawn lasso polygon (StarNote-style forgiving selection).
 */
export function isStrokeSelectedByLasso(
  stroke: Stroke,
  polygon: Array<{ x: number; y: number }>
): boolean {
  if (stroke.tool === 'eraser' || !stroke.points || stroke.points.length === 0) {
    return false;
  }
  if (polygon.length < 3) return false;

  // Quick polygon bbox pre-check
  let pMinX = Infinity;
  let pMinY = Infinity;
  let pMaxX = -Infinity;
  let pMaxY = -Infinity;
  for (const pt of polygon) {
    if (pt.x < pMinX) pMinX = pt.x;
    if (pt.y < pMinY) pMinY = pt.y;
    if (pt.x > pMaxX) pMaxX = pt.x;
    if (pt.y > pMaxY) pMaxY = pt.y;
  }

  const sBox = getStrokeBoundingBox(stroke);
  if (
    sBox.maxX < pMinX ||
    sBox.minX > pMaxX ||
    sBox.maxY < pMinY ||
    sBox.minY > pMaxY
  ) {
    return false;
  }

  let insideCount = 0;
  let sumX = 0;
  let sumY = 0;
  const step = stroke.points.length > 60 ? 2 : 1;
  let sampled = 0;

  for (let i = 0; i < stroke.points.length; i += step) {
    const pt = stroke.points[i];
    sumX += pt.x;
    sumY += pt.y;
    sampled++;
    if (isPointInPolygon(pt.x, pt.y, polygon)) {
      insideCount++;
    }
  }

  if (sampled === 0) return false;
  // Select if centroid is inside OR at least 35% of sampled points are inside
  if (insideCount / sampled >= 0.35) return true;
  return isPointInPolygon(sumX / sampled, sumY / sampled, polygon);
}

/**
 * Computes combined world-space bounding box of selected stroke IDs.
 */
export function getStrokesSelectionBounds(
  strokes: Stroke[],
  selectedIds: Set<string>
): BoundingBox | null {
  if (selectedIds.size === 0) return null;
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  let found = false;

  for (const s of strokes) {
    if (!selectedIds.has(s.id)) continue;
    const b = getStrokeBoundingBox(s);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
    found = true;
  }

  if (!found) return null;
  return {
    minX: minX - 6,
    minY: minY - 6,
    maxX: maxX + 6,
    maxY: maxY + 6,
  };
}

/**
 * Returns a new Stroke translated by (dx, dy) in world coordinates (invalidating WeakMap bbox cache).
 */
export function translateStroke(stroke: Stroke, dx: number, dy: number): Stroke {
  return {
    ...stroke,
    points: stroke.points.map((pt) => ({
      ...pt,
      x: pt.x + dx,
      y: pt.y + dy,
    })),
  };
}
