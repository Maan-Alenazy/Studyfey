import React, { useEffect, useMemo, useState } from 'react';
import {
  Share2,
  X,
  Copy,
  Check,
  FileText,
  Layers,
  ExternalLink,
  Link2,
} from 'lucide-react';
import { db } from '../db';
import type { Deck, Flashcard, Note } from '../types';
import {
  buildShareableStudyPackUrl,
  createPackSlug,
  type SharedStudyPack,
} from '../utils/studyPackShare';

interface ShareStudyPackModalProps {
  initialNoteId?: string | null;
  initialDeckId?: string | null;
  onClose: () => void;
  onPreviewPack: (pack: SharedStudyPack) => void;
}

export const ShareStudyPackModal: React.FC<ShareStudyPackModalProps> = ({
  initialNoteId = null,
  initialDeckId = null,
  onClose,
  onPreviewPack,
}) => {
  const [notes, setNotes] = useState<Note[]>([]);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [cards, setCards] = useState<Flashcard[]>([]);

  useEffect(() => {
    let active = true;
    const loadData = async () => {
      try {
        const [loadedNotes, loadedDecks, loadedCards] = await Promise.all([
          db.notes.orderBy('updatedAt').reverse().toArray(),
          db.decks.orderBy('createdAt').reverse().toArray(),
          db.cards.toArray(),
        ]);
        if (!active) return;
        setNotes(loadedNotes);
        setDecks(loadedDecks);
        setCards(loadedCards);
      } catch (err) {
        console.error('Failed to load vault items for ShareStudyPackModal:', err);
      }
    };
    void loadData();
    return () => {
      active = false;
    };
  }, []);

  const [selectedNoteId, setSelectedNoteId] = useState<string>(initialNoteId || '');
  const [selectedDeckId, setSelectedDeckId] = useState<string>(initialDeckId || '');
  const [customTitle, setCustomTitle] = useState<string>('');
  const [generatedUrl, setGeneratedUrl] = useState<string>('');
  const [generatedPack, setGeneratedPack] = useState<SharedStudyPack | null>(null);
  const [copied, setCopied] = useState(false);

  const selectedNote = useMemo(
    () => notes.find((n: Note) => n.id === selectedNoteId) || null,
    [notes, selectedNoteId]
  );
  const selectedDeck = useMemo(
    () => decks.find((d: Deck) => d.id === selectedDeckId) || null,
    [decks, selectedDeckId]
  );
  const selectedDeckCards = useMemo(
    () => (selectedDeckId ? cards.filter((c: Flashcard) => c.deckId === selectedDeckId) : []),
    [cards, selectedDeckId]
  );

  const defaultPackTitle =
    selectedNote?.title || selectedDeck?.title || 'StudyFey Study Pack';

  const canGenerate = Boolean(selectedNote || selectedDeck);

  const handleGenerate = () => {
    if (!canGenerate) return;
    const title = customTitle.trim() || defaultPackTitle;
    const slug = createPackSlug(title);
    const pack: SharedStudyPack = {
      version: 1,
      slug,
      title,
      createdAt: Date.now(),
      ...(selectedNote
        ? {
            note: {
              title: selectedNote.title,
              content: selectedNote.content,
              tags: selectedNote.tags || [],
            },
          }
        : {}),
      ...(selectedDeck
        ? {
            deck: {
              title: selectedDeck.title,
              description: selectedDeck.description,
              cards: selectedDeckCards.map((c: Flashcard) => ({
                front: c.front,
                back: c.back,
              })),
            },
          }
        : {}),
    };

    const url = buildShareableStudyPackUrl(pack);
    setGeneratedPack(pack);
    setGeneratedUrl(url);
    setCopied(false);
  };

  const handleCopy = async () => {
    if (!generatedUrl) return;
    try {
      await navigator.clipboard.writeText(generatedUrl);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    } catch {
      // Fallback textarea copy
      const el = document.createElement('textarea');
      el.value = generatedUrl;
      document.body.appendChild(el);
      el.select();
      document.execCommand('copy');
      document.body.removeChild(el);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2000);
    }
  };

  const handleNativeShare = async () => {
    if (!generatedUrl || !generatedPack || typeof navigator === 'undefined' || !navigator.share) {
      await handleCopy();
      return;
    }
    try {
      await navigator.share({
        title: `${generatedPack.title} — StudyFey Study Pack`,
        text: `Open and clone my StudyFey study pack: ${generatedPack.title}`,
        url: generatedUrl,
      });
    } catch {
      // user cancelled share sheet
    }
  };

  return (
    <div
      className="fixed inset-0 z-[115] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/70 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-full sm:max-w-lg rounded-t-2xl sm:rounded-2xl bg-oled-surface border-t sm:border border-oled-border shadow-2xl overflow-hidden flex flex-col max-h-[92dvh]"
      >
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 flex-shrink-0">
          <div className="w-10 h-1 rounded-full bg-zinc-700" />
        </div>
        <div className="px-4 sm:px-5 py-3.5 sm:py-4 border-b border-oled-border flex items-center justify-between gap-3 flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-cyan-500/15 border border-cyan-500/30 flex items-center justify-center text-cyan-400 flex-shrink-0">
              <Share2 size={18} />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-oled-text">
                Share Study Pack
              </h2>
              <p className="text-[11px] text-oled-muted">
                Bundle a summary note + flashcard deck into a read-only <code>/s/:slug</code> link.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-oled-muted hover:text-oled-text hover:bg-oled-card transition-colors min-h-[44px] min-w-[44px] flex items-center justify-center flex-shrink-0"
            title="Close"
          >
            <X size={16} />
          </button>
        </div>

        <div className="p-4 sm:p-5 pb-safe overflow-y-auto space-y-4">
          <div className="space-y-1.5">
            <label className="text-[11px] font-semibold uppercase tracking-wider text-oled-muted">
              Pack Title
            </label>
            <input
              type="text"
              dir="auto"
              value={customTitle}
              onChange={(e) => {
                setCustomTitle(e.target.value);
                setGeneratedUrl('');
              }}
              placeholder={defaultPackTitle}
              className="w-full px-3.5 py-2.5 rounded-xl bg-oled-card border border-oled-border text-sm text-oled-text placeholder:text-oled-muted focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-oled-muted flex items-center gap-1.5">
                <FileText size={12} className="text-cyan-400" />
                Summary Note
              </label>
              <select
                value={selectedNoteId}
                onChange={(e) => {
                  setSelectedNoteId(e.target.value);
                  setGeneratedUrl('');
                }}
                className="w-full px-3 py-2.5 rounded-xl bg-oled-card border border-oled-border text-xs text-oled-text focus:outline-none focus:border-cyan-500"
              >
                <option value="">None (Deck only)</option>
                {notes.map((n: Note) => (
                  <option key={n.id} value={n.id}>
                    {n.title || 'Untitled Note'}
                  </option>
                ))}
              </select>
            </div>

            <div className="space-y-1.5">
              <label className="text-[11px] font-semibold uppercase tracking-wider text-oled-muted flex items-center gap-1.5">
                <Layers size={12} className="text-emerald-400" />
                Flashcard Deck
              </label>
              <select
                value={selectedDeckId}
                onChange={(e) => {
                  setSelectedDeckId(e.target.value);
                  setGeneratedUrl('');
                }}
                className="w-full px-3 py-2.5 rounded-xl bg-oled-card border border-oled-border text-xs text-oled-text focus:outline-none focus:border-cyan-500"
              >
                <option value="">None (Note only)</option>
                {decks.map((d: Deck) => {
                  const count = cards.filter((c: Flashcard) => c.deckId === d.id).length;
                  return (
                    <option key={d.id} value={d.id}>
                      {d.title} ({count} cards)
                    </option>
                  );
                })}
              </select>
            </div>
          </div>

          <div className="p-3 rounded-xl bg-oled-card/70 border border-oled-border text-[11px] text-oled-muted space-y-1">
            <div className="flex items-center justify-between">
              <span>Included Note:</span>
              <span className="font-medium text-oled-text truncate max-w-[240px]">
                {selectedNote ? selectedNote.title : 'None'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span>Included Flashcards:</span>
              <span className="font-medium text-oled-text">
                {selectedDeck ? `${selectedDeck.title} (${selectedDeckCards.length} cards)` : 'None'}
              </span>
            </div>
          </div>

          {!generatedUrl ? (
            <button
              type="button"
              disabled={!canGenerate}
              onClick={handleGenerate}
              className="w-full py-2.5 px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-semibold flex items-center justify-center gap-2 transition-colors min-h-[44px]"
            >
              <Link2 size={15} />
              Generate Offline-First Share Link
            </button>
          ) : (
            <div className="space-y-3 p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/30">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-emerald-400">
                  Link Ready: /s/{generatedPack?.slug}
                </span>
                <span className="text-[10px] text-oled-muted">
                  Zero server required
                </span>
              </div>
              <input
                type="text"
                readOnly
                value={generatedUrl}
                onFocus={(e) => e.currentTarget.select()}
                className="w-full px-3 py-2 rounded-lg bg-oled-bg border border-oled-border text-[11px] font-mono text-oled-text"
              />
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={handleCopy}
                  className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold min-h-[40px]"
                >
                  {copied ? <Check size={14} /> : <Copy size={14} />}
                  {copied ? 'Copied Link!' : 'Copy Link'}
                </button>
                {typeof navigator !== 'undefined' && typeof navigator.share === 'function' && (
                  <button
                    type="button"
                    onClick={handleNativeShare}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-oled-card border border-oled-border hover:border-cyan-500/50 text-oled-text text-xs font-medium min-h-[40px]"
                  >
                    <Share2 size={14} />
                    Share
                  </button>
                )}
                {generatedPack && (
                  <button
                    type="button"
                    onClick={() => onPreviewPack(generatedPack)}
                    className="inline-flex items-center justify-center gap-1.5 px-3 py-2 rounded-lg bg-oled-card border border-oled-border hover:border-emerald-500/50 text-oled-text text-xs font-medium min-h-[40px]"
                  >
                    <ExternalLink size={14} />
                    Preview
                  </button>
                )}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
