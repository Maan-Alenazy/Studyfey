import JSZip from 'jszip';
import mammoth from 'mammoth';
import * as XLSX from 'xlsx';
import { getDocument, type PDFDocumentLoadingTask } from 'pdfjs-dist';
import {
  cleanupPdfPageProxy,
  openPdfDocumentFromBlob,
  releasePdfCanvas,
} from './pdfStreamLoader';
import { db } from '../db';
import { getFileBlob } from '../db/mediaAndTemplatesDb';
import type {
  Book,
  CanvasImageItem,
  CanvasVoicePin,
  Deck,
  Flashcard,
  FlashcardImportSummary,
  ImportDestinationChoice,
  Note,
} from '../types';
import {
  getFileExtension,
  importFileWithDestination,
  isFlashcardOnlyExtension,
  type ImportedFileResult,
} from './fileExport';
import {
  guessMediaMimeType,
  saveMediaBlob,
} from './mediaStore';
import { compressAndSaveFlashcardImage } from './flashcardMedia';
import { createInitialFsrsState } from './fsrs';
import { loadNoteDefaults, PAGE_DIMENSIONS, PAGE_TOP_MARGIN } from './noteDefaults';
import { dataUrlToUint8Array } from './epubParser';

export const IMAGE_IMPORT_EXTENSIONS = ['png', 'jpg', 'jpeg', 'webp', 'gif'] as const;
export const AUDIO_IMPORT_EXTENSIONS = ['mp3', 'm4a', 'wav', 'ogg', 'aac', 'webm'] as const;
export const OFFICE_IMPORT_EXTENSIONS = ['docx', 'pptx', 'xlsx', 'xls'] as const;

export const UNIVERSAL_IMPORT_ACCEPT = [
  '.fey',
  '.feyquiz',
  '.apkg',
  '.colpkg',
  '.md',
  '.markdown',
  '.txt',
  '.csv',
  '.tsv',
  '.json',
  '.pdf',
  '.epub',
  '.docx',
  '.pptx',
  '.xlsx',
  '.xls',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp3',
  '.m4a',
  '.wav',
  '.ogg',
  '.aac',
  'application/pdf',
  'application/epub+zip',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  'application/vnd.ms-excel',
  'text/plain',
  'text/markdown',
  'text/csv',
  'text/tab-separated-values',
  'application/json',
  'image/*',
  'audio/*',
].join(',');

export type UniversalFileCategory =
  | 'fey'
  | 'feyquiz'
  | 'flashcards'
  | 'book'
  | 'docx'
  | 'pptx'
  | 'xlsx'
  | 'image'
  | 'audio'
  | 'text'
  | 'unsupported';

export function classifyUniversalFile(fileName: string, mimeType = ''): UniversalFileCategory {
  const ext = getFileExtension(fileName);
  const mime = (mimeType || '').toLowerCase();

  if (ext === 'fey') return 'fey';
  if (ext === 'feyquiz') return 'feyquiz';
  if (isFlashcardOnlyExtension(ext)) return 'flashcards';
  if (ext === 'pdf' || ext === 'epub' || mime === 'application/pdf' || mime.includes('epub')) {
    return 'book';
  }
  if (
    ext === 'docx' ||
    mime === 'application/vnd.openxmlformats-officedocument.wordprocessingml.document'
  ) {
    return 'docx';
  }
  if (
    ext === 'pptx' ||
    mime === 'application/vnd.openxmlformats-officedocument.presentationml.presentation'
  ) {
    return 'pptx';
  }
  if (
    ext === 'xlsx' ||
    ext === 'xls' ||
    mime === 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' ||
    mime === 'application/vnd.ms-excel'
  ) {
    return 'xlsx';
  }
  if (
    (IMAGE_IMPORT_EXTENSIONS as readonly string[]).includes(ext) ||
    mime.startsWith('image/')
  ) {
    return 'image';
  }
  if (
    (AUDIO_IMPORT_EXTENSIONS as readonly string[]).includes(ext) ||
    mime.startsWith('audio/')
  ) {
    return 'audio';
  }
  if (ext === 'md' || ext === 'markdown' || ext === 'txt' || ext === 'csv' || ext === 'json') {
    return 'text';
  }
  return 'unsupported';
}

export function isUniversalSupportedFile(file: File): boolean {
  return classifyUniversalFile(file.name, file.type) !== 'unsupported';
}

export interface DetectedStudyFile {
  file: File;
  detectedExt: string;
  category: UniversalFileCategory;
  mimeType: string;
  detectedBy: 'magic-bytes' | 'zip-entries' | 'json-vault' | 'extension' | 'text-heuristic' | 'unknown';
}

const EXT_TO_MIME: Record<string, string> = {
  apkg: 'application/apkg',
  colpkg: 'application/apkg',
  fey: 'application/json',
  feyquiz: 'application/json',
  pdf: 'application/pdf',
  epub: 'application/epub+zip',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  pptx: 'application/vnd.openxmlformats-officedocument.presentationml.presentation',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  xls: 'application/vnd.ms-excel',
  csv: 'text/csv',
  tsv: 'text/tab-separated-values',
  md: 'text/markdown',
  markdown: 'text/markdown',
  txt: 'text/plain',
  json: 'application/json',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  webp: 'image/webp',
  gif: 'image/gif',
  mp3: 'audio/mpeg',
  m4a: 'audio/mp4',
  wav: 'audio/wav',
  ogg: 'audio/ogg',
  aac: 'audio/aac',
};

function bytesStartWith(bytes: Uint8Array, sig: number[], offset = 0): boolean {
  if (bytes.length < offset + sig.length) return false;
  for (let i = 0; i < sig.length; i++) {
    if (bytes[offset + i] !== sig[i]) return false;
  }
  return true;
}

function bytesContainAscii(bytes: Uint8Array, ascii: string, maxSearchOffset = 1024): boolean {
  const limit = Math.min(bytes.length - ascii.length, maxSearchOffset);
  if (limit < 0) return false;
  for (let i = 0; i <= limit; i++) {
    let matched = true;
    for (let j = 0; j < ascii.length; j++) {
      if (bytes[i + j] !== ascii.charCodeAt(j)) {
        matched = false;
        break;
      }
    }
    if (matched) return true;
  }
  return false;
}

function isStudyFeyVaultJsonObject(parsed: unknown): boolean {
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return false;
  const obj = parsed as Record<string, unknown>;
  if (obj.format === 'studyfey.vault.snapshot' && obj.data && typeof obj.data === 'object') {
    return true;
  }
  if (obj.kind === 'notebook' && obj.notebook && typeof obj.notebook === 'object') {
    return true;
  }
  if (
    Array.isArray(obj.notes) ||
    Array.isArray(obj.cards) ||
    Array.isArray(obj.books) ||
    Array.isArray(obj.strokes) ||
    Array.isArray(obj.decks)
  ) {
    return true;
  }
  return false;
}

