import React, { useState, useEffect, useRef, useCallback } from 'react';
import { Palette, Plus, Check } from 'lucide-react';

export type ColorTargetGroup = 'ink' | 'highlighter' | 'laser';

interface ColorWheelPickerProps {
  group: ColorTargetGroup;
  activeColor: string;
  swatches: string[];
  onSelectColor: (hex: string) => void;
  onSaveSwatch: (slotIndex: number, hex: string) => void;
}

function clamp(v: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, v));
}

function normalizeHex(hex: string): string | null {
  const clean = hex.trim().replace(/^#/, '');
  if (/^[0-9a-fA-F]{6}$/.test(clean)) {
    return `#${clean.toLowerCase()}`;
  }
  if (/^[0-9a-fA-F]{3}$/.test(clean)) {
    const expanded = clean
      .split('')
      .map((c) => c + c)
      .join('');
    return `#${expanded.toLowerCase()}`;
  }
  return null;
}

function hexToRgb(hex: string): { r: number; g: number; b: number } {
  const norm = normalizeHex(hex) || '#06b6d4';
  return {
    r: parseInt(norm.slice(1, 3), 16),
    g: parseInt(norm.slice(3, 5), 16),
    b: parseInt(norm.slice(5, 7), 16),
  };
}

function rgbToHex(r: number, g: number, b: number): string {
  const toHex = (n: number) => clamp(Math.round(n), 0, 255).toString(16).padStart(2, '0');
  return `#${toHex(r)}${toHex(g)}${toHex(b)}`;
}

function rgbToHsl(r: number, g: number, b: number): { h: number; s: number; l: number } {
  const rn = r / 255;
  const gn = g / 255;
  const bn = b / 255;
  const max = Math.max(rn, gn, bn);
  const min = Math.min(rn, gn, bn);
  let h = 0;
  let s = 0;
  const l = (max + min) / 2;

  if (max !== min) {
    const d = max - min;
    s = l > 0.5 ? d / (2 - max - min) : d / (max + min);
    switch (max) {
      case rn:
        h = (gn - bn) / d + (gn < bn ? 6 : 0);
        break;
      case gn:
        h = (bn - rn) / d + 2;
        break;
      case bn:
        h = (rn - gn) / d + 4;
        break;
    }
    h *= 60;
  }

  return { h: Math.round(h), s: Math.round(s * 100), l: Math.round(l * 100) };
}

function hslToRgb(h: number, s: number, l: number): { r: number; g: number; b: number } {
  const sn = s / 100;
  const ln = l / 100;
  const c = (1 - Math.abs(2 * ln - 1)) * sn;
  const x = c * (1 - Math.abs(((h / 60) % 2) - 1));
  const m = ln - c / 2;
  let r1 = 0;
  let g1 = 0;
  let b1 = 0;

  if (h < 60) {
    r1 = c;
    g1 = x;
  } else if (h < 120) {
    r1 = x;
    g1 = c;
  } else if (h < 180) {
    g1 = c;
    b1 = x;
  } else if (h < 240) {
    g1 = x;
    b1 = c;
  } else if (h < 300) {
    r1 = x;
    b1 = c;
  } else {
    r1 = c;
    b1 = x;
  }

  return {
    r: Math.round((r1 + m) * 255),
    g: Math.round((g1 + m) * 255),
    b: Math.round((b1 + m) * 255),
  };
}

export const ColorWheelPicker: React.FC<ColorWheelPickerProps> = ({
  group,
  activeColor,
  swatches,
  onSelectColor,
  onSaveSwatch,
}) => {
  const [isOpen, setIsOpen] = useState(false);
  const [hexInput, setHexInput] = useState(activeColor);
  const [savedSlotNotice, setSavedSlotNotice] = useState<number | null>(null);
  const [selectedSlotToOverwrite, setSelectedSlotToOverwrite] = useState<number>(0);

  const popoverRef = useRef<HTMLDivElement | null>(null);
  const wheelCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const isDraggingWheelRef = useRef(false);

  const rgb = hexToRgb(activeColor);
  const hsl = rgbToHsl(rgb.r, rgb.g, rgb.b);

  useEffect(() => {
    setHexInput(activeColor);
  }, [activeColor]);

  // Close popover on outside click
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

  // Draw HSL color wheel onto canvas whenever opened or lightness changes
  const drawColorWheel = useCallback(() => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const size = canvas.width;
    const radius = size / 2;
    const img = ctx.createImageData(size, size);
    const data = img.data;

    for (let y = 0; y < size; y++) {
      for (let x = 0; x < size; x++) {
        const dx = x - radius;
        const dy = y - radius;
        const dist = Math.hypot(dx, dy);
        const idx = (y * size + x) * 4;

        if (dist <= radius) {
          const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
          const sat = Math.min(100, (dist / radius) * 100);
          const c = hslToRgb(angle, sat, hsl.l || 50);
          data[idx] = c.r;
          data[idx + 1] = c.g;
          data[idx + 2] = c.b;
          data[idx + 3] = 255;
        } else {
          data[idx + 3] = 0;
        }
      }
    }

    ctx.putImageData(img, 0, 0);
  }, [hsl.l]);

  useEffect(() => {
    if (isOpen) {
      drawColorWheel();
    }
  }, [isOpen, drawColorWheel]);

  const pickFromWheelEvent = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = wheelCanvasRef.current;
    if (!canvas) return;
    const rect = canvas.getBoundingClientRect();
    const radius = rect.width / 2;
    const dx = e.clientX - rect.left - radius;
    const dy = e.clientY - rect.top - radius;
    const dist = Math.min(radius, Math.hypot(dx, dy));
    const angle = ((Math.atan2(dy, dx) * 180) / Math.PI + 360) % 360;
    const sat = Math.round((dist / radius) * 100);
    const nextLightness = clamp(hsl.l === 0 || hsl.l === 100 ? 55 : hsl.l, 8, 92);
    const nextRgb = hslToRgb(angle, sat, nextLightness);
    onSelectColor(rgbToHex(nextRgb.r, nextRgb.g, nextRgb.b));
  };

  const handleLightnessChange = (nextL: number) => {
    const nextRgb = hslToRgb(hsl.h, hsl.s, nextL);
    onSelectColor(rgbToHex(nextRgb.r, nextRgb.g, nextRgb.b));
  };

  const handleRgbChange = (channel: 'r' | 'g' | 'b', val: number) => {
    const next = { ...rgb, [channel]: clamp(val, 0, 255) };
    onSelectColor(rgbToHex(next.r, next.g, next.b));
  };

  const handleHexInputChange = (val: string) => {
    setHexInput(val);
    const parsed = normalizeHex(val);
    if (parsed) {
      onSelectColor(parsed);
    }
  };

  const handleSaveToSlot = (slotIdx: number) => {
    onSaveSwatch(slotIdx, activeColor);
    setSavedSlotNotice(slotIdx);
    setTimeout(() => setSavedSlotNotice(null), 1400);
  };

  // Indicator marker position on the 144px wheel
  const wheelSize = 144;
  const wheelRad = wheelSize / 2;
  const angleRad = (hsl.h * Math.PI) / 180;
  const markerDist = (hsl.s / 100) * (wheelRad - 4);
  const markerX = wheelRad + Math.cos(angleRad) * markerDist;
  const markerY = wheelRad + Math.sin(angleRad) * markerDist;

  return (
    <div className="relative flex items-center gap-1.5 bg-oled-bg px-2 py-1 rounded-xl border border-oled-border" ref={popoverRef}>
      {/* 6 Saved Favorite Color Slots */}
      {swatches.map((hex, idx) => {
        const isSelected = activeColor.toLowerCase() === hex.toLowerCase();
        return (
          <button
            key={`${group}-slot-${idx}`}
            type="button"
            onClick={() => onSelectColor(hex)}
            style={{ backgroundColor: hex }}
            className={`w-5 h-5 rounded-full transition-transform border border-white/20 ${
              isSelected
                ? 'scale-125 ring-2 ring-brand-400 ring-offset-2 ring-offset-zinc-900'
                : 'hover:scale-110 opacity-85'
            }`}
            title={`${
              group === 'highlighter'
                ? 'Highlighter'
                : group === 'laser'
                ? 'Laser'
                : 'Ink'
            } Favorite #${idx + 1} (${hex})`}
            aria-label={`Color slot ${idx + 1}: ${hex}`}
          />
        );
      })}

      <div className="h-4 w-[1px] bg-oled-border mx-0.5" />

      {/* Full Color Wheel Trigger Button */}
      <button
        type="button"
        onClick={() => setIsOpen((prev) => !prev)}
        className={`relative w-6 h-6 rounded-full p-[2px] transition hover:scale-110 ${
          isOpen ? 'ring-2 ring-brand-400 ring-offset-1 ring-offset-zinc-900' : ''
        }`}
        style={{
          background:
            'conic-gradient(from 0deg, #ef4444, #f59e0b, #eab308, #22c55e, #06b6d4, #3b82f6, #a855f7, #ec4899, #ef4444)',
        }}
        title={`Open ${
          group === 'highlighter'
            ? 'Highlighter'
            : group === 'laser'
            ? 'Laser Pointer'
            : 'Pen & Pencil'
        } Color Wheel`}
        aria-label="Open HSL/RGB Color Wheel"
      >
        <span
          className="block w-full h-full rounded-full border border-zinc-900"
          style={{ backgroundColor: activeColor }}
        />
      </button>

      {/* Full HSL / RGB Color Wheel Popover */}
      {isOpen && (
        <div className="fixed xl:absolute left-3 right-3 sm:left-auto sm:right-4 sm:w-72 xl:right-0 top-[116px] xl:top-10 z-50 bg-oled-panel border border-oled-border rounded-2xl shadow-2xl p-4 space-y-3.5 whitespace-normal animate-in fade-in zoom-in-95">
          <div className="flex items-center justify-between border-b border-oled-border pb-2">
            <div className="flex items-center gap-1.5">
              <Palette className="w-3.5 h-3.5 text-brand-400" />
              <span className="text-xs font-bold text-white">
                {group === 'highlighter'
                  ? 'Highlighter Color'
                  : group === 'laser'
                  ? 'Laser Pointer Color'
                  : 'Pens & Pencil Color'}
              </span>
            </div>
            <div className="flex items-center gap-1.5">
              <span
                className="w-4 h-4 rounded-full border border-white/30"
                style={{ backgroundColor: activeColor }}
              />
              <span className="text-[10px] font-mono text-oled-muted uppercase">
                {activeColor}
              </span>
            </div>
          </div>

          {/* Interactive HSL Wheel */}
          <div className="flex items-center justify-center">
            <div className="relative" style={{ width: wheelSize, height: wheelSize }}>
              <canvas
                ref={wheelCanvasRef}
                width={wheelSize}
                height={wheelSize}
                onPointerDown={(e) => {
                  isDraggingWheelRef.current = true;
                  e.currentTarget.setPointerCapture(e.pointerId);
                  pickFromWheelEvent(e);
                }}
                onPointerMove={(e) => {
                  if (isDraggingWheelRef.current) {
                    pickFromWheelEvent(e);
                  }
                }}
                onPointerUp={(e) => {
                  isDraggingWheelRef.current = false;
                  if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                    e.currentTarget.releasePointerCapture(e.pointerId);
                  }
                }}
                className="rounded-full cursor-crosshair touch-none shadow-inner"
                style={{ touchAction: 'none' }}
              />
              {/* Selected Hue/Saturation Reticle */}
              <div
                className="pointer-events-none absolute w-3.5 h-3.5 -ml-[7px] -mt-[7px] rounded-full border-2 border-white shadow-md"
                style={{
                  left: markerX,
                  top: markerY,
                  backgroundColor: activeColor,
                }}
              />
            </div>
          </div>

          {/* HSL Lightness Slider */}
          <div className="space-y-1">
            <div className="flex items-center justify-between text-[10px] text-oled-muted">
              <span>Lightness (H:{hsl.h}° S:{hsl.s}%)</span>
              <span className="font-mono text-zinc-300">{hsl.l}%</span>
            </div>
            <input
              type="range"
              min={5}
              max={95}
              value={hsl.l}
              onChange={(e) => handleLightnessChange(parseInt(e.target.value, 10))}
              className="w-full accent-brand-500 cursor-pointer"
            />
          </div>

          {/* RGB Channels + Custom Hex Input */}
          <div className="grid grid-cols-4 gap-1.5 text-[10px]">
            <div>
              <label className="text-oled-muted block mb-0.5">R</label>
              <input
                type="number"
                min={0}
                max={255}
                value={rgb.r}
                onChange={(e) => handleRgbChange('r', parseInt(e.target.value || '0', 10))}
                className="w-full bg-oled-card border border-oled-border rounded-lg px-1.5 py-1 text-white font-mono text-[11px] focus:outline-none focus:border-brand-500"
              />
            </div>
            <div>
              <label className="text-oled-muted block mb-0.5">G</label>
              <input
                type="number"
                min={0}
                max={255}
                value={rgb.g}
                onChange={(e) => handleRgbChange('g', parseInt(e.target.value || '0', 10))}
                className="w-full bg-oled-card border border-oled-border rounded-lg px-1.5 py-1 text-white font-mono text-[11px] focus:outline-none focus:border-brand-500"
              />
            </div>
            <div>
              <label className="text-oled-muted block mb-0.5">B</label>
              <input
                type="number"
                min={0}
                max={255}
                value={rgb.b}
                onChange={(e) => handleRgbChange('b', parseInt(e.target.value || '0', 10))}
                className="w-full bg-oled-card border border-oled-border rounded-lg px-1.5 py-1 text-white font-mono text-[11px] focus:outline-none focus:border-brand-500"
              />
            </div>
            <div>
              <label className="text-oled-muted block mb-0.5">Hex</label>
              <input
                type="text"
                value={hexInput}
                onChange={(e) => handleHexInputChange(e.target.value)}
                maxLength={7}
                className="w-full bg-oled-card border border-oled-border rounded-lg px-1.5 py-1 text-white font-mono text-[11px] focus:outline-none focus:border-brand-500"
              />
            </div>
          </div>

          {/* 6 Saved Favorite Color Slots Management */}
          <div className="pt-2 border-t border-oled-border space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[10px] font-bold uppercase tracking-wider text-oled-muted">
                Saved {group === 'highlighter' ? 'Highlighter' : 'Ink'} Slots
              </span>
              <button
                type="button"
                onClick={() => handleSaveToSlot(selectedSlotToOverwrite)}
                className="px-2 py-0.5 rounded-lg bg-brand-500/20 border border-brand-500/35 text-brand-300 hover:bg-brand-500/30 text-[10px] font-semibold flex items-center gap-1 transition"
                title="Save current wheel color into the selected slot"
              >
                {savedSlotNotice !== null ? (
                  <>
                    <Check className="w-3 h-3 text-emerald-400" />
                    <span className="text-emerald-300">Saved!</span>
                  </>
                ) : (
                  <>
                    <Plus className="w-3 h-3" />
                    <span>Save to Slot #{selectedSlotToOverwrite + 1}</span>
                  </>
                )}
              </button>
            </div>

            <div className="grid grid-cols-6 gap-1.5">
              {swatches.map((hex, idx) => {
                const isSlotSelected = selectedSlotToOverwrite === idx;
                return (
                  <button
                    key={`picker-slot-${idx}`}
                    type="button"
                    onClick={() => {
                      setSelectedSlotToOverwrite(idx);
                      onSelectColor(hex);
                    }}
                    style={{ backgroundColor: hex }}
                    className={`h-7 rounded-lg border transition flex items-center justify-center ${
                      isSlotSelected
                        ? 'border-white ring-2 ring-brand-400'
                        : 'border-white/20 hover:border-white/60'
                    }`}
                    title={`Select slot #${idx + 1} (${hex})`}
                  >
                    <span className="text-[9px] font-bold text-black/60 bg-white/55 px-1 rounded">
                      {idx + 1}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
