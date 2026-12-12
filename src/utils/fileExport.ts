import JSZip from 'jszip';
import { db } from '../db';
import { getFileBlob, saveFileBlob } from '../db/mediaAndTemplatesDb';
import type {
  Book,
  Deck,
  Flashcard,
  FlashcardImportSummary,
  ImportDestinationChoice,
  Note,
  NotePageBackground,
  NotePageSize,
  NotePaperType,
  NoteSourceFileType,
  Stroke,
  Task,
  TaskFolder,
} from '../types';
import { restoreNotebookFromFey, serializeVaultToFeyBundle } from './feyBackup';
import { parseEpubFromBlob, parseEpubFromDataUrl } from './epubParser';
import { importFileIntoFlashcards } from './flashcardFileImporter';
import { renderSingleStroke } from './inkRenderer';
import { getStrokeBoundingBox } from './canvasGeometry';
import {
  getPageBackgroundColors,
  getPageRect,
  loadNoteDefaults,
  PAGE_DIMENSIONS,
} from './noteDefaults';
import { saveBlobToDevice } from './nativeBridge';
import { readPdfPageCountOnly } from './pdfStreamLoader';

export const FLASHCARD_ONLY_EXTENSIONS = ['apkg', 'colpkg', 'tsv'] as const;
export const MULTI_PURPOSE_IMPORT_EXTENSIONS = [
  'pdf',
  'epub',
  'txt',
  'md',
  'markdown',
  'json',
  'csv',
  'docx',
  'pptx',
  'xlsx',
  'xls',
  'png',
  'jpg',
  'jpeg',
  'webp',
  'gif',
  'mp3',
  'm4a',
  'wav',
  'ogg',
  'aac',
] as const;
export const ALLOWED_IMPORT_EXTENSIONS = [
  ...MULTI_PURPOSE_IMPORT_EXTENSIONS,
  ...FLASHCARD_ONLY_EXTENSIONS,
] as const;

export const IMPORT_FILE_ACCEPT =
  '.fey,.apkg,.colpkg,.md,.markdown,.txt,.csv,.tsv,.json,.pdf,.epub,.docx,.pptx,.xlsx,.xls,.png,.jpg,.jpeg,.webp,.gif,.mp3,.m4a,.wav,.ogg,.aac,application/pdf,application/epub+zip,application/vnd.openxmlformats-officedocument.wordprocessingml.document,application/vnd.openxmlformats-officedocument.presentationml.presentation,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/plain,text/markdown,application/json,text/csv,text/tab-separated-values,image/*,audio/*,application/octet-stream';

export function isFlashcardOnlyExtension(ext: string): boolean {
  return (FLASHCARD_ONLY_EXTENSIONS as readonly string[]).includes(ext.toLowerCase());
}

export function getFileExtension(filename: string): string {
  const clean = (filename || '').trim();
  const dot = clean.lastIndexOf('.');
  if (dot <= 0 || dot === clean.length - 1) return '';
  return clean.slice(dot + 1).toLowerCase().trim();
}

export function validateImportFile(
  file: File,
  options: { allowBackup?: boolean } = {}
): { valid: boolean; ext: string; error?: string } {
  const ext = getFileExtension(file.name);
  const allowed: string[] = options.allowBackup
    ? [...ALLOWED_IMPORT_EXTENSIONS, 'fey']
    : [...ALLOWED_IMPORT_EXTENSIONS];

  if (!ext || !allowed.includes(ext)) {
    const label = ext ? `.${ext}` : 'unknown format';
    const expected = options.allowBackup
      ? 'FEY, APKG, PDF, EPUB, DOCX, PPTX, XLSX, MD, TXT, CSV, TSV, JSON, Image, or Audio'
      : 'APKG, PDF, EPUB, DOCX, PPTX, XLSX, MD, TXT, CSV, TSV, JSON, Image, or Audio';
    return {
      valid: false,
      ext,
      error: `Unsupported file (${label}). Please choose a ${expected} file.`,
    };
  }
  return { valid: true, ext };
}

function sanitizeFilename(name: string, fallback = 'studyfey_file'): string {
  const clean = (name || fallback)
    .trim()
    .replace(/[^a-z0-9_\-\s]/gi, '')
    .replace(/\s+/g, '_')
    .toLowerCase();
  return clean || fallback;
}

