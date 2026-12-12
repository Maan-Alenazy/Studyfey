import {
  getDocument,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import type {
  ExamOption,
  ExamQuestion,
  MatchingPair,
  SequenceItem,
} from '../types/exam';
import { parseNumericValue } from './examGrading';
import {
  cleanupPdfPageProxy,
  openPdfDocumentFromBlob,
} from './pdfStreamLoader';

export const PDF_EXAM_AUTO_PARSE_LIMIT = 50;
export const PDF_EXAM_DEFAULT_RANGE_SIZE = 30;
export const PDF_EXAM_MAX_RANGE_SPAN = 50;

export interface PdfExtractedPage {
  pageNumber: number;
  lines: string[];
  rawText: string;
}

export interface PdfParseResult {
  pages: PdfExtractedPage[];
  questions: ExamQuestion[];
  answerKeyMap: Record<number, string>;
  detectedAnswerKeyCount: number;
}

type SectionKind =
  | 'none'
  | 'mcq'
  | 'true_false'
  | 'fill_blank'
  | 'matching'
  | 'ordering'
  | 'short_answer';

export async function loadPdfDocumentFromBlob(
  blob: Blob
): Promise<PDFDocumentProxy> {
  const task = await openPdfDocumentFromBlob(blob);
  return task.promise;
}

export async function loadPdfDocumentFromBytes(
  data: Uint8Array
): Promise<PDFDocumentProxy> {
  // Always clone bytes because pdf.js transfers/detaches the underlying ArrayBuffer to the worker
  const safeCopy = new Uint8Array(data.byteLength);
  safeCopy.set(data);
  const task = getDocument({ data: safeCopy });
  return task.promise;
}

interface PositionedTextItem {
  str: string;
  x: number;
  y: number;
  width: number;
}

export interface PdfExtractRangeOptions {
  startPage?: number;
  endPage?: number;
  maxPages?: number;
}

/**
 * Extracts layout-ordered lines from a bounded range of PDF pages using pdf.js `getTextContent()`
 * and each text item's `[a,b,c,d,tx,ty]` transform coordinates. Cleans up every PDFPageProxy
 * immediately after extraction so RAM remains flat even on 1,800+ page textbooks.
 */
export async function extractPdfPagesWithLayout(
  pdfDoc: PDFDocumentProxy,
  options: number | PdfExtractRangeOptions = PDF_EXAM_MAX_RANGE_SPAN
): Promise<PdfExtractedPage[]> {
  const opts: PdfExtractRangeOptions =
    typeof options === 'number' ? { maxPages: options } : options;
  const maxSpan = Math.max(1, opts.maxPages ?? PDF_EXAM_MAX_RANGE_SPAN);
  const startPage = Math.max(1, Math.min(pdfDoc.numPages, Math.floor(opts.startPage ?? 1)));
  const requestedEnd =
    typeof opts.endPage === 'number'
      ? Math.floor(opts.endPage)
      : Math.min(pdfDoc.numPages, startPage + maxSpan - 1);
  const endPage = Math.max(
    startPage,
    Math.min(pdfDoc.numPages, requestedEnd, startPage + maxSpan - 1)
  );
  const pages: PdfExtractedPage[] = [];

  for (let p = startPage; p <= endPage; p++) {
    const page = await pdfDoc.getPage(p);
    try {
      const content = await page.getTextContent();
      const items: PositionedTextItem[] = [];

      for (const rawItem of content.items) {
        if (!('str' in rawItem)) continue;
        const str = rawItem.str;
        if (!str || !str.trim()) continue;
        const transform = rawItem.transform as number[] | undefined;
        const x = transform?.[4] ?? 0;
        const y = transform?.[5] ?? 0;
        const width = typeof rawItem.width === 'number' ? rawItem.width : str.length * 4;
        items.push({ str, x, y, width });
      }

      // Group items into horizontal line bands (top-to-bottom = descending Y in PDF coordinates)
      items.sort((a, b) => {
        if (Math.abs(a.y - b.y) > 3.5) return b.y - a.y;
        return a.x - b.x;
      });

      const lineGroups: Array<{ y: number; items: PositionedTextItem[] }> = [];
      for (const item of items) {
        const existing = lineGroups.find((g) => Math.abs(g.y - item.y) <= 3.5);
        if (existing) {
          existing.items.push(item);
        } else {
          lineGroups.push({ y: item.y, items: [item] });
        }
      }

      const lines: string[] = [];
      for (const group of lineGroups) {
        group.items.sort((a, b) => a.x - b.x);
        let lineStr = '';
        let prevEndX = -Infinity;
        for (const item of group.items) {
          const gap = item.x - prevEndX;
          if (lineStr.length > 0 && gap > 2.2) {
            // Preserve visible multi-column table separation (`gap > 15pt`) with 3 spaces
            lineStr += gap > 15 ? '   ' : ' ';
          }
          lineStr += item.str;
          prevEndX = item.x + item.width;
        }
        const cleaned = lineStr.replace(/\s+$/g, '').trim();
        if (cleaned) lines.push(cleaned);
      }

      pages.push({
        pageNumber: p,
        lines,
        rawText: lines.join('\n'),
      });
    } finally {
      cleanupPdfPageProxy(page);
    }
  }

  return pages;
}

const SECTION_HEADER_LINE_REGEX =
  /^(?:Section|Part)\s+[A-Z0-9]+(?:[:.\s\-–—]|$)/i;

const INLINE_SECTION_HEADER_SPLIT_REGEX =
  /(?:\s{2,}|\s+(?=(?:Section|Part)\s+[A-Z0-9]+\s*[:.\-–—]))(?=(?:Section|Part)\s+[A-Z0-9]+(?:[:.\s\-–—]|$))/i;

function detectSectionKindFromText(text: string): SectionKind {
  if (/\bmatch(?:ing)?\b/i.test(text)) return 'matching';
  if (/\b(?:order(?:ing)?|sequenc(?:e|ing)|chronolog(?:ical)?|rank(?:ing)?|arrange)\b/i.test(text)) {
    return 'ordering';
  }
  if (/\btrue\s*(?:or|\/)\s*false\b|\bt\s*\/\s*f\b/i.test(text)) return 'true_false';
  if (/\bfill\b.*\bblank/i.test(text)) return 'fill_blank';
  if (/\bmultiple\s*choice\b|\bmcq\b/i.test(text)) return 'mcq';
  if (/\bshort\s*answer\b|\bopen[\s-]ended\b|\bessay\b|\bwritten\s*response\b/i.test(text)) {
    return 'short_answer';
  }
  return 'none';
}

/**
 * Strips any `Section X: ...` / `Part X: ...` header (and any trailing bare question number
 * like `Section B: Matching 6.`) from a line. If a full numbered question was merged onto the
 * same line after the section header, splits and returns that question cleanly.
 */
function inspectSectionHeaderLine(line: string): {
  isSectionHeader: boolean;
  sectionKind: SectionKind;
  sectionTitle: string;
  trailingQuestionLine: string | null;
} {
  const trimmed = line.trim();
  if (!SECTION_HEADER_LINE_REGEX.test(trimmed)) {
    return {
      isSectionHeader: false,
      sectionKind: 'none',
      sectionTitle: '',
      trailingQuestionLine: null,
    };
  }

  // Check if a full numbered question got merged onto the same line after the section title
  // e.g. `Section B: True or False   5. Water boils at 100°C.`
  const mergedQMatch = trimmed.match(
    /^((?:Section|Part)\s+[A-Z0-9]+[^\n]*?)(?:\s{2,}|\s+)(?:Question\s+|Q\.?\s*)?(\d{1,3})\s*[.):]\s+([A-Za-z].{5,})$/i
  );
  if (mergedQMatch) {
    const headerPart = mergedQMatch[1].trim();
    const trailingQ = `${mergedQMatch[2]}. ${mergedQMatch[3].trim()}`;
    return {
      isSectionHeader: true,
      sectionKind: detectSectionKindFromText(headerPart),
      sectionTitle: headerPart,
      trailingQuestionLine: trailingQ,
    };
  }

  // Strip trailing bare question number or range like `Section B: Matching 6.`
  const cleanedTitle = trimmed.replace(/\s+(?:Q\.?\s*)?\d{1,3}\s*[.):]?\s*$/i, '').trim();
  return {
    isSectionHeader: true,
    sectionKind: detectSectionKindFromText(cleanedTitle),
    sectionTitle: cleanedTitle,
    trailingQuestionLine: null,
  };
}

