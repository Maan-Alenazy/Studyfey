import { GlobalWorkerOptions, getDocument } from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { db } from '../db';
import type { Deck, Flashcard, FlashcardImportSummary } from '../types';
import { importAnkiApkgFile } from './apkgImporter';
import { parseEpubFromBlob } from './epubParser';
import {
  generateFlashcardsFromDocumentText,
  getFlashcardAiAvailability,
} from './flashcardAi';
import { createInitialFsrsState } from './fsrs';

GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

interface ParsedCardPair {
  front: string;
  back: string;
}

function readFileText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string) || '');
    reader.onerror = () => reject(new Error('Failed to read file text.'));
    reader.readAsText(file);
  });
}

/**
 * RFC-4180 compliant delimited parser supporting quoted multi-line fields and escaped quotes.
 */
function parseDelimitedRecords(text: string, delimiter: string): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');

  for (let i = 0; i < normalized.length; i++) {
    const ch = normalized[i];
    if (inQuotes) {
      if (ch === '"') {
        if (normalized[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
    } else if (ch === '"' && cell.length === 0) {
      inQuotes = true;
    } else if (ch === delimiter) {
      row.push(cell.trim());
      cell = '';
    } else if (ch === '\n') {
      row.push(cell.trim());
      if (row.some((c) => c.length > 0)) {
        rows.push(row);
      }
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell.trim());
  if (row.some((c) => c.length > 0)) {
    rows.push(row);
  }
  return rows;
}

function detectDelimiter(text: string, ext: string): string {
  if (ext === 'tsv') return '\t';
  const sampleLines = text
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0 && !l.trim().startsWith('#'))
    .slice(0, 12);

  const countChar = (ch: string) =>
    sampleLines.reduce((sum, line) => sum + (line.split(ch).length - 1), 0);

  const tabs = countChar('\t');
  const commas = countChar(',');
  const semis = countChar(';');

  if (tabs >= sampleLines.length && tabs >= commas) return '\t';
  if (semis > commas && semis >= sampleLines.length) return ';';
  return ',';
}

function isLikelyHeaderRow(row: string[]): { isHeader: boolean; frontIdx: number; backIdx: number } {
  const lower = row.map((c) => c.toLowerCase().trim());
  const frontLabels = ['front', 'question', 'prompt', 'term', 'word', 'q', 'cue', 'concept'];
  const backLabels = ['back', 'answer', 'definition', 'explanation', 'meaning', 'a', 'response', 'translation'];

  const frontIdx = lower.findIndex((c) => frontLabels.includes(c));
  const backIdx = lower.findIndex((c) => backLabels.includes(c));

  if (frontIdx >= 0 && backIdx >= 0 && frontIdx !== backIdx) {
    return { isHeader: true, frontIdx, backIdx };
  }
  if (frontIdx >= 0 || backIdx >= 0) {
    return {
      isHeader: true,
      frontIdx: frontIdx >= 0 ? frontIdx : 0,
      backIdx: backIdx >= 0 ? backIdx : 1,
    };
  }
  return { isHeader: false, frontIdx: 0, backIdx: 1 };
}

function parseDelimitedCards(text: string, ext: string): ParsedCardPair[] {
  const delimiter = detectDelimiter(text, ext);
  const rows = parseDelimitedRecords(text, delimiter);
  if (rows.length === 0) return [];

  const headerCheck = isLikelyHeaderRow(rows[0]);
  const dataRows = headerCheck.isHeader ? rows.slice(1) : rows;

  const pairs: ParsedCardPair[] = [];
  for (const r of dataRows) {
    const front = (r[headerCheck.frontIdx] || '').trim();
    const back = (r[headerCheck.backIdx] || '').trim();
    if (front && back) {
      pairs.push({ front, back });
    }
  }
  return pairs;
}

function parseMarkdownOrTextCards(text: string): ParsedCardPair[] {
  const normalized = text.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n');
  const pairs: ParsedCardPair[] = [];

  // 1. Check Q: / A: blocks
  const qaMatches = Array.from(
    normalized.matchAll(/(?:^|\n)Q(?:uestion)?:\s*(.+?)\nA(?:nswer)?:\s*([\s\S]*?)(?=\n(?:Q(?:uestion)?:|$)|$)/gi)
  );
  if (qaMatches.length > 0) {
    for (const m of qaMatches) {
      const f = m[1].trim();
      const b = m[2].trim();
      if (f && b) pairs.push({ front: f, back: b });
    }
    if (pairs.length > 0) return pairs;
  }

  // 2. Check tab-separated or "::" separated lines (standard flashcard syntax)
  const nonEmptyLines = normalized
    .split('\n')
    .map((l) => l.trim())
    .filter((l) => l.length > 0);

  const tabLines = nonEmptyLines.filter((l) => l.includes('\t'));
  if (tabLines.length >= 2 && tabLines.length >= nonEmptyLines.length * 0.4) {
    return parseDelimitedCards(normalized, 'tsv');
  }

  const colonPairLines = nonEmptyLines.filter((l) => l.includes('::'));
  if (colonPairLines.length >= 2) {
    for (const line of colonPairLines) {
      const [front, ...rest] = line.split('::');
      const back = rest.join('::').trim();
      if (front.trim() && back) {
        pairs.push({ front: front.trim(), back });
      }
    }
    if (pairs.length > 0) return pairs;
  }

  // 3. Markdown tables (| Front | Back |)
  const lines = normalized.split('\n');
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('|') && line.endsWith('|')) {
      const cells = line
        .slice(1, -1)
        .split('|')
        .map((c) => c.trim());
      const isSeparatorCell = cells[0].replace(/[:\s-]/g, '').length === 0;
      if (
        cells.length >= 2 &&
        cells[0] &&
        cells[1] &&
        !isSeparatorCell &&
        !isLikelyHeaderRow(cells).isHeader
      ) {
        pairs.push({ front: cells[0], back: cells[1] });
      }
    }
  }
  if (pairs.length > 0) return pairs;

  // 4. Definition bullets (`- **Term**: Definition` or `Term: Definition`) + Headings (`## Heading`)
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    const boldDef = line.match(/^[-*]\s*\*\*(.+?)\*\*\s*[:—-]\s*(.+)$/);
    if (boldDef) {
      pairs.push({ front: boldDef[1].trim(), back: boldDef[2].trim() });
      continue;
    }

    if (/^#{2,4}\s+/.test(line)) {
      const heading = line.replace(/^#+\s+/, '').trim();
      const bodyLines: string[] = [];
      for (let j = i + 1; j < Math.min(lines.length, i + 8); j++) {
        if (/^#+\s+/.test(lines[j].trim())) break;
        if (lines[j].trim()) bodyLines.push(lines[j].trim());
      }
      if (heading && bodyLines.length > 0) {
        pairs.push({ front: heading, back: bodyLines.join('\n') });
      }
      continue;
    }

    // Plain `Term - Definition` or `Term: Definition` lines (short term)
    const simpleSep = line.match(/^([^:]{2,70}):\s+(.{4,})$/);
    if (simpleSep && !simpleSep[1].includes('http')) {
      pairs.push({ front: simpleSep[1].trim(), back: simpleSep[2].trim() });
    }
  }

  return pairs;
}

function parseJsonCards(text: string, fallbackTitle: string): { deckTitle: string; pairs: ParsedCardPair[] } {
  const parsed = JSON.parse(text) as unknown;
  const pairs: ParsedCardPair[] = [];
  let deckTitle = fallbackTitle;

  const extractFromArr = (arr: unknown[]) => {
    for (const item of arr) {
      if (!item || typeof item !== 'object') continue;
      const obj = item as Record<string, unknown>;
      const front = String(
        obj.front ?? obj.question ?? obj.prompt ?? obj.term ?? obj.q ?? ''
      ).trim();
      const back = String(
        obj.back ?? obj.answer ?? obj.definition ?? obj.explanation ?? obj.a ?? ''
      ).trim();
      if (front && back) {
        pairs.push({ front, back });
      }
    }
  };

  if (Array.isArray(parsed)) {
    extractFromArr(parsed);
  } else if (parsed && typeof parsed === 'object') {
    const root = parsed as Record<string, unknown>;
    if (typeof root.title === 'string' && root.title.trim()) {
      deckTitle = root.title.trim();
    } else if (
      Array.isArray(root.decks) &&
      root.decks[0] &&
      typeof (root.decks[0] as { title?: string }).title === 'string'
    ) {
      deckTitle = (root.decks[0] as { title: string }).title;
    }
    if (Array.isArray(root.cards)) {
      extractFromArr(root.cards);
    } else if (root.data && typeof root.data === 'object' && Array.isArray((root.data as Record<string, unknown>).cards)) {
      extractFromArr((root.data as Record<string, unknown>).cards as unknown[]);
    }
  }

  return { deckTitle, pairs };
}

async function extractTextFromPdfFile(file: File, maxPages = 18): Promise<string> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  const loadingTask = getDocument({ data: bytes });
  const pdfDoc = await loadingTask.promise;
  const pageCount = Math.min(pdfDoc.numPages, maxPages);
  const parts: string[] = [];

  for (let p = 1; p <= pageCount; p++) {
    const page = await pdfDoc.getPage(p);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => ('str' in item ? item.str : ''))
      .join(' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (pageText) {
      parts.push(pageText);
    }
  }

  try {
    await loadingTask.destroy();
  } catch {
    // ignore cleanup error
  }
  return parts.join('\n\n');
}

