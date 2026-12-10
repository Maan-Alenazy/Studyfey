import { db } from '../db';
import { saveExam } from '../db/examsStore';
import { saveFlashcardMediaBlob } from '../db/flashcardMediaDb';
import type { Deck, Flashcard } from '../types';
import type {
  Exam,
  ExamAttempt,
  ExamOption,
  ExamQuestion,
  ExamQuestionType,
  FeyQuizArchive,
  MatchingPair,
  SequenceItem,
} from '../types/exam';
import { createInitialFsrsState } from './fsrs';
import {
  getCanonicalAnswerSummary,
  gradeAttempt,
  normalizeAnswerText,
} from './examGrading';
import {
  extractMediaIdsFromMarkdown,
  getMediaBlob,
  restoreSerializedMediaRecords,
  serializeMediaIdsToRecords,
} from './mediaStore';
import { saveBlobToDevice } from './nativeBridge';

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
}

function cleanCardText(raw: string): string {
  return (raw || '')
    .replace(/\[\[audio:[^\]]+\]\]/gi, '')
    .replace(/\[sound:[^\]]+\]/gi, '')
    .replace(/!\[[^\]]*\]\((?:studyfey-)?media:\/\/[^)]+\)/gi, '')
    .replace(/\[\[cloze-blank:([^\]]+)\]\]/gi, '[$1]')
    .replace(/\[\[cloze-reveal:([^\]]+)\]\]/gi, '$1')
    .replace(/\{\{c\d+::([^:}]+)(?:::[^}]*)?\}\}/gi, '$1')
    .replace(/\[c\d+::([^:\]]+)(?:::[^\]]*)?\]/gi, '$1')
    .replace(/\n---\n[\s\S]*$/m, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function extractFirstClozeTerm(card: Flashcard): { promptWithBlank: string; answer: string } | null {
  const revealMatch = card.back.match(/\[\[cloze-reveal:([^\]]+)\]\]/i);
  if (revealMatch && revealMatch[1]?.trim()) {
    const answer = revealMatch[1].trim();
    const prompt = card.front
      .replace(/\[\[cloze-blank:[^\]]*\]\]/i, `{{${answer}}}`)
      .replace(/\[\.\.\.\]/, `{{${answer}}}`);
    if (prompt.includes(`{{${answer}}}`)) {
      return { promptWithBlank: prompt, answer };
    }
  }
  const rawCloze = card.front.match(/(?:\{\{|\[)c\d+::([^:}\]]+)(?:::[^}\]]*)?(?:\}\}|\])/i);
  if (rawCloze && rawCloze[1]?.trim()) {
    const answer = rawCloze[1].trim();
    const prompt = card.front.replace(rawCloze[0], `{{${answer}}}`);
    return { promptWithBlank: prompt, answer };
  }
  return null;
}

/**
 * 1-Click Generate an interactive Exam from any FSRS Flashcard Deck.
 * Creates a balanced mix of MCQ (with 3 deduplicated smart distractors from the same deck),
 * True/False, Fill-in-the-Blank (prioritizing cloze cards), and Matching sets.
 */
