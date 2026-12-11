/**
 * Offline Cloze Deletion & Text-to-Bullet / Card-Paste Utilities
 * Supports standard {{c1::answer}} and {{c1::answer::hint}} syntax.
 */

export interface ClozeCardDraft {
  front: string;
  back: string;
  targetTerm: string;
}

const CLOZE_REGEX = /(?:\{\{|\[\[|\[)c\d+::([^:}\]]+)(?:::([^}\]]+))?(?:\}\}|\]\]|\])/gi;

export function hasClozeSyntax(text: string): boolean {
  if (!text) return false;
  return /(?:\{\{|\[\[|\[)\s*c\d+\s*::.+?(?:\}\}|\]\]|\])/i.test(text);
}

/**
 * Renders the front of a cloze card by masking {{c1::answer}} / [c1::answer] as [ ... ] or [ hint ].
 */
export function renderClozeFront(text: string): string {
  return text.replace(CLOZE_REGEX, (_match, _answer: string, hint?: string) => {
    const label = hint?.trim() ? hint.trim() : '...';
    return `**[${label}]**`;
  });
}

/**
 * Renders the revealed back of a cloze card by highlighting the hidden answer in context.
 */
export function renderClozeBack(text: string): string {
  return text.replace(CLOZE_REGEX, (_match, answer: string) => {
    return `**${answer.trim()}**`;
  });
}

/**
 * Extracts all answers inside {{c1::...}} / [c1::...] tags.
 */
export function extractClozeAnswers(text: string): string[] {
  const answers: string[] = [];
  let match: RegExpExecArray | null;
  const regex = new RegExp(CLOZE_REGEX.source, 'gi');
  while ((match = regex.exec(text)) !== null) {
    if (match[1]?.trim()) {
      answers.push(match[1].trim());
    }
  }
  return answers;
}

/**
 * Creates a clean Cloze card from a selected snippet.
 * - If the user selected a short phrase (1–4 words) inside a longer context sentence, masks that phrase.
 * - If the user selected a full sentence/paragraph, automatically picks the most informative key phrase
 *   (bolded term, quoted term, or highest-information noun/term) to cloak with {{c1::...}}.
 */
export function createClozeCardFromSelection(
  selectedText: string,
  surroundingContext?: string
): ClozeCardDraft {
  const cleanSelected = selectedText.replace(/\s+/g, ' ').trim();
  const cleanContext = surroundingContext?.replace(/\s+/g, ' ').trim();

  if (
    cleanContext &&
    cleanSelected &&
    cleanContext.length > cleanSelected.length + 12 &&
    cleanContext.includes(cleanSelected)
  ) {
    const clozeFront = cleanContext.replace(
      cleanSelected,
      `{{c1::${cleanSelected}}}`
    );
    return {
      front: clozeFront,
      back: `${cleanSelected}\n\n${cleanContext}`,
      targetTerm: cleanSelected,
    };
  }

  // Already has bold term inside selection? Cloze the first bold term.
  const boldMatch = cleanSelected.match(/\*\*([^*]{2,60})\*\*/);
  if (boldMatch && boldMatch[1]) {
    const term = boldMatch[1].trim();
    const front = cleanSelected.replace(boldMatch[0], `{{c1::${term}}}`);
    return {
      front,
      back: `${term}\n\n${cleanSelected.replace(/\*\*/g, '')}`,
      targetTerm: term,
    };
  }

  // If the selection is a definition like "Term: definition" or "Term — definition"
  const defMatch = cleanSelected.match(/^([^:—\-]{2,48})\s*[:—\-]\s*(.+)$/);
  if (defMatch && defMatch[1] && defMatch[2]) {
    const term = defMatch[1].trim();
    const rest = defMatch[2].trim();
    return {
      front: `{{c1::${term}}}: ${rest}`,
      back: `${term}\n\n${term}: ${rest}`,
      targetTerm: term,
    };
  }

  // Pick a meaningful key phrase from a sentence (avoiding tiny stopwords)
  const words = cleanSelected.split(' ').filter(Boolean);
  if (words.length <= 4) {
    return {
      front: `Fill in the key term: {{c1::${cleanSelected}}}`,
      back: cleanSelected,
      targetTerm: cleanSelected,
    };
  }

  const stopWords = new Set([
    'the', 'and', 'for', 'that', 'with', 'this', 'from', 'have', 'were',
    'they', 'their', 'about', 'which', 'when', 'where', 'into', 'than',
    'then', 'because', 'while', 'between', 'through', 'during', 'before',
    'after', 'above', 'below', 'under', 'over', 'some', 'such', 'only',
    'very', 'just', 'more', 'most', 'also', 'each', 'other', 'there',
    'here', 'been', 'being', 'does', 'doing', 'made', 'make', 'used',
    'في', 'من', 'على', 'إلى', 'عن', 'التي', 'الذي', 'هذا', 'هذه', 'ذلك', 'كان', 'أن',
  ]);

  let bestIndex = Math.floor(words.length / 2);
  let bestScore = -1;
  words.forEach((raw, idx) => {
    const stripped = raw.replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}]+$/gu, '');
    const lower = stripped.toLowerCase();
    if (stripped.length < 4 || stopWords.has(lower)) return;
    const isCapitalized = idx > 0 && /^[A-Z]/.test(stripped) ? 4 : 0;
    const score = stripped.length + isCapitalized;
    if (score > bestScore) {
      bestScore = score;
      bestIndex = idx;
    }
  });

  const targetRaw = words[bestIndex];
  const leadingPunct = targetRaw.match(/^[^\p{L}\p{N}]+/u)?.[0] || '';
  const trailingPunct = targetRaw.match(/[^\p{L}\p{N}]+$/u)?.[0] || '';
  const coreTerm = targetRaw.slice(
    leadingPunct.length,
    trailingPunct ? targetRaw.length - trailingPunct.length : targetRaw.length
  );
  const safeTerm = coreTerm || targetRaw;

  const rebuilt = words
    .map((w, i) =>
      i === bestIndex
        ? `${leadingPunct}{{c1::${safeTerm}}}${trailingPunct}`
        : w
    )
    .join(' ');

  return {
    front: rebuilt,
    back: `${safeTerm}\n\n${cleanSelected}`,
    targetTerm: safeTerm,
  };
}

