import React, { useEffect, useState } from 'react';
import {
  X,
  PenTool,
  BookOpen,
  FileText,
  Sparkles,
  Check,
  HardDrive,
  Layers,
  Play,
  Image as ImageIcon,
  CheckCircle2,
} from 'lucide-react';
import type { FlashcardImportSummary, ImportDestinationChoice } from '../types';
import { getFileExtension } from '../utils/fileExport';
import { getFlashcardAiAvailability } from '../utils/flashcardAi';

interface ImportDestinationModalProps {
  file: File | null;
  defaultDestination?: 'notes' | 'books' | 'flashcards';
  isImporting?: boolean;
  onCancel: () => void;
  onConfirm: (choice: ImportDestinationChoice) => void;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
}

export const ImportDestinationModal: React.FC<ImportDestinationModalProps> = ({
  file,
  defaultDestination = 'notes',
  isImporting = false,
  onCancel,
  onConfirm,
}) => {
  const [alsoKeepInBooks, setAlsoKeepInBooks] = useState(true);

  useEffect(() => {
    if (file) {
      setAlsoKeepInBooks(true);
    }
  }, [file]);

  if (!file) return null;

  const ext = getFileExtension(file.name);
  const isPdfOrEpub = ext === 'pdf' || ext === 'epub';
  const isPptx = ext === 'pptx';
  const isXlsx = ext === 'xlsx' || ext === 'xls';
  const aiStatus = getFlashcardAiAvailability();

  const notesOptionTitle = isPptx
    ? 'Import as Structured Note'
    : isXlsx
    ? 'Insert as Markdown Table Note'
    : 'Notes (Edit & Stylus Annotate)';

  const notesOptionDesc = isPptx
    ? 'Creates one Markdown section per slide with headings, bullet points, speaker notes, and embedded slide images.'
    : isXlsx
    ? 'Converts every spreadsheet sheet into clean Markdown tables inside an editable note.'
    : isPdfOrEpub
    ? 'Paginated view with synchronized stylus ink & typed Markdown/KaTeX annotations per page.'
    : 'Opens directly in the Markdown/KaTeX split editor with stylus ink overlay.';

  const flashcardOptionTitle = isPptx
    ? 'Generate FSRS Flashcards'
    : isXlsx
    ? 'Import First 2 Columns as FSRS Flashcards'
    : 'Flashcards (FSRS Deck)';

  const flashcardOptionDesc = isPptx
    ? 'Builds an FSRS deck where each Slide Title = Front and Slide Bullets / Speaker Notes (+ image) = Back.'
    : isXlsx
    ? 'Imports Column 1 (Front) and Column 2 (Back) from your sheets into a ready-to-study FSRS deck.'
    : isPdfOrEpub
    ? aiStatus.available
      ? `Extracts document text and uses ${aiStatus.providerLabel} to generate FSRS flashcards automatically.`
      : 'Extracts text definitions & key sections into an FSRS deck (configure BYOK / Ollama in Settings for AI card generation).'
    : ext === 'csv'
    ? 'Auto-detects comma/semicolon/tab delimiters & headers to build an FSRS flashcard deck.'
    : 'Parses Front/Back pairs (tables, headings, Q:/A:, definitions, or JSON cards) into an FSRS deck.';

  const showBooksOption = !isPptx && !isXlsx;

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={isImporting ? undefined : onCancel}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden text-oled-text"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-oled-border">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 flex-shrink-0">
              <FileText className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white">
                {isPptx
                  ? 'Import PowerPoint Slides'
                  : isXlsx
                  ? 'Import Excel Spreadsheet'
                  : 'Open / Import Study File'}
              </h2>
              <p className="text-[11px] text-oled-muted truncate">
                {isPptx
                  ? 'Choose Structured Note or FSRS Flashcards'
                  : isXlsx
                  ? 'Choose Markdown Table Note or FSRS Flashcards'
                  : 'Route this file to Books, Notes, or Flashcards'}
              </p>
            </div>
          </div>
          <button
            type="button"
            disabled={isImporting}
            onClick={onCancel}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition disabled:opacity-40"
            aria-label="Cancel import"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* File Preview Badge */}
        <div className="px-5 pt-4">
          <div className="flex items-center justify-between gap-2 px-3 py-2.5 rounded-xl bg-oled-card border border-oled-border">
            <div className="flex items-center gap-2 min-w-0">
              <span className="px-1.5 py-0.5 rounded bg-brand-500/15 border border-brand-500/30 text-[10px] font-mono font-bold uppercase text-brand-300 flex-shrink-0">
                .{ext || 'file'}
              </span>
              <span className="text-xs font-semibold text-white truncate">{file.name}</span>
            </div>
            <span className="text-[11px] font-mono text-oled-muted flex-shrink-0">
              {formatBytes(file.size)}
            </span>
          </div>
        </div>

        {/* Destination Options */}
        <div className="p-5 space-y-3">
          {/* Option: Books Reader (highlighted first for PDF & EPUB) */}
          {showBooksOption && isPdfOrEpub && (
            <button
              type="button"
              disabled={isImporting}
              onClick={() => onConfirm({ destination: 'books', alsoKeepInBooks: false })}
              data-testid="import_destination_books"
              className={`w-full p-3.5 rounded-2xl border text-left flex items-start gap-3 transition disabled:opacity-50 ${
                defaultDestination === 'books'
                  ? 'bg-emerald-500/15 border-emerald-500/60 hover:bg-emerald-500/20'
                  : 'bg-oled-card border-oled-border hover:border-emerald-500/40 hover:bg-oled-hover'
              }`}
            >
              <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/35 text-emerald-300 flex items-center justify-center flex-shrink-0">
                <BookOpen className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-sm font-bold text-white block">
                  Books (Distraction-Free Book Reader)
                </span>
                <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                  Saves to your Books shelf with page/chapter nav, zoom, Send Page to S-Pen Canvas, and Flashcards from Selection.
                </p>
              </div>
            </button>
          )}

          {/* Option 1: Open in Notes */}
          <div
            className={`rounded-2xl border transition overflow-hidden ${
              defaultDestination === 'notes'
                ? 'bg-brand-500/10 border-brand-500/50'
                : 'bg-oled-card border-oled-border hover:border-brand-500/40'
            }`}
          >
            <button
              type="button"
              disabled={isImporting}
              onClick={() =>
                onConfirm({
                  destination: 'notes',
                  alsoKeepInBooks: isPdfOrEpub ? alsoKeepInBooks : false,
                })
              }
              data-testid="import_destination_notes"
              className="w-full p-3.5 text-left flex items-start gap-3 hover:bg-brand-500/10 transition disabled:opacity-50"
            >
              <div className="w-9 h-9 rounded-xl bg-brand-500 text-white flex items-center justify-center flex-shrink-0 shadow-sm">
                <PenTool className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-sm font-bold text-white block">
                  {notesOptionTitle}
                </span>
                <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                  {notesOptionDesc}
                </p>
              </div>
            </button>

            {isPdfOrEpub && (
              <div className="px-3.5 pb-3 pt-1 border-t border-oled-border/60 bg-oled-bg/40">
                <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={alsoKeepInBooks}
                    disabled={isImporting}
                    onChange={(e) => setAlsoKeepInBooks(e.target.checked)}
                    className="accent-brand-500 rounded"
                  />
                  <span>Also keep a copy in Books</span>
                  <span className="ml-auto inline-flex items-center gap-1 text-[10px] text-emerald-400">
                    <HardDrive className="w-3 h-3" />
                    <span>Shared Blob</span>
                  </span>
                </label>
              </div>
            )}
          </div>

          {/* Option 2: Add to Books (for non-PDF/EPUB text files) */}
          {showBooksOption && !isPdfOrEpub && (
            <button
              type="button"
              disabled={isImporting}
              onClick={() => onConfirm({ destination: 'books', alsoKeepInBooks: false })}
              data-testid="import_destination_books"
              className={`w-full p-3.5 rounded-2xl border text-left flex items-start gap-3 transition disabled:opacity-50 ${
                defaultDestination === 'books'
                  ? 'bg-emerald-500/10 border-emerald-500/50 hover:bg-emerald-500/15'
                  : 'bg-oled-card border-oled-border hover:border-emerald-500/40 hover:bg-oled-hover'
              }`}
            >
              <div className="w-9 h-9 rounded-xl bg-emerald-500/20 border border-emerald-500/35 text-emerald-300 flex items-center justify-center flex-shrink-0">
                <BookOpen className="w-4 h-4" />
              </div>
              <div className="min-w-0 flex-1">
                <span className="text-sm font-bold text-white block">
                  Books (Digital Reader HUB)
                </span>
                <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                  Routes to your Reader Library for distraction-free reading, TOC, bookmarks, and 1-tap highlights.
                </p>
              </div>
            </button>
          )}

          {/* Option 3: Import as Flashcards */}
          <button
            type="button"
            disabled={isImporting}
            onClick={() => onConfirm({ destination: 'flashcards', alsoKeepInBooks: false })}
            data-testid="import_destination_flashcards"
            className={`w-full p-3.5 rounded-2xl border text-left flex items-start gap-3 transition disabled:opacity-50 ${
              defaultDestination === 'flashcards'
                ? 'bg-accent-500/15 border-accent-500/50 hover:bg-accent-500/20'
                : 'bg-oled-card border-oled-border hover:border-accent-500/45 hover:bg-oled-hover'
            }`}
          >
            <div className="w-9 h-9 rounded-xl bg-accent-500/20 border border-accent-500/35 text-accent-300 flex items-center justify-center flex-shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-sm font-bold text-white">
                  {flashcardOptionTitle}
                </span>
                {isPdfOrEpub && aiStatus.available && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-accent-500/20 border border-accent-400/40 text-[9px] font-bold text-accent-200">
                    <Sparkles className="w-2.5 h-2.5" />
                    <span>AI Ready</span>
                  </span>
                )}
              </div>
              <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                {flashcardOptionDesc}
              </p>
            </div>
          </button>

          {isImporting && (
            <div className="flex items-center justify-center gap-2 py-1 text-xs text-brand-300">
              <Sparkles className="w-3.5 h-3.5 animate-pulse" />
              <span>Processing file locally on device...</span>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="px-5 py-3 border-t border-oled-border bg-oled-card/40 flex items-center justify-between text-[11px] text-oled-muted">
          <span className="flex items-center gap-1">
            <Check className="w-3 h-3 text-emerald-400" />
            <span>100% Client-Side Offline</span>
          </span>
          <button
            type="button"
            disabled={isImporting}
            onClick={onCancel}
            className="px-3 py-1 rounded-lg border border-oled-border hover:text-white hover:bg-oled-hover transition disabled:opacity-40"
          >
            Cancel
          </button>
        </div>
      </div>
    </div>
  );
};

