import React, { useState, useEffect, useRef, useCallback } from 'react';
import type {
  FlashcardImportSummary,
  FlashcardSourceRef,
  ImportDestinationChoice,
  MascotCelebrationReason,
  MindMapAttachment,
  PendingLassoCard,
  QuickCardDraft,
  WorkspaceTab,
} from './types';
import {
  exportEmergencyAndResetDatabase,
  runStartupMigration,
} from './db/migration';
import { NavigationRail, MobileBottomNav } from './components/NavigationRail';
import { PomodoroTimer } from './components/PomodoroTimer';
import { GlobalSearchPalette } from './components/GlobalSearchPalette';
import {
  captureActiveTextareaSelection,
  CommandPaletteModal,
  type OpenCommandPaletteDetail,
  type SavedEditorSelection,
} from './components/CommandPaletteModal';
import { CommandGuideModal } from './components/CommandGuideModal';
import { StudyMascot, type MascotReaction } from './components/StudyMascot';
import { WorkspaceRecorderControl } from './components/WorkspaceRecorderControl';
import {
  FlashcardImportSummaryModal,
  ImportDestinationModal,
} from './components/ImportDestinationModal';
import { QuickFlashcardModal } from './components/QuickFlashcardModal';
import {
  GuidedTourOverlay,
  TOUR_STORAGE_KEY,
} from './components/GuidedTourOverlay';
import { openOrCreateWelcomeGuide } from './services/welcomeSeed';
import { db } from './db';
import type { Note } from './types';
import { FilesWorkspace } from './workspaces/FilesWorkspace';
import { MindWorkspace } from './workspaces/MindWorkspace';
import { BooksWorkspace } from './workspaces/BooksWorkspace';
import { CardsWorkspace } from './workspaces/CardsWorkspace';
import { ExamsWorkspace } from './workspaces/ExamsWorkspace';
import { TasksWorkspace } from './workspaces/TasksWorkspace';
import { FeynmanWorkspace } from './workspaces/FeynmanWorkspace';
import { SettingsWorkspace } from './workspaces/SettingsWorkspace';
import {
  Tablet,
  Search,
  PanelLeftClose,
  PanelLeftOpen,
  CheckCircle2,
  AlertCircle,
  AlertTriangle,
  RotateCcw,
  Trash2,
  Upload,
  X,
  Loader2,
  Maximize2,
  Minimize2,
  HelpCircle,
  ArrowLeft,
  Brain,
} from 'lucide-react';
import {
  isAppFullscreen,
  isFullscreenSupported,
  subscribeFullscreenChange,
  toggleAppFullscreen,
} from './utils/fullscreen';
import {
  detectAndNormalizeStudyFile,
  importUniversalFile,
  UNIVERSAL_IMPORT_ACCEPT,
} from './utils/universalImporter';
import {
  cleanupIncomingNativeFile,
  consumePendingNativeImports,
  fetchIncomingNativeFile,
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
  type IncomingNativeFileMeta,
} from './utils/nativeBridge';
import { importAnkiApkgFile } from './utils/apkgImporter';
import { importCsvTextIntoFlashcards } from './utils/flashcardFileImporter';
import { registerFsrsNotificationTapListener } from './utils/fsrsNotifications';
import { registerCapacitorIncomingCsvListener } from './utils/incomingCsvHandler';
import {
  maybeRunScheduledAutoBackup,
  VAULT_RESTORED_EVENT,
} from './utils/vaultBackup';
import { restoreSavedOrientationOnStartup } from './utils/screenOrientation';
import { importExamFromFeyQuizText } from './utils/examImportExport';

