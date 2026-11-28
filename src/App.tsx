import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { MascotCelebrationReason, WorkspaceTab } from './types';
import {
  exportEmergencyAndResetDatabase,
  runStartupMigration,
} from './db/migration';
import { NavigationRail } from './components/NavigationRail';
import { PomodoroTimer } from './components/PomodoroTimer';
import { GlobalSearchPalette } from './components/GlobalSearchPalette';
import { StudyMascot, type MascotReaction } from './components/StudyMascot';
import { WorkspaceRecorderControl } from './components/WorkspaceRecorderControl';
import { FilesWorkspace } from './workspaces/FilesWorkspace';
import { MindWorkspace } from './workspaces/MindWorkspace';
import { BooksWorkspace } from './workspaces/BooksWorkspace';
import { CardsWorkspace } from './workspaces/CardsWorkspace';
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
  X,
} from 'lucide-react';
import { importExternalStudyFile } from './utils/fileExport';
import {
  cleanupIncomingNativeFile,
  consumePendingNativeImports,
  fetchIncomingNativeFile,
  isAndroidNativeBridgeAvailable,
  type IncomingNativeFileMeta,
} from './utils/nativeBridge';

export const App: React.FC = () => {
  // Hash-based routing for 100% reliable local, Vercel, and Capacitor file:// WebView operation
  const [currentTab, setCurrentTab] = useState<WorkspaceTab>(() => {
    const hash = window.location.hash.replace('#/', '').replace('#', '');
    if (['files', 'mind', 'books', 'cards', 'tasks', 'feynman', 'settings'].includes(hash)) {
      return hash as WorkspaceTab;
    }
    return 'files';
  });

  // Cross-workspace navigation payload states
  const [targetNoteId, setTargetNoteId] = useState<string | undefined>(undefined);
  const [targetBookId, setTargetBookId] = useState<string | undefined>(undefined);
  const [targetDeckId, setTargetDeckId] = useState<string | undefined>(undefined);
  const [targetFeynmanSessionId, setTargetFeynmanSessionId] = useState<string | undefined>(undefined);

  // Active notebook ID & attachment refresh tick for workspace screen recorder
  const [activeNoteId, setActiveNoteId] = useState<string | undefined>(undefined);
  const [attachmentRefreshTick, setAttachmentRefreshTick] = useState(0);
  const workspaceContainerRef = useRef<HTMLElement | null>(null);

  // Global in-memory search palette (Ctrl+K & header search bar)
  const [isSearchOpen, setIsSearchOpen] = useState(false);

  // Celebratory mascot reaction state
  const [mascotReaction, setMascotReaction] = useState<MascotReaction | null>(null);
  const mascotTimerRef = useRef<number | null>(null);

  // Dark / Light Theme
  const [isDark, setIsDark] = useState<boolean>(() => {
    const saved = localStorage.getItem('studyfey_theme');
    return saved !== 'light';
  });

  // Collapsible Left Navigation Rail
  const [isNavCollapsed, setIsNavCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('studyfey_nav_collapsed') === 'true';
  });

  useEffect(() => {
    localStorage.setItem('studyfey_nav_collapsed', String(isNavCollapsed));
  }, [isNavCollapsed]);

  // Offline status
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  // Resilient Startup Boot & Auto-Migration State
  const [bootState, setBootState] = useState<'booting' | 'ready' | 'error'>('booting');
  const [bootError, setBootError] = useState<string | null>(null);
  const [isRecoveringDb, setIsRecoveringDb] = useState(false);

  // Persistent storage protection status
  const [isStorageProtected, setIsStorageProtected] = useState<boolean | null>(null);

  // Incoming file import banner ("Open with StudyFey" / "Share to StudyFey")
  const [incomingToast, setIncomingToast] = useState<{
    text: string;
    type: 'success' | 'error';
  } | null>(null);
  const incomingToastTimerRef = useRef<number | null>(null);
  const processedIncomingIdsRef = useRef<Set<string>>(new Set());

  const showIncomingToast = useCallback((text: string, type: 'success' | 'error') => {
    if (incomingToastTimerRef.current) {
      window.clearTimeout(incomingToastTimerRef.current);
    }
    setIncomingToast({ text, type });
    incomingToastTimerRef.current = window.setTimeout(() => {
      setIncomingToast(null);
    }, 5000);
  }, []);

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
      if (['files', 'mind', 'books', 'cards', 'tasks', 'feynman', 'settings'].includes(hash)) {
        setCurrentTab(hash as WorkspaceTab);
      }
    };
    window.addEventListener('hashchange', handleHashChange);

    // 3. Global Ctrl+K / Cmd+K instant search shortcut
    const handleGlobalKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setIsSearchOpen((prev) => !prev);
      }
    };
    window.addEventListener('keydown', handleGlobalKeyDown);

    // 4. Online/offline listener
    const handleOnline = () => setIsOffline(false);
    const handleOffline = () => setIsOffline(true);
    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);

    return () => {
      window.removeEventListener('hashchange', handleHashChange);
      window.removeEventListener('keydown', handleGlobalKeyDown);
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      if (mascotTimerRef.current) window.clearTimeout(mascotTimerRef.current);
      if (incomingToastTimerRef.current) window.clearTimeout(incomingToastTimerRef.current);
    };
  }, [runBootSequence]);

  // Process incoming files opened via Android "Open with StudyFey" or "Share to StudyFey"
  useEffect(() => {
    const processIncomingMeta = async (meta: IncomingNativeFileMeta) => {
      if (!meta || !meta.id || processedIncomingIdsRef.current.has(meta.id)) return;
      processedIncomingIdsRef.current.add(meta.id);
      try {
        const file = await fetchIncomingNativeFile(meta);
        const result = await importExternalStudyFile(file, { allowBackup: true });
        setAttachmentRefreshTick((t) => t + 1);
        if (result.book) {
          setTargetBookId(result.book.id);
          setCurrentTab('books');
          window.location.hash = '#/books';
        } else if (result.note) {
          setTargetNoteId(result.note.id);
          setActiveNoteId(result.note.id);
          setCurrentTab('files');
          window.location.hash = '#/files';
        }
        showIncomingToast(result.message, 'success');
      } catch (err) {
        showIncomingToast(
          `Could not import "${meta.name}": ${(err as Error).message}`,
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

    window.addEventListener('studyfey-incoming-file', handleIncomingEvent);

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

    return () => {
      window.removeEventListener('studyfey-incoming-file', handleIncomingEvent);
    };
  }, [showIncomingToast]);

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
  const handleNavigateToNote = (noteId: string) => {
    setTargetNoteId(noteId);
    setActiveNoteId(noteId);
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

  const handleNavigateToBook = (bookId: string) => {
    setTargetBookId(bookId);
    handleSelectTab('books');
  };

  if (bootState === 'booting') {
    return (
      <div className="h-screen w-screen bg-oled-bg text-oled-text flex flex-col items-center justify-center p-6 select-none">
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
      <div className="h-screen w-screen bg-oled-bg text-oled-text flex items-center justify-center p-6">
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
    <div className="flex h-screen w-screen overflow-hidden bg-oled-bg text-oled-text font-sans antialiased">
      {/* Slim 72px Collapsible Left Navigation Rail for Tablet Thumb & S-Pen Reach */}
      <NavigationRail
        currentTab={currentTab}
        onSelectTab={handleSelectTab}
        onOpenSettings={() => handleSelectTab('settings')}
        isOffline={isOffline}
        isCollapsed={isNavCollapsed}
        onToggleCollapse={() => setIsNavCollapsed((prev) => !prev)}
      />

      {/* Main Workspace Frame */}
      <div className="flex-1 flex flex-col h-full overflow-hidden relative">
        {/* Persistent Global Top Dock with Search Bar, Workspace Recorder, Focus Timer & Mascot */}
        <header className="h-12 border-b border-oled-border bg-oled-panel flex items-center justify-between gap-2 px-4 z-30 flex-shrink-0 select-none">
          {/* Collapse Toggle + Breadcrumb / Title */}
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => setIsNavCollapsed((prev) => !prev)}
              className="hidden md:flex items-center justify-center p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition flex-shrink-0"
              title={isNavCollapsed ? 'Expand Left Toolbar' : 'Collapse Left Toolbar'}
              aria-label={isNavCollapsed ? 'Expand Left Toolbar' : 'Collapse Left Toolbar'}
            >
              {isNavCollapsed ? (
                <PanelLeftOpen className="w-4 h-4 text-brand-400" />
              ) : (
                <PanelLeftClose className="w-4 h-4" />
              )}
            </button>
            <span className="text-xs font-bold uppercase tracking-wider text-brand-400">
              StudyFey
            </span>
            <span className="text-oled-muted text-xs">/</span>
            <span className="text-xs font-semibold text-white capitalize truncate">
              {currentTab === 'files'
                ? 'File Vault & Stylus Studio'
                : currentTab === 'mind'
                ? 'My Mind Concept Graph'
                : currentTab === 'books'
                ? 'Digital Textbook Reader'
                : currentTab === 'cards'
                ? 'SM-2 Spaced Repetition'
                : currentTab === 'tasks'
                ? 'Study Kanban Board'
                : currentTab === 'settings'
                ? 'Settings & Preferences'
                : 'Feynman Active Recall'}
            </span>
          </div>

          {/* Instant In-Memory Search Bar Trigger (Ctrl+K) */}
          <button
            type="button"
            onClick={() => setIsSearchOpen(true)}
            className="hidden sm:flex items-center justify-between gap-3 w-56 md:w-72 px-3 py-1 rounded-xl bg-oled-card border border-oled-border hover:border-brand-500/50 text-xs text-oled-muted hover:text-zinc-200 transition"
            title="Search notebooks, typed text blocks & Feynman nodes (Ctrl+K)"
          >
            <span className="flex items-center gap-2 truncate">
              <Search className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
              <span className="truncate">Search notes &amp; Feynman...</span>
            </span>
            <kbd className="px-1.5 py-0.5 rounded bg-oled-bg border border-oled-border text-[10px] font-mono text-zinc-400">
              Ctrl+K
            </kbd>
          </button>

          {/* Right Header Utilities: Mobile Search, Workspace Recorder, Focus Timer, Mascot */}
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsSearchOpen(true)}
              className="sm:hidden p-1.5 rounded-xl bg-oled-card border border-oled-border text-oled-muted hover:text-white transition"
              title="Search (Ctrl+K)"
              aria-label="Open Search"
            >
              <Search className="w-3.5 h-3.5 text-brand-400" />
            </button>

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
          className="flex-1 h-[calc(100vh-3rem)] overflow-hidden relative"
        >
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
              onActiveNoteChange={setActiveNoteId}
              attachmentRefreshTick={attachmentRefreshTick}
            />
          )}

          {currentTab === 'mind' && (
            <MindWorkspace
              onOpenNote={handleNavigateToNote}
              onOpenDeck={handleNavigateToCards}
            />
          )}

          {currentTab === 'books' && (
            <BooksWorkspace
              initialBookId={targetBookId}
              onNavigateToCards={handleNavigateToCards}
              onNavigateToNotes={handleNavigateToNote}
              onNavigateToFeynmanSession={handleNavigateToFeynmanSession}
            />
          )}

          {currentTab === 'cards' && (
            <CardsWorkspace
              initialDeckId={targetDeckId}
              onNavigateToNote={handleNavigateToNote}
              onNavigateToFeynmanSession={handleNavigateToFeynmanSession}
              onDueQueueComplete={(deckTitle, count) =>
                triggerMascotCelebration(
                  'sm2_due_done',
                  'Due Queue Cleared!',
                  `Finished all ${count} due card${count === 1 ? '' : 's'} in "${deckTitle}".`
                )
              }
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
              isStorageProtected={isStorageProtected}
              onStorageProtectedChange={setIsStorageProtected}
              onNavigateToNote={handleNavigateToNote}
              onNavigateToBook={handleNavigateToBook}
            />
          )}
        </main>
      </div>

      {/* Global In-Memory Search Palette (Ctrl+K) */}
      <GlobalSearchPalette
        isOpen={isSearchOpen}
        onClose={() => setIsSearchOpen(false)}
        onJumpToNote={handleNavigateToNote}
        onJumpToFeynmanSession={handleNavigateToFeynmanSession}
      />
    </div>
  );
};

