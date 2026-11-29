import React, { useEffect, useMemo, useRef } from 'react';
import { FileText, Hash, Pilcrow } from 'lucide-react';
import { Note } from '../types';
import { extractBlocks, extractHeadings, findNoteByTitle } from '../utils/transclusion';

export interface WikiAutocompleteItem {
  id: string;
  label: string;
  subtitle: string;
  kind: 'note' | 'heading' | 'block';
  insertValue: string;
  /** Only populated when selecting a block that needs a generated ^block-id */
  targetNoteId?: string;
  targetLineIndex?: number;
  existingBlockId?: string;
}

export function buildWikiAutocompleteItems(
  notes: Note[],
  rawQuery: string,
  currentNoteId?: string
): WikiAutocompleteItem[] {
  const query = rawQuery.trim();
  const hashIdx = query.indexOf('#');

  // Heading or Block mode: `Note Title#...` or `Note Title#^...`
  if (hashIdx !== -1) {
    const notePart = query.slice(0, hashIdx).trim();
    const fragPart = query.slice(hashIdx + 1).trim();
    const targetNote =
      (notePart ? findNoteByTitle(notes, notePart) : notes.find((n) => n.id === currentNoteId)) ||
      null;

    if (!targetNote) return [];

    // Block picker: `#^...`
    if (fragPart.startsWith('^')) {
      const needle = fragPart.slice(1).toLowerCase();
      const blocks = extractBlocks(targetNote.content || '');
      return blocks
        .filter(
          (b) =>
            !needle ||
            b.text.toLowerCase().includes(needle) ||
            (b.blockId && b.blockId.toLowerCase().includes(needle))
        )
        .slice(0, 12)
        .map((b) => ({
          id: `blk-${targetNote.id}-${b.lineIndex}`,
          label: b.text,
          subtitle: b.blockId ? `${targetNote.title} › ^${b.blockId}` : `${targetNote.title} › Auto-generate ^block-id`,
          kind: 'block' as const,
          insertValue: b.blockId ? `${targetNote.title}#^${b.blockId}` : `${targetNote.title}#^`,
          targetNoteId: targetNote.id,
          targetLineIndex: b.lineIndex,
          existingBlockId: b.blockId,
        }));
    }

    // Heading picker: `#...`
    const needle = fragPart.toLowerCase();
    const headings = extractHeadings(targetNote.content || '');
    const results: WikiAutocompleteItem[] = headings
      .filter((h) => !needle || h.text.toLowerCase().includes(needle))
      .slice(0, 14)
      .map((h) => ({
        id: `hd-${targetNote.id}-${h.lineIndex}`,
        label: h.text,
        subtitle: `${targetNote.title} › H${h.level}`,
        kind: 'heading' as const,
        insertValue: `${targetNote.title}#${h.text}`,
      }));

    if (results.length === 0) {
      // Offer blocks fallback if note has no headings
      const blocks = extractBlocks(targetNote.content || '').slice(0, 6);
      return blocks.map((b) => ({
        id: `blk-${targetNote.id}-${b.lineIndex}`,
        label: b.text,
        subtitle: `${targetNote.title} › Block`,
        kind: 'block' as const,
        insertValue: b.blockId ? `${targetNote.title}#^${b.blockId}` : `${targetNote.title}#^`,
        targetNoteId: targetNote.id,
        targetLineIndex: b.lineIndex,
        existingBlockId: b.blockId,
      }));
    }
    return results;
  }

  // Note mode
  const needle = query.toLowerCase();
  return notes
    .filter((n) => !needle || n.title.toLowerCase().includes(needle))
    .slice(0, 14)
    .map((n) => {
      const headingCount = extractHeadings(n.content || '').length;
      return {
        id: `note-${n.id}`,
        label: n.title,
        subtitle:
          headingCount > 0
            ? `${headingCount} heading${headingCount === 1 ? '' : 's'} — type # for section or #^ for block`
            : 'Type #^ to pick a specific block',
        kind: 'note' as const,
        insertValue: n.title,
      };
    });
}

interface WikiLinkAutocompleteProps {
  isEmbed: boolean;
  query: string;
  notes: Note[];
  currentNoteId?: string;
  selectedIndex: number;
  onSelect: (item: WikiAutocompleteItem) => void;
  onHoverIndex: (index: number) => void;
  onClose: () => void;
}

export const WikiLinkAutocomplete: React.FC<WikiLinkAutocompleteProps> = ({
  isEmbed,
  query,
  notes,
  currentNoteId,
  selectedIndex,
  onSelect,
  onHoverIndex,
  onClose,
}) => {
  const items = useMemo(
    () => buildWikiAutocompleteItems(notes, query, currentNoteId),
    [notes, query, currentNoteId]
  );
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-wiki-idx="${selectedIndex}"]`);
    el?.scrollIntoView({ block: 'nearest' });
  }, [selectedIndex]);

  return (
    <div
      className="absolute left-3 bottom-3 z-40 w-[350px] max-w-[calc(100%-24px)] rounded-xl border border-oled-border bg-oled-panel shadow-2xl overflow-hidden"
      data-testid="wikilink_autocomplete"
    >
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-oled-border bg-oled-card/70 text-[11px] text-oled-muted">
        <span>
          {isEmbed ? 'Embed Note / #Heading / #^Block' : 'Link Note / #Heading'}
          {query ? <span className="ml-1.5 font-mono text-brand-400">{query}</span> : ''}
        </span>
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

      <div ref={listRef} className="max-h-[240px] overflow-y-auto p-1.5 space-y-0.5">
        {items.length === 0 ? (
          <div className="px-3 py-4 text-center text-xs text-oled-muted">
            No matching notes, headings, or blocks.
          </div>
        ) : (
          items.map((item, idx) => {
            const active = idx === selectedIndex;
            return (
              <button
                key={item.id}
                type="button"
                data-wiki-idx={idx}
                onMouseEnter={() => onHoverIndex(idx)}
                onPointerDown={(e) => {
                  e.preventDefault();
                  onSelect(item);
                }}
                className={`w-full flex items-center gap-2.5 px-2.5 py-2 rounded-lg text-left transition-colors ${
                  active ? 'bg-brand-500/20 text-white' : 'text-zinc-300 hover:bg-oled-hover'
                }`}
              >
                <span className="w-6 h-6 rounded-md bg-oled-card border border-oled-border/60 flex items-center justify-center flex-shrink-0">
                  {item.kind === 'heading' ? (
                    <Hash className="w-3.5 h-3.5 text-brand-400" />
                  ) : item.kind === 'block' ? (
                    <Pilcrow className="w-3.5 h-3.5 text-emerald-400" />
                  ) : (
                    <FileText className="w-3.5 h-3.5 text-sky-400" />
                  )}
                </span>
                <div className="min-w-0 flex-1">
                  <div className="text-xs font-medium truncate">{item.label}</div>
                  <div className="text-[10px] text-oled-muted truncate">{item.subtitle}</div>
                </div>
              </button>
            );
          })
        )}
      </div>
    </div>
  );
};
