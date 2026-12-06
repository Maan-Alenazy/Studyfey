import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  BookOpen,
  Check,
  Clock,
  Download,
  ExternalLink,
  Film,
  FolderOpen,
  Globe,
  Loader2,
  Maximize2,
  Minimize2,
  Pin,
  RefreshCw,
  WifiOff,
} from 'lucide-react';
import {
  buildEmbedDirective,
  downloadDirectVideoToOffline,
  extractDomainLabel,
  fetchAndCacheOfflineArticle,
  formatTimestamp,
  isLikelyFrameBlockedHost,
  isRestrictedAuthHost,
  parseTimestampToSeconds,
  parseVideoUrl,
  sanitizeHttpUrl,
  sanitizeOfflineArticleHtml,
} from '../utils/embedParser';
import {
  getEmbedMediaBlob,
  getOfflineArticle,
  OfflineArticleRecord,
  saveEmbedMediaBlob,
} from '../db/embedMediaDb';
import {
  isAndroidNativeBridgeAvailable,
  openExternalUrl,
  openNativeFilePicker,
} from '../utils/nativeBridge';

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

export interface EmbedBlockRendererProps {
  kind: 'web' | 'video';
  source: string;
  offlineAssetId?: string;
  title?: string;
  rawDirective: string;
  isLightPaper: boolean;
  isSepiaPaper?: boolean;
  onPinTimestamp?: (formattedTime: string) => void;
  onReplaceDirective?: (oldDirective: string, newDirective: string) => void;
}

