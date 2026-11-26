import React, { useState, useEffect, useMemo } from 'react';
import {
  Layers,
  Plus,
  Play,
  RotateCcw,
  Sparkles,
  BookOpen,
  Trash2,
  Edit2,
  Check,
  X,
  Sigma,
  Award,
  ChevronLeft,
  ChevronRight,
  Eye,
  Flame,
  Sparkles as FeynmanIcon,
  ExternalLink,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { db } from '../db';
import type { Deck, Flashcard, Note } from '../types';
import { calculateSM2, formatSM2Interval, type SM2Rating } from '../utils/sm2';
import { playChimeSuccess, playTick } from '../utils/sound';
import { MarkdownWithMath, MathView } from '../utils/katex';

interface CardsWorkspaceProps {
  initialDeckId?: string;
  onNavigateToNote?: (noteId: string) => void;
  onNavigateToFeynmanSession?: (sessionId: string) => void;
  onDueQueueComplete?: (deckTitle: string, count: number) => void;
}

export const CardsWorkspace: React.FC<CardsWorkspaceProps> = ({
  initialDeckId,
  onNavigateToNote,
  onNavigateToFeynmanSession,
  onDueQueueComplete,
}) => {
  const [decks, setDecks] = useState<Deck[]>([]);
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [selectedDeck, setSelectedDeck] = useState<Deck | null>(null);

  // Deck creation state
  const [isCreatingDeck, setIsCreatingDeck] = useState(false);
  const [newDeckTitle, setNewDeckTitle] = useState('');
  const [newDeckDesc, setNewDeckDesc] = useState('');

  // Card creation state
  const [isCreatingCard, setIsCreatingCard] = useState(false);
  const [cardFront, setCardFront] = useState('');
  const [cardBack, setCardBack] = useState('');

  // "Generate Cards from Note" state
  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState(false);
  const [vaultNotes, setVaultNotes] = useState<Note[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string>('');
  const [extractedCards, setExtractedCards] = useState<Array<{ front: string; back: string; selected: boolean }>>([]);

  // Study Mode & Pre-Exam Cram Mode state
  const [cramMode, setCramMode] = useState(false);
  const [isStudying, setIsStudying] = useState(false);
  const [studySessionMode, setStudySessionMode] = useState<'due' | 'all' | 'cram'>('due');
  const [studyQueue, setStudyQueue] = useState<Flashcard[]>([]);
  const [studyIndex, setStudyIndex] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [studyFinished, setStudyFinished] = useState(false);
  const [studySessionSeed, setStudySessionSeed] = useState<number>(() => Math.random());

  useEffect(() => {
    loadData();
  }, [initialDeckId]);

  const loadData = async () => {
    try {
      const [allDecks, allCards, allNotes] = await Promise.all([
        db.decks.toArray(),
        db.cards.toArray(),
        db.notes.toArray(),
      ]);

      setDecks(allDecks);
      setCards(allCards);
      setVaultNotes(allNotes);

      if (initialDeckId) {
        const found = allDecks.find((d) => d.id === initialDeckId);
        if (found) setSelectedDeck(found);
      } else if (allDecks.length > 0 && !selectedDeck) {
        setSelectedDeck(allDecks[0]);
      }
    } catch (err) {
      console.warn('Failed to load flashcard data:', err);
    }
  };

  // Get due cards count for deck
  const getDueCount = (deckId: string) => {
    const now = Date.now();
    return cards.filter((c) => c.deckId === deckId && c.dueDate <= now).length;
  };

  // Create Deck
  const handleCreateDeck = async () => {
    if (!newDeckTitle.trim()) return;
    const deck: Deck = {
      id: `deck-${Date.now()}`,
      title: newDeckTitle.trim(),
      description: newDeckDesc.trim(),
      createdAt: Date.now(),
    };
    await db.decks.add(deck);
    setDecks((prev) => [...prev, deck]);
    setSelectedDeck(deck);
    setNewDeckTitle('');
    setNewDeckDesc('');
    setIsCreatingDeck(false);
  };

  // Delete Deck
  const handleDeleteDeck = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm('Delete this deck and all of its flashcards?')) {
      await db.decks.delete(id);
      await db.cards.where('deckId').equals(id).delete();
      setDecks((prev) => prev.filter((d) => d.id !== id));
      setCards((prev) => prev.filter((c) => c.deckId !== id));
      if (selectedDeck?.id === id) setSelectedDeck(null);
    }
  };

  // Create Single Card
  const handleAddCard = async () => {
    if (!selectedDeck || !cardFront.trim() || !cardBack.trim()) return;

    const newCard: Flashcard = {
      id: `card-${Date.now()}`,
      deckId: selectedDeck.id,
      front: cardFront.trim(),
      back: cardBack.trim(),
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: Date.now(),
    };

    await db.cards.add(newCard);
    setCards((prev) => [...prev, newCard]);
    setCardFront('');
    setCardBack('');
    setIsCreatingCard(false);
  };

  // Delete Single Card
  const handleDeleteCard = async (id: string) => {
    await db.cards.delete(id);
    setCards((prev) => prev.filter((c) => c.id !== id));
  };

  // Parse Note to Extract Cards
  const handleNoteSelectForExtraction = (noteId: string) => {
    setSelectedNoteId(noteId);
    const note = vaultNotes.find((n) => n.id === noteId);
    if (!note) return;

    const extracted: Array<{ front: string; back: string; selected: boolean }> = [];
    const lines = note.content.split('\n');

    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();

      // Heading concept: ## Concept Title
      if (line.startsWith('## ') || line.startsWith('### ')) {
        const title = line.replace(/^#+\s*/, '');
        // look ahead for summary
        let backContent = '';
        for (let j = i + 1; j < Math.min(lines.length, i + 5); j++) {
          if (lines[j].startsWith('#')) break;
          if (lines[j].trim()) {
            backContent += lines[j] + '\n';
          }
        }
        if (backContent.trim()) {
          extracted.push({
            front: `Explain the concept: ${title}`,
            back: backContent.trim(),
            selected: true,
          });
        }
      }

      // Definition bullets: - **Term**: definition
      const defMatch = line.match(/^[-*]\s*\*\*(.*?)\*\*:\s*(.*)$/);
      if (defMatch) {
        extracted.push({
          front: `Define: ${defMatch[1]}`,
          back: defMatch[2],
          selected: true,
        });
      }

      // Math equation block
      if (line.startsWith('$$') && line.endsWith('$$') && line.length > 4) {
        extracted.push({
          front: 'What does this mathematical equation express?',
          back: line,
          selected: true,
        });
      }
    }

    setExtractedCards(extracted);
  };

  // Save Extracted Cards to Deck
  const handleImportExtractedCards = async () => {
    if (!selectedDeck) return;

    const toImport = extractedCards.filter((c) => c.selected);
    const now = Date.now();
    const newCards: Flashcard[] = toImport.map((c, idx) => ({
      id: `card-${now}-${idx}`,
      deckId: selectedDeck.id,
      front: c.front,
      back: c.back,
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now,
    }));

    await db.cards.bulkAdd(newCards);
    setCards((prev) => [...prev, ...newCards]);
    setIsGenerateModalOpen(false);
    setExtractedCards([]);
  };

  // Start SM-2 Study Session (or Pre-Exam Cram Session)
  const startStudySession = (all: boolean = false) => {
    if (!selectedDeck) return;
    const now = Date.now();
    const deckCards = cards.filter((c) => c.deckId === selectedDeck.id);
    const target = all || cramMode ? deckCards : deckCards.filter((c) => c.dueDate <= now);

    if (target.length === 0) {
      alert(
        deckCards.length === 0
          ? 'This deck has no cards yet. Add cards first!'
          : 'All cards in this deck are reviewed and up to date! Enable "Pre-Exam Cram Mode" or choose "Study All" to review ahead.'
      );
      return;
    }

    setStudySessionSeed(Math.random());
    setStudySessionMode(cramMode ? 'cram' : all ? 'all' : 'due');
    setStudyQueue(target);
    setStudyIndex(0);
    setIsFlipped(false);
    setStudyFinished(false);
    setIsStudying(true);
  };

  const activeStudyCard = studyQueue[studyIndex];

  // Exact precomputed SM-2 preview outcomes per card presentation so displayed intervals
  // on the 4 rating buttons match the exact interval scheduled when rated.
  const ratingPreviews = useMemo(() => {
    if (!activeStudyCard) return null;
    const fuzzSeed = (studyIndex * 0.381966011 + studySessionSeed) % 1;
    return {
      again: calculateSM2(
        'again',
        activeStudyCard.interval,
        activeStudyCard.repetition,
        activeStudyCard.efactor,
        { fuzzSeed }
      ),
      hard: calculateSM2(
        'hard',
        activeStudyCard.interval,
        activeStudyCard.repetition,
        activeStudyCard.efactor,
        { fuzzSeed }
      ),
      good: calculateSM2(
        'good',
        activeStudyCard.interval,
        activeStudyCard.repetition,
        activeStudyCard.efactor,
        { fuzzSeed }
      ),
      easy: calculateSM2(
        'easy',
        activeStudyCard.interval,
        activeStudyCard.repetition,
        activeStudyCard.efactor,
        { fuzzSeed }
      ),
    };
  }, [activeStudyCard, studyIndex, studySessionSeed]);

  // Handle SM-2 Rating (no-op on saved SM-2 intervals when Pre-Exam Cram Mode is active)
  const handleRateCard = async (rating: SM2Rating) => {
    if (!activeStudyCard) return;

    if (!cramMode) {
      const sm2Result =
        ratingPreviews?.[rating] ??
        calculateSM2(
          rating,
          activeStudyCard.interval,
          activeStudyCard.repetition,
          activeStudyCard.efactor
        );
      const oneDayMs = 24 * 60 * 60 * 1000;
      const now = Date.now();

      const updatedCard: Flashcard = {
        ...activeStudyCard,
        interval: sm2Result.interval,
        repetition: sm2Result.repetition,
        efactor: sm2Result.efactor,
        dueDate: now + sm2Result.interval * oneDayMs,
        lastReviewed: now,
      };

      await db.cards.put(updatedCard);
      setCards((prev) => prev.map((c) => (c.id === updatedCard.id ? updatedCard : c)));
    }

    playTick();

    if (studyIndex + 1 < studyQueue.length) {
      setStudyIndex((i) => i + 1);
      setIsFlipped(false);
    } else {
      // Completed entire queue!
      setStudyFinished(true);
      playChimeSuccess();
      if (!cramMode && studySessionMode === 'due') {
        onDueQueueComplete?.(selectedDeck?.title || 'Deck', studyQueue.length);
      }
      try {
        confetti({
          particleCount: 80,
          spread: 70,
          origin: { y: 0.6 },
        });
      } catch (e) {}
    }
  };

  const currentDeckCards = selectedDeck ? cards.filter((c) => c.deckId === selectedDeck.id) : [];

  return (
    <div className="flex h-screen w-full bg-oled-bg text-oled-text overflow-hidden select-none">
      {/* Decks Left Sidebar */}
      <aside className="w-72 bg-oled-panel border-r border-oled-border flex flex-col h-full flex-shrink-0">
        <div className="p-4 border-b border-oled-border flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Layers className="w-5 h-5 text-accent-400" />
            <h2 className="text-sm font-bold text-white">SM-2 Flashcards</h2>
          </div>
          <button
            onClick={() => setIsCreatingDeck(true)}
            className="p-1.5 rounded-xl bg-brand-500/20 text-brand-300 hover:bg-brand-500/30 transition"
            title="Create New Deck"
          >
            <Plus className="w-4 h-4" />
          </button>
        </div>

        {/* Create Deck Inline Form */}
        {isCreatingDeck && (
          <div className="p-3 border-b border-oled-border bg-oled-card space-y-2">
            <input
              type="text"
              placeholder="Deck Title..."
              value={newDeckTitle}
              onChange={(e) => setNewDeckTitle(e.target.value)}
              className="w-full bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1 text-xs text-white"
            />
            <input
              type="text"
              placeholder="Description (optional)..."
              value={newDeckDesc}
              onChange={(e) => setNewDeckDesc(e.target.value)}
              className="w-full bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1 text-xs text-white"
            />
            <div className="flex justify-end gap-1 pt-1">
              <button
                onClick={() => setIsCreatingDeck(false)}
                className="px-2 py-1 rounded text-xs text-oled-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleCreateDeck}
                className="px-3 py-1 rounded bg-brand-500 text-white text-xs font-medium"
              >
                Create
              </button>
            </div>
          </div>
        )}

        {/* Decks List */}
        <div className="flex-1 overflow-y-auto p-3 space-y-2">
          {decks.map((deck) => {
            const isSelected = selectedDeck?.id === deck.id;
            const dueCount = getDueCount(deck.id);
            const totalCards = cards.filter((c) => c.deckId === deck.id).length;

            return (
              <div
                key={deck.id}
                onClick={() => setSelectedDeck(deck)}
                className={`group p-3 rounded-2xl border cursor-pointer transition ${
                  isSelected
                    ? 'bg-zinc-800 border-accent-500 shadow-md'
                    : 'bg-oled-card border-oled-border hover:border-zinc-600'
                }`}
              >
                <div className="flex items-start justify-between">
                  <h4 className="text-xs font-bold text-white truncate max-w-[170px]">
                    {deck.title}
                  </h4>
                  <button
                    onClick={(e) => handleDeleteDeck(deck.id, e)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-red-400"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {deck.description && (
                  <p className="text-[11px] text-oled-muted line-clamp-1 mt-1">
                    {deck.description}
                  </p>
                )}

                <div className="flex items-center justify-between mt-3 text-[10px]">
                  <span className="text-oled-muted">{totalCards} cards</span>
                  {dueCount > 0 ? (
                    <span className="px-2 py-0.5 rounded-full bg-red-500/15 border border-red-500/25 text-red-300 font-bold">
                      {dueCount} due
                    </span>
                  ) : (
                    <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-emerald-300">
                      ✓ Done
                    </span>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Main Deck View or Study Mode */}
      {selectedDeck ? (
        <main className="flex-1 flex flex-col h-full overflow-hidden bg-oled-bg">
          {isStudying ? (
            /* Active 3D Card-Flip Study Mode */
            <div className="flex-1 flex flex-col p-6 max-w-2xl mx-auto w-full justify-between">
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-oled-border">
                <div>
                  <div className="flex items-center gap-2">
                    <h3 className="text-sm font-bold text-white">{selectedDeck.title}</h3>
                    {cramMode && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-bold flex items-center gap-1">
                        <Flame className="w-3 h-3" />
                        Cram Mode (Intervals Frozen)
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-oled-muted">
                    Card {studyIndex + 1} of {studyQueue.length}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCramMode((prev) => !prev)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                      cramMode
                        ? 'bg-amber-500/20 border-amber-500/45 text-amber-300'
                        : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                    }`}
                    title="Review cards without altering saved SM-2 intervals"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>Pre-Exam Cram Mode</span>
                  </button>
                  <button
                    onClick={() => setIsStudying(false)}
                    className="px-3 py-1.5 rounded-xl bg-zinc-800 border border-oled-border text-xs text-zinc-300 hover:text-white"
                  >
                    Exit Study Mode
                  </button>
                </div>
              </div>

              {/* Progress bar */}
              <div className="w-full bg-zinc-800 h-1.5 rounded-full overflow-hidden my-3">
                <div
                  className={`h-full transition-all duration-300 ${
                    cramMode ? 'bg-amber-500' : 'bg-brand-500'
                  }`}
                  style={{ width: `${((studyIndex + (studyFinished ? 1 : 0)) / studyQueue.length) * 100}%` }}
                />
              </div>

              {/* Card Container */}
              {!studyFinished ? (
                <div className="flex-1 flex flex-col items-center justify-center my-6">
                  {/* Interactive Flip Card with Perspective */}
                  <div
                    onClick={() => setIsFlipped(!isFlipped)}
                    className="w-full min-h-[280px] bg-oled-panel border border-oled-border rounded-3xl p-8 shadow-2xl flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-300 hover:border-brand-500/50 relative"
                  >
                    <span className="absolute top-4 left-4 text-[10px] uppercase font-bold tracking-wider px-2 py-0.5 rounded-full bg-zinc-800 text-zinc-400">
                      {isFlipped ? 'Answer (Tap to Flip)' : 'Prompt (Tap to Flip)'}
                    </span>

                    {activeStudyCard?.feynmanSessionId && onNavigateToFeynmanSession && (
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onNavigateToFeynmanSession(activeStudyCard.feynmanSessionId!);
                        }}
                        className="absolute top-4 right-4 text-[10px] font-semibold px-2.5 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-accent-300 hover:bg-accent-500/25 flex items-center gap-1 transition"
                        title="Open linked Feynman node"
                      >
                        <FeynmanIcon className="w-3 h-3" />
                        <span>Feynman Node</span>
                        <ExternalLink className="w-2.5 h-2.5" />
                      </button>
                    )}

                    <div className="select-text text-base md:text-lg font-medium leading-relaxed max-w-lg">
                      {isFlipped ? (
                        <div className="text-emerald-300">
                          <MarkdownWithMath content={activeStudyCard?.back || ''} />
                        </div>
                      ) : (
                        <div className="text-white">
                          <MarkdownWithMath content={activeStudyCard?.front || ''} />
                        </div>
                      )}
                    </div>

                    <span className="absolute bottom-4 text-xs text-oled-muted">
                      {isFlipped ? 'Click card to see question' : 'Click card to reveal answer'}
                    </span>
                  </div>

                  {/* SM-2 Algorithm Rating Buttons */}
                  {isFlipped && ratingPreviews && (
                    <div className="w-full mt-6 space-y-2 animate-in fade-in duration-200">
                      {cramMode && (
                        <p className="text-center text-[11px] text-amber-300/90">
                          Pre-Exam Cram Mode active — ratings advance cards without altering saved SM-2 intervals.
                        </p>
                      )}
                      <div className="grid grid-cols-4 gap-2 w-full">
                        <button
                          onClick={() => handleRateCard('again')}
                          className="py-3 px-2 rounded-2xl bg-red-500/15 border border-red-500/25 hover:bg-red-500/25 text-red-300 font-bold text-xs flex flex-col items-center gap-1 transition"
                        >
                          <span>Again</span>
                          <span className="text-[10px] text-red-400/90 font-mono font-normal">
                            {cramMode ? 'No change' : formatSM2Interval(ratingPreviews.again.interval)}
                          </span>
                        </button>
                        <button
                          onClick={() => handleRateCard('hard')}
                          className="py-3 px-2 rounded-2xl bg-amber-500/15 border border-amber-500/25 hover:bg-amber-500/25 text-amber-300 font-bold text-xs flex flex-col items-center gap-1 transition"
                        >
                          <span>Hard</span>
                          <span className="text-[10px] text-amber-400/90 font-mono font-normal">
                            {cramMode ? 'No change' : formatSM2Interval(ratingPreviews.hard.interval)}
                          </span>
                        </button>
                        <button
                          onClick={() => handleRateCard('good')}
                          className="py-3 px-2 rounded-2xl bg-brand-500/15 border border-brand-500/25 hover:bg-brand-500/25 text-brand-300 font-bold text-xs flex flex-col items-center gap-1 transition"
                        >
                          <span>Good</span>
                          <span className="text-[10px] text-brand-400/90 font-mono font-normal">
                            {cramMode ? 'No change' : formatSM2Interval(ratingPreviews.good.interval)}
                          </span>
                        </button>
                        <button
                          onClick={() => handleRateCard('easy')}
                          className="py-3 px-2 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 hover:bg-emerald-500/25 text-emerald-300 font-bold text-xs flex flex-col items-center gap-1 transition"
                        >
                          <span>Easy</span>
                          <span className="text-[10px] text-emerald-400/90 font-mono font-normal">
                            {cramMode ? 'No change' : formatSM2Interval(ratingPreviews.easy.interval)}
                          </span>
                        </button>
                      </div>
                    </div>
                  )}
                </div>
              ) : (
                /* Session Complete Screen */
                <div className="flex-1 flex flex-col items-center justify-center text-center p-8">
                  <div className="w-16 h-16 rounded-3xl bg-emerald-500/10 border border-emerald-500/20 flex items-center justify-center text-emerald-400 mb-4 animate-bounce">
                    <Award className="w-8 h-8" />
                  </div>
                  <h3 className="text-2xl font-bold text-white mb-2">
                    {cramMode ? 'Pre-Exam Cram Complete!' : 'Deck Mastered!'}
                  </h3>
                  <p className="text-sm text-oled-muted max-w-sm mb-6">
                    {cramMode
                      ? `You crammed ${studyQueue.length} cards. Your saved SM-2 review intervals remain untouched.`
                      : `You reviewed ${studyQueue.length} cards. The SM-2 spaced repetition engine has scheduled next intervals.`}
                  </p>
                  <button
                    onClick={() => setIsStudying(false)}
                    className="px-6 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-medium text-sm transition"
                  >
                    Back to Deck Overview
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Deck Overview & Cards Management */
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Deck Top Header */}
              <header className="flex flex-wrap items-center justify-between gap-3 px-6 py-4 bg-oled-panel border-b border-oled-border">
                <div>
                  <h3 className="text-base font-bold text-white">{selectedDeck.title}</h3>
                  <p className="text-xs text-oled-muted">{selectedDeck.description || 'No description'}</p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {/* Pre-Exam Cram Mode Toggle */}
                  <button
                    type="button"
                    onClick={() => setCramMode((prev) => !prev)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
                      cramMode
                        ? 'bg-amber-500/20 border-amber-500/45 text-amber-300 shadow-sm'
                        : 'bg-oled-card border-oled-border text-oled-muted hover:text-white hover:border-zinc-600'
                    }`}
                    title="Review all cards without altering their saved SM-2 intervals"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>Pre-Exam Cram Mode</span>
                  </button>

                  <button
                    onClick={() => setIsGenerateModalOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-accent-500/15 border border-accent-500/25 text-accent-300 hover:bg-accent-500/25 text-xs font-medium transition"
                    title="Extract flashcards automatically from your notes"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>Generate from Note</span>
                  </button>

                  <button
                    onClick={() => setIsCreatingCard(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-oled-border text-xs font-medium text-white transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Card</span>
                  </button>

                  <button
                    onClick={() => startStudySession(false)}
                    className={`flex items-center gap-1.5 px-4 py-1.5 rounded-xl text-white text-xs font-bold transition shadow-sm ${
                      cramMode
                        ? 'bg-amber-500 hover:bg-amber-600'
                        : 'bg-brand-500 hover:bg-brand-600'
                    }`}
                  >
                    <Play className="w-3.5 h-3.5 fill-white" />
                    <span>
                      {cramMode
                        ? `Cram All (${currentDeckCards.length})`
                        : `Study Due (${getDueCount(selectedDeck.id)})`}
                    </span>
                  </button>

                  <button
                    onClick={() => startStudySession(true)}
                    className="p-1.5 rounded-xl text-oled-muted hover:text-white hover:bg-oled-hover text-xs transition"
                    title="Study All Cards"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>
                </div>
              </header>

              {/* Add Card Modal */}
              {isCreatingCard && (
                <div className="p-4 bg-oled-card border-b border-oled-border space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="text-xs font-bold text-white">New Card</span>
                    <button
                      onClick={() => setIsCreatingCard(false)}
                      className="p-1 text-oled-muted hover:text-white"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </div>
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                    <div>
                      <label className="text-[10px] uppercase font-bold text-oled-muted block mb-1">
                        Front (Prompt / Equation)
                      </label>
                      <textarea
                        value={cardFront}
                        onChange={(e) => setCardFront(e.target.value)}
                        placeholder="Front question with optional $E=mc^2$ math..."
                        rows={3}
                        className="w-full bg-oled-bg border border-oled-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-brand-500 resize-none font-mono"
                      />
                    </div>
                    <div>
                      <label className="text-[10px] uppercase font-bold text-oled-muted block mb-1">
                        Back (Answer / Explanation)
                      </label>
                      <textarea
                        value={cardBack}
                        onChange={(e) => setCardBack(e.target.value)}
                        placeholder="Back answer with optional $$formula$$ block..."
                        rows={3}
                        className="w-full bg-oled-bg border border-oled-border rounded-xl p-2.5 text-xs text-white focus:outline-none focus:border-brand-500 resize-none font-mono"
                      />
                    </div>
                  </div>
                  <div className="flex justify-end">
                    <button
                      onClick={handleAddCard}
                      disabled={!cardFront.trim() || !cardBack.trim()}
                      className="px-4 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white font-medium text-xs transition"
                    >
                      Add Card
                    </button>
                  </div>
                </div>
              )}

              {/* Cards List */}
              <div className="flex-1 overflow-y-auto p-6 space-y-3">
                {currentDeckCards.map((card, idx) => {
                  const isDue = card.dueDate <= Date.now();
                  return (
                    <div
                      key={card.id}
                      className="p-4 rounded-2xl bg-oled-panel border border-oled-border flex flex-col md:flex-row md:items-center justify-between gap-4 transition hover:border-zinc-600"
                    >
                      <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div>
                          <span className="text-[10px] font-bold text-oled-muted block uppercase mb-1">
                            Front #{idx + 1}
                          </span>
                          <MarkdownWithMath content={card.front} />
                        </div>
                        <div>
                          <span className="text-[10px] font-bold text-oled-muted block uppercase mb-1">
                            Back
                          </span>
                          <MarkdownWithMath content={card.back} />
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-3 pt-2 md:pt-0 border-t md:border-t-0 border-oled-border justify-between md:justify-end">
                        {card.feynmanSessionId && onNavigateToFeynmanSession && (
                          <button
                            type="button"
                            onClick={() => onNavigateToFeynmanSession(card.feynmanSessionId!)}
                            className="px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-accent-300 hover:bg-accent-500/25 text-[10px] font-semibold flex items-center gap-1 transition"
                            title="Jump back to linked Feynman node"
                          >
                            <FeynmanIcon className="w-3 h-3" />
                            <span>Feynman Node</span>
                          </button>
                        )}
                        <div className="text-[11px] font-mono text-oled-muted">
                          Interval: <span className="text-white font-bold">{card.interval}d</span> | EF:{' '}
                          <span className="text-zinc-300">{card.efactor.toFixed(2)}</span> | Reps: {card.repetition}
                        </div>
                        {isDue && (
                          <span className="px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 text-[10px] font-bold">
                            Due
                          </span>
                        )}
                        <button
                          onClick={() => handleDeleteCard(card.id)}
                          className="p-1.5 text-zinc-500 hover:text-red-400 transition"
                          title="Delete card"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {currentDeckCards.length === 0 && (
                  <div className="text-center py-12 text-oled-muted">
                    <p className="text-sm">This deck has no flashcards yet.</p>
                    <p className="text-xs text-zinc-500 mt-1">
                      Click <strong className="text-brand-400">Add Card</strong> or <strong className="text-accent-400">Generate from Note</strong> to populate!
                    </p>
                  </div>
                )}
              </div>
            </div>
          )}
        </main>
      ) : (
        <main className="flex-1 flex flex-col items-center justify-center text-center p-8 text-oled-muted">
          <Layers className="w-12 h-12 text-zinc-700 mb-3" />
          <h3 className="text-base font-semibold text-zinc-400">No Deck Selected</h3>
        </main>
      )}

      {/* "Generate Cards from Note" Modal */}
      {isGenerateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-xl bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[85vh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-oled-border">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-accent-400" />
                <h3 className="font-bold text-sm text-white">Generate Cards from Vault Note</h3>
              </div>
              <button
                onClick={() => setIsGenerateModalOpen(false)}
                className="p-1 text-oled-muted hover:text-white"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 overflow-y-auto space-y-4">
              <div>
                <label className="text-[11px] uppercase font-bold text-oled-muted block mb-1">
                  Choose Source Note
                </label>
                <select
                  value={selectedNoteId}
                  onChange={(e) => handleNoteSelectForExtraction(e.target.value)}
                  className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                >
                  <option value="">(Select a note from your vault...)</option>
                  {vaultNotes.map((n) => (
                    <option key={n.id} value={n.id}>
                      {n.title}
                    </option>
                  ))}
                </select>
              </div>

              {extractedCards.length > 0 && (
                <div>
                  <h4 className="text-xs font-bold text-white mb-2">
                    Extracted Candidate Cards ({extractedCards.length})
                  </h4>
                  <div className="space-y-2 max-h-60 overflow-y-auto pr-1">
                    {extractedCards.map((c, idx) => (
                      <label
                        key={idx}
                        className="flex items-start gap-2.5 p-3 rounded-xl bg-oled-card border border-oled-border cursor-pointer text-xs"
                      >
                        <input
                          type="checkbox"
                          checked={c.selected}
                          onChange={(e) => {
                            const updated = [...extractedCards];
                            updated[idx].selected = e.target.checked;
                            setExtractedCards(updated);
                          }}
                          className="mt-1 accent-brand-500 rounded"
                        />
                        <div className="flex-1">
                          <p className="font-semibold text-white">{c.front}</p>
                          <p className="text-oled-muted text-[11px] line-clamp-2 mt-0.5">{c.back}</p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-3 border-t border-oled-border flex justify-end gap-2 bg-oled-card/50">
              <button
                onClick={() => setIsGenerateModalOpen(false)}
                className="px-3 py-1.5 rounded-xl text-xs text-oled-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                onClick={handleImportExtractedCards}
                disabled={extractedCards.filter((c) => c.selected).length === 0}
                className="px-4 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white font-medium text-xs transition"
              >
                Import Selected ({extractedCards.filter((c) => c.selected).length})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
