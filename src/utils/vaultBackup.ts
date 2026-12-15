import { Capacitor, registerPlugin } from '@capacitor/core';
import { db } from '../db';
import { APP_SCHEMA_VERSION } from '../db/migration';
import {
  bulkPutFileBlobs,
  bulkPutPageAnnotations,
  bulkPutTemplates,
  listAllFileBlobs,
  listAllPageAnnotations,
  listAllTemplatesRaw,
} from '../db/mediaAndTemplatesDb';
import {
  bulkPutFlashcardMediaBlobs,
  listAllFlashcardMediaBlobs,
} from '../db/flashcardMediaDb';
import {
  bulkPutAttempts,
  bulkPutExams,
  listAllAttemptsRaw,
  listAllExamsRaw,
} from '../db/examsStore';
import {
  isAndroidNativeBridgeAvailable,
  saveBlobToDevice,
} from './nativeBridge';
import { restoreNotebookFromFey } from './feyBackup';
import { sanitizeFoldersHierarchy } from './folderTree';
import type {
  Book,
  Deck,
  Exam,
  ExamAttempt,
  FeynmanSession,
  FileBlobRecord,
  Flashcard,
  FlashcardMediaRecord,
  Folder,
  MindEdge,
  MindMapAttachment,
  MindNode,
  Note,
  NoteTemplate,
  PageAnnotationRecord,
  Stroke,
  Task,
  TaskFolder,
} from '../types';

export type AutoBackupFrequency = 'daily_or_close' | 'manual';

export interface AutoBackupSettings {
  autoBackupEnabled: boolean;
  frequency: AutoBackupFrequency;
  includeBinaries: boolean;
  lastBackupAt: number | null;
  lastBackupSizeBytes: number | null;
  lastBackupFileName: string | null;
  lastBackupLocation: string | null;
}

export interface RollingBackupMeta {
  fileName: string;
  sizeBytes: number;
  timestamp: number;
  location: string;
  source: 'capacitor' | 'android-bridge' | 'browser-cache';
}

export interface SerializedFileBlob {
  id: string;
  name: string;
  mimeType: string;
  size: number;
  createdAt: number;
  base64: string;
}

export interface StudyFeyVaultSnapshot {
  format: 'studyfey.vault.snapshot';
  version: 2;
  exportedAt: string;
  schemaVersion: number;
  includesBinaries: boolean;
  metadata: {
    folderCount?: number;
    noteCount: number;
    strokeCount: number;
    cardCount: number;
    deckCount: number;
    bookCount: number;
    examCount?: number;
    templateCount: number;
    pageAnnotationCount: number;
    taskCount: number;
    feynmanSessionCount: number;
    blobCount: number;
  };
  data: {
    folders: Folder[];
    taskFolders: TaskFolder[];
    notes: Note[];
    strokes: Stroke[];
    mindNodes: MindNode[];
    mindEdges: MindEdge[];
    books: Book[];
    decks: Deck[];
    cards: Flashcard[];
    tasks: Task[];
    feynmanSessions: FeynmanSession[];
    templates: NoteTemplate[];
    pageAnnotations: PageAnnotationRecord[];
    exams?: Exam[];
    examAttempts?: ExamAttempt[];
    fileBlobs?: SerializedFileBlob[];
    flashcardMediaBlobs?: SerializedFileBlob[];
  };
}

export interface ParsedBackupPreview {
  kind: 'vault-snapshot' | 'legacy-vault' | 'single-notebook';
  exportedAt: string;
  includesBinaries: boolean;
  counts: {
    notes: number;
    strokes: number;
    cards: number;
    decks: number;
    books: number;
    templates: number;
    tasks: number;
    feynmanSessions: number;
    pageAnnotations: number;
  };
  raw: Record<string, unknown>;
}

export type RestoreMode = 'merge' | 'replace';

export const AUTO_BACKUP_SETTINGS_KEY = 'studyfey_auto_backup_settings';
export const AUTO_BACKUP_SETTINGS_EVENT = 'studyfey-auto-backup-settings-changed';
export const VAULT_RESTORED_EVENT = 'studyfey-vault-restored';

const BACKUP_SUBDIR = 'StudyFey_Backups';
const MAX_ROLLING_BACKUPS = 5;
const BROWSER_BACKUP_CACHE_NAME = 'studyfey-rolling-backups-v1';
const BROWSER_BACKUP_INDEX_KEY = 'studyfey_rolling_backup_index_v1';
const TWENTY_FOUR_HOURS_MS = 24 * 60 * 60 * 1000;
const CLOSE_DEBOUNCE_MS = 15 * 60 * 1000;

