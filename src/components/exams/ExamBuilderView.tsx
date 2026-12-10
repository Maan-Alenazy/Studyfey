import React, { useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Image as ImageIcon,
  Plus,
  Save,
  Trash2,
  Check,
  Eye,
} from 'lucide-react';
import type {
  Exam,
  ExamOption,
  ExamQuestion,
  ExamQuestionType,
  MatchingPair,
  SequenceItem,
} from '../../types/exam';
import { saveExam } from '../../db/examsStore';
import { saveMediaBlob } from '../../utils/mediaStore';
import { QUESTION_TYPE_LABELS } from '../../utils/examGrading';
import { RichContent } from '../RichContent';
import { AudioCaptureControl } from '../AudioCaptureControl';
import { DiagramLabeler } from './DiagramLabeler';

export interface ExamBuilderViewProps {
  initialExam: Exam;
  onCancel: () => void;
  onSaved: (exam: Exam) => void;
}

const PAGE_SIZE = 20;

const ALL_TYPES: ExamQuestionType[] = [
  'mcq',
  'multi_select',
  'true_false',
  'fill_blank',
  'matching',
  'sequence',
  'numeric',
  'diagram_label',
  'passage',
  'audio_listening',
  'short_answer',
  'scratchpad',
];

function uid(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
}

export function createBlankQuestion(type: ExamQuestionType): ExamQuestion {
  const base: ExamQuestion = {
    id: uid('q'),
    type,
    prompt: '',
    explanation: '',
    points: 1,
    tags: [],
  };

  switch (type) {
    case 'mcq': {
      const opts: ExamOption[] = [
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
      ];
      return { ...base, options: opts, correctOptionId: opts[0].id, shuffleOptions: true };
    }
    case 'multi_select': {
      const opts: ExamOption[] = [
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
      ];
      return {
        ...base,
        options: opts,
        correctOptionIds: [opts[0].id],
        multiSelectGrading: 'partial',
      };
    }
    case 'true_false':
      return { ...base, correctBoolean: true };
    case 'fill_blank':
      return {
        ...base,
        prompt: 'The powerhouse of the cell is the {{mitochondria|mitochondrion}}.',
      };
    case 'matching': {
      const pairs: MatchingPair[] = [
        { id: uid('pair'), left: '', right: '' },
        { id: uid('pair'), left: '', right: '' },
        { id: uid('pair'), left: '', right: '' },
      ];
      return { ...base, prompt: 'Match each term to its definition:', matchingPairs: pairs, points: 3 };
    }
    case 'sequence': {
      const items: SequenceItem[] = [
        { id: uid('seq'), text: 'Step 1' },
        { id: uid('seq'), text: 'Step 2' },
        { id: uid('seq'), text: 'Step 3' },
      ];
      return { ...base, prompt: 'Order the following steps from first to last:', sequenceItems: items };
    }
    case 'numeric':
      return {
        ...base,
        numericAnswer: '',
        numericTolerance: 0.01,
        numericUnit: '',
        stripNumericUnits: true,
      };
    case 'diagram_label':
      return {
        ...base,
        prompt: 'Identify the numbered regions on the diagram:',
        diagramPins: [],
        diagramInputMode: 'typed',
        points: 2,
      };
    case 'passage': {
      const sub1 = createBlankQuestion('mcq');
      sub1.prompt = 'Based on the passage, which statement is most accurate?';
      return {
        ...base,
        passageTitle: 'Case Study / Reading Passage',
        passageContent: 'Paste the reading passage, experiment data, or Markdown table here...',
        subQuestions: [sub1],
        points: 1,
      };
    }
    case 'audio_listening': {
      const opts: ExamOption[] = [
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
        { id: uid('opt'), text: '' },
      ];
      return {
        ...base,
        prompt: 'Listen carefully to the audio clip and answer:',
        audioSubType: 'mcq',
        maxAudioPlays: 2,
        options: opts,
        correctOptionId: opts[0].id,
      };
    }
    case 'short_answer':
      return { ...base, modelAnswer: '' };
    case 'scratchpad':
      return { ...base, modelAnswer: '', enableScratchpad: true, points: 2 };
    default:
      return base;
  }
}

