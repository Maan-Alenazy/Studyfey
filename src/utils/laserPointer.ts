import type { CameraState } from './canvasGeometry';

export interface LaserPoint {
  x: number;
  y: number;
  t: number;
}

export interface LaserTrailStroke {
  points: LaserPoint[];
}

export interface LaserPointerSettings {
  color: string;
  tailEnabled: boolean;
  fadeDurationMs: number;
}

export const LASER_MIN_FADE_MS = 300;
export const LASER_MAX_FADE_MS = 3000;
export const LASER_DEFAULT_FADE_MS = 1000;
export const LASER_DEFAULT_COLOR = '#ef4444';

const LS_LASER_SETTINGS = 'studyfey_laser_pointer_settings';

export function clampLaserFadeMs(ms: number): number {
  if (!Number.isFinite(ms)) return LASER_DEFAULT_FADE_MS;
  return Math.min(LASER_MAX_FADE_MS, Math.max(LASER_MIN_FADE_MS, Math.round(ms)));
}

export function loadLaserSettings(): LaserPointerSettings {
  const fallback: LaserPointerSettings = {
    color: LASER_DEFAULT_COLOR,
    tailEnabled: true,
    fadeDurationMs: LASER_DEFAULT_FADE_MS,
  };
  if (typeof localStorage === 'undefined') return fallback;
  try {
    const raw = localStorage.getItem(LS_LASER_SETTINGS);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw);
    return {
      color: typeof parsed?.color === 'string' && parsed.color ? parsed.color : fallback.color,
      tailEnabled:
        typeof parsed?.tailEnabled === 'boolean' ? parsed.tailEnabled : fallback.tailEnabled,
      fadeDurationMs: clampLaserFadeMs(Number(parsed?.fadeDurationMs ?? fallback.fadeDurationMs)),
    };
  } catch {
    return fallback;
  }
}

export function saveLaserSettings(
  patch: Partial<LaserPointerSettings>
): LaserPointerSettings {
  const next: LaserPointerSettings = {
    ...loadLaserSettings(),
    ...patch,
  };
  next.fadeDurationMs = clampLaserFadeMs(next.fadeDurationMs);
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_LASER_SETTINGS, JSON.stringify(next));
  }
  return next;
}

function hexToRgbTuple(hex: string): { r: number; g: number; b: number } {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return {
      r: parseInt(clean.slice(0, 2), 16),
      g: parseInt(clean.slice(2, 4), 16),
      b: parseInt(clean.slice(4, 6), 16),
    };
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    return {
      r: parseInt(clean[0] + clean[0], 16),
      g: parseInt(clean[1] + clean[1], 16),
      b: parseInt(clean[2] + clean[2], 16),
    };
  }
  return { r: 239, g: 68, b: 68 };
}

function worldToScreen(pt: { x: number; y: number }, cam: CameraState): { x: number; y: number } {
  return {
    x: pt.x * cam.zoom + cam.x,
    y: pt.y * cam.zoom + cam.y,
  };
}

/**
 * Draws the bright glowing laser dot at the active pointer coordinates.
 */
function drawLaserHeadDot(
  ctx: CanvasRenderingContext2D,
  sx: number,
  sy: number,
  color: string,
  rgb: { r: number; g: number; b: number },
  radiusScale: number = 1
) {
  const outerRadius = 18 * radiusScale;
  const grad = ctx.createRadialGradient(sx, sy, 1, sx, sy, outerRadius);
  grad.addColorStop(0, 'rgba(255, 255, 255, 1)');
  grad.addColorStop(0.24, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.95)`);
  grad.addColorStop(0.55, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0.38)`);
  grad.addColorStop(1, `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, 0)`);

  ctx.save();
  ctx.fillStyle = grad;
  ctx.beginPath();
  ctx.arc(sx, sy, outerRadius, 0, Math.PI * 2);
  ctx.fill();

  // Crisp hot laser core
  ctx.shadowColor = color;
  ctx.shadowBlur = 12 * radiusScale;
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.arc(sx, sy, 3.8 * radiusScale, 0, Math.PI * 2);
  ctx.fill();
  ctx.restore();
}

export interface EphemeralLaserState {
  activePoint: { x: number; y: number } | null;
  trails: LaserTrailStroke[];
}