export async function generateExamFromDeck(
  deckId: string,
  options: { questionCount: number; title?: string }
): Promise<Exam> {
  const deck = await db.decks.get(deckId);
  if (!deck) {
    throw new Error('Selected flashcard deck could not be found.');
  }
  const allCards = await db.cards.where('deckId').equals(deckId).toArray();
  const usableCards = allCards.filter(
    (c) => cleanCardText(c.front).length > 0 && cleanCardText(c.back).length > 0
  );
  if (usableCards.length === 0) {
    throw new Error(`Deck "${deck.title}" has no flashcards with front and back text.`);
  }

  // Shuffle pool
  const shuffled = [...usableCards].sort(() => Math.random() - 0.5);
  const targetCount = Math.max(1, Math.min(options.questionCount, 100));

  // Build deduplicated pool of candidate back answers for MCQ distractors
  const uniqueAnswersPool: Array<{ cardId: string; text: string; norm: string }> = [];
  const seenNorm = new Set<string>();
  for (const c of usableCards) {
    const ans = cleanCardText(c.back).slice(0, 180);
    const norm = normalizeAnswerText(ans);
    if (norm && !seenNorm.has(norm)) {
      seenNorm.add(norm);
      uniqueAnswersPool.push({ cardId: c.id, text: ans, norm });
    }
  }

  const questions: ExamQuestion[] = [];
  let cursor = 0;

  const nextCard = (): Flashcard => {
    const c = shuffled[cursor % shuffled.length];
    cursor++;
    return c;
  };

  // Determine balanced distribution
  const wantsMatching = usableCards.length >= 4 && targetCount >= 5;
  const matchingBlocks = wantsMatching ? Math.min(2, Math.floor(targetCount / 6)) : 0;
  const singleItemBudget = Math.max(1, targetCount - matchingBlocks);

  for (let i = 0; i < singleItemBudget; i++) {
    const card = nextCard();
    const frontClean = cleanCardText(card.front);
    const backClean = cleanCardText(card.back).slice(0, 200);
    const clozeInfo = extractFirstClozeTerm(card);

    // Cycle balanced mix: ~55% MCQ, ~20% Fill-in-Blank, ~25% True/False
    const slotMod = i % 10;
    const canMcq = uniqueAnswersPool.length >= 2;
    const preferBlank = Boolean(clozeInfo) || slotMod === 2 || slotMod === 7;
    const preferTf = !clozeInfo && (slotMod === 4 || slotMod === 9) && uniqueAnswersPool.length >= 2;

    if (preferBlank && (clozeInfo || backClean.length <= 48)) {
      if (clozeInfo) {
        questions.push({
          id: uid('q-fb'),
          type: 'fill_blank',
          prompt: clozeInfo.promptWithBlank,
          promptImageId: card.frontImageId,
          blankAnswers: [[clozeInfo.answer]],
          explanation: `From deck **${deck.title}**.\n\n**Answer:** ${backClean}`,
          points: 1,
          tags: [deck.title, 'Cloze'],
        });
      } else {
        questions.push({
          id: uid('q-fb'),
          type: 'fill_blank',
          prompt: `${frontClean}\n\nAnswer: {{${backClean}}}`,
          promptImageId: card.frontImageId,
          blankAnswers: [[backClean]],
          explanation: `From deck **${deck.title}**.`,
          points: 1,
          tags: [deck.title, 'Recall'],
        });
      }
      continue;
    }

    if (preferTf) {
      const makeTrue = Math.random() >= 0.5;
      const correctNorm = normalizeAnswerText(backClean);
      const decoy = uniqueAnswersPool.find((u) => u.norm !== correctNorm);
      const shownStatement = makeTrue || !decoy ? backClean : decoy.text;
      const actualIsTrue = makeTrue || !decoy;

      questions.push({
        id: uid('q-tf'),
        type: 'true_false',
        prompt: `Evaluate whether this pairing is **True** or **False**:\n\n**Prompt:** ${frontClean}\n\n**Statement:** ${shownStatement}`,
        promptImageId: card.frontImageId,
        correctBoolean: actualIsTrue,
        explanation: actualIsTrue
          ? `Correct — this matches the card in **${deck.title}**.`
          : `False — the correct answer is: **${backClean}**`,
        points: 1,
        tags: [deck.title, 'True/False'],
      });
      continue;
    }

    if (canMcq) {
      const correctNorm = normalizeAnswerText(backClean);
      const distractorPool = uniqueAnswersPool
        .filter((u) => u.norm !== correctNorm)
        .sort(() => Math.random() - 0.5)
        .slice(0, 3);

      const correctOptId = uid('opt');
      const options: ExamOption[] = [
        { id: correctOptId, text: backClean },
        ...distractorPool.map((d) => ({ id: uid('opt'), text: d.text })),
      ].sort(() => Math.random() - 0.5);

      questions.push({
        id: uid('q-mcq'),
        type: 'mcq',
        prompt: card.front,
        promptImageId: card.frontImageId,
        options,
        correctOptionId: correctOptId,
        shuffleOptions: true,
        explanation: `Correct answer: **${backClean}**`,
        points: 1,
        tags: [deck.title, 'MCQ'],
      });
      continue;
    }

    // Fallback: Short Answer
    questions.push({
      id: uid('q-sa'),
      type: 'short_answer',
      prompt: card.front,
      promptImageId: card.frontImageId,
      modelAnswer: card.back,
      explanation: `From deck **${deck.title}**.`,
      points: 1,
      tags: [deck.title],
    });
  }

  // Add Matching sets using 4 distinct cards each
  for (let m = 0; m < matchingBlocks; m++) {
    const pairs: MatchingPair[] = [];
    const usedLeft = new Set<string>();
    const usedRight = new Set<string>();
    for (let k = 0; k < usableCards.length && pairs.length < 4; k++) {
      const c = shuffled[(cursor + k) % shuffled.length];
      const left = cleanCardText(c.front).slice(0, 110);
      const right = cleanCardText(c.back).slice(0, 120);
      const ln = normalizeAnswerText(left);
      const rn = normalizeAnswerText(right);
      if (ln && rn && !usedLeft.has(ln) && !usedRight.has(rn)) {
        usedLeft.add(ln);
        usedRight.add(rn);
        pairs.push({ id: uid('pair'), left, right });
      }
    }
    cursor += 4;
    if (pairs.length >= 2) {
      questions.push({
        id: uid('q-match'),
        type: 'matching',
        prompt: `Match each concept from **${deck.title}** with its corresponding definition:`,
        matchingPairs: pairs,
        explanation: pairs.map((p) => `- **${p.left}** → ${p.right}`).join('\n'),
        points: pairs.length,
        tags: [deck.title, 'Matching'],
      });
    }
  }

  const now = Date.now();
  const exam: Exam = {
    id: uid('exam'),
    title: options.title?.trim() || `${deck.title} — Practice Exam`,
    description: `Generated offline from "${deck.title}" (${questions.length} mixed questions).`,
    subject: deck.title,
    timeLimitMinutes: Math.max(5, Math.ceil(questions.length * 1.5)),
    defaultMode: 'practice',
    shuffleQuestions: false,
    questions,
    sourceDeckId: deck.id,
    createdAt: now,
    updatedAt: now,
  };

  return saveExam(exam);
}

