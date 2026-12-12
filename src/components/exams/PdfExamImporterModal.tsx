import React, { useCallback, useEffect, useRef, useState } from 'react';
import type { PDFDocumentProxy, PDFPageProxy, RenderTask } from 'pdfjs-dist';
import {
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Crop,
  FileText,
  Loader2,
  Plus,
  Scissors,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Exam, ExamOption, ExamQuestion, ExamQuestionType } from '../../types/exam';
import {
  PDF_EXAM_AUTO_PARSE_LIMIT,
  PDF_EXAM_DEFAULT_RANGE_SIZE,
  PDF_EXAM_MAX_RANGE_SPAN,
  extractPdfPagesWithLayout,
  loadPdfDocumentFromBlob,
  parseQuestionsFromPdfPages,
} from '../../utils/pdfExamParser';
import { cleanupPdfPageProxy, releasePdfCanvas } from '../../utils/pdfStreamLoader';
import { saveExam } from '../../db/examsStore';
import { saveMediaBlob } from '../../utils/mediaStore';
import { dataUrlToBlob } from '../../utils/flashcardMedia';
import { isAndroidNativeBridgeAvailable, openNativeFilePicker } from '../../utils/nativeBridge';
import { RichContent } from '../RichContent';
import { DiagramLabeler } from './DiagramLabeler';

interface PdfExamImporterModalProps {
  isOpen: boolean;
  onClose: () => void;
  onExamCreated: (exam: Exam) => void;
}

type SnipTarget = 'prompt' | 'diagram' | 'opt0' | 'opt1' | 'opt2' | 'opt3';

function makeOptId(i: number): string {
  return `opt-${Date.now()}-${i}-${Math.random().toString(36).slice(2, 5)}`;
}

