import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Ban,
  BookOpen,
  FileText,
  Folder as FolderIcon,
  GraduationCap,
  Layers,
  MoveRight,
} from 'lucide-react';
import type { Folder } from '../../types';
import { canMoveFolder, type VaultDragItem } from '../../utils/folderTree';

export const VAULT_DROP_ROOT_TOKEN = '__root__';

interface UseVaultDragAndDropOptions {
  folders: Folder[];
  onDropItem: (item: VaultDragItem, targetFolderId: string | null) => void;
}

export interface VaultDragController {
  draggingItem: VaultDragItem | null;
  pointerPos: { x: number; y: number };
  /** undefined = no drop target hovered, null = Vault Root hovered, string = folder ID hovered */
  hoveredTargetId: string | null | undefined;
  hoveredTargetLabel: string | null;
  isHoveredValid: boolean;
  startImmediateDrag: (item: VaultDragItem, e: React.PointerEvent) => void;
  startHoldDrag: (item: VaultDragItem, e: React.PointerEvent) => void;
  wasRecentDrag: () => boolean;
}

const HOLD_DELAY_MS = 250;
const HOLD_MOVE_CANCEL_PX = 10;

export function useVaultDragAndDrop({
  folders,
  onDropItem,
}: UseVaultDragAndDropOptions): VaultDragController {
  const [draggingItem, setDraggingItem] = useState<VaultDragItem | null>(null);
  const [pointerPos, setPointerPos] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const [hoveredTargetId, setHoveredTargetId] = useState<string | null | undefined>(undefined);
  const [hoveredTargetLabel, setHoveredTargetLabel] = useState<string | null>(null);
  const [isHoveredValid, setIsHoveredValid] = useState<boolean>(false);

  const foldersRef = useRef<Folder[]>(folders);
  foldersRef.current = folders;

  const onDropRef = useRef(onDropItem);
  onDropRef.current = onDropItem;

  const activeDragRef = useRef<VaultDragItem | null>(null);
  const activePointerIdRef = useRef<number | null>(null);
  const holdTimerRef = useRef<number | null>(null);
  const holdOriginRef = useRef<{ x: number; y: number; pointerId: number } | null>(null);
  const justDraggedUntilRef = useRef<number>(0);

  const hoveredTargetRef = useRef<{
    id: string | null | undefined;
    valid: boolean;
  }>({ id: undefined, valid: false });

  const evaluateTarget = useCallback(
    (clientX: number, clientY: number, item: VaultDragItem) => {
      const els = document.elementsFromPoint(clientX, clientY);
      let foundEl: HTMLElement | null = null;
      for (const el of els) {
        if (!(el instanceof HTMLElement)) continue;
        const dropEl = el.closest<HTMLElement>('[data-vault-drop-folder]');
        if (dropEl) {
          foundEl = dropEl;
          break;
        }
      }

      if (!foundEl) {
        hoveredTargetRef.current = { id: undefined, valid: false };
        setHoveredTargetId(undefined);
        setHoveredTargetLabel(null);
        setIsHoveredValid(false);
        return;
      }

      const token = foundEl.getAttribute('data-vault-drop-folder');
      const targetId = token === VAULT_DROP_ROOT_TOKEN ? null : token || null;
      const label =
        foundEl.getAttribute('data-vault-drop-label') ||
        (targetId === null
          ? 'Vault (Root)'
          : foldersRef.current.find((f) => f.id === targetId)?.name || 'Folder');

      const valid =
        targetId !== item.currentParentId &&
        (item.kind !== 'folder' || canMoveFolder(item.id, targetId, foldersRef.current));

      hoveredTargetRef.current = { id: targetId, valid };
      setHoveredTargetId(targetId);
      setHoveredTargetLabel(label);
      setIsHoveredValid(valid);
    },
    []
  );

  const clearHoldTimer = useCallback(() => {
    if (holdTimerRef.current !== null) {
      window.clearTimeout(holdTimerRef.current);
      holdTimerRef.current = null;
    }
    holdOriginRef.current = null;
  }, []);

  const endDrag = useCallback(
    (commitDrop: boolean) => {
      clearHoldTimer();
      const item = activeDragRef.current;
      const { id: targetId, valid } = hoveredTargetRef.current;

      activeDragRef.current = null;
      activePointerIdRef.current = null;
      hoveredTargetRef.current = { id: undefined, valid: false };

      setDraggingItem(null);
      setHoveredTargetId(undefined);
      setHoveredTargetLabel(null);
      setIsHoveredValid(false);

      if (item) {
        justDraggedUntilRef.current = Date.now() + 280;
        if (commitDrop && valid && targetId !== undefined) {
          onDropRef.current(item, targetId);
        }
      }
    },
    [clearHoldTimer]
  );

  useEffect(() => {
    const handlePointerMove = (e: PointerEvent) => {
      // Cancel pending hold timer if user scrolls/swipes > 10px before 250ms
      if (holdOriginRef.current && e.pointerId === holdOriginRef.current.pointerId) {
        const dx = e.clientX - holdOriginRef.current.x;
        const dy = e.clientY - holdOriginRef.current.y;
        if (Math.hypot(dx, dy) > HOLD_MOVE_CANCEL_PX) {
          clearHoldTimer();
        }
        return;
      }

      const item = activeDragRef.current;
      if (!item) return;
      if (activePointerIdRef.current !== null && e.pointerId !== activePointerIdRef.current) {
        return;
      }

      e.preventDefault();
      setPointerPos({ x: e.clientX, y: e.clientY });
      evaluateTarget(e.clientX, e.clientY, item);
    };

    const handlePointerUp = (e: PointerEvent) => {
      if (holdOriginRef.current && e.pointerId === holdOriginRef.current.pointerId) {
        clearHoldTimer();
      }
      if (activeDragRef.current) {
        if (activePointerIdRef.current === null || e.pointerId === activePointerIdRef.current) {
          endDrag(true);
        }
      }
    };

    const handlePointerCancel = () => {
      clearHoldTimer();
      if (activeDragRef.current) {
        endDrag(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && activeDragRef.current) {
        endDrag(false);
      }
    };

    window.addEventListener('pointermove', handlePointerMove, { passive: false });
    window.addEventListener('pointerup', handlePointerUp);
    window.addEventListener('pointercancel', handlePointerCancel);
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove);
      window.removeEventListener('pointerup', handlePointerUp);
      window.removeEventListener('pointercancel', handlePointerCancel);
      window.removeEventListener('keydown', handleKeyDown);
      clearHoldTimer();
    };
  }, [clearHoldTimer, endDrag, evaluateTarget]);

  const activateDrag = useCallback(
    (item: VaultDragItem, clientX: number, clientY: number, pointerId: number) => {
      activeDragRef.current = item;
      activePointerIdRef.current = pointerId;
      setDraggingItem(item);
      setPointerPos({ x: clientX, y: clientY });
      evaluateTarget(clientX, clientY, item);
      // Subtle haptic feedback on Android if available
      try {
        if (navigator.vibrate) navigator.vibrate(15);
      } catch {
        // ignore
      }
    },
    [evaluateTarget]
  );

  const startImmediateDrag = useCallback(
    (item: VaultDragItem, e: React.PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      e.stopPropagation();
      e.preventDefault();
      clearHoldTimer();
      activateDrag(item, e.clientX, e.clientY, e.pointerId);
    },
    [activateDrag, clearHoldTimer]
  );

  const startHoldDrag = useCallback(
    (item: VaultDragItem, e: React.PointerEvent) => {
      if (e.button !== 0 && e.pointerType === 'mouse') return;
      const target = e.target as HTMLElement | null;
      if (target?.closest('button, input, a, [data-vault-no-hold-drag="true"]')) return;

      clearHoldTimer();
      const startX = e.clientX;
      const startY = e.clientY;
      const pointerId = e.pointerId;
      holdOriginRef.current = { x: startX, y: startY, pointerId };

      holdTimerRef.current = window.setTimeout(() => {
        holdTimerRef.current = null;
        holdOriginRef.current = null;
        activateDrag(item, startX, startY, pointerId);
      }, HOLD_DELAY_MS);
    },
    [activateDrag, clearHoldTimer]
  );

  const wasRecentDrag = useCallback(() => Date.now() < justDraggedUntilRef.current, []);

  return {
    draggingItem,
    pointerPos,
    hoveredTargetId,
    hoveredTargetLabel,
    isHoveredValid,
    startImmediateDrag,
    startHoldDrag,
    wasRecentDrag,
  };
}

