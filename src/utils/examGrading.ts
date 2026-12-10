import type {
  Exam,
  ExamAttempt,
  ExamQuestion,
  ExamQuestionType,
  QuestionAnswerValue,
  QuestionGradeResult,
} from '../types/exam';

export const QUESTION_TYPE_LABELS: Record<ExamQuestionType, string> = {
  mcq: 'MCQ (Single Answer)',
  multi_select: 'Multi-Select',
  true_false: 'True / False',
  fill_blank: 'Fill-in-the-Blank',
  matching: 'Matching',
  sequence: 'Sequence / Ordering',
  numeric: 'Numeric / Formula',
  diagram_label: 'Diagram Labeling',
  passage: 'Passage / Case Study',
  audio_listening: 'Audio Listening',
  short_answer: 'Short Answer',
  scratchpad: 'S-Pen Work-Shown',
};

/**
 * Normalizes English & Arabic strings for forgiving auto-grading:
 * - Strips Arabic tashkeel/harakat & tatweel ([\u064B-\u065F\u0670\u0640])
 * - Normalizes Arabic hamza/alef (أ إ آ ٱ -> ا), ta marbuta (ة -> ه), alef maqsura (ى -> ي)
 * - Strips Latin combining diacritics (é -> e)
 * - Lowercases, strips punctuation, and collapses whitespace
 */
export function normalizeAnswerText(raw: string): string {
  if (!raw) return '';
  return raw
    .normalize('NFKD')
    // Strip Latin combining accents
    .replace(/[\u0300-\u036f]/g, '')
    // Strip Arabic tashkeel / harakat / superscript alef / tatweel
    .replace(/[\u064B-\u065F\u0670\u0640]/g, '')
    // Normalize Arabic hamza & alef variants
    .replace(/[أإآٱ]/g, 'ا')
    .replace(/ة/g, 'ه')
    .replace(/ى/g, 'ي')
    .replace(/ؤ/g, 'و')
    .replace(/ئ/g, 'ي')
    // Normalize Arabic-Indic digits to Western digits
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .toLowerCase()
    // Strip punctuation (preserve math/chemical characters like + - / ^ only when meaningful? Better strip standard prose punctuation)
    .replace(/[.,;:!?'"`~()[\]{}،؛؟«»—–]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export interface FillBlankSegment {
  kind: 'text' | 'blank';
  text?: string;
  slotIndex?: number;
  acceptedAnswers?: string[];
}

/**
 * Parses `{{blank}}` or `{{answer1|synonym2}}` slots inside a Fill-in-the-Blank prompt.
 * Falls back to `____` (3+ underscores) if no `{{...}}` tokens exist.
 */
export function parseFillBlankSegments(
  prompt: string,
  explicitBlankAnswers?: string[][]
): { segments: FillBlankSegment[]; slotCount: number; acceptedBySlot: string[][] } {
  const safePrompt = prompt || '';
  const hasCurlyBlanks = /\{\{[^}]+\}\}/.test(safePrompt);
  const regex = hasCurlyBlanks ? /\{\{([^}]+)\}\}/g : /(_{3,})/g;

  const segments: FillBlankSegment[] = [];
  const acceptedBySlot: string[][] = [];
  let lastIndex = 0;
  let slotIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(safePrompt)) !== null) {
    if (match.index > lastIndex) {
      segments.push({ kind: 'text', text: safePrompt.slice(lastIndex, match.index) });
    }
    const rawToken = (match[1] || '').trim();
    let accepted: string[] = [];
    if (hasCurlyBlanks && rawToken.toLowerCase() !== 'blank') {
      accepted = rawToken
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
    }
    if (accepted.length === 0 && explicitBlankAnswers?.[slotIndex]?.length) {
      accepted = explicitBlankAnswers[slotIndex].map((s) => s.trim()).filter(Boolean);
    }
    acceptedBySlot.push(accepted);
    segments.push({
      kind: 'blank',
      slotIndex,
      acceptedAnswers: accepted,
    });
    slotIndex++;
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < safePrompt.length) {
    segments.push({ kind: 'text', text: safePrompt.slice(lastIndex) });
  }

  // If no blank marker was placed in the prompt, append a single blank slot at the end
  if (slotIndex === 0) {
    const fallback = explicitBlankAnswers?.[0]?.map((s) => s.trim()).filter(Boolean) || [];
    acceptedBySlot.push(fallback);
    segments.push({ kind: 'blank', slotIndex: 0, acceptedAnswers: fallback });
    slotIndex = 1;
  }

  return { segments, slotCount: slotIndex, acceptedBySlot };
}