/**
 * Collects every mediaStore ID referenced anywhere inside an Exam.
 */
export function collectExamMediaIds(exam: Exam): string[] {
  const ids = new Set<string>();
  const scanQuestion = (q: ExamQuestion) => {
    if (q.promptImageId) ids.add(q.promptImageId);
    if (q.diagramImageId) ids.add(q.diagramImageId);
    if (q.passageImageId) ids.add(q.passageImageId);
    if (q.audioMediaId) ids.add(q.audioMediaId);
    if (q.modelImageId) ids.add(q.modelImageId);
    for (const o of q.options || []) {
      if (o.imageMediaId) ids.add(o.imageMediaId);
      extractMediaIdsFromMarkdown(o.text).forEach((id) => ids.add(id));
    }
    extractMediaIdsFromMarkdown(q.prompt).forEach((id) => ids.add(id));
    extractMediaIdsFromMarkdown(q.explanation || '').forEach((id) => ids.add(id));
    extractMediaIdsFromMarkdown(q.passageContent || '').forEach((id) => ids.add(id));
    extractMediaIdsFromMarkdown(q.modelAnswer || '').forEach((id) => ids.add(id));
    for (const sq of q.subQuestions || []) {
      scanQuestion(sq);
    }
  };
  for (const q of exam.questions) scanQuestion(q);
  return Array.from(ids);
}

/**
 * Exports an Exam + all embedded images/audio blobs as a self-contained `.feyquiz` JSON archive.
 */
