import React, { useEffect, useState } from 'react';
import { Bell, Brain, RotateCcw, Sliders, X } from 'lucide-react';
import {
  DEFAULT_FSRS_SETTINGS,
  FSRS_SETTINGS_EVENT,
  loadFsrsSettings,
  saveFsrsSettings,
  type FsrsSettings,
} from '../utils/fsrs';
import {
  cancelAllFsrsReminders,
  getStudyReminderPermissionStatus,
  loadStudyRemindersEnabled,
  requestStudyReminderPermissions,
  saveStudyRemindersEnabled,
  STUDY_REMINDERS_EVENT,
  type ReminderPermissionStatus,
} from '../utils/fsrsNotifications';

interface FsrsSettingsControlsProps {
  compact?: boolean;
  onChanged?: (settings: FsrsSettings) => void;
}

export const FsrsSettingsControls: React.FC<FsrsSettingsControlsProps> = ({
  compact = false,
  onChanged,
}) => {
  const [settings, setSettings] = useState<FsrsSettings>(() => loadFsrsSettings());
  const [remindersEnabled, setRemindersEnabled] = useState<boolean>(() =>
    loadStudyRemindersEnabled()
  );
  const [permissionStatus, setPermissionStatus] =
    useState<ReminderPermissionStatus>('prompt');
  const [isRequestingPerm, setIsRequestingPerm] = useState(false);

  useEffect(() => {
    const sync = () => setSettings(loadFsrsSettings());
    const syncReminders = () => setRemindersEnabled(loadStudyRemindersEnabled());
    window.addEventListener(FSRS_SETTINGS_EVENT, sync);
    window.addEventListener(STUDY_REMINDERS_EVENT, syncReminders);
    void getStudyReminderPermissionStatus().then(setPermissionStatus);
    return () => {
      window.removeEventListener(FSRS_SETTINGS_EVENT, sync);
      window.removeEventListener(STUDY_REMINDERS_EVENT, syncReminders);
    };
  }, []);

  const update = (patch: Partial<FsrsSettings>) => {
    const next = saveFsrsSettings(patch);
    setSettings(next);
    onChanged?.(next);
  };

  const handleToggleStudyReminders = async () => {
    if (isRequestingPerm) return;
    const next = !remindersEnabled;
    if (next) {
      setIsRequestingPerm(true);
      try {
        const granted = await requestStudyReminderPermissions();
        const latestStatus = await getStudyReminderPermissionStatus();
        setPermissionStatus(latestStatus);
        saveStudyRemindersEnabled(true);
        setRemindersEnabled(true);
        if (!granted && latestStatus === 'denied') {
          // Keep preference saved so reminders resume once allowed in Android settings
        }
      } finally {
        setIsRequestingPerm(false);
      }
    } else {
      saveStudyRemindersEnabled(false);
      setRemindersEnabled(false);
      await cancelAllFsrsReminders();
    }
  };

  const retentionPercent = Math.round(settings.desiredRetention * 100);

  return (
    <div className="space-y-4">
      {/* Exact FSRS Study Reminders Toggle */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-oled-card border border-oled-border">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-white flex items-center gap-1.5">
            <Bell className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
            <span>Study Reminders</span>
            {remindersEnabled && permissionStatus === 'granted' && (
              <span className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-semibold text-emerald-300">
                Active
              </span>
            )}
            {remindersEnabled && permissionStatus === 'denied' && (
              <span className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-[10px] font-semibold text-amber-300">
                Allow in System Settings
              </span>
            )}
          </div>
          <p className="text-[11px] text-oled-muted mt-0.5">
            Send exact on-time notifications when a rated FSRS card becomes due (1m, 6m, 10m, or multi-day reviews), even while idle.
          </p>
        </div>
        <button
          type="button"
          role="switch"
          aria-checked={remindersEnabled}
          aria-label="Toggle Study Reminders"
          disabled={isRequestingPerm}
          onClick={() => void handleToggleStudyReminders()}
          data-testid="study_reminders_toggle"
          className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors disabled:opacity-60 ${
            remindersEnabled ? 'bg-brand-500' : 'bg-zinc-600'
          }`}
        >
          <span
            className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
            style={{
              transform: remindersEnabled ? 'translateX(22px)' : 'translateX(4px)',
            }}
          />
        </button>
      </div>

      {/* Target Retention Slider (80% - 97%, default 90%) */}
      <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-white">Target Retention (FSRS)</div>
            <p className="text-[11px] text-oled-muted mt-0.5">
              Higher retention schedules reviews sooner for exam mastery; lower retention reduces daily workload.
            </p>
          </div>
          <span className="px-2.5 py-1 rounded-lg bg-brand-500/15 border border-brand-500/35 font-mono text-xs font-bold text-brand-300 flex-shrink-0">
            {retentionPercent}%
          </span>
        </div>

        <input
          type="range"
          min={80}
          max={97}
          step={1}
          value={retentionPercent}
          onChange={(e) =>
            update({ desiredRetention: Number(e.target.value) / 100 })
          }
          aria-label="Target Retention percentage"
          className="w-full accent-brand-500 cursor-pointer"
        />

        <div className="flex items-center justify-between text-[10px] font-mono text-oled-muted">
          <span>80% (Lighter load)</span>
          <span className="text-brand-300 font-semibold">90% Default</span>
          <span>97% (Exam peak)</span>
        </div>
      </div>

      {/* Daily New Card Limit */}
      <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-xs font-bold text-white">Daily New Card Limit</div>
            <p className="text-[11px] text-oled-muted mt-0.5">
              Maximum unseen cards introduced per deck each day during Study Due sessions.
            </p>
          </div>
          <div className="flex items-center gap-1.5 flex-shrink-0">
            <input
              type="number"
              min={1}
              max={200}
              value={settings.dailyNewCardLimit}
              onChange={(e) => {
                const parsed = Number.parseInt(e.target.value, 10);
                if (Number.isFinite(parsed)) {
                  update({ dailyNewCardLimit: parsed });
                }
              }}
              aria-label="Daily New Card Limit"
              className="w-16 bg-oled-bg border border-oled-border rounded-lg px-2 py-1 text-xs font-mono font-bold text-white text-center focus:outline-none focus:border-brand-500"
            />
            <span className="text-[11px] text-oled-muted">/ day</span>
          </div>
        </div>

        <input
          type="range"
          min={5}
          max={100}
          step={5}
          value={Math.min(100, Math.max(5, settings.dailyNewCardLimit))}
          onChange={(e) => update({ dailyNewCardLimit: Number(e.target.value) })}
          aria-label="Daily New Card Limit slider"
          className="w-full accent-emerald-500 cursor-pointer"
        />

        <div className="flex items-center justify-between text-[10px] font-mono text-oled-muted">
          <span>5 / day</span>
          <span className="text-emerald-300 font-semibold">20 Default</span>
          <span>100+ / day</span>
        </div>
      </div>

      {/* Interval Fuzz Toggle + Reset */}
      <div className="flex flex-wrap items-center justify-between gap-3 p-3.5 rounded-xl bg-oled-card border border-oled-border">
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-white">FSRS Interval Fuzzing</div>
          <p className="text-[11px] text-oled-muted mt-0.5">
            Slightly spreads mature review dates to prevent large review spikes on the same day.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <button
            type="button"
            role="switch"
            aria-checked={settings.enableFuzz}
            aria-label="Enable FSRS Interval Fuzzing"
            onClick={() => update({ enableFuzz: !settings.enableFuzz })}
            className={`relative inline-flex h-6 w-11 items-center rounded-full transition-colors ${
              settings.enableFuzz ? 'bg-brand-500' : 'bg-zinc-600'
            }`}
          >
            <span
              className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
              style={{
                transform: settings.enableFuzz ? 'translateX(22px)' : 'translateX(4px)',
              }}
            />
          </button>
          {!compact && (
            <button
              type="button"
              onClick={() => update(DEFAULT_FSRS_SETTINGS)}
              className="px-2.5 py-1 rounded-lg bg-oled-bg border border-oled-border hover:border-zinc-500 text-[11px] text-oled-muted hover:text-white flex items-center gap-1 transition"
              title="Reset FSRS settings to defaults (90% retention, 20 new/day)"
            >
              <RotateCcw className="w-3 h-3" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
};

interface CardsSettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  onChanged?: (settings: FsrsSettings) => void;
}

export const CardsSettingsModal: React.FC<CardsSettingsModalProps> = ({
  isOpen,
  onClose,
  onChanged,
}) => {
  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-lg bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden text-oled-text"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-oled-border">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400">
              <Sliders className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-1.5">
                <span>Cards &amp; FSRS Scheduling Settings</span>
              </h2>
              <p className="text-[11px] text-oled-muted">
                Powered by ts-fsrs adaptive memory scheduling
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5">
          <FsrsSettingsControls onChanged={onChanged} />
        </div>

        <div className="px-5 py-3 border-t border-oled-border bg-oled-card/40 flex items-center justify-between">
          <span className="text-[11px] text-oled-muted flex items-center gap-1.5">
            <Brain className="w-3.5 h-3.5 text-accent-400" />
            <span>Changes apply immediately to review previews</span>
          </span>
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold transition"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
