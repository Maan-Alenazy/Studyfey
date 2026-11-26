import React, { useEffect, useRef, useState } from 'react';
import {
  Sparkles,
  X,
  MessageCircle,
  Brain,
  Flame,
  Droplets,
  Activity,
  RefreshCw,
  ArrowRight,
} from 'lucide-react';
import { db } from '../db';
import type { MascotCelebrationReason, WorkspaceTab } from '../types';
import { normalizeTaskStatus, resolveTaskHorizon } from '../utils/taskHelpers';
import {
  buildVaultCheckInDialogue,
  FEY_CATEGORY_LABELS,
  pickFeyDialogue,
  type FeyDialogueCategory,
  type FeyDialogueEntry,
} from '../utils/feyPetDialogues';

export interface MascotReaction {
  id: number;
  reason: MascotCelebrationReason;
  title: string;
  message: string;
}

interface StudyMascotProps {
  reaction: MascotReaction | null;
  onDismiss: () => void;
  onCheer?: () => void;
  currentTab?: WorkspaceTab;
  onNavigateToTab?: (tab: WorkspaceTab) => void;
}

export const StudyMascot: React.FC<StudyMascotProps> = ({
  reaction,
  onDismiss,
  currentTab = 'files',
  onNavigateToTab,
}) => {
  const isCelebrating = Boolean(reaction);
  const [isChatOpen, setIsChatOpen] = useState(false);
  const [activeDialogue, setActiveDialogue] = useState<FeyDialogueEntry>(() =>
    pickFeyDialogue('encouragement')
  );
  const [lastUserReply, setLastUserReply] = useState<string | null>(null);
  const containerRef = useRef<HTMLDivElement | null>(null);

  // Close interactive chat popover on outside click
  useEffect(() => {
    if (!isChatOpen) return;
    const handleOutside = (e: MouseEvent) => {
      if (
        containerRef.current &&
        !containerRef.current.contains(e.target as Node)
      ) {
        setIsChatOpen(false);
      }
    };
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, [isChatOpen]);

  const handleOpenOrToggleChat = () => {
    if (isCelebrating) {
      onDismiss();
    }
    setIsChatOpen((prev) => {
      const next = !prev;
      if (next) {
        setLastUserReply(null);
        setActiveDialogue((cur) => pickFeyDialogue('any', cur.id));
      }
      return next;
    });
  };

  const handleQuickReply = (
    userText: string,
    category: FeyDialogueCategory | 'any'
  ) => {
    setLastUserReply(userText);
    setActiveDialogue((cur) => pickFeyDialogue(category, cur.id));
  };

  const handleVaultCheckIn = async () => {
    setLastUserReply('How is my study vault looking?');
    try {
      const now = Date.now();
      const [cards, tasks, sessions, notesCount] = await Promise.all([
        db.cards.toArray(),
        db.tasks.toArray(),
        db.feynmanSessions.toArray(),
        db.notes.count(),
      ]);
      const dueCards = cards.filter((c) => c.dueDate <= now).length;
      const openTasks = tasks.filter(
        (t) => normalizeTaskStatus(t.status) !== 'Finished'
      ).length;
      const todayTasks = tasks.filter(
        (t) =>
          normalizeTaskStatus(t.status) !== 'Finished' &&
          resolveTaskHorizon(t) === 'today'
      ).length;
      const feynmanGaps = sessions.filter(
        (s) => s.masteryTag === 'Gap' || s.masteryTag === 'Fuzzy' || s.status !== 'mastered'
      ).length;

      setActiveDialogue(
        buildVaultCheckInDialogue(currentTab, {
          dueCards,
          openTasks,
          todayTasks,
          feynmanGaps,
          notesCount,
        })
      );
    } catch {
      setActiveDialogue(pickFeyDialogue('encouragement', activeDialogue.id));
    }
  };

  const categoryBadgeStyle = (cat: FeyDialogueCategory) => {
    switch (cat) {
      case 'feynman':
        return 'bg-accent-500/15 border-accent-500/35 text-accent-300';
      case 'crunch':
        return 'bg-amber-500/15 border-amber-500/35 text-amber-300';
      case 'wellness':
        return 'bg-emerald-500/15 border-emerald-500/35 text-emerald-300';
      case 'checkin':
        return 'bg-brand-500/15 border-brand-500/35 text-brand-300';
      case 'encouragement':
      default:
        return 'bg-indigo-500/15 border-indigo-500/35 text-indigo-300';
    }
  };

  return (
    <div ref={containerRef} className="relative flex items-center">
      {/* Compact Fey Owl Mascot Badge docked neatly in the header */}
      <button
        type="button"
        onClick={handleOpenOrToggleChat}
        className={`relative flex items-center justify-center w-8 h-8 rounded-xl border transition-all duration-300 ${
          isCelebrating
            ? 'bg-emerald-500/20 border-emerald-400/60 shadow-lg shadow-emerald-500/25 scale-110 animate-bounce'
            : isChatOpen
            ? 'bg-brand-500/20 border-brand-400 shadow-md shadow-brand-500/20 scale-105'
            : 'bg-oled-card border-oled-border hover:border-brand-500/50 hover:scale-105'
        }`}
        title={
          isCelebrating
            ? reaction?.title
            : 'Tap Fey Pet for encouragement, Feynman nudges & check-ins'
        }
        aria-label="Fey Study Mascot"
      >
        {/* Custom Geometric Owl SVG */}
        <svg
          viewBox="0 0 32 32"
          className="w-5 h-5"
          fill="none"
          xmlns="http://www.w3.org/2000/svg"
        >
          <path
            d="M8 10L6 5L12 8"
            stroke={isCelebrating ? '#34d399' : '#818cf8'}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <path
            d="M24 10L26 5L20 8"
            stroke={isCelebrating ? '#34d399' : '#22d3ee'}
            strokeWidth="2"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <rect
            x="6"
            y="8"
            width="20"
            height="18"
            rx="9"
            fill={isCelebrating ? '#064e3b' : '#18181b'}
            stroke={isCelebrating ? '#34d399' : '#6366f1'}
            strokeWidth="1.8"
          />
          {isCelebrating ? (
            <>
              <path
                d="M10.5 16C11.2 14.5 12.8 14.5 13.5 16"
                stroke="#6ee7b7"
                strokeWidth="2"
                strokeLinecap="round"
              />
              <path
                d="M18.5 16C19.2 14.5 20.8 14.5 21.5 16"
                stroke="#6ee7b7"
                strokeWidth="2"
                strokeLinecap="round"
              />
            </>
          ) : (
            <>
              <circle cx="12" cy="15.5" r="2.2" fill="#e4e4e7" />
              <circle cx="20" cy="15.5" r="2.2" fill="#e4e4e7" />
              <circle cx="12.4" cy="15.2" r="0.9" fill="#09090b" />
              <circle cx="20.4" cy="15.2" r="0.9" fill="#09090b" />
            </>
          )}
          <path d="M16 18L14.3 20.2H17.7L16 18Z" fill="#fbbf24" />
        </svg>

        {isCelebrating && (
          <span className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-amber-400 flex items-center justify-center animate-ping" />
        )}
      </button>

      {/* Celebratory Reaction Popover */}
      {reaction && !isChatOpen && (
        <div
          key={reaction.id}
          className="fixed right-4 top-14 z-50 w-72 p-3.5 rounded-2xl bg-oled-panel border border-emerald-500/45 shadow-2xl shadow-emerald-500/15 animate-in fade-in zoom-in-95 duration-200"
        >
          <div className="flex items-start gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-emerald-500/15 border border-emerald-500/30 flex items-center justify-center flex-shrink-0 text-emerald-300">
              <Sparkles className="w-4 h-4" />
            </div>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-emerald-300">
                  {reaction.title}
                </span>
                <button
                  type="button"
                  onClick={onDismiss}
                  className="p-0.5 text-oled-muted hover:text-white rounded"
                  aria-label="Dismiss mascot reaction"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-[11px] text-zinc-300 mt-0.5 leading-relaxed">
                {reaction.message}
              </p>
              <button
                type="button"
                onClick={handleOpenOrToggleChat}
                className="mt-2 inline-flex items-center gap-1 text-[10px] font-semibold text-brand-300 hover:underline"
              >
                <MessageCircle className="w-3 h-3" />
                Chat with Fey
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Fey Pet Companion Chat Popover */}
      {isChatOpen && (
        <div className="fixed right-4 top-14 z-50 w-80 sm:w-96 rounded-2xl bg-oled-panel border border-brand-500/40 shadow-2xl shadow-black/60 overflow-hidden animate-in fade-in zoom-in-95 duration-200">
          {/* Header */}
          <div className="px-4 py-3 border-b border-oled-border bg-oled-card/80 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2 min-w-0">
              <span className="text-xs font-bold text-white">Fey Companion</span>
              <span
                className={`text-[10px] font-semibold px-2 py-0.5 rounded-full border ${categoryBadgeStyle(
                  activeDialogue.category
                )}`}
              >
                {FEY_CATEGORY_LABELS[activeDialogue.category]}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setIsChatOpen(false)}
              className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
              aria-label="Close Fey Pet chat"
            >
              <X className="w-4 h-4" />
            </button>
          </div>

          {/* Conversation Body */}
          <div className="p-4 space-y-3">
            {lastUserReply && (
              <div className="flex justify-end">
                <div className="px-3 py-1.5 rounded-2xl rounded-tr-sm bg-brand-500/20 border border-brand-500/35 text-[11px] font-medium text-brand-200">
                  {lastUserReply}
                </div>
              </div>
            )}

            <div className="p-3.5 rounded-2xl rounded-tl-sm bg-oled-card border border-oled-border space-y-1.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">
                  {activeDialogue.title}
                </span>
                <button
                  type="button"
                  onClick={() =>
                    setActiveDialogue((cur) =>
                      pickFeyDialogue(
                        cur.category === 'checkin' ? 'any' : cur.category,
                        cur.id
                      )
                    )
                  }
                  className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
                  title="Show another message"
                  aria-label="Next Fey message"
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                </button>
              </div>
              <p className="text-xs text-zinc-300 leading-relaxed">
                {activeDialogue.message}
              </p>

              {activeDialogue.suggestedTab && onNavigateToTab && (
                <div className="pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onNavigateToTab(activeDialogue.suggestedTab!);
                      setIsChatOpen(false);
                    }}
                    className="inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-brand-500/20 hover:bg-brand-500/30 border border-brand-500/35 text-brand-200 text-[11px] font-semibold transition"
                  >
                    <span>{activeDialogue.suggestedActionLabel || 'Go Now'}</span>
                    <ArrowRight className="w-3 h-3" />
                  </button>
                </div>
              )}
            </div>

            {/* Interactive Quick-Chat Replies */}
            <div className="space-y-1.5">
              <span className="text-[10px] uppercase font-bold tracking-wider text-oled-muted block">
                Quick Replies
              </span>
              <div className="flex flex-wrap gap-1.5">
                <button
                  type="button"
                  onClick={() =>
                    handleQuickReply('Give me a study boost!', 'encouragement')
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-bg hover:bg-indigo-500/15 border border-oled-border hover:border-indigo-500/40 text-[11px] font-medium text-zinc-200 transition"
                >
                  <Sparkles className="w-3 h-3 text-indigo-400" />
                  Motivate me
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleQuickReply('Remind me how to Feynman check.', 'feynman')
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-bg hover:bg-accent-500/15 border border-oled-border hover:border-accent-500/40 text-[11px] font-medium text-zinc-200 transition"
                >
                  <Brain className="w-3 h-3 text-accent-400" />
                  Feynman tip
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleQuickReply('I am in exam crunch mode!', 'crunch')
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-bg hover:bg-amber-500/15 border border-oled-border hover:border-amber-500/40 text-[11px] font-medium text-zinc-200 transition"
                >
                  <Flame className="w-3 h-3 text-amber-400" />
                  Exam crunch
                </button>
                <button
                  type="button"
                  onClick={() =>
                    handleQuickReply('Check-in on rest & water.', 'wellness')
                  }
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-bg hover:bg-emerald-500/15 border border-oled-border hover:border-emerald-500/40 text-[11px] font-medium text-zinc-200 transition"
                >
                  <Droplets className="w-3 h-3 text-emerald-400" />
                  Rest &amp; water
                </button>
                <button
                  type="button"
                  onClick={handleVaultCheckIn}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-bg hover:bg-brand-500/15 border border-oled-border hover:border-brand-500/40 text-[11px] font-medium text-zinc-200 transition"
                >
                  <Activity className="w-3 h-3 text-brand-400" />
                  Vault check-in
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
