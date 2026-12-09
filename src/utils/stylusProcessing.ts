import type { StrokePoint, StrokeTool } from '../types';
import {
  DEFAULT_STYLUS_SETTINGS,
  type StylusHandwritingSettings,
} from './stylusSettings';

export interface LowLatencyContextResult {
  ctx: CanvasRenderingContext2D | null;
  isDesynchronized: boolean;
}

function isAndroidWebViewRuntime(): boolean {
  if (typeof window === 'undefined' || typeof navigator === 'undefined') return false;
  if ('StudyFeyAndroid' in window) return true;
  const ua = navigator.userAgent || '';
  return /Android/i.test(ua);
}

/**
 * Initializes a reliable hardware-accelerated 2D canvas rendering context for the active stylus overlay.
 * Avoids `desynchronized: true` on Android / Android WebView where single-buffered transparent
 * canvases suffer from mid-stroke buffer wiping, tearing, and vertical scanout artifacts.
 */
export function initLowLatencyContext(
  canvas: HTMLCanvasElement,
  allowDesynchronized = false
): LowLatencyContextResult {
  if (allowDesynchronized && !isAndroidWebViewRuntime()) {
    try {
      const lowLatencyCtx = canvas.getContext('2d', {
        desynchronized: true,
        alpha: true,
      } as CanvasRenderingContext2DSettings);

      if (lowLatencyCtx) {
        const attrs =
          typeof lowLatencyCtx.getContextAttributes === 'function'
            ? (lowLatencyCtx.getContextAttributes() as {
                desynchronized?: boolean;
                alpha?: boolean;
              } | null)
            : null;
        return {
          ctx: lowLatencyCtx,
          isDesynchronized: Boolean(attrs?.desynchronized),
        };
      }
    } catch {
      // Fall through to standard { alpha: true } context
    }
  }

  try {
    const standardCtx = canvas.getContext('2d', { alpha: true });
    if (standardCtx) {
      return { ctx: standardCtx, isDesynchronized: false };
    }
  } catch {
    // Fall through to default 2D context
  }

  return {
    ctx: canvas.getContext('2d'),
    isDesynchronized: false,
  };
}

/**
 * Safely extracts high-frequency coalesced pointer events (`e.getCoalescedEvents?.() ?? [e]`)
 * while filtering out bogus Android WebView sub-events (e.g., `(0, 0)` coordinates, NaN values,
 * or foreign `pointerId` entries) that cause disconnected vertical spikes on S-Pen drags.
 */
export function extractCoalescedPointerEvents(
  nativeEvt: PointerEvent,
  parentClientX: number,
  parentClientY: number,
  parentPointerId: number
): PointerEvent[] {
  let rawCoalesced: PointerEvent[] = [];
  try {
    if (typeof nativeEvt.getCoalescedEvents === 'function') {
      rawCoalesced = nativeEvt.getCoalescedEvents() || [];
    }
  } catch {
    rawCoalesced = [];
  }

  if (rawCoalesced.length === 0) {
    return [nativeEvt];
  }

  const parentFarFromOrigin =
    Math.abs(parentClientX) > 4 || Math.abs(parentClientY) > 4;
  const valid: PointerEvent[] = [];

  for (const evt of rawCoalesced) {
    if (!evt) continue;
    if (!Number.isFinite(evt.clientX) || !Number.isFinite(evt.clientY)) continue;
    // Reject Android WebView / S-Pen coalesced sub-events that sporadically report (0, 0)
    if (evt.clientX === 0 && evt.clientY === 0 && parentFarFromOrigin) continue;
    // Reject sub-events belonging to a different active pointer (allow 0 because some WebViews omit pointerId on coalesced events)
    if (
      typeof evt.pointerId === 'number' &&
      evt.pointerId !== 0 &&
      evt.pointerId !== parentPointerId
    ) {
      continue;
    }
    valid.push(evt);
  }

  if (valid.length === 0) {
    return [nativeEvt];
  }

  // Ensure the final parent event coordinate is always included so the stroke tip never lags behind
  const last = valid[valid.length - 1];
  if (
    Number.isFinite(parentClientX) &&
    Number.isFinite(parentClientY) &&
    Math.hypot(parentClientX - last.clientX, parentClientY - last.clientY) > 1
  ) {
    valid.push(nativeEvt);
  }

  return valid;
}

/**
 * Computes effective stroke pressure in [0.08, 1.0]:
 * - Uses true hardware pen pressure when `pointerType === 'pen'` and pressure != 0.5.
 * - Falls back smoothly to velocity-based modulation for non-pressure inputs
 *   (mouse, finger, or flat-0.5 styluses).
 * - Scales dynamic range by `settings.pressureSensitivity` (0..100).
 */
