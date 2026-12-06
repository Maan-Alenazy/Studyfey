import React, { useEffect, useRef } from 'react';
import { Scissors, Sparkles, X } from 'lucide-react';
import { MAX_ERASER_SIZE, MIN_ERASER_SIZE } from '../utils/precisionEraser';

export type DualEraserMode = 'stroke' | 'precision';

interface EraserPopoverProps {
  isOpen: boolean;
  mode: DualEraserMode;
  eraserSize: number;
  onSelectMode: (mode: DualEraserMode) => void;
  onChangeSize: (size: number) => void;
  onClose: () => void;
}

export const EraserPopover: React.FC<EraserPopoverProps> = ({
  isOpen,
  mode,
  eraserSize,
  onSelectMode,
  onChangeSize,
  onClose,
}) => {
  const panelRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    const handlePointerDownOutside = (e: PointerEvent) => {
      if (panelRef.current && !panelRef.current.contains(e.target as Node)) {
        // Ignore clicks on the eraser toggle button itself (it handles its own toggle)
        const targetEl = e.target as HTMLElement | null;
        if (targetEl?.closest('[data-eraser-toggle="true"]')) return;
        onClose();
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    document.addEventListener('pointerdown', handlePointerDownOutside);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('pointerdown', handlePointerDownOutside);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [isOpen, onClose]);

  if (!isOpen) return null;

  // Visual preview diameter inside the 56px indicator well (clamped neatly)
  const previewDiameter = Math.min(50, Math.max(10, Math.round(eraserSize * 0.85)));

  return (
    <div
      ref={panelRef}
      onPointerDown={(e) => e.stopPropagation()}
      className="fixed xl:absolute left-3 right-3 sm:left-4 sm:right-auto sm:w-64 xl:left-0 xl:right-auto top-[116px] xl:top-full xl:mt-2 z-50 rounded-2xl bg-oled-panel/98 backdrop-blur-xl border border-oled-border shadow-2xl p-3 space-y-3 text-xs whitespace-normal animate-in fade-in zoom-in-95 duration-150"
    >
      <div className="flex items-center justify-between">
        <span className="text-[11px] font-bold uppercase tracking-wider text-zinc-300">
          Eraser Mode
        </span>
        <button
          type="button"
          onClick={onClose}
          className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
          aria-label="Close eraser options"
        >
          <X className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Dual Mode Selector */}
      <div className="space-y-1.5">
        <button
          type="button"
          onClick={() => onSelectMode('stroke')}
          className={`w-full flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition ${
            mode === 'stroke'
              ? 'bg-rose-500/15 border-rose-500/60 text-white'
              : 'bg-oled-card border-oled-border text-zinc-300 hover:border-zinc-500'
          }`}
        >
          <div
            className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${
              mode === 'stroke'
                ? 'bg-rose-500 text-white'
                : 'bg-oled-bg text-oled-muted border border-oled-border'
            }`}
          >
            <Sparkles className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-xs flex items-center gap-1.5">
              <span>Stroke Eraser</span>
              {mode === 'stroke' && (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-rose-500/30 text-rose-200 font-semibold">
                  Active
                </span>
              )}
            </div>
            <p className="text-[10px] text-oled-muted leading-snug mt-0.5">
              Removes any entire stroke touched by the eraser path in one swipe.
            </p>
          </div>
        </button>

        <button
          type="button"
          onClick={() => onSelectMode('precision')}
          className={`w-full flex items-start gap-2.5 p-2.5 rounded-xl border text-left transition ${
            mode === 'precision'
              ? 'bg-cyan-500/15 border-cyan-400/60 text-white'
              : 'bg-oled-card border-oled-border text-zinc-300 hover:border-zinc-500'
          }`}
        >
          <div
            className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 mt-0.5 ${
              mode === 'precision'
                ? 'bg-cyan-500 text-zinc-950'
                : 'bg-oled-bg text-oled-muted border border-oled-border'
            }`}
          >
            <Scissors className="w-3.5 h-3.5" />
          </div>
          <div className="min-w-0">
            <div className="font-bold text-xs flex items-center gap-1.5">
              <span>Precision Eraser</span>
              {mode === 'precision' && (
                <span className="text-[9px] px-1.5 py-0.5 rounded bg-cyan-500/25 text-cyan-200 font-semibold">
                  Active
                </span>
              )}
            </div>
            <p className="text-[10px] text-oled-muted leading-snug mt-0.5">
              Clips &amp; splits stroke segments at the exact eraser radius for detailed math edits.
            </p>
          </div>
        </button>
      </div>

      {/* Eraser Size Slider with Live Radius Indicator Circle */}
      <div className="pt-2 border-t border-oled-border space-y-2">
        <div className="flex items-center justify-between text-[11px]">
          <span className="font-semibold text-zinc-300">Eraser Radius</span>
          <span className="font-mono font-bold text-white">{eraserSize}px</span>
        </div>

        <div className="flex items-center gap-3">
          {/* Live Radius Indicator Circle Well */}
          <div
            className="w-14 h-14 rounded-xl bg-oled-bg border border-oled-border flex items-center justify-center flex-shrink-0 relative overflow-hidden"
            title={`Live eraser radius: ${eraserSize}px`}
          >
            <div
              className={`rounded-full transition-all duration-75 ${
                mode === 'stroke'
                  ? 'bg-rose-500/20 border-[1.5px] border-dashed border-rose-400'
                  : 'bg-cyan-500/20 border-[1.5px] border-cyan-400'
              }`}
              style={{
                width: `${previewDiameter}px`,
                height: `${previewDiameter}px`,
              }}
            />
          </div>

          <div className="flex-1 space-y-1.5">
            <input
              type="range"
              min={MIN_ERASER_SIZE}
              max={MAX_ERASER_SIZE}
              step={1}
              value={eraserSize}
              onChange={(e) => onChangeSize(parseInt(e.target.value, 10))}
              aria-label="Eraser Radius"
              className={`w-full cursor-pointer ${
                mode === 'stroke' ? 'accent-rose-500' : 'accent-cyan-400'
              }`}
            />
            <div className="flex items-center justify-between text-[10px] font-mono text-oled-muted">
              <span>{MIN_ERASER_SIZE}px</span>
              <span>Fine</span>
              <span>{MAX_ERASER_SIZE}px</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};
