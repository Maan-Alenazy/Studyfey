import React, { useMemo, useRef, useState } from 'react';
import { Check, MapPin, Trash2, X } from 'lucide-react';
import type { DiagramPin } from '../../types/exam';
import { useMediaBlobUrl } from '../../db/examsStore';
import { seededShuffle } from '../../utils/examGrading';

export interface DiagramLabelerProps {
  imageMediaId?: string;
  pins: DiagramPin[];
  mode: 'edit' | 'take' | 'review';
  inputMode?: 'typed' | 'dropdown';
  seedKey?: string;
  /** Student answers keyed by pin.id */
  answers?: Record<string, string>;
  /** Grading flags keyed by pin.id (for review/practice feedback) */
  gradeFlags?: Record<string, boolean>;
  onChangePins?: (pins: DiagramPin[]) => void;
  onChangeAnswers?: (nextAnswers: Record<string, string>) => void;
}

export const DiagramLabeler: React.FC<DiagramLabelerProps> = ({
  imageMediaId,
  pins,
  mode,
  inputMode = 'typed',
  seedKey = 'diagram',
  answers = {},
  gradeFlags,
  onChangePins,
  onChangeAnswers,
}) => {
  const { url, loading, error } = useMediaBlobUrl(imageMediaId);
  const imgContainerRef = useRef<HTMLDivElement | null>(null);
  const [selectedPinId, setSelectedPinId] = useState<string | null>(pins[0]?.id ?? null);

  // Shuffled dropdown word bank for Dropdown Bank mode
  const wordBank = useMemo(() => {
    const labels = Array.from(
      new Set(pins.map((p) => p.label.trim()).filter(Boolean))
    );
    return seededShuffle(labels, seedKey);
  }, [pins, seedKey]);

  const handleImageClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (mode !== 'edit' || !onChangePins) return;
    const rect = imgContainerRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0 || rect.height <= 0) return;

    const xPercent = Math.round(((e.clientX - rect.left) / rect.width) * 1000) / 10;
    const yPercent = Math.round(((e.clientY - rect.top) / rect.height) * 1000) / 10;
    const clampedX = Math.max(2, Math.min(98, xPercent));
    const clampedY = Math.max(2, Math.min(98, yPercent));

    const nextNum = pins.length + 1;
    const newPin: DiagramPin = {
      id: `pin-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      number: nextNum,
      xPercent: clampedX,
      yPercent: clampedY,
      label: `Part ${nextNum}`,
      synonyms: [],
    };
    onChangePins([...pins, newPin]);
    setSelectedPinId(newPin.id);
  };

  const handleUpdatePin = (pinId: string, patch: Partial<DiagramPin>) => {
    if (!onChangePins) return;
    onChangePins(pins.map((p) => (p.id === pinId ? { ...p, ...patch } : p)));
  };

  const handleDeletePin = (pinId: string) => {
    if (!onChangePins) return;
    const remaining = pins
      .filter((p) => p.id !== pinId)
      .map((p, idx) => ({ ...p, number: idx + 1 }));
    onChangePins(remaining);
    if (selectedPinId === pinId) {
      setSelectedPinId(remaining[0]?.id ?? null);
    }
  };

  const handleAnswerChange = (pinId: string, value: string) => {
    if (!onChangeAnswers) return;
    onChangeAnswers({ ...answers, [pinId]: value });
  };

  return (
    <div className="space-y-3">
      {/* Image Canvas with Normalized % Pin Overlay */}
      <div className="rounded-xl border border-oled-border bg-black/40 p-2 flex flex-col items-center">
        {mode === 'edit' && (
          <p className="text-[11px] text-brand-300 mb-1.5 self-start flex items-center gap-1">
            <MapPin className="w-3.5 h-3.5" />
            <span>
              Tap or click anywhere on the diagram to drop a numbered pin (% coordinates scale cleanly across screens).
            </span>
          </p>
        )}

        {!imageMediaId ? (
          <div className="w-full py-10 text-center text-xs text-oled-muted">
            Attach a diagram image or PDF snip to place labeled pins.
          </div>
        ) : loading ? (
          <div className="w-full py-10 text-center text-xs text-oled-muted">
            Loading diagram...
          </div>
        ) : error || !url ? (
          <div className="w-full py-10 text-center text-xs text-rose-400">
            Diagram image could not be loaded from local storage.
          </div>
        ) : (
          <div
            ref={imgContainerRef}
            onClick={handleImageClick}
            className={`relative inline-block max-w-full select-none ${
              mode === 'edit' ? 'cursor-crosshair' : ''
            }`}
          >
            <img
              src={url}
              alt="Diagram for area labeling"
              draggable={false}
              className="block max-w-full max-h-[380px] rounded-lg object-contain"
            />
            {pins.map((pin) => {
              const isSelected = selectedPinId === pin.id;
              const isReviewed = Boolean(gradeFlags && pin.id in gradeFlags);
              const isCorrect = isReviewed ? Boolean(gradeFlags?.[pin.id]) : false;

              let pinStyle = 'bg-brand-500 border-white text-white';
              if (isReviewed) {
                pinStyle = isCorrect
                  ? 'bg-emerald-500 border-emerald-200 text-white'
                  : 'bg-rose-500 border-rose-200 text-white';
              } else if (isSelected) {
                pinStyle = 'bg-accent-500 border-white text-white ring-4 ring-accent-400/40';
              }

              return (
                <button
                  key={pin.id}
                  type="button"
                  onClick={(ev) => {
                    ev.stopPropagation();
                    setSelectedPinId(pin.id);
                  }}
                  style={{
                    left: `${pin.xPercent}%`,
                    top: `${pin.yPercent}%`,
                  }}
                  aria-label={`Diagram Pin ${pin.number}`}
                  className={`absolute -translate-x-1/2 -translate-y-1/2 w-7 h-7 rounded-full border-2 font-bold text-xs flex items-center justify-center shadow-lg transition-transform hover:scale-110 ${pinStyle}`}
                >
                  {pin.number}
                </button>
              );
            })}
          </div>
        )}
      </div>

      {/* Pin Input / Editor List */}
      {pins.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {pins.map((pin) => {
            const isSelected = selectedPinId === pin.id;
            const userVal = answers[pin.id] ?? '';
            const isReviewed = Boolean(gradeFlags && pin.id in gradeFlags);
            const isCorrect = isReviewed ? Boolean(gradeFlags?.[pin.id]) : false;

            if (mode === 'edit') {
              return (
                <div
                  key={pin.id}
                  onClick={() => setSelectedPinId(pin.id)}
                  className={`p-2.5 rounded-xl border space-y-1.5 transition ${
                    isSelected
                      ? 'bg-brand-500/10 border-brand-500/50'
                      : 'bg-oled-card border-oled-border'
                  }`}
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="inline-flex items-center gap-1.5 text-xs font-bold text-white">
                      <span className="w-5 h-5 rounded-full bg-brand-500 text-white text-[11px] flex items-center justify-center">
                        {pin.number}
                      </span>
                      <span className="text-[11px] text-oled-muted font-mono">
                        ({pin.xPercent}%, {pin.yPercent}%)
                      </span>
                    </span>
                    <button
                      type="button"
                      onClick={(e) => {
                        e.stopPropagation();
                        handleDeletePin(pin.id);
                      }}
                      className="p-1 rounded-lg text-rose-400 hover:bg-rose-500/15"
                      aria-label={`Delete pin ${pin.number}`}
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                  <input
                    type="text"
                    value={pin.label}
                    onChange={(e) => handleUpdatePin(pin.id, { label: e.target.value })}
                    placeholder="Correct label"
                    className="w-full px-2.5 py-1.5 rounded-lg bg-oled-bg border border-oled-border text-xs text-white focus:outline-none focus:border-brand-500"
                  />
                  <input
                    type="text"
                    value={(pin.synonyms || []).join(' | ')}
                    onChange={(e) =>
                      handleUpdatePin(pin.id, {
                        synonyms: e.target.value
                          .split('|')
                          .map((s) => s.trim())
                          .filter(Boolean),
                      })
                    }
                    placeholder="Optional synonyms separated by |"
                    className="w-full px-2.5 py-1 rounded-lg bg-oled-bg border border-oled-border text-[11px] text-zinc-300 focus:outline-none focus:border-brand-500"
                  />
                </div>
              );
            }

            return (
              <div
                key={pin.id}
                onClick={() => setSelectedPinId(pin.id)}
                className={`p-2.5 rounded-xl border transition ${
                  isReviewed
                    ? isCorrect
                      ? 'bg-emerald-500/10 border-emerald-500/40'
                      : 'bg-rose-500/10 border-rose-500/40'
                    : isSelected
                    ? 'bg-brand-500/10 border-brand-500/50'
                    : 'bg-oled-card border-oled-border'
                }`}
              >
                <div className="flex items-center gap-2 mb-1.5">
                  <span
                    className={`w-6 h-6 rounded-full text-xs font-bold flex items-center justify-center shrink-0 ${
                      isReviewed
                        ? isCorrect
                          ? 'bg-emerald-500 text-white'
                          : 'bg-rose-500 text-white'
                        : 'bg-brand-500 text-white'
                    }`}
                  >
                    {pin.number}
                  </span>
                  <span className="text-xs font-semibold text-zinc-200">
                    Label #{pin.number}
                  </span>
                  {isReviewed && (
                    <span className="ml-auto inline-flex items-center gap-1 text-[11px] font-semibold">
                      {isCorrect ? (
                        <Check className="w-3.5 h-3.5 text-emerald-400" />
                      ) : (
                        <X className="w-3.5 h-3.5 text-rose-400" />
                      )}
                    </span>
                  )}
                </div>

                {inputMode === 'dropdown' ? (
                  <select
                    value={userVal}
                    disabled={mode === 'review'}
                    onChange={(e) => handleAnswerChange(pin.id, e.target.value)}
                    className="w-full px-2.5 py-2 rounded-lg bg-oled-bg border border-oled-border text-xs text-white focus:outline-none focus:border-brand-500 disabled:opacity-80 min-h-[38px]"
                  >
                    <option value="">-- Select label --</option>
                    {wordBank.map((lbl) => (
                      <option key={lbl} value={lbl}>
                        {lbl}
                      </option>
                    ))}
                  </select>
                ) : (
                  <input
                    type="text"
                    value={userVal}
                    disabled={mode === 'review'}
                    onChange={(e) => handleAnswerChange(pin.id, e.target.value)}
                    placeholder={`Type label for #${pin.number}...`}
                    className="w-full px-2.5 py-2 rounded-lg bg-oled-bg border border-oled-border text-xs text-white focus:outline-none focus:border-brand-500 disabled:opacity-80 min-h-[38px]"
                  />
                )}

                {isReviewed && !isCorrect && (
                  <p className="mt-1.5 text-[11px] text-emerald-300 font-medium">
                    Correct: <span className="font-bold">{pin.label}</span>
                  </p>
                )}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
};
