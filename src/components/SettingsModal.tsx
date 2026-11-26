import React, { useState, useEffect } from 'react';
import {
  X,
  Download,
  Upload,
  Moon,
  Sun,
  HardDrive,
  Tablet,
  CheckCircle2,
  AlertCircle,
  Database,
  Trash2,
  ShieldCheck,
  ShieldAlert,
  Sparkles,
} from 'lucide-react';
import { db } from '../db';
import { seedDatabaseIfEmpty } from '../db/seed';
import {
  downloadFeyFile,
  restoreNotebookFromFey,
  serializeVaultToFeyBundle,
} from '../utils/feyBackup';
import {
  loadFeynmanAiPreferences,
  saveFeynmanAiPreferences,
  type FeynmanAiMode,
  type FeynmanAiPreferences,
  type FeynmanByokProvider,
} from '../utils/feynmanAi';

interface SettingsModalProps {
  isOpen: boolean;
  onClose: () => void;
  isDark: boolean;
  onToggleTheme: () => void;
  isStorageProtected?: boolean | null;
  onStorageProtectedChange?: (protectedState: boolean) => void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  onClose,
  isDark,
  onToggleTheme,
  isStorageProtected: initialStorageProtected = null,
  onStorageProtectedChange,
}) => {
  const [statusMessage, setStatusMessage] = useState<{ text: string; type: 'success' | 'error' } | null>(null);
  const [storageUsage, setStorageUsage] = useState<string>('Estimating...');
  const [storageProtected, setStorageProtected] = useState<boolean | null>(initialStorageProtected);
  const [stats, setStats] = useState({
    notes: 0,
    nodes: 0,
    cards: 0,
    tasks: 0,
    books: 0,
    sessions: 0,
  });

  const [feynmanPrefs, setFeynmanPrefs] = useState<FeynmanAiPreferences>(() =>
    loadFeynmanAiPreferences()
  );

  useEffect(() => {
    setStorageProtected(initialStorageProtected);
  }, [initialStorageProtected]);

  useEffect(() => {
    if (isOpen) {
      loadStats();
      setFeynmanPrefs(loadFeynmanAiPreferences());
    }
  }, [isOpen]);

  const loadStats = async () => {
    try {
      const [notes, nodes, cards, tasks, books, sessions] = await Promise.all([
        db.notes.count(),
        db.mindNodes.count(),
        db.cards.count(),
        db.tasks.count(),
        db.books.count(),
        db.feynmanSessions.count(),
      ]);
      setStats({ notes, nodes, cards, tasks, books, sessions });

      if (navigator.storage) {
        if (navigator.storage.persisted) {
          const persisted = await navigator.storage.persisted();
          setStorageProtected(persisted);
          onStorageProtectedChange?.(persisted);
        }
        if (navigator.storage.estimate) {
          const estimate = await navigator.storage.estimate();
          const usedMb = ((estimate.usage || 0) / (1024 * 1024)).toFixed(2);
          const quotaMb = ((estimate.quota || 0) / (1024 * 1024)).toFixed(0);
          setStorageUsage(`${usedMb} MB used of ${quotaMb} MB available`);
        } else {
          setStorageUsage('IndexedDB active');
        }
      } else {
        setStorageUsage('IndexedDB active');
      }
    } catch (e) {
      console.warn('Could not load storage estimate:', e);
      setStorageUsage('IndexedDB active');
    }
  };

  const handleRequestStoragePersist = async () => {
    try {
      if (navigator.storage && navigator.storage.persist) {
        const granted = await navigator.storage.persist();
        setStorageProtected(granted);
        onStorageProtectedChange?.(granted);
        setStatusMessage({
          text: granted
            ? 'Storage protection enabled! Your browser will not auto-evict StudyFey data.'
            : 'Browser declined persistent storage lock; data remains stored in IndexedDB.',
          type: granted ? 'success' : 'error',
        });
      }
    } catch (err) {
      setStatusMessage({
        text: 'Could not request storage protection: ' + (err as Error).message,
        type: 'error',
      });
    }
  };

  if (!isOpen) return null;

  // Export full IndexedDB Vault using unified .fey JSON bundle format
  const handleExportVault = async () => {
    try {
      const vaultBundle = await serializeVaultToFeyBundle();
      downloadFeyFile(
        vaultBundle,
        `studyfey-vault-backup-${new Date().toISOString().slice(0, 10)}.fey`
      );

      setStatusMessage({ text: 'Vault .fey backup exported successfully! Keep this backup safe.', type: 'success' });
    } catch (err) {
      setStatusMessage({ text: 'Failed to export vault: ' + (err as Error).message, type: 'error' });
    }
  };

  // Import Vault (.fey or .json) or individual Notebook (.fey)
  const handleImportVault = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const reader = new FileReader();
    reader.onload = async (event) => {
      try {
        const content = event.target?.result as string;
        const data = JSON.parse(content);

        if (!data || typeof data !== 'object') {
          throw new Error('Invalid JSON format.');
        }

        // If this is a single-notebook .fey backup, restore it cleanly without overwriting other notebooks
        if (data.kind === 'notebook' && data.notebook) {
          const restored = await restoreNotebookFromFey(data);
          setStatusMessage({
            text: `Notebook "${restored.title}" restored cleanly without overwriting existing notebooks.`,
            type: 'success',
          });
          await loadStats();
          return;
        }

        if (
          !window.confirm(
            'Restoring this vault backup will replace current records with the contents of the backup. Continue?'
          )
        ) {
          return;
        }

        await db.transaction('rw', [
          db.folders,
          db.taskFolders,
          db.notes,
          db.strokes,
          db.mindNodes,
          db.mindEdges,
          db.books,
          db.decks,
          db.cards,
          db.tasks,
          db.feynmanSessions,
        ], async () => {
          if (Array.isArray(data.folders)) {
            await db.folders.clear();
            await db.folders.bulkAdd(data.folders);
          }
          if (Array.isArray(data.taskFolders)) {
            await db.taskFolders.clear();
            await db.taskFolders.bulkAdd(data.taskFolders);
          }
          if (Array.isArray(data.notes)) {
            await db.notes.clear();
            await db.notes.bulkAdd(data.notes);
          }
          if (Array.isArray(data.strokes)) {
            await db.strokes.clear();
            await db.strokes.bulkAdd(data.strokes);
          }
          if (Array.isArray(data.mindNodes)) {
            await db.mindNodes.clear();
            await db.mindNodes.bulkAdd(data.mindNodes);
          }
          if (Array.isArray(data.mindEdges)) {
            await db.mindEdges.clear();
            await db.mindEdges.bulkAdd(data.mindEdges);
          }
          if (Array.isArray(data.books)) {
            await db.books.clear();
            await db.books.bulkAdd(data.books);
          }
          if (Array.isArray(data.decks)) {
            await db.decks.clear();
            await db.decks.bulkAdd(data.decks);
          }
          if (Array.isArray(data.cards)) {
            await db.cards.clear();
            await db.cards.bulkAdd(data.cards);
          }
          if (Array.isArray(data.tasks)) {
            await db.tasks.clear();
            await db.tasks.bulkAdd(data.tasks);
          }
          if (Array.isArray(data.feynmanSessions)) {
            await db.feynmanSessions.clear();
            await db.feynmanSessions.bulkAdd(data.feynmanSessions);
          }
        });

        setStatusMessage({ text: 'Vault restored successfully!', type: 'success' });
        await loadStats();
      } catch (err) {
        setStatusMessage({ text: 'Import failed: ' + (err as Error).message, type: 'error' });
      }
    };
    reader.readAsText(file);
    // Reset file input
    e.target.value = '';
  };

  const handleResetToSampleData = async () => {
    if (
      window.confirm(
        'Reset vault to initial sample content? All custom edits will be cleared.'
      )
    ) {
      await db.delete();
      await db.open();
      await seedDatabaseIfEmpty();
      await loadStats();
      setStatusMessage({ text: 'Vault reseeded with default sample content.', type: 'success' });
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/70 backdrop-blur-sm animate-in fade-in duration-200">
      <div className="w-full max-w-xl bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden text-oled-text flex flex-col max-h-[90vh]">
        {/* Header */}
        <div className="flex items-center justify-between px-6 py-4 border-b border-oled-border">
          <div className="flex items-center gap-3">
            <div className="w-9 h-9 rounded-xl bg-brand-500/10 border border-brand-500/20 flex items-center justify-center text-brand-400">
              <HardDrive className="w-5 h-5" />
            </div>
            <div>
              <h2 className="font-bold text-base text-white">StudyFey Vault & Settings</h2>
              <p className="text-xs text-oled-muted">Local-first persistence & cross-device backup</p>
            </div>
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover transition"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Content */}
        <div className="p-6 overflow-y-auto space-y-6">
          {/* Status notification */}
          {statusMessage && (
            <div
              className={`p-3 rounded-xl flex items-center gap-2 text-xs font-medium ${
                statusMessage.type === 'success'
                  ? 'bg-emerald-500/10 text-emerald-300 border border-emerald-500/20'
                  : 'bg-red-500/10 text-red-300 border border-red-500/20'
              }`}
            >
              {statusMessage.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
              ) : (
                <AlertCircle className="w-4 h-4 flex-shrink-0" />
              )}
              <span>{statusMessage.text}</span>
            </div>
          )}

          {/* Theme & Display */}
          <section className="bg-oled-card border border-oled-border rounded-xl p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-oled-muted mb-3">
              Theme & Appearance
            </h3>
            <div className="flex items-center justify-between">
              <div>
                <p className="text-sm font-medium text-white">Display Mode</p>
                <p className="text-xs text-oled-muted">
                  Toggle OLED Pure Black (#09090b) or High-Contrast Light Mode
                </p>
              </div>
              <button
                onClick={onToggleTheme}
                className="flex items-center gap-2 px-3 py-1.5 rounded-lg bg-zinc-800 hover:bg-zinc-700 border border-oled-border text-sm font-medium transition"
              >
                {isDark ? (
                  <>
                    <Moon className="w-4 h-4 text-brand-400" />
                    <span>Dark OLED</span>
                  </>
                ) : (
                  <>
                    <Sun className="w-4 h-4 text-amber-400" />
                    <span>Light Mode</span>
                  </>
                )}
              </button>
            </div>
          </section>

          {/* Feynman AI Assistant & Master AI Features Toggle */}
          <section className="bg-oled-card border border-oled-border rounded-xl p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-xs font-semibold uppercase tracking-wider text-oled-muted flex items-center gap-1.5">
                  <Sparkles className="w-3.5 h-3.5 text-accent-400" />
                  AI Features &amp; Feynman Coach
                </h3>
                <p className="text-[11px] text-oled-muted mt-0.5">
                  Toggle all AI features on or off across StudyFey, or switch preferred provider.
                </p>
              </div>

              <button
                type="button"
                onClick={() => {
                  const nextEnabled = !feynmanPrefs.aiEnabled;
                  const next = saveFeynmanAiPreferences({ aiEnabled: nextEnabled });
                  setFeynmanPrefs(next);
                  setStatusMessage({
                    text: nextEnabled
                      ? 'All AI features enabled.'
                      : 'All AI features turned OFF — running 100% manual offline.',
                    type: 'success',
                  });
                }}
                aria-pressed={feynmanPrefs.aiEnabled}
                className={`px-3 py-1.5 rounded-xl border text-xs font-bold transition flex items-center gap-2 flex-shrink-0 ${
                  feynmanPrefs.aiEnabled
                    ? 'bg-emerald-500/20 border-emerald-400/60 text-emerald-300 hover:bg-emerald-500/30'
                    : 'bg-zinc-800 border-zinc-600 text-zinc-400 hover:text-white'
                }`}
              >
                <span
                  className={`w-2 h-2 rounded-full ${
                    feynmanPrefs.aiEnabled ? 'bg-emerald-400' : 'bg-zinc-500'
                  }`}
                />
                <span>{feynmanPrefs.aiEnabled ? 'AI: ON' : 'AI: OFF'}</span>
              </button>
            </div>

            {!feynmanPrefs.aiEnabled ? (
              <div className="p-3 rounded-xl bg-oled-bg border border-oled-border text-xs text-oled-muted">
                All AI prompts, entry modals, and AI assistant buttons are currently hidden. Toggle <strong className="text-zinc-200">AI: ON</strong> anytime to restore your saved Ollama, BYOK, or External AI settings.
              </div>
            ) : (
              <>
                <div className="flex items-center justify-end">
                  <button
                    type="button"
                    onClick={() => {
                      const next = saveFeynmanAiPreferences({ preferredMode: null });
                      setFeynmanPrefs(next);
                      setStatusMessage({
                        text: 'Feynman AI prompt reset to Ask on Entry.',
                        type: 'success',
                      });
                    }}
                    className="text-[11px] text-brand-300 hover:underline"
                  >
                    Ask on Entry
                  </button>
                </div>

                <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
                  {(
                    [
                      { id: 'ollama', label: 'Local AI (Ollama)' },
                      { id: 'byok', label: 'BYOK Key' },
                      { id: 'external', label: 'External Apps' },
                      { id: 'manual', label: 'Offline / Manual' },
                    ] as Array<{ id: FeynmanAiMode; label: string }>
                  ).map((opt) => {
                    const active = feynmanPrefs.preferredMode === opt.id;
                    return (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => {
                          const next = saveFeynmanAiPreferences({ preferredMode: opt.id });
                          setFeynmanPrefs(next);
                        }}
                        className={`px-2.5 py-2 rounded-xl border text-xs font-medium transition ${
                          active
                            ? 'bg-accent-500/20 border-accent-400 text-accent-200 font-semibold'
                            : 'bg-oled-bg border-oled-border text-oled-muted hover:text-white'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}
                </div>

                {feynmanPrefs.preferredMode === 'ollama' && (
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                    <input
                      type="url"
                      value={feynmanPrefs.ollamaEndpoint}
                      onChange={(e) =>
                        setFeynmanPrefs(
                          saveFeynmanAiPreferences({ ollamaEndpoint: e.target.value })
                        )
                      }
                      placeholder="http://localhost:11434"
                      className="bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-accent-400"
                    />
                    <input
                      type="text"
                      value={feynmanPrefs.ollamaModel}
                      onChange={(e) =>
                        setFeynmanPrefs(
                          saveFeynmanAiPreferences({ ollamaModel: e.target.value })
                        )
                      }
                      placeholder="qwen2.5:7b"
                      className="bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-accent-400"
                    />
                  </div>
                )}

                {feynmanPrefs.preferredMode === 'byok' && (
                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 pt-1">
                    <select
                      value={feynmanPrefs.byokProvider}
                      onChange={(e) =>
                        setFeynmanPrefs(
                          saveFeynmanAiPreferences({
                            byokProvider: e.target.value as FeynmanByokProvider,
                          })
                        )
                      }
                      className="bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1.5 text-xs text-white focus:outline-none focus:border-brand-500"
                    >
                      <option value="gemini">Google Gemini</option>
                      <option value="claude">Anthropic Claude</option>
                      <option value="openai">OpenAI</option>
                    </select>
                    <input
                      type="password"
                      value={
                        feynmanPrefs.byokProvider === 'gemini'
                          ? feynmanPrefs.geminiApiKey
                          : feynmanPrefs.byokProvider === 'claude'
                          ? feynmanPrefs.claudeApiKey
                          : feynmanPrefs.openaiApiKey
                      }
                      onChange={(e) =>
                        setFeynmanPrefs(
                          saveFeynmanAiPreferences(
                            feynmanPrefs.byokProvider === 'gemini'
                              ? { geminiApiKey: e.target.value }
                              : feynmanPrefs.byokProvider === 'claude'
                              ? { claudeApiKey: e.target.value }
                              : { openaiApiKey: e.target.value }
                          )
                        )
                      }
                      placeholder={
                        feynmanPrefs.byokProvider === 'gemini'
                          ? 'Paste Gemini API key...'
                          : feynmanPrefs.byokProvider === 'claude'
                          ? 'Paste Claude API key...'
                          : 'Paste OpenAI API key...'
                      }
                      className="sm:col-span-2 bg-oled-bg border border-oled-border rounded-lg px-2.5 py-1.5 text-xs font-mono text-white focus:outline-none focus:border-brand-500"
                    />
                  </div>
                )}
              </>
            )}
          </section>

          {/* Vault Backup & Restore */}
          <section className="bg-oled-card border border-oled-border rounded-xl p-4">
            <h3 className="text-xs font-semibold uppercase tracking-wider text-oled-muted mb-3 flex items-center gap-1.5">
              <Database className="w-3.5 h-3.5 text-brand-400" />
              Cross-Device Vault Portability
            </h3>
            <p className="text-xs text-oled-muted mb-4 leading-relaxed">
              Export your entire study system into a standalone encrypted-ready JSON file. Transfer it between your Galaxy Tab S10 Ultra, iPad, Android phone, and laptop browser.
            </p>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <button
                onClick={handleExportVault}
                className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-brand-500 hover:bg-brand-600 text-white font-medium text-xs transition shadow-sm"
              >
                <Download className="w-4 h-4" />
                Export Vault (.fey)
              </button>

              <label className="flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl bg-zinc-800 hover:bg-zinc-700 border border-oled-border text-zinc-200 font-medium text-xs cursor-pointer transition">
                <Upload className="w-4 h-4" />
                <span>Import Vault (.fey / .json)</span>
                <input
                  type="file"
                  accept=".fey,.json,application/json"
                  onChange={handleImportVault}
                  className="hidden"
                />
              </label>
            </div>
          </section>

          {/* Database Metrics & Storage */}
          <section className="bg-oled-card border border-oled-border rounded-xl p-4">
            <div className="flex items-center justify-between gap-2 mb-3">
              <h3 className="text-xs font-semibold uppercase tracking-wider text-oled-muted">
                Vault Contents & Diagnostics
              </h3>

              {/* Storage Protected status indicator */}
              {storageProtected ? (
                <span
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/25 text-emerald-400 text-[11px] font-medium"
                  title="navigator.storage.persist() granted — browser protects IndexedDB from automatic eviction"
                >
                  <ShieldCheck className="w-3.5 h-3.5" />
                  Storage Protected
                </span>
              ) : (
                <button
                  type="button"
                  onClick={handleRequestStoragePersist}
                  className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-amber-500/15 border border-amber-500/25 text-amber-300 hover:bg-amber-500/25 text-[11px] font-medium transition"
                  title="Click to request persistent storage protection via navigator.storage.persist()"
                >
                  <ShieldAlert className="w-3.5 h-3.5" />
                  {storageProtected === false ? 'Protect Storage' : 'Checking Storage...'}
                </button>
              )}
            </div>
            <div className="grid grid-cols-3 gap-2 mb-3">
              <div className="bg-oled-bg p-2.5 rounded-lg border border-oled-border text-center">
                <span className="text-base font-bold text-white block">{stats.notes}</span>
                <span className="text-[10px] text-oled-muted uppercase">Notes</span>
              </div>
              <div className="bg-oled-bg p-2.5 rounded-lg border border-oled-border text-center">
                <span className="text-base font-bold text-white block">{stats.nodes}</span>
                <span className="text-[10px] text-oled-muted uppercase">Mind Nodes</span>
              </div>
              <div className="bg-oled-bg p-2.5 rounded-lg border border-oled-border text-center">
                <span className="text-base font-bold text-white block">{stats.cards}</span>
                <span className="text-[10px] text-oled-muted uppercase">Flashcards</span>
              </div>
              <div className="bg-oled-bg p-2.5 rounded-lg border border-oled-border text-center">
                <span className="text-base font-bold text-white block">{stats.tasks}</span>
                <span className="text-[10px] text-oled-muted uppercase">Tasks</span>
              </div>
              <div className="bg-oled-bg p-2.5 rounded-lg border border-oled-border text-center">
                <span className="text-base font-bold text-white block">{stats.books}</span>
                <span className="text-[10px] text-oled-muted uppercase">Books</span>
              </div>
              <div className="bg-oled-bg p-2.5 rounded-lg border border-oled-border text-center">
                <span className="text-base font-bold text-white block">{stats.sessions}</span>
                <span className="text-[10px] text-oled-muted uppercase">Feynman</span>
              </div>
            </div>

            <p className="text-xs text-oled-muted font-mono">{storageUsage}</p>
          </section>

          {/* Tablet & Stylus Ergonomics Info */}
          <section className="bg-oled-card border border-oled-border rounded-xl p-4 flex items-start gap-3">
            <Tablet className="w-5 h-5 text-accent-400 flex-shrink-0 mt-0.5" />
            <div>
              <h4 className="text-xs font-semibold text-white">Stylus & Tablet Ergonomics</h4>
              <p className="text-xs text-oled-muted mt-1 leading-relaxed">
                StudyFey uses native <code className="text-accent-300">PointerEvent</code> pressure detection and CSS <code className="text-accent-300">touch-action: none</code>. When drawing with S-Pen, Apple Pencil, or USI styluses, multi-touch gestures and palm resting are automatically rejected.
              </p>
            </div>
          </section>

          {/* Danger Zone */}
          <div className="pt-2 border-t border-oled-border flex justify-end">
            <button
              onClick={handleResetToSampleData}
              className="text-xs text-red-400 hover:text-red-300 hover:underline flex items-center gap-1.5 transition"
            >
              <Trash2 className="w-3.5 h-3.5" />
              Reset to Starter Sample Content
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};
