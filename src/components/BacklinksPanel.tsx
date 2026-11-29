import React, { useMemo, useState } from 'react';
import { ArrowDownLeft, ArrowUpRight, ChevronDown, ChevronUp, Link2 } from 'lucide-react';
import { Note } from '../types';
import { computeBacklinksAndOutgoing } from '../utils/transclusion';

interface BacklinksPanelProps {
  currentNote: Note;
  allNotes: Note[];
  isLightPaper: boolean;
  isSepiaPaper?: boolean;
  onJumpToNote: (noteId: string) => void;
}

export const BacklinksPanel: React.FC<BacklinksPanelProps> = ({
  currentNote,
  allNotes,
  isLightPaper,
  isSepiaPaper = false,
  onJumpToNote,
}) => {
  const [expanded, setExpanded] = useState(false);

  const summary = useMemo(
    () => computeBacklinksAndOutgoing(currentNote, allNotes),
    [currentNote, allNotes]
  );

  const totalCount =
    summary.backlinks.length + summary.outgoingEmbeds.length + summary.outgoingLinks.length;

  const mutedText = isLightPaper
    ? isSepiaPaper
      ? 'text-[#6E5C46]'
      : 'text-zinc-500'
    : 'text-zinc-400';

  const borderSubtle = isLightPaper
    ? isSepiaPaper
      ? 'border-[#D8C7A8]'
      : 'border-zinc-200'
    : 'border-zinc-800';

  const chipBg = isLightPaper
    ? isSepiaPaper
      ? 'bg-[#EFE4CC]/80 hover:bg-[#E7D8B8] text-[#3B2E1E]'
      : 'bg-zinc-100 hover:bg-zinc-200/80 text-zinc-700'
    : 'bg-white/[0.04] hover:bg-white/[0.08] text-zinc-300';

  return (
    <div className={`mt-8 pt-3 border-t ${borderSubtle}`} data-testid="backlinks_panel">
      <button
        type="button"
        onClick={() => setExpanded((v) => !v)}
        className={`inline-flex items-center gap-2 rounded-full px-3 py-1 text-[11px] font-medium transition-colors ${chipBg}`}
      >
        <Link2 className="w-3 h-3 text-brand-400" />
        <span>
          Backlinks ({summary.backlinks.length}) · Outgoing Embeds ({summary.outgoingEmbeds.length})
          {summary.outgoingLinks.length > 0 ? ` · Links (${summary.outgoingLinks.length})` : ''}
        </span>
        {expanded ? (
          <ChevronUp className="w-3 h-3 opacity-70" />
        ) : (
          <ChevronDown className="w-3 h-3 opacity-70" />
        )}
      </button>

      {expanded && (
        <div className="mt-3 grid grid-cols-1 sm:grid-cols-2 gap-3 text-xs">
          <div>
            <div className={`flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider mb-1.5 ${mutedText}`}>
              <ArrowDownLeft className="w-3 h-3" />
              Linked / Embedded By
            </div>
            {summary.backlinks.length === 0 ? (
              <p className={`text-[11px] italic ${mutedText}`}>
                No other notes link or embed this note yet.
              </p>
            ) : (
              <div className="space-y-1">
                {summary.backlinks.map((item) => (
                  <button
                    key={`${item.noteId}-${item.kind}`}
                    type="button"
                    onClick={() => onJumpToNote(item.noteId)}
                    className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${chipBg}`}
                  >
                    <span className="truncate font-medium">{item.noteTitle}</span>
                    <span className="text-[10px] opacity-65 flex-shrink-0">
                      {item.kind === 'embed' ? 'embeds' : 'links'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>

          <div>
            <div className={`flex items-center gap-1 text-[10px] font-semibold uppercase tracking-wider mb-1.5 ${mutedText}`}>
              <ArrowUpRight className="w-3 h-3" />
              Outgoing Embeds & Links
            </div>
            {summary.outgoingEmbeds.length === 0 && summary.outgoingLinks.length === 0 ? (
              <p className={`text-[11px] italic ${mutedText}`}>
                {totalCount === 0
                  ? 'Type ![[Note]] or [[Note]] to connect ideas.'
                  : 'No outgoing embeds or links in this note.'}
              </p>
            ) : (
              <div className="space-y-1">
                {[...summary.outgoingEmbeds, ...summary.outgoingLinks].map((item, i) => (
                  <button
                    key={`${item.noteId}-${item.kind}-${i}`}
                    type="button"
                    onClick={() => onJumpToNote(item.noteId)}
                    className={`w-full flex items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left transition-colors ${chipBg}`}
                  >
                    <span className="truncate font-medium">{item.referenceText}</span>
                    <span className="text-[10px] opacity-65 flex-shrink-0">
                      {item.kind === 'embed' ? 'embed' : 'link'}
                    </span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
