import React, { useMemo, useState } from 'react';
import {
  ChevronRight,
  ChevronDown,
  Clock,
  Info,
  Lightbulb,
  AlertTriangle,
  FileText,
  FolderOpen,
} from 'lucide-react';
import { Note } from '../types';
import { MathView } from '../utils/katex';
import {
  parseEmbedDirective,
  parseTimestampToSeconds,
  sanitizeHttpUrl,
} from '../utils/embedParser';
import {
  extractHeadings,
  findNoteByTitle,
  parseWikiReference,
  slugifyHeading,
} from '../utils/transclusion';
import { EmbedBlockRenderer, dispatchVideoSeekEvent } from './EmbedBlockRenderer';
import { BlendedNoteTransclusion } from './BlendedNoteTransclusion';
import { BlendedImageEmbed } from './BlendedImageEmbed';
import { InlineMediaImage } from './InlineMediaImage';
import { InlineAudioPlayer } from './InlineAudioPlayer';

export interface RichNoteRendererProps {
  content: string;
  currentNote?: Note | null;
  allNotes?: Note[];
  folderName?: string;
  paperTheme?: 'dark' | 'light' | 'sepia';
  depth?: number;
  visitedChain?: string[];
  className?: string;
  onJumpToNote?: (noteId: string, heading?: string) => void;
  onUpdateCurrentNoteContent?: (nextContent: string) => void;
  onUpdateOtherNote?: (noteId: string, updatedContent: string) => void;
  onPinTimestamp?: (formattedTime: string) => void;
}

const HIGHLIGHT_CLASSES: Record<string, { dark: string; light: string }> = {
  red: {
    dark: 'bg-red-500/20 text-red-200 px-1 rounded',
    light: 'bg-red-200/70 text-red-950 px-1 rounded',
  },
  blue: {
    dark: 'bg-sky-500/20 text-sky-200 px-1 rounded',
    light: 'bg-sky-200/70 text-sky-950 px-1 rounded',
  },
  green: {
    dark: 'bg-emerald-500/20 text-emerald-200 px-1 rounded',
    light: 'bg-emerald-200/70 text-emerald-950 px-1 rounded',
  },
  yellow: {
    dark: 'bg-amber-400/25 text-amber-100 px-1 rounded',
    light: 'bg-amber-200/80 text-amber-950 px-1 rounded',
  },
  purple: {
    dark: 'bg-purple-500/25 text-purple-200 px-1 rounded',
    light: 'bg-purple-200/70 text-purple-950 px-1 rounded',
  },
};

const CODE_KEYWORDS = new Set([
  'const', 'let', 'var', 'function', 'return', 'if', 'else', 'for', 'while', 'import', 'from',
  'export', 'default', 'class', 'interface', 'type', 'async', 'await', 'def', 'in', 'not',
  'and', 'or', 'True', 'False', 'None', 'true', 'false', 'null', 'undefined', 'public',
  'private', 'fun', 'val', 'try', 'catch', 'throw', 'new', 'switch', 'case', 'break',
]);

