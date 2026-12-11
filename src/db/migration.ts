import { db } from './index';
import { seedDatabaseIfEmpty } from './seed';
import { DEFAULT_FEYNMAN_AI_PREFS, loadFeynmanAiPreferences, saveFeynmanAiPreferences } from '../utils/feynmanAi';
import { loadNoteDefaults, saveNoteDefaults } from '../utils/noteDefaults';
import { isAndroidNativeBridgeAvailable, saveBlobToDevice } from '../utils/nativeBridge';
import { syncNoteH1TitlesAndDeduplicateEmpty } from '../utils/noteTitleSync';
import type { Book, FeynmanSession, Flashcard, MindNode, Note, Task } from '../types';

export const APP_SCHEMA_VERSION = 4;
export const SCHEMA_VERSION_KEY = 'app_schema_version';

export interface StartupMigrationReport {
  previousVersion: number;
  currentVersion: number;
  migrated: boolean;
  cachesCleared: boolean;
  migratedNotesCount: number;
}

export function isRunningInsideNativeWebView(): boolean {
  if (typeof window === 'undefined') return false;
  if (isAndroidNativeBridgeAvailable()) return true;
  const host = window.location.hostname || '';
  const proto = window.location.protocol || '';
  const ua = typeof navigator !== 'undefined' ? navigator.userAgent || '' : '';
  return (
    host === 'appassets.androidplatform.net' ||
    proto === 'file:' ||
    proto === 'capacitor:' ||
    ua.includes('; wv)') ||
    Boolean((window as unknown as { Capacitor?: unknown }).Capacitor)
  );
}

/**
 * Unregisters any Service Worker inside Android/Capacitor WebViews (where assets are already
 * bundled locally in the APK) and clears CacheStorage whenever the schema version changes.
 */
export async function clearStaleCachesAndServiceWorkers(schemaChanged: boolean): Promise<boolean> {
  let cleared = false;
  const inWebView = isRunningInsideNativeWebView();

  try {
    if (inWebView && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      const registrations = await navigator.serviceWorker.getRegistrations();
      if (registrations.length > 0) {
        await Promise.all(registrations.map((reg) => reg.unregister().catch(() => false)));
        cleared = true;
      }
    }
  } catch (err) {
    console.warn('Service worker unregister warning:', err);
  }

  try {
    if ((schemaChanged || inWebView) && typeof caches !== 'undefined' && typeof caches.keys === 'function') {
      const keys = await caches.keys();
      if (keys.length > 0) {
        await Promise.all(keys.map((key) => caches.delete(key).catch(() => false)));
        cleared = true;
      }
    }
  } catch (err) {
    console.warn('CacheStorage cleanup warning:', err);
  }

  return cleared;
}

/**
 * Non-destructively ensures required localStorage preference keys exist with valid defaults.
 */
function ensureLocalStorageDefaults(): void {
  if (typeof localStorage === 'undefined') return;

  try {
    const savedTheme = localStorage.getItem('studyfey_theme');
    if (savedTheme !== 'dark' && savedTheme !== 'light') {
      localStorage.setItem('studyfey_theme', 'dark');
    }
  } catch {
    // ignore
  }

  try {
    const currentAi = loadFeynmanAiPreferences();
    saveFeynmanAiPreferences({
      ...DEFAULT_FEYNMAN_AI_PREFS,
      ...currentAi,
      aiEnabled: typeof currentAi.aiEnabled === 'boolean' ? currentAi.aiEnabled : true,
    });
  } catch {
    // ignore
  }

  try {
    const noteDefaults = loadNoteDefaults();
    saveNoteDefaults({
      canvasMode: noteDefaults.canvasMode === 'paged' ? 'paged' : 'infinite',
      paperType: noteDefaults.paperType || 'grid',
      pageSize: noteDefaults.pageSize || 'a4',
      pageBackground: noteDefaults.pageBackground || 'dark',
      initialPageCount: Math.max(1, Number(noteDefaults.initialPageCount) || 1),
    });
  } catch {
    // ignore
  }
}

/**
 * Merges missing default properties onto existing IndexedDB records from older app versions
 * without ever deleting or overwriting user data.
 */
