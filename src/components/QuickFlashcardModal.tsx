import React, { useEffect, useRef, useState } from 'react';
import {
  X,
  Layers,
  Sparkles,
  ArrowLeftRight,
  Check,
  MapPin,
  Plus,
  RefreshCw,
  AlertCircle,
  Image as ImageIcon,
  Clipboard,
  Lasso,
  RotateCcw,
} from 'lucide-react';
import { db } from '../db';
import type {
  Deck,
  Flashcard,
  FlashcardSourceRef,
  PendingLassoCard,
  QuickCardDraft,
} from '../types';
import {
  generateFlashcardQA,
  getFlashcardAiAvailability,
} from '../utils/flashcardAi';
import {
  compressAndSaveFlashcardImage,
  extractImageFromClipboardEvent,
  FLASHCARD_IMAGE_ACCEPT,
  isSupportedFlashcardImage,
  saveDataUrlToFlashcardMedia,
} from '../utils/flashcardMedia';
import { createInitialFsrsState } from '../utils/fsrs';
import {
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
} from '../utils/nativeBridge';
import { FlashcardSideImage } from './FlashcardImageLightbox';

interface QuickFlashcardModalProps {
  draft: QuickCardDraft | null;
  /** Preserved two-sided lasso draft when returning from canvas capture */
  pendingLassoCard?: PendingLassoCard | null;
  /** Whether the user can jump back to the Stylus Canvas to lasso Front/Back directly */
  canLassoFromCanvas?: boolean;
  /** Minimizes modal and enters floating canvas capture mode for the requested side */
  onRequestCanvasLasso?: (snapshot: PendingLassoCard) => void;
  onClose: () => void;
  onSaved: (card: Flashcard, deckTitle: string) => void;
}

export function formatFlashcardSourceBadge(ref: FlashcardSourceRef): string {
  const title = (ref.noteTitle || 'Untitled Note').trim();
  if (typeof ref.pageNumber === 'number' && ref.pageNumber >= 1) {
    const unit = ref.kind === 'epub' ? 'Ch.' : 'Page';
    return `${title} • ${unit} ${ref.pageNumber}`;
  }
  if (typeof ref.scrollPercent === 'number') {
    return `${title} • ${Math.max(0, Math.min(100, Math.round(ref.scrollPercent)))}%`;
  }
  return title;
}

