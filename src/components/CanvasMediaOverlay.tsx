import React, { useEffect, useRef, useState } from 'react';
import { Check, GripHorizontal, Mic, Move, Trash2, X } from 'lucide-react';
import type {
  BookNavMode,
  CanvasImageItem,
  CanvasVoicePin,
  NoteCanvasMode,
  NotePageSize,
} from '../types';
import type { CameraState } from '../utils/canvasGeometry';
import {
  getCanonicalPageIndexForY,
  getPageVisualOffset,
} from '../utils/noteDefaults';
import { InlineAudioPlayer } from './InlineAudioPlayer';

interface CanvasMediaOverlayProps {
  images: CanvasImageItem[];
  voicePins: CanvasVoicePin[];
  camera: CameraState;
  canvasMode: NoteCanvasMode;
  pageSize: NotePageSize;
  safePageCount: number;
  notesNavMode: BookNavMode;
  floatingPageIndex: number;
  isArrangingImages: boolean;
  onFinishArrangingImages: () => void;
  onUpdateImage: (id: string, patch: Partial<CanvasImageItem>) => void;
  onDeleteImage: (id: string) => void;
  onUpdateVoicePin: (id: string, patch: Partial<CanvasVoicePin>) => void;
  onDeleteVoicePin: (id: string) => void;
}

function getVisualWorldPos(
  x: number,
  y: number,
  canvasMode: NoteCanvasMode,
  pageSize: NotePageSize,
  safePageCount: number,
  notesNavMode: BookNavMode,
  floatingPageIndex: number
): { vx: number; vy: number; visible: boolean } {
  if (canvasMode !== 'paged' || notesNavMode === 'vertical') {
    return { vx: x, vy: y, visible: true };
  }
  const pIdx = getCanonicalPageIndexForY(y, pageSize, safePageCount);
  if (notesNavMode === 'floating' && pIdx !== floatingPageIndex) {
    return { vx: x, vy: y, visible: false };
  }
  const off = getPageVisualOffset(pIdx, pageSize, notesNavMode);
  return { vx: x + off.dx, vy: y + off.dy, visible: true };
}