function countDelimitedFields(line: string, delimiter: string): number {
  let count = 1;
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (!inQuotes && ch === delimiter) {
      count++;
    }
  }
  return count;
}

function looksLikeCsvText(text: string): boolean {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 20);
  if (lines.length < 2) return false;
  // Markdown headings or bullet lists are not CSV
  if (/^#{1,6}\s/.test(lines[0]) || /^[-*+]\s/.test(lines[0])) return false;

  const firstLower = lines[0].toLowerCase().replace(/["'\s]/g, '');
  if (
    firstLower === 'front,back' ||
    firstLower === 'question,answer' ||
    firstLower === 'term,definition' ||
    firstLower === 'prompt,response' ||
    firstLower === 'q,a' ||
    firstLower.startsWith('front,back,') ||
    firstLower.startsWith('question,answer,')
  ) {
    return true;
  }

  const counts = lines.map((line) => countDelimitedFields(line, ','));
  const multiColLines = counts.filter((c) => c >= 2).length;
  if (multiColLines < Math.max(2, Math.ceil(lines.length * 0.65))) return false;
  const baseCols = counts[0];
  if (baseCols < 2) return false;
  const consistentLines = counts.filter((c) => c === baseCols).length;
  return consistentLines >= Math.ceil(lines.length * 0.6);
}

function looksLikeTsvText(text: string): boolean {
  const lines = text
    .replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l.length > 0)
    .slice(0, 20);
  if (lines.length < 2) return false;
  const tabLines = lines.filter((line) => line.includes('\t')).length;
  return tabLines >= Math.max(2, Math.ceil(lines.length * 0.65));
}

function buildNormalizedFilename(
  rawName: string,
  detectedExt: string,
  displayNameHint?: string
): string {
  const preferred = (displayNameHint || rawName || 'imported_file').trim() || 'imported_file';
  if (!detectedExt) return preferred;
  const cleanExt = detectedExt.replace(/^\./, '').toLowerCase();
  const currentExt = getFileExtension(preferred);
  if (currentExt === cleanExt) return preferred;
  if (
    (cleanExt === 'apkg' && currentExt === 'colpkg') ||
    (cleanExt === 'jpg' && currentExt === 'jpeg') ||
    (cleanExt === 'md' && currentExt === 'markdown')
  ) {
    return preferred;
  }
  const stripped =
    currentExt === 'bin' || currentExt === 'tmp' || currentExt === 'zip' || currentExt === 'octet-stream'
      ? preferred.replace(/\.[^/.]+$/, '')
      : preferred;
  return `${stripped || 'imported_file'}.${cleanExt}`;
}

async function detectZipSubformat(
  buffer: ArrayBuffer
): Promise<{ ext: string; category: UniversalFileCategory; mimeType: string } | null> {
  try {
    const zip = await JSZip.loadAsync(buffer);
    const entryNames = Object.keys(zip.files);
    const lowerNames = entryNames.map((n) => n.toLowerCase());

    // 1. Anki deck (.apkg / .colpkg)
    const hasAnkiDb = lowerNames.some(
      (n) =>
        n === 'collection.anki2' ||
        n === 'collection.anki21' ||
        n === 'collection.anki21b' ||
        n.endsWith('/collection.anki2') ||
        n.endsWith('/collection.anki21') ||
        n.endsWith('/collection.anki21b')
    );
    if (hasAnkiDb) {
      return { ext: 'apkg', category: 'flashcards', mimeType: EXT_TO_MIME.apkg };
    }

    // 2. EPUB (`mimetype` === 'application/epub+zip' or `META-INF/container.xml`)
    const mimetypeEntry = zip.file('mimetype') || zip.file(/^mimetype$/i)[0];
    if (mimetypeEntry) {
      try {
        const mimeText = (await mimetypeEntry.async('text')).trim().toLowerCase();
        if (mimeText === 'application/epub+zip') {
          return { ext: 'epub', category: 'book', mimeType: EXT_TO_MIME.epub };
        }
      } catch {
        // continue checking entries
      }
    }

    const hasContentTypes = lowerNames.includes('[content_types].xml');
    if (hasContentTypes) {
      if (lowerNames.some((n) => n.startsWith('word/'))) {
        return { ext: 'docx', category: 'docx', mimeType: EXT_TO_MIME.docx };
      }
      if (lowerNames.some((n) => n.startsWith('ppt/'))) {
        return { ext: 'pptx', category: 'pptx', mimeType: EXT_TO_MIME.pptx };
      }
      if (lowerNames.some((n) => n.startsWith('xl/'))) {
        return { ext: 'xlsx', category: 'xlsx', mimeType: EXT_TO_MIME.xlsx };
      }
    }

    if (
      lowerNames.includes('meta-inf/container.xml') &&
      lowerNames.some((n) => n.endsWith('.opf') || n.endsWith('.xhtml') || n.endsWith('.ncx'))
    ) {
      return { ext: 'epub', category: 'book', mimeType: EXT_TO_MIME.epub };
    }
  } catch {
    // Not a valid ZIP archive
  }
  return null;
}

/**
 * Inspects a File's raw magic bytes, ZIP archive entries, JSON vault schema,
 * ContentResolver display name, and text structure to accurately identify the
 * study format even when Samsung My Files passes an extensionless content:// URI
 * with `application/octet-stream` or a wildcard MIME type.
 */
export async function detectAndNormalizeStudyFile(
  file: File,
  hints?: { displayName?: string; mimeType?: string; uri?: string }
): Promise<DetectedStudyFile> {
  const displayName = (hints?.displayName || file.name || 'imported_file').trim();
  const rawMime = (hints?.mimeType || file.type || '').toLowerCase().split(';')[0].trim();
  const buffer = await file.arrayBuffer();
  const bytes = new Uint8Array(buffer);

  const finalize = (
    ext: string,
    category: UniversalFileCategory,
    mimeType: string,
    detectedBy: DetectedStudyFile['detectedBy']
  ): DetectedStudyFile => {
    const normalizedName = buildNormalizedFilename(file.name, ext, displayName);
    const finalMime = mimeType || EXT_TO_MIME[ext] || file.type || 'application/octet-stream';
    const normalizedFile =
      normalizedName === file.name && file.type === finalMime
        ? file
        : new File([buffer], normalizedName, {
            type: finalMime,
            lastModified: file.lastModified || Date.now(),
          });
    return {
      file: normalizedFile,
      detectedExt: ext,
      category,
      mimeType: finalMime,
      detectedBy,
    };
  };

  // 1. Magic-byte PDF check (`%PDF`)
  if (bytesStartWith(bytes, [0x25, 0x50, 0x44, 0x46]) || bytesContainAscii(bytes, '%PDF-', 1024)) {
    return finalize('pdf', 'book', EXT_TO_MIME.pdf, 'magic-bytes');
  }

  // 2. Magic-byte ZIP check (`PK\x03\x04`, `PK\x05\x06`, `PK\x07\x08`) -> inspect entries
  if (
    bytesStartWith(bytes, [0x50, 0x4b, 0x03, 0x04]) ||
    bytesStartWith(bytes, [0x50, 0x4b, 0x05, 0x06]) ||
    bytesStartWith(bytes, [0x50, 0x4b, 0x07, 0x08])
  ) {
    const zipMatch = await detectZipSubformat(buffer);
    if (zipMatch) {
      return finalize(zipMatch.ext, zipMatch.category, zipMatch.mimeType, 'zip-entries');
    }
  }

  // 3. Magic-byte legacy OLE2 Excel (`.xls`: D0 CF 11 E0 A1 B1 1A E1)
  if (bytesStartWith(bytes, [0xd0, 0xcf, 0x11, 0xe0, 0xa1, 0xb1, 0x1a, 0xe1])) {
    return finalize('xls', 'xlsx', EXT_TO_MIME.xls, 'magic-bytes');
  }

  // 4. Magic-byte Images (PNG, JPEG, GIF, WebP)
  if (bytesStartWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) {
    return finalize('png', 'image', EXT_TO_MIME.png, 'magic-bytes');
  }
  if (bytesStartWith(bytes, [0xff, 0xd8, 0xff])) {
    return finalize('jpg', 'image', EXT_TO_MIME.jpg, 'magic-bytes');
  }
  if (bytesStartWith(bytes, [0x47, 0x49, 0x46, 0x38])) {
    return finalize('gif', 'image', EXT_TO_MIME.gif, 'magic-bytes');
  }
  if (
    bytesStartWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytesStartWith(bytes, [0x57, 0x45, 0x42, 0x50], 8)
  ) {
    return finalize('webp', 'image', EXT_TO_MIME.webp, 'magic-bytes');
  }

  // 5. Magic-byte Audio (WAV, MP3, OGG, M4A)
  if (
    bytesStartWith(bytes, [0x52, 0x49, 0x46, 0x46]) &&
    bytesStartWith(bytes, [0x57, 0x41, 0x56, 0x45], 8)
  ) {
    return finalize('wav', 'audio', EXT_TO_MIME.wav, 'magic-bytes');
  }
  if (
    bytesStartWith(bytes, [0x49, 0x44, 0x33]) ||
    bytesStartWith(bytes, [0xff, 0xfb]) ||
    bytesStartWith(bytes, [0xff, 0xf3]) ||
    bytesStartWith(bytes, [0xff, 0xf2])
  ) {
    return finalize('mp3', 'audio', EXT_TO_MIME.mp3, 'magic-bytes');
  }
  if (bytesStartWith(bytes, [0x4f, 0x67, 0x67, 0x53])) {
    return finalize('ogg', 'audio', EXT_TO_MIME.ogg, 'magic-bytes');
  }
  if (bytesStartWith(bytes, [0x66, 0x74, 0x79, 0x70], 4)) {
    return finalize('m4a', 'audio', EXT_TO_MIME.m4a, 'magic-bytes');
  }

  // 6. Inspect UTF-8 text for StudyFey `.fey` JSON vault snapshots
  const sampleSlice = bytes.subarray(0, Math.min(bytes.length, 8192));
  let hasNullByte = false;
  for (let i = 0; i < sampleSlice.length; i++) {
    if (sampleSlice[i] === 0) {
      hasNullByte = true;
      break;
    }
  }

  let decodedText = '';
  if (!hasNullByte && bytes.length > 0 && bytes.length <= 32 * 1024 * 1024) {
    try {
      decodedText = new TextDecoder('utf-8', { fatal: false }).decode(bytes);
      const trimmed = decodedText.replace(/^\uFEFF/, '').trim();
      if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
        try {
          const parsed = JSON.parse(trimmed);
          if (
            parsed &&
            typeof parsed === 'object' &&
            !Array.isArray(parsed) &&
            (parsed as Record<string, unknown>).format === 'studyfey.feyquiz'
          ) {
            return finalize('feyquiz', 'feyquiz', EXT_TO_MIME.feyquiz, 'json-vault');
          }
          if (isStudyFeyVaultJsonObject(parsed)) {
            return finalize('fey', 'fey', EXT_TO_MIME.fey, 'json-vault');
          }
        } catch {
          // Not valid JSON
        }
      }
    } catch {
      // Ignore text decoding errors
    }
  }

  // 7. Check known display name / filename extension or specific MIME type
  const nameExt = getFileExtension(displayName) || getFileExtension(file.name);
  const extCategory = classifyUniversalFile(displayName, rawMime);
  if (extCategory !== 'unsupported') {
    const chosenExt =
      nameExt && EXT_TO_MIME[nameExt]
        ? nameExt
        : rawMime === 'text/csv' || rawMime === 'application/csv' || rawMime === 'text/comma-separated-values'
          ? 'csv'
          : rawMime === 'text/tab-separated-values'
            ? 'tsv'
            : rawMime === 'text/markdown' || rawMime === 'text/x-markdown'
              ? 'md'
              : rawMime === 'application/json'
                ? 'json'
                : rawMime === 'text/plain'
                  ? 'txt'
                  : nameExt;
    return finalize(chosenExt || 'txt', extCategory, EXT_TO_MIME[chosenExt] || rawMime, 'extension');
  }

  // 8. Text content heuristics for extensionless URIs (`.csv` vs `.tsv` vs `.md`)
  if (!hasNullByte && decodedText.trim().length > 0) {
    if (looksLikeCsvText(decodedText)) {
      return finalize('csv', 'text', EXT_TO_MIME.csv, 'text-heuristic');
    }
    if (looksLikeTsvText(decodedText)) {
      return finalize('tsv', 'flashcards', EXT_TO_MIME.tsv, 'text-heuristic');
    }
    return finalize('md', 'text', EXT_TO_MIME.md, 'text-heuristic');
  }

  return {
    file,
    detectedExt: nameExt || '',
    category: 'unsupported',
    mimeType: rawMime || 'application/octet-stream',
    detectedBy: 'unknown',
  };
}