/**
 * Strips any inline/trailing section header (and trailing bare question number) that got
 * merged onto the end of a previous option or question line (e.g. `D. Pascal   Section B: Matching 6.`).
 */
function stripTrailingSectionHeaderFromContentLine(line: string): {
  cleanedLine: string;
  detachedSectionKind: SectionKind;
  detachedQuestionLine: string | null;
} {
  const idxMatch = line.match(INLINE_SECTION_HEADER_SPLIT_REGEX);
  if (!idxMatch || typeof idxMatch.index !== 'number' || idxMatch.index <= 0) {
    return {
      cleanedLine: line.trim(),
      detachedSectionKind: 'none',
      detachedQuestionLine: null,
    };
  }

  const leftPart = line.slice(0, idxMatch.index).trim();
  const rightPart = line.slice(idxMatch.index).trim();
  const inspected = inspectSectionHeaderLine(rightPart);
  if (!inspected.isSectionHeader) {
    return {
      cleanedLine: line.trim(),
      detachedSectionKind: 'none',
      detachedQuestionLine: null,
    };
  }

  return {
    cleanedLine: leftPart,
    detachedSectionKind: inspected.sectionKind,
    detachedQuestionLine: inspected.trailingQuestionLine,
  };
}

/**
 * Normalizes a parsed Answer Key value:
 * - `(C)`, `[C]`, `Option C`, `C.` -> `C` (when purely a letter answer)
 * - Preserves full text for non-MCQ answers (`True`, `9.81`, `B, D, C, A`, `1-C, 2-A`, etc.)
 */
function normalizeAnswerKeyValue(raw: string): string {
  const trimmed = raw
    .replace(/^[\s:|–—-]+/, '')
    .replace(/[\s,;]+$/, '')
    .trim();
  if (!trimmed) return '';

  // Pure letter formats: `C`, `(C)`, `[C]`, `C.`, `Option C`, `Choice C`
  const pureLetter = trimmed.match(/^(?:option|choice)?\s*[\(\[]?([A-E])[\)\]]?\.?$/i);
  if (pureLetter) {
    return pureLetter[1].toUpperCase();
  }

  return trimmed;
}

/**
 * Extracts a trailing Answer Key / Mark Scheme section from combined PDF lines
 * and maps every answer STRICTLY by its explicit question number `N` (never positional index).
 */
