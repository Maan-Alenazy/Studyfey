import Dexie, { type Table } from 'dexie';
import {
  getFlashcardMediaBlob,
  saveFlashcardMediaBlob,
} from '../db/flashcardMediaDb';
import type { MediaAssetRecord, SerializedMediaAssetRecord } from '../types';

class StudyFeyMediaStoreDatabase extends Dexie {
  mediaAssets!: Table<MediaAssetRecord, string>;

  constructor() {
    super('StudyFeyMediaStoreDB');
    this.version(1).stores({
      mediaAssets: 'id, kind, createdAt',
    });
  }
}

export const mediaStoreDb = new StudyFeyMediaStoreDatabase();

export interface AudioAvailabilityIndex {
  ids: Set<string>;
  names: Set<string>;
}

let cachedAudioIndex: AudioAvailabilityIndex | null = null;
let audioIndexPromise: Promise<AudioAvailabilityIndex> | null = null;
const audioIndexListeners = new Set<() => void>();

function invalidateAudioAvailabilityCache(): void {
  cachedAudioIndex = null;
  audioIndexPromise = null;
  audioIndexListeners.forEach((listener) => {
    try {
      listener();
    } catch {
      // ignore listener errors
    }
  });
}

export function subscribeAudioAvailabilityChanges(listener: () => void): () => void {
  audioIndexListeners.add(listener);
  return () => {
    audioIndexListeners.delete(listener);
  };
}

export function peekAudioAvailabilityIndexSync(): AudioAvailabilityIndex | null {
  return cachedAudioIndex;
}

/**
 * Loads a lightweight, deduplicated in-memory index of audio IDs and filenames
 * currently stored in `StudyFeyMediaStoreDB` (no Blob URLs or `<audio>` elements created).
 */
export async function getAudioAvailabilityIndex(): Promise<AudioAvailabilityIndex> {
  if (cachedAudioIndex) return cachedAudioIndex;
  if (audioIndexPromise) return audioIndexPromise;

  audioIndexPromise = (async () => {
    const ids = new Set<string>();
    const names = new Set<string>();
    try {
      const allAudio = await mediaStoreDb.mediaAssets.where('kind').equals('audio').toArray();
      for (const rec of allAudio) {
        const byteSize = rec.size || rec.blob?.size || 0;
        if (byteSize <= 0) continue;
        if (rec.id) ids.add(rec.id);
        const rawName = (rec.name || '').trim().toLowerCase();
        if (rawName) {
          names.add(rawName);
          const base = rawName.split('/').pop() || rawName;
          names.add(base);
          const stem = base.replace(/\.[^.]+$/, '');
          if (stem) names.add(stem);
          try {
            const decoded = decodeURIComponent(base).toLowerCase();
            names.add(decoded);
            const decodedStem = decoded.replace(/\.[^.]+$/, '');
            if (decodedStem) names.add(decodedStem);
          } catch {
            // keep raw
          }
        }
      }
    } catch {
      // return empty index on IndexedDB error
    }
    const built: AudioAvailabilityIndex = { ids, names };
    cachedAudioIndex = built;
    audioIndexPromise = null;
    return built;
  })();

  return audioIndexPromise;
}

export function isAudioPresentInIndex(
  index: AudioAvailabilityIndex | null,
  ref: { mediaId?: string; filename?: string }
): boolean {
  if (!index) return false;
  if (ref.mediaId) {
    return index.ids.has(ref.mediaId);
  }
  const clean = (ref.filename || '').trim().toLowerCase();
  if (!clean) return false;
  const base = clean.split('/').pop() || clean;
  if (index.names.has(clean) || index.names.has(base)) return true;
  const stem = base.replace(/\.[^.]+$/, '');
  return Boolean(stem && index.names.has(stem));
}

