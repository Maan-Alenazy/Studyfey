import React, { useEffect, useMemo, useRef } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Brain,
  Calendar,
  CheckSquare,
  ChevronRight,
  Clock,
  Code,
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
  LayoutTemplate,
  Lightbulb,
  List,
  ListOrdered,
  Minus,
  Palette,
  Quote,
  Sigma,
  Sparkles,
  Table,
} from 'lucide-react';
import {
  scoreFuzzyMatch,
  SLASH_COMMANDS,
  SlashCommandDef,
} from '../utils/commandRegistry';

interface SlashCommandMenuProps {
  query: string;
  selectedIndex: number;
  onSelect: (cmd: SlashCommandDef) => void;
  onHoverIndex: (index: number) => void;
  onClose: () => void;
}

export function filterSlashCommands(query: string): SlashCommandDef[] {
  const q = query.trim().toLowerCase();
  if (!q) return SLASH_COMMANDS;
  const bare = q.startsWith('/') ? q.slice(1) : q;

  return SLASH_COMMANDS.map((c) => {
    const cmdScore = scoreFuzzyMatch(bare, c.command.slice(1)) * 1.4;
    const aliasScore = c.aliases.reduce(
      (best, a) => Math.max(best, scoreFuzzyMatch(bare, a.replace(/^\//, '')) * 1.25),
      0
    );
    const labelScore = scoreFuzzyMatch(bare, c.label) * 1.1;
    const descScore = scoreFuzzyMatch(bare, c.description) * 0.7;
    const groupScore = scoreFuzzyMatch(bare, c.group) * 0.5;
    const best = Math.max(cmdScore, aliasScore, labelScore, descScore, groupScore);
    return { cmd: c, score: best };
  })
    .filter((entry) => entry.score > 0)
    .sort((a, b) => b.score - a.score)
    .map((entry) => entry.cmd);
}

function getCommandIcon(id: string) {
  switch (id) {
    case 'note':
    case 'embed':
      return <FileText className="w-3.5 h-3.5 text-brand-400" />;
    case 'video':
      return <Film className="w-3.5 h-3.5 text-rose-400" />;
    case 'web':
      return <Globe className="w-3.5 h-3.5 text-sky-400" />;
    case 'image':
      return <ImageIcon className="w-3.5 h-3.5 text-emerald-400" />;
    case 'flashcard':
      return <Layers className="w-3.5 h-3.5 text-amber-400" />;
    case 'h1':
      return <Heading1 className="w-3.5 h-3.5 text-zinc-300" />;
    case 'h2':
      return <Heading2 className="w-3.5 h-3.5 text-zinc-300" />;
    case 'h3':
      return <Heading3 className="w-3.5 h-3.5 text-zinc-300" />;
    case 'divider':
      return <Minus className="w-3.5 h-3.5 text-zinc-400" />;
    case 'toc':
      return <BookOpen className="w-3.5 h-3.5 text-brand-400" />;
    case 'breadcrumb':
      return <Hash className="w-3.5 h-3.5 text-zinc-400" />;
    case 'date':
      return <Calendar className="w-3.5 h-3.5 text-sky-400" />;
    case 'time':
      return <Clock className="w-3.5 h-3.5 text-sky-400" />;
    case 'todo':
      return <CheckSquare className="w-3.5 h-3.5 text-emerald-400" />;
    case 'bullet':
      return <List className="w-3.5 h-3.5 text-zinc-300" />;
    case 'number':
      return <ListOrdered className="w-3.5 h-3.5 text-zinc-300" />;
    case 'toggle':
      return <ChevronRight className="w-3.5 h-3.5 text-brand-400" />;
    case 'quote':
      return <Quote className="w-3.5 h-3.5 text-zinc-300" />;
    case 'callout':
      return <Sparkles className="w-3.5 h-3.5 text-sky-400" />;
    case 'tip':
      return <Lightbulb className="w-3.5 h-3.5 text-emerald-400" />;
    case 'warning':
      return <AlertTriangle className="w-3.5 h-3.5 text-amber-400" />;
    case 'feynman':
      return <Brain className="w-3.5 h-3.5 text-accent-400" />;
    case 'cornell':
      return <LayoutTemplate className="w-3.5 h-3.5 text-brand-400" />;
    case 'proof':
      return <Sigma className="w-3.5 h-3.5 text-emerald-400" />;
    case 'math':
      return <Sigma className="w-3.5 h-3.5 text-purple-400" />;
    case 'matrix':
      return <Grid className="w-3.5 h-3.5 text-purple-400" />;
    case 'code':
      return <Code className="w-3.5 h-3.5 text-sky-400" />;
    case 'table':
      return <Table className="w-3.5 h-3.5 text-zinc-300" />;
    case 'help':
      return <HelpCircle className="w-3.5 h-3.5 text-brand-400" />;
    default:
      return <Palette className="w-3.5 h-3.5 text-amber-300" />;
  }
}

export const SlashCommandMenu: React.FC<SlashCommandMenuProps> = ({
  query,
  selectedIndex,
  onSelect,
  onHoverIndex,
  onClose,
}) => {
  const items = useMemo(() => filterSlashCommands(query), [query]);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-slash-idx="${selectedIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  return (
    <div
      className="absolute left-3 bottom-3 z-40 w-[340px] max-w-[calc(100%-24px)] rounded-xl border border-oled-border bg-oled-panel shadow-2xl overflow-hidden"
      data-testid="slash_command_menu"
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-oled-border bg-oled-card/70 text-[11px] text-oled-muted">
        <span>
          Slash Commands {query ? <span className="text-brand-400 font-mono">/{query}</span> : ''}
        </span>
        <div className="flex items-center gap-2">
          <span className="hidden sm:inline text-[10px]">↵ / Tab</span>
          <button
            type="button"
            onPointerDown={(e) => {
              e.preventDefault();
              onClose();
            }}
            className="text-[10px] hover:text-white transition-colors"
          >
            Esc
          </button>
        </div>
      </div>

      <div ref={listRef} className="max-h-[270px] overflow-y-auto p-1.5 space-y-0.5">
        {items.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-oled-muted">
            No matching command for <span className="font-mono">/{query}</span>
          </div>
        ) : (
          items.map((cmd, idx) => {
            const active = idx === selectedIndex;
            const prevGroup = idx > 0 ? items[idx - 1].group : null;
            const showGroupHeader = !query.trim() && cmd.group !== prevGroup;
            return (
              <React.Fragment key={cmd.id}>
                {showGroupHeader && (
                  <div className="px-2 pt-2 pb-1 text-[10px] font-semibold uppercase tracking-wider text-oled-muted">
                    {cmd.group}
                  </div>
                )}
                <button
                  type="button"
                  data-slash-idx={idx}
                  onMouseEnter={() => onHoverIndex(idx)}
                  onPointerDown={(e) => {
                    e.preventDefault();
                    onSelect(cmd);
                  }}
                  className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                    active
                      ? 'bg-brand-500/20 text-white'
                      : 'text-zinc-300 hover:bg-oled-hover'
                  }`}
                >
                  <span className="w-6 h-6 rounded-md bg-oled-card border border-oled-border/60 flex items-center justify-center flex-shrink-0">
                    {getCommandIcon(cmd.id)}
                  </span>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-xs font-medium truncate">{cmd.label}</span>
                      <span className="font-mono text-[10px] text-brand-400 flex-shrink-0">
                        {cmd.command}
                      </span>
                    </div>
                    <p className="text-[11px] text-oled-muted truncate">{cmd.description}</p>
                  </div>
                </button>
              </React.Fragment>
            );
          })
        )}
      </div>
    </div>
  );
};
