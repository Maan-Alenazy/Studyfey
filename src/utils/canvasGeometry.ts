import type { Stroke } from '../types';

export interface CameraState {
  x: number;
  y: number;
  zoom: number;
}

export interface BoundingBox {
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
}

const strokeBBoxCache = new WeakMap<Stroke, BoundingBox>();

export function getStrokeBoundingBox(stroke: Stroke): BoundingBox {
  const cached = strokeBBoxCache.get(stroke);
  if (cached) return cached;

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;

  for (const pt of stroke.points) {
    if (pt.x < minX) minX = pt.x;
    if (pt.y < minY) minY = pt.y;
    if (pt.x > maxX) maxX = pt.x;
    if (pt.y > maxY) maxY = pt.y;
  }

  // Expand by maximum stroke radius so thick highlighters/fountain pens/erasers aren't culled early
  const pad =
    stroke.tool === 'eraser'
      ? stroke.size * 5.5
      : stroke.tool === 'highlighter'
      ? stroke.size * 4.5
      : stroke.tool === 'fountain'
      ? stroke.size * 2.5
      : stroke.size * 2;

  const bbox: BoundingBox = {
    minX: minX - pad,
    minY: minY - pad,
    maxX: maxX + pad,
    maxY: maxY + pad,
  };
  strokeBBoxCache.set(stroke, bbox);
  return bbox;
}

export function getViewportBounds(
  viewportWidth: number,
  viewportHeight: number,
  camera: CameraState
): BoundingBox {
  const invZoom = 1 / (camera.zoom || 1);
  return {
    minX: -camera.x * invZoom,
    minY: -camera.y * invZoom,
    maxX: (-camera.x + viewportWidth) * invZoom,
    maxY: (-camera.y + viewportHeight) * invZoom,
  };
}

export function intersectsBoundingBox(a: BoundingBox, b: BoundingBox): boolean {
  return a.maxX >= b.minX && a.minX <= b.maxX && a.maxY >= b.minY && a.minY <= b.maxY;
}

export function screenToWorld(
  screenX: number,
  screenY: number,
  camera: CameraState
): { x: number; y: number } {
  return {
    x: (screenX - camera.x) / camera.zoom,
    y: (screenY - camera.y) / camera.zoom,
  };
}