export const DEFAULT_AUTO_BACKUP_SETTINGS: AutoBackupSettings = {
  autoBackupEnabled: true,
  frequency: 'daily_or_close',
  includeBinaries: false,
  lastBackupAt: null,
  lastBackupSizeBytes: null,
  lastBackupFileName: null,
  lastBackupLocation: null,
};

let backupInFlight: Promise<RollingBackupMeta | null> | null = null;

export function loadAutoBackupSettings(): AutoBackupSettings {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_AUTO_BACKUP_SETTINGS };
  }
  try {
    const raw = localStorage.getItem(AUTO_BACKUP_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_AUTO_BACKUP_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<AutoBackupSettings>;
    return {
      autoBackupEnabled:
        typeof parsed.autoBackupEnabled === 'boolean'
          ? parsed.autoBackupEnabled
          : DEFAULT_AUTO_BACKUP_SETTINGS.autoBackupEnabled,
      frequency:
        parsed.frequency === 'manual' || parsed.frequency === 'daily_or_close'
          ? parsed.frequency
          : DEFAULT_AUTO_BACKUP_SETTINGS.frequency,
      includeBinaries: Boolean(parsed.includeBinaries),
      lastBackupAt: typeof parsed.lastBackupAt === 'number' ? parsed.lastBackupAt : null,
      lastBackupSizeBytes:
        typeof parsed.lastBackupSizeBytes === 'number' ? parsed.lastBackupSizeBytes : null,
      lastBackupFileName:
        typeof parsed.lastBackupFileName === 'string' ? parsed.lastBackupFileName : null,
      lastBackupLocation:
        typeof parsed.lastBackupLocation === 'string' ? parsed.lastBackupLocation : null,
    };
  } catch {
    return { ...DEFAULT_AUTO_BACKUP_SETTINGS };
  }
}

export function saveAutoBackupSettings(
  patch: Partial<AutoBackupSettings>
): AutoBackupSettings {
  const next: AutoBackupSettings = {
    ...loadAutoBackupSettings(),
    ...patch,
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(AUTO_BACKUP_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // ignore quota errors
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(AUTO_BACKUP_SETTINGS_EVENT, { detail: next }));
  }
  return next;
}

export function formatBackupSize(bytes: number | null | undefined): string {
  if (typeof bytes !== 'number' || !Number.isFinite(bytes) || bytes <= 0) {
    return '0 KB';
  }
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export function formatBackupTimestamp(ts: number | null | undefined): string {
  if (!ts || !Number.isFinite(ts)) return 'Never';
  try {
    return new Date(ts).toLocaleString(undefined, {
      month: 'short',
      day: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    });
  } catch {
    return new Date(ts).toISOString();
  }
}

function createBackupFileName(date = new Date()): string {
  const pad = (n: number) => String(n).padStart(2, '0');
  const stamp = `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}_${pad(
    date.getHours()
  )}-${pad(date.getMinutes())}-${pad(date.getSeconds())}`;
  return `studyfey-vault-${stamp}.json`;
}

async function blobToBase64(blob: Blob): Promise<string> {
  const buffer = await blob.arrayBuffer();
  const bytes = new Uint8Array(buffer);
  const step = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'application/octet-stream' });
}

/**
 * Serializes the entire StudyFey vault into a compact, portable JSON snapshot.
 * By default (`includeBinaries: false`), omits large PDF/EPUB binary Blobs and legacy
 * base64 PDF/EPUB payloads while preserving all notes, stylus stroke JSONs, flashcards,
 * SM-2 review history, decks, templates, page annotations, and book metadata/highlights.
 */
