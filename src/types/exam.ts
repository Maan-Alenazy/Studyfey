import type { SerializedMediaAssetRecord } from './index';

export type ExamQuestionType =
  | 'mcq'
  | 'multi_select'
  | 'true_false'
  | 'fill_blank'
  | 'matching'
  | 'sequence'
  | 'numeric'
  | 'diagram_label'
  | 'passage'
  | 'audio_listening'
  | 'short_answer'
  | 'scratchpad';

export interface ExamOption {
  id: string;
  text: string;
  imageMediaId?: string;
}

export interface MatchingPair {
  id: string;
  left: string;
  right: string;
}

export interface SequenceItem {
  id: string;
  text: string;
}

export interface DiagramPin {
  id: string;
  /** Pin display index (1, 2, 3...) */
  number: number;
  /** Normalized 0..100 horizontal percentage coordinate */
  xPercent: number;
  /** Normalized 0..100 vertical percentage coordinate */
  yPercent: number;
  /** Primary expected label */
  label: string;
  /** Optional pipe-separated or array synonyms */
  synonyms?: string[];
}

export interface ScratchpadPoint {
  x: number;
  y: number;
  p: number;
}

export interface ScratchpadStroke {
  id: string;
  color: string;
  size: number;
  tool: 'pen' | 'eraser';
  points: ScratchpadPoint[];
}

export interface ExamQuestion {
  id: string;
  type: ExamQuestionType;
  prompt: string;
  promptImageId?: string;
  explanation?: string;
  points: number;
  tags: string[];

  // MCQ & Multi-Select
  options?: ExamOption[];
  correctOptionId?: string;
  correctOptionIds?: string[];
  shuffleOptions?: boolean;
  multiSelectGrading?: 'exact' | 'partial';

  // True / False
  correctBoolean?: boolean;

  // Fill-in-the-Blank (`{{blank}}` or `{{answer1|synonym2}}` inside prompt)
  /** Optional explicit answers per blank slot when `{{blank}}` placeholder is used without inline answers */
  blankAnswers?: string[][];

  // Matching
  matchingPairs?: MatchingPair[];

  // Sequence / Ordering (stored in canonical correct order)
  sequenceItems?: SequenceItem[];

  // Numeric / Exact Formula
  numericAnswer?: string;
  numericTolerance?: number;
  numericUnit?: string;
  stripNumericUnits?: boolean;

  // Diagram / Graph Area Labeling
  diagramImageId?: string;
  diagramPins?: DiagramPin[];
  diagramInputMode?: 'typed' | 'dropdown';

  // Passage / Case-Study Block
  passageTitle?: string;
  passageContent?: string;
  passageImageId?: string;
  subQuestions?: ExamQuestion[];

  // Audio Listening
  audioMediaId?: string;
  maxAudioPlays?: number; // 0 or undefined = unlimited
  audioSubType?: 'mcq' | 'fill_blank' | 'short_answer';

  // Short Answer & S-Pen Scratchpad
  modelAnswer?: string;
  modelImageId?: string;
  /** Attach an optional S-Pen scratchpad to any question type (always shown for 'scratchpad') */
  enableScratchpad?: boolean;
}

export interface Exam {
  id: string;
  folderId?: string | null;
  title: string;
  description: string;
  subject?: string;
  timeLimitMinutes: number; // default e.g. 30
  defaultMode: 'practice' | 'timed';
  shuffleQuestions?: boolean;
  questions: ExamQuestion[];
  sourceDeckId?: string;
  sourceFileName?: string;
  createdAt: number;
  updatedAt: number;
}

export type SelfGradeStatus = 'ungraded' | 'full' | 'partial' | 'incorrect';

export interface QuestionAnswerValue {
  /** MCQ or Audio-MCQ */
  selectedOptionId?: string;
  /** Multi-Select */
  selectedOptionIds?: string[];
  /** True / False */
  booleanAnswer?: boolean;
  /** Fill-in-the-Blank slot index -> text */
  blankInputs?: Record<number, string>;
  /** Matching: leftPairId -> selected rightPairId */
  matchingMap?: Record<string, string>;
  /** Sequence: ordered array of item IDs */
  sequenceOrder?: string[];
  /** Numeric */
  numericInput?: string;
  /** Diagram Labeling: pinId -> typed or selected label */
  diagramInputs?: Record<string, string>;
  /** Short answer or audio short answer */
  textAnswer?: string;
  /** Passage sub-question answers keyed by subQuestion.id */
  subAnswers?: Record<string, QuestionAnswerValue>;
  /** S-Pen scratchpad vector strokes + saved PNG mediaId */
  scratchpadStrokes?: ScratchpadStroke[];
  scratchpadImageId?: string;
  /** Self-grading for Short Answer / S-Pen Scratchpad */
  selfGrade?: SelfGradeStatus;
}

export interface QuestionGradeResult {
  questionId: string;
  type: ExamQuestionType;
  earnedPoints: number;
  maxPoints: number;
  isCorrect: boolean;
  isPartial: boolean;
  needsSelfGrade?: boolean;
  feedback?: string;
  /** Detailed per-slot / per-pin / per-subquestion status */
  subResults?: Record<string, QuestionGradeResult>;
  detailFlags?: Record<string, boolean>;
}

export type ExamAttemptMode = 'practice' | 'timed';

export interface ExamAttempt {
  id: string;
  examId: string;
  examTitle: string;
  mode: ExamAttemptMode;
  status: 'in_progress' | 'submitted';
  seed: number;
  startedAt: number;
  updatedAt: number;
  submittedAt?: number;
  /** Seconds remaining for timed mode */
  remainingSeconds: number;
  /** Total active seconds elapsed */
  elapsedSeconds: number;
  currentQuestionIndex: number;
  answers: Record<string, QuestionAnswerValue>;
  flaggedIds: string[];
  /** Practice mode: question IDs already checked */
  checkedIds: string[];
  /** Audio play counts keyed by questionId (persisted so refresh cannot bypass max plays) */
  audioPlayCounts: Record<string, number>;
  /** Cached strokes snapshot by questionId for fast recovery */
  canvasStrokes: Record<string, ScratchpadStroke[]>;
  /** Final grade summary once submitted */
  earnedPoints?: number;
  maxPoints?: number;
  scorePercent?: number;
  gradeMap?: Record<string, QuestionGradeResult>;
}

export interface FeyQuizArchive {
  format: 'studyfey.feyquiz';
  version: 1;
  exportedAt: string;
  exam: Exam;
  mediaBlobs: SerializedMediaAssetRecord[];
}
