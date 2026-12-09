import React, { useEffect, useState } from 'react';
import { Monitor, RotateCw, Smartphone } from 'lucide-react';
import {
  applyScreenOrientation,
  getNextOrientationMode,
  loadOrientationMode,
  ORIENTATION_MODE_EVENT,
  type OrientationLockMode,
} from '../utils/screenOrientation';

interface OrientationToggleButtonProps {
  compact?: boolean;
  className?: string;
}

export const OrientationToggleButton: React.FC<OrientationToggleButtonProps> = ({
  compact = false,
  className = '',
}) => {
  const [mode, setMode] = useState<OrientationLockMode>(() => loadOrientationMode());

  useEffect(() => {
    const handleSync = (ev: Event) => {
      const next = (ev as CustomEvent<OrientationLockMode>).detail;
      if (next === 'auto' || next === 'landscape' || next === 'portrait') {
        setMode(next);
      } else {
        setMode(loadOrientationMode());
      }
    };
    window.addEventListener(ORIENTATION_MODE_EVENT, handleSync);
    return () => window.removeEventListener(ORIENTATION_MODE_EVENT, handleSync);
  }, []);

  const handleCycle = () => {
    const next = getNextOrientationMode(mode);
    setMode(next);
    void applyScreenOrientation(next);
  };

  const label =
    mode === 'landscape' ? 'Landscape' : mode === 'portrait' ? 'Portrait' : 'Auto';

  const Icon =
    mode === 'landscape' ? Monitor : mode === 'portrait' ? Smartphone : RotateCw;

  return (
    <button
      type="button"
      data-testid="orientation_toggle_button"
      onClick={handleCycle}
      title={`Screen Orientation: ${label} (Tap to cycle Auto / Landscape / Portrait)`}
      aria-label={`Screen Orientation: ${label}`}
      className={`inline-flex items-center justify-center gap-1.5 px-2 py-1.5 min-h-[36px] rounded-xl border text-xs font-medium transition shrink-0 ${
        mode === 'auto'
          ? 'bg-oled-bg border-oled-border text-oled-muted hover:text-white hover:bg-oled-hover'
          : 'bg-brand-500/15 border-brand-500/45 text-brand-300 hover:bg-brand-500/25'
      } ${className}`}
    >
      <Icon className="w-3.5 h-3.5 shrink-0" />
      {!compact && <span className="hidden sm:inline whitespace-nowrap">{label}</span>}
    </button>
  );
};
