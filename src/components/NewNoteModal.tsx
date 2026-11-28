import React, { useState, useEffect } from 'react';
import {
  X,
  FileText,
  Infinity as InfinityIcon,
  PenTool,
  Columns,
  Grid,
  AlignJustify,
  Square,
  CircleDot,
  Sparkles,
  Check,
} from 'lucide-react';
import type {
  NoteCanvasMode,
  NotePageBackground,
  NotePageSize,
  NotePaperType,
} from '../types';
import {
  loadNoteDefaults,
  PAGE_DIMENSIONS,
  saveNoteDefaults,
} from '../utils/noteDefaults';

export interface NewNoteConfig {
  title: string;
  canvasMode: NoteCanvasMode;
  paperType: NotePaperType;
  pageSize: NotePageSize;
  pageBackground: NotePageBackground;
  pageCount: number;
  openInMode: 'stylus' | 'split';
}

interface NewNoteModalProps {
  isOpen: boolean;
  defaultOpenIn?: 'stylus' | 'split';
  onClose: () => void;
  onCreate: (config: NewNoteConfig) => void;
}

export const NewNoteModal: React.FC<NewNoteModalProps> = ({
  isOpen,
  defaultOpenIn = 'stylus',
  onClose,
  onCreate,
}) => {
  const [title, setTitle] = useState('');
  const [canvasMode, setCanvasMode] = useState<NoteCanvasMode>('paged');
  const [paperType, setPaperType] = useState<NotePaperType>('grid');
  const [pageSize, setPageSize] = useState<NotePageSize>('a4');
  const [pageBackground, setPageBackground] = useState<NotePageBackground>('dark');
  const [pageCount, setPageCount] = useState<number>(1);
  const [openInMode, setOpenInMode] = useState<'stylus' | 'split'>(defaultOpenIn);
  const [saveAsDefault, setSaveAsDefault] = useState<boolean>(false);

  useEffect(() => {
    if (!isOpen) return;
    const defaults = loadNoteDefaults();
    setTitle('');
    setCanvasMode(defaults.canvasMode);
    setPaperType(defaults.paperType);
    setPageSize(defaults.pageSize);
    setPageBackground(defaults.pageBackground);
    setPageCount(defaults.initialPageCount || 1);
    setOpenInMode(defaultOpenIn);
    setSaveAsDefault(false);
  }, [isOpen, defaultOpenIn]);

  if (!isOpen) return null;

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    if (saveAsDefault) {
      saveNoteDefaults({
        canvasMode,
        paperType,
        pageSize,
        pageBackground,
        initialPageCount: pageCount,
      });
    }
    onCreate({
      title: title.trim() || 'Untitled Note',
      canvasMode,
      paperType,
      pageSize,
      pageBackground,
      pageCount: canvasMode === 'paged' ? Math.max(1, pageCount) : 1,
      openInMode,
    });
    onClose();
  };

  const paperOptions: Array<{
    id: NotePaperType;
    label: string;
    icon: React.FC<{ className?: string }>;
  }> = [
    { id: 'grid', label: 'Grid', icon: Grid },
    { id: 'lined', label: 'Lined', icon: AlignJustify },
    { id: 'dotted', label: 'Dotted', icon: CircleDot },
    { id: 'blank', label: 'Blank', icon: Square },
  ];

  const toneOptions: Array<{
    id: NotePageBackground;
    label: string;
    swatchClass: string;
  }> = [
    { id: 'dark', label: 'OLED Dark', swatchClass: 'bg-[#111116] border-zinc-600' },
    { id: 'paper', label: 'White Paper', swatchClass: 'bg-white border-zinc-300' },
    { id: 'cream', label: 'Warm Cream', swatchClass: 'bg-[#fbf5e6] border-amber-300' },
  ];

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-xl bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden text-oled-text flex flex-col max-h-[92vh]"
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 border-b border-oled-border">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Create New Note</h2>
              <p className="text-[11px] text-oled-muted">
                Choose between structured pages (Notability / StarNote) or an Infinite Canvas
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
            aria-label="Close"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Body */}
        <div className="p-5 overflow-y-auto space-y-5">
          {/* Note Title */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
              Notebook Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder="e.g. Organic Chemistry — Lecture 4"
              autoFocus
              className="w-full bg-oled-card border border-oled-border rounded-xl px-3.5 py-2.5 text-sm text-white placeholder-oled-muted focus:outline-none focus:border-brand-500 transition"
            />
          </div>

          {/* Canvas Mode Selector: Normal Paged Notes vs Infinite Canvas */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-2">
              Canvas Style
            </label>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => setCanvasMode('paged')}
                className={`relative p-3.5 rounded-2xl border text-left transition flex flex-col gap-2 ${
                  canvasMode === 'paged'
                    ? 'bg-brand-500/15 border-brand-400 shadow-lg shadow-brand-500/10'
                    : 'bg-oled-card border-oled-border hover:border-zinc-500'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                      canvasMode === 'paged'
                        ? 'bg-brand-500 text-white'
                        : 'bg-oled-bg text-oled-muted'
                    }`}
                  >
                    <FileText className="w-5 h-5" />
                  </div>
                  {canvasMode === 'paged' && (
                    <span className="w-5 h-5 rounded-full bg-brand-500 text-white flex items-center justify-center">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
                <div>
                  <div className="text-sm font-bold text-white">Normal Notes (Pages)</div>
                  <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                    Stacked A4, Letter, or Wide sheets with page numbers, + Add Page, and crisp PDF export.
                  </p>
                </div>
              </button>

              <button
                type="button"
                onClick={() => setCanvasMode('infinite')}
                className={`relative p-3.5 rounded-2xl border text-left transition flex flex-col gap-2 ${
                  canvasMode === 'infinite'
                    ? 'bg-accent-500/15 border-accent-400 shadow-lg shadow-accent-500/10'
                    : 'bg-oled-card border-oled-border hover:border-zinc-500'
                }`}
              >
                <div className="flex items-center justify-between">
                  <div
                    className={`w-9 h-9 rounded-xl flex items-center justify-center ${
                      canvasMode === 'infinite'
                        ? 'bg-accent-500 text-white'
                        : 'bg-oled-bg text-oled-muted'
                    }`}
                  >
                    <InfinityIcon className="w-5 h-5" />
                  </div>
                  {canvasMode === 'infinite' && (
                    <span className="w-5 h-5 rounded-full bg-accent-500 text-white flex items-center justify-center">
                      <Check className="w-3.5 h-3.5" />
                    </span>
                  )}
                </div>
                <div>
                  <div className="text-sm font-bold text-white">Infinite Canvas</div>
                  <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                    Boundless pan &amp; zoom whiteboard for mind diagrams, huge equations, and freeform sketches.
                  </p>
                </div>
              </button>
            </div>
          </div>

          {/* Paper Template */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-2">
              Paper Template
            </label>
            <div className="grid grid-cols-4 gap-2">
              {paperOptions.map((opt) => {
                const Icon = opt.icon;
                const active = paperType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setPaperType(opt.id)}
                    className={`flex flex-col items-center justify-center gap-1.5 py-2.5 px-2 rounded-xl border text-xs font-medium transition ${
                      active
                        ? 'bg-brand-500/20 border-brand-400 text-brand-300'
                        : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    <span>{opt.label}</span>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Page Options (only shown when Paged mode is selected) */}
          {canvasMode === 'paged' && (
            <div className="p-3.5 rounded-2xl bg-oled-card/70 border border-oled-border space-y-4">
              {/* Page Size */}
              <div>
                <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
                  Page Format
                </label>
                <div className="grid grid-cols-3 gap-2">
                  {(Object.keys(PAGE_DIMENSIONS) as NotePageSize[]).map((sizeKey) => {
                    const active = pageSize === sizeKey;
                    const meta = PAGE_DIMENSIONS[sizeKey];
                    return (
                      <button
                        key={sizeKey}
                        type="button"
                        onClick={() => setPageSize(sizeKey)}
                        className={`px-2.5 py-2 rounded-xl border text-xs font-medium transition ${
                          active
                            ? 'bg-brand-500/20 border-brand-400 text-brand-300'
                            : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
                        }`}
                      >
                        <div className="font-semibold">{meta.shortLabel}</div>
                        <div className="text-[10px] opacity-75">
                          {meta.width}×{meta.height}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {/* Page Paper Tone */}
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
                    Page Tone
                  </label>
                  <div className="flex items-center gap-2">
                    {toneOptions.map((tone) => {
                      const active = pageBackground === tone.id;
                      return (
                        <button
                          key={tone.id}
                          type="button"
                          onClick={() => setPageBackground(tone.id)}
                          className={`flex-1 flex flex-col items-center gap-1 py-2 px-1.5 rounded-xl border text-[11px] font-medium transition ${
                            active
                              ? 'bg-brand-500/15 border-brand-400 text-brand-300'
                              : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
                          }`}
                        >
                          <span className={`w-5 h-5 rounded-full border ${tone.swatchClass}`} />
                          <span className="truncate">{tone.label.split(' ')[0]}</span>
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Initial Pages */}
                <div>
                  <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
                    Starting Pages
                  </label>
                  <div className="grid grid-cols-3 gap-2">
                    {[1, 2, 4].map((count) => {
                      const active = pageCount === count;
                      return (
                        <button
                          key={count}
                          type="button"
                          onClick={() => setPageCount(count)}
                          className={`py-2.5 rounded-xl border text-xs font-semibold transition ${
                            active
                              ? 'bg-brand-500/20 border-brand-400 text-brand-300'
                              : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
                          }`}
                        >
                          {count} {count === 1 ? 'Page' : 'Pages'}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Open Directly In */}
          <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
            <div className="flex items-center gap-1.5 bg-oled-card p-1 rounded-xl border border-oled-border">
              <button
                type="button"
                onClick={() => setOpenInMode('stylus')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  openInMode === 'stylus'
                    ? 'bg-accent-500 text-white shadow'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>Open in Stylus</span>
              </button>
              <button
                type="button"
                onClick={() => setOpenInMode('split')}
                className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition ${
                  openInMode === 'split'
                    ? 'bg-brand-500 text-white shadow'
                    : 'text-oled-muted hover:text-white'
                }`}
              >
                <Columns className="w-3.5 h-3.5" />
                <span>Markdown &amp; Split</span>
              </button>
            </div>

            <label className="flex items-center gap-2 text-xs text-oled-muted cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveAsDefault}
                onChange={(e) => setSaveAsDefault(e.target.checked)}
                className="accent-brand-500 rounded"
              />
              <span>Save as default</span>
            </label>
          </div>
        </div>

        {/* Footer */}
        <div className="px-5 py-3.5 border-t border-oled-border bg-oled-card/50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 rounded-xl border border-oled-border text-xs font-medium text-oled-muted hover:text-white hover:bg-oled-hover transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold shadow-sm transition"
          >
            Create Note
          </button>
        </div>
      </form>
    </div>
  );
};