export async function exportExamToFeyQuiz(exam: Exam): Promise<void> {
  const mediaIds = collectExamMediaIds(exam);
  const mediaBlobs = await serializeMediaIdsToRecords(mediaIds);
  const archive: FeyQuizArchive = {
    format: 'studyfey.feyquiz',
    version: 1,
    exportedAt: new Date().toISOString(),
    exam,
    mediaBlobs,
  };
  const safeSlug =
    exam.title
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 50) || 'studyfey_exam';
  const blob = new Blob([JSON.stringify(archive, null, 2)], {
    type: 'application/json',
  });
  await saveBlobToDevice(blob, `${safeSlug}.feyquiz`);
}

/**
 * Imports a `.feyquiz` archive, restoring embedded media blobs into `mediaStore`
 * and saving the exam into `examsStore`.
 */
export async function importExamFromFeyQuizText(
  jsonText: string,
  sourceFileName?: string
): Promise<{ exam: Exam; restoredMediaCount: number }> {
  let parsed: unknown;
  try {
    parsed = JSON.parse(jsonText);
  } catch {
    throw new Error('Invalid .feyquiz file: JSON syntax error.');
  }

  const obj = parsed as Partial<FeyQuizArchive>;
  if (!obj || obj.format !== 'studyfey.feyquiz' || !obj.exam || !Array.isArray(obj.exam.questions)) {
    throw new Error('Invalid .feyquiz file: missing StudyFey quiz payload.');
  }

  const restoredMediaCount = await restoreSerializedMediaRecords(obj.mediaBlobs);
  const now = Date.now();
  const importedExam: Exam = {
    ...obj.exam,
    id: uid('exam'),
    sourceFileName: sourceFileName || obj.exam.sourceFileName,
    createdAt: now,
    updatedAt: now,
  };

  await saveExam(importedExam);
  return { exam: importedExam, restoredMediaCount };
}

/**
 * RFC-4180 quote-safe CSV row parser supporting quoted commas & embedded newlines.
 */
function parseCsvRows(csvText: string): string[][] {
  const text = csvText.replace(/^\uFEFF/, '');
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let inQuotes = false;

  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (inQuotes) {
      if (ch === '"') {
        if (text[i + 1] === '"') {
          cell += '"';
          i++;
        } else {
          inQuotes = false;
        }
      } else {
        cell += ch;
      }
      continue;
    }

    if (ch === '"') {
      inQuotes = true;
    } else if (ch === ',') {
      row.push(cell);
      cell = '';
    } else if (ch === '\r') {
      if (text[i + 1] === '\n') i++;
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else if (ch === '\n') {
      row.push(cell);
      if (row.some((c) => c.trim().length > 0)) rows.push(row);
      row = [];
      cell = '';
    } else {
      cell += ch;
    }
  }

  row.push(cell);
  if (row.some((c) => c.trim().length > 0)) rows.push(row);
  return rows;
}

function normalizeCsvQuestionType(raw: string): ExamQuestionType {
  const clean = (raw || '').trim().toLowerCase().replace(/[\s-]+/g, '_');
  if (clean === 'mcq' || clean === 'multiple_choice' || clean === 'single') return 'mcq';
  if (clean === 'multi_select' || clean === 'multiselect' || clean === 'checkbox') return 'multi_select';
  if (clean === 'true_false' || clean === 'tf' || clean === 'boolean') return 'true_false';
  if (clean === 'fill_blank' || clean === 'fill_in_the_blank' || clean === 'cloze') return 'fill_blank';
  if (clean === 'matching' || clean === 'match') return 'matching';
  if (clean === 'sequence' || clean === 'ordering' || clean === 'order') return 'sequence';
  if (clean === 'numeric' || clean === 'number' || clean === 'formula') return 'numeric';
  if (clean === 'scratchpad' || clean === 'spen' || clean === 'work_shown') return 'scratchpad';
  return 'short_answer';
}

/**
 * Imports flat CSV exams with columns `Type,Question,Options,Answer,Explanation`
 * (using `|` to separate MCQ/Multi-Select/Matching/Sequence items so commas inside math/text never break CSV columns).
 */