export const CanvasMediaOverlay: React.FC<CanvasMediaOverlayProps> = ({
  images,
  voicePins,
  camera,
  canvasMode,
  pageSize,
  safePageCount,
  notesNavMode,
  floatingPageIndex,
  isArrangingImages,
  onFinishArrangingImages,
  onUpdateImage,
  onDeleteImage,
  onUpdateVoicePin,
  onDeleteVoicePin,
}) => {
  const [openPinId, setOpenPinId] = useState<string | null>(null);
  const dragStateRef = useRef<
    | {
        kind: 'move-img' | 'resize-img' | 'move-pin';
        id: string;
        startClientX: number;
        startClientY: number;
        origX: number;
        origY: number;
        origW: number;
        origH: number;
        moved: boolean;
      }
    | null
  >(null);

  useEffect(() => {
    const onPointerMove = (e: PointerEvent) => {
      const st = dragStateRef.current;
      if (!st) return;
      const dxScreen = e.clientX - st.startClientX;
      const dyScreen = e.clientY - st.startClientY;
      if (Math.hypot(dxScreen, dyScreen) > 4) {
        st.moved = true;
      }
      const zoom = Math.max(0.15, camera.zoom);
      const dxWorld = dxScreen / zoom;
      const dyWorld = dyScreen / zoom;

      if (st.kind === 'move-img') {
        onUpdateImage(st.id, {
          x: Math.round(st.origX + dxWorld),
          y: Math.round(st.origY + dyWorld),
        });
      } else if (st.kind === 'resize-img') {
        const aspect = st.origH > 0 ? st.origW / st.origH : 1;
        const nextW = Math.max(48, Math.round(st.origW + dxWorld));
        const nextH = Math.max(48, Math.round(nextW / Math.max(0.1, aspect)));
        onUpdateImage(st.id, { width: nextW, height: nextH });
      } else if (st.kind === 'move-pin') {
        onUpdateVoicePin(st.id, {
          x: Math.round(st.origX + dxWorld),
          y: Math.round(st.origY + dyWorld),
        });
      }
    };

    const onPointerUp = () => {
      dragStateRef.current = null;
    };

    window.addEventListener('pointermove', onPointerMove);
    window.addEventListener('pointerup', onPointerUp);
    window.addEventListener('pointercancel', onPointerUp);
    return () => {
      window.removeEventListener('pointermove', onPointerMove);
      window.removeEventListener('pointerup', onPointerUp);
      window.removeEventListener('pointercancel', onPointerUp);
    };
  }, [camera.zoom, onUpdateImage, onUpdateVoicePin]);

  const activePin = openPinId ? voicePins.find((p) => p.id === openPinId) || null : null;

  return (
    <div className="absolute inset-0 pointer-events-none z-20 overflow-hidden">
      {/* Arrange Images Banner */}
      {isArrangingImages && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute top-3 left-1/2 -translate-x-1/2 z-40 flex items-center gap-2 px-3.5 py-1.5 rounded-full bg-oled-panel/95 border border-emerald-500/60 shadow-xl text-xs text-white"
        >
          <Move className="w-3.5 h-3.5 text-emerald-400" />
          <span className="font-semibold">Drag images to move or resize corner</span>
          <button
            type="button"
            onClick={onFinishArrangingImages}
            className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-emerald-500 hover:bg-emerald-400 text-zinc-950 font-bold text-[11px] transition"
          >
            <Check className="w-3 h-3" />
            <span>Done</span>
          </button>
        </div>
      )}

      {/* Interactive Image Transform Handles (ONLY interactive when arranging images so S-Pen ink is never blocked) */}
      {isArrangingImages &&
        images.map((img) => {
          const { vx, vy, visible } = getVisualWorldPos(
            img.x,
            img.y,
            canvasMode,
            pageSize,
            safePageCount,
            notesNavMode,
            floatingPageIndex
          );
          if (!visible) return null;
          const left = vx * camera.zoom + camera.x;
          const top = vy * camera.zoom + camera.y;
          const width = Math.max(36, img.width * camera.zoom);
          const height = Math.max(36, img.height * camera.zoom);

          return (
            <div
              key={img.id}
              onPointerDown={(e) => {
                e.stopPropagation();
                dragStateRef.current = {
                  kind: 'move-img',
                  id: img.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: img.x,
                  origY: img.y,
                  origW: img.width,
                  origH: img.height,
                  moved: false,
                };
              }}
              style={{
                left: `${left}px`,
                top: `${top}px`,
                width: `${width}px`,
                height: `${height}px`,
              }}
              className="pointer-events-auto absolute border-2 border-dashed border-emerald-400 bg-emerald-500/10 rounded-lg cursor-move touch-none"
            >
              <div className="absolute -top-7 left-0 flex items-center gap-1 px-2 py-0.5 rounded-md bg-oled-panel/95 border border-emerald-500/50 text-[10px] text-emerald-200 font-semibold whitespace-nowrap shadow">
                <GripHorizontal className="w-3 h-3" />
                <span className="max-w-[120px] truncate">{img.name || 'Image'}</span>
              </div>

              <button
                type="button"
                onPointerDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation();
                  onDeleteImage(img.id);
                }}
                aria-label="Delete canvas image"
                title="Delete image"
                className="absolute -top-3 -right-3 w-7 h-7 rounded-full bg-rose-600 hover:bg-rose-500 text-white flex items-center justify-center shadow-lg"
              >
                <Trash2 className="w-3.5 h-3.5" />
              </button>

              {/* Bottom-Right Proportional Resize Handle */}
              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  dragStateRef.current = {
                    kind: 'resize-img',
                    id: img.id,
                    startClientX: e.clientX,
                    startClientY: e.clientY,
                    origX: img.x,
                    origY: img.y,
                    origW: img.width,
                    origH: img.height,
                    moved: false,
                  };
                }}
                title="Drag to resize image"
                className="absolute -bottom-2.5 -right-2.5 w-6 h-6 rounded-full bg-emerald-400 border-2 border-zinc-950 cursor-nwse-resize shadow-lg flex items-center justify-center"
              />
            </div>
          );
        })}

      {/* Voice-Note Pins anchored to world/page coordinates */}
      {voicePins.map((pin) => {
        const { vx, vy, visible } = getVisualWorldPos(
          pin.x,
          pin.y,
          canvasMode,
          pageSize,
          safePageCount,
          notesNavMode,
          floatingPageIndex
        );
        if (!visible) return null;
        const left = vx * camera.zoom + camera.x;
        const top = vy * camera.zoom + camera.y;
        const isSelected = openPinId === pin.id;

        return (
          <div
            key={pin.id}
            style={{
              left: `${left}px`,
              top: `${top}px`,
            }}
            className="pointer-events-auto absolute -translate-x-1/2 -translate-y-1/2 z-30"
          >
            <button
              type="button"
              data-testid={`canvas_voice_pin_${pin.id}`}
              onPointerDown={(e) => {
                e.stopPropagation();
                dragStateRef.current = {
                  kind: 'move-pin',
                  id: pin.id,
                  startClientX: e.clientX,
                  startClientY: e.clientY,
                  origX: pin.x,
                  origY: pin.y,
                  origW: 0,
                  origH: 0,
                  moved: false,
                };
              }}
              onClick={(e) => {
                e.stopPropagation();
                if (dragStateRef.current?.moved) return;
                setOpenPinId((prev) => (prev === pin.id ? null : pin.id));
              }}
              title={`${pin.label} (Tap to play, drag to move)`}
              aria-label={`Voice note pin: ${pin.label}`}
              className={`flex items-center gap-1.5 px-2.5 py-1.5 rounded-full border shadow-lg text-xs font-semibold transition touch-none ${
                isSelected
                  ? 'bg-rose-500 border-rose-300 text-white scale-105'
                  : 'bg-oled-panel/95 border-rose-500/60 text-rose-300 hover:bg-rose-500/20'
              }`}
            >
              <Mic className="w-3.5 h-3.5 shrink-0" />
              <span className="max-w-[96px] truncate hidden sm:inline">{pin.label}</span>
            </button>
          </div>
        );
      })}

      {/* Floating Audio Player Popover for Active Voice Pin */}
      {activePin && (
        <div
          onPointerDown={(e) => e.stopPropagation()}
          className="pointer-events-auto absolute bottom-16 left-1/2 -translate-x-1/2 z-40 w-[min(360px,calc(100%-1.5rem))] p-3 rounded-2xl bg-oled-panel/95 border border-rose-500/45 shadow-2xl"
        >
          <div className="flex items-center justify-between gap-2 mb-1">
            <span className="text-xs font-bold text-rose-300 flex items-center gap-1.5 truncate">
              <Mic className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">{activePin.label}</span>
            </span>
            <button
              type="button"
              onClick={() => setOpenPinId(null)}
              className="p-1 rounded-lg text-oled-muted hover:text-white"
              aria-label="Close voice pin player"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
          <InlineAudioPlayer
            mediaId={activePin.mediaId}
            label={activePin.label}
            compact
            onDelete={() => {
              onDeleteVoicePin(activePin.id);
              setOpenPinId(null);
            }}
          />
        </div>
      )}
    </div>
  );
};