function getBaseFileTitle(fileName: string, fallback = 'Imported Study File'): string {
  const clean = (fileName || '').replace(/\.[^/.]+$/, '').trim();
  return clean || fallback;
}

function base64ToBlob(base64: string, mimeType: string): Blob {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return new Blob([bytes], { type: mimeType || 'image/png' });
}

/**
 * Converts mammoth-generated HTML into clean Markdown while preserving headings,
 * bold/italic, lists, tables, links, and `studyfey-media://` embedded images.
 */
function htmlToStructuredMarkdown(html: string): string {
  if (!html) return '';
  if (typeof DOMParser === 'undefined') {
    return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim();
  }

  const doc = new DOMParser().parseFromString(html, 'text/html');

  const renderInline = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').replace(/\u00a0/g, ' ');
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (tag === 'br') return '\n';
    if (tag === 'img') {
      const src = el.getAttribute('src') || '';
      const alt = (el.getAttribute('alt') || 'Image').replace(/[\[\]]/g, '');
      if (!src) return '';
      return `\n![${alt}](${src})\n`;
    }

    const inner = Array.from(el.childNodes).map(renderInline).join('');
    if (tag === 'strong' || tag === 'b') {
      return inner.trim() ? `**${inner.trim()}**` : '';
    }
    if (tag === 'em' || tag === 'i') {
      return inner.trim() ? `*${inner.trim()}*` : '';
    }
    if (tag === 'code') {
      return inner.trim() ? `\`${inner.trim()}\`` : '';
    }
    if (tag === 'a') {
      const href = el.getAttribute('href') || '';
      if (href && /^https?:\/\//i.test(href)) {
        return `[${inner.trim() || href}](${href})`;
      }
      return inner;
    }
    if (tag === 'sup') return `^(${inner.trim()})`;
    if (tag === 'sub') return `_(${inner.trim()})`;
    return inner;
  };

  const renderTable = (tableEl: HTMLElement): string => {
    const trs = Array.from(tableEl.querySelectorAll('tr'));
    if (trs.length === 0) return '';
    const matrix = trs.map((tr) =>
      Array.from(tr.children).map((cell) =>
        renderInline(cell)
          .replace(/\s*\n+\s*/g, ' ')
          .replace(/\|/g, '\\|')
          .trim()
      )
    );
    const colCount = Math.max(1, ...matrix.map((r) => r.length));
    const pad = (r: string[]) => Array.from({ length: colCount }, (_, i) => r[i] || '');
    const header = pad(matrix[0]);
    const sep = Array.from({ length: colCount }, () => '---');
    const rows = matrix.slice(1).map(pad);
    return [
      `| ${header.join(' | ')} |`,
      `| ${sep.join(' | ')} |`,
      ...rows.map((r) => `| ${r.join(' | ')} |`),
    ].join('\n');
  };

  const renderList = (listEl: HTMLElement, ordered: boolean, depth = 0): string => {
    const items: string[] = [];
    let counter = 1;
    for (const child of Array.from(listEl.children)) {
      if (child.tagName.toLowerCase() !== 'li') continue;
      const li = child as HTMLElement;
      const nestedBlocks: string[] = [];
      const inlineParts: string[] = [];
      for (const n of Array.from(li.childNodes)) {
        if (n.nodeType === Node.ELEMENT_NODE) {
          const t = (n as HTMLElement).tagName.toLowerCase();
          if (t === 'ul') {
            nestedBlocks.push(renderList(n as HTMLElement, false, depth + 1));
            continue;
          }
          if (t === 'ol') {
            nestedBlocks.push(renderList(n as HTMLElement, true, depth + 1));
            continue;
          }
        }
        inlineParts.push(renderInline(n));
      }
      const indent = '  '.repeat(depth);
      const bullet = ordered ? `${counter++}. ` : '- ';
      const text = inlineParts.join('').replace(/\s*\n+\s*/g, ' ').trim();
      if (text) items.push(`${indent}${bullet}${text}`);
      if (nestedBlocks.length > 0) items.push(...nestedBlocks);
    }
    return items.join('\n');
  };

  const renderBlock = (node: Node): string => {
    if (node.nodeType === Node.TEXT_NODE) {
      return (node.textContent || '').trim();
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return '';
    const el = node as HTMLElement;
    const tag = el.tagName.toLowerCase();

    if (/^h[1-6]$/.test(tag)) {
      const level = Number(tag.charAt(1));
      const text = renderInline(el).replace(/\n+/g, ' ').trim();
      return text ? `${'#'.repeat(level)} ${text}` : '';
    }
    if (tag === 'p') {
      return renderInline(el).trim();
    }
    if (tag === 'ul') {
      return renderList(el, false, 0);
    }
    if (tag === 'ol') {
      return renderList(el, true, 0);
    }
    if (tag === 'table') {
      return renderTable(el);
    }
    if (tag === 'blockquote') {
      const inner = renderInline(el).trim();
      return inner
        ? inner
            .split('\n')
            .map((l) => `> ${l}`)
            .join('\n')
        : '';
    }
    if (tag === 'pre') {
      const code = (el.textContent || '').trim();
      return code ? `\`\`\`\n${code}\n\`\`\`` : '';
    }
    if (tag === 'hr') return '---';
    if (tag === 'img') {
      return renderInline(el).trim();
    }

    const parts = Array.from(el.childNodes).map(renderBlock).filter(Boolean);
    return parts.join('\n\n');
  };

  const blocks = Array.from(doc.body.childNodes).map(renderBlock).filter(Boolean);
  return blocks
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Imports a Word `.docx` file via `mammoth` into an editable Markdown note,
 * extracting embedded images into offline `mediaStore.ts` IndexedDB storage.
 */
export async function importDocxAsNote(
  file: File,
  folderId: string | null = null
): Promise<ImportedFileResult> {
  const arrayBuffer = await file.arrayBuffer();
  const baseTitle = getBaseFileTitle(file.name, 'Word Document');
  let imageCounter = 0;

  const mammothResult = await mammoth.convertToHtml(
    { arrayBuffer },
    {
      convertImage: mammoth.images.imgElement(async (image) => {
        try {
          const base64 = await image.read('base64');
          const mimeType = image.contentType || 'image/png';
          const blob = base64ToBlob(base64, mimeType);
          imageCounter += 1;
          const saved = await saveMediaBlob(blob, {
            kind: 'image',
            name: `${baseTitle}_image_${imageCounter}`,
            mimeType,
          });
          return {
            src: `studyfey-media://${saved.id}`,
            alt: `Document Image ${imageCounter}`,
          };
        } catch {
          return { src: '' };
        }
      }),
    }
  );

  const markdownBody = htmlToStructuredMarkdown(mammothResult.value);
  const hasH1 = /^#\s+\S/m.test(markdownBody);
  const finalContent = hasH1
    ? markdownBody
    : `# ${baseTitle}\n\n${markdownBody || '_Empty Word document._'}`;

  const now = Date.now();
  const defaults = loadNoteDefaults();
  const note: Note = {
    id: `note-docx-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId,
    title: baseTitle,
    content: finalContent,
    paperType: defaults.paperType,
    canvasMode: defaults.canvasMode,
    pageCount: defaults.initialPageCount,
    pageSize: defaults.pageSize,
    pageBackground: defaults.pageBackground,
    tags: ['Imported', 'DOCX'],
    sourceFileType: 'docx',
    sourceFileName: file.name,
    createdAt: now,
    updatedAt: now,
  };

  await db.notes.add(note);
  return {
    kind: 'note',
    note,
    message: `Converted "${file.name}" to an editable Markdown note${
      imageCounter > 0 ? ` (${imageCounter} image${imageCounter === 1 ? '' : 's'} saved offline)` : ''
    }.`,
  };
}

interface ParsedPptxSlide {
  slideNumber: number;
  title: string;
  bullets: string[];
  speakerNotes: string;
  imageMediaIds: string[];
  firstImageBlob?: Blob;
  firstImageName?: string;
}

function getElementsByLocalName(root: Document | Element, localName: string): Element[] {
  const all = root.getElementsByTagName('*');
  const out: Element[] = [];
  for (let i = 0; i < all.length; i++) {
    const el = all[i];
    if (el.localName === localName) out.push(el);
  }
  return out;
}

function extractParagraphsFromXml(xmlDoc: Document | Element): string[] {
  const paragraphs = getElementsByLocalName(xmlDoc, 'p');
  const lines: string[] = [];
  for (const p of paragraphs) {
    const textNodes = getElementsByLocalName(p, 't');
    const combined = textNodes
      .map((t) => t.textContent || '')
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    if (combined) lines.push(combined);
  }
  return lines;
}

function resolveZipRelativePath(baseDir: string, target: string): string {
  const normalizedTarget = target.replace(/\\/g, '/');
  if (normalizedTarget.startsWith('/')) {
    return normalizedTarget.replace(/^\/+/, '');
  }
  const parts = [...baseDir.split('/').filter(Boolean), ...normalizedTarget.split('/')];
  const stack: string[] = [];
  for (const part of parts) {
    if (!part || part === '.') continue;
    if (part === '..') {
      stack.pop();
    } else {
      stack.push(part);
    }
  }
  return stack.join('/');
}

async function parsePptxArchive(file: File): Promise<ParsedPptxSlide[]> {
  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);
  const parser = new DOMParser();

  // Locate ppt/slides/slideN.xml sorted numerically
  const slidePaths = Object.keys(zip.files)
    .filter((name) => /^ppt\/slides\/slide\d+\.xml$/i.test(name) && !zip.files[name].dir)
    .sort((a, b) => {
      const na = parseInt(a.match(/slide(\d+)\.xml$/i)?.[1] || '0', 10);
      const nb = parseInt(b.match(/slide(\d+)\.xml$/i)?.[1] || '0', 10);
      return na - nb;
    });

  if (slidePaths.length === 0) {
    throw new Error('No slides were found inside this PowerPoint (.pptx) file.');
  }

  // Deduplicate media blobs shared across slides
  const mediaIdByZipPath = new Map<string, { id: string; blob: Blob; name: string }>();
  const slides: ParsedPptxSlide[] = [];

  for (let idx = 0; idx < slidePaths.length; idx++) {
    const slidePath = slidePaths[idx];
    const slideNum = parseInt(slidePath.match(/slide(\d+)\.xml$/i)?.[1] || String(idx + 1), 10);
    const xmlText = await zip.file(slidePath)!.async('text');
    const slideDoc = parser.parseFromString(xmlText, 'application/xml');

    let slideTitle = '';
    const bodyLines: string[] = [];

    const shapes = getElementsByLocalName(slideDoc, 'sp');
    for (const sp of shapes) {
      const ph = getElementsByLocalName(sp, 'ph')[0];
      const phType = (ph?.getAttribute('type') || '').toLowerCase();
      const lines = extractParagraphsFromXml(sp);
      if (lines.length === 0) continue;

      if (!slideTitle && (phType === 'title' || phType === 'ctrtitle')) {
        slideTitle = lines.join(' ');
      } else if (phType === 'sldnum' || phType === 'ftr' || phType === 'dt') {
        // Skip slide numbers/footer metadata
        continue;
      } else {
        bodyLines.push(...lines);
      }
    }

    // Also inspect tables in the slide
    const tbls = getElementsByLocalName(slideDoc, 'tbl');
    for (const tbl of tbls) {
      const trs = getElementsByLocalName(tbl, 'tr');
      for (const tr of trs) {
        const cells = getElementsByLocalName(tr, 'tc').map((tc) =>
          extractParagraphsFromXml(tc).join(' ').trim()
        );
        const nonEmpty = cells.filter(Boolean);
        if (nonEmpty.length > 0) {
          bodyLines.push(nonEmpty.join(' — '));
        }
      }
    }

    if (!slideTitle && bodyLines.length > 0) {
      slideTitle = bodyLines.shift() || `Slide ${slideNum}`;
    }
    if (!slideTitle) {
      slideTitle = `Slide ${slideNum}`;
    }

    // Parse slide relationships for embedded images (`ppt/media/*`) & speaker notes
    const relsPath = slidePath.replace(
      /ppt\/slides\/(slide\d+\.xml)$/i,
      'ppt/slides/_rels/$1.rels'
    );
    const imageMediaIds: string[] = [];
    let firstImageBlob: Blob | undefined;
    let firstImageName: string | undefined;
    let speakerNotes = '';

    const relsFile = zip.file(relsPath);
    if (relsFile) {
      try {
        const relsXml = await relsFile.async('text');
        const relsDoc = parser.parseFromString(relsXml, 'application/xml');
        const rels = getElementsByLocalName(relsDoc, 'Relationship');

        for (const rel of rels) {
          const type = (rel.getAttribute('Type') || '').toLowerCase();
          const target = rel.getAttribute('Target') || '';
          if (!target || target.startsWith('http://') || target.startsWith('https://')) {
            continue;
          }
          const resolved = resolveZipRelativePath('ppt/slides', target);

          if (type.endsWith('/image')) {
            const mediaEntry = zip.file(resolved);
            if (!mediaEntry) continue;
            const ext = getFileExtension(resolved);
            if (!['png', 'jpg', 'jpeg', 'webp', 'gif', 'svg'].includes(ext)) continue;

            let cached = mediaIdByZipPath.get(resolved);
            if (!cached) {
              const bytes = await mediaEntry.async('uint8array');
              const mime = guessMediaMimeType(resolved, 'image');
              const blob = new Blob([bytes as BlobPart], { type: mime });
              const fileName = resolved.split('/').pop() || `slide_${slideNum}.${ext || 'png'}`;
              const saved = await saveMediaBlob(blob, {
                kind: 'image',
                name: fileName,
                mimeType: mime,
              });
              cached = { id: saved.id, blob, name: fileName };
              mediaIdByZipPath.set(resolved, cached);
            }
            if (!imageMediaIds.includes(cached.id)) {
              imageMediaIds.push(cached.id);
              if (!firstImageBlob) {
                firstImageBlob = cached.blob;
                firstImageName = cached.name;
              }
            }
          } else if (type.endsWith('/notesslide')) {
            const notesEntry = zip.file(resolved);
            if (notesEntry) {
              const notesXml = await notesEntry.async('text');
              const notesDoc = parser.parseFromString(notesXml, 'application/xml');
              const noteLines = extractParagraphsFromXml(notesDoc).filter(
                (line) => !/^\d+$/.test(line.trim())
              );
              if (noteLines.length > 0) {
                speakerNotes = noteLines.join('\n');
              }
            }
          }
        }
      } catch (err) {
        console.warn(`Skipped slide ${slideNum} rels warning:`, err);
      }
    }

    slides.push({
      slideNumber: slideNum,
      title: slideTitle,
      bullets: bodyLines,
      speakerNotes,
      imageMediaIds,
      firstImageBlob,
      firstImageName,
    });
  }

  return slides;
}

export async function importPptxFile(
  file: File,
  mode: 'note' | 'flashcards',
  folderId: string | null = null
): Promise<ImportedFileResult> {
  const slides = await parsePptxArchive(file);
  const baseTitle = getBaseFileTitle(file.name, 'Presentation');
  const now = Date.now();

  if (mode === 'flashcards') {
    const deck: Deck = {
      id: `deck-pptx-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: baseTitle,
      description: `Generated from ${slides.length} slides in ${file.name} (FSRS ready)`,
      createdAt: now,
    };

    const cards: Flashcard[] = [];
    let mediaCount = 0;

    for (let i = 0; i < slides.length; i++) {
      const s = slides[i];
      const backParts: string[] = [];
      if (s.bullets.length > 0) {
        backParts.push(s.bullets.map((b) => `- ${b}`).join('\n'));
      }
      if (s.speakerNotes) {
        backParts.push(`> **Speaker Notes:** ${s.speakerNotes}`);
      }

      let backImageId: string | undefined;
      if (s.firstImageBlob) {
        try {
          const savedImg = await compressAndSaveFlashcardImage(
            s.firstImageBlob,
            s.firstImageName || `slide_${s.slideNumber}.png`
          );
          backImageId = savedImg.id;
          mediaCount++;
        } catch {
          // ignore uncompressible slide image
        }
      }

      const backText =
        backParts.join('\n\n').trim() ||
        (backImageId ? 'See slide diagram.' : '');
      if (!s.title.trim() && !backText && !backImageId) continue;

      cards.push({
        id: `card-pptx-${now}-${i}-${Math.random().toString(36).slice(2, 6)}`,
        deckId: deck.id,
        front: s.title.trim() || `Slide ${s.slideNumber}`,
        back: backText || '(Refer to slide visual)',
        ...(backImageId ? { backImageId } : {}),
        fsrs: createInitialFsrsState(now),
        interval: 0,
        repetition: 0,
        efactor: 2.5,
        dueDate: now,
      });
    }

    if (cards.length === 0) {
      throw new Error('No flashcard content could be extracted from these slides.');
    }

    await db.transaction('rw', [db.decks, db.cards], async () => {
      await db.decks.add(deck);
      await db.cards.bulkAdd(cards);
    });

    const summary: FlashcardImportSummary = {
      deckId: deck.id,
      deckTitle: deck.title,
      deckCount: 1,
      cardCount: cards.length,
      mediaCount,
      sourceFileName: file.name,
    };

    return {
      kind: 'flashcards',
      flashcards: summary,
      message: `Generated ${cards.length} FSRS flashcard${cards.length === 1 ? '' : 's'} from ${slides.length} slides in "${file.name}".`,
    };
  }

  // Structured Note Mode: one Markdown section per slide with images & notes
  const mdParts: string[] = [`# ${baseTitle}`, ''];
  let totalImages = 0;

  for (const s of slides) {
    mdParts.push(`## Slide ${s.slideNumber}: ${s.title}`);
    mdParts.push('');
    for (const imgId of s.imageMediaIds) {
      totalImages++;
      mdParts.push(`![Slide ${s.slideNumber} Visual](studyfey-media://${imgId})`);
    }
    if (s.imageMediaIds.length > 0) mdParts.push('');

    if (s.bullets.length > 0) {
      for (const b of s.bullets) {
        mdParts.push(`- ${b}`);
      }
      mdParts.push('');
    }
    if (s.speakerNotes) {
      mdParts.push(`> **Speaker Notes:** ${s.speakerNotes.replace(/\n+/g, ' ')}`);
      mdParts.push('');
    }
    mdParts.push('---', '');
  }

  const defaults = loadNoteDefaults();
  const note: Note = {
    id: `note-pptx-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId,
    title: baseTitle,
    content: mdParts.join('\n').trim(),
    paperType: defaults.paperType,
    canvasMode: defaults.canvasMode,
    pageCount: defaults.initialPageCount,
    pageSize: defaults.pageSize,
    pageBackground: defaults.pageBackground,
    tags: ['Imported', 'PPTX', 'Slides'],
    sourceFileType: 'pptx',
    sourceFileName: file.name,
    createdAt: now,
    updatedAt: now,
  };

  await db.notes.add(note);
  return {
    kind: 'note',
    note,
    message: `Imported ${slides.length} slide${slides.length === 1 ? '' : 's'} from "${file.name}" into a structured note${
      totalImages > 0 ? ` (${totalImages} image${totalImages === 1 ? '' : 's'})` : ''
    }.`,
  };
}

function isLikelyHeaderPair(col0: string, col1: string): boolean {
  const a = col0.trim().toLowerCase();
  const b = col1.trim().toLowerCase();
  const frontHeaders = ['front', 'question', 'term', 'prompt', 'word', 'concept', 'cue', 'q'];
  const backHeaders = ['back', 'answer', 'definition', 'meaning', 'explanation', 'response', 'a'];
  return frontHeaders.includes(a) && backHeaders.includes(b);
}

/**
 * Imports an Excel `.xlsx` / `.xls` workbook via `xlsx`:
 * - `mode === 'note'`: Markdown tables for every non-empty sheet
 * - `mode === 'flashcards'`: Imports first 2 columns of each sheet as FSRS flashcards
 */
export async function importXlsxFile(
  file: File,
  mode: 'note' | 'flashcards',
  folderId: string | null = null
): Promise<ImportedFileResult> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array' });
  const baseTitle = getBaseFileTitle(file.name, 'Spreadsheet');
  const now = Date.now();

  if (!workbook.SheetNames || workbook.SheetNames.length === 0) {
    throw new Error('This spreadsheet contains no readable sheets.');
  }

  if (mode === 'flashcards') {
    const pairs: Array<{ front: string; back: string }> = [];
    for (const sheetName of workbook.SheetNames) {
      const sheet = workbook.Sheets[sheetName];
      if (!sheet) continue;
      const rows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
        header: 1,
        defval: '',
        blankrows: false,
      });
      for (let r = 0; r < rows.length; r++) {
        const row = rows[r];
        if (!Array.isArray(row) || row.length < 2) continue;
        const c0 = String(row[0] ?? '').trim();
        const c1 = String(row[1] ?? '').trim();
        if (!c0 && !c1) continue;
        if (r === 0 && isLikelyHeaderPair(c0, c1)) continue;
        if (c0 && c1) {
          pairs.push({ front: c0, back: c1 });
        }
      }
    }

    if (pairs.length === 0) {
      throw new Error(
        'No two-column card pairs were found in the first two columns of this spreadsheet.'
      );
    }

    const deck: Deck = {
      id: `deck-xlsx-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: baseTitle,
      description: `Imported ${pairs.length} rows from ${file.name} (FSRS ready)`,
      createdAt: now,
    };

    const cards: Flashcard[] = pairs.map((pair, idx) => ({
      id: `card-xlsx-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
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
      await db.cards.bulkAdd(cards);
    });

    const summary: FlashcardImportSummary = {
      deckId: deck.id,
      deckTitle: deck.title,
      deckCount: 1,
      cardCount: cards.length,
      mediaCount: 0,
      sourceFileName: file.name,
    };

    return {
      kind: 'flashcards',
      flashcards: summary,
      message: `Imported ${cards.length} FSRS flashcard${cards.length === 1 ? '' : 's'} from "${file.name}".`,
    };
  }

  // Markdown Table Note Mode
  const mdLines: string[] = [`# ${baseTitle}`, ''];
  let totalRowsRendered = 0;

  for (const sheetName of workbook.SheetNames) {
    const sheet = workbook.Sheets[sheetName];
    if (!sheet) continue;
    const rawRows = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
      header: 1,
      defval: '',
      blankrows: false,
    });
    const nonEmptyRows = rawRows.filter(
      (r) => Array.isArray(r) && r.some((cell) => String(cell ?? '').trim().length > 0)
    );
    if (nonEmptyRows.length === 0) continue;

    mdLines.push(`## ${sheetName}`, '');
    const capped = nonEmptyRows.slice(0, 250);
    const colCount = Math.max(1, ...capped.map((r) => r.length));
    const formatRow = (r: unknown[]) =>
      Array.from({ length: colCount }, (_, i) =>
        String(r[i] ?? '')
          .replace(/\r?\n/g, ' ')
          .replace(/\|/g, '\\|')
          .trim()
      );

    const header = formatRow(capped[0]);
    const sep = Array.from({ length: colCount }, () => '---');
    mdLines.push(`| ${header.join(' | ')} |`);
    mdLines.push(`| ${sep.join(' | ')} |`);
    for (const row of capped.slice(1)) {
      mdLines.push(`| ${formatRow(row).join(' | ')} |`);
    }
    totalRowsRendered += capped.length;

    if (nonEmptyRows.length > 250) {
      mdLines.push('', `> _Showing first 250 of ${nonEmptyRows.length} rows in "${sheetName}"._`);
    }
    mdLines.push('');
  }

  const defaults = loadNoteDefaults();
  const note: Note = {
    id: `note-xlsx-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId,
    title: baseTitle,
    content: mdLines.join('\n').trim(),
    paperType: defaults.paperType,
    canvasMode: defaults.canvasMode,
    pageCount: defaults.initialPageCount,
    pageSize: defaults.pageSize,
    pageBackground: defaults.pageBackground,
    tags: ['Imported', 'XLSX', 'Table'],
    sourceFileType: 'xlsx',
    sourceFileName: file.name,
    createdAt: now,
    updatedAt: now,
  };

  await db.notes.add(note);
  return {
    kind: 'note',
    note,
    message: `Imported "${file.name}" (${workbook.SheetNames.length} sheet${
      workbook.SheetNames.length === 1 ? '' : 's'
    }, ${totalRowsRendered} rows) as a Markdown table note.`,
  };
}

/**
 * Imports a standalone image (.png, .jpg, .webp, .gif) into `mediaStore.ts` and creates
 * a ready-to-annotate study note with the image embedded in both Markdown and the S-Pen Canvas.
 */
export async function importImageAsStudyNote(
  file: File,
  folderId: string | null = null
): Promise<ImportedFileResult> {
  const baseTitle = getBaseFileTitle(file.name, 'Image Note');
  const mime = file.type || guessMediaMimeType(file.name, 'image');
  const saved = await saveMediaBlob(file, {
    kind: 'image',
    name: file.name || baseTitle,
    mimeType: mime,
  });

  // Measure natural dimensions to place cleanly on page 1 of the S-Pen Canvas
  const dims = await new Promise<{ w: number; h: number }>((resolve) => {
    const url = URL.createObjectURL(saved.blob);
    const img = new Image();
    img.onload = () => {
      const natW = img.naturalWidth || 640;
      const natH = img.naturalHeight || 480;
      URL.revokeObjectURL(url);
      const maxW = 680;
      const maxH = 820;
      const scale = Math.min(1, maxW / natW, maxH / natH);
      resolve({
        w: Math.max(160, Math.round(natW * scale)),
        h: Math.max(120, Math.round(natH * scale)),
      });
    };
    img.onerror = () => {
      URL.revokeObjectURL(url);
      resolve({ w: 560, h: 400 });
    };
    img.src = url;
  });

  const now = Date.now();
  const defaults = loadNoteDefaults();
  const pageDim = PAGE_DIMENSIONS[defaults.pageSize] || PAGE_DIMENSIONS.a4;
  const x = Math.max(24, Math.round((pageDim.width - dims.w) / 2));
  const y = PAGE_TOP_MARGIN + 40;

  const canvasImage: CanvasImageItem = {
    id: `cimg-${now}-${Math.random().toString(36).slice(2, 6)}`,
    mediaId: saved.id,
    x,
    y,
    width: dims.w,
    height: dims.h,
    name: saved.name,
    createdAt: now,
  };

  const note: Note = {
    id: `note-img-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId,
    title: baseTitle,
    content: `# ${baseTitle}\n\n![${baseTitle}](studyfey-media://${saved.id})\n\n`,
    paperType: defaults.paperType,
    canvasMode: 'paged',
    pageCount: 1,
    pageSize: defaults.pageSize,
    pageBackground: defaults.pageBackground,
    tags: ['Imported', 'Image'],
    sourceFileType: 'image',
    sourceFileName: file.name,
    canvasImages: [canvasImage],
    createdAt: now,
    updatedAt: now,
  };

  await db.notes.add(note);
  return {
    kind: 'note',
    note,
    message: `Imported "${file.name}" into a new note & S-Pen Canvas.`,
  };
}