function splitBodyAndAnswerKey(allLines: string[]): {
  bodyLines: string[];
  answerKeyMap: Record<number, string>;
} {
  const answerKeyMap: Record<number, string> = {};
  let keyStartIndex = -1;

  // Scan from 20% onward for an Answer Key / Mark Scheme heading
  const scanStart = Math.floor(allLines.length * 0.2);
  for (let i = scanStart; i < allLines.length; i++) {
    const line = allLines[i].trim();
    if (
      /^(?:answer\s*key|answers|mark\s*scheme|marking\s*scheme|solutions|correct\s*answers)\s*(?::|[-–—]|$)/i.test(
        line
      )
    ) {
      keyStartIndex = i;
      break;
    }
    if (/^key\s*:?\s*$/i.test(line) && i + 1 < allLines.length) {
      const nextLine = allLines[i + 1].trim();
      if (/^(?:Q\.?\s*|#)?\d{1,3}(?:\s*[.):\-–—]|\s+[A-E\d(])/i.test(nextLine)) {
        keyStartIndex = i;
        break;
      }
    }
  }

  const keyLines = keyStartIndex >= 0 ? allLines.slice(keyStartIndex) : [];
  const bodyLines = keyStartIndex >= 0 ? allLines.slice(0, keyStartIndex) : allLines;

  if (keyLines.length === 0) {
    return { bodyLines, answerKeyMap };
  }

  const assignAnswer = (rawNum: string, rawVal: string) => {
    const qNum = parseInt(rawNum, 10);
    const val = normalizeAnswerKeyValue(rawVal);
    if (!Number.isFinite(qNum) || qNum <= 0 || qNum > 500 || !val) return;
    // Never overwrite an already captured explicit key unless empty
    if (!answerKeyMap[qNum]) {
      answerKeyMap[qNum] = val;
    }
  };

  const isKeyTableHeader = (line: string): boolean => {
    const lower = line.toLowerCase().trim();
    return (
      /^(?:q(?:uestion)?\s*#?|no\.?|#)\s*(?:[|\t]|\s{2,})\s*(?:ans(?:wer)?|key|solution|correct)/i.test(
        lower
      ) ||
      /^\|?[\s:-]+(?:\|[\s:-]+)+\|?$/.test(lower)
    );
  };

  for (let i = 0; i < keyLines.length; i++) {
    let line = keyLines[i].trim();
    if (!line) continue;

    // Strip the leading `Answer Key:` label on the first key line, keeping inline answers if present
    if (i === 0) {
      line = line
        .replace(
          /^(?:answer\s*key|answers|mark\s*scheme|marking\s*scheme|solutions|correct\s*answers|key)\s*[:\-–—]?\s*/i,
          ''
        )
        .trim();
      if (!line) continue;
    }

    // Skip section headers inside the Answer Key (e.g. `Section A: Multiple Choice (1-5)`)
    if (SECTION_HEADER_LINE_REGEX.test(line)) {
      const inspected = inspectSectionHeaderLine(line);
      if (inspected.trailingQuestionLine) {
        line = inspected.trailingQuestionLine;
      } else {
        continue;
      }
    }
    if (isKeyTableHeader(line)) continue;
    // Skip range subtitles like `Questions 1-5` or `Items 1–10`
    if (/^(?:questions?|items?|problems?)\s+\d+\s*[-–—]\s*\d+/i.test(line)) continue;

    // 1. Check for a single-question composite Matching or Ordering answer line:
    //    e.g. `6. 1-C, 2-A, 3-B` or `7. B, D, C, A` or `6: Amount of Substance -> Mole; Pressure -> Pascal`
    const compositeMatch = line.match(
      /^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s*[.):]\s+(.+)$/i
    );
    if (compositeMatch) {
      const rest = compositeMatch[2].trim();
      const looksLikeCompositeAnswer =
        /(?:->|=>|→)/.test(rest) ||
        /^(?:[A-E]\s*[,;]\s*){2,}[A-E]\.?$/i.test(rest) ||
        /^(?:\d+\s*[-=:]\s*[A-E]\s*[,;]?\s*){2,}$/i.test(rest) ||
        /^(?:[A-E]\s*[-=:]\s*\d+\s*[,;]?\s*){2,}$/i.test(rest);
      const hasSecondInlineQuestion = /\s{2,}(?:Q\.?\s*|#)?\d{1,3}\s*[.):]\s+\S/.test(rest);
      if (looksLikeCompositeAnswer && !hasSecondInlineQuestion) {
        assignAnswer(compositeMatch[1], rest);
        continue;
      }
    }

    // 2. Check tabular pipe / tab / wide-space separated columns:
    //    e.g. `1 | C`, `1   C`, `1   C   6   True`, `1. C   2. C   3. B`
    const rawCells = line
      .replace(/^\|\s*/, '')
      .replace(/\s*\|$/, '')
      .split(/\s*\|\s*|\t+|\s{2,}/)
      .map((c) => c.trim())
      .filter(Boolean);

    if (rawCells.length >= 2) {
      // Pattern 2a: Even number of cells alternating [Q#, Answer, Q#, Answer...]
      let allAlternatingPairs = rawCells.length % 2 === 0;
      if (allAlternatingPairs) {
        for (let c = 0; c < rawCells.length; c += 2) {
          if (!/^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})[.):]?$/i.test(rawCells[c])) {
            allAlternatingPairs = false;
            break;
          }
        }
      }
      if (allAlternatingPairs) {
        for (let c = 0; c < rawCells.length; c += 2) {
          const numM = rawCells[c].match(/(\d{1,3})/);
          if (numM) assignAnswer(numM[1], rawCells[c + 1]);
        }
        continue;
      }

      // Pattern 2b: Each cell is itself a punctuated entry like `1. C`, `2) B`, `3 -> A`
      let matchedCellCount = 0;
      for (const cell of rawCells) {
        const cm = cell.match(
          /^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s*(?:[.):]|->|=>|→|\s+[-–—]\s+)\s*(.+)$/i
        );
        if (cm) {
          assignAnswer(cm[1], cm[2]);
          matchedCellCount++;
        }
      }
      if (matchedCellCount > 0) continue;
    }

    // 3. Inline comma/semicolon/space-separated entries on one line:
    //    e.g. `1. C, 2. C, 3. B` or `1) C  2) C  3) B` or `1 -> C, 2 -> B`
    const inlineEntryRegex =
      /(?:^|[\s,;])(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s*(?:[.):]|->|=>|→|\s+[-–—]\s+)\s*(.+?)(?=(?:\s*[,;]\s*|\s+)(?:Question\s+|Q\.?\s*|#)?\d{1,3}\s*(?:[.):]|->|=>|→|\s+[-–—]\s+)|$)/gi;
    let inlineMatched = false;
    let m: RegExpExecArray | null;
    while ((m = inlineEntryRegex.exec(line)) !== null) {
      assignAnswer(m[1], m[2]);
      inlineMatched = true;
    }
    if (inlineMatched) continue;

    // 4. Bare single-space pair on its own line: `1 C`, `2 True`, `3 (B)`
    const barePair = line.match(
      /^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s+([(\[]?[A-E][)\]]?|True|False|T|F)$/i
    );
    if (barePair) {
      assignAnswer(barePair[1], barePair[2]);
    }
  }

  return { bodyLines, answerKeyMap };
}

