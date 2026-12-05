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
  LayoutTemplate,
  Trash2,
} from 'lucide-react';
import type {
  NoteCanvasMode,
  NotePageBackground,
  NotePageSize,
  NotePaperType,
  NoteTemplate,
} from '../types';
import {
  loadNoteDefaults,
  PAGE_DIMENSIONS,
  saveNoteDefaults,
} from '../utils/noteDefaults';
import { getPaperThemeDefinition, normalizePaperTheme, PAPER_THEME_LIST } from '../utils/paperThemes';
import { deleteTemplate, listTemplates } from '../db/mediaAndTemplatesDb';

export interface NewNoteConfig {
  title: string;
  content?: string;
  templateId?: string;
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

  const [templates, setTemplates] = useState<NoteTemplate[]>([]);
  const [selectedTemplateId, setSelectedTemplateId] = useState<string | null>(null);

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
    setSelectedTemplateId(null);

    listTemplates()
      .then((list) => setTemplates(list))
      .catch((err) => console.warn('Failed to load note templates:', err));
  }, [isOpen, defaultOpenIn]);

  if (!isOpen) return null;

  const selectedTemplate = selectedTemplateId
    ? templates.find((t) => t.id === selectedTemplateId) || null
    : null;

  const handlePickTemplate = (tpl: NoteTemplate | null) => {
    if (!tpl) {
      setSelectedTemplateId(null);
      return;
    }
    setSelectedTemplateId(tpl.id);
    setCanvasMode(tpl.canvasMode);
    setPaperType(tpl.paperType);
    setPageSize(tpl.pageSize);
    setPageBackground(tpl.pageBackground);
    setPageCount(Math.max(1, tpl.pageCount || 1));
    setOpenInMode(tpl.defaultOpenIn || 'split');
  };

  const handleDeleteCustomTemplate = async (
    tplId: string,
    e: React.MouseEvent
  ) => {
    e.stopPropagation();
    if (!window.confirm('Delete this saved custom template?')) return;
    await deleteTemplate(tplId);
    setTemplates((prev) => prev.filter((t) => t.id !== tplId));
    if (selectedTemplateId === tplId) {
      setSelectedTemplateId(null);
    }
  };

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
    const resolvedTitle = title.trim() || selectedTemplate?.name || 'Untitled Note';
    const resolvedContent = selectedTemplate
      ? selectedTemplate.content.replace(/\{\{TITLE\}\}/g, resolvedTitle)
      : undefined;

    onCreate({
      title: resolvedTitle,
      content: resolvedContent,
      templateId: selectedTemplate?.id,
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

  const activePaperThemeId = normalizePaperTheme(pageBackground);

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-0 sm:p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-full sm:max-w-2xl bg-oled-panel border-t sm:border border-oled-border rounded-t-2xl sm:rounded-2xl shadow-2xl overflow-hidden text-oled-text flex flex-col max-h-[94dvh] sm:max-h-[90dvh]"
      >
        <div className="sm:hidden flex justify-center pt-2 pb-0.5 flex-shrink-0">
          <div className="w-10 h-1 rounded-full bg-zinc-700" />
        </div>
        {/* Header */}
        <div className="flex items-center justify-between px-4 sm:px-5 py-3.5 sm:py-4 border-b border-oled-border flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400">
              <Sparkles className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-base font-bold text-white">Create New Note</h2>
              <p className="text-[11px] text-oled-muted">
                Start from a reusable template or customize paged / infinite canvas sheets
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
          {/* Template Picker */}
          <div>
            <div className="flex items-center justify-between mb-2">
              <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted flex items-center gap-1.5">
                <LayoutTemplate className="w-3.5 h-3.5 text-brand-400" />
                <span>Template Picker</span>
              </label>
              {selectedTemplate && (
                <button
                  type="button"
                  onClick={() => handlePickTemplate(null)}
                  className="text-[11px] text-brand-300 hover:text-brand-200 underline"
                >
                  Reset to Blank
                </button>
              )}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {templates.map((tpl) => {
                const active = selectedTemplateId === tpl.id;
                const themeSpec = getPaperThemeDefinition(tpl.pageBackground);
                return (
                  <div
                    key={tpl.id}
                    role="button"
                    tabIndex={0}
                    onClick={() => handlePickTemplate(active ? null : tpl)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        handlePickTemplate(active ? null : tpl);
                      }
                    }}
                    className={`group relative p-3 rounded-xl border text-left cursor-pointer transition ${
                      active
                        ? 'bg-brand-500/15 border-brand-400 shadow-sm'
                        : 'bg-oled-card border-oled-border hover:border-zinc-500'
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="flex items-center gap-2 min-w-0">
                        <span
                          className="w-5 h-5 rounded-md border flex-shrink-0"
                          style={{
                            backgroundColor: themeSpec.fill,
                            borderColor: themeSpec.border,
                          }}
                        />
                        <span className="text-xs font-bold text-white truncate">{tpl.name}</span>
                      </div>
                      <div className="flex items-center gap-1 flex-shrink-0">
                        {!tpl.isBuiltIn && (
                          <button
                            type="button"
                            onClick={(e) => void handleDeleteCustomTemplate(tpl.id, e)}
                            className="p-1 rounded text-zinc-500 hover:text-red-400 transition"
                            title="Delete custom template"
                          >
                            <Trash2 className="w-3 h-3" />
                          </button>
                        )}
                        {active && (
                          <span className="w-4 h-4 rounded-full bg-brand-500 text-white flex items-center justify-center">
                            <Check className="w-2.5 h-2.5" />
                          </span>
                        )}
                      </div>
                    </div>
                    <p className="text-[11px] text-oled-muted mt-1 line-clamp-2 leading-snug">
                      {tpl.description}
                    </p>
                    <div className="flex items-center gap-1.5 mt-2 text-[10px] font-mono text-zinc-400">
                      <span className="px-1.5 py-0.5 rounded bg-oled-bg border border-oled-border capitalize">
                        {tpl.paperType}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-oled-bg border border-oled-border">
                        {themeSpec.label}
                      </span>
                      <span className="px-1.5 py-0.5 rounded bg-oled-bg border border-oled-border">
                        {tpl.isBuiltIn ? 'Built-in' : 'Custom'}
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Note Title */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
              Notebook Title
            </label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={
                selectedTemplate
                  ? `e.g. ${selectedTemplate.name} — Week 3`
                  : 'e.g. Organic Chemistry — Lecture 4'
              }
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

          {/* Paper Theme (Dark / Light / Sepia — applies to both Paged & Infinite Notes) */}
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-2">
              Paper Theme
            </label>
            <div className="grid grid-cols-3 gap-2">
              {PAPER_THEME_LIST.map((theme) => {
                const active = activePaperThemeId === theme.id;
                return (
                  <button
                    key={theme.id}
                    type="button"
                    onClick={() => setPageBackground(theme.storedValue)}
                    className={`flex items-center gap-2.5 py-2.5 px-3 rounded-xl border text-xs font-semibold transition ${
                      active
                        ? 'bg-brand-500/15 border-brand-400 text-brand-300'
                        : 'bg-oled-card border-oled-border text-oled-muted hover:text-white'
                    }`}
                  >
                    <span
                      className="w-6 h-6 rounded-lg border flex-shrink-0 shadow-inner"
                      style={{
                        backgroundColor: theme.fill,
                        borderColor: theme.border,
                      }}
                    />
                    <div className="text-left min-w-0">
                      <div className="truncate">{theme.label}</div>
                      <div className="text-[10px] font-mono opacity-65">{theme.fill}</div>
                    </div>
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
        <div className="px-4 sm:px-5 py-3.5 pb-safe border-t border-oled-border bg-oled-card/90 backdrop-blur-sm flex items-center justify-end gap-2 flex-shrink-0">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 rounded-xl border border-oled-border text-xs font-medium text-oled-muted hover:text-white hover:bg-oled-hover transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            className="px-5 py-2.5 sm:py-2 min-h-[44px] sm:min-h-0 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold shadow-sm transition"
          >
            Create Note
          </button>
        </div>
      </form>
    </div>
  );
};