export async function importExamFromCsvText(
  csvText: string,
  fileName = 'Imported Exam.csv'
): Promise<Exam> {
  const rows = parseCsvRows(csvText);
  if (rows.length === 0) {
    throw new Error('The CSV file is empty.');
  }

  // Skip header row if it looks like `Type,Question,Options,Answer,Explanation`
  let startIdx = 0;
  const firstRowJoined = rows[0].map((c) => c.trim().toLowerCase()).join(',');
  if (firstRowJoined.includes('type') && firstRowJoined.includes('question')) {
    startIdx = 1;
  }

  const questions: ExamQuestion[] = [];

  for (let i = startIdx; i < rows.length; i++) {
    const r = rows[i];
    const typeRaw = (r[0] || '').trim();
    const prompt = (r[1] || '').trim();
    const optionsRaw = (r[2] || '').trim();
    const answerRaw = (r[3] || '').trim();
    const explanation = (r[4] || '').trim();
    if (!prompt) continue;

    const qType = normalizeCsvQuestionType(typeRaw);

    if (qType === 'mcq' || qType === 'multi_select') {
      const optTexts = optionsRaw
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean);
      const options: ExamOption[] = optTexts.map((text) => ({ id: uid('opt'), text }));
      if (options.length === 0) {
        options.push({ id: uid('opt'), text: answerRaw || 'Option A' });
      }

      const resolveOptId = (token: string): string | undefined => {
        const t = token.trim();
        if (!t) return undefined;
        // Letter index A/B/C/D
        if (/^[A-Za-z]$/.test(t)) {
          const idx = t.toUpperCase().charCodeAt(0) - 65;
          if (idx >= 0 && idx < options.length) return options[idx].id;
        }
        // 1-based number
        if (/^\d+$/.test(t)) {
          const idx = parseInt(t, 10) - 1;
          if (idx >= 0 && idx < options.length) return options[idx].id;
        }
        const byText = options.find((o) => normalizeAnswerText(o.text) === normalizeAnswerText(t));
        return byText?.id;
      };

      if (qType === 'mcq') {
        const correctOptionId = resolveOptId(answerRaw) || options[0].id;
        questions.push({
          id: uid('q-csv'),
          type: 'mcq',
          prompt,
          options,
          correctOptionId,
          explanation,
          points: 1,
          tags: ['CSV Import'],
        });
      } else {
        const correctIds = answerRaw
          .split('|')
          .map(resolveOptId)
          .filter((x): x is string => Boolean(x));
        questions.push({
          id: uid('q-csv'),
          type: 'multi_select',
          prompt,
          options,
          correctOptionIds: correctIds.length > 0 ? correctIds : [options[0].id],
          multiSelectGrading: 'partial',
          explanation,
          points: 1,
          tags: ['CSV Import'],
        });
      }
      continue;
    }

    if (qType === 'true_false') {
      questions.push({
        id: uid('q-csv'),
        type: 'true_false',
        prompt,
        correctBoolean: /^(?:true|t|1|yes)$/i.test(answerRaw),
        explanation,
        points: 1,
        tags: ['CSV Import'],
      });
      continue;
    }

    if (qType === 'fill_blank') {
      const slotGroups = answerRaw
        ? answerRaw.split(';').map((group) =>
            group
              .split('|')
              .map((s) => s.trim())
              .filter(Boolean)
          )
        : [];
      questions.push({
        id: uid('q-csv'),
        type: 'fill_blank',
        prompt,
        blankAnswers: slotGroups.length > 0 ? slotGroups : undefined,
        explanation,
        points: 1,
        tags: ['CSV Import'],
      });
      continue;
    }

    if (qType === 'matching') {
      const pairs: MatchingPair[] = (optionsRaw || answerRaw)
        .split('|')
        .map((chunk) => {
          const [left, ...rest] = chunk.split(/=|->|→/);
          return {
            id: uid('pair'),
            left: (left || '').trim(),
            right: rest.join('=').trim(),
          };
        })
        .filter((p) => p.left && p.right);
      questions.push({
        id: uid('q-csv'),
        type: 'matching',
        prompt,
        matchingPairs: pairs,
        explanation,
        points: Math.max(1, pairs.length),
        tags: ['CSV Import'],
      });
      continue;
    }

    if (qType === 'sequence') {
      const items: SequenceItem[] = (optionsRaw || answerRaw)
        .split('|')
        .map((s) => s.trim())
        .filter(Boolean)
        .map((text) => ({ id: uid('seq'), text }));
      questions.push({
        id: uid('q-csv'),
        type: 'sequence',
        prompt,
        sequenceItems: items,
        explanation,
        points: 1,
        tags: ['CSV Import'],
      });
      continue;
    }

    if (qType === 'numeric') {
      questions.push({
        id: uid('q-csv'),
        type: 'numeric',
        prompt,
        numericAnswer: answerRaw,
        numericTolerance: 0.01,
        stripNumericUnits: true,
        explanation,
        points: 1,
        tags: ['CSV Import'],
      });
      continue;
    }

    questions.push({
      id: uid('q-csv'),
      type: qType === 'scratchpad' ? 'scratchpad' : 'short_answer',
      prompt,
      modelAnswer: answerRaw,
      explanation,
      points: 1,
      tags: ['CSV Import'],
    });
  }

  if (questions.length === 0) {
    throw new Error('No valid questions found in CSV. Use columns: Type,Question,Options,Answer,Explanation');
  }

  const now = Date.now();
  const title = fileName.replace(/\.csv$/i, '').trim() || 'Imported CSV Exam';
  const exam: Exam = {
    id: uid('exam'),
    title,
    description: `Imported from ${fileName} (${questions.length} questions).`,
    timeLimitMinutes: Math.max(5, Math.ceil(questions.length * 1.5)),
    defaultMode: 'practice',
    questions,
    sourceFileName: fileName,
    createdAt: now,
    updatedAt: now,
  };

  return saveExam(exam);
}

