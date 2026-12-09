import JSZip from 'jszip';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { db } from '../db';
import type { Deck, Flashcard, FlashcardImportSummary } from '../types';
import {
  compressAndSaveFlashcardImage,
  guessImageMimeType,
} from './flashcardMedia';
import { guessMediaMimeType, saveMediaBlob } from './mediaStore';
import { createInitialFsrsState } from './fsrs';

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

/**
 * Loads sql.js 100% offline using the Vite-bundled WebAssembly binary.
 * Fetching the WASM as an ArrayBuffer avoids MIME-type issues in Android WebViewAssetLoader.
 */
export async function loadSqlJsOffline(): Promise<SqlJsStatic> {
  if (sqlJsPromise) return sqlJsPromise;
  sqlJsPromise = (async () => {
    try {
      const response = await fetch(sqlWasmUrl);
      if (response.ok) {
        const wasmBinary = await response.arrayBuffer();
        return await initSqlJs({ wasmBinary });
      }
    } catch {
      // Fallback to locateFile below
    }
    return await initSqlJs({
      locateFile: () => sqlWasmUrl,
    });
  })();
  try {
    return await sqlJsPromise;
  } catch (err) {
    sqlJsPromise = null;
    throw err;
  }
}

function extractImageSrcsFromHtml(html: string): string[] {
  if (!html) return [];
  const results: string[] = [];
  const imgRegex = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(html)) !== null) {
    const raw = (match[1] || match[2] || match[3] || '').trim();
    if (!raw || raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) {
      continue;
    }
    try {
      results.push(decodeURIComponent(raw));
    } catch {
      results.push(raw);
    }
  }
  return results;
}

function extractSoundRefsFromHtml(html: string): string[] {
  if (!html) return [];
  const results: string[] = [];
  const soundRegex = /\[sound:([^\]]+)\]/gi;
  let match: RegExpExecArray | null;
  while ((match = soundRegex.exec(html)) !== null) {
    const raw = (match[1] || '').trim();
    if (!raw) continue;
    try {
      results.push(decodeURIComponent(raw));
    } catch {
      results.push(raw);
    }
  }
  return results;
}

/**
 * Safely converts an Anki HTML field into clean Markdown + KaTeX text.
 * Strips scripts, styles, audio tags, and raw HTML tags so untrusted Anki HTML
 * can never inject markup or scripts.
 */