export function resolveEffectivePressure(
  rawPressure: number | undefined,
  pointerType: string,
  worldX: number,
  worldY: number,
  timestamp: number,
  prevPoint: StrokePoint | undefined,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS
): number {
  if (!settings.pressureEnabled || settings.pressureSensitivity <= 0) {
    return 0.5;
  }

  const strength = Math.min(1, Math.max(0, settings.pressureSensitivity / 100));
  const hasRealHardwarePressure =
    pointerType === 'pen' &&
    typeof rawPressure === 'number' &&
    rawPressure > 0 &&
    Math.abs(rawPressure - 0.5) > 0.002;

  let basePressure = 0.5;
  if (hasRealHardwarePressure) {
    // Apply a subtle ergonomic response curve so light touches register smoothly
    const clamped = Math.min(1, Math.max(0.05, rawPressure));
    const gamma = 1.15 - strength * 0.45; // 1.15 at low -> 0.70 at high sensitivity
    basePressure = Math.pow(clamped, gamma);
  } else if (prevPoint) {
    // Smooth velocity-based fallback for touch/mouse or flat-0.5 styluses
    const dist = Math.hypot(worldX - prevPoint.x, worldY - prevPoint.y);
    const dt = Math.max(1, timestamp - (prevPoint.t ?? timestamp - 8));
    const vel = Math.min(3.2, dist / dt); // world px / ms
    // Slower strokes -> slightly fuller pressure (0.66), faster sweeps -> sleeker (0.34)
    const velocityPressure = Math.min(0.76, Math.max(0.24, 0.68 - vel * 0.14));
    basePressure = prevPoint.pressure * 0.65 + velocityPressure * 0.35;
  }

  // Blend around neutral 0.5 proportional to configured sensitivity strength
  const modulated = 0.5 + (basePressure - 0.5) * (0.4 + strength * 1.15);
  return Math.min(1, Math.max(0.08, modulated));
}

/**
 * Lightweight real-time coordinate & pressure stabilization (EMA + subtle pull-string)
 * applied during `pointermove` without introducing perceptible lag at low/medium settings.
 */
export function stabilizeIncomingPoint(
  prev: StrokePoint | undefined,
  raw: StrokePoint,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS
): StrokePoint {
  if (!prev) return raw;

  const stab = Math.min(1, Math.max(0, settings.stabilization / 100));
  if (stab <= 0.01) {
    return raw;
  }

  const dx = raw.x - prev.x;
  const dy = raw.y - prev.y;
  const dist = Math.hypot(dx, dy);

  // Pull-string deadzone for high stabilization removes micro hand tremor completely
  const pullRadius = stab > 0.2 ? (stab - 0.2) * 3.8 : 0;
  let targetX = raw.x;
  let targetY = raw.y;
  if (pullRadius > 0.25 && dist > 0.001) {
    if (dist <= pullRadius) {
      // Keep position anchored inside pull-string micro-radius while updating pressure gently
      return {
        x: prev.x + dx * 0.12,
        y: prev.y + dy * 0.12,
        pressure: prev.pressure + (raw.pressure - prev.pressure) * 0.35,
        t: raw.t,
        tiltX: raw.tiltX,
        tiltY: raw.tiltY,
      };
    }
    const pullFactor = (dist - pullRadius) / dist;
    targetX = prev.x + dx * pullFactor;
    targetY = prev.y + dy * pullFactor;
  }

  // Adaptive EMA: snappy during fast sweeps, steadier during slow fine handwriting
  const minAlpha = Math.max(0.14, 0.72 - stab * 0.56);
  const fastAlpha = Math.max(0.42, 0.96 - stab * 0.44);
  const speedBlend = Math.min(1, dist / 18);
  const posAlpha = minAlpha + (fastAlpha - minAlpha) * speedBlend;
  const pressureAlpha = Math.max(0.22, 0.46 - stab * 0.18);

  return {
    x: prev.x + (targetX - prev.x) * posAlpha,
    y: prev.y + (targetY - prev.y) * posAlpha,
    pressure: prev.pressure + (raw.pressure - prev.pressure) * pressureAlpha,
    t: raw.t,
    tiltX: raw.tiltX,
    tiltY: raw.tiltY,
  };
}

/**
 * Single Chaikin corner-cutting refinement pass that preserves exact start & end
 * endpoints so quick handwriting stays anchored and never drifts.
 */