/**
 * Converts a selected paragraph or block of text into clean Markdown bullet points.
 */
export function convertSelectionToBullets(text: string): string {
  const trimmed = text.trim();
  if (!trimmed) return '';

  // Split by existing newlines first
  const rawLines = trimmed
    .split(/\r?\n+/)
    .map((line) => line.replace(/^[-*•\d.)\s]+/, '').trim())
    .filter(Boolean);

  const items: string[] = [];

  for (const line of rawLines) {
    // If a line contains multiple sentences, split cleanly on sentence boundaries
    // including English (.!?) and Arabic (؟ . ؛) punctuation
    const sentences = line
      .split(/(?<=[.!?؟؛])\s+(?=\S)/)
      .map((s) => s.trim())
      .filter(Boolean);

    if (sentences.length > 1) {
      items.push(...sentences);
    } else if (line.includes('; ')) {
      items.push(
        ...line
          .split(/;\s+/)
          .map((s) => s.trim())
          .filter(Boolean)
      );
    } else {
      items.push(line);
    }
  }

  return items.map((item) => `- ${item}`).join('\n');
}

export interface ParsedFlashcardRow {
  front: string;
  back: string;
}

/**
 * Parses pasted cards in TSV (Front<TAB>Back), Pipe (Front | Back),
 * or Q:/A: multi-line format (matching StudyFey's Feynman Convert prompt output).
 */
export function parsePastedFlashcards(raw: string): ParsedFlashcardRow[] {
  const text = raw.replace(/\r\n/g, '\n').trim();
  if (!text) return [];

  const cards: ParsedFlashcardRow[] = [];

  // 1. Detect Q: / A: blocks first
  const qaBlocks = text.match(/(?:^|\n)Q:\s*[\s\S]*?(?=\nQ:|\s*$)/gi);
  if (qaBlocks && qaBlocks.length > 0 && /\nA:\s*/i.test(text)) {
    for (const block of qaBlocks) {
      const m = block.trim().match(/^Q:\s*([\s\S]*?)\nA:\s*([\s\S]*)$/i);
      if (m && m[1]?.trim() && m[2]?.trim()) {
        cards.push({ front: m[1].trim(), back: m[2].trim() });
      }
    }
    if (cards.length > 0) return cards;
  }

  // 2. Line-by-line TSV (Front\tBack) or " :: " or " | "
  const lines = text.split('\n').map((l) => l.trim()).filter(Boolean);
  for (const line of lines) {
    // Skip markdown table header separators or code fence lines
    if (/^```/.test(line) || /^\|?[-:\s|]+\|?$/.test(line)) continue;
    const cleanedLine = line.replace(/^[-*•]\s+/, '').replace(/^\d+[.)]\s+/, '');

    if (cleanedLine.includes('\t')) {
      const [front, ...rest] = cleanedLine.split('\t');
      const back = rest.join(' ').trim();
      if (front.trim() && back && !/^front$/i.test(front.trim())) {
        cards.push({ front: front.trim(), back });
      }
      continue;
    }

    if (cleanedLine.includes(' :: ')) {
      const [front, ...rest] = cleanedLine.split(' :: ');
      const back = rest.join(' :: ').trim();
      if (front.trim() && back) {
        cards.push({ front: front.trim(), back });
      }
      continue;
    }

    if (cleanedLine.includes(' | ')) {
      const stripped = cleanedLine.replace(/^\|/, '').replace(/\|$/, '');
      const parts = stripped.split('|').map((p) => p.trim()).filter(Boolean);
      if (parts.length >= 2 && !/^front$/i.test(parts[0])) {
        cards.push({ front: parts[0], back: parts.slice(1).join(' | ') });
      }
      continue;
    }

    // Single Cloze line without explicit back
    if (hasClozeSyntax(cleanedLine)) {
      const answers = extractClozeAnswers(cleanedLine);
      cards.push({
        front: cleanedLine,
        back: answers.join(', ') || renderClozeBack(cleanedLine),
      });
    }
  }

  return cards;
}
