import { db } from '../db';
import { listAllPageAnnotations } from '../db/mediaAndTemplatesDb';
import { extractTextToc } from './textReaderUtils';
import type { Book, Deck, Flashcard, Note, PageAnnotationRecord } from '../types';

export type VaultSearchCategory = 'notes' | 'flashcards' | 'books';

export interface VaultSearchIndex {
  notes: Note[];
  cards: Flashcard[];
  decksById: Map<string, Deck>;
  books: Book[];
  pageAnnotationsByNoteId: Map<string, PageAnnotationRecord[]>;
}

export interface HighlightSegment {
  text: string;
  isMatch: boolean;
}

export interface VaultSearchResult {
  id: string;
  category: VaultSearchCategory;
  title: string;
  snippet: string;
  subtitle: string;
  badge: string;
  score: number;
  noteId?: string;
  deckId?: string;
  cardId?: string;
  bookId?: string;
  pageNumber?: number;
}

export interface GroupedVaultSearchResults {
  notes: VaultSearchResult[];
  flashcards: VaultSearchResult[];
  books: VaultSearchResult[];
  flat: VaultSearchResult[];
}

/**
 * Loads all local stores in parallel into a fast, non-blocking in-memory snapshot
 * for instant Global Vault Search (Ctrl+K / Cmd+K).
 */
export async function loadVaultSearchIndex(): Promise<VaultSearchIndex> {
  const [notes, cards, decks, books, pageAnnotations] = await Promise.all([
    db.notes.toArray(),
    db.cards.toArray(),
    db.decks.toArray(),
    db.books.toArray(),
    listAllPageAnnotations().catch(() => [] as PageAnnotationRecord[]),
  ]);

  const decksById = new Map<string, Deck>(decks.map((d) => [d.id, d]));
  const pageAnnotationsByNoteId = new Map<string, PageAnnotationRecord[]>();
  for (const ann of pageAnnotations) {
    if (!ann.typedNotes || !ann.typedNotes.trim()) continue;
    const list = pageAnnotationsByNoteId.get(ann.noteId) || [];
    list.push(ann);
    pageAnnotationsByNoteId.set(ann.noteId, list);
  }

  return {
    notes: notes.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)),
    cards,
    decksById,
    books: books.sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0)),
    pageAnnotationsByNoteId,
  };
}

/**
 * Safely splits a snippet into plain and highlighted segments (no raw HTML injection).
 */
export function buildHighlightSegments(
  text: string,
  rawQuery: string
): HighlightSegment[] {
  const cleanText = text || '';
  const q = rawQuery.trim();
  if (!q || !cleanText) {
    return [{ text: cleanText, isMatch: false }];
  }

  const lowerText = cleanText.toLowerCase();
  const lowerQ = q.toLowerCase();
  const segments: HighlightSegment[] = [];
  let cursor = 0;

  while (cursor < cleanText.length) {
    const idx = lowerText.indexOf(lowerQ, cursor);
    if (idx === -1) {
      segments.push({ text: cleanText.slice(cursor), isMatch: false });
      break;
    }
    if (idx > cursor) {
      segments.push({ text: cleanText.slice(cursor, idx), isMatch: false });
    }
    segments.push({
      text: cleanText.slice(idx, idx + q.length),
      isMatch: true,
    });
    cursor = idx + q.length;
  }

  return segments.length > 0 ? segments : [{ text: cleanText, isMatch: false }];
}

function makeSnippetWindow(source: string, query: string, maxLen = 120): string {
  const flat = source.replace(/\s+/g, ' ').trim();
  if (!flat) return '';
  if (flat.length <= maxLen) return flat;

  const idx = flat.toLowerCase().indexOf(query.toLowerCase());
  if (idx === -1) {
    return `${flat.slice(0, maxLen - 1)}…`;
  }

  const half = Math.floor((maxLen - query.length) / 2);
  const start = Math.max(0, idx - half);
  const end = Math.min(flat.length, start + maxLen);
  const prefix = start > 0 ? '…' : '';
  const suffix = end < flat.length ? '…' : '';
  return `${prefix}${flat.slice(start, end)}${suffix}`;
}