export async function downloadSampleExamCsv(): Promise<void> {
  const sampleCsv = [
    'Type,Question,Options,Answer,Explanation',
    'mcq,"Which organelle synthesizes ATP via oxidative phosphorylation?","Golgi apparatus|Mitochondria|Lysosome|Smooth ER","B","Mitochondria generate ATP along the inner membrane electron transport chain."',
    'multi_select,"Select all noble gases (Group 18):","Helium|Nitrogen|Neon|Argon","Helium|Neon|Argon","Helium, Neon, and Argon have full valence shells."',
    'true_false,"The derivative of $\\sin(x)$ is $-\\cos(x)$.","","False","The derivative of $\\sin(x)$ is $+\\cos(x)$."',
    'fill_blank,"In physics, Newton\'s second law states that force equals {{mass}} times {{acceleration|a}}.","", "mass;acceleration|a","$F = m \\cdot a$."',
    'matching,"Match each thermodynamic law with its core principle:","0th Law=Thermal equilibrium|1st Law=Conservation of energy|2nd Law=Entropy increases","","Standard laws of thermodynamics."',
    'sequence,"Order the phases of mitosis from first to last:","Prophase|Metaphase|Anaphase|Telophase","","Remember PMAT."',
    'numeric,"Evaluate $\\frac{3}{4} + 0.5$ (accepts decimals or fractions):","","1.25","$\\frac{3}{4} = 0.75$, and $0.75 + 0.5 = 1.25$."',
    'short_answer,"Briefly explain why ice floats on liquid water.","","Hydrogen bonds form an open crystalline lattice in ice, making solid water less dense than liquid water.","Density of ice is ~0.917 g/cm³ vs. 1.00 g/cm³ for liquid water."',
  ].join('\n');

  const blob = new Blob([sampleCsv], { type: 'text/csv;charset=utf-8' });
  await saveBlobToDevice(blob, 'studyfey_exam_template.csv');
}

/**
 * Converts every missed question from a submitted exam attempt into FSRS flashcards
 * (preserving prompt image, diagram image + pins, KaTeX, audio, and full explanation)
 * inside a new or existing StudyFey Flashcard Deck.
 */