/**
 * Imports a standalone audio file (.mp3, .m4a, .wav, .ogg, .aac) into `mediaStore.ts`
 * and creates a study note with an inline HTML5 player and a pinned Canvas voice note.
 */
export async function importAudioAsStudyNote(
  file: File,
  folderId: string | null = null
): Promise<ImportedFileResult> {
  const baseTitle = getBaseFileTitle(file.name, 'Audio Note');
  const mime = file.type || guessMediaMimeType(file.name, 'audio');
  const saved = await saveMediaBlob(file, {
    kind: 'audio',
    name: baseTitle,
    mimeType: mime,
  });

  const now = Date.now();
  const defaults = loadNoteDefaults();
  const voicePin: CanvasVoicePin = {
    id: `vpin-${now}-${Math.random().toString(36).slice(2, 6)}`,
    mediaId: saved.id,
    x: 120,
    y: PAGE_TOP_MARGIN + 80,
    label: baseTitle,
    createdAt: now,
  };

  const note: Note = {
    id: `note-audio-${now}-${Math.random().toString(36).slice(2, 6)}`,
    folderId,
    title: baseTitle,
    content: `# ${baseTitle}\n\n[[audio:${saved.id}|${baseTitle}]]\n\n## Listening Notes\n\n- `,
    paperType: defaults.paperType,
    canvasMode: defaults.canvasMode,
    pageCount: defaults.initialPageCount,
    pageSize: defaults.pageSize,
    pageBackground: defaults.pageBackground,
    tags: ['Imported', 'Audio'],
    sourceFileType: 'audio',
    sourceFileName: file.name,
    canvasVoicePins: [voicePin],
    createdAt: now,
    updatedAt: now,
  };

  await db.notes.add(note);
  return {
    kind: 'note',
    note,
    message: `Imported "${file.name}" into an Audio Study Note.`,
  };
}