function findMatchingKatexBlock(content: string, q: string): string | null {
  if (!content.includes('$')) return null;
  const regex = /\$\$[\s\S]*?\$\$|\$[^$\n]+?\$/g;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(content)) !== null) {
    if (match[0].toLowerCase().includes(q)) {
      return match[0];
    }
  }
  return null;
}

/**
 * Searches simultaneously across Notes (titles, Markdown body, KaTeX blocks, tags, page annotations),
 * Flashcards (front, back, deck name), and Books (titles, authors, highlights, cached text/TOC).
 */
export function searchVaultIndex(
  index: VaultSearchIndex,
  rawQuery: string,
  limits = { notes: 8, flashcards: 8, books: 6 }
): GroupedVaultSearchResults {
  const q = rawQuery.trim().toLowerCase();

  // Empty query: show recent notes, flashcards, and books for instant 1-tap navigation
  if (!q) {
    const notes: VaultSearchResult[] = index.notes.slice(0, 4).map((note) => {
      const firstLine =
        note.content
          .split(/\r?\n/)
          .map((l) => l.replace(/^#+\s*/, '').trim())
          .find(Boolean) || 'Written / Stylus Note';
      return {
        id: `note-${note.id}`,
        category: 'notes',
        title: note.title || 'Untitled Note',
        snippet: firstLine.slice(0, 110),
        subtitle:
          note.tags && note.tags.length > 0
            ? note.tags.map((t) => `#${t}`).join(' ')
            : note.canvasMode === 'paged'
            ? 'Paged Note'
            : 'Canvas & Markdown',
        badge: note.sourceFileType ? note.sourceFileType.toUpperCase() : 'Note',
        score: 1,
        noteId: note.id,
      };
    });

    const flashcards: VaultSearchResult[] = index.cards.slice(0, 4).map((card) => {
      const deck = index.decksById.get(card.deckId);
      return {
        id: `card-${card.id}`,
        category: 'flashcards',
        title: (card.front || 'Image Flashcard').replace(/\s+/g, ' ').slice(0, 90),
        snippet: (card.back || '').replace(/\s+/g, ' ').slice(0, 110),
        subtitle: deck ? `Deck: ${deck.title}` : 'Flashcard Deck',
        badge: deck?.title.slice(0, 18) || 'Card',
        score: 1,
        deckId: card.deckId,
        cardId: card.id,
      };
    });

    const books: VaultSearchResult[] = index.books.slice(0, 3).map((book) => ({
      id: `book-${book.id}`,
      category: 'books',
      title: book.title || 'Untitled Book',
      snippet: book.author
        ? `By ${book.author} • Page ${book.currentPage || 1} of ${book.totalPages || 1}`
        : `Page ${book.currentPage || 1} of ${book.totalPages || 1} • ${book.highlights?.length || 0} highlights`,
      subtitle: `${book.type.toUpperCase()} • ${Math.round(book.progress || 0)}% read`,
      badge: book.type.toUpperCase(),
      score: 1,
      bookId: book.id,
      pageNumber: book.currentPage || 1,
    }));

    return {
      notes,
      flashcards,
      books,
      flat: [...notes, ...flashcards, ...books],
    };
  }

  // 1. NOTES: Titles, Markdown body, KaTeX blocks, tags, and typed page annotations
  const noteResults: VaultSearchResult[] = [];
  for (const note of index.notes) {
    const title = note.title || 'Untitled Note';
    const titleLower = title.toLowerCase();
    const content = note.content || '';
    const contentLower = content.toLowerCase();
    const tags = Array.isArray(note.tags) ? note.tags : [];
    const matchedTag = tags.find((t) => t.toLowerCase().includes(q));
    const matchedKatex = findMatchingKatexBlock(content, q);
    const titleHit = titleLower.includes(q);
    const bodyHit = contentLower.includes(q);

    // Check per-page typed annotations (for PDF/EPUB notes)
    const anns = index.pageAnnotationsByNoteId.get(note.id) || [];
    const matchedAnn = anns.find((a) => a.typedNotes.toLowerCase().includes(q));

    if (!titleHit && !bodyHit && !matchedTag && !matchedAnn) continue;

    let score = 0;
    if (titleLower === q) score += 120;
    else if (titleLower.startsWith(q)) score += 90;
    else if (titleHit) score += 70;
    if (matchedTag) score += 55;
    if (matchedKatex) score += 50;
    if (bodyHit) score += 35;
    if (matchedAnn) score += 40;

    let snippet = '';
    let badge = 'Note';
    let pageNumber: number | undefined;

    if (matchedKatex) {
      snippet = makeSnippetWindow(matchedKatex, q, 115);
      badge = 'KaTeX';
    } else if (bodyHit) {
      snippet = makeSnippetWindow(content, q, 120);
      badge = note.canvasMode === 'paged' ? 'Paged' : 'Markdown';
    } else if (matchedAnn) {
      snippet = makeSnippetWindow(matchedAnn.typedNotes, q, 120);
      badge = `Page ${matchedAnn.pageNumber}`;
      pageNumber = matchedAnn.pageNumber;
    } else if (matchedTag) {
      snippet = `Matched tag #${matchedTag}` + (content ? ` — ${makeSnippetWindow(content, q, 85)}` : '');
      badge = `#${matchedTag.slice(0, 14)}`;
    } else {
      snippet = makeSnippetWindow(content || 'Written stylus note', q, 110);
      badge = note.sourceFileType ? note.sourceFileType.toUpperCase() : 'Note';
    }

    noteResults.push({
      id: `note-${note.id}`,
      category: 'notes',
      title,
      snippet,
      subtitle:
        tags.length > 0
          ? tags.map((t) => `#${t}`).join(' ')
          : note.sourceFileName
          ? `Imported: ${note.sourceFileName}`
          : 'Notes Studio',
      badge,
      score,
      noteId: note.id,
      pageNumber,
    });
  }
  noteResults.sort((a, b) => b.score - a.score);

  // 2. FLASHCARDS: Front text, Back text, and Deck Name
  const cardResults: VaultSearchResult[] = [];
  for (const card of index.cards) {
    const deck = index.decksById.get(card.deckId);
    const deckTitle = deck?.title || 'Flashcards';
    const front = card.front || '';
    const back = card.back || '';
    const frontHit = front.toLowerCase().includes(q);
    const backHit = back.toLowerCase().includes(q);
    const deckHit = deckTitle.toLowerCase().includes(q);

    if (!frontHit && !backHit && !deckHit) continue;

    let score = 0;
    if (frontHit) score += 80;
    if (backHit) score += 55;
    if (deckHit) score += 45;

    const snippet = backHit
      ? `Back: ${makeSnippetWindow(back, q, 115)}`
      : frontHit
      ? makeSnippetWindow(front, q, 115)
      : `Deck match • ${makeSnippetWindow(back || front, q, 95)}`;

    cardResults.push({
      id: `card-${card.id}`,
      category: 'flashcards',
      title: (front || 'Visual Flashcard').replace(/\s+/g, ' ').slice(0, 95),
      snippet,
      subtitle: `Deck: ${deckTitle}`,
      badge: deckTitle.slice(0, 18),
      score,
      deckId: card.deckId,
      cardId: card.id,
    });
  }
  cardResults.sort((a, b) => b.score - a.score);

  // 3. BOOKS & IMPORTED DOCUMENTS: Title, Author, Highlights, Cached Text & TOC headings
  const bookResults: VaultSearchResult[] = [];
  for (const book of index.books) {
    const title = book.title || 'Untitled Book';
    const author = book.author || '';
    const titleLower = title.toLowerCase();
    const titleHit = titleLower.includes(q);
    const authorHit = author.toLowerCase().includes(q);

    const matchedHighlight = (book.highlights || []).find(
      (h) =>
        (h.text && h.text.toLowerCase().includes(q)) ||
        (h.note && h.note.toLowerCase().includes(q))
    );

    const isTextBook =
      (book.type === 'md' || book.type === 'txt') &&
      typeof book.contentOrData === 'string' &&
      book.contentOrData.length > 0;

    let matchedTocHeading: { label: string; estimatedPage: number } | null = null;
    let bodySnippet: string | null = null;
    let estimatedPageFromText: number | undefined;

    if (isTextBook) {
      const tocEntries = extractTextToc(
        book.contentOrData,
        book.type === 'md' ? 'md' : 'txt'
      );
      const hitTocIdx = tocEntries.findIndex((entry) =>
        entry.label.toLowerCase().includes(q)
      );
      if (hitTocIdx >= 0) {
        const entry = tocEntries[hitTocIdx];
        const estPage = Math.max(
          1,
          Math.min(
            book.totalPages || 1,
            Math.round(entry.ratio * Math.max(1, book.totalPages || 1)) || 1
          )
        );
        matchedTocHeading = { label: entry.label, estimatedPage: estPage };
      }

      const bodyIdx = book.contentOrData.toLowerCase().indexOf(q);
      if (bodyIdx >= 0) {
        bodySnippet = makeSnippetWindow(book.contentOrData, q, 120);
        const ratio =
          book.contentOrData.length > 0 ? bodyIdx / book.contentOrData.length : 0;
        estimatedPageFromText = Math.max(
          1,
          Math.min(book.totalPages || 1, Math.ceil(ratio * Math.max(1, book.totalPages || 1)))
        );
      }
    }

    if (!titleHit && !authorHit && !matchedHighlight && !matchedTocHeading && !bodySnippet) {
      continue;
    }

    let score = 0;
    if (titleLower === q) score += 110;
    else if (titleHit) score += 80;
    if (matchedTocHeading) score += 65;
    if (matchedHighlight) score += 60;
    if (authorHit) score += 45;
    if (bodySnippet) score += 35;

    let snippet = '';
    let pageNumber = book.currentPage || 1;
    let badge = book.type.toUpperCase();

    if (matchedTocHeading) {
      snippet = `Section: ${matchedTocHeading.label}`;
      pageNumber = matchedTocHeading.estimatedPage;
      badge = `TOC • p.${pageNumber}`;
    } else if (matchedHighlight) {
      snippet = makeSnippetWindow(matchedHighlight.text || matchedHighlight.note || '', q, 115);
      pageNumber = matchedHighlight.page || book.currentPage || 1;
      badge = `Highlight • p.${pageNumber}`;
    } else if (bodySnippet) {
      snippet = bodySnippet;
      pageNumber = estimatedPageFromText || book.currentPage || 1;
      badge = `${book.type.toUpperCase()} • p.${pageNumber}`;
    } else {
      snippet = author
        ? `By ${author} • Page ${pageNumber} of ${book.totalPages || 1}`
        : `Page ${pageNumber} of ${book.totalPages || 1}`;
    }

    bookResults.push({
      id: `book-${book.id}`,
      category: 'books',
      title,
      snippet,
      subtitle: `${book.type.toUpperCase()} • Page ${pageNumber} of ${book.totalPages || 1}`,
      badge,
      score,
      bookId: book.id,
      pageNumber,
    });
  }
  bookResults.sort((a, b) => b.score - a.score);

  const notes = noteResults.slice(0, limits.notes);
  const flashcards = cardResults.slice(0, limits.flashcards);
  const books = bookResults.slice(0, limits.books);

  return {
    notes,
    flashcards,
    books,
    flat: [...notes, ...flashcards, ...books],
  };
}