const HighlightedCode: React.FC<{ code: string; language: string; isLightPaper: boolean }> = ({
  code,
  language,
  isLightPaper,
}) => {
  const tokens = useMemo(() => {
    const regex = /(\/\/[^\n]*|#[^\n]*|"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*'|\b\d+(?:\.\d+)?\b|\b[A-Za-z_]\w*\b)/g;
    const out: Array<{ text: string; cls: string }> = [];
    let lastIndex = 0;
    let match: RegExpExecArray | null;
    while ((match = regex.exec(code)) !== null) {
      if (match.index > lastIndex) {
        out.push({ text: code.slice(lastIndex, match.index), cls: '' });
      }
      const val = match[0];
      let cls = '';
      if (val.startsWith('//') || val.startsWith('#')) {
        cls = isLightPaper ? 'text-zinc-500 italic' : 'text-zinc-500 italic';
      } else if (val.startsWith('"') || val.startsWith("'")) {
        cls = isLightPaper ? 'text-emerald-700' : 'text-emerald-300';
      } else if (/^\d/.test(val)) {
        cls = isLightPaper ? 'text-amber-700' : 'text-amber-300';
      } else if (CODE_KEYWORDS.has(val)) {
        cls = isLightPaper ? 'text-indigo-700 font-semibold' : 'text-indigo-300 font-semibold';
      }
      out.push({ text: val, cls });
      lastIndex = regex.lastIndex;
    }
    if (lastIndex < code.length) {
      out.push({ text: code.slice(lastIndex), cls: '' });
    }
    return out;
  }, [code, isLightPaper]);

  return (
    <div
      className={`my-3 rounded-md overflow-x-auto border-l-2 ${
        isLightPaper
          ? 'bg-black/[0.04] border-zinc-400 text-zinc-800'
          : 'bg-white/[0.04] border-zinc-600 text-zinc-200'
      }`}
    >
      {language && (
        <div className="px-3 pt-1.5 text-[10px] font-mono uppercase tracking-wider opacity-50">
          {language}
        </div>
      )}
      <pre className="px-3 py-2 font-mono text-xs leading-relaxed whitespace-pre">
        {tokens.map((t, i) => (
          <span key={i} className={t.cls}>
            {t.text}
          </span>
        ))}
      </pre>
    </div>
  );
};

const ToggleBlock: React.FC<{
  title: string;
  body: string;
  isLightPaper: boolean;
  renderBody: (text: string) => React.ReactNode;
}> = ({ title, body, isLightPaper, renderBody }) => {
  const [open, setOpen] = useState(false);
  return (
    <div className="my-2.5">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        className={`flex items-center gap-1.5 text-left text-sm font-medium py-0.5 hover:opacity-90 transition-opacity ${
          isLightPaper ? 'text-zinc-900' : 'text-zinc-100'
        }`}
      >
        {open ? (
          <ChevronDown className="w-4 h-4 opacity-70 flex-shrink-0" />
        ) : (
          <ChevronRight className="w-4 h-4 opacity-70 flex-shrink-0" />
        )}
        <span>{title}</span>
      </button>
      {open && (
        <div
          className={`mt-1 ml-2 border-l-2 pl-3.5 py-0.5 ${
            isLightPaper ? 'border-zinc-300' : 'border-zinc-700'
          }`}
        >
          {renderBody(body)}
        </div>
      )}
    </div>
  );
};

const InlineClozePill: React.FC<{ answer: string; hint?: string; isLightPaper: boolean }> = ({
  answer,
  hint,
  isLightPaper,
}) => {
  const [revealed, setRevealed] = useState(false);
  return (
    <button
      type="button"
      onClick={() => setRevealed((v) => !v)}
      className={`inline-flex items-center px-1.5 py-0.5 mx-0.5 rounded-md font-medium text-xs align-baseline border transition-colors ${
        revealed
          ? isLightPaper
            ? 'bg-emerald-500/15 border-emerald-500/40 text-emerald-900'
            : 'bg-emerald-500/20 border-emerald-500/40 text-emerald-200'
          : isLightPaper
            ? 'bg-amber-500/20 border-amber-500/40 text-amber-900 hover:bg-amber-500/30'
            : 'bg-amber-500/20 border-amber-500/40 text-amber-200 hover:bg-amber-500/30'
      }`}
      title={revealed ? 'Click to hide cloze deletion' : 'Click to reveal cloze answer'}
    >
      {revealed ? answer : `[${hint || '...'}]`}
    </button>
  );
};

interface ParsedBlock {
  type:
    | 'math'
    | 'code'
    | 'toggle'
    | 'callout'
    | 'table'
    | 'web'
    | 'video'
    | 'image'
    | 'media-image'
    | 'media-audio'
    | 'transclusion'
    | 'toc'
    | 'breadcrumb'
    | 'line';
  raw: string;
  lineIndex: number;
  meta?: Record<string, string>;
  rows?: string[][];
}

function parseBlocks(content: string): ParsedBlock[] {
  const lines = (content || '').split('\n');
  const blocks: ParsedBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];
    const trimmed = line.trim();

    // 1. Block math $$...$$
    if (trimmed.startsWith('$$')) {
      if (trimmed.length > 4 && trimmed.endsWith('$$')) {
        blocks.push({ type: 'math', raw: trimmed.slice(2, -2), lineIndex: i });
        i++;
        continue;
      }
      const startIdx = i;
      const bodyLines: string[] = [];
      if (trimmed.length > 2) bodyLines.push(trimmed.slice(2));
      i++;
      while (i < lines.length && !lines[i].trim().endsWith('$$')) {
        bodyLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) {
        const endLine = lines[i].trim();
        if (endLine.length > 2) bodyLines.push(endLine.slice(0, -2));
        i++;
      }
      blocks.push({ type: 'math', raw: bodyLines.join('\n'), lineIndex: startIdx });
      continue;
    }

    // 2. Fenced code block ```lang
    if (trimmed.startsWith('```')) {
      const startIdx = i;
      const lang = trimmed.slice(3).trim();
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !lines[i].trim().startsWith('```')) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        type: 'code',
        raw: codeLines.join('\n'),
        lineIndex: startIdx,
        meta: { lang },
      });
      continue;
    }

    // 3. Collapsible toggle block :::toggle Title ... :::
    if (/^:::toggle\b/i.test(trimmed)) {
      const startIdx = i;
      const title = trimmed.replace(/^:::toggle\s*/i, '').trim() || 'Toggle';
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== ':::') {
        bodyLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        type: 'toggle',
        raw: bodyLines.join('\n'),
        lineIndex: startIdx,
        meta: { title },
      });
      continue;
    }

    // 4. Low-profile callout block :::callout [info|tip|warn] Title ... :::
    if (/^:::callout\b/i.test(trimmed)) {
      const startIdx = i;
      const rest = trimmed.replace(/^:::callout\s*/i, '').trim();
      const variantMatch = rest.match(/^(info|tip|warn)\b\s*(.*)$/i);
      const variant = variantMatch ? variantMatch[1].toLowerCase() : 'info';
      const title = variantMatch ? variantMatch[2].trim() : rest;
      const bodyLines: string[] = [];
      i++;
      while (i < lines.length && lines[i].trim() !== ':::') {
        bodyLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++;
      blocks.push({
        type: 'callout',
        raw: bodyLines.join('\n'),
        lineIndex: startIdx,
        meta: { variant, title },
      });
      continue;
    }

    // 5. Structured embed directives on their own line (supports full URLs and bare domains)
    const webMatch = trimmed.match(/^::web\[(.+)\]$/i) || trimmed.match(/^!\[web\]\(([^\s)]+)\)$/i);
    if (webMatch) {
      blocks.push({
        type: 'web',
        raw: trimmed,
        lineIndex: i,
        meta: { inside: webMatch[1] },
      });
      i++;
      continue;
    }

    const videoMatch = trimmed.match(/^::video\[(.+)\]$/i) || trimmed.match(/^!\[video\]\(([^\s)]+)\)$/i);
    if (videoMatch) {
      blocks.push({
        type: 'video',
        raw: trimmed,
        lineIndex: i,
        meta: { inside: videoMatch[1] },
      });
      i++;
      continue;
    }

    const imageMatch = trimmed.match(/^::image\[(.+)\]$/i);
    if (imageMatch) {
      blocks.push({
        type: 'image',
        raw: trimmed,
        lineIndex: i,
        meta: { inside: imageMatch[1] },
      });
      i++;
      continue;
    }

    // 5b. Offline IndexedDB Markdown Image or Audio:
    // ![image](media://<mediaId>), ![caption](studyfey-media://<mediaId>), or ![audio](media://<mediaId>)
    const mediaEmbedMatch = trimmed.match(
      /^!\[([^\]]*)\]\((?:studyfey-)?media:\/\/([a-zA-Z0-9_-]+)\)$/i
    );
    if (mediaEmbedMatch) {
      const rawAlt = (mediaEmbedMatch[1] || '').trim();
      const mediaId = mediaEmbedMatch[2];
      const audioAltMatch = rawAlt.match(/^audio(?:\s*[:|-]\s*(.*))?$/i);
      if (audioAltMatch || mediaId.toLowerCase().startsWith('aud-')) {
        const label = (audioAltMatch?.[1] || (audioAltMatch ? '' : rawAlt) || '').trim();
        blocks.push({
          type: 'media-audio',
          raw: trimmed,
          lineIndex: i,
          meta: { mediaId, label },
        });
      } else {
        blocks.push({
          type: 'media-image',
          raw: trimmed,
          lineIndex: i,
          meta: { alt: rawAlt || 'Attached image', mediaId },
        });
      }
      i++;
      continue;
    }

    // 5c. Offline IndexedDB Audio Note: [[audio:<mediaId>|Label]] or [audio:<mediaId>|Label]
    const mediaAudioMatch = trimmed.match(
      /^(?:\[\[audio:([a-zA-Z0-9_-]+)(?:\|([^\]]+))?\]\]|\[audio:([a-zA-Z0-9_-]+)(?:\|([^\]]+))?\])$/i
    );
    if (mediaAudioMatch) {
      const mediaId = mediaAudioMatch[1] || mediaAudioMatch[3];
      const label = (mediaAudioMatch[2] || mediaAudioMatch[4] || '').trim();
      blocks.push({
        type: 'media-audio',
        raw: trimmed,
        lineIndex: i,
        meta: { mediaId, label },
      });
      i++;
      continue;
    }

    // 6. Standalone note/section/block transclusion ![[Note#Heading]]
    const transclusionMatch = trimmed.match(/^!\[\[([^\[\]\n]+)\]\]$/);
    if (transclusionMatch) {
      blocks.push({
        type: 'transclusion',
        raw: transclusionMatch[1].trim(),
        lineIndex: i,
      });
      i++;
      continue;
    }

    // 7. Auto Table of Contents & Breadcrumb directives
    if (trimmed === '::toc') {
      blocks.push({ type: 'toc', raw: trimmed, lineIndex: i });
      i++;
      continue;
    }
    if (trimmed === '::breadcrumb') {
      blocks.push({ type: 'breadcrumb', raw: trimmed, lineIndex: i });
      i++;
      continue;
    }

    // 8. Markdown table (header | --- | rows)
    if (
      trimmed.startsWith('|') &&
      trimmed.endsWith('|') &&
      i + 1 < lines.length &&
      /^\|[\s:-]+(?:\|[\s:-]+)*\|$/.test(lines[i + 1].trim())
    ) {
      const startIdx = i;
      const parseRow = (rowStr: string) =>
        rowStr
          .trim()
          .slice(1, -1)
          .split('|')
          .map((cell) => cell.trim());
      const rows: string[][] = [parseRow(lines[i])];
      i += 2; // skip header + separator
      while (i < lines.length && lines[i].trim().startsWith('|') && lines[i].trim().endsWith('|')) {
        rows.push(parseRow(lines[i]));
        i++;
      }
      blocks.push({ type: 'table', raw: '', lineIndex: startIdx, rows });
      continue;
    }

    blocks.push({ type: 'line', raw: line, lineIndex: i });
    i++;
  }

  return blocks;
}

