import React, { useState, useEffect, useRef } from 'react';
import {
  Settings,
  Download,
  Upload,
  Moon,
  Sun,
  HardDrive,
  Tablet,
  CheckCircle2,
  AlertCircle,
  Database,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
  FileText,
  Infinity as InfinityIcon,
  FileUp,
  ExternalLink,
  PenTool,
  Archive,
  BookOpen,
  ArrowLeftRight,
  ArrowUpDown,
  PanelTop,
  Layers,
  Maximize2,
  Minimize2,
  HelpCircle,
} from 'lucide-react';
import { db } from '../db';
import { deleteAllSampleData, seedDatabaseIfEmpty } from '../db/seed';
import { APP_SCHEMA_VERSION } from '../db/migration';
import {
  downloadFeyFile,
  restoreNotebookFromFey,
  serializeVaultToFeyBundle,
} from '../utils/feyBackup';
import { restoreSerializedMediaRecords } from '../utils/mediaStore';
import {
  loadFeynmanAiPreferences,
  saveFeynmanAiPreferences,
  type FeynmanAiMode,
  type FeynmanAiPreferences,
  type FeynmanByokProvider,
} from '../utils/feynmanAi';
import {
  loadNoteDefaults,
  PAGE_DIMENSIONS,
  saveNoteDefaults,
  type NoteCreationDefaults,
} from '../utils/noteDefaults';
import {
  exportAllBooksAsZip,
  exportAllNotesAsZip,
  exportFlashcardsAsCsv,
  exportFlashcardsAsJson,
  exportFlashcardsAsTsv,
  exportFullVaultAsZip,
  exportTasksAsCsv,
  exportTasksAsJson,
  exportTasksAsMarkdown,
  getFileExtension,
  IMPORT_FILE_ACCEPT,
  importExternalStudyFile,
  validateImportFile,
} from '../utils/fileExport';
import { exportAllDecksAsAnkiApkg } from '../utils/apkgExporter';
import {
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
} from '../utils/nativeBridge';
import {
  loadAutoInvertInk,
  normalizePaperTheme,
  PAPER_THEME_LIST,
  saveAutoInvertInk,
} from '../utils/paperThemes';
import { loadCenterLockZoom, saveCenterLockZoom } from '../utils/canvasZoom';
import {
  BOOK_NAV_SETTINGS_EVENT,
  loadBookNavSettings,
  saveBookNavSettings,
  type BookNavSettings,
} from '../utils/bookNavSettings';
import type { BookNavMode, NotePageSize, NotePaperType } from '../types';
import { StylusSettingsSection } from '../components/StylusSettingsSection';
import { VaultBackupSection } from '../components/VaultBackupSection';
import { FsrsSettingsControls } from '../components/CardsSettingsModal';

interface SettingsWorkspaceProps {
  isDark: boolean;
  onToggleTheme: (nextDark?: boolean) => void;
  isFullscreen?: boolean;
  fullscreenSupported?: boolean;
  onToggleFullscreen?: () => void | Promise<void>;
  isStorageProtected?: boolean | null;
  onStorageProtectedChange?: (protectedState: boolean) => void;
  onNavigateToNote?: (noteId: string) => void;
  onNavigateToBook?: (bookId: string) => void;
  onRequestImportFile?: (
    file: File,
    context?: { defaultDestination?: 'notes' | 'books' | 'flashcards' }
  ) => void;
  onOpenCommandGuide?: () => void;
  onOpenTour?: () => void;
}

const LS_STYLUS_ONLY = 'studyfey_stylus_only';
const STYLUS_ONLY_MODE_EVENT = 'studyfey-stylus-only-changed';

