import DOMPurify from 'dompurify';
import { Readability } from '@mozilla/readability';
import { nativeFetchUrlBlob, nativeFetchUrlText } from './nativeBridge';
import {
  OfflineArticleRecord,
  saveEmbedMediaBlob,
  saveOfflineArticle,
} from '../db/embedMediaDb';

export type VideoProvider = 'youtube' | 'vimeo' | 'direct' | 'local' | 'unknown';

export interface ParsedVideoTarget {
  provider: VideoProvider;
  embedUrl?: string;
  originalUrl?: string;
  videoId?: string;
  directUrl?: string;
  domain?: string;
}

/**
 * Strictly validates an external URL allowing ONLY http: and https: protocols.
 * Blocks javascript:, data:, file:, vbscript:, etc.
 */
export function sanitizeHttpUrl(raw: string): string | null {
  const trimmed = (raw || '').trim();
  if (!trimmed) return null;
  // Auto-upgrade bare domain (e.g. wikipedia.org, youtu.be/abc, example.com?a=1) if no explicit scheme
  let candidate = trimmed;
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(candidate)) {
    if (/^[a-zA-Z0-9-]+(\.[a-zA-Z0-9-]+)+([/?#:].*)?$/.test(candidate)) {
      candidate = `https://${candidate}`;
    } else {
      return null;
    }
  }
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }
    if (!parsed.hostname) return null;
    return parsed.toString();
  } catch {
    return null;
  }
}

export function extractDomainLabel(rawUrl: string): string {
  try {
    const parsed = new URL(rawUrl);
    return parsed.hostname.replace(/^www\./i, '');
  } catch {
    return rawUrl;
  }
}

const KNOWN_FRAME_BLOCKED_HOSTS = new Set([
  'google.com',
  'mail.google.com',
  'drive.google.com',
  'accounts.google.com',
  'classroom.google.com',
  'docs.google.com',
  'schoology.com',
  'microsoftonline.com',
  'login.microsoftonline.com',
  'login.live.com',
  'microsoft.com',
  'office.com',
  'sharepoint.com',
  'okta.com',
  'auth0.com',
  'onelogin.com',
  'duosecurity.com',
  'instructure.com',
  'blackboard.com',
  'clever.com',
  'classlink.com',
  'canvaslms.com',
  'turnitin.com',
  'quizlet.com',
  'chegg.com',
  'coursera.org',
  'udemy.com',
  'dropbox.com',
  'icloud.com',
  'github.com',
  'gist.github.com',
  'x.com',
  'twitter.com',
  'reddit.com',
  'old.reddit.com',
  'facebook.com',
  'instagram.com',
  'linkedin.com',
  'notion.so',
  'medium.com',
  'stackoverflow.com',
  'amazon.com',
  'apple.com',
  'openai.com',
  'chatgpt.com',
  'claude.ai',
]);

const RESTRICTED_AUTH_HOST_PREFIXES = [
  'login.',
  'signin.',
  'auth.',
  'sso.',
  'idp.',
  'oauth.',
  'accounts.',
  'adfs.',
  'sts.',
];

/**
 * Returns true if the URL belongs to a restricted SSO/identity provider domain
 * (e.g. login.microsoftonline.com, accounts.google.com, okta.com, schoology.com)
 * that blocks inline iframe embedding via X-Frame-Options / CSP.
 */