export async function buildVaultSnapshot(options?: {
  includeBinaries?: boolean;
}): Promise<StudyFeyVaultSnapshot> {
  const includeBinaries = Boolean(options?.includeBinaries);

  const [
    folders,
    taskFolders,
    notes,
    strokes,
    mindNodes,
    mindEdges,
    rawBooks,
    decks,
    cards,
    tasks,
    feynmanSessions,
    templates,
    pageAnnotations,
  ] = await Promise.all([
    db.folders.toArray(),
    db.taskFolders.toArray(),
    db.notes.toArray(),
    db.strokes.toArray(),
    db.mindNodes.toArray(),
    db.mindEdges.toArray(),
    db.books.toArray(),
    db.decks.toArray(),
    db.cards.toArray(),
    db.tasks.toArray(),
    db.feynmanSessions.toArray(),
    listAllTemplatesRaw().catch(() => [] as NoteTemplate[]),
    listAllPageAnnotations().catch(() => [] as PageAnnotationRecord[]),
  ]);
  const [exams, examAttempts] = await Promise.all([
    listAllExamsRaw().catch(() => [] as Exam[]),
    listAllAttemptsRaw().catch(() => [] as ExamAttempt[]),
  ]);

  // Keep compact snapshots fast by stripping embedded base64 binaries from PDF/EPUB books unless requested
  const books: Book[] = rawBooks.map((book) => {
    if (
      !includeBinaries &&
      (book.type === 'pdf' || book.type === 'epub') &&
      book.contentOrData &&
      book.contentOrData.length > 2048
    ) {
      return {
        ...book,
        contentOrData: '',
      };
    }
    return book;
  });

  let serializedBlobs: SerializedFileBlob[] | undefined;
  let serializedFlashcardMedia: SerializedFileBlob[] | undefined;
  if (includeBinaries) {
    const MAX_BACKUP_BLOB_BASE64_BYTES = 15 * 1024 * 1024;
    try {
      const allBlobs = await listAllFileBlobs();
      serializedBlobs = [];
      for (const rec of allBlobs) {
        if (!rec.blob) continue;
        if (rec.blob.size > MAX_BACKUP_BLOB_BASE64_BYTES) {
          console.warn(
            `Skipping Base64 serialization for large file "${rec.name}" (${Math.round(
              rec.blob.size / (1024 * 1024)
            )} MB) to prevent WebView OOM.`
          );
          continue;
        }
        const base64 = await blobToBase64(rec.blob);
        serializedBlobs.push({
          id: rec.id,
          name: rec.name,
          mimeType: rec.mimeType,
          size: rec.size,
          createdAt: rec.createdAt,
          base64,
        });
      }
    } catch (err) {
      console.warn('Could not serialize binary file blobs for backup:', err);
    }

    try {
      const allMedia = await listAllFlashcardMediaBlobs();
      serializedFlashcardMedia = [];
      for (const rec of allMedia) {
        if (!rec.blob) continue;
        const base64 = await blobToBase64(rec.blob);
        serializedFlashcardMedia.push({
          id: rec.id,
          name: rec.name,
          mimeType: rec.mimeType,
          size: rec.size,
          createdAt: rec.createdAt,
          base64,
        });
      }
    } catch (err) {
      console.warn('Could not serialize flashcard media blobs for backup:', err);
    }
  }

  return {
    format: 'studyfey.vault.snapshot',
    version: 2,
    exportedAt: new Date().toISOString(),
    schemaVersion: APP_SCHEMA_VERSION,
    includesBinaries: includeBinaries,
    metadata: {
      folderCount: folders.length,
      noteCount: notes.length,
      strokeCount: strokes.length,
      cardCount: cards.length,
      deckCount: decks.length,
      bookCount: books.length,
      examCount: exams.length,
      templateCount: templates.length,
      pageAnnotationCount: pageAnnotations.length,
      taskCount: tasks.length,
      feynmanSessionCount: feynmanSessions.length,
      blobCount: (serializedBlobs?.length ?? 0) + (serializedFlashcardMedia?.length ?? 0),
    },
    data: {
      folders: sanitizeFoldersHierarchy(folders),
      taskFolders,
      notes,
      strokes,
      mindNodes,
      mindEdges,
      books,
      decks,
      cards,
      tasks,
      feynmanSessions,
      templates,
      pageAnnotations,
      exams,
      examAttempts,
      ...(serializedBlobs ? { fileBlobs: serializedBlobs } : {}),
      ...(serializedFlashcardMedia ? { flashcardMediaBlobs: serializedFlashcardMedia } : {}),
    },
  };
}

// ============================================================================
// Rolling Storage Backends: Capacitor Filesystem -> Android Bridge -> Browser Cache
// ============================================================================

interface CapacitorFileInfo {
  name: string;
  size?: number;
  mtime?: number | string;
}

interface CapacitorFilesystemPlugin {
  writeFile(options: {
    path: string;
    data: string;
    directory: 'DOCUMENTS';
    encoding: 'utf8';
    recursive?: boolean;
  }): Promise<{ uri?: string }>;
  readdir(options: {
    path: string;
    directory: 'DOCUMENTS';
  }): Promise<{ files: CapacitorFileInfo[] }>;
  readFile(options: {
    path: string;
    directory: 'DOCUMENTS';
    encoding: 'utf8';
  }): Promise<{ data: string | Blob }>;
  deleteFile(options: {
    path: string;
    directory: 'DOCUMENTS';
  }): Promise<void>;
}

const CapacitorFilesystem = registerPlugin<CapacitorFilesystemPlugin>('Filesystem');
const CAPACITOR_DOCUMENTS_DIR = 'DOCUMENTS' as const;
const CAPACITOR_UTF8_ENCODING = 'utf8' as const;

