import type {
  FileBlobRecord,
  NoteTemplate,
  PageAnnotationRecord,
} from '../types';

const EXTRAS_DB_NAME = 'StudyFeyMediaTemplatesDB';
const EXTRAS_DB_VERSION = 1;

export const STORE_TEMPLATES = 'templates';
export const STORE_FILE_BLOBS = 'fileBlobs';
export const STORE_PAGE_ANNOTATIONS = 'pageAnnotations';

let openDbPromise: Promise<IDBDatabase> | null = null;

/**
 * Opens the companion IndexedDB database using a non-destructive `onupgradeneeded` migration
 * that checks `db.objectStoreNames.contains(...)` before creating each store, keeping all
 * existing StudyFeyDB stores (notes, books, decks, tasks, strokes) completely untouched.
 */
export function openMediaTemplatesDb(): Promise<IDBDatabase> {
  if (openDbPromise) return openDbPromise;

  openDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB is unavailable in this environment.'));
      return;
    }

    const request = indexedDB.open(EXTRAS_DB_NAME, EXTRAS_DB_VERSION);

    request.onupgradeneeded = () => {
      const database = request.result;

      if (!database.objectStoreNames.contains(STORE_TEMPLATES)) {
        database.createObjectStore(STORE_TEMPLATES, { keyPath: 'id' });
      }

      if (!database.objectStoreNames.contains(STORE_FILE_BLOBS)) {
        database.createObjectStore(STORE_FILE_BLOBS, { keyPath: 'id' });
      }

      if (!database.objectStoreNames.contains(STORE_PAGE_ANNOTATIONS)) {
        const annotationStore = database.createObjectStore(STORE_PAGE_ANNOTATIONS, {
          keyPath: ['noteId', 'pageNumber'],
        });
        if (!annotationStore.indexNames.contains('byNoteId')) {
          annotationStore.createIndex('byNoteId', 'noteId', { unique: false });
        }
      }
    };

    request.onsuccess = () => {
      const database = request.result;
      database.onversionchange = () => {
        database.close();
        openDbPromise = null;
      };
      resolve(database);
    };

    request.onerror = () => {
      openDbPromise = null;
      reject(request.error || new Error('Failed to open StudyFeyMediaTemplatesDB.'));
    };
  });

  return openDbPromise;
}

function runIdbRequest<T>(request: IDBRequest<T>): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error || new Error('IndexedDB request failed.'));
  });
}

function waitTransaction(tx: IDBTransaction): Promise<void> {
  return new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error || new Error('IndexedDB transaction failed.'));
    tx.onabort = () => reject(tx.error || new Error('IndexedDB transaction aborted.'));
  });
}

// ============================================================================
// Built-in Templates (Seeded Once if Not Already Present)
// ============================================================================