/**
 * Parses numeric answers including decimals, negative numbers, fractions (`3/4`),
 * scientific notation (`6.02e23`, `6.02×10^23`, `6.02*10^-5`), and optionally strips
 * trailing units (e.g., `9.8 m/s^2`, `25%`, `42 kg`).
 */
export function parseNumericValue(raw: string, stripUnits = true): number | null {
  if (!raw || typeof raw !== 'string') return null;

  let s = raw
    .trim()
    .replace(/[٠-٩]/g, (d) => String(d.charCodeAt(0) - 0x0660))
    .replace(/[۰-۹]/g, (d) => String(d.charCodeAt(0) - 0x06f0))
    .replace(/[−–—]/g, '-')
    .replace(/,/g, '')
    .replace(/\s+/g, ' ');

  if (!s) return null;

  // Convert `a × 10^b` or `a * 10^b` or `a x 10^b` into `a e b`
  s = s.replace(
    /^([+-]?\d*(?:\.\d+)?)\s*(?:×|\*|x)\s*10\s*\^\s*\{?\s*([+-]?\d+)\s*\}?/i,
    '$1e$2'
  );

  // Check fraction form `a / b` (with optional trailing unit)
  const fractionMatch = s.match(
    /^([+-]?\d+(?:\.\d+)?)\s*\/\s*([+-]?\d+(?:\.\d+)?)(.*)$/
  );
  if (fractionMatch) {
    const num = Number(fractionMatch[1]);
    const den = Number(fractionMatch[2]);
    const trailing = (fractionMatch[3] || '').trim();
    if (!Number.isFinite(num) || !Number.isFinite(den) || den === 0) return null;
    if (!stripUnits && trailing.length > 0) return null;
    return num / den;
  }

  // Standard decimal or scientific notation (with optional trailing unit)
  const numMatch = s.match(/^([+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?)(.*)$/i);
  if (!numMatch) return null;
  const parsed = Number(numMatch[1]);
  const trailing = (numMatch[2] || '').trim();
  if (!Number.isFinite(parsed)) return null;
  if (!stripUnits && trailing.length > 0) return null;
  return parsed;
}

/**
 * Deterministic seeded shuffle so option/matching orders stay 100% stable across
 * screen rotations, reloads, and review screens for a given exam attempt.
 */
export function seededShuffle<T>(items: readonly T[], seedKey: string): T[] {
  const copy = [...items];
  if (copy.length <= 1) return copy;

  let h = 2166136261 >>> 0;
  for (let i = 0; i < seedKey.length; i++) {
    h ^= seedKey.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  let state = h >>> 0;
  const nextRand = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };

  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(nextRand() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
}

function roundPoints(val: number): number {
  return Math.round(val * 100) / 100;
}

function matchesAnySynonym(userInput: string, acceptedList: string[]): boolean {
  const normUser = normalizeAnswerText(userInput);
  if (!normUser) return false;
  return acceptedList.some((acc) => {
    const normAcc = normalizeAnswerText(acc);
    return normAcc.length > 0 && normUser === normAcc;
  });
}

export function isQuestionAnswered(
  question: ExamQuestion,
  answer?: QuestionAnswerValue
): boolean {
  if (!answer) return false;
  switch (question.type) {
    case 'mcq':
      return Boolean(answer.selectedOptionId);
    case 'multi_select':
      return Boolean(answer.selectedOptionIds && answer.selectedOptionIds.length > 0);
    case 'true_false':
      return typeof answer.booleanAnswer === 'boolean';
    case 'fill_blank': {
      const inputs = answer.blankInputs || {};
      return Object.values(inputs).some((v) => v.trim().length > 0);
    }
    case 'matching': {
      const map = answer.matchingMap || {};
      return Object.values(map).some((v) => Boolean(v));
    }
    case 'sequence':
      return Boolean(answer.sequenceOrder && answer.sequenceOrder.length > 0);
    case 'numeric':
      return Boolean(answer.numericInput && answer.numericInput.trim().length > 0);
    case 'diagram_label': {
      const map = answer.diagramInputs || {};
      return Object.values(map).some((v) => v.trim().length > 0);
    }
    case 'passage': {
      const subs = question.subQuestions || [];
      if (subs.length === 0) return false;
      return subs.some((sq) => isQuestionAnswered(sq, answer.subAnswers?.[sq.id]));
    }
    case 'audio_listening': {
      const sub = question.audioSubType || 'mcq';
      if (sub === 'mcq') return Boolean(answer.selectedOptionId);
      if (sub === 'fill_blank') {
        return Object.values(answer.blankInputs || {}).some((v) => v.trim().length > 0);
      }
      return Boolean(answer.textAnswer && answer.textAnswer.trim().length > 0);
    }
    case 'short_answer':
      return Boolean(answer.textAnswer && answer.textAnswer.trim().length > 0);
    case 'scratchpad':
      return Boolean(
        (answer.scratchpadStrokes && answer.scratchpadStrokes.length > 0) ||
          answer.scratchpadImageId ||
          (answer.textAnswer && answer.textAnswer.trim().length > 0)
      );
    default:
      return false;
  }
}

export function gradeQuestion(
  question: ExamQuestion,
  answer?: QuestionAnswerValue
): QuestionGradeResult {
  const maxPoints = Number.isFinite(question.points) && question.points > 0 ? question.points : 1;

  switch (question.type) {
    case 'mcq': {
      const selected = answer?.selectedOptionId;
      const correct = Boolean(selected && question.correctOptionId && selected === question.correctOptionId);
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: correct ? maxPoints : 0,
        maxPoints,
        isCorrect: correct,
        isPartial: false,
      };
    }

    case 'multi_select': {
      const selectedSet = new Set(answer?.selectedOptionIds || []);
      const correctIds = question.correctOptionIds || [];
      const correctSet = new Set(correctIds);
      if (correctSet.size === 0) {
        return {
          questionId: question.id,
          type: question.type,
          earnedPoints: 0,
          maxPoints,
          isCorrect: false,
          isPartial: false,
        };
      }

      let correctHits = 0;
      let wrongPicks = 0;
      selectedSet.forEach((id) => {
        if (correctSet.has(id)) correctHits++;
        else wrongPicks++;
      });

      const isExact = correctHits === correctSet.size && wrongPicks === 0;
      if (question.multiSelectGrading === 'partial') {
        const rawRatio = (correctHits - wrongPicks) / correctSet.size;
        const clampedRatio = Math.max(0, Math.min(1, rawRatio));
        const earned = roundPoints(maxPoints * clampedRatio);
        return {
          questionId: question.id,
          type: question.type,
          earnedPoints: earned,
          maxPoints,
          isCorrect: isExact,
          isPartial: !isExact && earned > 0,
        };
      }

      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: isExact ? maxPoints : 0,
        maxPoints,
        isCorrect: isExact,
        isPartial: false,
      };
    }

    case 'true_false': {
      const correct =
        typeof answer?.booleanAnswer === 'boolean' &&
        typeof question.correctBoolean === 'boolean' &&
        answer.booleanAnswer === question.correctBoolean;
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: correct ? maxPoints : 0,
        maxPoints,
        isCorrect: correct,
        isPartial: false,
      };
    }

    case 'fill_blank': {
      const { acceptedBySlot } = parseFillBlankSegments(question.prompt, question.blankAnswers);
      const totalSlots = acceptedBySlot.length;
      const inputs = answer?.blankInputs || {};
      const detailFlags: Record<string, boolean> = {};
      let correctCount = 0;

      for (let i = 0; i < totalSlots; i++) {
        const ok = matchesAnySynonym(inputs[i] || '', acceptedBySlot[i] || []);
        detailFlags[String(i)] = ok;
        if (ok) correctCount++;
      }

      const ratio = totalSlots > 0 ? correctCount / totalSlots : 0;
      const earned = roundPoints(maxPoints * ratio);
      const isCorrect = totalSlots > 0 && correctCount === totalSlots;
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: earned,
        maxPoints,
        isCorrect,
        isPartial: !isCorrect && earned > 0,
        detailFlags,
      };
    }

    case 'matching': {
      const pairs = question.matchingPairs || [];
      const total = pairs.length;
      const map = answer?.matchingMap || {};
      const detailFlags: Record<string, boolean> = {};
      let correctCount = 0;

      for (const pair of pairs) {
        const selectedRightId = map[pair.id];
        // Also accept equivalent right text in case two pairs share identical definition
        const selectedPair = pairs.find((p) => p.id === selectedRightId);
        const ok =
          selectedRightId === pair.id ||
          (Boolean(selectedPair) &&
            normalizeAnswerText(selectedPair!.right) === normalizeAnswerText(pair.right));
        detailFlags[pair.id] = ok;
        if (ok) correctCount++;
      }

      const ratio = total > 0 ? correctCount / total : 0;
      const earned = roundPoints(maxPoints * ratio);
      const isCorrect = total > 0 && correctCount === total;
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: earned,
        maxPoints,
        isCorrect,
        isPartial: !isCorrect && earned > 0,
        detailFlags,
      };
    }

    case 'sequence': {
      const canonical = question.sequenceItems || [];
      const total = canonical.length;
      const userOrder = answer?.sequenceOrder || [];
      const detailFlags: Record<string, boolean> = {};
      let inPlace = 0;

      for (let i = 0; i < total; i++) {
        const ok = userOrder[i] === canonical[i].id;
        detailFlags[canonical[i].id] = ok;
        if (ok) inPlace++;
      }

      const isCorrect = total > 0 && inPlace === total;
      const earned = total > 0 ? roundPoints(maxPoints * (inPlace / total)) : 0;
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: earned,
        maxPoints,
        isCorrect,
        isPartial: !isCorrect && earned > 0,
        detailFlags,
      };
    }

    case 'numeric': {
      const stripUnits = question.stripNumericUnits !== false;
      const expected = parseNumericValue(question.numericAnswer || '', stripUnits);
      const actual = parseNumericValue(answer?.numericInput || '', stripUnits);
      const tol =
        typeof question.numericTolerance === 'number' && question.numericTolerance >= 0
          ? question.numericTolerance
          : 0.01;

      const correct =
        expected !== null &&
        actual !== null &&
        Math.abs(actual - expected) <= tol + 1e-12;

      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: correct ? maxPoints : 0,
        maxPoints,
        isCorrect: correct,
        isPartial: false,
      };
    }

    case 'diagram_label': {
      const pins = question.diagramPins || [];
      const total = pins.length;
      const inputs = answer?.diagramInputs || {};
      const detailFlags: Record<string, boolean> = {};
      let correctCount = 0;

      for (const pin of pins) {
        const accepted = [pin.label, ...(pin.synonyms || [])].filter(Boolean);
        const ok = matchesAnySynonym(inputs[pin.id] || '', accepted);
        detailFlags[pin.id] = ok;
        if (ok) correctCount++;
      }

      const ratio = total > 0 ? correctCount / total : 0;
      const earned = roundPoints(maxPoints * ratio);
      const isCorrect = total > 0 && correctCount === total;
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: earned,
        maxPoints,
        isCorrect,
        isPartial: !isCorrect && earned > 0,
        detailFlags,
      };
    }

    case 'passage': {
      const subs = question.subQuestions || [];
      if (subs.length === 0) {
        return {
          questionId: question.id,
          type: question.type,
          earnedPoints: 0,
          maxPoints,
          isCorrect: false,
          isPartial: false,
        };
      }
      const subResults: Record<string, QuestionGradeResult> = {};
      let sumEarned = 0;
      let sumMax = 0;
      let anyNeedsSelf = false;
      let allCorrect = true;

      for (const sq of subs) {
        const res = gradeQuestion(sq, answer?.subAnswers?.[sq.id]);
        subResults[sq.id] = res;
        sumEarned += res.earnedPoints;
        sumMax += res.maxPoints;
        if (res.needsSelfGrade) anyNeedsSelf = true;
        if (!res.isCorrect) allCorrect = false;
      }

      const earned = roundPoints(sumEarned);
      const totalMax = roundPoints(sumMax);
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: earned,
        maxPoints: totalMax,
        isCorrect: allCorrect && totalMax > 0,
        isPartial: !allCorrect && earned > 0,
        needsSelfGrade: anyNeedsSelf,
        subResults,
      };
    }

    case 'audio_listening': {
      const subType = question.audioSubType || 'mcq';
      if (subType === 'mcq') {
        const res = gradeQuestion({ ...question, type: 'mcq' }, answer);
        return { ...res, type: 'audio_listening' };
      }
      if (subType === 'fill_blank') {
        const res = gradeQuestion({ ...question, type: 'fill_blank' }, answer);
        return { ...res, type: 'audio_listening' };
      }
      const res = gradeQuestion({ ...question, type: 'short_answer' }, answer);
      return { ...res, type: 'audio_listening' };
    }

    case 'short_answer':
    case 'scratchpad': {
      const sg = answer?.selfGrade || 'ungraded';
      if (sg === 'full') {
        return {
          questionId: question.id,
          type: question.type,
          earnedPoints: maxPoints,
          maxPoints,
          isCorrect: true,
          isPartial: false,
          needsSelfGrade: false,
        };
      }
      if (sg === 'partial') {
        return {
          questionId: question.id,
          type: question.type,
          earnedPoints: roundPoints(maxPoints * 0.5),
          maxPoints,
          isCorrect: false,
          isPartial: true,
          needsSelfGrade: false,
        };
      }
      if (sg === 'incorrect') {
        return {
          questionId: question.id,
          type: question.type,
          earnedPoints: 0,
          maxPoints,
          isCorrect: false,
          isPartial: false,
          needsSelfGrade: false,
        };
      }
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: 0,
        maxPoints,
        isCorrect: false,
        isPartial: false,
        needsSelfGrade: true,
      };
    }

    default:
      return {
        questionId: question.id,
        type: question.type,
        earnedPoints: 0,
        maxPoints,
        isCorrect: false,
        isPartial: false,
      };
  }
}