export async function sendMissedQuestionsToFsrsDeck(
  exam: Exam,
  attempt: ExamAttempt,
  target: { mode: 'new'; newDeckTitle: string } | { mode: 'existing'; deckId: string }
): Promise<{ deckId: string; deckTitle: string; createdCount: number }> {
  const computed = gradeAttempt(exam, attempt);
  const missedItems: Array<{ question: ExamQuestion; contextPrefix?: string }> = [];

  for (const q of exam.questions) {
    const res = computed.gradeMap[q.id];
    if (!res) continue;

    if (q.type === 'passage' && q.subQuestions?.length) {
      for (const sq of q.subQuestions) {
        const subRes = res.subResults?.[sq.id];
        if (subRes && !subRes.isCorrect) {
          missedItems.push({
            question: sq,
            contextPrefix: q.passageTitle ? `**Passage: ${q.passageTitle}**\n\n` : undefined,
          });
        }
      }
    } else if (!res.isCorrect) {
      missedItems.push({ question: q });
    }
  }

  if (missedItems.length === 0) {
    throw new Error('No missed questions to export — you got 100%!');
  }

  const now = Date.now();
  let targetDeck: Deck;
  if (target.mode === 'existing') {
    const existing = await db.decks.get(target.deckId);
    if (!existing) throw new Error('Selected flashcard deck no longer exists.');
    targetDeck = existing;
  } else {
    targetDeck = {
      id: uid('deck-exam'),
      title: target.newDeckTitle.trim() || `${exam.title} — Missed Review`,
      description: `Missed questions exported from Exam "${exam.title}" for FSRS daily review.`,
      createdAt: now,
    };
    await db.decks.put(targetDeck);
  }

  const cardsToAdd: Flashcard[] = [];

  for (let i = 0; i < missedItems.length; i++) {
    const { question, contextPrefix } = missedItems[i];
    const imageId = question.diagramImageId || question.promptImageId;

    // Ensure flashcardMediaDb also has a copy of the image so FlashcardImageView renders immediately
    if (imageId) {
      try {
        const mediaRec = await getMediaBlob(imageId);
        if (mediaRec?.blob) {
          await saveFlashcardMediaBlob(
            mediaRec.blob,
            mediaRec.name || `${imageId}.png`,
            mediaRec.mimeType || 'image/png',
            imageId
          );
        }
      } catch {
        // non-fatal; FlashcardImageView also checks mediaStore
      }
    }

    let front = `${contextPrefix || ''}${question.prompt}`;
    if (question.type === 'mcq' || question.type === 'multi_select') {
      const optsList = (question.options || [])
        .map((o, idx) => `- **${String.fromCharCode(65 + idx)}.** ${o.text}`)
        .join('\n');
      if (optsList) front += `\n\n${optsList}`;
    } else if (question.type === 'diagram_label' && question.diagramPins?.length) {
      const pinList = question.diagramPins.map((p) => `#${p.number}`).join(', ');
      front += `\n\nIdentify labeled regions: ${pinList}`;
    }

    const answerSummary = getCanonicalAnswerSummary(question);
    const backParts = [`**Correct Answer:**\n${answerSummary}`];
    if (question.explanation?.trim()) {
      backParts.push(`---\n**Explanation:**\n${question.explanation.trim()}`);
    }

    cardsToAdd.push({
      id: uid(`card-missed-${i}`),
      deckId: targetDeck.id,
      front: front.trim(),
      back: backParts.join('\n\n'),
      ...(imageId ? { frontImageId: imageId } : {}),
      ...(question.modelImageId ? { backImageId: question.modelImageId } : {}),
      ...(question.audioMediaId ? { frontAudioId: question.audioMediaId } : {}),
      fsrs: createInitialFsrsState(now),
      interval: 0,
      repetition: 0,
      efactor: 2.5,
      dueDate: now,
    });
  }

  await db.cards.bulkAdd(cardsToAdd);

  return {
    deckId: targetDeck.id,
    deckTitle: targetDeck.title,
    createdCount: cardsToAdd.length,
  };
}
