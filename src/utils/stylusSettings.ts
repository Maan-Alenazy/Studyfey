export interface StylusHandwritingSettings {
  /** Enable hardware pen pressure (with smooth velocity fallback on non-pressure inputs). */
  pressureEnabled: boolean;
  /** Pressure sensitivity curve/strength from 0 to 100 (default 50 preserves ballpoint feel). */
  pressureSensitivity: number;
  /** Real-time pointer jitter smoothing / pull-string stabilization from 0 to 100 (default 25). */
  stabilization: number;
  /** Enable post-stroke spline curve & nib taper refinement on pointerup. */
  beautificationEnabled: boolean;
  /** Post-stroke beautification intensity from 0 to 100 (default 40). */
  beautificationIntensity: number;
  /** Scratch back-and-forth over existing ink with the stylus to erase intersected strokes. */
  scribbleToErase: boolean;
}

export const STYLUS_SETTINGS_STORAGE_KEY = 'studyfey_stylus_handwriting_settings';
export const STYLUS_SETTINGS_EVENT = 'studyfey-stylus-settings-changed';

export const DEFAULT_STYLUS_SETTINGS: StylusHandwritingSettings = {
  pressureEnabled: true,
  pressureSensitivity: 50,
  stabilization: 25,
  beautificationEnabled: true,
  beautificationIntensity: 40,
  scribbleToErase: true,
};

function clampPercent(value: unknown, fallback: number): number {
  const num = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(num)) return fallback;
  return Math.min(100, Math.max(0, Math.round(num)));
}

export function loadStylusSettings(): StylusHandwritingSettings {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_STYLUS_SETTINGS };
  }
  try {
    const raw = localStorage.getItem(STYLUS_SETTINGS_STORAGE_KEY);
    if (!raw) return { ...DEFAULT_STYLUS_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<StylusHandwritingSettings>;
    return {
      pressureEnabled:
        typeof parsed.pressureEnabled === 'boolean'
          ? parsed.pressureEnabled
          : DEFAULT_STYLUS_SETTINGS.pressureEnabled,
      pressureSensitivity: clampPercent(
        parsed.pressureSensitivity,
        DEFAULT_STYLUS_SETTINGS.pressureSensitivity
      ),
      stabilization: clampPercent(
        parsed.stabilization,
        DEFAULT_STYLUS_SETTINGS.stabilization
      ),
      beautificationEnabled:
        typeof parsed.beautificationEnabled === 'boolean'
          ? parsed.beautificationEnabled
          : DEFAULT_STYLUS_SETTINGS.beautificationEnabled,
      beautificationIntensity: clampPercent(
        parsed.beautificationIntensity,
        DEFAULT_STYLUS_SETTINGS.beautificationIntensity
      ),
      scribbleToErase:
        typeof parsed.scribbleToErase === 'boolean'
          ? parsed.scribbleToErase
          : DEFAULT_STYLUS_SETTINGS.scribbleToErase,
    };
  } catch {
    return { ...DEFAULT_STYLUS_SETTINGS };
  }
}

export function saveStylusSettings(
  patch: Partial<StylusHandwritingSettings>
): StylusHandwritingSettings {
  const current = loadStylusSettings();
  const next: StylusHandwritingSettings = {
    pressureEnabled:
      typeof patch.pressureEnabled === 'boolean'
        ? patch.pressureEnabled
        : current.pressureEnabled,
    pressureSensitivity:
      patch.pressureSensitivity !== undefined
        ? clampPercent(patch.pressureSensitivity, current.pressureSensitivity)
        : current.pressureSensitivity,
    stabilization:
      patch.stabilization !== undefined
        ? clampPercent(patch.stabilization, current.stabilization)
        : current.stabilization,
    beautificationEnabled:
      typeof patch.beautificationEnabled === 'boolean'
        ? patch.beautificationEnabled
        : current.beautificationEnabled,
    beautificationIntensity:
      patch.beautificationIntensity !== undefined
        ? clampPercent(patch.beautificationIntensity, current.beautificationIntensity)
        : current.beautificationIntensity,
    scribbleToErase:
      typeof patch.scribbleToErase === 'boolean'
        ? patch.scribbleToErase
        : current.scribbleToErase,
  };

  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(STYLUS_SETTINGS_STORAGE_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(STYLUS_SETTINGS_EVENT, { detail: next }));
  }

  return next;
}

export function resetStylusSettings(): StylusHandwritingSettings {
  return saveStylusSettings({ ...DEFAULT_STYLUS_SETTINGS });
}
