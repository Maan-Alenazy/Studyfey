import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  Calendar,
  CheckSquare,
  ChevronRight,
  Code,
  Command,
  Eraser,
  EyeOff,
  FilePlus,
  FileText,
  Film,
  Globe,
  Grid,
  Hash,
  Heading1,
  Heading2,
  Heading3,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Layout,
  LayoutTemplate,
  Link2,
  Mic,
  Minus,
  Network,
  Search,
  Settings,
  Sigma,
  Sparkles,
  Table,
  X,
} from 'lucide-react';
import { Note, WorkspaceTab } from '../types';
import { extractHeadings } from '../utils/transclusion';
import { scoreFuzzyMatch } from '../utils/commandRegistry';
import { saveBookNavSettings } from '../utils/bookNavSettings';
import { loadStylusSettings, saveStylusSettings } from '../utils/stylusSettings';

export interface SavedEditorSelection {
  textarea: HTMLTextAreaElement | null;
  restoreElement?: HTMLTextAreaElement | HTMLInputElement | null;
  selectionStart: number;
  selectionEnd: number;
  scrollTop: number;
  /** Optional typed trigger span (e.g. `/` or `/commands`) to replace upon command selection */
  triggerStart?: number;
  triggerEnd?: number;
}

export interface OpenCommandPaletteDetail {
  savedSelection?: SavedEditorSelection | null;
  initialQuery?: string;
}

export function openCommandPaletteWithContext(detail?: OpenCommandPaletteDetail): void {
  window.dispatchEvent(
    new CustomEvent<OpenCommandPaletteDetail>('studyfey-open-command-palette', {
      detail: detail || {},
    })
  );
}

export function captureActiveTextareaSelection(
  ta?: HTMLTextAreaElement | null,
  triggerSpan?: { start: number; end: number }
): SavedEditorSelection | null {
  if (ta) {
    const selectionStart = ta.selectionStart ?? 0;
    const selectionEnd = ta.selectionEnd ?? selectionStart;
    return {
      textarea: ta,
      restoreElement: ta,
      selectionStart,
      selectionEnd,
      scrollTop: ta.scrollTop,
      triggerStart: triggerSpan?.start,
      triggerEnd: triggerSpan?.end,
    };
  }
  const active = typeof document !== 'undefined' ? document.activeElement : null;
  if (active instanceof HTMLTextAreaElement) {
    const selectionStart = active.selectionStart ?? 0;
    const selectionEnd = active.selectionEnd ?? selectionStart;
    return {
      textarea: active,
      restoreElement: active,
      selectionStart,
      selectionEnd,
      scrollTop: active.scrollTop,
      triggerStart: triggerSpan?.start,
      triggerEnd: triggerSpan?.end,
    };
  }
  if (
    active instanceof HTMLInputElement &&
    ['text', 'search', 'url', 'email'].includes((active.type || 'text').toLowerCase())
  ) {
    const selectionStart = active.selectionStart ?? 0;
    const selectionEnd = active.selectionEnd ?? selectionStart;
    return {
      textarea: null,
      restoreElement: active,
      selectionStart,
      selectionEnd,
      scrollTop: 0,
    };
  }
  return null;
}

export interface PaletteCommandItem {
  id: string;
  label: string;
  group: string;
  shortcut?: string;
  description?: string;
  keywords?: string;
  icon: React.ReactNode;
  run: () => void;
}

export interface NotePaletteDispatchDetail {
  action:
    | 'embed-web'
    | 'embed-video'
    | 'embed-image'
    | 'embed-note'
    | 'insert-image-file'
    | 'record-audio'
    | 'insert-h1'
    | 'insert-h2'
    | 'insert-h3'
    | 'insert-divider'
    | 'insert-cloze'
    | 'insert-checklist'
    | 'insert-wikilink'
    | 'insert-toc'
    | 'insert-toggle'
    | 'insert-callout'
    | 'insert-math'
    | 'insert-matrix'
    | 'insert-date'
    | 'insert-table'
    | 'insert-code'
    | 'insert-feynman'
    | 'insert-cornell'
    | 'insert-proof'
    | 'mode-split'
    | 'mode-edit'
    | 'mode-preview'
    | 'mode-stylus'
    | 'new-note'
    | 'toggle-sidebar'
    | 'export-md'
    | 'export-pdf'
    | 'jump-heading';
  headingSlug?: string;
  savedSelection?: {
    selectionStart: number;
    selectionEnd: number;
    scrollTop: number;
    triggerStart?: number;
    triggerEnd?: number;
  };
}

