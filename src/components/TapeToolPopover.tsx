import React from 'react';
import { Eye, EyeOff, Hand, MousePointerClick, Minus, Square, X } from 'lucide-react';
import type { TapePattern, TapeShape } from '../types';
import type { HideTapeInteractionMode } from './HideTapeOverlay';

export interface TapeToolConfig {
  shape: TapeShape;
  pattern: TapePattern;
  color: string;
  thickness: number;
}

export const TAPE_COLOR_PRESETS: { label: string; value: string }[] = [
  { label: 'Amber Gold', value: '#F59E0B' },
  { label: 'Sky Cyan', value: '#06B6D4' },
  { label: 'Mint Leaf', value: '#10B981' },
  { label: 'Rose Washi', value: '#F43F5E' },
  { label: 'Lavender', value: '#8B5CF6' },
  { label: 'Warm Sand', value: '#D97706' },
  { label: 'Slate Ink', value: '#475569' },
];

export const TAPE_PATTERNS: { id: TapePattern; label: string }[] = [
  { id: 'stripes', label: 'Stripes' },
  { id: 'solid', label: 'Solid' },
  { id: 'dots', label: 'Dots' },
  { id: 'grid', label: 'Grid' },
];

interface TapeToolPopoverProps {
  config: TapeToolConfig;
  interactionMode: HideTapeInteractionMode;
  tapeCount: number;
  onChangeConfig: (next: Partial<TapeToolConfig>) => void;
  onChangeInteractionMode: (mode: HideTapeInteractionMode) => void;
  onHideAll: () => void;
  onRevealAll: () => void;
  onClose: () => void;
}

export function getTapePatternCss(color: string, pattern: TapePattern = 'stripes'): React.CSSProperties {
  if (pattern === 'solid') {
    return { backgroundColor: color };
  }
  if (pattern === 'dots') {
    return {
      backgroundColor: color,
      backgroundImage:
        'radial-gradient(rgba(255,255,255,0.34) 2px, transparent 2px), radial-gradient(rgba(0,0,0,0.12) 1.5px, transparent 1.5px)',
      backgroundSize: '14px 14px',
      backgroundPosition: '0 0, 7px 7px',
    };
  }
  if (pattern === 'grid') {
    return {
      backgroundColor: color,
      backgroundImage:
        'linear-gradient(to right, rgba(255,255,255,0.22) 1px, transparent 1px), linear-gradient(to bottom, rgba(255,255,255,0.22) 1px, transparent 1px)',
      backgroundSize: '12px 12px',
    };
  }
  // Classic Starnote diagonal masking tape stripes
  return {
    backgroundColor: color,
    backgroundImage:
      'repeating-linear-gradient(-45deg, rgba(255,255,255,0.22) 0px, rgba(255,255,255,0.22) 6px, transparent 6px, transparent 12px)',
  };
}

