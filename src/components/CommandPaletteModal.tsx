import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Brain,
  Calendar,
  CheckSquare,
  Code,
  Command,
  Eraser,
  FilePlus,
  FileText,
  Film,
  Globe,
  Grid,
  Hash,
  HelpCircle,
  Image as ImageIcon,
  Layers,
  Layout,
  LayoutTemplate,
  Network,
  Search,
  Settings,
  Sigma,
  Table,
  X,
} from 'lucide-react';
import { Note, WorkspaceTab } from '../types';
import { extractHeadings } from '../utils/transclusion';
import { scoreFuzzyMatch } from '../utils/commandRegistry';
import { saveBookNavSettings } from '../utils/bookNavSettings';
import { loadStylusSettings, saveStylusSettings } from '../utils/stylusSettings';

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
  onClose: () => void;
  onSwitchTab: (tab: WorkspaceTab) => void;
  onOpenGlobalSearch: () => void;
  onOpenCommandGuide: () => void;
}

export const CommandPaletteModal: React.FC<CommandPaletteModalProps> = ({
  isOpen,
  activeTab,
  activeNote,
  onClose,
  onSwitchTab,
  onOpenGlobalSearch,
  onOpenCommandGuide,
}) => {
  const [query, setQuery] = useState('');
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (isOpen) {
      setQuery('');
      setSelectedIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-palette-idx="${selectedIdx}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIdx]);

  const commands = useMemo<PaletteCommandItem[]>(() => {
    const ensureNotesAndDispatch = (detail: NotePaletteDispatchDetail) => {
      if (activeTab !== 'files') {
        onSwitchTab('files');
        window.setTimeout(() => dispatchNotePaletteAction(detail), 80);
      } else {
        dispatchNotePaletteAction(detail);
      }
      onClose();
    };

    const currentStylus = loadStylusSettings();

    const base: PaletteCommandItem[] = [
      // Insert & Embed
      {
        id: 'pal-embed-note',
        label: 'Embed Note / Section (Transclusion)',
        group: 'Insert & Embed',
        shortcut: '![[',
        description: 'Live-embed another note, #Heading, or ^block into current note',
        keywords: 'transclude link block',
        icon: <FileText className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'embed-note' }),
      },
      {
        id: 'pal-embed-video',
        label: 'Embed Video or Local .mp4',
        group: 'Insert & Embed',
        shortcut: '/video',
        description: 'Insert inline video player with timestamp pinning',
        keywords: 'mp4 stream clip',
        icon: <Film className="w-3.5 h-3.5 text-rose-400" />,
        run: () => ensureNotesAndDispatch({ action: 'embed-video' }),
      },
      {
        id: 'pal-embed-web',
        label: 'Embed Website / Save Offline Article',
        group: 'Insert & Embed',
        shortcut: '/web',
        description: 'Embed a live webpage with 1-tap Offline Reader View',
        keywords: 'bookmark url article',
        icon: <Globe className="w-3.5 h-3.5 text-sky-400" />,
        run: () => ensureNotesAndDispatch({ action: 'embed-web' }),
      },
      {
        id: 'pal-embed-image',
        label: 'Insert Local Image / Diagram',
        group: 'Insert & Embed',
        shortcut: '/image',
        description: 'Store an image Blob locally in IndexedDB and render inline',
        keywords: 'photo png diagram',
        icon: <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />,
        run: () => ensureNotesAndDispatch({ action: 'embed-image' }),
      },
      {
        id: 'pal-feynman',
        label: 'Insert Feynman Breakdown Block',
        group: 'Insert & Embed',
        shortcut: '/feynman',
        description: 'Add Concept, Plain-English Explanation, Gaps & Analogy section',
        keywords: 'study technique explain',
        icon: <Brain className="w-3.5 h-3.5 text-accent-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-feynman' }),
      },
      {
        id: 'pal-cornell',
        label: 'Insert Cornell Study Section',
        group: 'Insert & Embed',
        shortcut: '/cornell',
        description: 'Add Cue Questions, Key Notes, and 2-Sentence Summary blocks',
        keywords: 'cues summary review',
        icon: <LayoutTemplate className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-cornell' }),
      },
      {
        id: 'pal-proof',
        label: 'Insert Theorem & Proof Block',
        group: 'Insert & Embed',
        shortcut: '/proof',
        description: 'Insert a theorem statement with display KaTeX derivation area',
        keywords: 'theorem derivation math',
        icon: <Sigma className="w-3.5 h-3.5 text-emerald-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-proof' }),
      },
      {
        id: 'pal-math',
        label: 'Insert KaTeX Math Equation Block',
        group: 'Insert & Embed',
        shortcut: '/math',
        description: 'Insert centered display math block ($$ ... $$)',
        keywords: 'latex formula equation',
        icon: <Sigma className="w-3.5 h-3.5 text-purple-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-math' }),
      },
      {
        id: 'pal-matrix',
        label: 'Insert KaTeX 2×2 Matrix',
        group: 'Insert & Embed',
        shortcut: '/matrix',
        description: 'Insert bracketed matrix template for linear algebra',
        keywords: 'linear algebra vector',
        icon: <Grid className="w-3.5 h-3.5 text-purple-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-matrix' }),
      },
      {
        id: 'pal-toggle',
        label: 'Insert Collapsible Q&A Toggle',
        group: 'Insert & Embed',
        shortcut: '/toggle',
        description: 'Create an expandable active-recall toggle block',
        keywords: 'collapse qa recall',
        icon: <Layers className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-toggle' }),
      },
      {
        id: 'pal-callout',
        label: 'Insert Low-Profile Callout',
        group: 'Insert & Embed',
        shortcut: '/callout',
        description: 'Insert a paper-matched callout note box',
        keywords: 'tip warning box',
        icon: <Layers className="w-3.5 h-3.5 text-amber-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-callout' }),
      },
      {
        id: 'pal-table',
        label: 'Insert Markdown Table',
        group: 'Insert & Embed',
        shortcut: '/table',
        description: 'Insert a 3-column comparison table',
        icon: <Table className="w-3.5 h-3.5 text-zinc-300" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-table' }),
      },
      {
        id: 'pal-code',
        label: 'Insert Code Block',
        group: 'Insert & Embed',
        shortcut: '/code',
        description: 'Insert a fenced syntax-highlighted code snippet',
        icon: <Code className="w-3.5 h-3.5 text-sky-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-code' }),
      },
      {
        id: 'pal-date',
        label: 'Insert Today’s Date',
        group: 'Insert & Embed',
        shortcut: '/date',
        description: 'Insert YYYY-MM-DD at the cursor',
        icon: <Calendar className="w-3.5 h-3.5 text-sky-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-date' }),
      },
      {
        id: 'pal-toc',
        label: 'Insert Auto Table of Contents',
        group: 'Insert & Embed',
        shortcut: '/toc',
        description: 'Generate clickable outline from headings in this note',
        icon: <BookOpen className="w-3.5 h-3.5 text-brand-400" />,
        run: () => ensureNotesAndDispatch({ action: 'insert-toc' }),
      },

      // Notes & Page Scrolling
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
          onClose();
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
          onClose();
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
          onClose();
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
          onClose();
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

      // Help & Navigation across ALL Workspaces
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
  }, [activeTab, activeNote, onClose, onSwitchTab, onOpenGlobalSearch, onOpenCommandGuide, isOpen]);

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

  if (!isOpen) return null;

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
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

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center bg-black/65 backdrop-blur-sm pt-[10vh] px-4"
      onClick={onClose}
      data-testid="command_palette_modal"
    >
      <div
        className="w-full max-w-xl rounded-2xl border border-oled-border bg-oled-panel shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="flex items-center gap-2.5 px-4 py-3 border-b border-oled-border bg-oled-card/40">
          <Command className="w-4 h-4 text-brand-400 flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Run a command, switch page scroll mode, insert study blocks, or jump..."
            className="flex-1 bg-transparent text-sm text-white placeholder-zinc-500 focus:outline-none"
          />
          <span className="hidden sm:inline text-[10px] font-mono px-1.5 py-0.5 rounded bg-oled-card border border-oled-border text-oled-muted">
            Ctrl+P
          </span>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-oled-muted hover:text-white"
            aria-label="Close command palette"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div ref={listRef} className="max-h-[55vh] overflow-y-auto p-2 space-y-0.5">
          {filtered.length === 0 ? (
            <div className="py-8 text-center text-xs text-oled-muted">
              No matching commands found.
            </div>
          ) : (
            filtered.map((cmd, idx) => {
              const active = idx === selectedIdx;
              const prevGroup = idx > 0 ? filtered[idx - 1].group : null;
              const showGroupHeader = !query.trim() && cmd.group !== prevGroup;
              return (
                <React.Fragment key={cmd.id}>
                  {showGroupHeader && (
                    <div className="px-2.5 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-oled-muted">
                      {cmd.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-palette-idx={idx}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={cmd.run}
                    className={`w-full flex items-center gap-3 px-3 py-2 rounded-xl text-left transition-colors ${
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
      </div>
    </div>
  );
};
