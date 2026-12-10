import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowLeft,
  Award,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Flag,
  Layers,
  RotateCcw,
  Sparkles,
  X,
} from 'lucide-react';
import { db } from '../../db';
import { saveAttempt } from '../../db/examsStore';
import type { Deck } from '../../types';
import type {
  Exam,
  ExamAttempt,
  ExamQuestionType,
  QuestionAnswerValue,
  SelfGradeStatus,
} from '../../types/exam';
import { gradeAttempt, QUESTION_TYPE_LABELS } from '../../utils/examGrading';
import { sendMissedQuestionsToFsrsDeck } from '../../utils/examImportExport';
import { ExamQuestionCard } from './ExamQuestionCard';

export interface ExamAnalyticsViewProps {
  exam: Exam;
  attempt: ExamAttempt;
  onBack: () => void;
  onRetake: (mode: 'practice' | 'timed') => void;
  onNavigateToDeck?: (deckId: string) => void;
}

const REVIEW_PAGE_SIZE = 20;

function formatDuration(seconds: number): string {
  const safe = Math.max(0, Math.floor(seconds));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return m > 0 ? `${m}m ${s}s` : `${s}s`;
}

export const ExamAnalyticsView: React.FC<ExamAnalyticsViewProps> = ({
  exam,
  attempt: initialAttempt,
  onBack,
  onRetake,
  onNavigateToDeck,
}) => {
  const [attempt, setAttempt] = useState<ExamAttempt>(initialAttempt);
  const [filter, setFilter] = useState<'all' | 'incorrect' | 'flagged'>('all');
  const [reviewPage, setReviewPage] = useState<number>(1);

  // Send Missed Questions -> FSRS Modal state
  const [showFsrsModal, setShowFsrsModal] = useState<boolean>(false);
  const [existingDecks, setExistingDecks] = useState<Deck[]>([]);
  const [deckMode, setDeckMode] = useState<'new' | 'existing'>('new');
  const [newDeckTitle, setNewDeckTitle] = useState<string>(`${exam.title} — Missed Review`);
  const [selectedDeckId, setSelectedDeckId] = useState<string>('');
  const [isExportingFsrs, setIsExportingFsrs] = useState<boolean>(false);
  const [fsrsToast, setFsrsToast] = useState<{
    text: string;
    deckId?: string;
    isError?: boolean;
  } | null>(null);

  useEffect(() => {
    void db.decks.toArray().then((list) => {
      setExistingDecks(list);
      if (list.length > 0 && !selectedDeckId) {
        setSelectedDeckId(list[0].id);
      }
    });
  }, [selectedDeckId]);

  const computed = useMemo(() => gradeAttempt(exam, attempt), [exam, attempt]);

  // Accuracy Breakdown by Question Type & Tag
  const { typeBreakdown, tagBreakdown, missedCount, needsSelfGradeCount } = useMemo(() => {
    const byType = new Map<ExamQuestionType, { earned: number; max: number; count: number }>();
    const byTag = new Map<string, { earned: number; max: number; count: number }>();
    let missed = 0;
    let ungraded = 0;

    for (const q of exam.questions) {
      const res = computed.gradeMap[q.id];
      if (!res) continue;
      if (!res.isCorrect) missed++;
      if (res.needsSelfGrade) ungraded++;

      const tEntry = byType.get(q.type) || { earned: 0, max: 0, count: 0 };
      tEntry.earned += res.earnedPoints;
      tEntry.max += res.maxPoints;
      tEntry.count += 1;
      byType.set(q.type, tEntry);

      for (const tag of q.tags || []) {
        const gEntry = byTag.get(tag) || { earned: 0, max: 0, count: 0 };
        gEntry.earned += res.earnedPoints;
        gEntry.max += res.maxPoints;
        gEntry.count += 1;
        byTag.set(tag, gEntry);
      }
    }

    return {
      typeBreakdown: Array.from(byType.entries()).map(([type, stat]) => ({
        type,
        label: QUESTION_TYPE_LABELS[type],
        pct: stat.max > 0 ? Math.round((stat.earned / stat.max) * 100) : 0,
        ...stat,
      })),
      tagBreakdown: Array.from(byTag.entries()).map(([tag, stat]) => ({
        tag,
        pct: stat.max > 0 ? Math.round((stat.earned / stat.max) * 100) : 0,
        ...stat,
      })),
      missedCount: missed,
      needsSelfGradeCount: ungraded,
    };
  }, [exam.questions, computed.gradeMap]);

  const flaggedSet = useMemo(() => new Set(attempt.flaggedIds), [attempt.flaggedIds]);

  const filteredQuestions = useMemo(() => {
    return exam.questions
      .map((q, index) => ({ question: q, index }))
      .filter(({ question }) => {
        if (filter === 'flagged') return flaggedSet.has(question.id);
        if (filter === 'incorrect') {
          const res = computed.gradeMap[question.id];
          return res ? !res.isCorrect : true;
        }
        return true;
      });
  }, [exam.questions, filter, flaggedSet, computed.gradeMap]);

  const totalPages = Math.max(1, Math.ceil(filteredQuestions.length / REVIEW_PAGE_SIZE));
  const safePage = Math.min(reviewPage, totalPages);
  const pagedQuestions = useMemo(() => {
    const start = (safePage - 1) * REVIEW_PAGE_SIZE;
    return filteredQuestions.slice(start, start + REVIEW_PAGE_SIZE);
  }, [filteredQuestions, safePage]);

  // Allow live self-grading of Short Answer / S-Pen Scratchpad directly on the review screen
  const handleUpdateReviewAnswer = (qId: string, nextVal: QuestionAnswerValue) => {
    setAttempt((prev) => {
      const updatedAttempt: ExamAttempt = {
        ...prev,
        answers: { ...prev.answers, [qId]: nextVal },
      };
      const regraded = gradeAttempt(exam, updatedAttempt);
      const stamped: ExamAttempt = {
        ...updatedAttempt,
        earnedPoints: regraded.earnedPoints,
        maxPoints: regraded.maxPoints,
        scorePercent: regraded.scorePercent,
        gradeMap: regraded.gradeMap,
      };
      void saveAttempt(stamped);
      return stamped;
    });
  };

  const handleConfirmSendToFsrs = async () => {
    setIsExportingFsrs(true);
    setFsrsToast(null);
    try {
      const res = await sendMissedQuestionsToFsrsDeck(
        exam,
        attempt,
        deckMode === 'existing' && selectedDeckId
          ? { mode: 'existing', deckId: selectedDeckId }
          : { mode: 'new', newDeckTitle }
      );
      setShowFsrsModal(false);
      setFsrsToast({
        text: `Sent ${res.createdCount} missed question${res.createdCount === 1 ? '' : 's'} to FSRS deck "${res.deckTitle}"!`,
        deckId: res.deckId,
      });
    } catch (err) {
      setFsrsToast({
        text: (err as Error)?.message || 'Failed to export missed questions.',
        isError: true,
      });
    } finally {
      setIsExportingFsrs(false);
    }
  };

  const scoreColor =
    computed.scorePercent >= 80
      ? 'text-emerald-400'
      : computed.scorePercent >= 60
      ? 'text-amber-400'
      : 'text-rose-400';

  return (
    <div className="h-full flex flex-col bg-oled-bg overflow-hidden">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-oled-border bg-oled-panel shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-card border border-oled-border text-xs text-zinc-200 hover:text-white min-h-[36px]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>All Exams</span>
          </button>
          <div className="min-w-0">
            <h2 className="text-sm font-bold text-white truncate">{exam.title} — Results</h2>
            <p className="text-[11px] text-oled-muted">
              {attempt.mode === 'timed' ? 'Timed Exam' : 'Practice Mode'} · Completed{' '}
              {attempt.submittedAt ? new Date(attempt.submittedAt).toLocaleString() : 'Just now'}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {missedCount > 0 && (
            <button
              type="button"
              onClick={() => setShowFsrsModal(true)}
              data-testid="send_missed_to_fsrs_button"
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold shadow min-h-[38px]"
            >
              <Layers className="w-3.5 h-3.5" />
              <span>Send {missedCount} Missed to FSRS Flashcards</span>
            </button>
          )}
          <button
            type="button"
            onClick={() => onRetake(attempt.mode)}
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-oled-card border border-oled-border hover:border-brand-500/50 text-xs font-semibold text-zinc-200 min-h-[38px]"
          >
            <RotateCcw className="w-3.5 h-3.5" />
            <span>Retake</span>
          </button>
        </div>
      </div>

      {/* Main Scrollable Analytics + Review */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-5">
        <div className="max-w-5xl mx-auto space-y-5 pb-12">
          {fsrsToast && (
            <div
              className={`flex flex-wrap items-center justify-between gap-2 p-3 rounded-xl border text-xs font-semibold ${
                fsrsToast.isError
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                  : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              }`}
            >
              <span className="flex items-center gap-1.5">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {fsrsToast.text}
              </span>
              {fsrsToast.deckId && onNavigateToDeck && (
                <button
                  type="button"
                  onClick={() => onNavigateToDeck(fsrsToast.deckId!)}
                  className="px-3 py-1 rounded-lg bg-emerald-500 text-white font-bold"
                >
                  Open in Flashcards
                </button>
              )}
            </div>
          )}

          {/* Score Summary Tiles */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
            <div className="p-4 rounded-2xl bg-oled-panel border border-oled-border">
              <p className="text-[11px] font-semibold text-oled-muted flex items-center gap-1">
                <Award className="w-3.5 h-3.5 text-brand-400" />
                Final Score
              </p>
              <p className={`text-3xl font-extrabold mt-1 ${scoreColor}`}>
                {computed.scorePercent}%
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-oled-panel border border-oled-border">
              <p className="text-[11px] font-semibold text-oled-muted">Raw Points</p>
              <p className="text-2xl font-extrabold text-white mt-1">
                {computed.earnedPoints}{' '}
                <span className="text-sm font-semibold text-oled-muted">
                  / {computed.maxPoints}
                </span>
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-oled-panel border border-oled-border">
              <p className="text-[11px] font-semibold text-oled-muted flex items-center gap-1">
                <Clock className="w-3.5 h-3.5 text-accent-400" />
                Time Taken
              </p>
              <p className="text-2xl font-extrabold text-white mt-1">
                {formatDuration(attempt.elapsedSeconds)}
              </p>
            </div>
            <div className="p-4 rounded-2xl bg-oled-panel border border-oled-border">
              <p className="text-[11px] font-semibold text-oled-muted">Missed / Flagged</p>
              <p className="text-2xl font-extrabold text-white mt-1">
                <span className="text-rose-400">{missedCount}</span>
                <span className="text-sm text-oled-muted mx-1.5">/</span>
                <span className="text-amber-400">{attempt.flaggedIds.length}</span>
              </p>
            </div>
          </div>

          {needsSelfGradeCount > 0 && (
            <div className="p-3 rounded-xl bg-sky-500/10 border border-sky-500/30 text-xs text-sky-200 flex items-center gap-2">
              <Sparkles className="w-4 h-4 text-sky-400 shrink-0" />
              <span>
                <strong>{needsSelfGradeCount}</strong> Short Answer / S-Pen Scratchpad response(s) are awaiting your self-grade below — your final score updates automatically as you grade them!
              </span>
            </div>
          )}

          {/* Breakdown by Question Type & Tag */}
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            <div className="p-4 rounded-2xl bg-oled-panel border border-oled-border space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                Accuracy by Question Type
              </h3>
              {typeBreakdown.map((item) => (
                <div key={item.type} className="space-y-1">
                  <div className="flex items-center justify-between text-xs">
                    <span className="text-zinc-200 font-medium">{item.label}</span>
                    <span className="font-bold text-white">
                      {item.pct}% ({Math.round(item.earned * 10) / 10}/{item.max} pts)
                    </span>
                  </div>
                  <div className="h-2 rounded-full bg-oled-bg overflow-hidden">
                    <div
                      className={`h-full rounded-full ${
                        item.pct >= 80
                          ? 'bg-emerald-500'
                          : item.pct >= 50
                          ? 'bg-amber-500'
                          : 'bg-rose-500'
                      }`}
                      style={{ width: `${item.pct}%` }}
                    />
                  </div>
                </div>
              ))}
            </div>

            <div className="p-4 rounded-2xl bg-oled-panel border border-oled-border space-y-2.5">
              <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-300">
                Accuracy by Topic Tag
              </h3>
              {tagBreakdown.length === 0 ? (
                <p className="text-xs text-oled-muted">
                  Add topic tags to questions in Exam Builder to see per-topic mastery bars here.
                </p>
              ) : (
                tagBreakdown.map((item) => (
                  <div key={item.tag} className="space-y-1">
                    <div className="flex items-center justify-between text-xs">
                      <span className="text-zinc-200 font-medium">#{item.tag}</span>
                      <span className="font-bold text-white">{item.pct}%</span>
                    </div>
                    <div className="h-2 rounded-full bg-oled-bg overflow-hidden">
                      <div
                        className="h-full rounded-full bg-brand-500"
                        style={{ width: `${item.pct}%` }}
                      />
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>

          {/* Filterable Review Controls */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            <div className="flex flex-wrap items-center gap-1.5">
              {(
                [
                  { id: 'all', label: `All (${exam.questions.length})` },
                  { id: 'incorrect', label: `Incorrect Only (${missedCount})` },
                  { id: 'flagged', label: `Flagged (${attempt.flaggedIds.length})` },
                ] as Array<{ id: 'all' | 'incorrect' | 'flagged'; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    setFilter(tab.id);
                    setReviewPage(1);
                  }}
                  className={`px-3.5 py-2 rounded-xl text-xs font-bold border transition min-h-[38px] ${
                    filter === tab.id
                      ? 'bg-brand-500 border-brand-400 text-white'
                      : 'bg-oled-panel border-oled-border text-zinc-300 hover:text-white'
                  }`}
                >
                  {tab.id === 'flagged' && <Flag className="w-3 h-3 inline mr-1" />}
                  {tab.label}
                </button>
              ))}
            </div>

            {totalPages > 1 && (
              <div className="flex items-center gap-2 text-xs text-oled-muted">
                <button
                  type="button"
                  disabled={safePage <= 1}
                  onClick={() => setReviewPage((p) => Math.max(1, p - 1))}
                  className="p-1.5 rounded-lg bg-oled-panel border border-oled-border text-zinc-200 disabled:opacity-40"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span>
                  Page {safePage}/{totalPages}
                </span>
                <button
                  type="button"
                  disabled={safePage >= totalPages}
                  onClick={() => setReviewPage((p) => Math.min(totalPages, p + 1))}
                  className="p-1.5 rounded-lg bg-oled-panel border border-oled-border text-zinc-200 disabled:opacity-40"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}
          </div>

          {/* Paginated Review Cards */}
          <div className="space-y-4">
            {pagedQuestions.length === 0 ? (
              <div className="p-8 rounded-2xl bg-oled-panel border border-oled-border text-center text-xs text-oled-muted">
                No questions match this filter.
              </div>
            ) : (
              pagedQuestions.map(({ question, index }) => (
                <ExamQuestionCard
                  key={question.id}
                  question={question}
                  questionNumber={index + 1}
                  answer={attempt.answers[question.id] || {}}
                  seed={attempt.seed}
                  mode="review"
                  showFeedback
                  isFlagged={flaggedSet.has(question.id)}
                  audioPlaysUsed={attempt.audioPlayCounts[question.id] || 0}
                  onChangeAnswer={(next) => handleUpdateReviewAnswer(question.id, next)}
                  onSelfGradeChange={(sg: SelfGradeStatus) =>
                    handleUpdateReviewAnswer(question.id, {
                      ...(attempt.answers[question.id] || {}),
                      selfGrade: sg,
                    })
                  }
                />
              ))
            )}
          </div>
        </div>
      </div>

      {/* Send Missed Questions to FSRS Flashcards Modal */}
      {showFsrsModal && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-brand-400" />
                <span>Send {missedCount} Missed Questions to FSRS</span>
              </h3>
              <button
                type="button"
                onClick={() => setShowFsrsModal(false)}
                className="p-1 rounded-lg text-oled-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <p className="text-xs text-oled-muted">
              Preserves images, diagram pin labels, KaTeX equations, audio, and explanations as daily FSRS spaced-repetition flashcards.
            </p>

            <div className="flex gap-2">
              <button
                type="button"
                onClick={() => setDeckMode('new')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold border ${
                  deckMode === 'new'
                    ? 'bg-brand-500/20 border-brand-400 text-brand-200'
                    : 'bg-oled-card border-oled-border text-zinc-400'
                }`}
              >
                Create New Deck
              </button>
              <button
                type="button"
                disabled={existingDecks.length === 0}
                onClick={() => setDeckMode('existing')}
                className={`flex-1 py-2 rounded-xl text-xs font-bold border disabled:opacity-40 ${
                  deckMode === 'existing'
                    ? 'bg-brand-500/20 border-brand-400 text-brand-200'
                    : 'bg-oled-card border-oled-border text-zinc-400'
                }`}
              >
                Add to Existing Deck
              </button>
            </div>

            {deckMode === 'new' ? (
              <input
                type="text"
                value={newDeckTitle}
                onChange={(e) => setNewDeckTitle(e.target.value)}
                placeholder="New FSRS deck title..."
                className="w-full px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs text-white"
              />
            ) : (
              <select
                value={selectedDeckId}
                onChange={(e) => setSelectedDeckId(e.target.value)}
                className="w-full px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs text-white"
              >
                {existingDecks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            )}

            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setShowFsrsModal(false)}
                className="px-3.5 py-2 rounded-xl bg-oled-card border border-oled-border text-xs font-semibold text-zinc-300"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isExportingFsrs}
                onClick={() => void handleConfirmSendToFsrs()}
                data-testid="confirm_send_missed_fsrs_button"
                className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold disabled:opacity-50"
              >
                {isExportingFsrs ? 'Exporting...' : 'Add to FSRS Queue'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
