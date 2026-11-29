import React, { useMemo, useState } from 'react';
import { ArrowUpRight, Check, Edit3, X } from 'lucide-react';
import { Note } from '../types';
import {
  applyInlineTransclusionEdit,
  resolveTransclusionTarget,
} from '../utils/transclusion';

interface BlendedNoteTransclusionProps {
  rawRef: string;
  allNotes: Note[];
  depth: number;
  visitedChain: string[];
  isLightPaper: boolean;
  isSepiaPaper?: boolean;
  onJumpToNote?: (noteId: string, heading?: string) => void;
  onUpdateOtherNote?: (noteId: string, updatedContent: string) => void;
  renderNestedContent: (
    content: string,
    ownerNote: Note,
    nextDepth: number,
    nextVisited: string[]
  ) => React.ReactNode;
}

const MAX_TRANSCLUSION_DEPTH = 3;

export const BlendedNoteTransclusion: React.FC<BlendedNoteTransclusionProps> = ({
  rawRef,
  allNotes,
  depth,
  visitedChain,
  isLightPaper,
  isSepiaPaper = false,
  onJumpToNote,
  onUpdateOtherNote,
  renderNestedContent,
}) => {
  const [controlsVisible, setControlsVisible] = useState(false);
  const [isEditingInline, setIsEditingInline] = useState(false);
  const [draft, setDraft] = useState('');

  const resolved = useMemo(
    () => resolveTransclusionTarget(allNotes, rawRef),
    [allNotes, rawRef]
  );

  const mutedText = isLightPaper
    ? isSepiaPaper
      ? 'text-[#6E5C46]'
      : 'text-zinc-500'
    : 'text-zinc-400';

  const leftAccent = isLightPaper
    ? isSepiaPaper
      ? 'border-[#CBB896]'
      : 'border-zinc-300'
    : 'border-zinc-700/80';

  const pillSurface = isLightPaper
    ? isSepiaPaper
      ? 'bg-[#EFE4CC]/95 text-[#3B2E1E] border-[#D8C7A8]'
      : 'bg-white/95 text-zinc-700 border-zinc-200'
    : 'bg-[#1D2027]/95 text-zinc-200 border-zinc-700/70';

  if (!resolved) {
    return (
      <div className={`my-2 border-l-2 ${leftAccent} pl-3 py-0.5 text-xs italic ${mutedText}`}>
        Missing embed: <span className="font-mono">![[{rawRef}]]</span>
      </div>
    );
  }

  const visitKey = `${resolved.note.id}#${resolved.heading || resolved.blockId || '*'}`;
  const isCircular =
    depth >= MAX_TRANSCLUSION_DEPTH ||
    visitedChain.includes(visitKey) ||
    visitedChain.includes(`${resolved.note.id}#*`);

  if (isCircular) {
    return (
      <div
        className={`my-2 border-l-2 border-amber-500/60 pl-3 py-0.5 text-xs italic ${mutedText}`}
        data-testid="circular_embed_notice"
      >
        Circular embed detected: {resolved.note.title}
        {resolved.heading ? ` › ${resolved.heading}` : ''}
      </div>
    );
  }

  const breadcrumb = resolved.heading
    ? `${resolved.note.title} › ${resolved.heading}`
    : resolved.blockId
      ? `${resolved.note.title} › ^${resolved.blockId}`
      : resolved.note.title;

  const startInlineEdit = () => {
    setDraft(resolved.sectionContent);
    setIsEditingInline(true);
    setControlsVisible(true);
  };

  const saveInlineEdit = () => {
    if (onUpdateOtherNote) {
      const nextContent = applyInlineTransclusionEdit(resolved.note, resolved, draft);
      onUpdateOtherNote(resolved.note.id, nextContent);
    }
    setIsEditingInline(false);
  };

  const nextVisited = [...visitedChain, visitKey];

  return (
    <div
      className={`group relative my-3 border-l-2 ${leftAccent} pl-3.5 py-0.5 transition-colors`}
      onClick={(e) => {
        e.stopPropagation();
        if (!isEditingInline) setControlsVisible((v) => !v);
      }}
      data-testid="blended_note_transclusion"
    >
      {/* Floating hover/tap pill — hidden until hover or tap */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute right-1 -top-2 z-20 flex items-center gap-1 rounded-full border px-2 py-0.5 text-[11px] backdrop-blur-md transition-opacity duration-150 ${pillSurface} ${
          controlsVisible || isEditingInline
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'
        }`}
      >
        <span className="max-w-[160px] truncate px-1 opacity-75 font-medium">
          {breadcrumb}
        </span>

        {!isEditingInline ? (
          <>
            {onUpdateOtherNote && (
              <button
                type="button"
                onClick={startInlineEdit}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 hover:bg-brand-500/15 text-brand-400 font-medium transition-colors"
                title="Edit source note inline"
              >
                <Edit3 className="w-3 h-3" />
                Inline Edit
              </button>
            )}
            {onJumpToNote && (
              <button
                type="button"
                onClick={() => onJumpToNote(resolved.note.id, resolved.heading)}
                className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 hover:bg-white/10 font-medium transition-colors"
                title="Jump to source note"
              >
                <ArrowUpRight className="w-3 h-3" />
                Jump to Source
              </button>
            )}
          </>
        ) : (
          <>
            <button
              type="button"
              onClick={saveInlineEdit}
              className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 bg-emerald-500/20 text-emerald-400 font-semibold hover:bg-emerald-500/30 transition-colors"
            >
              <Check className="w-3 h-3" />
              Save
            </button>
            <button
              type="button"
              onClick={() => setIsEditingInline(false)}
              className="inline-flex items-center gap-0.5 rounded-full px-1.5 py-0.5 opacity-75 hover:opacity-100"
            >
              <X className="w-3 h-3" />
            </button>
          </>
        )}
      </div>

      {/* Blended live content or borderless inline editor */}
      {isEditingInline ? (
        <div onClick={(e) => e.stopPropagation()} className="pt-4">
          <textarea
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            rows={Math.max(3, Math.min(14, draft.split('\n').length + 1))}
            autoFocus
            className={`w-full bg-transparent font-mono text-xs leading-relaxed resize-y focus:outline-none ${
              isLightPaper ? 'text-zinc-900' : 'text-zinc-100'
            }`}
          />
        </div>
      ) : (
        <div className="min-h-[20px]">
          {renderNestedContent(
            resolved.sectionContent,
            resolved.note,
            depth + 1,
            nextVisited
          )}
        </div>
      )}
    </div>
  );
};
