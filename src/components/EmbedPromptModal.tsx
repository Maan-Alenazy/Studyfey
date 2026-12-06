import React, { useEffect, useRef, useState } from 'react';
import {
  Download,
  Film,
  FolderOpen,
  Globe,
  Image as ImageIcon,
  Loader2,
  X,
} from 'lucide-react';
import {
  buildEmbedDirective,
  fetchAndCacheOfflineArticle,
  parseVideoUrl,
  sanitizeHttpUrl,
} from '../utils/embedParser';
import { saveEmbedMediaBlob } from '../db/embedMediaDb';
import { isAndroidNativeBridgeAvailable, openNativeFilePicker } from '../utils/nativeBridge';

export type EmbedPromptMode = 'web' | 'video' | 'image';

interface EmbedPromptModalProps {
  mode: EmbedPromptMode;
  onInsertDirective: (directive: string) => void;
  onClose: () => void;
}

export const EmbedPromptModal: React.FC<EmbedPromptModalProps> = ({
  mode,
  onInsertDirective,
  onClose,
}) => {
  const [urlInput, setUrlInput] = useState('');
  const [titleInput, setTitleInput] = useState('');
  const [saveOfflineNow, setSaveOfflineNow] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Pre-fill URL from clipboard if valid http(s)://
  useEffect(() => {
    if (mode === 'image') return;
    if (typeof navigator === 'undefined' || !navigator.clipboard?.readText) return;
    navigator.clipboard
      .readText()
      .then((clip) => {
        const safe = sanitizeHttpUrl(clip);
        if (safe) setUrlInput(safe);
      })
      .catch(() => {
        // Clipboard permission optional; silently skip
      });
  }, [mode]);

  const handleSubmitUrl = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (mode === 'web') {
      const safe = sanitizeHttpUrl(urlInput);
      if (!safe) {
        setError('Enter a valid http:// or https:// website URL.');
        return;
      }
      if (saveOfflineNow) {
        setBusy(true);
        try {
          const { article } = await fetchAndCacheOfflineArticle(safe);
          const dir = buildEmbedDirective('web', safe, {
            offline: article.id,
            title: titleInput.trim() || article.title,
          });
          onInsertDirective(dir);
          onClose();
        } catch (err) {
          setError(
            err instanceof Error
              ? err.message
              : 'Could not save offline copy right now. Uncheck Save Offline to embed online.'
          );
        } finally {
          setBusy(false);
        }
        return;
      }

      onInsertDirective(
        buildEmbedDirective('web', safe, {
          title: titleInput.trim() || undefined,
        })
      );
      onClose();
      return;
    }

    if (mode === 'video') {
      const safe = sanitizeHttpUrl(urlInput);
      if (!safe) {
        setError('Enter a YouTube, Vimeo, or direct .mp4/.webm video URL — or pick a local video below.');
        return;
      }
      const parsed = parseVideoUrl(safe);
      if (parsed.provider === 'unknown') {
        setError('Supported online video URLs: YouTube, Vimeo, or direct .mp4 / .webm links.');
        return;
      }
      onInsertDirective(
        buildEmbedDirective('video', safe, {
          title: titleInput.trim() || undefined,
        })
      );
      onClose();
    }
  };

  const handleFileChosen = async (file: File) => {
    setError(null);
    setBusy(true);
    try {
      const ext = file.name.split('.').pop()?.toLowerCase() || '';
      if (mode === 'video') {
        if (!['mp4', 'webm', 'm4v', 'ogg'].includes(ext) && !file.type.startsWith('video/')) {
          setError('Please select a valid .mp4 or .webm video file.');
          return;
        }
        const saved = await saveEmbedMediaBlob(file, {
          kind: 'video',
          name: file.name,
          mimeType: file.type || (ext === 'webm' ? 'video/webm' : 'video/mp4'),
        });
        onInsertDirective(
          buildEmbedDirective('video', 'local', {
            asset: saved.id,
            title: titleInput.trim() || file.name,
          })
        );
        onClose();
      } else if (mode === 'image') {
        if (!file.type.startsWith('image/') && !['png', 'jpg', 'jpeg', 'webp'].includes(ext)) {
          setError('Please select a PNG, JPG, or WebP image.');
          return;
        }
        const saved = await saveEmbedMediaBlob(file, {
          kind: 'note-image',
          name: file.name,
          mimeType: file.type || 'image/png',
        });
        onInsertDirective(
          buildEmbedDirective('image', saved.id, {
            asset: saved.id,
            alt: titleInput.trim() || file.name,
          })
        );
        onClose();
      }
    } catch {
      setError('Failed to save file into local IndexedDB media storage.');
    } finally {
      setBusy(false);
    }
  };

  const triggerFilePicker = async () => {
    const accept =
      mode === 'video'
        ? '.mp4,.webm,video/mp4,video/webm'
        : '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';

    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker(accept);
        if (picked) await handleFileChosen(picked);
        return;
      } catch {
        // fall through to browser file input
      }
    }
    fileInputRef.current?.click();
  };

  const acceptAttr =
    mode === 'video'
      ? '.mp4,.webm,video/mp4,video/webm'
      : '.png,.jpg,.jpeg,.webp,image/png,image/jpeg,image/webp';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm p-0 sm:p-4"
      onClick={onClose}
      data-testid="embed_prompt_modal"
    >
      <div
        className="w-full max-w-full sm:max-w-md rounded-t-2xl sm:rounded-2xl border-t sm:border border-oled-border bg-oled-panel p-5 pb-safe sm:pb-5 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <input
          ref={fileInputRef}
          type="file"
          accept={acceptAttr}
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void handleFileChosen(f);
            e.target.value = '';
          }}
        />

        <div className="flex items-center justify-between mb-4">
          <div className="flex items-center gap-2">
            {mode === 'web' && <Globe className="w-4 h-4 text-sky-400" />}
            {mode === 'video' && <Film className="w-4 h-4 text-rose-400" />}
            {mode === 'image' && <ImageIcon className="w-4 h-4 text-emerald-400" />}
            <h3 className="text-sm font-bold text-white">
              {mode === 'web'
                ? 'Embed Website (/web)'
                : mode === 'video'
                  ? 'Embed Video (/video)'
                  : 'Insert Local Image (/image)'}
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-1 rounded-lg text-oled-muted hover:text-white hover:bg-white/10"
            aria-label="Close modal"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmitUrl} className="space-y-3">
          {mode !== 'image' && (
            <div>
              <label className="block text-[11px] font-medium text-oled-muted mb-1">
                {mode === 'web'
                  ? 'Webpage URL or domain (auto-adds https://)'
                  : 'YouTube, Vimeo, or direct .mp4/.webm URL'}
              </label>
              <input
                type="text"
                inputMode="url"
                autoCapitalize="off"
                autoCorrect="off"
                spellCheck={false}
                value={urlInput}
                onChange={(e) => setUrlInput(e.target.value)}
                placeholder={
                  mode === 'web'
                    ? 'wikipedia.org or https://en.wikipedia.org/wiki/Feynman_technique'
                    : 'https://www.youtube.com/watch?v=... or youtu.be/...'
                }
                autoFocus
                className="w-full rounded-lg border border-oled-border bg-oled-bg px-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-brand-500"
              />
            </div>
          )}

          <div>
            <label className="block text-[11px] font-medium text-oled-muted mb-1">
              {mode === 'image' ? 'Caption / Alt Text (optional)' : 'Display Title (optional)'}
            </label>
            <input
              type="text"
              value={titleInput}
              onChange={(e) => setTitleInput(e.target.value)}
              placeholder={mode === 'image' ? 'Circuit diagram' : 'Auto-detected if blank'}
              className="w-full rounded-lg border border-oled-border bg-oled-bg px-3 py-2 text-xs text-white placeholder-zinc-500 focus:outline-none focus:border-brand-500"
            />
          </div>

          {mode === 'web' && (
            <label className="flex items-center gap-2 text-xs text-zinc-300 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={saveOfflineNow}
                onChange={(e) => setSaveOfflineNow(e.target.checked)}
                className="rounded border-oled-border accent-brand-500"
              />
              <Download className="w-3.5 h-3.5 text-brand-400" />
              <span>Save clean Offline Reader copy right away</span>
            </label>
          )}

          {error && <p className="text-xs text-amber-400">{error}</p>}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-2">
            {(mode === 'video' || mode === 'image') ? (
              <button
                type="button"
                onClick={triggerFilePicker}
                disabled={busy}
                className="inline-flex items-center gap-1.5 rounded-lg border border-oled-border bg-oled-card px-3 py-2 text-xs font-medium text-zinc-200 hover:bg-white/10 transition-colors disabled:opacity-50"
              >
                {busy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <FolderOpen className="w-3.5 h-3.5 text-brand-400" />}
                {mode === 'video' ? 'Attach Local .mp4 / .webm' : 'Choose Image File'}
              </button>
            ) : (
              <span className="text-[11px] text-oled-muted">
                Saved locally in IndexedDB
              </span>
            )}

            <div className="flex items-center gap-2 ml-auto">
              <button
                type="button"
                onClick={onClose}
                className="px-3 py-1.5 rounded-lg text-xs text-oled-muted hover:text-white"
              >
                Cancel
              </button>
              {mode !== 'image' && (
                <button
                  type="submit"
                  disabled={busy}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-brand-600 transition-colors disabled:opacity-50"
                >
                  {busy && <Loader2 className="w-3.5 h-3.5 animate-spin" />}
                  Embed
                </button>
              )}
            </div>
          </div>
        </form>
      </div>
    </div>
  );
};