function makeId(prefix: string, idx: number): string {
  return `${prefix}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Splits inline MCQ choices on a single line ONLY when the line starts with an option
 * letter like `A. Mitosis   B. Meiosis` (never splits two-column matching tables like
 * `1. Amount of Substance   A. Pascal`).
 */
function expandInlineOptionLines(lines: string[]): string[] {
  const expanded: string[] = [];
  for (const line of lines) {
    const trimmed = line.trim();
    if (/^\(?[A-E]\)?[.):]\s+/.test(trimmed)) {
      const parts = trimmed
        .split(/\s{2,}(?=(?:\(?[A-E]\)?[.):])\s+)/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (parts.length > 1) {
        expanded.push(...parts);
        continue;
      }
    }
    expanded.push(line);
  }
  return expanded;
}

interface ParsedTwoColumnRow {
  leftLabel?: string;
  rightLabel?: string;
  left: string;
  right: string;
}

const MATCHING_TABLE_HEADER_LEFT =
  /^(?:column\s*[a1]|left|term|terms|quantity|quantities|concept|concepts|item|items|property|properties|symbol|symbols|word|words|name|names|question|questions|prompt|prompts|part|feature|structure|event|compound|formula|element)$/i;

const MATCHING_TABLE_HEADER_RIGHT =
  /^(?:column\s*[b2]|right|definition|definitions|si\s*unit|si\s*units|unit|units|match|matches|description|descriptions|value|values|meaning|meanings|answer|answers|function|functions|role|effect|symbol|formula|example|examples)$/i;

function isMatchingTableHeaderRow(left: string, right: string): boolean {
  const l = left.trim();
  const r = right.trim();
  if (/^[-:\s]+$/.test(l) && /^[-:\s]+$/.test(r)) return true;
  if (MATCHING_TABLE_HEADER_LEFT.test(l) && MATCHING_TABLE_HEADER_RIGHT.test(r)) return true;
  if (/^column\s*[a1]\b/i.test(l) && /^column\s*[b2]\b/i.test(r)) return true;
  return false;
}

function stripLeadingColumnLabel(
  cell: string
): { label?: string; text: string } {
  const trimmed = cell.trim();
  // Match `1. Foo`, `1) Foo`, `a) Foo`, `A. Foo`, `(i) Foo`
  const m = trimmed.match(/^\(?([A-Za-z]|\d{1,2}|[ivx]{1,4})\)?[.):]\s+(.+)$/i);
  if (m && m[2].trim().length > 0) {
    return { label: m[1].trim(), text: m[2].trim() };
  }
  return { text: trimmed };
}

/**
 * Attempts to parse a line as a two-column Term | Definition row for Matching questions.
 * Supports:
 * - Pipe tables (`Amount of Substance | Mole`, `| Pressure | Pascal |`)
 * - Tab-delimited rows (`Amount of Substance\tMole`)
 * - Arrow pairs (`Amount of Substance -> Mole`, `Amount of Substance → Mole`)
 * - Multi-space PDF columns (`Amount of Substance   Mole`, `1. Amount of Substance   A. Pascal`)
 * - Dash pairs inside explicit matching context (`Amount of Substance — Mole`)
 */
function parseTwoColumnPair(
  rawLine: string,
  allowDashSeparator = false
): ParsedTwoColumnRow | null {
  const line = rawLine.trim();
  if (!line || SECTION_HEADER_LINE_REGEX.test(line)) return null;
  if (/^(?:Answer|Ans|Correct\s*Answer)\s*:/i.test(line)) return null;
  // Do not treat Markdown table divider rows as pairs
  if (/^\|?[\s:-]+\|[\s:|-]+\|?$/.test(line)) return null;

  let rawLeft = '';
  let rawRight = '';

  // 1. Pipe-delimited (`Amount of Substance | Mole`)
  if (line.includes('|')) {
    const cells = line
      .replace(/^\|\s*/, '')
      .replace(/\s*\|$/, '')
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (cells.length === 2) {
      rawLeft = cells[0];
      rawRight = cells[1];
    }
  }

  // 2. Tab-delimited
  if (!rawLeft && line.includes('\t')) {
    const cells = line
      .split(/\t+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (cells.length === 2) {
      rawLeft = cells[0];
      rawRight = cells[1];
    }
  }

  // 3. Explicit arrow (`->`, `→`, `=>`)
  if (!rawLeft && /\s*(?:->|→|=>)\s*/.test(line)) {
    const cells = line
      .split(/\s*(?:->|→|=>)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (cells.length === 2) {
      rawLeft = cells[0];
      rawRight = cells[1];
    }
  }

  // 4. Wide-gap PDF columns (2+ spaces, typically 3 spaces from extractPdfPagesWithLayout)
  if (!rawLeft && /\s{2,}/.test(line)) {
    const cells = line
      .split(/\s{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (cells.length === 2) {
      // Guard: never mistake two inline MCQ options (`A. Mitosis   B. Meiosis`) for a matching pair
      const bothOptionLetters =
        /^\(?[A-E]\)?[.):]\s+/.test(cells[0]) && /^\(?[A-E]\)?[.):]\s+/.test(cells[1]);
      if (!bothOptionLetters) {
        rawLeft = cells[0];
        rawRight = cells[1];
      }
    }
  }

  // 5. Spaced dash separator inside explicit matching context (`Amount of Substance — Mole`)
  if (!rawLeft && allowDashSeparator && /\s+[—–-]\s+/.test(line)) {
    const cells = line
      .split(/\s+[—–-]\s+/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (cells.length === 2) {
      rawLeft = cells[0];
      rawRight = cells[1];
    }
  }

  if (!rawLeft || !rawRight) return null;
  if (rawLeft.length > 140 || rawRight.length > 180) return null;
  // Ignore prompt sentences ending with `?` or `:` on the left
  if (/[?:]$/.test(rawLeft)) return null;

  const leftParsed = stripLeadingColumnLabel(rawLeft);
  const rightParsed = stripLeadingColumnLabel(rawRight);

  if (!leftParsed.text || !rightParsed.text) return null;
  if (isMatchingTableHeaderRow(leftParsed.text, rightParsed.text)) return null;

  return {
    leftLabel: leftParsed.label,
    rightLabel: rightParsed.label,
    left: leftParsed.text,
    right: rightParsed.text,
  };
}

/**
 * If a matching question has an Answer Key mapping like `1-C, 2-A, 3-B` or `Amount of Substance -> Mole`,
 * align each left term with its true matched right definition.
 */
function alignMatchingPairsWithAnswerKey(
  rows: ParsedTwoColumnRow[],
  resolvedKey: string
): MatchingPair[] {
  const defaultPairs: MatchingPair[] = rows.map((row, idx) => ({
    id: makeId('pair', idx),
    left: row.left,
    right: row.right,
  }));

  if (!resolvedKey) return defaultPairs;

  // Case 1: Label mapping like `1-C, 2-A, 3-B` or `1=C, 2=A, 3=B` or `A-2, B-1`
  const mappingPairs = Array.from(
    resolvedKey.matchAll(/\b(\d{1,2}|[A-Za-z])\s*(?:[-=:]|->|→)\s*([A-Za-z]|\d{1,2})\b/g)
  );
  if (mappingPairs.length >= 2) {
    const rightByLabel = new Map<string, string>();
    rows.forEach((row, idx) => {
      if (row.rightLabel) {
        rightByLabel.set(row.rightLabel.toUpperCase(), row.right);
      }
      rightByLabel.set(String.fromCharCode(65 + idx), row.right);
      rightByLabel.set(String(idx + 1), row.right);
    });

    const mapLeftToRight = new Map<string, string>();
    for (const m of mappingPairs) {
      mapLeftToRight.set(m[1].toUpperCase(), m[2].toUpperCase());
    }

    let matchedCount = 0;
    const remapped = rows.map((row, idx) => {
      const leftKey = (row.leftLabel || String(idx + 1)).toUpperCase();
      const targetRightKey =
        mapLeftToRight.get(leftKey) || mapLeftToRight.get(String(idx + 1));
      const matchedRight = targetRightKey ? rightByLabel.get(targetRightKey) : undefined;
      if (matchedRight) {
        matchedCount++;
        return { id: makeId('pair', idx), left: row.left, right: matchedRight };
      }
      return { id: makeId('pair', idx), left: row.left, right: row.right };
    });

    if (matchedCount >= 2) return remapped;
  }

  return defaultPairs;
}

/**
 * Reorders parsed sequence/ordering items using an Answer Key like `B, D, C, A` or `2, 4, 3, 1`
 * or `B -> D -> C -> A` so `sequenceItems` stores the canonical correct order.
 */
function reorderSequenceItemsWithAnswerKey(
  items: Array<{ label?: string; text: string }>,
  resolvedKey: string
): SequenceItem[] {
  const defaultOrder = items.map((it, idx) => ({
    id: makeId('seq', idx),
    text: it.text,
  }));
  if (!resolvedKey) return defaultOrder;

  const tokens = resolvedKey
    .split(/\s*(?:->|→|=>|,|;|>|[-–—])\s*/)
    .map((t) => t.replace(/^[(\[]|[)\].]$/g, '').trim().toUpperCase())
    .filter(Boolean);

  if (tokens.length !== items.length) return defaultOrder;

  const itemByToken = new Map<string, { label?: string; text: string }>();
  items.forEach((it, idx) => {
    if (it.label) itemByToken.set(it.label.toUpperCase(), it);
    itemByToken.set(String.fromCharCode(65 + idx), it);
    itemByToken.set(String(idx + 1), it);
  });

  const reordered: SequenceItem[] = [];
  const used = new Set<string>();
  for (let i = 0; i < tokens.length; i++) {
    const found = itemByToken.get(tokens[i]);
    if (!found || used.has(found.text)) return defaultOrder;
    used.add(found.text);
    reordered.push({ id: makeId('seq', i), text: found.text });
  }

  return reordered.length === items.length ? reordered : defaultOrder;
}

function isSequenceAnswerKey(resolvedKey: string): boolean {
  if (!resolvedKey) return false;
  return (
    /^(?:[A-E]\s*(?:,|->|→|=>|>|[-–—])\s*){2,}[A-E]\.?$/i.test(resolvedKey) ||
    /^(?:\d{1,2}\s*(?:,|->|→|=>|>|[-–—])\s*){2,}\d{1,2}\.?$/i.test(resolvedKey)
  );
}

interface ParsedQuestionBlock {
  number: number;
  sectionKind: SectionKind;
  lines: string[];
}

/**
 * Parses extracted PDF lines into structured StudyFey ExamQuestions (MCQ, True/False,
 * Matching, Sequence/Ordering, Fill-in-the-Blank, Numeric, or Short Answer) and merges
 * any detected Answer Key strictly by explicit question number.
 */
export function parseQuestionsFromPdfPages(pages: PdfExtractedPage[]): PdfParseResult {
  const allLines = pages
    .flatMap((p) => p.lines)
    .filter((l) => !/^page\s+\d+(?:\s+of\s+\d+)?$/i.test(l.trim()) && !/^\d+$/.test(l.trim()));

  const { bodyLines, answerKeyMap } = splitBodyAndAnswerKey(allLines);
  const normalizedLines = expandInlineOptionLines(bodyLines);

  // Split into question blocks while cleanly stripping Section headers so they NEVER
  // bleed into option D / prompts, and grouping Matching two-column rows into ONE block.
  const blocks: ParsedQuestionBlock[] = [];
  const qStartRegex = /^(?:Question\s+|Q\.?\s*)?(\d{1,3})\s*[.):]\s+(.+)$/i;

  const parserState: {
    currentSectionKind: SectionKind;
    activeBlock: ParsedQuestionBlock | null;
    pendingSectionInstruction: string | null;
    syntheticBlockNumber: number;
  } = {
    currentSectionKind: 'none',
    activeBlock: null,
    pendingSectionInstruction: null,
    syntheticBlockNumber: 1000,
  };

  const pushNewBlock = (
    num: number,
    firstLine: string,
    sectionKind: SectionKind
  ): ParsedQuestionBlock => {
    const block: ParsedQuestionBlock = {
      number: num,
      sectionKind,
      lines: [firstLine],
    };
    blocks.push(block);
    parserState.activeBlock = block;
    parserState.pendingSectionInstruction = null;
    return block;
  };

  for (const rawLine of normalizedLines) {
    const trimmed = rawLine.trim();
    if (!trimmed) continue;

    // 1. Standalone Section / Part header line -> strip completely & close previous block
    const sectionInfo = inspectSectionHeaderLine(trimmed);
    if (sectionInfo.isSectionHeader) {
      parserState.currentSectionKind = sectionInfo.sectionKind;
      parserState.activeBlock = null;
      parserState.pendingSectionInstruction = null;
      if (sectionInfo.trailingQuestionLine) {
        const tm = sectionInfo.trailingQuestionLine.match(qStartRegex);
        if (tm) {
          pushNewBlock(parseInt(tm[1], 10), tm[2].trim(), parserState.currentSectionKind);
        }
      }
      continue;
    }

    // 2. Inline trailing Section header on a content line (e.g. `D. Pascal   Section B: Matching 6.`)
    const strippedInline = stripTrailingSectionHeaderFromContentLine(trimmed);
    const line = strippedInline.cleanedLine;

    const handleDetachedSection = () => {
      if (strippedInline.detachedSectionKind !== 'none' || strippedInline.detachedQuestionLine) {
        if (strippedInline.detachedSectionKind !== 'none') {
          parserState.currentSectionKind = strippedInline.detachedSectionKind;
        }
        parserState.activeBlock = null;
        parserState.pendingSectionInstruction = null;
        if (strippedInline.detachedQuestionLine) {
          const dm = strippedInline.detachedQuestionLine.match(qStartRegex);
          if (dm) {
            pushNewBlock(parseInt(dm[1], 10), dm[2].trim(), parserState.currentSectionKind);
          }
        }
      }
    };

    if (!line) {
      handleDetachedSection();
      continue;
    }

    // 3. Detect if we are inside a Matching section or an active Matching question block
    const currentBlock = parserState.activeBlock;
    const activeBlockLooksMatching =
      currentBlock !== null &&
      (currentBlock.sectionKind === 'matching' ||
        /\bmatch(?:ing)?\b/i.test(currentBlock.lines[0] || '') ||
        currentBlock.lines.some((l) => parseTwoColumnPair(l, false) !== null));

    const pairOnLine = parseTwoColumnPair(
      line,
      parserState.currentSectionKind === 'matching' || activeBlockLooksMatching
    );

    if (pairOnLine && (parserState.currentSectionKind === 'matching' || activeBlockLooksMatching)) {
      const targetBlock =
        parserState.activeBlock ??
        pushNewBlock(
          parserState.syntheticBlockNumber++,
          parserState.pendingSectionInstruction ||
            'Match each item in the left column with its corresponding match:',
          'matching'
        );
      targetBlock.lines.push(line);
      handleDetachedSection();
      continue;
    }

    // Skip standalone table header rows inside a matching section so they don't pollute blocks
    if (
      (parserState.currentSectionKind === 'matching' || activeBlockLooksMatching) &&
      (line.includes('|') || /\s{2,}/.test(line) || line.includes('\t'))
    ) {
      const hdrCells = line
        .replace(/^\|\s*/, '')
        .replace(/\s*\|$/, '')
        .split(/\s*\|\s*|\t+|\s{2,}/)
        .map((s) => s.trim())
        .filter(Boolean);
      if (hdrCells.length === 2 && isMatchingTableHeaderRow(hdrCells[0], hdrCells[1])) {
        handleDetachedSection();
        continue;
      }
    }

    // 4. Numbered question start (`1.`, `1)`, `Q1.`, `Question 1:`)
    const match = line.match(qStartRegex);
    if (match) {
      const num = parseInt(match[1], 10);
      const rest = match[2].trim();
      const lastRealNum = blocks
        .filter((b) => b.number < 1000)
        .reduce((max, b) => Math.max(max, b.number), 0);

      // Guard against numbered matching rows (`1. Amount of Substance | Mole`) starting separate blocks
      const isNumberedMatchingRow =
        pairOnLine !== null &&
        (parserState.currentSectionKind === 'matching' || activeBlockLooksMatching);

      if (
        !isNumberedMatchingRow &&
        num >= 1 &&
        num <= 300 &&
        (lastRealNum === 0 || num >= lastRealNum || num === 1)
      ) {
        // Also strip any stray trailing question number from section bleed
        pushNewBlock(num, rest, parserState.currentSectionKind);
        handleDetachedSection();
        continue;
      }
    }

    // 5. Continuation line
    if (parserState.activeBlock) {
      parserState.activeBlock.lines.push(line);
    } else if (
      parserState.currentSectionKind === 'matching' ||
      parserState.currentSectionKind === 'ordering'
    ) {
      // Save section instruction line (e.g. "Match each quantity with its SI unit:")
      // in case the section has a standalone unnumbered table directly below it
      if (!parserState.pendingSectionInstruction && line.length >= 6) {
        parserState.pendingSectionInstruction = line;
      }
    } else if (pairOnLine) {
      // Unnumbered standalone two-column matching table outside a named section
      const created = pushNewBlock(
        parserState.syntheticBlockNumber++,
        parserState.pendingSectionInstruction || 'Match each item with its corresponding pair:',
        'matching'
      );
      created.lines.push(line);
    }

    handleDetachedSection();
  }

  const optionRegex = /^\(?([A-E])\)?[.):]\s+(.+)$/;
  const bulletOrStepRegex = /^(?:[-•*]|(?:\(?(\d{1,2}|[ivx]{1,4})\)?[.):]))\s+(.+)$/i;
  const inlineAnswerRegex = /^(?:Answer|Ans|Correct\s*Answer)\s*:\s*(.+)$/i;

  const questions: ExamQuestion[] = [];

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const promptLines: string[] = [];
    const parsedOptions: Array<{ letter: string; text: string }> = [];
    const parsedTwoColRows: ParsedTwoColumnRow[] = [];
    const parsedSteps: Array<{ label?: string; text: string }> = [];
    let inlineAns: string | undefined;

    const allowDashMatching =
      block.sectionKind === 'matching' || /\bmatch(?:ing)?\b/i.test(block.lines[0] || '');

    for (let lIdx = 0; lIdx < block.lines.length; lIdx++) {
      const rawLine = block.lines[lIdx].trim();
      if (!rawLine) continue;

      // Defense-in-depth: never let a Section header attach to option D or a prompt
      if (SECTION_HEADER_LINE_REGEX.test(rawLine)) continue;
      const line = stripTrailingSectionHeaderFromContentLine(rawLine).cleanedLine;
      if (!line) continue;

      const ansMatch = line.match(inlineAnswerRegex);
      if (ansMatch) {
        inlineAns = ansMatch[1].trim();
        continue;
      }

      // Check for two-column matching table row (after prompt line, or any line with pipe/tab/arrow/wide-gap)
      const twoCol =
        lIdx > 0 || block.sectionKind === 'matching'
          ? parseTwoColumnPair(line, allowDashMatching)
          : null;
      if (twoCol) {
        parsedTwoColRows.push(twoCol);
        continue;
      }

      // Skip table header rows inside a matching block
      if (allowDashMatching && (line.includes('|') || /\s{2,}/.test(line) || line.includes('\t'))) {
        const hdrCells = line
          .replace(/^\|\s*/, '')
          .replace(/\s*\|$/, '')
          .split(/\s*\|\s*|\t+|\s{2,}/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (hdrCells.length === 2 && isMatchingTableHeaderRow(hdrCells[0], hdrCells[1])) {
          continue;
        }
      }

      const optMatch = line.match(optionRegex);
      if (optMatch) {
        parsedOptions.push({
          letter: optMatch[1].toUpperCase(),
          text: optMatch[2].trim(),
        });
        continue;
      }

      if (lIdx > 0 && parsedOptions.length === 0) {
        const stepMatch = line.match(bulletOrStepRegex);
        if (stepMatch) {
          parsedSteps.push({
            label: stepMatch[1]?.trim(),
            text: stepMatch[2].trim(),
          });
          continue;
        }
      }

      if (parsedOptions.length > 0) {
        // Strip trailing bare question number if it leaked onto the end of option D
        const cleanContinuation = line.replace(/\s+\d{1,3}\.\s*$/, '').trim();
        if (cleanContinuation) {
          parsedOptions[parsedOptions.length - 1].text += ` ${cleanContinuation}`;
        }
      } else {
        promptLines.push(line);
      }
    }

    const rawPrompt = promptLines.join('\n').trim();
    // Strictly look up Answer Key by explicit question number `block.number` (NEVER bIdx)
    const explicitKey = block.number < 1000 ? answerKeyMap[block.number] : undefined;
    const resolvedKey = (inlineAns || explicitKey || '').trim();

    // 1. Matching detection (2+ two-column term/definition pairs)
    if (parsedTwoColRows.length >= 2) {
      const matchingPairs = alignMatchingPairsWithAnswerKey(parsedTwoColRows, resolvedKey);
      questions.push({
        id: makeId('q-pdf', bIdx),
        type: 'matching',
        prompt: rawPrompt || 'Match each item with its corresponding pair:',
        matchingPairs,
        points: matchingPairs.length,
        tags: ['PDF Import'],
      });
      continue;
    }

    if (!rawPrompt) continue;

    // 2. Ordering / Sequence detection
    const isOrderingContext =
      block.sectionKind === 'ordering' ||
      /\b(?:order(?:ing)?|arrange|sequence|chronolog(?:ical)?|rank|put\s+(?:these|the\s+following)\s+in\s+(?:the\s+)?(?:correct\s+)?order|correct\s+order)\b/i.test(
        rawPrompt
      );
    const hasSingleLetterMcqKey =
      /^(?:option|choice)?\s*[\(\[]?[A-E][\)\]]?\.?$/i.test(resolvedKey);
    const optionsLookLikePermutations =
      parsedOptions.length >= 2 &&
      parsedOptions.every((o) => /^(?:[1-9ivxA-E]+\s*[,→>-]\s*){2,}/i.test(o.text));

    if (isOrderingContext && !hasSingleLetterMcqKey && !optionsLookLikePermutations) {
      const candidateSeqItems: Array<{ label?: string; text: string }> =
        parsedOptions.length >= 3
          ? parsedOptions.map((o) => ({ label: o.letter, text: o.text }))
          : parsedSteps.length >= 3
            ? parsedSteps
            : [];

      if (candidateSeqItems.length >= 3) {
        const sequenceItems = reorderSequenceItemsWithAnswerKey(
          candidateSeqItems,
          resolvedKey
        );
        questions.push({
          id: makeId('q-pdf', bIdx),
          type: 'sequence',
          prompt: rawPrompt,
          sequenceItems,
          points: sequenceItems.length,
          tags: ['PDF Import'],
        });
        continue;
      }
    }

    // Also promote to Sequence if Answer Key explicitly encodes an ordering sequence (e.g. `B, D, C, A`)
    if (isSequenceAnswerKey(resolvedKey) && parsedOptions.length >= 3 && !optionsLookLikePermutations) {
      const sequenceItems = reorderSequenceItemsWithAnswerKey(
        parsedOptions.map((o) => ({ label: o.letter, text: o.text })),
        resolvedKey
      );
      questions.push({
        id: makeId('q-pdf', bIdx),
        type: 'sequence',
        prompt: rawPrompt,
        sequenceItems,
        points: sequenceItems.length,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 3. MCQ detection (2+ lettered options)
    if (parsedOptions.length >= 2) {
      const options: ExamOption[] = parsedOptions.map((o, idx) => ({
        id: makeId('opt', idx),
        text: o.text,
      }));
      const letterMatch = resolvedKey.match(
        /^(?:option|choice)?\s*[\(\[]?([A-E])[\)\]]?(?:\s*[.):\-–—]|\s|$)/i
      );
      let correctOptionId = options[0].id;
      if (letterMatch) {
        const targetIdx = parsedOptions.findIndex(
          (o) => o.letter === letterMatch[1].toUpperCase()
        );
        if (targetIdx >= 0) correctOptionId = options[targetIdx].id;
      } else if (resolvedKey) {
        const lowerKey = resolvedKey.toLowerCase();
        const exactIdx = options.findIndex((o) => o.text.toLowerCase() === lowerKey);
        if (exactIdx >= 0) {
          correctOptionId = options[exactIdx].id;
        } else {
          const partialIdx = options.findIndex(
            (o) =>
              o.text.toLowerCase().includes(lowerKey) || lowerKey.includes(o.text.toLowerCase())
          );
          if (partialIdx >= 0) correctOptionId = options[partialIdx].id;
        }
      }

      questions.push({
        id: makeId('q-pdf', bIdx),
        type: 'mcq',
        prompt: rawPrompt,
        options,
        correctOptionId,
        points: 1,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 4. True / False detection
    const isTfPrompt =
      block.sectionKind === 'true_false' ||
      /\btrue\s*(?:or|\/)\s*false\b|\(t\s*\/\s*f\)/i.test(rawPrompt) ||
      /^(?:true|false|t|f)$/i.test(resolvedKey);
    if (isTfPrompt) {
      const isTrue = resolvedKey ? /^(?:true|t)$/i.test(resolvedKey) : true;
      questions.push({
        id: makeId('q-pdf', bIdx),
        type: 'true_false',
        prompt: rawPrompt,
        correctBoolean: isTrue,
        points: 1,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 5. Fill-in-the-Blank detection (`____`)
    if (/_{3,}|\{\{[^}]+\}\}/.test(rawPrompt)) {
      const blankParts = resolvedKey
        ? resolvedKey
            .split(/[;,|]/)
            .map((s) => s.trim())
            .filter(Boolean)
        : [];
      let slotCounter = 0;
      const normalizedPrompt = rawPrompt.replace(/_{3,}/g, () => {
        const ans = blankParts[slotCounter++];
        return ans ? `{{${ans}}}` : '{{blank}}';
      });
      questions.push({
        id: makeId('q-pdf', bIdx),
        type: 'fill_blank',
        prompt: normalizedPrompt,
        blankAnswers: blankParts.length > 0 ? blankParts.map((a) => [a]) : [['']],
        points: 1,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 6. Numeric detection (if answer key is a pure number / fraction / scientific notation)
    if (resolvedKey && parseNumericValue(resolvedKey, true) !== null && resolvedKey.length <= 24) {
      questions.push({
        id: makeId('q-pdf', bIdx),
        type: 'numeric',
        prompt: rawPrompt,
        numericAnswer: resolvedKey,
        numericTolerance: 0.01,
        stripNumericUnits: true,
        points: 1,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 7. Fallback: Short Answer
    const finalPrompt =
      parsedSteps.length > 0
        ? `${rawPrompt}\n${parsedSteps.map((s) => `- ${s.text}`).join('\n')}`
        : rawPrompt;

    questions.push({
      id: makeId('q-pdf', bIdx),
      type: 'short_answer',
      prompt: finalPrompt,
      modelAnswer: resolvedKey || '',
      points: 1,
      tags: ['PDF Import'],
    });
  }

  return {
    pages,
    questions,
    answerKeyMap,
    detectedAnswerKeyCount: Object.keys(answerKeyMap).length,
  };
}
