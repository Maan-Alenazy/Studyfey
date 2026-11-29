import React from 'react';
import { Sparkles, Timer } from 'lucide-react';
import {
  LASER_MAX_FADE_MS,
  LASER_MIN_FADE_MS,
  type LaserPointerSettings,
} from '../utils/laserPointer';

interface LaserToolbarControlsProps {
  settings: LaserPointerSettings;
  onUpdateSettings: (patch: Partial<LaserPointerSettings>) => void;
}

export const LaserToolbarControls: React.FC<LaserToolbarControlsProps> = ({
  settings,
  onUpdateSettings,
}) => {
  const formattedFade =
    settings.fadeDurationMs >= 1000
      ? `${(settings.fadeDurationMs / 1000).toFixed(1)}s`
      : `${settings.fadeDurationMs}ms`;

  return (
    <div className="flex flex-wrap items-center gap-1.5 bg-oled-bg px-2 py-1 rounded-xl border border-rose-500/40 text-xs">
      {/* Laser Tail Toggle (Dot vs Fading Trail) */}
      <button
        type="button"
        onClick={() => onUpdateSettings({ tailEnabled: !settings.tailEnabled })}
        aria-pressed={settings.tailEnabled}
        className={`flex items-center gap-1 px-2 py-0.5 rounded-lg text-[11px] font-semibold transition ${
          settings.tailEnabled
            ? 'bg-rose-500 text-white shadow-sm'
            : 'bg-oled-card text-oled-muted hover:text-white border border-oled-border'
        }`}
        title={
          settings.tailEnabled
            ? 'Laser Tail ON: Smooth tapered trail that fades automatically'
            : 'Laser Tail OFF: Glowing single dot at pointer coordinates'
        }
      >
        <Sparkles className="w-3 h-3" />
        <span>Laser Tail: {settings.tailEnabled ? 'ON' : 'OFF'}</span>
      </button>

      {/* Fade Duration Slider (300ms to 3000ms, default 1000ms) */}
      {settings.tailEnabled && (
        <>
          <div className="h-3.5 w-[1px] bg-oled-border" />
          <div className="flex items-center gap-1.5 text-[11px] text-oled-muted">
            <Timer className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
            <span className="hidden md:inline">Fade</span>
            <input
              type="range"
              min={LASER_MIN_FADE_MS}
              max={LASER_MAX_FADE_MS}
              step={50}
              value={settings.fadeDurationMs}
              onChange={(e) =>
                onUpdateSettings({ fadeDurationMs: parseInt(e.target.value, 10) })
              }
              aria-label="Laser tail fade duration"
              className="w-20 accent-rose-500 cursor-pointer"
            />
            <span className="font-mono text-zinc-200 w-11 text-right">{formattedFade}</span>
          </div>
        </>
      )}
    </div>
  );
};
