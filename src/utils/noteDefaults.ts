import type {
  NoteCanvasMode,
  NotePageBackground,
  NotePageSize,
  NotePaperType,
} from '../types';

export interface NoteCreationDefaults {
  canvasMode: NoteCanvasMode;
  paperType: NotePaperType;
  pageSize: NotePageSize;
  pageBackground: NotePageBackground;
  initialPageCount: number;
}

const LS_NOTE_DEFAULTS = 'studyfey_note_defaults';

export const DEFAULT_NOTE_DEFAULTS: NoteCreationDefaults = {
  canvasMode: 'paged',
  paperType: 'grid',
  pageSize: 'a4',
  pageBackground: 'dark',
  initialPageCount: 1,
};

export const PAGE_DIMENSIONS: Record<
  NotePageSize,
  { width: number; height: number; label: string; shortLabel: string }
> = {
  a4: { width: 794, height: 1123, label: 'A4 Portrait', shortLabel: 'A4' },
  letter: { width: 816, height: 1056, label: 'US Letter', shortLabel: 'Letter' },
  wide: { width: 1120, height: 700, label: '16:10 Widescreen', shortLabel: 'Wide' },
};

export const PAGE_GAP = 40;
export const PAGE_TOP_MARGIN = 36;

export function getPageRect(pageIndex: number, pageSize: NotePageSize) {
  const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
  return {
    x: 0,
    y: PAGE_TOP_MARGIN + pageIndex * (dim.height + PAGE_GAP),
    width: dim.width,
    height: dim.height,
  };
}

export function getPageBackgroundColors(bg: NotePageBackground): {
  fill: string;
  line: string;
  border: string;
  label: string;
  textMuted: string;
} {
  switch (bg) {
    case 'paper':
      return {
        fill: '#ffffff',
        line: '#cbd5e1',
        border: '#94a3b8',
        label: 'White Paper',
        textMuted: '#64748b',
      };
    case 'cream':
      return {
        fill: '#fbf5e6',
        line: '#dfd2b5',
        border: '#c7b58e',
        label: 'Warm Cream',
        textMuted: '#786646',
      };
    case 'dark':
    default:
      return {
        fill: '#111116',
        line: '#27272f',
        border: '#32323d',
        label: 'OLED Dark',
        textMuted: '#71717a',
      };
  }
}

export function loadNoteDefaults(): NoteCreationDefaults {
  if (typeof localStorage === 'undefined') return { ...DEFAULT_NOTE_DEFAULTS };
  try {
    const raw = localStorage.getItem(LS_NOTE_DEFAULTS);
    if (!raw) return { ...DEFAULT_NOTE_DEFAULTS };
    const parsed = JSON.parse(raw);
    return {
      ...DEFAULT_NOTE_DEFAULTS,
      ...(parsed && typeof parsed === 'object' ? parsed : {}),
    };
  } catch {
    return { ...DEFAULT_NOTE_DEFAULTS };
  }
}

export function saveNoteDefaults(
  patch: Partial<NoteCreationDefaults>
): NoteCreationDefaults {
  const next: NoteCreationDefaults = {
    ...loadNoteDefaults(),
    ...patch,
  };
  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_NOTE_DEFAULTS, JSON.stringify(next));
  }
  return next;
}
