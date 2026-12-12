import React, { useState, useEffect, useMemo, useRef, useCallback } from 'react';
import {
  Layers,
  Plus,
  Play,
  RotateCcw,
  Sparkles,
  Trash2,
  Edit2,
  X,
  Award,
  Flame,
  ExternalLink,
  FileText,
  FileSpreadsheet,
  Sliders,
  Upload,
  Download,
  CalendarDays,
  Image as ImageIcon,
  PanelLeftOpen,
  PanelLeftClose,
  Volume2,
} from 'lucide-react';
import confetti from 'canvas-confetti';
import { db } from '../db';
import { deleteFlashcardMediaBlob } from '../db/flashcardMediaDb';
import { deleteMediaBlob } from '../utils/mediaStore';
import type { Deck, Flashcard, FlashcardSourceRef, Note } from '../types';
import {
  applyFsrsRating,
  build7DayForecast,
  buildDueFsrsQueue,
  createInitialFsrsState,
  ensureFlashcardFsrs,
  FSRS_SETTINGS_EVENT,
  getCardFsrsState,
  getDeckFsrsStats,
  getFsrsStateLabel,
  loadFsrsSettings,
  previewFsrsCard,
  Rating,
  recordNewCardIntroducedToday,
  State,
  type FsrsGrade,
  type FsrsSettings,
} from '../utils/fsrs';
import {
  exportFlashcardsAsCsv,
  exportFlashcardsAsJson,
  exportFlashcardsAsTsv,
  IMPORT_FILE_ACCEPT,
} from '../utils/fileExport';
import {
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
} from '../utils/nativeBridge';
import { playChimeSuccess, playTick } from '../utils/sound';
import { formatFlashcardSourceBadge } from '../components/QuickFlashcardModal';
import { FlashcardSideImage } from '../components/FlashcardImageLightbox';
import { InlineAudioPlayer } from '../components/InlineAudioPlayer';
import { LazyCardAudioButton, RichCardContent } from '../components/RichCardContent';
import { OrientationToggleButton } from '../components/OrientationToggleButton';
import {
  FlashcardEditorModal,
  type FlashcardEditorResult,
} from '../components/FlashcardEditorModal';
import { CardsSettingsModal } from '../components/CardsSettingsModal';
import {
  CsvFlashcardImportModal,
  type CsvImportConfirmSelection,
} from '../components/CsvFlashcardImportModal';
import {
  importParsedFlashcardsIntoDeck,
  parseCsvFlashcards,
  type ParsedCardPair,
} from '../utils/flashcardFileImporter';
import { importAnkiApkgFile } from '../utils/apkgImporter';
import {
  exportAllDecksAsAnkiApkg,
  exportDeckAsAnkiApkg,
} from '../utils/apkgExporter';
import {
  cancelCardFsrsReminder,
  cancelDeckFsrsReminders,
  maybeRequestStudyReminderPermissionsOnCardsOpen,
  scheduleCardFsrsReminder,
} from '../utils/fsrsNotifications';

interface CardsWorkspaceProps {
  initialDeckId?: string;
  initialCardId?: string;
  onConsumeInitialCard?: () => void;
  autoStartStudyToken?: number;
  refreshTick?: number;
  onNavigateToNote?: (noteId: string) => void;
  onJumpToNoteSource?: (sourceRef: FlashcardSourceRef) => void;
  onNavigateToFeynmanSession?: (sessionId: string) => void;
  onDueQueueComplete?: (deckTitle: string, count: number) => void;
  onRequestImportFile?: (
    file: File,
    context?: { defaultDestination?: 'notes' | 'books' | 'flashcards' }
  ) => void;
}