async function mergeMissingDefaultsIntoExistingRecords(): Promise<number> {
  const now = Date.now();
  let migratedNotesCount = 0;

  // 1. Notes: ensure canvasMode, paperType, pageCount, pageSize, pageBackground, tags, content, title
  const allNotes = await db.notes.toArray();
  const updatedNotes: Note[] = [];
  for (const note of allNotes) {
    const needsUpdate =
      !note.canvasMode ||
      !note.paperType ||
      !note.pageSize ||
      !note.pageBackground ||
      typeof note.pageCount !== 'number' ||
      note.pageCount < 1 ||
      !Array.isArray(note.tags) ||
      typeof note.content !== 'string' ||
      typeof note.title !== 'string';

    if (needsUpdate) {
      updatedNotes.push({
        ...note,
        title: typeof note.title === 'string' ? note.title : 'Untitled Note',
        content: typeof note.content === 'string' ? note.content : '',
        paperType: note.paperType || 'grid',
        canvasMode: note.canvasMode === 'paged' ? 'paged' : 'infinite',
        pageCount: typeof note.pageCount === 'number' && note.pageCount >= 1 ? note.pageCount : 1,
        pageSize: note.pageSize || 'a4',
        pageBackground: note.pageBackground || 'dark',
        tags: Array.isArray(note.tags) ? note.tags : [],
        hideTapeRegions: Array.isArray(note.hideTapeRegions) ? note.hideTapeRegions : [],
        attachments: Array.isArray(note.attachments) ? note.attachments : [],
        createdAt: typeof note.createdAt === 'number' ? note.createdAt : now,
        updatedAt: typeof note.updatedAt === 'number' ? note.updatedAt : now,
      });
    }
  }
  if (updatedNotes.length > 0) {
    await db.notes.bulkPut(updatedNotes);
    migratedNotesCount = updatedNotes.length;
  }

  // 2. Flashcards: ensure valid SM-2 fields (minimum ease factor 1.30)
  const allCards = await db.cards.toArray();
  const updatedCards: Flashcard[] = [];
  for (const card of allCards) {
    const needsUpdate =
      typeof card.efactor !== 'number' ||
      Number.isNaN(card.efactor) ||
      card.efactor < 1.3 ||
      typeof card.interval !== 'number' ||
      typeof card.repetition !== 'number' ||
      typeof card.dueDate !== 'number';
    if (needsUpdate) {
      updatedCards.push({
        ...card,
        efactor:
          typeof card.efactor === 'number' && !Number.isNaN(card.efactor)
            ? Math.max(1.3, card.efactor)
            : 2.5,
        interval: typeof card.interval === 'number' && card.interval >= 0 ? card.interval : 1,
        repetition: typeof card.repetition === 'number' && card.repetition >= 0 ? card.repetition : 0,
        dueDate: typeof card.dueDate === 'number' ? card.dueDate : now,
      });
    }
  }
  if (updatedCards.length > 0) {
    await db.cards.bulkPut(updatedCards);
  }

  // 3. Books: ensure highlights, bookmarks, progress, and page counts exist
  const allBooks = await db.books.toArray();
  const updatedBooks: Book[] = [];
  for (const book of allBooks) {
    const needsUpdate =
      !Array.isArray(book.highlights) ||
      !Array.isArray(book.bookmarks) ||
      typeof book.progress !== 'number' ||
      typeof book.currentPage !== 'number' ||
      typeof book.totalPages !== 'number';
    if (needsUpdate) {
      updatedBooks.push({
        ...book,
        highlights: Array.isArray(book.highlights) ? book.highlights : [],
        bookmarks: Array.isArray(book.bookmarks) ? book.bookmarks : [],
        progress: typeof book.progress === 'number' ? book.progress : 0,
        currentPage: typeof book.currentPage === 'number' && book.currentPage >= 1 ? book.currentPage : 1,
        totalPages: typeof book.totalPages === 'number' && book.totalPages >= 1 ? book.totalPages : 1,
      });
    }
  }
  if (updatedBooks.length > 0) {
    await db.books.bulkPut(updatedBooks);
  }

  // 4. Feynman sessions: ensure arrays and mastery tags exist
  const allSessions = await db.feynmanSessions.toArray();
  const updatedSessions: FeynmanSession[] = [];
  for (const sess of allSessions) {
    const needsUpdate =
      !Array.isArray(sess.gapNotes) ||
      !Array.isArray(sess.confusionPoints) ||
      typeof sess.explanation !== 'string';
    if (needsUpdate) {
      updatedSessions.push({
        ...sess,
        explanation: typeof sess.explanation === 'string' ? sess.explanation : '',
        gapNotes: Array.isArray(sess.gapNotes) ? sess.gapNotes : [],
        confusionPoints: Array.isArray(sess.confusionPoints) ? sess.confusionPoints : [],
        simplifiedSummary: typeof sess.simplifiedSummary === 'string' ? sess.simplifiedSummary : '',
      });
    }
  }
  if (updatedSessions.length > 0) {
    await db.feynmanSessions.bulkPut(updatedSessions);
  }

  // 5. Tasks: ensure numeric order and safe defaults
  const allTasks = await db.tasks.toArray();
  const updatedTasks: Task[] = [];
  for (const task of allTasks) {
    const needsUpdate = typeof task.order !== 'number' || typeof task.createdAt !== 'number';
    if (needsUpdate) {
      updatedTasks.push({
        ...task,
        order: typeof task.order === 'number' ? task.order : 0,
        createdAt: typeof task.createdAt === 'number' ? task.createdAt : now,
      });
    }
  }
  if (updatedTasks.length > 0) {
    await db.tasks.bulkPut(updatedTasks);
  }

  // 6. MindNodes: ensure mastery & color
  const allNodes = await db.mindNodes.toArray();
  const updatedNodes: MindNode[] = [];
  for (const node of allNodes) {
    if (!node.mastery || !node.color) {
      updatedNodes.push({
        ...node,
        mastery: node.mastery || 'Reviewing',
        color: node.color || '#06b6d4',
      });
    }
  }
  if (updatedNodes.length > 0) {
    await db.mindNodes.bulkPut(updatedNodes);
  }

  return migratedNotesCount;
}