function triggerBlobDownload(blob: Blob, filename: string) {
  return saveBlobToDevice(blob, filename);
}

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function stripMarkdownToPlainText(md: string): string {
  return md
    .replace(/\r\n/g, '\n')
    .replace(/^#{1,6}\s+/gm, '')
    .replace(/\*\*(.*?)\*\*/g, '$1')
    .replace(/\*(.*?)\*/g, '$1')
    .replace(/`{1,3}([^`]+)`{1,3}/g, '$1')
    .replace(/\[([^\]]+)\]\(([^)]+)\)/g, '$1 ($2)')
    .replace(/^>\s?/gm, '')
    .trim();
}

function drawPaperPatternOnCanvas(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  paperType: NotePaperType,
  bg: NotePageBackground
) {
  const palette = getPageBackgroundColors(bg);
  ctx.fillStyle = palette.fill;
  ctx.fillRect(0, 0, width, height);

  if (paperType === 'blank') return;

  ctx.save();
  ctx.strokeStyle = palette.line;
  ctx.fillStyle = palette.line;
  ctx.lineWidth = 1;

  if (paperType === 'grid') {
    const step = 28;
    ctx.beginPath();
    for (let x = step; x < width; x += step) {
      ctx.moveTo(x, 0);
      ctx.lineTo(x, height);
    }
    for (let y = step; y < height; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  } else if (paperType === 'lined') {
    const step = 32;
    ctx.beginPath();
    for (let y = 56; y < height; y += step) {
      ctx.moveTo(0, y);
      ctx.lineTo(width, y);
    }
    ctx.stroke();
  } else if (paperType === 'dotted') {
    const step = 26;
    for (let y = step; y < height; y += step) {
      for (let x = step; x < width; x += step) {
        ctx.beginPath();
        ctx.arc(x, y, 1.35, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }
  ctx.restore();
}

function renderStrokesOntoContext(
  ctx: CanvasRenderingContext2D,
  strokes: Stroke[],
  offsetX: number,
  offsetY: number,
  scale: number,
  canvasWidth: number,
  canvasHeight: number
) {
  const highlightCanvas = document.createElement('canvas');
  highlightCanvas.width = canvasWidth;
  highlightCanvas.height = canvasHeight;
  const inkCanvas = document.createElement('canvas');
  inkCanvas.width = canvasWidth;
  inkCanvas.height = canvasHeight;

  const hCtx = highlightCanvas.getContext('2d');
  const iCtx = inkCanvas.getContext('2d');
  if (!hCtx || !iCtx) return;

  hCtx.setTransform(scale, 0, 0, scale, -offsetX * scale, -offsetY * scale);
  iCtx.setTransform(scale, 0, 0, scale, -offsetX * scale, -offsetY * scale);

  for (const stroke of strokes) {
    if (!stroke.points || stroke.points.length < 2) continue;
    if (stroke.tool === 'highlighter') {
      renderSingleStroke(hCtx, stroke, { taperEnd: true });
    } else if (stroke.tool === 'eraser') {
      renderSingleStroke(hCtx, stroke);
      renderSingleStroke(iCtx, stroke);
    } else {
      renderSingleStroke(iCtx, stroke, { taperEnd: true });
    }
  }

  ctx.drawImage(highlightCanvas, 0, 0);
  ctx.drawImage(inkCanvas, 0, 0);
}

function renderTextPagesToCanvases(title: string, content: string): HTMLCanvasElement[] {
  const width = 794;
  const height = 1123;
  const marginX = 56;
  const marginTop = 64;
  const marginBottom = 64;
  const maxWidth = width - marginX * 2;
  const lineHeight = 24;

  const plain = stripMarkdownToPlainText(content || '');
  const rawLines = plain ? plain.split('\n') : ['(Empty note)'];

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return [];
  mCtx.font = '15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

  const wrapped: string[] = [];
  for (const rawLine of rawLines) {
    if (!rawLine.trim()) {
      wrapped.push('');
      continue;
    }
    const words = rawLine.split(/\s+/);
    let current = '';
    for (const word of words) {
      const test = current ? `${current} ${word}` : word;
      if (mCtx.measureText(test).width > maxWidth && current) {
        wrapped.push(current);
        current = word;
      } else {
        current = test;
      }
    }
    if (current) wrapped.push(current);
  }

  const pages: HTMLCanvasElement[] = [];
  let lineIdx = 0;

  while (lineIdx < wrapped.length || pages.length === 0) {
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) break;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    let y = marginTop;
    if (pages.length === 0) {
      ctx.fillStyle = '#0f172a';
      ctx.font = 'bold 24px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';
      ctx.fillText(title || 'Untitled Note', marginX, y);
      y += 16;
      ctx.strokeStyle = '#cbd5e1';
      ctx.lineWidth = 1.5;
      ctx.beginPath();
      ctx.moveTo(marginX, y);
      ctx.lineTo(width - marginX, y);
      ctx.stroke();
      y += 32;
    }

    ctx.fillStyle = '#1e293b';
    ctx.font = '15px -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif';

    while (lineIdx < wrapped.length && y <= height - marginBottom) {
      const textLine = wrapped[lineIdx];
      if (textLine) {
        ctx.fillText(textLine, marginX, y);
      }
      y += lineHeight;
      lineIdx++;
    }

    // Footer page stamp
    ctx.fillStyle = '#94a3b8';
    ctx.font = '11px monospace';
    ctx.fillText(`StudyFey · Page ${pages.length + 1}`, marginX, height - 28);

    pages.push(canvas);
    if (lineIdx >= wrapped.length) break;
  }

  return pages;
}

function renderStylusPagesToCanvases(
  note: Note,
  strokes: Stroke[]
): HTMLCanvasElement[] {
  const mode = note.canvasMode || 'infinite';
  const paperType: NotePaperType = note.paperType || 'grid';
  const pageBg: NotePageBackground = note.pageBackground || 'dark';
  const pageSize: NotePageSize = note.pageSize || 'a4';
  const scale = 1.5;

  if (mode === 'paged') {
    const count = Math.max(1, note.pageCount || 1);
    const dim = PAGE_DIMENSIONS[pageSize] || PAGE_DIMENSIONS.a4;
    const canvases: HTMLCanvasElement[] = [];

    for (let i = 0; i < count; i++) {
      const rect = getPageRect(i, pageSize);
      const canvas = document.createElement('canvas');
      canvas.width = Math.round(dim.width * scale);
      canvas.height = Math.round(dim.height * scale);
      const ctx = canvas.getContext('2d');
      if (!ctx) continue;

      ctx.save();
      ctx.scale(scale, scale);
      drawPaperPatternOnCanvas(ctx, dim.width, dim.height, paperType, pageBg);
      ctx.restore();

      const pageStrokes = strokes.filter((s) => {
        if (!s.points || s.points.length < 2) return false;
        const b = getStrokeBoundingBox(s);
        return (
          b.maxY >= rect.y &&
          b.minY <= rect.y + rect.height &&
          b.maxX >= rect.x &&
          b.minX <= rect.x + rect.width
        );
      });

      renderStrokesOntoContext(
        ctx,
        pageStrokes,
        rect.x,
        rect.y,
        scale,
        canvas.width,
        canvas.height
      );

      canvases.push(canvas);
    }
    return canvases;
  }

  // Infinite canvas: crop neatly around all drawn strokes
  if (strokes.length === 0) return [];

  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const s of strokes) {
    if (!s.points || s.points.length === 0) continue;
    const b = getStrokeBoundingBox(s);
    if (b.minX < minX) minX = b.minX;
    if (b.minY < minY) minY = b.minY;
    if (b.maxX > maxX) maxX = b.maxX;
    if (b.maxY > maxY) maxY = b.maxY;
  }

  if (!Number.isFinite(minX)) return [];
  const pad = 48;
  minX -= pad;
  minY -= pad;
  maxX += pad;
  maxY += pad;

  const worldW = Math.max(600, Math.min(2600, maxX - minX));
  const worldH = Math.max(450, Math.min(2600, maxY - minY));
  const canvas = document.createElement('canvas');
  canvas.width = Math.round(worldW * 1.25);
  canvas.height = Math.round(worldH * 1.25);
  const ctx = canvas.getContext('2d');
  if (!ctx) return [];

  ctx.save();
  ctx.scale(1.25, 1.25);
  drawPaperPatternOnCanvas(ctx, worldW, worldH, paperType, pageBg);
  ctx.restore();

  renderStrokesOntoContext(
    ctx,
    strokes,
    minX,
    minY,
    1.25,
    canvas.width,
    canvas.height
  );

  return [canvas];
}

function dataUrlToUint8Array(dataUrl: string): Uint8Array {
  const base64 = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
  const binary = atob(base64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

/**
 * Generates a self-contained valid PDF 1.4 binary from rendered page canvases (JPEG streams).
 * Works 100% offline in both browser and Capacitor Android WebView.
 */
function buildPdfBlobFromCanvases(canvases: HTMLCanvasElement[]): Blob {
  const encoder = new TextEncoder();
  const chunks: Uint8Array[] = [];
  let byteOffset = 0;

  const pushBytes = (bytes: Uint8Array) => {
    chunks.push(bytes);
    byteOffset += bytes.length;
  };
  const pushStr = (str: string) => {
    pushBytes(encoder.encode(str));
  };

  pushStr('%PDF-1.4\n%\xFF\xFF\xFF\xFF\n');

  const offsets: number[] = [0]; // index 0 unused
  const pageObjIds: number[] = [];

  // Object 1 = Catalog, Object 2 = Pages (we write them after computing page objects? No, reserve IDs 1 & 2!)
  // Reserve 1 and 2; write actual objects in ascending ID order so xref is trivial.
  const pageCount = Math.max(1, canvases.length);

  // Page i (0-based):
  //   Page obj ID     = 3 + i * 3
  //   Image XObj ID   = 4 + i * 3
  //   Content obj ID  = 5 + i * 3
  for (let i = 0; i < pageCount; i++) {
    pageObjIds.push(3 + i * 3);
  }

  // Object 1: Catalog
  offsets[1] = byteOffset;
  pushStr('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');

  // Object 2: Pages
  offsets[2] = byteOffset;
  pushStr(
    `2 0 obj\n<< /Type /Pages /Kids [${pageObjIds
      .map((id) => `${id} 0 R`)
      .join(' ')}] /Count ${pageCount} >>\nendobj\n`
  );

  for (let i = 0; i < pageCount; i++) {
    const canvas = canvases[i];
    const pageId = 3 + i * 3;
    const imgId = 4 + i * 3;
    const contentId = 5 + i * 3;

    // Fit page nicely into PDF points (72 dpi, A4 width = 595.28pt)
    const ptWidth = 595.28;
    const ptHeight = Math.max(200, (canvas.height / canvas.width) * ptWidth);

    const jpegDataUrl = canvas.toDataURL('image/jpeg', 0.9);
    const jpegBytes = dataUrlToUint8Array(jpegDataUrl);

    // Page object
    offsets[pageId] = byteOffset;
    pushStr(
      `${pageId} 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${ptWidth.toFixed(
        2
      )} ${ptHeight.toFixed(
        2
      )}] /Resources << /XObject << /Im0 ${imgId} 0 R >> >> /Contents ${contentId} 0 R >>\nendobj\n`
    );

    // Image XObject
    offsets[imgId] = byteOffset;
    pushStr(
      `${imgId} 0 obj\n<< /Type /XObject /Subtype /Image /Width ${canvas.width} /Height ${canvas.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${jpegBytes.length} >>\nstream\n`
    );
    pushBytes(jpegBytes);
    pushStr('\nendstream\nendobj\n');

    // Content Stream drawing the image across the page
    const contentStr = `q\n${ptWidth.toFixed(2)} 0 0 ${ptHeight.toFixed(
      2
    )} 0 0 cm\n/Im0 Do\nQ\n`;
    const contentBytes = encoder.encode(contentStr);
    offsets[contentId] = byteOffset;
    pushStr(
      `${contentId} 0 obj\n<< /Length ${contentBytes.length} >>\nstream\n`
    );
    pushBytes(contentBytes);
    pushStr('endstream\nendobj\n');
  }

  const totalObjects = 2 + pageCount * 3;
  const xrefStart = byteOffset;
  pushStr(`xref\n0 ${totalObjects + 1}\n`);
  pushStr('0000000000 65535 f \n');
  for (let id = 1; id <= totalObjects; id++) {
    const off = String(offsets[id] || 0).padStart(10, '0');
    pushStr(`${off} 00000 n \n`);
  }

  pushStr(
    `trailer\n<< /Size ${totalObjects + 1} /Root 1 0 R >>\nstartxref\n${xrefStart}\n%%EOF`
  );

  return new Blob(chunks as BlobPart[], { type: 'application/pdf' });
}

export function exportNoteAsMarkdown(note: Pick<Note, 'title' | 'content'>) {
  const blob = new Blob([note.content || ''], {
    type: 'text/markdown;charset=utf-8',
  });
  return triggerBlobDownload(blob, `${sanitizeFilename(note.title, 'note')}.md`);
}

export function exportNoteAsText(note: Pick<Note, 'title' | 'content'>) {
  const plain = `${note.title || 'Untitled Note'}\n${'='.repeat(
    Math.min(60, (note.title || 'Untitled Note').length)
  )}\n\n${stripMarkdownToPlainText(note.content || '')}\n`;
  const blob = new Blob([plain], { type: 'text/plain;charset=utf-8' });
  return triggerBlobDownload(blob, `${sanitizeFilename(note.title, 'note')}.txt`);
}

export function exportNoteAsHtml(note: Pick<Note, 'title' | 'content'>) {
  const safeTitle = escapeXml(note.title || 'Untitled Note');
  const paragraphs = stripMarkdownToPlainText(note.content || '')
    .split(/\n{2,}/)
    .map((p) => `<p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`)
    .join('\n');

  const html = `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${safeTitle}</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", Roboto, sans-serif; max-width: 760px; margin: 2.5rem auto; padding: 0 1.25rem; line-height: 1.7; color: #0f172a; background: #ffffff; }
  h1 { border-bottom: 1px solid #e2e8f0; padding-bottom: 0.5rem; }
  p { margin-bottom: 1rem; }
</style>
</head>
<body>
<h1>${safeTitle}</h1>
${paragraphs}
</body>
</html>`;

  const blob = new Blob([html], { type: 'text/html;charset=utf-8' });
  return triggerBlobDownload(blob, `${sanitizeFilename(note.title, 'note')}.html`);
}

export async function exportNoteAsPdf(note: Note, strokes?: Stroke[]) {
  const noteStrokes =
    strokes ?? (await db.strokes.where('noteId').equals(note.id).toArray());

  const canvases: HTMLCanvasElement[] = [];

  // Render stylus pages first if the note is paged or has strokes
  if (note.canvasMode === 'paged' || noteStrokes.length > 0) {
    canvases.push(...renderStylusPagesToCanvases(note, noteStrokes));
  }

  // Also include typed text pages if there is non-default text content or no stylus pages
  const trimmedText = (note.content || '').trim();
  const isDefaultTemplate =
    trimmedText.includes('Write your thoughts, formulas ($E=mc^2$), and summaries here...');
  const hasMeaningfulText = trimmedText.length > 0 && !isDefaultTemplate;
  if (canvases.length === 0 || hasMeaningfulText) {
    canvases.push(...renderTextPagesToCanvases(note.title, note.content));
  }

  const pdfBlob = buildPdfBlobFromCanvases(canvases);
  return await triggerBlobDownload(pdfBlob, `${sanitizeFilename(note.title, 'note')}.pdf`);
}

export async function exportNoteAsEpub(note: Note, strokes?: Stroke[]) {
  const noteStrokes =
    strokes ?? (await db.strokes.where('noteId').equals(note.id).toArray());
  const zip = new JSZip();
  const title = note.title || 'Untitled Note';
  const safeTitle = escapeXml(title);
  const uid = `urn:uuid:studyfey-${note.id}`;
  const modified = new Date().toISOString().replace(/\.\d+Z$/, 'Z');

  // 1. mimetype (must be uncompressed)
  zip.file('mimetype', 'application/epub+zip', { compression: 'STORE' });

  // 2. META-INF/container.xml
  zip.file(
    'META-INF/container.xml',
    `<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container">
  <rootfiles>
    <rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/>
  </rootfiles>
</container>`
  );

  // Optional stylus pages rendered as embedded PNGs
  const stylusCanvases =
    noteStrokes.length > 0 ? renderStylusPagesToCanvases(note, noteStrokes) : [];
  const imageManifestItems: string[] = [];
  const imageHtmlBlocks: string[] = [];

  stylusCanvases.forEach((canvas, idx) => {
    const imgName = `page-${idx + 1}.png`;
    const bytes = dataUrlToUint8Array(canvas.toDataURL('image/png'));
    zip.file(`OEBPS/images/${imgName}`, bytes);
    imageManifestItems.push(
      `    <item id="img-${idx + 1}" href="images/${imgName}" media-type="image/png"/>`
    );
    imageHtmlBlocks.push(
      `<figure style="margin: 1.2em 0; text-align: center;"><img src="images/${imgName}" alt="Stylus Page ${
        idx + 1
      }" style="max-width: 100%; border-radius: 6px;"/><figcaption style="font-size: 0.85em; color: #666;">Stylus Page ${
        idx + 1
      }</figcaption></figure>`
    );
  });

  const textParagraphs = stripMarkdownToPlainText(note.content || '')
    .split(/\n{2,}/)
    .filter((p) => p.trim().length > 0)
    .map((p) => `  <p>${escapeXml(p).replace(/\n/g, '<br/>')}</p>`)
    .join('\n');

  // 3. OEBPS/chapter1.xhtml
  zip.file(
    'OEBPS/chapter1.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en">
<head>
  <title>${safeTitle}</title>
  <meta charset="utf-8"/>
</head>
<body>
  <h1>${safeTitle}</h1>
${textParagraphs || '  <p></p>'}
${imageHtmlBlocks.join('\n')}
</body>
</html>`
  );

  // 4. OEBPS/nav.xhtml
  zip.file(
    'OEBPS/nav.xhtml',
    `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE html>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops">
<head>
  <title>Contents</title>
  <meta charset="utf-8"/>
</head>
<body>
  <nav epub:type="toc" id="toc">
    <h1>Contents</h1>
    <ol>
      <li><a href="chapter1.xhtml">${safeTitle}</a></li>
    </ol>
  </nav>
</body>
</html>`
  );

  // 5. OEBPS/content.opf
  zip.file(
    'OEBPS/content.opf',
    `<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="pub-id">
  <metadata xmlns:dc="http://purl.org/dc/elements/1.1/">
    <dc:identifier id="pub-id">${escapeXml(uid)}</dc:identifier>
    <dc:title>${safeTitle}</dc:title>
    <dc:language>en</dc:language>
    <dc:creator>StudyFey</dc:creator>
    <meta property="dcterms:modified">${modified}</meta>
  </metadata>
  <manifest>
    <item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/>
    <item id="ch1" href="chapter1.xhtml" media-type="application/xhtml+xml"/>
${imageManifestItems.join('\n')}
  </manifest>
  <spine>
    <itemref idref="ch1"/>
  </spine>
</package>`
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/epub+zip',
  });
  return await triggerBlobDownload(blob, `${sanitizeFilename(title, 'note')}.epub`);
}

