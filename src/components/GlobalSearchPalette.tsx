import React, { useState, useEffect, useMemo, useRef, useDeferredValue } from 'react';
import {
  BookOpen,
  CornerDownLeft,
  FileText,
  Layers,
  Search,
  Sigma,
  X,
} from 'lucide-react';
import {
  buildHighlightSegments,
  loadVaultSearchIndex,
  searchVaultIndex,
  type VaultSearchCategory,
  type VaultSearchIndex,
  type VaultSearchResult,
} from '../utils/vaultSearch';

interface GlobalSearchPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onJumpToNote: (noteId: string, pageNumber?: number) => void;
  onJumpToDeck: (deckId: string) => void;
  onJumpToBook: (bookId: string, pageNumber?: number) => void;
}

const HighlightedText: React.FC<{ text: string; query: string }> = ({
  text,
  query,
}) => {
  const parts = useMemo(() => buildHighlightSegments(text, query), [text, query]);
  return (
    <>
      {parts.map((part, idx) =>
        part.isMatch ? (
          <mark
            key={idx}
            className="bg-brand-500/35 text-white rounded px-0.5 font-semibold"
          >
            {part.text}
          </mark>
        ) : (
          <React.Fragment key={idx}>{part.text}</React.Fragment>
        )
      )}
    </>
  );
};