function sanitizeAnkiFieldToMarkdown(rawHtml: string): string {
  if (!rawHtml) return '';

  let text = rawHtml
    // Remove style/script blocks completely
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    // Remove Anki sound tags like [sound:audio.mp3]
    .replace(/\[sound:[^\]]+\]/gi, '')
    // Convert Anki LaTeX / MathJax syntax to KaTeX delimiters
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, expr) => `\n$$${expr.trim()}$$\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, expr) => `$${expr.trim()}$`)
    .replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/gi, (_, expr) => `\n$$${expr.trim()}$$\n`)
    .replace(/\[\$\]([\s\S]*?)\[\/\$\]/gi, (_, expr) => `$${expr.trim()}$`)
    .replace(/\[latex\]([\s\S]*?)\[\/latex\]/gi, (_, expr) => `$${expr.trim()}$`)
    // Strip <img> tags (handled separately via Blob media extraction)
    .replace(/<img\b[^>]*>/gi, ' ')
    // Preserve basic structure
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|h[1-6]|tr)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '')
    .replace(/<(b|strong)\b[^>]*>([\s\S]*?)<\/\1>/gi, '**$2**')
    .replace(/<(i|em)\b[^>]*>([\s\S]*?)<\/\1>/gi, '*$2*')
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');

  // Safely decode HTML entities & strip any remaining tags via DOMParser
  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      text = doc.body?.textContent ?? text;
    } catch {
      text = text.replace(/<[^>]+>/g, '');
    }
  } else {
    text = text.replace(/<[^>]+>/g, '');
  }

  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function hasAnkiCloze(text: string): boolean {
  return /\{\{c\d+::[\s\S]+?\}\}/i.test(text);
}

function formatAnkiClozeFront(text: string): string {
  return text.replace(/\{\{c\d+::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi, (_, _ans, hint) => {
    const cleanHint = (hint || '').trim();
    return cleanHint ? `[${cleanHint}]` : '[...]';
  });
}

function formatAnkiClozeBack(text: string): string {
  return text.replace(/\{\{c\d+::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi, (_, ans) => {
    return `**${String(ans || '').trim()}**`;
  });
}

interface ParsedAnkiDecksMap {
  [deckId: string]: string;
}

function extractDeckNameMap(sqlDb: { exec: (sql: string) => Array<{ columns: string[]; values: unknown[][] }> }): ParsedAnkiDecksMap {
  const map: ParsedAnkiDecksMap = {};

  // Strategy 1: Classic & Anki 2.1 `col.decks` JSON column
  try {
    const colRes = sqlDb.exec('SELECT decks FROM col LIMIT 1');
    const rawDecks = colRes?.[0]?.values?.[0]?.[0];
    if (typeof rawDecks === 'string' && rawDecks.trim().startsWith('{')) {
      const parsed = JSON.parse(rawDecks) as Record<string, { name?: string }>;
      for (const [did, meta] of Object.entries(parsed)) {
        if (meta && typeof meta.name === 'string' && meta.name.trim()) {
          map[String(did)] = meta.name.trim();
        }
      }
    }
  } catch {
    // Fallback to separate decks table below
  }

  // Strategy 2: Anki 2.1.28+ normalized `decks` table
  if (Object.keys(map).length === 0) {
    try {
      const decksRes = sqlDb.exec('SELECT id, name FROM decks');
      const rows = decksRes?.[0]?.values || [];
      for (const row of rows) {
        const id = row[0] != null ? String(row[0]) : '';
        const name = typeof row[1] === 'string' ? row[1].replace(/\u001f/g, '::').trim() : '';
        if (id && name) {
          map[id] = name;
        }
      }
    } catch {
      // ignore if table absent
    }
  }

  return map;
}

/**
 * Unpacks an offline Anki `.apkg` or `.colpkg` archive completely client-side using
 * `jszip` + `sql.js`, stores referenced diagram/image media as Blobs in StudyFeyFlashcardMediaDB,
 * and saves decks + FSRS-initialized flashcards into StudyFeyDB.
 */
export async function importAnkiApkgFile(file: File): Promise<FlashcardImportSummary> {
  const fallbackDeckTitle =
    file.name.replace(/\.(apkg|colpkg)$/i, '').trim() || 'Imported Deck';

  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);

  // Locate SQLite collection inside the archive (prefer collection.anki21 over collection.anki2)
  const dbEntry =
    zip.file('collection.anki21') ||
    zip.file('collection.anki2') ||
    Object.values(zip.files).find(
      (f) => !f.dir && /(?:^|\/)collection\.anki21?$/i.test(f.name)
    );

  if (!dbEntry) {
    const hasAnki21b =
      Boolean(zip.file('collection.anki21b')) ||
      Object.values(zip.files).some((f) => f.name.endsWith('.anki21b'));
    if (hasAnki21b) {
      throw new Error(
        'This deck package uses a newer compressed archive format. Re-export the package with legacy compatibility enabled so it includes a standard SQLite deck database.'
      );
    }
    throw new Error(
      'Invalid deck package: no readable deck database was found inside this .apkg archive.'
    );
  }

  // Parse Anki `media` JSON map: { "0": "diagram.png", "1": "cell.jpg" }
  const mediaNameToZipKey = new Map<string, string>();
  const mediaEntry = zip.file('media');
  if (mediaEntry) {
    try {
      const rawMediaText = await mediaEntry.async('text');
      if (rawMediaText.trim().startsWith('{')) {
        const parsedMedia = JSON.parse(rawMediaText) as Record<string, string>;
        for (const [zipKey, originalName] of Object.entries(parsedMedia)) {
          if (typeof originalName === 'string' && originalName.trim()) {
            mediaNameToZipKey.set(originalName.trim(), zipKey);
            mediaNameToZipKey.set(originalName.trim().toLowerCase(), zipKey);
          }
        }
      }
    } catch {
      // Non-JSON or protobuf media map; fallback direct filename lookup in zip still works below
    }
  }

  const sqliteBytes = await dbEntry.async('uint8array');
  const SQL = await loadSqlJsOffline();
  const sqlDb = new SQL.Database(sqliteBytes);

  try {
    const deckNameByDid = extractDeckNameMap(sqlDb);

    // Map note ID -> deck ID via `cards` table (each note may belong to a specific deck)
    const noteToDid = new Map<string, string>();
    try {
      const cardsRes = sqlDb.exec('SELECT DISTINCT nid, did FROM cards');
      const cardRows = cardsRes?.[0]?.values || [];
      for (const row of cardRows) {
        const nid = row[0] != null ? String(row[0]) : '';
        const did = row[1] != null ? String(row[1]) : '';
        if (nid && did && !noteToDid.has(nid)) {
          noteToDid.set(nid, did);
        }
      }
    } catch {
      // Fallback: assign all notes to fallbackDeckTitle
    }

    // Read all notes (`id`, `flds`)
    const notesRes = sqlDb.exec('SELECT id, flds FROM notes');
    const noteRows = notesRes?.[0]?.values || [];
    if (noteRows.length === 0) {
      throw new Error('This deck package contains no flashcards.');
    }

    // Deduplicate media extraction across cards referencing the same image or audio filename
    const savedMediaIdByFilename = new Map<string, string>();
    const savedAudioIdByFilename = new Map<string, string>();
    let extractedMediaCount = 0;

    const resolveAndStoreAnkiImage = async (rawFileName: string): Promise<string | undefined> => {
      const cleanName = rawFileName.trim();
      if (!cleanName) return undefined;
      const cacheKey = cleanName.toLowerCase();
      const cached = savedMediaIdByFilename.get(cacheKey);
      if (cached) return cached;

      const zipKey =
        mediaNameToZipKey.get(cleanName) ||
        mediaNameToZipKey.get(cacheKey) ||
        cleanName;

      const zipFile = zip.file(zipKey) || zip.file(cleanName);
      if (!zipFile) return undefined;

      try {
        const bytes = await zipFile.async('uint8array');
        const mime = guessImageMimeType(cleanName, 'image/png');
        const rawBlob = new Blob([bytes as BlobPart], { type: mime });
        const saved = await compressAndSaveFlashcardImage(rawBlob, cleanName);
        savedMediaIdByFilename.set(cacheKey, saved.id);
        extractedMediaCount++;
        return saved.id;
      } catch (err) {
        console.warn(`Skipped unreadable deck media "${cleanName}":`, err);
        return undefined;
      }
    };

    const resolveAndStoreAnkiAudio = async (rawFileName: string): Promise<string | undefined> => {
      const cleanName = rawFileName.trim();
      if (!cleanName) return undefined;
      const cacheKey = cleanName.toLowerCase();
      const cached = savedAudioIdByFilename.get(cacheKey);
      if (cached) return cached;

      const zipKey =
        mediaNameToZipKey.get(cleanName) ||
        mediaNameToZipKey.get(cacheKey) ||
        cleanName;

      const zipFile = zip.file(zipKey) || zip.file(cleanName);
      if (!zipFile) return undefined;

      try {
        const bytes = await zipFile.async('uint8array');
        const mime = guessMediaMimeType(cleanName, 'audio');
        const rawBlob = new Blob([bytes as BlobPart], { type: mime });
        const saved = await saveMediaBlob(rawBlob, {
          kind: 'audio',
          name: cleanName.replace(/\.[^.]+$/, '') || 'Anki Audio',
          mimeType: mime,
        });
        savedAudioIdByFilename.set(cacheKey, saved.id);
        extractedMediaCount++;
        return saved.id;
      } catch (err) {
        console.warn(`Skipped unreadable deck audio "${cleanName}":`, err);
        return undefined;
      }
    };

    const now = Date.now();
    const decksByName = new Map<string, Deck>();
    const createdCards: Flashcard[] = [];

    const getOrCreateDeck = (rawDeckName: string): Deck => {
      const normalized =
        !rawDeckName || rawDeckName === 'Default' ? fallbackDeckTitle : rawDeckName;
      const existing = decksByName.get(normalized);
      if (existing) return existing;
      const deck: Deck = {
        id: `deck-apkg-${now}-${decksByName.size}-${Math.random().toString(36).slice(2, 6)}`,
        title: normalized,
        description: `Imported offline from ${file.name} (FSRS enabled)`,
        createdAt: now + decksByName.size,
      };
      decksByName.set(normalized, deck);
      return deck;
    };

    for (let idx = 0; idx < noteRows.length; idx++) {
      const row = noteRows[idx];
      const nid = row[0] != null ? String(row[0]) : String(idx);
      const rawFlds = typeof row[1] === 'string' ? row[1] : '';
      if (!rawFlds) continue;

      const fields = rawFlds.split('\u001f');
      const rawFront = fields[0] || '';
      const rawBack = fields.slice(1).filter((f) => f.trim().length > 0).join('\n\n') || '';

      const frontImgRefs = extractImageSrcsFromHtml(rawFront);
      const backImgRefs = extractImageSrcsFromHtml(rawBack);
      const frontSoundRefs = extractSoundRefsFromHtml(rawFront);
      const backSoundRefs = extractSoundRefsFromHtml(rawBack);

      let frontText = sanitizeAnkiFieldToMarkdown(rawFront);
      let backText = sanitizeAnkiFieldToMarkdown(rawBack);

      // Handle Anki Cloze notes where Back field is often extra info and Front has {{c1::...}}
      if (hasAnkiCloze(frontText)) {
        const clozeAnswer = formatAnkiClozeBack(frontText);
        frontText = formatAnkiClozeFront(frontText);
        backText = backText ? `${clozeAnswer}\n\n---\n${backText}` : clozeAnswer;
      }

      const frontImageId = frontImgRefs[0]
        ? await resolveAndStoreAnkiImage(frontImgRefs[0])
        : undefined;
      const backImageId = backImgRefs[0]
        ? await resolveAndStoreAnkiImage(backImgRefs[0])
        : undefined;
      const frontAudioId = frontSoundRefs[0]
        ? await resolveAndStoreAnkiAudio(frontSoundRefs[0])
        : undefined;
      const backAudioId = backSoundRefs[0]
        ? await resolveAndStoreAnkiAudio(backSoundRefs[0])
        : undefined;

      // Skip totally empty rows
      if (
        !frontText &&
        !frontImageId &&
        !frontAudioId &&
        !backText &&
        !backImageId &&
        !backAudioId
      ) {
        continue;
      }

      const finalFront =
        frontText ||
        (frontImageId
          ? 'Identify this diagram / image:'
          : frontAudioId
          ? 'Listen to the audio prompt:'
          : '(Front)');
      const finalBack =
        backText ||
        (backImageId
          ? 'See attached answer diagram.'
          : backAudioId
          ? 'Listen to the answer audio.'
          : '(No answer)');

      const did = noteToDid.get(nid);
      const ankiDeckName = did ? deckNameByDid[did] || '' : '';
      const targetDeck = getOrCreateDeck(ankiDeckName);

      createdCards.push({
        id: `card-apkg-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        deckId: targetDeck.id,
        front: finalFront,
        back: finalBack,
        ...(frontImageId ? { frontImageId } : {}),
        ...(backImageId ? { backImageId } : {}),
        ...(frontAudioId ? { frontAudioId } : {}),
        ...(backAudioId ? { backAudioId } : {}),
        fsrs: createInitialFsrsState(now),
        interval: 0,
        repetition: 0,
        efactor: 2.5,
        dueDate: now,
      });
    }

    if (createdCards.length === 0) {
      throw new Error('No importable cards were found inside this deck package.');
    }

    const decks = Array.from(decksByName.values());
    await db.transaction('rw', [db.decks, db.cards], async () => {
      await db.decks.bulkAdd(decks);
      await db.cards.bulkAdd(createdCards);
    });

    // Pick deck with the most cards as primary deck to jump to
    const countByDeck = new Map<string, number>();
    for (const c of createdCards) {
      countByDeck.set(c.deckId, (countByDeck.get(c.deckId) || 0) + 1);
    }
    const primaryDeck =
      [...decks].sort(
        (a, b) => (countByDeck.get(b.id) || 0) - (countByDeck.get(a.id) || 0)
      )[0] || decks[0];

    return {
      deckId: primaryDeck.id,
      deckTitle: primaryDeck.title,
      deckCount: decks.length,
      cardCount: createdCards.length,
      mediaCount: extractedMediaCount,
      sourceFileName: file.name,
    };
  } finally {
    try {
      sqlDb.close();
    } catch {
      // ignore
    }
  }
}