export const SettingsWorkspace: React.FC<SettingsWorkspaceProps> = ({
  isDark,
  onToggleTheme,
  isFullscreen = false,
  fullscreenSupported = true,
  onToggleFullscreen,
  isStorageProtected: initialStorageProtected = null,
  onStorageProtectedChange,
  onNavigateToNote,
  onNavigateToBook,
  onRequestImportFile,
  onOpenCommandGuide,
  onOpenTour,
}) => {
  const [statusMessage, setStatusMessage] = useState<{
    text: string;
    type: 'success' | 'error';
    jumpNoteId?: string;
    jumpBookId?: string;
  } | null>(null);
  const [storageUsage, setStorageUsage] = useState<string>('Estimating...');
  const [storageProtected, setStorageProtected] = useState<boolean | null>(
    initialStorageProtected
  );
  const [stats, setStats] = useState({
    notes: 0,
    nodes: 0,
    cards: 0,
    tasks: 0,
    books: 0,
    sessions: 0,
  });

  const [feynmanPrefs, setFeynmanPrefs] = useState<FeynmanAiPreferences>(() =>
    loadFeynmanAiPreferences()
  );
  const [noteDefaults, setNoteDefaults] = useState<NoteCreationDefaults>(() =>
    loadNoteDefaults()
  );
  const [stylusOnly, setStylusOnly] = useState<boolean>(() => {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(LS_STYLUS_ONLY) === 'true';
  });
  const [centerLockZoom, setCenterLockZoom] = useState<boolean>(() => loadCenterLockZoom());
  const [autoInvertInk, setAutoInvertInk] = useState<boolean>(() => loadAutoInvertInk());
  const [bookNavSettings, setBookNavSettings] = useState<BookNavSettings>(() =>
    loadBookNavSettings()
  );

  useEffect(() => {
    const onNavChanged = () => setBookNavSettings(loadBookNavSettings());
    const onStylusOnlyChanged = () => {
      if (typeof localStorage === 'undefined') return;
      setStylusOnly(localStorage.getItem(LS_STYLUS_ONLY) === 'true');
    };
    window.addEventListener(BOOK_NAV_SETTINGS_EVENT, onNavChanged);
    window.addEventListener(STYLUS_ONLY_MODE_EVENT, onStylusOnlyChanged);
    return () => {
      window.removeEventListener(BOOK_NAV_SETTINGS_EVENT, onNavChanged);
      window.removeEventListener(STYLUS_ONLY_MODE_EVENT, onStylusOnlyChanged);
    };
  }, []);

  const updateBookNav = (patch: Partial<BookNavSettings>) => {
    const next = saveBookNavSettings(patch);
    setBookNavSettings(next);
  };

  useEffect(() => {
    setStorageProtected(initialStorageProtected);
  }, [initialStorageProtected]);

  useEffect(() => {
    loadStats();
    setFeynmanPrefs(loadFeynmanAiPreferences());
    setNoteDefaults(loadNoteDefaults());
    setCenterLockZoom(loadCenterLockZoom());
    setAutoInvertInk(loadAutoInvertInk());
  }, []);

  const loadStats = async () => {
    try {
      const [notes, nodes, cards, tasks, books, sessions] = await Promise.all([
        db.notes.count(),
        db.mindNodes.count(),
        db.cards.count(),
        db.tasks.count(),
        db.books.count(),
        db.feynmanSessions.count(),
      ]);
      setStats({ notes, nodes, cards, tasks, books, sessions });

      if (navigator.storage) {
        if (navigator.storage.persisted) {
          const persisted = await navigator.storage.persisted();
          setStorageProtected(persisted);
          onStorageProtectedChange?.(persisted);
        }
        if (navigator.storage.estimate) {
          const estimate = await navigator.storage.estimate();
          const usedMb = ((estimate.usage || 0) / (1024 * 1024)).toFixed(2);
          const quotaMb = ((estimate.quota || 0) / (1024 * 1024)).toFixed(0);
          setStorageUsage(`${usedMb} MB used of ${quotaMb} MB available`);
        } else {
          setStorageUsage('IndexedDB active');
        }
      } else {
        setStorageUsage('IndexedDB active');
      }
    } catch (e) {
      console.warn('Could not load storage estimate:', e);
      setStorageUsage('IndexedDB active');
    }
  };

  const handleRequestStoragePersist = async () => {
    try {
      if (navigator.storage && navigator.storage.persist) {
        const granted = await navigator.storage.persist();
        setStorageProtected(granted);
        onStorageProtectedChange?.(granted);
        setStatusMessage({
          text: granted
            ? 'Storage protection enabled! Your browser will not auto-evict StudyFey data.'
            : 'Browser declined persistent storage lock; data remains stored in IndexedDB.',
          type: granted ? 'success' : 'error',
        });
      }
    } catch (err) {
      setStatusMessage({
        text: 'Could not request storage protection: ' + (err as Error).message,
        type: 'error',
      });
    }
  };

  const handleToggleStylusOnly = () => {
    const next = !stylusOnly;
    setStylusOnly(next);
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(LS_STYLUS_ONLY, String(next));
    }
    window.dispatchEvent(new CustomEvent(STYLUS_ONLY_MODE_EVENT, { detail: next }));
    setStatusMessage({
      text: next
        ? 'Stylus Only palm rejection enabled by default.'
        : 'Stylus Only disabled — finger & mouse drawing allowed (auto-enables when stylus is detected).',
      type: 'success',
    });
  };

  const updateDefaults = (patch: Partial<NoteCreationDefaults>) => {
    const next = saveNoteDefaults(patch);
    setNoteDefaults(next);
  };

  const handleToggleCenterLockZoom = () => {
    const next = !centerLockZoom;
    setCenterLockZoom(next);
    saveCenterLockZoom(next);
    setStatusMessage({
      text: next
        ? 'Center-Lock Zoom enabled — pages stay horizontally centered while zooming.'
        : 'Center-Lock Zoom disabled — free horizontal pan & zoom restored.',
      type: 'success',
    });
  };

  const handleToggleAutoInvertInk = () => {
    const next = !autoInvertInk;
    setAutoInvertInk(next);
    saveAutoInvertInk(next);
    setStatusMessage({
      text: next
        ? 'Auto-invert default black/white ink enabled for readability.'
        : 'Auto-invert default black/white ink disabled.',
      type: 'success',
    });
  };

  const docImportInputRef = useRef<HTMLInputElement | null>(null);
  const vaultRestoreInputRef = useRef<HTMLInputElement | null>(null);

  const processImportedDocument = async (file: File) => {
    const check = validateImportFile(file, { allowBackup: true });
    if (!check.valid) {
      setStatusMessage({
        text: check.error || 'Unsupported file type. Only PDF, EPUB, TXT, MD, JSON, and CSV files are supported.',
        type: 'error',
      });
      return;
    }

    if (onRequestImportFile) {
      onRequestImportFile(file, { defaultDestination: 'notes' });
      return;
    }

    try {
      const result = await importExternalStudyFile(file);
      await loadStats();
      setStatusMessage({
        text: result.message,
        type: 'success',
        jumpNoteId: result.note?.id,
        jumpBookId: result.book?.id,
      });
    } catch (err) {
      setStatusMessage({
        text: 'Import failed: ' + (err as Error).message,
        type: 'error',
      });
    }
  };

  const handleImportAnyFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    await processImportedDocument(file);
  };

  const triggerDocumentImport = async () => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker(IMPORT_FILE_ACCEPT);
        if (picked) {
          await processImportedDocument(picked);
        }
      } catch (err) {
        setStatusMessage({
          text: 'Import failed: ' + (err as Error).message,
          type: 'error',
        });
      }
      return;
    }
    docImportInputRef.current?.click();
  };

  const runCategoryExport = async (
    label: string,
    fn: () => Promise<{ saved: boolean; cancelled?: boolean; count?: number }>
  ) => {
    try {
      const res = await fn();
      if (!res.cancelled) {
        setStatusMessage({
          text: `Exported ${label}${typeof res.count === 'number' ? ` (${res.count} items)` : ''} successfully.`,
          type: 'success',
        });
      }
    } catch (err) {
      setStatusMessage({
        text: `Failed to export ${label}: ${(err as Error).message}`,
        type: 'error',
      });
    }
  };

  const handleExportVaultZip = async () => {
    try {
      const res = await exportFullVaultAsZip();
      if (!res.cancelled) {
        setStatusMessage({
          text: 'Full Vault .zip archive exported successfully!',
          type: 'success',
        });
      }
    } catch (err) {
      setStatusMessage({
        text: 'Failed to export vault .zip: ' + (err as Error).message,
        type: 'error',
      });
    }
  };

  const handleExportVault = async () => {
    try {
      const vaultBundle = await serializeVaultToFeyBundle();
      const res = await downloadFeyFile(
        vaultBundle,
        `studyfey-vault-backup-${new Date().toISOString().slice(0, 10)}.fey`
      );
      if (!res.cancelled) {
        setStatusMessage({
          text: 'Full Vault .fey backup exported successfully!',
          type: 'success',
        });
      }
    } catch (err) {
      setStatusMessage({
        text: 'Failed to export vault: ' + (err as Error).message,
        type: 'error',
      });
    }
  };

  const processVaultRestoreFile = (file: File) => {
    const ext = getFileExtension(file.name);
    if (ext !== 'fey' && ext !== 'json') {
      setStatusMessage({
        text: `Unsupported backup file (${ext ? `.${ext}` : 'unknown'}). Please choose a .fey or .json vault backup.`,
        type: 'error',
      });
      return;
    }

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const content = event.target?.result as string;
        const data = JSON.parse(content);

        if (!data || typeof data !== 'object') {
          throw new Error('Invalid JSON format.');
        }

        if (data.kind === 'notebook' && data.notebook) {
          const restored = await restoreNotebookFromFey(data);
          setStatusMessage({
            text: `Notebook "${restored.title}" restored cleanly without overwriting existing notebooks.`,
            type: 'success',
            jumpNoteId: restored.id,
          });
          await loadStats();
          return;
        }

        if (
          !window.confirm(
            'Restoring this vault backup will replace current records with the contents of the backup. Continue?'
          )
        ) {
          return;
        }

        await db.transaction(
          'rw',
          [
            db.folders,
            db.taskFolders,
            db.notes,
            db.strokes,
            db.mindNodes,
            db.mindEdges,
            db.books,
            db.decks,
            db.cards,
            db.tasks,
            db.feynmanSessions,
          ],
          async () => {
            if (Array.isArray(data.folders)) {
              await db.folders.clear();
              await db.folders.bulkAdd(data.folders);
            }
            if (Array.isArray(data.taskFolders)) {
              await db.taskFolders.clear();
              await db.taskFolders.bulkAdd(data.taskFolders);
            }
            if (Array.isArray(data.notes)) {
              await db.notes.clear();
              await db.notes.bulkAdd(data.notes);
            }
            if (Array.isArray(data.strokes)) {
              await db.strokes.clear();
              await db.strokes.bulkAdd(data.strokes);
            }
            if (Array.isArray(data.mindNodes)) {
              await db.mindNodes.clear();
              await db.mindNodes.bulkAdd(data.mindNodes);
            }
            if (Array.isArray(data.mindEdges)) {
              await db.mindEdges.clear();
              await db.mindEdges.bulkAdd(data.mindEdges);
            }
            if (Array.isArray(data.books)) {
              await db.books.clear();
              await db.books.bulkAdd(data.books);
            }
            if (Array.isArray(data.decks)) {
              await db.decks.clear();
              await db.decks.bulkAdd(data.decks);
            }
            if (Array.isArray(data.cards)) {
              await db.cards.clear();
              await db.cards.bulkAdd(data.cards);
            }
            if (Array.isArray(data.tasks)) {
              await db.tasks.clear();
              await db.tasks.bulkAdd(data.tasks);
            }
            if (Array.isArray(data.feynmanSessions)) {
              await db.feynmanSessions.clear();
              await db.feynmanSessions.bulkAdd(data.feynmanSessions);
            }
          }
        );

        if (Array.isArray(data.mediaBlobs) && data.mediaBlobs.length > 0) {
          await restoreSerializedMediaRecords(data.mediaBlobs);
        }

        setStatusMessage({ text: 'Vault restored successfully!', type: 'success' });
        await loadStats();
      } catch (err) {
        setStatusMessage({
          text: 'Import failed: ' + (err as Error).message,
          type: 'error',
        });
      }
    };
    reader.readAsText(file);
  };

  const handleImportVault = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    processVaultRestoreFile(file);
  };

  const triggerVaultRestore = async () => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker('.fey,.json,application/json');
        if (picked) {
          processVaultRestoreFile(picked);
        }
      } catch (err) {
        setStatusMessage({
          text: 'Restore failed: ' + (err as Error).message,
          type: 'error',
        });
      }
      return;
    }
    vaultRestoreInputRef.current?.click();
  };

  const handleDeleteAllSampleData = async () => {
    if (
      window.confirm(
        'Delete all starter sample notes, folders, mind maps, flashcards, decks, books, tasks, and Feynman sessions? Your own created and imported content will be kept safe.'
      )
    ) {
      try {
        const { deletedCount } = await deleteAllSampleData();
        await loadStats();
        setStatusMessage({
          text:
            deletedCount > 0
              ? `Deleted ${deletedCount} starter sample item${deletedCount === 1 ? '' : 's'} across all workspaces. Your personal content was kept intact.`
              : 'All starter sample content is already cleared.',
          type: 'success',
        });
      } catch (err) {
        setStatusMessage({
          text: 'Failed to delete sample content: ' + (err as Error).message,
          type: 'error',
        });
      }
    }
  };

  const handleResetToSampleData = async () => {
    if (
      window.confirm(
        'Reset vault to initial sample content? All custom edits will be cleared.'
      )
    ) {
      await db.delete();
      await db.open();
      await seedDatabaseIfEmpty({ force: true });
      await loadStats();
      setStatusMessage({
        text: 'Vault reseeded with default sample content.',
        type: 'success',
      });
    }
  };

  return (
    <div className="h-full w-full overflow-y-auto bg-oled-bg text-oled-text pb-24 md:pb-12">
      <div className="max-w-4xl mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Page Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-oled-border pb-5">
          <div className="flex items-center gap-3.5">
            <div className="w-11 h-11 rounded-2xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400">
              <Settings className="w-6 h-6" />
            </div>
            <div>
              <h1 className="text-xl sm:text-2xl font-extrabold text-white tracking-tight">
                Settings &amp; Preferences
              </h1>
              <p className="text-xs text-oled-muted mt-0.5">
                Appearance, AI controls, stylus page defaults, file import/export, and local vault health
              </p>
            </div>
          </div>

          {/* Storage Protected badge */}
          {storageProtected ? (
            <span
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-400 text-xs font-semibold"
              title="navigator.storage.persist() granted — browser protects IndexedDB from automatic eviction"
            >
              <ShieldCheck className="w-4 h-4" />
              Storage Protected
            </span>
          ) : (
            <button
              type="button"
              onClick={handleRequestStoragePersist}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-amber-500/15 border border-amber-500/30 text-amber-400 hover:bg-amber-500/25 text-xs font-semibold transition"
            >
              <ShieldAlert className="w-4 h-4" />
              {storageProtected === false ? 'Protect Storage' : 'Checking Storage...'}
            </button>
          )}
        </div>

        {/* Status Toast */}
        {statusMessage && (
          <div
            className={`p-3.5 rounded-2xl flex flex-wrap items-center justify-between gap-2 text-xs font-medium border ${
              statusMessage.type === 'success'
                ? 'bg-emerald-500/10 text-emerald-400 border-emerald-500/25'
                : 'bg-red-500/10 text-red-400 border-red-500/25'
            }`}
          >
            <div className="flex items-center gap-2">
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
            <div className="flex items-center gap-2">
              {statusMessage.jumpNoteId && onNavigateToNote && (
                <button
                  type="button"
                  onClick={() => onNavigateToNote(statusMessage.jumpNoteId!)}
                  className="px-2.5 py-1 rounded-lg bg-brand-500/20 text-brand-400 hover:bg-brand-500/30 font-semibold flex items-center gap-1"
                >
                  <span>Open Note</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
              {statusMessage.jumpBookId && onNavigateToBook && (
                <button
                  type="button"
                  onClick={() => onNavigateToBook(statusMessage.jumpBookId!)}
                  className="px-2.5 py-1 rounded-lg bg-accent-500/20 text-accent-400 hover:bg-accent-500/30 font-semibold flex items-center gap-1"
                >
                  <span>Open in Reader</span>
                  <ExternalLink className="w-3 h-3" />
                </button>
              )}
            </div>
          </div>
        )}

        {/* Interactive Spotlight Walkthrough Tour Replay */}
        {onOpenTour && (
          <section className="bg-oled-panel border border-cyan-500/35 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-cyan-500/15 border border-cyan-500/35 flex items-center justify-center text-cyan-400 flex-shrink-0">
                <HelpCircle className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white">
                  Interactive Spotlight Walkthrough Tour
                </h2>
                <p className="text-xs text-oled-muted mt-0.5 max-w-xl">
                  Replay the 8-step animated arrow walkthrough covering Stylus Canvas, Lasso-to-Flashcard, Split Mode, Mind Graph, PDF Reader, FSRS Cards, and Feynman Studio—without touching or clearing your notes.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenTour}
              data-testid="replay_interactive_tour_button"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-zinc-950 text-xs font-bold transition shadow-sm"
            >
              <HelpCircle className="w-4 h-4" />
              <span>Replay Interactive Tour</span>
            </button>
          </section>
        )}

        {/* Commands & Shortcuts Interactive Reference Guide */}
        {onOpenCommandGuide && (
          <section className="bg-oled-panel border border-brand-500/30 rounded-2xl p-5 flex flex-wrap items-center justify-between gap-4">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 flex-shrink-0">
                <BookOpen className="w-5 h-5" />
              </div>
              <div>
                <h2 className="text-sm font-bold text-white">
                  Commands &amp; Shortcuts Guide
                </h2>
                <p className="text-xs text-oled-muted mt-0.5 max-w-xl">
                  Searchable reference for live embeds (<code className="font-mono text-brand-300">/video</code>, <code className="font-mono text-brand-300">/web</code>, <code className="font-mono text-brand-300">![[Note#Heading]]</code>), slash commands, Markdown auto-shortcuts, and <code className="font-mono text-brand-300">Ctrl+P</code> hotkeys.
                </p>
              </div>
            </div>
            <button
              type="button"
              onClick={onOpenCommandGuide}
              data-testid="open_commands_guide_button"
              className="inline-flex items-center gap-2 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold transition shadow-sm"
            >
              <BookOpen className="w-4 h-4" />
              <span>Commands &amp; Shortcuts Guide</span>
            </button>
          </section>
        )}

        {/* Section 1: Theme & Appearance (Dark Mode / Light Mode) */}
        <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                {isDark ? (
                  <Moon className="w-4 h-4 text-brand-400" />
                ) : (
                  <Sun className="w-4 h-4 text-amber-500" />
                )}
                <span>Appearance &amp; Theme</span>
              </h2>
              <p className="text-xs text-oled-muted mt-0.5">
                Switch between OLED Dark Mode and crisp High-Contrast Light Mode across StudyFey.
              </p>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => onToggleTheme(true)}
              className={`p-4 rounded-2xl border text-left transition flex items-center gap-3.5 ${
                isDark
                  ? 'bg-brand-500/15 border-brand-400 shadow-sm'
                  : 'bg-oled-card border-oled-border hover:border-zinc-500'
              }`}
            >
              <div className="w-11 h-11 rounded-xl bg-[#09090b] border border-zinc-700 flex items-center justify-center text-brand-400 flex-shrink-0">
                <Moon className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-white flex items-center gap-2">
                  <span>Dark Mode (OLED)</span>
                  {isDark && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-500 text-white font-semibold">
                      Active
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-oled-muted mt-0.5">
                  True dark surfaces designed for late-night studying &amp; AMOLED battery savings.
                </p>
              </div>
            </button>

            <button
              type="button"
              onClick={() => onToggleTheme(false)}
              className={`p-4 rounded-2xl border text-left transition flex items-center gap-3.5 ${
                !isDark
                  ? 'bg-brand-500/15 border-brand-500 shadow-sm'
                  : 'bg-oled-card border-oled-border hover:border-zinc-500'
              }`}
            >
              <div className="w-11 h-11 rounded-xl bg-white border border-slate-300 flex items-center justify-center text-amber-500 flex-shrink-0">
                <Sun className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-sm font-bold text-white flex items-center gap-2">
                  <span>Light Mode</span>
                  {!isDark && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-brand-500 text-white font-semibold">
                      Active
                    </span>
                  )}
                </div>
                <p className="text-[11px] text-oled-muted mt-0.5">
                  Bright paper-friendly workspace for daylight reading and classroom note-taking.
                </p>
              </div>
            </button>
          </div>

          {onToggleFullscreen && (
            <div className="pt-3 border-t border-oled-border flex flex-wrap items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white flex items-center gap-2">
                  {isFullscreen ? (
                    <Minimize2 className="w-4 h-4 text-brand-400" />
                  ) : (
                    <Maximize2 className="w-4 h-4 text-brand-400" />
                  )}
                  <span>Immersive Fullscreen Mode</span>
                </div>
                <p className="text-[11px] text-oled-muted mt-0.5">
                  Hide the device status bar and bottom navigation/taskbar for distraction-free studying.
                  {!fullscreenSupported && ' Install StudyFey to Home Screen on iPadOS for full-screen launch.'}
                </p>
              </div>
              <button
                type="button"
                disabled={!fullscreenSupported}
                onClick={() => void onToggleFullscreen()}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl text-xs font-semibold border transition disabled:opacity-40 ${
                  isFullscreen
                    ? 'bg-brand-500 text-white border-brand-400 hover:bg-brand-600'
                    : 'bg-oled-card text-zinc-200 border-oled-border hover:border-brand-500/50 hover:text-white'
                }`}
              >
                {isFullscreen ? (
                  <>
                    <Minimize2 className="w-3.5 h-3.5" />
                    <span>Exit Fullscreen</span>
                  </>
                ) : (
                  <>
                    <Maximize2 className="w-3.5 h-3.5" />
                    <span>Enter Fullscreen</span>
                  </>
                )}
              </button>
            </div>
          )}
        </section>

        {/* Section 2: Master AI Toggle & Feynman AI Assistant */}
        <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <Sparkles className="w-4 h-4 text-accent-400" />
                <span>AI Features &amp; Feynman Assistant</span>
              </h2>
              <p className="text-xs text-oled-muted mt-0.5">
                Turn all AI features ON or OFF globally, or choose Local Ollama, BYOK API keys, or External AI apps.
              </p>
            </div>

            <button
              type="button"
              onClick={() => {
                const nextEnabled = !feynmanPrefs.aiEnabled;
                const next = saveFeynmanAiPreferences({ aiEnabled: nextEnabled });
                setFeynmanPrefs(next);
                setStatusMessage({
                  text: nextEnabled
                    ? 'All AI features enabled across StudyFey.'
                    : 'All AI features turned OFF — running 100% manual offline.',
                  type: 'success',
                });
              }}
              aria-pressed={feynmanPrefs.aiEnabled}
              className={`px-4 py-2 rounded-xl border text-xs font-bold transition flex items-center gap-2 ${
                feynmanPrefs.aiEnabled
                  ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-400 hover:bg-emerald-500/30'
                  : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
              }`}
            >
              <span
                className={`w-2.5 h-2.5 rounded-full ${
                  feynmanPrefs.aiEnabled ? 'bg-emerald-400' : 'bg-zinc-500'
                }`}
              />
              <span>{feynmanPrefs.aiEnabled ? 'AI Features: ON' : 'AI Features: OFF'}</span>
            </button>
          </div>

          {!feynmanPrefs.aiEnabled ? (
            <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border text-xs text-oled-muted leading-relaxed">
              All AI prompts, entry modals, and AI assistant buttons are hidden across StudyFey. Switch <strong className="text-white">AI Features: ON</strong> anytime to restore your saved provider settings.
            </div>
          ) : (
            <div className="space-y-3 pt-1">
              <div className="flex items-center justify-between">
                <span className="text-[11px] font-bold uppercase tracking-wider text-oled-muted">
                  Preferred Feynman AI Mode
                </span>
                <button
                  type="button"
                  onClick={() => {
                    const next = saveFeynmanAiPreferences({ preferredMode: null });
                    setFeynmanPrefs(next);
                    setStatusMessage({
                      text: 'Feynman AI prompt reset to Ask on Entry.',
                      type: 'success',
                    });
                  }}
                  className="text-xs text-brand-400 hover:underline font-medium"
                >
                  Reset to Ask on Entry
                </button>
              </div>

              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                {(
                  [
                    { id: 'ollama', label: 'Local AI (Ollama)' },
                    { id: 'byok', label: 'BYOK API Key' },
                    { id: 'external', label: 'External Apps' },
                    { id: 'manual', label: 'Offline / Manual' },
                  ] as Array<{ id: FeynmanAiMode; label: string }>
                ).map((opt) => {
                  const active = feynmanPrefs.preferredMode === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        const next = saveFeynmanAiPreferences({ preferredMode: opt.id });
                        setFeynmanPrefs(next);
                      }}
                      className={`px-3 py-2.5 rounded-xl border text-xs font-medium transition ${
                        active
                          ? 'bg-accent-500/20 border-accent-400 text-accent-300 font-semibold'
                          : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              {feynmanPrefs.preferredMode === 'ollama' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 pt-1">
                  <div>
                    <label className="text-[11px] text-oled-muted block mb-1">
                      Ollama Endpoint
                    </label>
                    <input
                      type="url"
                      value={feynmanPrefs.ollamaEndpoint}
                      onChange={(e) =>
                        setFeynmanPrefs(
                          saveFeynmanAiPreferences({ ollamaEndpoint: e.target.value })
                        )
                      }
                      placeholder="http://localhost:11434"
                      className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-accent-400"
                    />
                  </div>
                  <div>
                    <label className="text-[11px] text-oled-muted block mb-1">Model Name</label>
                    <input
                      type="text"
                      value={feynmanPrefs.ollamaModel}
                      onChange={(e) =>
                        setFeynmanPrefs(
                          saveFeynmanAiPreferences({ ollamaModel: e.target.value })
                        )
                      }
                      placeholder="qwen2.5:7b"
                      className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-accent-400"
                    />
                  </div>
                </div>
              )}

              {feynmanPrefs.preferredMode === 'byok' && (
                <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 pt-1">
                  <div>
                    <label className="text-[11px] text-oled-muted block mb-1">Provider</label>
                    <select
                      value={feynmanPrefs.byokProvider}
                      onChange={(e) =>
                        setFeynmanPrefs(
                          saveFeynmanAiPreferences({
                            byokProvider: e.target.value as FeynmanByokProvider,
                          })
                        )
                      }
                      className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
                    >
                      <option value="gemini">Google Gemini</option>
                      <option value="claude">Anthropic Claude</option>
                      <option value="openai">OpenAI</option>
                    </select>
                  </div>
                  <div className="sm:col-span-2">
                    <label className="text-[11px] text-oled-muted block mb-1">
                      Local API Key (stored only in your browser)
                    </label>
                    <input
                      type="password"
                      value={
                        feynmanPrefs.byokProvider === 'gemini'
                          ? feynmanPrefs.geminiApiKey
                          : feynmanPrefs.byokProvider === 'claude'
                          ? feynmanPrefs.claudeApiKey
                          : feynmanPrefs.openaiApiKey
                      }
                      onChange={(e) =>
                        setFeynmanPrefs(
                          saveFeynmanAiPreferences(
                            feynmanPrefs.byokProvider === 'gemini'
                              ? { geminiApiKey: e.target.value }
                              : feynmanPrefs.byokProvider === 'claude'
                              ? { claudeApiKey: e.target.value }
                              : { openaiApiKey: e.target.value }
                          )
                        )
                      }
                      placeholder={
                        feynmanPrefs.byokProvider === 'gemini'
                          ? 'Paste Gemini API key...'
                          : feynmanPrefs.byokProvider === 'claude'
                          ? 'Paste Claude API key...'
                          : 'Paste OpenAI API key...'
                      }
                      className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs font-mono text-white focus:outline-none focus:border-brand-500"
                    />
                  </div>
                </div>
              )}
            </div>
          )}
        </section>

        {/* Section 3: Notes / Stylus & New Note Defaults */}
        <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-sm font-bold text-white flex items-center gap-2">
                <PenTool className="w-4 h-4 text-brand-400" />
                <span>Notes / Stylus Defaults</span>
              </h2>
              <p className="text-xs text-oled-muted mt-0.5">
                Configure default paper theme, canvas style, zoom ergonomics, and palm rejection.
              </p>
            </div>

            <button
              type="button"
              onClick={handleToggleStylusOnly}
              aria-pressed={stylusOnly}
              className={`px-3.5 py-1.5 rounded-xl border text-xs font-semibold transition flex items-center gap-1.5 ${
                stylusOnly
                  ? 'bg-emerald-500/15 border-emerald-500/50 text-emerald-400'
                  : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
              }`}
            >
              <Tablet className="w-3.5 h-3.5" />
              <span>Stylus-Only Palm Rejection: {stylusOnly ? 'ON' : 'OFF'}</span>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <button
              type="button"
              onClick={() => updateDefaults({ canvasMode: 'paged' })}
              className={`p-3.5 rounded-xl border text-left flex items-center gap-3 transition ${
                noteDefaults.canvasMode === 'paged'
                  ? 'bg-brand-500/15 border-brand-400'
                  : 'bg-oled-card border-oled-border hover:border-zinc-500'
              }`}
            >
              <FileText className="w-5 h-5 text-brand-400 flex-shrink-0" />
              <div>
                <div className="text-xs font-bold text-white">Default: Normal Paged Notes</div>
                <div className="text-[11px] text-oled-muted">
                  Discrete pages (A4, Letter, Wide) for structured handwritten notebooks
                </div>
              </div>
            </button>

            <button
              type="button"
              onClick={() => updateDefaults({ canvasMode: 'infinite' })}
              className={`p-3.5 rounded-xl border text-left flex items-center gap-3 transition ${
                noteDefaults.canvasMode === 'infinite'
                  ? 'bg-accent-500/15 border-accent-400'
                  : 'bg-oled-card border-oled-border hover:border-zinc-500'
              }`}
            >
              <InfinityIcon className="w-5 h-5 text-accent-400 flex-shrink-0" />
              <div>
                <div className="text-xs font-bold text-white">Default: Infinite Canvas</div>
                <div className="text-[11px] text-oled-muted">
                  Boundless pan &amp; zoom whiteboard for diagrams &amp; equations
                </div>
              </div>
            </button>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
                Paper Template
              </label>
              <select
                value={noteDefaults.paperType}
                onChange={(e) =>
                  updateDefaults({ paperType: e.target.value as NotePaperType })
                }
                className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
              >
                <option value="grid">Grid</option>
                <option value="lined">Lined</option>
                <option value="dotted">Dotted</option>
                <option value="blank">Blank</option>
              </select>
            </div>

            <div>
              <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
                Page Size
              </label>
              <select
                value={noteDefaults.pageSize}
                onChange={(e) =>
                  updateDefaults({ pageSize: e.target.value as NotePageSize })
                }
                className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500"
              >
                {(Object.keys(PAGE_DIMENSIONS) as NotePageSize[]).map((key) => (
                  <option key={key} value={key}>
                    {PAGE_DIMENSIONS[key].label}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Default Paper Theme (Dark #14161A, Light #FFFFFF, Sepia #F4ECD8) */}
          <div className="space-y-2">
            <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block">
              Default Paper Theme (Independent of App Theme)
            </label>
            <div className="grid grid-cols-3 gap-2.5">
              {PAPER_THEME_LIST.map((theme) => {
                const isActive = normalizePaperTheme(noteDefaults.pageBackground) === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => updateDefaults({ pageBackground: theme.storedValue })}
                    className={`flex items-center gap-2.5 p-3 rounded-xl border text-left transition ${
                      isActive
                        ? 'bg-brand-500/15 border-brand-400 text-white'
                        : 'bg-oled-card border-oled-border text-oled-muted hover:border-zinc-500'
                    }`}
                  >
                    <span
                      className="w-7 h-7 rounded-lg border flex-shrink-0 shadow-inner flex items-center justify-center"
                      style={{
                        backgroundColor: theme.fill,
                        borderColor: theme.border,
                      }}
                    >
                      <span
                        className="text-[10px] font-bold"
                        style={{ color: theme.isLightSurface ? '#18181b' : '#fafafa' }}
                      >
                        Aa
                      </span>
                    </span>
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-white truncate">{theme.label}</div>
                      <div className="text-[10px] font-mono text-oled-muted">{theme.fill}</div>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Stylus Ergonomics & Readability Switches */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3 pt-1">
            {/* Center-Lock Zoom Toggle */}
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-oled-card border border-oled-border">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">
                  Keep Note Centered While Zooming
                </div>
                <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                  Locks page horizontal center during pinch-to-zoom and zoom buttons while allowing vertical scrolling.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={centerLockZoom}
                aria-label="Keep Note Centered While Zooming"
                onClick={handleToggleCenterLockZoom}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                  centerLockZoom ? 'bg-brand-500' : 'bg-zinc-600'
                }`}
              >
                <span
                  className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
                  style={{
                    transform: centerLockZoom ? 'translateX(22px)' : 'translateX(4px)',
                  }}
                />
              </button>
            </div>

            {/* Auto-invert default black/white ink toggle */}
            <div className="flex items-center justify-between gap-3 p-3.5 rounded-xl bg-oled-card border border-oled-border">
              <div className="min-w-0">
                <div className="text-xs font-bold text-white">
                  Auto-invert default black/white ink for readability
                </div>
                <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                  Non-destructively adapts black/white ink when switching Dark, Light, or Sepia paper while keeping custom colors unchanged.
                </p>
              </div>
              <button
                type="button"
                role="switch"
                aria-checked={autoInvertInk}
                aria-label="Auto-invert default black/white ink for readability"
                onClick={handleToggleAutoInvertInk}
                className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
                  autoInvertInk ? 'bg-brand-500' : 'bg-zinc-600'
                }`}
              >
                <span
                  className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
                  style={{
                    transform: autoInvertInk ? 'translateX(22px)' : 'translateX(4px)',
                  }}
                />
              </button>
            </div>
          </div>
        </section>

        {/* Section 3A: Stylus & Handwriting (Low-Latency Pressure, Stabilization, Beautification + Live Test Pad) */}
        <StylusSettingsSection />

        {/* Section 3B: Book & Document Navigation Modes (Books vs. Notes) */}
        <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <BookOpen className="w-4 h-4 text-brand-400" />
              <span>Books &amp; Notes Page Navigation</span>
            </h2>
            <p className="text-xs text-oled-muted mt-0.5 leading-relaxed">
              Choose how pages move in the Books reader versus Notes (written notebooks, typed notes, and imported PDF/EPUB pages).
            </p>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            {/* Books Section Navigation Mode (Default: Side Scrolling) */}
            <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">Books Library Mode</span>
                <span className="text-[10px] font-mono text-brand-400 bg-brand-500/10 border border-brand-500/25 px-2 py-0.5 rounded-full">
                  Default: Side Scrolling
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'horizontal',
                      label: 'Side Scrolling',
                      desc: 'Swipe left & right',
                      icon: ArrowLeftRight,
                    },
                    {
                      id: 'vertical',
                      label: 'Scroll Down',
                      desc: 'Continuous stack',
                      icon: ArrowUpDown,
                    },
                    {
                      id: 'floating',
                      label: 'Floating Bar',
                      desc: 'Top back / next pill',
                      icon: PanelTop,
                    },
                  ] as Array<{
                    id: BookNavMode;
                    label: string;
                    desc: string;
                    icon: React.ComponentType<{ className?: string }>;
                  }>
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = bookNavSettings.booksNavMode === opt.id;
                  return (
                    <button
                      key={`books-nav-${opt.id}`}
                      type="button"
                      onClick={() => updateBookNav({ booksNavMode: opt.id })}
                      className={`p-2.5 rounded-xl border text-left transition flex flex-col gap-1 ${
                        active
                          ? 'bg-brand-500/15 border-brand-400 text-white'
                          : 'bg-oled-panel border-oled-border text-oled-muted hover:border-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 ${active ? 'text-brand-400' : 'text-oled-muted'}`}
                      />
                      <span className="text-[11px] font-bold leading-tight">{opt.label}</span>
                      <span className="text-[10px] opacity-75 leading-tight">{opt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Notes Section Navigation Mode (Default: Scroll Down) */}
            <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-2.5">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-bold text-white">Notes Mode (All Notes)</span>
                <span className="text-[10px] font-mono text-emerald-400 bg-emerald-500/10 border border-emerald-500/25 px-2 py-0.5 rounded-full">
                  Default: Scroll Down
                </span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {(
                  [
                    {
                      id: 'vertical',
                      label: 'Scroll Down',
                      desc: 'Continuous stack',
                      icon: ArrowUpDown,
                    },
                    {
                      id: 'horizontal',
                      label: 'Side Scrolling',
                      desc: 'Swipe left & right',
                      icon: ArrowLeftRight,
                    },
                    {
                      id: 'floating',
                      label: 'Floating Bar',
                      desc: 'Top back / next pill',
                      icon: PanelTop,
                    },
                  ] as Array<{
                    id: BookNavMode;
                    label: string;
                    desc: string;
                    icon: React.ComponentType<{ className?: string }>;
                  }>
                ).map((opt) => {
                  const Icon = opt.icon;
                  const active = bookNavSettings.notesNavMode === opt.id;
                  return (
                    <button
                      key={`notes-nav-${opt.id}`}
                      type="button"
                      onClick={() => updateBookNav({ notesNavMode: opt.id })}
                      className={`p-2.5 rounded-xl border text-left transition flex flex-col gap-1 ${
                        active
                          ? 'bg-emerald-500/15 border-emerald-400 text-white'
                          : 'bg-oled-panel border-oled-border text-oled-muted hover:border-zinc-500 hover:text-zinc-200'
                      }`}
                    >
                      <Icon
                        className={`w-4 h-4 ${active ? 'text-emerald-400' : 'text-oled-muted'}`}
                      />
                      <span className="text-[11px] font-bold leading-tight">{opt.label}</span>
                      <span className="text-[10px] opacity-75 leading-tight">{opt.desc}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        </section>

        {/* Section 3B-2: Flashcards & FSRS Spaced Repetition */}
        <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Layers className="w-4 h-4 text-accent-400" />
              <span>Flashcards &amp; FSRS Spaced Repetition</span>
            </h2>
            <p className="text-xs text-oled-muted mt-0.5 leading-relaxed">
              Tune FSRS target retention (80%–97%) and daily new card pacing across all decks.
            </p>
          </div>
          <FsrsSettingsControls compact />
        </section>

        {/* Section 3C: Automatic Rolling Local Backups & Safe Restore (Backup & Data Safety) */}
        <VaultBackupSection
          onStatusMessage={(msg) => setStatusMessage(msg)}
          onVaultRestored={() => void loadStats()}
        />

        {/* Section 4: Multi-Format File Import & Vault Portability */}
        <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4">
          <div>
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <Database className="w-4 h-4 text-brand-400" />
              <span>File Import, Export &amp; Vault Backup</span>
            </h2>
            <p className="text-xs text-oled-muted mt-0.5 leading-relaxed">
              Import <code className="text-brand-400">.apkg</code>, <code className="text-brand-400">.colpkg</code>, <code className="text-brand-400">.tsv</code>, <code className="text-brand-400">.csv</code>, <code className="text-brand-400">.pdf</code>, <code className="text-brand-400">.epub</code>, <code className="text-brand-400">.md</code>, <code className="text-brand-400">.txt</code>, or <code className="text-brand-400">.json</code> files directly into StudyFey, or export your entire offline vault as <code className="text-brand-400">.zip</code> or <code className="text-brand-400">.fey</code>.
            </p>
          </div>

          <input
            ref={docImportInputRef}
            type="file"
            accept={IMPORT_FILE_ACCEPT}
            onChange={handleImportAnyFile}
            className="sr-only"
          />
          <input
            ref={vaultRestoreInputRef}
            type="file"
            accept=".fey,.json,application/json"
            onChange={handleImportVault}
            className="sr-only"
          />

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <button
              type="button"
              onClick={() => void triggerDocumentImport()}
              className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-accent-500 hover:bg-accent-600 text-white font-semibold text-xs cursor-pointer transition shadow-sm"
            >
              <FileUp className="w-4 h-4" />
              <span>Import Deck / PDF / Docs</span>
            </button>

            <button
              type="button"
              onClick={handleExportVaultZip}
              className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-semibold text-xs transition shadow-sm"
            >
              <Archive className="w-4 h-4" />
              <span>Export Full Vault (.zip)</span>
            </button>

            <button
              type="button"
              onClick={handleExportVault}
              className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-white font-semibold text-xs transition"
            >
              <Download className="w-4 h-4 text-brand-400" />
              <span>Export Vault (.fey)</span>
            </button>

            <button
              type="button"
              onClick={() => void triggerVaultRestore()}
              className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-white font-semibold text-xs cursor-pointer transition"
            >
              <Upload className="w-4 h-4 text-brand-400" />
              <span>Restore Vault (.fey / .json)</span>
            </button>
          </div>

          {/* Individual Data Exports: Notes (Typed + Written), Tasks, Flashcards, and Books */}
          <div className="pt-4 border-t border-oled-border space-y-3">
            <div>
              <h3 className="text-xs font-bold uppercase tracking-wider text-oled-muted">
                Export Individual Study Data
              </h3>
              <p className="text-[11px] text-oled-muted mt-0.5">
                Export typed &amp; handwritten notes, tasks, FSRS flashcards, or books with highlights directly to your device.
              </p>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5">
              {/* Notes (Typed + Written) */}
              <div className="p-3 rounded-xl bg-oled-card border border-oled-border space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <FileText className="w-3.5 h-3.5 text-brand-400" />
                  <span>Notes (Typed + Ink)</span>
                </div>
                <button
                  type="button"
                  onClick={() => void runCategoryExport('All Notes Archive (.zip)', () => exportAllNotesAsZip())}
                  className="w-full px-3 py-2 rounded-lg bg-brand-500/15 hover:bg-brand-500/25 border border-brand-500/30 text-brand-300 text-xs font-semibold transition"
                >
                  Export All Notes (.zip)
                </button>
              </div>

              {/* Tasks */}
              <div className="p-3 rounded-xl bg-oled-card border border-oled-border space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Tasks</span>
                </div>
                <div className="grid grid-cols-3 gap-1.5">
                  <button
                    type="button"
                    onClick={() => void runCategoryExport('Tasks (.json)', () => exportTasksAsJson())}
                    className="px-2 py-2 rounded-lg bg-oled-panel hover:bg-oled-hover border border-oled-border text-zinc-200 text-[11px] font-semibold transition"
                  >
                    .json
                  </button>
                  <button
                    type="button"
                    onClick={() => void runCategoryExport('Tasks (.csv)', () => exportTasksAsCsv())}
                    className="px-2 py-2 rounded-lg bg-oled-panel hover:bg-oled-hover border border-oled-border text-zinc-200 text-[11px] font-semibold transition"
                  >
                    .csv
                  </button>
                  <button
                    type="button"
                    onClick={() => void runCategoryExport('Tasks (.md)', () => exportTasksAsMarkdown())}
                    className="px-2 py-2 rounded-lg bg-oled-panel hover:bg-oled-hover border border-oled-border text-zinc-200 text-[11px] font-semibold transition"
                  >
                    .md
                  </button>
                </div>
              </div>

              {/* Flashcards */}
              <div className="p-3 rounded-xl bg-oled-card border border-oled-border space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <Layers className="w-3.5 h-3.5 text-accent-400" />
                  <span>Flashcards</span>
                </div>
                <div className="grid grid-cols-2 gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      void runCategoryExport('Anki Package (.apkg)', async () => {
                        const [allDecks, allCards] = await Promise.all([
                          db.decks.toArray(),
                          db.cards.toArray(),
                        ]);
                        return exportAllDecksAsAnkiApkg(allDecks, allCards);
                      })
                    }
                    className="px-2 py-2 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 text-[11px] font-semibold transition"
                  >
                    .apkg
                  </button>
                  <button
                    type="button"
                    onClick={() => void runCategoryExport('Flashcards (.tsv)', () => exportFlashcardsAsTsv())}
                    className="px-2 py-2 rounded-lg bg-oled-panel hover:bg-oled-hover border border-oled-border text-zinc-200 text-[11px] font-semibold transition"
                  >
                    .tsv
                  </button>
                  <button
                    type="button"
                    onClick={() => void runCategoryExport('Flashcards (.csv)', () => exportFlashcardsAsCsv())}
                    className="px-2 py-2 rounded-lg bg-oled-panel hover:bg-oled-hover border border-oled-border text-zinc-200 text-[11px] font-semibold transition"
                  >
                    .csv
                  </button>
                  <button
                    type="button"
                    onClick={() => void runCategoryExport('Flashcards (.json)', () => exportFlashcardsAsJson())}
                    className="px-2 py-2 rounded-lg bg-oled-panel hover:bg-oled-hover border border-oled-border text-zinc-200 text-[11px] font-semibold transition"
                  >
                    .json
                  </button>
                </div>
              </div>

              {/* Books */}
              <div className="p-3 rounded-xl bg-oled-card border border-oled-border space-y-2">
                <div className="flex items-center gap-1.5 text-xs font-bold text-white">
                  <BookOpen className="w-3.5 h-3.5 text-amber-400" />
                  <span>Books &amp; Highlights</span>
                </div>
                <button
                  type="button"
                  onClick={() => void runCategoryExport('All Books & Highlights (.zip)', () => exportAllBooksAsZip())}
                  className="w-full px-3 py-2 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/30 text-amber-300 text-xs font-semibold transition"
                >
                  Export All Books (.zip)
                </button>
              </div>
            </div>
          </div>
        </section>

        {/* Section 5: Vault Contents & Diagnostics */}
        <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4">
          <div className="flex items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-white flex items-center gap-2">
              <HardDrive className="w-4 h-4 text-emerald-400" />
              <span>Local IndexedDB Vault Diagnostics</span>
            </h2>
            <div className="flex items-center gap-2">
              <span className="px-2 py-0.5 rounded-md bg-oled-card border border-oled-border text-[10px] font-mono text-zinc-400">
                Schema v{APP_SCHEMA_VERSION}
              </span>
              <span className="text-xs text-oled-muted font-mono">{storageUsage}</span>
            </div>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-6 gap-2.5">
            {[
              { label: 'Notes', value: stats.notes },
              { label: 'Mind Nodes', value: stats.nodes },
              { label: 'Flashcards', value: stats.cards },
              { label: 'Tasks', value: stats.tasks },
              { label: 'Books', value: stats.books },
              { label: 'Feynman', value: stats.sessions },
            ].map((item) => (
              <div
                key={item.label}
                className="bg-oled-card p-3 rounded-xl border border-oled-border text-center"
              >
                <span className="text-lg font-extrabold text-white block">{item.value}</span>
                <span className="text-[10px] text-oled-muted uppercase tracking-wider">
                  {item.label}
                </span>
              </div>
            ))}
          </div>

          <div className="pt-3 border-t border-oled-border flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1">
              <p className="text-xs font-semibold text-white">Starter Sample Content Cleanup</p>
              <p className="text-[11px] text-oled-muted leading-relaxed">
                Remove all built-in sample notes, flashcards, decks, mind maps, books, tasks, and Feynman sessions without affecting your own files.
              </p>
            </div>
            <button
              type="button"
              onClick={handleDeleteAllSampleData}
              className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-amber-500/15 hover:bg-amber-500/25 border border-amber-500/35 text-amber-300 font-semibold text-xs transition flex-shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete All Sample Content</span>
            </button>
          </div>

          <div className="pt-3 border-t border-oled-border flex flex-wrap items-center justify-between gap-3">
            <p className="text-[11px] text-oled-muted">
              Tip: You can export any individual note as <strong>.pdf</strong>, <strong>.epub</strong>, <strong>.md</strong>, <strong>.txt</strong>, <strong>.html</strong>, or <strong>.fey</strong> from the Files workspace header.
            </p>
            <button
              type="button"
              onClick={handleResetToSampleData}
              className="text-xs text-red-400 hover:text-red-300 hover:underline flex items-center gap-1.5 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Reset to Starter Sample Content
            </button>
          </div>
        </section>
      </div>
    </div>
  );
};