function isCapacitorFilesystemNative(): boolean {
  try {
    return (
      Capacitor.isNativePlatform() && Capacitor.isPluginAvailable('Filesystem')
    );
  } catch {
    return false;
  }
}

async function writeToCapacitorDocuments(
  fileName: string,
  jsonStr: string
): Promise<RollingBackupMeta> {
  const path = `${BACKUP_SUBDIR}/${fileName}`;
  await CapacitorFilesystem.writeFile({
    path,
    data: jsonStr,
    directory: CAPACITOR_DOCUMENTS_DIR,
    encoding: CAPACITOR_UTF8_ENCODING,
    recursive: true,
  });

  // Rotate older snapshots, keeping only the latest MAX_ROLLING_BACKUPS
  try {
    const listing = await CapacitorFilesystem.readdir({
      path: BACKUP_SUBDIR,
      directory: CAPACITOR_DOCUMENTS_DIR,
    });
    const jsonFiles = listing.files
      .filter((f: CapacitorFileInfo) => f.name.endsWith('.json'))
      .sort((a: CapacitorFileInfo, b: CapacitorFileInfo) => {
        const mtA = Number(a.mtime || 0);
        const mtB = Number(b.mtime || 0);
        if (mtA !== mtB) return mtB - mtA;
        return b.name.localeCompare(a.name);
      });

    if (jsonFiles.length > MAX_ROLLING_BACKUPS) {
      const toDelete = jsonFiles.slice(MAX_ROLLING_BACKUPS);
      for (const oldFile of toDelete) {
        try {
          await CapacitorFilesystem.deleteFile({
            path: `${BACKUP_SUBDIR}/${oldFile.name}`,
            directory: CAPACITOR_DOCUMENTS_DIR,
          });
        } catch {
          // ignore individual cleanup failure
        }
      }
    }
  } catch {
    // ignore rotation listing error
  }

  const sizeBytes = new Blob([jsonStr], { type: 'application/json' }).size;
  return {
    fileName,
    sizeBytes,
    timestamp: Date.now(),
    location: `Documents/${BACKUP_SUBDIR}/${fileName}`,
    source: 'capacitor',
  };
}

function writeToAndroidBridgeDocuments(
  fileName: string,
  jsonStr: string
): RollingBackupMeta | null {
  if (
    !isAndroidNativeBridgeAvailable() ||
    !window.StudyFeyAndroid ||
    typeof window.StudyFeyAndroid.writeAutoBackupFile !== 'function'
  ) {
    return null;
  }
  const raw = window.StudyFeyAndroid.writeAutoBackupFile(
    fileName,
    jsonStr,
    MAX_ROLLING_BACKUPS
  );
  const parsed = JSON.parse(raw) as {
    ok?: boolean;
    fileName?: string;
    sizeBytes?: number;
    location?: string;
    error?: string;
  };
  if (!parsed.ok) {
    throw new Error(parsed.error || 'Failed to write Android backup file.');
  }
  return {
    fileName: parsed.fileName || fileName,
    sizeBytes: parsed.sizeBytes ?? new Blob([jsonStr]).size,
    timestamp: Date.now(),
    location: parsed.location || `Documents/${BACKUP_SUBDIR}/${fileName}`,
    source: 'android-bridge',
  };
}

function loadBrowserRollingIndex(): RollingBackupMeta[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(BROWSER_BACKUP_INDEX_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as RollingBackupMeta[]) : [];
  } catch {
    return [];
  }
}

function saveBrowserRollingIndex(items: RollingBackupMeta[]): void {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(BROWSER_BACKUP_INDEX_KEY, JSON.stringify(items));
  } catch {
    // ignore
  }
}

async function writeToBrowserRollingCache(
  fileName: string,
  jsonStr: string
): Promise<RollingBackupMeta> {
  const sizeBytes = new Blob([jsonStr], { type: 'application/json' }).size;
  const meta: RollingBackupMeta = {
    fileName,
    sizeBytes,
    timestamp: Date.now(),
    location: `Local Browser Vault/${BACKUP_SUBDIR}/${fileName}`,
    source: 'browser-cache',
  };

  if (typeof caches !== 'undefined') {
    const cache = await caches.open(BROWSER_BACKUP_CACHE_NAME);
    const cacheKey = `/__studyfey_backup__/${encodeURIComponent(fileName)}`;
    await cache.put(
      cacheKey,
      new Response(jsonStr, {
        headers: { 'Content-Type': 'application/json; charset=utf-8' },
      })
    );

    const existing = loadBrowserRollingIndex().filter((b) => b.fileName !== fileName);
    const nextList = [meta, ...existing].sort((a, b) => b.timestamp - a.timestamp);
    const kept = nextList.slice(0, MAX_ROLLING_BACKUPS);
    const evicted = nextList.slice(MAX_ROLLING_BACKUPS);

    for (const old of evicted) {
      try {
        await cache.delete(`/__studyfey_backup__/${encodeURIComponent(old.fileName)}`);
      } catch {
        // ignore
      }
    }
    saveBrowserRollingIndex(kept);
  } else {
    const existing = loadBrowserRollingIndex().filter((b) => b.fileName !== fileName);
    saveBrowserRollingIndex([meta, ...existing].slice(0, MAX_ROLLING_BACKUPS));
  }

  return meta;
}