/**
 * Exports any book stored in the local Books IndexedDB library back to its original file format
 * (.pdf, .epub, .md, or .txt).
 */
export async function exportBookFile(book: Book) {
  const baseName = sanitizeFilename(book.title, 'book');
  if (book.type === 'pdf' || book.type === 'epub') {
    const mime =
      book.type === 'pdf' ? 'application/pdf' : 'application/epub+zip';
    if (book.blobId) {
      const stored = await getFileBlob(book.blobId);
      if (stored?.blob) {
        return triggerBlobDownload(stored.blob, `${baseName}.${book.type}`);
      }
    }
    const bytes = dataUrlToUint8Array(book.contentOrData);
    const blob = new Blob([bytes as BlobPart], { type: mime });
    return triggerBlobDownload(blob, `${baseName}.${book.type}`);
  }

  const mime =
    book.type === 'md'
      ? 'text/markdown;charset=utf-8'
      : 'text/plain;charset=utf-8';
  const blob = new Blob([book.contentOrData || ''], { type: mime });
  return triggerBlobDownload(blob, `${baseName}.${book.type}`);
}

export function exportBookHighlights(book: Book, format: 'md' | 'txt' = 'md') {
  const lines: string[] = [];
  if (format === 'md') {
    lines.push(`# ${book.title} — Reading Highlights & Bookmarks`, '');
    if (book.author) lines.push(`*Author: ${book.author}*`, '');
    if (book.bookmarks.length > 0) {
      lines.push(
        `## Bookmarks`,
        book.bookmarks.map((p) => `- Page/Section ${p}`).join('\n'),
        ''
      );
    }
    lines.push(`## Highlights (${book.highlights.length})`, '');
    for (const hl of book.highlights) {
      lines.push(`> ${hl.text}`);
      if (hl.note || hl.page) {
        lines.push(
          `> — *${hl.page ? `p.${hl.page}` : ''}${
            hl.page && hl.note ? ' · ' : ''
          }${hl.note || ''}*`
        );
      }
      lines.push('');
    }
  } else {
    lines.push(`${book.title} — Reading Highlights & Bookmarks`, '');
    if (book.bookmarks.length > 0) {
      lines.push(`Bookmarks: ${book.bookmarks.join(', ')}`, '');
    }
    for (const hl of book.highlights) {
      lines.push(`"${hl.text}"`);
      if (hl.note || hl.page) {
        lines.push(
          `  (${hl.page ? `p.${hl.page}` : ''}${
            hl.page && hl.note ? ' - ' : ''
          }${hl.note || ''})`
        );
      }
      lines.push('');
    }
  }

  const blob = new Blob([lines.join('\n')], {
    type:
      format === 'md'
        ? 'text/markdown;charset=utf-8'
        : 'text/plain;charset=utf-8',
  });
  return triggerBlobDownload(
    blob,
    `${sanitizeFilename(book.title, 'book')}_highlights.${format}`
  );
}

