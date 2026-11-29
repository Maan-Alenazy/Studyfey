import type { BookNavMode } from '../types';

export interface BookNavSettings {
  booksNavMode: BookNavMode;
  notesNavMode: BookNavMode;
}

const LS_KEY = 'studyfey_book_nav_settings';
export const BOOK_NAV_SETTINGS_EVENT = 'studyfey:book-nav-settings-changed';

export const DEFAULT_BOOK_NAV_SETTINGS: BookNavSettings = {
  booksNavMode: 'horizontal', // Side scrolling default for Books
  notesNavMode: 'vertical', // Scroll down default for Notes
};

function sanitizeMode(val: unknown, fallback: BookNavMode): BookNavMode {
  if (val === 'horizontal' || val === 'vertical' || val === 'floating') {
    return val;
  }
  return fallback;
}

export function loadBookNavSettings(): BookNavSettings {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_BOOK_NAV_SETTINGS };
  }
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return { ...DEFAULT_BOOK_NAV_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<BookNavSettings>;
    return {
      booksNavMode: sanitizeMode(parsed.booksNavMode, DEFAULT_BOOK_NAV_SETTINGS.booksNavMode),
      notesNavMode: sanitizeMode(parsed.notesNavMode, DEFAULT_BOOK_NAV_SETTINGS.notesNavMode),
    };
  } catch {
    return { ...DEFAULT_BOOK_NAV_SETTINGS };
  }
}

export function saveBookNavSettings(
  patch: Partial<BookNavSettings>
): BookNavSettings {
  const current = loadBookNavSettings();
  const next: BookNavSettings = {
    booksNavMode: sanitizeMode(
      patch.booksNavMode ?? current.booksNavMode,
      DEFAULT_BOOK_NAV_SETTINGS.booksNavMode
    ),
    notesNavMode: sanitizeMode(
      patch.notesNavMode ?? current.notesNavMode,
      DEFAULT_BOOK_NAV_SETTINGS.notesNavMode
    ),
  };

  if (typeof localStorage !== 'undefined') {
    localStorage.setItem(LS_KEY, JSON.stringify(next));
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(BOOK_NAV_SETTINGS_EVENT, { detail: next }));
  }
  return next;
}

export function getBookNavModeLabel(mode: BookNavMode): string {
  switch (mode) {
    case 'horizontal':
      return 'Side Scrolling';
    case 'vertical':
      return 'Scroll Down';
    case 'floating':
      return 'Floating Top Bar';
  }
}