/**
 * Creates a timestamped vault snapshot, rotates out older files beyond 5,
 * updates saved backup metadata, and optionally triggers a user file download.
 */
export async function runVaultBackup(options?: {
  includeBinaries?: boolean;
  triggerDownload?: boolean;
}): Promise<RollingBackupMeta> {
  const settings = loadAutoBackupSettings();
  const includeBinaries =
    typeof options?.includeBinaries === 'boolean'
      ? options.includeBinaries
      : settings.includeBinaries;

  const snapshot = await buildVaultSnapshot({ includeBinaries });
  const jsonStr = JSON.stringify(snapshot, null, 2);
  const fileName = createBackupFileName();

  let savedMeta: RollingBackupMeta;

  if (isCapacitorFilesystemNative()) {
    savedMeta = await writeToCapacitorDocuments(fileName, jsonStr);
  } else {
    const androidMeta = writeToAndroidBridgeDocuments(fileName, jsonStr);
    if (androidMeta) {
      savedMeta = androidMeta;
    } else {
      savedMeta = await writeToBrowserRollingCache(fileName, jsonStr);
    }
  }

  // On manual "Backup Now", also offer a browser download when running on web
  // (or let the user save an extra external copy if explicitly requested)
  if (
    options?.triggerDownload &&
    !isCapacitorFilesystemNative() &&
    !isAndroidNativeBridgeAvailable()
  ) {
    const blob = new Blob([jsonStr], { type: 'application/json' });
    await saveBlobToDevice(blob, fileName);
  }

  saveAutoBackupSettings({
    lastBackupAt: savedMeta.timestamp,
    lastBackupSizeBytes: savedMeta.sizeBytes,
    lastBackupFileName: savedMeta.fileName,
    lastBackupLocation: savedMeta.location,
  });

  return savedMeta;
}

export async function listRollingBackups(): Promise<RollingBackupMeta[]> {
  if (isCapacitorFilesystemNative()) {
    try {
      const listing = await CapacitorFilesystem.readdir({
        path: BACKUP_SUBDIR,
        directory: CAPACITOR_DOCUMENTS_DIR,
      });
      return listing.files
        .filter((f: CapacitorFileInfo) => f.name.endsWith('.json'))
        .map((f: CapacitorFileInfo) => ({
          fileName: f.name,
          sizeBytes: Number(f.size || 0),
          timestamp: Number(f.mtime || Date.now()),
          location: `Documents/${BACKUP_SUBDIR}/${f.name}`,
          source: 'capacitor' as const,
        }))
        .sort((a: RollingBackupMeta, b: RollingBackupMeta) => b.timestamp - a.timestamp)
        .slice(0, MAX_ROLLING_BACKUPS);
    } catch {
      return [];
    }
  }

  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.listAutoBackupFiles === 'function'
  ) {
    try {
      const raw = window.StudyFeyAndroid.listAutoBackupFiles();
      const arr = JSON.parse(raw) as Array<{
        fileName: string;
        sizeBytes: number;
        timestamp: number;
      }>;
      if (!Array.isArray(arr)) return [];
      return arr
        .map((item) => ({
          fileName: item.fileName,
          sizeBytes: Number(item.sizeBytes || 0),
          timestamp: Number(item.timestamp || Date.now()),
          location: `Documents/${BACKUP_SUBDIR}/${item.fileName}`,
          source: 'android-bridge' as const,
        }))
        .slice(0, MAX_ROLLING_BACKUPS);
    } catch {
      return [];
    }
  }

  return loadBrowserRollingIndex().slice(0, MAX_ROLLING_BACKUPS);
}