interface FlashcardImportSummaryModalProps {
  summary: FlashcardImportSummary | null;
  onClose: () => void;
  onStudyNow: (deckId: string) => void;
  onViewDeck: (deckId: string) => void;
}

export const FlashcardImportSummaryModal: React.FC<FlashcardImportSummaryModalProps> = ({
  summary,
  onClose,
  onStudyNow,
  onViewDeck,
}) => {
  if (!summary) return null;

  return (
    <div
      className="fixed inset-0 z-[85] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden text-oled-text"
      >
        <div className="p-6 text-center space-y-4">
          <div className="w-14 h-14 mx-auto rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-400">
            <CheckCircle2 className="w-7 h-7" />
          </div>

          <div className="space-y-1">
            <h2 className="text-base font-extrabold text-white">
              Flashcard Deck Imported!
            </h2>
            <p className="text-xs text-oled-muted truncate px-2">
              {summary.sourceFileName}
            </p>
          </div>

          <div className="p-4 rounded-2xl bg-oled-card border border-oled-border text-left space-y-2">
            <div className="flex items-center justify-between text-xs">
              <span className="text-oled-muted">Deck Name</span>
              <span className="font-bold text-white truncate max-w-[210px]">
                {summary.deckTitle}
                {summary.deckCount > 1 ? ` (+${summary.deckCount - 1} more)` : ''}
              </span>
            </div>
            <div className="flex items-center justify-between text-xs">
              <span className="text-oled-muted">Imported Cards</span>
              <span className="font-mono font-bold text-brand-300">
                {summary.cardCount} cards (FSRS ready)
              </span>
            </div>
            {summary.mediaCount > 0 && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-oled-muted flex items-center gap-1">
                  <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />
                  <span>Offline Diagrams</span>
                </span>
                <span className="font-mono font-semibold text-emerald-300">
                  {summary.mediaCount} stored in Blob DB
                </span>
              </div>
            )}
            {summary.usedAi && (
              <div className="flex items-center justify-between text-xs">
                <span className="text-oled-muted flex items-center gap-1">
                  <Sparkles className="w-3.5 h-3.5 text-accent-400" />
                  <span>Extraction Mode</span>
                </span>
                <span className="font-semibold text-accent-300">AI-Assisted Q&amp;A</span>
              </div>
            )}
          </div>

          <div className="flex flex-col sm:flex-row gap-2 pt-1">
            <button
              type="button"
              onClick={() => onStudyNow(summary.deckId)}
              className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-bold shadow transition"
            >
              <Play className="w-3.5 h-3.5 fill-white" />
              <span>Study Deck Now</span>
            </button>
            <button
              type="button"
              onClick={() => onViewDeck(summary.deckId)}
              className="px-4 py-2.5 rounded-xl bg-oled-card border border-oled-border hover:border-zinc-500 text-xs font-semibold text-zinc-200 transition"
            >
              Open Deck
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
