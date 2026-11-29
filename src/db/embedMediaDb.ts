/**
 * Dedicated client-side IndexedDB store for StudyFey offline embedded media:
 * - Offline saved web articles (sanitized HTML + metadata + image ID map)
 * - Binary media Blobs (offline article images, cached direct videos, local attached videos, note images)
 *
 * Uses a standalone DB (`StudyFeyEmbedMediaDB`) with non-destructive `objectStoreNames.contains(...)`
 * checks so existing StudyFey notes, strokes, decks, books, and templates stores are untouched.
 */

const EMBED_DB_NAME = 'StudyFeyEmbedMediaDB';
const EMBED_DB_VERSION = 1;

export const OFFLINE_ARTICLES_STORE = 'offlineArticles';
export const OFFLINE_MEDIA_BLOBS_STORE = 'offlineMediaBlobs';

export interface OfflineArticleRecord {
  id: string;
  url: string;
  finalUrl?: string;
  title: string;
  byline?: string;
  siteName?: string;
  excerpt?: string;
  sanitizedHtml: string;
  /** Map of placeholder token -> offlineMediaBlobs record ID */
  imageIds: Record<string, string>;
  savedAt: number;
  sizeBytes: number;
}

export type EmbedMediaKind = 'article-image' | 'video' | 'note-image';

export interface EmbedMediaBlobRecord {
  id: string;
  kind: EmbedMediaKind;
  name: string;
  mimeType: string;
  sourceUrl?: string;
  size: number;
  blob: Blob;
  createdAt: number;
}

let dbPromise: Promise<IDBDatabase> | null = null;

function openEmbedMediaDb(): Promise<IDBDatabase> {
  if (dbPromise) return dbPromise;

  dbPromise = new Promise((resolve, reject) => {
    try {
      const req = indexedDB.open(EMBED_DB_NAME, EMBED_DB_VERSION);

      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(OFFLINE_ARTICLES_STORE)) {
          const store = db.createObjectStore(OFFLINE_ARTICLES_STORE, { keyPath: 'id' });
          store.createIndex('url', 'url', { unique: false });
          store.createIndex('savedAt', 'savedAt', { unique: false });
        }
        if (!db.objectStoreNames.contains(OFFLINE_MEDIA_BLOBS_STORE)) {
          const store = db.createObjectStore(OFFLINE_MEDIA_BLOBS_STORE, { keyPath: 'id' });
          store.createIndex('kind', 'kind', { unique: false });
          store.createIndex('createdAt', 'createdAt', { unique: false });
        }
      };

      req.onsuccess = () => {
        const db = req.result;
        db.onversionchange = () => {
          db.close();
          dbPromise = null;
        };
        resolve(db);
      };

      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('Failed to open StudyFeyEmbedMediaDB'));
      };
    } catch (err) {
      dbPromise = null;
      reject(err);
    }
  });

  return dbPromise;
}

export async function saveOfflineArticle(record: OfflineArticleRecord): Promise<OfflineArticleRecord> {
  const db = await openEmbedMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_ARTICLES_STORE, 'readwrite');
    tx.objectStore(OFFLINE_ARTICLES_STORE).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error || new Error('Failed to save offline article'));
  });
}

export async function getOfflineArticle(id: string): Promise<OfflineArticleRecord | null> {
  if (!id) return null;
  const db = await openEmbedMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_ARTICLES_STORE, 'readonly');
    const req = tx.objectStore(OFFLINE_ARTICLES_STORE).get(id);
    req.onsuccess = () => resolve((req.result as OfflineArticleRecord | undefined) ?? null);
    req.onerror = () => reject(req.error || new Error('Failed to load offline article'));
  });
}

export async function deleteOfflineArticle(id: string): Promise<void> {
  if (!id) return;
  const existing = await getOfflineArticle(id);
  const db = await openEmbedMediaDb();
  await new Promise<void>((resolve, reject) => {
    const tx = db.transaction([OFFLINE_ARTICLES_STORE, OFFLINE_MEDIA_BLOBS_STORE], 'readwrite');
    tx.objectStore(OFFLINE_ARTICLES_STORE).delete(id);
    if (existing?.imageIds) {
      const blobStore = tx.objectStore(OFFLINE_MEDIA_BLOBS_STORE);
      Object.values(existing.imageIds).forEach((imgId) => {
        if (imgId) blobStore.delete(imgId);
      });
    }
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete offline article'));
  });
}

export async function saveEmbedMediaBlob(
  blob: Blob,
  meta: {
    id?: string;
    kind: EmbedMediaKind;
    name: string;
    mimeType?: string;
    sourceUrl?: string;
  }
): Promise<EmbedMediaBlobRecord> {
  const db = await openEmbedMediaDb();
  const id =
    meta.id ||
    `${meta.kind === 'video' ? 'vid' : meta.kind === 'note-image' ? 'img' : 'aimg'}-${Date.now()}-${Math.random()
      .toString(36)
      .slice(2, 8)}`;

  const record: EmbedMediaBlobRecord = {
    id,
    kind: meta.kind,
    name: meta.name || 'media',
    mimeType: meta.mimeType || blob.type || 'application/octet-stream',
    sourceUrl: meta.sourceUrl,
    size: blob.size,
    blob,
    createdAt: Date.now(),
  };

  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_MEDIA_BLOBS_STORE, 'readwrite');
    tx.objectStore(OFFLINE_MEDIA_BLOBS_STORE).put(record);
    tx.oncomplete = () => resolve(record);
    tx.onerror = () => reject(tx.error || new Error('Failed to save embed media blob'));
  });
}

export async function getEmbedMediaBlob(id: string): Promise<EmbedMediaBlobRecord | null> {
  if (!id) return null;
  const db = await openEmbedMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_MEDIA_BLOBS_STORE, 'readonly');
    const req = tx.objectStore(OFFLINE_MEDIA_BLOBS_STORE).get(id);
    req.onsuccess = () => resolve((req.result as EmbedMediaBlobRecord | undefined) ?? null);
    req.onerror = () => reject(req.error || new Error('Failed to load embed media blob'));
  });
}

export async function deleteEmbedMediaBlob(id: string): Promise<void> {
  if (!id) return;
  const db = await openEmbedMediaDb();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(OFFLINE_MEDIA_BLOBS_STORE, 'readwrite');
    tx.objectStore(OFFLINE_MEDIA_BLOBS_STORE).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('Failed to delete embed media blob'));
  });
}
