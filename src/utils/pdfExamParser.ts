import {
  GlobalWorkerOptions,
  getDocument,
  type PDFDocumentProxy,
} from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import type { ExamOption, ExamQuestion } from '../types/exam';
import { parseNumericValue } from './examGrading';

// Configure local bundled pdfjs worker — 100% offline, zero external CDN dependency
GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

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

/**
 * Extracts layout-ordered lines from every page of a PDF using pdf.js `getTextContent()`
 * and each text item's `[a,b,c,d,tx,ty]` transform coordinates.
 */
export async function extractPdfPagesWithLayout(
  pdfDoc: PDFDocumentProxy,
  maxPages = 80
): Promise<PdfExtractedPage[]> {
  const total = Math.min(pdfDoc.numPages, maxPages);
  const pages: PdfExtractedPage[] = [];

  for (let p = 1; p <= total; p++) {
    const page = await pdfDoc.getPage(p);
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
          lineStr += gap > 22 ? '   ' : ' ';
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
  }

  return pages;
}

/**
 * Extracts a trailing Answer Key / Mark Scheme section from combined PDF lines
 * (e.g. `Answer Key:`, `Answers:`, `Mark Scheme:`, `1. B, 2. D`, `1) True`, etc.)
 */
function splitBodyAndAnswerKey(allLines: string[]): {
  bodyLines: string[];
  answerKeyMap: Record<number, string>;
} {
  const answerKeyMap: Record<number, string> = {};
  let keyStartIndex = -1;

  // Scan from the back half of the document for an Answer Key / Mark Scheme heading
  const scanStart = Math.floor(allLines.length * 0.35);
  for (let i = scanStart; i < allLines.length; i++) {
    const line = allLines[i].trim();
    if (
      /^(?:answer\s*key|answers|mark\s*scheme|marking\s*scheme|solutions|correct\s*answers)\s*:?\s*$/i.test(
        line
      ) ||
      /^(?:answer\s*key|answers|mark\s*scheme)\s*:/i.test(line)
    ) {
      keyStartIndex = i;
      break;
    }
  }

  const keyLines = keyStartIndex >= 0 ? allLines.slice(keyStartIndex) : [];
  const bodyLines = keyStartIndex >= 0 ? allLines.slice(0, keyStartIndex) : allLines;

  if (keyLines.length > 0) {
    const keyText = keyLines.join('\n');
    // Match patterns like `1. B`, `1) D`, `Q1: True`, `2. 9.81`, `3 - C`, `4: photosynthesis`
    const pairRegex =
      /(?:^|[\s,;])(?:Q\s*)?(\d{1,3})\s*(?:[.):-]|–)\s*([A-E]\b|True|False|T\b|F\b|[^\n,;]{1,40})/gi;
    let m: RegExpExecArray | null;
    while ((m = pairRegex.exec(keyText)) !== null) {
      const qNum = parseInt(m[1], 10);
      const val = (m[2] || '').trim();
      if (Number.isFinite(qNum) && qNum > 0 && val && !answerKeyMap[qNum]) {
        answerKeyMap[qNum] = val;
      }
    }
  }

  return { bodyLines, answerKeyMap };
}

function makeId(prefix: string, idx: number): string {
  return `${prefix}-${Date.now()}-${idx}-${Math.random().toString(36).slice(2, 6)}`;
}

/**
 * Splits inline MCQ choices on a single line like `A. Mitosis   B. Meiosis` into separate segments.
 */
function expandInlineOptionLines(lines: string[]): string[] {
  const expanded: string[] = [];
  for (const line of lines) {
    const parts = line
      .split(/\s{2,}(?=(?:\(?[A-E][.)]|[A-E]\s*[):])\s+)/)
      .map((s) => s.trim())
      .filter(Boolean);
    if (parts.length > 1) {
      expanded.push(...parts);
    } else {
      expanded.push(line);
    }
  }
  return expanded;
}

/**
 * Parses extracted PDF lines into structured StudyFey ExamQuestions (MCQ, True/False,
 * Fill-in-the-Blank, Numeric, or Short Answer) and merges any detected Answer Key.
 */