export interface ImportedFileResult {
  kind: 'note' | 'book' | 'book_and_note' | 'fey_backup' | 'flashcards';
  note?: Note;
  book?: Book;
  flashcards?: FlashcardImportSummary;
  message: string;
}

function readFileAsText(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve((reader.result as string) || '');
    reader.onerror = () => reject(new Error('Failed to read file as text.'));
    reader.readAsText(file);
  });
}

function parseCsvLine(line: string): string[] {
  const cells: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cells.push(current.trim());
      current = '';
    } else {
      current += ch;
    }
  }
  cells.push(current.trim());
  return cells;
}

function formatCsvForEditor(csvText: string, title: string): string {
  const lines = csvText
    .replace(/\r\n/g, '\n')
    .split('\n')
    .filter((l) => l.trim().length > 0);
  if (lines.length === 0) return `# ${title}\n\n`;

  const rows = lines.slice(0, 200).map(parseCsvLine);
  const colCount = Math.max(1, ...rows.map((r) => r.length));
  const normalizeRow = (r: string[]) =>
    Array.from({ length: colCount }, (_, idx) => (r[idx] || '').replace(/\|/g, '\\|'));

  const header = normalizeRow(rows[0]);
  const separator = Array.from({ length: colCount }, () => '---');
  const body = rows.slice(1).map(normalizeRow);

  const mdLines = [
    `# ${title}`,
    '',
    `| ${header.join(' | ')} |`,
    `| ${separator.join(' | ')} |`,
    ...body.map((r) => `| ${r.join(' | ')} |`),
  ];

  if (lines.length > 200) {
    mdLines.push('', `> _Showing first 200 of ${lines.length} CSV rows._`);
  }

  return mdLines.join('\n');
}