export async function readRollingBackupText(fileName: string): Promise<string> {
  if (isCapacitorFilesystemNative()) {
    const res = await CapacitorFilesystem.readFile({
      path: `${BACKUP_SUBDIR}/${fileName}`,
      directory: CAPACITOR_DOCUMENTS_DIR,
      encoding: CAPACITOR_UTF8_ENCODING,
    });
    if (typeof res.data === 'string') return res.data;
    return await res.data.text();
  }

  if (
    isAndroidNativeBridgeAvailable() &&
    window.StudyFeyAndroid &&
    typeof window.StudyFeyAndroid.readAutoBackupFile === 'function'
  ) {
    const content = window.StudyFeyAndroid.readAutoBackupFile(fileName);
    if (!content) {
      throw new Error(`Could not read rolling backup "${fileName}".`);
    }
    return content;
  }

  if (typeof caches !== 'undefined') {
    const cache = await caches.open(BROWSER_BACKUP_CACHE_NAME);
    const match = await cache.match(`/__studyfey_backup__/${encodeURIComponent(fileName)}`);
    if (match) {
      return await match.text();
    }
  }

  throw new Error(`Backup "${fileName}" is no longer cached locally.`);
}

export async function downloadRollingBackup(fileName: string): Promise<void> {
  const text = await readRollingBackupText(fileName);
  const blob = new Blob([text], { type: 'application/json' });
  await saveBlobToDevice(blob, fileName);
}

/**
 * Automatic rolling backup scheduler called on app boot, hourly check, and page hide/close.
 */
export function maybeRunScheduledAutoBackup(
  reason: 'startup' | 'interval' | 'visibility'
): Promise<RollingBackupMeta | null> {
  const settings = loadAutoBackupSettings();
  if (!settings.autoBackupEnabled || settings.frequency !== 'daily_or_close') {
    return Promise.resolve(null);
  }

  const now = Date.now();
  const elapsed = settings.lastBackupAt ? now - settings.lastBackupAt : Infinity;

  if (reason === 'visibility') {
    // Save on app close / background if at least 15 minutes have passed since last snapshot
    if (elapsed < CLOSE_DEBOUNCE_MS) {
      return Promise.resolve(null);
    }
  } else {
    // Startup or periodic interval: trigger whenever >= 24h have elapsed (or never backed up)
    if (elapsed < TWENTY_FOUR_HOURS_MS) {
      return Promise.resolve(null);
    }
  }

  if (backupInFlight) return backupInFlight;

  backupInFlight = runVaultBackup({
    includeBinaries: settings.includeBinaries,
    triggerDownload: false,
  })
    .catch((err) => {
      console.warn(`Auto-backup (${reason}) skipped:`, err);
      return null;
    })
    .finally(() => {
      backupInFlight = null;
    });

  return backupInFlight;
}

// ============================================================================
// Safe Vault Backup Parsing & Restore (Merge vs. Full Replace)
// ============================================================================