export function parseQuestionsFromPdfPages(pages: PdfExtractedPage[]): PdfParseResult {
  const allLines = pages
    .flatMap((p) => p.lines)
    .filter((l) => !/^page\s+\d+(?:\s+of\s+\d+)?$/i.test(l.trim()) && !/^\d+$/.test(l.trim()));

  const { bodyLines, answerKeyMap } = splitBodyAndAnswerKey(allLines);
  const normalizedLines = expandInlineOptionLines(bodyLines);

  // Split into question blocks using `1.`, `1)`, `Q1.`, `Question 1:`
  const blocks: Array<{ number: number; lines: string[] }> = [];
  const qStartRegex = /^(?:Question\s+|Q\.?\s*)?(\d{1,3})\s*[.):]\s+(.+)$/i;

  for (const line of normalizedLines) {
    const match = line.match(qStartRegex);
    if (match) {
      const num = parseInt(match[1], 10);
      const rest = match[2].trim();
      const lastNum = blocks.length > 0 ? blocks[blocks.length - 1].number : 0;
      // Guard against random years like "1998." or out-of-sequence numbers inside a paragraph
      if (num >= 1 && num <= 300 && (blocks.length === 0 || num >= lastNum || num === 1)) {
        blocks.push({ number: num, lines: [rest] });
        continue;
      }
    }
    if (blocks.length > 0) {
      blocks[blocks.length - 1].lines.push(line);
    }
  }

  const optionRegex = /^\(?([A-E])\)?[.):]\s+(.+)$/;
  const inlineAnswerRegex = /^(?:Answer|Ans|Correct\s*Answer)\s*:\s*(.+)$/i;

  const questions: ExamQuestion[] = [];

  for (let bIdx = 0; bIdx < blocks.length; bIdx++) {
    const block = blocks[bIdx];
    const promptLines: string[] = [];
    const parsedOptions: Array<{ letter: string; text: string }> = [];
    let inlineAns: string | undefined;

    for (const line of block.lines) {
      const ansMatch = line.match(inlineAnswerRegex);
      if (ansMatch) {
        inlineAns = ansMatch[1].trim();
        continue;
      }

      const optMatch = line.match(optionRegex);
      if (optMatch) {
        parsedOptions.push({
          letter: optMatch[1].toUpperCase(),
          text: optMatch[2].trim(),
        });
        continue;
      }

      if (parsedOptions.length > 0) {
        // Continuation line for the previous MCQ option
        parsedOptions[parsedOptions.length - 1].text += ` ${line}`;
      } else {
        promptLines.push(line);
      }
    }

    const rawPrompt = promptLines.join('\n').trim();
    if (!rawPrompt) continue;

    const resolvedKey = (inlineAns || answerKeyMap[block.number] || '').trim();

    // 1. MCQ detection (2+ lettered options)
    if (parsedOptions.length >= 2) {
      const options: ExamOption[] = parsedOptions.map((o, idx) => ({
        id: makeId('opt', idx),
        text: o.text,
      }));
      const letterMatch = resolvedKey.match(/^([A-E])\b/i);
      let correctOptionId = options[0].id;
      if (letterMatch) {
        const targetIdx = parsedOptions.findIndex(
          (o) => o.letter === letterMatch[1].toUpperCase()
        );
        if (targetIdx >= 0) correctOptionId = options[targetIdx].id;
      } else if (resolvedKey) {
        const textIdx = options.findIndex(
          (o) => o.text.toLowerCase() === resolvedKey.toLowerCase()
        );
        if (textIdx >= 0) correctOptionId = options[textIdx].id;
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

    // 2. True / False detection
    const isTfPrompt =
      /\btrue\s*(?:or|\/)\s*false\b|\(t\s*\/\s*f\)/i.test(rawPrompt) ||
      /^(?:true|false|t|f)$/i.test(resolvedKey);
    if (isTfPrompt) {
      const isTrue = resolvedKey
        ? /^(?:true|t)$/i.test(resolvedKey)
        : true;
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

    // 3. Fill-in-the-Blank detection (`____`)
    if (/_{3,}|\{\{[^}]+\}\}/.test(rawPrompt)) {
      const blankParts = resolvedKey
        ? resolvedKey.split(/[;,|]/).map((s) => s.trim()).filter(Boolean)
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

    // 4. Numeric detection (if answer key is a pure number / fraction / scientific notation)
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

    // 5. Fallback: Short Answer
    questions.push({
      id: makeId('q-pdf', bIdx),
      type: 'short_answer',
      prompt: rawPrompt,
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
