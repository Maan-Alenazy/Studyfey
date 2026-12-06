import React, { useState, useRef, useEffect } from 'react';
import { Contrast, ChevronDown, Check } from 'lucide-react';
import type { NotePageBackground } from '../types';
import {
  normalizePaperTheme,
  PAPER_THEME_LIST,
  type PaperThemeId,
} from '../utils/paperThemes';

interface PaperThemeSelectorProps {
  pageBackground: NotePageBackground;
  onChangePageBackground: (bg: NotePageBackground) => void;
  autoInvertInk: boolean;
  onToggleAutoInvertInk: (next: boolean) => void;
}

export const PaperThemeSelector: React.FC<PaperThemeSelectorProps> = ({
  pageBackground,
  onChangePageBackground,
  autoInvertInk,
  onToggleAutoInvertInk,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const popoverRef = useRef<HTMLDivElement | null>(null);
  const activeThemeId: PaperThemeId = normalizePaperTheme(pageBackground);

  useEffect(() => {
    if (!isOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (popoverRef.current && !popoverRef.current.contains(e.target as Node)) {
        setIsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isOpen]);

  return (
    <div
      className="relative flex items-center gap-1 bg-oled-bg px-1.5 py-1 rounded-xl border border-oled-border"
      ref={popoverRef}
    >
      {/* Quick 1-Tap Paper Theme Swatches (Dark / Light / Sepia) */}
      <div className="flex items-center gap-1" role="group" aria-label="Note Paper Theme">
        {PAPER_THEME_LIST.map((theme) => {
          const isActive = activeThemeId === theme.id;
          return (
            <button
              key={theme.id}
              type="button"
              onClick={() => onChangePageBackground(theme.storedValue)}
              title={`${theme.label} Paper (${theme.fill})`}
              aria-label={`${theme.label} Paper Theme`}
              aria-pressed={isActive}
              className={`w-5 h-5 rounded-full border transition flex items-center justify-center ${
                isActive
                  ? 'ring-2 ring-brand-400 ring-offset-1 ring-offset-zinc-900 scale-110 border-brand-400'
                  : 'border-zinc-500/80 opacity-85 hover:opacity-100 hover:scale-105'
              }`}
              style={{ backgroundColor: theme.fill }}
            >
              {isActive && (
                <Check
                  className="w-3 h-3"
                  style={{ color: theme.isLightSurface ? '#0f172a' : '#f8fafc' }}
                />
              )}
            </button>
          );
        })}
      </div>

      <div className="h-4 w-[1px] bg-oled-border mx-0.5" />

      {/* Paper Options & Auto-Invert Ink Toggle Popover Trigger */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`flex items-center gap-1 px-1.5 py-0.5 rounded-lg text-[11px] font-medium transition ${
          autoInvertInk
            ? 'text-brand-300 bg-brand-500/10 hover:bg-brand-500/20'
            : 'text-oled-muted hover:text-white hover:bg-oled-hover'
        }`}
        title="Paper theme & auto-invert default black/white ink options"
        aria-expanded={isOpen}
      >
        <Contrast className="w-3.5 h-3.5" />
        <ChevronDown className="w-3 h-3 opacity-75" />
      </button>

      {isOpen && (
        <div className="fixed xl:absolute left-3 right-3 sm:left-auto sm:right-4 sm:w-72 xl:right-0 top-[116px] xl:top-10 z-50 bg-oled-panel border border-oled-border rounded-2xl shadow-2xl p-3.5 space-y-3 whitespace-normal animate-in fade-in zoom-in-95">
          <div className="flex items-center justify-between border-b border-oled-border pb-2">
            <span className="text-xs font-bold text-white">Note Paper Theme</span>
            <span className="text-[10px] font-mono text-oled-muted">Per-note</span>
          </div>

          <div className="grid grid-cols-3 gap-2">
            {PAPER_THEME_LIST.map((theme) => {
              const isActive = activeThemeId === theme.id;
              return (
                <button
                  key={theme.id}
                  type="button"
                  onClick={() => onChangePageBackground(theme.storedValue)}
                  className={`flex flex-col items-center gap-1.5 p-2 rounded-xl border text-[11px] font-semibold transition ${
                    isActive
                      ? 'bg-brand-500/15 border-brand-400 text-brand-300'
                      : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                  }`}
                >
                  <span
                    className="w-7 h-7 rounded-lg border shadow-inner flex items-center justify-center"
                    style={{
                      backgroundColor: theme.fill,
                      borderColor: theme.border,
                    }}
                  >
                    <span
                      className="text-[10px] font-bold"
                      style={{ color: theme.isLightSurface ? '#18181b' : '#fafafa' }}
                    >
                      Aa
                    </span>
                  </span>
                  <span>{theme.label}</span>
                  <span className="text-[9px] font-mono opacity-65">{theme.fill}</span>
                </button>
              );
            })}
          </div>

          <div className="pt-2 border-t border-oled-border">
            <label className="flex items-start justify-between gap-2.5 cursor-pointer select-none">
              <div className="space-y-0.5">
                <div className="text-xs font-semibold text-white leading-snug">
                  Auto-invert default black/white ink for readability
                </div>
                <p className="text-[10px] text-oled-muted leading-relaxed">
                  Non-destructive display boost when switching between Dark and Light/Sepia paper. Custom pen colors stay unchanged.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoInvertInk}
                onClick={() => onToggleAutoInvertInk(!autoInvertInk)}
                className={`relative mt-0.5 inline-flex h-5 w-9 flex-shrink-0 items-center rounded-full transition-colors ${
                  autoInvertInk ? 'bg-brand-500' : 'bg-zinc-600'
                }`}
              >
                <span
                  className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow transition-transform ${
                    autoInvertInk ? 'translate-x-4.5' : 'translate-x-1'
                  }`}
                  style={{
                    transform: autoInvertInk ? 'translateX(18px)' : 'translateX(3px)',
                  }}
                />
              </button>
            </label>
          </div>
        </div>
      )}
    </div>
  );
};