async function extractTextFromEpubFile(file: File): Promise<{ title: string; text: string }> {
  const parsed = await parseEpubFromBlob(file);
  const textParts: string[] = [];
  for (const ch of parsed.chapters.slice(0, 12)) {
    if (typeof DOMParser !== 'undefined') {
      const doc = new DOMParser().parseFromString(ch.html, 'text/html');
      const plain = (doc.body?.textContent || '').replace(/\s+/g, ' ').trim();
      if (plain) textParts.push(`## ${ch.title}\n${plain}`);
    } else {
      const plain = ch.html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
      if (plain) textParts.push(`## ${ch.title}\n${plain}`);
    }
  }
  return {
    title: parsed.title && parsed.title !== 'Untitled EPUB' ? parsed.title : file.name.replace(/\.epub$/i, ''),
    text: textParts.join('\n\n'),
  };
}

function buildFallbackCardsFromDocumentText(text: string, title: string): ParsedCardPair[] {
  const parsed = parseMarkdownOrTextCards(text);
  if (parsed.length > 0) return parsed.slice(0, 30);

  // Extract concise definition sentences as active-recall cards
  const sentences = text
    .replace(/\s+/g, ' ')
    .split(/(?<=[.!?])\s+/)
    .map((s) => s.trim())
    .filter((s) => s.length >= 35 && s.length <= 280);

  const pairs: ParsedCardPair[] = [];
  for (const sentence of sentences) {
    const defMatch = sentence.match(/^([A-Z][A-Za-z0-9\s-]{2,45})\s+(?:is|are|refers to|means|defined as)\s+(.+)$/);
    if (defMatch) {
      pairs.push({
        front: `What is ${defMatch[1].trim()}?`,
        back: sentence,
      });
    }
    if (pairs.length >= 15) break;
  }

  if (pairs.length === 0 && sentences.length > 0) {
    // Chunk key paragraphs as review cards
    const chunks = text
      .split(/\n{2,}/)
      .map((c) => c.trim())
      .filter((c) => c.length >= 50)
      .slice(0, 10);
    chunks.forEach((chunk, idx) => {
      pairs.push({
        front: `${title} — Key Concept #${idx + 1}`,
        back: chunk.slice(0, 420),
      });
    });
  }

  return pairs;
}

