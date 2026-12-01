import React, { useState } from 'react';
import { Eye, EyeOff, Tag, X } from 'lucide-react';
import type { HideTapeRegion, TapePattern, TapeShape } from '../types';
import type { CameraState } from '../utils/canvasGeometry';
import { getTapePatternCss } from './TapeToolPopover';

export type HideTapeInteractionMode = 'peek' | 'toggle';

export interface DraftTapePreview {
  shape: TapeShape;
  x: number;
  y: number;
  width: number;
  height: number;
  startX?: number;
  startY?: number;
  endX?: number;
  endY?: number;
  thickness?: number;
  pattern?: TapePattern;
}

interface HideTapeOverlayProps {
  boxes: HideTapeRegion[];
  draftBox: DraftTapePreview | null;
  camera: CameraState;
  interactionMode: HideTapeInteractionMode;
  activeColor: string;
  isHideTapeToolActive: boolean;
  onToggleBox: (id: string) => void;
  onUpdateLabel: (id: string, label: string) => void;
  onDeleteBox: (id: string) => void;
}

export const HideTapeOverlay: React.FC<HideTapeOverlayProps> = ({
  boxes,
  draftBox,
  camera,
  interactionMode,
  activeColor,
  isHideTapeToolActive,
  onToggleBox,
  onUpdateLabel,
  onDeleteBox,
}) => {
  const [peekingBoxId, setPeekingBoxId] = useState<string | null>(null);
  const [editingLabelId, setEditingLabelId] = useState<string | null>(null);
  const [labelInput, setLabelInput] = useState<string>('');

  const handleBoxPointerDown = (box: HideTapeRegion, e: React.PointerEvent) => {
    e.stopPropagation();
    if (interactionMode === 'peek') {
      setPeekingBoxId(box.id);
    }
  };

  const handleBoxPointerUp = (box: HideTapeRegion, e: React.PointerEvent) => {
    e.stopPropagation();
    if (interactionMode === 'peek') {
      setPeekingBoxId(null);
    } else {
      onToggleBox(box.id);
    }
  };

  const handleBoxPointerCancelOrLeave = () => {
    if (interactionMode === 'peek' && peekingBoxId !== null) {
      setPeekingBoxId(null);
    }
  };

  const commitLabel = (id: string) => {
    onUpdateLabel(id, labelInput.trim());
    setEditingLabelId(null);
    setLabelInput('');
  };

  return (
    <div
      className="absolute inset-0 pointer-events-none z-10"
      style={{
        transform: `translate(${camera.x}px, ${camera.y}px) scale(${camera.zoom})`,
        transformOrigin: '0 0',
      }}
    >
      {boxes.map((box) => {
        const isPeeking = interactionMode === 'peek' && peekingBoxId === box.id;
        const isRevealed = Boolean(box.revealed) || isPeeking;
        const boxColor = box.color || '#F59E0B';
        const pattern: TapePattern = box.pattern || 'stripes';
        const isStrip =
          box.shape === 'strip' &&
          typeof box.startX === 'number' &&
          typeof box.startY === 'number' &&
          typeof box.endX === 'number' &&
          typeof box.endY === 'number';

        if (isStrip) {
          const sx = box.startX!;
          const sy = box.startY!;
          const ex = box.endX!;
          const ey = box.endY!;
          const dx = ex - sx;
          const dy = ey - sy;
          const length = Math.max(24, Math.hypot(dx, dy));
          const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
          const thickness = Math.max(16, box.thickness || 28);
          const midX = (sx + ex) / 2;
          const midY = (sy + ey) / 2;
          const patternStyle = isRevealed
            ? { backgroundColor: 'rgba(15, 23, 42, 0.08)' }
            : getTapePatternCss(boxColor, pattern);

          return (
            <div
              key={box.id}
              style={{
                left: `${midX - length / 2}px`,
                top: `${midY - thickness / 2}px`,
                width: `${length}px`,
                height: `${thickness}px`,
                transform: `rotate(${angleDeg}deg)`,
                transformOrigin: 'center center',
                borderColor: boxColor,
                touchAction: 'none',
                ...patternStyle,
              }}
              onPointerDown={(e) => handleBoxPointerDown(box, e)}
              onPointerUp={(e) => handleBoxPointerUp(box, e)}
              onPointerCancel={handleBoxPointerCancelOrLeave}
              onPointerLeave={handleBoxPointerCancelOrLeave}
              className={`group absolute rounded-[3px] border pointer-events-auto cursor-pointer transition-all duration-200 flex items-center justify-center select-none ${
                isRevealed
                  ? 'border-dashed opacity-45 hover:opacity-80'
                  : 'shadow-[0_2px_8px_rgba(0,0,0,0.28)] opacity-[0.96] hover:opacity-100'
              }`}
              title={
                interactionMode === 'peek'
                  ? 'Hold to peek underneath'
                  : isRevealed
                  ? 'Tap to re-cover with tape'
                  : 'Tap to peel & reveal'
              }
            >
              {/* Decorative Washi/Masking Tape end-tabs */}
              {!isRevealed && (
                <>
                  <span
                    className="absolute left-0 top-0 bottom-0 w-1 bg-white/25 pointer-events-none"
                    aria-hidden="true"
                  />
                  <span
                    className="absolute right-0 top-0 bottom-0 w-1 bg-black/15 pointer-events-none"
                    aria-hidden="true"
                  />
                </>
              )}

              {/* Optional label or subtle cue badge */}
              {editingLabelId === box.id ? (
                <div
                  className="flex items-center gap-1 bg-oled-panel border border-oled-border rounded px-1.5 py-0.5 shadow-xl z-20"
                  onPointerDown={(e) => e.stopPropagation()}
                  onPointerUp={(e) => e.stopPropagation()}
                >
                  <input
                    type="text"
                    value={labelInput}
                    onChange={(e) => setLabelInput(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitLabel(box.id);
                      if (e.key === 'Escape') setEditingLabelId(null);
                    }}
                    onBlur={() => commitLabel(box.id)}
                    autoFocus
                    placeholder="Tape cue..."
                    className="w-24 bg-transparent text-[11px] text-white focus:outline-none"
                  />
                </div>
              ) : box.label ? (
                <span
                  className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide pointer-events-none truncate max-w-[85%] ${
                    isRevealed
                      ? 'bg-oled-panel/85 text-zinc-200 border border-oled-border'
                      : 'bg-black/45 text-white'
                  }`}
                >
                  {isRevealed ? <Eye className="w-2.5 h-2.5 shrink-0" /> : <EyeOff className="w-2.5 h-2.5 shrink-0" />}
                  <span className="truncate">{box.label}</span>
                </span>
              ) : null}

              {/* Quick Label & Delete Controls on Hover or Tape Tool Active */}
              <div
                className={`absolute -top-3.5 -right-2 flex items-center gap-1 transition-opacity z-20 ${
                  isHideTapeToolActive
                    ? 'opacity-100'
                    : 'opacity-0 group-hover:opacity-100'
                }`}
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
              >
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    setEditingLabelId(box.id);
                    setLabelInput(box.label || '');
                  }}
                  className="w-6 h-6 rounded-full bg-oled-panel border border-oled-border text-zinc-200 hover:text-brand-300 flex items-center justify-center shadow"
                  title="Edit tape cue label"
                >
                  <Tag className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  onClick={(e) => {
                    e.stopPropagation();
                    onDeleteBox(box.id);
                  }}
                  className="w-6 h-6 rounded-full bg-oled-panel border border-oled-border text-zinc-200 hover:text-red-400 flex items-center justify-center shadow"
                  title="Remove tape strip"
                >
                  <X className="w-3 h-3" />
                </button>
              </div>
            </div>
          );
        }

        // Box occlusion mode (backwards-compatible with all existing saved HideTapeRegions)
        const boxPatternStyle = isRevealed
          ? { backgroundColor: 'rgba(9, 9, 11, 0.12)' }
          : getTapePatternCss(boxColor, pattern);

        return (
          <div
            key={box.id}
            style={{
              left: `${box.x}px`,
              top: `${box.y}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
              borderColor: boxColor,
              touchAction: 'none',
              ...boxPatternStyle,
            }}
            onPointerDown={(e) => handleBoxPointerDown(box, e)}
            onPointerUp={(e) => handleBoxPointerUp(box, e)}
            onPointerCancel={handleBoxPointerCancelOrLeave}
            onPointerLeave={handleBoxPointerCancelOrLeave}
            className={`group absolute rounded-lg border-2 pointer-events-auto cursor-pointer transition-all duration-200 flex items-center justify-center select-none ${
              isRevealed
                ? 'border-dashed opacity-55 hover:opacity-80'
                : 'shadow-lg opacity-95 hover:opacity-100'
            }`}
            title={
              interactionMode === 'peek'
                ? 'Hold to peek'
                : isRevealed
                ? 'Tap to hide'
                : 'Tap to reveal'
            }
          >
            {editingLabelId === box.id ? (
              <div
                className="flex items-center gap-1 bg-oled-panel border border-oled-border rounded px-1.5 py-0.5 shadow-xl"
                onPointerDown={(e) => e.stopPropagation()}
                onPointerUp={(e) => e.stopPropagation()}
              >
                <input
                  type="text"
                  value={labelInput}
                  onChange={(e) => setLabelInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') commitLabel(box.id);
                    if (e.key === 'Escape') setEditingLabelId(null);
                  }}
                  onBlur={() => commitLabel(box.id)}
                  autoFocus
                  placeholder="Card cue..."
                  className="w-24 bg-transparent text-[11px] text-white focus:outline-none"
                />
              </div>
            ) : (
              <span
                className={`inline-flex items-center gap-1 px-1.5 py-0.5 rounded text-[10px] font-bold tracking-wide pointer-events-none ${
                  isRevealed
                    ? 'bg-oled-panel/85 text-zinc-200 border border-oled-border'
                    : 'bg-black/45 text-white'
                }`}
              >
                {isRevealed ? <Eye className="w-3 h-3" /> : <EyeOff className="w-3 h-3" />}
                {box.label ? box.label : isRevealed ? 'Revealed' : 'Tape'}
              </span>
            )}

            <div
              className={`absolute -top-3.5 -right-2 flex items-center gap-1 transition-opacity ${
                isHideTapeToolActive
                  ? 'opacity-100'
                  : 'opacity-0 group-hover:opacity-100'
              }`}
              onPointerDown={(e) => e.stopPropagation()}
              onPointerUp={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setEditingLabelId(box.id);
                  setLabelInput(box.label || '');
                }}
                className="w-6 h-6 rounded-full bg-oled-panel border border-oled-border text-zinc-200 hover:text-brand-300 flex items-center justify-center shadow"
                title="Edit occlusion flashcard cue"
              >
                <Tag className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteBox(box.id);
                }}
                className="w-6 h-6 rounded-full bg-oled-panel border border-oled-border text-zinc-200 hover:text-red-400 flex items-center justify-center shadow"
                title="Remove tape cover"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          </div>
        );
      })}

      {/* Live Drag Draft Preview */}
      {draftBox &&
        (draftBox.shape === 'strip' &&
        typeof draftBox.startX === 'number' &&
        typeof draftBox.startY === 'number' &&
        typeof draftBox.endX === 'number' &&
        typeof draftBox.endY === 'number' ? (
          (() => {
            const dx = draftBox.endX - draftBox.startX;
            const dy = draftBox.endY - draftBox.startY;
            const length = Math.max(12, Math.hypot(dx, dy));
            const angleDeg = (Math.atan2(dy, dx) * 180) / Math.PI;
            const thickness = Math.max(16, draftBox.thickness || 28);
            const midX = (draftBox.startX + draftBox.endX) / 2;
            const midY = (draftBox.startY + draftBox.endY) / 2;
            return (
              <div
                style={{
                  left: `${midX - length / 2}px`,
                  top: `${midY - thickness / 2}px`,
                  width: `${length}px`,
                  height: `${thickness}px`,
                  transform: `rotate(${angleDeg}deg)`,
                  transformOrigin: 'center center',
                  borderColor: activeColor,
                  ...getTapePatternCss(activeColor, draftBox.pattern || 'stripes'),
                }}
                className="absolute rounded-[3px] border-2 border-dashed opacity-80 pointer-events-none shadow-md"
              />
            );
          })()
        ) : (
          <div
            style={{
              left: `${draftBox.x}px`,
              top: `${draftBox.y}px`,
              width: `${draftBox.width}px`,
              height: `${draftBox.height}px`,
              borderColor: activeColor,
              backgroundColor: `${activeColor}45`,
            }}
            className="absolute rounded-lg border-2 border-dashed pointer-events-none"
          />
        ))}
    </div>
  );
};