/**
 * Renders the current page of a PDF Book to a crisp offscreen PNG via local `pdfjs-dist`,
 * stores it in `mediaStore.ts`, and creates a new S-Pen Canvas Note with that PDF page
 * positioned as the canvas background underneath ink strokes.
 */
export async function sendPdfBookPageToStylusCanvas(
  book: Book,
  pageNumber: number
): Promise<Note> {
  if (book.type !== 'pdf') {
    throw new Error('Only PDF books can be rendered as a PDF canvas background.');
  }

  let loadingTask: PDFDocumentLoadingTask;
  if (book.blobId) {
    const stored = await getFileBlob(book.blobId);
    if (!stored?.blob) {
      throw new Error('Could not load PDF file from local storage.');
    }
    loadingTask = await openPdfDocumentFromBlob(stored.blob);
  } else if (book.contentOrData) {
    const bytes = dataUrlToUint8Array(book.contentOrData);
    loadingTask = getDocument({ data: bytes });
  } else {
    throw new Error('PDF data is unavailable for this book.');
  }

  const pdfDoc = await loadingTask.promise;
  try {
    const safePage = Math.min(pdfDoc.numPages, Math.max(1, pageNumber || 1));
    const page = await pdfDoc.getPage(safePage);
    const canvas = document.createElement('canvas');

    let blob: Blob;
    try {
      const baseViewport = page.getViewport({ scale: 1 });
      const targetWidth = 1100;
      const renderScale = Math.min(2.2, Math.max(1.25, targetWidth / Math.max(1, baseViewport.width)));
      const viewport = page.getViewport({ scale: renderScale });

      canvas.width = Math.floor(viewport.width);
      canvas.height = Math.floor(viewport.height);
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Could not initialize canvas renderer.');

      ctx.fillStyle = '#ffffff';
      ctx.fillRect(0, 0, canvas.width, canvas.height);

      await page.render({
        canvasContext: ctx,
        canvas,
        viewport,
      }).promise;

      blob = await new Promise<Blob>((resolve, reject) => {
        canvas.toBlob(
          (b) => (b ? resolve(b) : reject(new Error('Failed to encode PDF page image.'))),
          'image/png'
        );
      });
    } finally {
      cleanupPdfPageProxy(page);
      releasePdfCanvas(canvas);
    }

    const saved = await saveMediaBlob(blob, {
      kind: 'image',
      name: `${book.title} - Page ${safePage}.png`,
      mimeType: 'image/png',
    });

    const now = Date.now();
    const defaults = loadNoteDefaults();
    const pageSize = defaults.pageSize || 'a4';
    const sheetDim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;

    // Fit the rendered PDF page cleanly inside Page 1 of the S-Pen Canvas
    const margin = 18;
    const maxW = sheetDim.width - margin * 2;
    const maxH = sheetDim.height - margin * 2;
    const fit = Math.min(maxW / canvas.width, maxH / canvas.height);
    const drawW = Math.round(canvas.width * fit);
    const drawH = Math.round(canvas.height * fit);
    const drawX = Math.round((sheetDim.width - drawW) / 2);
    const drawY = PAGE_TOP_MARGIN + Math.round((sheetDim.height - drawH) / 2);

    const bgImageItem: CanvasImageItem = {
      id: `cimg-pdf-${now}-${Math.random().toString(36).slice(2, 6)}`,
      mediaId: saved.id,
      x: drawX,
      y: drawY,
      width: drawW,
      height: drawH,
      name: `${book.title} · Page ${safePage}`,
      createdAt: now,
    };

    const noteTitle = `${book.title} — Page ${safePage} (Annotated)`;
    const note: Note = {
      id: `note-pdfpage-${now}-${Math.random().toString(36).slice(2, 6)}`,
      folderId: null,
      title: noteTitle,
      content: `# ${noteTitle}\n\n> Sent from Books Reader (**${book.title}**, Page ${safePage}). Switch to **S-Pen Canvas** to annotate directly over this page.\n\n![Page ${safePage}](studyfey-media://${saved.id})\n`,
      paperType: 'blank',
      canvasMode: 'paged',
      pageCount: 1,
      pageSize,
      pageBackground: 'light',
      tags: ['PDF Page', 'Canvas', 'Annotated'],
      linkedBookId: book.id,
      sourceFileType: 'pdf',
      sourceFileName: `${book.title}.pdf`,
      canvasImages: [bgImageItem],
      createdAt: now,
      updatedAt: now,
    };

    await db.notes.add(note);
    return note;
  } finally {
    await loadingTask.destroy().catch(() => {});
  }
}