const VideoEmbedBlock: React.FC<Omit<EmbedBlockRendererProps, 'kind'>> = ({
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
  const externalUrl = parsed.originalUrl || sanitizeHttpUrl(source);

  const videoRef = useRef<HTMLVideoElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const [localBlobUrl, setLocalBlobUrl] = useState<string | null>(null);
  const [localName, setLocalName] = useState<string>(title || '');
  const [cachingOffline, setCachingOffline] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [manualTimePrompt, setManualTimePrompt] = useState(false);
  const [manualTimeInput, setManualTimeInput] = useState('00:00');
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [reloadNonce, setReloadNonce] = useState(0);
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

  useEffect(() => {
    setIframeLoaded(false);
  }, [parsed.embedUrl, reloadNonce]);

  // Load cached/local video Blob from IndexedDB and revoke cleanly on unmount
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

      if (iframeRef.current && parsed.provider === 'youtube' && parsed.videoId) {
        // Reload embed at requested start second cleanly without requiring enablejsapi origin handshake
        iframeRef.current.src = `https://www.youtube-nocookie.com/embed/${parsed.videoId}?rel=0&modestbranding=1&start=${Math.floor(detail.seconds)}&autoplay=1`;
        iframeRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      } else if (iframeRef.current && iframeRef.current.contentWindow && parsed.provider === 'vimeo') {
        iframeRef.current.contentWindow.postMessage(
          JSON.stringify({
            method: 'setCurrentTime',
            value: detail.seconds,
          }),
          'https://player.vimeo.com'
        );
        iframeRef.current.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    };

    window.addEventListener('studyfey-video-seek', handleSeek);
    return () => window.removeEventListener('studyfey-video-seek', handleSeek);
  }, [parsed.provider, parsed.videoId]);

  const handlePinTimestampClick = () => {
    if (!onPinTimestamp) return;
    if (videoRef.current) {
      const formatted = formatTimestamp(videoRef.current.currentTime || 0);
      onPinTimestamp(formatted);
      setStatusMessage(`Pinned [${formatted}]`);
      window.setTimeout(() => setStatusMessage(null), 1800);
      return;
    }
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

  const cardSurface = isLightPaper
    ? isSepiaPaper
      ? 'bg-[#F4EBD7] border-[#D8C7A8] text-[#2D2418]'
      : 'bg-zinc-50 border-zinc-200 text-zinc-900'
    : 'bg-[#13151B] border-zinc-800 text-zinc-100';

  const headerBar = isLightPaper
    ? isSepiaPaper
      ? 'bg-[#EAE0C8] border-[#D8C7A8] text-[#4E3F2C]'
      : 'bg-zinc-100 border-zinc-200 text-zinc-700'
    : 'bg-[#191C24] border-zinc-800 text-zinc-300';

  const mutedText = isLightPaper
    ? isSepiaPaper
      ? 'text-[#6E5C46]'
      : 'text-zinc-500'
    : 'text-zinc-400';

  const usingHtml5Player = Boolean(localBlobUrl || parsed.provider === 'direct');
  const html5Src = localBlobUrl || parsed.directUrl || '';
  const providerBadge =
    parsed.provider === 'youtube'
      ? 'YouTube'
      : parsed.provider === 'vimeo'
        ? 'Vimeo'
        : localBlobUrl
          ? 'Offline Video'
          : parsed.provider === 'direct'
            ? 'MP4 / WebM'
            : 'Video';

  const iframeSrcWithReload = useMemo(() => {
    if (!parsed.embedUrl) return '';
    if (reloadNonce === 0) return parsed.embedUrl;
    const sep = parsed.embedUrl.includes('?') ? '&' : '?';
    return `${parsed.embedUrl}${sep}_r=${reloadNonce}`;
  }, [parsed.embedUrl, reloadNonce]);

  return (
    <div
      className={`my-4 rounded-xl border overflow-hidden shadow-sm ${cardSurface}`}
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

      {/* Persistent Compact Header Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-[11px] ${headerBar}`}>
        <div className="flex items-center gap-2 min-w-0">
          <Film className="w-3.5 h-3.5 text-rose-400 flex-shrink-0" />
          <span className="font-semibold px-1.5 py-0.5 rounded bg-rose-500/15 text-rose-400 text-[10px] flex-shrink-0">
            {providerBadge}
          </span>
          <span className="font-medium truncate">{localName || title || parsed.domain || 'Video'}</span>
          {!isOnline && !localBlobUrl && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 text-[10px] font-semibold flex-shrink-0">
              <WifiOff className="w-3 h-3" />
              Offline
            </span>
          )}
          {offlineAssetId && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-semibold flex-shrink-0">
              <Check className="w-3 h-3" />
              Cached
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 flex-shrink-0">
          {onPinTimestamp && (
            <button
              type="button"
              onClick={handlePinTimestampClick}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-brand-400 hover:bg-brand-500/15 transition-colors"
              title="Insert clickable [MM:SS] timestamp chip into note"
            >
              <Pin className="w-3 h-3" />
              <span>Pin</span>
            </button>
          )}

          {(parsed.provider === 'youtube' || parsed.provider === 'vimeo') && isOnline && (
            <button
              type="button"
              onClick={() => setReloadNonce((n) => n + 1)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
              title="Reload video player"
              aria-label="Reload video player"
            >
              <RefreshCw className="w-3 h-3" />
            </button>
          )}

          {parsed.provider === 'direct' && !offlineAssetId && (
            <button
              type="button"
              onClick={handleCacheDirectVideo}
              disabled={cachingOffline}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium hover:bg-black/10 dark:hover:bg-white/10 transition-colors disabled:opacity-50"
              title="Cache direct .mp4/.webm video into IndexedDB"
            >
              {cachingOffline ? (
                <Loader2 className="w-3 h-3 animate-spin" />
              ) : (
                <Download className="w-3 h-3" />
              )}
              <span>Save Offline</span>
            </button>
          )}

          {!offlineAssetId && (
            <button
              type="button"
              onClick={handlePickLocalVideo}
              disabled={cachingOffline}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
              title="Attach local .mp4/.webm file for offline playback"
            >
              <FolderOpen className="w-3 h-3" />
              <span className="hidden sm:inline">Local File</span>
            </button>
          )}

          {externalUrl && (
            <button
              type="button"
              onClick={() => openExternalUrl(externalUrl)}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold bg-brand-500/15 text-brand-400 hover:bg-brand-500/25 transition-colors"
              title="Open video in external browser"
            >
              <ExternalLink className="w-3 h-3" />
              <span>Open in Browser</span>
            </button>
          )}
        </div>
      </div>

      {/* Manual timestamp popover for YouTube/Vimeo iframes */}
      {manualTimePrompt && (
        <form
          onSubmit={handleSubmitManualTimestamp}
          className={`flex flex-wrap items-center gap-2 border-b px-3 py-2 text-xs ${headerBar}`}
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
            className="rounded bg-brand-500 px-2.5 py-0.5 text-[11px] font-semibold text-white hover:bg-brand-600"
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

      {/* Video Player Surface */}
      {usingHtml5Player && html5Src ? (
        <div className="w-full bg-black">
          <video
            ref={videoRef}
            src={html5Src}
            controls
            playsInline
            preload="metadata"
            className="w-full max-h-[440px] aspect-video block"
          />
        </div>
      ) : (parsed.provider === 'youtube' || parsed.provider === 'vimeo') && iframeSrcWithReload ? (
        isOnline ? (
          <div className="relative w-full bg-black aspect-video">
            {!iframeLoaded && (
              <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-zinc-950/90 text-zinc-300 z-10 pointer-events-none">
                <Loader2 className="w-5 h-5 animate-spin text-brand-400" />
                <span className="text-xs">Loading {providerBadge} player...</span>
              </div>
            )}
            <iframe
              key={iframeSrcWithReload}
              ref={iframeRef}
              src={iframeSrcWithReload}
              title={localName || title || 'Embedded Video'}
              referrerPolicy="strict-origin-when-cross-origin"
              allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share"
              allowFullScreen
              loading="lazy"
              onLoad={() => setIframeLoaded(true)}
              className="w-full h-full border-0 block"
            />
          </div>
        ) : (
          <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="space-y-1 min-w-0">
              <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
                <WifiOff className="w-4 h-4 flex-shrink-0" />
                <span>Offline — Video stream unavailable without Wi-Fi</span>
              </div>
              {externalUrl && (
                <p className={`text-[11px] font-mono truncate ${mutedText}`}>{externalUrl}</p>
              )}
            </div>
            <div className="flex items-center gap-2 flex-shrink-0">
              <button
                type="button"
                onClick={handlePickLocalVideo}
                className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500/15 px-3 py-1.5 text-xs font-semibold text-brand-400 hover:bg-brand-500/25"
              >
                <FolderOpen className="w-3.5 h-3.5" />
                Attach Local .mp4
              </button>
            </div>
          </div>
        )
      ) : (
        <div className="p-4 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className={`flex items-center gap-2 min-w-0 ${mutedText}`}>
            <AlertCircle className="w-4 h-4 text-amber-400 flex-shrink-0" />
            <span className="truncate">Unsupported video URL ({source})</span>
          </div>
          {externalUrl && (
            <button
              type="button"
              onClick={() => openExternalUrl(externalUrl)}
              className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500/15 px-3 py-1.5 text-xs font-semibold text-brand-400 hover:bg-brand-500/25"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open in External Browser
            </button>
          )}
        </div>
      )}

      {/* Subtle Footer with Fallback Hint & Status */}
      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t text-[11px] ${headerBar}`}>
        <span className={`truncate ${mutedText}`}>
          {statusMessage ||
            (parsed.provider === 'youtube' || parsed.provider === 'vimeo'
              ? 'Playback restricted by uploader? Tap Open in Browser.'
              : externalUrl || 'Local video asset')}
        </span>
        {externalUrl && (
          <button
            type="button"
            onClick={() => openExternalUrl(externalUrl)}
            className="text-brand-400 hover:underline font-medium flex-shrink-0"
          >
            Open in External Browser ↗
          </button>
        )}
      </div>
    </div>
  );
};

const WebEmbedBlock: React.FC<Omit<EmbedBlockRendererProps, 'kind' | 'onPinTimestamp'>> = ({
  source,
  offlineAssetId,
  title,
  rawDirective,
  isLightPaper,
  isSepiaPaper = false,
  onReplaceDirective,
}) => {
  const safeUrl = useMemo(() => sanitizeHttpUrl(source), [source]);
  const domain = useMemo(() => (safeUrl ? extractDomainLabel(safeUrl) : source), [safeUrl, source]);
  const likelyBlocked = useMemo(
    () => (safeUrl ? isLikelyFrameBlockedHost(safeUrl) : false),
    [safeUrl]
  );

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [viewMode, setViewMode] = useState<'iframe' | 'reader' | 'card'>(() => {
    if (offlineAssetId) return 'reader';
    if (typeof navigator !== 'undefined' && !navigator.onLine) return 'card';
    return likelyBlocked ? 'card' : 'iframe';
  });
  const [iframeState, setIframeState] = useState<'loading' | 'loaded' | 'blocked'>('loading');
  const [blockedDetail, setBlockedDetail] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [expandedHeight, setExpandedHeight] = useState(false);

  const [savingOffline, setSavingOffline] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [article, setArticle] = useState<OfflineArticleRecord | null>(null);
  const [resolvedReaderHtml, setResolvedReaderHtml] = useState<string>('');
  const readerContainerRef = useRef<HTMLDivElement>(null);
  const webIframeRef = useRef<HTMLIFrameElement>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => {
      setIsOnline(false);
      if (offlineAssetId) {
        setViewMode('reader');
      }
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [offlineAssetId]);

  // Listen for native Android WebView ERR_BLOCKED_BY_RESPONSE or restricted SSO auth-redirect signals
  useEffect(() => {
    if (viewMode !== 'iframe' || !safeUrl) return;
    const handleNativeIframeBlocked = (ev: Event) => {
      const detail = (ev as CustomEvent<{ url?: string; reason?: string }>).detail;
      if (!detail?.url) return;
      const blockedUrl = detail.url;
      let matches = false;
      try {
        const targetHost = new URL(safeUrl).hostname.replace(/^www\./i, '').toLowerCase();
        const blockedHost = new URL(blockedUrl).hostname.replace(/^www\./i, '').toLowerCase();
        if (
          blockedHost === targetHost ||
          blockedHost.endsWith(`.${targetHost}`) ||
          targetHost.endsWith(`.${blockedHost}`) ||
          isRestrictedAuthHost(blockedUrl) ||
          iframeState === 'loading'
        ) {
          matches = true;
        }
      } catch {
        matches = iframeState === 'loading';
      }
      if (!matches) return;
      const blockedDomain = extractDomainLabel(blockedUrl);
      setBlockedDetail(
        detail.reason === 'AUTH_REDIRECT_BLOCKED' || isRestrictedAuthHost(blockedUrl)
          ? `Redirected to ${blockedDomain} (sign-in pages block inline embedding). Open externally to continue.`
          : `${blockedDomain} blocked inline embedding (${detail.reason || 'X-Frame-Options / CSP'}).`
      );
      setIframeState('blocked');
      setViewMode('card');
    };

    window.addEventListener('studyfey-iframe-blocked', handleNativeIframeBlocked);
    return () => window.removeEventListener('studyfey-iframe-blocked', handleNativeIframeBlocked);
  }, [viewMode, safeUrl, iframeState]);

  // Detect load timeout or blocked iframe (X-Frame-Options / CSP) and automatically fall back to clean Link Preview Card
  useEffect(() => {
    if (viewMode !== 'iframe' || !safeUrl || !isOnline) return;
    setIframeState('loading');
    const timer = window.setTimeout(() => {
      setIframeState((curr) => {
        if (curr === 'loading') {
          setBlockedDetail(
            `${domain} took too long or blocked inline embedding (X-Frame-Options / CSP).`
          );
          setViewMode('card');
          return 'blocked';
        }
        return curr;
      });
    }, 6500);
    return () => window.clearTimeout(timer);
  }, [viewMode, safeUrl, reloadNonce, isOnline, domain]);

  // Load cached offline article & hydrate inline image Blobs cleanly
  useEffect(() => {
    if (!offlineAssetId) {
      setArticle(null);
      setResolvedReaderHtml('');
      return;
    }

    let cancelled = false;
    const createdUrls: string[] = [];

    (async () => {
      try {
        const rec = await getOfflineArticle(offlineAssetId);
        if (cancelled || !rec) return;
        setArticle(rec);

        const parser = new DOMParser();
        const doc = parser.parseFromString(
          sanitizeOfflineArticleHtml(rec.sanitizedHtml),
          'text/html'
        );
        const imgs = Array.from(doc.querySelectorAll('img[data-studyfey-img-id]'));

        for (const img of imgs) {
          const imgId = img.getAttribute('data-studyfey-img-id');
          if (!imgId) continue;
          const media = await getEmbedMediaBlob(imgId);
          if (cancelled) return;
          if (media?.blob) {
            const objUrl = URL.createObjectURL(media.blob);
            createdUrls.push(objUrl);
            img.setAttribute('src', objUrl);
            img.setAttribute('loading', 'lazy');
          } else {
            img.remove();
          }
        }

        if (!cancelled) {
          setResolvedReaderHtml(doc.body.innerHTML);
        }
      } catch {
        // ignore load error
      }
    })();

    return () => {
      cancelled = true;
      createdUrls.forEach((u) => {
        try {
          URL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      });
    };
  }, [offlineAssetId]);

  const handleSaveOffline = async () => {
    if (!safeUrl || savingOffline) return;
    setSavingOffline(true);
    setSaveError(null);
    try {
      const { article: saved } = await fetchAndCacheOfflineArticle(safeUrl);
      setArticle(saved);
      setViewMode('reader');
      if (onReplaceDirective) {
        const updatedDirective = buildEmbedDirective('web', safeUrl, {
          offline: saved.id,
          title: saved.title,
        });
        onReplaceDirective(rawDirective, updatedDirective);
      }
    } catch (err) {
      setSaveError(
        err instanceof Error
          ? err.message
          : 'Could not cache this site offline (CORS or network blocked).'
      );
    } finally {
      setSavingOffline(false);
    }
  };

  if (!safeUrl) {
    return (
      <div className="my-3 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-400">
        Invalid website URL: <span className="font-mono">{source}</span>
      </div>
    );
  }

  const cardSurface = isLightPaper
    ? isSepiaPaper
      ? 'bg-[#F4EBD7] border-[#D8C7A8] text-[#2D2418]'
      : 'bg-zinc-50 border-zinc-200 text-zinc-900'
    : 'bg-[#13151B] border-zinc-800 text-zinc-100';

  const headerBar = isLightPaper
    ? isSepiaPaper
      ? 'bg-[#EAE0C8] border-[#D8C7A8] text-[#4E3F2C]'
      : 'bg-zinc-100 border-zinc-200 text-zinc-700'
    : 'bg-[#191C24] border-zinc-800 text-zinc-300';

  const mutedText = isLightPaper
    ? isSepiaPaper
      ? 'text-[#6E5C46]'
      : 'text-zinc-500'
    : 'text-zinc-400';

  const displayTitle = article?.title || title || domain;

  return (
    <div
      className={`my-4 rounded-xl border overflow-hidden shadow-sm ${cardSurface}`}
      data-testid="blended_web_embed"
    >
      {/* Persistent Top Control Bar */}
      <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b text-[11px] ${headerBar}`}>
        <div className="flex items-center gap-2 min-w-0">
          <Globe className="w-3.5 h-3.5 text-sky-400 flex-shrink-0" />
          <span className="font-semibold truncate">{displayTitle}</span>
          <span className={`hidden sm:inline text-[10px] font-mono truncate max-w-[160px] ${mutedText}`}>
            {domain}
          </span>
          {!isOnline && (
            <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 text-[10px] font-semibold flex-shrink-0">
              <WifiOff className="w-3 h-3" />
              Offline
            </span>
          )}
          {article && (
            <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-emerald-500/15 text-emerald-400 text-[10px] font-semibold flex-shrink-0">
              <Check className="w-3 h-3" />
              Saved Offline
            </span>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1 flex-shrink-0">
          {viewMode === 'iframe' && isOnline && (
            <>
              <button
                type="button"
                onClick={() => setReloadNonce((n) => n + 1)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
                title="Reload embedded webpage"
                aria-label="Reload webpage"
              >
                <RefreshCw className={`w-3 h-3 ${iframeState === 'loading' ? 'animate-spin text-brand-400' : ''}`} />
              </button>
              <button
                type="button"
                onClick={() => setExpandedHeight((v) => !v)}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
                title={expandedHeight ? 'Compact height' : 'Expand height'}
                aria-label={expandedHeight ? 'Compact embed height' : 'Expand embed height'}
              >
                {expandedHeight ? <Minimize2 className="w-3 h-3" /> : <Maximize2 className="w-3 h-3" />}
              </button>
            </>
          )}

          {article ? (
            <button
              type="button"
              onClick={() => setViewMode(viewMode === 'reader' ? 'iframe' : 'reader')}
              className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-brand-400 hover:bg-brand-500/15 transition-colors"
            >
              <BookOpen className="w-3 h-3" />
              <span>{viewMode === 'reader' ? 'Live View' : 'Reader View'}</span>
            </button>
          ) : (
            isOnline && (
              <button
                type="button"
                onClick={handleSaveOffline}
                disabled={savingOffline}
                className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-medium text-brand-400 hover:bg-brand-500/15 transition-colors disabled:opacity-50"
                title="Cache clean article text & images for offline reading"
              >
                {savingOffline ? (
                  <Loader2 className="w-3 h-3 animate-spin" />
                ) : (
                  <Download className="w-3 h-3" />
                )}
                <span>{savingOffline ? 'Saving...' : 'Reader View'}</span>
              </button>
            )
          )}

          {viewMode === 'iframe' && (
            <button
              type="button"
              onClick={() => setViewMode('card')}
              className="rounded-lg px-2 py-1 hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
              title="Switch to Link Preview Card"
            >
              Link Card
            </button>
          )}

          <button
            type="button"
            onClick={() => openExternalUrl(safeUrl)}
            className="inline-flex items-center gap-1 rounded-lg px-2 py-1 font-semibold bg-brand-500/15 text-brand-400 hover:bg-brand-500/25 transition-colors"
            title="Open original webpage in external browser"
          >
            <ExternalLink className="w-3 h-3" />
            <span>Open Externally</span>
          </button>
        </div>
      </div>

      {/* Main Content Surface */}
      {viewMode === 'reader' && article ? (
        <article ref={readerContainerRef} className="p-4 transition-colors">
          <div className="flex items-center gap-2 text-[11px] mb-1.5 opacity-75">
            <BookOpen className="w-3.5 h-3.5 text-brand-400" />
            <span className="font-medium">{article.siteName || domain}</span>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 text-amber-400">
                <WifiOff className="w-3 h-3" /> Offline Reader
              </span>
            )}
          </div>
          <h3 className="text-base sm:text-lg font-bold leading-snug mb-1">{article.title}</h3>
          {article.byline && <p className={`text-xs mb-3 ${mutedText}`}>{article.byline}</p>}
          <div
            className={`studyfey-offline-reader text-sm leading-relaxed space-y-2.5 [&_h1]:text-lg [&_h1]:font-bold [&_h2]:text-base [&_h2]:font-bold [&_h3]:text-sm [&_h3]:font-semibold [&_a]:text-brand-400 [&_a]:underline [&_img]:max-w-full [&_img]:rounded-md [&_img]:my-3 [&_pre]:overflow-x-auto [&_pre]:p-2.5 [&_pre]:rounded [&_pre]:text-xs [&_blockquote]:border-l-2 [&_blockquote]:pl-3 [&_blockquote]:opacity-85 ${
              isLightPaper
                ? isSepiaPaper
                  ? 'text-[#2D2418] [&_pre]:bg-[#E8DBC0]'
                  : 'text-zinc-800 [&_pre]:bg-zinc-100'
                : 'text-zinc-200 [&_pre]:bg-zinc-900/70'
            }`}
            dangerouslySetInnerHTML={{ __html: resolvedReaderHtml }}
          />
        </article>
      ) : !isOnline && !article ? (
        <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="space-y-1 min-w-0">
            <div className="flex items-center gap-2 text-xs font-semibold text-amber-400">
              <WifiOff className="w-4 h-4 flex-shrink-0" />
              <span>Offline — Connect to Wi-Fi to load live webpage</span>
            </div>
            <div className="text-sm font-semibold truncate">{displayTitle}</div>
            <p className={`text-[11px] font-mono truncate ${mutedText}`}>{safeUrl}</p>
          </div>
          <button
            type="button"
            onClick={() => openExternalUrl(safeUrl)}
            className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-brand-500/15 px-3.5 py-2 text-xs font-semibold text-brand-400 hover:bg-brand-500/25 flex-shrink-0"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            Open in Browser
          </button>
        </div>
      ) : viewMode === 'card' ? (
        <div className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-3 min-w-0">
            <div className="w-10 h-10 rounded-xl bg-sky-500/15 border border-sky-500/30 flex items-center justify-center text-sky-400 flex-shrink-0">
              <Globe className="w-5 h-5" />
            </div>
            <div className="min-w-0 space-y-1">
              <div className="flex flex-wrap items-center gap-1.5">
                <span className="text-sm font-bold truncate">{displayTitle}</span>
                {(iframeState === 'blocked' || likelyBlocked) && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-amber-500/15 text-amber-400 text-[10px] font-semibold">
                    <AlertCircle className="w-3 h-3" />
                    Embed Restricted
                  </span>
                )}
              </div>
              <div className={`text-[11px] font-mono truncate ${mutedText}`}>{safeUrl}</div>
              <p className={`text-[11px] pt-0.5 ${mutedText}`}>
                {blockedDetail ||
                  (iframeState === 'blocked' || likelyBlocked
                    ? 'This site blocks inline embedding (X-Frame-Options / CSP / SSO sign-in). Open directly in your external browser or save a Reader View copy.'
                    : 'Compact Link Preview Card — open in your external browser or switch back to live frame.')}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 flex-shrink-0">
            <button
              type="button"
              onClick={() => openExternalUrl(safeUrl)}
              className="inline-flex items-center gap-1.5 rounded-xl bg-brand-500 hover:bg-brand-600 px-3.5 py-2 text-xs font-semibold text-white transition-colors"
            >
              <ExternalLink className="w-3.5 h-3.5" />
              Open in External Browser
            </button>
            <button
              type="button"
              onClick={() => {
                setBlockedDetail(null);
                setIframeState('loading');
                setReloadNonce((n) => n + 1);
                setViewMode('iframe');
              }}
              className="inline-flex items-center gap-1.5 rounded-xl border border-oled-border px-3 py-2 text-xs font-medium hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              Try Live Frame
            </button>
          </div>
        </div>
      ) : (
        <div className="relative w-full bg-white dark:bg-zinc-950">
          {iframeState === 'loading' && (
            <div className="absolute inset-0 z-10 flex flex-col items-center justify-center gap-2 bg-oled-panel/90 backdrop-blur-[1px] text-xs text-oled-muted">
              <Loader2 className="w-5 h-5 animate-spin text-brand-400" />
              <span>Loading {domain}...</span>
            </div>
          )}
          <iframe
            key={`${safeUrl}-${reloadNonce}`}
            ref={webIframeRef}
            src={safeUrl}
            title={displayTitle}
            referrerPolicy="strict-origin-when-cross-origin"
            allow="fullscreen; clipboard-read; clipboard-write"
            loading="lazy"
            onLoad={() => {
              // Detect same-origin blank or WebView chrome-error pages cleanly
              try {
                const frameHref = webIframeRef.current?.contentWindow?.location?.href || '';
                if (
                  frameHref === 'about:blank' ||
                  frameHref.startsWith('chrome-error://') ||
                  frameHref.startsWith('data:text/html')
                ) {
                  setBlockedDetail(
                    `${domain} refused inline framing (ERR_BLOCKED_BY_RESPONSE). Open externally to view.`
                  );
                  setIframeState('blocked');
                  setViewMode('card');
                  return;
                }
              } catch {
                // Expected SecurityError for normally loaded cross-origin pages
              }
              setIframeState('loaded');
            }}
            onError={() => {
              setBlockedDetail(
                `${domain} refused inline embedding (X-Frame-Options / CSP). Open externally to view.`
              );
              setIframeState('blocked');
              setViewMode('card');
            }}
            className={`w-full border-0 block resize-y transition-[height] duration-200 ${
              expandedHeight ? 'h-[560px]' : 'h-[380px]'
            }`}
          />
          {/* Clean Fallback Banner for sites that silently render ERR_BLOCKED_BY_RESPONSE / X-Frame-Options inside iframes */}
          <div className={`flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-t text-[11px] ${headerBar}`}>
            <span className={`inline-flex items-center gap-1.5 ${mutedText}`}>
              <AlertCircle className="w-3.5 h-3.5 text-amber-400 flex-shrink-0" />
              <span>Site blocks embedding? Tap to open externally</span>
            </span>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={() => {
                  setBlockedDetail(
                    `${domain} blocks inline embedding or requires sign-in. Open directly in your external browser.`
                  );
                  setIframeState('blocked');
                  setViewMode('card');
                }}
                className="rounded-lg px-2 py-1 text-[11px] font-medium hover:bg-black/10 dark:hover:bg-white/10 transition-colors"
              >
                Use Link Card
              </button>
              <button
                type="button"
                onClick={() => openExternalUrl(safeUrl)}
                className="inline-flex items-center gap-1 rounded-lg bg-brand-500 hover:bg-brand-600 px-2.5 py-1 text-[11px] font-semibold text-white transition-colors"
              >
                <ExternalLink className="w-3 h-3" />
                <span>Open in External Browser</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {saveError && (
        <div className="px-3 py-2 border-t border-amber-500/30 bg-amber-500/10 text-[11px] text-amber-400">
          {saveError}
        </div>
      )}
    </div>
  );
};

export const EmbedBlockRenderer: React.FC<EmbedBlockRendererProps> = (props) => {
  if (props.kind === 'video') {
    return (
      <VideoEmbedBlock
        source={props.source}
        offlineAssetId={props.offlineAssetId}
        title={props.title}
        rawDirective={props.rawDirective}
        isLightPaper={props.isLightPaper}
        isSepiaPaper={props.isSepiaPaper}
        onPinTimestamp={props.onPinTimestamp}
        onReplaceDirective={props.onReplaceDirective}
      />
    );
  }
  return (
    <WebEmbedBlock
      source={props.source}
      offlineAssetId={props.offlineAssetId}
      title={props.title}
      rawDirective={props.rawDirective}
      isLightPaper={props.isLightPaper}
      isSepiaPaper={props.isSepiaPaper}
      onReplaceDirective={props.onReplaceDirective}
    />
  );
};
