import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  BookOpen,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Flag,
  HelpCircle,
  Link2,
  PenTool,
  X,
  XCircle,
} from 'lucide-react';
import type {
  ExamQuestion,
  QuestionAnswerValue,
  QuestionGradeResult,
  ScratchpadStroke,
  SelfGradeStatus,
} from '../../types/exam';
import {
  getCanonicalAnswerSummary,
  gradeQuestion,
  parseFillBlankSegments,
  QUESTION_TYPE_LABELS,
  seededShuffle,
} from '../../utils/examGrading';
import { useMediaBlobUrl } from '../../db/examsStore';
import { RichContent } from '../RichContent';
import { DiagramLabeler } from './DiagramLabeler';
import { ExamAudioPlayer } from './ExamAudioPlayer';
import { ExamScratchpadCanvas } from './ExamScratchpadCanvas';

export interface ExamQuestionCardProps {
  question: ExamQuestion;
  questionNumber: number;
  answer: QuestionAnswerValue;
  seed: number;
  mode: 'practice' | 'timed' | 'review';
  /** In Practice mode, true after user clicked "Check Answer"; always true in Review mode; always false in Timed mode */
  showFeedback: boolean;
  isFlagged?: boolean;
  audioPlaysUsed?: number;
  /** Disable keyboard shortcuts for nested sub-questions or multi-card review lists */
  enableKeyboardShortcuts?: boolean;
  onChangeAnswer: (next: QuestionAnswerValue) => void;
  onToggleFlag?: () => void;
  onCheckPracticeAnswer?: () => void;
  onIncrementAudioPlay?: () => void;
  onSelfGradeChange?: (status: SelfGradeStatus) => void;
}

const MediaFigure: React.FC<{ mediaId?: string; alt?: string; maxHeightClass?: string }> = React.memo(
  ({ mediaId, alt = 'Question figure', maxHeightClass = 'max-h-72' }) => {
    const { url } = useMediaBlobUrl(mediaId);
    if (!url) return null;
    return (
      <div className="my-2 flex justify-center">
        <img
          src={url}
          alt={alt}
          loading="lazy"
          className={`max-w-full ${maxHeightClass} rounded-xl border border-oled-border object-contain bg-black/30`}
        />
      </div>
    );
  }
);
MediaFigure.displayName = 'MediaFigure';

