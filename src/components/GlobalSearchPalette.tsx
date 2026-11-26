import React, { useState, useEffect, useMemo, useRef } from 'react';
import { Search, FileText, Sparkles, X, CornerDownLeft, AlignLeft } from 'lucide-react';
import { db } from '../db';
import type { FeynmanSession, Note } from '../types';

export interface SearchMatch {
  id: string;
  kind: 'notebook-title' | 'text-block' | 'feynman-node';
  targetId: string;
  title: string;
  subtitle: string;
  badge: string;
}

interface GlobalSearchPaletteProps {
  isOpen: boolean;
  onClose: () => void;
  onJumpToNote: (noteId: string) => void;
  onJumpToFeynmanSession: (sessionId: string) => void;
}

function getEffectiveTag(session: FeynmanSession): 'Clear' | 'Fuzzy' | 'Gap' {
  if (
    session.masteryTag === 'Clear' ||
    session.masteryTag === 'Fuzzy' ||
    session.masteryTag === 'Gap'
  ) {
    return session.masteryTag;
  }
  if (session.status === 'mastered') return 'Clear';
  if (session.status === 'reviewed') return 'Fuzzy';
  return 'Gap';
}

export const GlobalSearchPalette: React.FC<GlobalSearchPaletteProps> = ({
  isOpen,
  onClose,
  onJumpToNote,
  onJumpToFeynmanSession,
}) => {
  const [query, setQuery] = useState('');
  const [notes, setNotes] = useState<Note[]>([]);
  const [sessions, setSessions] = useState<FeynmanSession[]>([]);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setQuery('');
    setSelectedIndex(0);

    let cancelled = false;
    Promise.all([db.notes.toArray(), db.feynmanSessions.toArray()])
      .then(([allNotes, allSessions]) => {
        if (cancelled) return;
        setNotes(allNotes);
        setSessions(allSessions);
      })
      .catch((err) => console.warn('Search load failed:', err));

    const t = setTimeout(() => inputRef.current?.focus(), 20);
    return () => {
      cancelled = true;
      clearTimeout(t);
    };
  }, [isOpen]);

  const results = useMemo<SearchMatch[]>(() => {
    const q = query.trim().toLowerCase();
    const matches: SearchMatch[] = [];

    if (!q) {
      // Show recent notebooks and Feynman nodes for instant 1-tap navigation
      for (const note of notes.slice(0, 5)) {
        matches.push({
          id: `note-title-${note.id}`,
          kind: 'notebook-title',
          targetId: note.id,
          title: note.title || 'Untitled Note',
          subtitle: `${note.content.split(/\r?\n/).filter((l) => l.trim()).length} text blocks`,
          badge: 'Notebook',
        });
      }
      for (const sess of sessions.slice(0, 5)) {
        matches.push({
          id: `feynman-${sess.id}`,
          kind: 'feynman-node',
          targetId: sess.id,
          title: sess.conceptName || 'Untitled Concept',
          subtitle: `Feynman Node • ${getEffectiveTag(sess)}`,
          badge: getEffectiveTag(sess),
        });
      }
      return matches;
    }

    // 1. Notebook titles
    for (const note of notes) {
      const title = note.title || 'Untitled Note';
      if (title.toLowerCase().includes(q)) {
        matches.push({
          id: `note-title-${note.id}`,
          kind: 'notebook-title',
          targetId: note.id,
          title,
          subtitle: 'Notebook page title match',
          badge: 'Notebook',
        });
      }

      // 2. Typed text blocks inside the notebook (up to 3 matching blocks per note)
      const blocks = note.content
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean);

      let blockHits = 0;
      for (let i = 0; i < blocks.length; i++) {
        const block = blocks[i];
        if (block.toLowerCase().includes(q)) {
          matches.push({
            id: `note-block-${note.id}-${i}`,
            kind: 'text-block',
            targetId: note.id,
            title: block.replace(/^#+\s*/, '').slice(0, 90),
            subtitle: `In "${title}"`,
            badge: 'Text Block',
          });
          blockHits++;
          if (blockHits >= 3) break;
        }
      }
    }

    // 3. Feynman node titles
    for (const sess of sessions) {
      const name = sess.conceptName || 'Untitled Concept';
      if (name.toLowerCase().includes(q)) {
        const tag = getEffectiveTag(sess);
        matches.push({
          id: `feynman-${sess.id}`,
          kind: 'feynman-node',
          targetId: sess.id,
          title: name,
          subtitle: `Feynman Studio Node (${sess.confusionPoints?.length || 0} gaps)`,
          badge: tag,
        });
      }
    }

    return matches.slice(0, 24);
  }, [query, notes, sessions]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [query]);

  if (!isOpen) return null;

  const activateMatch = (match: SearchMatch) => {
    if (match.kind === 'feynman-node') {
      onJumpToFeynmanSession(match.targetId);
    } else {
      onJumpToNote(match.targetId);
    }
    onClose();
  };

  const handleKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
      return;
    }
    if (results.length === 0) return;

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev + 1) % results.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setSelectedIndex((prev) => (prev - 1 + results.length) % results.length);
    } else if (e.key === 'Enter') {
      e.preventDefault();
      const chosen = results[selectedIndex];
      if (chosen) activateMatch(chosen);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-center pt-16 sm:pt-20 px-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[75vh]"
        onClick={(e) => e.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        {/* Search Input Header */}
        <div className="flex items-center gap-3 px-4 py-3 border-b border-oled-border bg-oled-card/60">
          <Search className="w-4 h-4 text-brand-400 flex-shrink-0" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search notebook titles, typed text blocks, or Feynman nodes..."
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

        {/* Instant Results List */}
        <div className="flex-1 overflow-y-auto p-2 space-y-1">
          {results.map((item, idx) => {
            const isSelected = idx === selectedIndex;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => activateMatch(item)}
                onMouseEnter={() => setSelectedIndex(idx)}
                className={`w-full flex items-center justify-between gap-3 px-3 py-2.5 rounded-xl text-left transition ${
                  isSelected
                    ? 'bg-brand-500/15 border border-brand-500/35 text-white'
                    : 'border border-transparent hover:bg-oled-hover text-zinc-300'
                }`}
              >
                <div className="flex items-center gap-3 min-w-0">
                  <div
                    className={`w-7 h-7 rounded-lg flex items-center justify-center flex-shrink-0 ${
                      item.kind === 'feynman-node'
                        ? 'bg-accent-500/15 text-accent-300'
                        : item.kind === 'text-block'
                        ? 'bg-zinc-800 text-zinc-300'
                        : 'bg-brand-500/15 text-brand-300'
                    }`}
                  >
                    {item.kind === 'feynman-node' ? (
                      <Sparkles className="w-3.5 h-3.5" />
                    ) : item.kind === 'text-block' ? (
                      <AlignLeft className="w-3.5 h-3.5" />
                    ) : (
                      <FileText className="w-3.5 h-3.5" />
                    )}
                  </div>
                  <div className="min-w-0">
                    <p className="text-xs font-semibold text-white truncate">{item.title}</p>
                    <p className="text-[11px] text-oled-muted truncate">{item.subtitle}</p>
                  </div>
                </div>

                <div className="flex items-center gap-2 flex-shrink-0">
                  <span
                    className={`px-2 py-0.5 rounded-full text-[10px] font-bold ${
                      item.badge === 'Clear'
                        ? 'bg-emerald-500/15 text-emerald-300'
                        : item.badge === 'Fuzzy'
                        ? 'bg-amber-500/15 text-amber-300'
                        : item.badge === 'Gap'
                        ? 'bg-red-500/15 text-red-300'
                        : item.badge === 'Text Block'
                        ? 'bg-zinc-800 text-zinc-300'
                        : 'bg-brand-500/15 text-brand-300'
                    }`}
                  >
                    {item.badge}
                  </span>
                  {isSelected && <CornerDownLeft className="w-3.5 h-3.5 text-brand-400" />}
                </div>
              </button>
            );
          })}

          {results.length === 0 && (
            <div className="py-10 text-center text-xs text-oled-muted">
              No notebooks, text blocks, or Feynman nodes match "{query}".
            </div>
          )}
        </div>

        {/* Footer Hints */}
        <div className="px-4 py-2 border-t border-oled-border bg-oled-bg/60 flex items-center justify-between text-[10px] text-oled-muted">
          <span>Notebooks • Typed Text Blocks • Feynman Nodes</span>
          <span className="font-mono">↑↓ Navigate • Enter Jump</span>
        </div>
      </div>
    </div>
  );
};