function formatJsonForEditor(jsonText: string, title: string): string {
  let pretty = jsonText;
  try {
    pretty = JSON.stringify(JSON.parse(jsonText), null, 2);
  } catch {
    // Keep raw text if malformed JSON
  }
  return `# ${title}\n\n\`\`\`json\n${pretty}\n\`\`\`\n`;
}

/**
 * Destination-aware multi-format file importer:
 * - Validates file extension strictly BEFORE reading/parsing (.mp4/media rejected immediately).
 * - Stores large PDF & EPUB binaries natively as `Blob` records in IndexedDB (never base64 in localStorage).
 * - Supports opening in Notes (direct Markdown/KaTeX edit or paginated PDF/EPUB stylus annotator),
 *   adding to Books (Reader Library), or reusing a single shared Blob ID for both.
 */
export async function importFileWithDestination(
  file: File,
  choice: ImportDestinationChoice,
  options: { folderId?: string | null; allowBackup?: boolean } = {}
): Promise<ImportedFileResult> {
  const check = validateImportFile(file, { allowBackup: options.allowBackup });
  if (!check.valid) {
    throw new Error(check.error || 'Unsupported file type.');
  }

  const ext = check.ext;
  const baseTitle = file.name.replace(/\.[^/.]+$/, '') || 'Imported File';
  const defaults = loadNoteDefaults();
  const now = Date.now();

  if (ext === 'fey') {
    const text = await readFileAsText(file);
    const raw = JSON.parse(text);
    const restoredNote = await restoreNotebookFromFey(raw);
    return {
      kind: 'fey_backup',
      note: restoredNote,
      message: `Restored "${restoredNote.title}" from .fey backup.`,
    };
  }

  // Flashcard-only formats (.apkg, .colpkg, .tsv) or explicit "Flashcards" destination
  if (choice.destination === 'flashcards' || isFlashcardOnlyExtension(ext)) {
    const summary = await importFileIntoFlashcards(file);
    return {
      kind: 'flashcards',
      flashcards: summary,
      message: `Imported ${summary.cardCount} flashcard${summary.cardCount === 1 ? '' : 's'} into "${summary.deckTitle}"${
        summary.mediaCount > 0 ? ` (${summary.mediaCount} diagrams extracted)` : ''
      }.`,
    };
  }

  // Check if a .json file is actually a StudyFey backup bundle
  if (ext === 'json' && options.allowBackup) {
    const text = await readFileAsText(file);
    try {
      const parsed = JSON.parse(text);
      if (parsed && parsed.format === 'studyfey.fey') {
        const restoredNote = await restoreNotebookFromFey(parsed);
        return {
          kind: 'fey_backup',
          note: restoredNote,
          message: `Restored "${restoredNote.title}" from StudyFey backup.`,
        };
      }
    } catch {
      // Treat as regular JSON document
    }
  }

  // Text-based formats (.txt, .md, .markdown, .json, .csv)
  if (ext === 'md' || ext === 'markdown' || ext === 'txt' || ext === 'json' || ext === 'csv') {
    const rawText = await readFileAsText(file);

    if (choice.destination === 'books') {
      const bookType: Book['type'] = ext === 'txt' ? 'txt' : 'md';
      const formattedBookContent =
        ext === 'csv'
          ? formatCsvForEditor(rawText, baseTitle)
          : ext === 'json'
          ? formatJsonForEditor(rawText, baseTitle)
          : rawText;

      const newBook: Book = {
        id: `book-${now}-${Math.random().toString(36).slice(2, 6)}`,
        title: baseTitle,
        type: bookType,
        contentOrData: formattedBookContent,
        fileSize: file.size,
        progress: 0,
        currentPage: 1,
        totalPages: Math.max(1, Math.ceil(formattedBookContent.length / 1800)),
        lastScrollRatio: 0,
        highlights: [],
        bookmarks: [],
        createdAt: now,
      };
      await db.books.add(newBook);
      return {
        kind: 'book',
        book: newBook,
        message: `Added "${file.name}" to Books Reader Library.`,
      };
    }

    const noteContent =
      ext === 'csv'
        ? formatCsvForEditor(rawText, baseTitle)
        : ext === 'json'
        ? formatJsonForEditor(rawText, baseTitle)
        : rawText;

    const newNote: Note = {
      id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
      folderId: options.folderId ?? null,
      title: baseTitle,
      content: noteContent,
      paperType: defaults.paperType,
      canvasMode: defaults.canvasMode,
      pageCount: defaults.initialPageCount,
      pageSize: defaults.pageSize,
      pageBackground: defaults.pageBackground,
      tags: ['Imported', ext.toUpperCase()],
      sourceFileType: ext as NoteSourceFileType,
      sourceFileName: file.name,
      createdAt: now,
      updatedAt: now,
    };
    await db.notes.add(newNote);

    return {
      kind: 'note',
      note: newNote,
      message: `Opened "${file.name}" in Notes for editing & stylus annotation.`,
    };
  }

  // Binary document formats (.pdf, .epub) stored as native Blob in IndexedDB
  if (ext === 'pdf' || ext === 'epub') {
    const mime = ext === 'pdf' ? 'application/pdf' : 'application/epub+zip';
    const blobRecord = await saveFileBlob(file, file.name, file.type || mime);

    let resolvedTitle = baseTitle;
    let resolvedAuthor: string | undefined;
    let totalPages = 1;
    const noteSummaryLines: string[] = [];

    if (ext === 'pdf') {
      try {
        // Stream only PDF metadata (`numPages`) via range chunks — never extract full text or render thumbnails on import
        totalPages = await readPdfPageCountOnly(file);
      } catch (err) {
        console.warn('PDF metadata page-count warning during import:', err);
      }
    } else if (ext === 'epub') {
      try {
        const parsed = await parseEpubFromBlob(file, blobRecord.id);
        if (parsed.title && parsed.title !== 'Untitled EPUB') {
          resolvedTitle = parsed.title;
        }
        if (parsed.author) resolvedAuthor = parsed.author;
        totalPages = Math.max(1, parsed.chapters.length);
        if (parsed.toc.length > 0) {
          noteSummaryLines.push('## Chapters & Table of Contents', '');
          parsed.toc.slice(0, 25).forEach((item, idx) => {
            noteSummaryLines.push(`${idx + 1}. ${item.label}`);
          });
          noteSummaryLines.push('');
        }
      } catch (err) {
        console.warn('EPUB metadata parse warning during import:', err);
      }
    }

    if (choice.destination === 'books') {
      const bookId = `book-${now}-${Math.random().toString(36).slice(2, 6)}`;
      const newBook: Book = {
        id: bookId,
        title: resolvedTitle,
        author: resolvedAuthor,
        type: ext,
        contentOrData: '',
        blobId: blobRecord.id,
        fileSize: file.size,
        progress: 0,
        currentPage: 1,
        totalPages,
        lastScrollRatio: 0,
        highlights: [],
        bookmarks: [],
        createdAt: now,
      };
      await db.books.add(newBook);
      return {
        kind: 'book',
        book: newBook,
        message: `Added "${resolvedTitle}" (.${ext}) to Books Reader Library.`,
      };
    }

    // Destination: Notes (with optional shared-Blob copy in Books)
    let linkedBook: Book | undefined;
    if (choice.alsoKeepInBooks) {
      const bookId = `book-${now}-${Math.random().toString(36).slice(2, 6)}`;
      linkedBook = {
        id: bookId,
        title: resolvedTitle,
        author: resolvedAuthor,
        type: ext,
        contentOrData: '',
        blobId: blobRecord.id, // Reuses exact same Blob record — zero duplicate storage
        fileSize: file.size,
        progress: 0,
        currentPage: 1,
        totalPages,
        lastScrollRatio: 0,
        highlights: [],
        bookmarks: [],
        createdAt: now,
      };
      await db.books.add(linkedBook);
    }

    const companionContent = [
      `# ${resolvedTitle}`,
      '',
      `*Source ${ext.toUpperCase()} (${(file.size / 1024).toFixed(1)} KB) — stored natively in IndexedDB. Handwrite with stylus or type per-page annotations without altering the original file.*`,
      '',
      ...noteSummaryLines,
      '## Overall Study Summary',
      '',
      '- Use the **Annotate** view to write stylus ink and typed notes directly on each page.',
    ].join('\n');

    const newNote: Note = {
      id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
      folderId: options.folderId ?? null,
      title: resolvedTitle,
      content: companionContent,
      paperType: defaults.paperType,
      canvasMode: 'paged',
      pageCount: totalPages,
      pageSize: defaults.pageSize,
      pageBackground: defaults.pageBackground,
      tags: ['Imported', ext.toUpperCase()],
      linkedBookId: linkedBook?.id,
      sourceBlobId: blobRecord.id,
      sourceFileType: ext,
      sourceFileName: file.name,
      sourcePageCount: totalPages,
      createdAt: now,
      updatedAt: now,
    };
    await db.notes.add(newNote);

    return {
      kind: linkedBook ? 'book_and_note' : 'note',
      note: newNote,
      book: linkedBook,
      message: linkedBook
        ? `Opened "${resolvedTitle}" (.${ext}) in Notes and saved a linked copy in Books (shared storage).`
        : `Opened "${resolvedTitle}" (.${ext}) in Notes for paginated stylus & typed annotation.`,
    };
  }

  throw new Error(
    `Unsupported file type ".${ext}". Only PDF, EPUB, TXT, MD, JSON, and CSV files are supported.`
  );
}

