import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Download,
  FolderArchive,
  GitMerge,
  HardDrive,
  RefreshCw,
  RotateCcw,
  ShieldCheck,
  Upload,
  X,
} from 'lucide-react';
import {
  AUTO_BACKUP_SETTINGS_EVENT,
  downloadRollingBackup,
  formatBackupSize,
  formatBackupTimestamp,
  listRollingBackups,
  loadAutoBackupSettings,
  parseVaultBackupText,
  readRollingBackupText,
  restoreVaultSnapshot,
  runVaultBackup,
  saveAutoBackupSettings,
  type AutoBackupFrequency,
  type AutoBackupSettings,
  type ParsedBackupPreview,
  type RestoreMode,
  type RollingBackupMeta,
} from '../utils/vaultBackup';
import {
  isAndroidNativeBridgeAvailable,
  openNativeFilePicker,
} from '../utils/nativeBridge';

interface VaultBackupSectionProps {
  onStatusMessage?: (msg: { text: string; type: 'success' | 'error' }) => void;
  onVaultRestored?: () => void;
}

export const VaultBackupSection: React.FC<VaultBackupSectionProps> = ({
  onStatusMessage,
  onVaultRestored,
}) => {
  const [settings, setSettings] = useState<AutoBackupSettings>(() =>
    loadAutoBackupSettings()
  );
  const [rollingBackups, setRollingBackups] = useState<RollingBackupMeta[]>([]);
  const [isBackingUp, setIsBackingUp] = useState(false);
  const [isRestoring, setIsRestoring] = useState(false);
  const [pendingRestore, setPendingRestore] = useState<{
    sourceLabel: string;
    preview: ParsedBackupPreview;
  } | null>(null);

  const restoreInputRef = useRef<HTMLInputElement | null>(null);

  const refreshRollingList = useCallback(async () => {
    try {
      const list = await listRollingBackups();
      setRollingBackups(list);
    } catch {
      setRollingBackups([]);
    }
  }, []);

  useEffect(() => {
    void refreshRollingList();
    const onSettingsSync = () => {
      setSettings(loadAutoBackupSettings());
      void refreshRollingList();
    };
    window.addEventListener(AUTO_BACKUP_SETTINGS_EVENT, onSettingsSync);
    return () => window.removeEventListener(AUTO_BACKUP_SETTINGS_EVENT, onSettingsSync);
  }, [refreshRollingList]);

  const updateSettings = (patch: Partial<AutoBackupSettings>) => {
    const next = saveAutoBackupSettings(patch);
    setSettings(next);
  };

  const handleBackupNow = async () => {
    if (isBackingUp) return;
    setIsBackingUp(true);
    try {
      const saved = await runVaultBackup({
        includeBinaries: settings.includeBinaries,
        triggerDownload: true,
      });
      setSettings(loadAutoBackupSettings());
      await refreshRollingList();
      onStatusMessage?.({
        text: `Vault backup saved (${formatBackupSize(saved.sizeBytes)}) to ${saved.location}. Last 5 snapshots retained.`,
        type: 'success',
      });
    } catch (err) {
      onStatusMessage?.({
        text: `Backup failed: ${(err as Error).message}`,
        type: 'error',
      });
    } finally {
      setIsBackingUp(false);
    }
  };

  const stageBackupTextForConfirmation = (text: string, sourceLabel: string) => {
    try {
      const preview = parseVaultBackupText(text);
      setPendingRestore({ sourceLabel, preview });
    } catch (err) {
      onStatusMessage?.({
        text: `Could not read backup: ${(err as Error).message}`,
        type: 'error',
      });
    }
  };

  const handlePickRestoreFile = async () => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker('.json,.fey,application/json');
        if (!picked) return;
        const text = await picked.text();
        stageBackupTextForConfirmation(text, picked.name);
      } catch (err) {
        onStatusMessage?.({
          text: `Could not open backup file: ${(err as Error).message}`,
          type: 'error',
        });
      }
      return;
    }
    restoreInputRef.current?.click();
  };

  const handleRestoreFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    try {
      const text = await file.text();
      stageBackupTextForConfirmation(text, file.name);
    } catch (err) {
      onStatusMessage?.({
        text: `Could not read "${file.name}": ${(err as Error).message}`,
        type: 'error',
      });
    }
  };

  const handleOpenRollingRestore = async (item: RollingBackupMeta) => {
    try {
      const text = await readRollingBackupText(item.fileName);
      stageBackupTextForConfirmation(text, item.fileName);
    } catch (err) {
      onStatusMessage?.({
        text: `Could not load snapshot: ${(err as Error).message}`,
        type: 'error',
      });
    }
  };

  const handleDownloadRolling = async (item: RollingBackupMeta) => {
    try {
      await downloadRollingBackup(item.fileName);
      onStatusMessage?.({
        text: `Exported ${item.fileName} (${formatBackupSize(item.sizeBytes)}).`,
        type: 'success',
      });
    } catch (err) {
      onStatusMessage?.({
        text: `Download failed: ${(err as Error).message}`,
        type: 'error',
      });
    }
  };

  const handleConfirmRestore = async (mode: RestoreMode) => {
    if (!pendingRestore || isRestoring) return;
    setIsRestoring(true);
    try {
      const result = await restoreVaultSnapshot(pendingRestore.preview, mode);
      setPendingRestore(null);
      onVaultRestored?.();
      onStatusMessage?.({
        text: result.summary,
        type: 'success',
      });
    } catch (err) {
      onStatusMessage?.({
        text: `Restore failed: ${(err as Error).message}`,
        type: 'error',
      });
    } finally {
      setIsRestoring(false);
    }
  };

  const latestMeta = rollingBackups[0] || null;
  const latestTimestamp = settings.lastBackupAt || latestMeta?.timestamp || null;
  const latestSize = settings.lastBackupSizeBytes || latestMeta?.sizeBytes || null;
  const latestLocation =
    settings.lastBackupLocation || latestMeta?.location || 'Documents/StudyFey_Backups/';

  return (
    <section className="bg-oled-panel border border-oled-border rounded-2xl p-5 space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 className="text-sm font-bold text-white flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400" />
            <span>Backup &amp; Data Safety</span>
          </h2>
          <p className="text-xs text-oled-muted mt-0.5 leading-relaxed">
            Automatic rolling <code className="text-brand-400">.json</code> snapshots rotate cleanly to keep your last 5 backups under <code className="text-brand-400">StudyFey_Backups/</code>.
          </p>
        </div>

        {/* Auto-Backup Vault Toggle */}
        <div className="flex items-center gap-2.5 px-3 py-1.5 rounded-xl bg-oled-card border border-oled-border">
          <span className="text-xs font-semibold text-white">Auto-Backup Vault</span>
          <button
            type="button"
            role="switch"
            aria-checked={settings.autoBackupEnabled}
            aria-label="Auto-Backup Vault"
            onClick={() =>
              updateSettings({ autoBackupEnabled: !settings.autoBackupEnabled })
            }
            className={`relative inline-flex h-6 w-11 flex-shrink-0 items-center rounded-full transition-colors ${
              settings.autoBackupEnabled ? 'bg-emerald-500' : 'bg-zinc-600'
            }`}
          >
            <span
              className="inline-block h-4 w-4 rounded-full bg-white shadow transition-transform"
              style={{
                transform: settings.autoBackupEnabled
                  ? 'translateX(22px)'
                  : 'translateX(4px)',
              }}
            />
          </button>
        </div>
      </div>

      {/* Frequency Selector & Binary Exclusion Option */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
        <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-2">
          <label className="text-[11px] font-bold uppercase tracking-wider text-oled-muted block">
            Backup Frequency
          </label>
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                {
                  id: 'daily_or_close',
                  label: 'On App Close / Every 24h',
                },
                {
                  id: 'manual',
                  label: 'Manual Only',
                },
              ] as Array<{ id: AutoBackupFrequency; label: string }>
            ).map((opt) => {
              const active = settings.frequency === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  disabled={!settings.autoBackupEnabled && opt.id === 'daily_or_close'}
                  onClick={() => updateSettings({ frequency: opt.id })}
                  className={`px-3 py-2 rounded-xl border text-[11px] font-semibold transition text-center ${
                    active
                      ? 'bg-brand-500/15 border-brand-400 text-white'
                      : 'bg-oled-panel border-oled-border text-oled-muted hover:text-white'
                  } disabled:opacity-45`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Latest Backup Info Card */}
        <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border flex flex-col justify-between gap-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-bold uppercase tracking-wider text-oled-muted flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-brand-400" />
              <span>Latest Backup Snapshot</span>
            </span>
            {latestSize ? (
              <span className="px-2 py-0.5 rounded-full bg-emerald-500/15 border border-emerald-500/30 text-[10px] font-mono font-semibold text-emerald-400">
                {formatBackupSize(latestSize)}
              </span>
            ) : (
              <span className="px-2 py-0.5 rounded-full bg-oled-panel border border-oled-border text-[10px] font-mono text-oled-muted">
                No snapshot yet
              </span>
            )}
          </div>
          <div className="text-xs font-semibold text-white">
            {latestTimestamp ? formatBackupTimestamp(latestTimestamp) : 'Run Backup Now to create your first snapshot'}
          </div>
          <div className="text-[10px] font-mono text-oled-muted truncate" title={latestLocation}>
            {latestLocation}
          </div>
        </div>
      </div>

      {/* Compact Backup Checkbox (Exclude Large PDF/EPUB Binaries by Default) */}
      <label className="flex items-start gap-2.5 p-3 rounded-xl bg-oled-card/70 border border-oled-border cursor-pointer select-none">
        <input
          type="checkbox"
          checked={settings.includeBinaries}
          onChange={(e) => updateSettings({ includeBinaries: e.target.checked })}
          className="mt-0.5 rounded border-zinc-600 accent-brand-500"
        />
        <div className="min-w-0">
          <div className="text-xs font-semibold text-white">
            Include imported PDF / EPUB binary files in backup
          </div>
          <p className="text-[11px] text-oled-muted leading-snug mt-0.5">
            Off by default to keep backups compact and fast. Notes, stylus stroke JSONs, flashcards, SM-2 review schedules, templates, page annotations, and book metadata are always included.
          </p>
        </div>
      </label>

      {/* Primary Action Buttons: Backup Now & Restore from Backup File */}
      <input
        ref={restoreInputRef}
        type="file"
        accept=".json,.fey,application/json"
        onChange={handleRestoreFileChange}
        className="sr-only"
      />
      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <button
          type="button"
          onClick={() => void handleBackupNow()}
          disabled={isBackingUp}
          className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-semibold text-xs transition shadow-sm disabled:opacity-50"
        >
          {isBackingUp ? (
            <RefreshCw className="w-4 h-4 animate-spin" />
          ) : (
            <FolderArchive className="w-4 h-4" />
          )}
          <span>{isBackingUp ? 'Creating Snapshot...' : 'Backup Now'}</span>
        </button>

        <button
          type="button"
          onClick={() => void handlePickRestoreFile()}
          className="flex items-center justify-center gap-2 px-4 py-3 rounded-xl bg-oled-card hover:bg-oled-hover border border-oled-border text-white font-semibold text-xs transition"
        >
          <Upload className="w-4 h-4 text-brand-400" />
          <span>Restore from Backup File</span>
        </button>
      </div>

      {/* Rolling Backup History (Last 5) */}
      {rollingBackups.length > 0 && (
        <div className="space-y-2 pt-1">
          <div className="flex items-center justify-between">
            <span className="text-[11px] font-bold uppercase tracking-wider text-oled-muted flex items-center gap-1.5">
              <HardDrive className="w-3.5 h-3.5 text-brand-400" />
              <span>Rolling Local Snapshots ({rollingBackups.length}/5)</span>
            </span>
          </div>

          <div className="space-y-1.5">
            {rollingBackups.map((item) => (
              <div
                key={item.fileName}
                className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 rounded-xl bg-oled-card border border-oled-border text-xs"
              >
                <div className="min-w-0">
                  <div className="font-mono text-[11px] font-semibold text-white truncate">
                    {item.fileName}
                  </div>
                  <div className="text-[10px] text-oled-muted">
                    {formatBackupTimestamp(item.timestamp)} • {formatBackupSize(item.sizeBytes)}
                  </div>
                </div>
                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    type="button"
                    onClick={() => void handleOpenRollingRestore(item)}
                    className="px-2.5 py-1 rounded-lg bg-brand-500/15 hover:bg-brand-500/25 border border-brand-500/35 text-brand-300 text-[11px] font-semibold flex items-center gap-1 transition"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Restore</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleDownloadRolling(item)}
                    className="p-1.5 rounded-lg bg-oled-panel hover:bg-oled-hover border border-oled-border text-oled-muted hover:text-white transition"
                    title="Download JSON Copy"
                    aria-label={`Download ${item.fileName}`}
                  >
                    <Download className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Restore Confirmation Dialog: Merge with Existing Data vs Full Replace */}
      {pendingRestore && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
          onClick={() => {
            if (!isRestoring) setPendingRestore(null);
          }}
        >
          <div
            className="w-full max-w-lg bg-oled-panel border border-oled-border rounded-2xl shadow-2xl overflow-hidden"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-4 border-b border-oled-border bg-oled-card/60">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="w-9 h-9 rounded-xl bg-brand-500/15 border border-brand-500/30 flex items-center justify-center text-brand-400 flex-shrink-0">
                  <RotateCcw className="w-4 h-4" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white">Restore Vault Backup</h3>
                  <p className="text-[11px] font-mono text-oled-muted truncate">
                    {pendingRestore.sourceLabel}
                  </p>
                </div>
              </div>
              <button
                type="button"
                disabled={isRestoring}
                onClick={() => setPendingRestore(null)}
                className="p-1.5 rounded-lg text-oled-muted hover:text-white hover:bg-oled-hover"
                aria-label="Close restore dialog"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <div className="p-5 space-y-4">
              <div className="p-3.5 rounded-xl bg-oled-card border border-oled-border space-y-2">
                <div className="flex items-center justify-between text-xs">
                  <span className="text-oled-muted">Snapshot Created</span>
                  <span className="font-mono text-white font-semibold">
                    {formatBackupTimestamp(Date.parse(pendingRestore.preview.exportedAt))}
                  </span>
                </div>
                <div className="grid grid-cols-3 sm:grid-cols-6 gap-2 pt-1">
                  {[
                    { label: 'Notes', count: pendingRestore.preview.counts.notes },
                    { label: 'Strokes', count: pendingRestore.preview.counts.strokes },
                    { label: 'Cards', count: pendingRestore.preview.counts.cards },
                    { label: 'Books', count: pendingRestore.preview.counts.books },
                    { label: 'Templates', count: pendingRestore.preview.counts.templates },
                    { label: 'Tasks', count: pendingRestore.preview.counts.tasks },
                  ].map((stat) => (
                    <div
                      key={stat.label}
                      className="rounded-lg bg-oled-panel border border-oled-border py-1.5 px-1 text-center"
                    >
                      <div className="text-xs font-extrabold text-white">{stat.count}</div>
                      <div className="text-[9px] text-oled-muted uppercase">{stat.label}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div className="space-y-2.5">
                <button
                  type="button"
                  disabled={isRestoring}
                  onClick={() => void handleConfirmRestore('merge')}
                  className="w-full p-3.5 rounded-xl bg-emerald-500/15 hover:bg-emerald-500/25 border border-emerald-500/40 text-left flex items-start gap-3 transition disabled:opacity-50"
                >
                  <GitMerge className="w-5 h-5 text-emerald-400 flex-shrink-0 mt-0.5" />
                  <div className="min-w-0">
                    <div className="text-xs font-bold text-white flex items-center gap-2">
                      <span>Merge with Existing Data</span>
                      <span className="px-1.5 py-0.5 rounded bg-emerald-500/25 text-emerald-300 text-[10px] font-semibold">
                        Recommended
                      </span>
                    </div>
                    <p className="text-[11px] text-oled-muted mt-0.5 leading-snug">
                      Upserts matching IDs from the backup while keeping any newer local notes, cards, and imported PDF/EPUB binaries intact.
                    </p>
                  </div>
                </button>

                {pendingRestore.preview.kind !== 'single-notebook' && (
                  <button
                    type="button"
                    disabled={isRestoring}
                    onClick={() => void handleConfirmRestore('replace')}
                    className="w-full p-3.5 rounded-xl bg-red-500/10 hover:bg-red-500/20 border border-red-500/35 text-left flex items-start gap-3 transition disabled:opacity-50"
                  >
                    <AlertTriangle className="w-5 h-5 text-red-400 flex-shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-red-200">Full Replace</div>
                      <p className="text-[11px] text-red-300/80 mt-0.5 leading-snug">
                        Clears current vault tables and replaces them completely with the records in this backup file.
                      </p>
                    </div>
                  </button>
                )}
              </div>

              {isRestoring && (
                <div className="flex items-center justify-center gap-2 text-xs text-brand-300 font-medium pt-1">
                  <CheckCircle2 className="w-4 h-4 animate-pulse" />
                  <span>Restoring vault and refreshing workspaces...</span>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