export function parseVaultBackupText(rawText: string): ParsedBackupPreview {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('This file is not valid JSON.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Backup file must contain a JSON object.');
  }

  const obj = parsed as Record<string, unknown>;

  // 1. Single .fey notebook backup
  if (obj.kind === 'notebook' && obj.notebook && typeof obj.notebook === 'object') {
    const strokes = Array.isArray(obj.strokes) ? obj.strokes.length : 0;
    const fc = obj.flashcards as { cards?: unknown[]; decks?: unknown[] } | undefined;
    const fn = obj.feynmanNodes as { sessions?: unknown[] } | undefined;
    return {
      kind: 'single-notebook',
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      includesBinaries: false,
      counts: {
        notes: 1,
        strokes,
        cards: Array.isArray(fc?.cards) ? fc.cards.length : 0,
        decks: Array.isArray(fc?.decks) ? fc.decks.length : 0,
        books: obj.pdfReference ? 1 : 0,
        templates: 0,
        tasks: 0,
        feynmanSessions: Array.isArray(fn?.sessions) ? fn.sessions.length : 0,
        pageAnnotations: 0,
      },
      raw: obj,
    };
  }

  // 2. New StudyFey Vault Snapshot v2 (`{ format: 'studyfey.vault.snapshot', data: { ... } }`)
  if (obj.format === 'studyfey.vault.snapshot' && obj.data && typeof obj.data === 'object') {
    const d = obj.data as Record<string, unknown>;
    return {
      kind: 'vault-snapshot',
      exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
      includesBinaries: Boolean(obj.includesBinaries),
      counts: {
        notes: Array.isArray(d.notes) ? d.notes.length : 0,
        strokes: Array.isArray(d.strokes) ? d.strokes.length : 0,
        cards: Array.isArray(d.cards) ? d.cards.length : 0,
        decks: Array.isArray(d.decks) ? d.decks.length : 0,
        books: Array.isArray(d.books) ? d.books.length : 0,
        templates: Array.isArray(d.templates) ? d.templates.length : 0,
        tasks: Array.isArray(d.tasks) ? d.tasks.length : 0,
        feynmanSessions: Array.isArray(d.feynmanSessions) ? d.feynmanSessions.length : 0,
        pageAnnotations: Array.isArray(d.pageAnnotations) ? d.pageAnnotations.length : 0,
      },
      raw: obj,
    };
  }

  // 3. Legacy flat vault JSON / .fey vault backup (`{ notes: [...], cards: [...], ... }`)
  const hasAnyVaultTable =
    Array.isArray(obj.notes) ||
    Array.isArray(obj.cards) ||
    Array.isArray(obj.books) ||
    Array.isArray(obj.strokes) ||
    Array.isArray(obj.decks);

  if (!hasAnyVaultTable) {
    throw new Error(
      'Unrecognized backup structure. Expected a StudyFey vault .json or .fey backup file.'
    );
  }

  return {
    kind: 'legacy-vault',
    exportedAt: typeof obj.exportedAt === 'string' ? obj.exportedAt : new Date().toISOString(),
    includesBinaries: false,
    counts: {
      notes: Array.isArray(obj.notes) ? obj.notes.length : 0,
      strokes: Array.isArray(obj.strokes) ? obj.strokes.length : 0,
      cards: Array.isArray(obj.cards) ? obj.cards.length : 0,
      decks: Array.isArray(obj.decks) ? obj.decks.length : 0,
      books: Array.isArray(obj.books) ? obj.books.length : 0,
      templates: Array.isArray(obj.templates) ? obj.templates.length : 0,
      tasks: Array.isArray(obj.tasks) ? obj.tasks.length : 0,
      feynmanSessions: Array.isArray(obj.feynmanSessions) ? obj.feynmanSessions.length : 0,
      pageAnnotations: Array.isArray(obj.pageAnnotations) ? obj.pageAnnotations.length : 0,
    },
    raw: obj,
  };
}

/**
 * Restores a parsed StudyFey backup into IndexedDB using either:
 * - `'merge'`: upserts records by ID (`bulkPut`) without wiping newer local notes or breaking local PDF/EPUB binaries
 * - `'replace'`: replaces each store cleanly with the snapshot contents
 */
