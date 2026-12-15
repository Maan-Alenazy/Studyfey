import React, { useState, useEffect, useRef } from 'react';
import {
  Folder,
  FolderPlus,
  FileText,
  FilePlus,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Search,
  Trash2,
  Edit2,
  PenTool,
  Columns,
  Eye,
  Edit3,
  Download,
  Tag,
  Sparkles,
  Maximize2,
  Minimize2,
  Check,
  X,
  Sigma,
  MoreVertical,
  Upload,
  Archive,
  Paperclip,
  Video,
  BookOpen,
  FileCode2,
  Infinity as InfinityIcon,
  PanelLeftClose,
  PanelLeftOpen,
  LayoutTemplate,
  Layers,
  Highlighter,
  CheckSquare,
  Link2,
  List,
  Compass,
  Share2,
  Slash,
  Image as ImageIcon,
  Mic,
  GripVertical,
  Home,
  FolderInput,
  FolderOpen,
  GraduationCap,
} from 'lucide-react';
import { db } from '../db';
import { deleteExam, listExams, updateExamFolder } from '../db/examsStore';
import { deleteNotePageAnnotations } from '../db/mediaAndTemplatesDb';
import type {
  Book,
  BookNavMode,
  Deck,
  Exam,
  FlashcardSourceRef,
  Folder as FolderType,
  Note as NoteType,
  NoteAttachment,
  NoteCanvasMode,
  NotePageBackground,
  NotePageSize,
  NotePaperType,
  QuickCardDraft,
} from '../types';
import {
  canMoveFolder,
  getDescendantFolderIds,
  getFolderAncestors,
  type VaultDragItem,
} from '../utils/folderTree';
import { DeleteFolderModal, MoveToFolderModal } from '../components/vault/VaultModals';
import {
  useVaultDragAndDrop,
  VAULT_DROP_ROOT_TOKEN,
  VaultDragGhost,
} from '../components/vault/useVaultDragAndDrop';
import { VaultFolderSidebarTree } from '../components/vault/VaultFolderSidebarTree';
import { VaultFolderBrowser } from '../components/vault/VaultFolderBrowser';
import { StylusCanvas } from './StylusCanvas';
import {
  downloadFeyFile,
  serializeNotebookToFey,
} from '../utils/feyBackup';
import {
  exportAllNotesAsZip,
  exportNoteAsEpub,
  exportNoteAsHtml,
  exportNoteAsMarkdown,
  exportNoteAsPdf,
  exportNoteAsText,
  exportNoteCanvasAsPng,
  IMPORT_FILE_ACCEPT,
  importExternalStudyFile,
  validateImportFile,
} from '../utils/fileExport';
import {
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
  saveDataUrlToDevice,
} from '../utils/nativeBridge';
import { NewNoteModal, type NewNoteConfig } from '../components/NewNoteModal';
import { SaveTemplateModal } from '../components/SaveTemplateModal';
import { DocumentNoteAnnotator } from '../components/DocumentNoteAnnotator';
import { RichNoteRenderer } from '../components/RichNoteRenderer';
import { SlashCommandMenu } from '../components/SlashCommandMenu';
import { WikiLinkAutocomplete } from '../components/WikiLinkAutocomplete';
import { EmbedPromptModal } from '../components/EmbedPromptModal';
import { BacklinksPanel } from '../components/BacklinksPanel';
import { useNoteCommands } from '../hooks/useNoteCommands';
import {
  captureActiveTextareaSelection,
  openCommandPaletteWithContext,
} from '../components/CommandPaletteModal';
import { OrientationToggleButton } from '../components/OrientationToggleButton';
import { AudioCaptureControl } from '../components/AudioCaptureControl';
import { saveMediaBlob } from '../utils/mediaStore';
import { normalizePaperTheme, PAPER_THEMES } from '../utils/paperThemes';
import { slugifyHeading } from '../utils/transclusion';
import {
  BOOK_NAV_SETTINGS_EVENT,
  loadBookNavSettings,
  saveBookNavSettings,
} from '../utils/bookNavSettings';
import {
  convertSelectionToBullets,
  createClozeCardFromSelection,
} from '../utils/cloze';
import {
  extractFirstH1Heading,
  isDefaultNoteTitle,
  isEmptyDefaultUntitledNote,
  syncNoteH1TitlesAndDeduplicateEmpty,
} from '../utils/noteTitleSync';

