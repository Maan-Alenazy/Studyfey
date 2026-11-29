import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  Check,
  Download,
  ExternalLink,
  Globe,
  Loader2,
  WifiOff,
} from 'lucide-react';
import {
  buildEmbedDirective,
  extractDomainLabel,
  fetchAndCacheOfflineArticle,
  sanitizeHttpUrl,
  sanitizeOfflineArticleHtml,
} from '../utils/embedParser';
import {
  getEmbedMediaBlob,
  getOfflineArticle,
  OfflineArticleRecord,
} from '../db/embedMediaDb';

interface BlendedWebEmbedProps {
  url: string;
  offlineAssetId?: string;
  title?: string;
  rawDirective: string;
  isLightPaper: boolean;
  isSepiaPaper?: boolean;
  onReplaceDirective?: (oldDirective: string, newDirective: string) => void;
}

export const BlendedWebEmbed: React.FC<BlendedWebEmbedProps> = ({
  url,
  offlineAssetId,
  title,
  rawDirective,
  isLightPaper,
  isSepiaPaper = false,
  onReplaceDirective,
}) => {
  const safeUrl = useMemo(() => sanitizeHttpUrl(url), [url]);
  const domain = useMemo(() => (safeUrl ? extractDomainLabel(safeUrl) : url), [safeUrl, url]);

  const [isOnline, setIsOnline] = useState<boolean>(
    typeof navigator !== 'undefined' ? navigator.onLine : true
  );
  const [controlsVisible, setControlsVisible] = useState(false);
  const [viewMode, setViewMode] = useState<'iframe' | 'reader' | 'card'>(() => {
    if (offlineAssetId && typeof navigator !== 'undefined' && !navigator.onLine) {
      return 'reader';
    }
    return offlineAssetId ? 'reader' : 'iframe';
  });
  const [iframeLoaded, setIframeLoaded] = useState(false);
  const [iframeBlockedHint, setIframeBlockedHint] = useState(false);

  const [savingOffline, setSavingOffline] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [article, setArticle] = useState<OfflineArticleRecord | null>(null);
  const [resolvedReaderHtml, setResolvedReaderHtml] = useState<string>('');
  const readerContainerRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onOnline = () => setIsOnline(true);
    const onOffline = () => {
      setIsOnline(false);
      if (offlineAssetId) setViewMode('reader');
    };
    window.addEventListener('online', onOnline);
    window.addEventListener('offline', onOffline);
    return () => {
      window.removeEventListener('online', onOnline);
      window.removeEventListener('offline', onOffline);
    };
  }, [offlineAssetId]);

  // Auto-detect likely X-Frame-Options / CSP iframe refusal if still blank after 4.5s
  useEffect(() => {
    if (viewMode !== 'iframe' || !safeUrl) return;
    setIframeLoaded(false);
    setIframeBlockedHint(false);
    const timer = window.setTimeout(() => {
      setIframeBlockedHint(true);
    }, 4500);
    return () => window.clearTimeout(timer);
  }, [viewMode, safeUrl]);

  // Load cached offline article and hydrate inline image Blobs with object URL cleanup on unmount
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
      <div className="my-3 text-xs italic opacity-60">
        Invalid website URL: {url}
      </div>
    );
  }

  const mutedText = isLightPaper
    ? isSepiaPaper
      ? 'text-[#6E5C46]'
      : 'text-zinc-500'
    : 'text-zinc-400';

  const pillSurface = isLightPaper
    ? isSepiaPaper
      ? 'bg-[#EFE4CC]/95 text-[#3B2E1E] border-[#D8C7A8]'
      : 'bg-white/95 text-zinc-700 border-zinc-200'
    : 'bg-[#1D2027]/95 text-zinc-200 border-zinc-700/70';

  const subtleAccent = isLightPaper
    ? isSepiaPaper
      ? 'border-[#CBB896]'
      : 'border-zinc-300'
    : 'border-zinc-700/80';

  const displayTitle = article?.title || title || domain;

  return (
    <div
      className="group relative my-4 transition-colors"
      onClick={() => setControlsVisible((v) => !v)}
      data-testid="blended_web_embed"
    >
      {/* Floating hover/tap action pill — hidden until hover or tap */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={`absolute right-2 top-2 z-20 flex flex-wrap items-center gap-1 rounded-full border px-2 py-1 text-[11px] backdrop-blur-md transition-opacity duration-150 ${pillSurface} ${
          controlsVisible || savingOffline
            ? 'opacity-100 pointer-events-auto'
            : 'opacity-0 pointer-events-none group-hover:opacity-100 group-hover:pointer-events-auto'
        }`}
      >
        <span className="inline-flex items-center gap-1 max-w-[140px] truncate px-1 font-medium opacity-80">
          <Globe className="w-3 h-3 flex-shrink-0" />
          <span className="truncate">{domain}</span>
        </span>

        {article ? (
          <button
            type="button"
            onClick={() => setViewMode(viewMode === 'reader' ? 'iframe' : 'reader')}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium hover:bg-brand-500/15 text-brand-400 transition-colors"
            title={viewMode === 'reader' ? 'Switch to Live Web View' : 'Switch to Offline Reader View'}
          >
            <BookOpen className="w-3 h-3" />
            {viewMode === 'reader' ? 'Live View' : 'Reader View'}
          </button>
        ) : (
          <button
            type="button"
            onClick={handleSaveOffline}
            disabled={savingOffline}
            className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 font-medium hover:bg-brand-500/15 text-brand-400 transition-colors disabled:opacity-50"
            title="Cache article text & images for offline reading"
          >
            {savingOffline ? (
              <Loader2 className="w-3 h-3 animate-spin" />
            ) : (
              <Download className="w-3 h-3" />
            )}
            {savingOffline ? 'Saving...' : 'Save Offline'}
          </button>
        )}

        {article && (
          <span
            className="inline-flex items-center gap-0.5 px-1 text-emerald-400"
            title="Saved offline in IndexedDB"
          >
            <Check className="w-3 h-3" />
            Offline
          </span>
        )}

        <a
          href={safeUrl}
          target="_blank"
          rel="noopener noreferrer"
          className="inline-flex items-center gap-1 rounded-full px-1.5 py-0.5 hover:bg-white/10 transition-colors"
          title="Open original webpage"
        >
          <ExternalLink className="w-3 h-3" />
        </a>
      </div>

      {/* Main blended content body */}
      {viewMode === 'reader' && article ? (
        <article
          ref={readerContainerRef}
          className={`border-l-2 ${subtleAccent} pl-4 py-1 transition-colors`}
        >
          <div className="flex items-center gap-2 text-[11px] mb-1.5 opacity-70">
            <BookOpen className="w-3.5 h-3.5 text-brand-400" />
            <span className="font-medium">{article.siteName || domain}</span>
            {!isOnline && (
              <span className="inline-flex items-center gap-1 text-amber-400">
                <WifiOff className="w-3 h-3" /> Offline Reader
              </span>
            )}
          </div>
          <h3 className="text-lg font-bold leading-snug mb-1">{article.title}</h3>
          {article.byline && (
            <p className={`text-xs mb-3 ${mutedText}`}>{article.byline}</p>
          )}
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
        <div className={`border-l-2 ${subtleAccent} pl-4 py-2`}>
          <div className="flex items-center gap-2 text-xs font-medium">
            <WifiOff className="w-3.5 h-3.5 text-amber-400" />
            <span>{displayTitle}</span>
          </div>
          <p className={`text-xs mt-1 ${mutedText}`}>
            You are offline and this page has not been saved for offline reading yet.
          </p>
        </div>
      ) : viewMode === 'card' ? (
        <div className={`border-l-2 ${subtleAccent} pl-4 py-2`}>
          <div className="flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-sm font-semibold truncate">{displayTitle}</div>
              <div className={`text-xs truncate ${mutedText}`}>{safeUrl}</div>
            </div>
            <div className="flex items-center gap-1.5 flex-shrink-0">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleSaveOffline();
                }}
                disabled={savingOffline}
                className="px-2.5 py-1 rounded-full text-xs font-medium bg-brand-500/15 text-brand-400 hover:bg-brand-500/25 transition-colors"
              >
                {savingOffline ? 'Saving...' : 'Reader View'}
              </button>
              <a
                href={safeUrl}
                target="_blank"
                rel="noopener noreferrer"
                onClick={(e) => e.stopPropagation()}
                className={`px-2 py-1 rounded-full text-xs ${mutedText} hover:text-brand-400`}
              >
                Open
              </a>
            </div>
          </div>
        </div>
      ) : (
        <div className={`border-l-2 ${subtleAccent} pl-3`}>
          <div className="relative w-full overflow-hidden rounded-md">
            <iframe
              src={safeUrl}
              title={displayTitle}
              sandbox="allow-scripts allow-same-origin allow-popups allow-forms"
              referrerPolicy="no-referrer"
              loading="lazy"
              onLoad={() => setIframeLoaded(true)}
              className="w-full h-[360px] bg-transparent border-0"
            />
          </div>
          {(iframeBlockedHint || !iframeLoaded) && (
            <div
              onClick={(e) => e.stopPropagation()}
              className={`mt-1.5 flex flex-wrap items-center justify-between gap-2 text-[11px] ${mutedText}`}
            >
              <span className="truncate">
                {displayTitle} {iframeBlockedHint ? '— If this site blocks framing, tap Save Offline for Reader View.' : ''}
              </span>
              <div className="flex items-center gap-2 flex-shrink-0">
                <button
                  type="button"
                  onClick={handleSaveOffline}
                  disabled={savingOffline}
                  className="text-brand-400 hover:underline font-medium"
                >
                  {savingOffline ? 'Saving...' : 'Save Offline'}
                </button>
                <button
                  type="button"
                  onClick={() => setViewMode('card')}
                  className="hover:underline"
                >
                  Compact Link
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {saveError && (
        <p className="mt-1.5 pl-4 text-[11px] text-amber-400">
          {saveError}
        </p>
      )}
    </div>
  );
};
