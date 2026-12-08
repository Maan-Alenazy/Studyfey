import React, { useEffect, useState } from 'react';
import { CheckCircle2, FileSpreadsheet, FileText, FolderPlus, Layers, Sparkles, X } from 'lucide-react';
import type { Deck, Note } from '../types';
import type { ParsedCardPair } from '../utils/flashcardFileImporter';
import { deriveDeckTitleFromFilename } from '../utils/flashcardFileImporter';

export interface CsvImportConfirmSelection {
  mode: 'new' | 'existing-deck' | 'note';
  newDeckTitle: string;
  existingDeckId: string;
  linkedNote: { id: string; title: string } | null;
}

interface CsvFlashcardImportModalProps {
  isOpen: boolean;
  fileName: string;
  pairs: ParsedCardPair[];
  skippedHeader: boolean;
  decks: Deck[];
  notes: Note[];
  defaultDeckId?: string | null;
  isSubmitting?: boolean;
  onCancel: () => void;
  onConfirm: (selection: CsvImportConfirmSelection) => void;
}

export const CsvFlashcardImportModal: React.FC<CsvFlashcardImportModalProps> = ({
  isOpen,
  fileName,
  pairs,
  skippedHeader,
  decks,
  notes,
  defaultDeckId,
  isSubmitting = false,
  onCancel,
  onConfirm,
}) => {
  const [mode, setMode] = useState<'new' | 'existing-deck' | 'note'>('new');
  const [newDeckTitle, setNewDeckTitle] = useState('');
  const [existingDeckId, setExistingDeckId] = useState('');
  const [selectedNoteId, setSelectedNoteId] = useState('');

  useEffect(() => {
    if (!isOpen) return;
    setMode('new');
    setNewDeckTitle(deriveDeckTitleFromFilename(fileName));
    setExistingDeckId(defaultDeckId || decks[0]?.id || '');
    setSelectedNoteId(notes[0]?.id || '');
  }, [isOpen, fileName, defaultDeckId, decks, notes]);

  if (!isOpen) return null;

  const previewCards = pairs.slice(0, 5);
  const canConfirm =
    !isSubmitting &&
    pairs.length > 0 &&
    ((mode === 'new' && newDeckTitle.trim().length > 0) ||
      (mode === 'existing-deck' && Boolean(existingDeckId)) ||
      (mode === 'note' && Boolean(selectedNoteId)));

  const handleConfirm = () => {
    if (!canConfirm) return;
    const chosenNote =
      mode === 'note' ? notes.find((n) => n.id === selectedNoteId) || null : null;
    onConfirm({
      mode,
      newDeckTitle: newDeckTitle.trim() || deriveDeckTitleFromFilename(fileName),
      existingDeckId,
      linkedNote: chosenNote ? { id: chosenNote.id, title: chosenNote.title || 'Untitled Note' } : null,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-[2px]"
      onClick={onCancel}
      role="dialog"
      aria-modal="true"
      aria-label="Import CSV Flashcards"
      data-testid="csv_flashcard_import_modal"
    >
      <div
        className="w-full max-w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl bg-oled-panel border-t sm:border border-oled-border shadow-2xl overflow-hidden flex flex-col max-h-[88dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="px-5 py-4 border-b border-oled-border bg-oled-card/50 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-2xl bg-emerald-500/15 border border-emerald-500/35 flex items-center justify-center text-emerald-300 flex-shrink-0">
              <FileSpreadsheet className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white truncate">
                Import CSV Flashcards
              </h3>
              <p className="text-[11px] text-oled-muted truncate">
                {fileName} ·{' '}
                <span className="text-emerald-300 font-semibold">
                  {pairs.length} {pairs.length === 1 ? 'card' : 'cards'} ready
                </span>
                {skippedHeader ? ' · Header skipped' : ''}
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onCancel}
            className="p-2 rounded-xl text-oled-muted hover:text-white hover:bg-oled-hover min-h-[40px] min-w-[40px] flex items-center justify-center flex-shrink-0"
            aria-label="Close CSV import modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="flex-1 overflow-y-auto p-5 space-y-4">
          {/* Destination Mode Tabs */}
          <div className="space-y-2">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-oled-muted">
              Import Destination
            </label>
            <div className="grid grid-cols-3 gap-1.5 bg-oled-bg p-1 rounded-2xl border border-oled-border">
              <button
                type="button"
                onClick={() => setMode('new')}
                className={`min-h-[42px] px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition ${
                  mode === 'new'
                    ? 'bg-brand-500 text-white shadow-sm'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                <FolderPlus className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="truncate">New Deck</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('existing-deck')}
                disabled={decks.length === 0}
                className={`min-h-[42px] px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-40 ${
                  mode === 'existing-deck'
                    ? 'bg-brand-500 text-white shadow-sm'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                <Layers className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="truncate">Existing Deck</span>
              </button>
              <button
                type="button"
                onClick={() => setMode('note')}
                disabled={notes.length === 0}
                className={`min-h-[42px] px-2 py-1.5 rounded-xl text-xs font-semibold flex items-center justify-center gap-1.5 transition disabled:opacity-40 ${
                  mode === 'note'
                    ? 'bg-brand-500 text-white shadow-sm'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                <FileText className="w-3.5 h-3.5 flex-shrink-0" />
                <span className="truncate">From Note</span>
              </button>
            </div>
          </div>

          {/* Destination Config Field */}
          {mode === 'new' && (
            <div className="space-y-1.5">
              <label
                htmlFor="csv-new-deck-title"
                className="text-xs font-semibold text-zinc-200"
              >
                New Deck Name
              </label>
              <input
                id="csv-new-deck-title"
                type="text"
                dir="auto"
                value={newDeckTitle}
                onChange={(e) => setNewDeckTitle(e.target.value)}
                placeholder="Enter deck name..."
                className="w-full min-h-[44px] bg-oled-bg border border-oled-border focus:border-brand-500 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
              />
            </div>
          )}

          {mode === 'existing-deck' && (
            <div className="space-y-1.5">
              <label
                htmlFor="csv-existing-deck-select"
                className="text-xs font-semibold text-zinc-200"
              >
                Add Cards to Existing Deck
              </label>
              <select
                id="csv-existing-deck-select"
                value={existingDeckId}
                onChange={(e) => setExistingDeckId(e.target.value)}
                className="w-full min-h-[44px] bg-oled-bg border border-oled-border focus:border-brand-500 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
              >
                {decks.map((d) => (
                  <option key={d.id} value={d.id}>
                    {d.title}
                  </option>
                ))}
              </select>
            </div>
          )}

          {mode === 'note' && (
            <div className="space-y-1.5">
              <label
                htmlFor="csv-note-select"
                className="text-xs font-semibold text-zinc-200"
              >
                Link Imported Cards to Existing Note
              </label>
              <select
                id="csv-note-select"
                value={selectedNoteId}
                onChange={(e) => setSelectedNoteId(e.target.value)}
                className="w-full min-h-[44px] bg-oled-bg border border-oled-border focus:border-brand-500 rounded-xl px-3 py-2 text-sm text-white focus:outline-none"
              >
                {notes.map((n) => (
                  <option key={n.id} value={n.id}>
                    {n.title || 'Untitled Note'}
                  </option>
                ))}
              </select>
              <p className="text-[11px] text-oled-muted">
                Creates or appends to a deck named after this note and links each card back to it.
              </p>
            </div>
          )}

          {/* FSRS Scheduling Guarantee Pill */}
          <div className="flex items-center gap-2 px-3 py-2 rounded-xl bg-brand-500/10 border border-brand-500/25 text-[11px] text-brand-200">
            <Sparkles className="w-3.5 h-3.5 text-brand-300 flex-shrink-0" />
            <span>
              All {pairs.length} cards will be initialized with default FSRS spaced-repetition scheduling and ready to study immediately.
            </span>
          </div>

          {/* Card Preview */}
          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <span className="text-[11px] font-semibold uppercase tracking-wider text-oled-muted">
                Preview ({previewCards.length} of {pairs.length})
              </span>
              <span className="text-[10px] font-mono text-zinc-500">Front → Back</span>
            </div>
            <div className="space-y-1.5 max-h-52 overflow-y-auto pr-0.5">
              {previewCards.map((card, idx) => (
                <div
                  key={idx}
                  className="p-2.5 rounded-xl bg-oled-card border border-oled-border text-xs space-y-1"
                >
                  <div className="font-semibold text-white line-clamp-2 whitespace-pre-wrap" dir="auto">
                    {card.front}
                  </div>
                  <div className="text-oled-muted text-[11px] line-clamp-2 whitespace-pre-wrap border-t border-oled-border/60 pt-1" dir="auto">
                    {card.back}
                  </div>
                </div>
              ))}
              {pairs.length > previewCards.length && (
                <p className="text-center text-[11px] text-oled-muted pt-1">
                  + {pairs.length - previewCards.length} more cards in this CSV
                </p>
              )}
            </div>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-oled-border bg-oled-card/50 pb-safe sm:pb-3.5 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onCancel}
            className="min-h-[44px] px-4 py-2 rounded-xl text-xs font-medium text-oled-muted hover:text-white transition"
          >
            Cancel
          </button>
          <button
            type="button"
            onClick={handleConfirm}
            disabled={!canConfirm}
            data-testid="confirm_csv_import_button"
            className="min-h-[44px] px-5 py-2 rounded-xl bg-emerald-500 hover:bg-emerald-400 disabled:opacity-40 text-zinc-950 text-xs font-extrabold flex items-center gap-1.5 transition shadow-md"
          >
            <CheckCircle2 className="w-4 h-4" />
            <span>
              {isSubmitting
                ? 'Importing...'
                : `Import ${pairs.length} ${pairs.length === 1 ? 'Card' : 'Cards'}`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
};