export const PdfExamImporterModal: React.FC<PdfExamImporterModalProps> = ({
  isOpen,
  onClose,
  onExamCreated,
}) => {
  const [mode, setMode] = useState<'auto' | 'snip'>('auto');
  const [pdfTitle, setPdfTitle] = useState<string>('');
  const [pdfDoc, setPdfDoc] = useState<PDFDocumentProxy | null>(null);
  const [numPages, setNumPages] = useState<number>(0);
  const [currentPage, setCurrentPage] = useState<number>(1);
  const [isLoadingPdf, setIsLoadingPdf] = useState<boolean>(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [questions, setQuestions] = useState<ExamQuestion[]>([]);
  const [detectedKeyCount, setDetectedKeyCount] = useState<number>(0);
  const [isSaving, setIsSaving] = useState<boolean>(false);

  // Page-range guard for large PDFs (> 50 pages) so textbooks never auto-parse all 1,800+ pages
  const [rangeStartPage, setRangeStartPage] = useState<number>(1);
  const [rangeEndPage, setRangeEndPage] = useState<number>(PDF_EXAM_DEFAULT_RANGE_SIZE);
  const [awaitingRangeSelection, setAwaitingRangeSelection] = useState<boolean>(false);
  const [isParsingRange, setIsParsingRange] = useState<boolean>(false);

  // Mode B: Visual Snip-to-Question draft state
  const [snipTarget, setSnipTarget] = useState<SnipTarget>('prompt');
  const [snipQType, setSnipQType] = useState<ExamQuestionType>('mcq');
  const [snipPrompt, setSnipPrompt] = useState<string>('');
  const [snipPromptImgId, setSnipPromptImgId] = useState<string | undefined>(undefined);
  const [snipDiagramImgId, setSnipDiagramImgId] = useState<string | undefined>(undefined);
  const [snipDiagramPins, setSnipDiagramPins] = useState<ExamQuestion['diagramPins']>([]);
  const [snipOptions, setSnipOptions] = useState<ExamOption[]>(() => [
    { id: makeOptId(0), text: 'Option A' },
    { id: makeOptId(1), text: 'Option B' },
    { id: makeOptId(2), text: 'Option C' },
    { id: makeOptId(3), text: 'Option D' },
  ]);
  const [snipCorrectOptIdx, setSnipCorrectOptIdx] = useState<number>(0);
  const [snipNumericAnswer, setSnipNumericAnswer] = useState<string>('');
  const [snipModelAnswer, setSnipModelAnswer] = useState<string>('');

  // High-DPI PDF Canvas & drag selection rectangle
  const pdfCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const renderTaskRef = useRef<RenderTask | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [dragBox, setDragBox] = useState<{
    startX: number;
    startY: number;
    currX: number;
    currY: number;
  } | null>(null);
  const [isDraggingSnip, setIsDraggingSnip] = useState<boolean>(false);

  // Cleanup pdfDoc on unmount
  useEffect(() => {
    return () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
      }
      if (pdfDoc) {
        const closable = pdfDoc as PDFDocumentProxy & { destroy?: () => Promise<void> };
        void (closable.destroy ? closable.destroy() : pdfDoc.cleanup());
      }
    };
  }, [pdfDoc]);

  // Render active PDF page onto high-DPI canvas and clean up PDFPageProxy / GPU textures
  useEffect(() => {
    if (!isOpen || !pdfDoc || !pdfCanvasRef.current) return;
    let cancelled = false;
    let activePage: PDFPageProxy | null = null;

    const renderPage = async () => {
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
      try {
        const page = await pdfDoc.getPage(currentPage);
        if (cancelled) {
          cleanupPdfPageProxy(page);
          return;
        }
        activePage = page;
        const viewport = page.getViewport({ scale: 1.5 });
        const canvas = pdfCanvasRef.current;
        if (!canvas) return;
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        canvas.width = Math.max(1, Math.floor(viewport.width));
        canvas.height = Math.max(1, Math.floor(viewport.height));

        const task = page.render({
          canvasContext: ctx,
          viewport,
          canvas,
        });
        renderTaskRef.current = task;
        await task.promise;
        renderTaskRef.current = null;
        cleanupPdfPageProxy(page);
        activePage = null;
      } catch (err) {
        if (!cancelled && (err as { name?: string })?.name !== 'RenderingCancelledException') {
          console.warn('PDF render error:', err);
        }
      }
    };

    void renderPage();
    return () => {
      cancelled = true;
      if (renderTaskRef.current) {
        try {
          renderTaskRef.current.cancel();
        } catch {
          // ignore
        }
        renderTaskRef.current = null;
      }
      if (activePage) {
        cleanupPdfPageProxy(activePage);
        activePage = null;
      }
      releasePdfCanvas(pdfCanvasRef.current);
    };
  }, [isOpen, pdfDoc, currentPage]);

  const parseSelectedPageRange = useCallback(
    async (doc: PDFDocumentProxy, startInput: number, endInput: number) => {
      const safeStart = Math.max(1, Math.min(doc.numPages, Math.floor(startInput || 1)));
      const clampedEnd = Math.max(
        safeStart,
        Math.min(doc.numPages, Math.floor(endInput || safeStart), safeStart + PDF_EXAM_MAX_RANGE_SPAN - 1)
      );
      setRangeStartPage(safeStart);
      setRangeEndPage(clampedEnd);
      setErrorMsg(null);
      setIsParsingRange(true);
      setStatusMessage(
        `Extracting text & answer key from pages ${safeStart}–${clampedEnd} of ${doc.numPages}...`
      );

      try {
        const pages = await extractPdfPagesWithLayout(doc, {
          startPage: safeStart,
          endPage: clampedEnd,
          maxPages: PDF_EXAM_MAX_RANGE_SPAN,
        });
        const parsed = parseQuestionsFromPdfPages(pages);
        setQuestions(parsed.questions);
        setDetectedKeyCount(parsed.detectedAnswerKeyCount);
        setAwaitingRangeSelection(false);
        setCurrentPage(safeStart);

        if (parsed.questions.length === 0) {
          setMode('snip');
          setStatusMessage(
            `No selectable questions found on pages ${safeStart}–${clampedEnd}. Try another range or use the Visual Snip-to-Question Cropper!`
          );
        } else {
          setMode('auto');
          setStatusMessage(
            `Parsed pages ${safeStart}–${clampedEnd}: detected ${parsed.questions.length} question(s)${
              parsed.detectedAnswerKeyCount > 0
                ? ` and matched ${parsed.detectedAnswerKeyCount} Answer Key item(s)`
                : ''
            }.`
          );
        }
      } catch (err) {
        setErrorMsg((err as Error)?.message || 'Failed to parse selected PDF pages.');
        setStatusMessage(null);
      } finally {
        setIsParsingRange(false);
      }
    },
    []
  );

  const handleLoadPdfFile = useCallback(
    async (file: File) => {
      setErrorMsg(null);
      setStatusMessage('Opening PDF stream locally (100% offline)...');
      setIsLoadingPdf(true);
      setAwaitingRangeSelection(false);
      setQuestions([]);
      setDetectedKeyCount(0);
      try {
        const doc = await loadPdfDocumentFromBlob(file);
        setPdfDoc((prev) => {
          if (prev) {
            const closable = prev as PDFDocumentProxy & { destroy?: () => Promise<void> };
            void (closable.destroy ? closable.destroy() : prev.cleanup());
          }
          return doc;
        });
        setNumPages(doc.numPages);
        setCurrentPage(1);
        setPdfTitle(file.name.replace(/\.pdf$/i, '').trim() || 'PDF Past Paper Exam');

        if (doc.numPages > PDF_EXAM_AUTO_PARSE_LIMIT) {
          // Guard against full-textbook OOM: never auto-loop through > 50 pages
          const defaultEnd = Math.min(doc.numPages, PDF_EXAM_DEFAULT_RANGE_SIZE);
          setRangeStartPage(1);
          setRangeEndPage(defaultEnd);
          setAwaitingRangeSelection(true);
          setMode('auto');
          setStatusMessage(
            `Large PDF detected (${doc.numPages} pages). Select a page range (up to ${PDF_EXAM_MAX_RANGE_SPAN} pages at a time) to extract exam questions safely, or switch to Visual Snip Cropper.`
          );
          return;
        }

        await parseSelectedPageRange(doc, 1, doc.numPages);
      } catch (err) {
        setErrorMsg((err as Error)?.message || 'Failed to parse PDF file.');
        setStatusMessage(null);
      } finally {
        setIsLoadingPdf(false);
      }
    },
    [parseSelectedPageRange]
  );

  const triggerPickPdf = async () => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker('.pdf,application/pdf');
        if (picked) {
          await handleLoadPdfFile(picked);
        }
        return;
      } catch {
        // fall through to standard file input
      }
    }
    fileInputRef.current?.click();
  };

  // Drag-to-Snip Cropper handlers on PDF Canvas
  const getCanvasPoint = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = pdfCanvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: Math.max(0, Math.min(rect.width, e.clientX - rect.left)),
      y: Math.max(0, Math.min(rect.height, e.clientY - rect.top)),
    };
  };

  const handleSnipPointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (mode !== 'snip' || !pdfDoc) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    const pt = getCanvasPoint(e);
    setDragBox({ startX: pt.x, startY: pt.y, currX: pt.x, currY: pt.y });
    setIsDraggingSnip(true);
  };

  const handleSnipPointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDraggingSnip || !dragBox) return;
    e.preventDefault();
    const pt = getCanvasPoint(e);
    setDragBox((prev) => (prev ? { ...prev, currX: pt.x, currY: pt.y } : null));
  };

  const handleSnipPointerUp = async (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!isDraggingSnip || !dragBox || !pdfCanvasRef.current) return;
    e.preventDefault();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // ignore
    }
    setIsDraggingSnip(false);

    const canvas = pdfCanvasRef.current;
    const rect = canvas.getBoundingClientRect();
    const left = Math.min(dragBox.startX, dragBox.currX);
    const top = Math.min(dragBox.startY, dragBox.currY);
    const w = Math.abs(dragBox.currX - dragBox.startX);
    const h = Math.abs(dragBox.currY - dragBox.startY);
    setDragBox(null);

    if (w < 16 || h < 16 || rect.width <= 0 || rect.height <= 0) return;

    const scaleX = canvas.width / rect.width;
    const scaleY = canvas.height / rect.height;
    const sx = Math.floor(left * scaleX);
    const sy = Math.floor(top * scaleY);
    const sw = Math.max(1, Math.floor(w * scaleX));
    const sh = Math.max(1, Math.floor(h * scaleY));

    const cropCanvas = document.createElement('canvas');
    cropCanvas.width = sw;
    cropCanvas.height = sh;
    const cctx = cropCanvas.getContext('2d');
    if (!cctx) return;
    cctx.drawImage(canvas, sx, sy, sw, sh, 0, 0, sw, sh);

    try {
      const dataUrl = cropCanvas.toDataURL('image/png');
      const blob = dataUrlToBlob(dataUrl);
      const saved = await saveMediaBlob(blob, {
        kind: 'image',
        name: `pdf-snip-p${currentPage}-${Date.now()}.png`,
        mimeType: 'image/png',
      });

      if (snipTarget === 'prompt') {
        setSnipPromptImgId(saved.id);
        setStatusMessage(`Attached Page ${currentPage} crop as Question Prompt image.`);
      } else if (snipTarget === 'diagram') {
        setSnipDiagramImgId(saved.id);
        setSnipQType('diagram_label');
        setStatusMessage(`Attached Page ${currentPage} crop as Diagram Labeling base image.`);
      } else {
        const optIdx = Number(snipTarget.replace('opt', ''));
        setSnipOptions((prev) =>
          prev.map((o, idx) => (idx === optIdx ? { ...o, imageMediaId: saved.id } : o))
        );
        setStatusMessage(`Attached crop to Option ${String.fromCharCode(65 + optIdx)}.`);
      }
    } catch (err) {
      setErrorMsg((err as Error)?.message || 'Failed to crop PDF region.');
    }
  };

  const handleAddSnippedQuestion = () => {
    const newId = `q-snip-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let created: ExamQuestion;

    if (snipQType === 'mcq') {
      const opts = snipOptions.map((o, i) => ({
        ...o,
        id: makeOptId(i),
      }));
      created = {
        id: newId,
        type: 'mcq',
        prompt: snipPrompt.trim() || `Refer to the figure from Page ${currentPage}:`,
        promptImageId: snipPromptImgId,
        options: opts,
        correctOptionId: opts[snipCorrectOptIdx]?.id || opts[0].id,
        points: 1,
        tags: [`Page ${currentPage}`, 'PDF Snip'],
      };
    } else if (snipQType === 'numeric') {
      created = {
        id: newId,
        type: 'numeric',
        prompt: snipPrompt.trim() || `Calculate the value shown in Page ${currentPage}:`,
        promptImageId: snipPromptImgId,
        numericAnswer: snipNumericAnswer.trim(),
        numericTolerance: 0.01,
        stripNumericUnits: true,
        points: 1,
        tags: [`Page ${currentPage}`, 'PDF Snip'],
      };
    } else if (snipQType === 'diagram_label') {
      created = {
        id: newId,
        type: 'diagram_label',
        prompt: snipPrompt.trim() || `Label the numbered regions on the diagram (Page ${currentPage}):`,
        diagramImageId: snipDiagramImgId || snipPromptImgId,
        diagramPins: snipDiagramPins || [],
        diagramInputMode: 'typed',
        points: Math.max(1, (snipDiagramPins || []).length),
        tags: [`Page ${currentPage}`, 'Diagram'],
      };
    } else {
      created = {
        id: newId,
        type: snipQType === 'scratchpad' ? 'scratchpad' : 'short_answer',
        prompt: snipPrompt.trim() || `Solve the problem from Page ${currentPage}:`,
        promptImageId: snipPromptImgId,
        modelAnswer: snipModelAnswer.trim(),
        enableScratchpad: true,
        points: 2,
        tags: [`Page ${currentPage}`, 'PDF Snip'],
      };
    }

    setQuestions((prev) => [...prev, created]);
    // Reset snip draft for quick next snip
    setSnipPrompt('');
    setSnipPromptImgId(undefined);
    setSnipDiagramImgId(undefined);
    setSnipDiagramPins([]);
    setSnipNumericAnswer('');
    setSnipModelAnswer('');
    setSnipOptions([
      { id: makeOptId(0), text: 'Option A' },
      { id: makeOptId(1), text: 'Option B' },
      { id: makeOptId(2), text: 'Option C' },
      { id: makeOptId(3), text: 'Option D' },
    ]);
    setStatusMessage(`Added Question #${questions.length + 1} from Page ${currentPage}!`);
  };

  const handleSaveExam = async () => {
    if (questions.length === 0) {
      setErrorMsg('Add or parse at least one question before saving the exam.');
      return;
    }
    setIsSaving(true);
    try {
      const now = Date.now();
      const exam: Exam = {
        id: `exam-pdf-${now}-${Math.random().toString(36).slice(2, 6)}`,
        title: pdfTitle.trim() || 'Imported PDF Exam',
        description: `Offline PDF exam (${questions.length} questions, ${numPages} pages).`,
        timeLimitMinutes: Math.max(10, Math.ceil(questions.length * 2)),
        defaultMode: 'practice',
        questions,
        createdAt: now,
        updatedAt: now,
      };
      const saved = await saveExam(exam);
      onExamCreated(saved);
      onClose();
    } catch (err) {
      setErrorMsg((err as Error)?.message || 'Failed to save exam.');
    } finally {
      setIsSaving(false);
    }
  };

  if (!isOpen) return null;

  return (
    <div className="fixed inset-0 z-50 bg-black/80 backdrop-blur-sm flex items-center justify-center p-2 sm:p-4">
      <div className="w-full max-w-6xl h-[94dvh] bg-oled-panel border border-oled-border rounded-2xl shadow-2xl flex flex-col overflow-hidden">
        {/* Header */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-3 border-b border-oled-border bg-oled-card/80">
          <div className="flex items-center gap-2 min-w-0">
            <FileText className="w-5 h-5 text-brand-400 shrink-0" />
            <div className="min-w-0">
              <h2 className="text-sm sm:text-base font-bold text-white truncate">
                Import PDF as Interactive Exam (100% Offline)
              </h2>
              <p className="text-[11px] text-oled-muted">
                Auto-parse digital papers &amp; answer keys, or visually snip graphs/equations from scanned PDFs
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <input
              ref={fileInputRef}
              type="file"
              accept=".pdf,application/pdf"
              className="hidden"
              onChange={(e) => {
                const f = e.target.files?.[0];
                e.target.value = '';
                if (f) void handleLoadPdfFile(f);
              }}
            />
            <button
              type="button"
              onClick={() => void triggerPickPdf()}
              data-testid="pdf_exam_choose_file_button"
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-500/20 hover:bg-brand-500/30 border border-brand-500/40 text-brand-200 text-xs font-semibold min-h-[36px]"
            >
              <Upload className="w-3.5 h-3.5" />
              <span>{pdfDoc ? 'Switch PDF' : 'Choose PDF'}</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close PDF Exam Importer"
              className="p-2 rounded-xl text-oled-muted hover:text-white hover:bg-oled-hover min-h-[36px] min-w-[36px] flex items-center justify-center"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Mode Switcher + Exam Title */}
        {pdfDoc && (
          <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-2 border-b border-oled-border bg-oled-bg/60">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setMode('auto')}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition min-h-[36px] ${
                  mode === 'auto'
                    ? 'bg-brand-500 text-white'
                    : 'bg-oled-card border border-oled-border text-zinc-300 hover:text-white'
                }`}
              >
                <Sparkles className="w-3.5 h-3.5" />
                <span>Mode A: Auto-Parsed ({questions.length})</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('snip')}
                data-testid="pdf_snip_mode_button"
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition min-h-[36px] ${
                  mode === 'snip'
                    ? 'bg-accent-500 text-white'
                    : 'bg-oled-card border border-oled-border text-zinc-300 hover:text-white'
                }`}
              >
                <Scissors className="w-3.5 h-3.5" />
                <span>Mode B: Visual Snip Cropper</span>
              </button>
            </div>

            <div className="flex items-center gap-2 flex-1 max-w-md">
              <input
                type="text"
                value={pdfTitle}
                onChange={(e) => setPdfTitle(e.target.value)}
                placeholder="Exam Title..."
                className="flex-1 px-3 py-1.5 rounded-xl bg-oled-card border border-oled-border text-xs text-white focus:outline-none focus:border-brand-500"
              />
              <button
                type="button"
                disabled={isSaving || questions.length === 0}
                onClick={() => void handleSaveExam()}
                data-testid="pdf_exam_save_button"
                className="inline-flex items-center gap-1.5 px-3.5 py-1.5 rounded-xl bg-emerald-500 hover:bg-emerald-600 text-white text-xs font-bold disabled:opacity-40 min-h-[36px] shrink-0"
              >
                {isSaving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <CheckCircle2 className="w-3.5 h-3.5" />}
                <span>Save Exam ({questions.length})</span>
              </button>
            </div>
          </div>
        )}

        {(statusMessage || errorMsg) && (
          <div
            className={`px-4 py-2 text-xs border-b border-oled-border ${
              errorMsg ? 'bg-rose-500/10 text-rose-300' : 'bg-brand-500/10 text-brand-200'
            }`}
          >
            {errorMsg || statusMessage}
            {detectedKeyCount > 0 && !errorMsg && (
              <span className="ml-2 px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 text-[10px] font-bold">
                Answer Key Auto-Matched ({detectedKeyCount})
              </span>
            )}
          </div>
        )}

        {/* Large-PDF Page-Range Selector Guard (> 50 pages) */}
        {pdfDoc && numPages > PDF_EXAM_AUTO_PARSE_LIMIT && (
          <div
            data-testid="pdf_exam_page_range_bar"
            className={`px-4 py-2.5 border-b border-oled-border flex flex-wrap items-center justify-between gap-2 text-xs ${
              awaitingRangeSelection
                ? 'bg-amber-500/15 text-amber-100'
                : 'bg-oled-panel/70 text-zinc-200'
            }`}
          >
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-bold text-amber-300">
                Large PDF ({numPages} pages) · Page Range:
              </span>
              <label className="inline-flex items-center gap-1">
                <span className="text-[11px] text-oled-muted">From</span>
                <input
                  type="number"
                  min={1}
                  max={numPages}
                  value={rangeStartPage}
                  onChange={(e) => {
                    const nextStart = Math.max(
                      1,
                      Math.min(numPages, parseInt(e.target.value, 10) || 1)
                    );
                    setRangeStartPage(nextStart);
                    if (rangeEndPage < nextStart) {
                      setRangeEndPage(
                        Math.min(numPages, nextStart + PDF_EXAM_DEFAULT_RANGE_SIZE - 1)
                      );
                    } else if (rangeEndPage - nextStart + 1 > PDF_EXAM_MAX_RANGE_SPAN) {
                      setRangeEndPage(Math.min(numPages, nextStart + PDF_EXAM_MAX_RANGE_SPAN - 1));
                    }
                  }}
                  data-testid="pdf_exam_range_start_input"
                  className="w-16 px-2 py-1 rounded-lg bg-oled-card border border-oled-border text-xs font-mono text-white text-center"
                />
              </label>
              <label className="inline-flex items-center gap-1">
                <span className="text-[11px] text-oled-muted">To</span>
                <input
                  type="number"
                  min={rangeStartPage}
                  max={Math.min(numPages, rangeStartPage + PDF_EXAM_MAX_RANGE_SPAN - 1)}
                  value={rangeEndPage}
                  onChange={(e) => {
                    const raw = parseInt(e.target.value, 10) || rangeStartPage;
                    const clamped = Math.max(
                      rangeStartPage,
                      Math.min(numPages, raw, rangeStartPage + PDF_EXAM_MAX_RANGE_SPAN - 1)
                    );
                    setRangeEndPage(clamped);
                  }}
                  data-testid="pdf_exam_range_end_input"
                  className="w-16 px-2 py-1 rounded-lg bg-oled-card border border-oled-border text-xs font-mono text-white text-center"
                />
              </label>
              <span className="text-[10px] text-oled-muted">
                (max {PDF_EXAM_MAX_RANGE_SPAN} pages per parse)
              </span>
            </div>

            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={isParsingRange}
                onClick={() => {
                  const end = Math.min(numPages, currentPage + PDF_EXAM_DEFAULT_RANGE_SIZE - 1);
                  setRangeStartPage(currentPage);
                  setRangeEndPage(end);
                }}
                className="px-2.5 py-1 rounded-lg bg-oled-card border border-oled-border text-[11px] text-zinc-200 hover:text-white disabled:opacity-40"
              >
                Use Current Page ({currentPage}–
                {Math.min(numPages, currentPage + PDF_EXAM_DEFAULT_RANGE_SIZE - 1)})
              </button>
              <button
                type="button"
                disabled={isParsingRange}
                onClick={() => void parseSelectedPageRange(pdfDoc, rangeStartPage, rangeEndPage)}
                data-testid="pdf_exam_parse_range_button"
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold disabled:opacity-40 min-h-[32px]"
              >
                {isParsingRange ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>
                  {isParsingRange
                    ? 'Parsing...'
                    : `Parse Pages ${rangeStartPage}–${rangeEndPage}`}
                </span>
              </button>
            </div>
          </div>
        )}

        {/* Body */}
        {!pdfDoc ? (
          <div className="flex-1 flex flex-col items-center justify-center p-6 text-center space-y-4">
            {isLoadingPdf ? (
              <>
                <Loader2 className="w-10 h-10 text-brand-400 animate-spin" />
                <p className="text-sm font-semibold text-white">Parsing PDF offline...</p>
              </>
            ) : (
              <>
                <div className="w-16 h-16 rounded-2xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400">
                  <FileText className="w-8 h-8" />
                </div>
                <div className="max-w-md space-y-1">
                  <h3 className="text-base font-bold text-white">
                    Turn Any Past Paper or Worksheet PDF into an Interactive Exam
                  </h3>
                  <p className="text-xs text-oled-muted leading-relaxed">
                    Digital PDFs are auto-parsed for numbered questions, A–D choices, blanks, and trailing Answer Keys. Scanned PDFs &amp; graphs use the high-DPI Drag-to-Snip Cropper.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void triggerPickPdf()}
                  className="inline-flex items-center gap-2 px-5 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-sm font-bold shadow-lg min-h-[44px]"
                >
                  <Upload className="w-4 h-4" />
                  <span>Select PDF Past Paper</span>
                </button>
              </>
            )}
          </div>
        ) : (
          <div className="flex-1 min-h-0 grid grid-cols-1 lg:grid-cols-2 divide-y lg:divide-y-0 lg:divide-x divide-oled-border overflow-hidden">
            {/* LEFT PANE: High-DPI PDF Canvas (+ Drag-to-Snip Overlay in Mode B) */}
            <div className="flex flex-col min-h-0 bg-oled-bg overflow-hidden">
              <div className="flex items-center justify-between px-3 py-2 border-b border-oled-border bg-oled-panel/70">
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={currentPage <= 1}
                    onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                    className="p-1.5 rounded-lg bg-oled-card border border-oled-border text-zinc-200 disabled:opacity-40"
                    aria-label="Previous PDF page"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <span className="text-xs font-semibold text-white px-2">
                    Page {currentPage} / {numPages}
                  </span>
                  <button
                    type="button"
                    disabled={currentPage >= numPages}
                    onClick={() => setCurrentPage((p) => Math.min(numPages, p + 1))}
                    className="p-1.5 rounded-lg bg-oled-card border border-oled-border text-zinc-200 disabled:opacity-40"
                    aria-label="Next PDF page"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>

                {mode === 'snip' && (
                  <span className="inline-flex items-center gap-1 text-[11px] text-accent-300 font-semibold">
                    <Crop className="w-3.5 h-3.5" />
                    <span>Drag box on page to snip</span>
                  </span>
                )}
              </div>

              <div className="flex-1 overflow-auto p-3 flex justify-center items-start">
                <div className="relative inline-block shadow-xl rounded-lg overflow-hidden bg-white">
                  <canvas
                    ref={pdfCanvasRef}
                    onPointerDown={handleSnipPointerDown}
                    onPointerMove={handleSnipPointerMove}
                    onPointerUp={(e) => void handleSnipPointerUp(e)}
                    style={{
                      touchAction: mode === 'snip' ? 'none' : 'auto',
                      maxWidth: '100%',
                      height: 'auto',
                    }}
                    className={mode === 'snip' ? 'cursor-crosshair block' : 'block'}
                  />
                  {dragBox && (
                    <div
                      className="pointer-events-none absolute border-2 border-accent-400 bg-accent-500/20 rounded"
                      style={{
                        left: `${Math.min(dragBox.startX, dragBox.currX)}px`,
                        top: `${Math.min(dragBox.startY, dragBox.currY)}px`,
                        width: `${Math.abs(dragBox.currX - dragBox.startX)}px`,
                        height: `${Math.abs(dragBox.currY - dragBox.startY)}px`,
                      }}
                    />
                  )}
                </div>
              </div>
            </div>

            {/* RIGHT PANE: Mode A Parsed Questions List OR Mode B Snip Builder */}
            <div className="flex flex-col min-h-0 overflow-y-auto p-3 sm:p-4 space-y-3 bg-oled-panel">
              {mode === 'auto' ? (
                <>
                  {questions.length === 0 ? (
                    <div className="py-12 text-center space-y-2">
                      <p className="text-sm font-semibold text-white">
                        No structured questions were auto-detected.
                      </p>
                      <p className="text-xs text-oled-muted">
                        Switch to <strong>Mode B: Visual Snip Cropper</strong> to crop questions directly from the PDF page.
                      </p>
                    </div>
                  ) : (
                    questions.map((q, qIdx) => (
                      <div
                        key={q.id}
                        className="p-3 rounded-xl bg-oled-card border border-oled-border space-y-2"
                      >
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-xs font-bold text-brand-300">
                            Q{qIdx + 1} · {q.type.toUpperCase()}
                          </span>
                          <button
                            type="button"
                            onClick={() =>
                              setQuestions((prev) => prev.filter((item) => item.id !== q.id))
                            }
                            className="p-1 rounded-lg text-rose-400 hover:bg-rose-500/15"
                            aria-label={`Remove parsed question ${qIdx + 1}`}
                          >
                            <Trash2 className="w-3.5 h-3.5" />
                          </button>
                        </div>

                        <textarea
                          rows={2}
                          value={q.prompt}
                          onChange={(e) =>
                            setQuestions((prev) =>
                              prev.map((item) =>
                                item.id === q.id ? { ...item, prompt: e.target.value } : item
                              )
                            )
                          }
                          className="w-full px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white focus:outline-none focus:border-brand-500"
                        />

                        {q.promptImageId && (
                          <RichContent content={`![Prompt](media://${q.promptImageId})`} compact />
                        )}

                        {q.type === 'mcq' && q.options && (
                          <div className="space-y-1">
                            {q.options.map((opt, oIdx) => {
                              const isCorrect = q.correctOptionId === opt.id;
                              return (
                                <div key={opt.id} className="flex items-center gap-1.5">
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setQuestions((prev) =>
                                        prev.map((item) =>
                                          item.id === q.id
                                            ? { ...item, correctOptionId: opt.id }
                                            : item
                                        )
                                      )
                                    }
                                    className={`w-6 h-6 rounded-full text-[11px] font-bold shrink-0 border ${
                                      isCorrect
                                        ? 'bg-emerald-500 border-emerald-400 text-white'
                                        : 'bg-oled-bg border-oled-border text-oled-muted'
                                    }`}
                                    title="Mark as correct answer"
                                  >
                                    {String.fromCharCode(65 + oIdx)}
                                  </button>
                                  <input
                                    type="text"
                                    value={opt.text}
                                    onChange={(e) =>
                                      setQuestions((prev) =>
                                        prev.map((item) =>
                                          item.id === q.id
                                            ? {
                                                ...item,
                                                options: (item.options || []).map((oo) =>
                                                  oo.id === opt.id
                                                    ? { ...oo, text: e.target.value }
                                                    : oo
                                                ),
                                              }
                                            : item
                                        )
                                      )
                                    }
                                    className="flex-1 px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-xs text-zinc-200"
                                  />
                                </div>
                              );
                            })}
                          </div>
                        )}

                        {q.type === 'true_false' && (
                          <div className="flex items-center gap-2">
                            <span className="text-[11px] text-oled-muted">Correct:</span>
                            {[true, false].map((val) => (
                              <button
                                key={String(val)}
                                type="button"
                                onClick={() =>
                                  setQuestions((prev) =>
                                    prev.map((item) =>
                                      item.id === q.id ? { ...item, correctBoolean: val } : item
                                    )
                                  )
                                }
                                className={`px-2.5 py-1 rounded-lg text-xs font-semibold border ${
                                  q.correctBoolean === val
                                    ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                                    : 'bg-oled-bg border-oled-border text-zinc-400'
                                }`}
                              >
                                {val ? 'True' : 'False'}
                              </button>
                            ))}
                          </div>
                        )}

                        {q.type === 'numeric' && (
                          <input
                            type="text"
                            value={q.numericAnswer || ''}
                            onChange={(e) =>
                              setQuestions((prev) =>
                                prev.map((item) =>
                                  item.id === q.id
                                    ? { ...item, numericAnswer: e.target.value }
                                    : item
                                )
                              )
                            }
                            placeholder="Expected numeric answer (e.g. 9.81 or 3/4)"
                            className="w-full px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-emerald-300"
                          />
                        )}

                        {q.type === 'matching' && q.matchingPairs && (
                          <div className="space-y-1">
                            {q.matchingPairs.map((pair) => (
                              <div key={pair.id} className="grid grid-cols-2 gap-1.5">
                                <input
                                  type="text"
                                  value={pair.left}
                                  onChange={(e) =>
                                    setQuestions((prev) =>
                                      prev.map((item) =>
                                        item.id === q.id
                                          ? {
                                              ...item,
                                              matchingPairs: (item.matchingPairs || []).map((p) =>
                                                p.id === pair.id
                                                  ? { ...p, left: e.target.value }
                                                  : p
                                              ),
                                            }
                                          : item
                                      )
                                    )
                                  }
                                  className="px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-xs text-zinc-200"
                                />
                                <input
                                  type="text"
                                  value={pair.right}
                                  onChange={(e) =>
                                    setQuestions((prev) =>
                                      prev.map((item) =>
                                        item.id === q.id
                                          ? {
                                              ...item,
                                              matchingPairs: (item.matchingPairs || []).map((p) =>
                                                p.id === pair.id
                                                  ? { ...p, right: e.target.value }
                                                  : p
                                              ),
                                            }
                                          : item
                                      )
                                    )
                                  }
                                  className="px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-xs text-emerald-300"
                                />
                              </div>
                            ))}
                          </div>
                        )}

                        {q.type === 'sequence' && q.sequenceItems && (
                          <div className="space-y-1">
                            {q.sequenceItems.map((seqItem, sIdx) => (
                              <div key={seqItem.id} className="flex items-center gap-1.5">
                                <span className="w-5 h-5 rounded-md bg-brand-500/20 border border-brand-500/40 text-[10px] font-bold text-brand-300 flex items-center justify-center shrink-0">
                                  {sIdx + 1}
                                </span>
                                <input
                                  type="text"
                                  value={seqItem.text}
                                  onChange={(e) =>
                                    setQuestions((prev) =>
                                      prev.map((item) =>
                                        item.id === q.id
                                          ? {
                                              ...item,
                                              sequenceItems: (item.sequenceItems || []).map((si) =>
                                                si.id === seqItem.id
                                                  ? { ...si, text: e.target.value }
                                                  : si
                                              ),
                                            }
                                          : item
                                      )
                                    )
                                  }
                                  className="flex-1 px-2 py-1 rounded-lg bg-oled-bg border border-oled-border text-xs text-zinc-200"
                                />
                              </div>
                            ))}
                          </div>
                        )}
                      </div>
                    ))
                  )}
                </>
              ) : (
                /* MODE B: Visual Snip-to-Question Controls */
                <div className="space-y-3">
                  <div className="p-3 rounded-xl bg-accent-500/10 border border-accent-500/30 space-y-2">
                    <p className="text-xs font-bold text-accent-200">
                      1. Pick where your next drag-crop attaches:
                    </p>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'prompt', label: 'Question Image' },
                          { id: 'diagram', label: 'Diagram Base Image' },
                          { id: 'opt0', label: 'Option A' },
                          { id: 'opt1', label: 'Option B' },
                          { id: 'opt2', label: 'Option C' },
                          { id: 'opt3', label: 'Option D' },
                        ] as Array<{ id: SnipTarget; label: string }>
                      ).map((t) => (
                        <button
                          key={t.id}
                          type="button"
                          onClick={() => setSnipTarget(t.id)}
                          className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold border transition ${
                            snipTarget === t.id
                              ? 'bg-accent-500 border-accent-400 text-white'
                              : 'bg-oled-card border-oled-border text-zinc-300'
                          }`}
                        >
                          {t.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-2">
                    <label className="block text-xs font-semibold text-zinc-300">
                      2. Question Type
                    </label>
                    <div className="flex flex-wrap gap-1.5">
                      {(
                        [
                          { id: 'mcq', label: 'MCQ' },
                          { id: 'numeric', label: 'Numeric' },
                          { id: 'diagram_label', label: 'Diagram Labeling' },
                          { id: 'scratchpad', label: 'Short Answer + S-Pen' },
                        ] as Array<{ id: ExamQuestionType; label: string }>
                      ).map((qt) => (
                        <button
                          key={qt.id}
                          type="button"
                          onClick={() => setSnipQType(qt.id)}
                          className={`px-2.5 py-1.5 rounded-lg text-xs font-semibold border ${
                            snipQType === qt.id
                              ? 'bg-brand-500 border-brand-400 text-white'
                              : 'bg-oled-card border-oled-border text-zinc-300'
                          }`}
                        >
                          {qt.label}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label className="block text-xs font-semibold text-zinc-300">
                      Prompt Text (optional if cropped image contains full question)
                    </label>
                    <textarea
                      rows={2}
                      value={snipPrompt}
                      onChange={(e) => setSnipPrompt(e.target.value)}
                      placeholder="Optional instructions or KaTeX prompt..."
                      className="w-full px-2.5 py-1.5 rounded-lg bg-oled-card border border-oled-border text-xs text-white"
                    />
                  </div>

                  {snipPromptImgId && snipQType !== 'diagram_label' && (
                    <div className="p-2 rounded-xl border border-oled-border bg-oled-card">
                      <div className="flex items-center justify-between mb-1">
                        <span className="text-[11px] font-semibold text-emerald-300">
                          Cropped Question Preview
                        </span>
                        <button
                          type="button"
                          onClick={() => setSnipPromptImgId(undefined)}
                          className="text-[11px] text-rose-400 hover:underline"
                        >
                          Remove
                        </button>
                      </div>
                      <RichContent content={`![Snip](media://${snipPromptImgId})`} compact />
                    </div>
                  )}

                  {snipQType === 'mcq' && (
                    <div className="space-y-1.5">
                      <span className="text-xs font-semibold text-zinc-300">
                        Options (click letter to mark correct)
                      </span>
                      {snipOptions.map((o, idx) => (
                        <div key={o.id} className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSnipCorrectOptIdx(idx)}
                            className={`w-7 h-7 rounded-full text-xs font-bold border shrink-0 ${
                              snipCorrectOptIdx === idx
                                ? 'bg-emerald-500 border-emerald-400 text-white'
                                : 'bg-oled-card border-oled-border text-zinc-400'
                            }`}
                          >
                            {String.fromCharCode(65 + idx)}
                          </button>
                          <input
                            type="text"
                            value={o.text}
                            onChange={(e) =>
                              setSnipOptions((prev) =>
                                prev.map((item, i) =>
                                  i === idx ? { ...item, text: e.target.value } : item
                                )
                              )
                            }
                            className="flex-1 px-2.5 py-1.5 rounded-lg bg-oled-card border border-oled-border text-xs text-white"
                          />
                          {o.imageMediaId && (
                            <span className="text-[10px] px-1.5 py-0.5 rounded bg-emerald-500/20 text-emerald-300">
                              Img ✓
                            </span>
                          )}
                        </div>
                      ))}
                    </div>
                  )}

                  {snipQType === 'numeric' && (
                    <input
                      type="text"
                      value={snipNumericAnswer}
                      onChange={(e) => setSnipNumericAnswer(e.target.value)}
                      placeholder="Correct numeric value (e.g. 42, 3/4, 6.02e23)"
                      className="w-full px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs text-white"
                    />
                  )}

                  {snipQType === 'diagram_label' && (
                    <DiagramLabeler
                      imageMediaId={snipDiagramImgId || snipPromptImgId}
                      pins={snipDiagramPins || []}
                      mode="edit"
                      onChangePins={setSnipDiagramPins}
                    />
                  )}

                  {(snipQType === 'scratchpad' || snipQType === 'short_answer') && (
                    <textarea
                      rows={2}
                      value={snipModelAnswer}
                      onChange={(e) => setSnipModelAnswer(e.target.value)}
                      placeholder="Model solution / marking rubric for post-exam self-grading..."
                      className="w-full px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs text-white"
                    />
                  )}

                  <button
                    type="button"
                    onClick={handleAddSnippedQuestion}
                    data-testid="pdf_add_snipped_question_button"
                    className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold min-h-[42px]"
                  >
                    <Plus className="w-4 h-4" />
                    <span>Add Snipped Question to Exam ({questions.length} queued)</span>
                  </button>
                </div>
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
