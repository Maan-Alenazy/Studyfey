import type { FlashcardMediaRecord } from '../types';

const FLASHCARD_MEDIA_DB_NAME = 'StudyFeyFlashcardMediaDB';
const FLASHCARD_MEDIA_DB_VERSION = 1;
export const STORE_FLASHCARD_MEDIA = 'flashcardMedia';

let openPromise: Promise<IDBDatabase> | null = null;

/**
 * Dedicated IndexedDB media store for flashcard diagrams & images (uploaded, pasted,
 * cropped from written notes, quick-sketched, or extracted from offline .apkg deck packages).
 * Keeps StudyFeyDB card records compact by storing Blobs separately via frontImageId / backImageId.
 */
export function openFlashcardMediaDb(): Promise<IDBDatabase> {
  if (openPromise) return openPromise;

  openPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }

    const request = indexedDB.open(FLASHCARD_MEDIA_DB_NAME, FLASHCARD_MEDIA_DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;
      if (!database.objectStoreNames.contains(STORE_FLASHCARD_MEDIA)) {
        database.createObjectStore(STORE_FLASHCARD_MEDIA, { keyPath: 'id' });
      }
    };

    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        openPromise = null;
      };
      resolve(database);
    };

    request.onerror = () => {
      openPromise = null;
      reject(request.error || new Error('Failed to open StudyFeyFlashcardMediaDB.'));
    };
  });

  return openPromise;
}

function runReq<T>(req: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB media request failed.'));
  });
}

function waitTx(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB media transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB media transaction aborted.'));
  });
}

export async function saveFlashcardMediaBlob(
  blob: Blob,
  name: string,
  mimeType?: string,
  customId?: string
): Promise<FlashcardMediaRecord> {
  const database = await openFlashcardMediaDb();
  const id = customId || `fcimg-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const record: FlashcardMediaRecord = {
    id,
    name: name || 'diagram.webp',
    mimeType: mimeType || blob.type || 'image/webp',
    size: blob.size,
    blob,
    createdAt: Date.now(),
  };

  const tx = database.transaction(STORE_FLASHCARD_MEDIA, 'readwrite');
  tx.objectStore(STORE_FLASHCARD_MEDIA).put(record);
  await waitTx(tx);
  return record;
}

export async function getFlashcardMediaBlob(
  id: string
): Promise<FlashcardMediaRecord | null> {
  if (!id) return null;
  const database = await openFlashcardMediaDb();
  const tx = database.transaction(STORE_FLASHCARD_MEDIA, 'readonly');
  const record = (await runReq(
    tx.objectStore(STORE_FLASHCARD_MEDIA).get(id)
  )) as FlashcardMediaRecord | undefined;
  return record || null;
}

export async function deleteFlashcardMediaBlob(id: string): Promise<void> {
  if (!id) return;
  const database = await openFlashcardMediaDb();
  const tx = database.transaction(STORE_FLASHCARD_MEDIA, 'readwrite');
  tx.objectStore(STORE_FLASHCARD_MEDIA).delete(id);
  await waitTx(tx);
}

export async function listAllFlashcardMediaBlobs(): Promise<FlashcardMediaRecord[]> {
  const database = await openFlashcardMediaDb();
  const tx = database.transaction(STORE_FLASHCARD_MEDIA, 'readonly');
  const rows = ((await runReq(
    tx.objectStore(STORE_FLASHCARD_MEDIA).getAll()
  )) as FlashcardMediaRecord[]) || [];
  return rows;
}

export async function bulkPutFlashcardMediaBlobs(
  records: FlashcardMediaRecord[],
  replaceAll = false
): Promise<void> {
  const database = await openFlashcardMediaDb();
  const tx = database.transaction(STORE_FLASHCARD_MEDIA, 'readwrite');
  const store = tx.objectStore(STORE_FLASHCARD_MEDIA);
  if (replaceAll) {
    store.clear();
  }
  for (const rec of records) {
    if (rec && rec.id && rec.blob) {
      store.put(rec);
    }
  }
  await waitTx(tx);
}
