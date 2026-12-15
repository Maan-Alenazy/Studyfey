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

const RUNNING_HEADER_FOOTER_REGEXES: RegExp[] = [
  /^Module\s+\d+,\s*Lesson\s+\d+.*Examination\s*$/i,
  /^(?!(?:[A-E][.)]\s|\d{1,3}[.):]\s)).*Examination\s*(?:[-–—|•·]\s*Page\s+\d+(?:\s+of\s+\d+)?)?\s*$/i,
  /^Page\s+\d+\s+of\s+\d+\s*$/i,
  /^Page\s+\d+\s*$/i,
];

const INLINE_EXAM_HEADER_FOOTER_REGEXES: RegExp[] = [
  /(?:^|\s+)Module\s+\d+,\s*Lesson\s+\d+[^\n]*?Examination(?=\s|$)/gi,
  /(?:^|\s+)Page\s+\d+\s+of\s+\d+(?=\s|$)/gi,
];

function stripInlineHeadersAndFootersFromLine(rawLine: string): string {
  let line = rawLine.trim();
  if (!line) return '';
  for (const inlineRx of INLINE_EXAM_HEADER_FOOTER_REGEXES) {
    line = line.replace(inlineRx, ' ');
  }
  return line.replace(/[ \t]{2,}/g, (m) => (m.length >= 3 ? '   ' : ' ')).trim();
}

function isRunningHeaderOrFooter(line: string, isPageEdge = false): boolean {
  const trimmed = line.trim();
  if (!trimmed) return true;
  if (isPageEdge && /^\d{1,4}$/.test(trimmed)) return true;
  return RUNNING_HEADER_FOOTER_REGEXES.some((rx) => rx.test(trimmed));
}

/**
 * Strips running exam headers (`Module X, Lesson Y ... Examination`) and page footers
 * (`Page X of Y`) anywhere inside extracted stems, options, and model answers.
 */
function stripExamHeadersAndFooters(text: string): string {
  if (!text) return '';
  const cleanedLines = text
    .split(/\r?\n/)
    .map((rawLine) => {
      const stripped = stripInlineHeadersAndFootersFromLine(rawLine);
      if (!stripped || RUNNING_HEADER_FOOTER_REGEXES.some((rx) => rx.test(stripped))) {
        return '';
      }
      return stripped;
    })
    .filter(Boolean);
  return cleanedLines.join('\n').trim();
}

const ANSWER_KEY_HEADER_REGEX =
  /^(?:(?:Part|Section)\s+[IVX\dA-Z]+[:.\-–—\s]\s*)?(?:Complete\s+|Official\s+|Detailed\s+|Full\s+|Exam\s+)?(?:Answer\s+Key|Answers|Mark(?:ing)?\s+Scheme|Solutions|Correct\s+Answers|Answer\s+Rubrics?)\b.*$/i;

const SECTION_HEADER_LINE_REGEX =
  /^(?:Section|Part)\s+[A-Z0-9]+(?:[:.\s\-–—]|$)/i;

const INLINE_SECTION_HEADER_SPLIT_REGEX =
  /(?:\s{2,}|\s+(?=(?:Section|Part)\s+[A-Z0-9]+\s*[:.\-–—]))(?=(?:Section|Part)\s+[A-Z0-9]+(?:[:.\s\-–—]|$))/i;

const MCQ_OPTION_LINE_REGEX = /^\(?([A-E])\)?[.):]\s+(.+)$/;

const EXPLICIT_NUMBERED_LETTERED_MATCH_ROW_REGEX =
  /^\(?(\d{1,2})\)?[.):]\s+.+(?:\s*\|\s*|\t+|\s{2,})\(?([A-Z])\)?[.):]\s+.+$/;