export const ExamBuilderView: React.FC<ExamBuilderViewProps> = ({
  initialExam,
  onCancel,
  onSaved,
}) => {
  const [exam, setExam] = useState<Exam>(initialExam);
  const [page, setPage] = useState<number>(1);
  const [expandedId, setExpandedId] = useState<string | null>(
    initialExam.questions[0]?.id ?? null
  );
  const [previewQId, setPreviewQId] = useState<string | null>(null);
  const [isSaving, setIsSaving] = useState<boolean>(false);
  const [newType, setNewType] = useState<ExamQuestionType>('mcq');

  const imageUploadCallbackRef = useRef<((mediaId: string) => void) | null>(null);
  const hiddenImgInputRef = useRef<HTMLInputElement | null>(null);

  const totalPages = Math.max(1, Math.ceil(exam.questions.length / PAGE_SIZE));
  const safePage = Math.min(page, totalPages);

  const pageQuestions = useMemo(() => {
    const start = (safePage - 1) * PAGE_SIZE;
    return exam.questions.slice(start, start + PAGE_SIZE);
  }, [exam.questions, safePage]);

  const triggerImagePick = (onMediaId: (id: string) => void) => {
    imageUploadCallbackRef.current = onMediaId;
    hiddenImgInputRef.current?.click();
  };

  const handleImageFileSelected = async (file: File) => {
    const cb = imageUploadCallbackRef.current;
    imageUploadCallbackRef.current = null;
    if (!cb) return;
    try {
      const saved = await saveMediaBlob(file, {
        kind: 'image',
        name: file.name,
        mimeType: file.type || 'image/png',
      });
      cb(saved.id);
    } catch {
      // ignore
    }
  };

  const updateQuestion = (qId: string, patch: Partial<ExamQuestion>) => {
    setExam((prev) => ({
      ...prev,
      questions: prev.questions.map((q) => (q.id === qId ? { ...q, ...patch } : q)),
    }));
  };

  const deleteQuestion = (qId: string) => {
    setExam((prev) => ({
      ...prev,
      questions: prev.questions.filter((q) => q.id !== qId),
    }));
  };

  const addQuestion = (type: ExamQuestionType) => {
    const q = createBlankQuestion(type);
    setExam((prev) => {
      const nextList = [...prev.questions, q];
      const nextPage = Math.ceil(nextList.length / PAGE_SIZE);
      setPage(nextPage);
      return { ...prev, questions: nextList };
    });
    setExpandedId(q.id);
  };

  const handleSave = async () => {
    setIsSaving(true);
    try {
      const saved = await saveExam({
        ...exam,
        title: exam.title.trim() || 'Untitled Exam',
      });
      onSaved(saved);
    } finally {
      setIsSaving(false);
    }
  };

  const renderQuestionFields = (
    q: ExamQuestion,
    onPatch: (patch: Partial<ExamQuestion>) => void,
    isSubQuestion = false
  ) => (
    <div className="space-y-3 pt-2">
      {/* Prompt & Prompt Image */}
      <div className="space-y-1.5">
        <div className="flex items-center justify-between gap-2">
          <label className="text-[11px] font-bold text-zinc-300">
            Prompt (Markdown &amp; KaTeX supported)
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() =>
                triggerImagePick((mediaId) => onPatch({ promptImageId: mediaId }))
              }
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-[11px] text-brand-300 hover:border-brand-500"
            >
              <ImageIcon className="w-3 h-3" />
              <span>{q.promptImageId ? 'Replace Image' : 'Add Image'}</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewQId((prev) => (prev === q.id ? null : q.id))}
              className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-[11px] text-zinc-300 hover:text-white"
            >
              <Eye className="w-3 h-3" />
              <span>Preview</span>
            </button>
          </div>
        </div>
        <textarea
          rows={2}
          value={q.prompt}
          onChange={(e) => onPatch({ prompt: e.target.value })}
          placeholder={
            q.type === 'fill_blank'
              ? 'Use {{answer1|synonym2}} inline for blanks...'
              : 'Type question prompt (supports $x^2$, **bold**, tables)...'
          }
          className="w-full p-2.5 rounded-xl bg-oled-bg border border-oled-border text-xs text-white focus:outline-none focus:border-brand-500"
        />
        {previewQId === q.id && (
          <div className="p-2.5 rounded-xl bg-oled-bg/80 border border-brand-500/30">
            <RichContent content={q.prompt} />
          </div>
        )}
        {q.promptImageId && (
          <div className="flex items-center gap-2 text-[11px] text-emerald-300">
            <span>Attached figure ✓</span>
            <button
              type="button"
              onClick={() => onPatch({ promptImageId: undefined })}
              className="text-rose-400 hover:underline"
            >
              Remove
            </button>
          </div>
        )}
      </div>

      {/* TYPE-SPECIFIC EDITORS */}
      {(q.type === 'mcq' ||
        q.type === 'multi_select' ||
        (q.type === 'audio_listening' && (q.audioSubType || 'mcq') === 'mcq')) && (
        <div className="space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-[11px] font-bold text-zinc-300">
              Options (click letter to toggle correct)
            </span>
            {q.type === 'multi_select' && (
              <select
                value={q.multiSelectGrading || 'partial'}
                onChange={(e) =>
                  onPatch({ multiSelectGrading: e.target.value as 'exact' | 'partial' })
                }
                className="px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-[11px] text-zinc-200"
              >
                <option value="partial">Partial Credit (Floor 0)</option>
                <option value="exact">Exact Match Only</option>
              </select>
            )}
          </div>
          {(q.options || []).map((opt, oIdx) => {
            const isCorrect =
              q.type === 'multi_select'
                ? (q.correctOptionIds || []).includes(opt.id)
                : q.correctOptionId === opt.id;

            const toggleCorrect = () => {
              if (q.type === 'multi_select') {
                const curr = q.correctOptionIds || [];
                const next = curr.includes(opt.id)
                  ? curr.filter((x) => x !== opt.id)
                  : [...curr, opt.id];
                onPatch({ correctOptionIds: next });
              } else {
                onPatch({ correctOptionId: opt.id });
              }
            };

            return (
              <div key={opt.id} className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={toggleCorrect}
                  className={`w-7 h-7 rounded-lg border text-xs font-bold shrink-0 flex items-center justify-center ${
                    isCorrect
                      ? 'bg-emerald-500 border-emerald-400 text-white'
                      : 'bg-oled-bg border-oled-border text-oled-muted'
                  }`}
                  title="Mark correct"
                >
                  {isCorrect ? <Check className="w-3.5 h-3.5" /> : String.fromCharCode(65 + oIdx)}
                </button>
                <input
                  type="text"
                  value={opt.text}
                  onChange={(e) =>
                    onPatch({
                      options: (q.options || []).map((o) =>
                        o.id === opt.id ? { ...o, text: e.target.value } : o
                      ),
                    })
                  }
                  placeholder={`Option ${String.fromCharCode(65 + oIdx)}`}
                  className="flex-1 px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
                />
                <button
                  type="button"
                  onClick={() =>
                    triggerImagePick((mediaId) =>
                      onPatch({
                        options: (q.options || []).map((o) =>
                          o.id === opt.id ? { ...o, imageMediaId: mediaId } : o
                        ),
                      })
                    )
                  }
                  className={`p-1.5 rounded-lg border text-xs ${
                    opt.imageMediaId
                      ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-300'
                      : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
                  }`}
                  title="Attach option image"
                >
                  <ImageIcon className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={() =>
                    onPatch({
                      options: (q.options || []).filter((o) => o.id !== opt.id),
                    })
                  }
                  className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15"
                  aria-label="Remove option"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            );
          })}
          <button
            type="button"
            onClick={() =>
              onPatch({
                options: [...(q.options || []), { id: uid('opt'), text: '' }],
              })
            }
            className="inline-flex items-center gap-1 text-xs text-brand-300 hover:text-brand-200 font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Option</span>
          </button>
        </div>
      )}

      {q.type === 'true_false' && (
        <div className="flex items-center gap-2">
          <span className="text-xs font-semibold text-zinc-300">Correct Answer:</span>
          {[true, false].map((val) => (
            <button
              key={String(val)}
              type="button"
              onClick={() => onPatch({ correctBoolean: val })}
              className={`px-3 py-1.5 rounded-xl text-xs font-bold border ${
                q.correctBoolean === val
                  ? 'bg-emerald-500/20 border-emerald-500 text-emerald-200'
                  : 'bg-oled-bg border-oled-border text-zinc-400'
              }`}
            >
              {val ? 'True' : 'False'}
            </button>
          ))}
        </div>
      )}

      {q.type === 'fill_blank' && (
        <p className="text-[11px] text-brand-300 bg-brand-500/10 border border-brand-500/20 rounded-lg px-2.5 py-1.5">
          Wrap expected answers inline using <code>{'{{answer}}'}</code> or synonyms{' '}
          <code>{'{{answer1|synonym2}}'}</code>. Grading automatically ignores case, punctuation, and Arabic/English diacritics.
        </p>
      )}

      {q.type === 'matching' && (
        <div className="space-y-2">
          <span className="text-[11px] font-bold text-zinc-300">Matching Pairs</span>
          {(q.matchingPairs || []).map((pair) => (
            <div key={pair.id} className="grid grid-cols-1 sm:grid-cols-[1fr_1fr_auto] gap-1.5">
              <input
                type="text"
                value={pair.left}
                onChange={(e) =>
                  onPatch({
                    matchingPairs: (q.matchingPairs || []).map((p) =>
                      p.id === pair.id ? { ...p, left: e.target.value } : p
                    ),
                  })
                }
                placeholder="Left prompt"
                className="px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
              />
              <input
                type="text"
                value={pair.right}
                onChange={(e) =>
                  onPatch({
                    matchingPairs: (q.matchingPairs || []).map((p) =>
                      p.id === pair.id ? { ...p, right: e.target.value } : p
                    ),
                  })
                }
                placeholder="Matching right definition"
                className="px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
              />
              <button
                type="button"
                onClick={() =>
                  onPatch({
                    matchingPairs: (q.matchingPairs || []).filter((p) => p.id !== pair.id),
                  })
                }
                className="p-1.5 text-rose-400 hover:bg-rose-500/15 rounded-lg"
                aria-label="Delete matching pair"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              onPatch({
                matchingPairs: [...(q.matchingPairs || []), { id: uid('pair'), left: '', right: '' }],
              })
            }
            className="inline-flex items-center gap-1 text-xs text-brand-300 font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Pair</span>
          </button>
        </div>
      )}

      {q.type === 'sequence' && (
        <div className="space-y-2">
          <span className="text-[11px] font-bold text-zinc-300">
            Items in Correct Order (shuffled automatically for students)
          </span>
          {(q.sequenceItems || []).map((item, sIdx) => (
            <div key={item.id} className="flex items-center gap-1.5">
              <span className="w-6 text-center text-xs font-bold text-brand-300">{sIdx + 1}.</span>
              <input
                type="text"
                value={item.text}
                onChange={(e) =>
                  onPatch({
                    sequenceItems: (q.sequenceItems || []).map((it) =>
                      it.id === item.id ? { ...it, text: e.target.value } : it
                    ),
                  })
                }
                className="flex-1 px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
              />
              <button
                type="button"
                onClick={() =>
                  onPatch({
                    sequenceItems: (q.sequenceItems || []).filter((it) => it.id !== item.id),
                  })
                }
                className="p-1.5 text-rose-400 hover:bg-rose-500/15 rounded-lg"
                aria-label="Delete step"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
          <button
            type="button"
            onClick={() =>
              onPatch({
                sequenceItems: [...(q.sequenceItems || []), { id: uid('seq'), text: '' }],
              })
            }
            className="inline-flex items-center gap-1 text-xs text-brand-300 font-semibold"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Add Step</span>
          </button>
        </div>
      )}

      {q.type === 'numeric' && (
        <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
          <input
            type="text"
            value={q.numericAnswer || ''}
            onChange={(e) => onPatch({ numericAnswer: e.target.value })}
            placeholder="Exact value (e.g. 9.81, 3/4, 6.02e23)"
            className="px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
          />
          <input
            type="number"
            step="0.001"
            min="0"
            value={q.numericTolerance ?? 0.01}
            onChange={(e) => onPatch({ numericTolerance: Math.max(0, Number(e.target.value) || 0) })}
            placeholder="Tolerance (±)"
            className="px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
          />
          <input
            type="text"
            value={q.numericUnit || ''}
            onChange={(e) => onPatch({ numericUnit: e.target.value })}
            placeholder="Unit label (optional, e.g. m/s)"
            className="px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
          />
        </div>
      )}

      {q.type === 'diagram_label' && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => triggerImagePick((mediaId) => onPatch({ diagramImageId: mediaId }))}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-500/20 border border-brand-500/40 text-brand-200 text-xs font-semibold"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>{q.diagramImageId ? 'Replace Diagram Image' : 'Upload Diagram Image'}</span>
            </button>
            <select
              value={q.diagramInputMode || 'typed'}
              onChange={(e) =>
                onPatch({ diagramInputMode: e.target.value as 'typed' | 'dropdown' })
              }
              className="px-2.5 py-1.5 rounded-xl bg-oled-bg border border-oled-border text-xs text-zinc-200"
            >
              <option value="typed">Student Input: Typed Label (with Synonyms)</option>
              <option value="dropdown">Student Input: Dropdown Word Bank</option>
            </select>
          </div>
          <DiagramLabeler
            imageMediaId={q.diagramImageId}
            pins={q.diagramPins || []}
            mode="edit"
            onChangePins={(nextPins) => onPatch({ diagramPins: nextPins })}
          />
        </div>
      )}

      {q.type === 'audio_listening' && (
        <div className="space-y-2.5 p-3 rounded-xl bg-oled-bg border border-oled-border">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-bold text-brand-300">Audio Clip &amp; Exam Rules</span>
            <div className="flex items-center gap-2">
              <select
                value={q.audioSubType || 'mcq'}
                onChange={(e) =>
                  onPatch({
                    audioSubType: e.target.value as 'mcq' | 'fill_blank' | 'short_answer',
                  })
                }
                className="px-2 py-1 rounded-lg bg-oled-card border border-oled-border text-xs text-white"
              >
                <option value="mcq">Paired with MCQ</option>
                <option value="fill_blank">Paired with Fill-in-Blank</option>
                <option value="short_answer">Paired with Short Answer</option>
              </select>
              <label className="inline-flex items-center gap-1 text-[11px] text-zinc-300">
                <span>Max Plays (0=∞):</span>
                <input
                  type="number"
                  min={0}
                  max={20}
                  value={q.maxAudioPlays ?? 2}
                  onChange={(e) => onPatch({ maxAudioPlays: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-14 px-2 py-1 rounded-lg bg-oled-card border border-oled-border text-xs text-white"
                />
              </label>
            </div>
          </div>
          <AudioCaptureControl
            defaultLabel="Listening Clip"
            compact
            onCaptured={(rec) => onPatch({ audioMediaId: rec.id })}
          />
          {q.audioMediaId && (
            <p className="text-[11px] text-emerald-300 font-semibold">
              Audio clip attached ✓ ({q.audioMediaId})
            </p>
          )}
        </div>
      )}

      {q.type === 'passage' && !isSubQuestion && (
        <div className="space-y-3 p-3 rounded-xl bg-oled-bg border border-oled-border">
          <input
            type="text"
            value={q.passageTitle || ''}
            onChange={(e) => onPatch({ passageTitle: e.target.value })}
            placeholder="Passage / Case Study Title"
            className="w-full px-2.5 py-1.5 rounded-lg bg-oled-card border border-oled-border text-xs font-bold text-white"
          />
          <textarea
            rows={4}
            value={q.passageContent || ''}
            onChange={(e) => onPatch({ passageContent: e.target.value })}
            placeholder="Passage text, Markdown data table, or KaTeX equations..."
            className="w-full p-2.5 rounded-lg bg-oled-card border border-oled-border text-xs text-white"
          />
          <button
            type="button"
            onClick={() => triggerImagePick((mediaId) => onPatch({ passageImageId: mediaId }))}
            className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-oled-card border border-oled-border text-[11px] text-brand-300"
          >
            <ImageIcon className="w-3.5 h-3.5" />
            <span>{q.passageImageId ? 'Replace Passage Graph/Image' : 'Attach Passage Graph/Image'}</span>
          </button>

          <div className="space-y-2 pt-2 border-t border-oled-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-bold text-white">
                Linked Sub-Questions ({(q.subQuestions || []).length})
              </span>
              <div className="flex flex-wrap gap-1">
                {(['mcq', 'true_false', 'fill_blank', 'numeric', 'short_answer'] as ExamQuestionType[]).map(
                  (subT) => (
                    <button
                      key={subT}
                      type="button"
                      onClick={() =>
                        onPatch({
                          subQuestions: [...(q.subQuestions || []), createBlankQuestion(subT)],
                        })
                      }
                      className="px-2 py-1 rounded-lg bg-brand-500/15 border border-brand-500/30 text-[10px] font-bold text-brand-200"
                    >
                      + {subT.replace('_', ' ')}
                    </button>
                  )
                )}
              </div>
            </div>

            {(q.subQuestions || []).map((sq, sqIdx) => (
              <div key={sq.id} className="p-2.5 rounded-xl bg-oled-card border border-oled-border space-y-2">
                <div className="flex items-center justify-between">
                  <span className="text-[11px] font-bold text-brand-300">
                    Sub-Q{sqIdx + 1} ({QUESTION_TYPE_LABELS[sq.type]})
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      onPatch({
                        subQuestions: (q.subQuestions || []).filter((x) => x.id !== sq.id),
                      })
                    }
                    className="p-1 text-rose-400 hover:bg-rose-500/15 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
                {renderQuestionFields(
                  sq,
                  (subPatch) =>
                    onPatch({
                      subQuestions: (q.subQuestions || []).map((x) =>
                        x.id === sq.id ? { ...x, ...subPatch } : x
                      ),
                    }),
                  true
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {(q.type === 'short_answer' ||
        q.type === 'scratchpad' ||
        (q.type === 'audio_listening' && q.audioSubType === 'short_answer')) && (
        <div className="space-y-1.5">
          <label className="text-[11px] font-bold text-zinc-300">
            Model Answer / Marking Rubric (for post-exam self-grading)
          </label>
          <textarea
            rows={2}
            value={q.modelAnswer || ''}
            onChange={(e) => onPatch({ modelAnswer: e.target.value })}
            placeholder="Enter the model answer or step-by-step derivation..."
            className="w-full p-2.5 rounded-xl bg-oled-bg border border-oled-border text-xs text-white"
          />
        </div>
      )}

      {/* Points, Tags & Explanation */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
        <label className="flex flex-col gap-1 text-[11px] text-zinc-400">
          <span>Points</span>
          <input
            type="number"
            min={0.5}
            step={0.5}
            value={q.points}
            onChange={(e) => onPatch({ points: Math.max(0.5, Number(e.target.value) || 1) })}
            className="px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
          />
        </label>
        <label className="flex flex-col gap-1 text-[11px] text-zinc-400 sm:col-span-2">
          <span>Topic Tags (comma-separated, used for analytics breakdown)</span>
          <input
            type="text"
            value={(q.tags || []).join(', ')}
            onChange={(e) =>
              onPatch({
                tags: e.target.value
                  .split(',')
                  .map((s) => s.trim())
                  .filter(Boolean),
              })
            }
            placeholder="e.g. Thermodynamics, Chapter 4"
            className="px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white"
          />
        </label>
      </div>

      <textarea
        rows={2}
        value={q.explanation || ''}
        onChange={(e) => onPatch({ explanation: e.target.value })}
        placeholder="Step-by-step explanation shown in Practice Mode & Post-Exam Review..."
        className="w-full p-2.5 rounded-xl bg-oled-bg border border-oled-border text-xs text-zinc-200"
      />
    </div>
  );

  return (
    <div className="h-full flex flex-col bg-oled-bg overflow-hidden">
      <input
        ref={hiddenImgInputRef}
        type="file"
        accept="image/*"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          e.target.value = '';
          if (f) void handleImageFileSelected(f);
        }}
      />

      {/* Top Builder Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-oled-border bg-oled-panel shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onCancel}
            className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl bg-oled-card border border-oled-border text-xs text-zinc-200 hover:text-white min-h-[36px]"
          >
            <ArrowLeft className="w-3.5 h-3.5" />
            <span>Back</span>
          </button>
          <h2 className="text-sm font-bold text-white truncate">
            Exam Builder · {exam.questions.length} Questions
          </h2>
        </div>

        <button
          type="button"
          disabled={isSaving}
          onClick={() => void handleSave()}
          data-testid="save_exam_builder_button"
          className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold shadow min-h-[38px]"
        >
          <Save className="w-3.5 h-3.5" />
          <span>{isSaving ? 'Saving...' : 'Save Exam'}</span>
        </button>
      </div>

      {/* Scrollable Editor Body */}
      <div className="flex-1 overflow-y-auto p-3 sm:p-5">
        <div className="max-w-4xl mx-auto space-y-4 pb-12">
          {/* Exam Metadata Card */}
          <div className="p-4 rounded-2xl bg-oled-panel border border-oled-border grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            <label className="flex flex-col gap-1 text-xs text-zinc-300 sm:col-span-2">
              <span className="font-semibold">Exam Title</span>
              <input
                type="text"
                value={exam.title}
                onChange={(e) => setExam((prev) => ({ ...prev, title: e.target.value }))}
                placeholder="e.g. AP Chemistry Midterm Past Paper"
                className="px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-sm text-white"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-zinc-300">
              <span className="font-semibold">Time Limit (mins)</span>
              <input
                type="number"
                min={1}
                max={360}
                value={exam.timeLimitMinutes}
                onChange={(e) =>
                  setExam((prev) => ({
                    ...prev,
                    timeLimitMinutes: Math.max(1, Number(e.target.value) || 30),
                  }))
                }
                className="px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-sm text-white"
              />
            </label>
            <label className="flex flex-col gap-1 text-xs text-zinc-300">
              <span className="font-semibold">Subject / Course</span>
              <input
                type="text"
                value={exam.subject || ''}
                onChange={(e) => setExam((prev) => ({ ...prev, subject: e.target.value }))}
                placeholder="e.g. Organic Chemistry"
                className="px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-sm text-white"
              />
            </label>
          </div>

          {/* Add Question Bar (All 12 Types) */}
          <div className="p-3.5 rounded-2xl bg-oled-panel border border-oled-border flex flex-wrap items-center gap-2">
            <select
              value={newType}
              onChange={(e) => setNewType(e.target.value as ExamQuestionType)}
              aria-label="Choose question type to add"
              className="flex-1 min-w-[200px] px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs font-semibold text-white min-h-[40px]"
            >
              {ALL_TYPES.map((t) => (
                <option key={t} value={t}>
                  {QUESTION_TYPE_LABELS[t]}
                </option>
              ))}
            </select>
            <button
              type="button"
              onClick={() => addQuestion(newType)}
              data-testid="add_exam_question_button"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold min-h-[40px]"
            >
              <Plus className="w-4 h-4" />
              <span>Add Question</span>
            </button>
          </div>

          {/* Paginated Question List (Max 20 items per page) */}
          <div className="space-y-2.5">
            {pageQuestions.map((q, localIdx) => {
              const globalIdx = (safePage - 1) * PAGE_SIZE + localIdx;
              const isExpanded = expandedId === q.id;

              return (
                <div
                  key={q.id}
                  className="rounded-2xl bg-oled-panel border border-oled-border overflow-hidden"
                >
                  <div
                    onClick={() => setExpandedId(isExpanded ? null : q.id)}
                    className="flex items-center justify-between gap-2 px-4 py-3 bg-oled-card/50 cursor-pointer hover:bg-oled-card transition"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span className="px-2 py-0.5 rounded-lg bg-brand-500/20 text-brand-300 text-xs font-bold shrink-0">
                        Q{globalIdx + 1}
                      </span>
                      <span className="px-2 py-0.5 rounded-md bg-oled-bg border border-oled-border text-[10px] font-semibold text-zinc-300 shrink-0">
                        {QUESTION_TYPE_LABELS[q.type]}
                      </span>
                      <span className="text-xs text-zinc-200 truncate">
                        {q.prompt || '(Untitled question)'}
                      </span>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          deleteQuestion(q.id);
                        }}
                        className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15"
                        aria-label={`Delete question ${globalIdx + 1}`}
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                      {isExpanded ? (
                        <ChevronUp className="w-4 h-4 text-oled-muted" />
                      ) : (
                        <ChevronDown className="w-4 h-4 text-oled-muted" />
                      )}
                    </div>
                  </div>

                  {isExpanded && (
                    <div className="px-4 pb-4 border-t border-oled-border">
                      {renderQuestionFields(q, (patch) => updateQuestion(q.id, patch))}
                    </div>
                  )}
                </div>
              );
            })}
          </div>

          {/* Pagination Bar */}
          {totalPages > 1 && (
            <div className="flex items-center justify-center gap-3 pt-2">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setPage((p) => Math.max(1, p - 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-oled-panel border border-oled-border text-xs text-zinc-200 disabled:opacity-40"
              >
                <ChevronLeft className="w-3.5 h-3.5" />
                <span>Prev 20</span>
              </button>
              <span className="text-xs text-oled-muted font-semibold">
                Page {safePage} / {totalPages} ({exam.questions.length} total)
              </span>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setPage((p) => Math.min(totalPages, p + 1))}
                className="inline-flex items-center gap-1 px-3 py-1.5 rounded-xl bg-oled-panel border border-oled-border text-xs text-zinc-200 disabled:opacity-40"
              >
                <span>Next 20</span>
                <ChevronRight className="w-3.5 h-3.5" />
              </button>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