/**
 * Legacy wrapper preserved for callers that do not pass an explicit destination.
 */
export async function importExternalStudyFile(
  file: File,
  options: { folderId?: string | null; allowBackup?: boolean } = {}
): Promise<ImportedFileResult> {
  return importFileWithDestination(
    file,
    { destination: 'notes', alsoKeepInBooks: true },
    options
  );
}

/**
 * Exports the complete StudyFey vault (notes as Markdown, books, flashcards, tasks,
 * mind map, Feynman sessions, plus a restorable .fey backup) into a single .zip archive.
 */
export async function exportFullVaultAsZip() {
  const vaultBundle = await serializeVaultToFeyBundle();
  const zip = new JSZip();

  // Lossless restorable StudyFey backup at archive root
  zip.file('studyfey-vault-backup.fey', JSON.stringify(vaultBundle, null, 2));

  // Readable Markdown notes
  const usedNoteNames = new Set<string>();
  for (const note of vaultBundle.notes) {
    let base = sanitizeFilename(note.title, 'note');
    let name = `${base}.md`;
    let n = 2;
    while (usedNoteNames.has(name)) {
      name = `${base}_${n++}.md`;
    }
    usedNoteNames.add(name);
    zip.file(`notes/${name}`, note.content || `# ${note.title || 'Untitled Note'}\n`);
  }

  // Imported books in original formats
  const usedBookNames = new Set<string>();
  for (const book of vaultBundle.books) {
    let base = sanitizeFilename(book.title, 'book');
    let name = `${base}.${book.type}`;
    let n = 2;
    while (usedBookNames.has(name)) {
      name = `${base}_${n++}.${book.type}`;
    }
    usedBookNames.add(name);
    if (book.type === 'pdf' || book.type === 'epub') {
      try {
        if (book.blobId) {
          const stored = await getFileBlob(book.blobId);
          if (stored?.blob) {
            zip.file(`books/${name}`, stored.blob);
            continue;
          }
        }
        if (book.contentOrData) {
          zip.file(`books/${name}`, dataUrlToUint8Array(book.contentOrData));
        }
      } catch {
        // skip malformed data
      }
    } else {
      zip.file(`books/${name}`, book.contentOrData || '');
    }
  }

  // Structured JSON exports for decks/cards, tasks, mind map, and Feynman sessions
  zip.file(
    'flashcards/decks-and-cards.json',
    JSON.stringify({ decks: vaultBundle.decks, cards: vaultBundle.cards }, null, 2)
  );
  zip.file(
    'tasks/tasks.json',
    JSON.stringify({ folders: vaultBundle.taskFolders, tasks: vaultBundle.tasks }, null, 2)
  );
  zip.file(
    'mindmap/graph.json',
    JSON.stringify({ nodes: vaultBundle.mindNodes, edges: vaultBundle.mindEdges }, null, 2)
  );
  zip.file(
    'feynman/sessions.json',
    JSON.stringify(vaultBundle.feynmanSessions, null, 2)
  );

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  return await triggerBlobDownload(blob, `studyfey-vault-${stamp}.zip`);
}

