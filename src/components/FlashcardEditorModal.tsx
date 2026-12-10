import React, { useEffect, useRef, useState } from 'react';
import {
  Check,
  Clipboard,
  Eraser,
  Image as ImageIcon,
  Layers,
  PenTool,
  Trash2,
  X,
} from 'lucide-react';
import type { Flashcard } from '../types';
import {
  compressAndSaveFlashcardImage,
  extractImageFromClipboardEvent,
  FLASHCARD_IMAGE_ACCEPT,
  isSupportedFlashcardImage,
} from '../utils/flashcardMedia';
import {
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
} from '../utils/nativeBridge';
import { FlashcardSideImage } from './FlashcardImageLightbox';
import { AudioCaptureControl } from './AudioCaptureControl';
import { InlineAudioPlayer } from './InlineAudioPlayer';
import { RichCardContent } from './RichCardContent';

interface QuickSketchPadProps {
  sideLabel: string;
  onSaveBlob: (blob: Blob) => void;
  onCancel: () => void;
}

const QuickSketchPad: React.FC<QuickSketchPadProps> = ({
  sideLabel,
  onSaveBlob,
  onCancel,
}) => {
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const drawingRef = useRef(false);
  const lastPointRef = useRef<{ x: number; y: number } | null>(null);
  const [penColor, setPenColor] = useState('#111827');
  const [penSize, setPenSize] = useState(3);
  const [hasInk, setHasInk] = useState(false);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
  }, []);

  const getCoords = (e: React.PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / Math.max(1, rect.width)) * canvas.width,
      y: ((e.clientY - rect.top) / Math.max(1, rect.height)) * canvas.height,
    };
  };

  const handlePointerDown = (e: React.PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    drawingRef.current = true;
    const pt = getCoords(e);
    lastPointRef.current = pt;
    const ctx = canvasRef.current?.getContext('2d');
    if (ctx) {
      ctx.fillStyle = penColor;
      ctx.beginPath();
      ctx.arc(pt.x, pt.y, penSize / 2, 0, Math.PI * 2);
      ctx.fill();
      setHasInk(true);
    }
  };

  const handlePointerMove = (e: React.PointerEvent<HTMLCanvasElement>) => {
    if (!drawingRef.current || !lastPointRef.current) return;
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!ctx) return;
    const pt = getCoords(e);
    ctx.strokeStyle = penColor;
    ctx.lineWidth = penSize * (e.pointerType === 'pen' ? 0.7 + (e.pressure || 0.5) * 0.8 : 1);
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(lastPointRef.current.x, lastPointRef.current.y);
    ctx.lineTo(pt.x, pt.y);
    ctx.stroke();
    lastPointRef.current = pt;
    setHasInk(true);
  };

  const handlePointerUp = () => {
    drawingRef.current = false;
    lastPointRef.current = null;
  };

  const handleClear = () => {
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!canvas || !ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    setHasInk(false);
  };

  const handleAttach = () => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    canvas.toBlob(
      (blob) => {
        if (blob) onSaveBlob(blob);
      },
      'image/webp',
      0.9
    );
  };

  return (
    <div className="p-3 rounded-xl bg-oled-card border border-brand-500/40 space-y-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-[11px] font-bold text-brand-300 flex items-center gap-1.5">
          <PenTool className="w-3.5 h-3.5" />
          <span>Quick-Sketch Diagram ({sideLabel})</span>
        </span>
        <div className="flex items-center gap-1.5">
          {['#111827', '#2563eb', '#dc2626', '#059669'].map((hex) => (
            <button
              key={hex}
              type="button"
              onClick={() => setPenColor(hex)}
              className={`w-4 h-4 rounded-full border ${
                penColor === hex ? 'border-white scale-110 ring-2 ring-brand-400' : 'border-zinc-500'
              }`}
              style={{ backgroundColor: hex }}
              aria-label={`Ink color ${hex}`}
            />
          ))}
          <select
            value={penSize}
            onChange={(e) => setPenSize(Number(e.target.value))}
            className="ml-1 bg-oled-bg border border-oled-border rounded px-1.5 py-0.5 text-[10px] text-white"
          >
            <option value={2}>Fine</option>
            <option value={3}>Med</option>
            <option value={5}>Bold</option>
          </select>
          <button
            type="button"
            onClick={handleClear}
            className="p-1 rounded-lg bg-oled-bg border border-oled-border text-zinc-300 hover:text-white"
            title="Clear sketch"
          >
            <Eraser className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>

      <canvas
        ref={canvasRef}
        width={760}
        height={320}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="w-full h-40 rounded-lg border border-zinc-600 bg-white touch-none cursor-crosshair block"
      />

      <div className="flex items-center justify-end gap-2">
        <button
          type="button"
          onClick={onCancel}
          className="px-2.5 py-1 rounded-lg text-[11px] text-oled-muted hover:text-white"
        >
          Cancel
        </button>
        <button
          type="button"
          disabled={!hasInk}
          onClick={handleAttach}
          className="px-3 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 disabled:opacity-40 text-white text-[11px] font-semibold"
        >
          Attach Sketch
        </button>
      </div>
    </div>
  );
};