/**
 * Universal single entry point for importing ANY supported StudyFey file:
 * `.fey`, `.apkg`, `.colpkg`, `.md`, `.txt`, `.csv`, `.tsv`, `.json`,
 * `.pdf`, `.epub`, `.docx`, `.pptx`, `.xlsx`, `.xls`,
 * `.png`, `.jpg`, `.jpeg`, `.webp`, `.gif`, `.mp3`, `.m4a`, `.wav`, `.ogg`, `.aac`.
 */
export async function importUniversalFile(
  file: File,
  choice: ImportDestinationChoice,
  options: { folderId?: string | null; allowBackup?: boolean } = {}
): Promise<ImportedFileResult> {
  const category = classifyUniversalFile(file.name, file.type);

  if (category === 'unsupported') {
    throw new Error(
      `Unsupported file "${file.name}". Supported formats: .fey, .apkg, .md, .txt, .csv, .pdf, .epub, .docx, .pptx, .xlsx, images, and audio.`
    );
  }

  if (category === 'docx') {
    return importDocxAsNote(file, options.folderId ?? null);
  }

  if (category === 'pptx') {
    return importPptxFile(
      file,
      choice.destination === 'flashcards' ? 'flashcards' : 'note',
      options.folderId ?? null
    );
  }

  if (category === 'xlsx') {
    return importXlsxFile(
      file,
      choice.destination === 'flashcards' ? 'flashcards' : 'note',
      options.folderId ?? null
    );
  }

  if (category === 'image') {
    return importImageAsStudyNote(file, options.folderId ?? null);
  }

  if (category === 'audio') {
    return importAudioAsStudyNote(file, options.folderId ?? null);
  }

  // Delegate .fey, .apkg/.colpkg/.tsv, .pdf/.epub, .md/.txt/.csv/.json to existing robust router
  return importFileWithDestination(file, choice, {
    folderId: options.folderId ?? null,
    allowBackup: options.allowBackup ?? true,
  });
}
