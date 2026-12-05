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
  Copy,
  Eye,
  EyeOff,
  GitCompare,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { db } from '../db';
import type { FeynmanMasteryTag, FeynmanSession, Note, MindNode, Deck, Flashcard } from '../types';
import { StylusCanvas } from './StylusCanvas';
import { playChimeSuccess, playTick } from '../utils/sound';
import { FeynmanAiModal } from '../components/FeynmanAiModal';
import { FeynmanVoiceRecorder } from '../components/FeynmanVoiceRecorder';
import { RichNoteRenderer } from '../components/RichNoteRenderer';
import {
  buildFeynmanPrompt,
  FEYNMAN_PROMPT_PRESETS,
  FEYNMAN_PREFS_EVENT,
  loadFeynmanAiPreferences,
  truncateAtWordBoundary,
  type FeynmanAiPreferences,
  type FeynmanPromptContext,
  type FeynmanPromptTask,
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

/**
 * Extracts key terms from a linked reference note (bolded terms, headings, backtick terms)
 * so Blank-Page Recall Mode can highlight what the user recalled vs missed.
 */
function extractKeyTermsFromNote(markdown: string): string[] {
  if (!markdown.trim()) return [];
  const terms = new Set<string>();

  const boldMatches = markdown.matchAll(/\*\*([^*\n]{2,64})\*\*/g);
  for (const m of boldMatches) {
    const clean = m[1].replace(/[`*_~[\]]/g, '').trim();
    if (clean.length >= 2) terms.add(clean);
  }

  const headingMatches = markdown.matchAll(/^#{1,3}\s+([^\n]{2,64})$/gm);
  for (const m of headingMatches) {
    const clean = m[1].replace(/[#`*_~[\]]/g, '').trim();
    if (clean.length >= 3) terms.add(clean);
  }

  const highlightMatches = markdown.matchAll(/==(?:[a-z]+:)?([^=\n]{2,64})==/gi);
  for (const m of highlightMatches) {
    const clean = m[1].trim();
    if (clean.length >= 2) terms.add(clean);
  }

  // Fallback: if note has no bold/heading markers, pick top distinct capitalized/long words
  if (terms.size === 0) {
    const words = markdown
      .replace(/[#*_`[\]()]/g, ' ')
      .split(/\s+/)
      .filter((w) => w.length >= 6);
    for (const w of words.slice(0, 10)) {
      terms.add(w.replace(/[.,;:!?]+$/, ''));
    }
  }

  return Array.from(terms).slice(0, 18);
}

async function copyPromptClipboard(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    // fallback below
  }
  try {
    const ta = document.createElement('textarea');
    ta.value = text;
    ta.style.position = 'fixed';
    ta.style.opacity = '0';
    document.body.appendChild(ta);
    ta.select();
    const ok = document.execCommand('copy');
    document.body.removeChild(ta);
    return ok;
  } catch {
    return false;
  }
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

  // Conversion & toast feedback messages
  const [exportNoteMsg, setExportNoteMsg] = useState(false);
  const [exportCardsMsg, setExportCardsMsg] = useState(false);
  const [exportTaskMsg, setExportTaskMsg] = useState(false);
  const [turnIntoCardMsg, setTurnIntoCardMsg] = useState(false);
  const [toastMsg, setToastMsg] = useState<string | null>(null);

  // Copy-Ready Distinct Feynman Prompt Bar state
  const [activePromptTask, setActivePromptTask] = useState<FeynmanPromptTask>('teach');
  const [copiedPromptTask, setCopiedPromptTask] = useState<FeynmanPromptTask | null>(null);
  const [showPromptPreview, setShowPromptPreview] = useState(false);

  // Blank-Page Active Recall Mode state (Step 2)
  const [recallModeActive, setRecallModeActive] = useState(false);
  const [recallRevealed, setRecallRevealed] = useState(false);

  // Feynman AI Assistant & Entry Choice Modal state
  const [aiPrefs, setAiPrefs] = useState<FeynmanAiPreferences>(() =>
    loadFeynmanAiPreferences()
  );
  const [isAiModalOpen, setIsAiModalOpen] = useState(false);
  const [aiModalInitialView, setAiModalInitialView] = useState<
    'choose' | 'ollama' | 'byok' | 'external'
  >('choose');

  const showToast = (msg: string) => {
    setToastMsg(msg);
    window.setTimeout(() => {
      setToastMsg((prev) => (prev === msg ? null : prev));
    }, 3200);
  };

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

  // Create new session (clean empty inputs — no hardcoded placeholder concept names)
  const handleNewSession = async (defaultTitle?: string, noteId?: string) => {
    const newSession: FeynmanSession = {
      id: `feynman-${Date.now()}`,
      conceptName: defaultTitle?.trim() || '',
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
    setRecallModeActive(false);
    setRecallRevealed(false);
    loadSessionIntoState(newSession);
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

  const linkedNote = notesList.find((n) => n.id === linkedNoteId) || null;
  const feynmanPromptContext: FeynmanPromptContext = {
    conceptName: conceptName.trim(),
    explanation,
    gapNotes,
    confusionPoints,
    simplifiedSummary,
    linkedNoteTitle: linkedNote?.title,
    linkedNoteContent: linkedNote?.content,
  };

  const activePromptPreviewText = buildFeynmanPrompt(
    feynmanPromptContext,
    activePromptTask
  );

  const handleCopyDistinctPrompt = async (task: FeynmanPromptTask) => {
    setActivePromptTask(task);
    const promptText = buildFeynmanPrompt(feynmanPromptContext, task);
    const ok = await copyPromptClipboard(promptText);
    if (ok) {
      setCopiedPromptTask(task);
      const preset = FEYNMAN_PROMPT_PRESETS.find((p) => p.id === task);
      showToast(`Copied "${preset?.label || task}" prompt to clipboard!`);
      window.setTimeout(() => {
        setCopiedPromptTask((curr) => (curr === task ? null : curr));
      }, 2200);
    } else {
      showToast('Could not access clipboard — expand preview to copy manually.');
      setShowPromptPreview(true);
    }
  };

  const recallAnalysis = React.useMemo(() => {
    if (!linkedNote?.content) return { recalled: [] as string[], missed: [] as string[] };
    const terms = extractKeyTermsFromNote(linkedNote.content);
    const lowerRecall = explanation.toLowerCase();
    const recalled: string[] = [];
    const missed: string[] = [];
    for (const term of terms) {
      if (lowerRecall.includes(term.toLowerCase())) {
        recalled.push(term);
      } else {
        missed.push(term);
      }
    }
    return { recalled, missed };
  }, [linkedNote?.content, explanation]);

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
                  <h4
                    dir="auto"
                    className="text-xs font-bold text-white truncate max-w-[170px]"
                  >
                    {sess.conceptName.trim() || 'Untitled Concept'}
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
                <h3
                  dir="auto"
                  className="text-base font-bold text-white flex items-center gap-2 truncate"
                >
                  <Sparkles className="w-4 h-4 text-brand-400 flex-shrink-0" />
                  <span className="truncate">
                    {conceptName.trim() || 'Untitled Concept'}
                  </span>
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
          <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6 md:p-8 max-w-4xl xl:max-w-5xl mx-auto w-full space-y-5">
            {toastMsg && (
              <div className="px-4 py-2.5 rounded-xl bg-emerald-500/15 border border-emerald-500/35 text-emerald-700 dark:text-emerald-300 text-xs font-semibold flex items-center justify-between gap-2">
                <span>{toastMsg}</span>
                <button
                  type="button"
                  onClick={() => setToastMsg(null)}
                  className="p-0.5 hover:opacity-75"
                  aria-label="Dismiss notification"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
            )}

            {/* Distinct Copy-Ready Feynman Prompt Bar (Teach / Gaps / Convert / Quiz) */}
            <div className="bg-oled-panel border border-oled-border rounded-2xl p-4 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="text-[11px] font-bold uppercase tracking-wider text-brand-400">
                    Copy-Ready Feynman Prompts
                  </div>
                  <p className="text-[11px] text-oled-muted">
                    Each button generates a distinct, focused prompt from your current concept, linked note, explanation, and gaps.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => setShowPromptPreview((v) => !v)}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-oled-card border border-oled-border text-[11px] font-medium text-oled-muted hover:text-oled-text transition"
                >
                  {showPromptPreview ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
                  <span>{showPromptPreview ? 'Hide Prompt' : 'Preview Prompt'}</span>
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {FEYNMAN_PROMPT_PRESETS.map((preset) => {
                  const isCopied = copiedPromptTask === preset.id;
                  const isSelected = activePromptTask === preset.id;
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => void handleCopyDistinctPrompt(preset.id)}
                      title={preset.description}
                      className={`px-3 py-2 rounded-xl border text-left transition flex flex-col gap-0.5 min-h-[54px] ${
                        isSelected
                          ? 'bg-brand-500/15 border-brand-500/50 text-oled-text'
                          : 'bg-oled-card border-oled-border hover:border-brand-500/40 text-oled-text'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-1">
                        <span className="text-xs font-bold">{preset.shortLabel}</span>
                        {isCopied ? (
                          <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
                        ) : (
                          <Copy className="w-3 h-3 text-oled-muted shrink-0" />
                        )}
                      </div>
                      <span className="text-[10px] text-oled-muted leading-tight line-clamp-2">
                        {preset.description}
                      </span>
                    </button>
                  );
                })}
              </div>

              {showPromptPreview && (
                <div className="space-y-2 pt-1">
                  <div className="flex items-center justify-between text-[11px] text-oled-muted">
                    <span>
                      Active prompt:{' '}
                      <strong className="text-oled-text">
                        {FEYNMAN_PROMPT_PRESETS.find((p) => p.id === activePromptTask)?.label}
                      </strong>
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopyDistinctPrompt(activePromptTask)}
                      className="inline-flex items-center gap-1 text-brand-400 hover:underline font-semibold"
                    >
                      <Copy className="w-3 h-3" />
                      Copy Again
                    </button>
                  </div>
                  <pre
                    dir="auto"
                    className="p-3 rounded-xl bg-oled-bg border border-oled-border text-xs font-mono text-oled-text whitespace-pre-wrap max-h-56 overflow-y-auto leading-relaxed select-text"
                  >
                    {activePromptPreviewText}
                  </pre>
                </div>
              )}
            </div>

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
                      dir="auto"
                      value={conceptName}
                      onChange={(e) => {
                        setConceptName(e.target.value);
                        saveSession({ conceptName: e.target.value });
                      }}
                      placeholder="Type the concept you want to master (e.g. Osmosis, Bayes' Theorem, Supply & Demand)..."
                      className="w-full bg-oled-card border border-oled-border rounded-xl px-4 py-2.5 text-sm text-oled-text placeholder:text-oled-muted focus:outline-none focus:border-brand-500 font-semibold"
                    />
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2">
                    <div>
                      <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                        Link to Note in Vault (Dynamic Reference Context)
                      </label>
                      <select
                        value={linkedNoteId}
                        onChange={(e) => {
                          const nextId = e.target.value;
                          setLinkedNoteId(nextId);
                          const chosen = notesList.find((n) => n.id === nextId);
                          if (chosen && !conceptName.trim()) {
                            setConceptName(chosen.title);
                            saveSession({ linkedNoteId: nextId || undefined, conceptName: chosen.title });
                          } else {
                            saveSession({ linkedNoteId: nextId || undefined });
                          }
                        }}
                        className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-oled-text focus:outline-none focus:border-brand-500"
                      >
                        <option value="">(None — freeform concept)</option>
                        {notesList.map((n) => (
                          <option key={n.id} value={n.id}>
                            {n.title || 'Untitled Note'}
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
                        className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-oled-text focus:outline-none focus:border-brand-500"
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

                  {/* Dynamic Reference Note Preview (Word-boundary safe, never hardcoded) */}
                  {linkedNote && (
                    <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-bold uppercase tracking-wider text-brand-400 flex items-center gap-1.5">
                          <BookOpen className="w-3.5 h-3.5" />
                          Reference Note Context: {linkedNote.title}
                        </span>
                        {onNavigateToNotes && (
                          <button
                            type="button"
                            onClick={() => onNavigateToNotes(linkedNote.id)}
                            className="text-[11px] text-brand-400 hover:underline font-medium"
                          >
                            Open Note
                          </button>
                        )}
                      </div>
                      <p
                        dir="auto"
                        className="text-xs text-oled-muted whitespace-pre-wrap leading-relaxed"
                      >
                        {linkedNote.content.trim()
                          ? truncateAtWordBoundary(linkedNote.content, 420)
                          : 'This linked note does not have text yet.'}
                      </p>
                    </div>
                  )}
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

            {/* Step 2: Teach It Simply + Voice Dictation + Blank-Page Recall Mode + Stylus Scratchpad */}
            {currentStep === 2 && (
              <div className="space-y-6 animate-in fade-in duration-200">
                <div className="bg-oled-panel border border-oled-border rounded-2xl p-5 sm:p-6 space-y-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <h4 className="text-sm font-bold uppercase tracking-wider text-accent-300">
                        2. Teach It in Plain Everyday Words
                      </h4>
                      <p className="text-xs text-oled-muted leading-relaxed mt-1">
                        Explain as if teaching a 12-year-old. Use voice dictation (EN / عربي), type, or toggle Blank-Page Recall to test your memory against your linked note.
                      </p>
                    </div>

                    {/* Blank-Page Recall Mode Toggle */}
                    <div className="flex flex-wrap items-center gap-2">
                      <button
                        type="button"
                        onClick={() => {
                          setRecallModeActive((prev) => {
                            const next = !prev;
                            if (next) setRecallRevealed(false);
                            return next;
                          });
                        }}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-semibold transition min-h-[36px] ${
                          recallModeActive
                            ? 'bg-accent-500/20 border-accent-500 text-accent-300'
                            : 'bg-oled-card border-oled-border text-oled-text hover:border-accent-500/50'
                        }`}
                      >
                        {recallModeActive ? <EyeOff className="w-3.5 h-3.5" /> : <Brain className="w-3.5 h-3.5 text-accent-400" />}
                        <span>{recallModeActive ? 'Recall Mode ON' : 'Test My Recall'}</span>
                      </button>

                      {recallModeActive && (
                        <button
                          type="button"
                          onClick={() => setRecallRevealed((v) => !v)}
                          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-semibold transition min-h-[36px]"
                        >
                          {recallRevealed ? <EyeOff className="w-3.5 h-3.5" /> : <GitCompare className="w-3.5 h-3.5" />}
                          <span>{recallRevealed ? 'Hide Original' : 'Reveal & Compare'}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  {/* Working EN / AR Voice Recorder */}
                  <FeynmanVoiceRecorder
                    onTranscriptChunk={(chunk) => {
                      setExplanation((prev) => {
                        const spacer = prev.trim().length > 0 ? (prev.endsWith(' ') || prev.endsWith('\n') ? '' : ' ') : '';
                        const updated = `${prev}${spacer}${chunk}`;
                        saveSession({ explanation: updated });
                        return updated;
                      });
                    }}
                    onStatusMessage={(msg) => showToast(msg)}
                  />

                  {/* Recall Mode Banner */}
                  {recallModeActive && !recallRevealed && (
                    <div className="px-3.5 py-2.5 rounded-xl bg-accent-500/10 border border-accent-500/30 text-xs text-oled-text flex flex-wrap items-center justify-between gap-2">
                      <span>
                        <strong>Blank-Page Recall Active:</strong> Your reference note is hidden. Explain from memory below, then click <strong>Reveal &amp; Compare</strong>.
                      </span>
                      {!linkedNote && (
                        <span className="text-[11px] text-oled-muted">
                          (Tip: link a note in Step 1 for automatic missing-term comparison.)
                        </span>
                      )}
                    </div>
                  )}

                  {/* Main Explanation Box (+ Side-by-Side Original Note Comparison when Revealed) */}
                  <div
                    className={`grid gap-4 ${
                      recallModeActive && recallRevealed && linkedNote
                        ? 'grid-cols-1 lg:grid-cols-2'
                        : 'grid-cols-1'
                    }`}
                  >
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between">
                        <span className="text-[11px] uppercase font-bold text-oled-muted">
                          {recallModeActive ? 'Your Memory Recall' : 'Plain-Language Explanation'}
                        </span>
                        <span className="text-[11px] font-mono text-oled-muted">
                          {explanationWords} {explanationWords === 1 ? 'word' : 'words'}
                        </span>
                      </div>
                      <textarea
                        dir="auto"
                        value={explanation}
                        onChange={(e) => {
                          setExplanation(e.target.value);
                          saveSession({ explanation: e.target.value });
                        }}
                        placeholder="Write or dictate your plain-language explanation from memory..."
                        rows={8}
                        className="w-full bg-oled-card border border-oled-border rounded-xl p-4 text-sm text-oled-text placeholder:text-oled-muted focus:outline-none focus:border-brand-500 resize-y font-sans leading-relaxed"
                      />
                    </div>

                    {recallModeActive && recallRevealed && linkedNote && (
                      <div className="space-y-2.5 bg-oled-card/60 border border-oled-border rounded-xl p-4">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] uppercase font-bold text-emerald-500 flex items-center gap-1.5">
                            <Eye className="w-3.5 h-3.5" />
                            Original Note: {linkedNote.title}
                          </span>
                          <span className="text-[10px] font-semibold text-oled-muted">
                            {recallAnalysis.recalled.length}/
                            {recallAnalysis.recalled.length + recallAnalysis.missed.length} key terms hit
                          </span>
                        </div>

                        {/* Missing vs Recalled Key Terms Comparison */}
                        {(recallAnalysis.missed.length > 0 || recallAnalysis.recalled.length > 0) && (
                          <div className="space-y-2 pb-2 border-b border-oled-border">
                            {recallAnalysis.missed.length > 0 && (
                              <div className="space-y-1.5">
                                <div className="flex items-center justify-between gap-2">
                                  <span className="text-[10px] font-bold uppercase text-amber-900 dark:text-amber-300">
                                    Missed Key Terms ({recallAnalysis.missed.length})
                                  </span>
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const additions = recallAnalysis.missed
                                        .map((t) => `Missed in recall: ${t}`)
                                        .filter((t) => !confusionPoints.includes(t));
                                      if (additions.length === 0) return;
                                      const updated = [...confusionPoints, ...additions];
                                      setConfusionPoints(updated);
                                      saveSession({ confusionPoints: updated });
                                      showToast(`Added ${additions.length} missed terms to Step 3 Gaps!`);
                                    }}
                                    className="text-[10px] font-semibold text-brand-400 hover:underline"
                                  >
                                    + Log Missed as Gaps
                                  </button>
                                </div>
                                <div className="flex flex-wrap gap-1.5">
                                  {recallAnalysis.missed.map((term) => (
                                    <span
                                      key={term}
                                      dir="auto"
                                      className="px-2 py-0.5 rounded-lg text-[11px] font-medium bg-amber-100 border border-amber-300 text-amber-950 dark:bg-amber-950/60 dark:border-amber-500/35 dark:text-amber-200"
                                    >
                                      {term}
                                    </span>
                                  ))}
                                </div>
                              </div>
                            )}

                            {recallAnalysis.recalled.length > 0 && (
                              <div className="flex flex-wrap gap-1.5">
                                {recallAnalysis.recalled.map((term) => (
                                  <span
                                    key={term}
                                    dir="auto"
                                    className="px-2 py-0.5 rounded-lg text-[11px] font-medium bg-emerald-100 border border-emerald-300 text-emerald-950 dark:bg-emerald-950/50 dark:border-emerald-500/35 dark:text-emerald-200"
                                  >
                                    ✓ {term}
                                  </span>
                                ))}
                              </div>
                            )}
                          </div>
                        )}

                        <div className="max-h-56 overflow-y-auto pr-1 text-xs">
                          <RichNoteRenderer content={linkedNote.content} />
                        </div>
                      </div>
                    )}
                  </div>

                  {/* Freehand Stylus Scratchpad Box */}
                  <div className="pt-2">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[11px] font-bold uppercase text-oled-muted flex items-center gap-1.5">
                        <PenTool className="w-3.5 h-3.5 text-brand-400" />
                        Stylus Visual Diagram Scratchpad
                      </span>
                      <span className="text-[10px] text-oled-muted">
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

                  {/* Add Confusion Point (High-Contrast in Both Light & Dark Mode) */}
                  <div className="space-y-3">
                    <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2">
                      <input
                        type="text"
                        dir="auto"
                        value={newConfusionInput}
                        onChange={(e) => setNewConfusionInput(e.target.value)}
                        onKeyDown={(e) => e.key === 'Enter' && handleAddConfusion()}
                        placeholder="Log a specific knowledge gap or blind spot you noticed..."
                        className="flex-1 bg-amber-50/90 dark:bg-oled-card border border-amber-300 dark:border-oled-border rounded-xl px-4 py-2.5 text-xs text-amber-950 dark:text-white placeholder:text-amber-800/60 dark:placeholder:text-oled-muted focus:outline-none focus:border-amber-500"
                      />
                      <button
                        type="button"
                        onClick={handleAddConfusion}
                        className="px-4 py-2.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white text-xs font-semibold transition shrink-0"
                      >
                        Add Gap
                      </button>
                    </div>

                    <div className="space-y-2">
                      {confusionPoints.map((pt, idx) => (
                        <div
                          key={idx}
                          dir="auto"
                          className="flex items-center justify-between gap-2 p-3 rounded-xl bg-amber-100 border border-amber-300 text-amber-950 dark:bg-amber-950/60 dark:border-amber-500/35 dark:text-amber-200 text-xs font-medium"
                        >
                          <div className="flex items-start gap-2 min-w-0">
                            <AlertTriangle className="w-4 h-4 text-amber-700 dark:text-amber-400 flex-shrink-0 mt-0.5" />
                            <span className="break-words">{pt}</span>
                          </div>
                          <button
                            type="button"
                            onClick={() => {
                              const updated = confusionPoints.filter((_, i) => i !== idx);
                              setConfusionPoints(updated);
                              saveSession({ confusionPoints: updated });
                            }}
                            aria-label="Remove gap"
                            className="p-1 text-amber-800/70 hover:text-red-600 dark:text-amber-300/70 dark:hover:text-red-400 shrink-0"
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      ))}

                      {confusionPoints.length === 0 && (
                        <p className="text-xs text-oled-muted italic p-2">
                          No gaps logged yet. Add a blind spot above or run the "Gaps" prompt.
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
                      dir="auto"
                      value={simplifiedSummary}
                      onChange={(e) => {
                        setSimplifiedSummary(e.target.value);
                        saveSession({ simplifiedSummary: e.target.value });
                      }}
                      placeholder="Write your crystal-clear, one-paragraph rule or analogy..."
                      rows={4}
                      className="w-full bg-oled-card border border-oled-border rounded-xl p-3 text-xs text-oled-text placeholder:text-oled-muted focus:outline-none focus:border-brand-500 resize-none font-sans leading-relaxed"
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
          context={feynmanPromptContext}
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