export function gradeAttempt(
  exam: Exam,
  attempt: ExamAttempt
): {
  earnedPoints: number;
  maxPoints: number;
  scorePercent: number;
  gradeMap: Record<string, QuestionGradeResult>;
} {
  const gradeMap: Record<string, QuestionGradeResult> = {};
  let earnedPoints = 0;
  let maxPoints = 0;

  for (const q of exam.questions) {
    const result = gradeQuestion(q, attempt.answers[q.id]);
    gradeMap[q.id] = result;
    earnedPoints += result.earnedPoints;
    maxPoints += result.maxPoints;
  }

  const roundedEarned = roundPoints(earnedPoints);
  const roundedMax = roundPoints(maxPoints);
  const scorePercent =
    roundedMax > 0 ? Math.round((roundedEarned / roundedMax) * 1000) / 10 : 0;

  return {
    earnedPoints: roundedEarned,
    maxPoints: roundedMax,
    scorePercent,
    gradeMap,
  };
}

export function getCanonicalAnswerSummary(question: ExamQuestion): string {
  switch (question.type) {
    case 'mcq': {
      const idx = (question.options || []).findIndex((o) => o.id === question.correctOptionId);
      const opt = idx >= 0 ? question.options![idx] : null;
      const letter = idx >= 0 ? String.fromCharCode(65 + idx) : '';
      return opt ? `${letter}. ${opt.text}` : '(No correct option set)';
    }
    case 'multi_select': {
      const set = new Set(question.correctOptionIds || []);
      const picks = (question.options || [])
        .map((o, i) => (set.has(o.id) ? `${String.fromCharCode(65 + i)}. ${o.text}` : null))
        .filter(Boolean);
      return picks.join('; ') || '(No correct options set)';
    }
    case 'true_false':
      return question.correctBoolean ? 'True' : 'False';
    case 'fill_blank': {
      const { acceptedBySlot } = parseFillBlankSegments(question.prompt, question.blankAnswers);
      return acceptedBySlot
        .map((list, idx) => `Blank ${idx + 1}: ${list.join(' / ') || '—'}`)
        .join(' • ');
    }
    case 'matching':
      return (question.matchingPairs || []).map((p) => `${p.left} → ${p.right}`).join('\n');
    case 'sequence':
      return (question.sequenceItems || []).map((s, i) => `${i + 1}. ${s.text}`).join('\n');
    case 'numeric':
      return `${question.numericAnswer || '—'}${question.numericUnit ? ` ${question.numericUnit}` : ''} (±${
        question.numericTolerance ?? 0.01
      })`;
    case 'diagram_label':
      return (question.diagramPins || [])
        .map((p) => `#${p.number}: ${p.label}`)
        .join(' • ');
    case 'passage':
      return (question.subQuestions || [])
        .map((sq, i) => `Q${i + 1}: ${getCanonicalAnswerSummary(sq)}`)
        .join('\n');
    case 'audio_listening': {
      const sub = question.audioSubType || 'mcq';
      if (sub === 'mcq') return getCanonicalAnswerSummary({ ...question, type: 'mcq' });
      if (sub === 'fill_blank') return getCanonicalAnswerSummary({ ...question, type: 'fill_blank' });
      return question.modelAnswer || '(Model answer)';
    }
    case 'short_answer':
    case 'scratchpad':
      return question.modelAnswer || '(Model solution)';
    default:
      return '';
  }
}