function escapeCsvCell(val: unknown): string {
  const s = val === null || val === undefined ? '' : String(val);
  if (/[",\n\r]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

/**
 * Exports a written Stylus note's canvas (paper background + ruling + strokes) directly as PNG
 * (or a ZIP of page PNGs if multi-page with >1 pages). Works even when called from Markdown or Split view.
 */
export async function exportNoteCanvasAsPng(note: Note, strokes?: Stroke[]) {
  const noteStrokes =
    strokes ?? (await db.strokes.where('noteId').equals(note.id).toArray());
  const baseName = sanitizeFilename(note.title, 'written_note');

  let canvases = renderStylusPagesToCanvases(note, noteStrokes);

  // If infinite canvas has 0 strokes yet, render a clean blank sheet with the note's paper theme
  if (canvases.length === 0) {
    const fallbackCanvas = document.createElement('canvas');
    fallbackCanvas.width = 1200;
    fallbackCanvas.height = 900;
    const ctx = fallbackCanvas.getContext('2d');
    if (ctx) {
      drawPaperPatternOnCanvas(
        ctx,
        fallbackCanvas.width,
        fallbackCanvas.height,
        note.paperType || 'grid',
        note.pageBackground || 'dark'
      );
      canvases = [fallbackCanvas];
    }
  }

  if (canvases.length === 1) {
    const bytes = dataUrlToUint8Array(canvases[0].toDataURL('image/png'));
    const blob = new Blob([bytes as BlobPart], { type: 'image/png' });
    return await triggerBlobDownload(blob, `${baseName}_canvas.png`);
  }

  const zip = new JSZip();
  canvases.forEach((canvas, idx) => {
    const bytes = dataUrlToUint8Array(canvas.toDataURL('image/png'));
    zip.file(`${baseName}_page_${idx + 1}.png`, bytes);
  });
  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
  });
  return await triggerBlobDownload(blob, `${baseName}_pages.zip`);
}

/**
 * Exports all Notes (typed Markdown + written canvas PNGs + lossless .json metadata/strokes) as a single .zip archive.
 */
export async function exportAllNotesAsZip() {
  const [notes, folders, strokes] = await Promise.all([
    db.notes.toArray(),
    db.folders.toArray(),
    db.strokes.toArray(),
  ]);
  const zip = new JSZip();
  const strokesByNote = new Map<string, Stroke[]>();
  for (const s of strokes) {
    const list = strokesByNote.get(s.noteId) || [];
    list.push(s);
    strokesByNote.set(s.noteId, list);
  }

  zip.file(
    'notes-backup.json',
    JSON.stringify({ exportedAt: new Date().toISOString(), folders, notes, strokes }, null, 2)
  );

  const usedNames = new Set<string>();
  for (const note of notes) {
    const base = sanitizeFilename(note.title, 'note');
    let slug = base;
    let n = 2;
    while (usedNames.has(slug)) {
      slug = `${base}_${n++}`;
    }
    usedNames.add(slug);

    zip.file(`typed/${slug}.md`, note.content || `# ${note.title || 'Untitled Note'}\n`);

    const noteStrokes = strokesByNote.get(note.id) || [];
    if (noteStrokes.length > 0 || note.canvasMode === 'paged') {
      const canvases = renderStylusPagesToCanvases(note, noteStrokes);
      canvases.forEach((c, idx) => {
        const suffix = canvases.length > 1 ? `_p${idx + 1}` : '';
        zip.file(`written/${slug}${suffix}.png`, dataUrlToUint8Array(c.toDataURL('image/png')));
      });
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const res = await triggerBlobDownload(blob, `studyfey-notes-${stamp}.zip`);
  return { ...res, count: notes.length };
}

/**
 * Exports Tasks (with folders & subtasks) as JSON, CSV, or Markdown checklist.
 */
export async function exportTasksAsJson(tasks?: Task[], folders?: TaskFolder[]) {
  const [allTasks, allFolders] = await Promise.all([
    tasks ? Promise.resolve(tasks) : db.tasks.toArray(),
    folders ? Promise.resolve(folders) : db.taskFolders.toArray(),
  ]);
  const payload = {
    format: 'studyfey.tasks',
    version: 1,
    exportedAt: new Date().toISOString(),
    folders: allFolders,
    tasks: allTasks,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const res = await triggerBlobDownload(blob, `studyfey-tasks-${stamp}.json`);
  return { ...res, count: allTasks.length };
}

export async function exportTasksAsCsv(tasks?: Task[], folders?: TaskFolder[]) {
  const [allTasks, allFolders] = await Promise.all([
    tasks ? Promise.resolve(tasks) : db.tasks.toArray(),
    folders ? Promise.resolve(folders) : db.taskFolders.toArray(),
  ]);
  const folderNameById = new Map(allFolders.map((f) => [f.id, f.name]));
  const header = [
    'Title',
    'Status',
    'Priority',
    'Horizon',
    'Folder',
    'Subject',
    'Due Date',
    'Description',
    'Subtasks',
  ];
  const rows = [header.map(escapeCsvCell).join(',')];
  for (const t of allTasks) {
    const subtasksText = (t.subtasks || [])
      .map((st) => `[${st.status}] ${st.title}`)
      .join(' | ');
    rows.push(
      [
        t.title,
        t.status,
        t.priority,
        t.horizon || 'general',
        t.folderId ? folderNameById.get(t.folderId) || '' : '',
        t.subject || '',
        t.dueDate || '',
        t.description || '',
        subtasksText,
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
  const stamp = new Date().toISOString().slice(0, 10);
  const res = await triggerBlobDownload(blob, `studyfey-tasks-${stamp}.csv`);
  return { ...res, count: allTasks.length };
}

export async function exportTasksAsMarkdown(tasks?: Task[], folders?: TaskFolder[]) {
  const [allTasks, allFolders] = await Promise.all([
    tasks ? Promise.resolve(tasks) : db.tasks.toArray(),
    folders ? Promise.resolve(folders) : db.taskFolders.toArray(),
  ]);
  const folderNameById = new Map(allFolders.map((f) => [f.id, f.name]));
  const lines: string[] = [
    `# StudyFey Tasks Export`,
    '',
    `*Exported ${new Date().toLocaleString()} · ${allTasks.length} tasks*`,
    '',
  ];
  for (const t of allTasks) {
    const checked = t.status === 'Finished' || t.status === 'Mastered' ? 'x' : ' ';
    const meta: string[] = [t.status, `${t.priority} priority`];
    if (t.folderId && folderNameById.get(t.folderId)) {
      meta.push(`Folder: ${folderNameById.get(t.folderId)}`);
    }
    if (t.subject) meta.push(t.subject);
    if (t.dueDate) meta.push(`Due ${t.dueDate}`);
    lines.push(`- [${checked}] **${t.title}** _(${meta.join(' · ')})_`);
    if (t.description?.trim()) {
      lines.push(`  - ${t.description.trim().replace(/\n+/g, ' ')}`);
    }
    for (const st of t.subtasks || []) {
      const subChecked = st.status === 'Finished' ? 'x' : ' ';
      lines.push(`  - [${subChecked}] ${st.title} _(${st.status})_`);
    }
  }
  const blob = new Blob([lines.join('\n') + '\n'], {
    type: 'text/markdown;charset=utf-8',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const res = await triggerBlobDownload(blob, `studyfey-tasks-${stamp}.md`);
  return { ...res, count: allTasks.length };
}

/**
 * Exports Flashcards (single deck or all decks) as Anki-compatible TSV, CSV, or full FSRS JSON.
 */
export async function exportFlashcardsAsTsv(
  cards?: Flashcard[],
  deckTitle = 'all_flashcards'
) {
  const allCards = cards ?? (await db.cards.toArray());
  const sanitizeTab = (s: string) =>
    (s || '').replace(/\r?\n/g, '<br>').replace(/\t/g, ' ').trim();
  const lines = allCards.map((c) => `${sanitizeTab(c.front)}\t${sanitizeTab(c.back)}`);
  const blob = new Blob([lines.join('\n') + '\n'], {
    type: 'text/tab-separated-values;charset=utf-8',
  });
  const res = await triggerBlobDownload(
    blob,
    `${sanitizeFilename(deckTitle, 'flashcards')}.tsv`
  );
  return { ...res, count: allCards.length };
}

export async function exportFlashcardsAsCsv(
  cards?: Flashcard[],
  decks?: Deck[],
  deckTitle = 'all_flashcards'
) {
  const [allCards, allDecks] = await Promise.all([
    cards ? Promise.resolve(cards) : db.cards.toArray(),
    decks ? Promise.resolve(decks) : db.decks.toArray(),
  ]);
  const deckMap = new Map(allDecks.map((d) => [d.id, d.title]));
  const rows = [
    ['Deck', 'Front', 'Back', 'Interval Days', 'Reps', 'Due Date'].map(escapeCsvCell).join(','),
  ];
  for (const c of allCards) {
    rows.push(
      [
        deckMap.get(c.deckId) || '',
        c.front,
        c.back,
        c.fsrs?.scheduled_days ?? c.interval ?? 0,
        c.fsrs?.reps ?? c.repetition ?? 0,
        c.dueDate ? new Date(c.dueDate).toISOString() : '',
      ]
        .map(escapeCsvCell)
        .join(',')
    );
  }
  const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8' });
  const res = await triggerBlobDownload(
    blob,
    `${sanitizeFilename(deckTitle, 'flashcards')}.csv`
  );
  return { ...res, count: allCards.length };
}

export async function exportFlashcardsAsJson(
  cards?: Flashcard[],
  decks?: Deck[],
  deckTitle = 'all_flashcards'
) {
  const [allCards, allDecks] = await Promise.all([
    cards ? Promise.resolve(cards) : db.cards.toArray(),
    decks ? Promise.resolve(decks) : db.decks.toArray(),
  ]);
  const payload = {
    format: 'studyfey.flashcards',
    version: 1,
    exportedAt: new Date().toISOString(),
    decks: allDecks,
    cards: allCards,
  };
  const blob = new Blob([JSON.stringify(payload, null, 2)], {
    type: 'application/json;charset=utf-8',
  });
  const res = await triggerBlobDownload(
    blob,
    `${sanitizeFilename(deckTitle, 'flashcards')}.json`
  );
  return { ...res, count: allCards.length };
}

/**
 * Exports all Books in the library (original PDF/EPUB/MD/TXT files + highlights/bookmarks Markdown) as a .zip archive.
 */
export async function exportAllBooksAsZip() {
  const books = await db.books.toArray();
  const zip = new JSZip();
  const used = new Set<string>();

  for (const book of books) {
    const base = sanitizeFilename(book.title, 'book');
    let slug = base;
    let n = 2;
    while (used.has(slug)) {
      slug = `${base}_${n++}`;
    }
    used.add(slug);

    if (book.type === 'pdf' || book.type === 'epub') {
      try {
        if (book.blobId) {
          const stored = await getFileBlob(book.blobId);
          if (stored?.blob) {
            zip.file(`books/${slug}.${book.type}`, stored.blob);
          }
        } else if (book.contentOrData) {
          zip.file(`books/${slug}.${book.type}`, dataUrlToUint8Array(book.contentOrData));
        }
      } catch {
        // skip corrupted binary
      }
    } else {
      zip.file(`books/${slug}.${book.type}`, book.contentOrData || '');
    }

    if ((book.highlights && book.highlights.length > 0) || (book.bookmarks && book.bookmarks.length > 0)) {
      const hlLines: string[] = [`# ${book.title} — Highlights & Bookmarks`, ''];
      if (book.bookmarks?.length) {
        hlLines.push(`## Bookmarks`, book.bookmarks.map((p) => `- Page ${p}`).join('\n'), '');
      }
      if (book.highlights?.length) {
        hlLines.push(`## Highlights (${book.highlights.length})`, '');
        for (const hl of book.highlights) {
          hlLines.push(`> ${hl.text}`);
          if (hl.note || hl.page) {
            hlLines.push(`> — *${hl.page ? `p.${hl.page}` : ''}${hl.page && hl.note ? ' · ' : ''}${hl.note || ''}*`);
          }
          hlLines.push('');
        }
      }
      zip.file(`highlights/${slug}_highlights.md`, hlLines.join('\n'));
    }
  }

  const blob = await zip.generateAsync({
    type: 'blob',
    mimeType: 'application/zip',
    compression: 'DEFLATE',
  });
  const stamp = new Date().toISOString().slice(0, 10);
  const res = await triggerBlobDownload(blob, `studyfey-books-${stamp}.zip`);
  return { ...res, count: books.length };
}

