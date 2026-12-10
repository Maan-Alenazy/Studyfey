import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Grid,
  Send,
  X,
} from 'lucide-react';
import type {
  Exam,
  ExamAttempt,
  QuestionAnswerValue,
  SelfGradeStatus,
} from '../../types/exam';
import { saveAttempt } from '../../db/examsStore';
import { gradeAttempt, gradeQuestion, isQuestionAnswered } from '../../utils/examGrading';
import { OrientationToggleButton } from '../OrientationToggleButton';
import { ExamQuestionCard } from './ExamQuestionCard';

export interface ExamRunnerViewProps {
  exam: Exam;
  initialAttempt: ExamAttempt;
  onExit: () => void;
  onSubmitted: (submittedAttempt: ExamAttempt) => void;
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(totalSeconds));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  if (hrs > 0) {
    return `${hrs}:${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
  }
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

export const ExamRunnerView: React.FC<ExamRunnerViewProps> = ({
  exam,
  initialAttempt,
  onExit,
  onSubmitted,
}) => {
  const [attempt, setAttempt] = useState<ExamAttempt>(initialAttempt);
  const [isGridOpenMobile, setIsGridOpenMobile] = useState<boolean>(false);
  const [showSubmitConfirm, setShowSubmitConfirm] = useState<boolean>(false);

  const attemptRef = useRef<ExamAttempt>(attempt);
  attemptRef.current = attempt;
  const submittedLockRef = useRef<boolean>(initialAttempt.status === 'submitted');

  const totalQuestions = exam.questions.length;
  const currentIndex = Math.max(0, Math.min(attempt.currentQuestionIndex, totalQuestions - 1));
  const currentQuestion = exam.questions[currentIndex];

  const persistAttempt = useCallback((next: ExamAttempt) => {
    attemptRef.current = next;
    void saveAttempt(next);
  }, []);

  const updateAttemptState = useCallback(
    (updater: (prev: ExamAttempt) => ExamAttempt) => {
      setAttempt((prev) => {
        const next = updater(prev);
        persistAttempt(next);
        return next;
      });
    },
    [persistAttempt]
  );

  // Finalize & grade exam cleanly with a strict race-condition lock (auto-submit at 00:00 or manual submit)
  const finalizeSubmission = useCallback(
    async (forcedByTimer = false) => {
      if (submittedLockRef.current) return;
      submittedLockRef.current = true;

      const current = attemptRef.current;
      const computed = gradeAttempt(exam, current);
      const finalized: ExamAttempt = {
        ...current,
        status: 'submitted',
        remainingSeconds: forcedByTimer ? 0 : current.remainingSeconds,
        submittedAt: Date.now(),
        updatedAt: Date.now(),
        earnedPoints: computed.earnedPoints,
        maxPoints: computed.maxPoints,
        scorePercent: computed.scorePercent,
        gradeMap: computed.gradeMap,
      };
      attemptRef.current = finalized;
      setAttempt(finalized);
      await saveAttempt(finalized);
      onSubmitted(finalized);
    },
    [exam, onSubmitted]
  );

  // Countdown (Timed) + Elapsed Timer (Practice & Timed) with periodic IndexedDB flush
  useEffect(() => {
    if (attempt.status === 'submitted') return;

    let ticks = 0;
    const interval = window.setInterval(() => {
      if (submittedLockRef.current) return;
      ticks++;

      setAttempt((prev) => {
        if (prev.status === 'submitted') return prev;
        const nextElapsed = (prev.elapsedSeconds || 0) + 1;
        const nextRemaining =
          prev.mode === 'timed' ? Math.max(0, prev.remainingSeconds - 1) : prev.remainingSeconds;
        const updated: ExamAttempt = {
          ...prev,
          elapsedSeconds: nextElapsed,
          remainingSeconds: nextRemaining,
        };
        attemptRef.current = updated;

        if (ticks % 5 === 0) {
          void saveAttempt(updated);
        }

        if (prev.mode === 'timed' && nextRemaining <= 0) {
          window.setTimeout(() => {
            void finalizeSubmission(true);
          }, 0);
        }
        return updated;
      });
    }, 1000);

    // Flush progress immediately if user switches tabs, rotates, or backgrounds Android app
    const flushNow = () => {
      if (!submittedLockRef.current) {
        void saveAttempt(attemptRef.current);
      }
    };
    document.addEventListener('visibilitychange', flushNow);
    window.addEventListener('pagehide', flushNow);

    return () => {
      window.clearInterval(interval);
      document.removeEventListener('visibilitychange', flushNow);
      window.removeEventListener('pagehide', flushNow);
      flushNow();
    };
  }, [attempt.status, finalizeSubmission]);

  const answeredCount = useMemo(() => {
    return exam.questions.filter((q) => isQuestionAnswered(q, attempt.answers[q.id])).length;
  }, [exam.questions, attempt.answers]);

  const flaggedSet = useMemo(() => new Set(attempt.flaggedIds), [attempt.flaggedIds]);
  const checkedSet = useMemo(() => new Set(attempt.checkedIds), [attempt.checkedIds]);

  const handleChangeAnswer = useCallback(
    (qId: string, nextVal: QuestionAnswerValue) => {
      updateAttemptState((prev) => ({
        ...prev,
        answers: { ...prev.answers, [qId]: nextVal },
        canvasStrokes: nextVal.scratchpadStrokes
          ? { ...prev.canvasStrokes, [qId]: nextVal.scratchpadStrokes }
          : prev.canvasStrokes,
      }));
    },
    [updateAttemptState]
  );

  const handleToggleFlag = useCallback(
    (qId: string) => {
      updateAttemptState((prev) => {
        const exists = prev.flaggedIds.includes(qId);
        return {
          ...prev,
          flaggedIds: exists
            ? prev.flaggedIds.filter((id) => id !== qId)
            : [...prev.flaggedIds, qId],
        };
      });
    },
    [updateAttemptState]
  );

  const handleCheckPractice = useCallback(
    (qId: string) => {
      updateAttemptState((prev) => ({
        ...prev,
        checkedIds: prev.checkedIds.includes(qId)
          ? prev.checkedIds
          : [...prev.checkedIds, qId],
      }));
    },
    [updateAttemptState]
  );

  const handleIncrementAudioPlay = useCallback(
    (qId: string) => {
      updateAttemptState((prev) => ({
        ...prev,
        audioPlayCounts: {
          ...prev.audioPlayCounts,
          [qId]: (prev.audioPlayCounts[qId] || 0) + 1,
        },
      }));
    },
    [updateAttemptState]
  );

  const handleGoToQuestion = (idx: number) => {
    const clamped = Math.max(0, Math.min(totalQuestions - 1, idx));
    updateAttemptState((prev) => ({ ...prev, currentQuestionIndex: clamped }));
    setIsGridOpenMobile(false);
  };

  if (!currentQuestion) {
    return (
      <div className="h-full flex flex-col items-center justify-center p-6 text-center space-y-3">
        <p className="text-sm font-semibold text-white">This exam has no questions yet.</p>
        <button
          type="button"
          onClick={onExit}
          className="px-4 py-2 rounded-xl bg-brand-500 text-white text-xs font-bold"
        >
          Back to Exams
        </button>
      </div>
    );
  }

  const isLowTime = attempt.mode === 'timed' && attempt.remainingSeconds <= 120;
  const showFeedbackForCurrent =
    attempt.mode === 'practice' && checkedSet.has(currentQuestion.id);

  const renderNavigatorGrid = () => (
    <div className="space-y-3">
      <div className="flex items-center justify-between text-xs">
        <span className="font-bold text-white">Question Navigator</span>
        <span className="text-oled-muted">
          {answeredCount}/{totalQuestions} answered
        </span>
      </div>
      <div className="grid grid-cols-5 gap-1.5">
        {exam.questions.map((q, idx) => {
          const isCurrent = idx === currentIndex;
          const answered = isQuestionAnswered(q, attempt.answers[q.id]);
          const flagged = flaggedSet.has(q.id);
          const practiceChecked = attempt.mode === 'practice' && checkedSet.has(q.id);
          const practiceGrade = practiceChecked ? gradeQuestion(q, attempt.answers[q.id]) : null;

          let cls = 'bg-oled-card border-oled-border text-zinc-300';
          if (practiceGrade) {
            cls = practiceGrade.isCorrect
              ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-200'
              : 'bg-rose-500/20 border-rose-500/60 text-rose-200';
          } else if (answered) {
            cls = 'bg-brand-500/20 border-brand-500/60 text-brand-200';
          }

          return (
            <button
              key={q.id}
              type="button"
              onClick={() => handleGoToQuestion(idx)}
              className={`relative h-10 rounded-xl border text-xs font-bold transition flex items-center justify-center ${cls} ${
                isCurrent ? 'ring-2 ring-white scale-[1.03]' : ''
              }`}
            >
              {idx + 1}
              {flagged && (
                <span
                  className="absolute -top-1 -right-1 w-3 h-3 rounded-full bg-amber-400 border border-oled-bg"
                  title="Flagged for review"
                />
              )}
            </button>
          );
        })}
      </div>

      {/* Legend */}
      <div className="flex flex-wrap gap-2 pt-2 border-t border-oled-border text-[10px] text-oled-muted">
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded bg-brand-500/40 border border-brand-500" />
          Answered
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded bg-oled-card border border-oled-border" />
          Unanswered
        </span>
        <span className="inline-flex items-center gap-1">
          <span className="w-2.5 h-2.5 rounded-full bg-amber-400" />
          Flagged ({attempt.flaggedIds.length})
        </span>
      </div>
    </div>
  );

  return (
    <div className="h-full flex flex-col bg-oled-bg overflow-hidden">
      {/* Top Runner Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-3 sm:px-4 py-2.5 border-b border-oled-border bg-oled-panel shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-card border border-oled-border text-xs text-zinc-200 hover:text-white min-h-[36px]"
            title="Save progress & exit to Exams list"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Save &amp; Exit</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-xs sm:text-sm font-bold text-white truncate">{exam.title}</h2>
            <p className="text-[11px] text-oled-muted">
              {attempt.mode === 'timed' ? 'Timed Exam Mode' : 'Practice Mode (Instant Feedback)'} · Question {currentIndex + 1} of {totalQuestions}
            </p>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2">
          {/* Timer Badge */}
          <div
            data-testid="exam_timer_badge"
            className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl border text-xs font-mono font-bold min-h-[36px] ${
              isLowTime
                ? 'bg-rose-500/20 border-rose-500 text-rose-300 animate-pulse'
                : 'bg-oled-card border-oled-border text-zinc-100'
            }`}
          >
            <Clock className="w-3.5 h-3.5 text-brand-400" />
            <span>
              {attempt.mode === 'timed'
                ? formatClock(attempt.remainingSeconds)
                : formatClock(attempt.elapsedSeconds)}
            </span>
          </div>

          <OrientationToggleButton compact />

          {/* Mobile Navigator Drawer Trigger */}
          <button
            type="button"
            onClick={() => setIsGridOpenMobile(true)}
            className="lg:hidden inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-card border border-oled-border text-xs font-semibold text-zinc-200 min-h-[36px]"
            aria-label="Open Question Navigator"
          >
            <Grid className="w-3.5 h-3.5 text-brand-400" />
            <span>
              {answeredCount}/{totalQuestions}
            </span>
          </button>

          <button
            type="button"
            onClick={() => setShowSubmitConfirm(true)}
            data-testid="submit_exam_button"
            className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold shadow min-h-[36px]"
          >
            <Send className="w-3.5 h-3.5" />
            <span>Submit</span>
          </button>
        </div>
      </div>

      {/* Main Content + Docked Side Navigator on Landscape/Tablet */}
      <div className="flex-1 min-h-0 flex overflow-hidden">
        <div className="flex-1 min-w-0 overflow-y-auto p-3 sm:p-5">
          <div className="max-w-4xl mx-auto space-y-4 pb-10">
            <ExamQuestionCard
              question={currentQuestion}
              questionNumber={currentIndex + 1}
              answer={attempt.answers[currentQuestion.id] || {}}
              seed={attempt.seed}
              mode={attempt.mode}
              showFeedback={showFeedbackForCurrent}
              isFlagged={flaggedSet.has(currentQuestion.id)}
              audioPlaysUsed={attempt.audioPlayCounts[currentQuestion.id] || 0}
              enableKeyboardShortcuts
              onChangeAnswer={(next) => handleChangeAnswer(currentQuestion.id, next)}
              onToggleFlag={() => handleToggleFlag(currentQuestion.id)}
              onCheckPracticeAnswer={() => handleCheckPractice(currentQuestion.id)}
              onIncrementAudioPlay={() => handleIncrementAudioPlay(currentQuestion.id)}
              onSelfGradeChange={(sg: SelfGradeStatus) =>
                handleChangeAnswer(currentQuestion.id, {
                  ...(attempt.answers[currentQuestion.id] || {}),
                  selfGrade: sg,
                })
              }
            />

            {/* Prev / Next Footer Controls */}
            <div className="flex items-center justify-between gap-3 pt-2">
              <button
                type="button"
                disabled={currentIndex === 0}
                onClick={() => handleGoToQuestion(currentIndex - 1)}
                className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-oled-panel border border-oled-border text-xs font-bold text-zinc-200 hover:text-white disabled:opacity-40 min-h-[44px]"
              >
                <ChevronLeft className="w-4 h-4" />
                <span>Previous</span>
              </button>

              <span className="text-xs text-oled-muted font-medium">
                Auto-saved locally
              </span>

              {currentIndex < totalQuestions - 1 ? (
                <button
                  type="button"
                  onClick={() => handleGoToQuestion(currentIndex + 1)}
                  data-testid="next_question_button"
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold min-h-[44px]"
                >
                  <span>Next</span>
                  <ChevronRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => setShowSubmitConfirm(true)}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold min-h-[44px]"
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>Finish &amp; Grade</span>
                </button>
              )}
            </div>
          </div>
        </div>

        {/* Desktop / Landscape Tablet Question Navigator Sidebar */}
        <aside className="hidden lg:block w-72 border-l border-oled-border bg-oled-panel p-4 overflow-y-auto shrink-0">
          {renderNavigatorGrid()}
        </aside>
      </div>

      {/* Mobile Navigator Modal Drawer */}
      {isGridOpenMobile && (
        <div className="fixed inset-0 z-50 bg-black/75 flex items-end sm:items-center justify-center p-3">
          <div className="w-full max-w-md bg-oled-panel border border-oled-border rounded-2xl p-4 space-y-3 max-h-[80dvh] overflow-y-auto">
            <div className="flex items-center justify-between">
              <span className="text-sm font-bold text-white">Jump to Question</span>
              <button
                type="button"
                onClick={() => setIsGridOpenMobile(false)}
                className="p-1.5 rounded-lg text-oled-muted hover:text-white"
                aria-label="Close Navigator"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            {renderNavigatorGrid()}
          </div>
        </div>
      )}

      {/* Submit Confirmation Modal */}
      {showSubmitConfirm && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-sm bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-start gap-3">
              <div className="w-10 h-10 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 shrink-0">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div>
                <h3 className="text-sm font-bold text-white">Submit Exam Now?</h3>
                <p className="text-xs text-oled-muted mt-1">
                  You answered <strong>{answeredCount}</strong> of{' '}
                  <strong>{totalQuestions}</strong> questions
                  {attempt.flaggedIds.length > 0 && (
                    <>
                      {' '}
                      with{' '}
                      <span className="text-amber-300 font-semibold">
                        <Flag className="w-3 h-3 inline mr-0.5" />
                        {attempt.flaggedIds.length} flagged
                      </span>
                    </>
                  )}
                  .
                </p>
              </div>
            </div>
            <div className="flex items-center justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowSubmitConfirm(false)}
                className="px-3.5 py-2 rounded-xl bg-oled-card border border-oled-border text-xs font-semibold text-zinc-200 min-h-[40px]"
              >
                Keep Reviewing
              </button>
              <button
                type="button"
                onClick={() => {
                  setShowSubmitConfirm(false);
                  void finalizeSubmission(false);
                }}
                data-testid="confirm_submit_exam_button"
                className="px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold min-h-[40px]"
              >
                Submit &amp; View Score
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
