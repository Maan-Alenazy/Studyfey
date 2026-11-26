import React, { useState, useEffect, useRef } from 'react';
import { Play, Pause, RotateCcw, Volume2, Bell, Coffee, Target } from 'lucide-react';
import { playTimerFinish, playTick } from '../utils/sound';

type TimerMode = 'focus' | 'shortBreak' | 'longBreak';

const MODE_DURATIONS: Record<TimerMode, number> = {
  focus: 25 * 60,
  shortBreak: 5 * 60,
  longBreak: 15 * 60,
};

interface PomodoroTimerProps {
  onFocusComplete?: () => void;
}

export const PomodoroTimer: React.FC<PomodoroTimerProps> = ({ onFocusComplete }) => {
  const [mode, setMode] = useState<TimerMode>('focus');
  const [timeLeft, setTimeLeft] = useState<number>(MODE_DURATIONS.focus);
  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [sessionsCompleted, setSessionsCompleted] = useState<number>(() => {
    return parseInt(localStorage.getItem('studyfey_pomo_sessions') || '0', 10);
  });
  const [isExpanded, setIsExpanded] = useState<boolean>(false);
  const [focusDoneCount, setFocusDoneCount] = useState<number>(0);

  const intervalRef = useRef<number | null>(null);
  const onFocusCompleteRef = useRef(onFocusComplete);
  onFocusCompleteRef.current = onFocusComplete;

  useEffect(() => {
    if (focusDoneCount > 0) {
      onFocusCompleteRef.current?.();
    }
  }, [focusDoneCount]);

  useEffect(() => {
    if (isRunning) {
      intervalRef.current = window.setInterval(() => {
        setTimeLeft((prev) => {
          if (prev <= 1) {
            playTimerFinish();
            if (mode === 'focus') {
              const newSessions = sessionsCompleted + 1;
              setSessionsCompleted(newSessions);
              localStorage.setItem('studyfey_pomo_sessions', newSessions.toString());
              setFocusDoneCount((c) => c + 1);
              // Switch to break
              if (newSessions % 4 === 0) {
                setMode('longBreak');
                return MODE_DURATIONS.longBreak;
              } else {
                setMode('shortBreak');
                return MODE_DURATIONS.shortBreak;
              }
            } else {
              setMode('focus');
              return MODE_DURATIONS.focus;
            }
          }
          return prev - 1;
        });
      }, 1000);
    } else {
      if (intervalRef.current) clearInterval(intervalRef.current);
    }
    return () => {
      if (intervalRef.current) clearInterval(intervalRef.current);
    };
  }, [isRunning, mode, sessionsCompleted]);

  const switchMode = (newMode: TimerMode) => {
    setIsRunning(false);
    setMode(newMode);
    setTimeLeft(MODE_DURATIONS[newMode]);
    playTick();
  };

  const togglePlay = () => {
    setIsRunning(!isRunning);
    playTick();
  };

  const resetTimer = () => {
    setIsRunning(false);
    setTimeLeft(MODE_DURATIONS[mode]);
    playTick();
  };

  const minutes = Math.floor(timeLeft / 60);
  const seconds = timeLeft % 60;
  const formattedTime = `${String(minutes).padStart(2, '0')}:${String(seconds).padStart(2, '0')}`;

  const progress = ((MODE_DURATIONS[mode] - timeLeft) / MODE_DURATIONS[mode]) * 100;

  return (
    <div className="relative">
      {/* Compact Top Header Bar Widget */}
      <div className="flex items-center gap-2 bg-oled-card border border-oled-border rounded-xl px-3 py-1.5 shadow-sm">
        <button
          onClick={() => setIsExpanded(!isExpanded)}
          className="flex items-center gap-2 text-xs font-medium text-zinc-300 hover:text-white transition"
          title="Click to expand Focus Timer controls"
        >
          {mode === 'focus' ? (
            <Target className="w-3.5 h-3.5 text-brand-400 animate-pulse" />
          ) : (
            <Coffee className="w-3.5 h-3.5 text-amber-400" />
          )}
          <span className="font-mono font-bold tracking-tight text-white text-sm">
            {formattedTime}
          </span>
          <span className="text-[10px] text-oled-muted hidden sm:inline uppercase tracking-wider">
            {mode === 'focus' ? 'Focus' : 'Break'}
          </span>
        </button>

        <div className="h-4 w-[1px] bg-oled-border mx-0.5" />

        {/* Play/Pause Button */}
        <button
          onClick={togglePlay}
          className={`p-1.5 rounded-lg transition ${
            isRunning
              ? 'bg-amber-500/20 text-amber-300 hover:bg-amber-500/30'
              : 'bg-brand-500/20 text-brand-300 hover:bg-brand-500/30'
          }`}
          title={isRunning ? 'Pause' : 'Start'}
        >
          {isRunning ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
        </button>

        <button
          onClick={resetTimer}
          className="p-1.5 rounded-lg text-oled-muted hover:text-zinc-200 hover:bg-oled-hover transition"
          title="Reset"
        >
          <RotateCcw className="w-3.5 h-3.5" />
        </button>
      </div>

      {/* Expanded Floating Dropdown Popover */}
      {isExpanded && (
        <div className="absolute right-0 top-12 w-64 p-3 bg-oled-panel border border-oled-border rounded-2xl shadow-2xl z-50 animate-in fade-in zoom-in-95">
          <div className="flex items-center justify-between mb-3 pb-2 border-b border-oled-border">
            <span className="text-xs font-semibold uppercase tracking-wider text-oled-muted">
              Focus Settings
            </span>
            <span className="text-[10px] px-2 py-0.5 rounded-full bg-brand-500/10 text-brand-400 font-medium">
              {sessionsCompleted} completed
            </span>
          </div>

          {/* Mode Switchers */}
          <div className="grid grid-cols-3 gap-1 mb-3 bg-oled-bg p-1 rounded-xl border border-oled-border">
            <button
              onClick={() => switchMode('focus')}
              className={`py-1 text-[11px] rounded-lg font-medium transition ${
                mode === 'focus' ? 'bg-brand-500 text-white shadow-sm' : 'text-oled-muted hover:text-zinc-200'
              }`}
            >
              25m Focus
            </button>
            <button
              onClick={() => switchMode('shortBreak')}
              className={`py-1 text-[11px] rounded-lg font-medium transition ${
                mode === 'shortBreak' ? 'bg-amber-500 text-white shadow-sm' : 'text-oled-muted hover:text-zinc-200'
              }`}
            >
              5m Rest
            </button>
            <button
              onClick={() => switchMode('longBreak')}
              className={`py-1 text-[11px] rounded-lg font-medium transition ${
                mode === 'longBreak' ? 'bg-accent-500 text-white shadow-sm' : 'text-oled-muted hover:text-zinc-200'
              }`}
            >
              15m Rest
            </button>
          </div>

          {/* Progress bar */}
          <div className="w-full bg-zinc-800 rounded-full h-1.5 mb-3 overflow-hidden">
            <div
              className={`h-full transition-all duration-500 ${
                mode === 'focus' ? 'bg-brand-400' : 'bg-amber-400'
              }`}
              style={{ width: `${progress}%` }}
            />
          </div>

          <div className="flex items-center justify-between text-xs text-oled-muted">
            <span className="flex items-center gap-1">
              <Volume2 className="w-3 h-3 text-zinc-400" /> Web Audio Chime
            </span>
            <button
              onClick={() => setIsExpanded(false)}
              className="text-xs text-brand-400 hover:underline"
            >
              Close
            </button>
          </div>
        </div>
      )}
    </div>
  );
};