/**
 * Imports any supported flashcard file (`.apkg`, `.colpkg`, `.tsv`, `.csv`, `.txt`, `.md`,
 * `.json`, `.pdf`, `.epub`) directly into a new FSRS-scheduled Flashcards deck.
 */
export async function importFileIntoFlashcards(file: File): Promise<FlashcardImportSummary> {
  const ext = (file.name.split('.').pop() || '').toLowerCase();
  const baseTitle = file.name.replace(/\.[^/.]+$/, '').trim() || 'Imported Deck';

  if (ext === 'apkg' || ext === 'colpkg') {
    return importAnkiApkgFile(file);
  }

  let deckTitle = baseTitle;
  let pairs: ParsedCardPair[] = [];
  let usedAi = false;

  if (ext === 'tsv' || ext === 'csv') {
    const raw = await readFileText(file);
    pairs = parseDelimitedCards(raw, ext);
  } else if (ext === 'txt' || ext === 'md') {
    const raw = await readFileText(file);
    pairs = parseMarkdownOrTextCards(raw);
    if (pairs.length === 0) {
      pairs = parseDelimitedCards(raw, ext);
    }
  } else if (ext === 'json') {
    const raw = await readFileText(file);
    const jsonRes = parseJsonCards(raw, baseTitle);
    deckTitle = jsonRes.deckTitle;
    pairs = jsonRes.pairs;
  } else if (ext === 'pdf' || ext === 'epub') {
    let extractedText = '';
    if (ext === 'pdf') {
      extractedText = await extractTextFromPdfFile(file);
    } else {
      const epubRes = await extractTextFromEpubFile(file);
      deckTitle = epubRes.title || baseTitle;
      extractedText = epubRes.text;
    }

    if (!extractedText.trim()) {
      throw new Error(
        `No selectable text could be extracted from "${file.name}". If this is a scanned PDF, open it in Notes and use Clip Region to Card instead.`
      );
    }

    const aiStatus = getFlashcardAiAvailability();
    if (aiStatus.available) {
      try {
        pairs = await generateFlashcardsFromDocumentText({
          sourceText: extractedText,
          documentTitle: deckTitle,
          maxCards: 15,
        });
        usedAi = true;
      } catch (err) {
        console.warn('AI flashcard extraction fallback triggered:', err);
        pairs = buildFallbackCardsFromDocumentText(extractedText, deckTitle);
      }
    } else {
      pairs = buildFallbackCardsFromDocumentText(extractedText, deckTitle);
    }
  } else {
    throw new Error(`Unsupported flashcard import format ".${ext}".`);
  }

  if (pairs.length === 0) {
    throw new Error(
      `No Front/Back card pairs were detected in "${file.name}". Try tab/comma-separated rows, Q:/A: lines, or Markdown headings.`
    );
  }

  const now = Date.now();
  const deck: Deck = {
    id: `deck-imp-${now}-${Math.random().toString(36).slice(2, 6)}`,
    title: deckTitle,
    description: usedAi
      ? `AI-extracted from ${file.name} (FSRS scheduled)`
      : `Imported from ${file.name} (FSRS scheduled)`,
    createdAt: now,
  };

  const newCards: Flashcard[] = pairs.map((pair, idx) => ({
    id: `card-imp-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
    deckId: deck.id,
    front: pair.front,
    back: pair.back,
    fsrs: createInitialFsrsState(now),
    interval: 0,
    repetition: 0,
    efactor: 2.5,
    dueDate: now,
  }));

  await db.transaction('rw', [db.decks, db.cards], async () => {
    await db.decks.add(deck);
    await db.cards.bulkAdd(newCards);
  });

  return {
    deckId: deck.id,
    deckTitle: deck.title,
    deckCount: 1,
    cardCount: newCards.length,
    mediaCount: 0,
    sourceFileName: file.name,
    usedAi,
  };
}