export const CardsWorkspace: React.FC<CardsWorkspaceProps> = ({
  initialDeckId,
  initialCardId,
  onConsumeInitialCard,
  autoStartStudyToken,
  refreshTick,
  onNavigateToNote,
  onJumpToNoteSource,
  onNavigateToFeynmanSession,
  onDueQueueComplete,
  onRequestImportFile,
}) => {
  const [decks, setDecks] = useState<Deck[]>([]);
  const [cards, setCards] = useState<Flashcard[]>([]);
  const [selectedDeck, setSelectedDeck] = useState<Deck | null>(null);
  const [fsrsSettings, setFsrsSettings] = useState<FsrsSettings>(() => loadFsrsSettings());
  const [isSettingsOpen, setIsSettingsOpen] = useState(false);
  const [isDecksSidebarOpen, setIsDecksSidebarOpen] = useState<boolean>(() =>
    typeof window === 'undefined' ? true : window.innerWidth >= 640
  );
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [exportToast, setExportToast] = useState<string | null>(null);

  // Deck detail pagination (render 25 cards at a time so 300-500+ card decks open smoothly)
  const CARDS_PER_PAGE = 25;
  const [visibleCardCount, setVisibleCardCount] = useState<number>(CARDS_PER_PAGE);

  // Deck creation state
  const [isCreatingDeck, setIsCreatingDeck] = useState(false);
  const [newDeckTitle, setNewDeckTitle] = useState('');
  const [newDeckDesc, setNewDeckDesc] = useState('');

  // Create / Edit Card modal state
  const [isCardEditorOpen, setIsCardEditorOpen] = useState(false);
  const [editingCard, setEditingCard] = useState<Flashcard | null>(null);

  // "Generate Cards from Note" state
  const [isGenerateModalOpen, setIsGenerateModalOpen] = useState(false);
  const [vaultNotes, setVaultNotes] = useState<Note[]>([]);
  const [selectedNoteId, setSelectedNoteId] = useState<string>('');
  const [extractedCards, setExtractedCards] = useState<
    Array<{ front: string; back: string; selected: boolean }>
  >([]);

  // Study Mode & Pre-Exam Cram Mode state
  const [cramMode, setCramMode] = useState(false);
  const [isStudying, setIsStudying] = useState(false);
  const [studySessionMode, setStudySessionMode] = useState<'due' | 'all' | 'cram'>('due');
  const [studyQueue, setStudyQueue] = useState<Flashcard[]>([]);
  const [studyIndex, setStudyIndex] = useState(0);
  const [reviewedCount, setReviewedCount] = useState(0);
  const [isFlipped, setIsFlipped] = useState(false);
  const [studyFinished, setStudyFinished] = useState(false);
  const [previewClock, setPreviewClock] = useState<number>(() => Date.now());

  // Direct NotebookLM / Anki CSV Flashcard Import state
  const [csvImportDraft, setCsvImportDraft] = useState<{
    fileName: string;
    pairs: ParsedCardPair[];
    skippedHeader: boolean;
  } | null>(null);
  const [isImportingCsv, setIsImportingCsv] = useState(false);

  const deckImportInputRef = useRef<HTMLInputElement | null>(null);
  const csvImportInputRef = useRef<HTMLInputElement | null>(null);
  const lastHandledAutoStudyTokenRef = useRef<number>(0);

  useEffect(() => {
    const syncSettings = () => setFsrsSettings(loadFsrsSettings());
    window.addEventListener(FSRS_SETTINGS_EVENT, syncSettings);
    void maybeRequestStudyReminderPermissionsOnCardsOpen();
    return () => window.removeEventListener(FSRS_SETTINGS_EVENT, syncSettings);
  }, []);

  useEffect(() => {
    setVisibleCardCount(CARDS_PER_PAGE);
  }, [selectedDeck?.id]);

  const loadData = useCallback(async () => {
    try {
      const [allDecks, rawCards, allNotes] = await Promise.all([
        db.decks.toArray(),
        db.cards.toArray(),
        db.notes.toArray(),
      ]);

      // Safely initialize missing FSRS metadata on legacy cards during load without wiping data
      const now = Date.now();
      const normalizedCards: Flashcard[] = [];
      const cardsNeedingPersist: Flashcard[] = [];

      for (const c of rawCards) {
        if (!c.fsrs || typeof c.fsrs.due !== 'number') {
          const migrated = ensureFlashcardFsrs(c, now);
          normalizedCards.push(migrated);
          cardsNeedingPersist.push(migrated);
        } else {
          normalizedCards.push(c);
        }
      }

      if (cardsNeedingPersist.length > 0) {
        void db.cards.bulkPut(cardsNeedingPersist).catch((err) => {
          console.warn('FSRS lazy card migration warning:', err);
        });
      }

      setDecks(allDecks);
      setCards(normalizedCards);
      setVaultNotes(allNotes);

      let resolvedDeck: Deck | null = null;
      if (initialDeckId) {
        resolvedDeck = allDecks.find((d) => d.id === initialDeckId) || null;
      }
      if (!resolvedDeck) {
        setSelectedDeck((prev) => {
          if (prev) {
            const refreshed = allDecks.find((d) => d.id === prev.id);
            if (refreshed) return refreshed;
          }
          return allDecks[0] || null;
        });
      } else {
        setSelectedDeck(resolvedDeck);
      }

      // If triggered by "Study Deck Now" or an FSRS notification tap, launch directly into that deck & card
      if (
        autoStartStudyToken &&
        autoStartStudyToken !== lastHandledAutoStudyTokenRef.current &&
        resolvedDeck
      ) {
        lastHandledAutoStudyTokenRef.current = autoStartStudyToken;
        const deckCards = normalizedCards.filter((c) => c.deckId === resolvedDeck!.id);
        const dueQueue = buildDueFsrsQueue(deckCards, resolvedDeck.id, loadFsrsSettings(), now);
        let queue = dueQueue.length > 0 ? dueQueue : deckCards;
        if (initialCardId) {
          const targetCard = deckCards.find((c) => c.id === initialCardId);
          if (targetCard) {
            queue = [targetCard, ...queue.filter((c) => c.id !== targetCard.id)];
          }
          onConsumeInitialCard?.();
        }
        if (queue.length > 0) {
          setStudySessionMode(dueQueue.length > 0 ? 'due' : 'all');
          setStudyQueue(queue);
          setStudyIndex(0);
          setReviewedCount(0);
          setIsFlipped(false);
          setStudyFinished(false);
          setPreviewClock(Date.now());
          setIsStudying(true);
        }
      }
    } catch (err) {
      console.warn('Failed to load flashcard data:', err);
    }
  }, [initialDeckId, initialCardId, onConsumeInitialCard, autoStartStudyToken]);

  useEffect(() => {
    void loadData();
  }, [loadData, refreshTick]);

  // Deck FSRS stats cache
  const deckStatsMap = useMemo(() => {
    const now = Date.now();
    const map = new Map<string, ReturnType<typeof getDeckFsrsStats>>();
    for (const d of decks) {
      const dCards = cards.filter((c) => c.deckId === d.id);
      map.set(d.id, getDeckFsrsStats(dCards, d.id, fsrsSettings, now));
    }
    return map;
  }, [decks, cards, fsrsSettings, reviewedCount]);

  // Global & selected deck 7-day forecast
  const currentDeckCards = useMemo(
    () => (selectedDeck ? cards.filter((c) => c.deckId === selectedDeck.id) : []),
    [selectedDeck, cards]
  );

  const selectedDeckStats = useMemo(() => {
    if (!selectedDeck) return null;
    return (
      deckStatsMap.get(selectedDeck.id) ??
      getDeckFsrsStats(currentDeckCards, selectedDeck.id, fsrsSettings)
    );
  }, [selectedDeck, deckStatsMap, currentDeckCards, fsrsSettings]);

  const forecastDays = useMemo(
    () => build7DayForecast(selectedDeck ? currentDeckCards : cards),
    [selectedDeck, currentDeckCards, cards, reviewedCount]
  );
  const maxForecastCount = useMemo(
    () => Math.max(1, ...forecastDays.map((d) => d.count)),
    [forecastDays]
  );

  const cleanupOrphanedMediaIds = async (
    candidateIds: Array<string | undefined>,
    remainingCards: Flashcard[]
  ) => {
    const usedIds = new Set<string>();
    for (const c of remainingCards) {
      if (c.frontImageId) usedIds.add(c.frontImageId);
      if (c.backImageId) usedIds.add(c.backImageId);
      if (c.frontAudioId) usedIds.add(c.frontAudioId);
      if (c.backAudioId) usedIds.add(c.backAudioId);
    }
    for (const id of candidateIds) {
      if (id && !usedIds.has(id)) {
        await deleteFlashcardMediaBlob(id).catch(() => {});
        await deleteMediaBlob(id).catch(() => {});
      }
    }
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
      const removedCards = cards.filter((c) => c.deckId === id);
      const remainingCards = cards.filter((c) => c.deckId !== id);
      await db.decks.delete(id);
      await db.cards.where('deckId').equals(id).delete();
      setDecks((prev) => prev.filter((d) => d.id !== id));
      setCards(remainingCards);
      if (selectedDeck?.id === id) setSelectedDeck(null);

      const mediaIds = removedCards.flatMap((c) => [
        c.frontImageId,
        c.backImageId,
        c.frontAudioId,
        c.backAudioId,
      ]);
      void cleanupOrphanedMediaIds(mediaIds, remainingCards);
      void cancelDeckFsrsReminders(
        id,
        removedCards.map((c) => c.id)
      );
    }
  };

  // Save new or edited flashcard from FlashcardEditorModal
  const handleSaveCardFromModal = async (result: FlashcardEditorResult) => {
    if (!selectedDeck) return;
    const now = Date.now();

    if (editingCard) {
      const prevFrontId = editingCard.frontImageId;
      const prevBackId = editingCard.backImageId;
      const prevFrontAudioId = editingCard.frontAudioId;
      const prevBackAudioId = editingCard.backAudioId;

      const updated: Flashcard = {
        ...editingCard,
        front: result.front,
        back: result.back,
        frontImageId: result.frontImageId,
        backImageId: result.backImageId,
        frontAudioId: result.frontAudioId,
        backAudioId: result.backAudioId,
        frontImageDataUrl:
          result.frontImageDataUrl !== undefined
            ? result.frontImageDataUrl
            : result.clearLegacyFrontDataUrl
              ? undefined
              : editingCard.frontImageDataUrl,
        backImageDataUrl:
          result.backImageDataUrl !== undefined
            ? result.backImageDataUrl
            : result.clearLegacyBackDataUrl
              ? undefined
              : editingCard.backImageDataUrl,
      };
      await db.cards.put(updated);
      const nextCards = cards.map((c) => (c.id === updated.id ? updated : c));
      setCards(nextCards);

      const replacedMedia: Array<string | undefined> = [];
      if (prevFrontId && prevFrontId !== updated.frontImageId) replacedMedia.push(prevFrontId);
      if (prevBackId && prevBackId !== updated.backImageId) replacedMedia.push(prevBackId);
      if (prevFrontAudioId && prevFrontAudioId !== updated.frontAudioId) {
        replacedMedia.push(prevFrontAudioId);
      }
      if (prevBackAudioId && prevBackAudioId !== updated.backAudioId) {
        replacedMedia.push(prevBackAudioId);
      }
      if (replacedMedia.length > 0) {
        void cleanupOrphanedMediaIds(replacedMedia, nextCards);
      }
      return;
    }

    const newCard: Flashcard = {
      id: `card-${now}-${Math.random().toString(36).slice(2, 6)}`,
      deckId: selectedDeck.id,
      front: result.front,
      back: result.back,
      ...(result.frontImageId ? { frontImageId: result.frontImageId } : {}),
      ...(result.backImageId ? { backImageId: result.backImageId } : {}),
      ...(result.frontImageDataUrl ? { frontImageDataUrl: result.frontImageDataUrl } : {}),
      ...(result.backImageDataUrl ? { backImageDataUrl: result.backImageDataUrl } : {}),
      ...(result.frontAudioId ? { frontAudioId: result.frontAudioId } : {}),
      ...(result.backAudioId ? { backAudioId: result.backAudioId } : {}),
      fsrs: createInitialFsrsState(now),
      interval: 0,
      repetition: 0,
      efactor: 2.5,
      dueDate: now,
    };

    await db.cards.add(newCard);
    setCards((prev) => [...prev, newCard]);
  };

  // Delete Single Card
  const handleDeleteCard = async (id: string) => {
    const target = cards.find((c) => c.id === id);
    const remaining = cards.filter((c) => c.id !== id);
    await db.cards.delete(id);
    setCards(remaining);
    if (target) {
      void cleanupOrphanedMediaIds(
        [target.frontImageId, target.backImageId, target.frontAudioId, target.backAudioId],
        remaining
      );
    }
    void cancelCardFsrsReminder(id);
  };

  // Import Deck button inside CardsWorkspace
  const handleTriggerDeckImport = async () => {
    if (!onRequestImportFile) return;
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker(IMPORT_FILE_ACCEPT);
        if (picked) {
          onRequestImportFile(picked, { defaultDestination: 'flashcards' });
        }
      } catch (err) {
        console.warn('Native deck picker cancelled/failed:', err);
      }
      return;
    }
    deckImportInputRef.current?.click();
  };

  const handleDeckImportChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file || !onRequestImportFile) return;
    onRequestImportFile(file, { defaultDestination: 'flashcards' });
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

      if (line.startsWith('## ') || line.startsWith('### ')) {
        const title = line.replace(/^#+\s*/, '');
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

      const defMatch = line.match(/^[-*]\s*\*\*(.*?)\*\*:\s*(.*)$/);
      if (defMatch) {
        extracted.push({
          front: `Define: ${defMatch[1]}`,
          back: defMatch[2],
          selected: true,
        });
      }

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
      noteId: selectedNoteId || undefined,
      front: c.front,
      back: c.back,
      fsrs: createInitialFsrsState(now),
      interval: 0,
      repetition: 0,
      efactor: 2.5,
      dueDate: now,
    }));

    await db.cards.bulkAdd(newCards);
    setCards((prev) => [...prev, ...newCards]);
    setIsGenerateModalOpen(false);
    setExtractedCards([]);
  };

  // Start FSRS Study Session (or Pre-Exam Cram Session)
  const startStudySession = (all: boolean = false) => {
    if (!selectedDeck) return;
    const now = Date.now();
    const deckCards = cards.filter((c) => c.deckId === selectedDeck.id);
    const target =
      all || cramMode
        ? deckCards
        : buildDueFsrsQueue(deckCards, selectedDeck.id, fsrsSettings, now);

    if (target.length === 0) {
      alert(
        deckCards.length === 0
          ? 'This deck has no cards yet. Add cards or import an .apkg/.csv/.tsv deck first!'
          : 'All due cards & today’s new card limit are complete! Enable "Pre-Exam Cram Mode" or click "Study All" to practice ahead.'
      );
      return;
    }

    setStudySessionMode(cramMode ? 'cram' : all ? 'all' : 'due');
    setStudyQueue(target);
    setStudyIndex(0);
    setReviewedCount(0);
    setIsFlipped(false);
    setStudyFinished(false);
    setPreviewClock(Date.now());
    setIsStudying(true);
  };

  const activeStudyCard = studyQueue[studyIndex];

  // Dynamic ts-fsrs next-interval previews for Again / Hard / Good / Easy
  const ratingPreviews = useMemo(() => {
    if (!activeStudyCard) return null;
    return previewFsrsCard(activeStudyCard, new Date(previewClock), fsrsSettings);
  }, [activeStudyCard, previewClock, fsrsSettings]);

  // Handle ts-fsrs Rating (no-op on saved FSRS state when Pre-Exam Cram Mode is active)
  const handleRateCard = useCallback(
    async (grade: FsrsGrade) => {
      if (!activeStudyCard) return;

      let reQueueUpdatedCard: Flashcard | null = null;
      const nowDate = new Date();

      if (!cramMode) {
        const wasNew = getCardFsrsState(activeStudyCard) === State.New;
        const precomputedItem = ratingPreviews?.[grade]?.item;
        const updatedCard = applyFsrsRating(
          activeStudyCard,
          grade,
          precomputedItem,
          nowDate,
          fsrsSettings
        );

        await db.cards.put(updatedCard);
        setCards((prev) => prev.map((c) => (c.id === updatedCard.id ? updatedCard : c)));
        if (wasNew) {
          recordNewCardIntroducedToday(activeStudyCard.deckId);
        }

        // Schedule (or update by card ID) exact FSRS reminder notification at nextDueMs
        const nextDueMs = updatedCard.fsrs?.due ?? updatedCard.dueDate;
        const deckTitleForNotif =
          selectedDeck?.id === updatedCard.deckId
            ? selectedDeck.title
            : decks.find((d) => d.id === updatedCard.deckId)?.title || 'Flashcards';
        const deckCardsForIndex =
          selectedDeck?.id === updatedCard.deckId
            ? currentDeckCards
            : cards.filter((c) => c.deckId === updatedCard.deckId);
        const cardPos = deckCardsForIndex.findIndex((c) => c.id === updatedCard.id);
        const cardNumber = cardPos >= 0 ? cardPos + 1 : studyIndex + 1;
        void scheduleCardFsrsReminder({
          cardId: updatedCard.id,
          deckId: updatedCard.deckId,
          deckTitle: deckTitleForNotif,
          cardNumber,
          dueTimestamp: nextDueMs,
        });

        // Re-queue intra-day learning / relearning steps (< 20 minutes away) cleanly within session
        const isShortLearningStep =
          (updatedCard.fsrs?.state === State.Learning ||
            updatedCard.fsrs?.state === State.Relearning) &&
          nextDueMs - nowDate.getTime() <= 20 * 60 * 1000;

        if (isShortLearningStep && studyQueue.length < 250) {
          reQueueUpdatedCard = updatedCard;
        }
      }

      playTick();
      setReviewedCount((n) => n + 1);

      const nextQueue = reQueueUpdatedCard ? [...studyQueue, reQueueUpdatedCard] : studyQueue;
      if (reQueueUpdatedCard) {
        setStudyQueue(nextQueue);
      }

      if (studyIndex + 1 < nextQueue.length) {
        setStudyIndex((i) => i + 1);
        setIsFlipped(false);
        setPreviewClock(Date.now());
      } else {
        setStudyFinished(true);
        playChimeSuccess();
        if (!cramMode && studySessionMode === 'due') {
          onDueQueueComplete?.(selectedDeck?.title || 'Deck', reviewedCount + 1);
        }
        try {
          confetti({
            particleCount: 80,
            spread: 70,
            origin: { y: 0.6 },
          });
        } catch {
          // ignore confetti errors
        }
      }
    },
    [
      activeStudyCard,
      cramMode,
      ratingPreviews,
      fsrsSettings,
      studyQueue,
      studyIndex,
      studySessionMode,
      onDueQueueComplete,
      selectedDeck,
      decks,
      currentDeckCards,
      cards,
      reviewedCount,
    ]
  );

  // Keyboard shortcuts during active FSRS review (Space to flip, 1-4 to rate)
  useEffect(() => {
    if (!isStudying || studyFinished || !activeStudyCard) return;
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.code === 'Space') {
        e.preventDefault();
        setIsFlipped((prev) => !prev);
      } else if (isFlipped) {
        if (e.key === '1') void handleRateCard(Rating.Again);
        else if (e.key === '2') void handleRateCard(Rating.Hard);
        else if (e.key === '3') void handleRateCard(Rating.Good);
        else if (e.key === '4') void handleRateCard(Rating.Easy);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isStudying, studyFinished, activeStudyCard, isFlipped, handleRateCard]);

  const handleExportFlashcards = async (
    format: 'apkg' | 'tsv' | 'csv' | 'json',
    deckOnly: boolean
  ) => {
    setIsExportMenuOpen(false);
    try {
      const targetCards = deckOnly && selectedDeck ? currentDeckCards : cards;
      const targetDecks = deckOnly && selectedDeck ? [selectedDeck] : decks;
      const exportName =
        deckOnly && selectedDeck ? selectedDeck.title : 'studyfey_all_flashcards';

      if (format === 'apkg') {
        showWorkspaceToast('Building Anki .apkg package...', 2600);
        const res =
          deckOnly && selectedDeck
            ? await exportDeckAsAnkiApkg(selectedDeck, currentDeckCards)
            : await exportAllDecksAsAnkiApkg(decks, cards);
        if (!res.cancelled) {
          showWorkspaceToast(
            `Exported ${res.count} card${res.count === 1 ? '' : 's'} as ${res.fileName}`,
            4000
          );
        }
        return;
      }

      const res =
        format === 'tsv'
          ? await exportFlashcardsAsTsv(targetCards, exportName)
          : format === 'csv'
          ? await exportFlashcardsAsCsv(targetCards, targetDecks, exportName)
          : await exportFlashcardsAsJson(targetCards, targetDecks, exportName);
      if (!res.cancelled) {
        setExportToast(
          `Exported ${res.count} flashcard${res.count === 1 ? '' : 's'} (.${format}).`
        );
        window.setTimeout(() => setExportToast(null), 3200);
      }
    } catch (err) {
      setExportToast(`Export failed: ${(err as Error).message}`);
      window.setTimeout(() => setExportToast(null), 3800);
    }
  };

  const showWorkspaceToast = (message: string, durationMs = 4000) => {
    setExportToast(message);
    window.setTimeout(() => {
      setExportToast((prev) => (prev === message ? null : prev));
    }, durationMs);
  };

  const handleTriggerCsvImport = () => {
    csvImportInputRef.current?.click();
  };

  const handleCsvFileInputChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const lowerName = file.name.toLowerCase();
    if (lowerName.endsWith('.apkg') || lowerName.endsWith('.colpkg')) {
      showWorkspaceToast(`Importing Anki package "${file.name}"...`, 3000);
      try {
        const summary = await importAnkiApkgFile(file);
        await loadData();
        const refreshedDeck = await db.decks.get(summary.deckId);
        if (refreshedDeck) {
          setSelectedDeck(refreshedDeck);
          setIsStudying(false);
        }
        showWorkspaceToast(
          `Imported ${summary.cardCount} ${summary.cardCount === 1 ? 'card' : 'cards'} into ${summary.deckTitle}`,
          4500
        );
      } catch (err) {
        showWorkspaceToast(
          `Anki .apkg import failed: ${(err as Error).message}`,
          4500
        );
      }
      return;
    }

    try {
      const text = await file.text();
      const parsed = parseCsvFlashcards(text, file.name);
      if (parsed.pairs.length === 0) {
        showWorkspaceToast(
          `No valid Front/Back rows found in "${file.name}". Expected two-column CSV.`,
          4500
        );
        return;
      }
      setCsvImportDraft({
        fileName: file.name,
        pairs: parsed.pairs,
        skippedHeader: parsed.skippedHeader,
      });
    } catch (err) {
      showWorkspaceToast(
        `Could not read "${file.name}": ${(err as Error).message}`,
        4500
      );
    }
  };

  const handleConfirmCsvImport = async (selection: CsvImportConfirmSelection) => {
    if (!csvImportDraft || isImportingCsv) return;
    setIsImportingCsv(true);
    try {
      const summary = await importParsedFlashcardsIntoDeck({
        pairs: csvImportDraft.pairs,
        sourceFileName: csvImportDraft.fileName,
        mode: selection.mode,
        newDeckTitle: selection.newDeckTitle,
        existingDeckId: selection.existingDeckId,
        linkedNote: selection.linkedNote,
      });
      setCsvImportDraft(null);
      await loadData();
      const refreshedDeck = await db.decks.get(summary.deckId);
      if (refreshedDeck) {
        setSelectedDeck(refreshedDeck);
        setIsStudying(false);
      }
      showWorkspaceToast(
        `Imported ${summary.cardCount} ${summary.cardCount === 1 ? 'card' : 'cards'} into ${summary.deckTitle}`,
        4500
      );
    } catch (err) {
      showWorkspaceToast(`CSV import failed: ${(err as Error).message}`, 4500);
    } finally {
      setIsImportingCsv(false);
    }
  };

  return (
    <div className="flex h-full w-full bg-oled-bg text-oled-text overflow-hidden select-none relative">
      {exportToast && (
        <div className="absolute top-3 left-1/2 -translate-x-1/2 z-50 px-3.5 py-2 rounded-xl bg-emerald-950/95 border border-emerald-500/40 text-emerald-200 text-xs font-semibold shadow-2xl max-w-[90vw] truncate">
          {exportToast}
        </div>
      )}

      {/* Hidden deck file import input */}
      <input
        ref={deckImportInputRef}
        type="file"
        accept={IMPORT_FILE_ACCEPT}
        onChange={handleDeckImportChange}
        className="sr-only"
      />

      {/* Dedicated Anki (.apkg) & NotebookLM/Anki CSV Flashcards file picker */}
      <input
        ref={csvImportInputRef}
        type="file"
        accept=".apkg,.colpkg,.csv,.txt"
        onChange={(e) => void handleCsvFileInputChange(e)}
        className="sr-only"
        data-testid="csv_flashcard_file_input"
      />

      {/* Decks Left Sidebar (slide-over drawer on phones < 640px, docked on sm:+) */}
      {isDecksSidebarOpen && (
      <>
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[1px] z-30 sm:hidden"
        onClick={() => setIsDecksSidebarOpen(false)}
        aria-hidden="true"
      />
      <aside className="fixed inset-y-0 left-0 z-40 sm:static sm:z-auto w-[82vw] max-w-[300px] sm:w-72 bg-oled-panel border-r border-oled-border flex flex-col h-full flex-shrink-0 shadow-2xl sm:shadow-none">
        <div className="p-4 border-b border-oled-border flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <Layers className="w-5 h-5 text-accent-400 flex-shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white truncate">FSRS Flashcards</h2>
              <p className="text-[10px] text-oled-muted font-mono">
                {Math.round(fsrsSettings.desiredRetention * 100)}% target · {fsrsSettings.dailyNewCardLimit} new/d
              </p>
            </div>
          </div>
          <div className="flex items-center gap-1 flex-shrink-0">
            <button
              type="button"
              onClick={() => setIsSettingsOpen(true)}
              className="p-1.5 rounded-xl bg-oled-card border border-oled-border text-oled-muted hover:text-white transition"
              title="Cards & FSRS Settings"
              aria-label="Cards and FSRS Settings"
            >
              <Sliders className="w-3.5 h-3.5" />
            </button>
            <button
              type="button"
              onClick={() => setIsCreatingDeck(true)}
              className="p-1.5 rounded-xl bg-brand-500/20 text-brand-300 hover:bg-brand-500/30 transition"
              title="Create New Deck"
              aria-label="Create New Deck"
            >
              <Plus className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Quick Offline Deck Package & Dedicated NotebookLM / Anki CSV Import Buttons */}
        <div className="px-3 pt-3 space-y-2">
          <button
            type="button"
            onClick={handleTriggerCsvImport}
            data-testid="import_csv_flashcards_button"
            className="w-full min-h-[42px] py-2 px-3 rounded-xl bg-emerald-500/15 border border-emerald-500/35 hover:bg-emerald-500/25 text-emerald-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition text-center"
            title="Import two-column CSV/TXT flashcards from NotebookLM or Anki with FSRS scheduling"
          >
            <FileSpreadsheet className="w-3.5 h-3.5 flex-shrink-0" />
            <span className="truncate">Import CSV Flashcards (NotebookLM / Anki)</span>
          </button>
          {onRequestImportFile && (
            <button
              type="button"
              onClick={() => void handleTriggerDeckImport()}
              className="w-full min-h-[40px] py-2 px-3 rounded-xl bg-accent-500/15 border border-accent-500/35 hover:bg-accent-500/25 text-accent-200 text-xs font-semibold flex items-center justify-center gap-1.5 transition"
              title="Import offline deck package (.apkg / .colpkg), .tsv, .csv, .md, or .pdf into Flashcards"
            >
              <Upload className="w-3.5 h-3.5 flex-shrink-0" />
              <span>Import Deck (.apkg / TSV / PDF)</span>
            </button>
          )}
        </div>

        {/* Create Deck Inline Form */}
        {isCreatingDeck && (
          <div className="p-3 mt-2 border-y border-oled-border bg-oled-card space-y-2">
            <input
              type="text"
              placeholder="Deck Title..."
              value={newDeckTitle}
              onChange={(e) => setNewDeckTitle(e.target.value)}
              className="w-full bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-brand-500"
            />
            <input
              type="text"
              placeholder="Description (optional)..."
              value={newDeckDesc}
              onChange={(e) => setNewDeckDesc(e.target.value)}
              className="w-full bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-brand-500"
            />
            <div className="flex justify-end gap-1 pt-1">
              <button
                type="button"
                onClick={() => setIsCreatingDeck(false)}
                className="px-2 py-1 rounded text-xs text-oled-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleCreateDeck()}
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
            const stats = deckStatsMap.get(deck.id) ?? {
              total: 0,
              newTotal: 0,
              newRemainingToday: 0,
              learningCount: 0,
              reviewDueCount: 0,
              totalDueToday: 0,
            };

            return (
              <div
                key={deck.id}
                onClick={() => {
                  setSelectedDeck(deck);
                  setIsStudying(false);
                  if (typeof window !== 'undefined' && window.innerWidth < 640) {
                    setIsDecksSidebarOpen(false);
                  }
                }}
                className={`group p-3 rounded-2xl border cursor-pointer transition ${
                  isSelected
                    ? 'bg-zinc-800 border-accent-500 shadow-md'
                    : 'bg-oled-card border-oled-border hover:border-zinc-600'
                }`}
              >
                <div className="flex items-start justify-between">
                  <h4 className="text-xs font-bold text-white truncate max-w-[175px]">
                    {deck.title}
                  </h4>
                  <button
                    type="button"
                    onClick={(e) => void handleDeleteDeck(deck.id, e)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-red-400 transition"
                    aria-label={`Delete deck ${deck.title}`}
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>

                {deck.description && (
                  <p className="text-[11px] text-oled-muted line-clamp-1 mt-1">
                    {deck.description}
                  </p>
                )}

                <div className="flex items-center justify-between gap-1 mt-3 text-[10px]">
                  <span className="text-oled-muted">{stats.total} cards</span>
                  <div className="flex items-center gap-1 font-mono">
                    {stats.newRemainingToday > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded bg-sky-500/15 border border-sky-500/30 text-sky-300 font-bold"
                        title="New cards available today"
                      >
                        {stats.newRemainingToday}N
                      </span>
                    )}
                    {stats.learningCount > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded bg-amber-500/15 border border-amber-500/30 text-amber-300 font-bold"
                        title="Learning / Relearning cards"
                      >
                        {stats.learningCount}L
                      </span>
                    )}
                    {stats.reviewDueCount > 0 && (
                      <span
                        className="px-1.5 py-0.5 rounded bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 font-bold"
                        title="Due FSRS review cards"
                      >
                        {stats.reviewDueCount}R
                      </span>
                    )}
                    {stats.totalDueToday === 0 && (
                      <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-emerald-300 font-sans">
                        ✓ Done
                      </span>
                    )}
                  </div>
                </div>
              </div>
            );
          })}

          {decks.length === 0 && (
            <div className="text-center py-8 px-3 text-xs text-oled-muted space-y-2">
              <p>No flashcard decks yet.</p>
              <p className="text-[11px] text-zinc-500">
                Create a deck or import a <span className="font-mono">.apkg</span> deck package.
              </p>
            </div>
          )}
        </div>
      </aside>
      </>
      )}

      {/* Main Deck View or Active FSRS Study Mode */}
      {selectedDeck ? (
        <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden bg-oled-bg">
          {isStudying ? (
            /* Active FSRS Card-Flip Study Mode */
            <div className="flex-1 flex flex-col p-4 sm:p-6 max-w-4xl mx-auto w-full justify-between overflow-y-auto overflow-x-hidden">
              {/* Header */}
              <div className="flex flex-wrap items-center justify-between gap-2 pb-4 border-b border-oled-border">
                <div>
                  <div className="flex items-center gap-2 flex-wrap">
                    <h3 className="text-sm font-bold text-white">{selectedDeck.title}</h3>
                    {cramMode ? (
                      <span className="px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/35 text-amber-300 text-[10px] font-bold flex items-center gap-1">
                        <Flame className="w-3 h-3" />
                        Cram Mode (FSRS Frozen)
                      </span>
                    ) : (
                      <span className="px-2 py-0.5 rounded-full bg-brand-500/15 border border-brand-500/30 text-brand-300 text-[10px] font-mono font-bold">
                        FSRS · {Math.round(fsrsSettings.desiredRetention * 100)}%
                      </span>
                    )}
                  </div>
                  <p className="text-xs text-oled-muted mt-0.5">
                    Card {Math.min(studyIndex + 1, studyQueue.length)} of {studyQueue.length}
                    {activeStudyCard
                      ? ` · ${getFsrsStateLabel(getCardFsrsState(activeStudyCard))}`
                      : ''}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <OrientationToggleButton compact />
                  <button
                    type="button"
                    onClick={() => setCramMode((prev) => !prev)}
                    className={`px-3 py-1.5 rounded-xl border text-xs font-medium flex items-center gap-1.5 transition ${
                      cramMode
                        ? 'bg-amber-500/20 border-amber-500/45 text-amber-300'
                        : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                    }`}
                    title="Review cards without altering saved FSRS intervals"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>Cram Mode</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsStudying(false)}
                    className="px-3 py-1.5 rounded-xl bg-zinc-800 border border-oled-border text-xs text-zinc-300 hover:text-white"
                  >
                    Exit Study
                  </button>
                </div>
              </div>

              {/* Progress bar */}
              <div className="w-full bg-zinc-800 h-1.5 rounded-full overflow-hidden my-3 flex-shrink-0">
                <div
                  className={`h-full transition-all duration-300 ${
                    cramMode ? 'bg-amber-500' : 'bg-brand-500'
                  }`}
                  style={{
                    width: `${
                      ((studyIndex + (studyFinished ? 1 : 0)) / Math.max(1, studyQueue.length)) * 100
                    }%`,
                  }}
                />
              </div>

              {/* Card Container */}
              {!studyFinished && activeStudyCard ? (
                <div className="flex-1 flex flex-col items-center justify-center my-3 sm:my-4">
                  {/* Interactive Flip Card */}
                  <div
                    onClick={() => setIsFlipped((prev) => !prev)}
                    className="w-full min-h-[240px] sm:min-h-[300px] bg-oled-panel border border-oled-border rounded-3xl p-5 sm:p-8 shadow-2xl flex flex-col items-center justify-center text-center cursor-pointer transition-all duration-300 hover:border-brand-500/50 relative"
                  >
                    <span className="absolute top-4 left-4 text-[10px] uppercase font-bold tracking-wider px-2.5 py-0.5 rounded-full bg-zinc-800 text-zinc-400">
                      {isFlipped ? 'Answer (Tap to Flip)' : 'Prompt (Tap to Flip)'}
                    </span>

                    <div className="absolute top-4 right-4 flex flex-wrap items-center justify-end gap-1.5 max-w-[65%]">
                      {activeStudyCard.sourceRef &&
                        (onJumpToNoteSource || onNavigateToNote) && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              if (onJumpToNoteSource) {
                                onJumpToNoteSource(activeStudyCard.sourceRef!);
                              } else if (onNavigateToNote) {
                                onNavigateToNote(activeStudyCard.sourceRef!.noteId);
                              }
                            }}
                            className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-brand-500/15 border border-brand-500/35 text-brand-300 hover:bg-brand-500/25 flex items-center gap-1.5 transition"
                            title="Jump back to exact source location in Note"
                          >
                            <FileText className="w-3 h-3 flex-shrink-0" />
                            <span className="truncate max-w-[160px]">
                              {formatFlashcardSourceBadge(activeStudyCard.sourceRef)}
                            </span>
                            <span className="text-brand-200 font-bold">· Jump</span>
                            <ExternalLink className="w-2.5 h-2.5 flex-shrink-0" />
                          </button>
                        )}

                      {activeStudyCard.feynmanSessionId && onNavigateToFeynmanSession && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onNavigateToFeynmanSession(activeStudyCard.feynmanSessionId!);
                          }}
                          className="text-[10px] font-semibold px-2.5 py-1 rounded-full bg-accent-500/15 border border-accent-500/30 text-accent-300 hover:bg-accent-500/25 flex items-center gap-1 transition"
                          title="Open linked Feynman node"
                        >
                          <Sparkles className="w-3 h-3" />
                          <span>Feynman</span>
                          <ExternalLink className="w-2.5 h-2.5" />
                        </button>
                      )}
                    </div>

                    <div className="select-text text-base md:text-lg font-medium leading-relaxed max-w-xl w-full mt-8 mb-6">
                      {isFlipped ? (
                        <div className="text-emerald-300 space-y-4 flex flex-col items-center">
                          {(activeStudyCard.backImageId || activeStudyCard.backImageDataUrl) && (
                            <FlashcardSideImage
                              imageId={activeStudyCard.backImageId}
                              legacyDataUrl={activeStudyCard.backImageDataUrl}
                              alt="Flashcard answer diagram"
                              lazy={false}
                            />
                          )}
                          {activeStudyCard.backAudioId && (
                            <div className="w-full max-w-md text-left">
                              <InlineAudioPlayer
                                mediaId={activeStudyCard.backAudioId}
                                label="Answer Audio"
                                compact
                              />
                            </div>
                          )}
                          {activeStudyCard.back && (
                            <div className="w-full">
                              <RichCardContent
                                content={activeStudyCard.back}
                                side="back"
                                activeCloze={activeStudyCard.activeCloze}
                                className="!text-emerald-200"
                              />
                            </div>
                          )}
                        </div>
                      ) : (
                        <div className="text-white space-y-4 flex flex-col items-center">
                          {(activeStudyCard.frontImageId || activeStudyCard.frontImageDataUrl) && (
                            <FlashcardSideImage
                              imageId={activeStudyCard.frontImageId}
                              legacyDataUrl={activeStudyCard.frontImageDataUrl}
                              alt="Flashcard prompt diagram"
                              lazy={false}
                            />
                          )}
                          {activeStudyCard.frontAudioId && (
                            <div className="w-full max-w-md text-left">
                              <InlineAudioPlayer
                                mediaId={activeStudyCard.frontAudioId}
                                label="Prompt Audio"
                                compact
                              />
                            </div>
                          )}
                          {activeStudyCard.front && (
                            <div className="w-full">
                              <RichCardContent
                                content={activeStudyCard.front}
                                side="front"
                                activeCloze={activeStudyCard.activeCloze}
                              />
                            </div>
                          )}
                        </div>
                      )}
                    </div>

                    <span className="absolute bottom-4 text-[11px] text-oled-muted">
                      {isFlipped
                        ? 'Tap card to view prompt · Keys 1–4 to rate'
                        : 'Tap card or press Space to reveal answer'}
                    </span>
                  </div>

                  {/* FSRS Rating Buttons with Dynamic Interval Previews */}
                  {isFlipped && ratingPreviews && (
                    <div className="w-full mt-6 space-y-2 animate-in fade-in duration-200">
                      {cramMode && (
                        <p className="text-center text-[11px] text-amber-300/90">
                          Pre-Exam Cram Mode active — ratings advance cards without altering saved FSRS scheduling.
                        </p>
                      )}
                      <div className="grid grid-cols-4 gap-1.5 sm:gap-2 w-full">
                        <button
                          type="button"
                          onClick={() => void handleRateCard(Rating.Again)}
                          className="min-h-[48px] py-3 px-1.5 sm:px-2 rounded-2xl bg-red-500/15 border border-red-500/25 hover:bg-red-500/25 text-red-300 font-bold text-xs flex flex-col items-center justify-center gap-1 transition"
                        >
                          <span className="text-[11px] text-red-300 font-mono font-semibold">
                            {cramMode ? 'Frozen' : ratingPreviews[Rating.Again].intervalLabel}
                          </span>
                          <span>Again</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRateCard(Rating.Hard)}
                          className="min-h-[48px] py-3 px-1.5 sm:px-2 rounded-2xl bg-amber-500/15 border border-amber-500/25 hover:bg-amber-500/25 text-amber-300 font-bold text-xs flex flex-col items-center justify-center gap-1 transition"
                        >
                          <span className="text-[11px] text-amber-300 font-mono font-semibold">
                            {cramMode ? 'Frozen' : ratingPreviews[Rating.Hard].intervalLabel}
                          </span>
                          <span>Hard</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRateCard(Rating.Good)}
                          className="min-h-[48px] py-3 px-1.5 sm:px-2 rounded-2xl bg-brand-500/15 border border-brand-500/25 hover:bg-brand-500/25 text-brand-300 font-bold text-xs flex flex-col items-center justify-center gap-1 transition"
                        >
                          <span className="text-[11px] text-brand-300 font-mono font-semibold">
                            {cramMode ? 'Frozen' : ratingPreviews[Rating.Good].intervalLabel}
                          </span>
                          <span>Good</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleRateCard(Rating.Easy)}
                          className="min-h-[48px] py-3 px-1.5 sm:px-2 rounded-2xl bg-emerald-500/15 border border-emerald-500/25 hover:bg-emerald-500/25 text-emerald-300 font-bold text-xs flex flex-col items-center justify-center gap-1 transition"
                        >
                          <span className="text-[11px] text-emerald-300 font-mono font-semibold">
                            {cramMode ? 'Frozen' : ratingPreviews[Rating.Easy].intervalLabel}
                          </span>
                          <span>Easy</span>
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
                    {cramMode ? 'Pre-Exam Cram Complete!' : 'FSRS Queue Cleared!'}
                  </h3>
                  <p className="text-sm text-oled-muted max-w-sm mb-6">
                    {cramMode
                      ? `You crammed ${reviewedCount} cards. Your saved FSRS memory intervals remain untouched.`
                      : `You completed ${reviewedCount} review${reviewedCount === 1 ? '' : 's'}. FSRS has optimized each card's stability and next interval for ${Math.round(
                          fsrsSettings.desiredRetention * 100
                        )}% retention.`}
                  </p>
                  <button
                    type="button"
                    onClick={() => setIsStudying(false)}
                    className="px-6 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-medium text-sm transition"
                  >
                    Back to Deck Overview
                  </button>
                </div>
              )}
            </div>
          ) : (
            /* Deck Overview, FSRS Dashboard & Cards Management */
            <div className="flex-1 flex flex-col overflow-hidden">
              {/* Deck Top Header */}
              <header className="flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 px-4 sm:px-6 py-3 sm:py-4 bg-oled-panel border-b border-oled-border">
                <div className="flex items-center gap-2.5 min-w-0">
                  <button
                    type="button"
                    onClick={() => setIsDecksSidebarOpen((v) => !v)}
                    className="p-2 rounded-xl bg-oled-card border border-oled-border text-oled-muted hover:text-white transition flex-shrink-0"
                    title={isDecksSidebarOpen ? 'Hide Decks Sidebar' : 'Show Decks Sidebar'}
                    aria-label="Toggle Decks Sidebar"
                  >
                    {isDecksSidebarOpen ? (
                      <PanelLeftClose className="w-4 h-4" />
                    ) : (
                      <PanelLeftOpen className="w-4 h-4 text-brand-400" />
                    )}
                  </button>
                  <div className="min-w-0">
                    <h3 className="text-base font-bold text-white truncate">{selectedDeck.title}</h3>
                    <p className="text-xs text-oled-muted truncate">
                      {selectedDeck.description || 'FSRS adaptive spaced repetition deck'}
                    </p>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <OrientationToggleButton compact />

                  {/* Pre-Exam Cram Mode Toggle */}
                  <button
                    type="button"
                    onClick={() => setCramMode((prev) => !prev)}
                    className={`flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-medium transition ${
                      cramMode
                        ? 'bg-amber-500/20 border-amber-500/45 text-amber-300 shadow-sm'
                        : 'bg-oled-card border-oled-border text-oled-muted hover:text-white hover:border-zinc-600'
                    }`}
                    title="Review all cards without altering their saved FSRS intervals"
                  >
                    <Flame className="w-3.5 h-3.5" />
                    <span>Cram Mode</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsSettingsOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-oled-card border border-oled-border text-oled-muted hover:text-white hover:border-zinc-600 text-xs font-medium transition"
                    title="Configure FSRS Target Retention & Daily New Card Limit"
                  >
                    <Sliders className="w-3.5 h-3.5" />
                    <span>FSRS Settings</span>
                  </button>

                  <button
                    type="button"
                    onClick={handleTriggerCsvImport}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 text-xs font-medium transition"
                    title="Import Anki (.apkg) or CSV Flashcards (NotebookLM / Anki)"
                  >
                    <FileSpreadsheet className="w-3.5 h-3.5" />
                    <span>Import .apkg / CSV</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setIsGenerateModalOpen(true)}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-accent-500/15 border border-accent-500/25 text-accent-300 hover:bg-accent-500/25 text-xs font-medium transition"
                    title="Extract flashcards automatically from your notes"
                  >
                    <Sparkles className="w-3.5 h-3.5" />
                    <span>From Note</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => {
                      setEditingCard(null);
                      setIsCardEditorOpen(true);
                    }}
                    className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-oled-border text-xs font-medium text-white transition"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Card</span>
                  </button>

                  <button
                    type="button"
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
                        : `Study Due (${selectedDeckStats?.totalDueToday ?? 0})`}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => startStudySession(true)}
                    className="p-1.5 rounded-xl text-oled-muted hover:text-white hover:bg-oled-hover text-xs transition"
                    title="Study All Cards"
                    aria-label="Study All Cards"
                  >
                    <RotateCcw className="w-4 h-4" />
                  </button>

                  {/* Export Flashcards Dropdown (.apkg / .tsv / .csv / .json) */}
                  <div className="relative">
                    <button
                      type="button"
                      onClick={() => setIsExportMenuOpen((v) => !v)}
                      className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl border text-xs font-medium transition ${
                        isExportMenuOpen
                          ? 'bg-brand-500/20 border-brand-500 text-brand-300'
                          : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                      }`}
                      title="Export Flashcards (.apkg, .tsv, .csv, .json)"
                      data-testid="export_flashcards_menu_button"
                    >
                      <Download className="w-3.5 h-3.5 text-brand-400" />
                      <span className="hidden md:inline">Export</span>
                    </button>
                    {isExportMenuOpen && (
                      <div className="absolute right-0 top-10 w-60 bg-oled-panel border border-oled-border rounded-xl shadow-2xl p-1.5 z-50 text-xs">
                        <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-oled-muted border-b border-oled-border mb-1">
                          Export Current Deck
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleExportFlashcards('apkg', true)}
                          data-testid="export_deck_apkg_button"
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-emerald-300 font-semibold hover:bg-oled-hover transition text-left"
                        >
                          <span>Export .apkg (Anki)</span>
                          <span className="text-[10px] font-mono text-emerald-400">.apkg</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportFlashcards('tsv', true)}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:bg-oled-hover transition text-left"
                        >
                          <span>Anki / Flashcard TSV</span>
                          <span className="text-[10px] font-mono text-oled-muted">.tsv</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportFlashcards('csv', true)}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:bg-oled-hover transition text-left"
                        >
                          <span>Spreadsheet CSV</span>
                          <span className="text-[10px] font-mono text-oled-muted">.csv</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportFlashcards('json', true)}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:bg-oled-hover transition text-left"
                        >
                          <span>FSRS Backup JSON</span>
                          <span className="text-[10px] font-mono text-oled-muted">.json</span>
                        </button>
                        <div className="my-1 border-t border-oled-border" />
                        <div className="px-2.5 py-1 text-[10px] font-bold uppercase tracking-wider text-oled-muted">
                          All Decks
                        </div>
                        <button
                          type="button"
                          onClick={() => void handleExportFlashcards('apkg', false)}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-emerald-300 font-semibold hover:bg-oled-hover transition text-left"
                        >
                          <span>All Decks .apkg (Anki)</span>
                          <span className="text-[10px] font-mono text-emerald-400">.apkg</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportFlashcards('tsv', false)}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-brand-300 hover:bg-oled-hover transition text-left"
                        >
                          <span>All Decks TSV</span>
                          <span className="text-[10px] font-mono text-oled-muted">.tsv</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleExportFlashcards('json', false)}
                          className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-brand-300 hover:bg-oled-hover transition text-left"
                        >
                          <span>All Decks FSRS JSON</span>
                          <span className="text-[10px] font-mono text-oled-muted">.json</span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </header>

              {/* Compact FSRS Stats + 7-Day Upcoming Review Forecast Bar */}
              {selectedDeckStats && (
                <div className="px-4 sm:px-6 py-3.5 bg-oled-panel/60 border-b border-oled-border">
                  <div className="max-w-6xl mx-auto w-full grid grid-cols-1 lg:grid-cols-12 gap-4 items-center">
                  {/* Due / Learning / New Breakdown */}
                  <div className="lg:col-span-5 grid grid-cols-3 gap-2">
                    <div className="p-2.5 rounded-xl bg-oled-card border border-oled-border">
                      <div className="text-[10px] uppercase font-bold text-sky-400">New Today</div>
                      <div className="text-base font-extrabold text-white font-mono mt-0.5">
                        {selectedDeckStats.newRemainingToday}
                        <span className="text-[10px] text-oled-muted font-normal ml-1">
                          / {selectedDeckStats.newTotal}
                        </span>
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-oled-card border border-oled-border">
                      <div className="text-[10px] uppercase font-bold text-amber-400">Learning</div>
                      <div className="text-base font-extrabold text-white font-mono mt-0.5">
                        {selectedDeckStats.learningCount}
                      </div>
                    </div>
                    <div className="p-2.5 rounded-xl bg-oled-card border border-oled-border">
                      <div className="text-[10px] uppercase font-bold text-emerald-400">Due Review</div>
                      <div className="text-base font-extrabold text-white font-mono mt-0.5">
                        {selectedDeckStats.reviewDueCount}
                      </div>
                    </div>
                  </div>

                  {/* Compact 7-Day Upcoming Review Forecast Bar */}
                  <div className="lg:col-span-7 p-2.5 px-3.5 rounded-xl bg-oled-card border border-oled-border">
                    <div className="flex items-center justify-between mb-2">
                      <span className="text-[10px] uppercase font-bold tracking-wider text-oled-muted flex items-center gap-1.5">
                        <CalendarDays className="w-3.5 h-3.5 text-brand-400" />
                        <span>7-Day Upcoming Review Forecast</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">
                        Target {Math.round(fsrsSettings.desiredRetention * 100)}% · Limit {fsrsSettings.dailyNewCardLimit}/d
                      </span>
                    </div>
                    <div className="grid grid-cols-7 gap-2 items-end h-12">
                      {forecastDays.map((bucket) => {
                        const pct =
                          bucket.count > 0
                            ? Math.max(18, Math.round((bucket.count / maxForecastCount) * 100))
                            : 6;
                        return (
                          <div
                            key={bucket.dateKey}
                            className="flex flex-col items-center justify-end h-full gap-1"
                            title={`${bucket.label}: ${bucket.count} scheduled review${
                              bucket.count === 1 ? '' : 's'
                            }`}
                          >
                            <span className="text-[9px] font-mono text-zinc-300 leading-none">
                              {bucket.count > 0 ? bucket.count : ''}
                            </span>
                            <div className="w-full flex-1 flex items-end">
                              <div
                                className={`w-full rounded-t-md transition-all duration-300 ${
                                  bucket.isToday
                                    ? 'bg-brand-500'
                                    : bucket.count > 0
                                    ? 'bg-accent-500/75'
                                    : 'bg-zinc-800'
                                }`}
                                style={{ height: `${pct}%` }}
                              />
                            </div>
                            <span
                              className={`text-[9px] leading-none ${
                                bucket.isToday ? 'text-brand-300 font-bold' : 'text-oled-muted'
                              }`}
                            >
                              {bucket.label}
                            </span>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  </div>
                </div>
              )}

              {/* Cards List */}
              <div className="flex-1 overflow-y-auto overflow-x-hidden p-4 sm:p-6">
                <div className="max-w-6xl mx-auto w-full space-y-3">
                {currentDeckCards.slice(0, visibleCardCount).map((card, idx) => {
                  const state = getCardFsrsState(card);
                  const stateLabel = getFsrsStateLabel(state);
                  const dueMs = card.fsrs?.due ?? card.dueDate;
                  const isDue = state === State.New || state === State.Learning || state === State.Relearning || dueMs <= Date.now();
                  const stability = card.fsrs?.stability ?? 0;
                  const difficulty = card.fsrs?.difficulty ?? 0;

                  return (
                    <div
                      key={card.id}
                      className="p-4 rounded-2xl bg-oled-panel border border-oled-border flex flex-col md:flex-row md:items-center justify-between gap-4 transition hover:border-zinc-600"
                    >
                      <div className="flex-1 grid grid-cols-1 md:grid-cols-2 gap-3 text-xs">
                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-oled-muted uppercase">
                              Front #{idx + 1}
                            </span>
                            {(card.frontImageId || card.frontImageDataUrl) && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-brand-500/15 text-brand-300">
                                <ImageIcon className="w-2.5 h-2.5" />
                                <span>Diagram</span>
                              </span>
                            )}
                            {(card.frontAudioId || card.front.includes('[[audio:')) && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300">
                                <Volume2 className="w-2.5 h-2.5" />
                                <span>Audio</span>
                              </span>
                            )}
                          </div>
                          {(card.frontImageId || card.frontImageDataUrl) && (
                            <FlashcardSideImage
                              imageId={card.frontImageId}
                              legacyDataUrl={card.frontImageDataUrl}
                              alt={`Front diagram #${idx + 1}`}
                              compact
                              lazy
                            />
                          )}
                          {card.frontAudioId && (
                            <div className="pt-0.5">
                              <LazyCardAudioButton
                                mediaId={card.frontAudioId}
                                label="Front Audio"
                                compact
                              />
                            </div>
                          )}
                          {card.front && (
                            <RichCardContent
                              content={card.front}
                              side="front"
                              activeCloze={card.activeCloze}
                              compact
                            />
                          )}
                        </div>

                        <div className="space-y-1.5">
                          <div className="flex items-center gap-1.5">
                            <span className="text-[10px] font-bold text-oled-muted uppercase">
                              Back
                            </span>
                            {(card.backImageId || card.backImageDataUrl) && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-emerald-500/15 text-emerald-300">
                                <ImageIcon className="w-2.5 h-2.5" />
                                <span>Diagram</span>
                              </span>
                            )}
                            {(card.backAudioId || card.back.includes('[[audio:')) && (
                              <span className="inline-flex items-center gap-0.5 text-[9px] px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-300">
                                <Volume2 className="w-2.5 h-2.5" />
                                <span>Audio</span>
                              </span>
                            )}
                          </div>
                          {(card.backImageId || card.backImageDataUrl) && (
                            <FlashcardSideImage
                              imageId={card.backImageId}
                              legacyDataUrl={card.backImageDataUrl}
                              alt={`Back diagram #${idx + 1}`}
                              compact
                              lazy
                            />
                          )}
                          {card.backAudioId && (
                            <div className="pt-0.5">
                              <LazyCardAudioButton
                                mediaId={card.backAudioId}
                                label="Back Audio"
                                compact
                              />
                            </div>
                          )}
                          {card.back && (
                            <RichCardContent
                              content={card.back}
                              side="back"
                              activeCloze={card.activeCloze}
                              compact
                            />
                          )}
                        </div>
                      </div>

                      <div className="flex flex-wrap items-center gap-2 pt-2 md:pt-0 border-t md:border-t-0 border-oled-border justify-between md:justify-end">
                        {card.sourceRef && (onJumpToNoteSource || onNavigateToNote) && (
                          <button
                            type="button"
                            onClick={() => {
                              if (onJumpToNoteSource) {
                                onJumpToNoteSource(card.sourceRef!);
                              } else if (onNavigateToNote) {
                                onNavigateToNote(card.sourceRef!.noteId);
                              }
                            }}
                            className="px-2.5 py-0.5 rounded-full bg-brand-500/15 border border-brand-500/35 text-brand-300 hover:bg-brand-500/25 text-[10px] font-semibold flex items-center gap-1 transition"
                            title="Jump to Note source"
                          >
                            <FileText className="w-3 h-3 flex-shrink-0" />
                            <span className="max-w-[140px] truncate">
                              {formatFlashcardSourceBadge(card.sourceRef)}
                            </span>
                            <ExternalLink className="w-2.5 h-2.5 flex-shrink-0" />
                          </button>
                        )}
                        {card.feynmanSessionId && onNavigateToFeynmanSession && (
                          <button
                            type="button"
                            onClick={() => onNavigateToFeynmanSession(card.feynmanSessionId!)}
                            className="px-2 py-0.5 rounded-full bg-accent-500/15 border border-accent-500/30 text-accent-300 hover:bg-accent-500/25 text-[10px] font-semibold flex items-center gap-1 transition"
                            title="Jump back to linked Feynman node"
                          >
                            <Sparkles className="w-3 h-3" />
                            <span>Feynman</span>
                          </button>
                        )}

                        <div className="text-[11px] font-mono text-oled-muted">
                          <span className="text-zinc-300 font-semibold">{stateLabel}</span>
                          {stability > 0 && (
                            <>
                              {' '}
                              · S:<span className="text-white">{stability.toFixed(1)}d</span> · D:
                              <span className="text-zinc-300">{difficulty.toFixed(1)}</span>
                            </>
                          )}
                        </div>

                        {isDue && (
                          <span className="px-2 py-0.5 rounded-full bg-red-500/15 text-red-300 text-[10px] font-bold">
                            Due
                          </span>
                        )}

                        <button
                          type="button"
                          onClick={() => {
                            setEditingCard(card);
                            setIsCardEditorOpen(true);
                          }}
                          className="p-1.5 text-zinc-400 hover:text-brand-300 transition"
                          title="Edit card & diagrams"
                          aria-label="Edit flashcard"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => void handleDeleteCard(card.id)}
                          className="p-1.5 text-zinc-500 hover:text-red-400 transition"
                          title="Delete card"
                          aria-label="Delete flashcard"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  );
                })}

                {visibleCardCount < currentDeckCards.length && (
                  <div className="flex flex-col sm:flex-row items-center justify-between gap-3 pt-2 pb-4 px-4 rounded-2xl bg-oled-panel/70 border border-oled-border">
                    <span className="text-xs text-oled-muted">
                      Showing{' '}
                      <strong className="text-zinc-200">
                        {Math.min(visibleCardCount, currentDeckCards.length)}
                      </strong>{' '}
                      of <strong className="text-zinc-200">{currentDeckCards.length}</strong> cards
                    </span>
                    <button
                      type="button"
                      data-testid="load_more_cards_button"
                      onClick={() =>
                        setVisibleCardCount((prev) =>
                          Math.min(prev + CARDS_PER_PAGE, currentDeckCards.length)
                        )
                      }
                      className="min-h-[44px] px-5 py-2 rounded-xl bg-brand-500/15 hover:bg-brand-500/25 border border-brand-500/40 text-brand-200 text-xs font-semibold transition"
                    >
                      Load More ({Math.min(CARDS_PER_PAGE, currentDeckCards.length - visibleCardCount)})
                    </button>
                  </div>
                )}

                {currentDeckCards.length === 0 && (
                  <div className="text-center py-12 text-oled-muted space-y-2">
                    <p className="text-sm">This deck has no flashcards yet.</p>
                    <p className="text-xs text-zinc-500">
                      Click <strong className="text-brand-400">Add Card</strong> (supports Front/Back diagrams &amp; Ctrl+V paste) or import a <strong className="text-accent-400">.apkg</strong> deck package!
                    </p>
                  </div>
                )}
                </div>
              </div>
            </div>
          )}
        </main>
      ) : (
        <main className="flex-1 flex flex-col items-center justify-center text-center p-8 text-oled-muted gap-3">
          <Layers className="w-12 h-12 text-zinc-700" />
          <h3 className="text-base font-semibold text-zinc-300">No Deck Selected</h3>
          <p className="text-xs max-w-xs text-zinc-500">
            Create a new deck or import an offline <span className="font-mono">.apkg</span>, <span className="font-mono">.tsv</span>, or <span className="font-mono">.csv</span> deck to begin FSRS review.
          </p>
          {onRequestImportFile && (
            <button
              type="button"
              onClick={() => void handleTriggerDeckImport()}
              className="mt-1 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold flex items-center gap-1.5 transition"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>Import Deck (.apkg / CSV / TSV)</span>
            </button>
          )}
        </main>
      )}

      {/* Create / Edit Flashcard Modal with Front & Back Diagrams, Paste, & Quick-Sketch */}
      <FlashcardEditorModal
        isOpen={isCardEditorOpen}
        deckTitle={selectedDeck?.title || 'Deck'}
        editingCard={editingCard}
        onClose={() => {
          setIsCardEditorOpen(false);
          setEditingCard(null);
        }}
        onSave={handleSaveCardFromModal}
      />

      {/* Cards & FSRS Settings Modal */}
      <CardsSettingsModal
        isOpen={isSettingsOpen}
        onClose={() => setIsSettingsOpen(false)}
        onChanged={(next) => setFsrsSettings(next)}
      />

      {/* "Generate Cards from Note" Modal */}
      {isGenerateModalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
          <div className="w-full max-w-xl bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90dvh]">
            <div className="flex items-center justify-between px-6 py-4 border-b border-oled-border">
              <div className="flex items-center gap-2">
                <Sparkles className="w-5 h-5 text-accent-400" />
                <h3 className="font-bold text-sm text-white">Generate Cards from Vault Note</h3>
              </div>
              <button
                type="button"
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
                          <p className="text-oled-muted text-[11px] line-clamp-2 mt-0.5">
                            {c.back}
                          </p>
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              )}
            </div>

            <div className="px-6 py-3 border-t border-oled-border flex justify-end gap-2 bg-oled-card/50">
              <button
                type="button"
                onClick={() => setIsGenerateModalOpen(false)}
                className="px-3 py-1.5 rounded-xl text-xs text-oled-muted hover:text-white"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={() => void handleImportExtractedCards()}
                disabled={extractedCards.filter((c) => c.selected).length === 0}
                className="px-4 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white text-xs font-semibold transition"
              >
                Import {extractedCards.filter((c) => c.selected).length} Cards
              </button>
            </div>
          </div>
        </div>
      )}

      {/* NotebookLM / Anki CSV Flashcard Import Modal */}
      <CsvFlashcardImportModal
        isOpen={Boolean(csvImportDraft)}
        fileName={csvImportDraft?.fileName || ''}
        pairs={csvImportDraft?.pairs || []}
        skippedHeader={Boolean(csvImportDraft?.skippedHeader)}
        decks={decks}
        notes={vaultNotes}
        defaultDeckId={selectedDeck?.id}
        isSubmitting={isImportingCsv}
        onCancel={() => setCsvImportDraft(null)}
        onConfirm={(selection) => void handleConfirmCsvImport(selection)}
      />
    </div>
  );
};
