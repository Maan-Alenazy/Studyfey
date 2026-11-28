import React, { useState, useEffect, useRef, useCallback } from 'react';
import type { MascotCelebrationReason, WorkspaceTab } from './types';
import { seedDatabaseIfEmpty } from './db/seed';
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
import { Tablet, Search } from 'lucide-react';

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

  // Offline status
  const [isOffline, setIsOffline] = useState(!navigator.onLine);

  // Persistent storage protection status
  const [isStorageProtected, setIsStorageProtected] = useState<boolean | null>(null);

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

  useEffect(() => {
    // 1. Seed database with starter content if empty
    seedDatabaseIfEmpty().catch((err) => console.warn('Seeding check:', err));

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
    };
  }, []);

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

  return (
    <div className="flex h-screen w-screen overflow-hidden bg-oled-bg text-oled-text font-sans antialiased">
      {/* Slim 72px Left Navigation Rail for Tablet Thumb & S-Pen Reach */}
      <NavigationRail
        currentTab={currentTab}
        onSelectTab={handleSelectTab}
        onOpenSettings={() => handleSelectTab('settings')}
        isOffline={isOffline}
      />

      {/* Main Workspace Frame */}
      <div className="flex-1 flex flex-col h-full overflow-hidden relative">
        {/* Persistent Global Top Dock with Search Bar, Workspace Recorder, Focus Timer & Mascot */}
        <header className="h-12 border-b border-oled-border bg-oled-panel flex items-center justify-between gap-2 px-4 z-30 flex-shrink-0 select-none">
          {/* Breadcrumb / Title */}
          <div className="flex items-center gap-2 min-w-0">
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

