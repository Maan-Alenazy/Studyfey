import React, { useEffect, useState } from 'react';
import { X, LayoutTemplate, Check } from 'lucide-react';
import type {
  NoteCanvasMode,
  NotePageBackground,
  NotePageSize,
  NotePaperType,
  NoteTemplate,
} from '../types';
import { saveTemplate } from '../db/mediaAndTemplatesDb';
import { getPaperThemeDefinition } from '../utils/paperThemes';

interface SaveTemplateModalProps {
  isOpen: boolean;
  defaultName: string;
  content: string;
  paperType: NotePaperType;
  pageBackground: NotePageBackground;
  canvasMode: NoteCanvasMode;
  pageSize: NotePageSize;
  pageCount: number;
  defaultOpenIn: 'stylus' | 'split';
  onClose: () => void;
  onSaved: (template: NoteTemplate) => void;
}

export const SaveTemplateModal: React.FC<SaveTemplateModalProps> = ({
  isOpen,
  defaultName,
  content,
  paperType,
  pageBackground,
  canvasMode,
  pageSize,
  pageCount,
  defaultOpenIn,
  onClose,
  onSaved,
}) => {
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (isOpen) {
      setName(defaultName ? `${defaultName} Template` : 'My Custom Template');
      setDescription('Custom reusable StudyFey note structure & paper setup.');
      setSaving(false);
    }
  }, [isOpen, defaultName]);

  if (!isOpen) return null;

  const themeSpec = getPaperThemeDefinition(pageBackground);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleanName = name.trim();
    if (!cleanName || saving) return;

    setSaving(true);
    try {
      const now = Date.now();
      const tpl: NoteTemplate = {
        id: `tpl-custom-${now}-${Math.random().toString(36).slice(2, 6)}`,
        name: cleanName,
        description:
          description.trim() || 'Custom saved Markdown/KaTeX & paper layout template.',
        content,
        paperType,
        pageBackground,
        canvasMode,
        pageSize,
        pageCount: Math.max(1, pageCount),
        defaultOpenIn,
        isBuiltIn: false,
        createdAt: now,
        updatedAt: now,
      };
      await saveTemplate(tpl);
      onSaved(tpl);
      onClose();
    } catch (err) {
      console.error('Failed to save template:', err);
      setSaving(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm animate-in fade-in duration-150"
      onClick={onClose}
    >
      <form
        onSubmit={handleSubmit}
        onClick={(e) => e.stopPropagation()}
        className="w-full max-w-md bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden text-oled-text"
      >
        <div className="flex items-center justify-between px-5 py-4 border-b border-oled-border">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-xl bg-accent-500/15 border border-accent-500/30 flex items-center justify-center text-accent-400">
              <LayoutTemplate className="w-4 h-4" />
            </div>
            <div>
              <h2 className="text-sm font-bold text-white">Save Current Note as Template</h2>
              <p className="text-[11px] text-oled-muted">
                Reuse this Markdown/KaTeX layout &amp; paper styling anytime
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="p-5 space-y-4">
          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
              Template Name
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              placeholder="e.g. Lab Report Sheet"
              autoFocus
              required
              className="w-full bg-oled-card border border-oled-border rounded-xl px-3.5 py-2 text-sm text-white placeholder-oled-muted focus:outline-none focus:border-brand-500"
            />
          </div>

          <div>
            <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block mb-1.5">
              Short Description
            </label>
            <input
              type="text"
              value={description}
              onChange={(e) => setDescription(e.target.value)}
              placeholder="What is this template best used for?"
              className="w-full bg-oled-card border border-oled-border rounded-xl px-3.5 py-2 text-xs text-white placeholder-oled-muted focus:outline-none focus:border-brand-500"
            />
          </div>

          {/* Captured Properties Summary */}
          <div className="p-3 rounded-xl bg-oled-card border border-oled-border space-y-2">
            <div className="text-[10px] font-bold uppercase tracking-wider text-oled-muted">
              Captured Settings
            </div>
            <div className="flex flex-wrap gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-lg bg-oled-bg border border-oled-border text-zinc-200">
                <span
                  className="w-3 h-3 rounded-sm border"
                  style={{ backgroundColor: themeSpec.fill, borderColor: themeSpec.border }}
                />
                <span>{themeSpec.label} Paper</span>
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-oled-bg border border-oled-border text-zinc-200 capitalize">
                {paperType} Ruling
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-oled-bg border border-oled-border text-zinc-200 capitalize">
                {canvasMode === 'paged' ? `Paged (${pageSize.toUpperCase()} · ${pageCount}p)` : 'Infinite Canvas'}
              </span>
              <span className="px-2 py-0.5 rounded-lg bg-oled-bg border border-oled-border text-zinc-200">
                {content.length} chars Markdown/KaTeX
              </span>
            </div>
          </div>
        </div>

        <div className="px-5 py-3.5 border-t border-oled-border bg-oled-card/50 flex items-center justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="px-3.5 py-2 rounded-xl border border-oled-border text-xs font-medium text-oled-muted hover:text-white hover:bg-oled-hover transition"
          >
            Cancel
          </button>
          <button
            type="submit"
            disabled={saving || !name.trim()}
            className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-brand-500 hover:bg-brand-600 text-white text-xs font-semibold transition disabled:opacity-50"
          >
            <Check className="w-3.5 h-3.5" />
            <span>{saving ? 'Saving...' : 'Save Template'}</span>
          </button>
        </div>
      </form>
    </div>
  );
};
