import React, { useState, useEffect } from 'react';
import {
  Sparkles,
  Plus,
  BookOpen,
  Brain,
  CheckCircle2,
  AlertTriangle,
  ArrowRight,
  ArrowLeft,
  FileText,
  Layers,
  CheckSquare,
  Award,
  Trash2,
  PenTool,
  Save,
  Check,
  Filter,
  Bot,
  PanelLeftOpen,
  PanelLeftClose,
  X,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { db } from '../db';
import type { FeynmanMasteryTag, FeynmanSession, Note, MindNode, Deck, Flashcard } from '../types';
import { StylusCanvas } from './StylusCanvas';
import { playChimeSuccess, playTick } from '../utils/sound';
import { FeynmanAiModal } from '../components/FeynmanAiModal';
import {
  FEYNMAN_PREFS_EVENT,
  loadFeynmanAiPreferences,
  type FeynmanAiPreferences,
} from '../utils/feynmanAi';

interface FeynmanWorkspaceProps {
  initialNoteId?: string;
  initialSessionId?: string;
  onNavigateToNotes?: (noteId: string) => void;
  onNavigateToCards?: (deckId: string) => void;
  onNavigateToTasks?: () => void;
  onGapCleared?: (conceptName: string) => void;
}

const MASTERY_TAGS: FeynmanMasteryTag[] = ['Clear', 'Fuzzy', 'Gap'];

const MASTERY_STYLES: Record<
  FeynmanMasteryTag,
  { pill: string; active: string; dot: string }
> = {
  Clear: {
    pill: 'bg-emerald-500/15 border-emerald-500/30 text-emerald-300',
    active: 'bg-emerald-500/25 border-emerald-400 text-emerald-200 font-bold',
    dot: 'bg-emerald-400',
  },
  Fuzzy: {
    pill: 'bg-amber-500/15 border-amber-500/30 text-amber-300',
    active: 'bg-amber-500/25 border-amber-400 text-amber-200 font-bold',
    dot: 'bg-amber-400',
  },
  Gap: {
    pill: 'bg-red-500/15 border-red-500/30 text-red-300',
    active: 'bg-red-500/25 border-red-400 text-red-200 font-bold',
    dot: 'bg-red-400',
  },
};

function getEffectiveMasteryTag(session: FeynmanSession): FeynmanMasteryTag {
  if (
    session.masteryTag === 'Clear' ||
    session.masteryTag === 'Fuzzy' ||
    session.masteryTag === 'Gap'
  ) {
    return session.masteryTag;
  }
  if (session.status === 'mastered') return 'Clear';
  if (session.status === 'reviewed') return 'Fuzzy';
  return 'Gap';
}

function countWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;
  return trimmed.split(/\s+/).length;
}

