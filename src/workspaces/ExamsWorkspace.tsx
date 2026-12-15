import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  CheckCircle2,
  Clock,
  Download,
  Edit3,
  FileSpreadsheet,
  FileText,
  GraduationCap,
  History,
  Layers,
  Play,
  Plus,
  RotateCcw,
  Sparkles,
  Timer,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { db } from '../db';
import {
  deleteAttempt,
  deleteExam,
  getInProgressAttemptForExam,
  listAttempts,
  listExams,
  saveAttempt,
} from '../db/examsStore';
import type { Deck } from '../types';
import type { Exam, ExamAttempt, ExamAttemptMode } from '../types/exam';
import {
  downloadSampleExamCsv,
  exportExamToFeyQuiz,
  generateExamFromDeck,
  importExamFromCsvText,
  importExamFromFeyQuizText,
} from '../utils/examImportExport';
import { isAndroidNativeBridgeAvailable, openNativeFilePicker } from '../utils/nativeBridge';
import { createBlankQuestion, ExamBuilderView } from '../components/exams/ExamBuilderView';
import { ExamRunnerView } from '../components/exams/ExamRunnerView';
import { ExamAnalyticsView } from '../components/exams/ExamAnalyticsView';
import { PdfExamImporterModal } from '../components/exams/PdfExamImporterModal';

export interface ExamsWorkspaceProps {
  initialExamId?: string;
  onConsumeInitialExam?: () => void;
  refreshTick?: number;
  onNavigateToDeck?: (deckId: string) => void;
}

type ActiveSubView =
  | { kind: 'hub' }
  | { kind: 'builder'; exam: Exam }
  | { kind: 'runner'; exam: Exam; attempt: ExamAttempt }
  | { kind: 'analytics'; exam: Exam; attempt: ExamAttempt };