function splitNoteIntoPages(content: string): string[] {
  const trimmed = content.trim();
  if (!trimmed) return [''];
  // 1. Explicit horizontal rule page breaks (`---` on its own line)
  const hrParts = trimmed
    .split(/\n[ \t]*-{3,}[ \t]*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (hrParts.length >= 2) return hrParts;

  // 2. Section breaks on H1/H2 headings
  const headingParts = trimmed
    .split(/(?=\n#{1,2}\s)/)
    .map((p) => p.trim())
    .filter(Boolean);
  if (headingParts.length >= 2) return headingParts;

  // 3. Long note fallback: group paragraphs into ~1100-char readable pages
  if (trimmed.length > 1300) {
    const paragraphs = trimmed.split(/\n{2,}/);
    const pages: string[] = [];
    let buf = '';
    for (const para of paragraphs) {
      if (buf && buf.length + para.length + 2 > 1100) {
        pages.push(buf.trim());
        buf = para;
      } else {
        buf = buf ? `${buf}\n\n${para}` : para;
      }
    }
    if (buf.trim()) pages.push(buf.trim());
    if (pages.length >= 2) return pages;
  }

  return [content];
}

interface FilesWorkspaceProps {
  initialNoteId?: string;
  onNavigateToFeynman?: (noteId: string) => void;
  onNavigateToCards?: (deckId: string) => void;
  onNavigateToBook?: (bookId: string) => void;
  onNavigateToExam?: (examId: string) => void;
  onActiveNoteChange?: (noteId: string | undefined) => void;
  onRequestImportFile?: (
    file: File,
    context?: { folderId?: string | null; defaultDestination?: 'notes' | 'books' | 'flashcards' }
  ) => void;
  onCreateFlashcard?: (draft: QuickCardDraft) => void;
  onOpenCommandGuide?: () => void;
  jumpSourceRef?: FlashcardSourceRef | null;
  onJumpHandled?: () => void;
  attachmentRefreshTick?: number;
  isSidebarCollapsed?: boolean;
  onSetSidebarCollapsed?: React.Dispatch<React.SetStateAction<boolean>>;
  onOpenQuickTour?: () => void;
  onShareNotePack?: (noteId: string) => void;
  pendingLassoCaptureSide?: 'front' | 'back' | null;
  onCompleteLassoCapture?: (side: 'front' | 'back', imageDataUrl: string) => void;
  onCancelLassoCapture?: () => void;
}

type EditorMode = 'annotate' | 'split' | 'stylus' | 'edit' | 'preview';

export const FilesWorkspace: React.FC<FilesWorkspaceProps> = ({
  initialNoteId,
  onNavigateToFeynman,
  onNavigateToCards,
  onNavigateToBook,
  onNavigateToExam,
  onActiveNoteChange,
  onRequestImportFile,
  onCreateFlashcard,
  onOpenCommandGuide,
  jumpSourceRef,
  onJumpHandled,
  attachmentRefreshTick,
  isSidebarCollapsed: controlledSidebarCollapsed,
  onSetSidebarCollapsed,
  onOpenQuickTour,
  onShareNotePack,
  pendingLassoCaptureSide = null,
  onCompleteLassoCapture,
  onCancelLassoCapture,
}) => {
  const [folders, setFolders] = useState<FolderType[]>([]);
  const [notes, setNotes] = useState<NoteType[]>([]);
  const [books, setBooks] = useState<Book[]>([]);
  const [decks, setDecks] = useState<Deck[]>([]);
  const [exams, setExams] = useState<Exam[]>([]);
  const [selectedFolderId, setSelectedFolderId] = useState<string | null>(null);
  const [vaultViewMode, setVaultViewMode] = useState<'browser' | 'note'>(
    initialNoteId ? 'note' : 'note'
  );
  const [selectedNote, setSelectedNote] = useState<NoteType | null>(null);
  const [mobileSplitPane, setMobileSplitPane] = useState<'write' | 'preview'>('write');

  const [expandedFolders, setExpandedFolders] = useState<Record<string, boolean>>({});
  const [searchQuery, setSearchQuery] = useState('');
  const [editorMode, setEditorMode] = useState<EditorMode>('split');

  // Inline folder creation / rename + Move/Delete modals state
  const [isCreatingFolder, setIsCreatingFolder] = useState(false);
  const [createFolderParentId, setCreateFolderParentId] = useState<string | null>(null);
  const [newFolderName, setNewFolderName] = useState('');
  const [editingFolderId, setEditingFolderId] = useState<string | null>(null);
  const [editFolderName, setEditFolderName] = useState('');
  const [moveModalItem, setMoveModalItem] = useState<VaultDragItem | null>(null);
  const [deleteFolderTarget, setDeleteFolderTarget] = useState<FolderType | null>(null);

  // Note editing & canvas state
  const [noteTitle, setNoteTitle] = useState('');
  const [noteContent, setNoteContent] = useState('');
  const isTitleAutoSyncEnabledRef = useRef<boolean>(false);
  const pendingPersistRef = useRef<(() => void) | null>(null);
  const isCreatingNoteLockRef = useRef<boolean>(false);
  const [paperType, setPaperType] = useState<NotePaperType>('grid');
  const [canvasMode, setCanvasMode] = useState<NoteCanvasMode>('infinite');
  const [pageCount, setPageCount] = useState<number>(1);
  const [pageSize, setPageSize] = useState<NotePageSize>('a4');
  const [pageBackground, setPageBackground] = useState<NotePageBackground>('dark');

  // New Note Modal & Save-as-Template Modal
  const [isNewNoteModalOpen, setIsNewNoteModalOpen] = useState(false);
  const [newNoteDefaultOpenIn, setNewNoteDefaultOpenIn] = useState<'stylus' | 'split'>('stylus');
  const [isSaveTemplateOpen, setIsSaveTemplateOpen] = useState(false);

  // Export dropdown, notebook menu, attachments drawer & feedback state
  const [isExportMenuOpen, setIsExportMenuOpen] = useState(false);
  const [isNotebookMenuOpen, setIsNotebookMenuOpen] = useState(false);
  const [isAttachmentsOpen, setIsAttachmentsOpen] = useState(false);
  const [isNoteAudioPopoverOpen, setIsNoteAudioPopoverOpen] = useState(false);
  const [splitRightPane, setSplitRightPane] = useState<'preview' | 'canvas'>('preview');
  const [feyNotice, setFeyNotice] = useState<{ text: string; type: 'success' | 'error' } | null>(null);

  // Collapsible File Vault left sidebar (controlled by App.tsx so Activity Rail toggle stays synced)
  const [localSidebarCollapsed, setLocalSidebarCollapsed] = useState<boolean>(() => {
    return localStorage.getItem('studyfey_files_sidebar_collapsed') === 'true';
  });
  const isSidebarCollapsed = controlledSidebarCollapsed ?? localSidebarCollapsed;
  const setIsSidebarCollapsed: React.Dispatch<React.SetStateAction<boolean>> =
    onSetSidebarCollapsed ?? setLocalSidebarCollapsed;

  useEffect(() => {
    if (controlledSidebarCollapsed === undefined) {
      localStorage.setItem('studyfey_files_sidebar_collapsed', String(localSidebarCollapsed));
    }
  }, [controlledSidebarCollapsed, localSidebarCollapsed]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const previewContainerRef = useRef<HTMLDivElement | null>(null);
  const previewHorizRef = useRef<HTMLDivElement | null>(null);
  const notebookMenuRef = useRef<HTMLDivElement | null>(null);
  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const feyImportInputRef = useRef<HTMLInputElement | null>(null);
  const noteImageInputRef = useRef<HTMLInputElement | null>(null);

  // Notes Page Navigation Mode ('vertical' | 'horizontal' | 'floating') synced with Settings
  const [notesNavMode, setNotesNavMode] = useState<BookNavMode>(
    () => loadBookNavSettings().notesNavMode
  );
  const [previewSectionIdx, setPreviewSectionIdx] = useState<number>(0);

  useEffect(() => {
    const sync = () => setNotesNavMode(loadBookNavSettings().notesNavMode);
    window.addEventListener(BOOK_NAV_SETTINGS_EVENT, sync);
    return () => window.removeEventListener(BOOK_NAV_SETTINGS_EVENT, sync);
  }, []);

  useEffect(() => {
    setPreviewSectionIdx(0);
  }, [selectedNote?.id]);

  const handleSetNotesNavMode = (mode: BookNavMode) => {
    setNotesNavMode(mode);
    saveBookNavSettings({ notesNavMode: mode });
  };

  // Selected text / KaTeX formula in Markdown editor or live preview -> Floating Recall Pill
  const [selectedMarkdownText, setSelectedMarkdownText] = useState<{
    text: string;
    scrollPercent: number;
    source: 'textarea' | 'preview';
    selectionStart?: number;
    selectionEnd?: number;
  } | null>(null);

  // Jump-back from Flashcard source badge
  const [activeJumpRef, setActiveJumpRef] = useState<FlashcardSourceRef | null>(null);
  const [markdownJumpHighlight, setMarkdownJumpHighlight] = useState<{
    excerpt?: string;
  } | null>(null);
  const markdownJumpTimerRef = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (markdownJumpTimerRef.current) window.clearTimeout(markdownJumpTimerRef.current);
    };
  }, []);

  // Capture highlighted text or KaTeX formula in Markdown textarea or preview
  const handleMarkdownSelectionCapture = (source: 'textarea' | 'preview') => {
    if (!selectedNote) return;
    let text = '';
    let scrollPercent = 0;
    let selectionStart: number | undefined;
    let selectionEnd: number | undefined;

    if (source === 'textarea' && textareaRef.current) {
      const ta = textareaRef.current;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? 0;
      if (end > start) {
        text = ta.value.slice(start, end).trim();
        selectionStart = start;
        selectionEnd = end;
        const maxScroll = Math.max(1, ta.scrollHeight - ta.clientHeight);
        scrollPercent =
          ta.scrollHeight > ta.clientHeight
            ? Math.min(100, Math.max(0, Math.round((ta.scrollTop / maxScroll) * 100)))
            : Math.round((start / Math.max(1, ta.value.length)) * 100);
      }
    } else {
      const sel = window.getSelection()?.toString().replace(/\s+/g, ' ').trim() || '';
      if (sel.length >= 2) {
        text = sel;
        const container = previewContainerRef.current;
        if (container) {
          const maxScroll = Math.max(1, container.scrollHeight - container.clientHeight);
          scrollPercent = Math.min(
            100,
            Math.max(0, Math.round((container.scrollTop / maxScroll) * 100))
          );
        }
      }
    }

    if (text.length >= 2) {
      setSelectedMarkdownText({ text, scrollPercent, source, selectionStart, selectionEnd });
    } else {
      setSelectedMarkdownText(null);
    }
  };

  const handleMakeFlashcardFromMarkdown = () => {
    if (!selectedNote || !selectedMarkdownText || !onCreateFlashcard) return;
    onCreateFlashcard({
      text: selectedMarkdownText.text,
      sourceRef: {
        noteId: selectedNote.id,
        noteTitle: noteTitle || selectedNote.title,
        scrollPercent: selectedMarkdownText.scrollPercent,
        kind: 'markdown',
        excerpt: selectedMarkdownText.text.slice(0, 120),
      },
    });
    setSelectedMarkdownText(null);
    window.getSelection()?.removeAllRanges();
  };

  const handleMakeClozeFromMarkdown = () => {
    if (!selectedNote || !selectedMarkdownText || !onCreateFlashcard) return;
    // Extract surrounding line as context if selection came from textarea
    let surroundingLine: string | undefined;
    if (
      selectedMarkdownText.source === 'textarea' &&
      typeof selectedMarkdownText.selectionStart === 'number'
    ) {
      const before = noteContent.lastIndexOf('\n', selectedMarkdownText.selectionStart - 1);
      const after = noteContent.indexOf('\n', selectedMarkdownText.selectionEnd ?? selectedMarkdownText.selectionStart);
      surroundingLine = noteContent
        .slice(before === -1 ? 0 : before + 1, after === -1 ? noteContent.length : after)
        .trim();
    }
    const cloze = createClozeCardFromSelection(selectedMarkdownText.text, surroundingLine);
    onCreateFlashcard({
      text: selectedMarkdownText.text,
      presetFront: cloze.front,
      presetBack: cloze.back,
      isCloze: true,
      sourceRef: {
        noteId: selectedNote.id,
        noteTitle: noteTitle || selectedNote.title,
        scrollPercent: selectedMarkdownText.scrollPercent,
        kind: 'markdown',
        excerpt: selectedMarkdownText.text.slice(0, 120),
      },
    });
    setSelectedMarkdownText(null);
    window.getSelection()?.removeAllRanges();
  };

  const handleConvertSelectionToBullets = () => {
    if (!selectedNote || !selectedMarkdownText) return;
    const bullets = convertSelectionToBullets(selectedMarkdownText.text);
    if (!bullets) return;

    if (
      selectedMarkdownText.source === 'textarea' &&
      typeof selectedMarkdownText.selectionStart === 'number' &&
      typeof selectedMarkdownText.selectionEnd === 'number'
    ) {
      const start = selectedMarkdownText.selectionStart;
      const end = selectedMarkdownText.selectionEnd;
      const nextContent =
        noteContent.slice(0, start) + bullets + noteContent.slice(end);
      setNoteContent(nextContent);
      showFeyNotice('Converted selection into bullet points.', 'success');
    } else {
      const matchIdx = noteContent.indexOf(selectedMarkdownText.text);
      if (matchIdx >= 0) {
        const nextContent =
          noteContent.slice(0, matchIdx) +
          bullets +
          noteContent.slice(matchIdx + selectedMarkdownText.text.length);
        setNoteContent(nextContent);
        showFeyNotice('Converted selection into bullet points.', 'success');
      } else {
        setNoteContent((prev) => `${prev.trimEnd()}\n\n${bullets}\n`);
        showFeyNotice('Added bulleted summary to the end of your note.', 'success');
      }
    }
    setSelectedMarkdownText(null);
    window.getSelection()?.removeAllRanges();
  };

  // Trigger [[Link]] autocomplete picker or / Slash Command menu right from the visual toolbar
  const triggerEditorToken = (token: '[[' | '/') => {
    const ta = textareaRef.current;
    if (!ta) return;
    const start = ta.selectionStart ?? noteContent.length;
    const end = ta.selectionEnd ?? noteContent.length;
    const prefix =
      token === '/' && start > 0 && !/[\s\n]/.test(noteContent[start - 1])
        ? ' '
        : '';
    const insertion = `${prefix}${token}`;
    const nextValue = noteContent.slice(0, start) + insertion + noteContent.slice(end);
    const nextCursor = start + insertion.length;
    setNoteContent(nextValue);

    window.setTimeout(() => {
      ta.focus();
      ta.setSelectionRange(nextCursor, nextCursor);
      // Synthesize React change event flow via noteCommands helper
      noteCommands.handleEditorChange({
        target: { value: nextValue, selectionStart: nextCursor },
      } as unknown as React.ChangeEvent<HTMLTextAreaElement>);
    }, 20);
  };

  // Clear selection toast when switching notes or modes
  useEffect(() => {
    setSelectedMarkdownText(null);
  }, [selectedNote?.id, editorMode]);

  // Execute one-tap jump-back from Flashcard source badge
  useEffect(() => {
    if (!jumpSourceRef) return;
    const target = notes.find((n) => n.id === jumpSourceRef.noteId);
    if (!target) return;

    if (selectedNote?.id !== target.id) {
      selectNote(target);
    }

    // Switch to the exact view matching the flashcard source
    if (
      (jumpSourceRef.kind === 'pdf' || jumpSourceRef.kind === 'epub') &&
      target.sourceBlobId
    ) {
      setEditorMode('annotate');
    } else if (jumpSourceRef.kind === 'stylus') {
      setEditorMode('stylus');
    } else {
      setEditorMode((prev) => (prev === 'preview' ? 'preview' : 'split'));
    }

    setActiveJumpRef(jumpSourceRef);

    // For Markdown notes, scroll to exact scrollPercent and highlight matched excerpt
    if (!jumpSourceRef.kind || jumpSourceRef.kind === 'markdown') {
      const pct = Math.min(100, Math.max(0, jumpSourceRef.scrollPercent ?? 0)) / 100;
      window.setTimeout(() => {
        const ta = textareaRef.current;
        if (ta) {
          const maxScroll = Math.max(0, ta.scrollHeight - ta.clientHeight);
          ta.scrollTop = Math.round(maxScroll * pct);
          if (jumpSourceRef.excerpt) {
            const idx = ta.value.indexOf(jumpSourceRef.excerpt.slice(0, 48));
            if (idx >= 0) {
              ta.focus();
              ta.setSelectionRange(idx, Math.min(ta.value.length, idx + jumpSourceRef.excerpt.length));
            }
          }
        }
        const previewEl = previewContainerRef.current;
        if (previewEl) {
          const maxScroll = Math.max(0, previewEl.scrollHeight - previewEl.clientHeight);
          previewEl.scrollTo({ top: Math.round(maxScroll * pct), behavior: 'smooth' });
        }
      }, 120);

      setMarkdownJumpHighlight({ excerpt: jumpSourceRef.excerpt });
      if (markdownJumpTimerRef.current) window.clearTimeout(markdownJumpTimerRef.current);
      markdownJumpTimerRef.current = window.setTimeout(() => {
        setMarkdownJumpHighlight(null);
      }, 3000);
    }

    onJumpHandled?.();
  }, [jumpSourceRef, notes]);

  // Load folders, notes, books, decks & exams from IndexedDB (with immediate # H1 sync + empty Untitled Note deduplication)
  const refreshData = async () => {
    try {
      const [fList, synced, bList, dList, eList] = await Promise.all([
        db.folders.toArray(),
        syncNoteH1TitlesAndDeduplicateEmpty(),
        db.books.toArray(),
        db.decks.toArray(),
        listExams().catch(() => [] as Exam[]),
      ]);
      const nList = synced.notes;

      setFolders(fList);
      setNotes(nList);
      setBooks(bList);
      setDecks(dList);
      setExams(eList);

      if (initialNoteId) {
        const target = nList.find((n) => n.id === initialNoteId);
        if (target) {
          selectNote(target);
          return;
        }
      }

      // Select first note if none selected
      if (!selectedNote && nList.length > 0) {
        selectNote(nList[0]);
      } else if (selectedNote) {
        const refreshed = nList.find((n) => n.id === selectedNote.id);
        if (refreshed) {
          setSelectedNote(refreshed);
          if (isDefaultNoteTitle(noteTitle) && !isDefaultNoteTitle(refreshed.title)) {
            setNoteTitle(refreshed.title);
          }
        } else if (nList.length > 0) {
          selectNote(nList[0]);
        } else {
          setSelectedNote(null);
          setVaultViewMode('browser');
        }
      }
    } catch (err) {
      console.warn('Error fetching file tree:', err);
    }
  };

  useEffect(() => {
    refreshData();
  }, [initialNoteId, attachmentRefreshTick]);

  // Notify App of active notebook ID for workspace recording attachments
  useEffect(() => {
    onActiveNoteChange?.(selectedNote?.id);
  }, [selectedNote?.id, onActiveNoteChange]);

  // Close dropdown menus on outside click
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        notebookMenuRef.current &&
        !notebookMenuRef.current.contains(event.target as Node)
      ) {
        setIsNotebookMenuOpen(false);
      }
      if (
        exportMenuRef.current &&
        !exportMenuRef.current.contains(event.target as Node)
      ) {
        setIsExportMenuOpen(false);
      }
    };
    if (isNotebookMenuOpen || isExportMenuOpen) {
      document.addEventListener('mousedown', handleClickOutside);
    }
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isNotebookMenuOpen, isExportMenuOpen]);

  const selectNote = (note: NoteType) => {
    pendingPersistRef.current?.();
    pendingPersistRef.current = null;
    const isDefault = isDefaultNoteTitle(note.title);
    const derivedOnOpen = isDefault ? extractFirstH1Heading(note.content) : null;
    const effectiveTitle = derivedOnOpen || note.title;
    const resolvedNote: NoteType =
      derivedOnOpen && derivedOnOpen !== note.title
        ? { ...note, title: derivedOnOpen, updatedAt: Date.now() }
        : note;

    setSelectedNote(resolvedNote);
    setVaultViewMode('note');
    setNoteTitle(effectiveTitle);
    isTitleAutoSyncEnabledRef.current = isDefault;
    setNoteContent(note.content);

    if (derivedOnOpen && derivedOnOpen !== note.title) {
      setNotes((prev) =>
        prev.map((n) => (n.id === resolvedNote.id ? resolvedNote : n))
      );
      void db.notes.put(resolvedNote).catch((err) => {
        console.warn('Failed to persist H1 title on note open:', err);
      });
    }
    setPaperType(note.paperType || 'grid');
    setCanvasMode(note.canvasMode || 'infinite');
    setPageCount(Math.max(1, note.pageCount || 1));
    setPageSize(note.pageSize || 'a4');
    setPageBackground(note.pageBackground || 'dark');
    if (
      note.sourceBlobId &&
      (note.sourceFileType === 'pdf' || note.sourceFileType === 'epub')
    ) {
      setEditorMode('annotate');
    } else {
      setEditorMode((prev) => (prev === 'annotate' ? 'split' : prev));
    }
    if (typeof window !== 'undefined' && window.innerWidth < 640) {
      setIsSidebarCollapsed(true);
    }
  };

  // Auto-sync untitled note title from the first `# H1` heading both on initial load and while editing
  useEffect(() => {
    if (!selectedNote) return;
    if (!isTitleAutoSyncEnabledRef.current && !isDefaultNoteTitle(noteTitle)) return;
    const derivedTitle = extractFirstH1Heading(noteContent);
    if (!derivedTitle || derivedTitle === noteTitle) return;
    setNoteTitle(derivedTitle);
    setNotes((prev) =>
      prev.map((n) => (n.id === selectedNote.id ? { ...n, title: derivedTitle } : n))
    );
  }, [noteContent, noteTitle, selectedNote]);

  // Debounced auto-save note (also persists auto-synced titles to IndexedDB for Sidebar & Mind Concept Graph)
  useEffect(() => {
    if (!selectedNote) return;
    if (
      selectedNote.title === noteTitle &&
      selectedNote.content === noteContent &&
      selectedNote.paperType === paperType &&
      (selectedNote.canvasMode || 'infinite') === canvasMode &&
      Math.max(1, selectedNote.pageCount || 1) === pageCount &&
      (selectedNote.pageSize || 'a4') === pageSize &&
      (selectedNote.pageBackground || 'dark') === pageBackground
    ) {
      return;
    }

    let flushed = false;
    const persistNote = async () => {
      if (flushed) return;
      flushed = true;
      pendingPersistRef.current = null;
      try {
        const latest = await db.notes.get(selectedNote.id);
        const updated: NoteType = {
          ...selectedNote,
          ...(latest || {}),
          title: noteTitle,
          content: noteContent,
          paperType,
          canvasMode,
          pageCount,
          pageSize,
          pageBackground,
          updatedAt: Date.now(),
        };
        await db.notes.put(updated);
        setSelectedNote(updated);
        setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
      } catch (err) {
        console.warn('Failed to auto-save note:', err);
      }
    };

    const flushNow = () => {
      clearTimeout(timer);
      void persistNote();
    };
    pendingPersistRef.current = flushNow;

    const timer = setTimeout(() => {
      void persistNote();
    }, 350);

    return () => {
      clearTimeout(timer);
    };
  }, [
    noteTitle,
    noteContent,
    paperType,
    canvasMode,
    pageCount,
    pageSize,
    pageBackground,
    selectedNote,
  ]);

  // Flush any pending auto-save (including auto-synced H1 titles) when leaving the Notes workspace (e.g. to Mind Graph)
  useEffect(() => {
    return () => {
      pendingPersistRef.current?.();
      pendingPersistRef.current = null;
    };
  }, []);

  // Create folder (supports arbitrary nesting via parentId)
  const handleCreateFolder = async (
    nameOverride?: string,
    parentIdOverride?: string | null
  ) => {
    const resolvedName = (nameOverride ?? newFolderName).trim();
    if (!resolvedName) return;
    const parentId =
      parentIdOverride !== undefined ? parentIdOverride : createFolderParentId;
    const newFolder: FolderType = {
      id: `folder-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: resolvedName,
      parentId: parentId ?? null,
      createdAt: Date.now(),
    };
    await db.folders.add(newFolder);
    if (parentId) {
      setExpandedFolders((prev) => ({ ...prev, [parentId]: true }));
    }
    setNewFolderName('');
    setIsCreatingFolder(false);
    setCreateFolderParentId(null);
    await refreshData();
  };

  // Rename folder
  const handleRenameFolder = async (id: string, nameOverride?: string) => {
    const resolvedName = (nameOverride ?? editFolderName).trim();
    if (!resolvedName) return;
    await db.folders.update(id, { name: resolvedName });
    setEditingFolderId(null);
    setEditFolderName('');
    await refreshData();
  };

  // Move any vault item (folder, note, book, deck, exam) to targetFolderId (null = Root)
  const handleMoveVaultItem = async (
    item: VaultDragItem,
    targetFolderId: string | null
  ) => {
    const normalizedTarget = targetFolderId ?? null;
    if (normalizedTarget === item.currentParentId) return;

    if (item.kind === 'folder') {
      if (!canMoveFolder(item.id, normalizedTarget, folders)) {
        showFeyNotice('Cannot move a folder into itself or one of its own subfolders.', 'error');
        return;
      }
      await db.folders.update(item.id, { parentId: normalizedTarget });
    } else if (item.kind === 'note') {
      await db.notes.update(item.id, { folderId: normalizedTarget, updatedAt: Date.now() });
      if (selectedNote?.id === item.id) {
        setSelectedNote((prev) => (prev ? { ...prev, folderId: normalizedTarget } : prev));
      }
    } else if (item.kind === 'book') {
      await db.books.update(item.id, { folderId: normalizedTarget });
    } else if (item.kind === 'deck') {
      await db.decks.update(item.id, { folderId: normalizedTarget });
    } else if (item.kind === 'exam') {
      await updateExamFolder(item.id, normalizedTarget);
    }

    if (normalizedTarget) {
      setExpandedFolders((prev) => ({ ...prev, [normalizedTarget]: true }));
    }
    const targetLabel = normalizedTarget
      ? folders.find((f) => f.id === normalizedTarget)?.name || 'Folder'
      : 'Vault (Root)';
    showFeyNotice(`Moved "${item.title}" to ${targetLabel}.`, 'success');
    await refreshData();
  };

  // Delete folder with either "move-to-parent" or "recursive" strategy
  const handleConfirmDeleteFolder = async (
    folderId: string,
    mode: 'move-to-parent' | 'recursive'
  ) => {
    const folder = folders.find((f) => f.id === folderId);
    if (!folder) {
      setDeleteFolderTarget(null);
      return;
    }

    if (mode === 'move-to-parent') {
      const parentId = folder.parentId ?? null;
      const directChildFolders = folders.filter((f) => (f.parentId ?? null) === folderId);
      const directNotes = notes.filter((n) => (n.folderId ?? null) === folderId);
      const directBooks = books.filter((b) => (b.folderId ?? null) === folderId);
      const directDecks = decks.filter((d) => (d.folderId ?? null) === folderId);
      const directExams = exams.filter((ex) => (ex.folderId ?? null) === folderId);

      await Promise.all([
        ...directChildFolders.map((f) => db.folders.update(f.id, { parentId })),
        ...directNotes.map((n) => db.notes.update(n.id, { folderId: parentId })),
        ...directBooks.map((b) => db.books.update(b.id, { folderId: parentId })),
        ...directDecks.map((d) => db.decks.update(d.id, { folderId: parentId })),
        ...directExams.map((ex) => updateExamFolder(ex.id, parentId)),
      ]);
      await db.folders.delete(folderId);
      if (selectedFolderId === folderId) {
        setSelectedFolderId(parentId);
      }
      showFeyNotice(`Deleted "${folder.name}" and moved its contents to parent.`, 'success');
    } else {
      const descendants = getDescendantFolderIds(folderId, folders);
      const subtreeIds = new Set<string>([folderId, ...descendants]);

      const notesToDelete = notes.filter((n) => n.folderId && subtreeIds.has(n.folderId));
      const booksToDelete = books.filter((b) => b.folderId && subtreeIds.has(b.folderId));
      const decksToDelete = decks.filter((d) => d.folderId && subtreeIds.has(d.folderId));
      const examsToDelete = exams.filter((ex) => ex.folderId && subtreeIds.has(ex.folderId));

      await Promise.all([
        ...notesToDelete.map(async (n) => {
          await db.notes.delete(n.id);
          await db.strokes.where('noteId').equals(n.id).delete();
          await deleteNotePageAnnotations(n.id).catch(() => {});
        }),
        ...booksToDelete.map((b) => db.books.delete(b.id)),
        ...decksToDelete.map(async (d) => {
          await db.decks.delete(d.id);
          await db.cards.where('deckId').equals(d.id).delete();
        }),
        ...examsToDelete.map((ex) => deleteExam(ex.id)),
        ...[...subtreeIds].map((fid) => db.folders.delete(fid)),
      ]);

      if (selectedNote?.folderId && subtreeIds.has(selectedNote.folderId)) {
        setSelectedNote(null);
        setNoteTitle('');
        setNoteContent('');
        setVaultViewMode('browser');
      }
      if (selectedFolderId && subtreeIds.has(selectedFolderId)) {
        setSelectedFolderId(folder.parentId ?? null);
      }
      showFeyNotice(`Deleted "${folder.name}" and all nested contents.`, 'success');
    }

    setDeleteFolderTarget(null);
    await refreshData();
  };

  const handleDeleteBookFromVault = async (bookId: string) => {
    if (!window.confirm('Delete this imported book/PDF from StudyFey?')) return;
    await db.books.delete(bookId);
    await refreshData();
  };

  const handleDeleteDeckFromVault = async (deckId: string) => {
    if (!window.confirm('Delete this flashcard deck and all its cards?')) return;
    await db.decks.delete(deckId);
    await db.cards.where('deckId').equals(deckId).delete();
    await refreshData();
  };

  const handleDeleteExamFromVault = async (examId: string) => {
    if (!window.confirm('Delete this exam and its attempt history?')) return;
    await deleteExam(examId);
    await refreshData();
  };

  const vaultDrag = useVaultDragAndDrop({
    folders,
    onDropItem: (item, targetFolderId) => {
      void handleMoveVaultItem(item, targetFolderId);
    },
  });

  // Open New Note chooser modal (Infinite Canvas vs Normal Paged Notes)
  const openNewNoteModal = (defaultOpenIn: 'stylus' | 'split' = editorMode === 'stylus' ? 'stylus' : 'split') => {
    setNewNoteDefaultOpenIn(defaultOpenIn);
    setIsNewNoteModalOpen(true);
  };

  // Create new note from modal configuration (with optional template structure)
  const handleCreateNoteFromModal = async (config: NewNoteConfig) => {
    if (isCreatingNoteLockRef.current) return;
    isCreatingNoteLockRef.current = true;
    try {
      // Avoid creating duplicate empty "Untitled Note" entries if an untouched empty one already exists here
      if (isDefaultNoteTitle(config.title) && !config.templateId && config.content === undefined) {
        const existingInFolder = (await db.notes.toArray()).filter(
          (n) => (n.folderId ?? null) === (selectedFolderId ?? null)
        );
        for (const candidate of existingInFolder) {
          if (await isEmptyDefaultUntitledNote(candidate)) {
            const updatedReusable: NoteType = {
              ...candidate,
              paperType: config.paperType,
              canvasMode: config.canvasMode,
              pageCount: config.canvasMode === 'paged' ? config.pageCount : 1,
              pageSize: config.pageSize,
              pageBackground: config.pageBackground,
              updatedAt: Date.now(),
            };
            await db.notes.put(updatedReusable);
            await refreshData();
            selectNote(updatedReusable);
            setEditorMode(config.openInMode);
            return;
          }
        }
      }

      const now = Date.now();
      const derivedFromContent =
        config.content !== undefined && isDefaultNoteTitle(config.title)
          ? extractFirstH1Heading(config.content)
          : null;
      const resolvedTitle = derivedFromContent || config.title;
      const newNote: NoteType = {
        id: `note-${now}-${Math.random().toString(36).slice(2, 6)}`,
        folderId: selectedFolderId,
        title: resolvedTitle,
        content:
          config.content !== undefined
            ? config.content
            : `# ${resolvedTitle}\n\nWrite your thoughts, formulas ($E=mc^2$), and summaries here...`,
        paperType: config.paperType,
        canvasMode: config.canvasMode,
        pageCount: config.canvasMode === 'paged' ? config.pageCount : 1,
        pageSize: config.pageSize,
        pageBackground: config.pageBackground,
        templateId: config.templateId,
        tags: config.templateId ? ['Template'] : [],
        createdAt: now,
        updatedAt: now,
      };
      await db.notes.add(newNote);
      await refreshData();
      selectNote(newNote);
      setEditorMode(config.openInMode);
    } finally {
      isCreatingNoteLockRef.current = false;
    }
  };

  // Delete note
  const handleDeleteNote = async (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    if (window.confirm('Delete this note permanently?')) {
      await db.notes.delete(id);
      await db.strokes.where('noteId').equals(id).delete();
      await deleteNotePageAnnotations(id).catch(() => {});
      if (selectedNote?.id === id) {
        setSelectedNote(null);
        setNoteTitle('');
        setNoteContent('');
      }
      refreshData();
    }
  };

  // Inject markdown tags into textarea
  const injectMarkdown = (before: string, after: string = '', placeholder: string = '') => {
    const textarea = textareaRef.current;
    if (!textarea) return;

    const start = textarea.selectionStart;
    const end = textarea.selectionEnd;
    const text = textarea.value;
    const selected = text.slice(start, end) || placeholder;

    const replacement = `${before}${selected}${after}`;
    const newText = text.slice(0, start) + replacement + text.slice(end);

    setNoteContent(newText);

    setTimeout(() => {
      textarea.focus();
      textarea.setSelectionRange(start + before.length, start + before.length + selected.length);
    }, 50);
  };

  const insertTokenAtCaret = (token: string) => {
    const textarea = textareaRef.current;
    if (textarea) {
      const start = textarea.selectionStart ?? noteContent.length;
      const end = textarea.selectionEnd ?? start;
      const needsLeadingNewline = start > 0 && noteContent[start - 1] !== '\n';
      const snippet = `${needsLeadingNewline ? '\n' : ''}${token}\n`;
      const next = noteContent.slice(0, start) + snippet + noteContent.slice(end);
      setNoteContent(next);
      const nextPos = start + snippet.length;
      window.setTimeout(() => {
        textarea.focus({ preventScroll: true });
        textarea.setSelectionRange(nextPos, nextPos);
      }, 20);
    } else {
      setNoteContent((prev) => `${prev}${prev.endsWith('\n') || !prev ? '' : '\n'}${token}\n`);
    }
  };

  const saveAndInsertNoteImageFile = async (file: File) => {
    try {
      const saved = await saveMediaBlob(file, {
        kind: 'image',
        name: file.name || 'image.png',
        mimeType: file.type || undefined,
      });
      const caption = (file.name || 'image').replace(/\.[^.]+$/, '').replace(/[\[\]]/g, '') || 'image';
      insertTokenAtCaret(`![${caption}](media://${saved.id})`);
      showFeyNotice(`Inserted image "${caption}" offline.`, 'success');
    } catch (err) {
      showFeyNotice(`Could not insert image: ${(err as Error)?.message || 'error'}`, 'error');
    }
  };

  const triggerInsertNoteImage = async () => {
    if (editorMode === 'preview' || editorMode === 'stylus') {
      setEditorMode('split');
    }
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker('image/*,.png,.jpg,.jpeg,.webp,.gif');
        if (picked) {
          await saveAndInsertNoteImageFile(picked);
        }
        return;
      } catch {
        // fallback to standard file input
      }
    }
    noteImageInputRef.current?.click();
  };

  const handleNoteTextareaPaste = (e: React.ClipboardEvent<HTMLTextAreaElement>) => {
    const items = e.clipboardData?.items;
    if (!items) return;
    for (let i = 0; i < items.length; i++) {
      const item = items[i];
      if (item.type && item.type.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          void saveAndInsertNoteImageFile(file);
          return;
        }
      }
    }
  };

  const buildCurrentNoteSnapshot = (): NoteType | null => {
    if (!selectedNote) return null;
    return {
      ...selectedNote,
      title: noteTitle,
      content: noteContent,
      paperType,
      canvasMode,
      pageCount,
      pageSize,
      pageBackground,
    };
  };

  // Export note in multiple formats (.pdf, .epub, .md, .txt, .html, .png, or all notes .zip)
  const handleExportFormat = async (
    format: 'pdf' | 'epub' | 'md' | 'txt' | 'html' | 'png' | 'all-zip'
  ) => {
    setIsExportMenuOpen(false);
    setIsNotebookMenuOpen(false);
    try {
      if (format === 'all-zip') {
        const res = await exportAllNotesAsZip();
        if (!res.cancelled) {
          showFeyNotice(`Exported all ${res.count} typed & written notes (.zip).`, 'success');
        }
        return;
      }
      const snapshot = buildCurrentNoteSnapshot();
      if (!snapshot) return;
      let res: { saved: boolean; cancelled?: boolean } = { saved: true };
      if (format === 'md') {
        res = await exportNoteAsMarkdown(snapshot);
      } else if (format === 'txt') {
        res = await exportNoteAsText(snapshot);
      } else if (format === 'html') {
        res = await exportNoteAsHtml(snapshot);
      } else if (format === 'pdf') {
        res = await exportNoteAsPdf(snapshot);
      } else if (format === 'epub') {
        res = await exportNoteAsEpub(snapshot);
      } else if (format === 'png') {
        res = await exportNoteCanvasAsPng(snapshot);
      }
      if (!res.cancelled) {
        showFeyNotice(`Exported "${snapshot.title || 'note'}.${format}" successfully.`, 'success');
      }
    } catch (err) {
      showFeyNotice(`Export failed: ${(err as Error).message}`, 'error');
    }
  };

  const showFeyNotice = (text: string, type: 'success' | 'error') => {
    setFeyNotice({ text, type });
    setTimeout(() => setFeyNotice(null), 4000);
  };

  const handleDeleteAttachment = async (attachmentId: string) => {
    if (!selectedNote) return;
    const latest = await db.notes.get(selectedNote.id);
    const current = latest || selectedNote;
    const nextAttachments = (current.attachments || []).filter((a) => a.id !== attachmentId);
    const updated: NoteType = {
      ...current,
      attachments: nextAttachments,
      updatedAt: Date.now(),
    };
    await db.notes.put(updated);
    setSelectedNote(updated);
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
  };

  const handleDownloadAttachment = async (att: NoteAttachment) => {
    try {
      await saveDataUrlToDevice(att.dataUrl, att.name);
    } catch (err) {
      showFeyNotice(`Download failed: ${(err as Error).message}`, 'error');
    }
  };

  // Export complete notebook state into downloadable .fey JSON file
  const handleExportFeyBackup = async () => {
    if (!selectedNote) return;
    setIsNotebookMenuOpen(false);
    setIsExportMenuOpen(false);
    try {
      const bundle = await serializeNotebookToFey(selectedNote.id);
      const safeName = (noteTitle || selectedNote.title || 'notebook')
        .replace(/[^a-z0-9_-]/gi, '_')
        .toLowerCase();
      const res = await downloadFeyFile(bundle, `${safeName}.fey`);
      if (!res.cancelled) {
        showFeyNotice(`Exported "${noteTitle || selectedNote.title}.fey" backup.`, 'success');
      }
    } catch (err) {
      showFeyNotice('Export failed: ' + (err as Error).message, 'error');
    }
  };

  // Strict Multi-Format File Import (.pdf, .epub, .txt, .md, .json, .csv) routed through Destination Chooser
  const processImportedFile = async (file: File) => {
    const check = validateImportFile(file, { allowBackup: true });
    if (!check.valid) {
      showFeyNotice(
        check.error || 'Unsupported file type. Only PDF, EPUB, TXT, MD, JSON, and CSV files are supported.',
        'error'
      );
      return;
    }

    if (onRequestImportFile) {
      onRequestImportFile(file, {
        folderId: selectedFolderId,
        defaultDestination: 'notes',
      });
      return;
    }

    try {
      const result = await importExternalStudyFile(file, {
        folderId: selectedFolderId,
      });
      const [fList, nList] = await Promise.all([
        db.folders.toArray(),
        db.notes.toArray(),
      ]);
      setFolders(fList);
      setNotes(nList);
      if (result.note) {
        selectNote(result.note);
      }
      showFeyNotice(result.message, 'success');
    } catch (err) {
      showFeyNotice('Import failed: ' + (err as Error).message, 'error');
    }
  };

  const handleImportExternalFile = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    setIsNotebookMenuOpen(false);
    await processImportedFile(file);
  };

  const triggerStudioImport = async () => {
    setIsNotebookMenuOpen(false);
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker(IMPORT_FILE_ACCEPT);
        if (picked) {
          await processImportedFile(picked);
        }
      } catch (err) {
        showFeyNotice('Import failed: ' + (err as Error).message, 'error');
      }
      return;
    }
    feyImportInputRef.current?.click();
  };

  // Live cross-note update (used by Inline Edit inside transclusions & ^block-id auto-generation)
  const handleUpdateOtherNote = async (targetNoteId: string, updatedContent: string) => {
    const now = Date.now();
    await db.notes.update(targetNoteId, { content: updatedContent, updatedAt: now });
    setNotes((prev) =>
      prev.map((n) =>
        n.id === targetNoteId ? { ...n, content: updatedContent, updatedAt: now } : n
      )
    );
    if (selectedNote?.id === targetNoteId) {
      setNoteContent(updatedContent);
      setSelectedNote((prev) =>
        prev ? { ...prev, content: updatedContent, updatedAt: now } : prev
      );
    }
  };

  // Jump to linked/transcluded note (and optional #Heading)
  const handleJumpToLinkedNote = (targetNoteId: string, heading?: string) => {
    const target = notes.find((n) => n.id === targetNoteId);
    if (!target) return;
    if (selectedNote?.id !== target.id) {
      selectNote(target);
    }
    if (editorMode === 'stylus' || editorMode === 'annotate' || editorMode === 'edit') {
      setEditorMode('split');
    }
    if (heading) {
      const slug = slugifyHeading(heading);
      window.setTimeout(() => {
        const el = document.getElementById(`heading-${target.id}-${slug}`);
        el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
      }, 120);
    }
  };

  // Unified Slash Commands (/), WikiLink/Transclusion autocomplete ([[ / ![[), Markdown auto-shortcuts, & Ctrl+P actions
  const noteCommands = useNoteCommands({
    textareaRef,
    selectedNote,
    noteTitle,
    noteContent,
    notes,
    setNoteContent,
    onUpdateOtherNote: handleUpdateOtherNote,
    onCreateFlashcard,
    onOpenCommandGuide,
    onPaletteModeChange: (mode) => setEditorMode(mode),
    onPaletteNewNote: () => openNewNoteModal('split'),
    onPaletteToggleSidebar: () => setIsSidebarCollapsed((prev) => !prev),
    onPaletteExport: (fmt) => void handleExportFormat(fmt),
    onPaletteInsertImage: () => void triggerInsertNoteImage(),
    onPaletteRecordAudio: () => {
      if (editorMode === 'preview' || editorMode === 'stylus') {
        setEditorMode('split');
      }
      setIsNoteAudioPopoverOpen(true);
    },
  });

  // Guided Tour mode switcher: lets walkthrough auto-switch between Stylus Canvas and Split mode
  useEffect(() => {
    const handleTourSetMode = (ev: Event) => {
      const detail = (ev as CustomEvent<{ mode?: EditorMode }>).detail;
      if (!detail?.mode) return;
      if (!selectedNote && notes.length > 0) {
        selectNote(notes[0]);
      }
      setEditorMode(detail.mode);
      if (typeof window !== 'undefined' && window.innerWidth < 640) {
        setIsSidebarCollapsed(true);
      }
    };
    window.addEventListener('studyfey:tour-set-mode', handleTourSetMode);
    return () => window.removeEventListener('studyfey:tour-set-mode', handleTourSetMode);
  }, [selectedNote, notes, setIsSidebarCollapsed]);

  const normalizedPaper = normalizePaperTheme(pageBackground);
  const activePaperSpec = PAPER_THEMES[normalizedPaper];
  const isLightNotePaper = normalizedPaper === 'light' || normalizedPaper === 'sepia';
  const isSepiaNotePaper = normalizedPaper === 'sepia';
  const currentFolderName = selectedNote?.folderId
    ? folders.find((f) => f.id === selectedNote.folderId)?.name
    : undefined;

  const activeNoteAncestors = getFolderAncestors(selectedNote?.folderId ?? null, folders);

  // Filter notes in sidebar by search query & selected folder
  const filteredNotes = notes.filter((n) => {
    const matchesSearch =
      n.title.toLowerCase().includes(searchQuery.toLowerCase()) ||
      n.content.toLowerCase().includes(searchQuery.toLowerCase());
    if (selectedFolderId) {
      return matchesSearch && (n.folderId ?? null) === selectedFolderId;
    }
    return matchesSearch;
  });

  return (
    <div className="flex h-full w-full min-w-0 bg-oled-bg text-oled-text overflow-hidden relative">
      {/* Floating Import/Export Feedback Toast (always visible even when no note is selected) */}
      {feyNotice && (
        <div
          className={`absolute top-3 left-1/2 -translate-x-1/2 z-50 px-4 py-2 rounded-xl text-xs font-medium flex items-center gap-3 border shadow-sm max-w-[90vw] ${
            feyNotice.type === 'success'
              ? 'bg-emerald-950/95 border-emerald-500/40 text-emerald-200'
              : 'bg-red-950/95 border-red-500/40 text-red-200'
          }`}
        >
          <span className="truncate">{feyNotice.text}</span>
          <button
            type="button"
            onClick={() => setFeyNotice(null)}
            className="p-0.5 hover:opacity-75 flex-shrink-0"
            aria-label="Dismiss message"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Hidden multi-format file import input */}
      <input
        ref={feyImportInputRef}
        type="file"
        accept={IMPORT_FILE_ACCEPT}
        onChange={handleImportExternalFile}
        className="sr-only"
      />

      {/* Collapsible File Vault Left Sidebar (slide-over drawer on phones < 640px, docked pane on sm:+) */}
      {!isSidebarCollapsed && (
      <>
      <div
        className="fixed inset-0 bg-black/60 backdrop-blur-[1px] z-30 sm:hidden"
        onClick={() => setIsSidebarCollapsed(true)}
        aria-hidden="true"
      />
      <aside className="fixed inset-y-0 left-0 z-40 sm:static sm:z-auto w-[82vw] max-w-[300px] sm:w-64 md:w-72 bg-oled-panel border-r border-oled-border flex flex-col h-full shrink-0 select-none shadow-2xl sm:shadow-none">
        {/* Search & Actions Header */}
        <div className="p-3 border-b border-oled-border space-y-2">
          <div className="relative">
            <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-oled-muted" />
            <input
              type="text"
              placeholder="Search vault notes..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full bg-oled-card border border-oled-border rounded-xl pl-8 pr-3 py-1.5 text-xs text-white placeholder-oled-muted focus:outline-none focus:border-brand-500 transition"
            />
          </div>

          <div className="flex items-center justify-between pt-1">
            <button
              type="button"
              onClick={() => setVaultViewMode('browser')}
              className={`flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider transition ${
                vaultViewMode === 'browser'
                  ? 'text-brand-300'
                  : 'text-oled-muted hover:text-white'
              }`}
              title="Open Full Folder Browser View"
            >
              <FolderOpen className="w-3.5 h-3.5 text-brand-400" />
              <span>File Vault</span>
            </button>
            <div className="flex items-center gap-1">
              <button
                type="button"
                onClick={() => void triggerStudioImport()}
                className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
                title="Import PDF, EPUB, TXT, or MD file"
              >
                <Upload className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreateFolderParentId(selectedFolderId);
                  setIsCreatingFolder(true);
                }}
                className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
                title={selectedFolderId ? 'New Subfolder' : 'New Folder'}
              >
                <FolderPlus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => openNewNoteModal()}
                className="p-1 rounded-lg bg-brand-500/20 text-brand-300 hover:bg-brand-500/30 transition"
                title="New Note (Choose Paged or Infinite Canvas)"
              >
                <FilePlus className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={() => setIsSidebarCollapsed(true)}
                className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
                title="Collapse File Vault Sidebar"
                aria-label="Collapse File Vault Sidebar"
              >
                <PanelLeftClose className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>

        {/* Inline Folder / Subfolder Creation */}
        {isCreatingFolder && (
          <div className="p-2 border-b border-oled-border bg-oled-card/50 space-y-1">
            <div className="text-[10px] text-oled-muted px-1 truncate">
              Inside:{' '}
              <span className="text-brand-300 font-semibold">
                {createFolderParentId
                  ? folders.find((f) => f.id === createFolderParentId)?.name || 'Folder'
                  : 'Vault (Root)'}
              </span>
            </div>
            <div className="flex items-center gap-1">
              <input
                type="text"
                placeholder="Subfolder name..."
                value={newFolderName}
                onChange={(e) => setNewFolderName(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') void handleCreateFolder();
                  if (e.key === 'Escape') setIsCreatingFolder(false);
                }}
                autoFocus
                className="flex-1 bg-oled-bg border border-oled-border rounded-lg px-2 py-1 text-xs text-white focus:outline-none focus:border-brand-500"
              />
              <button
                type="button"
                onClick={() => void handleCreateFolder()}
                className="p-1 rounded text-emerald-400 hover:bg-emerald-500/20"
                aria-label="Create folder"
              >
                <Check className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={() => setIsCreatingFolder(false)}
                className="p-1 rounded text-oled-muted hover:bg-oled-hover"
                aria-label="Cancel folder creation"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>
        )}

        {/* Collapsible Nested Folder Tree + Notes List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          <VaultFolderSidebarTree
            folders={folders}
            notes={notes}
            books={books}
            decks={decks}
            exams={exams}
            selectedFolderId={selectedFolderId}
            expandedFolders={expandedFolders}
            onToggleExpand={(fid) =>
              setExpandedFolders((prev) => ({ ...prev, [fid]: !(prev[fid] ?? false) }))
            }
            onSelectFolder={(fid) => {
              setSelectedFolderId(fid);
              setVaultViewMode('browser');
              if (typeof window !== 'undefined' && window.innerWidth < 640) {
                setIsSidebarCollapsed(true);
              }
            }}
            onStartCreateSubfolder={(parentId) => {
              setCreateFolderParentId(parentId);
              setNewFolderName('');
              setIsCreatingFolder(true);
              if (parentId) {
                setExpandedFolders((prev) => ({ ...prev, [parentId]: true }));
              }
            }}
            editingFolderId={editingFolderId}
            editFolderName={editFolderName}
            onEditFolderNameChange={setEditFolderName}
            onStartRenameFolder={(folder) => {
              setEditingFolderId(folder.id);
              setEditFolderName(folder.name);
            }}
            onCommitRenameFolder={(fid) => void handleRenameFolder(fid)}
            onCancelRenameFolder={() => {
              setEditingFolderId(null);
              setEditFolderName('');
            }}
            onRequestMoveFolder={(folder) =>
              setMoveModalItem({
                kind: 'folder',
                id: folder.id,
                title: folder.name,
                currentParentId: folder.parentId ?? null,
              })
            }
            onRequestDeleteFolder={(folder) => setDeleteFolderTarget(folder)}
            drag={vaultDrag}
          />

          <div className="pt-2.5 pb-1 px-2 flex items-center justify-between text-[10px] uppercase font-bold tracking-wider text-zinc-500">
            <span>Notes ({filteredNotes.length})</span>
            <button
              type="button"
              onClick={() => setVaultViewMode('browser')}
              className="text-[10px] font-semibold text-brand-400 hover:text-brand-300 normal-case"
            >
              Browse All
            </button>
          </div>

          {/* Notes list under current selection (draggable onto any folder in tree!) */}
          {filteredNotes.map((note) => {
            const isSelected = selectedNote?.id === note.id && vaultViewMode === 'note';
            const displayTitle =
              selectedNote?.id === note.id
                ? noteTitle || 'Untitled Note'
                : note.title || 'Untitled Note';
            const dragItem: VaultDragItem = {
              kind: 'note',
              id: note.id,
              title: displayTitle,
              currentParentId: note.folderId ?? null,
            };
            const isDraggingThis =
              vaultDrag.draggingItem?.kind === 'note' && vaultDrag.draggingItem.id === note.id;

            return (
              <div
                key={note.id}
                onPointerDown={(e) => vaultDrag.startHoldDrag(dragItem, e)}
                onClick={() => {
                  if (vaultDrag.wasRecentDrag()) return;
                  selectNote(note);
                }}
                style={{ touchAction: 'pan-y' }}
                className={`group flex items-center justify-between px-1.5 py-1.5 rounded-xl text-xs cursor-pointer transition ${
                  isSelected
                    ? 'bg-zinc-800 text-white font-medium border border-oled-border shadow-sm'
                    : 'text-zinc-400 hover:text-zinc-200 hover:bg-oled-hover'
                } ${isDraggingThis ? 'opacity-40' : ''}`}
              >
                <div className="flex items-center gap-1.5 truncate min-w-0">
                  <span
                    data-vault-drag-handle="true"
                    onPointerDown={(e) => vaultDrag.startImmediateDrag(dragItem, e)}
                    style={{ touchAction: 'none' }}
                    className="p-0.5 text-zinc-600 hover:text-zinc-300 cursor-grab active:cursor-grabbing flex-shrink-0"
                    title="Drag note to move into a folder"
                  >
                    <GripVertical className="w-3 h-3" />
                  </span>
                  {note.canvasMode === 'paged' ? (
                    <FileText className={`w-3.5 h-3.5 flex-shrink-0 ${isSelected ? 'text-brand-400' : 'text-zinc-500'}`} />
                  ) : (
                    <InfinityIcon className={`w-3.5 h-3.5 flex-shrink-0 ${isSelected ? 'text-accent-400' : 'text-zinc-500'}`} />
                  )}
                  <span className="truncate">{displayTitle}</span>
                </div>

                <div className="flex items-center gap-0.5 flex-shrink-0">
                  {note.canvasMode === 'paged' && (
                    <span className="text-[9px] px-1 py-0.5 rounded bg-brand-500/15 text-brand-300 font-mono">
                      {note.pageCount || 1}p
                    </span>
                  )}
                  <button
                    type="button"
                    data-vault-no-hold-drag="true"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMoveModalItem(dragItem);
                    }}
                    className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-brand-300 transition"
                    title="Move Note to Folder"
                  >
                    <FolderInput className="w-3 h-3" />
                  </button>
                  <button
                    type="button"
                    data-vault-no-hold-drag="true"
                    onClick={(e) => handleDeleteNote(note.id, e)}
                    className="opacity-0 group-hover:opacity-100 p-1 text-zinc-500 hover:text-red-400 transition"
                    title="Delete Note"
                  >
                    <Trash2 className="w-3 h-3" />
                  </button>
                </div>
              </div>
            );
          })}

          {filteredNotes.length === 0 && (
            <div className="p-4 text-center text-xs text-oled-muted">
              No notes here. Click <span className="text-brand-400 font-semibold">+</span> to create one or open the Folder Browser.
            </div>
          )}
        </div>

        {/* Quick Tour Sidebar Footer Button */}
        {onOpenQuickTour && (
          <div className="p-2.5 border-t border-oled-border">
            <button
              type="button"
              onClick={onOpenQuickTour}
              className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl bg-brand-500/10 hover:bg-brand-500/20 border border-brand-500/30 text-brand-400 text-xs font-semibold transition"
              title="Open the 60-Second Visual Quick Tour Guide"
            >
              <Compass className="w-3.5 h-3.5" />
              <span>Quick Tour (60s Guide)</span>
            </button>
          </div>
        )}
      </aside>
      </>
      )}

      {/* Main Studio Area vs Nested Folder Browser */}
      {vaultViewMode === 'note' && selectedNote ? (
        <main className="flex-1 min-w-0 flex flex-col h-full overflow-hidden bg-oled-bg">
          {/* Compact Breadcrumb Bar (always clickable back to folder browser & drop-enabled) */}
          <div className="px-4 py-1.5 bg-oled-bg border-b border-oled-border/80 flex items-center justify-between gap-2 text-[11px] flex-shrink-0">
            <nav
              aria-label="Note folder breadcrumbs"
              className="flex items-center flex-wrap gap-1 min-w-0"
            >
              <button
                type="button"
                data-vault-drop-folder={VAULT_DROP_ROOT_TOKEN}
                data-vault-drop-label="Vault (Root)"
                onClick={() => {
                  setSelectedFolderId(null);
                  setVaultViewMode('browser');
                }}
                className={`flex items-center gap-1 px-1.5 py-0.5 rounded-md transition ${
                  vaultDrag.draggingItem !== null && vaultDrag.hoveredTargetId === null
                    ? 'bg-brand-500/25 text-white ring-1 ring-brand-400'
                    : 'text-oled-muted hover:text-white hover:bg-oled-hover'
                }`}
              >
                <Home className="w-3 h-3 text-brand-400" />
                <span>Vault</span>
              </button>
              {activeNoteAncestors.map((crumb) => (
                <React.Fragment key={crumb.id}>
                  <ChevronRight className="w-3 h-3 text-zinc-600 flex-shrink-0" />
                  <button
                    type="button"
                    data-vault-drop-folder={crumb.id}
                    data-vault-drop-label={crumb.name}
                    onClick={() => {
                      setSelectedFolderId(crumb.id);
                      setVaultViewMode('browser');
                    }}
                    className={`px-1.5 py-0.5 rounded-md max-w-[140px] truncate transition ${
                      vaultDrag.draggingItem !== null && vaultDrag.hoveredTargetId === crumb.id
                        ? 'bg-brand-500/25 text-white ring-1 ring-brand-400'
                        : 'text-oled-muted hover:text-white hover:bg-oled-hover'
                    }`}
                  >
                    {crumb.name}
                  </button>
                </React.Fragment>
              ))}
              <ChevronRight className="w-3 h-3 text-zinc-600 flex-shrink-0" />
              <span className="text-zinc-300 font-medium truncate max-w-[160px]">
                {noteTitle || selectedNote.title || 'Untitled Note'}
              </span>
            </nav>

            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={() =>
                  setMoveModalItem({
                    kind: 'note',
                    id: selectedNote.id,
                    title: noteTitle || selectedNote.title || 'Untitled Note',
                    currentParentId: selectedNote.folderId ?? null,
                  })
                }
                className="flex items-center gap-1 px-2 py-0.5 rounded-md text-oled-muted hover:text-brand-300 hover:bg-brand-500/10 transition"
                title="Move this note to another folder"
              >
                <FolderInput className="w-3 h-3" />
                <span className="hidden sm:inline">Move</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setSelectedFolderId(selectedNote.folderId ?? null);
                  setVaultViewMode('browser');
                }}
                className="flex items-center gap-1 px-2 py-0.5 rounded-md bg-brand-500/10 border border-brand-500/25 text-brand-300 hover:bg-brand-500/20 font-medium transition"
                title="Open Folder Browser"
              >
                <FolderOpen className="w-3 h-3" />
                <span>Folders</span>
              </button>
            </div>
          </div>

          {/* Top Note Studio Header */}
          <header className="flex flex-wrap items-center justify-between gap-3 px-4 py-2.5 bg-oled-panel border-b border-oled-border">
            {/* Sidebar Collapse / Expand Toggle + Note Title Input */}
            <div className="flex items-center gap-2 flex-1 min-w-[170px]">
              <button
                type="button"
                onClick={() => setIsSidebarCollapsed((prev) => !prev)}
                className={`p-1.5 rounded-lg border transition flex-shrink-0 ${
                  isSidebarCollapsed
                    ? 'bg-brand-500/15 border-brand-500/30 text-brand-300 hover:bg-brand-500/25'
                    : 'border-transparent text-oled-muted hover:text-white hover:bg-oled-hover'
                }`}
                title={isSidebarCollapsed ? 'Show File Vault Sidebar' : 'Hide File Vault Sidebar for Wider Workspace'}
                aria-label={isSidebarCollapsed ? 'Show File Vault Sidebar' : 'Hide File Vault Sidebar'}
              >
                {isSidebarCollapsed ? (
                  <PanelLeftOpen className="w-4 h-4" />
                ) : (
                  <PanelLeftClose className="w-4 h-4" />
                )}
              </button>
              <input
                type="text"
                dir="auto"
                value={noteTitle}
                onChange={(e) => {
                  isTitleAutoSyncEnabledRef.current = false;
                  setNoteTitle(e.target.value);
                }}
                placeholder="Note Title..."
                className="bg-transparent text-base sm:text-lg font-bold text-white focus:outline-none focus:ring-1 focus:ring-brand-500 rounded px-1.5 py-0.5 flex-1 min-w-[120px]"
              />
            </div>

            {/* View Mode Switcher */}
            <div
              data-tour="mode-split"
              className="flex items-center gap-1 bg-oled-bg p-1 rounded-xl border border-oled-border"
            >
              {selectedNote.sourceBlobId &&
                (selectedNote.sourceFileType === 'pdf' ||
                  selectedNote.sourceFileType === 'epub') && (
                  <button
                    type="button"
                    onClick={() => setEditorMode('annotate')}
                    className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-semibold transition ${
                      editorMode === 'annotate'
                        ? 'bg-emerald-600 text-white shadow-sm'
                        : 'text-emerald-300 hover:text-white hover:bg-emerald-500/15'
                    }`}
                    title={`Annotate ${selectedNote.sourceFileType.toUpperCase()} pages with stylus & typed notes`}
                  >
                    <BookOpen className="w-3.5 h-3.5" />
                    <span className="hidden sm:inline">
                      Annotate {selectedNote.sourceFileType.toUpperCase()}
                    </span>
                  </button>
                )}
              <button
                onClick={() => setEditorMode('split')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                  editorMode === 'split' ? 'bg-brand-500 text-white shadow-sm' : 'text-oled-muted hover:text-white'
                }`}
                title="Split Markdown & Math Preview"
              >
                <Columns className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Split</span>
              </button>
              <button
                onClick={() => setEditorMode('stylus')}
                className={`flex items-center gap-1.5 px-2.5 py-1 rounded-lg text-xs font-medium transition ${
                  editorMode === 'stylus' ? 'bg-accent-500 text-white shadow-sm' : 'text-oled-muted hover:text-white'
                }`}
                title="Stylus Drawing Canvas"
              >
                <PenTool className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Stylus</span>
              </button>
              <button
                onClick={() => setEditorMode('edit')}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium transition ${
                  editorMode === 'edit' ? 'bg-zinc-700 text-white' : 'text-oled-muted hover:text-white'
                }`}
                title="Markdown Editor Only"
              >
                <Edit3 className="w-3.5 h-3.5" />
              </button>
              <button
                onClick={() => setEditorMode('preview')}
                className={`flex items-center gap-1.5 px-2 py-1 rounded-lg text-xs font-medium transition ${
                  editorMode === 'preview' ? 'bg-zinc-700 text-white' : 'text-oled-muted hover:text-white'
                }`}
                title="Live KaTeX Math Reading Mode"
              >
                <Eye className="w-3.5 h-3.5" />
              </button>
            </div>

            {/* Quick Actions */}
            <div className="flex items-center gap-1.5 sm:gap-2">
              <OrientationToggleButton />
              {selectedNote.linkedBookId && onNavigateToBook && (
                <button
                  type="button"
                  onClick={() => onNavigateToBook(selectedNote.linkedBookId!)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-emerald-500/15 border border-emerald-500/30 text-emerald-300 hover:bg-emerald-500/25 text-xs font-medium transition"
                  title="Open linked PDF / EPUB in Digital Reader Hub"
                >
                  <BookOpen className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Open Document</span>
                </button>
              )}

              {onShareNotePack && (
                <button
                  type="button"
                  onClick={() => onShareNotePack(selectedNote.id)}
                  className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg bg-brand-500/15 border border-brand-500/30 text-brand-300 hover:bg-brand-500/25 text-xs font-semibold transition"
                  title="Bundle this note + an optional flashcard deck into a shareable /s/:slug Study Pack link"
                >
                  <Share2 className="w-3.5 h-3.5" />
                  <span className="hidden xl:inline">Share Pack</span>
                </button>
              )}

              {/* Multi-Format Export Dropdown (.pdf, .epub, .md, .txt, .html, .fey) */}
              <div className="relative" ref={exportMenuRef}>
                <button
                  type="button"
                  onClick={() => setIsExportMenuOpen((prev) => !prev)}
                  className={`flex items-center gap-1 px-2 py-1.5 rounded-lg border text-xs font-medium transition ${
                    isExportMenuOpen
                      ? 'bg-brand-500/20 border-brand-500 text-brand-300'
                      : 'border-transparent text-oled-muted hover:text-white hover:bg-oled-hover'
                  }`}
                  title="Export as PDF, EPUB, Markdown, TXT, HTML, or .fey"
                >
                  <Download className="w-4 h-4" />
                  <span className="hidden xl:inline">Export</span>
                </button>

                {isExportMenuOpen && (
                  <div className="absolute right-0 top-10 w-56 bg-oled-panel border border-oled-border rounded-xl shadow-2xl p-1.5 z-50 text-xs animate-in fade-in zoom-in-95">
                    <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-oled-muted border-b border-oled-border mb-1">
                      Export Current Note
                    </div>
                    <button
                      type="button"
                      onClick={() => handleExportFormat('pdf')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <span className="flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-rose-400" />
                        <span>PDF (Note + Stylus)</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.pdf</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportFormat('epub')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <span className="flex items-center gap-2">
                        <BookOpen className="w-3.5 h-3.5 text-emerald-400" />
                        <span>EPUB E-Book</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.epub</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportFormat('md')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <span className="flex items-center gap-2">
                        <FileCode2 className="w-3.5 h-3.5 text-brand-400" />
                        <span>Markdown</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.md</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportFormat('txt')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <span className="flex items-center gap-2">
                        <FileText className="w-3.5 h-3.5 text-zinc-400" />
                        <span>Plain Text</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.txt</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportFormat('html')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <span className="flex items-center gap-2">
                        <FileCode2 className="w-3.5 h-3.5 text-amber-400" />
                        <span>Web Page</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.html</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportFormat('png')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <span className="flex items-center gap-2">
                        <PenTool className="w-3.5 h-3.5 text-accent-400" />
                        <span>Written Canvas</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.png</span>
                    </button>
                    <div className="my-1 border-t border-oled-border" />
                    <button
                      type="button"
                      onClick={handleExportFeyBackup}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-brand-300 hover:text-white hover:bg-oled-hover transition text-left font-medium"
                    >
                      <span className="flex items-center gap-2">
                        <Archive className="w-3.5 h-3.5 text-brand-400" />
                        <span>StudyFey Bundle</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.fey</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => handleExportFormat('all-zip')}
                      className="w-full flex items-center justify-between px-2.5 py-2 rounded-lg text-emerald-300 hover:text-white hover:bg-oled-hover transition text-left font-medium"
                    >
                      <span className="flex items-center gap-2">
                        <Archive className="w-3.5 h-3.5 text-emerald-400" />
                        <span>All Notes (Typed + Ink)</span>
                      </span>
                      <span className="text-[10px] font-mono text-oled-muted">.zip</span>
                    </button>
                  </div>
                )}
              </div>

              {onNavigateToFeynman && (
                <button
                  onClick={() => onNavigateToFeynman(selectedNote.id)}
                  className="flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-accent-500/15 border border-accent-500/25 text-accent-300 hover:bg-accent-500/25 text-xs font-medium transition"
                  title="Teach & review in Feynman Studio"
                >
                  <Sparkles className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Feynman</span>
                </button>
              )}

              {/* Compact Attachments Badge (only visible when notebook has saved recordings/attachments) */}
              {selectedNote.attachments && selectedNote.attachments.length > 0 && (
                <button
                  type="button"
                  onClick={() => setIsAttachmentsOpen((prev) => !prev)}
                  className={`flex items-center gap-1 px-2 py-1 rounded-lg border text-xs font-medium transition ${
                    isAttachmentsOpen
                      ? 'bg-rose-500/20 border-rose-500/40 text-rose-200'
                      : 'bg-oled-card border-oled-border text-zinc-300 hover:text-white'
                  }`}
                  title="View notebook recording attachments"
                >
                  <Paperclip className="w-3.5 h-3.5 text-rose-400" />
                  <span>{selectedNote.attachments.length}</span>
                </button>
              )}

              {/* Notebook Menu (.fey Backup & Multi-Format Import/Export) */}
              <div className="relative" ref={notebookMenuRef}>
                <button
                  onClick={() => setIsNotebookMenuOpen((prev) => !prev)}
                  className={`p-1.5 rounded-lg border transition ${
                    isNotebookMenuOpen
                      ? 'bg-zinc-800 border-brand-500 text-white'
                      : 'border-transparent text-oled-muted hover:text-white hover:bg-oled-hover'
                  }`}
                  title="Notebook Menu"
                  aria-label="Notebook Menu"
                >
                  <MoreVertical className="w-4 h-4" />
                </button>

                {isNotebookMenuOpen && (
                  <div className="absolute right-0 top-10 w-60 bg-oled-panel border border-oled-border rounded-xl shadow-2xl p-1.5 z-50 text-xs animate-in fade-in zoom-in-95">
                    <div className="px-2.5 py-1.5 text-[10px] font-bold uppercase tracking-wider text-oled-muted border-b border-oled-border mb-1 flex items-center gap-1.5">
                      <Archive className="w-3 h-3 text-brand-400" />
                      <span>Notebook Backup &amp; Files</span>
                    </div>

                    <button
                      onClick={handleExportFeyBackup}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <Download className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
                      <span>Export .fey Backup</span>
                    </button>

                    <button
                      onClick={() => handleExportFormat('pdf')}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <FileText className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
                      <span>Export as PDF (.pdf)</span>
                    </button>

                    <button
                      onClick={() => handleExportFormat('epub')}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-emerald-400 flex-shrink-0" />
                      <span>Export as EPUB (.epub)</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => {
                        setIsNotebookMenuOpen(false);
                        setIsSaveTemplateOpen(true);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-accent-300 hover:text-white hover:bg-oled-hover transition text-left font-medium"
                    >
                      <LayoutTemplate className="w-3.5 h-3.5 text-accent-400 flex-shrink-0" />
                      <span>Save Current Note as Template</span>
                    </button>

                    <div className="my-1 border-t border-oled-border" />

                    <button
                      type="button"
                      onClick={() => void triggerStudioImport()}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-lg text-zinc-200 hover:text-white hover:bg-oled-hover transition text-left"
                    >
                      <Upload className="w-3.5 h-3.5 text-brand-400 flex-shrink-0" />
                      <span>Import File (.pdf/.epub/.md/.txt/.json/.csv)</span>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </header>

          {/* Expandable Notebook Attachments Strip (Recordings saved from workspace recorder) */}
          {isAttachmentsOpen && selectedNote.attachments && selectedNote.attachments.length > 0 && (
            <div className="px-4 py-3 bg-oled-card border-b border-oled-border space-y-2 max-h-56 overflow-y-auto">
              <div className="flex items-center justify-between">
                <span className="text-[11px] uppercase font-bold tracking-wider text-oled-muted flex items-center gap-1.5">
                  <Video className="w-3.5 h-3.5 text-rose-400" />
                  <span>Notebook Recording Attachments ({selectedNote.attachments.length})</span>
                </span>
                <button
                  type="button"
                  onClick={() => setIsAttachmentsOpen(false)}
                  className="p-0.5 text-oled-muted hover:text-white"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                {selectedNote.attachments.map((att) => (
                  <div
                    key={att.id}
                    className="p-2.5 rounded-xl bg-oled-panel border border-oled-border flex flex-col gap-2"
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="font-semibold text-white truncate">{att.name}</span>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        <button
                          type="button"
                          onClick={() => handleDownloadAttachment(att)}
                          className="p-1 text-oled-muted hover:text-white rounded"
                          title="Download recording"
                        >
                          <Download className="w-3.5 h-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => handleDeleteAttachment(att.id)}
                          className="p-1 text-oled-muted hover:text-red-400 rounded"
                          title="Delete attachment"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                    <video
                      src={att.dataUrl}
                      controls
                      preload="metadata"
                      className="w-full max-h-32 rounded-lg bg-black"
                    />
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* No-Code Visual Formatting Toolbar (Sticky above editor in split & edit modes) */}
          {(editorMode === 'split' || editorMode === 'edit') && (
            <div className="sticky top-0 z-20 flex flex-wrap items-center gap-1 px-3 sm:px-4 py-1.5 bg-oled-card border-b border-oled-border text-xs">
              <button
                type="button"
                onClick={() => injectMarkdown('# ', '', 'Heading')}
                className="px-2 py-1 rounded-lg hover:bg-oled-hover text-oled-text font-bold"
                title="Heading 1"
              >
                H1
              </button>
              <button
                type="button"
                onClick={() => injectMarkdown('## ', '', 'Subheading')}
                className="px-2 py-1 rounded-lg hover:bg-oled-hover text-oled-text font-semibold"
                title="Heading 2"
              >
                H2
              </button>
              <button
                type="button"
                onClick={() => injectMarkdown('### ', '', 'Section')}
                className="px-2 py-1 rounded-lg hover:bg-oled-hover text-oled-text font-semibold"
                title="Heading 3"
              >
                H3
              </button>
              <div className="h-4 w-[1px] bg-oled-border mx-0.5" />
              <button
                type="button"
                onClick={() => injectMarkdown('**', '**', 'bold text')}
                className="px-2 py-1 rounded-lg hover:bg-oled-hover text-oled-text font-bold"
                title="Bold"
              >
                B
              </button>
              <button
                type="button"
                onClick={() => injectMarkdown('*', '*', 'italic text')}
                className="px-2 py-1 rounded-lg hover:bg-oled-hover text-oled-text italic"
                title="Italic"
              >
                I
              </button>
              <button
                type="button"
                onClick={() => injectMarkdown('==yellow:', '==', 'key concept')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-amber-500/15 hover:bg-amber-500/25 text-amber-700 dark:text-amber-300 font-semibold"
                title="Highlight text"
              >
                <Highlighter className="w-3.5 h-3.5" />
                <span className="hidden sm:inline">Highlight</span>
              </button>
              <div className="h-4 w-[1px] bg-oled-border mx-0.5" />
              <button
                type="button"
                onClick={() => injectMarkdown('- ', '', 'Bullet item')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-oled-hover text-oled-text"
                title="Bullet List"
              >
                <List className="w-3.5 h-3.5" />
                <span className="hidden md:inline">Bullet</span>
              </button>
              <button
                type="button"
                onClick={() => injectMarkdown('- [ ] ', '', 'Study task')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-oled-hover text-oled-text"
                title="Checklist"
              >
                <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />
                <span className="hidden md:inline">Checklist</span>
              </button>
              <div className="h-4 w-[1px] bg-oled-border mx-0.5" />
              <button
                type="button"
                onClick={() => triggerEditorToken('[[')}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-accent-500/15 hover:bg-accent-500/25 text-accent-300 font-semibold"
                title="Insert [[Link]] to another note"
              >
                <Link2 className="w-3.5 h-3.5" />
                <span>[[Link]]</span>
              </button>
              {onCreateFlashcard && selectedNote && (
                <button
                  type="button"
                  onClick={() => {
                    const ta = textareaRef.current;
                    const selected =
                      ta && ta.selectionEnd > ta.selectionStart
                        ? ta.value.slice(ta.selectionStart, ta.selectionEnd).trim()
                        : '';
                    onCreateFlashcard({
                      text: selected || noteTitle || selectedNote.title,
                      sourceRef: {
                        noteId: selectedNote.id,
                        noteTitle: noteTitle || selectedNote.title,
                        kind: 'markdown',
                        excerpt: (selected || noteTitle).slice(0, 120),
                      },
                    });
                  }}
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 text-emerald-300 font-semibold"
                  title="Create a linked Flashcard from selection or note"
                >
                  <Layers className="w-3.5 h-3.5" />
                  <span className="hidden lg:inline">Flashcard</span>
                </button>
              )}
              <button
                type="button"
                onMouseDown={(e) => {
                  // Prevent losing textarea selection before capturing snapshot
                  e.preventDefault();
                }}
                onPointerDown={(e) => {
                  e.preventDefault();
                }}
                onClick={() => {
                  const snap = captureActiveTextareaSelection(textareaRef.current);
                  openCommandPaletteWithContext({ savedSelection: snap });
                }}
                className="inline-flex items-center gap-1 px-2 py-1 rounded-lg bg-brand-500/15 hover:bg-brand-500/25 text-brand-300 font-semibold"
                title="Open Floating Command Palette (//, / + Enter, Ctrl+/, or Ctrl+P)"
              >
                <Slash className="w-3 h-3" />
                <span>Commands</span>
              </button>
              <div className="h-4 w-[1px] bg-oled-border mx-0.5" />
              {/* KaTeX Math & Block helpers */}
              <button
                type="button"
                onClick={() => injectMarkdown('$$\n', '\n$$', '\\int_{a}^{b} f(x) dx')}
                className="flex items-center gap-1 px-2 py-1 rounded-lg hover:bg-oled-hover text-brand-300 font-mono text-[11px]"
                title="Insert Block KaTeX Equation"
              >
                <Sigma className="w-3.5 h-3.5" />
                <span>Math</span>
              </button>
              <button
                type="button"
                onClick={() => injectMarkdown('> ', '', 'Key takeaway')}
                className="px-2 py-1 rounded-lg hover:bg-oled-hover text-oled-muted hover:text-oled-text italic"
                title="Quote / Callout"
              >
                Quote
              </button>
              <div className="h-4 w-[1px] bg-oled-border mx-0.5" />
              {/* Insert Image (Gallery / Camera / Paste) & Record / Attach Audio */}
              <button
                type="button"
                data-testid="note_insert_image_button"
                onClick={() => void triggerInsertNoteImage()}
                className="inline-flex items-center gap-1 px-2.5 py-1 min-h-[34px] rounded-lg bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/30 text-emerald-300 font-semibold transition"
                title="Insert Image from gallery, camera, or clipboard paste (stored offline)"
              >
                <ImageIcon className="w-3.5 h-3.5" />
                <span>Image</span>
              </button>
              <input
                ref={noteImageInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={(e) => {
                  const file = e.target.files?.[0];
                  e.target.value = '';
                  if (file) void saveAndInsertNoteImageFile(file);
                }}
              />

              <div className="relative">
                <button
                  type="button"
                  data-testid="note_record_audio_button"
                  onClick={() => setIsNoteAudioPopoverOpen((prev) => !prev)}
                  className={`inline-flex items-center gap-1 px-2.5 py-1 min-h-[34px] rounded-lg border font-semibold transition ${
                    isNoteAudioPopoverOpen
                      ? 'bg-rose-500 border-rose-400 text-white shadow'
                      : 'bg-rose-500/15 border-rose-500/30 hover:bg-rose-500/25 text-rose-300'
                  }`}
                  title="Record or attach an offline audio clip into this note"
                >
                  <Mic className="w-3.5 h-3.5" />
                  <span>Audio</span>
                </button>

                {isNoteAudioPopoverOpen && (
                  <div className="absolute right-0 sm:left-0 top-10 z-40 w-72 p-3 rounded-2xl bg-oled-panel border border-oled-border shadow-2xl space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white flex items-center gap-1.5">
                        <Mic className="w-3.5 h-3.5 text-rose-400" />
                        Add Audio to Note
                      </span>
                      <button
                        type="button"
                        onClick={() => setIsNoteAudioPopoverOpen(false)}
                        className="p-1 rounded-lg text-oled-muted hover:text-white"
                        aria-label="Close audio panel"
                      >
                        <X className="w-3.5 h-3.5" />
                      </button>
                    </div>
                    <AudioCaptureControl
                      defaultLabel={noteTitle ? `${noteTitle} Audio` : 'Voice Note'}
                      onCaptured={(rec) => {
                        const cleanLabel = (rec.name || 'Audio Note').replace(/[\[\]|]/g, '');
                        insertTokenAtCaret(`![audio: ${cleanLabel}](media://${rec.id})`);
                        setIsNoteAudioPopoverOpen(false);
                        showFeyNotice(`Attached audio "${cleanLabel}" offline.`, 'success');
                      }}
                    />
                  </div>
                )}
              </div>

              {editorMode === 'split' && (
                <>
                  <div className="h-4 w-[1px] bg-oled-border mx-0.5" />
                  <div className="inline-flex items-center gap-0.5 bg-oled-bg p-0.5 rounded-lg border border-oled-border ml-auto">
                    <button
                      type="button"
                      onClick={() => setSplitRightPane('preview')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition ${
                        splitRightPane === 'preview'
                          ? 'bg-brand-500 text-white'
                          : 'text-oled-muted hover:text-white'
                      }`}
                      title="Show Live Preview beside Markdown"
                    >
                      Preview
                    </button>
                    <button
                      type="button"
                      onClick={() => setSplitRightPane('canvas')}
                      className={`px-2 py-0.5 rounded-md text-[11px] font-semibold transition ${
                        splitRightPane === 'canvas'
                          ? 'bg-accent-500 text-white'
                          : 'text-oled-muted hover:text-white'
                      }`}
                      title="Show S-Pen Canvas 50%/50% beside Markdown in Landscape"
                    >
                      + Canvas
                    </button>
                  </div>
                </>
              )}
            </div>
          )}

          {/* Editor / Canvas / Document Annotator Content Container */}
          <div className="flex-1 min-h-0 flex flex-col overflow-hidden relative">
            {editorMode === 'annotate' &&
            selectedNote.sourceBlobId &&
            (selectedNote.sourceFileType === 'pdf' ||
              selectedNote.sourceFileType === 'epub') ? (
              <DocumentNoteAnnotator
                noteId={selectedNote.id}
                title={noteTitle || selectedNote.title}
                sourceBlobId={selectedNote.sourceBlobId}
                sourceFileType={selectedNote.sourceFileType}
                onPageCountResolved={(resolvedCount) => {
                  if (resolvedCount > 0 && resolvedCount !== pageCount) {
                    setPageCount(resolvedCount);
                  }
                }}
                onCreateFlashcard={onCreateFlashcard}
                jumpHighlightRef={activeJumpRef}
              />
            ) : editorMode === 'stylus' ? (
              <StylusCanvas
                noteId={selectedNote.id}
                noteTitle={noteTitle || selectedNote.title}
                paperType={paperType}
                onChangePaperType={(type) => setPaperType(type)}
                canvasMode={canvasMode}
                onChangeCanvasMode={(mode) => setCanvasMode(mode)}
                pageCount={pageCount}
                onChangePageCount={(count) => setPageCount(Math.max(1, count))}
                pageSize={pageSize}
                onChangePageSize={(size) => setPageSize(size)}
                pageBackground={pageBackground}
                onChangePageBackground={(bg) => setPageBackground(bg)}
                onRequestNewNote={() => openNewNoteModal('stylus')}
                onCreateFlashcard={onCreateFlashcard}
                jumpHighlightRef={activeJumpRef}
                pendingLassoCaptureSide={pendingLassoCaptureSide}
                onCompleteLassoCapture={onCompleteLassoCapture}
                onCancelLassoCapture={onCancelLassoCapture}
              />
            ) : editorMode === 'split' ? (
              <div className="flex flex-col h-full min-h-0">
                {/* Compact Portrait Phone Split Tab Bar */}
                <div className="flex md:hidden landscape:hidden items-center gap-1 px-3 py-1.5 bg-oled-panel border-b border-oled-border shrink-0">
                  <button
                    type="button"
                    onClick={() => setMobileSplitPane('write')}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold transition min-h-[40px] ${
                      mobileSplitPane === 'write'
                        ? 'bg-brand-500 text-white shadow-sm'
                        : 'bg-oled-card text-oled-muted hover:text-white'
                    }`}
                  >
                    Write Note
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileSplitPane('preview')}
                    className={`flex-1 py-2 rounded-xl text-xs font-semibold transition min-h-[40px] ${
                      mobileSplitPane === 'preview'
                        ? 'bg-brand-500 text-white shadow-sm'
                        : 'bg-oled-card text-oled-muted hover:text-white'
                    }`}
                  >
                    {splitRightPane === 'canvas' ? 'S-Pen Canvas' : 'Live Preview'}
                  </button>
                </div>

                <div
                  className={`flex-1 min-h-0 studyfey-split-grid md:divide-x landscape:divide-x divide-oled-border transition-all ${
                    markdownJumpHighlight
                      ? 'ring-2 ring-inset ring-amber-400/80 shadow-[inset_0_0_28px_rgba(251,191,36,0.25)]'
                      : ''
                  }`}
                >
                  {/* Markdown Input Area with Slash Commands & WikiLink Autocomplete */}
                  <div
                    className={`h-full min-h-0 flex-col p-4 lg:p-6 bg-oled-bg relative ${
                      mobileSplitPane === 'write' ? 'flex' : 'hidden md:flex landscape:flex'
                    }`}
                  >
                    <textarea
                      ref={textareaRef}
                      dir="auto"
                      value={noteContent}
                      onChange={noteCommands.handleEditorChange}
                      onKeyDown={noteCommands.handleEditorKeyDown}
                      onPaste={handleNoteTextareaPaste}
                      onMouseUp={() => handleMarkdownSelectionCapture('textarea')}
                      onKeyUp={() => handleMarkdownSelectionCapture('textarea')}
                      onTouchEnd={() => handleMarkdownSelectionCapture('textarea')}
                      placeholder="Start writing, click toolbar buttons above, paste images, or type // for commands..."
                      className="w-full h-full bg-transparent text-sm text-oled-text font-mono leading-relaxed resize-none focus:outline-none"
                      spellCheck="false"
                    />
                    {noteCommands.slashTrigger && (
                      <SlashCommandMenu
                        query={noteCommands.slashTrigger.query}
                        selectedIndex={noteCommands.slashIndex}
                        onSelect={noteCommands.handleSelectSlashCommand}
                        onHoverIndex={noteCommands.setSlashIndex}
                        onClose={noteCommands.closeSlashMenu}
                      />
                    )}
                    {noteCommands.wikiTrigger && (
                      <WikiLinkAutocomplete
                        isEmbed={noteCommands.wikiTrigger.isEmbed}
                        query={noteCommands.wikiTrigger.query}
                        notes={notes}
                        currentNoteId={selectedNote.id}
                        selectedIndex={noteCommands.wikiIndex}
                        onSelect={(item) => void noteCommands.handleSelectWikiItem(item)}
                        onHoverIndex={noteCommands.setWikiIndex}
                        onClose={noteCommands.closeWikiMenu}
                      />
                    )}
                  </div>

                  {/* Right Pane: Paper-Matched Live Rich Preview OR Side-by-Side 50/50 S-Pen Canvas */}
                  {splitRightPane === 'canvas' ? (
                    <div
                      className={`h-full min-h-0 overflow-hidden ${
                        mobileSplitPane === 'preview' ? 'flex flex-col' : 'hidden md:flex landscape:flex flex-col'
                      }`}
                    >
                      <StylusCanvas
                        noteId={selectedNote.id}
                        noteTitle={noteTitle || selectedNote.title}
                        paperType={paperType}
                        onChangePaperType={(type) => setPaperType(type)}
                        canvasMode={canvasMode}
                        onChangeCanvasMode={(mode) => setCanvasMode(mode)}
                        pageCount={pageCount}
                        onChangePageCount={(count) => setPageCount(Math.max(1, count))}
                        pageSize={pageSize}
                        onChangePageSize={(size) => setPageSize(size)}
                        pageBackground={pageBackground}
                        onChangePageBackground={(bg) => setPageBackground(bg)}
                        onRequestNewNote={() => openNewNoteModal('stylus')}
                        onCreateFlashcard={onCreateFlashcard}
                        jumpHighlightRef={activeJumpRef}
                        pendingLassoCaptureSide={pendingLassoCaptureSide}
                        onCompleteLassoCapture={onCompleteLassoCapture}
                        onCancelLassoCapture={onCancelLassoCapture}
                      />
                    </div>
                  ) : (
                    <div
                      ref={previewContainerRef}
                      onMouseUp={() => handleMarkdownSelectionCapture('preview')}
                      onTouchEnd={() => handleMarkdownSelectionCapture('preview')}
                      style={{ backgroundColor: activePaperSpec.fill }}
                      className={`h-full min-h-0 overflow-y-auto p-4 sm:p-6 select-text transition-colors ${
                        mobileSplitPane === 'preview' ? 'block' : 'hidden md:block landscape:block'
                      }`}
                    >
                      <RichNoteRenderer
                        content={noteContent}
                        currentNote={selectedNote}
                        allNotes={notes}
                        folderName={currentFolderName}
                        paperTheme={normalizedPaper}
                        onJumpToNote={handleJumpToLinkedNote}
                        onUpdateCurrentNoteContent={setNoteContent}
                        onUpdateOtherNote={handleUpdateOtherNote}
                        onPinTimestamp={noteCommands.handlePinTimestampToNote}
                      />
                      <BacklinksPanel
                        currentNote={selectedNote}
                        allNotes={notes}
                        isLightPaper={isLightNotePaper}
                        isSepiaPaper={isSepiaNotePaper}
                        onJumpToNote={(id) => handleJumpToLinkedNote(id)}
                      />
                    </div>
                  )}
                </div>
              </div>
            ) : editorMode === 'edit' ? (
              <div
                className={`h-full p-4 sm:p-6 lg:p-8 overflow-y-auto relative ${
                  markdownJumpHighlight
                    ? 'ring-2 ring-inset ring-amber-400/80 shadow-[inset_0_0_28px_rgba(251,191,36,0.25)]'
                    : ''
                }`}
              >
                <div className="max-w-4xl mx-auto w-full h-full flex flex-col">
                  <textarea
                    ref={textareaRef}
                    dir="auto"
                    value={noteContent}
                    onChange={noteCommands.handleEditorChange}
                    onKeyDown={noteCommands.handleEditorKeyDown}
                    onPaste={handleNoteTextareaPaste}
                    onMouseUp={() => handleMarkdownSelectionCapture('textarea')}
                    onKeyUp={() => handleMarkdownSelectionCapture('textarea')}
                    onTouchEnd={() => handleMarkdownSelectionCapture('textarea')}
                    placeholder="Start writing, click toolbar buttons above, paste images, or type // for commands..."
                    className="w-full h-full bg-transparent text-sm sm:text-[15px] text-oled-text font-mono leading-relaxed resize-none focus:outline-none"
                    spellCheck="false"
                  />
                </div>
                {noteCommands.slashTrigger && (
                  <SlashCommandMenu
                    query={noteCommands.slashTrigger.query}
                    selectedIndex={noteCommands.slashIndex}
                    onSelect={noteCommands.handleSelectSlashCommand}
                    onHoverIndex={noteCommands.setSlashIndex}
                    onClose={noteCommands.closeSlashMenu}
                  />
                )}
                {noteCommands.wikiTrigger && (
                  <WikiLinkAutocomplete
                    isEmbed={noteCommands.wikiTrigger.isEmbed}
                    query={noteCommands.wikiTrigger.query}
                    notes={notes}
                    currentNoteId={selectedNote.id}
                    selectedIndex={noteCommands.wikiIndex}
                    onSelect={(item) => void noteCommands.handleSelectWikiItem(item)}
                    onHoverIndex={noteCommands.setWikiIndex}
                    onClose={noteCommands.closeWikiMenu}
                  />
                )}
              </div>
            ) : (
              (() => {
                const noteSections = splitNoteIntoPages(noteContent);
                const totalSections = Math.max(1, noteSections.length);
                const safeSectionIdx = Math.min(
                  totalSections - 1,
                  Math.max(0, previewSectionIdx)
                );
                const navBarThemeClass =
                  normalizedPaper === 'dark'
                    ? 'floating-nav-bar-light'
                    : 'floating-nav-bar-dark';

                const goToSection = (nextIdx: number) => {
                  const clamped = Math.min(totalSections - 1, Math.max(0, nextIdx));
                  setPreviewSectionIdx(clamped);
                  if (notesNavMode === 'horizontal' && previewHorizRef.current) {
                    const el = previewHorizRef.current;
                    el.scrollTo({
                      left: clamped * el.clientWidth,
                      behavior: 'smooth',
                    });
                  } else if (previewContainerRef.current) {
                    previewContainerRef.current.scrollTo({ top: 0, behavior: 'smooth' });
                  }
                };

                return (
                  <div
                    style={{ backgroundColor: activePaperSpec.fill }}
                    className="relative h-full w-full min-w-0 flex flex-col overflow-hidden transition-colors"
                  >
                    {/* Adaptive High-Contrast Top Bar for Floating Bar & Side Scroll Modes */}
                    {notesNavMode === 'floating' && (
                      <div
                        className={`absolute top-3 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-full backdrop-blur-md border shadow-2xl text-xs ${navBarThemeClass}`}
                      >
                        <button
                          type="button"
                          onClick={() => goToSection(safeSectionIdx - 1)}
                          disabled={safeSectionIdx <= 0}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold disabled:opacity-30 transition"
                        >
                          <ChevronLeft className="w-3.5 h-3.5" />
                          <span>Back</span>
                        </button>
                        <span className="font-mono text-[11px] font-bold px-2">
                          Page {safeSectionIdx + 1} / {totalSections}
                        </span>
                        <button
                          type="button"
                          onClick={() => goToSection(safeSectionIdx + 1)}
                          disabled={safeSectionIdx >= totalSections - 1}
                          className="flex items-center gap-1 px-2.5 py-1 rounded-full font-semibold disabled:opacity-30 transition"
                        >
                          <span>Forward</span>
                          <ChevronRight className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    )}

                    {notesNavMode === 'horizontal' && (
                      <div
                        ref={previewHorizRef}
                        onScroll={(e) => {
                          const el = e.currentTarget;
                          if (el.clientWidth > 0) {
                            const idx = Math.round(el.scrollLeft / el.clientWidth);
                            if (idx !== safeSectionIdx && idx >= 0 && idx < totalSections) {
                              setPreviewSectionIdx(idx);
                            }
                          }
                        }}
                        onMouseUp={() => handleMarkdownSelectionCapture('preview')}
                        onTouchEnd={() => handleMarkdownSelectionCapture('preview')}
                        className="flex-1 w-full min-w-0 flex flex-row overflow-x-auto overflow-y-hidden snap-x snap-mandatory overscroll-x-contain select-text"
                      >
                        {noteSections.map((sectionMd, idx) => (
                          <div
                            key={idx}
                            className="w-full h-full flex-shrink-0 snap-center overflow-y-auto px-6 sm:px-8 pt-6 pb-20"
                          >
                            <div
                              className={`max-w-4xl mx-auto ${
                                markdownJumpHighlight
                                  ? 'ring-2 ring-amber-400/80 rounded-2xl shadow-[0_0_28px_rgba(251,191,36,0.25)]'
                                  : ''
                              }`}
                            >
                              <RichNoteRenderer
                                content={sectionMd}
                                currentNote={selectedNote}
                                allNotes={notes}
                                folderName={currentFolderName}
                                paperTheme={normalizedPaper}
                                onJumpToNote={handleJumpToLinkedNote}
                                onUpdateCurrentNoteContent={(nextSection) => {
                                  if (totalSections === 1) {
                                    setNoteContent(nextSection);
                                    return;
                                  }
                                  setNoteContent((prev) => {
                                    const pos = prev.indexOf(sectionMd);
                                    if (pos === -1) return prev;
                                    return (
                                      prev.slice(0, pos) +
                                      nextSection +
                                      prev.slice(pos + sectionMd.length)
                                    );
                                  });
                                }}
                                onUpdateOtherNote={handleUpdateOtherNote}
                                onPinTimestamp={noteCommands.handlePinTimestampToNote}
                              />
                              {idx === totalSections - 1 && (
                                <BacklinksPanel
                                  currentNote={selectedNote}
                                  allNotes={notes}
                                  isLightPaper={isLightNotePaper}
                                  isSepiaPaper={isSepiaNotePaper}
                                  onJumpToNote={(id) => handleJumpToLinkedNote(id)}
                                />
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {notesNavMode === 'floating' && (
                      <div
                        ref={previewContainerRef}
                        onMouseUp={() => handleMarkdownSelectionCapture('preview')}
                        onTouchEnd={() => handleMarkdownSelectionCapture('preview')}
                        className="flex-1 overflow-y-auto select-text"
                      >
                        <div
                          className={`px-8 pt-16 pb-20 max-w-4xl mx-auto ${
                            markdownJumpHighlight
                              ? 'ring-2 ring-amber-400/80 rounded-2xl shadow-[0_0_28px_rgba(251,191,36,0.25)]'
                              : ''
                          }`}
                        >
                          <RichNoteRenderer
                            content={noteSections[safeSectionIdx] ?? noteContent}
                            currentNote={selectedNote}
                            allNotes={notes}
                            folderName={currentFolderName}
                            paperTheme={normalizedPaper}
                            onJumpToNote={handleJumpToLinkedNote}
                            onUpdateCurrentNoteContent={(nextSection) => {
                              if (totalSections === 1) {
                                setNoteContent(nextSection);
                                return;
                              }
                              const currentSection = noteSections[safeSectionIdx] ?? '';
                              setNoteContent((prev) => {
                                const pos = prev.indexOf(currentSection);
                                if (pos === -1) return prev;
                                return (
                                  prev.slice(0, pos) +
                                  nextSection +
                                  prev.slice(pos + currentSection.length)
                                );
                              });
                            }}
                            onUpdateOtherNote={handleUpdateOtherNote}
                            onPinTimestamp={noteCommands.handlePinTimestampToNote}
                          />
                          {safeSectionIdx === totalSections - 1 && (
                            <BacklinksPanel
                              currentNote={selectedNote}
                              allNotes={notes}
                              isLightPaper={isLightNotePaper}
                              isSepiaPaper={isSepiaNotePaper}
                              onJumpToNote={(id) => handleJumpToLinkedNote(id)}
                            />
                          )}
                        </div>
                      </div>
                    )}

                    {notesNavMode === 'vertical' && (
                      <div
                        ref={previewContainerRef}
                        onMouseUp={() => handleMarkdownSelectionCapture('preview')}
                        onTouchEnd={() => handleMarkdownSelectionCapture('preview')}
                        className="flex-1 overflow-y-auto select-text"
                      >
                        <div
                          className={`p-8 pb-20 max-w-4xl mx-auto ${
                            markdownJumpHighlight
                              ? 'ring-2 ring-amber-400/80 rounded-2xl shadow-[0_0_28px_rgba(251,191,36,0.25)]'
                              : ''
                          }`}
                        >
                          <RichNoteRenderer
                            content={noteContent}
                            currentNote={selectedNote}
                            allNotes={notes}
                            folderName={currentFolderName}
                            paperTheme={normalizedPaper}
                            onJumpToNote={handleJumpToLinkedNote}
                            onUpdateCurrentNoteContent={setNoteContent}
                            onUpdateOtherNote={handleUpdateOtherNote}
                            onPinTimestamp={noteCommands.handlePinTimestampToNote}
                          />
                          <BacklinksPanel
                            currentNote={selectedNote}
                            allNotes={notes}
                            isLightPaper={isLightNotePaper}
                            isSepiaPaper={isSepiaNotePaper}
                            onJumpToNote={(id) => handleJumpToLinkedNote(id)}
                          />
                        </div>
                      </div>
                    )}

                    {/* Compact Adaptive Mode Switcher Pill */}
                    <div
                      className={`absolute bottom-4 left-1/2 -translate-x-1/2 z-30 flex items-center gap-2 px-3 py-1.5 rounded-2xl backdrop-blur-md border shadow-2xl text-xs ${navBarThemeClass}`}
                    >
                      {notesNavMode !== 'vertical' && (
                        <>
                          <button
                            type="button"
                            onClick={() => goToSection(safeSectionIdx - 1)}
                            disabled={safeSectionIdx <= 0}
                            className="p-1 rounded-lg disabled:opacity-30 transition"
                            title="Previous Page"
                          >
                            <ChevronLeft className="w-3.5 h-3.5" />
                          </button>
                          <span className="font-mono text-[11px] font-semibold px-1">
                            {safeSectionIdx + 1} / {totalSections}
                          </span>
                          <button
                            type="button"
                            onClick={() => goToSection(safeSectionIdx + 1)}
                            disabled={safeSectionIdx >= totalSections - 1}
                            className="p-1 rounded-lg disabled:opacity-30 transition"
                            title="Next Page"
                          >
                            <ChevronRight className="w-3.5 h-3.5" />
                          </button>
                          <div className="h-4 w-[1px] border-l nav-bar-divider" />
                        </>
                      )}
                      <div className="flex items-center gap-0.5 nav-bar-subtrack p-0.5 rounded-lg border">
                        {(
                          [
                            { id: 'vertical', label: 'Scroll' },
                            { id: 'horizontal', label: 'Side' },
                            { id: 'floating', label: 'Bar' },
                          ] as const
                        ).map((m) => (
                          <button
                            key={m.id}
                            type="button"
                            onClick={() => handleSetNotesNavMode(m.id)}
                            className={`px-2 py-0.5 rounded-md text-[10px] font-semibold transition ${
                              notesNavMode === m.id
                                ? 'nav-bar-accent-btn bg-brand-500 text-white'
                                : 'opacity-75 hover:opacity-100'
                            }`}
                          >
                            {m.label}
                          </button>
                        ))}
                      </div>
                    </div>
                  </div>
                );
              })()
            )}

            {/* Jump-Back Animated Highlight Banner for Markdown Notes */}
            {markdownJumpHighlight &&
              editorMode !== 'stylus' &&
              editorMode !== 'annotate' && (
                <div className="absolute top-3 left-1/2 -translate-x-1/2 z-30 px-3.5 py-2 rounded-2xl bg-amber-500/20 backdrop-blur-md border border-amber-400/70 text-amber-200 text-xs font-semibold shadow-2xl animate-pulse max-w-[90%] truncate pointer-events-none">
                  Jumped to Flashcard Source
                  {markdownJumpHighlight.excerpt
                    ? `: "${markdownJumpHighlight.excerpt.slice(0, 72)}"`
                    : ''}
                </div>
              )}

            {/* Floating Active Recall Selection Pill: Flashcard / Cloze / Bullet Points */}
            {selectedMarkdownText &&
              (editorMode === 'split' || editorMode === 'edit' || editorMode === 'preview') && (
                <div className="absolute bottom-5 left-1/2 -translate-x-1/2 z-40 flex flex-wrap items-center justify-center gap-1.5 px-3 py-2 rounded-2xl bg-zinc-950/95 backdrop-blur-md border border-brand-500/50 shadow-2xl text-xs max-w-[95vw] animate-in fade-in slide-in-from-bottom-2">
                  <span
                    dir="auto"
                    className="max-w-[140px] sm:max-w-[180px] truncate text-zinc-300 italic hidden sm:inline"
                  >
                    "{selectedMarkdownText.text}"
                  </span>
                  {onCreateFlashcard && (
                    <button
                      type="button"
                      onClick={handleMakeFlashcardFromMarkdown}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-bold transition shadow-sm"
                    >
                      <Layers className="w-3.5 h-3.5" />
                      <span>Flashcard</span>
                    </button>
                  )}
                  {onCreateFlashcard && (
                    <button
                      type="button"
                      onClick={handleMakeClozeFromMarkdown}
                      className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-amber-600 hover:bg-amber-500 text-white font-bold transition shadow-sm"
                      title="Create a fill-in-the-blank {{c1::Cloze}} card"
                    >
                      <Sparkles className="w-3.5 h-3.5" />
                      <span>Create Cloze</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleConvertSelectionToBullets}
                    className="flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold transition shadow-sm"
                    title="Convert selected paragraph into clean bullet points"
                  >
                    <List className="w-3.5 h-3.5" />
                    <span>Bullets</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setSelectedMarkdownText(null)}
                    className="p-1 text-zinc-400 hover:text-white"
                    title="Dismiss"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              )}
          </div>
        </main>
      ) : (
        <VaultFolderBrowser
          folders={folders}
          notes={notes}
          books={books}
          decks={decks}
          exams={exams}
          currentFolderId={selectedFolderId}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          isSidebarCollapsed={isSidebarCollapsed}
          onExpandSidebar={() => setIsSidebarCollapsed(false)}
          onNavigateFolder={(fid) => setSelectedFolderId(fid)}
          onCreateSubfolder={async (name, parentId) => {
            await handleCreateFolder(name, parentId);
          }}
          onRenameFolder={async (fid, nextName) => {
            await handleRenameFolder(fid, nextName);
          }}
          onRequestMoveItem={(item) => setMoveModalItem(item)}
          onRequestDeleteFolder={(folder) => setDeleteFolderTarget(folder)}
          onOpenNote={(note) => selectNote(note)}
          onOpenBook={onNavigateToBook}
          onOpenDeck={onNavigateToCards}
          onOpenExam={onNavigateToExam}
          onDeleteNote={(noteId) => {
            void (async () => {
              if (!window.confirm('Delete this note permanently?')) return;
              await db.notes.delete(noteId);
              await db.strokes.where('noteId').equals(noteId).delete();
              await deleteNotePageAnnotations(noteId).catch(() => {});
              if (selectedNote?.id === noteId) {
                setSelectedNote(null);
                setNoteTitle('');
                setNoteContent('');
              }
              await refreshData();
            })();
          }}
          onDeleteBook={(bookId) => void handleDeleteBookFromVault(bookId)}
          onDeleteDeck={(deckId) => void handleDeleteDeckFromVault(deckId)}
          onDeleteExam={(examId) => void handleDeleteExamFromVault(examId)}
          onNewNote={() => openNewNoteModal()}
          onImportFile={() => void triggerStudioImport()}
          activeNoteTitle={selectedNote ? noteTitle || selectedNote.title : undefined}
          onReturnToActiveNote={selectedNote ? () => setVaultViewMode('note') : undefined}
          drag={vaultDrag}
        />
      )}

      {/* Template Picker & New Note Chooser Modal */}
      <NewNoteModal
        isOpen={isNewNoteModalOpen}
        defaultOpenIn={newNoteDefaultOpenIn}
        onClose={() => setIsNewNoteModalOpen(false)}
        onCreate={handleCreateNoteFromModal}
      />

      {/* Save Current Note as Reusable Template Modal */}
      {selectedNote && (
        <SaveTemplateModal
          isOpen={isSaveTemplateOpen}
          defaultName={noteTitle || selectedNote.title}
          content={noteContent}
          paperType={paperType}
          pageBackground={pageBackground}
          canvasMode={canvasMode}
          pageSize={pageSize}
          pageCount={pageCount}
          defaultOpenIn={editorMode === 'stylus' ? 'stylus' : 'split'}
          onClose={() => setIsSaveTemplateOpen(false)}
          onSaved={(tpl) =>
            showFeyNotice(`Saved "${tpl.name}" to your reusable note templates.`, 'success')
          }
        />
      )}

      {/* Command-First Embed Prompt Modal (/web, /video, /image) */}
      {noteCommands.embedModalMode && (
        <EmbedPromptModal
          mode={noteCommands.embedModalMode}
          onInsertDirective={noteCommands.handleInsertEmbedDirective}
          onClose={noteCommands.closeEmbedModal}
        />
      )}

      {/* Move to Folder Modal (instant alternative to drag-and-drop) */}
      <MoveToFolderModal
        item={moveModalItem}
        folders={folders}
        onClose={() => setMoveModalItem(null)}
        onConfirm={(targetFolderId) => {
          if (moveModalItem) {
            void handleMoveVaultItem(moveModalItem, targetFolderId);
          }
          setMoveModalItem(null);
        }}
      />

      {/* Delete Folder Modal (Move contents to parent vs Recursive delete) */}
      <DeleteFolderModal
        folder={deleteFolderTarget}
        folders={folders}
        notes={notes}
        books={books}
        decks={decks}
        exams={exams}
        onClose={() => setDeleteFolderTarget(null)}
        onConfirm={(folderId, mode) => void handleConfirmDeleteFolder(folderId, mode)}
      />

      {/* Floating Drag Ghost Preview */}
      <VaultDragGhost drag={vaultDrag} />
    </div>
  );
};