export const FeynmanWorkspace: React.FC<FeynmanWorkspaceProps> = ({
  initialNoteId,
  initialSessionId,
  onNavigateToNotes,
  onNavigateToCards,
  onNavigateToTasks,
  onGapCleared,
}) => {
  const [sessions, setSessions] = useState<FeynmanSession[]>([]);
  const [selectedSession, setSelectedSession] = useState<FeynmanSession | null>(null);

  const [notesList, setNotesList] = useState<Note[]>([]);
  const [nodesList, setNodesList] = useState<MindNode[]>([]);
  const [decksList, setDecksList] = useState<Deck[]>([]);

  // Sidebar filter & responsive drawer
  const [showGapsOnly, setShowGapsOnly] = useState(false);
  const [isSessionsOpen, setIsSessionsOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 640
  );

  // Current step in 4-step wizard
  const [currentStep, setCurrentStep] = useState<1 | 2 | 3 | 4>(1);

  // Form states for active session
  const [conceptName, setConceptName] = useState('');
  const [linkedNoteId, setLinkedNoteId] = useState<string>('');
  const [linkedNodeId, setLinkedNodeId] = useState<string>('');
  const [explanation, setExplanation] = useState('');
  const [gapNotes, setGapNotes] = useState<string[]>([]);
  const [newGapInput, setNewGapInput] = useState('');
  const [confusionPoints, setConfusionPoints] = useState<string[]>([]);
  const [newConfusionInput, setNewConfusionInput] = useState('');
  const [simplifiedSummary, setSimplifiedSummary] = useState('');

  // Conversion feedback messages
  const [exportNoteMsg, setExportNoteMsg] = useState(false);
  const [exportCardsMsg, setExportCardsMsg] = useState(false);
  const [exportTaskMsg, setExportTaskMsg] = useState(false);
  const [turnIntoCardMsg, setTurnIntoCardMsg] = useState(false);

  // Feynman AI Assistant & Entry Choice Modal state
  const [aiPrefs, setAiPrefs] = useState<FeynmanAiPreferences>(() =>
    loadFeynmanAiPreferences()
  );
  const [isAiModalOpen, setIsAiModalOpen] = useState<boolean>(() => {
    const initial = loadFeynmanAiPreferences();
    return initial.aiEnabled && initial.preferredMode === null;
  });
  const [aiModalInitialView, setAiModalInitialView] = useState<
    'choose' | 'ollama' | 'byok' | 'external'
  >('choose');

  useEffect(() => {
    loadData();
  }, [initialSessionId]);

  useEffect(() => {
    const syncPrefs = () => {
      const latest = loadFeynmanAiPreferences();
      setAiPrefs(latest);
      if (!latest.aiEnabled) {
        setIsAiModalOpen(false);
      }
    };
    window.addEventListener(FEYNMAN_PREFS_EVENT, syncPrefs);
    window.addEventListener('storage', syncPrefs);
    return () => {
      window.removeEventListener(FEYNMAN_PREFS_EVENT, syncPrefs);
      window.removeEventListener('storage', syncPrefs);
    };
  }, []);

  const loadData = async () => {
    try {
      const [allSessions, allNotes, allNodes, allDecks] = await Promise.all([
        db.feynmanSessions.toArray(),
        db.notes.toArray(),
        db.mindNodes.toArray(),
        db.decks.toArray(),
      ]);

      setSessions(allSessions);
      setNotesList(allNotes);
      setNodesList(allNodes);
      setDecksList(allDecks);

      if (initialSessionId) {
        const targetSession = allSessions.find((s) => s.id === initialSessionId);
        if (targetSession) {
          loadSessionIntoState(targetSession);
          return;
        }
      }

      if (initialNoteId) {
        const linkedNote = allNotes.find((n) => n.id === initialNoteId);
        if (linkedNote) {
          handleNewSession(linkedNote.title, linkedNote.id);
          return;
        }
      }

      if (allSessions.length > 0 && !selectedSession) {
        loadSessionIntoState(allSessions[0]);
      }
    } catch (err) {
      console.warn('Failed to load Feynman sessions:', err);
    }
  };

  const loadSessionIntoState = (session: FeynmanSession) => {
    setSelectedSession(session);
    setConceptName(session.conceptName);
    setLinkedNoteId(session.linkedNoteId || '');
    setLinkedNodeId(session.linkedNodeId || '');
    setExplanation(session.explanation);
    setGapNotes(session.gapNotes || []);
    setConfusionPoints(session.confusionPoints || []);
    setSimplifiedSummary(session.simplifiedSummary || '');
    setCurrentStep(1);
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      setIsSessionsOpen(false);
    }
  };

  // Create new session
  const handleNewSession = async (defaultTitle?: string, noteId?: string) => {
    const newSession: FeynmanSession = {
      id: `feynman-${Date.now()}`,
      conceptName: defaultTitle || 'New Concept',
      linkedNoteId: noteId,
      explanation: '',
      gapNotes: [],
      confusionPoints: [],
      simplifiedSummary: '',
      status: 'draft',
      masteryTag: 'Gap',
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await db.feynmanSessions.add(newSession);
    setSessions((prev) => [newSession, ...prev]);
    loadSessionIntoState(newSession);

    const latestPrefs = loadFeynmanAiPreferences();
    setAiPrefs(latestPrefs);
    if (latestPrefs.aiEnabled && latestPrefs.preferredMode === null) {
      setAiModalInitialView('choose');
      setIsAiModalOpen(true);
    }
  };

  const handleOpenAiAssistant = () => {
    const latestPrefs = loadFeynmanAiPreferences();
    setAiPrefs(latestPrefs);
    if (!latestPrefs.aiEnabled) return;
    if (
      latestPrefs.preferredMode === 'ollama' ||
      latestPrefs.preferredMode === 'byok' ||
      latestPrefs.preferredMode === 'external'
    ) {
      setAiModalInitialView(latestPrefs.preferredMode);
    } else {
      setAiModalInitialView('choose');
    }
    setIsAiModalOpen(true);
  };

  // Save changes to IndexedDB
  const saveSession = async (updates: Partial<FeynmanSession> = {}) => {
    if (!selectedSession) return;

    const updated: FeynmanSession = {
      ...selectedSession,
      conceptName,
      linkedNoteId: linkedNoteId || undefined,
      linkedNodeId: linkedNodeId || undefined,
      explanation,
      gapNotes,
      confusionPoints,
      simplifiedSummary,
      updatedAt: Date.now(),
      ...updates,
    };

    setSelectedSession(updated);
    setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    await db.feynmanSessions.put(updated);
  };

  // Delete session
  const handleDeleteSession = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm('Delete this Feynman study session?')) {
      await db.feynmanSessions.delete(id);
      setSessions((prev) => prev.filter((s) => s.id !== id));
      if (selectedSession?.id === id) {
        setSelectedSession(null);
      }
    }
  };

  // Add Gap / Confusion
  const handleAddGap = () => {
    if (!newGapInput.trim()) return;
    const updated = [...gapNotes, newGapInput.trim()];
    setGapNotes(updated);
    setNewGapInput('');
    saveSession({ gapNotes: updated });
  };

  const handleAddConfusion = () => {
    if (!newConfusionInput.trim()) return;
    const updated = [...confusionPoints, newConfusionInput.trim()];
    setConfusionPoints(updated);
    setNewConfusionInput('');
    saveSession({ confusionPoints: updated });
  };

  // Conversion 1: Export to Files as Note
  const handleExportAsNote = async () => {
    if (!selectedSession) return;

    const noteContent = `# ${conceptName}: Feynman Synthesis

## Plain Explanation
${explanation || 'No explanation recorded.'}

## Knowledge Gaps Identified
${gapNotes.length > 0 ? gapNotes.map((g) => `- ${g}`).join('\n') : '- None recorded.'}

## Specific Confusion Points
${confusionPoints.length > 0 ? confusionPoints.map((c) => `- ${c}`).join('\n') : '- None recorded.'}

## Final Simplified Summary
> ${simplifiedSummary || 'Mastered without ambiguities.'}
`;

    const newNote: Note = {
      id: `note-feynman-${Date.now()}`,
      folderId: null,
      title: `${conceptName} (Feynman Simplified)`,
      content: noteContent,
      paperType: 'lined',
      tags: ['Feynman Technique', 'Simplified Concept'],
      createdAt: Date.now(),
      updatedAt: Date.now(),
    };

    await db.notes.add(newNote);
    setExportNoteMsg(true);
    setTimeout(() => setExportNoteMsg(false), 3000);
  };

  // Update 3-state mastery tag on any Feynman node/session
  const handleSetMasteryTag = async (
    session: FeynmanSession,
    tag: FeynmanMasteryTag,
    e?: React.MouseEvent
  ) => {
    e?.stopPropagation();
    const previousTag = getEffectiveMasteryTag(session);
    const nextStatus: FeynmanSession['status'] =
      tag === 'Clear' ? 'mastered' : tag === 'Fuzzy' ? 'reviewed' : 'draft';

    const updated: FeynmanSession = {
      ...session,
      ...(selectedSession?.id === session.id
        ? {
            conceptName,
            linkedNoteId: linkedNoteId || undefined,
            linkedNodeId: linkedNodeId || undefined,
            explanation,
            gapNotes,
            confusionPoints,
            simplifiedSummary,
          }
        : {}),
      masteryTag: tag,
      status: nextStatus,
      updatedAt: Date.now(),
    };

    setSessions((prev) => prev.map((s) => (s.id === updated.id ? updated : s)));
    if (selectedSession?.id === updated.id) {
      setSelectedSession(updated);
    }
    await db.feynmanSessions.put(updated);

    if (previousTag === 'Gap' && tag === 'Clear') {
      playChimeSuccess();
      onGapCleared?.(updated.conceptName || 'Concept');
    }
  };

  // Resolve or auto-create a target deck for Feynman flashcards
  const ensureTargetDeck = async (): Promise<Deck> => {
    if (decksList.length > 0) return decksList[0];
    const existing = await db.decks.toArray();
    if (existing.length > 0) {
      setDecksList(existing);
      return existing[0];
    }
    const created: Deck = {
      id: `deck-feynman-${Date.now()}`,
      title: 'Feynman Concepts',
      description: 'Active-recall flashcards generated from Feynman Studio nodes.',
      createdAt: Date.now(),
    };
    await db.decks.add(created);
    setDecksList([created]);
    return created;
  };

  // 1-Click: Turn active Feynman node into a linked SM-2 Flashcard
  const handleTurnIntoFlashcard = async () => {
    if (!selectedSession) return;
    const targetDeck = await ensureTargetDeck();
    const now = Date.now();
    const title = conceptName.trim() || selectedSession.conceptName || 'Untitled Concept';
    const answerBody =
      simplifiedSummary.trim() ||
      explanation.trim() ||
      (confusionPoints.length > 0
        ? `Key knowledge gaps:\n${confusionPoints.map((p) => `- ${p}`).join('\n')}`
        : `Clarify and explain ${title} in simple, jargon-free terms.`);

    const newCard: Flashcard = {
      id: `card-feynman-node-${now}`,
      deckId: targetDeck.id,
      noteId: linkedNoteId || undefined,
      feynmanSessionId: selectedSession.id,
      feynmanNodeId: linkedNodeId || selectedSession.id,
      front: `Feynman Recall: ${title}`,
      back: answerBody,
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now,
    };

    await db.cards.add(newCard);
    playTick();
    setTurnIntoCardMsg(true);
    setTimeout(() => setTurnIntoCardMsg(false), 3000);
  };

  // Conversion 2: Convert Gaps to Cards in Deck
  const handleExportToCards = async () => {
    if (!selectedSession) return;
    const targetDeck = await ensureTargetDeck();
    const now = Date.now();

    const newCards: Flashcard[] = confusionPoints.map((pt, idx) => ({
      id: `card-feynman-${now}-${idx}`,
      deckId: targetDeck.id,
      noteId: linkedNoteId || undefined,
      feynmanSessionId: selectedSession.id,
      feynmanNodeId: linkedNodeId || selectedSession.id,
      front: `Feynman Gap for ${conceptName}: ${pt}`,
      back: `Review and clarify the underlying mechanism for ${conceptName}.`,
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now,
    }));

    if (newCards.length > 0) {
      await db.cards.bulkAdd(newCards);
      setExportCardsMsg(true);
      setTimeout(() => setExportCardsMsg(false), 3000);
    }
  };

  // Conversion 3: Add Review Task to Kanban
  const handleExportToTasks = async () => {
    if (!selectedSession) return;

    const newTask = {
      id: `task-feynman-${Date.now()}`,
      title: `Review Feynman Gaps: ${conceptName}`,
      description: `Follow up on identified knowledge gaps: ${gapNotes.join(', ')}`,
      status: "Today's Focus" as const,
      priority: 'High' as const,
      subject: 'Feynman Review',
      order: 0,
      createdAt: Date.now(),
    };

    await db.tasks.add(newTask);
    setExportTaskMsg(true);
    setTimeout(() => setExportTaskMsg(false), 3000);
  };

  // Mark Concept as Mastered
  const handleMarkMastered = async () => {
    const previousTag = selectedSession ? getEffectiveMasteryTag(selectedSession) : null;
    await saveSession({ status: 'mastered', masteryTag: 'Clear' });
    playChimeSuccess();
    if (previousTag === 'Gap') {
      onGapCleared?.(conceptName || selectedSession?.conceptName || 'Concept');
    }
    try {
      confetti({
        particleCount: 100,
        spread: 80,
        origin: { y: 0.6 },
      });
    } catch (e) {}
  };

  const gapCount = sessions.filter((s) => getEffectiveMasteryTag(s) === 'Gap').length;
  const visibleSessions = showGapsOnly
    ? sessions.filter((s) => getEffectiveMasteryTag(s) === 'Gap')
    : sessions;
  const activeMasteryTag = selectedSession ? getEffectiveMasteryTag(selectedSession) : 'Gap';
  const explanationWords = countWords(explanation);
  const summaryWords = countWords(simplifiedSummary);

  return (
    <div className="flex h-full w-full bg-oled-bg text-oled-text overflow-hidden select-none relative">
      {/* Sessions Left Sidebar (slide-over drawer on phones < 640px, docked on sm:+) */}
      {isSessionsOpen && (
      <>
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[1px] z-30 sm:hidden"
        onClick={() => setIsSessionsOpen(false)}
        aria-hidden="true"
      />
      <aside className="fixed inset-y-0 left-0 z-40 sm:static sm:z-auto w-[82vw] max-w-[300px] sm:w-72 bg-oled-panel border-r border-oled-border flex flex-col h-full flex-shrink-0 shadow-2xl sm:shadow-none">
        <div className="p-4 border-b border-oled-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Sparkles className="w-5 h-5 text-accent-400" />
            <h2 className="text-sm font-bold text-white">Feynman Studio</h2>
          </div>
          <div className="flex items-center gap-1">
            <button
              onClick={() => handleNewSession()}
              className="p-1.5 rounded-xl bg-brand-500/20 text-brand-300 hover:bg-brand-500/30 transition"
              title="New Feynman Session"
            >
              <Plus className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={() => setIsSessionsOpen(false)}
              className="sm:hidden p-1.5 rounded-xl text-oled-muted hover:text-white hover:bg-oled-hover transition"
              aria-label="Close Concepts Drawer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Show Gaps Only Filter Toggle */}
        <div className="px-3 pt-3 pb-1">
          <button
            onClick={() => setShowGapsOnly((prev) => !prev)}
            className={`w-full flex items-center justify-between px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
              showGapsOnly
                ? 'bg-red-500/15 border-red-500/40 text-red-300'
                : 'bg-oled-card border-oled-border text-oled-muted hover:text-white hover:border-zinc-600'
            }`}
          >
            <span className="flex items-center gap-1.5">
              <Filter className="w-3.5 h-3.5" />
              <span>Show Gaps Only</span>
            </span>
            <span
              className={`px-1.5 py-0.5 rounded-full text-[10px] font-bold ${
                showGapsOnly ? 'bg-red-500/25 text-red-200' : 'bg-zinc-800 text-zinc-400'
              }`}
            >
              {gapCount}
            </span>
          </button>
        </div>

        {/* Sessions List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {visibleSessions.map((sess) => {
            const isSelected = selectedSession?.id === sess.id;
            const tag = getEffectiveMasteryTag(sess);
            return (
              <div
                key={sess.id}
                onClick={() => loadSessionIntoState(sess)}
                className={`group p-3 rounded-2xl border cursor-pointer transition ${
                  isSelected
                    ? 'bg-zinc-800 border-accent-500 shadow-md'
                    : 'bg-oled-card border-oled-border hover:border-zinc-600'
                }`}
              >
                <div className="flex items-start justify-between">
                  <h4 className="text-xs font-bold text-white truncate max-w-[170px]">
                    {sess.conceptName}
                  </h4>
                  <button
                    onClick={(e) => handleDeleteSession(sess.id, e)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {/* 3-State Mastery Tag Controls + Gap Count */}
                <div className="flex items-center justify-between gap-2 mt-2.5 text-[10px]">
                  <div className="flex items-center gap-1">
                    {MASTERY_TAGS.map((option) => {
                      const active = tag === option;
                      return (
                        <button
                          key={option}
                          type="button"
                          onClick={(e) => handleSetMasteryTag(sess, option, e)}
                          className={`px-1.5 py-0.5 rounded-full border transition flex items-center gap-1 ${
                            active
                              ? MASTERY_STYLES[option].active
                              : 'bg-oled-bg/60 border-oled-border text-zinc-500 hover:text-zinc-300'
                          }`}
                          title={`Mark as ${option}`}
                        >
                          <span
                            className={`w-1.5 h-1.5 rounded-full ${
                              active ? MASTERY_STYLES[option].dot : 'bg-zinc-600'
                            }`}
                          />
                          <span>{option}</span>
                        </button>
                      );
                    })}
                  </div>
                  <span className="text-oled-muted flex-shrink-0">
                    {sess.confusionPoints?.length || 0} gaps
                  </span>
                </div>
              </div>
            );
          })}

          {visibleSessions.length === 0 && (
            <div className="text-center py-8 px-3 text-xs text-oled-muted space-y-2">
              <p>
                {showGapsOnly
                  ? 'No Gap nodes match this filter.'
                  : 'No Feynman nodes yet.'}
              </p>
              {showGapsOnly && (
                <button
                  onClick={() => setShowGapsOnly(false)}
                  className="px-3 py-1 rounded-lg bg-oled-card border border-oled-border text-zinc-300 hover:text-white transition"
                >
                  Show All Nodes
                </button>
              )}
            </div>
          )}
        </div>
      </aside>
      </>
      )}

      {/* Main Feynman Studio Stepper */}
      {selectedSession ? (
        <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden bg-oled-bg">
          {/* Top 4-Step Navigation Stepper Header */}
          <header className="px-4 sm:px-6 py-3 sm:py-4 bg-oled-panel border-b border-oled-border flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => setIsSessionsOpen((v) => !v)}
                  className="p-1.5 rounded-xl bg-oled-card border border-oled-border text-oled-muted hover:text-white transition flex-shrink-0"
                  title={isSessionsOpen ? 'Hide Concepts Sidebar' : 'Show Concepts Sidebar'}
                  aria-label="Toggle Concepts Sidebar"
                >
                  {isSessionsOpen ? (
                    <PanelLeftClose className="w-4 h-4" />
                  ) : (
                    <PanelLeftOpen className="w-4 h-4 text-brand-400" />
                  )}
                </button>
                <h3 className="text-base font-bold text-white flex items-center gap-2 truncate">
                  <Sparkles className="w-4 h-4 text-brand-400 flex-shrink-0" />
                  <span className="truncate">{conceptName}</span>
                </h3>
                {/* Active Node 3-State Mastery Tag */}
                <div className="flex items-center gap-1 bg-oled-card p-0.5 rounded-full border border-oled-border">
                  {MASTERY_TAGS.map((option) => {
                    const active = activeMasteryTag === option;
                    return (
                      <button
                        key={option}
                        type="button"
                        onClick={() => handleSetMasteryTag(selectedSession, option)}
                        className={`px-2 py-0.5 rounded-full text-[10px] border transition flex items-center gap-1 ${
                          active
                            ? MASTERY_STYLES[option].active
                            : 'border-transparent text-oled-muted hover:text-white'
                        }`}
                      >
                        <span
                          className={`w-1.5 h-1.5 rounded-full ${
                            active ? MASTERY_STYLES[option].dot : 'bg-zinc-600'
                          }`}
                        />
                        <span>{option}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
              <p className="text-xs text-oled-muted mt-0.5">
                Step {currentStep} of 4: {
                  currentStep === 1
                    ? 'Select & Frame Concept'
                    : currentStep === 2
                    ? 'Teach It Simply'
                    : currentStep === 3
                    ? 'Spot Knowledge Gaps'
                    : 'Simplify & Convert'
                }
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {/* Feynman AI Assistant Button (only when AI features are enabled) */}
              {aiPrefs.aiEnabled && (
                <button
                  type="button"
                  onClick={handleOpenAiAssistant}
                  className="px-3 py-1.5 rounded-xl bg-brand-500/15 border border-brand-500/35 hover:bg-brand-500/25 text-brand-300 text-xs font-semibold flex items-center gap-1.5 transition"
                  title="Open Feynman AI Assistant (Local Ollama, BYOK, or External AI Apps)"
                >
                  <Bot className="w-3.5 h-3.5" />
                  <span>Feynman AI Assistant</span>
                  {aiPrefs.preferredMode && (
                    <span className="px-1.5 py-0.5 rounded-full bg-oled-bg/80 border border-oled-border text-[9px] uppercase text-zinc-300">
                      {aiPrefs.preferredMode === 'ollama'
                        ? 'Ollama'
                        : aiPrefs.preferredMode === 'byok'
                        ? aiPrefs.byokProvider
                        : aiPrefs.preferredMode === 'external'
                        ? 'External'
                        : 'Manual'}
                    </span>
                  )}
                </button>
              )}

              {/* 1-Click Turn into Flashcard Button */}
              <button
                type="button"
                onClick={handleTurnIntoFlashcard}
                className="px-3 py-1.5 rounded-xl bg-accent-500/15 border border-accent-500/30 hover:bg-accent-500/25 text-accent-300 text-xs font-semibold flex items-center gap-1.5 transition"
                title="Create a linked SM-2 flashcard pointing back to this Feynman node"
              >
                {turnIntoCardMsg ? (
                  <>
                    <Check className="w-3.5 h-3.5 text-emerald-400" />
                    <span className="text-emerald-300">Flashcard Created!</span>
                  </>
                ) : (
                  <>
                    <Layers className="w-3.5 h-3.5" />
                    <span>Turn into Flashcard</span>
                  </>
                )}
              </button>

              {/* Stepper Buttons */}
              <div className="flex items-center gap-1 bg-oled-card p-1 rounded-2xl border border-oled-border">
                {([1, 2, 3, 4] as const).map((stepNum) => (
                  <button
                    key={stepNum}
                    onClick={() => setCurrentStep(stepNum)}
                    className={`px-3 py-1.5 rounded-xl text-xs font-bold transition flex items-center gap-1.5 ${
                      currentStep === stepNum
                        ? 'bg-brand-500 text-white shadow-sm'
                        : 'text-oled-muted hover:text-white'
                    }`}
                  >
                    <span className="w-4 h-4 rounded-full bg-zinc-900/60 flex items-center justify-center text-[10px]">
                      {stepNum}
                    </span>
                    <span className="hidden md:inline">
                      {stepNum === 1
                        ? 'Select'
                        : stepNum === 2
                        ? 'Teach'
                        : stepNum === 3
                        ? 'Gaps'
                        : 'Convert'}
                    </span>
                  </button>
                ))}
              </div>
            </div>
          </header>

          {/* Stepper Body Content */}
          <div className="flex-1 overflow-y-auto p-4 sm:p-6 md:p-8 max-w-4xl mx-auto w-full">
            {/* Step 1: Select Concept & Link Source */}
            {currentStep === 1 && (
              <div className="space-y-6 animate-in fade-in duration-200">
                <div className="bg-oled-panel border border-oled-border rounded-2xl p-6 space-y-4">
                  <h4 className="text-sm font-bold text-white uppercase tracking-wider text-brand-300">
                    1. Choose the Concept to Master
                  </h4>
                  <p className="text-xs text-oled-muted leading-relaxed">
                    Choose a concept you want to deeply internalize. The best topics are ones you thought you understood until you had to explain them clearly without jargon.
                  </p>

                  <div>
                    <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                      Concept Name
                    </label>
                    <input
                      type="text"
                      value={conceptName}
                      onChange={(e) => {
                        setConceptName(e.target.value);
                        saveSession({ conceptName: e.target.value });
                      }}
                      placeholder="e.g. Entropy & The Second Law of Thermodynamics"
                      className="w-full bg-oled-card border border-oled-border rounded-xl px-4 py-2.5 text-sm text-white focus:outline-none focus:border-brand-500 font-semibold"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    <div>
                      <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                        Link to Note in Vault (Optional)
                      </label>
                      <select
                        value={linkedNoteId}
                        onChange={(e) => {
                          setLinkedNoteId(e.target.value);
                          saveSession({ linkedNoteId: e.target.value || undefined });
                        }}
                        className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                      >
                        <option value="">(None)</option>
                        {notesList.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.title}
                          </option>
                        ))}
                      </select>
                    </div>

                    <div>
                      <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                        Link to Mind-Map Node (Optional)
                      </label>
                      <select
                        value={linkedNodeId}
                        onChange={(e) => {
                          setLinkedNodeId(e.target.value);
                          saveSession({ linkedNodeId: e.target.value || undefined });
                        }}
                        className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                      >
                        <option value="">(None)</option>
                        {nodesList.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.label}
                          </option>
                        ))}
                      </select>
                    </div>
                  </div>
                </div>

                <div className="flex justify-end">
                  <button
                    onClick={() => setCurrentStep(2)}
                    className="px-5 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-medium text-xs flex items-center gap-2 transition"
                  >
                    <span>Next: Teach It Simply</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 2: Teach It Simply + Stylus Scratchpad */}
            {currentStep === 2 && (
              <div className="space-y-6 animate-in fade-in duration-200">
                <div className="bg-oled-panel border border-oled-border rounded-2xl p-6 space-y-4">
                  <h4 className="text-sm font-bold text-white uppercase tracking-wider text-accent-300">
                    2. Teach It in Plain Everyday Words
                  </h4>
                  <p className="text-xs text-oled-muted leading-relaxed">
                    Write out your explanation as if speaking to a 10-year-old child or someone outside your discipline. Whenever you reach for a complicated formula or technical term, force yourself to replace it with a physical analogy.
                  </p>

                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] uppercase font-bold text-oled-muted">
                        Plain-Language Explanation
                      </span>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {explanationWords} {explanationWords === 1 ? 'word' : 'words'}
                      </span>
                    </div>
                    <textarea
                      value={explanation}
                      onChange={(e) => {
                        setExplanation(e.target.value);
                        saveSession({ explanation: e.target.value });
                      }}
                      placeholder="Imagine a crowd of people in a room... The reason waves bundle up is..."
                      rows={8}
                      className="w-full bg-oled-card border border-oled-border rounded-xl p-4 text-sm text-white focus:outline-none focus:border-brand-500 resize-none font-sans leading-relaxed"
                    />
                  </div>

                  {/* Freehand Stylus Scratchpad Box */}
                  <div className="pt-2">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold uppercase text-oled-muted flex items-center gap-1.5">
                        <PenTool className="w-3.5 h-3.5 text-brand-400" />
                        Stylus Visual Diagram Scratchpad
                      </span>
                      <span className="text-[10px] text-zinc-500">
                        Sketch analogies, arrows, and physical models
                      </span>
                    </div>

                    <div className="h-64 rounded-2xl border border-oled-border overflow-hidden bg-oled-card">
                      <StylusCanvas
                        noteId={`feynman-canvas-${selectedSession.id}`}
                        paperType="grid"
                        onChangePaperType={() => {}}
                      />
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <button
                    onClick={() => setCurrentStep(1)}
                    className="px-4 py-2 rounded-xl text-oled-muted hover:text-white text-xs flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back
                  </button>
                  <button
                    onClick={() => setCurrentStep(3)}
                    className="px-5 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-medium text-xs flex items-center gap-2 transition"
                  >
                    <span>Next: Spot Knowledge Gaps</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 3: Spot Knowledge Gaps & Confusion Points */}
            {currentStep === 3 && (
              <div className="space-y-6 animate-in fade-in duration-200">
                <div className="bg-oled-panel border border-oled-border rounded-2xl p-6 space-y-5">
                  <h4 className="text-sm font-bold text-white uppercase tracking-wider text-amber-300">
                    3. Spot Your Knowledge Gaps
                  </h4>
                  <p className="text-xs text-oled-muted leading-relaxed">
                    Where did your explanation stutter? Which details did you gloss over or wave your hands at? Document each precise confusion point below.
                  </p>

                  {/* Add Confusion Point */}
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        value={newConfusionInput}
                        onChange={(e) => setNewConfusionInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddConfusion()}
                        placeholder="Log a specific confusion point (e.g. Why does frequency shift differently for moving source vs moving observer?)"
                        className="flex-1 bg-oled-card border border-oled-border rounded-xl px-4 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                      />
                      <button
                        onClick={handleAddConfusion}
                        className="px-4 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-medium transition shrink-0"
                      >
                        Add Gap
                      </button>
                    </div>

                    <div className="space-y-2">
                      {confusionPoints.map((pt, idx) => (
                        <div
                          key={idx}
                          className="flex items-center justify-between p-3 rounded-xl bg-oled-card border border-amber-500/20 text-xs text-amber-200"
                        >
                          <div className="flex items-start gap-2">
                            <AlertTriangle className="w-4 h-4 text-amber-400 flex-shrink-0 mt-0.5" />
                            <span>{pt}</span>
                          </div>
                          <button
                            onClick={() => {
                              const updated = confusionPoints.filter((_, i) => i !== idx);
                              setConfusionPoints(updated);
                              saveSession({ confusionPoints: updated });
                            }}
                            className="p-1 text-zinc-500 hover:text-red-400"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}

                      {confusionPoints.length === 0 && (
                        <p className="text-xs text-zinc-500 italic p-2">
                          No gaps logged yet. Click "Add Gap" above.
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <button
                    onClick={() => setCurrentStep(2)}
                    className="px-4 py-2 rounded-xl text-oled-muted hover:text-white text-xs flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back
                  </button>
                  <button
                    onClick={() => setCurrentStep(4)}
                    className="px-5 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-medium text-xs flex items-center gap-2 transition"
                  >
                    <span>Next: Simplify & Convert</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Step 4: Simplify & Convert to Vault, Cards, Tasks */}
            {currentStep === 4 && (
              <div className="space-y-6 animate-in fade-in duration-200">
                <div className="bg-oled-panel border border-oled-border rounded-2xl p-6 space-y-5">
                  <h4 className="text-sm font-bold text-white uppercase tracking-wider text-emerald-300">
                    4. Simplify, Crystallize & Convert
                  </h4>
                  <p className="text-xs text-oled-muted leading-relaxed">
                    Now that you have isolated the gaps, boil your understanding down to a distilled, bulletproof summary. Then convert your session into active study artifacts across the OS with 1-click!
                  </p>

                  <div>
                    <div className="flex items-center justify-between mb-1">
                      <label className="text-[11px] uppercase font-bold text-oled-muted">
                        Distilled Simplification Summary
                      </label>
                      <span className="text-[11px] font-mono text-zinc-500">
                        {summaryWords} {summaryWords === 1 ? 'word' : 'words'}
                      </span>
                    </div>
                    <textarea
                      value={simplifiedSummary}
                      onChange={(e) => {
                        setSimplifiedSummary(e.target.value);
                        saveSession({ simplifiedSummary: e.target.value });
                      }}
                      placeholder="The crystal-clear one-paragraph rule or intuition..."
                      rows={4}
                      className="w-full bg-oled-card border border-oled-border rounded-xl p-3 text-xs text-white focus:outline-none focus:border-brand-500 resize-none font-sans leading-relaxed"
                    />
                  </div>

                  {/* 1-Click OS Conversion Action Buttons */}
                  <div className="pt-2 border-t border-oled-border">
                    <span className="text-[11px] uppercase font-bold text-oled-muted block mb-3">
                      One-Click Conversion Actions
                    </span>

                    <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                      {/* Convert to Note in Files */}
                      <button
                        onClick={handleExportAsNote}
                        className="p-3.5 rounded-2xl bg-oled-card border border-oled-border hover:border-brand-400 flex flex-col items-center justify-center text-center gap-1.5 transition group"
                      >
                        <FileText className="w-5 h-5 text-brand-400 group-hover:scale-110 transition" />
                        <span className="text-xs font-bold text-white">Export to Files</span>
                        <span className="text-[10px] text-oled-muted">Creates vault note</span>
                        {exportNoteMsg && (
                          <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                            <Check className="w-3 h-3" /> Saved!
                          </span>
                        )}
                      </button>

                      {/* Convert Gaps to Flashcards */}
                      <button
                        onClick={handleExportToCards}
                        disabled={confusionPoints.length === 0}
                        className="p-3.5 rounded-2xl bg-oled-card border border-oled-border hover:border-accent-400 disabled:opacity-40 flex flex-col items-center justify-center text-center gap-1.5 transition group"
                      >
                        <Layers className="w-5 h-5 text-accent-400 group-hover:scale-110 transition" />
                        <span className="text-xs font-bold text-white">Gaps to Cards</span>
                        <span className="text-[10px] text-oled-muted">
                          {confusionPoints.length} cards to deck
                        </span>
                        {exportCardsMsg && (
                          <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                            <Check className="w-3 h-3" /> Imported!
                          </span>
                        )}
                      </button>

                      {/* Add Review to Kanban Tasks */}
                      <button
                        onClick={handleExportToTasks}
                        className="p-3.5 rounded-2xl bg-oled-card border border-oled-border hover:border-emerald-400 flex flex-col items-center justify-center text-center gap-1.5 transition group"
                      >
                        <CheckSquare className="w-5 h-5 text-emerald-400 group-hover:scale-110 transition" />
                        <span className="text-xs font-bold text-white">Review Task</span>
                        <span className="text-[10px] text-oled-muted">Adds to Kanban</span>
                        {exportTaskMsg && (
                          <span className="text-[10px] text-emerald-400 font-bold flex items-center gap-1">
                            <Check className="w-3 h-3" /> Task Added!
                          </span>
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Mark as Mastered button */}
                  <div className="pt-4 border-t border-oled-border flex justify-center">
                    <button
                      onClick={handleMarkMastered}
                      className="px-6 py-3 rounded-2xl bg-gradient-to-r from-emerald-500 to-teal-500 hover:from-emerald-600 hover:to-teal-600 text-white font-bold text-sm flex items-center gap-2 shadow-lg shadow-emerald-500/20 transition transform hover:scale-105 active:scale-95"
                    >
                      <Award className="w-5 h-5" />
                      <span>Mark Concept as Mastered</span>
                    </button>
                  </div>
                </div>

                <div className="flex items-center justify-between">
                  <button
                    onClick={() => setCurrentStep(3)}
                    className="px-4 py-2 rounded-xl text-oled-muted hover:text-white text-xs flex items-center gap-1.5"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    Back
                  </button>
                </div>
              </div>
            )}
          </div>
        </main>
      ) : (
        <main className="flex-1 flex flex-col items-center justify-center text-center p-8 text-oled-muted gap-3">
          <Sparkles className="w-12 h-12 text-zinc-700" />
          <h3 className="text-base font-semibold text-zinc-400">No Feynman Session Selected</h3>
          <div className="flex flex-wrap items-center justify-center gap-2">
            <button
              type="button"
              onClick={() => setIsSessionsOpen(true)}
              className="sm:hidden px-4 py-2 rounded-xl bg-oled-card border border-oled-border text-white text-xs font-semibold"
            >
              Open Concepts
            </button>
            <button
              type="button"
              onClick={() => void handleNewSession()}
              className="px-4 py-2 rounded-xl bg-brand-500 text-white text-xs font-semibold"
            >
              + New Concept
            </button>
            {aiPrefs.aiEnabled && (
              <button
                type="button"
                onClick={handleOpenAiAssistant}
                className="px-4 py-2 rounded-xl bg-brand-500/15 border border-brand-500/35 text-brand-300 hover:bg-brand-500/25 text-xs font-semibold flex items-center gap-1.5 transition"
              >
                <Bot className="w-4 h-4" />
                <span>Feynman AI Assistant</span>
              </button>
            )}
          </div>
        </main>
      )}

      {/* Feynman Entry & AI Assistant Modal */}
      {aiPrefs.aiEnabled && (
        <FeynmanAiModal
          isOpen={isAiModalOpen}
          onClose={() => setIsAiModalOpen(false)}
          initialView={aiModalInitialView}
          prefs={aiPrefs}
          onPrefsChange={setAiPrefs}
          context={{
            conceptName: conceptName || selectedSession?.conceptName || 'New Concept',
            explanation,
            gapNotes,
            confusionPoints,
            simplifiedSummary,
            linkedNoteTitle: notesList.find((n) => n.id === linkedNoteId)?.title,
            linkedNoteContent: notesList.find((n) => n.id === linkedNoteId)?.content,
          }}
          onAddGapFromAi={(gapText) => {
            if (!selectedSession) return;
            const updated = [...confusionPoints, gapText];
            setConfusionPoints(updated);
            saveSession({ confusionPoints: updated });
          }}
        />
      )}
    </div>
  );
};