export const RichNoteRenderer: React.FC<RichNoteRendererProps> = ({
  content,
  currentNote = undefined,
  allNotes = [],
  folderName,
  paperTheme = 'dark',
  depth = 0,
  visitedChain,
  className = '',
  onJumpToNote,
  onUpdateCurrentNoteContent,
  onUpdateOtherNote,
  onPinTimestamp,
}) => {
  const isLightPaper = paperTheme === 'light' || paperTheme === 'sepia';
  const isSepiaPaper = paperTheme === 'sepia';
  const noteId = currentNote?.id ?? 'standalone';
  const noteTitle = currentNote?.title ?? 'Note';

  const chain = useMemo(
    () => visitedChain ?? [`${noteId}#*`],
    [visitedChain, noteId]
  );

  const blocks = useMemo(() => parseBlocks(content || ''), [content]);
  const headings = useMemo(() => extractHeadings(content || ''), [content]);

  const handleToggleTodoLine = (lineIndex: number) => {
    if (!onUpdateCurrentNoteContent || depth > 0) return;
    const lines = (content || '').split('\n');
    const line = lines[lineIndex];
    if (typeof line !== 'string') return;
    if (/^(\s*[-*]\s+)\[ \](\s+.*)$/.test(line)) {
      lines[lineIndex] = line.replace(/^(\s*[-*]\s+)\[ \](\s+.*)$/, '$1[x]$2');
      onUpdateCurrentNoteContent(lines.join('\n'));
    } else if (/^(\s*[-*]\s+)\[[xX]\](\s+.*)$/.test(line)) {
      lines[lineIndex] = line.replace(/^(\s*[-*]\s+)\[[xX]\](\s+.*)$/, '$1[ ]$2');
      onUpdateCurrentNoteContent(lines.join('\n'));
    }
  };

  /**
   * Toggles a specific `[ ]` / `[x]` checkbox inside a Markdown table cell in-place.
   * Preserves all raw whitespace and pipe padding so column alignment never shifts.
   */
  const handleToggleTableCellCheckbox = (
    lineIndex: number,
    cellIndex: number,
    checkboxOccurrenceIndex: number
  ) => {
    if (!onUpdateCurrentNoteContent || depth > 0) return;
    const lines = (content || '').split('\n');
    const rawLine = lines[lineIndex];
    if (typeof rawLine !== 'string') return;

    const firstPipe = rawLine.indexOf('|');
    const lastPipe = rawLine.lastIndexOf('|');
    if (firstPipe === -1 || lastPipe <= firstPipe) return;

    const leading = rawLine.slice(0, firstPipe + 1);
    const trailing = rawLine.slice(lastPipe);
    const rawCells = rawLine.slice(firstPipe + 1, lastPipe).split('|');
    if (cellIndex < 0 || cellIndex >= rawCells.length) return;

    let occurrence = 0;
    let changed = false;
    rawCells[cellIndex] = rawCells[cellIndex].replace(/\[([ xX])\]/g, (match, mark: string) => {
      const idx = occurrence++;
      if (idx !== checkboxOccurrenceIndex) return match;
      changed = true;
      return mark.toLowerCase() === 'x' ? '[ ]' : '[x]';
    });

    if (!changed) return;
    lines[lineIndex] = `${leading}${rawCells.join('|')}${trailing}`;
    onUpdateCurrentNoteContent(lines.join('\n'));
  };

  const handleReplaceDirective = (oldDirective: string, newDirective: string) => {
    if (!onUpdateCurrentNoteContent || depth > 0) return;
    if (!content.includes(oldDirective)) return;
    onUpdateCurrentNoteContent(content.replace(oldDirective, newDirective));
  };

  const textPrimary = isLightPaper
    ? isSepiaPaper
      ? 'text-[#2B2216]'
      : 'text-zinc-900'
    : 'text-zinc-100';

  const textBody = isLightPaper
    ? isSepiaPaper
      ? 'text-[#3A2F20]'
      : 'text-zinc-800'
    : 'text-zinc-300';

  const textMuted = isLightPaper
    ? isSepiaPaper
      ? 'text-[#6E5C46]'
      : 'text-zinc-500'
    : 'text-zinc-400';

  const borderSubtle = isLightPaper
    ? isSepiaPaper
      ? 'border-[#D8C7A8]'
      : 'border-zinc-200'
    : 'border-zinc-800';

  const renderInline = (rawText: string): React.ReactNode => {
    // Strip trailing ^block-id marker from display while keeping it in source
    const cleaned = rawText.replace(/\s+\^[a-zA-Z0-9_-]{2,32}\s*$/, '');

    // Split inline math $...$ first
    const mathParts = cleaned.split(/(\$[^\$\n]+?\$)/g);
    return mathParts.map((part, mIdx) => {
      if (part.startsWith('$') && part.endsWith('$') && part.length >= 2) {
        return <MathView key={`m-${mIdx}`} math={part.slice(1, -1)} block={false} />;
      }

      // Rich inline tokens: cloze deletions, highlights, wikilinks, timestamp chips, markdown links, bold, italic, code
      const tokenRegex =
        /(\{\{c\d+::[^}\n]+\}\}|==(?:red|blue|green|yellow|purple):[^=\n]+==|\[\[[^\[\]\n]+\]\]|\[\d{1,2}:\d{2}(?::\d{2})?\]|\[[^\]\n]+\]\(https?:\/\/[^\s)]+\)|\*\*[^*\n]+\*\*|\*[^*\n]+\*|`[^`\n]+`)/g;
      const tokens = part.split(tokenRegex);

      return (
        <React.Fragment key={`t-${mIdx}`}>
          {tokens.map((tok, tIdx) => {
            if (!tok) return null;

            // Inline Cloze Deletion {{c1::answer}} or {{c1::answer::hint}}
            const clozeMatch = tok.match(/^\{\{c\d+::([^:}]+)(?:::([^}]+))?\}\}$/);
            if (clozeMatch) {
              return (
                <InlineClozePill
                  key={tIdx}
                  answer={clozeMatch[1].trim()}
                  hint={clozeMatch[2]?.trim()}
                  isLightPaper={isLightPaper}
                />
              );
            }

            // Color highlight ==color:text==
            const hlMatch = tok.match(/^==(red|blue|green|yellow|purple):(.+)==$/);
            if (hlMatch) {
              const palette = HIGHLIGHT_CLASSES[hlMatch[1]];
              return (
                <mark
                  key={tIdx}
                  className={isLightPaper ? palette.light : palette.dark}
                >
                  {hlMatch[2]}
                </mark>
              );
            }

            // WikiLink [[Note]] or [[Note#Heading]] (or inline [[audio:<mediaId>|label]])
            const wikiMatch = tok.match(/^\[\[([^\[\]\n]+)\]\]$/);
            if (wikiMatch) {
              const refText = wikiMatch[1].trim();
              const inlineAudioMatch = refText.match(/^audio:([a-zA-Z0-9_-]+)(?:\|(.+))?$/i);
              if (inlineAudioMatch) {
                return (
                  <span key={tIdx} className="block my-1.5">
                    <InlineAudioPlayer
                      mediaId={inlineAudioMatch[1]}
                      label={inlineAudioMatch[2]?.trim()}
                      compact
                      isLightPaper={isLightPaper}
                    />
                  </span>
                );
              }
              const parsedRef = parseWikiReference(refText);
              const target = findNoteByTitle(allNotes, parsedRef.noteTitle);
              return (
                <button
                  key={tIdx}
                  type="button"
                  onClick={() => {
                    if (target && onJumpToNote) {
                      onJumpToNote(target.id, parsedRef.heading);
                    }
                  }}
                  className={`inline-flex items-center gap-0.5 font-medium underline decoration-dotted underline-offset-2 transition-colors ${
                    target
                      ? 'text-brand-400 hover:text-brand-300'
                      : 'text-amber-400/80 cursor-default'
                  }`}
                  title={target ? `Open ${target.title}` : `Note "${parsedRef.noteTitle}" not found`}
                >
                  {refText}
                </button>
              );
            }

            // Clickable video timestamp seek chip [03:42]
            const tsMatch = tok.match(/^\[(\d{1,2}:\d{2}(?::\d{2})?)\]$/);
            if (tsMatch) {
              const secs = parseTimestampToSeconds(tsMatch[1]);
              if (secs !== null) {
                return (
                  <button
                    key={tIdx}
                    type="button"
                    onClick={() => dispatchVideoSeekEvent(secs, tsMatch[1])}
                    className={`inline-flex items-center gap-1 mx-0.5 px-1.5 py-0.5 rounded-full font-mono text-[11px] font-medium align-middle transition-colors ${
                      isLightPaper
                        ? 'bg-brand-500/15 text-brand-700 hover:bg-brand-500/25'
                        : 'bg-brand-500/20 text-brand-300 hover:bg-brand-500/35'
                    }`}
                    title={`Seek embedded video to ${tsMatch[1]}`}
                  >
                    <Clock className="w-2.5 h-2.5" />
                    {tsMatch[1]}
                  </button>
                );
              }
            }

            // Safe Markdown external link [Label](https://...)
            const linkMatch = tok.match(/^\[([^\]\n]+)\]\((https?:\/\/[^\s)]+)\)$/);
            if (linkMatch) {
              const safeHref = sanitizeHttpUrl(linkMatch[2]);
              if (safeHref) {
                return (
                  <a
                    key={tIdx}
                    href={safeHref}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-brand-400 underline underline-offset-2 hover:text-brand-300"
                  >
                    {linkMatch[1]}
                  </a>
                );
              }
            }

            // Bold
            if (tok.startsWith('**') && tok.endsWith('**') && tok.length > 4) {
              return (
                <strong key={tIdx} className={`font-semibold ${textPrimary}`}>
                  {tok.slice(2, -2)}
                </strong>
              );
            }

            // Italic
            if (tok.startsWith('*') && tok.endsWith('*') && tok.length > 2) {
              return (
                <em key={tIdx} className="italic">
                  {tok.slice(1, -1)}
                </em>
              );
            }

            // Inline code
            if (tok.startsWith('`') && tok.endsWith('`') && tok.length > 2) {
              return (
                <code
                  key={tIdx}
                  className={`px-1.5 py-0.5 rounded font-mono text-xs ${
                    isLightPaper
                      ? 'bg-black/[0.06] text-indigo-700'
                      : 'bg-white/[0.08] text-brand-300'
                  }`}
                >
                  {tok.slice(1, -1)}
                </code>
              );
            }

            return <span key={tIdx}>{tok}</span>;
          })}
        </React.Fragment>
      );
    });
  };

  return (
    <div className={`max-w-none ${textBody} ${className}`}>
      {blocks.map((blk, idx) => {
        if (blk.type === 'math') {
          return <MathView key={idx} math={blk.raw} block={true} />;
        }

        if (blk.type === 'code') {
          return (
            <HighlightedCode
              key={idx}
              code={blk.raw}
              language={blk.meta?.lang || ''}
              isLightPaper={isLightPaper}
            />
          );
        }

        if (blk.type === 'toggle') {
          return (
            <ToggleBlock
              key={idx}
              title={blk.meta?.title || 'Toggle'}
              body={blk.raw}
              isLightPaper={isLightPaper}
              renderBody={(body) => (
                <RichNoteRenderer
                  content={body}
                  currentNote={currentNote}
                  allNotes={allNotes}
                  folderName={folderName}
                  paperTheme={paperTheme}
                  depth={depth + 1}
                  visitedChain={chain}
                  onJumpToNote={onJumpToNote}
                  onUpdateOtherNote={onUpdateOtherNote}
                />
              )}
            />
          );
        }

        if (blk.type === 'callout') {
          const variant = blk.meta?.variant || 'info';
          const Icon =
            variant === 'warn'
              ? AlertTriangle
              : variant === 'tip'
                ? Lightbulb
                : Info;
          const accentColor =
            variant === 'warn'
              ? 'border-amber-500/70 text-amber-400'
              : variant === 'tip'
                ? 'border-emerald-500/70 text-emerald-400'
                : 'border-brand-500/70 text-brand-400';

          return (
            <div
              key={idx}
              className={`my-3 border-l-2 pl-3.5 py-1.5 rounded-r ${accentColor.split(' ')[0]} ${
                isLightPaper ? 'bg-black/[0.025]' : 'bg-white/[0.025]'
              }`}
            >
              <div className={`flex items-center gap-1.5 text-xs font-semibold mb-1 ${accentColor.split(' ')[1]}`}>
                <Icon className="w-3.5 h-3.5" />
                <span>{blk.meta?.title || variant.toUpperCase()}</span>
              </div>
              <RichNoteRenderer
                content={blk.raw}
                currentNote={currentNote}
                allNotes={allNotes}
                folderName={folderName}
                paperTheme={paperTheme}
                depth={depth + 1}
                visitedChain={chain}
                onJumpToNote={onJumpToNote}
                onUpdateOtherNote={onUpdateOtherNote}
              />
            </div>
          );
        }

        if (blk.type === 'web') {
          const parsed = parseEmbedDirective(blk.meta?.inside || '');
          return (
            <EmbedBlockRenderer
              key={idx}
              kind="web"
              source={parsed.primary}
              offlineAssetId={parsed.params.offline}
              title={parsed.params.title}
              rawDirective={blk.raw}
              isLightPaper={isLightPaper}
              isSepiaPaper={isSepiaPaper}
              onReplaceDirective={depth === 0 ? handleReplaceDirective : undefined}
            />
          );
        }

        if (blk.type === 'video') {
          const parsed = parseEmbedDirective(blk.meta?.inside || '');
          return (
            <EmbedBlockRenderer
              key={idx}
              kind="video"
              source={parsed.primary}
              offlineAssetId={parsed.params.asset}
              title={parsed.params.title}
              rawDirective={blk.raw}
              isLightPaper={isLightPaper}
              isSepiaPaper={isSepiaPaper}
              onPinTimestamp={depth === 0 ? onPinTimestamp : undefined}
              onReplaceDirective={depth === 0 ? handleReplaceDirective : undefined}
            />
          );
        }

        if (blk.type === 'image') {
          const parsed = parseEmbedDirective(blk.meta?.inside || '');
          const assetId = parsed.params.asset || parsed.primary;
          return (
            <BlendedImageEmbed
              key={idx}
              assetId={assetId}
              alt={parsed.params.alt}
              isLightPaper={isLightPaper}
            />
          );
        }

        if (blk.type === 'media-image' && blk.meta?.mediaId) {
          return (
            <InlineMediaImage
              key={idx}
              mediaId={blk.meta.mediaId}
              alt={blk.meta.alt}
              isLightPaper={isLightPaper}
            />
          );
        }

        if (blk.type === 'media-audio' && blk.meta?.mediaId) {
          return (
            <InlineAudioPlayer
              key={idx}
              mediaId={blk.meta.mediaId}
              label={blk.meta.label || undefined}
              isLightPaper={isLightPaper}
            />
          );
        }

        if (blk.type === 'transclusion') {
          return (
            <BlendedNoteTransclusion
              key={idx}
              rawRef={blk.raw}
              allNotes={allNotes}
              depth={depth}
              visitedChain={chain}
              isLightPaper={isLightPaper}
              isSepiaPaper={isSepiaPaper}
              onJumpToNote={onJumpToNote}
              onUpdateOtherNote={onUpdateOtherNote}
              renderNestedContent={(nestedContent, ownerNote, nextDepth, nextVisited) => (
                <RichNoteRenderer
                  content={nestedContent}
                  currentNote={ownerNote}
                  allNotes={allNotes}
                  paperTheme={paperTheme}
                  depth={nextDepth}
                  visitedChain={nextVisited}
                  onJumpToNote={onJumpToNote}
                  onUpdateOtherNote={onUpdateOtherNote}
                />
              )}
            />
          );
        }

        if (blk.type === 'toc') {
          return (
            <nav
              key={idx}
              className={`my-3 border-l-2 pl-3 py-1 text-xs ${borderSubtle}`}
              aria-label="Table of Contents"
            >
              <div className={`font-semibold uppercase tracking-wider text-[10px] mb-1.5 ${textMuted}`}>
                Table of Contents
              </div>
              {headings.length === 0 ? (
                <div className={`italic ${textMuted}`}>Add # headings to populate table of contents.</div>
              ) : (
                <ul className="space-y-1">
                  {headings.map((h, hIdx) => (
                    <li
                      key={`${h.slug}-${hIdx}`}
                      style={{ paddingLeft: `${(h.level - 1) * 12}px` }}
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const el = document.getElementById(`heading-${noteId}-${h.slug}`);
                          el?.scrollIntoView({ behavior: 'smooth', block: 'start' });
                        }}
                        className="text-left hover:text-brand-400 transition-colors"
                      >
                        {h.text}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </nav>
          );
        }

        if (blk.type === 'breadcrumb') {
          return (
            <div
              key={idx}
              className={`my-2 flex items-center gap-1.5 text-xs ${textMuted}`}
            >
              <FolderOpen className="w-3.5 h-3.5" />
              <span>{folderName || 'Vault'}</span>
              <span>/</span>
              <FileText className="w-3.5 h-3.5" />
              <span className={`font-medium ${textPrimary}`}>{noteTitle}</span>
            </div>
          );
        }

        if (blk.type === 'table' && blk.rows && blk.rows.length > 0) {
          const [headerRow, ...bodyRows] = blk.rows;
          const isInteractive = depth === 0 && Boolean(onUpdateCurrentNoteContent);

          const renderTableCell = (cellText: string, rowLineIndex: number, cellIndex: number) => {
            if (!/\[[ xX]\]/.test(cellText)) {
              return renderInline(cellText);
            }
            const trimmedCell = cellText.trim();
            // Standalone checkbox cell (e.g. `| Habit | [ ] | [x] |`)
            const soloMatch = trimmedCell.match(/^\[([ xX])\]$/);
            if (soloMatch) {
              const checked = soloMatch[1].toLowerCase() === 'x';
              return (
                <div className="flex items-center justify-center">
                  <button
                    type="button"
                    onClick={() => handleToggleTableCellCheckbox(rowLineIndex, cellIndex, 0)}
                    disabled={!isInteractive}
                    aria-label={checked ? 'Mark cell incomplete' : 'Mark cell complete'}
                    aria-pressed={checked}
                    className={`w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-colors ${
                      checked
                        ? 'bg-brand-500 border-brand-500 text-white'
                        : isLightPaper
                          ? 'border-zinc-400 hover:border-brand-500'
                          : 'border-zinc-600 hover:border-brand-400'
                    }`}
                  >
                    {checked && <span className="text-[10px] font-bold leading-none">✓</span>}
                  </button>
                </div>
              );
            }

            // Mixed checkbox + text cell (e.g. `| [ ] Read Ch. 4 |` or `| [ ] Mon [x] Tue |`)
            const parts = cellText.split(/(\[[ xX]\])/g);
            const checkboxTokens = parts.filter((p) => /^\[[ xX]\]$/.test(p));
            const singleLeadingChecked =
              checkboxTokens.length === 1 &&
              /^\s*\[[xX]\]\s+/.test(cellText);

            let cbOccurrence = 0;
            return (
              <span className="inline-flex flex-wrap items-center gap-1.5 align-middle">
                {parts.map((part, pIdx) => {
                  const cbMatch = part.match(/^\[([ xX])\]$/);
                  if (cbMatch) {
                    const checked = cbMatch[1].toLowerCase() === 'x';
                    const thisOccurrence = cbOccurrence++;
                    return (
                      <button
                        key={pIdx}
                        type="button"
                        onClick={() =>
                          handleToggleTableCellCheckbox(rowLineIndex, cellIndex, thisOccurrence)
                        }
                        disabled={!isInteractive}
                        aria-label={checked ? 'Mark cell item incomplete' : 'Mark cell item complete'}
                        aria-pressed={checked}
                        className={`w-4 h-4 rounded border inline-flex items-center justify-center flex-shrink-0 transition-colors ${
                          checked
                            ? 'bg-brand-500 border-brand-500 text-white'
                            : isLightPaper
                              ? 'border-zinc-400 hover:border-brand-500'
                              : 'border-zinc-600 hover:border-brand-400'
                        }`}
                      >
                        {checked && <span className="text-[10px] font-bold leading-none">✓</span>}
                      </button>
                    );
                  }
                  if (!part) return null;
                  return (
                    <span
                      key={pIdx}
                      className={singleLeadingChecked ? 'line-through opacity-55' : ''}
                    >
                      {renderInline(part)}
                    </span>
                  );
                })}
              </span>
            );
          };

          return (
            <div key={idx} className="my-3 overflow-x-auto">
              <table className={`w-full text-xs border-collapse border ${borderSubtle}`}>
                <thead>
                  <tr className={isLightPaper ? 'bg-black/[0.04]' : 'bg-white/[0.04]'}>
                    {headerRow.map((cell, cIdx) => (
                      <th
                        key={cIdx}
                        className={`text-left font-semibold px-2.5 py-1.5 border ${borderSubtle} ${textPrimary}`}
                      >
                        {renderTableCell(cell, blk.lineIndex, cIdx)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {bodyRows.map((row, rIdx) => {
                    const rowLineIndex = blk.lineIndex + 2 + rIdx;
                    return (
                      <tr key={rIdx}>
                        {row.map((cell, cIdx) => (
                          <td
                            key={cIdx}
                            className={`px-2.5 py-1.5 border ${borderSubtle}`}
                          >
                            {renderTableCell(cell, rowLineIndex, cIdx)}
                          </td>
                        ))}
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          );
        }

        // Standard Markdown line rendering
        const line = blk.raw;
        const trimmed = line.trim();
        if (!trimmed) {
          return <div key={idx} className="h-2.5" />;
        }

        // Headings with anchor IDs for ::toc jump links
        if (line.startsWith('### ')) {
          const hText = line.slice(4);
          return (
            <h3
              key={idx}
              dir="auto"
              id={`heading-${noteId}-${slugifyHeading(hText)}`}
              className={`text-base font-bold mt-4 mb-1.5 ${
                isLightPaper ? 'text-indigo-900' : 'text-brand-300'
              }`}
            >
              {renderInline(hText)}
            </h3>
          );
        }
        if (line.startsWith('## ')) {
          const hText = line.slice(3);
          return (
            <h2
              key={idx}
              dir="auto"
              id={`heading-${noteId}-${slugifyHeading(hText)}`}
              className={`text-lg font-bold mt-5 mb-2 border-b pb-1 ${borderSubtle} ${
                isLightPaper ? 'text-zinc-900' : 'text-accent-300'
              }`}
            >
              {renderInline(hText)}
            </h2>
          );
        }
        if (line.startsWith('# ')) {
          const hText = line.slice(2);
          return (
            <h1
              key={idx}
              dir="auto"
              id={`heading-${noteId}-${slugifyHeading(hText)}`}
              className={`text-2xl font-extrabold mt-5 mb-2.5 ${textPrimary}`}
            >
              {renderInline(hText)}
            </h1>
          );
        }

        // Divider
        if (trimmed === '---' || trimmed === '***') {
          return <hr key={idx} className={`my-4 border-t ${borderSubtle}`} />;
        }

        // Interactive To-Do checkbox: - [ ] Task or - [x] Task
        const todoMatch = line.match(/^(\s*)[-*]\s+\[([ xX])\]\s+(.*)$/);
        if (todoMatch) {
          const checked = todoMatch[2].toLowerCase() === 'x';
          return (
            <div key={idx} dir="auto" className="flex items-start gap-2 my-1 pl-1">
              <button
                type="button"
                onClick={() => handleToggleTodoLine(blk.lineIndex)}
                disabled={depth > 0 || !onUpdateCurrentNoteContent}
                aria-label={checked ? 'Mark incomplete' : 'Mark complete'}
                className={`mt-0.5 w-4 h-4 rounded border flex items-center justify-center flex-shrink-0 transition-colors ${
                  checked
                    ? 'bg-brand-500 border-brand-500 text-white'
                    : isLightPaper
                      ? 'border-zinc-400 hover:border-brand-500'
                      : 'border-zinc-600 hover:border-brand-400'
                }`}
              >
                {checked && <span className="text-[10px] font-bold leading-none">✓</span>}
              </button>
              <div dir="auto" className={`text-sm leading-relaxed flex-1 ${checked ? 'line-through opacity-55' : ''}`}>
                {renderInline(todoMatch[3])}
              </div>
            </div>
          );
        }

        // Blockquote
        if (line.startsWith('> ')) {
          return (
            <blockquote
              key={idx}
              dir="auto"
              className={`border-s-2 ps-3 my-2 italic text-sm ${
                isLightPaper
                  ? 'border-brand-500/70 text-zinc-600'
                  : 'border-brand-400/70 text-zinc-400'
              }`}
            >
              {renderInline(line.slice(2))}
            </blockquote>
          );
        }

        // Bullet list
        if (line.startsWith('- ') || line.startsWith('* ')) {
          return (
            <div key={idx} dir="auto" className="flex items-start gap-2 my-1 ps-2 text-sm leading-relaxed">
              <span className="mt-2 h-1.5 w-1.5 rounded-full bg-brand-400 flex-shrink-0" />
              <div dir="auto" className="flex-1">{renderInline(line.slice(2))}</div>
            </div>
          );
        }

        // Numbered list
        const numMatch = line.match(/^(\d+)\.\s+(.*)$/);
        if (numMatch) {
          return (
            <div key={idx} dir="auto" className="flex items-start gap-2 my-1 ps-2 text-sm leading-relaxed">
              <span className="text-brand-400 font-mono text-xs mt-0.5 font-semibold flex-shrink-0">
                {numMatch[1]}.
              </span>
              <div dir="auto" className="flex-1">{renderInline(numMatch[2])}</div>
            </div>
          );
        }

        // Paragraph
        return (
          <p key={idx} dir="auto" className="my-1.5 leading-relaxed text-sm">
            {renderInline(line)}
          </p>
        );
      })}
    </div>
  );
};