export const ExamsWorkspace: React.FC<ExamsWorkspaceProps> = ({
  initialExamId,
  onConsumeInitialExam,
  refreshTick = 0,
  onNavigateToDeck,
}) => {
  const [view, setView] = useState<ActiveSubView>({ kind: 'hub' });
  const [exams, setExams] = useState<Exam[]>([]);
  const [attempts, setAttempts] = useState<ExamAttempt[]>([]);
  const [toast, setToast] = useState<{ text: string; isError?: boolean } | null>(null);

  // Modals
  const [isPdfModalOpen, setIsPdfModalOpen] = useState<boolean>(false);
  const [isDeckGenModalOpen, setIsDeckGenModalOpen] = useState<boolean>(false);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState<string>('');
  const [genCount, setGenCount] = useState<number>(10);
  const [isGenerating, setIsGenerating] = useState<boolean>(false);

  const importInputRef = useRef<HTMLInputElement | null>(null);

  const showToast = useCallback((text: string, isError = false) => {
    setToast({ text, isError });
    window.setTimeout(() => {
      setToast((prev) => (prev?.text === text ? null : prev));
    }, 4500);
  }, []);

  const refreshAll = useCallback(async () => {
    const [examList, attemptList] = await Promise.all([listExams(), listAttempts()]);
    setExams(examList);
    setAttempts(attemptList);
  }, []);

  useEffect(() => {
    void refreshAll();
  }, [refreshAll, refreshTick]);

  // Deep-link into a specific exam when navigated from File Vault or a Mind Map attachment pill
  useEffect(() => {
    if (!initialExamId || exams.length === 0) return;
    const target = exams.find((ex) => ex.id === initialExamId);
    if (!target) return;
    onConsumeInitialExam?.();
    if (target.questions.length === 0) {
      setView({ kind: 'builder', exam: target });
      return;
    }
    void (async () => {
      const existing = await getInProgressAttemptForExam(target.id);
      if (existing) {
        setView({ kind: 'runner', exam: target, attempt: existing });
        return;
      }
      const now = Date.now();
      const fresh: ExamAttempt = {
        id: `att-${now}-${Math.random().toString(36).slice(2, 6)}`,
        examId: target.id,
        examTitle: target.title,
        mode: target.defaultMode || 'practice',
        status: 'in_progress',
        seed: Math.floor(Math.random() * 1_000_000_000),
        startedAt: now,
        updatedAt: now,
        remainingSeconds: Math.max(60, (target.timeLimitMinutes || 30) * 60),
        elapsedSeconds: 0,
        currentQuestionIndex: 0,
        answers: {},
        flaggedIds: [],
        checkedIds: [],
        audioPlayCounts: {},
        canvasStrokes: {},
      };
      await saveAttempt(fresh);
      setView({ kind: 'runner', exam: target, attempt: fresh });
    })();
  }, [initialExamId, exams, onConsumeInitialExam]);

  const inProgressAttempts = attempts.filter((a) => a.status === 'in_progress');
  const submittedAttempts = attempts.filter((a) => a.status === 'submitted');

  const handleCreateNewExam = () => {
    const now = Date.now();
    const blank: Exam = {
      id: `exam-${now}-${Math.random().toString(36).slice(2, 6)}`,
      title: 'New Study Exam',
      description: '',
      subject: '',
      timeLimitMinutes: 30,
      defaultMode: 'practice',
      questions: [createBlankQuestion('mcq')],
      createdAt: now,
      updatedAt: now,
    };
    setView({ kind: 'builder', exam: blank });
  };

  const handleStartExam = async (exam: Exam, mode: ExamAttemptMode) => {
    if (exam.questions.length === 0) {
      showToast('Add at least one question before starting this exam.', true);
      setView({ kind: 'builder', exam });
      return;
    }

    // Check if an in-progress attempt already exists for this exam
    const existing = await getInProgressAttemptForExam(exam.id);
    if (existing && existing.mode === mode) {
      setView({ kind: 'runner', exam, attempt: existing });
      return;
    }

    const now = Date.now();
    const fresh: ExamAttempt = {
      id: `att-${now}-${Math.random().toString(36).slice(2, 6)}`,
      examId: exam.id,
      examTitle: exam.title,
      mode,
      status: 'in_progress',
      seed: Math.floor(Math.random() * 1_000_000_000),
      startedAt: now,
      updatedAt: now,
      remainingSeconds: Math.max(60, (exam.timeLimitMinutes || 30) * 60),
      elapsedSeconds: 0,
      currentQuestionIndex: 0,
      answers: {},
      flaggedIds: [],
      checkedIds: [],
      audioPlayCounts: {},
      canvasStrokes: {},
    };
    await saveAttempt(fresh);
    setView({ kind: 'runner', exam, attempt: fresh });
  };

  const handleResumeAttempt = (att: ExamAttempt) => {
    const targetExam = exams.find((e) => e.id === att.examId);
    if (!targetExam) {
      showToast('The exam for this saved attempt was deleted.', true);
      return;
    }
    setView({ kind: 'runner', exam: targetExam, attempt: att });
  };

  const handleViewPastAttempt = (att: ExamAttempt) => {
    const targetExam = exams.find((e) => e.id === att.examId);
    if (!targetExam) {
      showToast('The exam for this history item was deleted.', true);
      return;
    }
    setView({ kind: 'analytics', exam: targetExam, attempt: att });
  };

  const handleOpenDeckGenerator = async () => {
    const list = await db.decks.toArray();
    setDecks(list);
    if (list.length > 0) setSelectedDeckId(list[0].id);
    setIsDeckGenModalOpen(true);
  };

  const handleGenerateFromDeck = async () => {
    if (!selectedDeckId) return;
    setIsGenerating(true);
    try {
      const created = await generateExamFromDeck(selectedDeckId, { questionCount: genCount });
      await refreshAll();
      setIsDeckGenModalOpen(false);
      showToast(`Generated "${created.title}" with ${created.questions.length} mixed questions!`);
    } catch (err) {
      showToast((err as Error)?.message || 'Failed to generate exam from deck.', true);
    } finally {
      setIsGenerating(false);
    }
  };

  const handleImportExamFile = async (file: File) => {
    try {
      const text = await file.text();
      const lower = file.name.toLowerCase();
      if (lower.endsWith('.csv') || (!text.trim().startsWith('{') && text.includes(','))) {
        const imported = await importExamFromCsvText(text, file.name);
        await refreshAll();
        showToast(`Imported CSV exam "${imported.title}" (${imported.questions.length} questions).`);
      } else {
        const res = await importExamFromFeyQuizText(text, file.name);
        await refreshAll();
        showToast(
          `Imported "${res.exam.title}" (${res.exam.questions.length} questions, ${res.restoredMediaCount} media files).`
        );
      }
    } catch (err) {
      showToast((err as Error)?.message || 'Failed to import exam file.', true);
    }
  };

  const triggerImportQuizOrCsv = async () => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker('.feyquiz,.json,.csv,application/json,text/csv');
        if (picked) await handleImportExamFile(picked);
        return;
      } catch {
        // fall through to standard file input
      }
    }
    importInputRef.current?.click();
  };

  if (view.kind === 'builder') {
    return (
      <ExamBuilderView
        initialExam={view.exam}
        onCancel={() => setView({ kind: 'hub' })}
        onSaved={(saved) => {
          void refreshAll();
          setView({ kind: 'hub' });
          showToast(`Saved "${saved.title}" (${saved.questions.length} questions).`);
        }}
      />
    );
  }

  if (view.kind === 'runner') {
    return (
      <ExamRunnerView
        exam={view.exam}
        initialAttempt={view.attempt}
        onExit={() => {
          void refreshAll();
          setView({ kind: 'hub' });
        }}
        onSubmitted={(submitted) => {
          void refreshAll();
          setView({ kind: 'analytics', exam: view.exam, attempt: submitted });
        }}
      />
    );
  }

  if (view.kind === 'analytics') {
    return (
      <ExamAnalyticsView
        exam={view.exam}
        attempt={view.attempt}
        onBack={() => {
          void refreshAll();
          setView({ kind: 'hub' });
        }}
        onRetake={(mode) => void handleStartExam(view.exam, mode)}
        onNavigateToDeck={onNavigateToDeck}
      />
    );
  }

  return (
    <div className="h-full flex flex-col bg-oled-bg overflow-hidden">
      <input
        ref={importInputRef}
        type="file"
        accept=".feyquiz,.json,.csv,text/csv,application/json"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleImportExamFile(f);
        }}
      />

      {/* Top Hub Header */}
      <div className="px-4 sm:px-6 py-4 border-b border-oled-border bg-oled-panel flex flex-wrap items-center justify-between gap-3 shrink-0">
        <div className="flex items-center gap-3">
          <div className="w-10 h-10 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 shrink-0">
            <GraduationCap className="w-5 h-5" />
          </div>
          <div>
            <h1 className="text-base sm:text-lg font-extrabold text-white">
              Offline Exam &amp; Quiz Simulator
            </h1>
            <p className="text-xs text-oled-muted">
              12 question types · PDF Past Paper Converter · S-Pen Work-Shown · FSRS Missed Loop
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={handleCreateNewExam}
            data-testid="new_exam_button"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold shadow min-h-[40px]"
          >
            <Plus className="w-4 h-4" />
            <span>New Exam</span>
          </button>

          <button
            type="button"
            onClick={() => setIsPdfModalOpen(true)}
            data-testid="import_pdf_exam_button"
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-accent-500/20 hover:bg-accent-500/30 border border-accent-500/40 text-accent-200 text-xs font-bold min-h-[40px]"
          >
            <FileText className="w-4 h-4" />
            <span>Import PDF as Exam</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenDeckGenerator()}
            data-testid="generate_exam_from_deck_button"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-zinc-200 text-xs font-semibold min-h-[40px]"
          >
            <Sparkles className="w-3.5 h-3.5 text-amber-400" />
            <span>From Flashcard Deck</span>
          </button>

          <button
            type="button"
            onClick={() => void triggerImportQuizOrCsv()}
            data-testid="import_feyquiz_csv_button"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-zinc-200 text-xs font-semibold min-h-[40px]"
          >
            <Upload className="w-3.5 h-3.5 text-brand-400" />
            <span>Import .feyquiz / CSV</span>
          </button>

          <button
            type="button"
            onClick={() => void downloadSampleExamCsv()}
            data-testid="download_sample_csv_button"
            className="inline-flex items-center gap-1.5 px-3 py-2 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-oled-muted hover:text-white text-xs font-medium min-h-[40px]"
            title="Download Sample CSV Template (pipe-separated options)"
          >
            <FileSpreadsheet className="w-3.5 h-3.5" />
            <span className="hidden md:inline">Sample CSV</span>
          </button>
        </div>
      </div>

      {/* Scrollable Hub Body */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-6">
        <div className="max-w-6xl mx-auto space-y-6 pb-12">
          {toast && (
            <div
              className={`p-3 rounded-xl border text-xs font-semibold flex items-center justify-between gap-2 ${
                toast.isError
                  ? 'bg-rose-500/15 border-rose-500/40 text-rose-200'
                  : 'bg-emerald-500/15 border-emerald-500/40 text-emerald-200'
              }`}
            >
              <span className="flex items-center gap-2">
                <CheckCircle2 className="w-4 h-4 shrink-0" />
                {toast.text}
              </span>
              <button type="button" onClick={() => setToast(null)}>
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Resume In-Progress Attempts */}
          {inProgressAttempts.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-amber-300 flex items-center gap-1.5">
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Resume In-Progress Exam(s)</span>
              </h2>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                {inProgressAttempts.map((att) => (
                  <div
                    key={att.id}
                    className="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-white truncate">{att.examTitle}</p>
                      <p className="text-xs text-amber-200/80 mt-0.5">
                        {att.mode === 'timed' ? 'Timed Exam' : 'Practice'} ·{' '}
                        {Object.keys(att.answers).length} answered · Saved{' '}
                        {new Date(att.updatedAt).toLocaleTimeString()}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => handleResumeAttempt(att)}
                        className="px-3.5 py-2 rounded-xl bg-amber-500 hover:bg-amber-600 text-white text-xs font-bold min-h-[38px]"
                      >
                        Resume
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          void deleteAttempt(att.id).then(refreshAll);
                        }}
                        className="p-2 rounded-xl text-rose-400 hover:bg-rose-500/15"
                        aria-label="Discard in-progress attempt"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Saved Exams Grid */}
          <section className="space-y-3">
            <h2 className="text-xs font-bold uppercase tracking-wider text-oled-muted">
              Your Exam Banks ({exams.length})
            </h2>

            {exams.length === 0 ? (
              <div className="p-10 rounded-2xl border border-dashed border-oled-border bg-oled-panel/50 text-center space-y-4">
                <div className="w-14 h-14 mx-auto rounded-2xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400">
                  <GraduationCap className="w-7 h-7" />
                </div>
                <div className="max-w-md mx-auto space-y-1">
                  <h3 className="text-base font-bold text-white">No Offline Exams Yet</h3>
                  <p className="text-xs text-oled-muted leading-relaxed">
                    Build a custom exam with all 12 question types, import a PDF past paper with automatic Answer Key matching or visual snipping, or generate a quiz in 1 click from any FSRS flashcard deck.
                  </p>
                </div>
                <div className="flex flex-wrap justify-center gap-2">
                  <button
                    type="button"
                    onClick={handleCreateNewExam}
                    className="px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold min-h-[42px]"
                  >
                    Create First Exam
                  </button>
                  <button
                    type="button"
                    onClick={() => setIsPdfModalOpen(true)}
                    className="px-4 py-2.5 rounded-xl bg-accent-500/20 border border-accent-500/40 text-accent-200 text-xs font-bold min-h-[42px]"
                  >
                    Import PDF as Exam
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleOpenDeckGenerator()}
                    className="px-4 py-2.5 rounded-xl bg-oled-card border border-oled-border text-zinc-200 text-xs font-bold min-h-[42px]"
                  >
                    Generate from Flashcards
                  </button>
                </div>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
                {exams.map((exam) => {
                  const examAttempts = submittedAttempts.filter((a) => a.examId === exam.id);
                  const bestScore =
                    examAttempts.length > 0
                      ? Math.max(...examAttempts.map((a) => a.scorePercent ?? 0))
                      : null;

                  return (
                    <div
                      key={exam.id}
                      className="p-4 rounded-2xl bg-oled-panel border border-oled-border flex flex-col justify-between gap-3 hover:border-brand-500/40 transition"
                    >
                      <div className="space-y-1.5">
                        <div className="flex items-start justify-between gap-2">
                          <h3 className="text-sm font-bold text-white leading-snug line-clamp-2">
                            {exam.title}
                          </h3>
                          {bestScore !== null && (
                            <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 text-[11px] font-bold shrink-0">
                              Best {bestScore}%
                            </span>
                          )}
                        </div>
                        {exam.description && (
                          <p className="text-xs text-oled-muted line-clamp-2">{exam.description}</p>
                        )}
                        <div className="flex flex-wrap items-center gap-2 pt-1 text-[11px] text-zinc-400">
                          <span className="px-2 py-0.5 rounded-md bg-oled-card border border-oled-border font-semibold text-zinc-200">
                            {exam.questions.length} Qs
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <Clock className="w-3 h-3 text-brand-400" />
                            {exam.timeLimitMinutes}m
                          </span>
                          {exam.subject && (
                            <span className="truncate max-w-[130px] text-brand-300">
                              {exam.subject}
                            </span>
                          )}
                        </div>
                      </div>

                      <div className="space-y-2 pt-2 border-t border-oled-border">
                        <div className="grid grid-cols-2 gap-2">
                          <button
                            type="button"
                            onClick={() => void handleStartExam(exam, 'practice')}
                            data-testid={`start_practice_${exam.id}`}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold min-h-[38px]"
                          >
                            <Play className="w-3.5 h-3.5 fill-current" />
                            <span>Practice</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => void handleStartExam(exam, 'timed')}
                            data-testid={`start_timed_${exam.id}`}
                            className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-xl bg-accent-500/20 hover:bg-accent-500/30 border border-accent-500/40 text-accent-200 text-xs font-bold min-h-[38px]"
                          >
                            <Timer className="w-3.5 h-3.5" />
                            <span>Timed Exam</span>
                          </button>
                        </div>

                        <div className="flex items-center justify-between gap-1">
                          <button
                            type="button"
                            onClick={() => setView({ kind: 'builder', exam })}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-zinc-300 hover:text-white hover:bg-oled-card"
                          >
                            <Edit3 className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              void exportExamToFeyQuiz(exam)
                                .then(() => showToast(`Exported "${exam.title}.feyquiz"`))
                                .catch((err) =>
                                  showToast(`Export failed: ${(err as Error).message}`, true)
                                );
                            }}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-[11px] font-semibold text-zinc-300 hover:text-white hover:bg-oled-card"
                          >
                            <Download className="w-3.5 h-3.5" />
                            <span>.feyquiz</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => {
                              if (window.confirm(`Delete exam "${exam.title}" and its attempts?`)) {
                                void deleteExam(exam.id).then(refreshAll);
                              }
                            }}
                            className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15"
                            aria-label={`Delete ${exam.title}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Attempt History */}
          {submittedAttempts.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wider text-oled-muted flex items-center gap-1.5">
                <History className="w-3.5 h-3.5" />
                <span>Recent Attempt History ({submittedAttempts.length})</span>
              </h2>
              <div className="rounded-2xl border border-oled-border bg-oled-panel divide-y divide-oled-border overflow-hidden">
                {submittedAttempts.slice(0, 15).map((att) => (
                  <div
                    key={att.id}
                    onClick={() => handleViewPastAttempt(att)}
                    className="px-4 py-3 flex flex-wrap items-center justify-between gap-2 hover:bg-oled-card/70 cursor-pointer transition"
                  >
                    <div className="min-w-0">
                      <p className="text-xs sm:text-sm font-bold text-white truncate">
                        {att.examTitle}
                      </p>
                      <p className="text-[11px] text-oled-muted">
                        {att.mode === 'timed' ? 'Timed Exam' : 'Practice'} ·{' '}
                        {att.submittedAt ? new Date(att.submittedAt).toLocaleString() : ''}
                      </p>
                    </div>
                    <div className="flex items-center gap-3">
                      <span
                        className={`text-sm font-extrabold ${
                          (att.scorePercent ?? 0) >= 80
                            ? 'text-emerald-400'
                            : (att.scorePercent ?? 0) >= 60
                            ? 'text-amber-400'
                            : 'text-rose-400'
                        }`}
                      >
                        {att.scorePercent ?? 0}%
                      </span>
                      <span className="text-xs text-brand-300 font-semibold">Review →</span>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>

      {/* Offline PDF-to-Exam Converter Modal */}
      <PdfExamImporterModal
        isOpen={isPdfModalOpen}
        onClose={() => setIsPdfModalOpen(false)}
        onExamCreated={(created) => {
          void refreshAll();
          showToast(`Created offline PDF exam "${created.title}" (${created.questions.length} Qs)!`);
        }}
      />

      {/* 1-Click Generate Exam from Flashcard Deck Modal */}
      {isDeckGenModalOpen && (
        <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-4">
          <div className="w-full max-w-md bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-bold text-white flex items-center gap-2">
                <Layers className="w-4 h-4 text-brand-400" />
                <span>Generate Exam from Flashcard Deck</span>
              </h3>
              <button
                type="button"
                onClick={() => setIsDeckGenModalOpen(false)}
                className="p-1 rounded-lg text-oled-muted hover:text-white"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            {decks.length === 0 ? (
              <p className="text-xs text-oled-muted">
                No flashcard decks found yet. Create or import an Anki/CSV deck in the Cards tab first.
              </p>
            ) : (
              <>
                <label className="block space-y-1 text-xs">
                  <span className="font-semibold text-zinc-300">Select FSRS Deck</span>
                  <select
                    value={selectedDeckId}
                    onChange={(e) => setSelectedDeckId(e.target.value)}
                    className="w-full px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs text-white"
                  >
                    {decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))}
                  </select>
                </label>

                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-zinc-300">Question Count</span>
                  <div className="grid grid-cols-3 gap-2">
                    {[10, 20, 50].map((cnt) => (
                      <button
                        key={cnt}
                        type="button"
                        onClick={() => setGenCount(cnt)}
                        className={`py-2 rounded-xl text-xs font-bold border ${
                          genCount === cnt
                            ? 'bg-brand-500/20 border-brand-400 text-brand-200'
                            : 'bg-oled-card border-oled-border text-zinc-300'
                        }`}
                      >
                        {cnt} Questions
                      </button>
                    ))}
                  </div>
                  <p className="text-[11px] text-oled-muted">
                    Auto-generates a balanced mix of MCQ (3 deduplicated distractors from the same deck), True/False, Fill-in-the-Blank, and Matching sets.
                  </p>
                </div>

                <div className="flex justify-end gap-2 pt-1">
                  <button
                    type="button"
                    onClick={() => setIsDeckGenModalOpen(false)}
                    className="px-3.5 py-2 rounded-xl bg-oled-card border border-oled-border text-xs font-semibold text-zinc-300"
                  >
                    Cancel
                  </button>
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => void handleGenerateFromDeck()}
                    data-testid="confirm_generate_deck_exam_button"
                    className="px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold disabled:opacity-50"
                  >
                    {isGenerating ? 'Generating...' : 'Generate Offline Exam'}
                  </button>
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
