import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Check,
  Clock,
  Download,
  Film,
  FolderOpen,
  Loader2,
  Pin,
  WifiOff,
} from 'lucide-react';
import {
  buildEmbedDirective,
  downloadDirectVideoToOffline,
  formatTimestamp,
  parseTimestampToSeconds,
  parseVideoUrl,
} from '../utils/embedParser';
import { getEmbedMediaBlob, saveEmbedMediaBlob } from '../db/embedMediaDb';
import { isAndroidNativeBridgeAvailable, openNativeFilePicker } from '../utils/nativeBridge';

interface BlendedVideoEmbedProps {
  source: string;
  offlineAssetId?: string;
  title?: string;
  rawDirective: string;
  isLightPaper: boolean;
  isSepiaPaper?: boolean;
  onPinTimestamp?: (formattedTime: string) => void;
  onReplaceDirective?: (oldDirective: string, newDirective: string) => void;
}

export interface VideoSeekEventDetail {
  seconds: number;
  label: string;
}

export function dispatchVideoSeekEvent(seconds: number, label: string): void {
  window.dispatchEvent(
    new CustomEvent<VideoSeekEventDetail>('studyfey-video-seek', {
      detail: { seconds, label },
    })
  );
}

export const BlendedVideoEmbed: React.FC<BlendedVideoEmbedProps> = ({
  source,
  offlineAssetId,
  title,
  rawDirective,
  isLightPaper,
  isSepiaPaper = false,
  onPinTimestamp,
  onReplaceDirective,
}) => {
  const parsed = useMemo(() => parseVideoUrl(source), [source]);
  const videoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [controlsVisible, setControlsVisible] = useState(false);
  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null);
  const [localName, setLocalName] = useState<string>(title || '');
  const [cachingOffline, setCachingOffline] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [manualTimePrompt, setManualTimePrompt] = useState(false);
  const [manualTimeInput, setManualTimeInput] = useState('00:00');
  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => setIsOnline(false);
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, []);

  // Load cached/local video Blob from IndexedDB and revoke object URL cleanly on unmount
  useEffect(() => {
    if (!offlineAssetId) {
      setLocalBlobUrl(null);
      return;
    }
    let cancelled = false;
    let createdUrl: string | null = null;

    (async () => {
      try {
        const rec = await getEmbedMediaBlob(offlineAssetId);
        if (cancelled || !rec?.blob) return;
        createdUrl = URL.createObjectURL(rec.blob);
        setLocalBlobUrl(createdUrl);
        if (!title && rec.name) setLocalName(rec.name);
      } catch {
        // ignore
      }
    })();

    return () => {
      cancelled = true;
      if (createdUrl) {
        try {
          URL.revokeObjectURL(createdUrl);
        } catch {
          // ignore
        }
      }
    };
  }, [offlineAssetId, title]);

  // Listen for clicks on [MM:SS] timestamp chips in the host note
  useEffect(() => {
    const handleSeek = (ev: Event) => {
      const detail = (ev as CustomEvent<VideoSeekEventDetail>).detail;
      if (!detail || !Number.isFinite(detail.seconds)) return;

      if (videoRef.current) {
        videoRef.current.currentTime = detail.seconds;
        videoRef.current.play().catch(() => {});
        videoRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        return;
      }

      if (iframeRef.current && iframeRef.current.contentWindow) {
        if (parsed.provider === 'youtube') {
          iframeRef.current.contentWindow.postMessage(
            JSON.stringify({
              event: 'command',
              func: 'seekTo',
              args: [detail.seconds, true],
            }),
            'https://www.youtube-nocookie.com'
          );
          iframeRef.current.contentWindow.postMessage(
            JSON.stringify({
              event: 'command',
              func: 'playVideo',
              args: [],
            }),
            'https://www.youtube-nocookie.com'
          );
          iframeRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        } else if (parsed.provider === 'vimeo') {
          iframeRef.current.contentWindow.postMessage(
            JSON.stringify({
              method: 'setCurrentTime',
              value: detail.seconds,
            }),
            'https://player.vimeo.com'
          );
          iframeRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
        }
      }
    };

    window.addEventListener('studyfey-video-seek', handleSeek);
    return () => window.removeEventListener('studyfey-video-seek', handleSeek);
  }, [parsed.provider]);

  const handlePinTimestampClick = () => {
    if (!onPinTimestamp) return;
    if (videoRef.current) {
      const formatted = formatTimestamp(videoRef.current.currentTime || 0);
      onPinTimestamp(formatted);
      setStatusMessage(`Pinned [${formatted}]`);
      window.setTimeout(() => setStatusMessage(null), 1800);
      return;
    }
    // For cross-origin YouTube/Vimeo iframes, let user confirm/type exact playback time
    setManualTimePrompt(true);
  };

  const handleSubmitManualTimestamp = (e: React.FormEvent) => {
    e.preventDefault();
    if (!onPinTimestamp) return;
    const secs = parseTimestampToSeconds(manualTimeInput);
    const formatted = secs !== null ? formatTimestamp(secs) : '00:00';
    onPinTimestamp(formatted);
    setManualTimePrompt(false);
    setStatusMessage(`Pinned [${formatted}]`);
    window.setTimeout(() => setStatusMessage(null), 1800);
  };

  const handleCacheDirectVideo = async () => {
    if (cachingOffline || parsed.provider !== 'direct') return;
    setCachingOffline(true);
    setStatusMessage(null);
    try {
      const res = await downloadDirectVideoToOffline(source);
      if (onReplaceDirective) {
        const updated = buildEmbedDirective('video', source, {
          asset: res.assetId,
          title: title || res.name,
        });
        onReplaceDirective(rawDirective, updated);
      }
      setStatusMessage('Saved offline');
    } catch (err) {
      setStatusMessage(err instanceof Error ? err.message : 'Failed to cache video.');
    } finally {
      setCachingOffline(false);
    }
  };

  const attachLocalVideoFile = async (file: File) => {
    const ext = file.name.split('.').pop()?.toLowerCase() || '';
    if (!['mp4', 'webm', 'm4v', 'ogg'].includes(ext) && !file.type.startsWith('video/')) {
      setStatusMessage('Please choose an .mp4 or .webm video file.');
      return;
    }
    setCachingOffline(true);
    try {
      const saved = await saveEmbedMediaBlob(file, {
        kind: 'video',
        name: file.name,
        mimeType: file.type || (ext === 'webm' ? 'video/webm' : 'video/mp4'),
      });
      if (onReplaceDirective) {
        const updated = buildEmbedDirective('video', source === 'local' ? 'local' : source, {
          asset: saved.id,
          title: file.name,
        });
        onReplaceDirective(rawDirective, updated);
      }
      setStatusMessage('Local video attached for offline playback');
    } catch {
      setStatusMessage('Could not store local video in IndexedDB.');
    } finally {
      setCachingOffline(false);
    }
  };

  const handlePickLocalVideo = async () => {
    if (isAndroidNativeBridgeAvailable()) {
      try {
        const picked = await openNativeFilePicker('.mp4,.webm,video/mp4,video/webm');
        if (picked) await attachLocalVideoFile(picked);
        return;
      } catch {
        // fall back to hidden input
      }
    }
    fileInputRef.current?.click();
  };

  const pillSurface = isLightPaper
    ? isSepiaPaper
      ? 'bg-[#EFE4CC]/95 text-[#3B2E1E] border-[#D8C7A8]'
      : 'bg-white/95 text-zinc-700 border-zinc-200'
    : 'bg-[#1D2027]/95 text-zinc-200 border-zinc-700/70';

  const mutedText = isLightPaper
    ? isSepiaPaper
      ? 'text-[#6E5C46]'
      : 'text-zinc-500'
    : 'text-zinc-400';

  const usingHtml5Player = Boolean(localBlobUrl || parsed.provider === 'direct');
  const html5Src = localBlobUrl || parsed.directUrl || '';

  return (
    <div
      className="group relative my-4"
      onClick={() => setControlsVisible((v) => !v)}
      data-testid="blended_video_embed"
    >
      <input
        ref={fileInputRef}
        type="file"
        accept=".mp4,.webm,video/mp4,video/webm"
        className="hidden"
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) void attachLocalVideoFile(f);
          e.target.value = '';
        }}
      />

      {/* Hover/tap floating action pill */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute right-2 top-2 z-20 flex flex-wrap items-center gap-1 rounded-full border px-2 py-1 text-[11px] backdrop-blur-md transition-opacity duration-150 ${pillSurface} ${
          controlsVisible || manualTimePrompt || cachingOffline
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'
        }`}
      >
        {onPinTimestamp && (
          <button
            type="button"
            onClick={handlePinTimestampClick}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium text-brand-400 hover:bg-brand-500/15 transition-colors"
            title="Insert clickable [MM:SS] timestamp chip into note"
          >
            <Pin className="w-3 h-3" />
            Pin Timestamp
          </button>
        )}

        {parsed.provider === 'direct' && !offlineAssetId && (
          <button
            type="button"
            onClick={handleCacheDirectVideo}
            disabled={cachingOffline}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium hover:bg-white/10 transition-colors disabled:opacity-50"
            title="Cache direct .mp4/.webm video into IndexedDB"
          >
            {cachingOffline ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Download className="w-3 h-3" />
            )}
            Save Offline
          </button>
        )}

        {!offlineAssetId && (
          <button
            type="button"
            onClick={handlePickLocalVideo}
            disabled={cachingOffline}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium hover:bg-white/10 transition-colors"
            title="Attach local .mp4/.webm file for offline playback"
          >
            <FolderOpen className="w-3 h-3" />
            Attach Local
          </button>
        )}

        {offlineAssetId && (
          <span className="inline-flex items-center gap-0.5 px-1.5 text-emerald-400">
            <Check className="w-3 h-3" />
            Offline
          </span>
        )}
      </div>

      {/* Manual timestamp popover for YouTube/Vimeo iframes */}
      {manualTimePrompt && (
        <form
          onSubmit={handleSubmitManualTimestamp}
          onClick={(e) => e.stopPropagation()}
          className={`mb-2 flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-xs ${pillSurface}`}
        >
          <Clock className="w-3.5 h-3.5 text-brand-400" />
          <span>Timestamp (MM:SS):</span>
          <input
            type="text"
            value={manualTimeInput}
            onChange={(e) => setManualTimeInput(e.target.value)}
            placeholder="03:42"
            autoFocus
            className="w-20 rounded bg-black/20 px-2 py-0.5 font-mono text-xs focus:outline-none focus:ring-1 focus:ring-brand-400"
          />
          <button
            type="submit"
            className="rounded bg-brand-500 px-2 py-0.5 text-[11px] font-semibold text-white hover:bg-brand-600"
          >
            Insert
          </button>
          <button
            type="button"
            onClick={() => setManualTimePrompt(false)}
            className="text-[11px] opacity-70 hover:opacity-100"
          >
            Cancel
          </button>
        </form>
      )}

      {/* Blended responsive 16:9 video player */}
      {usingHtml5Player && html5Src ? (
        <div className="w-full overflow-hidden rounded-md bg-black/90">
          <video
            ref={videoRef}
            src={html5Src}
            controls
            playsInline
            preload="metadata"
            className="w-full max-h-[420px] aspect-video"
          />
        </div>
      ) : (parsed.provider === 'youtube' || parsed.provider === 'vimeo') && parsed.embedUrl ? (
        isOnline ? (
          <div className="w-full overflow-hidden rounded-md bg-black/85 aspect-video">
            <iframe
              ref={iframeRef}
              src={parsed.embedUrl}
              title={localName || title || 'Embedded Video'}
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              loading="lazy"
              className="w-full h-full border-0"
            />
          </div>
        ) : (
          <div className="flex flex-wrap items-center justify-between gap-2 border-l-2 border-amber-500/60 pl-4 py-2 text-xs">
            <div className="flex items-center gap-2">
              <WifiOff className="w-4 h-4 text-amber-400" />
              <span>
                Online stream unavailable offline ({parsed.domain}). Attach a local .mp4/.webm file to watch offline.
              </span>
            </div>
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                void handlePickLocalVideo();
              }}
              className="rounded-full bg-brand-500/15 px-2.5 py-1 text-brand-400 font-medium hover:bg-brand-500/25"
            >
              Attach Local Video
            </button>
          </div>
        )
      ) : (
        <div className={`flex items-center gap-2 border-l-2 border-zinc-600/60 pl-3 py-1.5 text-xs ${mutedText}`}>
          <Film className="w-4 h-4" />
          <span>Unsupported or missing video source ({source}).</span>
        </div>
      )}

      {(localName || statusMessage) && (
        <div className={`mt-1 flex items-center justify-between text-[11px] ${mutedText}`}>
          <span className="truncate">{localName}</span>
          {statusMessage && <span className="text-brand-400 font-medium">{statusMessage}</span>}
        </div>
      )}
    </div>
  );
};