export async function restoreVaultSnapshot(
  preview: ParsedBackupPreview,
  mode: RestoreMode
): Promise<{ summary: string }> {
  if (preview.kind === 'single-notebook') {
    const restored = await restoreNotebookFromFey(preview.raw);
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent(VAULT_RESTORED_EVENT, { detail: { mode: 'merge' } }));
    }
    return {
      summary: `Notebook "${restored.title}" restored cleanly into your vault.`,
    };
  }

  const payload =
    preview.kind === 'vault-snapshot'
      ? (preview.raw.data as Record<string, unknown>)
      : preview.raw;

  const rawFolders = Array.isArray(payload.folders) ? (payload.folders as Folder[]) : null;
  const folders = rawFolders ? sanitizeFoldersHierarchy(rawFolders) : null;
  const taskFolders = Array.isArray(payload.taskFolders)
    ? (payload.taskFolders as TaskFolder[])
    : null;
  const notes = Array.isArray(payload.notes)
    ? (payload.notes as Note[]).map((n) => ({ ...n, folderId: n.folderId ?? null }))
    : null;
  const strokes = Array.isArray(payload.strokes) ? (payload.strokes as Stroke[]) : null;
  const mindNodes = Array.isArray(payload.mindNodes)
    ? (payload.mindNodes as MindNode[]).map((node) => ({
        ...node,
        attachments: Array.isArray(node.attachments)
          ? node.attachments.filter(
              (a): a is MindMapAttachment =>
                Boolean(a && typeof a.id === 'string' && typeof a.targetId === 'string' && a.type)
            )
          : undefined,
      }))
    : null;
  const mindEdges = Array.isArray(payload.mindEdges) ? (payload.mindEdges as MindEdge[]) : null;
  const incomingBooks = Array.isArray(payload.books)
    ? (payload.books as Book[]).map((b) => ({ ...b, folderId: b.folderId ?? null }))
    : null;
  const decks = Array.isArray(payload.decks)
    ? (payload.decks as Deck[]).map((d) => ({ ...d, folderId: d.folderId ?? null }))
    : null;
  const cards = Array.isArray(payload.cards) ? (payload.cards as Flashcard[]) : null;
  const tasks = Array.isArray(payload.tasks) ? (payload.tasks as Task[]) : null;
  const feynmanSessions = Array.isArray(payload.feynmanSessions)
    ? (payload.feynmanSessions as FeynmanSession[])
    : null;
  const templates = Array.isArray(payload.templates)
    ? (payload.templates as NoteTemplate[])
    : null;
  const pageAnnotations = Array.isArray(payload.pageAnnotations)
    ? (payload.pageAnnotations as PageAnnotationRecord[])
    : null;
  const exams = Array.isArray(payload.exams)
    ? (payload.exams as Exam[]).map((ex) => ({ ...ex, folderId: ex.folderId ?? null }))
    : null;
  const examAttempts = Array.isArray(payload.examAttempts)
    ? (payload.examAttempts as ExamAttempt[])
    : null;
  const fileBlobs = Array.isArray(payload.fileBlobs)
    ? (payload.fileBlobs as SerializedFileBlob[])
    : null;
  const flashcardMediaBlobs = Array.isArray(payload.flashcardMediaBlobs)
    ? (payload.flashcardMediaBlobs as SerializedFileBlob[])
    : null;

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
      const applyTable = async <T>(
        table: { clear: () => Promise<void>; bulkPut: (items: T[]) => Promise<unknown> },
        items: T[] | null
      ) => {
        if (!items) return;
        if (mode === 'replace') {
          await table.clear();
        }
        if (items.length > 0) {
          await table.bulkPut(items);
        }
      };

      await applyTable(db.folders, folders);
      await applyTable(db.taskFolders, taskFolders);
      await applyTable(db.notes, notes);
      await applyTable(db.strokes, strokes);
      await applyTable(db.mindNodes, mindNodes);
      await applyTable(db.mindEdges, mindEdges);
      await applyTable(db.decks, decks);
      await applyTable(db.cards, cards);
      await applyTable(db.tasks, tasks);
      await applyTable(db.feynmanSessions, feynmanSessions);

      if (incomingBooks) {
        if (mode === 'replace') {
          await db.books.clear();
          if (incomingBooks.length > 0) {
            await db.books.bulkPut(incomingBooks);
          }
        } else {
          // Merge safely: preserve existing local PDF/EPUB binary content if backup excluded binaries
          const existingBooks = await db.books.toArray();
          const existingMap = new Map(existingBooks.map((b) => [b.id, b]));
          const mergedBooks = incomingBooks.map((b) => {
            const existing = existingMap.get(b.id);
            if (existing && !b.contentOrData && existing.contentOrData) {
              return { ...b, contentOrData: existing.contentOrData };
            }
            return b;
          });
          if (mergedBooks.length > 0) {
            await db.books.bulkPut(mergedBooks);
          }
        }
      }
    }
  );

  // Restore companion IndexedDB stores (templates, per-page annotations, optional binary blobs)
  if (templates) {
    await bulkPutTemplates(templates, mode === 'replace');
  }
  if (pageAnnotations) {
    await bulkPutPageAnnotations(pageAnnotations, mode === 'replace');
  }
  if (exams) {
    await bulkPutExams(exams, mode === 'replace');
  }
  if (examAttempts) {
    await bulkPutAttempts(examAttempts, mode === 'replace');
  }
  if (fileBlobs && fileBlobs.length > 0) {
    const reconstructed: FileBlobRecord[] = fileBlobs
      .filter((b) => b && b.id && typeof b.base64 === 'string')
      .map((b) => ({
        id: b.id,
        name: b.name,
        mimeType: b.mimeType,
        size: b.size,
        createdAt: b.createdAt || Date.now(),
        blob: base64ToBlob(b.base64, b.mimeType),
      }));
    await bulkPutFileBlobs(reconstructed, mode === 'replace');
  }
  if (flashcardMediaBlobs && flashcardMediaBlobs.length > 0) {
    const reconstructedMedia: FlashcardMediaRecord[] = flashcardMediaBlobs
      .filter((b) => b && b.id && typeof b.base64 === 'string')
      .map((b) => ({
        id: b.id,
        name: b.name,
        mimeType: b.mimeType,
        size: b.size,
        createdAt: b.createdAt || Date.now(),
        blob: base64ToBlob(b.base64, b.mimeType),
      }));
    await bulkPutFlashcardMediaBlobs(reconstructedMedia, mode === 'replace');
  }

  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(VAULT_RESTORED_EVENT, { detail: { mode } }));
  }

  return {
    summary:
      mode === 'merge'
        ? `Merged backup (${preview.counts.notes} notes, ${preview.counts.cards} cards, ${preview.counts.books} books) without wiping existing data.`
        : `Replaced vault with backup (${preview.counts.notes} notes, ${preview.counts.cards} cards, ${preview.counts.books} books).`,
  };
}
