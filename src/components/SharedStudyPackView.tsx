import React, { useState } from 'react';
import {
  ArrowLeft,
  Download,
  FileText,
  Layers,
  CheckCircle2,
  Eye,
  EyeOff,
  Sparkles,
} from 'lucide-react';
import {
  cloneStudyPackToDb,
  type SharedStudyPack,
} from '../utils/studyPackShare';
import { RichNoteRenderer } from './RichNoteRenderer';
import { MarkdownWithMath } from '../utils/katex';
import { hasClozeSyntax, renderClozeBack, renderClozeFront } from '../utils/cloze';

interface SharedStudyPackViewProps {
  slug: string;
  pack: SharedStudyPack | null;
  onExit: () => void;
  onCloned: (result: { noteId?: string; deckId?: string; cardCount: number }) => void;
}

export const SharedStudyPackView: React.FC<SharedStudyPackViewProps> = ({
  slug,
  pack,
  onExit,
  onCloned,
}) => {
  const [isCloning, setIsCloning] = useState(false);
  const [revealedCards, setRevealedCards] = useState<Record<number, boolean>>({});

  const handleClone = async () => {
    if (!pack || isCloning) return;
    setIsCloning(true);
    try {
      const result = await cloneStudyPackToDb(pack);
      onCloned(result);
    } finally {
      setIsCloning(false);
    }
  };

  if (!pack) {
    return (
      <div className="min-h-screen bg-oled-bg text-oled-text flex items-center justify-center p-6">
        <div className="max-w-md w-full rounded-2xl bg-oled-surface border border-oled-border p-6 text-center space-y-4">
          <div className="text-3xl">📦</div>
          <h1 className="text-lg font-bold">Study Pack Not Found</h1>
          <p className="text-xs text-oled-muted leading-relaxed">
            The link <code>/s/{slug}</code> is missing its pack payload or has not been saved on this device yet. Ask the sender to copy the complete share link from StudyFey.
          </p>
          <button
            type="button"
            onClick={onExit}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold min-h-[42px]"
          >
            <ArrowLeft size={14} />
            Open My StudyFey
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-oled-bg text-oled-text flex flex-col">
      {/* Top Sticky Banner */}
      <header className="sticky top-0 z-30 border-b border-oled-border bg-oled-surface/95 backdrop-blur-md px-4 sm:px-6 py-3">
        <div className="max-w-5xl mx-auto flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <button
              type="button"
              onClick={onExit}
              className="p-2 rounded-xl bg-oled-card border border-oled-border text-oled-muted hover:text-oled-text transition-colors min-h-[40px] min-w-[40px] flex items-center justify-center shrink-0"
              title="Back to StudyFey"
            >
              <ArrowLeft size={16} />
            </button>
            <div className="min-w-0">
              <div className="inline-flex items-center gap-1.5 text-[10px] font-semibold uppercase tracking-wider text-cyan-400">
                <Sparkles size={11} />
                <span>Shared Study Pack • Read-Only</span>
              </div>
              <h1
                dir="auto"
                className="text-base sm:text-lg font-bold text-oled-text truncate"
              >
                {pack.title}
              </h1>
            </div>
          </div>

          <button
            type="button"
            disabled={isCloning}
            onClick={handleClone}
            className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-bold shadow-lg shadow-cyan-950/30 transition-all disabled:opacity-60 min-h-[42px]"
          >
            {isCloning ? (
              <CheckCircle2 size={15} className="animate-pulse" />
            ) : (
              <Download size={15} />
            )}
            <span>
              {isCloning ? 'Cloning to Your Vault...' : 'Open & Clone to My StudyFey'}
            </span>
          </button>
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-5xl w-full mx-auto px-4 sm:px-6 py-6 space-y-8">
        {pack.note && (
          <section className="rounded-2xl bg-oled-surface border border-oled-border overflow-hidden">
            <div className="px-5 py-3.5 border-b border-oled-border flex items-center justify-between gap-3 bg-oled-card/40">
              <div className="flex items-center gap-2 min-w-0">
                <FileText size={16} className="text-cyan-400 shrink-0" />
                <h2
                  dir="auto"
                  className="text-sm font-bold text-oled-text truncate"
                >
                  {pack.note.title}
                </h2>
              </div>
              {pack.note.tags.length > 0 && (
                <div className="flex items-center gap-1.5 flex-wrap">
                  {pack.note.tags.map((tag) => (
                    <span
                      key={tag}
                      className="px-2 py-0.5 rounded-full text-[10px] bg-cyan-500/10 border border-cyan-500/25 text-cyan-400"
                    >
                      #{tag}
                    </span>
                  ))}
                </div>
              )}
            </div>
            <div className="p-5 sm:p-6">
              <RichNoteRenderer content={pack.note.content} />
            </div>
          </section>
        )}

        {pack.deck && (
          <section className="rounded-2xl bg-oled-surface border border-oled-border overflow-hidden">
            <div className="px-5 py-3.5 border-b border-oled-border flex items-center justify-between gap-3 bg-oled-card/40">
              <div className="flex items-center gap-2 min-w-0">
                <Layers size={16} className="text-emerald-400 shrink-0" />
                <div className="min-w-0">
                  <h2
                    dir="auto"
                    className="text-sm font-bold text-oled-text truncate"
                  >
                    {pack.deck.title}
                  </h2>
                  {pack.deck.description && (
                    <p dir="auto" className="text-[11px] text-oled-muted truncate">
                      {pack.deck.description}
                    </p>
                  )}
                </div>
              </div>
              <span className="px-2.5 py-1 rounded-full text-[11px] font-semibold bg-emerald-500/15 text-emerald-400 shrink-0">
                {pack.deck.cards.length} Cards
              </span>
            </div>

            <div className="p-5 grid grid-cols-1 md:grid-cols-2 gap-3.5">
              {pack.deck.cards.map((card, idx) => {
                const isRevealed = Boolean(revealedCards[idx]);
                const isCloze = hasClozeSyntax(card.front);
                const displayFront = isCloze
                  ? renderClozeFront(card.front)
                  : card.front;
                const displayBack = isCloze
                  ? renderClozeBack(card.front)
                  : card.back;

                return (
                  <div
                    key={idx}
                    className="rounded-xl bg-oled-card border border-oled-border p-4 flex flex-col justify-between gap-3"
                  >
                    <div className="space-y-2">
                      <div className="flex items-center justify-between text-[10px] font-semibold uppercase tracking-wider text-oled-muted">
                        <span>
                          Card {idx + 1} {isCloze ? '• Cloze' : '• Q&A'}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setRevealedCards((prev) => ({
                              ...prev,
                              [idx]: !prev[idx],
                            }))
                          }
                          className="inline-flex items-center gap-1 text-cyan-400 hover:underline"
                        >
                          {isRevealed ? <EyeOff size={12} /> : <Eye size={12} />}
                          {isRevealed ? 'Hide Answer' : 'Reveal Answer'}
                        </button>
                      </div>
                      <div dir="auto" className="text-sm text-oled-text">
                        <MarkdownWithMath content={displayFront} />
                      </div>
                    </div>

                    {isRevealed && (
                      <div
                        dir="auto"
                        className="pt-3 border-t border-oled-border text-xs text-emerald-400"
                      >
                        <MarkdownWithMath content={displayBack} />
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </section>
        )}
      </main>
    </div>
  );
};