export function isRestrictedAuthHost(rawUrl: string): boolean {
  try {
    const parsed = new URL(rawUrl);
    const host = parsed.hostname.replace(/^www\./i, '').toLowerCase();
    if (RESTRICTED_AUTH_HOST_PREFIXES.some((prefix) => host.startsWith(prefix))) {
      return true;
    }
    const authRoots = [
      'microsoftonline.com',
      'login.live.com',
      'schoology.com',
      'okta.com',
      'auth0.com',
      'onelogin.com',
      'duosecurity.com',
    ];
    if (authRoots.some((root) => host === root || host.endsWith(`.${root}`))) {
      return true;
    }
    const lowerPath = parsed.pathname.toLowerCase();
    if (/^\/(login|signin|oauth|oauth2|saml|adfs)(\/|$)/.test(lowerPath)) {
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Returns true for major domains known to always enforce X-Frame-Options: DENY/SAMEORIGIN
 * or strict CSP frame-ancestors so we can display a clean Link Preview Card immediately.
 */
export function isLikelyFrameBlockedHost(rawUrl: string): boolean {
  try {
    if (isRestrictedAuthHost(rawUrl)) return true;
    const host = new URL(rawUrl).hostname.replace(/^www\./i, '').toLowerCase();
    if (KNOWN_FRAME_BLOCKED_HOSTS.has(host)) return true;
    for (const blocked of KNOWN_FRAME_BLOCKED_HOSTS) {
      if (host.endsWith(`.${blocked}`)) return true;
    }
    return false;
  } catch {
    return false;
  }
}

/**
 * Parses YouTube, Vimeo, or direct HTML5 video (.mp4 / .webm / .ogg / .m4v) URLs.
 * YouTube always uses `https://www.youtube-nocookie.com/embed/{VIDEO_ID}?rel=0&modestbranding=1`
 * to prevent Android WebView Error 153 and privacy tracking.
 */
export function parseVideoUrl(rawUrl: string): ParsedVideoTarget {
  const safe = sanitizeHttpUrl(rawUrl);
  if (!safe) return { provider: 'unknown' };

  try {
    const u = new URL(safe);
    const host = u.hostname.replace(/^www\./i, '').toLowerCase();

    // YouTube formats: youtube.com/watch?v=, youtu.be/, youtube.com/embed/, youtube.com/shorts/, youtube.com/live/, youtube-nocookie.com/embed/
    if (
      host === 'youtube.com' ||
      host === 'm.youtube.com' ||
      host === 'youtu.be' ||
      host === 'youtube-nocookie.com'
    ) {
      let videoId = '';
      if (host === 'youtu.be') {
        videoId = u.pathname.replace(/^\/+/, '').split('/')[0] || '';
      } else if (u.pathname.startsWith('/embed/')) {
        videoId = u.pathname.slice('/embed/'.length).split('/')[0] || '';
      } else if (u.pathname.startsWith('/shorts/')) {
        videoId = u.pathname.slice('/shorts/'.length).split('/')[0] || '';
      } else if (u.pathname.startsWith('/live/')) {
        videoId = u.pathname.slice('/live/'.length).split('/')[0] || '';
      } else {
        videoId = u.searchParams.get('v') || '';
      }
      if (/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) {
        const startParam = u.searchParams.get('t') || u.searchParams.get('start');
        const startSec = startParam ? parseInt(startParam.replace(/[^\d]/g, ''), 10) : 0;
        const startQuery = Number.isFinite(startSec) && startSec > 0 ? `&start=${startSec}` : '';
        return {
          provider: 'youtube',
          videoId,
          originalUrl: `https://www.youtube.com/watch?v=${videoId}${startSec > 0 ? `&t=${startSec}s` : ''}`,
          embedUrl: `https://www.youtube-nocookie.com/embed/${videoId}?rel=0&modestbranding=1${startQuery}`,
          domain: 'youtube.com',
        };
      }
    }

    // Vimeo formats: vimeo.com/123456789, player.vimeo.com/video/123456789, vimeo.com/channels/.../123456789
    if (host === 'vimeo.com' || host === 'player.vimeo.com') {
      const match = u.pathname.match(/\/(?:video\/|channels\/[^/]+\/|groups\/[^/]+\/videos\/)?(\d{5,15})/);
      if (match?.[1]) {
        return {
          provider: 'vimeo',
          videoId: match[1],
          originalUrl: `https://vimeo.com/${match[1]}`,
          embedUrl: `https://player.vimeo.com/video/${match[1]}?dnt=1`,
          domain: 'vimeo.com',
        };
      }
    }

    // Direct HTML5 video URLs (.mp4, .webm, .m4v, .ogg, .ogv)
    const lowerPath = u.pathname.toLowerCase();
    if (
      lowerPath.endsWith('.mp4') ||
      lowerPath.endsWith('.webm') ||
      lowerPath.endsWith('.m4v') ||
      lowerPath.endsWith('.ogg') ||
      lowerPath.endsWith('.ogv')
    ) {
      return {
        provider: 'direct',
        originalUrl: safe,
        directUrl: safe,
        domain: host,
      };
    }

    return { provider: 'unknown', originalUrl: safe, domain: host };
  } catch {
    return { provider: 'unknown' };
  }
}

export function formatTimestamp(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  const mm = String(mins).padStart(2, '0');
  const ss = String(secs).padStart(2, '0');
  if (hrs > 0) {
    return `${String(hrs).padStart(2, '0')}:${mm}:${ss}`;
  }
  return `${mm}:${ss}`;
}

export function parseTimestampToSeconds(label: string): number | null {
  const trimmed = label.trim();
  const match = trimmed.match(/^(?:(\d{1,2}):)?(\d{1,2}):(\d{2})$/);
  if (!match) return null;
  const hrs = match[1] ? parseInt(match[1], 10) : 0;
  const mins = parseInt(match[2], 10);
  const secs = parseInt(match[3], 10);
  if (secs >= 60 || (match[1] && mins >= 60)) return null;
  return hrs * 3600 + mins * 60 + secs;
}

/**
 * Parses embed directive attributes inside `::web[...]`, `::video[...]`, `::image[...]`.
 * Example: `https://example.com | offline=art-123 | title=My Page`
 */
export interface ParsedEmbedDirective {
  primary: string;
  params: Record<string, string>;
}

export function parseEmbedDirective(rawInside: string): ParsedEmbedDirective {
  const segments = rawInside.split('|').map((s) => s.trim()).filter(Boolean);
  const params: Record<string, string> = {};
  let primary = '';

  segments.forEach((seg, idx) => {
    const eq = seg.indexOf('=');
    // Keep URL query params intact for first segment if it's an http(s) URL
    if (idx === 0 && (/^https?:\/\//i.test(seg) || seg === 'local' || eq === -1)) {
      primary = seg;
      return;
    }
    if (eq > 0) {
      const k = seg.slice(0, eq).trim().toLowerCase();
      const v = seg.slice(eq + 1).trim();
      if (k) params[k] = v;
    } else if (!primary) {
      primary = seg;
    }
  });

  return { primary, params };
}

export function buildEmbedDirective(
  kind: 'web' | 'video' | 'image',
  primary: string,
  params: Record<string, string | undefined>
): string {
  const parts: string[] = [];
  if (primary) parts.push(primary.trim());
  Object.entries(params).forEach(([key, val]) => {
    if (val !== undefined && val !== '') {
      // Strip brackets/pipes/newlines so markdown directive syntax stays intact
      const cleanVal = val.replace(/[\[\]\|\r\n]/g, ' ').trim();
      if (cleanVal) parts.push(`${key}=${cleanVal}`);
    }
  });
  return `::${kind}[${parts.join(' | ')}]`;
}

/**
 * Strict DOMPurify configuration for offline cached article HTML.
 */
export function sanitizeOfflineArticleHtml(rawHtml: string): string {
  return DOMPurify.sanitize(rawHtml, {
    USE_PROFILES: { html: true },
    FORBID_TAGS: [
      'script',
      'style',
      'iframe',
      'object',
      'embed',
      'form',
      'input',
      'button',
      'textarea',
      'select',
      'meta',
      'link',
      'base',
      'svg',
      'math',
    ],
    FORBID_ATTR: [
      'style',
      'onerror',
      'onload',
      'onclick',
      'onmouseover',
      'onfocus',
      'srcdoc',
      'formaction',
    ],
    ADD_ATTR: ['data-studyfey-img-id'],
    ALLOW_DATA_ATTR: false,
  });
}

/**
 * Fetches a webpage via native Android CORS-free bridge (or browser fetch fallback),
 * extracts clean article content via Mozilla Readability, downloads up to 16 inline images
 * as Blobs in IndexedDB (`embedMediaDb`), sanitizes HTML via DOMPurify, and stores the
 * offline article record in IndexedDB.
 */
export async function fetchAndCacheOfflineArticle(rawUrl: string): Promise<{
  article: OfflineArticleRecord;
  cachedImageCount: number;
}> {
  const safeUrl = sanitizeHttpUrl(rawUrl);
  if (!safeUrl) {
    throw new Error('Please enter a valid http:// or https:// website URL.');
  }

  const fetched = await nativeFetchUrlText(safeUrl);
  const finalUrl = fetched.finalUrl || safeUrl;
  const parser = new DOMParser();
  const doc = parser.parseFromString(fetched.text, 'text/html');

  // Resolve relative URLs against finalUrl
  const baseEl = doc.createElement('base');
  baseEl.href = finalUrl;
  doc.head.prepend(baseEl);

  // Rewrite relative links/images to absolute http(s) URLs before Readability strips head
  doc.querySelectorAll('img').forEach((img) => {
    const rawSrc = img.getAttribute('src') || img.getAttribute('data-src') || '';
    if (!rawSrc) return;
    try {
      const abs = new URL(rawSrc, finalUrl).toString();
      if (sanitizeHttpUrl(abs)) {
        img.setAttribute('src', abs);
      } else {
        img.removeAttribute('src');
      }
    } catch {
      img.removeAttribute('src');
    }
  });

  doc.querySelectorAll('a').forEach((a) => {
    const rawHref = a.getAttribute('href') || '';
    if (!rawHref) return;
    try {
      const abs = new URL(rawHref, finalUrl).toString();
      if (sanitizeHttpUrl(abs)) {
        a.setAttribute('href', abs);
      } else {
        a.removeAttribute('href');
      }
    } catch {
      a.removeAttribute('href');
    }
  });

  const clonedDoc = doc.cloneNode(true) as Document;
  const reader = new Readability(clonedDoc);
  const parsed = reader.parse();

  const rawTitle = parsed?.title?.trim() || doc.title?.trim() || extractDomainLabel(finalUrl);
  const rawHtml =
    parsed?.content ||
    doc.body?.innerHTML ||
    `<p>Saved snapshot of ${extractDomainLabel(finalUrl)}</p>`;

  // Parse extracted article HTML to cache inline images into IndexedDB Blobs
  const contentDoc = parser.parseFromString(rawHtml, 'text/html');
  const imgElements = Array.from(contentDoc.querySelectorAll('img')).slice(0, 16);
  const imageIds: Record<string, string> = {};
  let totalBytes = rawHtml.length;
  let cachedImageCount = 0;

  for (let i = 0; i < imgElements.length; i++) {
    const img = imgElements[i];
    const src = img.getAttribute('src') || '';
    const safeImgUrl = sanitizeHttpUrl(src);
    if (!safeImgUrl) {
      img.remove();
      continue;
    }
    try {
      const res = await nativeFetchUrlBlob(safeImgUrl);
      if (res.blob.size > 0 && res.blob.size <= 5 * 1024 * 1024) {
        const mime = res.contentType.split(';')[0].trim().toLowerCase();
        if (mime.startsWith('image/') && !mime.includes('svg')) {
          const savedBlob = await saveEmbedMediaBlob(res.blob, {
            kind: 'article-image',
            name: `article-img-${i + 1}`,
            mimeType: mime,
            sourceUrl: safeImgUrl,
          });
          imageIds[savedBlob.id] = savedBlob.id;
          img.setAttribute('data-studyfey-img-id', savedBlob.id);
          img.removeAttribute('src');
          img.removeAttribute('srcset');
          totalBytes += savedBlob.size;
          cachedImageCount++;
          continue;
        }
      }
      // Remove uncached external image src so offline reader stays self-contained
      img.remove();
    } catch {
      img.remove();
    }
  }

  // Ensure external links open safely in new tab with noopener
  contentDoc.querySelectorAll('a').forEach((a) => {
    const href = a.getAttribute('href') || '';
    if (!sanitizeHttpUrl(href)) {
      a.removeAttribute('href');
    } else {
      a.setAttribute('target', '_blank');
      a.setAttribute('rel', 'noopener noreferrer');
    }
  });

  const sanitizedHtml = sanitizeOfflineArticleHtml(contentDoc.body.innerHTML);
  const articleId = `art-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;

  const record: OfflineArticleRecord = {
    id: articleId,
    url: safeUrl,
    finalUrl,
    title: rawTitle.slice(0, 160),
    byline: parsed?.byline?.trim() || undefined,
    siteName: parsed?.siteName?.trim() || extractDomainLabel(finalUrl),
    excerpt: parsed?.excerpt?.trim()?.slice(0, 240) || undefined,
    sanitizedHtml,
    imageIds,
    savedAt: Date.now(),
    sizeBytes: totalBytes,
  };

  await saveOfflineArticle(record);
  return { article: record, cachedImageCount };
}

/**
 * Downloads a direct .mp4/.webm video URL into IndexedDB for offline playback.
 * Strictly refuses YouTube/Vimeo domains to comply with platform terms.
 */
export async function downloadDirectVideoToOffline(rawUrl: string): Promise<{
  assetId: string;
  sizeBytes: number;
  name: string;
}> {
  const parsed = parseVideoUrl(rawUrl);
  if (parsed.provider === 'youtube' || parsed.provider === 'vimeo') {
    throw new Error(
      'YouTube and Vimeo streams cannot be downloaded. Use online playback or attach a local .mp4/.webm video file instead.'
    );
  }
  if (parsed.provider !== 'direct' || !parsed.directUrl) {
    throw new Error('Only direct .mp4 or .webm video URLs can be cached offline.');
  }

  const res = await nativeFetchUrlBlob(parsed.directUrl);
  const urlPath = new URL(parsed.directUrl).pathname;
  const leafName = urlPath.split('/').pop() || 'cached-video.mp4';
  const mime = res.contentType.split(';')[0].trim().toLowerCase() || 'video/mp4';

  const saved = await saveEmbedMediaBlob(res.blob, {
    kind: 'video',
    name: leafName,
    mimeType: mime.startsWith('video/') ? mime : leafName.endsWith('.webm') ? 'video/webm' : 'video/mp4',
    sourceUrl: parsed.directUrl,
  });

  return {
    assetId: saved.id,
    sizeBytes: saved.size,
    name: saved.name,
  };
}