export function makeMediaId(kind: 'image' | 'audio'): string {
  const prefix = kind === 'audio' ? 'aud' : 'img';
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

export function guessMediaMimeType(
  fileName: string,
  kind: 'image' | 'audio',
  fallback?: string
): string {
  const ext = (fileName || '').split('.').pop()?.toLowerCase() || '';
  if (kind === 'image') {
    switch (ext) {
      case 'jpg':
      case 'jpeg':
        return 'image/jpeg';
      case 'png':
        return 'image/png';
      case 'webp':
        return 'image/webp';
      case 'gif':
        return 'image/gif';
      case 'svg':
        return 'image/svg+xml';
      default:
        return fallback || 'image/png';
    }
  }
  switch (ext) {
    case 'mp3':
      return 'audio/mpeg';
    case 'wav':
      return 'audio/wav';
    case 'm4a':
      return 'audio/mp4';
    case 'aac':
      return 'audio/aac';
    case 'ogg':
    case 'opus':
      return 'audio/ogg';
    case 'webm':
      return 'audio/webm';
    case 'flac':
      return 'audio/flac';
    default:
      return fallback || 'audio/webm';
  }
}

export function mediaExtensionFromMime(mimeType: string, kind: 'image' | 'audio'): string {
  const clean = (mimeType || '').toLowerCase().split(';')[0].trim();
  if (kind === 'image') {
    if (clean === 'image/jpeg' || clean === 'image/jpg') return 'jpg';
    if (clean === 'image/webp') return 'webp';
    if (clean === 'image/gif') return 'gif';
    if (clean === 'image/svg+xml') return 'svg';
    return 'png';
  }
  if (clean === 'audio/mpeg' || clean === 'audio/mp3') return 'mp3';
  if (clean === 'audio/wav' || clean === 'audio/x-wav') return 'wav';
  if (clean === 'audio/mp4' || clean === 'audio/x-m4a') return 'm4a';
  if (clean === 'audio/aac') return 'aac';
  if (clean === 'audio/ogg') return 'ogg';
  if (clean === 'audio/flac') return 'flac';
  return 'webm';
}

/**
 * Stores an image or audio binary Blob inside IndexedDB (`StudyFeyMediaStoreDB`)
 * so localStorage never hits its quota and media stays 100% offline.
 */
export async function saveMediaBlob(
  blob: Blob,
  options: {
    kind: 'image' | 'audio';
    name?: string;
    mimeType?: string;
    durationMs?: number;
    id?: string;
  }
): Promise<MediaAssetRecord> {
  const id = options.id || makeMediaId(options.kind);
  const name =
    options.name?.trim() ||
    `${options.kind}-${new Date().toISOString().slice(11, 19).replace(/:/g, '-')}`;
  const mimeType =
    options.mimeType ||
    blob.type ||
    guessMediaMimeType(name, options.kind);

  const normalizedBlob =
    blob.type === mimeType ? blob : new Blob([await blob.arrayBuffer()], { type: mimeType });

  const record: MediaAssetRecord = {
    id,
    kind: options.kind,
    name,
    mimeType,
    size: normalizedBlob.size,
    durationMs: options.durationMs,
    blob: normalizedBlob,
    createdAt: Date.now(),
  };

  await mediaStoreDb.mediaAssets.put(record);
  if (record.kind === 'audio') {
    invalidateAudioAvailabilityCache();
  }
  return record;
}

/**
 * Retrieves an image or audio record from `StudyFeyMediaStoreDB`,
 * transparently falling back to `StudyFeyFlashcardMediaDB` for legacy flashcard image IDs.
 */
export async function getMediaBlob(mediaId: string): Promise<MediaAssetRecord | null> {
  if (!mediaId) return null;
  try {
    const direct = await mediaStoreDb.mediaAssets.get(mediaId);
    if (direct) return direct;
  } catch {
    // fallback below
  }

  try {
    const legacy = await getFlashcardMediaBlob(mediaId);
    if (legacy && legacy.blob) {
      return {
        id: legacy.id,
        kind: legacy.mimeType.startsWith('audio/') ? 'audio' : 'image',
        name: legacy.name,
        mimeType: legacy.mimeType,
        size: legacy.size,
        blob: legacy.blob,
        createdAt: legacy.createdAt,
      };
    }
  } catch {
    // ignore
  }

  return null;
}

/**
 * Looks up an audio asset in `StudyFeyMediaStoreDB` by its original Anki filename
 * (case-insensitive) for lazy click-to-play resolution of `[sound:filename]` tokens.
 */
export async function findAudioBlobByFilename(filename: string): Promise<MediaAssetRecord | null> {
  const clean = (filename || '').trim().toLowerCase();
  if (!clean) return null;
  const base = clean.split('/').pop() || clean;
  const stem = base.replace(/\.[^.]+$/, '');
  try {
    const allAudio = await mediaStoreDb.mediaAssets.where('kind').equals('audio').toArray();
    return (
      allAudio.find((rec) => {
        const recName = (rec.name || '').trim().toLowerCase();
        const recBase = recName.split('/').pop() || recName;
        return recName === clean || recBase === base || (stem && recBase === stem);
      }) || null
    );
  } catch {
    return null;
  }
}

/**
 * Looks up an image asset in `StudyFeyMediaStoreDB` by its original Anki filename
 * (case-insensitive) for resolving `<img src="filename.png">` tags in flashcards.
 */
export async function findImageBlobByFilename(filename: string): Promise<MediaAssetRecord | null> {
  const clean = (filename || '').trim().toLowerCase();
  if (!clean) return null;
  const base = clean.split('/').pop() || clean;
  const stem = base.replace(/\.[^.]+$/, '');
  try {
    const allImages = await mediaStoreDb.mediaAssets.where('kind').equals('image').toArray();
    return (
      allImages.find((rec) => {
        const recName = (rec.name || '').trim().toLowerCase();
        const recBase = recName.split('/').pop() || recName;
        return recName === clean || recBase === base || (stem && recBase === stem);
      }) || null
    );
  } catch {
    return null;
  }
}

export async function deleteMediaBlob(mediaId: string): Promise<void> {
  if (!mediaId) return;
  try {
    await mediaStoreDb.mediaAssets.delete(mediaId);
    invalidateAudioAvailabilityCache();
  } catch {
    // ignore
  }
}

export async function listAllMediaBlobs(): Promise<MediaAssetRecord[]> {
  try {
    return await mediaStoreDb.mediaAssets.toArray();
  } catch {
    return [];
  }
}

function uint8ToBase64(bytes: Uint8Array): string {
  const step = 0x8000;
  let binary = '';
  for (let i = 0; i < bytes.length; i += step) {
    const slice = bytes.subarray(i, Math.min(i + step, bytes.length));
    binary += String.fromCharCode.apply(null, Array.from(slice));
  }
  return btoa(binary);
}

function base64ToUint8(base64: string): Uint8Array {
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export async function serializeMediaRecord(
  record: MediaAssetRecord
): Promise<SerializedMediaAssetRecord> {
  const buf = await record.blob.arrayBuffer();
  return {
    id: record.id,
    kind: record.kind,
    name: record.name,
    mimeType: record.mimeType || record.blob.type || 'application/octet-stream',
    size: record.size || record.blob.size,
    durationMs: record.durationMs,
    dataBase64: uint8ToBase64(new Uint8Array(buf)),
    createdAt: record.createdAt,
  };
}

export async function serializeMediaIdsToRecords(
  mediaIds: string[]
): Promise<SerializedMediaAssetRecord[]> {
  const uniqueIds = Array.from(new Set(mediaIds.filter(Boolean)));
  const out: SerializedMediaAssetRecord[] = [];
  for (const id of uniqueIds) {
    const rec = await getMediaBlob(id);
    if (!rec || !rec.blob) continue;
    try {
      out.push(await serializeMediaRecord(rec));
    } catch {
      // skip unreadable blob
    }
  }
  return out;
}

export async function serializeAllMediaToRecords(): Promise<SerializedMediaAssetRecord[]> {
  const all = await listAllMediaBlobs();
  const out: SerializedMediaAssetRecord[] = [];
  for (const rec of all) {
    if (!rec.blob) continue;
    try {
      out.push(await serializeMediaRecord(rec));
    } catch {
      // skip
    }
  }
  return out;
}

export async function restoreSerializedMediaRecords(
  records: SerializedMediaAssetRecord[] | undefined
): Promise<number> {
  if (!Array.isArray(records) || records.length === 0) return 0;
  let restored = 0;
  for (const item of records) {
    if (!item || !item.id || !item.dataBase64) continue;
    try {
      const bytes = base64ToUint8(item.dataBase64);
      const mimeType =
        item.mimeType ||
        guessMediaMimeType(item.name || '', item.kind === 'audio' ? 'audio' : 'image');
      const blob = new Blob([bytes.buffer as ArrayBuffer], { type: mimeType });
      await mediaStoreDb.mediaAssets.put({
        id: item.id,
        kind: item.kind === 'audio' ? 'audio' : 'image',
        name: item.name || item.id,
        mimeType,
        size: blob.size,
        durationMs: item.durationMs,
        blob,
        createdAt: item.createdAt || Date.now(),
      });
      // Mirror image IDs that belong to flashcards into flashcardMediaDb so FlashcardImageView finds them instantly
      if (item.kind === 'image' && item.id.startsWith('fcimg-')) {
        await saveFlashcardMediaBlob(blob, item.name || item.id, mimeType, item.id);
      }
      restored++;
    } catch {
      // ignore malformed record
    }
  }
  if (restored > 0) {
    invalidateAudioAvailabilityCache();
  }
  return restored;
}

/**
 * Extracts all `media://<id>`, `studyfey-media://<id>`, and `[[audio:<id>...]]` media IDs from a Markdown string.
 */
export function extractMediaIdsFromMarkdown(markdown: string): string[] {
  if (!markdown) return [];
  const ids = new Set<string>();
  const imgRegex = /(?:studyfey-)?media:\/\/([a-zA-Z0-9_-]+)/gi;
  let m: RegExpExecArray | null;
  while ((m = imgRegex.exec(markdown)) !== null) {
    if (m[1]) ids.add(m[1]);
  }
  const audRegex = /\[\[audio:([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\]\]/gi;
  while ((m = audRegex.exec(markdown)) !== null) {
    if (m[1]) ids.add(m[1]);
  }
  return Array.from(ids);
}