/**
 * Renders one animation frame of the ephemeral laser pointer canvas and prunes expired trail points.
 * Returns `true` if there is still active visual state requiring another animation frame.
 */
export function renderLaserCanvasFrame(
  ctx: CanvasRenderingContext2D,
  widthPx: number,
  heightPx: number,
  dpr: number,
  state: EphemeralLaserState,
  settings: LaserPointerSettings,
  camera: CameraState,
  now: number
): boolean {
  ctx.setTransform(1, 0, 0, 1, 0, 0);
  ctx.clearRect(0, 0, widthPx, heightPx);

  const rgb = hexToRgbTuple(settings.color);
  const fadeMs = clampLaserFadeMs(settings.fadeDurationMs);

  ctx.save();
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

  let hasRemainingVisuals = false;

  if (settings.tailEnabled) {
    // Prune expired points and render smooth tapered glowing trails
    const nextTrails: LaserTrailStroke[] = [];

    for (const trail of state.trails) {
      const alive = trail.points.filter((pt) => now - pt.t < fadeMs);
      if (alive.length === 0) continue;

      trail.points = alive;
      nextTrails.push(trail);
      hasRemainingVisuals = true;

      if (alive.length === 1) {
        const life = Math.max(0, 1 - (now - alive[0].t) / fadeMs);
        const sp = worldToScreen(alive[0], camera);
        ctx.save();
        ctx.globalAlpha = life;
        drawLaserHeadDot(ctx, sp.x, sp.y, settings.color, rgb, 0.75 + life * 0.25);
        ctx.restore();
        continue;
      }

      const screenPts = alive.map((pt) => ({
        ...worldToScreen(pt, camera),
        life: Math.max(0, 1 - (now - pt.t) / fadeMs),
      }));

      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';

      // Render tapered segments with smooth quadratic midpoints
      for (let i = 1; i < screenPts.length; i++) {
        const prev = screenPts[i - 1];
        const curr = screenPts[i];
        const next = screenPts[i + 1];

        const segProgress = i / (screenPts.length - 1);
        const life = Math.min(1, Math.max(0, (prev.life + curr.life) * 0.5));
        const taper = Math.pow(life, 1.15) * (0.25 + 0.75 * segProgress);
        if (taper <= 0.015) continue;

        const startX = i === 1 ? prev.x : (screenPts[i - 2].x + prev.x) * 0.5;
        const startY = i === 1 ? prev.y : (screenPts[i - 2].y + prev.y) * 0.5;
        const endX = next ? (curr.x + next.x) * 0.5 : curr.x;
        const endY = next ? (curr.y + next.y) * 0.5 : curr.y;

        // Outer soft neon aura
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(prev.x, prev.y, endX, endY);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(life * 0.34).toFixed(3)})`;
        ctx.lineWidth = Math.max(2, 13 * taper);
        ctx.stroke();

        // Mid saturated laser beam
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(prev.x, prev.y, endX, endY);
        ctx.strokeStyle = `rgba(${rgb.r}, ${rgb.g}, ${rgb.b}, ${(life * 0.92).toFixed(3)})`;
        ctx.lineWidth = Math.max(1.2, 6.2 * taper);
        ctx.stroke();

        // Bright white-hot inner filament
        ctx.beginPath();
        ctx.moveTo(startX, startY);
        ctx.quadraticCurveTo(prev.x, prev.y, endX, endY);
        ctx.strokeStyle = `rgba(255, 255, 255, ${(life * 0.92).toFixed(3)})`;
        ctx.lineWidth = Math.max(0.6, 2.4 * taper);
        ctx.stroke();
      }
    }

    state.trails = nextTrails;
  } else {
    // When tail is OFF, clear any lingering trails immediately
    state.trails = [];
  }

  // Always draw glowing pointer dot while pointer is actively down
  if (state.activePoint) {
    const sp = worldToScreen(state.activePoint, camera);
    drawLaserHeadDot(ctx, sp.x, sp.y, settings.color, rgb, settings.tailEnabled ? 0.95 : 1.15);
    hasRemainingVisuals = true;
  }

  ctx.restore();
  return hasRemainingVisuals;
}