function detectSectionKindFromText(text: string): SectionKind {
  if (/\bmatch(?:ing)?\b/i.test(text)) return 'matching';
  if (/\b(?:order(?:ing)?|sequenc(?:e|ing)|chronolog(?:ical)?|rank(?:ing)?|arrange)\b/i.test(text)) {
    return 'ordering';
  }
  if (/\btrue\s*(?:or|\/)\s*false\b|\bt\s*\/\s*f\b/i.test(text)) return 'true_false';
  if (/\bfill\b.*\bblank/i.test(text)) return 'fill_blank';
  if (/\bmultiple\s*choice\b|\bmcq\b/i.test(text)) return 'mcq';
  if (/\bshort\s*answer\b|\bopen[\s-]ended\b|\bessay\b|\bwritten\s*response\b|\bfree\s*response\b/i.test(text)) {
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
 * - Strips leading `Answer:` / `Answer Rubric (...):` prefixes when present
 * - `(C)`, `[C]`, `Option C`, `C.` -> `C` (when purely a letter answer)
 * - Preserves full text / multi-line rubrics for non-MCQ answers
 */
function normalizeAnswerKeyValue(raw: string, preserveMultiline = false): string {
  let cleaned = raw
    .replace(
      /^(?:Correct\s+)?(?:Answer\s+Rubric|Scoring\s+Rubric|Rubric|Model\s+Answer|Sample\s+Answer|Answer|Ans)(?:\s*\([^)]*\))?\s*[:\-–—]?\s*/i,
      ''
    )
    .replace(/^[\s:|–—-]+/, '')
    .trim();

  if (!preserveMultiline) {
    cleaned = cleaned.replace(/[\s,;]+$/, '').trim();
  }
  if (!cleaned) return '';

  // Pure letter formats: `C`, `(C)`, `[C]`, `C.`, `Option C`, `Choice C`
  const pureLetter = cleaned.match(/^(?:option|choice)?\s*[\(\[]?([A-E])[\)\]]?\.?$/i);
  if (pureLetter) {
    return pureLetter[1].toUpperCase();
  }

  return cleaned;
}

/**
 * Extracts a trailing Answer Key / Mark Scheme / Rubric section from combined PDF lines
 * and maps every answer STRICTLY by its explicit question number `N` (never positional index).
 * Lines inside the Answer Key section are NEVER returned in `bodyLines`.
 */
function splitBodyAndAnswerKey(allLines: string[]): {
  bodyLines: string[];
  answerKeyMap: Record<number, string>;
  explanationMap: Record<number, string>;
  rubricQuestionNums: Set<number>;
} {
  const answerKeyMap: Record<number, string> = {};
  const explanationMap: Record<number, string> = {};
  const rubricQuestionNums = new Set<number>();
  let keyStartIndex = -1;

  // Track once we've seen at least one numbered question line so we never mistake a cover title for the key
  let seenNumberedQuestion = false;
  for (let i = 0; i < allLines.length; i++) {
    const line = allLines[i].trim();
    if (!line) continue;

    if (
      i >= 2 &&
      (seenNumberedQuestion || i >= Math.floor(allLines.length * 0.15))
    ) {
      if (ANSWER_KEY_HEADER_REGEX.test(line)) {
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

    if (/^(?:Questions?\s+|Q\.?\s*)?\d{1,3}(?:\s*[-–—]\s*\d{1,3})?\s*[.):]\s+\S/i.test(line)) {
      seenNumberedQuestion = true;
    }
  }

  const keyLines = keyStartIndex >= 0 ? allLines.slice(keyStartIndex) : [];
  const bodyLines = keyStartIndex >= 0 ? allLines.slice(0, keyStartIndex) : allLines;

  if (keyLines.length === 0) {
    return { bodyLines, answerKeyMap, explanationMap, rubricQuestionNums };
  }

  const assignAnswer = (rawNum: string, rawVal: string, preserveMultiline = false) => {
    const qNum = parseInt(rawNum, 10);
    const val = normalizeAnswerKeyValue(rawVal, preserveMultiline);
    if (!Number.isFinite(qNum) || qNum <= 0 || qNum > 500 || !val) return;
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

  // Multi-line accumulator for structured Answer / Answer Rubric entries (e.g. Q26-30 rubrics)
  let activeKeyNum: number | null = null;
  let activeKeyIsRubric = false;
  let activeKeyLines: string[] = [];
  let activeExplanationLines: string[] = [];
  let collectingExplanation = false;

  const flushActiveKey = () => {
    if (activeKeyNum !== null) {
      const joined = activeKeyLines.join('\n').trim();
      if (joined) {
        const val = normalizeAnswerKeyValue(joined, activeKeyIsRubric || activeKeyLines.length > 1);
        if (val && !answerKeyMap[activeKeyNum]) {
          answerKeyMap[activeKeyNum] = val;
        }
      }
      if (activeKeyIsRubric) {
        rubricQuestionNums.add(activeKeyNum);
      }
      const joinedExpl = activeExplanationLines.join('\n').trim();
      if (joinedExpl && !explanationMap[activeKeyNum]) {
        explanationMap[activeKeyNum] = joinedExpl;
      }
    }
    activeKeyNum = null;
    activeKeyIsRubric = false;
    activeKeyLines = [];
    activeExplanationLines = [];
    collectingExplanation = false;
  };

  const explicitAnswerOrRubricRegex =
    /^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s*[.):]\s*(?:Correct\s+)?(Answer\s+Rubric|Scoring\s+Rubric|Rubric|Model\s+Answer|Sample\s+Answer|Answer|Ans)(?:\s*\(([^)]*)\))?\s*[:\-–—]?\s*(.*)$/i;

  const rangeAnswerRegex =
    /^(?:Questions?\s+|Q\.?\s*|#)?(\d{1,3})\s*[-–—]\s*(\d{1,3})\s*[.):]\s*(?:(?:Correct\s+)?(?:Answer|Ans)(?:\s*\([^)]*\))?\s*[:\-–—]?\s*)?(.+)$/i;

  const explanationLineRegex = /^(?:Explanation|Rationale|Justification|Note|Feedback)\s*[:\-–—]\s*(.*)$/i;

  for (let i = 0; i < keyLines.length; i++) {
    let line = keyLines[i].trim();
    if (!line) continue;

    // Skip the opening Answer Key header line (keeping any inline answers if appended on the same line)
    if (i === 0) {
      line = line
        .replace(
          /^(?:(?:Part|Section)\s+[IVX\dA-Z]+[:.\-–—\s]\s*)?(?:Complete\s+|Official\s+|Detailed\s+|Full\s+|Exam\s+)?(?:Answer\s+Key|Answers|Mark(?:ing)?\s+Scheme|Solutions|Correct\s+Answers|Answer\s+Rubrics?)\s*[:\-–—]?\s*/i,
          ''
        )
        .trim();
      if (!line) continue;
      // If remainder looks like a subtitle (e.g. "& Scoring Rubrics"), skip it
      if (/^[&/]\s*[A-Za-z\s]+$/.test(line)) continue;
    }

    // Section headers inside the Answer Key (e.g. `Part I: Multiple Choice` or `Section C: Short Answer`)
    if (SECTION_HEADER_LINE_REGEX.test(line)) {
      flushActiveKey();
      const inspected = inspectSectionHeaderLine(line);
      if (inspected.trailingQuestionLine) {
        line = inspected.trailingQuestionLine;
      } else {
        continue;
      }
    }
    if (isKeyTableHeader(line)) {
      flushActiveKey();
      continue;
    }
    // Skip range subtitles like `Questions 1-5` or `Items 1–10` (when no answer follows on the line)
    if (/^(?:questions?|items?|problems?)\s+\d+\s*[-–—]\s*\d+\s*(?:\([^)]*\))?\s*[:\-–—]?\s*$/i.test(line)) {
      flushActiveKey();
      continue;
    }

    // 1. Explicit `N. Answer: ...` or `N. Answer Rubric (...): ...` (supports multi-line rubrics!)
    const explicitMatch = line.match(explicitAnswerOrRubricRegex);
    if (explicitMatch) {
      flushActiveKey();
      const qNum = parseInt(explicitMatch[1], 10);
      const keyword = explicitMatch[2].toLowerCase();
      const parenMeta = explicitMatch[3]?.trim();
      const rest = explicitMatch[4].trim();
      const isRubric = /rubric|model|sample/.test(keyword);

      if (Number.isFinite(qNum) && qNum >= 1 && qNum <= 500) {
        activeKeyNum = qNum;
        activeKeyIsRubric = isRubric;
        if (rest) {
          activeKeyLines = [isRubric && parenMeta ? `(${parenMeta}) ${rest}` : rest];
        } else if (isRubric && parenMeta) {
          activeKeyLines = [`(${parenMeta})`];
        } else {
          activeKeyLines = [];
        }
      }
      continue;
    }

    // 1b. Combined range answer line like `24-25. Answer: Carbon-12; 8`
    const rangeAnsMatch = line.match(rangeAnswerRegex);
    if (rangeAnsMatch) {
      const startN = parseInt(rangeAnsMatch[1], 10);
      const endN = parseInt(rangeAnsMatch[2], 10);
      if (endN > startN && endN - startN <= 10) {
        flushActiveKey();
        const parts = rangeAnsMatch[3]
          .split(/\s*[;|/]\s*|\s*,\s*(?=(?:\[\d+\]|\d+[.):])?)/)
          .map((p) => p.replace(/^(?:\[\d+\]|\d+\s*[.):\-–—])\s*/, '').trim())
          .filter(Boolean);
        for (let k = 0; k <= endN - startN; k++) {
          if (parts[k]) {
            assignAnswer(String(startN + k), parts[k]);
          }
        }
        continue;
      }
    }

    // Guard against numbered rubric sub-criteria (e.g. `1. Defines...`, `1 pt: ...`) inside an active rubric
    const isRubricContinuationNumber = (candidateNum: number): boolean =>
      activeKeyIsRubric && activeKeyNum !== null && candidateNum <= activeKeyNum;

    // 2. Check for a single-question composite Matching or Ordering answer line:
    //    e.g. `6. 1-C, 2-A, 3-B` or `7. B, D, C, A` or `6: Amount of Substance -> Mole; Pressure -> Pascal`
    const compositeMatch = line.match(
      /^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s*[.):]\s+(.+)$/i
    );
    if (compositeMatch && !isRubricContinuationNumber(parseInt(compositeMatch[1], 10))) {
      const rest = compositeMatch[2].trim();
      const looksLikeCompositeAnswer =
        /(?:->|=>|→)/.test(rest) ||
        /^(?:[A-E]\s*[,;]\s*){2,}[A-E]\.?$/i.test(rest) ||
        /^(?:\d+\s*[-=:]\s*[A-E]\s*[,;]?\s*){2,}$/i.test(rest) ||
        /^(?:[A-E]\s*[-=:]\s*\d+\s*[,;]?\s*){2,}$/i.test(rest);
      const hasSecondInlineQuestion = /\s{2,}(?:Q\.?\s*|#)?\d{1,3}\s*[.):]\s+\S/.test(rest);
      if (looksLikeCompositeAnswer && !hasSecondInlineQuestion) {
        flushActiveKey();
        assignAnswer(compositeMatch[1], rest);
        continue;
      }
    }

    // 3. Check tabular pipe / tab / wide-space separated columns:
    //    e.g. `1 | C`, `1   C`, `1   C   6   True`, `1. C   2. C   3. B`
    const rawCells = line
      .replace(/^\|\s*/, '')
      .replace(/\s*\|$/, '')
      .split(/\s*\|\s*|\t+|\s{2,}/)
      .map((c) => c.trim())
      .filter(Boolean);

    if (rawCells.length >= 2) {
      // Pattern 3a: Even number of cells alternating [Q#, Answer, Q#, Answer...]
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
        flushActiveKey();
        for (let c = 0; c < rawCells.length; c += 2) {
          const numM = rawCells[c].match(/(\d{1,3})/);
          if (numM) assignAnswer(numM[1], rawCells[c + 1]);
        }
        continue;
      }

      // Pattern 3b: Each cell is itself a punctuated entry like `1. C`, `2) B`, `3 -> A`
      let matchedCellCount = 0;
      const pendingCellPairs: Array<[string, string]> = [];
      for (const cell of rawCells) {
        const cm = cell.match(
          /^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s*(?:[.):]|->|=>|→|\s+[-–—]\s+)\s*(.+)$/i
        );
        if (cm) {
          pendingCellPairs.push([cm[1], cm[2]]);
          matchedCellCount++;
        }
      }
      if (matchedCellCount >= 2 || (matchedCellCount === 1 && activeKeyNum === null)) {
        flushActiveKey();
        for (const [nStr, vStr] of pendingCellPairs) {
          assignAnswer(nStr, vStr);
        }
        continue;
      }
    }

    // 4. Inline comma/semicolon/space-separated entries on one line:
    //    e.g. `1. C, 2. C, 3. B` or `1) C  2) C  3) B` or `1 -> C, 2 -> B`
    //    Guard: Do NOT let rubric bullet points like `1 pt: Defines ...` or `1. States ...` match as Q1/Q2!
    const looksLikeRubricPointsBullet =
      activeKeyIsRubric && /^(?:[-•*]\s*)?\d{1,2}\s*(?:pts?|points?|marks?)\s*[:.\-–—]/i.test(line);

    if (!looksLikeRubricPointsBullet) {
      // Single numbered entry on its own line (e.g. `26. The reaction shifts right...` or `1. C`)
      const singleLineNumbered = line.match(
        /^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s*(?:[.):]|->|=>|→|\s+[-–—]\s+)\s*(.+)$/i
      );
      const hasMultipleInlineEntries =
        /(?:\s*[,;]\s*|\s{2,})(?:Question\s+|Q\.?\s*|#)?\d{1,3}\s*(?:[.):]|->|=>|→|\s+[-–—]\s+)\s*\S/i.test(
          line
        );

      if (singleLineNumbered && !hasMultipleInlineEntries) {
        const qNum = parseInt(singleLineNumbered[1], 10);
        if (!isRubricContinuationNumber(qNum)) {
          flushActiveKey();
          const valText = singleLineNumbered[2].trim();
          if (Number.isFinite(qNum) && qNum >= 1 && qNum <= 500) {
            activeKeyNum = qNum;
            activeKeyIsRubric = valText.length > 35 && !/^(?:option|choice)?\s*[\(\[]?[A-E][\)\]]?\.?$/i.test(valText);
            activeKeyLines = [valText];
            continue;
          }
        }
      }

      if (!activeKeyIsRubric) {
        const inlineEntryRegex =
          /(?:^|[\s,;])(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s*(?:[.):]|->|=>|→|\s+[-–—]\s+)\s*(.+?)(?=(?:\s*[,;]\s*|\s+)(?:Question\s+|Q\.?\s*|#)?\d{1,3}\s*(?:[.):]|->|=>|→|\s+[-–—]\s+)|$)/gi;
        const matches: Array<[string, string]> = [];
        let m: RegExpExecArray | null;
        while ((m = inlineEntryRegex.exec(line)) !== null) {
          matches.push([m[1], m[2]]);
        }
        if (matches.length > 0) {
          flushActiveKey();
          for (const [nStr, vStr] of matches) {
            assignAnswer(nStr, vStr);
          }
          continue;
        }
      }
    }

    // 5. Bare single-space pair on its own line: `1 C`, `2 True`, `3 (B)`
    const barePair = line.match(
      /^(?:Question\s+|Q\.?\s*|#)?(\d{1,3})\s+([(\[]?[A-E][)\]]?|True|False|T|F)$/i
    );
    if (barePair && !isRubricContinuationNumber(parseInt(barePair[1], 10))) {
      flushActiveKey();
      assignAnswer(barePair[1], barePair[2]);
      continue;
    }

    // 6. Continuation lines for an active numbered Answer / Rubric entry
    if (activeKeyNum !== null) {
      const explMatch = line.match(explanationLineRegex);
      if (explMatch && !activeKeyIsRubric && activeKeyLines.length > 0) {
        collectingExplanation = true;
        if (explMatch[1].trim()) {
          activeExplanationLines.push(explMatch[1].trim());
        }
        continue;
      }

      if (collectingExplanation) {
        activeExplanationLines.push(line);
      } else if (activeKeyIsRubric || activeKeyLines.length === 0) {
        activeKeyLines.push(line);
      } else {
        // Check if the active answer is already a short atomic key (`C`, `True`, `12.01`)
        const firstNorm = normalizeAnswerKeyValue(activeKeyLines[0]);
        const isAtomicShortKey =
          /^[A-E]$/.test(firstNorm) ||
          /^(?:true|false|t|f)$/i.test(firstNorm) ||
          (firstNorm.length <= 24 && parseNumericValue(firstNorm, true) !== null);
        if (isAtomicShortKey) {
          // Treat extra prose beneath an atomic MCQ/T-F/Numeric key as explanation instead of corrupting the key
          activeExplanationLines.push(line);
          collectingExplanation = true;
        } else {
          activeKeyLines.push(line);
        }
      }
    }
  }

  flushActiveKey();

  return { bodyLines, answerKeyMap, explanationMap, rubricQuestionNums };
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
  isExplicitNumberedLettered?: boolean;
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
 * Strict guards prevent false positives on MCQ options containing chemical arrows (`→`)
 * or colons (`:`), fill-in-the-blank lines containing `______`, and point badges like `(2 pts)`.
 */
function parseTwoColumnPair(
  rawLine: string,
  options: { allowArrowAndDash?: boolean; explicitMatchingContext?: boolean } = {}
): ParsedTwoColumnRow | null {
  const { allowArrowAndDash = false, explicitMatchingContext = false } = options;
  const line = rawLine.trim();
  if (!line || SECTION_HEADER_LINE_REGEX.test(line)) return null;
  if (/^(?:Answer|Ans|Correct\s*Answer)\s*:/i.test(line)) return null;
  // Do not treat Markdown table divider rows as pairs
  if (/^\|?[\s:-]+\|[\s:|-]+\|?$/.test(line)) return null;
  // NEVER treat an MCQ option line (`A. 2H2 + O2 → 2H2O`, `B. Rate: fast`) as a matching row
  if (MCQ_OPTION_LINE_REGEX.test(line)) return null;
  // NEVER treat fill-in-the-blank lines (`____`) or bracketed table placeholders (`[24]`) as matching rows
  if (/_{3,}/.test(line) || /\[\d{1,3}\]/.test(line)) return null;

  const isExplicitNumLetter = EXPLICIT_NUMBERED_LETTERED_MATCH_ROW_REGEX.test(line);

  let rawLeft = '';
  let rawRight = '';

  // 1. Pipe-delimited (`Amount of Substance | Mole`, `1. Term | A. Def`)
  if (line.includes('|')) {
    const cells = line
      .replace(/^\|\s*/, '')
      .replace(/\s*\|$/, '')
      .split('|')
      .map((s) => s.trim())
      .filter(Boolean);
    if (cells.length === 2 && (explicitMatchingContext || isExplicitNumLetter)) {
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
    if (cells.length === 2 && (explicitMatchingContext || isExplicitNumLetter)) {
      rawLeft = cells[0];
      rawRight = cells[1];
    }
  }

  // 3. Wide-gap PDF columns (2+ spaces, typically 3 spaces from extractPdfPagesWithLayout)
  if (!rawLeft && /\s{2,}/.test(line)) {
    const cells = line
      .split(/\s{2,}/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (cells.length === 2 && (explicitMatchingContext || isExplicitNumLetter)) {
      const bothOptionLetters =
        /^\(?[A-E]\)?[.):]\s+/.test(cells[0]) && /^\(?[A-E]\)?[.):]\s+/.test(cells[1]);
      if (!bothOptionLetters) {
        rawLeft = cells[0];
        rawRight = cells[1];
      }
    }
  }

  // 4. Explicit arrow (`->`, `→`, `=>`) ONLY inside explicit matching context (never chemistry MCQs)
  if (!rawLeft && allowArrowAndDash && /\s*(?:->|→|=>)\s*/.test(line)) {
    const cells = line
      .split(/\s*(?:->|→|=>)\s*/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (cells.length === 2) {
      rawLeft = cells[0];
      rawRight = cells[1];
    }
  }

  // 5. Spaced dash separator ONLY inside explicit matching context (`Amount of Substance — Mole`)
  if (!rawLeft && allowArrowAndDash && /\s+[—–-]\s+/.test(line)) {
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
  // Ignore trailing point badges like `(2 pts)` or `[3 marks]`
  if (/^[\(\[]\s*\d+\s*(?:pts?|points?|marks?)\s*[\)\]]$/i.test(rawRight)) return null;

  const leftParsed = stripLeadingColumnLabel(rawLeft);
  const rightParsed = stripLeadingColumnLabel(rawRight);

  if (!leftParsed.text || !rightParsed.text) return null;
  if (isMatchingTableHeaderRow(leftParsed.text, rightParsed.text)) return null;

  return {
    leftLabel: leftParsed.label,
    rightLabel: rightParsed.label,
    left: leftParsed.text,
    right: rightParsed.text,
    isExplicitNumberedLettered: isExplicitNumLetter,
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
  rangeEnd?: number;
  sectionKind: SectionKind;
  lines: string[];
}

/**
 * Builds ONE clean multi-blank `fill_blank` ExamQuestion for a combined-range block (e.g. `24-25.`)
 * keeping a single copy of the shared stem/table text while replacing every placeholder (`[24]`, `[25]`,
 * `(24)`, `(25)`, or `___`) strictly with its corresponding Answer Key entry (`answerKeyMap[24]`, `answerKeyMap[25]`).
 */
function buildRangeFillBlankQuestions(
  startNum: number,
  endNum: number,
  rawPromptText: string,
  answerKeyMap: Record<number, string>,
  explanationMap: Record<number, string>,
  idStartIdx: number
): ExamQuestion[] {
  const cleanedPrompt = stripExamHeadersAndFooters(rawPromptText);
  if (!cleanedPrompt) return [];

  const rangeCount = endNum - startNum + 1;
  const replacedNums = new Set<number>();

  // 1. Replace bracketed `[24]` / `[25]` or parenthesized `(24)` / `(25)` placeholders in visual order
  let mergedPrompt = cleanedPrompt.replace(
    /(?:_{2,}\s*)?(\[(\d{1,3})\]|\((\d{1,3})\))(?:\s*_{2,})?/g,
    (fullMatch, _group, bracketDigits: string | undefined, parenDigits: string | undefined) => {
      const digits = bracketDigits ?? parenDigits;
      if (!digits) return fullMatch;
      const qNum = parseInt(digits, 10);
      if (qNum < startNum || qNum > endNum) return fullMatch;
      const keyVal = stripExamHeadersAndFooters(answerKeyMap[qNum] || '');
      replacedNums.add(qNum);
      return `{{${keyVal || 'blank'}}}`;
    }
  );

  // 2. For any remaining items in `startNum..endNum` without `[N]`/`(N)`, fill existing `___` blanks in order
  const unreplacedNums: number[] = [];
  for (let qNum = startNum; qNum <= endNum; qNum++) {
    if (!replacedNums.has(qNum)) unreplacedNums.push(qNum);
  }

  if (unreplacedNums.length > 0 && /_{3,}/.test(mergedPrompt)) {
    let idx = 0;
    mergedPrompt = mergedPrompt.replace(/_{3,}/g, (matchStr) => {
      if (idx >= unreplacedNums.length) return matchStr;
      const qNum = unreplacedNums[idx++];
      const keyVal = stripExamHeadersAndFooters(answerKeyMap[qNum] || '');
      replacedNums.add(qNum);
      return `{{${keyVal || 'blank'}}}`;
    });
  }

  // 3. If any range item still had no placeholder anywhere in the stem/table, append a compact slot line (never duplicating the stem)
  const missingLines: string[] = [];
  for (let qNum = startNum; qNum <= endNum; qNum++) {
    if (!replacedNums.has(qNum)) {
      const keyVal = stripExamHeadersAndFooters(answerKeyMap[qNum] || '');
      replacedNums.add(qNum);
      missingLines.push(`(${qNum}) {{${keyVal || 'blank'}}}`);
    }
  }
  if (missingLines.length > 0) {
    mergedPrompt = `${mergedPrompt}\n${missingLines.join('   ')}`;
  }

  // Re-collect blankAnswers in exact visual order of `{{...}}` tokens so grading aligns 1:1
  const finalBlankAnswers: string[][] = [];
  const tokenRx = /\{\{([^}]+)\}\}/g;
  let tokenMatch: RegExpExecArray | null;
  while ((tokenMatch = tokenRx.exec(mergedPrompt)) !== null) {
    const val = tokenMatch[1].trim();
    finalBlankAnswers.push(val && val.toLowerCase() !== 'blank' ? [val] : ['']);
  }
  if (finalBlankAnswers.length === 0) {
    for (let qNum = startNum; qNum <= endNum; qNum++) {
      const keyVal = stripExamHeadersAndFooters(answerKeyMap[qNum] || '');
      finalBlankAnswers.push(keyVal ? [keyVal] : ['']);
    }
  }

  const mergedExplanations: string[] = [];
  for (let qNum = startNum; qNum <= endNum; qNum++) {
    const expl = stripExamHeadersAndFooters(explanationMap[qNum] || '');
    if (expl && !mergedExplanations.includes(expl)) {
      mergedExplanations.push(expl);
    }
  }

  return [
    {
      id: makeId('q-pdf', idStartIdx),
      type: 'fill_blank',
      prompt: mergedPrompt.trim(),
      blankAnswers: finalBlankAnswers,
      explanation: mergedExplanations.length > 0 ? mergedExplanations.join('\n') : undefined,
      points: Math.max(1, rangeCount),
      tags: ['PDF Import'],
    },
  ];
}

/**
 * Parses extracted PDF lines into structured StudyFey ExamQuestions (MCQ, True/False,
 * Matching, Sequence/Ordering, Fill-in-the-Blank, Numeric, or Short Answer) and merges
 * any detected Answer Key & Rubrics strictly by explicit question number.
 */
export function parseQuestionsFromPdfPages(pages: PdfExtractedPage[]): PdfParseResult {
  // 1. Strip running page headers/footers (e.g. `Module X, Lesson Y ... Examination`, `Page X of Y`) before splitting
  const allLines = pages.flatMap((p) =>
    p.lines
      .map((l) => stripInlineHeadersAndFootersFromLine(l))
      .filter((l, idx, arr) => !isRunningHeaderOrFooter(l, idx === 0 || idx === arr.length - 1))
  );

  // 2. Strictly split Question Body vs. Answer Key so Answer Key lines are NEVER parsed as questions
  const { bodyLines, answerKeyMap, explanationMap, rubricQuestionNums } =
    splitBodyAndAnswerKey(allLines);
  const normalizedLines = expandInlineOptionLines(bodyLines);

  // Split into question blocks while cleanly stripping Section headers so they NEVER
  // bleed into option D / prompts, supporting combined range items (`24-25.`), and
  // grouping explicit Matching two-column rows into ONE block.
  const blocks: ParsedQuestionBlock[] = [];
  const qRangeStartRegex =
    /^(?:Questions?\s+|Q\.?\s*)?(\d{1,3})\s*[-–—]\s*(\d{1,3})\s*[.):]\s*(.*)$/i;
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

  const getLastRealQuestionNum = (): number =>
    blocks
      .filter((b) => b.number < 1000)
      .reduce((max, b) => Math.max(max, b.rangeEnd ?? b.number), 0);

  const pushNewBlock = (
    num: number,
    firstLine: string,
    sectionKind: SectionKind,
    rangeEnd?: number
  ): ParsedQuestionBlock => {
    const block: ParsedQuestionBlock = {
      number: num,
      rangeEnd,
      sectionKind,
      lines: firstLine ? [firstLine] : [],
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

    // 3. Check if we are strictly inside an explicit Matching context (NOT inside an MCQ or range table)
    const currentBlock = parserState.activeBlock;
    const activeBlockIsRange = Boolean(currentBlock?.rangeEnd);
    const activeBlockHasMcqOptions =
      currentBlock !== null && currentBlock.lines.some((l) => MCQ_OPTION_LINE_REGEX.test(l.trim()));
    const activeBlockExplicitMatching =
      currentBlock !== null &&
      !activeBlockIsRange &&
      !activeBlockHasMcqOptions &&
      (currentBlock.sectionKind === 'matching' ||
        /\bmatch(?:ing|es)?\b/i.test(currentBlock.lines[0] || ''));

    const explicitMatchingContext =
      !activeBlockIsRange &&
      !activeBlockHasMcqOptions &&
      (parserState.currentSectionKind === 'matching' || activeBlockExplicitMatching);

    const pairOnLine = parseTwoColumnPair(line, {
      allowArrowAndDash: explicitMatchingContext,
      explicitMatchingContext,
    });

    if (pairOnLine && (explicitMatchingContext || pairOnLine.isExplicitNumberedLettered)) {
      const targetBlock =
        parserState.activeBlock && !activeBlockIsRange && !activeBlockHasMcqOptions
          ? parserState.activeBlock
          : pushNewBlock(
              parserState.syntheticBlockNumber++,
              parserState.pendingSectionInstruction ||
                'Match each item in the left column with its corresponding match:',
              'matching'
            );
      targetBlock.lines.push(line);
      handleDetachedSection();
      continue;
    }

    // Skip standalone table header rows inside an explicit matching section so they don't pollute blocks
    if (
      explicitMatchingContext &&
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

    // 4a. Combined range question start (`24-25.`, `24–25:`, `Questions 24-25.`)
    const rangeMatch = line.match(qRangeStartRegex);
    if (rangeMatch) {
      const startNum = parseInt(rangeMatch[1], 10);
      const endNum = parseInt(rangeMatch[2], 10);
      const rest = rangeMatch[3].trim();
      const lastRealNum = getLastRealQuestionNum();
      if (
        startNum >= 1 &&
        endNum > startNum &&
        endNum <= 300 &&
        endNum - startNum <= 10 &&
        (lastRealNum === 0 || startNum >= lastRealNum || startNum === 1)
      ) {
        pushNewBlock(startNum, rest, parserState.currentSectionKind, endNum);
        handleDetachedSection();
        continue;
      }
    }

    // 4b. Standard numbered question start (`1.`, `1)`, `Q1.`, `Question 1:`)
    const match = line.match(qStartRegex);
    if (match) {
      const num = parseInt(match[1], 10);
      const rest = match[2].trim();
      const lastRealNum = getLastRealQuestionNum();

      const isNumberedMatchingRow =
        pairOnLine !== null &&
        (explicitMatchingContext || Boolean(pairOnLine.isExplicitNumberedLettered));

      if (
        !isNumberedMatchingRow &&
        num >= 1 &&
        num <= 300 &&
        (lastRealNum === 0 || num >= lastRealNum || num === 1)
      ) {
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
    }

    handleDetachedSection();
  }

  const bulletOrStepRegex = /^(?:[-•*]|(?:\(?(\d{1,2}|[ivx]{1,4})\)?[.):]))\s+(.+)$/i;
  const inlineAnswerRegex = /^(?:Answer|Ans|Correct\s*Answer)\s*:\s*(.+)$/i;

  const existingBlockNumbers = new Set<number>(
    blocks.filter((b) => b.number < 1000).map((b) => b.number)
  );

  const questions: ExamQuestion[] = [];

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];

    // Special path: Combined range item (`24-25.`) -> split into separate `fill_blank` questions
    if (block.rangeEnd && block.rangeEnd > block.number) {
      const cleanedRangeLines = block.lines
        .map((l) => stripTrailingSectionHeaderFromContentLine(l.trim()).cleanedLine)
        .filter((l) => l && !SECTION_HEADER_LINE_REGEX.test(l));
      const rangePromptText = cleanedRangeLines.join('\n').trim();
      if (rangePromptText) {
        const splitQuestions = buildRangeFillBlankQuestions(
          block.number,
          block.rangeEnd,
          rangePromptText,
          answerKeyMap,
          explanationMap,
          questions.length
        );
        questions.push(...splitQuestions);
      }
      continue;
    }

    const promptLines: string[] = [];
    const parsedOptions: Array<{ letter: string; text: string }> = [];
    const parsedTwoColRows: ParsedTwoColumnRow[] = [];
    const parsedSteps: Array<{ label?: string; text: string }> = [];
    let inlineAns: string | undefined;
    let sawExplicitMatchingHeaderRow = false;

    const blockHasExplicitMatchingLabel =
      block.sectionKind === 'matching' || /\bmatch(?:ing|es)?\b/i.test(block.lines[0] || '');

    // Pre-scan whether this block contains standard A.-D. MCQ options so we NEVER misclassify
    // an MCQ (even one with chemical arrows `→` or colons `:`) as `matching`.
    const blockMcqOptionCount = block.lines.filter((l) =>
      MCQ_OPTION_LINE_REGEX.test(l.trim())
    ).length;
    const blockIsStandardMcq = blockMcqOptionCount >= 2;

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

      // Check standard MCQ options (`A.`, `B.`, `C.`, `D.`, `E.`) BEFORE matching detection!
      const optMatch = line.match(MCQ_OPTION_LINE_REGEX);
      if (optMatch) {
        parsedOptions.push({
          letter: optMatch[1].toUpperCase(),
          text: optMatch[2].trim(),
        });
        continue;
      }

      // Check for matching table header row inside explicit matching context
      if (
        !blockIsStandardMcq &&
        blockHasExplicitMatchingLabel &&
        (line.includes('|') || /\s{2,}/.test(line) || line.includes('\t'))
      ) {
        const hdrCells = line
          .replace(/^\|\s*/, '')
          .replace(/\s*\|$/, '')
          .split(/\s*\|\s*|\t+|\s{2,}/)
          .map((s) => s.trim())
          .filter(Boolean);
        if (hdrCells.length === 2 && isMatchingTableHeaderRow(hdrCells[0], hdrCells[1])) {
          sawExplicitMatchingHeaderRow = true;
          continue;
        }
      }

      // Only parse two-column matching rows when NOT a standard MCQ block
      if (!blockIsStandardMcq) {
        const explicitMatchCtx = blockHasExplicitMatchingLabel || sawExplicitMatchingHeaderRow;
        const twoCol =
          lIdx > 0 || block.sectionKind === 'matching'
            ? parseTwoColumnPair(line, {
                allowArrowAndDash: explicitMatchCtx,
                explicitMatchingContext: explicitMatchCtx,
              })
            : null;
        if (twoCol) {
          parsedTwoColRows.push(twoCol);
          continue;
        }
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
    const explicitExplanation = block.number < 1000 ? explanationMap[block.number] : undefined;
    const isRubricKey = block.number < 1000 && rubricQuestionNums.has(block.number);
    const resolvedKey = (inlineAns || explicitKey || '').trim();

    // Check if an un-ranged numbered block (e.g. `24. Complete the table...`) contains bracketed
    // placeholders `[24]` and `[25]` for consecutive items not present as separate blocks
    if (
      block.number < 1000 &&
      parsedOptions.length === 0 &&
      rawPrompt.includes(`[${block.number}]`) &&
      rawPrompt.includes(`[${block.number + 1}]`) &&
      !existingBlockNumbers.has(block.number + 1)
    ) {
      let inferredEnd = block.number + 1;
      while (
        inferredEnd - block.number < 10 &&
        rawPrompt.includes(`[${inferredEnd + 1}]`) &&
        !existingBlockNumbers.has(inferredEnd + 1)
      ) {
        inferredEnd++;
      }
      const splitQuestions = buildRangeFillBlankQuestions(
        block.number,
        inferredEnd,
        rawPrompt,
        answerKeyMap,
        explanationMap,
        questions.length
      );
      questions.push(...splitQuestions);
      continue;
    }

    // 1. Strict Matching detection:
    //    ONLY classify as `matching` when there are NO standard A.-D. MCQ options, NO `______`
    //    fill-in-the-blank prompt, AND either an explicit "Match" table/section OR >= 2 explicit
    //    numbered-left (`1., 2., 3.`) paired with lettered-right (`A., B., C.`) rows.
    const explicitNumberedLetteredRows = parsedTwoColRows.filter(
      (r) => r.isExplicitNumberedLettered
    ).length;
    const qualifiesAsMatching =
      parsedOptions.length < 2 &&
      !/_{3,}/.test(rawPrompt) &&
      parsedTwoColRows.length >= 2 &&
      (blockHasExplicitMatchingLabel ||
        sawExplicitMatchingHeaderRow ||
        explicitNumberedLetteredRows >= 2);

    if (qualifiesAsMatching) {
      const matchingPairs = alignMatchingPairsWithAnswerKey(parsedTwoColRows, resolvedKey);
      questions.push({
        id: makeId('q-pdf', questions.length),
        type: 'matching',
        prompt: rawPrompt || 'Match each item with its corresponding pair:',
        matchingPairs,
        explanation: explicitExplanation,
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
          id: makeId('q-pdf', questions.length),
          type: 'sequence',
          prompt: rawPrompt,
          sequenceItems,
          explanation: explicitExplanation,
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
        id: makeId('q-pdf', questions.length),
        type: 'sequence',
        prompt: rawPrompt,
        sequenceItems,
        explanation: explicitExplanation,
        points: sequenceItems.length,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 3. MCQ detection (2+ standard A.-E. options — ALWAYS MCQ even with `→` or `:` inside options)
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
        id: makeId('q-pdf', questions.length),
        type: 'mcq',
        prompt: rawPrompt,
        options,
        correctOptionId,
        explanation: explicitExplanation,
        points: 1,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 4. Fill-in-the-Blank detection (`___` 3+ underscores without A.-D. options)
    if (/_{3,}|\{\{[^}]+\}\}/.test(rawPrompt)) {
      const blankCount = (rawPrompt.match(/_{3,}/g) || []).length;
      const blankParts = resolvedKey
        ? blankCount > 1
          ? resolvedKey
              .split(/[;,|]/)
              .map((s) => s.trim())
              .filter(Boolean)
          : [resolvedKey]
        : [];
      let slotCounter = 0;
      const normalizedPrompt = rawPrompt.replace(/_{3,}/g, () => {
        const ans = blankParts[slotCounter++];
        return ans ? `{{${ans}}}` : '{{blank}}';
      });
      questions.push({
        id: makeId('q-pdf', questions.length),
        type: 'fill_blank',
        prompt: normalizedPrompt,
        blankAnswers: blankParts.length > 0 ? blankParts.map((a) => [a]) : [['']],
        explanation: explicitExplanation,
        points: 1,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 5. True / False detection
    const isTfPrompt =
      block.sectionKind === 'true_false' ||
      /\btrue\s*(?:or|\/)\s*false\b|\(t\s*\/\s*f\)/i.test(rawPrompt) ||
      /^(?:true|false|t|f)$/i.test(resolvedKey);
    if (isTfPrompt) {
      const isTrue = resolvedKey ? /^(?:true|t)$/i.test(resolvedKey) : true;
      questions.push({
        id: makeId('q-pdf', questions.length),
        type: 'true_false',
        prompt: rawPrompt,
        correctBoolean: isTrue,
        explanation: explicitExplanation,
        points: 1,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 6. Numeric detection (only when NOT a rubric/short_answer section and key is a concise number)
    if (
      !isRubricKey &&
      block.sectionKind !== 'short_answer' &&
      resolvedKey &&
      parseNumericValue(resolvedKey, true) !== null &&
      resolvedKey.length <= 24
    ) {
      questions.push({
        id: makeId('q-pdf', questions.length),
        type: 'numeric',
        prompt: rawPrompt,
        numericAnswer: resolvedKey,
        numericTolerance: 0.01,
        stripNumericUnits: true,
        explanation: explicitExplanation,
        points: 1,
        tags: ['PDF Import'],
      });
      continue;
    }

    // 7. Fallback: Short Answer (populates `modelAnswer` from Answer Key / Answer Rubric)
    const finalPrompt =
      parsedSteps.length > 0
        ? `${rawPrompt}\n${parsedSteps.map((s) => `- ${s.text}`).join('\n')}`
        : rawPrompt;

    questions.push({
      id: makeId('q-pdf', questions.length),
      type: 'short_answer',
      prompt: finalPrompt,
      modelAnswer: resolvedKey || '',
      explanation: explicitExplanation,
      points: 1,
      tags: ['PDF Import'],
    });
  }

  // Final pass: strip any running `Module X, Lesson Y ... Examination` headers or `Page X of Y` footers
  // anywhere inside extracted stems, options, model answers, explanations, and answer key values.
  const sanitizedQuestions: ExamQuestion[] = questions.map((q) => ({
    ...q,
    prompt: stripExamHeadersAndFooters(q.prompt),
    options: q.options?.map((o) => ({
      ...o,
      text: stripExamHeadersAndFooters(o.text),
    })),
    modelAnswer:
      typeof q.modelAnswer === 'string'
        ? stripExamHeadersAndFooters(q.modelAnswer)
        : q.modelAnswer,
    explanation:
      typeof q.explanation === 'string'
        ? stripExamHeadersAndFooters(q.explanation) || undefined
        : q.explanation,
    numericAnswer:
      typeof q.numericAnswer === 'string'
        ? stripExamHeadersAndFooters(q.numericAnswer)
        : q.numericAnswer,
    blankAnswers: q.blankAnswers?.map((slot) =>
      slot.map((ans) => stripExamHeadersAndFooters(ans))
    ),
    matchingPairs: q.matchingPairs?.map((p) => ({
      ...p,
      left: stripExamHeadersAndFooters(p.left),
      right: stripExamHeadersAndFooters(p.right),
    })),
    sequenceItems: q.sequenceItems?.map((s) => ({
      ...s,
      text: stripExamHeadersAndFooters(s.text),
    })),
  }));

  const sanitizedAnswerKeyMap: Record<number, string> = {};
  for (const [k, v] of Object.entries(answerKeyMap)) {
    const cleaned = stripExamHeadersAndFooters(v);
    if (cleaned) sanitizedAnswerKeyMap[Number(k)] = cleaned;
  }

  return {
    pages,
    questions: sanitizedQuestions,
    answerKeyMap: sanitizedAnswerKeyMap,
    detectedAnswerKeyCount: Object.keys(sanitizedAnswerKeyMap).length,
  };
}