export interface FlashcardEditorResult {
  front: string;
  back: string;
  frontImageId?: string;
  backImageId?: string;
  frontAudioId?: string;
  backAudioId?: string;
  clearLegacyFrontDataUrl?: boolean;
  clearLegacyBackDataUrl?: boolean;
}

interface FlashcardEditorModalProps {
  isOpen: boolean;
  deckTitle: string;
  editingCard?: Flashcard | null;
  onClose: () => void;
  onSave: (result: FlashcardEditorResult) => Promise<void> | void;
}

export const FlashcardEditorModal: React.FC<FlashcardEditorModalProps> = ({
  isOpen,
  deckTitle,
  editingCard,
  onClose,
  onSave,
}) => {
  const [front, setFront] = useState('');
  const [back, setBack] = useState('');
  const [frontImageId, setFrontImageId] = useState<string | undefined>(undefined);
  const [backImageId, setBackImageId] = useState<string | undefined>(undefined);
  const [frontAudioId, setFrontAudioId] = useState<string | undefined>(undefined);
  const [backAudioId, setBackAudioId] = useState<string | undefined>(undefined);
  const [legacyFrontDataUrl, setLegacyFrontDataUrl] = useState<string | undefined>(undefined);
  const [legacyBackDataUrl, setLegacyBackDataUrl] = useState<string | undefined>(undefined);
  const [sketchSide, setSketchSide] = useState<'front' | 'back' | null>(null);
  const [busySide, setBusySide] = useState<'front' | 'back' | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const frontFileRef = useRef<HTMLInputElement | null>(null);
  const backFileRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setFront(editingCard?.front || '');
    setBack(editingCard?.back || '');
    setFrontImageId(editingCard?.frontImageId);
    setBackImageId(editingCard?.backImageId);
    setFrontAudioId(editingCard?.frontAudioId);
    setBackAudioId(editingCard?.backAudioId);
    setLegacyFrontDataUrl(editingCard?.frontImageDataUrl);
    setLegacyBackDataUrl(editingCard?.backImageDataUrl);
    setSketchSide(null);
    setBusySide(null);
    setSaving(false);
    setErrorMsg(null);
  }, [isOpen, editingCard]);

  if (!isOpen) return null;

  const attachBlobToSide = async (side: 'front' | 'back', blob: Blob, fileName: string) => {
    setBusySide(side);
    setErrorMsg(null);
    try {
      const saved = await compressAndSaveFlashcardImage(blob, fileName);
      if (side === 'front') {
        setFrontImageId(saved.id);
        setLegacyFrontDataUrl(undefined);
      } else {
        setBackImageId(saved.id);
        setLegacyBackDataUrl(undefined);
      }
    } catch (err) {
      setErrorMsg((err as Error).message || 'Could not process attached image.');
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
            setErrorMsg('Please select a PNG, JPG, WEBP, or SVG image.');
            return;
          }
          await attachBlobToSide(side, picked, picked.name);
        }
      } catch (err) {
        setErrorMsg((err as Error).message || 'Could not pick image.');
      }
      return;
    }

    if (side === 'front') {
      frontFileRef.current?.click();
    } else {
      backFileRef.current?.click();
    }
  };

  const handleFileInputChange = (
    side: 'front' | 'back',
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!isSupportedFlashcardImage(file)) {
      setErrorMsg('Unsupported image format. Please use PNG, JPG, WEBP, or SVG.');
      return;
    }
    void attachBlobToSide(side, file, file.name);
  };

  const handleSidePaste = (side: 'front' | 'back', e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const pastedImage = extractImageFromClipboardEvent(e);
    if (!pastedImage) return;
    e.preventDefault();
    const ext = pastedImage.type.split('/')[1] || 'png';
    void attachBlobToSide(side, pastedImage, `pasted-${side}-${Date.now()}.${ext}`);
  };

  const canSave =
    (front.trim().length > 0 || Boolean(frontImageId || legacyFrontDataUrl || frontAudioId)) &&
    (back.trim().length > 0 || Boolean(backImageId || legacyBackDataUrl || backAudioId));

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!canSave || saving) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      await onSave({
        front: front.trim(),
        back: back.trim(),
        frontImageId,
        backImageId,
        frontAudioId,
        backAudioId,
        clearLegacyFrontDataUrl: Boolean(editingCard?.frontImageDataUrl && !legacyFrontDataUrl),
        clearLegacyBackDataUrl: Boolean(editingCard?.backImageDataUrl && !legacyBackDataUrl),
      });
      onClose();
    } catch (err) {
      setErrorMsg((err as Error).message || 'Failed to save flashcard.');
      setSaving(false);
    }
  };

  const renderSideEditor = (
    side: 'front' | 'back',
    label: string,
    placeholder: string,
    value: string,
    onChange: (next: string) => void,
    imageId: string | undefined,
    legacyUrl: string | undefined,
    onRemoveImage: () => void,
    audioId: string | undefined,
    onSetAudioId: (nextId: string | undefined) => void
  ) => {
    const hasImage = Boolean(imageId || legacyUrl);
    return (
      <div className="space-y-2 p-3.5 rounded-2xl bg-oled-card/70 border border-oled-border">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <label className="text-[11px] uppercase font-bold tracking-wider text-oled-muted">
            {label}
          </label>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={busySide === side}
              onClick={() => void handlePickImage(side)}
              className="px-2.5 py-1 rounded-lg bg-brand-500/15 border border-brand-500/35 hover:bg-brand-500/25 text-brand-300 text-[11px] font-semibold flex items-center gap-1 transition"
            >
              <ImageIcon className="w-3.5 h-3.5" />
              <span>{busySide === side ? 'Compressing...' : 'Add Image / Diagram'}</span>
            </button>
            <button
              type="button"
              onClick={() => setSketchSide((prev) => (prev === side ? null : side))}
              className={`px-2.5 py-1 rounded-lg border text-[11px] font-semibold flex items-center gap-1 transition ${
                sketchSide === side
                  ? 'bg-accent-500/25 border-accent-400 text-accent-200'
                  : 'bg-oled-bg border-oled-border text-zinc-300 hover:text-white'
              }`}
              title="Draw a quick diagram or equation with stylus or touch"
            >
              <PenTool className="w-3 h-3" />
              <span>Quick-Sketch</span>
            </button>
          </div>
        </div>

        {sketchSide === side && (
          <QuickSketchPad
            sideLabel={side === 'front' ? 'Front' : 'Back'}
            onCancel={() => setSketchSide(null)}
            onSaveBlob={(blob) => {
              setSketchSide(null);
              void attachBlobToSide(side, blob, `quick-sketch-${side}-${Date.now()}.webp`);
            }}
          />
        )}

        {hasImage && (
          <div className="flex items-center justify-between gap-3 p-2.5 rounded-xl bg-oled-bg border border-oled-border">
            <FlashcardSideImage
              imageId={imageId}
              legacyDataUrl={legacyUrl}
              alt={`${label} attached diagram`}
              compact
              lazy={false}
            />
            <button
              type="button"
              onClick={onRemoveImage}
              className="px-2.5 py-1.5 rounded-lg bg-red-500/10 border border-red-500/30 text-red-300 hover:bg-red-500/20 text-[11px] font-semibold flex items-center gap-1 transition flex-shrink-0"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
          </div>
        )}

        <textarea
          value={value}
          onChange={(e) => onChange(e.target.value)}
          onPaste={(e) => handleSidePaste(side, e)}
          placeholder={placeholder}
          rows={3}
          className="w-full bg-oled-bg border border-oled-border rounded-xl p-3 text-xs text-white focus:outline-none focus:border-brand-500 resize-y font-mono"
        />

        {value.trim().length > 0 && (
          <div className="p-2.5 rounded-xl bg-oled-bg/70 border border-oled-border/80 space-y-1">
            <span className="block text-[9px] font-bold uppercase tracking-wider text-oled-muted">
              Live Preview
            </span>
            <RichCardContent content={value} compact />
          </div>
        )}

        {/* Audio Attachment / Voice Recording */}
        <div className="space-y-1.5 pt-1">
          <AudioCaptureControl
            compact
            defaultLabel={side === 'front' ? 'Front Audio' : 'Back Audio'}
            onCaptured={(record) => onSetAudioId(record.id)}
          />
          {audioId && (
            <InlineAudioPlayer
              mediaId={audioId}
              label={side === 'front' ? 'Front Audio Clip' : 'Back Audio Clip'}
              compact
              onDelete={() => onSetAudioId(undefined)}
              className="!my-1"
            />
          )}
        </div>

        <div className="flex items-center justify-between text-[10px] text-oled-muted">
          <span className="flex items-center gap-1">
            <Clipboard className="w-3 h-3 text-brand-400" />
            <span>Tip: Paste screenshots/diagrams or attach audio clips</span>
          </span>
          <span>Image + Audio</span>
        </div>
      </div>
    );
  };

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-full sm:max-w-2xl bg-oled-panel border-t sm:border border-oled-border rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[94dvh] sm:max-h-[90dvh]"
      >
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 flex-shrink-0">
          <div className="w-10 h-1 rounded-full bg-zinc-700" />
        </div>
        <input
          ref={frontFileRef}
          type="file"
          accept={FLASHCARD_IMAGE_ACCEPT}
          onChange={(e) => handleFileInputChange('front', e)}
          className="sr-only"
        />
        <input
          ref={backFileRef}
          type="file"
          accept={FLASHCARD_IMAGE_ACCEPT}
          onChange={(e) => handleFileInputChange('back', e)}
          className="sr-only"
        />

        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 border-b border-oled-border flex-shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 flex-shrink-0">
              <Layers className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <h2 className="text-sm font-bold text-white">
                {editingCard ? 'Edit Flashcard' : 'New Flashcard'}
              </h2>
              <p className="text-[11px] text-oled-muted truncate">
                Deck: {deckTitle} · Markdown, KaTeX &amp; Front/Back Diagrams
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-4">
          {errorMsg && (
            <div className="p-2.5 rounded-xl bg-red-500/10 border border-red-500/30 text-red-300 text-xs">
              {errorMsg}
            </div>
          )}

          {renderSideEditor(
            'front',
            'Front (Question / Prompt / Diagram / Audio)',
            'Prompt or equation (e.g. $F = ma$) — or attach diagram/audio...',
            front,
            setFront,
            frontImageId,
            legacyFrontDataUrl,
            () => {
              setFrontImageId(undefined);
              setLegacyFrontDataUrl(undefined);
            },
            frontAudioId,
            setFrontAudioId
          )}

          {renderSideEditor(
            'back',
            'Back (Answer / Labeled Diagram / Audio)',
            'Answer, derivation ($$\\int x\\,dx$$), diagram, or pronunciation audio...',
            back,
            setBack,
            backImageId,
            legacyBackDataUrl,
            () => {
              setBackImageId(undefined);
              setLegacyBackDataUrl(undefined);
            },
            backAudioId,
            setBackAudioId
          )}
        </div>

        {/* Footer */}
        <div className="px-4 sm:px-5 py-3.5 pb-safe border-t border-oled-border bg-oled-card/90 backdrop-blur-sm flex items-center justify-end gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 rounded-xl border border-oled-border text-xs font-medium text-oled-muted hover:text-white hover:bg-oled-hover transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={!canSave || saving || busySide !== null}
            className="flex items-center justify-center gap-1.5 px-5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold shadow-sm transition disabled:opacity-40"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : editingCard ? 'Save Changes' : 'Add Flashcard'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