export const BUILT_IN_TEMPLATES: Omit<NoteTemplate, 'createdAt' | 'updatedAt'>[] = [
  {
    id: 'tpl-cornell-notes',
    name: 'Cornell Notes',
    description: 'Cues & recall prompts, structured lecture notes, and a bottom synthesis summary.',
    paperType: 'lined',
    pageBackground: 'light',
    canvasMode: 'paged',
    pageSize: 'a4',
    pageCount: 2,
    defaultOpenIn: 'split',
    isBuiltIn: true,
    content: `# {{TITLE}}

**Date:** ${new Date().toISOString().slice(0, 10)} · **Course / Topic:** _Add subject_

---

## Cues & Recall Questions
- What is the core question or problem being solved?
- Which definitions or theorems must I recall without looking?
- What edge case or counterexample breaks this intuition?

---

## Main Lecture & Reading Notes
1. **Key Idea 1** — Explain the mechanism clearly in your own words.
2. **Key Idea 2** — Add supporting formulas (e.g. $F = ma$) or examples.
3. **Diagram / Derivation** — Switch to **Stylus** mode to sketch directly on the lined sheet.

---

## Bottom Summary (3 Sentences Max)
> Summarize the entire page from memory after class to lock in retention.
`,
  },
  {
    id: 'tpl-feynman-breakdown',
    name: 'Feynman Breakdown',
    description: 'Teach-it-simply framework with plain-language draft, knowledge gaps, and analogies.',
    paperType: 'dotted',
    pageBackground: 'sepia',
    canvasMode: 'paged',
    pageSize: 'a4',
    pageCount: 1,
    defaultOpenIn: 'split',
    isBuiltIn: true,
    content: `# {{TITLE}} — Feynman Breakdown

## 1. Concept Target
State the concept in one crisp sentence as if explaining it to a curious 12-year-old:

> _Write your plain-language definition here..._

---

## 2. Step-by-Step Explanation (No Jargon)
- **Step 1 (Starting Intuition):**
- **Step 2 (How It Works):**
- **Step 3 (Why It Matters):**

---

## 3. Knowledge Gaps & Friction Points
- [ ] Where did I hesitate or rely on memorized buzzwords?
- [ ] What intermediate step still feels hand-wavy?

---

## 4. Concrete Analogy & Final Simplification
**Everyday Analogy:** _Compare this concept to something tangible._

**Core Equation / Takeaway:**
$$\\text{Clarity} = \\frac{\\text{Intuition}}{\\text{Jargon}}$$
`,
  },
  {
    id: 'tpl-formula-derivation',
    name: 'Formula & Derivation Sheet',
    description: 'KaTeX math reference with symbol table, axioms, and step-by-step derivations.',
    paperType: 'grid',
    pageBackground: 'dark',
    canvasMode: 'paged',
    pageSize: 'a4',
    pageCount: 2,
    defaultOpenIn: 'split',
    isBuiltIn: true,
    content: `# {{TITLE}} — Formula & Derivation Sheet

## Core Theorem / Governing Equation
$$\\nabla \\cdot \\mathbf{E} = \\frac{\\rho}{\\varepsilon_0}$$

## Variables & Units
| Symbol | Meaning | SI Units |
| :--- | :--- | :--- |
| $x$ | Position / State Variable | $\\text{m}$ |
| $t$ | Time | $\\text{s}$ |
| $E$ | Energy | $\\text{J}$ |

---

## Assumptions & Boundary Conditions
- State linearity, conservation laws, or domain limits here.

## Step-by-Step Derivation
1. **Start from first principles:**
   $$\\frac{d}{dt}(mv) = F_{\\text{net}}$$
2. **Substitute & simplify:**
   $$\\int_{a}^{b} f'(x)\\,dx = f(b) - f(a)$$
3. **Limiting / Sanity Checks:** Verify units and $x \\to 0$, $x \\to \\infty$ behavior.
`,
  },
  {
    id: 'tpl-blank-paged-grid',
    name: 'Blank Paged Grid',
    description: 'Clean multi-page grid notebook ready for distraction-free stylus writing and sketches.',
    paperType: 'grid',
    pageBackground: 'dark',
    canvasMode: 'paged',
    pageSize: 'a4',
    pageCount: 2,
    defaultOpenIn: 'stylus',
    isBuiltIn: true,
    content: `# {{TITLE}}

`,
  },
];

export async function seedBuiltInTemplatesIfNeeded(): Promise<void> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_TEMPLATES, 'readwrite');
  const store = tx.objectStore(STORE_TEMPLATES);
  const existingKeys = new Set<string>(
    ((await runIdbRequest(store.getAllKeys())) as string[]) || []
  );

  const now = Date.now();
  for (let i = 0; i < BUILT_IN_TEMPLATES.length; i++) {
    const tpl = BUILT_IN_TEMPLATES[i];
    if (!existingKeys.has(tpl.id)) {
      const record: NoteTemplate = {
        ...tpl,
        createdAt: now - (BUILT_IN_TEMPLATES.length - i) * 1000,
        updatedAt: now,
      };
      store.put(record);
    }
  }

  await waitTransaction(tx);
}

export async function listTemplates(): Promise<NoteTemplate[]> {
  await seedBuiltInTemplatesIfNeeded();
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_TEMPLATES, 'readonly');
  const store = tx.objectStore(STORE_TEMPLATES);
  const all = ((await runIdbRequest(store.getAll())) as NoteTemplate[]) || [];

  // Built-in templates first in canonical order, followed by newest custom templates
  const builtInOrder = new Map(BUILT_IN_TEMPLATES.map((t, idx) => [t.id, idx]));
  return all.sort((a, b) => {
    if (a.isBuiltIn && b.isBuiltIn) {
      return (builtInOrder.get(a.id) ?? 99) - (builtInOrder.get(b.id) ?? 99);
    }
    if (a.isBuiltIn !== b.isBuiltIn) return a.isBuiltIn ? -1 : 1;
    return b.createdAt - a.createdAt;
  });
}

export async function saveTemplate(template: NoteTemplate): Promise<NoteTemplate> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_TEMPLATES, 'readwrite');
  tx.objectStore(STORE_TEMPLATES).put(template);
  await waitTransaction(tx);
  return template;
}

export async function deleteTemplate(templateId: string): Promise<void> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_TEMPLATES, 'readwrite');
  tx.objectStore(STORE_TEMPLATES).delete(templateId);
  await waitTransaction(tx);
}

// ============================================================================
// Binary Blob Storage (PDF / EPUB stored natively as Blob, never localStorage)
// ============================================================================