export const ExamQuestionCard: React.FC<ExamQuestionCardProps> = ({
  question,
  questionNumber,
  answer,
  seed,
  mode,
  showFeedback,
  isFlagged = false,
  audioPlaysUsed = 0,
  enableKeyboardShortcuts = false,
  onChangeAnswer,
  onToggleFlag,
  onCheckPracticeAnswer,
  onIncrementAudioPlay,
  onSelfGradeChange,
}) => {
  const isLocked = mode === 'review';
  const [selectedLeftMatchId, setSelectedLeftMatchId] = useState<string | null>(null);
  const [isPassageDrawerOpen, setIsPassageDrawerOpen] = useState<boolean>(true);
  const [showOptionalPad, setShowOptionalPad] = useState<boolean>(
    Boolean(question.enableScratchpad || (answer.scratchpadStrokes && answer.scratchpadStrokes.length > 0))
  );

  // Deterministic option order for MCQ / Multi-Select / Audio-MCQ
  const displayOptions = useMemo(() => {
    const opts = question.options || [];
    if (!question.shuffleOptions) return opts;
    return seededShuffle(opts, `${seed}:${question.id}:opts`);
  }, [question.options, question.shuffleOptions, question.id, seed]);

  // Deterministic shuffled right-hand column for Matching
  const shuffledRightPairs = useMemo(() => {
    const pairs = question.matchingPairs || [];
    return seededShuffle(pairs, `${seed}:${question.id}:match`);
  }, [question.matchingPairs, question.id, seed]);

  // Deterministic initial shuffled order for Sequence / Ordering
  const sequenceIds = useMemo(() => {
    const canonical = question.sequenceItems || [];
    if (answer.sequenceOrder && answer.sequenceOrder.length === canonical.length) {
      return answer.sequenceOrder;
    }
    return seededShuffle(
      canonical.map((i) => i.id),
      `${seed}:${question.id}:seq`
    );
  }, [question.sequenceItems, question.id, answer.sequenceOrder, seed]);

  const gradeResult: QuestionGradeResult | null = useMemo(() => {
    if (!showFeedback) return null;
    return gradeQuestion(question, answer);
  }, [showFeedback, question, answer]);

  // Keyboard shortcuts (1-4 / A-D) for MCQ / Audio-MCQ when active
  useEffect(() => {
    if (!enableKeyboardShortcuts || isLocked) return;
    const isMcqLike =
      question.type === 'mcq' ||
      (question.type === 'audio_listening' && (question.audioSubType || 'mcq') === 'mcq');
    if (!isMcqLike || displayOptions.length === 0) return;

    const onKeyDown = (e: KeyboardEvent) => {
      const tag = (document.activeElement?.tagName || '').toLowerCase();
      if (tag === 'input' || tag === 'textarea' || tag === 'select' || e.ctrlKey || e.metaKey || e.altKey) {
        return;
      }
      const key = e.key.toLowerCase();
      let idx = -1;
      if (key >= '1' && key <= '9') {
        idx = parseInt(key, 10) - 1;
      } else if (key >= 'a' && key <= 'e') {
        idx = key.charCodeAt(0) - 97;
      }
      if (idx >= 0 && idx < displayOptions.length) {
        e.preventDefault();
        onChangeAnswer({ ...answer, selectedOptionId: displayOptions[idx].id });
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [enableKeyboardShortcuts, isLocked, question.type, question.audioSubType, displayOptions, answer, onChangeAnswer]);

  // Render MCQ body (shared by `mcq` and `audio_listening` in MCQ sub-mode)
  const renderMcqOptions = () => (
    <div className="space-y-2">
      {displayOptions.map((opt, idx) => {
        const letter = String.fromCharCode(65 + idx);
        const isSelected = answer.selectedOptionId === opt.id;
        const isCorrectOpt = question.correctOptionId === opt.id;

        let cardClass =
          'bg-oled-card border-oled-border hover:border-brand-500/50 text-zinc-100';
        if (showFeedback) {
          if (isCorrectOpt) {
            cardClass = 'bg-emerald-500/15 border-emerald-500 text-emerald-100';
          } else if (isSelected && !isCorrectOpt) {
            cardClass = 'bg-rose-500/15 border-rose-500 text-rose-100';
          } else {
            cardClass = 'bg-oled-card/50 border-oled-border/60 text-zinc-400';
          }
        } else if (isSelected) {
          cardClass = 'bg-brand-500/20 border-brand-400 text-white ring-1 ring-brand-400/40';
        }

        return (
          <button
            key={opt.id}
            type="button"
            disabled={isLocked}
            onClick={() => onChangeAnswer({ ...answer, selectedOptionId: opt.id })}
            data-testid={`mcq_option_${idx}`}
            className={`w-full text-left p-3 rounded-xl border transition flex items-start gap-3 min-h-[48px] ${cardClass}`}
          >
            <span
              className={`w-7 h-7 rounded-full border text-xs font-bold flex items-center justify-center shrink-0 mt-0.5 ${
                showFeedback && isCorrectOpt
                  ? 'bg-emerald-500 border-emerald-400 text-white'
                  : showFeedback && isSelected && !isCorrectOpt
                  ? 'bg-rose-500 border-rose-400 text-white'
                  : isSelected
                  ? 'bg-brand-500 border-brand-400 text-white'
                  : 'bg-oled-bg border-oled-border text-zinc-300'
              }`}
            >
              {letter}
            </span>
            <div className="flex-1 min-w-0 space-y-1.5">
              <RichContent content={opt.text} inline />
              {opt.imageMediaId && (
                <MediaFigure mediaId={opt.imageMediaId} alt={`Option ${letter}`} maxHeightClass="max-h-40" />
              )}
            </div>
            {showFeedback && isCorrectOpt && (
              <CheckCircle2 className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
            )}
            {showFeedback && isSelected && !isCorrectOpt && (
              <XCircle className="w-5 h-5 text-rose-400 shrink-0 mt-0.5" />
            )}
          </button>
        );
      })}
      {enableKeyboardShortcuts && !isLocked && (
        <p className="text-[11px] text-oled-muted">
          Tip: Press <kbd className="px-1 py-0.5 rounded bg-oled-card border border-oled-border font-mono">1–{displayOptions.length}</kbd> or <kbd className="px-1 py-0.5 rounded bg-oled-card border border-oled-border font-mono">A–{String.fromCharCode(64 + displayOptions.length)}</kbd> to select quickly.
        </p>
      )}
    </div>
  );

  // Render Fill-in-the-Blank body (shared by `fill_blank` and `audio_listening` fill_blank sub-mode)
  const renderFillBlank = () => {
    const { segments } = parseFillBlankSegments(question.prompt, question.blankAnswers);
    const inputs = answer.blankInputs || {};

    return (
      <div className="p-3.5 rounded-xl bg-oled-card/70 border border-oled-border leading-loose text-sm sm:text-[15px] text-zinc-100">
        {segments.map((seg, idx) => {
          if (seg.kind === 'text') {
            return <RichContent key={`seg-${idx}`} content={seg.text || ''} inline />;
          }
          const slotIdx = seg.slotIndex ?? 0;
          const val = inputs[slotIdx] ?? '';
          const slotOk = gradeResult?.detailFlags?.[String(slotIdx)];

          return (
            <span key={`slot-${slotIdx}`} className="inline-flex flex-col align-middle mx-1 my-1">
              <input
                type="text"
                disabled={isLocked}
                value={val}
                onChange={(e) =>
                  onChangeAnswer({
                    ...answer,
                    blankInputs: { ...inputs, [slotIdx]: e.target.value },
                  })
                }
                placeholder={`Blank ${slotIdx + 1}`}
                aria-label={`Fill in blank ${slotIdx + 1}`}
                className={`px-2.5 py-1 rounded-lg border text-xs sm:text-sm font-semibold min-w-[110px] max-w-[220px] focus:outline-none ${
                  showFeedback
                    ? slotOk
                      ? 'bg-emerald-500/15 border-emerald-500 text-emerald-200'
                      : 'bg-rose-500/15 border-rose-500 text-rose-200'
                    : 'bg-oled-bg border-brand-500/50 text-white focus:border-brand-400'
                }`}
              />
              {showFeedback && !slotOk && seg.acceptedAnswers && seg.acceptedAnswers.length > 0 && (
                <span className="text-[10px] text-emerald-300 font-semibold mt-0.5 leading-tight">
                  ✓ {seg.acceptedAnswers[0]}
                </span>
              )}
            </span>
          );
        })}
      </div>
    );
  };

  // Render Self-Grading Rubric Controls (for Short Answer & S-Pen Scratchpad in Review/Practice-checked mode)
  const renderSelfGradeControls = () => {
    const currentSg: SelfGradeStatus = answer.selfGrade || 'ungraded';
    const setSelfGrade = (sg: SelfGradeStatus) => {
      onChangeAnswer({ ...answer, selfGrade: sg });
      onSelfGradeChange?.(sg);
    };

    return (
      <div className="mt-3 p-3.5 rounded-xl border border-brand-500/30 bg-brand-500/10 space-y-2.5">
        <div>
          <p className="text-xs font-bold text-brand-200 mb-1">Model Answer / Marking Rubric</p>
          {question.modelAnswer ? (
            <RichContent content={question.modelAnswer} />
          ) : (
            <p className="text-xs text-oled-muted italic">No model answer provided.</p>
          )}
          {question.modelImageId && (
            <MediaFigure mediaId={question.modelImageId} alt="Model solution" />
          )}
        </div>

        <div className="pt-2 border-t border-brand-500/20 flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-semibold text-zinc-200">
            Self-Grade Your Response:
          </span>
          <div className="flex flex-wrap items-center gap-1.5">
            {(
              [
                { id: 'full', label: 'Full Credit (100%)', activeCls: 'bg-emerald-500 text-white border-emerald-400' },
                { id: 'partial', label: 'Partial Credit (50%)', activeCls: 'bg-amber-500 text-white border-amber-400' },
                { id: 'incorrect', label: 'Incorrect (0%)', activeCls: 'bg-rose-500 text-white border-rose-400' },
              ] as Array<{ id: SelfGradeStatus; label: string; activeCls: string }>
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setSelfGrade(btn.id)}
                data-testid={`self_grade_${btn.id}`}
                className={`px-3 py-1.5 rounded-xl text-xs font-bold border transition min-h-[36px] ${
                  currentSg === btn.id
                    ? btn.activeCls
                    : 'bg-oled-card border-oled-border text-zinc-300 hover:text-white'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  };

  // Render Passage / Case-Study Block (Responsive Split Screen / Collapsible Top Drawer)
  if (question.type === 'passage') {
    const subs = question.subQuestions || [];
    const subAnswers = answer.subAnswers || {};

    return (
      <div className="rounded-2xl border border-oled-border bg-oled-panel overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-oled-border bg-oled-card/70">
          <div className="flex items-center gap-2">
            <span className="px-2.5 py-0.5 rounded-lg bg-brand-500/20 border border-brand-500/40 text-brand-300 text-xs font-bold">
              Q{questionNumber}
            </span>
            <span className="text-xs font-semibold text-zinc-300">
              {QUESTION_TYPE_LABELS[question.type]} ({subs.length} sub-questions)
            </span>
          </div>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => setIsPassageDrawerOpen((v) => !v)}
              className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-oled-bg border border-oled-border text-xs font-semibold text-brand-300"
            >
              <BookOpen className="w-3.5 h-3.5" />
              <span>{isPassageDrawerOpen ? 'Hide Passage' : 'Show Passage'}</span>
              {isPassageDrawerOpen ? <ChevronUp className="w-3.5 h-3.5" /> : <ChevronDown className="w-3.5 h-3.5" />}
            </button>
            {onToggleFlag && mode !== 'review' && (
              <button
                type="button"
                onClick={onToggleFlag}
                className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition min-h-[34px] ${
                  isFlagged
                    ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                    : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
                }`}
              >
                <Flag className="w-3.5 h-3.5" />
                <span>{isFlagged ? 'Flagged' : 'Flag'}</span>
              </button>
            )}
          </div>
        </div>

        {/* Split layout on lg+, collapsible top drawer on portrait/narrow */}
        <div className="grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-oled-border">
          {/* Left: Pinned Passage / Data Table / Graph */}
          <div
            className={`p-4 bg-oled-bg/70 lg:max-h-[65dvh] lg:overflow-y-auto ${
              isPassageDrawerOpen ? 'block' : 'hidden lg:block'
            }`}
          >
            {question.passageTitle && (
              <h3 className="text-sm font-bold text-white mb-2 flex items-center gap-1.5">
                <BookOpen className="w-4 h-4 text-brand-400" />
                <span>{question.passageTitle}</span>
              </h3>
            )}
            {question.prompt && <RichContent content={question.prompt} className="mb-2" />}
            {question.passageContent && (
              <div className="p-3 rounded-xl bg-oled-card border border-oled-border">
                <RichContent content={question.passageContent} />
              </div>
            )}
            {question.passageImageId && (
              <MediaFigure mediaId={question.passageImageId} alt="Case study figure" />
            )}
          </div>

          {/* Right: Scrollable Linked Sub-Questions */}
          <div className="p-3 sm:p-4 space-y-4 lg:max-h-[65dvh] lg:overflow-y-auto">
            {subs.map((sq, sIdx) => (
              <ExamQuestionCard
                key={sq.id}
                question={sq}
                questionNumber={sIdx + 1}
                answer={subAnswers[sq.id] || {}}
                seed={seed}
                mode={mode}
                showFeedback={showFeedback}
                enableKeyboardShortcuts={false}
                onChangeAnswer={(nextSubAns) =>
                  onChangeAnswer({
                    ...answer,
                    subAnswers: { ...subAnswers, [sq.id]: nextSubAns },
                  })
                }
              />
            ))}
          </div>
        </div>

        {mode === 'practice' && !showFeedback && onCheckPracticeAnswer && (
          <div className="px-4 py-3 border-t border-oled-border bg-oled-card/50 flex justify-end">
            <button
              type="button"
              onClick={onCheckPracticeAnswer}
              data-testid="practice_check_answer_button"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold min-h-[40px]"
            >
              <CheckCircle2 className="w-4 h-4" />
              <span>Check All Passage Answers</span>
            </button>
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="rounded-2xl border border-oled-border bg-oled-panel p-4 sm:p-5 space-y-4">
      {/* Top Meta Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <span className="px-2.5 py-1 rounded-lg bg-brand-500/20 border border-brand-500/40 text-brand-300 text-xs font-extrabold">
            Q{questionNumber}
          </span>
          <span className="px-2 py-0.5 rounded-lg bg-oled-card border border-oled-border text-[11px] font-semibold text-zinc-300">
            {QUESTION_TYPE_LABELS[question.type]}
          </span>
          <span className="text-[11px] text-oled-muted font-medium">
            {question.points} {question.points === 1 ? 'pt' : 'pts'}
          </span>
          {question.tags?.slice(0, 3).map((tag) => (
            <span
              key={tag}
              className="px-2 py-0.5 rounded-full bg-zinc-800/80 text-[10px] text-zinc-400"
            >
              #{tag}
            </span>
          ))}
        </div>

        <div className="flex items-center gap-2">
          {showFeedback && gradeResult && (
            <span
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-full text-xs font-bold border ${
                gradeResult.isCorrect
                  ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                  : gradeResult.isPartial
                  ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                  : gradeResult.needsSelfGrade
                  ? 'bg-sky-500/15 border-sky-500/40 text-sky-300'
                  : 'bg-rose-500/15 border-rose-500/40 text-rose-300'
              }`}
            >
              {gradeResult.isCorrect ? (
                <CheckCircle2 className="w-3.5 h-3.5" />
              ) : gradeResult.needsSelfGrade ? (
                <HelpCircle className="w-3.5 h-3.5" />
              ) : (
                <XCircle className="w-3.5 h-3.5" />
              )}
              <span>
                {gradeResult.needsSelfGrade
                  ? 'Needs Self-Grade'
                  : `${gradeResult.earnedPoints} / ${gradeResult.maxPoints} pts`}
              </span>
            </span>
          )}

          {question.type !== 'scratchpad' && !isLocked && (
            <button
              type="button"
              onClick={() => setShowOptionalPad((v) => !v)}
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition min-h-[34px] ${
                showOptionalPad
                  ? 'bg-accent-500/20 border-accent-500/40 text-accent-300'
                  : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
              }`}
              title="Toggle S-Pen Scratchpad for rough work"
            >
              <PenTool className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">Scratchpad</span>
            </button>
          )}

          {onToggleFlag && mode !== 'review' && (
            <button
              type="button"
              onClick={onToggleFlag}
              data-testid="flag_question_button"
              className={`inline-flex items-center gap-1 px-2.5 py-1 rounded-lg text-xs font-semibold border transition min-h-[34px] ${
                isFlagged
                  ? 'bg-amber-500/20 border-amber-500/50 text-amber-300'
                  : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
              }`}
            >
              <Flag className="w-3.5 h-3.5" />
              <span>{isFlagged ? 'Flagged' : 'Flag'}</span>
            </button>
          )}
        </div>
      </div>

      {/* Question Prompt (Fill-in-the-blank renders its prompt inline with blanks below) */}
      {question.type !== 'fill_blank' &&
        !(question.type === 'audio_listening' && question.audioSubType === 'fill_blank') && (
          <div className="space-y-2">
            <RichContent content={question.prompt} />
            {question.promptImageId && (
              <MediaFigure mediaId={question.promptImageId} alt="Question diagram" />
            )}
          </div>
        )}

      {/* TYPE 1: MCQ */}
      {question.type === 'mcq' && renderMcqOptions()}

      {/* TYPE 2: Multi-Select */}
      {question.type === 'multi_select' && (
        <div className="space-y-2">
          <p className="text-[11px] text-oled-muted">
            Select all that apply ({question.multiSelectGrading === 'partial' ? 'Partial credit enabled, floor 0' : 'Exact match required'}).
          </p>
          {displayOptions.map((opt, idx) => {
            const selectedIds = answer.selectedOptionIds || [];
            const isSelected = selectedIds.includes(opt.id);
            const isCorrectOpt = (question.correctOptionIds || []).includes(opt.id);

            let cls = 'bg-oled-card border-oled-border hover:border-brand-500/50 text-zinc-100';
            if (showFeedback) {
              if (isCorrectOpt && isSelected) {
                cls = 'bg-emerald-500/15 border-emerald-500 text-emerald-100';
              } else if (isCorrectOpt && !isSelected) {
                cls = 'bg-amber-500/10 border-amber-500/60 text-amber-100';
              } else if (!isCorrectOpt && isSelected) {
                cls = 'bg-rose-500/15 border-rose-500 text-rose-100';
              } else {
                cls = 'bg-oled-card/50 border-oled-border/60 text-zinc-400';
              }
            } else if (isSelected) {
              cls = 'bg-brand-500/20 border-brand-400 text-white';
            }

            const toggle = () => {
              const next = isSelected
                ? selectedIds.filter((id) => id !== opt.id)
                : [...selectedIds, opt.id];
              onChangeAnswer({ ...answer, selectedOptionIds: next });
            };

            return (
              <button
                key={opt.id}
                type="button"
                disabled={isLocked}
                onClick={toggle}
                className={`w-full text-left p-3 rounded-xl border transition flex items-start gap-3 min-h-[48px] ${cls}`}
              >
                <span
                  className={`w-5 h-5 rounded-md border flex items-center justify-center shrink-0 mt-0.5 ${
                    isSelected
                      ? 'bg-brand-500 border-brand-400 text-white'
                      : 'bg-oled-bg border-oled-border'
                  }`}
                >
                  {isSelected && <Check className="w-3.5 h-3.5" />}
                </span>
                <div className="flex-1 min-w-0">
                  <RichContent content={opt.text} inline />
                  {opt.imageMediaId && (
                    <MediaFigure mediaId={opt.imageMediaId} alt={`Option ${idx + 1}`} maxHeightClass="max-h-36" />
                  )}
                </div>
                {showFeedback && isCorrectOpt && (
                  <span className="text-[11px] font-bold text-emerald-300 shrink-0">
                    {isSelected ? 'Correct ✓' : 'Missed'}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {/* TYPE 3: True / False */}
      {question.type === 'true_false' && (
        <div className="grid grid-cols-2 gap-3">
          {[true, false].map((val) => {
            const isSelected = answer.booleanAnswer === val;
            const isCorrectOpt = question.correctBoolean === val;
            let cls = 'bg-oled-card border-oled-border hover:border-brand-500/50 text-zinc-100';
            if (showFeedback) {
              if (isCorrectOpt) cls = 'bg-emerald-500/15 border-emerald-500 text-emerald-200';
              else if (isSelected) cls = 'bg-rose-500/15 border-rose-500 text-rose-200';
              else cls = 'bg-oled-card/40 border-oled-border/60 text-zinc-500';
            } else if (isSelected) {
              cls = 'bg-brand-500/20 border-brand-400 text-white ring-1 ring-brand-400/40';
            }

            return (
              <button
                key={String(val)}
                type="button"
                disabled={isLocked}
                onClick={() => onChangeAnswer({ ...answer, booleanAnswer: val })}
                data-testid={`tf_${val ? 'true' : 'false'}_button`}
                className={`py-4 px-4 rounded-xl border text-sm sm:text-base font-bold transition min-h-[54px] flex items-center justify-center gap-2 ${cls}`}
              >
                <span>{val ? 'True' : 'False'}</span>
                {showFeedback && isCorrectOpt && <CheckCircle2 className="w-4 h-4 text-emerald-400" />}
                {showFeedback && isSelected && !isCorrectOpt && <XCircle className="w-4 h-4 text-rose-400" />}
              </button>
            );
          })}
        </div>
      )}

      {/* TYPE 4: Fill-in-the-Blank */}
      {question.type === 'fill_blank' && (
        <div className="space-y-2">
          {question.promptImageId && <MediaFigure mediaId={question.promptImageId} />}
          {renderFillBlank()}
        </div>
      )}

      {/* TYPE 5: Matching (Touch & S-Pen Friendly Tap-to-Pair) */}
      {question.type === 'matching' && (() => {
        const pairs = question.matchingPairs || [];
        const map = answer.matchingMap || {};

        const handleSelectRight = (rightPairId: string) => {
          if (isLocked || !selectedLeftMatchId) return;
          onChangeAnswer({
            ...answer,
            matchingMap: { ...map, [selectedLeftMatchId]: rightPairId },
          });
          setSelectedLeftMatchId(null);
        };

        return (
          <div className="space-y-2.5">
            {!isLocked && (
              <p className="text-[11px] text-brand-300 flex items-center gap-1">
                <Link2 className="w-3.5 h-3.5" />
                <span>
                  Tap a prompt on the left, then tap its matching definition on the right (100% touch &amp; S-Pen friendly).
                </span>
              </p>
            )}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {/* Left Column */}
              <div className="space-y-2">
                {pairs.map((pair, idx) => {
                  const chosenRightId = map[pair.id];
                  const chosenRight = pairs.find((p) => p.id === chosenRightId);
                  const isActive = selectedLeftMatchId === pair.id;
                  const ok = gradeResult?.detailFlags?.[pair.id];

                  let cls = 'bg-oled-card border-oled-border text-zinc-100';
                  if (showFeedback) {
                    cls = ok
                      ? 'bg-emerald-500/15 border-emerald-500 text-emerald-100'
                      : 'bg-rose-500/15 border-rose-500 text-rose-100';
                  } else if (isActive) {
                    cls = 'bg-brand-500/20 border-brand-400 text-white ring-2 ring-brand-400/40';
                  } else if (chosenRight) {
                    cls = 'bg-accent-500/10 border-accent-500/40 text-white';
                  }

                  return (
                    <div
                      key={pair.id}
                      onClick={() => !isLocked && setSelectedLeftMatchId(pair.id)}
                      className={`p-3 rounded-xl border transition cursor-pointer space-y-1.5 ${cls}`}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <span className="text-xs font-bold text-brand-300 shrink-0">
                          {idx + 1}.
                        </span>
                        <div className="flex-1 text-xs sm:text-sm font-medium">
                          <RichContent content={pair.left} inline />
                        </div>
                        {chosenRight && !isLocked && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              const next = { ...map };
                              delete next[pair.id];
                              onChangeAnswer({ ...answer, matchingMap: next });
                            }}
                            className="p-1 text-oled-muted hover:text-rose-400"
                            aria-label="Clear match"
                          >
                            <X className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                      {chosenRight && (
                        <div className="text-[11px] px-2 py-1 rounded-lg bg-black/30 text-accent-200 border border-white/10">
                          Matched: <RichContent content={chosenRight.right} inline />
                        </div>
                      )}
                      {showFeedback && !ok && (
                        <div className="text-[11px] text-emerald-300 font-semibold">
                          Correct: <RichContent content={pair.right} inline />
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>

              {/* Right Column (Shuffled) */}
              <div className="space-y-2">
                {shuffledRightPairs.map((rightPair, rIdx) => {
                  const pairedLeftIdx = pairs.findIndex((p) => map[p.id] === rightPair.id);
                  return (
                    <button
                      key={`right-${rightPair.id}`}
                      type="button"
                      disabled={isLocked}
                      onClick={() => handleSelectRight(rightPair.id)}
                      className={`w-full text-left p-3 rounded-xl border transition min-h-[48px] flex items-start gap-2.5 ${
                        selectedLeftMatchId
                          ? 'bg-oled-card border-brand-500/60 hover:bg-brand-500/20 text-white'
                          : pairedLeftIdx >= 0
                          ? 'bg-oled-card/80 border-accent-500/40 text-zinc-200'
                          : 'bg-oled-card border-oled-border text-zinc-200'
                      }`}
                    >
                      <span className="w-6 h-6 rounded-lg bg-oled-bg border border-oled-border text-[11px] font-bold text-zinc-300 flex items-center justify-center shrink-0">
                        {String.fromCharCode(65 + rIdx)}
                      </span>
                      <div className="flex-1 text-xs sm:text-sm">
                        <RichContent content={rightPair.right} inline />
                      </div>
                      {pairedLeftIdx >= 0 && (
                        <span className="px-2 py-0.5 rounded-full bg-accent-500/20 border border-accent-500/40 text-[10px] font-bold text-accent-200 shrink-0">
                          #{pairedLeftIdx + 1}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>
        );
      })()}

      {/* TYPE 6: Sequence / Ordering */}
      {question.type === 'sequence' && (() => {
        const itemsById = new Map((question.sequenceItems || []).map((i) => [i.id, i]));
        const moveItem = (fromIdx: number, toIdx: number) => {
          if (isLocked || toIdx < 0 || toIdx >= sequenceIds.length) return;
          const next = [...sequenceIds];
          const [moved] = next.splice(fromIdx, 1);
          next.splice(toIdx, 0, moved);
          onChangeAnswer({ ...answer, sequenceOrder: next });
        };

        return (
          <div className="space-y-2">
            <p className="text-[11px] text-oled-muted">
              Arrange the steps in the correct chronological or logical order (1 = first).
            </p>
            {sequenceIds.map((itemId, idx) => {
              const item = itemsById.get(itemId);
              if (!item) return null;
              const canonicalPos = (question.sequenceItems || []).findIndex((x) => x.id === itemId);
              const isCorrectPos = showFeedback && canonicalPos === idx;

              return (
                <div
                  key={itemId}
                  className={`flex items-center gap-2.5 p-3 rounded-xl border ${
                    showFeedback
                      ? isCorrectPos
                        ? 'bg-emerald-500/15 border-emerald-500 text-emerald-100'
                        : 'bg-rose-500/15 border-rose-500 text-rose-100'
                      : 'bg-oled-card border-oled-border text-zinc-100'
                  }`}
                >
                  <span className="w-7 h-7 rounded-lg bg-brand-500/20 border border-brand-500/40 text-brand-300 text-xs font-extrabold flex items-center justify-center shrink-0">
                    {idx + 1}
                  </span>
                  <div className="flex-1 min-w-0 text-xs sm:text-sm">
                    <RichContent content={item.text} inline />
                    {showFeedback && !isCorrectPos && (
                      <p className="text-[11px] text-emerald-300 font-semibold mt-0.5">
                        Correct position: #{canonicalPos + 1}
                      </p>
                    )}
                  </div>
                  {!isLocked && (
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        disabled={idx === 0}
                        onClick={() => moveItem(idx, idx - 1)}
                        aria-label={`Move step ${idx + 1} up`}
                        className="p-2 rounded-lg bg-oled-bg border border-oled-border text-zinc-200 hover:text-white disabled:opacity-30 min-w-[36px] min-h-[36px] flex items-center justify-center"
                      >
                        <ArrowUp className="w-4 h-4" />
                      </button>
                      <button
                        type="button"
                        disabled={idx === sequenceIds.length - 1}
                        onClick={() => moveItem(idx, idx + 1)}
                        aria-label={`Move step ${idx + 1} down`}
                        className="p-2 rounded-lg bg-oled-bg border border-oled-border text-zinc-200 hover:text-white disabled:opacity-30 min-w-[36px] min-h-[36px] flex items-center justify-center"
                      >
                        <ArrowDown className="w-4 h-4" />
                      </button>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        );
      })()}

      {/* TYPE 7: Numeric / Exact Formula */}
      {question.type === 'numeric' && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 max-w-md">
            <input
              type="text"
              inputMode="decimal"
              disabled={isLocked}
              value={answer.numericInput ?? ''}
              onChange={(e) => onChangeAnswer({ ...answer, numericInput: e.target.value })}
              placeholder="e.g. 9.81, 3/4, or 6.02e23"
              data-testid="numeric_answer_input"
              className={`flex-1 px-3.5 py-2.5 rounded-xl border text-sm font-mono focus:outline-none min-h-[44px] ${
                showFeedback
                  ? gradeResult?.isCorrect
                    ? 'bg-emerald-500/15 border-emerald-500 text-emerald-200'
                    : 'bg-rose-500/15 border-rose-500 text-rose-200'
                  : 'bg-oled-card border-oled-border text-white focus:border-brand-400'
              }`}
            />
            {question.numericUnit && (
              <span className="px-3 py-2.5 rounded-xl bg-oled-card border border-oled-border text-xs font-semibold text-zinc-300">
                {question.numericUnit}
              </span>
            )}
          </div>
          <p className="text-[11px] text-oled-muted">
            Accepts decimals, fractions (e.g. <code>3/4</code>), scientific notation (e.g. <code>6.02e23</code>), tolerance ±{question.numericTolerance ?? 0.01}.
          </p>
          {showFeedback && !gradeResult?.isCorrect && (
            <p className="text-xs text-emerald-300 font-semibold">
              Expected Answer: {getCanonicalAnswerSummary(question)}
            </p>
          )}
        </div>
      )}

      {/* TYPE 8: Diagram / Graph Area Labeling */}
      {question.type === 'diagram_label' && (
        <DiagramLabeler
          imageMediaId={question.diagramImageId}
          pins={question.diagramPins || []}
          mode={showFeedback ? 'review' : 'take'}
          inputMode={question.diagramInputMode || 'typed'}
          seedKey={`${seed}:${question.id}:diagram`}
          answers={answer.diagramInputs || {}}
          gradeFlags={showFeedback ? gradeResult?.detailFlags : undefined}
          onChangeAnswers={(nextMap) => onChangeAnswer({ ...answer, diagramInputs: nextMap })}
        />
      )}

      {/* TYPE 10: Audio Listening */}
      {question.type === 'audio_listening' && (
        <div className="space-y-3">
          <ExamAudioPlayer
            mediaId={question.audioMediaId}
            maxPlays={question.maxAudioPlays}
            playsUsed={audioPlaysUsed}
            isReviewMode={mode === 'review' || showFeedback}
            onIncrementPlayCount={onIncrementAudioPlay}
          />
          {(question.audioSubType || 'mcq') === 'mcq' && renderMcqOptions()}
          {question.audioSubType === 'fill_blank' && renderFillBlank()}
          {question.audioSubType === 'short_answer' && (
            <>
              <textarea
                rows={4}
                disabled={isLocked}
                value={answer.textAnswer ?? ''}
                onChange={(e) => onChangeAnswer({ ...answer, textAnswer: e.target.value })}
                placeholder="Type your response based on the audio clip..."
                className="w-full p-3 rounded-xl bg-oled-card border border-oled-border text-sm text-white focus:outline-none focus:border-brand-500"
              />
              {showFeedback && renderSelfGradeControls()}
            </>
          )}
        </div>
      )}

      {/* TYPE 11: Short Answer */}
      {question.type === 'short_answer' && (
        <div className="space-y-2">
          <textarea
            rows={4}
            disabled={isLocked}
            value={answer.textAnswer ?? ''}
            onChange={(e) => onChangeAnswer({ ...answer, textAnswer: e.target.value })}
            placeholder="Write your complete answer here..."
            data-testid="short_answer_textarea"
            className="w-full p-3 rounded-xl bg-oled-card border border-oled-border text-sm text-white focus:outline-none focus:border-brand-500"
          />
          {showFeedback && renderSelfGradeControls()}
        </div>
      )}

      {/* TYPE 12: S-Pen Scratchpad / Work-Shown (or Optional Attached Scratchpad on any question) */}
      {(question.type === 'scratchpad' || showOptionalPad) && (
        <div className="space-y-2">
          <p className="text-xs font-semibold text-accent-300 flex items-center gap-1.5">
            <PenTool className="w-3.5 h-3.5" />
            <span>
              {question.type === 'scratchpad'
                ? 'S-Pen Derivation / Work-Shown Pad'
                : 'Scratchpad (Rough Work — Saved Automatically)'}
            </span>
          </p>
          <ExamScratchpadCanvas
            strokes={answer.scratchpadStrokes || []}
            readOnly={isLocked}
            height={question.type === 'scratchpad' ? 280 : 210}
            onChange={(nextStrokes: ScratchpadStroke[], snapshotMediaId?: string) => {
              onChangeAnswer({
                ...answer,
                scratchpadStrokes: nextStrokes,
                ...(snapshotMediaId ? { scratchpadImageId: snapshotMediaId } : {}),
              });
            }}
          />
          {question.type === 'scratchpad' && (
            <input
              type="text"
              disabled={isLocked}
              value={answer.textAnswer ?? ''}
              onChange={(e) => onChangeAnswer({ ...answer, textAnswer: e.target.value })}
              placeholder="Optional final boxed answer (text / LaTeX)..."
              className="w-full px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs text-white focus:outline-none focus:border-brand-500"
            />
          )}
          {question.type === 'scratchpad' && showFeedback && renderSelfGradeControls()}
        </div>
      )}

      {/* Practice Mode Instant Check Answer CTA */}
      {mode === 'practice' && !showFeedback && onCheckPracticeAnswer && (
        <div className="pt-2 flex justify-end">
          <button
            type="button"
            onClick={onCheckPracticeAnswer}
            data-testid="practice_check_answer_button"
            className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold shadow min-h-[40px]"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>Check Answer</span>
          </button>
        </div>
      )}

      {/* Step-by-Step Explanation (Shown ONLY when showFeedback is true — hidden in Timed mode!) */}
      {showFeedback && question.explanation && (
        <div className="p-3.5 rounded-xl bg-oled-bg border border-oled-border space-y-1">
          <p className="text-[11px] font-bold uppercase tracking-wider text-brand-400">
            Explanation
          </p>
          <RichContent content={question.explanation} />
        </div>
      )}
    </div>
  );
};