export const App: React.FC = () => {
  // Hash-based routing for 100% reliable local, Vercel, and Capacitor file:// WebView operation
  const [currentTab, setCurrentTab] = useState<WorkspaceTab>(() => {
    const hash = window.location.hash.replace('#/', '').replace('#', '');
    if (['files', 'mind', 'books', 'cards', 'exams', 'tasks', 'feynman', 'settings'].includes(hash)) {
      return hash as WorkspaceTab;
    }
    return 'files';
  });

  // Cross-workspace navigation payload states
  const [targetNoteId, setTargetNoteId] = useState<string | undefined>(undefined);
  const [targetBookId, setTargetBookId] = useState<string | undefined>(undefined);
  const [targetBookPage, setTargetBookPage] = useState<number | undefined>(undefined);
  const [targetDeckId, setTargetDeckId] = useState<string | undefined>(undefined);
  const [targetCardId, setTargetCardId] = useState<string | undefined>(undefined);
  const [targetExamId, setTargetExamId] = useState<string | undefined>(undefined);
  const [targetMindNodeId, setTargetMindNodeId] = useState<string | undefined>(undefined);
  const [mindMapReturnContext, setMindMapReturnContext] = useState<{
    nodeId: string;
    nodeLabel: string;
    resourceTitle: string;
  } | null>(null);
  const [autoStartStudyToken, setAutoStartStudyToken] = useState<number>(0);
  const [targetFeynmanSessionId, setTargetFeynmanSessionId] = useState<string | undefined>(undefined);

  // Bidirectional Notes <-> Flashcards quick-create, two-sided lasso capture & source jump-back state
  const [quickCardDraft, setQuickCardDraft] = useState<QuickCardDraft | null>(null);
  const [pendingLassoCard, setPendingLassoCard] = useState<PendingLassoCard | null>(null);
  const [pendingJumpSourceRef, setPendingJumpSourceRef] = useState<FlashcardSourceRef | null>(null);

  const handleOpenQuickCardDraft = useCallback((draft: QuickCardDraft) => {
    setPendingLassoCard(null);
    setQuickCardDraft(draft);
  }, []);

  const handleRequestCanvasLasso = useCallback((snapshot: PendingLassoCard) => {
    setPendingLassoCard(snapshot);
    setCurrentTab('files');
    window.location.hash = '#/files';
    if (snapshot.sourceRef.noteId) {
      setTargetNoteId(snapshot.sourceRef.noteId);
    }
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('studyfey:tour-set-mode', { detail: { mode: 'stylus' } })
      );
    }, 40);
  }, []);

  const handleCompleteLassoCapture = useCallback(
    (side: 'front' | 'back', imageDataUrl: string) => {
      setPendingLassoCard((prev) => {
        if (!prev) return null;
        if (side === 'front') {
          return {
            ...prev,
            frontImageDataUrl: imageDataUrl,
            frontImageId: undefined,
            capturingSide: null,
          };
        }
        return {
          ...prev,
          backImageDataUrl: imageDataUrl,
          backImageId: undefined,
          capturingSide: null,
        };
      });
    },
    []
  );

  const handleCancelLassoCapture = useCallback(() => {
    setPendingLassoCard((prev) => (prev ? { ...prev, capturingSide: null } : null));
  }, []);

  const handleCloseQuickCardModal = useCallback(() => {
    setQuickCardDraft(null);
    setPendingLassoCard(null);
  }, []);

  // Active notebook ID & attachment refresh tick for workspace screen recorder
  const [activeNoteId, setActiveNoteId] = useState<string | undefined>(undefined);
  const [attachmentRefreshTick, setAttachmentRefreshTick] = useState(0);
  const workspaceContainerRef = useRef<HTMLElement | null>(null);

  // Global in-memory search palette (Ctrl+K), Command Palette (Ctrl+P / Slash), Commands Guide, and Guided Tour
  const [isSearchOpen, setIsSearchOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [savedPaletteSelection, setSavedPaletteSelection] = useState<SavedEditorSelection | null>(null);
  const [paletteInitialQuery, setPaletteInitialQuery] = useState('');
  const [isCommandGuideOpen, setIsCommandGuideOpen] = useState(false);
  const [isTourOpen, setIsTourOpen] = useState(false);
  const [activeNoteObj, setActiveNoteObj] = useState<Note | null>(null);

  // Celebratory mascot reaction state
  const [mascotReaction, setMascotReaction] = useState<MascotReaction | null>(null);
  const mascotTimerRef = useRef<number | null>(null);

  // Dark / Light Theme
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('studyfey_theme');
    return saved !== 'light';
  });

  // Collapsible File Vault Panel (auto-collapses on phones & tablet portrait for max canvas space)
  const [isFileVaultCollapsed, setIsFileVaultCollapsed] = useState<boolean>(() => {
    const saved = localStorage.getItem('studyfey_files_sidebar_collapsed');
    if (saved !== null) return saved === 'true';
    if (typeof window === 'undefined') return false;
    const isPhone = window.innerWidth < 640;
    const isTabletPortrait = window.innerWidth < 1024 && window.innerHeight > window.innerWidth;
    return isPhone || isTabletPortrait;
  });

  useEffect(() => {
    localStorage.setItem('studyfey_files_sidebar_collapsed', String(isFileVaultCollapsed));
  }, [isFileVaultCollapsed]);

  // Auto-adapt File Vault sidebar when rotating tablet between portrait & landscape
  useEffect(() => {
    const onResize = () => {
      const w = window.innerWidth;
      const h = window.innerHeight;
      if (w < 640 || (w < 1024 && h > w)) {
        setIsFileVaultCollapsed(true);
      }
    };
    window.addEventListener('orientationchange', onResize);
    return () => window.removeEventListener('orientationchange', onResize);
  }, []);

  useEffect(() => {
    restoreSavedOrientationOnStartup();
  }, []);

  const handleToggleFileVault = useCallback(() => {
    if (currentTab !== 'files') {
      setCurrentTab('files');
      setIsFileVaultCollapsed(false);
    } else {
      setIsFileVaultCollapsed((prev) => !prev);
    }
  }, [currentTab]);

  // Offline status
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  // Immersive Fullscreen state synced with browser fullscreenchange / webkitfullscreenchange & native bridge
  const [isFullscreen, setIsFullscreen] = useState<boolean>(() => isAppFullscreen());
  const fullscreenSupported = isFullscreenSupported();

  useEffect(() => {
    return subscribeFullscreenChange((active) => {
      setIsFullscreen(active);
    });
  }, []);

  const handleToggleFullscreen = useCallback(async () => {
    const active = await toggleAppFullscreen();
    setIsFullscreen(active);
  }, []);

  // Resilient Startup Boot & Auto-Migration State
  const [bootState, setBootState] = useState<'booting' | 'ready' | 'error'>('booting');
  const [bootError, setBootError] = useState<string | null>(null);
  const [isRecoveringDb, setIsRecoveringDb] = useState(false);

  // Persistent storage protection status
  const [isStorageProtected, setIsStorageProtected] = useState<boolean | null>(null);

  // Incoming file import & flashcard feedback banner
  const [incomingToast, setIncomingToast] = useState<{
    text: string;
    type: 'success' | 'error';
    actionLabel?: string;
    onAction?: () => void;
  } | null>(null);
  const incomingToastTimerRef = useRef<number | null>(null);
  const processedIncomingIdsRef = useRef<Set<string>>(new Set());

  // Unified Import Destination Modal state
  const [pendingImport, setPendingImport] = useState<{
    file: File;
    folderId?: string | null;
    defaultDestination: 'notes' | 'books' | 'flashcards';
  } | null>(null);
  const [isImportingFile, setIsImportingFile] = useState(false);
  const [isAutoImportingFlashcards, setIsAutoImportingFlashcards] = useState<string | null>(null);
  const [flashcardImportSummary, setFlashcardImportSummary] =
    useState<FlashcardImportSummary | null>(null);
  const globalImportInputRef = useRef<HTMLInputElement | null>(null);

  const showIncomingToast = useCallback(
    (
      text: string,
      type: 'success' | 'error',
      action?: { label: string; onClick: () => void }
    ) => {
      if (incomingToastTimerRef.current) {
        window.clearTimeout(incomingToastTimerRef.current);
      }
      setIncomingToast({
        text,
        type,
        actionLabel: action?.label,
        onAction: action?.onClick,
      });
      incomingToastTimerRef.current = window.setTimeout(() => {
        setIncomingToast(null);
      }, 5000);
    },
    []
  );

  const handleRequestImportFile = useCallback(
    async (
      rawFile: File,
      context?: { folderId?: string | null; defaultDestination?: 'notes' | 'books' | 'flashcards' }
    ) => {
      const detected = await detectAndNormalizeStudyFile(rawFile);
      const file = detected.file;
      const category = detected.category;

      if (category === 'unsupported') {
        showIncomingToast(
          `Unsupported file "${file.name}". Supported: .fey, .feyquiz, .apkg, .md, .txt, .csv, .pdf, .epub, .docx, .pptx, .xlsx, images, and audio.`,
          'error'
        );
        return;
      }

      // Direct one-step import for StudyFey `.feyquiz` offline exam archives
      if (category === 'feyquiz') {
        setIsAutoImportingFlashcards(file.name);
        try {
          const text = await file.text();
          const { exam: importedExam } = await importExamFromFeyQuizText(text, file.name);
          setAttachmentRefreshTick((t) => t + 1);
          setCurrentTab('exams');
          window.location.hash = '#/exams';
          showIncomingToast(
            `Imported exam "${importedExam.title}" (${importedExam.questions.length} questions).`,
            'success'
          );
        } catch (err) {
          showIncomingToast(`Exam import failed: ${(err as Error).message}`, 'error');
        } finally {
          setIsAutoImportingFlashcards(null);
        }
        return;
      }

      // Direct one-step imports: .fey, .docx, images, audio
      if (
        category === 'fey' ||
        category === 'docx' ||
        category === 'image' ||
        category === 'audio'
      ) {
        setIsAutoImportingFlashcards(file.name);
        try {
          const result = await importUniversalFile(
            file,
            { destination: 'notes', alsoKeepInBooks: false },
            { folderId: context?.folderId ?? null, allowBackup: true }
          );
          setAttachmentRefreshTick((t) => t + 1);
          if (result.note) {
            setTargetNoteId(result.note.id);
            setActiveNoteId(result.note.id);
            setCurrentTab('files');
            window.location.hash = '#/files';
            if (category === 'image') {
              window.setTimeout(() => {
                window.dispatchEvent(
                  new CustomEvent('studyfey:tour-set-mode', { detail: { mode: 'split' } })
                );
              }, 80);
            }
          }
          showIncomingToast(result.message, 'success');
        } catch (err) {
          showIncomingToast(`Import failed: ${(err as Error).message}`, 'error');
        } finally {
          setIsAutoImportingFlashcards(null);
        }
        return;
      }

      // Flashcard-only formats (.apkg, .colpkg, .tsv): auto-unpack straight into Flashcards
      if (category === 'flashcards') {
        setIsAutoImportingFlashcards(file.name);
        try {
          const result = await importUniversalFile(
            file,
            { destination: 'flashcards', alsoKeepInBooks: false },
            { folderId: context?.folderId ?? null, allowBackup: true }
          );
          setAttachmentRefreshTick((t) => t + 1);
          if (result.flashcards) {
            const summary = result.flashcards;
            setFlashcardImportSummary(summary);
            showIncomingToast(result.message, 'success', {
              label: 'Study Deck Now',
              onClick: () => {
                setTargetDeckId(summary.deckId);
                setAutoStartStudyToken(Date.now());
                setCurrentTab('cards');
                window.location.hash = '#/cards';
                setFlashcardImportSummary(null);
              },
            });
          } else {
            showIncomingToast(result.message, 'success');
          }
        } catch (err) {
          showIncomingToast(`Flashcard import failed: ${(err as Error).message}`, 'error');
        } finally {
          setIsAutoImportingFlashcards(null);
        }
        return;
      }

      // PDF & EPUB default to the distraction-free Book Reader unless explicitly requested otherwise
      const smartDefault: 'notes' | 'books' | 'flashcards' =
        category === 'book'
          ? context?.defaultDestination ?? 'books'
          : context?.defaultDestination ?? 'notes';

      setPendingImport({
        file,
        folderId: context?.folderId ?? null,
        defaultDestination: smartDefault,
      });
    },
    [showIncomingToast]
  );

  const handleConfirmImportDestination = async (choice: ImportDestinationChoice) => {
    if (!pendingImport || isImportingFile) return;
    setIsImportingFile(true);
    try {
      const result = await importUniversalFile(pendingImport.file, choice, {
        folderId: pendingImport.folderId ?? null,
        allowBackup: true,
      });
      setAttachmentRefreshTick((t) => t + 1);

      if (choice.destination === 'flashcards' && result.flashcards) {
        const summary = result.flashcards;
        setPendingImport(null);
        setFlashcardImportSummary(summary);
        showIncomingToast(result.message, 'success', {
          label: 'Study Deck Now',
          onClick: () => {
            setTargetDeckId(summary.deckId);
            setAutoStartStudyToken(Date.now());
            setCurrentTab('cards');
            window.location.hash = '#/cards';
            setFlashcardImportSummary(null);
          },
        });
        return;
      }

      if (choice.destination === 'books' && result.book) {
        setTargetBookId(result.book.id);
        setCurrentTab('books');
        window.location.hash = '#/books';
      } else if (result.note) {
        setTargetNoteId(result.note.id);
        setActiveNoteId(result.note.id);
        setCurrentTab('files');
        window.location.hash = '#/files';
      } else if (result.book) {
        setTargetBookId(result.book.id);
        setCurrentTab('books');
        window.location.hash = '#/books';
      }

      showIncomingToast(result.message, 'success');
      setPendingImport(null);
    } catch (err) {
      showIncomingToast(`Import failed: ${(err as Error).message}`, 'error');
    } finally {
      setIsImportingFile(false);
    }
  };

  const triggerGlobalImport = async () => {
    const defaultDest: 'notes' | 'books' | 'flashcards' | undefined =
      currentTab === 'cards' ? 'flashcards' : currentTab === 'books' ? 'books' : undefined;
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker(UNIVERSAL_IMPORT_ACCEPT);
        if (picked) {
          await handleRequestImportFile(picked, { defaultDestination: defaultDest });
        }
      } catch (err) {
        showIncomingToast(`Import failed: ${(err as Error).message}`, 'error');
      }
      return;
    }
    globalImportInputRef.current?.click();
  };

  const handleGlobalImportFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    const defaultDest: 'notes' | 'books' | 'flashcards' | undefined =
      currentTab === 'cards' ? 'flashcards' : currentTab === 'books' ? 'books' : undefined;
    void handleRequestImportFile(file, { defaultDestination: defaultDest });
  };

  const triggerMascotCelebration = useCallback(
    (reason: MascotCelebrationReason, title: string, message: string) => {
      if (mascotTimerRef.current) {
        window.clearTimeout(mascotTimerRef.current);
      }
      setMascotReaction({
        id: Date.now(),
        reason,
        title,
        message,
      });
      mascotTimerRef.current = window.setTimeout(() => {
        setMascotReaction(null);
      }, 4500);
    },
    []
  );

  const runBootSequence = useCallback(async () => {
    setBootState('booting');
    setBootError(null);
    let timedOut = false;
    const timeoutId = window.setTimeout(() => {
      timedOut = true;
      setBootError('Database initialization took too long. Your local store may be locked or corrupted.');
      setBootState('error');
    }, 8000);

    try {
      await runStartupMigration();
      if (!timedOut) {
        window.clearTimeout(timeoutId);
        setBootState('ready');
      }
    } catch (err) {
      window.clearTimeout(timeoutId);
      if (!timedOut) {
        const msg = err instanceof Error ? err.message : String(err);
        console.error('Startup migration failed:', err);
        setBootError(msg || 'Unexpected database error during startup.');
        setBootState('error');
      }
    }
  }, []);

  useEffect(() => {
    if (bootState !== 'ready') return;
    try {
      if (localStorage.getItem(TOUR_STORAGE_KEY) !== 'true') {
        const timer = window.setTimeout(() => {
          setIsTourOpen(true);
        }, 350);
        return () => window.clearTimeout(timer);
      }
    } catch {
      // ignore localStorage access restrictions
    }
  }, [bootState]);

  const handleEnsureNoteForTour = useCallback(async () => {
    try {
      const count = await db.notes.count();
      if (count === 0) {
        const welcomeId = await openOrCreateWelcomeGuide();
        setTargetNoteId(welcomeId);
        setActiveNoteId(welcomeId);
        setAttachmentRefreshTick((t) => t + 1);
      } else if (!activeNoteId) {
        const first = await db.notes.orderBy('updatedAt').reverse().first();
        if (first) {
          setTargetNoteId(first.id);
          setActiveNoteId(first.id);
        }
      }
    } catch (err) {
      console.error('Could not prepare note for guided tour:', err);
    }
  }, [activeNoteId]);

  useEffect(() => {
    // 1. Run non-destructive startup schema migration & cache cleanup
    void runBootSequence();

    // 1b. Request persistent storage automatically on startup
    const requestPersistence = async () => {
      try {
        if (navigator.storage && navigator.storage.persist) {
          const alreadyPersisted = navigator.storage.persisted
            ? await navigator.storage.persisted()
            : false;
          if (alreadyPersisted) {
            setIsStorageProtected(true);
          } else {
            const granted = await navigator.storage.persist();
            setIsStorageProtected(granted);
          }
        } else {
          setIsStorageProtected(false);
        }
      } catch (err) {
        console.warn('Storage persistence request failed:', err);
        setIsStorageProtected(false);
      }
    };
    requestPersistence();

    // 2. Hash routing sync
    const handleHashChange = () => {
      const hash = window.location.hash.replace('#/', '').replace('#', '');
      if (['files', 'mind', 'books', 'cards', 'exams', 'tasks', 'feynman', 'settings'].includes(hash)) {
        setCurrentTab(hash as WorkspaceTab);
      }
    };
    window.addEventListener('hashchange', handleHashChange);

    // 3. Global capture-phase shortcuts: Ctrl+K (Vault Search), Ctrl+/ & Ctrl+P (Command Palette)
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      const hasPrimaryMod = e.ctrlKey || e.metaKey;
      if (!hasPrimaryMod || e.altKey) return;

      if (e.key.toLowerCase() === 'k') {
        e.preventDefault();
        e.stopPropagation();
        setIsCommandPaletteOpen(false);
        setIsSearchOpen((prev) => !prev);
      } else if (e.key === '/' || e.code === 'Slash' || e.key.toLowerCase() === 'p') {
        e.preventDefault();
        e.stopPropagation();
        setIsSearchOpen(false);
        setIsCommandPaletteOpen((prev) => {
          if (!prev) {
            setSavedPaletteSelection(captureActiveTextareaSelection());
            setPaletteInitialQuery('');
          }
          return !prev;
        });
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown, { capture: true });

    const handleOpenPaletteEvent = (ev: Event) => {
      const detail = (ev as CustomEvent<OpenCommandPaletteDetail>).detail;
      setIsSearchOpen(false);
      setSavedPaletteSelection(detail?.savedSelection ?? captureActiveTextareaSelection());
      setPaletteInitialQuery(detail?.initialQuery ?? '');
      setIsCommandPaletteOpen(true);
    };
    window.addEventListener('studyfey-open-command-palette', handleOpenPaletteEvent);

    // 4. Online/offline listener
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('keydown', handleGlobalKeyDown, { capture: true });
      window.removeEventListener('studyfey-open-command-palette', handleOpenPaletteEvent);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (mascotTimerRef.current) window.clearTimeout(mascotTimerRef.current);
      if (incomingToastTimerRef.current) window.clearTimeout(incomingToastTimerRef.current);
    };
  }, [runBootSequence]);

  // Keep activeNoteObj synced for Ctrl+P heading outline navigation
  useEffect(() => {
    if (!activeNoteId || bootState !== 'ready') {
      setActiveNoteObj(null);
      return;
    }
    let cancelled = false;
    db.notes
      .get(activeNoteId)
      .then((n) => {
        if (!cancelled) setActiveNoteObj(n ?? null);
      })
      .catch(() => {});
    return () => {
      cancelled = true;
    };
  }, [activeNoteId, bootState, isCommandPaletteOpen]);

  // Automatic Rolling Local Backups (On App Close / Every 24 Hours) + Vault Restore Refresh
  useEffect(() => {
    if (bootState !== 'ready') return;

    // 1. Check on startup if >= 24h elapsed since last rolling backup
    void maybeRunScheduledAutoBackup('startup');

    // 2. Periodic hourly check for 24-hour rolling backup window
    const intervalId = window.setInterval(() => {
      void maybeRunScheduledAutoBackup('interval');
    }, 60 * 60 * 1000);

    // 3. Trigger rolling backup cleanly when app moves to background or closes
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        void maybeRunScheduledAutoBackup('visibility');
      }
    };
    const handlePageHide = () => {
      void maybeRunScheduledAutoBackup('visibility');
    };
    const handleVaultRestored = () => {
      setAttachmentRefreshTick((t) => t + 1);
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener(VAULT_RESTORED_EVENT, handleVaultRestored);

    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', handlePageHide);
      window.removeEventListener(VAULT_RESTORED_EVENT, handleVaultRestored);
    };
  }, [bootState]);

  const handleIncomingCsvDeckReady = useCallback(
    (summary: FlashcardImportSummary) => {
      setAttachmentRefreshTick((t) => t + 1);
      setTargetDeckId(summary.deckId);
      setCurrentTab('cards');
      window.location.hash = '#/cards';
      setFlashcardImportSummary(summary);
      showIncomingToast(
        `Imported ${summary.cardCount} ${summary.cardCount === 1 ? 'card' : 'cards'} into ${summary.deckTitle}`,
        'success',
        {
          label: 'Study Deck Now',
          onClick: () => {
            setTargetDeckId(summary.deckId);
            setAutoStartStudyToken(Date.now());
            setCurrentTab('cards');
            window.location.hash = '#/cards';
            setFlashcardImportSummary(null);
          },
        }
      );
    },
    [showIncomingToast]
  );

  // Process incoming files opened via Android "Open with StudyFey" or "Share to StudyFey"
  useEffect(() => {
    if (bootState !== 'ready') return;

    const processIncomingMeta = async (meta: IncomingNativeFileMeta) => {
      if (!meta || !meta.id || processedIncomingIdsRef.current.has(meta.id)) return;
      processedIncomingIdsRef.current.add(meta.id);
      try {
        const rawFile = await fetchIncomingNativeFile(meta);
        const detected = await detectAndNormalizeStudyFile(rawFile, {
          displayName: meta.displayName || meta.name,
          mimeType: meta.mimeType,
          uri: meta.uri,
        });
        const file = detected.file;

        if (detected.detectedExt === 'apkg' || detected.detectedExt === 'colpkg') {
          setIsAutoImportingFlashcards(file.name);
          try {
            const summary = await importAnkiApkgFile(file);
            handleIncomingCsvDeckReady(summary);
          } finally {
            setIsAutoImportingFlashcards(null);
          }
          return;
        }
        if (detected.detectedExt === 'csv') {
          setIsAutoImportingFlashcards(file.name);
          try {
            const csvText = await file.text();
            const summary = await importCsvTextIntoFlashcards(csvText, file.name);
            handleIncomingCsvDeckReady(summary);
          } finally {
            setIsAutoImportingFlashcards(null);
          }
          return;
        }
        await handleRequestImportFile(file);
      } catch (err) {
        showIncomingToast(
          `Could not import "${meta.displayName || meta.name}": ${(err as Error).message}`,
          'error'
        );
      } finally {
        cleanupIncomingNativeFile(meta.id);
      }
    };

    const handleIncomingEvent = (event: Event) => {
      const detail = (event as CustomEvent<IncomingNativeFileMeta>).detail;
      if (detail) {
        void processIncomingMeta(detail);
      }
    };

    window.addEventListener('studyfey-open-file', handleIncomingEvent);
    window.addEventListener('studyfey-incoming-file', handleIncomingEvent);

    const unsubscribeNotifTap = registerFsrsNotificationTapListener(({ deckId, cardId }) => {
      if (!deckId) return;
      setTargetDeckId(deckId);
      setTargetCardId(cardId || undefined);
      setAutoStartStudyToken(Date.now());
      setCurrentTab('cards');
      window.location.hash = '#/cards';
    });

    if (isAndroidNativeBridgeAvailable()) {
      const pending = consumePendingNativeImports();
      if (pending.length > 0) {
        void (async () => {
          for (const item of pending) {
            await processIncomingMeta(item);
          }
        })();
      } else {
        try {
          window.StudyFeyAndroid?.notifyWebReady();
        } catch {
          // ignore
        }
      }
    }

    const unsubscribeCapacitorCsv = registerCapacitorIncomingCsvListener({
      onImported: handleIncomingCsvDeckReady,
      onIncomingFile: async (file) => {
        await handleRequestImportFile(file);
      },
      onError: (message) => showIncomingToast(message, 'error'),
    });

    return () => {
      window.removeEventListener('studyfey-open-file', handleIncomingEvent);
      window.removeEventListener('studyfey-incoming-file', handleIncomingEvent);
      unsubscribeNotifTap();
      unsubscribeCapacitorCsv();
    };
  }, [bootState, handleIncomingCsvDeckReady, handleRequestImportFile, showIncomingToast]);

  // Sync theme to document element
  useEffect(() => {
    if (isDark) {
      document.documentElement.classList.add('dark');
      localStorage.setItem('studyfey_theme', 'dark');
    } else {
      document.documentElement.classList.remove('dark');
      localStorage.setItem('studyfey_theme', 'light');
    }
  }, [isDark]);

  const handleSelectTab = (tab: WorkspaceTab) => {
    setCurrentTab(tab);
    window.location.hash = `#/${tab}`;
  };

  // Cross-workspace jumps
  const handleNavigateToNote = (noteId: string, pageNumber?: number) => {
    setTargetNoteId(noteId);
    setActiveNoteId(noteId);
    if (pageNumber && pageNumber >= 1) {
      setPendingJumpSourceRef({
        noteId,
        noteTitle: '',
        pageNumber,
      });
    }
    handleSelectTab('files');
  };

  const handleJumpToNoteSource = (sourceRef: FlashcardSourceRef) => {
    setTargetNoteId(sourceRef.noteId);
    setActiveNoteId(sourceRef.noteId);
    setPendingJumpSourceRef({ ...sourceRef });
    handleSelectTab('files');
  };

  const handleNavigateToFeynman = (noteId: string) => {
    setTargetFeynmanSessionId(undefined);
    setTargetNoteId(noteId);
    handleSelectTab('feynman');
  };

  const handleNavigateToFeynmanSession = (sessionId: string) => {
    setTargetNoteId(undefined);
    setTargetFeynmanSessionId(sessionId);
    handleSelectTab('feynman');
  };

  const handleNavigateToCards = (deckId?: string) => {
    setTargetDeckId(deckId);
    handleSelectTab('cards');
  };

  const handleNavigateToBook = (bookId: string, pageNumber?: number) => {
    setTargetBookId(bookId);
    setTargetBookPage(pageNumber);
    handleSelectTab('books');
  };

  const handleNavigateToExam = (examId: string) => {
    setTargetExamId(examId);
    handleSelectTab('exams');
  };

  const handleOpenMindAttachment = (
    attachment: MindMapAttachment,
    sourceNode: { id: string; label: string }
  ) => {
    setMindMapReturnContext({
      nodeId: sourceNode.id,
      nodeLabel: sourceNode.label,
      resourceTitle: attachment.title,
    });
    if (attachment.type === 'note') {
      handleNavigateToNote(attachment.targetId);
    } else if (attachment.type === 'deck') {
      handleNavigateToCards(attachment.targetId);
    } else if (attachment.type === 'book') {
      handleNavigateToBook(attachment.targetId, attachment.pageNumber);
    } else if (attachment.type === 'exam') {
      handleNavigateToExam(attachment.targetId);
    }
  };

  const handleReturnToMindMap = () => {
    if (mindMapReturnContext) {
      setTargetMindNodeId(mindMapReturnContext.nodeId);
    }
    setMindMapReturnContext(null);
    handleSelectTab('mind');
  };

  const handleOpenNoteInStylusCanvas = (noteId: string) => {
    setAttachmentRefreshTick((t) => t + 1);
    setTargetNoteId(noteId);
    setActiveNoteId(noteId);
    handleSelectTab('files');
    window.setTimeout(() => {
      window.dispatchEvent(
        new CustomEvent('studyfey:tour-set-mode', { detail: { mode: 'stylus' } })
      );
    }, 100);
  };

  if (bootState === 'booting') {
    return (
      <div className="h-[100dvh] w-screen bg-oled-bg text-oled-text flex flex-col items-center justify-center p-6 select-none">
        <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-brand-500 via-accent-500 to-cyan-400 p-[1.5px] shadow-lg shadow-brand-500/20 mb-4">
          <div className="w-full h-full bg-oled-bg rounded-[14px] flex items-center justify-center">
            <span className="font-extrabold text-base tracking-tight bg-gradient-to-r from-brand-300 to-accent-300 bg-clip-text text-transparent">
              SF
            </span>
          </div>
        </div>
        <p className="text-sm font-semibold text-white">Preparing your StudyFey vault...</p>
        <p className="text-xs text-oled-muted mt-1">Checking schema &amp; syncing local storage</p>
      </div>
    );
  }

  if (bootState === 'error') {
    return (
      <div className="h-[100dvh] w-screen bg-oled-bg text-oled-text flex items-center justify-center p-6">
        <div className="max-w-md w-full bg-oled-panel border border-oled-border rounded-2xl p-6 shadow-2xl space-y-4">
          <div className="flex items-center gap-3">
            <div className="w-11 h-11 rounded-xl bg-amber-500/15 border border-amber-500/30 flex items-center justify-center text-amber-400 flex-shrink-0">
              <AlertTriangle className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-base font-bold text-white">Startup Recovery Mode</h1>
              <p className="text-xs text-oled-muted">
                StudyFey paused before opening to protect your local notes.
              </p>
            </div>
          </div>

          {bootError && (
            <div className="p-3 rounded-xl bg-oled-card border border-oled-border text-xs font-mono text-red-300 break-words">
              {bootError}
            </div>
          )}

          <div className="flex flex-col gap-2 pt-1">
            <button
              type="button"
              onClick={() => void runBootSequence()}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs transition"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Retry Database Startup</span>
            </button>

            <button
              type="button"
              onClick={() => setBootState('ready')}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-zinc-200 font-semibold text-xs transition"
            >
              <span>Continue to App Anyway (Safe Mode)</span>
            </button>

            <button
              type="button"
              disabled={isRecoveringDb}
              onClick={async () => {
                if (
                  window.confirm(
                    'Attempt to export any readable data, clear stale caches, and reset the corrupted local database?'
                  )
                ) {
                  setIsRecoveringDb(true);
                  await exportEmergencyAndResetDatabase();
                }
              }}
              className="w-full flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-red-500/15 hover:bg-red-500/25 border border-red-500/30 text-red-300 font-semibold text-xs transition disabled:opacity-50"
            >
              <Trash2 className="w-4 h-4" />
              <span>{isRecoveringDb ? 'Recovering...' : 'Backup & Reset Corrupted Store'}</span>
            </button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="safe-area-shell flex flex-col sm:flex-row h-[100dvh] w-full overflow-hidden bg-oled-bg text-oled-text font-sans antialiased">
      {/* Permanently Pinned Far-Left Activity Rail on Tablet/Desktop (hidden below sm) */}
      <NavigationRail
        currentTab={currentTab}
        onSelectTab={handleSelectTab}
        onOpenSettings={() => handleSelectTab('settings')}
        isOffline={isOffline}
        isCollapsed={isFileVaultCollapsed}
        onToggleCollapse={handleToggleFileVault}
      />

      {/* Main Workspace Frame */}
      <div className="flex-1 min-w-0 min-h-0 flex flex-col overflow-hidden relative">
        {/* Persistent Global Top Dock with Search Bar, Workspace Recorder, Focus Timer & Mascot */}
        <header className="h-12 border-b border-oled-border bg-oled-panel flex items-center justify-between gap-1.5 sm:gap-2 px-2 sm:px-4 z-30 flex-shrink-0 select-none overflow-x-hidden">
          {/* File Vault Collapse Toggle + Breadcrumb / Title */}
          <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 flex-1 sm:flex-initial">
            <button
              type="button"
              onClick={handleToggleFileVault}
              className="flex items-center justify-center p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition flex-shrink-0"
              title={
                currentTab !== 'files' || isFileVaultCollapsed
                  ? 'Show File Vault Panel'
                  : 'Collapse File Vault Panel'
              }
              aria-label={
                currentTab !== 'files' || isFileVaultCollapsed
                  ? 'Show File Vault Panel'
                  : 'Collapse File Vault Panel'
              }
            >
              {currentTab !== 'files' || isFileVaultCollapsed ? (
                <PanelLeftOpen className="w-4 h-4 text-brand-400" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <span className="hidden sm:inline text-xs font-bold uppercase tracking-wider text-brand-400 flex-shrink-0">
              StudyFey
            </span>
            <span className="hidden sm:inline text-oled-muted text-xs flex-shrink-0">/</span>
            <span className="text-xs font-semibold text-white capitalize truncate">
              {currentTab === 'files'
                ? 'File Vault & Stylus Studio'
                : currentTab === 'mind'
                ? 'My Mind Concept Graph'
                : currentTab === 'books'
                ? 'Digital Textbook Reader'
                : currentTab === 'cards'
                ? 'FSRS Spaced Repetition'
                : currentTab === 'exams'
                ? 'Offline Exam Simulator'
                : currentTab === 'tasks'
                ? 'Study Kanban Board'
                : currentTab === 'settings'
                ? 'Settings & Preferences'
                : 'Feynman Active Recall'}
            </span>
          </div>

          {/* Instant Global Vault Search Bar Trigger (Ctrl+K / Cmd+K) */}
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            className="hidden sm:flex items-center justify-between gap-3 w-48 md:w-64 lg:w-72 px-3 py-1 rounded-xl bg-oled-card border border-oled-border hover:border-brand-500/50 text-xs text-oled-muted hover:text-zinc-200 transition flex-shrink-0"
            title="Global Vault Search: Notes, Flashcards & Books (Ctrl+K / Cmd+K)"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
              <span className="truncate">Search notes, cards, books...</span>
            </span>
            <kbd className="px-1.5 py-0.5 rounded bg-oled-bg border border-oled-border text-[10px] font-mono text-zinc-400">
              Ctrl+K
            </kbd>
          </button>

          {/* Right Header Utilities: Global Import, Mobile Search, Workspace Recorder, Focus Timer, Mascot */}
          <div className="flex items-center gap-1.5 sm:gap-2 flex-shrink-0">
            {/* Hidden global file import input */}
            <input
              ref={globalImportInputRef}
              type="file"
              accept={UNIVERSAL_IMPORT_ACCEPT}
              onChange={handleGlobalImportFileChange}
              className="sr-only"
            />

            {/* Universal Open / Import File Button */}
            <button
              type="button"
              onClick={() => void triggerGlobalImport()}
              data-testid="open_import_file_button"
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-brand-500/15 border border-brand-500/30 hover:bg-brand-500/25 text-brand-300 text-xs font-semibold transition"
              title="Open / Import Any Study File (.pdf, .epub, .docx, .pptx, .xlsx, .apkg, .csv, .md, .txt, .fey, images, audio)"
            >
              <Upload className="w-3.5 h-3.5" />
              <span className="hidden md:inline">Open / Import File</span>
            </button>

            {/* Always-Available Interactive Walkthrough Tour Replay Button */}
            <button
              type="button"
              onClick={() => setIsTourOpen(true)}
              className="flex items-center gap-1.5 px-2.5 py-1 rounded-xl bg-cyan-500/15 border border-cyan-500/35 hover:bg-cyan-500/25 text-cyan-300 text-xs font-semibold transition flex-shrink-0"
              title="Start or replay the interactive StudyFey spotlight walkthrough tour"
              aria-label="Replay StudyFey Interactive Tour"
            >
              <HelpCircle className="w-3.5 h-3.5" />
              <span>Tour</span>
              <span className="hidden lg:inline text-cyan-400/80">/ ?</span>
            </button>

            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              className="sm:hidden p-1.5 rounded-xl bg-oled-card border border-oled-border text-oled-muted hover:text-white transition"
              title="Search (Ctrl+K)"
              aria-label="Open Search"
            >
              <Search className="w-3.5 h-3.5 text-brand-400" />
            </button>

            {/* In-App Immersive Fullscreen / Distraction-Free Toggle */}
            {fullscreenSupported && (
              <button
                type="button"
                onClick={() => void handleToggleFullscreen()}
                className={`p-1.5 rounded-xl border transition flex-shrink-0 ${
                  isFullscreen
                    ? 'bg-brand-500/20 border-brand-500/40 text-brand-300 hover:bg-brand-500/30'
                    : 'bg-oled-card border-oled-border text-oled-muted hover:text-white hover:border-brand-500/40'
                }`}
                title={
                  isFullscreen
                    ? 'Exit Fullscreen Mode'
                    : 'Enter Immersive Fullscreen (Hide Status Bar & Taskbar)'
                }
                aria-label={isFullscreen ? 'Exit Fullscreen Mode' : 'Enter Fullscreen Mode'}
                aria-pressed={isFullscreen}
              >
                {isFullscreen ? (
                  <Minimize2 className="w-3.5 h-3.5" />
                ) : (
                  <Maximize2 className="w-3.5 h-3.5" />
                )}
              </button>
            )}

            {/* In-App Workspace Container Recorder + Optional Microphone */}
            <WorkspaceRecorderControl
              workspaceContainerRef={workspaceContainerRef}
              activeNoteId={activeNoteId}
              onRecordingSaved={(savedNoteId) => {
                setActiveNoteId(savedNoteId);
                setAttachmentRefreshTick((t) => t + 1);
              }}
            />

            {/* Tablet Stylus Active Badge */}
            <div
              className="hidden xl:flex items-center gap-1.5 px-2 py-1 rounded-lg bg-zinc-800/80 border border-oled-border text-[11px] text-zinc-400 cursor-default"
              title="S-Pen & Stylus pressure-sensitive drawing enabled with palm rejection"
            >
              <Tablet className="w-3.5 h-3.5 text-accent-400" />
              <span>Stylus</span>
            </div>

            {/* Docked Pomodoro Focus Timer */}
            <PomodoroTimer
              onFocusComplete={() =>
                triggerMascotCelebration(
                  'focus_timer_done',
                  'Focus Block Complete!',
                  'Deep focus session locked in. Take a mindful breather before your next block!'
                )
              }
            />

            {/* Celebratory & Interactive Fey Mascot */}
            <StudyMascot
              reaction={mascotReaction}
              onDismiss={() => setMascotReaction(null)}
              currentTab={currentTab}
              onNavigateToTab={handleSelectTab}
              onCheer={() =>
                triggerMascotCelebration(
                  'focus_timer_done',
                  'Fey is Cheering You On!',
                  'Keep stacking clear Feynman explanations and due card reviews.'
                )
              }
            />
          </div>
        </header>

        {/* Dynamic Workspace Container (Strictly captured by WorkspaceRecorderControl) */}
        <main
          ref={workspaceContainerRef}
          className="flex-1 min-h-0 overflow-hidden relative"
        >
          {isAutoImportingFlashcards && (
            <div className="absolute top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2.5 px-4 py-2 rounded-xl border bg-oled-panel/95 border-brand-500/40 text-brand-200 shadow-2xl text-xs font-semibold max-w-[90vw]">
              <Loader2 className="w-4 h-4 text-brand-400 animate-spin flex-shrink-0" />
              <span className="truncate">
                Unpacking "{isAutoImportingFlashcards}" offline into FSRS Flashcards...
              </span>
            </div>
          )}

          {incomingToast && (
            <div
              className={`absolute top-3 left-1/2 -translate-x-1/2 z-50 flex items-center gap-2 px-4 py-2 rounded-xl border shadow-2xl text-xs font-medium max-w-[90vw] ${
                incomingToast.type === 'success'
                  ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200'
                  : 'bg-red-950/95 border-red-500/40 text-red-200'
              }`}
            >
              {incomingToast.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 text-emerald-400 flex-shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 text-red-400 flex-shrink-0" />
              )}
              <span className="truncate">{incomingToast.text}</span>
              {incomingToast.actionLabel && incomingToast.onAction && (
                <button
                  type="button"
                  onClick={() => {
                    incomingToast.onAction?.();
                    setIncomingToast(null);
                  }}
                  className="px-2 py-0.5 rounded-lg bg-brand-500/25 hover:bg-brand-500/40 text-brand-200 font-semibold flex-shrink-0 transition"
                >
                  {incomingToast.actionLabel}
                </button>
              )}
              <button
                type="button"
                onClick={() => setIncomingToast(null)}
                className="p-0.5 hover:opacity-75 flex-shrink-0"
                aria-label="Dismiss notification"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
          {currentTab === 'files' && (
            <FilesWorkspace
              initialNoteId={targetNoteId}
              onNavigateToFeynman={handleNavigateToFeynman}
              onNavigateToCards={handleNavigateToCards}
              onNavigateToBook={handleNavigateToBook}
              onNavigateToExam={handleNavigateToExam}
              onActiveNoteChange={setActiveNoteId}
              onRequestImportFile={handleRequestImportFile}
              onCreateFlashcard={handleOpenQuickCardDraft}
              onOpenCommandGuide={() => setIsCommandGuideOpen(true)}
              jumpSourceRef={pendingJumpSourceRef}
              onJumpHandled={() => setPendingJumpSourceRef(null)}
              attachmentRefreshTick={attachmentRefreshTick}
              isSidebarCollapsed={isFileVaultCollapsed}
              onSetSidebarCollapsed={setIsFileVaultCollapsed}
              onOpenQuickTour={() => setIsTourOpen(true)}
              pendingLassoCaptureSide={pendingLassoCard?.capturingSide ?? null}
              onCompleteLassoCapture={handleCompleteLassoCapture}
              onCancelLassoCapture={handleCancelLassoCapture}
            />
          )}

          {currentTab === 'mind' && (
            <MindWorkspace
              initialSelectedNodeId={targetMindNodeId}
              onConsumeInitialNode={() => setTargetMindNodeId(undefined)}
              onOpenNote={handleNavigateToNote}
              onOpenDeck={handleNavigateToCards}
              onOpenAttachment={handleOpenMindAttachment}
            />
          )}

          {currentTab === 'books' && (
            <BooksWorkspace
              initialBookId={targetBookId}
              initialBookPage={targetBookPage}
              refreshTick={attachmentRefreshTick}
              onNavigateToCards={handleNavigateToCards}
              onNavigateToNotes={handleNavigateToNote}
              onOpenNoteInCanvas={handleOpenNoteInStylusCanvas}
              onNavigateToFeynmanSession={handleNavigateToFeynmanSession}
              onRequestImportFile={handleRequestImportFile}
            />
          )}

          {currentTab === 'cards' && (
            <CardsWorkspace
              initialDeckId={targetDeckId}
              initialCardId={targetCardId}
              onConsumeInitialCard={() => setTargetCardId(undefined)}
              autoStartStudyToken={autoStartStudyToken}
              refreshTick={attachmentRefreshTick}
              onNavigateToNote={handleNavigateToNote}
              onJumpToNoteSource={handleJumpToNoteSource}
              onNavigateToFeynmanSession={handleNavigateToFeynmanSession}
              onRequestImportFile={handleRequestImportFile}
              onDueQueueComplete={(deckTitle, count) =>
                triggerMascotCelebration(
                  'sm2_due_done',
                  'Due Queue Cleared!',
                  `Finished all ${count} due card${count === 1 ? '' : 's'} in "${deckTitle}".`
                )
              }
            />
          )}

          {currentTab === 'exams' && (
            <ExamsWorkspace
              initialExamId={targetExamId}
              onConsumeInitialExam={() => setTargetExamId(undefined)}
              refreshTick={attachmentRefreshTick}
              onNavigateToDeck={handleNavigateToCards}
            />
          )}

          {currentTab === 'tasks' && (
            <TasksWorkspace
              onNavigateToNote={handleNavigateToNote}
              onNavigateToDeck={handleNavigateToCards}
            />
          )}

          {currentTab === 'feynman' && (
            <FeynmanWorkspace
              initialNoteId={targetNoteId}
              initialSessionId={targetFeynmanSessionId}
              onNavigateToNotes={handleNavigateToNote}
              onNavigateToCards={handleNavigateToCards}
              onNavigateToTasks={() => handleSelectTab('tasks')}
              onGapCleared={(conceptTitle) =>
                triggerMascotCelebration(
                  'feynman_gap_cleared',
                  'Gap Cleared!',
                  `"${conceptTitle}" moved from Gap to Clear mastery!`
                )
              }
            />
          )}

          {currentTab === 'settings' && (
            <SettingsWorkspace
              isDark={isDark}
              onToggleTheme={(nextDark) =>
                setIsDark((prev) => (typeof nextDark === 'boolean' ? nextDark : !prev))
              }
              isFullscreen={isFullscreen}
              fullscreenSupported={fullscreenSupported}
              onToggleFullscreen={handleToggleFullscreen}
              isStorageProtected={isStorageProtected}
              onStorageProtectedChange={setIsStorageProtected}
              onNavigateToNote={handleNavigateToNote}
              onNavigateToBook={handleNavigateToBook}
              onRequestImportFile={handleRequestImportFile}
              onOpenCommandGuide={() => setIsCommandGuideOpen(true)}
              onOpenTour={() => setIsTourOpen(true)}
            />
          )}
          {/* Floating "Back to Mind Map" return pill after jumping from a Mind Map attachment */}
          {mindMapReturnContext && currentTab !== 'mind' && (
            <div className="absolute bottom-4 left-1/2 -translate-x-1/2 z-40 flex items-center gap-1.5 pl-3 pr-2 py-1.5 rounded-full bg-oled-panel/95 backdrop-blur-md border border-brand-500/50 shadow-2xl shadow-brand-500/20 max-w-[92vw]">
              <button
                type="button"
                onClick={handleReturnToMindMap}
                className="flex items-center gap-2 text-xs font-semibold text-brand-200 hover:text-white transition min-w-0"
              >
                <ArrowLeft className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
                <Brain className="w-3.5 h-3.5 text-accent-400 flex-shrink-0" />
                <span className="truncate">
                  Back to Mind Map
                  {mindMapReturnContext.nodeLabel ? ` (${mindMapReturnContext.nodeLabel})` : ''}
                </span>
              </button>
              <button
                type="button"
                onClick={() => setMindMapReturnContext(null)}
                className="p-1 rounded-full text-oled-muted hover:text-white hover:bg-oled-hover transition flex-shrink-0"
                aria-label="Dismiss Back to Mind Map pill"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          )}
        </main>
      </div>

      {/* Compact Phone Bottom Navigation Bar (< 640px only) */}
      <MobileBottomNav
        currentTab={currentTab}
        onSelectTab={handleSelectTab}
        onOpenSettings={() => handleSelectTab('settings')}
      />

      {/* Instant Global Vault Search Modal (Ctrl+K / Cmd+K) */}
      <GlobalSearchPalette
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onJumpToNote={handleNavigateToNote}
        onJumpToDeck={handleNavigateToCards}
        onJumpToBook={handleNavigateToBook}
      />

      {/* Command Palette Modal (Ctrl+P / Cmd+P / Slash / Commands Button) */}
      <CommandPaletteModal
        isOpen={isCommandPaletteOpen}
        activeTab={currentTab}
        activeNote={activeNoteObj}
        savedSelection={savedPaletteSelection}
        initialQuery={paletteInitialQuery}
        onClose={() => {
          setIsCommandPaletteOpen(false);
          setSavedPaletteSelection(null);
          setPaletteInitialQuery('');
        }}
        onSwitchTab={handleSelectTab}
        onOpenGlobalSearch={() => setIsSearchOpen(true)}
        onOpenCommandGuide={() => setIsCommandGuideOpen(true)}
      />

      {/* Searchable Commands & Shortcuts Reference Modal */}
      <CommandGuideModal
        isOpen={isCommandGuideOpen}
        onClose={() => setIsCommandGuideOpen(false)}
      />

      {/* Unified 3-Way Smart Import Destination Chooser Modal ("Notes" vs "Books" vs "Flashcards") */}
      <ImportDestinationModal
        file={pendingImport?.file ?? null}
        defaultDestination={pendingImport?.defaultDestination ?? 'notes'}
        isImporting={isImportingFile}
        onCancel={() => {
          if (!isImportingFile) setPendingImport(null);
        }}
        onConfirm={(choice) => void handleConfirmImportDestination(choice)}
      />

      {/* Flashcard Import Summary Modal (with "Study Deck Now" CTA) */}
      <FlashcardImportSummaryModal
        summary={flashcardImportSummary}
        onClose={() => setFlashcardImportSummary(null)}
        onStudyNow={(deckId) => {
          setTargetDeckId(deckId);
          setAutoStartStudyToken(Date.now());
          handleSelectTab('cards');
          setFlashcardImportSummary(null);
        }}
        onViewDeck={(deckId) => {
          setTargetDeckId(deckId);
          handleSelectTab('cards');
          setFlashcardImportSummary(null);
        }}
      />

      {/* Quick-Create Flashcard Modal (from Notes selection / Two-Sided Lasso / Clip Region) */}
      <QuickFlashcardModal
        draft={quickCardDraft}
        pendingLassoCard={pendingLassoCard}
        canLassoFromCanvas={Boolean(activeNoteId || quickCardDraft?.sourceRef.kind === 'stylus')}
        onRequestCanvasLasso={handleRequestCanvasLasso}
        onClose={handleCloseQuickCardModal}
        onSaved={(card, deckTitle) => {
          setAttachmentRefreshTick((t) => t + 1);
          setQuickCardDraft(null);
          setPendingLassoCard(null);
          showIncomingToast(
            `Flashcard added to "${deckTitle}" with source jump-back link.`,
            'success',
            {
              label: 'Open Cards',
              onClick: () => handleNavigateToCards(card.deckId),
            }
          );
        }}
      />

      {/* Interactive Spotlight Walkthrough Tour with Animated Curved Arrow */}
      <GuidedTourOverlay
        isOpen={isTourOpen}
        onClose={() => setIsTourOpen(false)}
        onSelectTab={handleSelectTab}
        onEnsureNoteForTour={handleEnsureNoteForTour}
      />
    </div>
  );
};