export async function saveFileBlob(
  blob: Blob,
  name: string,
  mimeType?: string,
  customId?: string
): Promise<FileBlobRecord> {
  const database = await openMediaTemplatesDb();
  const id = customId || `blob-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
  const record: FileBlobRecord = {
    id,
    name,
    mimeType: mimeType || blob.type || 'application/octet-stream',
    size: blob.size,
    blob,
    createdAt: Date.now(),
  };

  const tx = database.transaction(STORE_FILE_BLOBS, 'readwrite');
  tx.objectStore(STORE_FILE_BLOBS).put(record);
  await waitTransaction(tx);
  return record;
}

export async function getFileBlob(id: string): Promise<FileBlobRecord | null> {
  if (!id) return null;
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_FILE_BLOBS, 'readonly');
  const record = (await runIdbRequest(tx.objectStore(STORE_FILE_BLOBS).get(id))) as
    | FileBlobRecord
    | undefined;
  return record || null;
}

export async function deleteFileBlob(id: string): Promise<void> {
  if (!id) return;
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_FILE_BLOBS, 'readwrite');
  tx.objectStore(STORE_FILE_BLOBS).delete(id);
  await waitTransaction(tx);
}

// ============================================================================
// Per-Page Overlay Annotations ({ noteId, pageNumber })
// ============================================================================

export async function getPageAnnotation(
  noteId: string,
  pageNumber: number
): Promise<PageAnnotationRecord | null> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_PAGE_ANNOTATIONS, 'readonly');
  const record = (await runIdbRequest(
    tx.objectStore(STORE_PAGE_ANNOTATIONS).get([noteId, pageNumber])
  )) as PageAnnotationRecord | undefined;
  return record || null;
}

export async function savePageAnnotation(
  record: PageAnnotationRecord
): Promise<PageAnnotationRecord> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_PAGE_ANNOTATIONS, 'readwrite');
  tx.objectStore(STORE_PAGE_ANNOTATIONS).put(record);
  await waitTransaction(tx);
  return record;
}

export async function listNotePageAnnotations(
  noteId: string
): Promise<PageAnnotationRecord[]> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_PAGE_ANNOTATIONS, 'readonly');
  const index = tx.objectStore(STORE_PAGE_ANNOTATIONS).index('byNoteId');
  const rows = ((await runIdbRequest(index.getAll(noteId))) as PageAnnotationRecord[]) || [];
  return rows.sort((a, b) => a.pageNumber - b.pageNumber);
}

export async function deleteNotePageAnnotations(noteId: string): Promise<void> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_PAGE_ANNOTATIONS, 'readwrite');
  const store = tx.objectStore(STORE_PAGE_ANNOTATIONS);
  const index = store.index('byNoteId');
  const keys = ((await runIdbRequest(index.getAllKeys(noteId))) as IDBValidKey[]) || [];
  for (const key of keys) {
    store.delete(key);
  }
  await waitTransaction(tx);
}

// ============================================================================
// Vault Backup / Restore & Search Helpers (Non-Destructive, Same Schema)
// ============================================================================

export async function listAllTemplatesRaw(): Promise<NoteTemplate[]> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_TEMPLATES, 'readonly');
  const all = ((await runIdbRequest(tx.objectStore(STORE_TEMPLATES).getAll())) as NoteTemplate[]) || [];
  return all;
}

export async function bulkPutTemplates(
  templates: NoteTemplate[],
  replaceAll = false
): Promise<void> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_TEMPLATES, 'readwrite');
  const store = tx.objectStore(STORE_TEMPLATES);
  if (replaceAll) {
    store.clear();
  }
  for (const tpl of templates) {
    if (tpl && tpl.id) {
      store.put(tpl);
    }
  }
  await waitTransaction(tx);
}

export async function listAllFileBlobs(): Promise<FileBlobRecord[]> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_FILE_BLOBS, 'readonly');
  const all = ((await runIdbRequest(tx.objectStore(STORE_FILE_BLOBS).getAll())) as FileBlobRecord[]) || [];
  return all;
}

export async function bulkPutFileBlobs(
  records: FileBlobRecord[],
  replaceAll = false
): Promise<void> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_FILE_BLOBS, 'readwrite');
  const store = tx.objectStore(STORE_FILE_BLOBS);
  if (replaceAll) {
    store.clear();
  }
  for (const rec of records) {
    if (rec && rec.id && rec.blob) {
      store.put(rec);
    }
  }
  await waitTransaction(tx);
}

export async function listAllPageAnnotations(): Promise<PageAnnotationRecord[]> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_PAGE_ANNOTATIONS, 'readonly');
  const all =
    ((await runIdbRequest(tx.objectStore(STORE_PAGE_ANNOTATIONS).getAll())) as PageAnnotationRecord[]) ||
    [];
  return all;
}

export async function bulkPutPageAnnotations(
  records: PageAnnotationRecord[],
  replaceAll = false
): Promise<void> {
  const database = await openMediaTemplatesDb();
  const tx = database.transaction(STORE_PAGE_ANNOTATIONS, 'readwrite');
  const store = tx.objectStore(STORE_PAGE_ANNOTATIONS);
  if (replaceAll) {
    store.clear();
  }
  for (const rec of records) {
    if (rec && rec.noteId && typeof rec.pageNumber === 'number') {
      store.put(rec);
    }
  }
  await waitTransaction(tx);
}

