import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  Folder as FolderIcon,
  FolderInput,
  FileText,
  GraduationCap,
  Home,
  Layers,
  Trash2,
  X,
} from 'lucide-react';
import type { Book, Deck, Exam, Folder, Note } from '../../types';
import {
  canMoveFolder,
  getChildFolders,
  getFolderContentCounts,
  type VaultDragItem,
} from '../../utils/folderTree';

interface MoveToFolderModalProps {
  item: VaultDragItem | null;
  folders: Folder[];
  onClose: () => void;
  onConfirm: (targetFolderId: string | null) => void;
}

export const MoveToFolderModal: React.FC<MoveToFolderModalProps> = ({
  item,
  folders,
  onClose,
  onConfirm,
}) => {
  const [selectedTargetId, setSelectedTargetId] = useState<string | null>(
    item?.currentParentId ?? null
  );

  const isTargetAllowed = (targetId: string | null): boolean => {
    if (!item) return false;
    if (item.kind === 'folder') {
      return canMoveFolder(item.id, targetId, folders);
    }
    return true;
  };

  // Sync initial selection whenever a new item is passed
  React.useEffect(() => {
    if (item) {
      setSelectedTargetId(item.currentParentId ?? null);
    }
  }, [item]);

  const flattenedTree = useMemo(() => {
    const rows: Array<{ folder: Folder; depth: number }> = [];
    const visited = new Set<string>();
    const walk = (parentId: string | null, depth: number) => {
      const children = getChildFolders(parentId, folders);
      for (const child of children) {
        if (visited.has(child.id)) continue;
        visited.add(child.id);
        rows.push({ folder: child, depth });
        walk(child.id, depth + 1);
      }
    };
    walk(null, 0);
    return rows;
  }, [folders]);

  if (!item) return null;

  const canSubmit =
    selectedTargetId !== item.currentParentId && isTargetAllowed(selectedTargetId);

  const renderItemIcon = () => {
    switch (item.kind) {
      case 'folder':
        return <FolderIcon className="w-4 h-4 text-brand-400" />;
      case 'note':
        return <FileText className="w-4 h-4 text-sky-400" />;
      case 'book':
        return <BookOpen className="w-4 h-4 text-emerald-400" />;
      case 'deck':
        return <Layers className="w-4 h-4 text-amber-400" />;
      case 'exam':
        return <GraduationCap className="w-4 h-4 text-violet-400" />;
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[82dvh]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3 border-b border-oled-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-8 h-8 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center flex-shrink-0">
              <FolderInput className="w-4 h-4 text-brand-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">Move to Folder</h3>
              <p className="text-[11px] text-oled-muted flex items-center gap-1.5 truncate">
                {renderItemIcon()}
                <span className="truncate">{item.title}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
            aria-label="Close Move Modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-3 overflow-y-auto flex-1 space-y-1">
          {/* Root Option */}
          {(() => {
            const allowed = isTargetAllowed(null);
            const isSelected = selectedTargetId === null;
            const isCurrent = item.currentParentId === null;
            return (
              <button
                type="button"
                disabled={!allowed}
                onClick={() => setSelectedTargetId(null)}
                className={`w-full flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium transition border ${
                  isSelected
                    ? 'bg-brand-500/20 border-brand-500/50 text-brand-200'
                    : allowed
                    ? 'bg-oled-card/60 border-transparent text-zinc-200 hover:bg-oled-hover'
                    : 'opacity-40 border-transparent text-zinc-500 cursor-not-allowed'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <Home className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
                  <span className="truncate">Vault (Root)</span>
                </span>
                <span className="flex items-center gap-1.5 flex-shrink-0">
                  {isCurrent && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                      Current
                    </span>
                  )}
                  {isSelected && <Check className="w-3.5 h-3.5 text-brand-300" />}
                </span>
              </button>
            );
          })()}

          {flattenedTree.map(({ folder, depth }) => {
            const allowed = isTargetAllowed(folder.id);
            const isSelected = selectedTargetId === folder.id;
            const isCurrent = item.currentParentId === folder.id;
            const isSelf = item.kind === 'folder' && item.id === folder.id;

            return (
              <button
                key={folder.id}
                type="button"
                disabled={!allowed}
                onClick={() => setSelectedTargetId(folder.id)}
                style={{ paddingLeft: `${12 + depth * 18}px` }}
                className={`w-full flex items-center justify-between pr-3 py-2 rounded-xl text-xs font-medium transition border ${
                  isSelected
                    ? 'bg-brand-500/20 border-brand-500/50 text-brand-200'
                    : allowed
                    ? 'bg-transparent border-transparent text-zinc-200 hover:bg-oled-hover'
                    : 'opacity-40 border-transparent text-zinc-500 cursor-not-allowed'
                }`}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <FolderIcon className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
                  <span className="truncate">{folder.name}</span>
                </span>
                <span className="flex items-center gap-1.5 flex-shrink-0">
                  {isSelf && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-500">
                      Self
                    </span>
                  )}
                  {!isSelf && !allowed && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-500">
                      Subfolder
                    </span>
                  )}
                  {isCurrent && (
                    <span className="text-[10px] px-1.5 py-0.5 rounded bg-zinc-800 text-zinc-400">
                      Current
                    </span>
                  )}
                  {isSelected && <Check className="w-3.5 h-3.5 text-brand-300" />}
                </span>
              </button>
            );
          })}

          {flattenedTree.length === 0 && (
            <p className="text-center text-xs text-oled-muted py-4">
              No subfolders yet. Create a folder to organize your study items.
            </p>
          )}
        </div>

        <div className="px-4 py-3 border-t border-oled-border flex items-center justify-end gap-2 bg-oled-card/40">
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1.5 rounded-xl bg-oled-card border border-oled-border text-xs text-zinc-300 hover:text-white transition"
          >
            Cancel
          </button>
          <button
            type="button"
            disabled={!canSubmit}
            onClick={() => onConfirm(selectedTargetId)}
            className="px-4 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 disabled:opacity-40 disabled:cursor-not-allowed text-xs font-semibold text-white transition"
          >
            Move Here
          </button>
        </div>
      </div>
    </div>
  );
};

interface DeleteFolderModalProps {
  folder: Folder | null;
  folders: Folder[];
  notes: Note[];
  books: Book[];
  decks: Deck[];
  exams: Exam[];
  onClose: () => void;
  onConfirm: (folderId: string, mode: 'move-to-parent' | 'recursive') => void;
}

export const DeleteFolderModal: React.FC<DeleteFolderModalProps> = ({
  folder,
  folders,
  notes,
  books,
  decks,
  exams,
  onClose,
  onConfirm,
}) => {
  const counts = useMemo(() => {
    if (!folder) return null;
    return getFolderContentCounts(folder.id, folders, notes, books, decks, exams);
  }, [folder, folders, notes, books, decks, exams]);

  if (!folder || !counts) return null;

  const parentFolder = folder.parentId
    ? folders.find((f) => f.id === folder.parentId) ?? null
    : null;
  const parentLabel = parentFolder ? `"${parentFolder.name}"` : 'Vault (Root)';
  const hasAnyContent = counts.recursiveSubfolders > 0 || counts.recursiveItems > 0;

  return (
    <div
      className="fixed inset-0 z-50 bg-black/75 backdrop-blur-sm flex items-center justify-center p-4"
      onClick={onClose}
    >
      <div
        className="w-full max-w-md bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="px-4 py-3.5 border-b border-oled-border flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5 min-w-0">
            <div className="w-9 h-9 rounded-xl bg-red-500/15 border border-red-500/30 flex items-center justify-center flex-shrink-0">
              <AlertTriangle className="w-4 h-4 text-red-400" />
            </div>
            <div className="min-w-0">
              <h3 className="text-sm font-bold text-white">Delete Folder?</h3>
              <p className="text-xs text-oled-muted truncate">{folder.name}</p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
            aria-label="Close Delete Modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-4 space-y-3">
          {hasAnyContent ? (
            <>
              <p className="text-xs text-zinc-300 leading-relaxed">
                This folder contains{' '}
                <strong className="text-white">
                  {counts.recursiveSubfolders}{' '}
                  {counts.recursiveSubfolders === 1 ? 'subfolder' : 'subfolders'}
                </strong>{' '}
                and{' '}
                <strong className="text-white">
                  {counts.recursiveItems}{' '}
                  {counts.recursiveItems === 1 ? 'study item' : 'study items'}
                </strong>
                . Choose how you want to handle its contents:
              </p>

              <button
                type="button"
                onClick={() => onConfirm(folder.id, 'move-to-parent')}
                className="w-full text-left p-3 rounded-xl bg-brand-500/10 hover:bg-brand-500/20 border border-brand-500/30 transition group"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-brand-200">
                  <FolderInput className="w-4 h-4 text-brand-400 flex-shrink-0" />
                  <span>Move contents to {parentLabel}</span>
                </div>
                <p className="text-[11px] text-zinc-400 mt-1">
                  Deletes only "{folder.name}" and keeps all subfolders, notes, books, decks, and exams safe in {parentLabel}.
                </p>
              </button>

              <button
                type="button"
                onClick={() => onConfirm(folder.id, 'recursive')}
                className="w-full text-left p-3 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/30 transition"
              >
                <div className="flex items-center gap-2 text-xs font-semibold text-red-300">
                  <Trash2 className="w-4 h-4 text-red-400 flex-shrink-0" />
                  <span>Delete folder &amp; all contents recursively</span>
                </div>
                <p className="text-[11px] text-zinc-400 mt-1">
                  Permanently removes this folder, all {counts.recursiveSubfolders} nested{' '}
                  {counts.recursiveSubfolders === 1 ? 'subfolder' : 'subfolders'}, and all{' '}
                  {counts.recursiveItems} contained{' '}
                  {counts.recursiveItems === 1 ? 'item' : 'items'}.
                </p>
              </button>
            </>
          ) : (
            <>
              <p className="text-xs text-zinc-300 leading-relaxed">
                "{folder.name}" is empty. Remove it from your File Vault?
              </p>
              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={onClose}
                  className="px-3 py-1.5 rounded-xl bg-oled-card border border-oled-border text-xs text-zinc-300 hover:text-white transition"
                >
                  Cancel
                </button>
                <button
                  type="button"
                  onClick={() => onConfirm(folder.id, 'recursive')}
                  className="px-4 py-1.5 rounded-xl bg-red-600 hover:bg-red-500 text-xs font-semibold text-white transition"
                >
                  Delete Folder
                </button>
              </div>
            </>
          )}
        </div>

        {hasAnyContent && (
          <div className="px-4 py-2.5 border-t border-oled-border flex justify-end bg-oled-card/40">
            <button
              type="button"
              onClick={onClose}
              className="px-3 py-1.5 rounded-xl bg-oled-card border border-oled-border text-xs text-zinc-300 hover:text-white transition"
            >
              Cancel
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