function chaikinPass(points: StrokePoint[], ratio: number): StrokePoint[] {
  const n = points.length;
  if (n < 3) return points;

  const r = Math.min(0.25, Math.max(0.05, ratio));
  const out: StrokePoint[] = [points[0]];

  for (let i = 0; i < n - 1; i++) {
    const a = points[i];
    const b = points[i + 1];

    if (i > 0) {
      out.push({
        x: a.x * (1 - r) + b.x * r,
        y: a.y * (1 - r) + b.y * r,
        pressure: a.pressure * (1 - r) + b.pressure * r,
        t: a.t !== undefined && b.t !== undefined ? a.t + (b.t - a.t) * r : b.t,
        tiltX: a.tiltX,
        tiltY: a.tiltY,
      });
    }
    if (i < n - 2) {
      out.push({
        x: a.x * r + b.x * (1 - r),
        y: a.y * r + b.y * (1 - r),
        pressure: a.pressure * r + b.pressure * (1 - r),
        t: a.t !== undefined && b.t !== undefined ? a.t + (b.t - a.t) * (1 - r) : b.t,
        tiltX: b.tiltX,
        tiltY: b.tiltY,
      });
    }
  }

  out.push(points[n - 1]);
  return out;
}

/**
 * Light distance-based point decimation to keep IndexedDB stroke payloads compact
 * after spline refinement without losing fine curves.
 */
function compactStrokePoints(points: StrokePoint[], minSpacing: number): StrokePoint[] {
  if (points.length <= 4) return points;
  const result: StrokePoint[] = [points[0]];
  let last = points[0];

  for (let i = 1; i < points.length - 1; i++) {
    const p = points[i];
    if (Math.hypot(p.x - last.x, p.y - last.y) >= minSpacing) {
      result.push(p);
      last = p;
    }
  }
  result.push(points[points.length - 1]);
  return result;
}

/**
 * Post-stroke Handwriting Beautification run once on `pointerup` before saving to
 * the static base canvas & IndexedDB:
 * - Fast Chaikin corner-smoothing pass proportional to `beautificationIntensity`
 * - Clean entry & exit nib tapering via smooth pressure shaping
 * - Preserves the exact `StrokePoint` schema for 100% IndexedDB & PDF/PNG export compatibility
 */
export function beautifyCompletedStroke(
  points: StrokePoint[],
  tool: StrokeTool,
  settings: StylusHandwritingSettings = DEFAULT_STYLUS_SETTINGS
): StrokePoint[] {
  if (
    !settings.beautificationEnabled ||
    settings.beautificationIntensity <= 0 ||
    tool === 'eraser' ||
    tool === 'highlighter' ||
    points.length < 4
  ) {
    return points;
  }

  const intensity = Math.min(1, Math.max(0, settings.beautificationIntensity / 100));

  // 1. Pre-compact tightly clustered raw points so Chaikin smooths actual handwriting contours
  let refined = compactStrokePoints(points, 1.1 + intensity * 1.4);
  if (refined.length < 3) return points;

  // 2. Chaikin spline smoothing pass (1 pass for <= 60%, 2 passes for higher intensity)
  const ratio = 0.14 + intensity * 0.11; // 0.14 .. 0.25
  refined = chaikinPass(refined, ratio);
  if (intensity >= 0.6 && refined.length < 220) {
    refined = chaikinPass(refined, 0.16 + (intensity - 0.6) * 0.2);
  }

  // Keep point count clean and fast for storage/redraw
  if (refined.length > 260) {
    refined = compactStrokePoints(refined, 1.6);
  }

  // 3. Clean entry & exit nib tapering (smoothly narrows start/end pressure while keeping center natural)
  const n = refined.length;
  const startTaperCount = Math.min(Math.floor(n / 3), Math.max(2, Math.round(2 + intensity * 2)));
  const endTaperCount = Math.min(Math.floor(n / 3), Math.max(2, Math.round(3 + intensity * 3)));
  const taperDepth = 0.22 + intensity * 0.48; // how sharply tips taper (0.22..0.70)

  const tapered = refined.map((pt, idx) => {
    let factor = 1;
    if (idx < startTaperCount) {
      const t = idx / Math.max(1, startTaperCount);
      factor = Math.min(factor, 1 - taperDepth * (1 - t) * (1 - t));
    }
    const fromEnd = n - 1 - idx;
    if (fromEnd < endTaperCount) {
      const t = fromEnd / Math.max(1, endTaperCount);
      factor = Math.min(factor, 1 - taperDepth * (1 - t) * (1 - t));
    }
    if (factor === 1) return pt;
    return {
      ...pt,
      pressure: Math.max(0.08, Math.min(1, (pt.pressure || 0.5) * factor)),
    };
  });

  return tapered;
}
