import type { NotePageBackground, StrokeTool } from '../types';

export type PaperThemeId = 'dark' | 'light' | 'sepia';

export interface PaperThemeDefinition {
  id: PaperThemeId;
  storedValue: NotePageBackground;
  label: string;
  fill: string;
  line: string;
  dot: string;
  marginLine: string;
  border: string;
  textMuted: string;
  isLightSurface: boolean;
}

export const PAPER_THEMES: Record<PaperThemeId, PaperThemeDefinition> = {
  dark: {
    id: 'dark',
    storedValue: 'dark',
    label: 'Dark',
    fill: '#14161A',
    line: '#262A33',
    dot: '#3B4150',
    marginLine: 'rgba(244, 63, 94, 0.28)',
    border: '#323744',
    textMuted: '#8B92A5',
    isLightSurface: false,
  },
  light: {
    id: 'light',
    storedValue: 'light',
    label: 'Light',
    fill: '#FFFFFF',
    line: '#CBD5E1',
    dot: '#94A3B8',
    marginLine: 'rgba(244, 63, 94, 0.35)',
    border: '#94A3B8',
    textMuted: '#64748B',
    isLightSurface: true,
  },
  sepia: {
    id: 'sepia',
    storedValue: 'sepia',
    label: 'Sepia',
    fill: '#F4ECD8',
    line: '#DFD2B5',
    dot: '#C2B18C',
    marginLine: 'rgba(225, 29, 72, 0.28)',
    border: '#C7B58E',
    textMuted: '#786646',
    isLightSurface: true,
  },
};

export const PAPER_THEME_LIST: PaperThemeDefinition[] = [
  PAPER_THEMES.dark,
  PAPER_THEMES.light,
  PAPER_THEMES.sepia,
];

/**
 * Maps legacy ('paper' | 'cream' | 'dark') and modern ('light' | 'sepia' | 'dark')
 * stored NotePageBackground values cleanly without altering IndexedDB records.
 */
export function normalizePaperTheme(bg?: NotePageBackground | string): PaperThemeId {
  if (bg === 'light' || bg === 'paper') return 'light';
  if (bg === 'sepia' || bg === 'cream') return 'sepia';
  return 'dark';
}

export function getPaperThemeDefinition(bg?: NotePageBackground | string): PaperThemeDefinition {
  return PAPER_THEMES[normalizePaperTheme(bg)];
}

const LS_AUTO_INVERT_INK = 'studyfey_auto_invert_default_ink';
export const PAPER_SETTINGS_EVENT = 'studyfey-paper-settings-changed';

export function loadAutoInvertInk(): boolean {
  if (typeof localStorage === 'undefined') return true;
  const raw = localStorage.getItem(LS_AUTO_INVERT_INK);
  return raw !== 'false';
}

export function saveAutoInvertInk(enabled: boolean): void {
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_AUTO_INVERT_INK, String(enabled));
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(PAPER_SETTINGS_EVENT));
  }
}

function parseHexColor(hex: string): { r: number; g: number; b: number } | null {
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
  return null;
}

function rgbToHslNormalized(r: number, g: number, b: number): { s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  const l = (max + min) / 2;
  if (max === min) {
    return { s: 0, l };
  }
  const d = max - min;
  const s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
  return { s, l };
}

/**
 * Checks whether a color is a neutral near-white default ink (e.g. #ffffff, #fafafa, #f4f4f5).
 */
export function isDefaultLightInkColor(hex: string): boolean {
  const rgb = parseHexColor(hex);
  if (!rgb) return false;
  const { s, l } = rgbToHslNormalized(rgb.r, rgb.g, rgb.b);
  return s <= 0.14 && l >= 0.86;
}

/**
 * Checks whether a color is a neutral near-black default ink (e.g. #000000, #111116, #18181b).
 */
export function isDefaultDarkInkColor(hex: string): boolean {
  const rgb = parseHexColor(hex);
  if (!rgb) return false;
  const { s, l } = rgbToHslNormalized(rgb.r, rgb.g, rgb.b);
  return s <= 0.18 && l <= 0.2;
}

/**
 * Non-destructively maps default black/white ink colors for readability against the
 * active paper theme while leaving all custom colored inks untouched.
 * Never mutates persisted strokes in IndexedDB.
 */
export function resolveInkColorForPaper(
  color: string,
  paperBg: NotePageBackground | string | undefined,
  autoInvertEnabled: boolean,
  tool?: StrokeTool
): string {
  if (!autoInvertEnabled) return color;
  if (tool === 'highlighter' || tool === 'eraser') return color;

  const theme = getPaperThemeDefinition(paperBg);
  if (theme.isLightSurface && isDefaultLightInkColor(color)) {
    return theme.id === 'sepia' ? '#231C14' : '#18181B';
  }
  if (!theme.isLightSurface && isDefaultDarkInkColor(color)) {
    return '#FAFAFA';
  }
  return color;
}
