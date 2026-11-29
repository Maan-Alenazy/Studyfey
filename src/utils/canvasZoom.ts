import type { NoteCanvasMode, NotePageSize } from '../types';
import { PAGE_DIMENSIONS } from './noteDefaults';
import { screenToWorld, type CameraState } from './canvasGeometry';

export const LS_CENTER_LOCK_ZOOM = 'studyfey_center_lock_zoom';
export const STYLUS_ZOOM_SETTINGS_EVENT = 'studyfey-stylus-zoom-settings-changed';

export const MIN_CANVAS_ZOOM = 0.35;
export const MAX_CANVAS_ZOOM = 4;

export function loadCenterLockZoom(): boolean {
  if (typeof localStorage === 'undefined') return false;
  return localStorage.getItem(LS_CENTER_LOCK_ZOOM) === 'true';
}

export function saveCenterLockZoom(enabled: boolean): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_CENTER_LOCK_ZOOM, String(enabled));
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STYLUS_ZOOM_SETTINGS_EVENT));
  }
}

export function clampCanvasZoom(zoom: number): number {
  return Math.min(MAX_CANVAS_ZOOM, Math.max(MIN_CANVAS_ZOOM, zoom));
}

/**
 * Computes the horizontal translation that locks the page to the horizontal center
 * of the viewport: translateX = viewportWidth / 2 - (pageWidth * scale) / 2.
 */
export function computeCenteredTranslateX(
  viewportWidth: number,
  pageWidth: number,
  scale: number
): number {
  return viewportWidth / 2 - (pageWidth * scale) / 2;
}

/**
 * Resolves the effective page width used for horizontal center-locking.
 * In paged mode, uses the actual sheet width (A4 / Letter / Wide).
 * In infinite mode, uses the viewport width so zoom=1 aligns at x=0 and scales symmetrically around center.
 */
export function getReferencePageWidth(
  canvasMode: NoteCanvasMode,
  pageSize: NotePageSize,
  viewportWidth: number
): number {
  if (canvasMode === 'paged') {
    return (PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4).width;
  }
  return Math.max(1, viewportWidth);
}

/**
 * Enforces horizontal center-lock on any camera update when the setting is active.
 */
export function applyCenterLockToCamera(
  camera: CameraState,
  options: {
    centerLockEnabled: boolean;
    viewportWidth: number;
    pageWidth: number;
  }
): CameraState {
  if (!options.centerLockEnabled) return camera;
  return {
    ...camera,
    x: computeCenteredTranslateX(options.viewportWidth, options.pageWidth, camera.zoom),
  };
}

/**
 * Computes the next camera state for zoom buttons, mouse wheel zoom, or pinch zoom,
 * locking horizontal translation to page center when center-lock is enabled.
 */
export function computeZoomedCamera(
  current: CameraState,
  nextZoomRaw: number,
  options: {
    focalScreenX: number;
    focalScreenY: number;
    viewportWidth: number;
    pageWidth: number;
    centerLockEnabled: boolean;
  }
): CameraState {
  const nextZoom = clampCanvasZoom(nextZoomRaw);
  const focalWorld = screenToWorld(options.focalScreenX, options.focalScreenY, current);
  const nextY = options.focalScreenY - focalWorld.y * nextZoom;
  const nextX = options.centerLockEnabled
    ? computeCenteredTranslateX(options.viewportWidth, options.pageWidth, nextZoom)
    : options.focalScreenX - focalWorld.x * nextZoom;

  return {
    x: nextX,
    y: nextY,
    zoom: nextZoom,
  };
}
