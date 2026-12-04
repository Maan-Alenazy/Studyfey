import React, { useState } from 'react';
import { Sparkles, ArrowRight, X, CheckCircle2 } from 'lucide-react';
import {
  STUDY_TRACK_OPTIONS,
  type StudyTrack,
  applyOnboardingTrack,
} from '../services/welcomeSeed';

interface OnboardingModalProps {
  onComplete: (welcomeNoteId: string) => void;
}

export const OnboardingModal: React.FC<OnboardingModalProps> = ({
  onComplete,
}) => {
  const [selectedTrack, setSelectedTrack] = useState<StudyTrack | null>(null);
  const [isCreating, setIsCreating] = useState(false);

  const handleStart = async (track: StudyTrack | null) => {
    if (isCreating) return;
    setIsCreating(true);
    try {
      const result = await applyOnboardingTrack(track);
      onComplete(result.welcomeNoteId);
    } finally {
      setIsCreating(false);
    }
  };

  return (
    <div className="fixed inset-0 z-[120] flex items-center justify-center p-4 bg-black/70 backdrop-blur-md">
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="onboarding-title"
        className="w-full max-w-lg rounded-2xl bg-oled-surface border border-oled-border shadow-2xl overflow-hidden animate-in fade-in zoom-in-95 duration-200"
      >
        <div className="px-6 pt-6 pb-4 border-b border-oled-border flex items-start justify-between gap-4">
          <div className="space-y-1.5">
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-cyan-500/15 border border-cyan-500/30 text-cyan-400 text-[11px] font-semibold">
              <Sparkles size={12} />
              <span>60-Second Setup • 100% Offline</span>
            </div>
            <h2
              id="onboarding-title"
              className="text-xl font-bold text-oled-text tracking-tight"
            >
              What are you studying right now?
            </h2>
            <p className="text-xs text-oled-muted">
              Pick one to auto-create your starter folder, visual quick-tour guide, and 2 starter flashcards.
            </p>
          </div>
          <button
            type="button"
            onClick={() => handleStart(null)}
            disabled={isCreating}
            title="Skip setup"
            className="p-2 rounded-lg text-oled-muted hover:text-oled-text hover:bg-oled-card transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center"
          >
            <X size={18} />
          </button>
        </div>

        <div className="p-6 grid grid-cols-1 sm:grid-cols-2 gap-3">
          {STUDY_TRACK_OPTIONS.map((option) => {
            const active = selectedTrack === option.id;
            return (
              <button
                key={option.id}
                type="button"
                disabled={isCreating}
                onClick={() => setSelectedTrack(option.id)}
                className={`text-left p-4 rounded-xl border transition-all flex flex-col gap-1.5 min-h-[92px] ${
                  active
                    ? 'bg-cyan-500/15 border-cyan-500 ring-1 ring-cyan-500/40'
                    : 'bg-oled-card border-oled-border hover:border-cyan-500/40'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xl leading-none" aria-hidden="true">
                    {option.emoji}
                  </span>
                  {active && (
                    <CheckCircle2 size={16} className="text-cyan-400 shrink-0" />
                  )}
                </div>
                <div className="text-sm font-semibold text-oled-text">
                  {option.label}
                </div>
                <div className="text-[11px] text-oled-muted leading-snug">
                  {option.subtitle}
                </div>
              </button>
            );
          })}
        </div>

        <div className="px-6 py-4 bg-oled-card/50 border-t border-oled-border flex items-center justify-between gap-3">
          <button
            type="button"
            disabled={isCreating}
            onClick={() => handleStart(null)}
            className="px-3.5 py-2 rounded-xl text-xs font-medium text-oled-muted hover:text-oled-text hover:bg-oled-card transition-colors min-h-[40px]"
          >
            Skip for now
          </button>
          <button
            type="button"
            disabled={isCreating}
            onClick={() => handleStart(selectedTrack || 'self_study')}
            className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold shadow-lg shadow-cyan-950/30 transition-all disabled:opacity-60 min-h-[42px]"
          >
            <span>
              {isCreating
                ? 'Setting up...'
                : selectedTrack
                ? 'Create My Workspace'
                : 'Start Quick Tour'}
            </span>
            <ArrowRight size={14} />
          </button>
        </div>
      </div>
    </div>
  );
};
