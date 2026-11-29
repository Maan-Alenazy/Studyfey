import React, { useEffect, useMemo, useRef, useState } from 'react';
import { BookOpen, Keyboard, Layers, Search, Slash, Sparkles, X } from 'lucide-react';
import { COMMAND_GUIDE_ENTRIES, GuideCategory } from '../utils/commandRegistry';

interface CommandGuideModalProps {
  isOpen: boolean;
  onClose: () => void;
}

const CATEGORIES: GuideCategory[] = [
  'Embeds & Transclusion',
  'Notion Slash Commands',
  'Markdown Auto-Shortcuts',
  'Obsidian Navigation & Hotkeys',
];

function categoryIcon(cat: GuideCategory) {
  switch (cat) {
    case 'Embeds & Transclusion':
      return <Layers className="w-3.5 h-3.5 text-brand-400" />;
    case 'Notion Slash Commands':
      return <Slash className="w-3.5 h-3.5 text-emerald-400" />;
    case 'Markdown Auto-Shortcuts':
      return <Sparkles className="w-3.5 h-3.5 text-amber-400" />;
    case 'Obsidian Navigation & Hotkeys':
      return <Keyboard className="w-3.5 h-3.5 text-sky-400" />;
  }
}

export const CommandGuideModal: React.FC<CommandGuideModalProps> = ({ isOpen, onClose }) => {
  const [search, setSearch] = useState('');
  const [activeCategory, setActiveCategory] = useState<'All' | GuideCategory>('All');
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (isOpen) {
      setSearch('');
      setActiveCategory('All');
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [isOpen]);

  useEffect(() => {
    if (!isOpen) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [isOpen, onClose]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return COMMAND_GUIDE_ENTRIES.filter((entry) => {
      if (activeCategory !== 'All' && entry.category !== activeCategory) return false;
      if (!q) return true;
      return (
        entry.syntax.toLowerCase().includes(q) ||
        entry.whatItDoes.toLowerCase().includes(q) ||
        entry.howToUse.toLowerCase().includes(q) ||
        entry.category.toLowerCase().includes(q)
      );
    });
  }, [search, activeCategory]);

  const grouped = useMemo(() => {
    const map = new Map<GuideCategory, typeof COMMAND_GUIDE_ENTRIES>();
    CATEGORIES.forEach((c) => map.set(c, []));
    filtered.forEach((item) => {
      map.get(item.category)?.push(item);
    });
    return CATEGORIES.map((cat) => ({ category: cat, entries: map.get(cat) || [] })).filter(
      (g) => g.entries.length > 0
    );
  }, [filtered]);

  if (!isOpen) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-3 sm:p-5"
      onClick={onClose}
      data-testid="command_guide_modal"
    >
      <div
        className="w-full max-w-3xl max-h-[86vh] flex flex-col rounded-2xl border border-oled-border bg-oled-elevated shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 px-5 py-4 border-b border-oled-border">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-xl bg-brand-500/15 flex items-center justify-center">
              <BookOpen className="w-4 h-4 text-brand-400" />
            </div>
            <div>
              <h2 className="text-sm sm:text-base font-bold text-white">
                Commands & Shortcuts Guide
              </h2>
              <p className="text-[11px] text-oled-muted">
                Every Notion slash command, Markdown auto-shortcut, Obsidian hotkey, and live embed syntax.
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-white/10 transition-colors"
            aria-label="Close guide"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Search & Category Filter Pills */}
        <div className="px-5 py-3 border-b border-oled-border space-y-2.5 bg-oled-surface/50">
          <div className="flex items-center gap-2 rounded-xl border border-oled-border bg-oled-bg px-3 py-2">
            <Search className="w-4 h-4 text-oled-muted flex-shrink-0" />
            <input
              ref={inputRef}
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search commands, syntax, or features (e.g. /video, ![[, todo, Ctrl+P)..."
              className="flex-1 bg-transparent text-xs text-white placeholder-zinc-500 focus:outline-none"
            />
            {search && (
              <button
                type="button"
                onClick={() => setSearch('')}
                className="text-[11px] text-oled-muted hover:text-white"
              >
                Clear
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              onClick={() => setActiveCategory('All')}
              className={`px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                activeCategory === 'All'
                  ? 'bg-brand-500 text-white'
                  : 'bg-white/5 text-zinc-300 hover:bg-white/10'
              }`}
            >
              All ({COMMAND_GUIDE_ENTRIES.length})
            </button>
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setActiveCategory(cat)}
                className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full text-[11px] font-medium transition-colors ${
                  activeCategory === cat
                    ? 'bg-brand-500 text-white'
                    : 'bg-white/5 text-zinc-300 hover:bg-white/10'
                }`}
              >
                {categoryIcon(cat)}
                <span>{cat}</span>
              </button>
            ))}
          </div>
        </div>

        {/* Categorized Reference Table */}
        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-6">
          {grouped.length === 0 ? (
            <div className="py-12 text-center text-xs text-oled-muted">
              No commands match "{search}".
            </div>
          ) : (
            grouped.map(({ category, entries }) => (
              <section key={category}>
                <div className="flex items-center gap-2 mb-2.5">
                  {categoryIcon(category)}
                  <h3 className="text-xs font-bold uppercase tracking-wider text-zinc-200">
                    {category}
                  </h3>
                  <span className="text-[10px] text-oled-muted">({entries.length})</span>
                </div>

                <div className="rounded-xl border border-oled-border overflow-hidden divide-y divide-oled-border">
                  {entries.map((entry) => (
                    <div
                      key={entry.id}
                      className="grid grid-cols-1 md:grid-cols-12 gap-2 px-3.5 py-2.5 bg-oled-bg/50 hover:bg-white/[0.03] transition-colors"
                    >
                      <div className="md:col-span-3">
                        <div className="text-[10px] uppercase tracking-wider text-oled-muted md:hidden">
                          Command / Syntax
                        </div>
                        <code className="inline-block font-mono text-[11px] font-semibold text-brand-300 bg-brand-500/10 px-2 py-0.5 rounded">
                          {entry.syntax}
                        </code>
                      </div>
                      <div className="md:col-span-4 text-xs text-zinc-200 leading-relaxed">
                        <div className="text-[10px] uppercase tracking-wider text-oled-muted md:hidden">
                          What It Does
                        </div>
                        {entry.whatItDoes}
                      </div>
                      <div className="md:col-span-5 text-[11px] text-oled-muted leading-relaxed">
                        <div className="text-[10px] uppercase tracking-wider text-oled-muted md:hidden">
                          How to Use It
                        </div>
                        {entry.howToUse}
                      </div>
                    </div>
                  ))}
                </div>
              </section>
            ))
          )}
        </div>

        <div className="px-5 py-2.5 border-t border-oled-border bg-oled-surface/40 flex items-center justify-between text-[11px] text-oled-muted">
          <span>Tip: Type /help inside any note or press Ctrl+P anytime to reopen this guide.</span>
          <button
            type="button"
            onClick={onClose}
            className="px-3 py-1 rounded-lg bg-white/10 text-white hover:bg-white/15 font-medium"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
};
