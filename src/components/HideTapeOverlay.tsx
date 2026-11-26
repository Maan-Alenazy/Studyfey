import React, { useState } from 'react';
import { Eye, EyeOff, Tag, X } from 'lucide-react';
import type { HideTapeRegion } from '../types';
import type { CameraState } from '../utils/canvasGeometry';

export type HideTapeInteractionMode = 'peek' | 'toggle';

interface HideTapeOverlayProps {
  boxes: HideTapeRegion[];
  draftBox: { x: number; y: number; width: number; height: number } | null;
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
        const boxColor = box.color || '#06b6d4';

        return (
          <div
            key={box.id}
            style={{
              left: `${box.x}px`,
              top: `${box.y}px`,
              width: `${box.width}px`,
              height: `${box.height}px`,
              borderColor: boxColor,
              backgroundColor: isRevealed ? 'rgba(9, 9, 11, 0.12)' : boxColor,
              touchAction: 'none',
            }}
            onPointerDown={(e) => handleBoxPointerDown(box, e)}
            onPointerUp={(e) => handleBoxPointerUp(box, e)}
            onPointerCancel={handleBoxPointerCancelOrLeave}
            onPointerLeave={handleBoxPointerCancelOrLeave}
            className={`group absolute rounded-lg border-2 pointer-events-auto cursor-pointer transition-all duration-150 flex items-center justify-center select-none ${
              isRevealed
                ? 'border-dashed opacity-75'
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
            {/* Tape Badge / Label */}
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
                {isRevealed ? (
                  <Eye className="w-3 h-3" />
                ) : (
                  <EyeOff className="w-3 h-3" />
                )}
                {box.label ? box.label : isRevealed ? 'Revealed' : 'Hide Tape'}
              </span>
            )}

            {/* Quick Label & Delete Controls on Hover or Hide Tape Tool Active */}
            <div
              className={`absolute -top-3 -right-2 flex items-center gap-1 transition-opacity ${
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
                className="w-5 h-5 rounded-full bg-oled-panel border border-oled-border text-zinc-200 hover:text-brand-300 flex items-center justify-center shadow"
                title="Edit occlusion flashcard cue"
              >
                <Tag className="w-2.5 h-2.5" />
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteBox(box.id);
                }}
                className="w-5 h-5 rounded-full bg-oled-panel border border-oled-border text-zinc-200 hover:text-red-400 flex items-center justify-center shadow"
                title="Remove Hide Tape box"
              >
                <X className="w-2.5 h-2.5" />
              </button>
            </div>
          </div>
        );
      })}

      {/* Live Drag Draft Preview */}
      {draftBox && (
        <div
          style={{
            left: `${draftBox.x}px`,
            top: `${draftBox.y}px`,
            width: `${draftBox.width}px`,
            height: `${draftBox.height}px`,
            borderColor: activeColor,
            backgroundColor: `${activeColor}40`,
          }}
          className="absolute rounded-lg border-2 border-dashed pointer-events-none"
        />
      )}
    </div>
  );
};