/**
 * Runs on every app boot before workspaces mount:
 * 1. Checks `app_schema_version` in localStorage.
 * 2. Purges stale CacheStorage entries and disables Service Workers inside Android WebView.
 * 3. Opens IndexedDB and merges missing default fields onto existing records non-destructively.
 * 4. Seeds starter content only when the vault is fresh and samples were not intentionally deleted.
 */
export async function runStartupMigration(): Promise<StartupMigrationReport> {
  const rawStored =
    typeof localStorage !== 'undefined' ? localStorage.getItem(SCHEMA_VERSION_KEY) : null;
  const parsed = rawStored ? Number.parseInt(rawStored, 10) : 0;
  const previousVersion = Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
  const schemaChanged = previousVersion !== APP_SCHEMA_VERSION;

  const cachesCleared = await clearStaleCachesAndServiceWorkers(schemaChanged);
  ensureLocalStorageDefaults();

  // Open IndexedDB explicitly so schema upgrades / corruption are caught cleanly here
  await db.open();

  let migratedNotesCount = 0;
  if (previousVersion < APP_SCHEMA_VERSION) {
    migratedNotesCount = await mergeMissingDefaultsIntoExistingRecords();
  }

  await seedDatabaseIfEmpty();
  try {
    await syncNoteH1TitlesAndDeduplicateEmpty();
  } catch (syncErr) {
    console.warn('Startup H1 title sync / deduplication warning:', syncErr);
  }
  try {
    const { seedBuiltInTemplatesIfNeeded } = await import('./mediaAndTemplatesDb');
    await seedBuiltInTemplatesIfNeeded();
  } catch (tplErr) {
    console.warn('Built-in template seeding warning:', tplErr);
  }

  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SCHEMA_VERSION_KEY, String(APP_SCHEMA_VERSION));
    }
  } catch {
    // ignore storage errors
  }

  return {
    previousVersion,
    currentVersion: APP_SCHEMA_VERSION,
    migrated: previousVersion < APP_SCHEMA_VERSION,
    cachesCleared,
    migratedNotesCount,
  };
}

/**
 * Recovery helper for the Startup Recovery Screen:
 * Attempts an emergency JSON backup of any readable tables, clears caches, resets StudyFeyDB, and reloads.
 */
export async function exportEmergencyAndResetDatabase(): Promise<void> {
  try {
    const backup = {
      folders: await db.folders.toArray().catch(() => []),
      taskFolders: await db.taskFolders.toArray().catch(() => []),
      notes: await db.notes.toArray().catch(() => []),
      strokes: await db.strokes.toArray().catch(() => []),
      mindNodes: await db.mindNodes.toArray().catch(() => []),
      mindEdges: await db.mindEdges.toArray().catch(() => []),
      books: await db.books.toArray().catch(() => []),
      decks: await db.decks.toArray().catch(() => []),
      cards: await db.cards.toArray().catch(() => []),
      tasks: await db.tasks.toArray().catch(() => []),
      feynmanSessions: await db.feynmanSessions.toArray().catch(() => []),
      exportedAt: new Date().toISOString(),
    };
    const total =
      backup.notes.length +
      backup.books.length +
      backup.cards.length +
      backup.tasks.length +
      backup.feynmanSessions.length;
    if (total > 0) {
      const blob = new Blob([JSON.stringify(backup, null, 2)], { type: 'application/json' });
      await saveBlobToDevice(blob, `studyfey-recovery-backup-${Date.now()}.json`);
    }
  } catch (err) {
    console.warn('Emergency backup skipped:', err);
  }

  await clearStaleCachesAndServiceWorkers(true);
  try {
    db.close();
  } catch {
    // ignore
  }
  await db.delete();
  try {
    localStorage.removeItem(SCHEMA_VERSION_KEY);
  } catch {
    // ignore
  }
  window.location.reload();
}
