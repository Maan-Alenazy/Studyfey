import React, { useMemo, useState } from 'react';
import {
  BookOpen,
  Check,
  ChevronRight,
  Edit2,
  FilePlus,
  FileText,
  Folder as FolderIcon,
  FolderInput,
  FolderPlus,
  GraduationCap,
  GripVertical,
  Home,
  Infinity as InfinityIcon,
  Layers,
  MoreVertical,
  PanelLeftOpen,
  Search,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import type { Book, Deck, Exam, Folder, Note } from '../../types';
import {
  getChildFolders,
  getFolderAncestors,
  getFolderContentCounts,
  type VaultDragItem,
  type VaultItemKind,
} from '../../utils/folderTree';
import {
  VAULT_DROP_ROOT_TOKEN,
  type VaultDragController,
} from './useVaultDragAndDrop';

interface VaultFolderBrowserProps {
  folders: Folder[];
  notes: Note[];
  books: Book[];
  decks: Deck[];
  exams: Exam[];
  currentFolderId: string | null;
  searchQuery: string;
  onSearchQueryChange: (q: string) => void;
  isSidebarCollapsed: boolean;
  onExpandSidebar: () => void;
  onNavigateFolder: (folderId: string | null) => void;
  onCreateSubfolder: (name: string, parentId: string | null) => Promise<void>;
  onRenameFolder: (folderId: string, newName: string) => Promise<void>;
  onRequestMoveItem: (item: VaultDragItem) => void;
  onRequestDeleteFolder: (folder: Folder) => void;
  onOpenNote: (note: Note) => void;
  onOpenBook?: (bookId: string) => void;
  onOpenDeck?: (deckId: string) => void;
  onOpenExam?: (examId: string) => void;
  onDeleteNote: (noteId: string) => void;
  onDeleteBook: (bookId: string) => void;
  onDeleteDeck: (deckId: string) => void;
  onDeleteExam: (examId: string) => void;
  onNewNote: () => void;
  onImportFile: () => void;
  activeNoteTitle?: string;
  onReturnToActiveNote?: () => void;
  drag: VaultDragController;
}

type FilterChip = 'all' | VaultItemKind;

export const VaultFolderBrowser: React.FC<VaultFolderBrowserProps> = ({
  folders,
  notes,
  books,
  decks,
  exams,
  currentFolderId,
  searchQuery,
  onSearchQueryChange,
  isSidebarCollapsed,
  onExpandSidebar,
  onNavigateFolder,
  onCreateSubfolder,
  onRenameFolder,
  onRequestMoveItem,
  onRequestDeleteFolder,
  onOpenNote,
  onOpenBook,
  onOpenDeck,
  onOpenExam,
  onDeleteNote,
  onDeleteBook,
  onDeleteDeck,
  onDeleteExam,
  onNewNote,
  onImportFile,
  activeNoteTitle,
  onReturnToActiveNote,
  drag,
}) => {
  const [filterChip, setFilterChip] = useState<FilterChip>('all');
  const [isAddingSubfolder, setIsAddingSubfolder] = useState(false);
  const [newSubfolderName, setNewSubfolderName] = useState('');
  const [openMenuKey, setOpenMenuKey] = useState<string | null>(null);
  const [renamingFolderId, setRenamingFolderId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  const ancestors = useMemo(
    () => getFolderAncestors(currentFolderId, folders),
    [currentFolderId, folders]
  );

  const normalizedQuery = searchQuery.trim().toLowerCase();

  const visibleSubfolders = useMemo(() => {
    if (normalizedQuery) {
      return folders
        .filter((f) => f.name.toLowerCase().includes(normalizedQuery))
        .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
    }
    return getChildFolders(currentFolderId, folders);
  }, [currentFolderId, folders, normalizedQuery]);

  const folderCounts = useMemo(() => {
    const map = new Map<string, ReturnType<typeof getFolderContentCounts>>();
    for (const f of visibleSubfolders) {
      map.set(f.id, getFolderContentCounts(f.id, folders, notes, books, decks, exams));
    }
    return map;
  }, [visibleSubfolders, folders, notes, books, decks, exams]);

  const visibleNotes = useMemo(() => {
    return notes.filter((n) => {
      if (normalizedQuery) {
        return (
          n.title.toLowerCase().includes(normalizedQuery) ||
          n.content.toLowerCase().includes(normalizedQuery)
        );
      }
      return (n.folderId ?? null) === (currentFolderId ?? null);
    });
  }, [notes, currentFolderId, normalizedQuery]);

  const visibleBooks = useMemo(() => {
    return books.filter((b) => {
      if (normalizedQuery) {
        return (
          b.title.toLowerCase().includes(normalizedQuery) ||
          (b.author || '').toLowerCase().includes(normalizedQuery)
        );
      }
      return (b.folderId ?? null) === (currentFolderId ?? null);
    });
  }, [books, currentFolderId, normalizedQuery]);

  const visibleDecks = useMemo(() => {
    return decks.filter((d) => {
      if (normalizedQuery) {
        return (
          d.title.toLowerCase().includes(normalizedQuery) ||
          (d.description || '').toLowerCase().includes(normalizedQuery)
        );
      }
      return (d.folderId ?? null) === (currentFolderId ?? null);
    });
  }, [decks, currentFolderId, normalizedQuery]);

  const visibleExams = useMemo(() => {
    return exams.filter((ex) => {
      if (normalizedQuery) {
        return (
          ex.title.toLowerCase().includes(normalizedQuery) ||
          (ex.subject || '').toLowerCase().includes(normalizedQuery)
        );
      }
      return (ex.folderId ?? null) === (currentFolderId ?? null);
    });
  }, [exams, currentFolderId, normalizedQuery]);

  const totalVisibleItems =
    visibleNotes.length + visibleBooks.length + visibleDecks.length + visibleExams.length;

  const submitNewSubfolder = async () => {
    const trimmed = newSubfolderName.trim();
    if (!trimmed) return;
    await onCreateSubfolder(trimmed, currentFolderId);
    setNewSubfolderName('');
    setIsAddingSubfolder(false);
  };

  const submitRename = async (folderId: string) => {
    const trimmed = renameValue.trim();
    if (!trimmed) {
      setRenamingFolderId(null);
      return;
    }
    await onRenameFolder(folderId, trimmed);
    setRenamingFolderId(null);
  };

  const currentFolderName =
    ancestors.length > 0 ? ancestors[ancestors.length - 1].name : 'Vault';

  const renderItemCard = (
    kind: VaultItemKind,
    id: string,
    title: string,
    subtitle: string,
    folderId: string | null,
    onOpen: () => void,
    onDelete: () => void,
    icon: React.ReactNode,
    badgeLabel: string,
    badgeClass: string
  ) => {
    const dragItem: VaultDragItem = {
      kind,
      id,
      title,
      currentParentId: folderId,
    };
    const menuKey = `${kind}:${id}`;
    const isMenuOpen = openMenuKey === menuKey;
    const isSelfDragging =
      drag.draggingItem?.kind === kind && drag.draggingItem.id === id;

    return (
      <div
        key={menuKey}
        onPointerDown={(e) => drag.startHoldDrag(dragItem, e)}
        onClick={() => {
          if (drag.wasRecentDrag()) return;
          setOpenMenuKey(null);
          onOpen();
        }}
        style={{ touchAction: 'pan-y' }}
        className={`group relative rounded-2xl bg-oled-card border border-oled-border hover:border-brand-500/45 p-3 cursor-pointer transition shadow-sm flex flex-col justify-between gap-2 ${
          isSelfDragging ? 'opacity-40 scale-[0.98]' : ''
        }`}
      >
        <div className="flex items-start justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <span
              data-vault-drag-handle="true"
              onPointerDown={(e) => drag.startImmediateDrag(dragItem, e)}
              style={{ touchAction: 'none' }}
              className="p-1 -ml-1 rounded text-zinc-600 hover:text-zinc-200 hover:bg-zinc-800 cursor-grab active:cursor-grabbing flex-shrink-0"
              title="Drag to move into a folder"
            >
              <GripVertical className="w-3.5 h-3.5" />
            </span>
            <div className="w-8 h-8 rounded-xl bg-oled-bg border border-oled-border flex items-center justify-center flex-shrink-0">
              {icon}
            </div>
            <div className="min-w-0">
              <h4 className="text-xs font-semibold text-white truncate">{title}</h4>
              <p className="text-[11px] text-oled-muted truncate">{subtitle}</p>
            </div>
          </div>

          <button
            type="button"
            data-vault-no-hold-drag="true"
            onClick={(e) => {
              e.stopPropagation();
              setOpenMenuKey((prev) => (prev === menuKey ? null : menuKey));
            }}
            className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-oled-hover transition flex-shrink-0"
            aria-label={`Actions for ${title}`}
          >
            <MoreVertical className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="flex items-center justify-between pt-1 border-t border-oled-border/60">
          <span className={`text-[10px] font-semibold px-2 py-0.5 rounded-full ${badgeClass}`}>
            {badgeLabel}
          </span>
          <button
            type="button"
            data-vault-no-hold-drag="true"
            onClick={(e) => {
              e.stopPropagation();
              setOpenMenuKey(null);
              onRequestMoveItem(dragItem);
            }}
            className="text-[10px] text-oled-muted hover:text-brand-300 flex items-center gap-1 px-1.5 py-0.5 rounded-md hover:bg-brand-500/10 transition"
          >
            <FolderInput className="w-3 h-3" />
            <span>Move</span>
          </button>
        </div>

        {isMenuOpen && (
          <div
            data-vault-no-hold-drag="true"
            onClick={(e) => e.stopPropagation()}
            className="absolute right-2 top-11 z-30 w-40 rounded-xl bg-oled-panel border border-oled-border shadow-2xl p-1 space-y-0.5"
          >
            <button
              type="button"
              onClick={() => {
                setOpenMenuKey(null);
                onOpen();
              }}
              className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-oled-hover transition"
            >
              Open
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMenuKey(null);
                onRequestMoveItem(dragItem);
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-brand-300 hover:bg-brand-500/15 transition"
            >
              <FolderInput className="w-3.5 h-3.5" />
              <span>Move to...</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setOpenMenuKey(null);
                onDelete();
              }}
              className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-red-400 hover:bg-red-500/15 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Delete</span>
            </button>
          </div>
        )}
      </div>
    );
  };

  return (
    <main
      className="flex-1 min-w-0 flex flex-col h-full overflow-hidden bg-oled-bg"
      onClick={() => setOpenMenuKey(null)}
    >
      {/* Top Breadcrumb + Action Toolbar */}
      <header className="px-4 py-3 bg-oled-panel border-b border-oled-border space-y-2.5 flex-shrink-0">
        <div className="flex flex-wrap items-center justify-between gap-2">
          {/* Breadcrumbs (every segment is clickable AND a drop target) */}
          <nav
            aria-label="Folder breadcrumbs"
            className="flex items-center flex-wrap gap-1 min-w-0"
          >
            {isSidebarCollapsed && (
              <button
                type="button"
                onClick={onExpandSidebar}
                className="p-1.5 mr-1 rounded-lg bg-brand-500/15 border border-brand-500/30 text-brand-300 hover:bg-brand-500/25 transition"
                title="Show Folder Tree Sidebar"
              >
                <PanelLeftOpen className="w-4 h-4" />
              </button>
            )}

            <button
              type="button"
              data-vault-drop-folder={VAULT_DROP_ROOT_TOKEN}
              data-vault-drop-label="Vault (Root)"
              onClick={() => onNavigateFolder(null)}
              className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition border ${
                drag.draggingItem !== null && drag.hoveredTargetId === null
                  ? drag.isHoveredValid
                    ? 'bg-brand-500/25 border-brand-400 text-white'
                    : 'bg-red-500/20 border-red-400 text-red-200'
                  : currentFolderId === null
                  ? 'bg-brand-500/15 border-brand-500/30 text-brand-300'
                  : 'border-transparent text-zinc-300 hover:text-white hover:bg-oled-hover'
              }`}
            >
              <Home className="w-3.5 h-3.5" />
              <span>Vault</span>
            </button>

            {ancestors.map((crumb, idx) => {
              const isLast = idx === ancestors.length - 1;
              const isDropHovered =
                drag.draggingItem !== null && drag.hoveredTargetId === crumb.id;
              return (
                <React.Fragment key={crumb.id}>
                  <ChevronRight className="w-3.5 h-3.5 text-zinc-600 flex-shrink-0" />
                  <button
                    type="button"
                    data-vault-drop-folder={crumb.id}
                    data-vault-drop-label={crumb.name}
                    onClick={() => onNavigateFolder(crumb.id)}
                    className={`px-2.5 py-1 rounded-lg text-xs font-semibold transition border max-w-[180px] truncate ${
                      isDropHovered
                        ? drag.isHoveredValid
                          ? 'bg-brand-500/25 border-brand-400 text-white'
                          : 'bg-red-500/20 border-red-400 text-red-200'
                        : isLast
                        ? 'bg-brand-500/15 border-brand-500/30 text-brand-300'
                        : 'border-transparent text-zinc-300 hover:text-white hover:bg-oled-hover'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              );
            })}
          </nav>

          {/* Primary Folder Actions */}
          <div className="flex items-center flex-wrap gap-1.5">
            {activeNoteTitle && onReturnToActiveNote && (
              <button
                type="button"
                onClick={onReturnToActiveNote}
                className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-oled-card border border-oled-border hover:border-brand-500/40 text-xs font-medium text-zinc-200 hover:text-white transition"
              >
                <FileText className="w-3.5 h-3.5 text-brand-400" />
                <span className="max-w-[120px] truncate">{activeNoteTitle}</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => {
                setIsAddingSubfolder(true);
                setNewSubfolderName('');
              }}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-500/15 hover:bg-brand-500/25 border border-brand-500/35 text-brand-300 text-xs font-semibold transition"
            >
              <FolderPlus className="w-3.5 h-3.5" />
              <span>+ New Subfolder</span>
            </button>
            <button
              type="button"
              onClick={onNewNote}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold transition"
            >
              <FilePlus className="w-3.5 h-3.5" />
              <span>+ New Note</span>
            </button>
            <button
              type="button"
              onClick={onImportFile}
              className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-zinc-200 text-xs font-medium transition"
            >
              <Upload className="w-3.5 h-3.5 text-brand-400" />
              <span className="hidden sm:inline">Import</span>
            </button>
          </div>
        </div>

        {/* Inline New Subfolder Input */}
        {isAddingSubfolder && (
          <div className="flex items-center gap-2 p-2 rounded-xl bg-oled-card border border-brand-500/40">
            <FolderPlus className="w-4 h-4 text-brand-400 flex-shrink-0 ml-1" />
            <input
              type="text"
              autoFocus
              value={newSubfolderName}
              onChange={(e) => setNewSubfolderName(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') void submitNewSubfolder();
                if (e.key === 'Escape') setIsAddingSubfolder(false);
              }}
              placeholder={`New subfolder inside ${currentFolderName}...`}
              className="flex-1 bg-transparent text-xs text-white placeholder-oled-muted focus:outline-none"
            />
            <button
              type="button"
              onClick={() => void submitNewSubfolder()}
              className="px-3 py-1 rounded-lg bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold transition"
            >
              Create
            </button>
            <button
              type="button"
              onClick={() => setIsAddingSubfolder(false)}
              className="p-1 text-oled-muted hover:text-white"
              aria-label="Cancel subfolder creation"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Search + Filter Chips Row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="relative flex-1 min-w-[180px] max-w-sm">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-oled-muted" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => onSearchQueryChange(e.target.value)}
              placeholder="Search folders, notes, PDFs, decks, exams..."
              className="w-full bg-oled-card border border-oled-border rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-oled-muted focus:outline-none focus:border-brand-500 transition"
            />
          </div>

          <div className="flex items-center gap-1 overflow-x-auto">
            {(
              [
                { id: 'all', label: `All (${totalVisibleItems})` },
                { id: 'note', label: `Notes (${visibleNotes.length})` },
                { id: 'book', label: `Books/PDFs (${visibleBooks.length})` },
                { id: 'deck', label: `Decks (${visibleDecks.length})` },
                { id: 'exam', label: `Exams (${visibleExams.length})` },
              ] as Array<{ id: FilterChip; label: string }>
            ).map((chip) => (
              <button
                key={chip.id}
                type="button"
                onClick={() => setFilterChip(chip.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold transition whitespace-nowrap ${
                  filterChip === chip.id
                    ? 'bg-brand-500/20 text-brand-300 border border-brand-500/40'
                    : 'bg-oled-card text-oled-muted border border-oled-border hover:text-white'
                }`}
              >
                {chip.label}
              </button>
            ))}
          </div>
        </div>
      </header>

      {/* Scrollable Folder & Items Grid */}
      <div className="flex-1 overflow-y-auto p-4 sm:p-5 space-y-6">
        <p className="text-[11px] text-oled-muted">
          Tip: Drag any item or subfolder by its grip handle (or hold for 250ms) and drop it onto a folder card, breadcrumb, or sidebar tree node.
        </p>

        {/* Subfolders Grid */}
        {visibleSubfolders.length > 0 && (
          <section className="space-y-2.5">
            <div className="flex items-center justify-between">
              <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
                Subfolders ({visibleSubfolders.length})
              </h3>
            </div>
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {visibleSubfolders.map((folder) => {
                const counts = folderCounts.get(folder.id);
                const menuKey = `folder:${folder.id}`;
                const isMenuOpen = openMenuKey === menuKey;
                const isRenaming = renamingFolderId === folder.id;
                const isDropHovered =
                  drag.draggingItem !== null && drag.hoveredTargetId === folder.id;
                const isSelfDragging =
                  drag.draggingItem?.kind === 'folder' && drag.draggingItem.id === folder.id;

                const dragItem: VaultDragItem = {
                  kind: 'folder',
                  id: folder.id,
                  title: folder.name,
                  currentParentId: folder.parentId ?? null,
                };

                return (
                  <div
                    key={folder.id}
                    data-vault-drop-folder={folder.id}
                    data-vault-drop-label={folder.name}
                    onPointerDown={(e) => {
                      if (!isRenaming) drag.startHoldDrag(dragItem, e);
                    }}
                    onClick={() => {
                      if (isRenaming || drag.wasRecentDrag()) return;
                      setOpenMenuKey(null);
                      onNavigateFolder(folder.id);
                    }}
                    style={{ touchAction: 'pan-y' }}
                    className={`group relative rounded-2xl p-3 border cursor-pointer transition shadow-sm ${
                      isDropHovered
                        ? drag.isHoveredValid
                          ? 'bg-brand-500/20 border-brand-400 ring-2 ring-brand-400/40'
                          : 'bg-red-500/15 border-red-400/70 ring-2 ring-red-400/30'
                        : 'bg-oled-card border-oled-border hover:border-brand-500/50'
                    } ${isSelfDragging ? 'opacity-40 scale-[0.98]' : ''}`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0 flex-1">
                        <span
                          data-vault-drag-handle="true"
                          onPointerDown={(e) => drag.startImmediateDrag(dragItem, e)}
                          style={{ touchAction: 'none' }}
                          className="p-1 -ml-1 rounded text-zinc-600 hover:text-zinc-200 hover:bg-zinc-800 cursor-grab active:cursor-grabbing flex-shrink-0"
                          title="Drag to move folder"
                        >
                          <GripVertical className="w-3.5 h-3.5" />
                        </span>
                        <div className="w-9 h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center flex-shrink-0">
                          <FolderIcon className="w-4 h-4 text-brand-400" />
                        </div>
                        <div className="min-w-0 flex-1">
                          {isRenaming ? (
                            <div
                              data-vault-no-hold-drag="true"
                              onClick={(e) => e.stopPropagation()}
                              className="flex items-center gap-1"
                            >
                              <input
                                type="text"
                                autoFocus
                                value={renameValue}
                                onChange={(e) => setRenameValue(e.target.value)}
                                onKeyDown={(e) => {
                                  if (e.key === 'Enter') void submitRename(folder.id);
                                  if (e.key === 'Escape') setRenamingFolderId(null);
                                }}
                                className="w-full bg-oled-bg border border-brand-500 rounded px-2 py-0.5 text-xs text-white focus:outline-none"
                              />
                              <button
                                type="button"
                                onClick={() => void submitRename(folder.id)}
                                className="p-1 text-emerald-400"
                              >
                                <Check className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          ) : (
                            <>
                              <h4 className="text-xs font-bold text-white truncate">
                                {folder.name}
                              </h4>
                              <p className="text-[11px] text-oled-muted truncate">
                                {counts?.directSubfolders ?? 0}{' '}
                                {(counts?.directSubfolders ?? 0) === 1 ? 'subfolder' : 'subfolders'}{' '}
                                • {counts?.recursiveItems ?? 0}{' '}
                                {(counts?.recursiveItems ?? 0) === 1 ? 'item' : 'items'}
                              </p>
                            </>
                          )}
                        </div>
                      </div>

                      <button
                        type="button"
                        data-vault-no-hold-drag="true"
                        onClick={(e) => {
                          e.stopPropagation();
                          setOpenMenuKey((prev) => (prev === menuKey ? null : menuKey));
                        }}
                        className="p-1.5 rounded-lg text-zinc-500 hover:text-white hover:bg-oled-hover transition flex-shrink-0"
                        aria-label={`Folder actions for ${folder.name}`}
                      >
                        <MoreVertical className="w-3.5 h-3.5" />
                      </button>
                    </div>

                    {isMenuOpen && (
                      <div
                        data-vault-no-hold-drag="true"
                        onClick={(e) => e.stopPropagation()}
                        className="absolute right-2 top-11 z-30 w-44 rounded-xl bg-oled-panel border border-oled-border shadow-2xl p-1 space-y-0.5"
                      >
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuKey(null);
                            onNavigateFolder(folder.id);
                          }}
                          className="w-full text-left px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-oled-hover transition"
                        >
                          Open Folder
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuKey(null);
                            setRenamingFolderId(folder.id);
                            setRenameValue(folder.name);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-zinc-200 hover:bg-oled-hover transition"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                          <span>Rename</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuKey(null);
                            onRequestMoveItem(dragItem);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-brand-300 hover:bg-brand-500/15 transition"
                        >
                          <FolderInput className="w-3.5 h-3.5" />
                          <span>Move to...</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setOpenMenuKey(null);
                            onRequestDeleteFolder(folder);
                          }}
                          className="w-full flex items-center gap-2 px-2.5 py-1.5 rounded-lg text-xs text-red-400 hover:bg-red-500/15 transition"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                          <span>Delete Folder</span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}

        {/* Vault Study Items (Notes, Books/PDFs, Decks, Exams) */}
        <section className="space-y-2.5">
          <h3 className="text-[11px] font-bold uppercase tracking-wider text-zinc-400">
            Items in {normalizedQuery ? 'Search Results' : currentFolderName} ({totalVisibleItems})
          </h3>

          {totalVisibleItems === 0 ? (
            <div className="rounded-2xl border border-dashed border-oled-border bg-oled-card/30 p-8 text-center space-y-3">
              <FolderIcon className="w-10 h-10 text-zinc-700 mx-auto" />
              <div>
                <p className="text-sm font-semibold text-zinc-300">
                  {normalizedQuery ? 'No matching items found' : 'This folder has no items yet'}
                </p>
                <p className="text-xs text-oled-muted mt-1">
                  Create a subfolder, start a new note, or drag existing notes, PDFs, decks, and exams here.
                </p>
              </div>
              <div className="flex items-center justify-center gap-2 pt-1">
                <button
                  type="button"
                  onClick={() => setIsAddingSubfolder(true)}
                  className="px-3 py-1.5 rounded-xl bg-brand-500/15 border border-brand-500/35 text-brand-300 text-xs font-semibold hover:bg-brand-500/25 transition"
                >
                  + New Subfolder
                </button>
                <button
                  type="button"
                  onClick={onNewNote}
                  className="px-3 py-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold transition"
                >
                  + New Note
                </button>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4 gap-3">
              {(filterChip === 'all' || filterChip === 'note') &&
                visibleNotes.map((note) =>
                  renderItemCard(
                    'note',
                    note.id,
                    note.title || 'Untitled Note',
                    note.canvasMode === 'paged'
                      ? `Paged Note • ${note.pageCount || 1}p`
                      : 'Infinite Canvas Note',
                    note.folderId ?? null,
                    () => onOpenNote(note),
                    () => onDeleteNote(note.id),
                    note.canvasMode === 'paged' ? (
                      <FileText className="w-4 h-4 text-sky-400" />
                    ) : (
                      <InfinityIcon className="w-4 h-4 text-cyan-400" />
                    ),
                    'Note',
                    'bg-sky-500/15 text-sky-300'
                  )
                )}

              {(filterChip === 'all' || filterChip === 'book') &&
                visibleBooks.map((book) =>
                  renderItemCard(
                    'book',
                    book.id,
                    book.title,
                    `${book.type.toUpperCase()} • Page ${book.currentPage || 1}/${book.totalPages || 1}`,
                    book.folderId ?? null,
                    () => onOpenBook?.(book.id),
                    () => onDeleteBook(book.id),
                    <BookOpen className="w-4 h-4 text-emerald-400" />,
                    book.type.toUpperCase(),
                    'bg-emerald-500/15 text-emerald-300'
                  )
                )}

              {(filterChip === 'all' || filterChip === 'deck') &&
                visibleDecks.map((deck) =>
                  renderItemCard(
                    'deck',
                    deck.id,
                    deck.title,
                    deck.description || 'FSRS Flashcard Deck',
                    deck.folderId ?? null,
                    () => onOpenDeck?.(deck.id),
                    () => onDeleteDeck(deck.id),
                    <Layers className="w-4 h-4 text-amber-400" />,
                    'Flashcard Deck',
                    'bg-amber-500/15 text-amber-300'
                  )
                )}

              {(filterChip === 'all' || filterChip === 'exam') &&
                visibleExams.map((exam) =>
                  renderItemCard(
                    'exam',
                    exam.id,
                    exam.title,
                    `${exam.questions.length} ${
                      exam.questions.length === 1 ? 'question' : 'questions'
                    }${exam.subject ? ` • ${exam.subject}` : ''}`,
                    exam.folderId ?? null,
                    () => onOpenExam?.(exam.id),
                    () => onDeleteExam(exam.id),
                    <GraduationCap className="w-4 h-4 text-violet-400" />,
                    'Exam',
                    'bg-violet-500/15 text-violet-300'
                  )
                )}
            </div>
          )}
        </section>
      </div>
    </main>
  );
};
