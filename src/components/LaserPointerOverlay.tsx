import React, { useRef, useEffect, useImperativeHandle, forwardRef, useCallback } from 'react';
import type { CameraState } from '../utils/canvasGeometry';
import {
  renderLaserCanvasFrame,
  type EphemeralLaserState,
  type LaserPointerSettings,
  type LaserTrailStroke,
} from '../utils/laserPointer';

export interface LaserOverlayHandle {
  beginPointer: (worldX: number, worldY: number) => void;
  movePointer: (worldX: number, worldY: number) => void;
  endPointer: () => void;
  clear: () => void;
}

interface LaserPointerOverlayProps {
  settings: LaserPointerSettings;
  cameraRef: React.MutableRefObject<CameraState>;
}

/**
 * Ephemeral overlay <canvas> driven by requestAnimationFrame for the customizable Laser Pointer.
 * All laser coordinates & fading trails live strictly in memory and are never persisted to IndexedDB
 * or included in canvas/PDF exports.
 */
export const LaserPointerOverlay = forwardRef<LaserOverlayHandle, LaserPointerOverlayProps>(
  ({ settings, cameraRef }, ref) => {
    const canvasRef = useRef<HTMLCanvasElement | null>(null);
    const settingsRef = useRef<LaserPointerSettings>(settings);
    const stateRef = useRef<EphemeralLaserState>({
      activePoint: null,
      trails: [],
    });
    const activeTrailRef = useRef<LaserTrailStroke | null>(null);
    const rafIdRef = useRef<number | null>(null);

    useEffect(() => {
      settingsRef.current = settings;
      // If tail was just disabled, clear lingering trails on the next frame
      if (!settings.tailEnabled) {
        stateRef.current.trails = [];
        activeTrailRef.current = null;
      }
    }, [settings]);

    const syncCanvasSize = useCallback(() => {
      const canvas = canvasRef.current;
      if (!canvas || !canvas.parentElement) return;
      const rect = canvas.parentElement.getBoundingClientRect();
      const dpr = window.devicePixelRatio || 1;
      const nextW = Math.max(1, Math.round(rect.width * dpr));
      const nextH = Math.max(1, Math.round(rect.height * dpr));
      if (canvas.width !== nextW || canvas.height !== nextH) {
        canvas.width = nextW;
        canvas.height = nextH;
        canvas.style.width = `${rect.width}px`;
        canvas.style.height = `${rect.height}px`;
      }
    }, []);

    const tick = useCallback(() => {
      rafIdRef.current = null;
      const canvas = canvasRef.current;
      if (!canvas) return;
      syncCanvasSize();
      const ctx = canvas.getContext('2d');
      if (!ctx) return;

      const dpr = window.devicePixelRatio || 1;
      const now = performance.now();
      const hasVisuals = renderLaserCanvasFrame(
        ctx,
        canvas.width,
        canvas.height,
        dpr,
        stateRef.current,
        settingsRef.current,
        cameraRef.current,
        now
      );

      if (hasVisuals) {
        rafIdRef.current = window.requestAnimationFrame(tick);
      }
    }, [cameraRef, syncCanvasSize]);

    const ensureLoopRunning = useCallback(() => {
      if (rafIdRef.current === null) {
        rafIdRef.current = window.requestAnimationFrame(tick);
      }
    }, [tick]);

    useImperativeHandle(
      ref,
      () => ({
        beginPointer(worldX: number, worldY: number) {
          const now = performance.now();
          stateRef.current.activePoint = { x: worldX, y: worldY };
          if (settingsRef.current.tailEnabled) {
            const stroke: LaserTrailStroke = {
              points: [{ x: worldX, y: worldY, t: now }],
            };
            activeTrailRef.current = stroke;
            stateRef.current.trails.push(stroke);
          } else {
            activeTrailRef.current = null;
          }
          ensureLoopRunning();
        },
        movePointer(worldX: number, worldY: number) {
          const now = performance.now();
          stateRef.current.activePoint = { x: worldX, y: worldY };
          if (settingsRef.current.tailEnabled) {
            if (!activeTrailRef.current) {
              const stroke: LaserTrailStroke = { points: [] };
              activeTrailRef.current = stroke;
              stateRef.current.trails.push(stroke);
            }
            const pts = activeTrailRef.current.points;
            const prev = pts[pts.length - 1];
            if (!prev || Math.hypot(worldX - prev.x, worldY - prev.y) >= 1.2 || now - prev.t > 18) {
              pts.push({ x: worldX, y: worldY, t: now });
            }
          }
          ensureLoopRunning();
        },
        endPointer() {
          stateRef.current.activePoint = null;
          activeTrailRef.current = null;
          ensureLoopRunning();
        },
        clear() {
          stateRef.current.activePoint = null;
          stateRef.current.trails = [];
          activeTrailRef.current = null;
          const canvas = canvasRef.current;
          if (canvas) {
            const ctx = canvas.getContext('2d');
            if (ctx) {
              ctx.setTransform(1, 0, 0, 1, 0, 0);
              ctx.clearRect(0, 0, canvas.width, canvas.height);
            }
          }
          if (rafIdRef.current !== null) {
            window.cancelAnimationFrame(rafIdRef.current);
            rafIdRef.current = null;
          }
        },
      }),
      [ensureLoopRunning]
    );

    useEffect(() => {
      syncCanvasSize();
      const parent = canvasRef.current?.parentElement;
      let observer: ResizeObserver | null = null;
      if (parent && typeof ResizeObserver !== 'undefined') {
        observer = new ResizeObserver(() => {
          syncCanvasSize();
          if (stateRef.current.activePoint || stateRef.current.trails.length > 0) {
            ensureLoopRunning();
          }
        });
        observer.observe(parent);
      }
      return () => {
        observer?.disconnect();
        if (rafIdRef.current !== null) {
          window.cancelAnimationFrame(rafIdRef.current);
          rafIdRef.current = null;
        }
      };
    }, [ensureLoopRunning, syncCanvasSize]);

    return (
      <canvas
        ref={canvasRef}
        aria-hidden="true"
        className="pointer-events-none absolute inset-0 w-full h-full z-20"
      />
    );
  }
);

LaserPointerOverlay.displayName = 'LaserPointerOverlay';