interface VaultDragGhostProps {
  drag: VaultDragController;
}

export const VaultDragGhost: React.FC<VaultDragGhostProps> = ({ drag }) => {
  if (!drag.draggingItem) return null;

  const { draggingItem, pointerPos, hoveredTargetId, hoveredTargetLabel, isHoveredValid } = drag;

  const renderIcon = () => {
    switch (draggingItem.kind) {
      case 'folder':
        return <FolderIcon className="w-4 h-4 text-brand-400 flex-shrink-0" />;
      case 'note':
        return <FileText className="w-4 h-4 text-sky-400 flex-shrink-0" />;
      case 'book':
        return <BookOpen className="w-4 h-4 text-emerald-400 flex-shrink-0" />;
      case 'deck':
        return <Layers className="w-4 h-4 text-amber-400 flex-shrink-0" />;
      case 'exam':
        return <GraduationCap className="w-4 h-4 text-violet-400 flex-shrink-0" />;
    }
  };

  return (
    <div
      style={{
        left: `${pointerPos.x + 14}px`,
        top: `${pointerPos.y - 22}px`,
      }}
      className="fixed z-[95] pointer-events-none select-none max-w-[240px]"
    >
      <div
        className={`flex flex-col gap-1 px-3 py-2 rounded-xl border shadow-2xl backdrop-blur-md ${
          hoveredTargetId !== undefined
            ? isHoveredValid
              ? 'bg-brand-950/95 border-brand-400/70 text-white'
              : 'bg-red-950/95 border-red-400/70 text-red-100'
            : 'bg-oled-panel/95 border-brand-500/40 text-white'
        }`}
      >
        <div className="flex items-center gap-2 text-xs font-semibold">
          {renderIcon()}
          <span className="truncate">{draggingItem.title}</span>
        </div>
        {hoveredTargetId !== undefined && hoveredTargetLabel && (
          <div
            className={`flex items-center gap-1 text-[10px] font-medium ${
              isHoveredValid ? 'text-brand-300' : 'text-red-300'
            }`}
          >
            {isHoveredValid ? (
              <>
                <MoveRight className="w-3 h-3 flex-shrink-0" />
                <span className="truncate">Move into {hoveredTargetLabel}</span>
              </>
            ) : (
              <>
                <Ban className="w-3 h-3 flex-shrink-0" />
                <span className="truncate">Cannot move into {hoveredTargetLabel}</span>
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
};