export const QuickFlashcardModal: React.FC<QuickFlashcardModalProps> = ({
  draft,
  pendingLassoCard = null,
  canLassoFromCanvas = false,
  onRequestCanvasLasso,
  onClose,
  onSaved,
}) => {
  const [decks, setDecks] = useState<Deck[]>([]);
  const [selectedDeckId, setSelectedDeckId] = useState('');
  const [isCreatingDeck, setIsCreatingDeck] = useState(false);
  const [newDeckTitle, setNewDeckTitle] = useState('');

  const [placement, setPlacement] = useState<'back' | 'front'>('front');
  const [frontText, setFrontText] = useState('');
  const [backText, setBackText] = useState('');

  // Images can be either a captured draft dataUrl (converted to Blob on save) or an already-saved Blob ID
  const [frontImageId, setFrontImageId] = useState<string | undefined>(undefined);
  const [backImageId, setBackImageId] = useState<string | undefined>(undefined);
  const [frontDraftDataUrl, setFrontDraftDataUrl] = useState<string | undefined>(undefined);
  const [backDraftDataUrl, setBackDraftDataUrl] = useState<string | undefined>(undefined);

  const [saving, setSaving] = useState(false);
  const [busySide, setBusySide] = useState<'front' | 'back' | null>(null);
  const [aiGenerating, setAiGenerating] = useState(false);
  const [aiError, setAiError] = useState<string | null>(null);

  const frontFileRef = useRef<HTMLInputElement | null>(null);
  const backFileRef = useRef<HTMLInputElement | null>(null);

  const aiStatus = getFlashcardAiAvailability();

  const isMinimizedForCapture = Boolean(pendingLassoCard?.capturingSide);
  const activeSourceRef = pendingLassoCard?.sourceRef ?? draft?.sourceRef ?? null;
  const activeIsCloze = Boolean(pendingLassoCard?.isCloze ?? draft?.isCloze);
  const activeOriginalText = pendingLassoCard?.originalText ?? draft?.text ?? '';

  // Initialize from a restored two-sided pendingLassoCard OR from a fresh QuickCardDraft
  useEffect(() => {
    if (isMinimizedForCapture) return;

    if (pendingLassoCard) {
      setAiError(null);
      setSaving(false);
      setBusySide(null);
      setIsCreatingDeck(false);
      setNewDeckTitle('');
      setPlacement(pendingLassoCard.placement);
      setFrontText(pendingLassoCard.frontText);
      setBackText(pendingLassoCard.backText);
      setFrontImageId(pendingLassoCard.frontImageId);
      setBackImageId(pendingLassoCard.backImageId);
      setFrontDraftDataUrl(pendingLassoCard.frontImageDataUrl);
      setBackDraftDataUrl(pendingLassoCard.backImageDataUrl);

      db.decks
        .toArray()
        .then((allDecks) => {
          setDecks(allDecks);
          if (pendingLassoCard.deckId && allDecks.some((d) => d.id === pendingLassoCard.deckId)) {
            setSelectedDeckId(pendingLassoCard.deckId);
          } else if (allDecks.length > 0) {
            setSelectedDeckId(allDecks[0].id);
          } else {
            setSelectedDeckId('');
          }
        })
        .catch((err) => console.warn('Failed to load decks:', err));
      return;
    }

    if (!draft) return;

    setAiError(null);
    setSaving(false);
    setBusySide(null);
    setIsCreatingDeck(false);
    setNewDeckTitle('');
    setFrontImageId(undefined);
    setBackImageId(undefined);

    const sourceLabel = formatFlashcardSourceBadge(draft.sourceRef);
    const hasImg = Boolean(draft.imageDataUrl);
    const initialText = (draft.text || '').trim();

    if (draft.presetFront !== undefined || draft.presetBack !== undefined) {
      setPlacement('front');
      setFrontDraftDataUrl(draft.imageDataUrl);
      setBackDraftDataUrl(undefined);
      setFrontText(draft.presetFront || initialText);
      setBackText(draft.presetBack || initialText);
    } else if (hasImg) {
      setPlacement('front');
      setFrontDraftDataUrl(draft.imageDataUrl);
      setBackDraftDataUrl(undefined);
      setFrontText(initialText);
      setBackText('');
    } else {
      setPlacement('back');
      setFrontDraftDataUrl(undefined);
      setBackDraftDataUrl(undefined);
      const snippet =
        initialText.length > 72 ? `${initialText.slice(0, 72)}...` : initialText;
      setFrontText(`Explain from ${sourceLabel}: "${snippet}"`);
      setBackText(initialText);
    }

    db.decks
      .toArray()
      .then((allDecks) => {
        setDecks(allDecks);
        if (allDecks.length > 0) {
          setSelectedDeckId(allDecks[0].id);
        } else {
          setSelectedDeckId('');
        }
      })
      .catch((err) => console.warn('Failed to load decks:', err));
  }, [draft, pendingLassoCard, isMinimizedForCapture]);

  if ((!draft && !pendingLassoCard) || !activeSourceRef || isMinimizedForCapture) {
    return null;
  }

  const hasFrontImage = Boolean(frontImageId || frontDraftDataUrl);
  const hasBackImage = Boolean(backImageId || backDraftDataUrl);
  const allowCanvasLasso = Boolean(
    onRequestCanvasLasso && (canLassoFromCanvas || activeSourceRef.kind === 'stylus')
  );

  const handleSwapFrontBack = () => {
    setPlacement((prev) => (prev === 'front' ? 'back' : 'front'));
    const prevFrontText = frontText;
    const prevBackText = backText;
    const prevFrontImgId = frontImageId;
    const prevBackImgId = backImageId;
    const prevFrontData = frontDraftDataUrl;
    const prevBackData = backDraftDataUrl;

    setFrontText(prevBackText);
    setBackText(prevFrontText);
    setFrontImageId(prevBackImgId);
    setBackImageId(prevFrontImgId);
    setFrontDraftDataUrl(prevBackData);
    setBackDraftDataUrl(prevFrontData);
  };

  const handleTogglePlacement = (nextSide: 'front' | 'back') => {
    if (nextSide === placement) return;
    handleSwapFrontBack();
  };

  const handleTriggerCanvasLasso = (side: 'front' | 'back') => {
    if (!onRequestCanvasLasso || !activeSourceRef) return;
    onRequestCanvasLasso({
      sourceRef: activeSourceRef,
      deckId: selectedDeckId,
      frontText,
      backText,
      frontImageId,
      backImageId,
      frontImageDataUrl: frontDraftDataUrl,
      backImageDataUrl: backDraftDataUrl,
      placement,
      capturingSide: side,
      isCloze: activeIsCloze,
      originalText: activeOriginalText,
    });
  };

  const attachBlobToSide = async (side: 'front' | 'back', blob: Blob, name: string) => {
    setBusySide(side);
    setAiError(null);
    try {
      const saved = await compressAndSaveFlashcardImage(blob, name);
      if (side === 'front') {
        setFrontImageId(saved.id);
        setFrontDraftDataUrl(undefined);
      } else {
        setBackImageId(saved.id);
        setBackDraftDataUrl(undefined);
      }
    } catch (err) {
      setAiError((err as Error).message || 'Could not attach image.');
    } finally {
      setBusySide(null);
    }
  };

  const handlePickImage = async (side: 'front' | 'back') => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker(FLASHCARD_IMAGE_ACCEPT);
        if (picked) {
          if (!isSupportedFlashcardImage(picked)) {
            setAiError('Please select a PNG, JPG, WEBP, or SVG diagram.');
            return;
          }
          await attachBlobToSide(side, picked, picked.name);
        }
      } catch (err) {
        setAiError((err as Error).message || 'Could not pick image.');
      }
      return;
    }
    if (side === 'front') frontFileRef.current?.click();
    else backFileRef.current?.click();
  };

  const handleFileChange = (
    side: 'front' | 'back',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isSupportedFlashcardImage(file)) {
      setAiError('Unsupported image format. Please use PNG, JPG, WEBP, or SVG.');
      return;
    }
    void attachBlobToSide(side, file, file.name);
  };

  const handlePaste = (side: 'front' | 'back', e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pasted = extractImageFromClipboardEvent(e);
    if (!pasted) return;
    e.preventDefault();
    const ext = pasted.type.split('/')[1] || 'png';
    void attachBlobToSide(side, pasted, `pasted-${side}-${Date.now()}.${ext}`);
  };

  const handleAutoGenerateQA = async () => {
    if (aiGenerating) return;
    const sourceText =
      activeOriginalText.trim() || backText.trim() || frontText.trim();
    if (!sourceText) {
      setAiError('Add a short prompt or select text first for AI Q&A generation.');
      return;
    }

    setAiGenerating(true);
    setAiError(null);
    try {
      const qa = await generateFlashcardQA({
        sourceText,
        noteTitle: activeSourceRef.noteTitle,
      });
      setFrontText(qa.front);
      setBackText(qa.back);
    } catch (err) {
      setAiError((err as Error).message || 'AI Q&A generation failed.');
    } finally {
      setAiGenerating(false);
    }
  };

  const handleCreateDeckInline = async () => {
    const clean = newDeckTitle.trim();
    if (!clean) return;
    const deck: Deck = {
      id: `deck-${Date.now()}`,
      title: clean,
      description: 'Created from Notes selection',
      createdAt: Date.now(),
    };
    await db.decks.add(deck);
    setDecks((prev) => [deck, ...prev]);
    setSelectedDeckId(deck.id);
    setNewDeckTitle('');
    setIsCreatingDeck(false);
  };

  const hasFront = Boolean(frontText.trim() || hasFrontImage);
  const hasBack = Boolean(backText.trim() || hasBackImage);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (saving || !hasFront || !hasBack) return;

    setSaving(true);
    try {
      let targetDeck = decks.find((d) => d.id === selectedDeckId);
      if (!targetDeck) {
        const createdDeck: Deck = {
          id: `deck-notes-${Date.now()}`,
          title: activeSourceRef.noteTitle || 'Study Notes Deck',
          description: 'Flashcards linked directly to StudyFey notes.',
          createdAt: Date.now(),
        };
        await db.decks.add(createdDeck);
        targetDeck = createdDeck;
      }

      // Convert any cropped note snapshot dataURL into a Blob stored in StudyFeyFlashcardMediaDB
      let resolvedFrontImageId = frontImageId;
      let resolvedBackImageId = backImageId;

      if (!resolvedFrontImageId && frontDraftDataUrl) {
        const savedFront = await saveDataUrlToFlashcardMedia(
          frontDraftDataUrl,
          `note-clip-front-${Date.now()}.png`
        );
        resolvedFrontImageId = savedFront.id;
      }
      if (!resolvedBackImageId && backDraftDataUrl) {
        const savedBack = await saveDataUrlToFlashcardMedia(
          backDraftDataUrl,
          `note-clip-back-${Date.now()}.png`
        );
        resolvedBackImageId = savedBack.id;
      }

      const now = Date.now();
      const newCard: Flashcard = {
        id: `card-note-${now}-${Math.random().toString(36).slice(2, 6)}`,
        deckId: targetDeck.id,
        noteId: activeSourceRef.noteId,
        front: frontText.trim(),
        back: backText.trim(),
        ...(resolvedFrontImageId ? { frontImageId: resolvedFrontImageId } : {}),
        ...(resolvedBackImageId ? { backImageId: resolvedBackImageId } : {}),
        sourceRef: activeSourceRef,
        fsrs: createInitialFsrsState(now),
        interval: 0,
        repetition: 0,
        efactor: 2.5,
        dueDate: now,
      };

      await db.cards.add(newCard);
      onSaved(newCard, targetDeck.title);
      onClose();
    } catch (err) {
      setAiError((err as Error).message || 'Could not save flashcard.');
      setSaving(false);
    }
  };

  const sourceBadge = formatFlashcardSourceBadge(activeSourceRef);

  return (
    <div
      className="fixed inset-0 z-[75] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <form
        onSubmit={handleSave}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-full sm:max-w-xl md:max-w-2xl bg-oled-panel border-t sm:border border-oled-border rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden text-oled-text flex flex-col max-h-[94dvh] sm:max-h-[90dvh]"
      >
        <input
          ref={frontFileRef}
          type="file"
          accept={FLASHCARD_IMAGE_ACCEPT}
          onChange={(e) => handleFileChange('front', e)}
          className="sr-only"
        />
        <input
          ref={backFileRef}
          type="file"
          accept={FLASHCARD_IMAGE_ACCEPT}
          onChange={(e) => handleFileChange('back', e)}
          className="sr-only"
        />

        {/* Mobile sheet drag pill */}
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 shrink-0">
          <span className="w-10 h-1 rounded-full bg-zinc-600/70" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 border-b border-oled-border shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 flex-shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex items-center gap-2 flex-wrap">
                <h2 className="text-sm font-bold text-white">
                  {activeIsCloze ? 'Create Cloze Flashcard' : 'Create Linked Flashcard'}
                </h2>
                {activeIsCloze && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-amber-500/20 border border-amber-500/40 text-amber-300">
                    {'{{c1::Cloze}}'}
                  </span>
                )}
                {hasFrontImage && hasBackImage && (
                  <span className="px-2 py-0.5 rounded-full text-[10px] font-bold bg-emerald-500/15 border border-emerald-500/35 text-emerald-300">
                    2-Sided Visual Card
                  </span>
                )}
              </div>
              <div className="flex items-center gap-1.5 text-[11px] text-brand-300 mt-0.5 truncate">
                <MapPin className="w-3 h-3 flex-shrink-0" />
                <span className="truncate">{sourceBadge}</span>
              </div>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition min-h-[40px] min-w-[40px] flex items-center justify-center"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-4 sm:p-5 overflow-y-auto space-y-4 flex-1 min-h-0">
          {/* Deck Selector + AI Auto-Generate Bar */}
          <div className="flex flex-wrap items-end justify-between gap-3">
            <div className="flex-1 min-w-[200px]">
              <div className="flex items-center justify-between mb-1">
                <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted">
                  Target Deck
                </label>
                <button
                  type="button"
                  onClick={() => setIsCreatingDeck((prev) => !prev)}
                  className="text-[11px] text-brand-300 hover:underline flex items-center gap-0.5"
                >
                  <Plus className="w-3 h-3" />
                  <span>New Deck</span>
                </button>
              </div>
              {isCreatingDeck ? (
                <div className="flex items-center gap-1.5">
                  <input
                    type="text"
                    dir="auto"
                    value={newDeckTitle}
                    onChange={(e) => setNewDeckTitle(e.target.value)}
                    placeholder="Deck name..."
                    className="flex-1 bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500 min-h-[40px]"
                  />
                  <button
                    type="button"
                    onClick={() => void handleCreateDeckInline()}
                    className="px-3 py-2 rounded-xl bg-brand-500 text-white text-xs font-semibold min-h-[40px]"
                  >
                    Add
                  </button>
                </div>
              ) : (
                <select
                  value={selectedDeckId}
                  onChange={(e) => setSelectedDeckId(e.target.value)}
                  className="w-full bg-oled-card border border-oled-border rounded-xl px-3 py-2 text-xs text-white focus:outline-none focus:border-brand-500 min-h-[40px]"
                >
                  {decks.length === 0 ? (
                    <option value="">
                      Auto-create "{activeSourceRef.noteTitle || 'Study Notes Deck'}"
                    </option>
                  ) : (
                    decks.map((d) => (
                      <option key={d.id} value={d.id}>
                        {d.title}
                      </option>
                    ))
                  )}
                </select>
              )}
            </div>

            {aiStatus.available && (
              <button
                type="button"
                disabled={aiGenerating}
                onClick={() => void handleAutoGenerateQA()}
                className="flex items-center gap-1.5 px-3 py-2 rounded-xl bg-accent-500/20 border border-accent-500/40 hover:bg-accent-500/30 text-accent-200 text-xs font-semibold transition disabled:opacity-50 min-h-[40px]"
                title={`Auto-generate Front & Back using ${aiStatus.providerLabel}`}
              >
                {aiGenerating ? (
                  <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <Sparkles className="w-3.5 h-3.5" />
                )}
                <span>{aiGenerating ? 'Generating...' : 'Auto-Generate Q&A'}</span>
              </button>
            )}
          </div>

          {aiError && (
            <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs flex items-center gap-2">
              <AlertCircle className="w-4 h-4 flex-shrink-0" />
              <span>{aiError}</span>
            </div>
          )}

          {/* Selection Placement & Two-Sided Swap Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs">
            <div className="flex items-center gap-1.5">
              <span className="text-oled-muted text-[11px]">Primary side:</span>
              <button
                type="button"
                onClick={() => handleTogglePlacement('front')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                  placement === 'front'
                    ? 'bg-brand-500 text-white'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                Front
              </button>
              <button
                type="button"
                onClick={() => handleTogglePlacement('back')}
                className={`px-2.5 py-1 rounded-lg font-semibold transition ${
                  placement === 'back'
                    ? 'bg-brand-500 text-white'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                Back
              </button>
            </div>

            <button
              type="button"
              onClick={handleSwapFrontBack}
              className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border hover:border-cyan-500/50 text-zinc-200 hover:text-white text-[11px] font-semibold transition"
              title="Swap Front and Back images & text"
            >
              <ArrowLeftRight className="w-3.5 h-3.5 text-cyan-400" />
              <span>Swap Front ↔ Back</span>
            </button>
          </div>

          {/* Front Field */}
          <div className="space-y-2 p-3 rounded-2xl bg-oled-card/55 border border-oled-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted">
                Front (Question / Prompt)
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {allowCanvasLasso && !hasFrontImage && (
                  <button
                    type="button"
                    onClick={() => handleTriggerCanvasLasso('front')}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition ${
                      hasBackImage
                        ? 'bg-cyan-500 hover:bg-cyan-400 text-zinc-950 shadow-sm'
                        : 'bg-cyan-500/15 border border-cyan-500/40 hover:bg-cyan-500/25 text-cyan-300'
                    }`}
                    title="Minimize modal and circle the Front directly on your Stylus Canvas"
                  >
                    <Lasso className="w-3.5 h-3.5" />
                    <span>Lasso Front from Canvas</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busySide === 'front'}
                  onClick={() => void handlePickImage('front')}
                  className="px-2 py-1.5 rounded-lg bg-brand-500/15 border border-brand-500/30 hover:bg-brand-500/25 text-brand-300 text-[10px] font-semibold flex items-center gap-1 transition"
                >
                  <ImageIcon className="w-3 h-3" />
                  <span>{busySide === 'front' ? 'Saving...' : 'Upload Image'}</span>
                </button>
              </div>
            </div>

            {hasFrontImage && (
              <div className="p-2.5 rounded-xl bg-oled-bg border border-oled-border flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-oled-muted">
                  <span className="flex items-center gap-1 font-medium">
                    <ImageIcon className="w-3 h-3 text-brand-400" />
                    <span>Front Canvas Capture</span>
                  </span>
                  <div className="flex items-center gap-2">
                    {allowCanvasLasso && (
                      <button
                        type="button"
                        onClick={() => handleTriggerCanvasLasso('front')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-cyan-500/15 border border-cyan-500/35 text-cyan-300 hover:bg-cyan-500/25 font-semibold transition"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Re-capture</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setFrontImageId(undefined);
                        setFrontDraftDataUrl(undefined);
                      }}
                      className="text-rose-400 hover:underline font-medium"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <div className="flex justify-center">
                  <FlashcardSideImage
                    imageId={frontImageId}
                    legacyDataUrl={frontDraftDataUrl}
                    alt="Flashcard front diagram"
                    compact
                  />
                </div>
              </div>
            )}

            <textarea
              dir="auto"
              rows={hasFrontImage ? 2 : 3}
              value={frontText}
              onChange={(e) => setFrontText(e.target.value)}
              onPaste={(e) => handlePaste('front', e)}
              placeholder={
                hasFrontImage
                  ? 'Optional question caption or LaTeX ($E=mc^2$) alongside front capture...'
                  : 'Write question, {{c1::cloze term}}, KaTeX math ($E=mc^2$), or Ctrl+V paste diagram...'
              }
              className="w-full bg-oled-bg border border-oled-border rounded-xl p-3 text-xs text-white font-mono focus:outline-none focus:border-brand-500 resize-none"
            />
          </div>

          {/* Back Field */}
          <div className="space-y-2 p-3 rounded-2xl bg-oled-card/55 border border-oled-border">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted">
                Back (Answer / Derivation)
              </label>
              <div className="flex flex-wrap items-center gap-1.5">
                {allowCanvasLasso && !hasBackImage && (
                  <button
                    type="button"
                    onClick={() => handleTriggerCanvasLasso('back')}
                    className={`px-2.5 py-1.5 rounded-lg text-[11px] font-bold flex items-center gap-1.5 transition ${
                      hasFrontImage
                        ? 'bg-emerald-500 hover:bg-emerald-400 text-zinc-950 shadow-sm'
                        : 'bg-emerald-500/15 border border-emerald-500/40 hover:bg-emerald-500/25 text-emerald-300'
                    }`}
                    title="Minimize modal and circle the Back answer directly on your Stylus Canvas"
                  >
                    <Lasso className="w-3.5 h-3.5" />
                    <span>Lasso Back from Canvas</span>
                  </button>
                )}
                <button
                  type="button"
                  disabled={busySide === 'back'}
                  onClick={() => void handlePickImage('back')}
                  className="px-2 py-1.5 rounded-lg bg-emerald-500/15 border border-emerald-500/30 hover:bg-emerald-500/25 text-emerald-300 text-[10px] font-semibold flex items-center gap-1 transition"
                >
                  <ImageIcon className="w-3 h-3" />
                  <span>{busySide === 'back' ? 'Saving...' : 'Upload Image'}</span>
                </button>
              </div>
            </div>

            {hasBackImage && (
              <div className="p-2.5 rounded-xl bg-oled-bg border border-oled-border flex flex-col gap-2">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[10px] text-oled-muted">
                  <span className="flex items-center gap-1 font-medium">
                    <ImageIcon className="w-3 h-3 text-emerald-400" />
                    <span>Back Canvas Capture</span>
                  </span>
                  <div className="flex items-center gap-2">
                    {allowCanvasLasso && (
                      <button
                        type="button"
                        onClick={() => handleTriggerCanvasLasso('back')}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-md bg-emerald-500/15 border border-emerald-500/35 text-emerald-300 hover:bg-emerald-500/25 font-semibold transition"
                      >
                        <RotateCcw className="w-3 h-3" />
                        <span>Re-capture</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setBackImageId(undefined);
                        setBackDraftDataUrl(undefined);
                      }}
                      className="text-rose-400 hover:underline font-medium"
                    >
                      Remove
                    </button>
                  </div>
                </div>
                <div className="flex justify-center">
                  <FlashcardSideImage
                    imageId={backImageId}
                    legacyDataUrl={backDraftDataUrl}
                    alt="Flashcard back diagram"
                    compact
                  />
                </div>
              </div>
            )}

            <textarea
              dir="auto"
              rows={hasBackImage ? 2 : 3}
              value={backText}
              onChange={(e) => setBackText(e.target.value)}
              onPaste={(e) => handlePaste('back', e)}
              placeholder={
                hasBackImage
                  ? 'Optional answer note or LaTeX derivation alongside back capture...'
                  : 'Write the answer, formula, or click "Lasso Back from Canvas" to circle your handwritten solution...'
              }
              className="w-full bg-oled-bg border border-oled-border rounded-xl p-3 text-xs text-white font-mono focus:outline-none focus:border-brand-500 resize-none"
            />
          </div>

          <div className="flex items-center gap-1.5 text-[10px] text-oled-muted">
            <Clipboard className="w-3 h-3 text-brand-400 flex-shrink-0" />
            <span>
              Capture both Front &amp; Back straight from your Stylus Canvas, or paste images (`Ctrl+V`) directly. Stored offline as Blobs.
            </span>
          </div>
        </div>

        {/* Sticky Footer (stays above mobile on-screen keyboard) */}
        <div className="px-4 sm:px-5 py-3.5 pb-safe border-t border-oled-border bg-oled-card/90 backdrop-blur-md flex items-center justify-end gap-2 shrink-0 sticky bottom-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 rounded-xl border border-oled-border text-xs font-medium text-oled-muted hover:text-white hover:bg-oled-hover transition min-h-[44px]"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || busySide !== null || !hasFront || !hasBack}
            className="flex items-center gap-1.5 px-5 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold shadow-sm transition disabled:opacity-40 min-h-[44px]"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Flashcard'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
