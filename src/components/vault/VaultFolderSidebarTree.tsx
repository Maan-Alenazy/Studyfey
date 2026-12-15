import React, { useMemo, useState } from 'react';
import {
  Check,
  ChevronDown,
  ChevronRight,
  Edit2,
  Folder as FolderIcon,
  FolderInput,
  FolderOpen,
  FolderPlus,
  GripVertical,
  Home,
  MoreHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import type { Book, Deck, Exam, Folder, Note } from '../../types';
import {
  getChildFolders,
  getFolderContentCounts,
  type VaultDragItem,
} from '../../utils/folderTree';
import {
  VAULT_DROP_ROOT_TOKEN,
  type VaultDragController,
} from './useVaultDragAndDrop';

interface VaultFolderSidebarTreeProps {
  folders: Folder[];
  notes: Note[];
  books: Book[];
  decks: Deck[];
  exams: Exam[];
  selectedFolderId: string | null;
  expandedFolders: Record<string, boolean>;
  onToggleExpand: (folderId: string) => void;
  onSelectFolder: (folderId: string | null) => void;
  onStartCreateSubfolder: (parentId: string | null) => void;
  editingFolderId: string | null;
  editFolderName: string;
  onEditFolderNameChange: (name: string) => void;
  onStartRenameFolder: (folder: Folder) => void;
  onCommitRenameFolder: (folderId: string) => void;
  onCancelRenameFolder: () => void;
  onRequestMoveFolder: (folder: Folder) => void;
  onRequestDeleteFolder: (folder: Folder) => void;
  drag: VaultDragController;
}

export const VaultFolderSidebarTree: React.FC<VaultFolderSidebarTreeProps> = ({
  folders,
  notes,
  books,
  decks,
  exams,
  selectedFolderId,
  expandedFolders,
  onToggleExpand,
  onSelectFolder,
  onStartCreateSubfolder,
  editingFolderId,
  editFolderName,
  onEditFolderNameChange,
  onStartRenameFolder,
  onCommitRenameFolder,
  onCancelRenameFolder,
  onRequestMoveFolder,
  onRequestDeleteFolder,
  drag,
}) => {
  const [openMenuFolderId, setOpenMenuFolderId] = useState<string | null>(null);

  const totalVaultItems = notes.length + books.length + decks.length + exams.length;

  const countsByFolderId = useMemo(() => {
    const map = new Map<string, { directItems: number; recursiveItems: number; directSubfolders: number }>();
    for (const f of folders) {
      map.set(f.id, getFolderContentCounts(f.id, folders, notes, books, decks, exams));
    }
    return map;
  }, [folders, notes, books, decks, exams]);

  const isRootHovered = drag.draggingItem !== null && drag.hoveredTargetId === null;

  const renderBranch = (parentId: string | null, depth: number, visited: Set<string>) => {
    const children = getChildFolders(parentId, folders);
    if (children.length === 0) return null;

    return children.map((folder) => {
      if (visited.has(folder.id)) return null;
      const nextVisited = new Set(visited);
      nextVisited.add(folder.id);

      const childFolders = getChildFolders(folder.id, folders);
      const hasChildren = childFolders.length > 0;
      const isExpanded = expandedFolders[folder.id] ?? depth === 0;
      const isSelected = selectedFolderId === folder.id;
      const isEditing = editingFolderId === folder.id;
      const isMenuOpen = openMenuFolderId === folder.id;
      const counts = countsByFolderId.get(folder.id);

      const isDropHovered = drag.draggingItem !== null && drag.hoveredTargetId === folder.id;
      const isSelfDragging =
        drag.draggingItem?.kind === 'folder' && drag.draggingItem.id === folder.id;

      const dragItem: VaultDragItem = {
        kind: 'folder',
        id: folder.id,
        title: folder.name,
        currentParentId: folder.parentId ?? null,
      };

      return (
        <div key={folder.id} className="relative">
          {isEditing ? (
            <div
              style={{ paddingLeft: `${8 + depth * 14}px` }}
              className="flex items-center gap-1 py-1 pr-1 bg-oled-card rounded-lg"
            >
              <input
                type="text"
                value={editFolderName}
                onChange={(e) => onEditFolderNameChange(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') onCommitRenameFolder(folder.id);
                  if (e.key === 'Escape') onCancelRenameFolder();
                }}
                autoFocus
                className="flex-1 min-w-0 bg-oled-bg border border-oled-border rounded px-2 py-0.5 text-xs text-white focus:outline-none focus:border-brand-500"
              />
              <button
                type="button"
                onClick={() => onCommitRenameFolder(folder.id)}
                className="p-1 text-emerald-400 hover:bg-emerald-500/15 rounded"
                aria-label="Save folder name"
              >
                <Check className="w-3 h-3" />
              </button>
              <button
                type="button"
                onClick={onCancelRenameFolder}
                className="p-1 text-oled-muted hover:text-white rounded"
                aria-label="Cancel rename"
              >
                <X className="w-3 h-3" />
              </button>
            </div>
          ) : (
            <div
              data-vault-drop-folder={folder.id}
              data-vault-drop-label={folder.name}
              onPointerDown={(e) => drag.startHoldDrag(dragItem, e)}
              onClick={() => {
                if (drag.wasRecentDrag()) return;
                setOpenMenuFolderId(null);
                onSelectFolder(folder.id);
              }}
              style={{
                paddingLeft: `${6 + depth * 14}px`,
                touchAction: 'pan-y',
              }}
              className={`group flex items-center justify-between pr-1.5 py-1.5 rounded-xl text-xs font-medium cursor-pointer transition border ${
                isDropHovered
                  ? drag.isHoveredValid
                    ? 'bg-brand-500/25 border-brand-400 text-white ring-1 ring-brand-400/60'
                    : 'bg-red-500/15 border-red-400/70 text-red-200'
                  : isSelected
                  ? 'bg-brand-500/15 border-brand-500/30 text-brand-200'
                  : 'border-transparent text-oled-muted hover:text-white hover:bg-oled-hover'
              } ${isSelfDragging ? 'opacity-45' : ''}`}
            >
              <div className="flex items-center gap-1 min-w-0 flex-1">
                {/* Drag Grip Handle */}
                <span
                  data-vault-drag-handle="true"
                  onPointerDown={(e) => drag.startImmediateDrag(dragItem, e)}
                  style={{ touchAction: 'none' }}
                  className="p-0.5 text-zinc-600 hover:text-zinc-300 cursor-grab active:cursor-grabbing flex-shrink-0"
                  title="Drag to move folder"
                >
                  <GripVertical className="w-3 h-3" />
                </span>

                {/* Expand/Collapse Chevron */}
                <button
                  type="button"
                  data-vault-no-hold-drag="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    if (hasChildren) onToggleExpand(folder.id);
                  }}
                  className={`p-0.5 rounded flex-shrink-0 ${
                    hasChildren
                      ? 'text-zinc-400 hover:text-white hover:bg-zinc-800'
                      : 'opacity-0 pointer-events-none'
                  }`}
                  aria-label={isExpanded ? 'Collapse subfolders' : 'Expand subfolders'}
                >
                  {isExpanded ? (
                    <ChevronDown className="w-3 h-3" />
                  ) : (
                    <ChevronRight className="w-3 h-3" />
                  )}
                </button>

                {isSelected ? (
                  <FolderOpen className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
                ) : (
                  <FolderIcon className="w-3.5 h-3.5 text-brand-400/80 flex-shrink-0" />
                )}
                <span className="truncate">{folder.name}</span>
              </div>

              <div className="flex items-center gap-0.5 flex-shrink-0">
                <span className="text-[10px] text-zinc-500 font-mono px-1">
                  {counts?.recursiveItems ?? 0}
                </span>
                <button
                  type="button"
                  data-vault-no-hold-drag="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenuFolderId(null);
                    onStartCreateSubfolder(folder.id);
                  }}
                  className="opacity-0 group-hover:opacity-100 focus:opacity-100 p-1 rounded text-zinc-400 hover:text-brand-300 hover:bg-zinc-800 transition"
                  title="New Subfolder"
                  aria-label={`New subfolder in ${folder.name}`}
                >
                  <FolderPlus className="w-3 h-3" />
                </button>
                <button
                  type="button"
                  data-vault-no-hold-drag="true"
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpenMenuFolderId((prev) => (prev === folder.id ? null : folder.id));
                  }}
                  className="p-1 rounded text-zinc-400 hover:text-white hover:bg-zinc-800 transition"
                  title="Folder options"
                  aria-label={`Folder options for ${folder.name}`}
                >
                  <MoreHorizontal className="w-3 h-3" />
                </button>
              </div>
            </div>
          )}

          {/* Compact Context Popover */}
          {isMenuOpen && !isEditing && (
            <div
              className="mt-0.5 mb-1 ml-6 p-1 rounded-xl bg-oled-card border border-oled-border shadow-xl flex flex-wrap gap-1 z-20"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                onClick={() => {
                  setOpenMenuFolderId(null);
                  onStartCreateSubfolder(folder.id);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-brand-300 hover:bg-brand-500/15 transition"
              >
                <FolderPlus className="w-3 h-3" />
                <span>Subfolder</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenuFolderId(null);
                  onStartRenameFolder(folder);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-zinc-200 hover:bg-oled-hover transition"
              >
                <Edit2 className="w-3 h-3" />
                <span>Rename</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenuFolderId(null);
                  onRequestMoveFolder(folder);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-zinc-200 hover:bg-oled-hover transition"
              >
                <FolderInput className="w-3 h-3" />
                <span>Move to...</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setOpenMenuFolderId(null);
                  onRequestDeleteFolder(folder);
                }}
                className="flex items-center gap-1 px-2 py-1 rounded-lg text-[11px] text-red-400 hover:bg-red-500/15 transition"
              >
                <Trash2 className="w-3 h-3" />
                <span>Delete</span>
              </button>
            </div>
          )}

          {hasChildren && isExpanded && (
            <div className="space-y-0.5 mt-0.5">{renderBranch(folder.id, depth + 1, nextVisited)}</div>
          )}
        </div>
      );
    });
  };

  return (
    <div className="space-y-1">
      {/* Vault Root Item */}
      <button
        type="button"
        data-vault-drop-folder={VAULT_DROP_ROOT_TOKEN}
        data-vault-drop-label="Vault (Root)"
        onClick={() => {
          if (drag.wasRecentDrag()) return;
          setOpenMenuFolderId(null);
          onSelectFolder(null);
        }}
        className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-xl text-xs font-medium transition border ${
          isRootHovered
            ? drag.isHoveredValid
              ? 'bg-brand-500/25 border-brand-400 text-white ring-1 ring-brand-400/60'
              : 'bg-red-500/15 border-red-400/70 text-red-200'
            : selectedFolderId === null
            ? 'bg-brand-500/15 border-brand-500/30 text-brand-200'
            : 'border-transparent text-oled-muted hover:text-white hover:bg-oled-hover'
        }`}
      >
        <div className="flex items-center gap-2 min-w-0">
          <Home className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
          <span className="truncate">Vault (All Root)</span>
        </div>
        <span className="text-[10px] text-zinc-500 font-mono">{totalVaultItems}</span>
      </button>

      {renderBranch(null, 0, new Set())}
    </div>
  );
};