export function dispatchNotePaletteAction(detail: NotePaletteDispatchDetail): void {
  window.dispatchEvent(
    new CustomEvent<NotePaletteDispatchDetail>('studyfey-note-palette-action', { detail })
  );
}

interface CommandPaletteModalProps {
  isOpen: boolean;
  activeTab: WorkspaceTab;
  activeNote?: Note | null;
  savedSelection?: SavedEditorSelection | null;
  initialQuery?: string;
  onClose: () => void;
  onSwitchTab: (tab: WorkspaceTab) => void;
  onOpenGlobalSearch: () => void;
  onOpenCommandGuide: () => void;
}

function isDesktopFinePointer(): boolean {
  if (typeof window === 'undefined') return false;
  const finePointer =
    typeof window.matchMedia === 'function' && window.matchMedia('(pointer: fine)').matches;
  return finePointer && window.innerWidth >= 1024;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  activeTab,
  activeNote,
  savedSelection = null,
  initialQuery = '',
  onClose,
  onSwitchTab,
  onOpenGlobalSearch,
  onOpenCommandGuide,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const savedSelectionRef = useRef<SavedEditorSelection | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    savedSelectionRef.current = savedSelection ?? captureActiveTextareaSelection();
    setQuery(initialQuery || '');
    setSelectedIdx(0);

    // Auto-focus search on desktop only; on mobile/tablet let user tap search so virtual keyboard doesn't cover the list
    if (isDesktopFinePointer()) {
      const timer = window.setTimeout(() => {
        inputRef.current?.focus();
      }, 15);
      return () => window.clearTimeout(timer);
    }
  }, [isOpen, savedSelection, initialQuery]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-palette-idx="${selectedIdx}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx]);

  const restoreEditorSelectionAndClose = useCallback(() => {
    const snap = savedSelectionRef.current;
    onClose();
    const targetEl = snap?.restoreElement ?? snap?.textarea;
    if (targetEl && document.body.contains(targetEl)) {
      window.requestAnimationFrame(() => {
        try {
          const { selectionStart, selectionEnd, scrollTop } = snap!;
          targetEl.focus({ preventScroll: true });
          const maxLen = targetEl.value.length;
          targetEl.setSelectionRange(
            Math.min(selectionStart, maxLen),
            Math.min(selectionEnd, maxLen)
          );
          if (targetEl instanceof HTMLTextAreaElement) {
            targetEl.scrollTop = scrollTop;
          }
        } catch {
          // ignore if element was detached
        }
      });
    }
  }, [onClose]);

  const commands = useMemo<PaletteCommandItem[]>(() => {
    const serializeSavedSelection = () => {
      const snap = savedSelectionRef.current;
      // Only forward cursor coordinates to the note body when captured from the note textarea itself
      if (!snap || !snap.textarea) return undefined;
      return {
        selectionStart: snap.selectionStart,
        selectionEnd: snap.selectionEnd,
        scrollTop: snap.scrollTop,
        triggerStart: snap.triggerStart,
        triggerEnd: snap.triggerEnd,
      };
    };

    const ensureNotesAndDispatch = (detail: NotePaletteDispatchDetail) => {
      const payload: NotePaletteDispatchDetail = {
        ...detail,
        savedSelection: serializeSavedSelection(),
      };
      onClose();
      if (activeTab !== 'files') {
        onSwitchTab('files');
        window.setTimeout(() => dispatchNotePaletteAction(payload), 80);
      } else {
        // Dispatch on next microtask so modal unmounts cleanly while focus & selection stay intact
        window.setTimeout(() => dispatchNotePaletteAction(payload), 10);
      }
    };

    const currentStylus = loadStylusSettings();

    const base: PaletteCommandItem[] = [
      // 1. Structure
      {
        id: 'pal-h1',
        label: 'Heading 1',
        group: 'Structure',
        shortcut: '/h1',
        description: 'Insert a top-level section title (# )',
        keywords: 'title header h1 heading',
        icon: <Heading1 className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-h1' }),
      },
      {
        id: 'pal-h2',
        label: 'Heading 2',
        group: 'Structure',
        shortcut: '/h2',
        description: 'Insert a subsection heading (## )',
        keywords: 'section header h2 heading',
        icon: <Heading2 className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-h2' }),
      },
      {
        id: 'pal-h3',
        label: 'Heading 3',
        group: 'Structure',
        shortcut: '/h3',
        description: 'Insert a compact sub-heading (### )',
        keywords: 'sub header h3 heading',
        icon: <Heading3 className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-h3' }),
      },
      {
        id: 'pal-callout',
        label: 'Callout Box',
        group: 'Structure',
        shortcut: '/callout',
        description: 'Insert a paper-matched callout note box for key takeaways',
        keywords: 'tip warning info box note highlight',
        icon: <Sparkles className="w-3.5 h-3.5 text-amber-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-callout' }),
      },
      {
        id: 'pal-toggle',
        label: 'Toggle / Collapsible Section',
        group: 'Structure',
        shortcut: '/toggle',
        description: 'Create an expandable Q&A or collapsible detail block',
        keywords: 'collapse accordion qa recall hide',
        icon: <ChevronRight className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-toggle' }),
      },
      {
        id: 'pal-divider',
        label: 'Divider',
        group: 'Structure',
        shortcut: '/divider',
        description: 'Insert a clean horizontal rule / section break (---)',
        keywords: 'hr line rule pagebreak separator',
        icon: <Minus className="w-3.5 h-3.5 text-zinc-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-divider' }),
      },
      {
        id: 'pal-table',
        label: 'Table',
        group: 'Structure',
        shortcut: '/table',
        description: 'Insert a 3-column Markdown comparison table',
        keywords: 'grid columns rows comparison',
        icon: <Table className="w-3.5 h-3.5 text-zinc-300" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-table' }),
      },

      // 2. Study & Recall
      {
        id: 'pal-cloze',
        label: 'Inline Cloze Deletion',
        group: 'Study & Recall',
        shortcut: '{{c1::...}}',
        description: 'Insert an active-recall {{c1::...}} cloze deletion at the cursor',
        keywords: 'cloze blank fill active recall flashcard hide',
        icon: <EyeOff className="w-3.5 h-3.5 text-amber-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-cloze' }),
      },
      {
        id: 'pal-math',
        label: 'LaTeX Math Block',
        group: 'Study & Recall',
        shortcut: '$$...$$',
        description: 'Insert a centered display KaTeX equation block',
        keywords: 'latex katex formula equation math',
        icon: <Sigma className="w-3.5 h-3.5 text-purple-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-math' }),
      },
      {
        id: 'pal-code',
        label: 'Code Block',
        group: 'Study & Recall',
        shortcut: '/code',
        description: 'Insert a fenced syntax-highlighted code snippet',
        keywords: 'snippet programming python js',
        icon: <Code className="w-3.5 h-3.5 text-sky-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-code' }),
      },
      {
        id: 'pal-checklist',
        label: 'Checklist / Task Item',
        group: 'Study & Recall',
        shortcut: '- [ ]',
        description: 'Insert an interactive checkbox task item',
        keywords: 'todo checkbox task list check',
        icon: <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-checklist' }),
      },
      {
        id: 'pal-wikilink',
        label: '[[WikiLink]]',
        group: 'Study & Recall',
        shortcut: '[[',
        description: 'Link to another note in your vault with live autocomplete',
        keywords: 'link wikilink backlink reference note',
        icon: <Link2 className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-wikilink' }),
      },
      {
        id: 'pal-feynman',
        label: 'Feynman Breakdown Block',
        group: 'Study & Recall',
        shortcut: '/feynman',
        description: 'Add Concept, Plain-English Explanation, Gaps & Analogy section',
        keywords: 'study technique explain gaps analogy',
        icon: <Brain className="w-3.5 h-3.5 text-accent-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-feynman' }),
      },
      {
        id: 'pal-cornell',
        label: 'Cornell Study Section',
        group: 'Study & Recall',
        shortcut: '/cornell',
        description: 'Add Cue Questions, Key Notes, and 2-Sentence Summary blocks',
        keywords: 'cues summary review',
        icon: <LayoutTemplate className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-cornell' }),
      },
      {
        id: 'pal-proof',
        label: 'Theorem & Proof Block',
        group: 'Study & Recall',
        shortcut: '/proof',
        description: 'Insert a theorem statement with display KaTeX derivation area',
        keywords: 'theorem derivation math proof',
        icon: <Sigma className="w-3.5 h-3.5 text-emerald-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-proof' }),
      },
      {
        id: 'pal-matrix',
        label: 'KaTeX 2×2 Matrix',
        group: 'Study & Recall',
        shortcut: '/matrix',
        description: 'Insert a bracketed matrix template for linear algebra',
        keywords: 'linear algebra vector matrix',
        icon: <Grid className="w-3.5 h-3.5 text-purple-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-matrix' }),
      },

      // 3. Media & Embeds
      {
        id: 'pal-embed-web',
        label: 'Web Page Embed',
        group: 'Media & Embeds',
        shortcut: '/web',
        description: 'Embed a live webpage with automatic Reader View & Link Card fallback',
        keywords: 'website iframe bookmark url article browser',
        icon: <Globe className="w-3.5 h-3.5 text-sky-400" />,
        run: () => ensureNotesAndDispatch({ action: 'embed-web' }),
      },
      {
        id: 'pal-embed-video',
        label: 'Video Embed (YouTube / Vimeo / MP4)',
        group: 'Media & Embeds',
        shortcut: '/video',
        description: 'Embed YouTube, Vimeo, direct .mp4/.webm, or local video with timestamps',
        keywords: 'youtube vimeo mp4 webm stream clip lecture',
        icon: <Film className="w-3.5 h-3.5 text-rose-400" />,
        run: () => ensureNotesAndDispatch({ action: 'embed-video' }),
      },
      {
        id: 'pal-insert-image-file',
        label: 'Insert Image (Gallery / Camera)',
        group: 'Media & Embeds',
        shortcut: '/photo',
        description: 'Pick or take an offline image stored in IndexedDB',
        keywords: 'photo gallery camera picture png jpg webp upload image',
        icon: <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-image-file' }),
      },
      {
        id: 'pal-record-audio',
        label: 'Record / Attach Audio Note',
        group: 'Media & Embeds',
        shortcut: '/audio',
        description: 'Record a voice note or attach an audio file with inline player',
        keywords: 'audio voice mic record mp3 wav sound lecture',
        icon: <Mic className="w-3.5 h-3.5 text-rose-400" />,
        run: () => ensureNotesAndDispatch({ action: 'record-audio' }),
      },
      {
        id: 'pal-embed-image',
        label: 'Image Block (URL or Asset)',
        group: 'Media & Embeds',
        shortcut: '/image',
        description: 'Insert a local image or diagram block',
        keywords: 'photo png jpg webp diagram picture',
        icon: <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />,
        run: () => ensureNotesAndDispatch({ action: 'embed-image' }),
      },
      {
        id: 'pal-embed-note',
        label: 'Embed Note / Section (Transclusion)',
        group: 'Media & Embeds',
        shortcut: '![[',
        description: 'Live-embed another note, #Heading, or ^block into current note',
        keywords: 'transclude link block embed note',
        icon: <FileText className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'embed-note' }),
      },

      // 4. Notes Workspace & Utilities
      {
        id: 'pal-date',
        label: 'Insert Today’s Date',
        group: 'Notes Workspace',
        shortcut: '/date',
        description: 'Insert YYYY-MM-DD at the cursor',
        keywords: 'today date calendar',
        icon: <Calendar className="w-3.5 h-3.5 text-sky-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-date' }),
      },
      {
        id: 'pal-toc',
        label: 'Insert Auto Table of Contents',
        group: 'Notes Workspace',
        shortcut: '/toc',
        description: 'Generate clickable outline from headings in this note',
        keywords: 'contents outline headings',
        icon: <BookOpen className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-toc' }),
      },
      {
        id: 'pal-new-note',
        label: 'Create New Note',
        group: 'Notes Workspace',
        description: 'Start a fresh note in the current folder',
        icon: <FilePlus className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'new-note' }),
      },
      {
        id: 'pal-notes-nav-vertical',
        label: 'Notes Page Mode: Scroll Down (Vertical)',
        group: 'Notes Workspace',
        description: 'Stack note pages vertically for continuous scroll down',
        keywords: 'scroll down up vertical pages',
        icon: <Layout className="w-3.5 h-3.5 text-brand-400" />,
        run: () => {
          saveBookNavSettings({ notesNavMode: 'vertical' });
          restoreEditorSelectionAndClose();
        },
      },
      {
        id: 'pal-notes-nav-horizontal',
        label: 'Notes Page Mode: Side Scrolling (Horizontal)',
        group: 'Notes Workspace',
        description: 'Arrange note pages side-by-side for left/right swipe scrolling',
        keywords: 'side swipe horizontal pages',
        icon: <Layout className="w-3.5 h-3.5 text-sky-400" />,
        run: () => {
          saveBookNavSettings({ notesNavMode: 'horizontal' });
          restoreEditorSelectionAndClose();
        },
      },
      {
        id: 'pal-notes-nav-floating',
        label: 'Notes Page Mode: Floating Top Bar',
        group: 'Notes Workspace',
        description: 'Show one focused page at a time with a Back / Forward bar at the top',
        keywords: 'bar top back forward page',
        icon: <Layout className="w-3.5 h-3.5 text-amber-400" />,
        run: () => {
          saveBookNavSettings({ notesNavMode: 'floating' });
          restoreEditorSelectionAndClose();
        },
      },
      {
        id: 'pal-toggle-scribble',
        label: `Stylus: ${currentStylus.scribbleToErase ? 'Disable' : 'Enable'} Scribble to Erase`,
        group: 'Notes Workspace',
        description: 'Toggle scratching back-and-forth over ink to erase strokes automatically',
        keywords: 'scribble erase stylus pen gesture',
        icon: <Eraser className="w-3.5 h-3.5 text-rose-400" />,
        run: () => {
          saveStylusSettings({ scribbleToErase: !currentStylus.scribbleToErase });
          restoreEditorSelectionAndClose();
        },
      },
      {
        id: 'pal-mode-split',
        label: 'Switch Note View: Split Editor + Preview',
        group: 'Notes Workspace',
        icon: <Layout className="w-3.5 h-3.5 text-zinc-300" />,
        run: () => ensureNotesAndDispatch({ action: 'mode-split' }),
      },
      {
        id: 'pal-mode-preview',
        label: 'Switch Note View: Clean Reading / Preview',
        group: 'Notes Workspace',
        icon: <BookOpen className="w-3.5 h-3.5 text-zinc-300" />,
        run: () => ensureNotesAndDispatch({ action: 'mode-preview' }),
      },
      {
        id: 'pal-mode-edit',
        label: 'Switch Note View: Markdown Source Only',
        group: 'Notes Workspace',
        icon: <FileText className="w-3.5 h-3.5 text-zinc-300" />,
        run: () => ensureNotesAndDispatch({ action: 'mode-edit' }),
      },
      {
        id: 'pal-mode-stylus',
        label: 'Switch Note View: Written Notes / Stylus Canvas',
        group: 'Notes Workspace',
        icon: <Layout className="w-3.5 h-3.5 text-emerald-400" />,
        run: () => ensureNotesAndDispatch({ action: 'mode-stylus' }),
      },
      {
        id: 'pal-sidebar',
        label: 'Toggle Notes Explorer Sidebar',
        group: 'Notes Workspace',
        icon: <Layout className="w-3.5 h-3.5 text-zinc-400" />,
        run: () => ensureNotesAndDispatch({ action: 'toggle-sidebar' }),
      },
      {
        id: 'pal-export-md',
        label: 'Export Current Note as Markdown (.md)',
        group: 'Notes Workspace',
        icon: <FileText className="w-3.5 h-3.5 text-zinc-300" />,
        run: () => ensureNotesAndDispatch({ action: 'export-md' }),
      },
      {
        id: 'pal-export-pdf',
        label: 'Export Current Note as PDF',
        group: 'Notes Workspace',
        icon: <FileText className="w-3.5 h-3.5 text-zinc-300" />,
        run: () => ensureNotesAndDispatch({ action: 'export-pdf' }),
      },

      // 5. Help & Navigation across ALL Workspaces
      {
        id: 'pal-guide',
        label: 'Open Commands & Shortcuts Guide',
        group: 'Help & Navigation',
        shortcut: '/help',
        description: 'Searchable reference for embeds, slash commands, and hotkeys',
        icon: <HelpCircle className="w-3.5 h-3.5 text-brand-400" />,
        run: () => {
          onClose();
          onOpenCommandGuide();
        },
      },
      {
        id: 'pal-vault-search',
        label: 'Open Global Vault Search',
        group: 'Help & Navigation',
        shortcut: 'Ctrl+K',
        description: 'Search across notes, flashcards, books, and templates',
        icon: <Search className="w-3.5 h-3.5 text-sky-400" />,
        run: () => {
          onClose();
          onOpenGlobalSearch();
        },
      },
      {
        id: 'pal-go-files',
        label: 'Go to Notes Workspace',
        group: 'Help & Navigation',
        icon: <FileText className="w-3.5 h-3.5 text-brand-400" />,
        run: () => {
          onSwitchTab('files');
          onClose();
        },
      },
      {
        id: 'pal-go-books',
        label: 'Go to Books & Library Reader',
        group: 'Help & Navigation',
        icon: <BookOpen className="w-3.5 h-3.5 text-emerald-400" />,
        run: () => {
          onSwitchTab('books');
          onClose();
        },
      },
      {
        id: 'pal-go-cards',
        label: 'Go to Flashcards Workspace',
        group: 'Help & Navigation',
        icon: <Layers className="w-3.5 h-3.5 text-amber-400" />,
        run: () => {
          onSwitchTab('cards');
          onClose();
        },
      },
      {
        id: 'pal-go-tasks',
        label: 'Go to Tasks & Focus Planner',
        group: 'Help & Navigation',
        icon: <CheckSquare className="w-3.5 h-3.5 text-sky-400" />,
        run: () => {
          onSwitchTab('tasks');
          onClose();
        },
      },
      {
        id: 'pal-go-feynman',
        label: 'Go to Feynman Technique Coach',
        group: 'Help & Navigation',
        icon: <Brain className="w-3.5 h-3.5 text-accent-400" />,
        run: () => {
          onSwitchTab('feynman');
          onClose();
        },
      },
      {
        id: 'pal-go-mindmap',
        label: 'Go to Mind Map Graph',
        group: 'Help & Navigation',
        icon: <Network className="w-3.5 h-3.5 text-purple-400" />,
        run: () => {
          onSwitchTab('mind');
          onClose();
        },
      },
      {
        id: 'pal-go-settings',
        label: 'Go to Settings',
        group: 'Help & Navigation',
        icon: <Settings className="w-3.5 h-3.5 text-zinc-400" />,
        run: () => {
          onSwitchTab('settings');
          onClose();
        },
      },
    ];

    if (activeNote) {
      const noteHeadings = extractHeadings(activeNote.content || '');
      noteHeadings.slice(0, 14).forEach((h, i) => {
        base.push({
          id: `pal-hd-${i}-${h.slug}`,
          label: `Jump to Heading: ${h.text}`,
          group: 'Current Note Outline',
          shortcut: `H${h.level}`,
          icon: <Hash className="w-3.5 h-3.5 text-brand-400" />,
          run: () => ensureNotesAndDispatch({ action: 'jump-heading', headingSlug: h.slug }),
        });
      });
    }

    return base;
  }, [
    activeTab,
    activeNote,
    onClose,
    onSwitchTab,
    onOpenGlobalSearch,
    onOpenCommandGuide,
    restoreEditorSelectionAndClose,
    isOpen,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim();
    if (!q) return commands;
    return commands
      .map((c) => {
        const sLabel = scoreFuzzyMatch(q, c.label) * 1.3;
        const sShort = c.shortcut ? scoreFuzzyMatch(q, c.shortcut) * 1.25 : 0;
        const sKey = c.keywords ? scoreFuzzyMatch(q, c.keywords) * 1.0 : 0;
        const sDesc = c.description ? scoreFuzzyMatch(q, c.description) * 0.75 : 0;
        const sGroup = scoreFuzzyMatch(q, c.group) * 0.55;
        return { cmd: c, score: Math.max(sLabel, sShort, sKey, sDesc, sGroup) };
      })
      .filter((entry) => entry.score > 0)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.cmd);
  }, [commands, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  // Global keyboard handler while palette is open (works even if search input is unfocused on tablet/mobile)
  useEffect(() => {
    if (!isOpen) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        restoreEditorSelectionAndClose();
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        setSelectedIdx((i) => (filtered.length ? (i + 1) % filtered.length : 0));
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        setSelectedIdx((i) => (filtered.length ? (i - 1 + filtered.length) % filtered.length : 0));
      } else if ((e.key === 'Enter' || e.key === 'Tab') && filtered[selectedIdx]) {
        e.preventDefault();
        filtered[selectedIdx].run();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [isOpen, filtered, selectedIdx, restoreEditorSelectionAndClose]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/50 backdrop-blur-[1px] animate-in fade-in duration-150"
      onClick={restoreEditorSelectionAndClose}
      data-testid="command_palette_modal"
      role="dialog"
      aria-modal="true"
      aria-label="Command Palette"
    >
      <div
        className="w-full max-w-full sm:max-w-xl rounded-t-2xl sm:rounded-2xl border-t sm:border border-oled-border bg-oled-panel shadow-2xl overflow-hidden flex flex-col max-h-[82dvh] sm:max-h-[76dvh] animate-in slide-in-from-bottom sm:zoom-in-95 duration-150"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Mobile bottom-sheet drag indicator */}
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 flex-shrink-0">
          <div className="w-10 h-1 rounded-full bg-zinc-700" />
        </div>

        {/* Search Input Header */}
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-oled-border bg-oled-card/50 flex-shrink-0">
          <Command className="w-4 h-4 text-brand-400 flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter commands (heading, cloze, math, web, video, table)..."
            className="flex-1 min-w-0 bg-transparent text-sm text-oled-text placeholder-zinc-500 focus:outline-none"
            aria-label="Filter slash commands"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="px-1.5 py-0.5 rounded text-[10px] text-oled-muted hover:text-oled-text"
            >
              Clear
            </button>
          )}
          <span className="hidden sm:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-oled-card border border-oled-border text-oled-muted flex-shrink-0">
            Esc
          </span>
          <button
            type="button"
            onClick={restoreEditorSelectionAndClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover min-h-[36px] min-w-[36px] flex items-center justify-center flex-shrink-0"
            aria-label="Close command palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Scrollable Grouped Commands List */}
        <div ref={listRef} className="flex-1 overflow-y-auto p-2 pb-safe sm:pb-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-xs text-oled-muted">
              No matching commands for <span className="font-mono text-brand-400">"{query}"</span>
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const active = idx === selectedIdx;
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              const showGroupHeader = !query.trim() && cmd.group !== prevGroup;
              return (
                <React.Fragment key={cmd.id}>
                  {showGroupHeader && (
                    <div className="px-2.5 pt-2.5 pb-1 text-[10px] font-bold uppercase tracking-wider text-oled-muted">
                      {cmd.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-palette-idx={idx}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onMouseDown={(e) => {
                      // Prevent button focus from stealing textarea caret unnecessarily before click runs
                      e.preventDefault();
                    }}
                    onClick={cmd.run}
                    className={`w-full flex items-center gap-3 px-3 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 rounded-xl text-left transition-colors ${
                      active ? 'bg-brand-500/20 text-white' : 'text-zinc-300 hover:bg-oled-hover'
                    }`}
                  >
                    <span className="w-7 h-7 rounded-lg bg-oled-card border border-oled-border/60 flex items-center justify-center flex-shrink-0">
                      {cmd.icon}
                    </span>
                    <div className="min-w-0 flex-1">
                      <div className="text-xs font-medium truncate">{cmd.label}</div>
                      {cmd.description && (
                        <div className="text-[11px] text-oled-muted truncate">
                          {cmd.description}
                        </div>
                      )}
                    </div>
                    {cmd.shortcut && (
                      <span className="font-mono text-[10px] px-1.5 py-0.5 rounded bg-oled-card border border-oled-border text-brand-300 flex-shrink-0">
                        {cmd.shortcut}
                      </span>
                    )}
                  </button>
                </React.Fragment>
              );
            })
          )}
        </div>

        {/* Compact Desktop Footer Hints */}
        <div className="hidden sm:flex items-center justify-between px-4 py-2 border-t border-oled-border bg-oled-card/40 text-[10px] text-oled-muted flex-shrink-0">
          <span>↑↓ Navigate · Enter Insert · Esc Return to cursor</span>
          <span className="font-mono">// · Ctrl+/ · Ctrl+P · / + Enter</span>
        </div>
      </div>
    </div>
  );
};