export const GlobalSearchPalette: React.FC<GlobalSearchPaletteProps> = ({
  isOpen,
  onClose,
  onJumpToNote,
  onJumpToDeck,
  onJumpToBook,
}) => {
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [activeFilter, setActiveFilter] = useState<'all' | VaultSearchCategory>('all');
  const [index, setIndex] = useState<VaultSearchIndex | null>(null);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setActiveFilter('all');
    setSelectedIndex(0);

    let cancelled = false;
    setIsLoading(true);
    loadVaultSearchIndex()
      .then((loaded) => {
        if (!cancelled) {
          setIndex(loaded);
          setIsLoading(false);
        }
      })
      .catch((err) => {
        console.warn('Global vault search index failed:', err);
        if (!cancelled) setIsLoading(false);
      });

    const t = window.setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      cancelled = true;
      window.clearTimeout(t);
    };
  }, [isOpen]);

  const grouped = useMemo(() => {
    if (!index) {
      return { notes: [], flashcards: [], books: [], flat: [] };
    }
    return searchVaultIndex(index, deferredQuery);
  }, [index, deferredQuery]);

  const visibleGroups = useMemo(() => {
    const groups: Array<{
      key: VaultSearchCategory;
      label: string;
      items: VaultSearchResult[];
    }> = [];

    if ((activeFilter === 'all' || activeFilter === 'notes') && grouped.notes.length > 0) {
      groups.push({ key: 'notes', label: 'Notes', items: grouped.notes });
    }
    if (
      (activeFilter === 'all' || activeFilter === 'flashcards') &&
      grouped.flashcards.length > 0
    ) {
      groups.push({ key: 'flashcards', label: 'Flashcards', items: grouped.flashcards });
    }
    if ((activeFilter === 'all' || activeFilter === 'books') && grouped.books.length > 0) {
      groups.push({ key: 'books', label: 'Books', items: grouped.books });
    }

    return groups;
  }, [grouped, activeFilter]);

  const flatVisible = useMemo(
    () => visibleGroups.flatMap((g) => g.items),
    [visibleGroups]
  );

  useEffect(() => {
    setSelectedIndex(0);
  }, [deferredQuery, activeFilter]);

  if (!isOpen) return null;

  const activateMatch = (match: VaultSearchResult) => {
    if (match.category === 'notes' && match.noteId) {
      onJumpToNote(match.noteId, match.pageNumber);
    } else if (match.category === 'flashcards' && match.deckId) {
      onJumpToDeck(match.deckId);
    } else if (match.category === 'books' && match.bookId) {
      onJumpToBook(match.bookId, match.pageNumber);
    }
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (flatVisible.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % flatVisible.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + flatVisible.length) % flatVisible.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = flatVisible[selectedIndex];
      if (chosen) activateMatch(chosen);
    }
  };

  const totalCount =
    grouped.notes.length + grouped.flashcards.length + grouped.books.length;

  let runningFlatIndex = -1;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-12 sm:pt-16 px-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-2xl bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[80dvh]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 py-3.5 border-b border-oled-border bg-oled-card/60">
          <Search className="w-4 h-4 text-brand-400 flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notes, KaTeX formulas, tags, flashcards, decks, or books..."
            className="flex-1 bg-transparent text-sm text-white placeholder-oled-muted focus:outline-none"
          />
          {query && (
            <button
              type="button"
              onClick={() => setQuery('')}
              className="p-1 text-oled-muted hover:text-white rounded-lg"
              aria-label="Clear search"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          )}
          <button
            type="button"
            onClick={onClose}
            className="px-1.5 py-0.5 rounded border border-oled-border bg-oled-bg text-[10px] font-mono text-oled-muted hover:text-white"
          >
            ESC
          </button>
        </div>

        {/* Category Filter Tabs */}
        <div className="flex items-center gap-1.5 px-4 py-2 border-b border-oled-border bg-oled-bg/40 overflow-x-auto">
          {(
            [
              { id: 'all', label: 'All', count: totalCount },
              { id: 'notes', label: 'Notes', count: grouped.notes.length },
              { id: 'flashcards', label: 'Flashcards', count: grouped.flashcards.length },
              { id: 'books', label: 'Books', count: grouped.books.length },
            ] as Array<{ id: 'all' | VaultSearchCategory; label: string; count: number }>
          ).map((tab) => {
            const active = activeFilter === tab.id;
            return (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActiveFilter(tab.id)}
                className={`px-2.5 py-1 rounded-lg text-[11px] font-semibold flex items-center gap-1.5 transition flex-shrink-0 ${
                  active
                    ? 'bg-brand-500/20 border border-brand-500/40 text-brand-300'
                    : 'border border-transparent text-oled-muted hover:text-white hover:bg-oled-hover'
                }`}
              >
                <span>{tab.label}</span>
                <span className="text-[10px] font-mono opacity-75">{tab.count}</span>
              </button>
            );
          })}
        </div>

        {/* Grouped Results List */}
        <div className="flex-1 overflow-y-auto p-2.5 space-y-3">
          {isLoading && !index ? (
            <div className="py-10 text-center text-xs text-oled-muted">
              Indexing local vault...
            </div>
          ) : (
            visibleGroups.map((group) => (
              <div key={group.key} className="space-y-1">
                <div className="px-2.5 py-1 flex items-center justify-between text-[10px] font-bold uppercase tracking-wider text-oled-muted">
                  <span className="flex items-center gap-1.5">
                    {group.key === 'notes' ? (
                      <FileText className="w-3 h-3 text-brand-400" />
                    ) : group.key === 'flashcards' ? (
                      <Layers className="w-3 h-3 text-emerald-400" />
                    ) : (
                      <BookOpen className="w-3 h-3 text-accent-400" />
                    )}
                    <span>{group.label}</span>
                  </span>
                  <span className="font-mono">{group.items.length}</span>
                </div>

                {group.items.map((item) => {
                  runningFlatIndex += 1;
                  const itemFlatIdx = runningFlatIndex;
                  const isSelected = itemFlatIdx === selectedIndex;

                  return (
                    <button
                      key={item.id}
                      type="button"
                      onClick={() => activateMatch(item)}
                      onMouseEnter={() => setSelectedIndex(itemFlatIdx)}
                      className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition ${
                        isSelected
                          ? 'bg-brand-500/15 border border-brand-500/35 text-white'
                          : 'border border-transparent hover:bg-oled-hover text-zinc-300'
                      }`}
                    >
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className={`w-7 h-7 mt-0.5 rounded-lg flex items-center justify-center flex-shrink-0 ${
                            item.category === 'notes'
                              ? item.badge === 'KaTeX'
                                ? 'bg-amber-500/15 text-amber-300'
                                : 'bg-brand-500/15 text-brand-300'
                              : item.category === 'flashcards'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-accent-500/15 text-accent-300'
                          }`}
                        >
                          {item.category === 'notes' ? (
                            item.badge === 'KaTeX' ? (
                              <Sigma className="w-3.5 h-3.5" />
                            ) : (
                              <FileText className="w-3.5 h-3.5" />
                            )
                          ) : item.category === 'flashcards' ? (
                            <Layers className="w-3.5 h-3.5" />
                          ) : (
                            <BookOpen className="w-3.5 h-3.5" />
                          )}
                        </div>

                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-semibold text-white truncate">
                            <HighlightedText text={item.title} query={deferredQuery} />
                          </p>
                          {item.snippet && (
                            <p className="text-[11px] text-zinc-300/90 line-clamp-2 mt-0.5 leading-snug">
                              <HighlightedText text={item.snippet} query={deferredQuery} />
                            </p>
                          )}
                          <p className="text-[10px] text-oled-muted truncate mt-0.5">
                            <HighlightedText text={item.subtitle} query={deferredQuery} />
                          </p>
                        </div>
                      </div>

                      <div className="flex items-center gap-2 flex-shrink-0">
                        <span
                          className={`px-2 py-0.5 rounded-full text-[10px] font-bold max-w-[110px] truncate ${
                            item.category === 'notes'
                              ? 'bg-brand-500/15 text-brand-300'
                              : item.category === 'flashcards'
                              ? 'bg-emerald-500/15 text-emerald-300'
                              : 'bg-accent-500/15 text-accent-300'
                          }`}
                        >
                          {item.badge}
                        </span>
                        {isSelected && (
                          <CornerDownLeft className="w-3.5 h-3.5 text-brand-400" />
                        )}
                      </div>
                    </button>
                  );
                })}
              </div>
            ))
          )}

          {!isLoading && flatVisible.length === 0 && (
            <div className="py-12 text-center space-y-1">
              <p className="text-xs font-semibold text-zinc-300">
                No notes, flashcards, or books match "{query}".
              </p>
              <p className="text-[11px] text-oled-muted">
                Try searching a title, KaTeX symbol, tag, deck name, or book highlight.
              </p>
            </div>
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 border-t border-oled-border bg-oled-bg/60 flex items-center justify-between text-[10px] text-oled-muted">
          <span>Notes • Flashcards • Books &amp; Docs</span>
          <span className="font-mono">↑↓ Navigate • Enter Open • Ctrl+K</span>
        </div>
      </div>
    </div>
  );
};