export const TapeToolPopover: React.FC<TapeToolPopoverProps> = ({
  config,
  interactionMode,
  tapeCount,
  onChangeConfig,
  onChangeInteractionMode,
  onHideAll,
  onRevealAll,
  onClose,
}) => {
  return (
    <div
      className="fixed xl:absolute left-3 right-3 sm:left-4 sm:right-auto sm:w-72 xl:left-0 xl:right-auto top-[116px] xl:top-full xl:mt-2 z-50 rounded-2xl bg-oled-panel/95 backdrop-blur-md border border-oled-border shadow-2xl p-3.5 text-zinc-100 space-y-3 whitespace-normal"
      onPointerDown={(e) => e.stopPropagation()}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between">
        <div>
          <div className="text-xs font-bold text-white flex items-center gap-1.5">
            <span>Masking Tape Tool</span>
            {tapeCount > 0 && (
              <span className="text-[10px] font-mono px-1.5 py-0.5 rounded bg-brand-500/20 text-brand-300">
                {tapeCount}
              </span>
            )}
          </div>
          <p className="text-[10px] text-zinc-400">
            Swipe across text or answers to cover, then tap tape to peel &amp; reveal.
          </p>
        </div>
        <button
          type="button"
          onClick={onClose}
          className="p-1.5 rounded-lg text-zinc-400 hover:text-white hover:bg-oled-elevated min-w-[36px] min-h-[36px] flex items-center justify-center"
          title="Close Tape Settings"
        >
          <X className="w-4 h-4" />
        </button>
      </div>

      {/* Mode: Strip (Starnote swipe) vs Box */}
      <div className="space-y-1">
        <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
          Tape Style
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChangeConfig({ shape: 'strip' })}
            className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold border transition min-h-[40px] ${
              config.shape === 'strip'
                ? 'bg-brand-500/20 border-brand-500 text-brand-300'
                : 'bg-oled-bg border-oled-border text-zinc-300 hover:text-white'
            }`}
          >
            <Minus className="w-3.5 h-3.5" />
            <span>Tape Strip</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeConfig({ shape: 'box' })}
            className={`flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl text-xs font-semibold border transition min-h-[40px] ${
              config.shape === 'box'
                ? 'bg-brand-500/20 border-brand-500 text-brand-300'
                : 'bg-oled-bg border-oled-border text-zinc-300 hover:text-white'
            }`}
          >
            <Square className="w-3.5 h-3.5" />
            <span>Cover Box</span>
          </button>
        </div>
      </div>

      {/* Pattern Swatches */}
      <div className="space-y-1">
        <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
          Pattern
        </span>
        <div className="grid grid-cols-4 gap-1.5">
          {TAPE_PATTERNS.map((pat) => {
            const active = config.pattern === pat.id;
            return (
              <button
                key={pat.id}
                type="button"
                onClick={() => onChangeConfig({ pattern: pat.id })}
                className={`flex flex-col items-center gap-1 p-1.5 rounded-xl border text-[10px] font-medium transition ${
                  active
                    ? 'border-brand-400 bg-brand-500/15 text-white'
                    : 'border-oled-border bg-oled-bg text-zinc-400 hover:text-zinc-200'
                }`}
              >
                <span
                  className="w-full h-3.5 rounded-sm border border-black/20"
                  style={getTapePatternCss(config.color, pat.id)}
                />
                <span>{pat.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Color Swatches */}
      <div className="space-y-1">
        <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
          Tape Color
        </span>
        <div className="flex items-center justify-between gap-1.5">
          {TAPE_COLOR_PRESETS.map((swatch) => {
            const active = config.color.toLowerCase() === swatch.value.toLowerCase();
            return (
              <button
                key={swatch.value}
                type="button"
                onClick={() => onChangeConfig({ color: swatch.value })}
                title={swatch.label}
                className={`w-7 h-7 rounded-full border-2 transition ${
                  active ? 'border-white scale-110 shadow-md' : 'border-transparent opacity-85 hover:opacity-100'
                }`}
                style={getTapePatternCss(swatch.value, config.pattern)}
              />
            );
          })}
        </div>
      </div>

      {/* Tape Strip Thickness Slider */}
      {config.shape === 'strip' && (
        <div className="space-y-1">
          <div className="flex items-center justify-between text-[10px] text-zinc-400">
            <span className="uppercase tracking-wider font-semibold">Tape Width</span>
            <span className="font-mono text-zinc-200">{config.thickness}px</span>
          </div>
          <input
            type="range"
            min={16}
            max={64}
            step={2}
            value={config.thickness}
            onChange={(e) => onChangeConfig({ thickness: Number(e.target.value) })}
            className="w-full accent-brand-500"
          />
        </div>
      )}

      {/* Reveal Interaction Mode */}
      <div className="space-y-1">
        <span className="text-[10px] uppercase tracking-wider font-semibold text-zinc-400">
          Reveal Gesture
        </span>
        <div className="grid grid-cols-2 gap-1.5">
          <button
            type="button"
            onClick={() => onChangeInteractionMode('toggle')}
            className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition ${
              interactionMode === 'toggle'
                ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-300'
                : 'bg-oled-bg border-oled-border text-zinc-400 hover:text-white'
            }`}
          >
            <MousePointerClick className="w-3.5 h-3.5" />
            <span>Tap to Peel</span>
          </button>
          <button
            type="button"
            onClick={() => onChangeInteractionMode('peek')}
            className={`flex items-center justify-center gap-1 px-2 py-1.5 rounded-lg text-[11px] font-medium border transition ${
              interactionMode === 'peek'
                ? 'bg-amber-500/15 border-amber-500/50 text-amber-300'
                : 'bg-oled-bg border-oled-border text-zinc-400 hover:text-white'
            }`}
          >
            <Hand className="w-3.5 h-3.5" />
            <span>Hold to Peek</span>
          </button>
        </div>
      </div>

      {/* Bulk Hide / Reveal All */}
      {tapeCount > 0 && (
        <div className="grid grid-cols-2 gap-1.5 pt-1 border-t border-oled-border">
          <button
            type="button"
            onClick={onHideAll}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-oled-bg hover:bg-oled-elevated border border-oled-border text-xs font-medium text-zinc-200 transition"
          >
            <EyeOff className="w-3.5 h-3.5 text-amber-400" />
            <span>Hide All</span>
          </button>
          <button
            type="button"
            onClick={onRevealAll}
            className="flex items-center justify-center gap-1.5 px-2.5 py-2 rounded-xl bg-oled-bg hover:bg-oled-elevated border border-oled-border text-xs font-medium text-zinc-200 transition"
          >
            <Eye className="w-3.5 h-3.5 text-emerald-400" />
            <span>Reveal All</span>
          </button>
        </div>
      )}
    </div>
  );
};
