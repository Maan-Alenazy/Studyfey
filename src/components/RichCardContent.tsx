import React, { useEffect, useMemo, useRef, useState } from 'react';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { Loader2, Pause, Play, Volume2 } from 'lucide-react';
import {
  type AudioAvailabilityIndex,
  findAudioBlobByFilename,
  findImageBlobByFilename,
  getAudioAvailabilityIndex,
  getMediaBlob,
  isAudioPresentInIndex,
  peekAudioAvailabilityIndexSync,
  subscribeAudioAvailabilityChanges,
} from '../utils/mediaStore';
import { getFlashcardMediaBlob } from '../db/flashcardMediaDb';
import {
  decodeAnkiHtmlEntities,
  getUniqueClozeIndices,
  isAnkiImageOcclusionHashText,
  normalizeMathJaxDelimiters,
  renderClozeForIndex,
  stripAnkiFlagLines,
  stripImageOcclusionNoiseLines,
  unwrapAllClozesBalanced,
} from '../utils/ankiCloze';

export interface LazyCardAudioButtonProps {
  mediaId?: string;
  filename?: string;
  label?: string;
  compact?: boolean;
}

/**
 * Lightweight click-to-play audio button for flashcards.
 * Never preloads IndexedDB audio blobs or creates `<audio>` elements on mount —
 * fetches and plays strictly on user click so large decks open instantaneously.
 */
export const LazyCardAudioButton: React.FC<LazyCardAudioButtonProps> = React.memo(
  ({ mediaId, filename, label = 'Play Audio', compact = false }) => {
    const audioRef = useRef<HTMLAudioElement | null>(null);
    const blobUrlRef = useRef<string | null>(null);
    const [status, setStatus] = useState<'idle' | 'loading' | 'playing' | 'paused' | 'error'>(
      'idle'
    );

    useEffect(() => {
      return () => {
        if (audioRef.current) {
          audioRef.current.pause();
          audioRef.current = null;
        }
        if (blobUrlRef.current) {
          URL.revokeObjectURL(blobUrlRef.current);
          blobUrlRef.current = null;
        }
      };
    }, [mediaId, filename]);

    const handleClick = async (e: React.MouseEvent) => {
      e.stopPropagation();

      if (status === 'playing' && audioRef.current) {
        audioRef.current.pause();
        setStatus('paused');
        return;
      }

      if (audioRef.current && blobUrlRef.current) {
        try {
          audioRef.current.currentTime = 0;
          await audioRef.current.play();
          setStatus('playing');
          return;
        } catch {
          setStatus('error');
          return;
        }
      }

      setStatus('loading');
      try {
        const record = mediaId
          ? await getMediaBlob(mediaId)
          : filename
            ? await findAudioBlobByFilename(filename)
            : null;

        if (!record?.blob || record.blob.size === 0) {
          setStatus('error');
          return;
        }

        const url = URL.createObjectURL(record.blob);
        blobUrlRef.current = url;
        const audio = new Audio(url);
        audio.onended = () => setStatus('paused');
        audio.onpause = () => {
          setStatus((prev) => (prev === 'playing' ? 'paused' : prev));
        };
        audio.onplay = () => setStatus('playing');
        audio.onerror = () => setStatus('error');
        audioRef.current = audio;

        await audio.play();
        setStatus('playing');
      } catch {
        setStatus('error');
      }
    };

    if (status === 'error') {
      return null;
    }

    return (
      <button
        type="button"
        onClick={handleClick}
        onPointerDown={(e) => e.stopPropagation()}
        disabled={status === 'loading'}
        data-testid="flashcard_play_audio_button"
        aria-label={status === 'playing' ? 'Pause Audio' : label}
        className={`inline-flex items-center gap-1.5 rounded-full border font-semibold align-middle transition shadow-sm mx-1 my-0.5 ${
          compact ? 'px-2.5 py-1 text-[11px] min-h-[32px]' : 'px-3 py-1.5 text-xs min-h-[36px]'
        } ${
          status === 'playing'
            ? 'bg-brand-500 text-white border-brand-400 shadow-brand-500/30'
            : 'bg-brand-500/15 hover:bg-brand-500/25 text-brand-200 border-brand-500/40'
        }`}
      >
        {status === 'loading' ? (
          <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
        ) : status === 'playing' ? (
          <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
        ) : (
          <Play className="w-3.5 h-3.5 fill-current shrink-0" />
        )}
        <Volume2 className="w-3.5 h-3.5 opacity-80 shrink-0" />
        <span>
          {status === 'loading' ? 'Loading...' : status === 'playing' ? 'Pause Audio' : label}
        </span>
      </button>
    );
  }
);

LazyCardAudioButton.displayName = 'LazyCardAudioButton';

interface LazyCardInlineImageProps {
  mediaId?: string;
  filename?: string;
  directSrc?: string;
  alt?: string;
  compact?: boolean;
}

const LazyCardInlineImage: React.FC<LazyCardInlineImageProps> = React.memo(
  ({ mediaId, filename, directSrc, alt = 'Card diagram', compact = false }) => {
    const [resolvedUrl, setResolvedUrl] = useState<string | null>(directSrc || null);
    const [failed, setFailed] = useState(false);

    useEffect(() => {
      if (directSrc) {
        setResolvedUrl(directSrc);
        setFailed(false);
        return;
      }

      let active = true;
      let objectUrl: string | null = null;

      void (async () => {
        try {
          let blob: Blob | null = null;
          if (mediaId) {
            const mediaRec = await getMediaBlob(mediaId);
            blob = mediaRec?.blob ?? null;
            if (!blob) {
              const fcRec = await getFlashcardMediaBlob(mediaId);
              blob = fcRec?.blob ?? null;
            }
          } else if (filename) {
            const mediaRec = await findImageBlobByFilename(filename);
            blob = mediaRec?.blob ?? null;
          }

          if (!active) return;
          if (!blob || blob.size === 0) {
            setFailed(true);
            return;
          }
          objectUrl = URL.createObjectURL(blob);
          setResolvedUrl(objectUrl);
          setFailed(false);
        } catch {
          if (active) setFailed(true);
        }
      })();

      return () => {
        active = false;
        if (objectUrl) {
          URL.revokeObjectURL(objectUrl);
        }
      };
    }, [mediaId, filename, directSrc]);

    if (failed || !resolvedUrl) return null;

    return (
      <div className="my-2 flex justify-center">
        <img
          src={resolvedUrl}
          alt={alt}
          loading="lazy"
          onError={() => setFailed(true)}
          className={`max-w-full rounded-xl border border-white/10 object-contain bg-black/30 ${
            compact ? 'max-h-36' : 'max-h-60'
          }`}
        />
      </div>
    );
  }
);

LazyCardInlineImage.displayName = 'LazyCardInlineImage';

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function resolveClozeTokensInsideMath(expr: string): string {
  if (!expr || !expr.includes('[[cloze-')) return expr;
  return expr
    .replace(/\[\[cloze-blank:([^\]]*)\]\]/g, (_, rawHint) => {
      const safeHint = String(rawHint || '...')
        .replace(/[{}\\]/g, '')
        .trim() || '...';
      return `{\\color{#38bdf8}{\\text{[${safeHint}]}}}`;
    })
    .replace(/\[\[cloze-reveal:([\s\S]*?)\]\](?!\])/g, (_, rawAns) => {
      const inner = String(rawAns || '').trim();
      return inner ? `{\\color{#38bdf8}{${inner}}}` : '';
    });
}

function renderKatexHtml(expr: string, displayMode: boolean): string {
  const clean = resolveClozeTokensInsideMath(decodeAnkiHtmlEntities(expr, true)).trim();
  if (!clean) return '';
  try {
    const html = katex.renderToString(clean, {
      displayMode,
      throwOnError: false,
    });
    return displayMode
      ? `<span class="block my-2.5 overflow-x-auto text-center">${html}</span>`
      : `<span class="inline-block px-0.5 align-baseline">${html}</span>`;
  } catch {
    return `<code class="text-red-400 font-mono text-xs">${escapeHtmlText(
      displayMode ? `$$${clean}$$` : `$${clean}$`
    )}</code>`;
  }
}

interface ParsedRichPiece {
  kind: 'html' | 'audio' | 'image';
  html?: string;
  mediaId?: string;
  filename?: string;
  directSrc?: string;
  alt?: string;
}

const ALLOWED_CARD_HTML_TAGS = [
  'p',
  'br',
  'b',
  'strong',
  'i',
  'em',
  'u',
  's',
  'del',
  'sub',
  'sup',
  'ul',
  'ol',
  'li',
  'img',
  'hr',
  'span',
  'div',
  'code',
  'h1',
  'h2',
  'h3',
  'blockquote',
];

const ALLOWED_CARD_HTML_ATTR = ['class', 'src', 'alt', 'title', 'data-testid'];

/**
 * Executes the unified 5-stage flashcard rendering pipeline:
 * 1. Decode HTML entities (`&nbsp;`, `&times;`, `&lt;`, `&gt;`, `&amp;`).
 * 2. Convert `\( ... \)` -> `$ ... $` and `\[ ... \]` -> `$$ ... $$` (including multiline).
 * 3. Convert Markdown `**bold**` -> `<strong>` and `*italic*` -> `<em>` outside math delimiters,
 *    plus cloze blanks/reveals, dividers, headings, lists, and inline code.
 * 4. Extract `[sound:filename]` and `[[audio:<mediaId>|...]]` tokens into lazy click-to-play audio pieces.
 * 5. Sanitize safe HTML (`<p>`, `<br>`, `<b>`, `<strong>`, `<i>`, `<em>`, `<u>`, `<sub>`, `<sup>`,
 *    `<ul>`, `<ol>`, `<li>`, `<img>`) via DOMPurify and inject rendered KaTeX formulas.
 */
function buildRichCardPieces(
  rawContent: string,
  audioIndex: AudioAvailabilityIndex | null,
  side?: 'front' | 'back',
  activeCloze = 1
): ParsedRichPiece[] {
  if (!rawContent) return [];

  // Stage 0: Decode bracket/HTML entities first, strip trailing Anki `c1=1, c2=1...` flag lines
  // and Image Occlusion MD5 hash strings, then expand or unwrap ALL `{{cN::...}}` /
  // `[[cN::...]]` / `[cN::...]` cloze tags so ZERO `[c2::` or stray `]` ever render.
  let cleanedRaw = stripAnkiFlagLines(decodeAnkiHtmlEntities(rawContent, false));
  if (!cleanedRaw) return [];

  if (isAnkiImageOcclusionHashText(cleanedRaw)) {
    return [
      {
        kind: 'html',
        html: '<p class="my-1 text-xs italic text-oled-muted">Image Occlusion Diagram</p>',
      },
    ];
  }
  cleanedRaw = stripImageOcclusionNoiseLines(cleanedRaw);
  if (!cleanedRaw) return [];

  const targetCloze =
    typeof activeCloze === 'number' && Number.isFinite(activeCloze) && activeCloze > 0
      ? Math.floor(activeCloze)
      : 1;

  const rawClozeIndices = getUniqueClozeIndices(cleanedRaw);
  if (rawClozeIndices.length > 0) {
    const alreadyHasBlank =
      cleanedRaw.includes('[[cloze-blank:') || /\[\.\.\.\]/.test(cleanedRaw);
    const alreadyHasReveal = cleanedRaw.includes('[[cloze-reveal:');

    if (side === 'front' && !alreadyHasBlank) {
      cleanedRaw = renderClozeForIndex(cleanedRaw, targetCloze, 'front');
    } else if (side === 'back' && !alreadyHasReveal) {
      cleanedRaw = renderClozeForIndex(cleanedRaw, targetCloze, 'back');
    } else {
      cleanedRaw = unwrapAllClozesBalanced(cleanedRaw);
    }
  }

  // Final guarantee: zero raw `[cN::` or `{{cN::` wrappers survive into Markdown/KaTeX
  cleanedRaw = unwrapAllClozesBalanced(cleanedRaw);

  // Stage 1: Convert Anki MathJax delimiters \(...\) / \[...\] (single- or double-escaped)
  let working = normalizeMathJaxDelimiters(cleanedRaw);

  // Stage 2: Stash math blocks ($$...$$ and $...$) BEFORE Markdown & HTML sanitization
  const mathPlaceholders: Array<{ expr: string; displayMode: boolean }> = [];
  const stashMath = (expr: string, displayMode: boolean): string => {
    const idx = mathPlaceholders.push({ expr, displayMode }) - 1;
    return `@@SFMATH_${idx}@@`;
  };

  working = working.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => stashMath(String(expr || ''), true));
  working = working.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_, expr) =>
    stashMath(String(expr || ''), false)
  );
  // Also handle spaced inline math `$ x + y $` when it clearly contains math/LaTeX syntax (never currency)
  working = working.replace(
    /(?<!\\)\$\s+([^$\n]*?[\\^_{}=<>±×÷∑∫√][^$\n]*?)\s+\$/g,
    (_, expr) => stashMath(String(expr || ''), false)
  );

  // Stage 4 (token extraction): Replace `[[audio:<mediaId>|...]]` and case-insensitive `[sound:filename]`.
  // Render a compact Play Audio button only when the audio file exists in mediaStore;
  // strip missing [sound:...] tags cleanly so broken .mp3 filenames never clutter card text.
  const audioTokens: Array<{ mediaId?: string; filename?: string }> = [];
  const stashAudio = (entry: { mediaId?: string; filename?: string }): string => {
    const idx = audioTokens.push(entry) - 1;
    return `@@SFAUDIO_${idx}@@`;
  };

  const imageTokens: Array<{
    mediaId?: string;
    filename?: string;
    directSrc?: string;
    alt?: string;
  }> = [];
  const stashImage = (entry: {
    mediaId?: string;
    filename?: string;
    directSrc?: string;
    alt?: string;
  }): string => {
    const idx = imageTokens.push(entry) - 1;
    return `@@SFIMG_${idx}@@`;
  };

  // Markdown media links: ![audio...](media://id) -> audio button; ![alt](media://id) -> inline image
  working = working.replace(
    /!\[([^\]]*)\]\((?:studyfey-media|media):\/\/([a-zA-Z0-9_-]+)\)/gi,
    (_, rawAlt, rawId) => {
      const alt = String(rawAlt || '').trim();
      const mediaId = String(rawId || '').trim();
      if (!mediaId) return '';
      if (/^audio(?::|\b)/i.test(alt) || mediaId.startsWith('aud-')) {
        if (audioIndex && !isAudioPresentInIndex(audioIndex, { mediaId })) {
          return '';
        }
        return audioIndex ? stashAudio({ mediaId }) : '';
      }
      return stashImage({ mediaId, alt: alt || 'Card diagram' });
    }
  );

  // Resolve inline `<img src="...">` tags from mediaStore (by filename or media:// ID) or direct URL
  working = working.replace(/<img\b([^>]*)>/gi, (_, rawAttrs) => {
    const attrs = String(rawAttrs || '');
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rawSrc = (srcMatch?.[1] || srcMatch?.[2] || srcMatch?.[3] || '').trim();
    const alt = (altMatch?.[1] || altMatch?.[2] || 'Card diagram').trim();
    if (!rawSrc) return '';

    const mediaScheme = rawSrc.match(/^(?:studyfey-media|media):\/\/([a-zA-Z0-9_-]+)$/i);
    if (mediaScheme) {
      return stashImage({ mediaId: mediaScheme[1], alt });
    }
    if (/^(?:https?:\/\/|data:image\/)/i.test(rawSrc)) {
      return stashImage({ directSrc: rawSrc, alt });
    }
    let decodedFilename = rawSrc;
    try {
      decodedFilename = decodeURIComponent(rawSrc);
    } catch {
      // keep raw
    }
    return stashImage({ filename: decodedFilename, alt });
  });

  working = working.replace(
    /\[\[audio:([a-zA-Z0-9_-]+)(?:\|[^\]]*)?\]\]/gi,
    (_, id) => {
      const mediaId = String(id).trim();
      if (!mediaId) return '';
      if (audioIndex && !isAudioPresentInIndex(audioIndex, { mediaId })) {
        return '';
      }
      return audioIndex ? stashAudio({ mediaId }) : '';
    }
  );
  working = working.replace(/\[sound:([^\]]+)\]/gi, (_, rawName) => {
    let decoded = String(rawName || '').trim();
    try {
      decoded = decodeURIComponent(decoded);
    } catch {
      // keep raw
    }
    if (!decoded) return '';
    if (!audioIndex || !isAudioPresentInIndex(audioIndex, { filename: decoded })) {
      return '';
    }
    return stashAudio({ filename: decoded });
  });

  // Convert cloze tokens `[[cloze-blank:...]]`, `[[cloze-reveal:...]]`, and literal `[...]`
  // (balanced bracket scan so nested tokens never collide)
  const replaceClozeTokens = (input: string): string => {
    let out = '';
    let i = 0;
    while (i < input.length) {
      if (input[i] === '[' && input[i + 1] === '[') {
        const rest = input.slice(i);
        const isBlank = rest.startsWith('[[cloze-blank:');
        const isReveal = rest.startsWith('[[cloze-reveal:');
        if (isBlank || isReveal) {
          let depth = 1;
          let singleBracketDepth = 0;
          let scan = i + 2;
          let closeIdx = -1;
          while (scan < input.length) {
            if (input[scan] === '[' && input[scan + 1] === '[') {
              depth++;
              scan += 2;
              continue;
            }
            if (input[scan] === '[') {
              singleBracketDepth++;
              scan++;
              continue;
            }
            if (input[scan] === ']' && input[scan + 1] === ']') {
              if (singleBracketDepth > 0 && input[scan + 2] === ']') {
                // Inner single `]` closes e.g. `[A]` right before outer `]]` in `[[cloze-reveal:k[A]]]`
                singleBracketDepth--;
                scan++;
                continue;
              }
              depth--;
              if (depth === 0) {
                closeIdx = scan;
                break;
              }
              scan += 2;
              continue;
            }
            if (input[scan] === ']' && singleBracketDepth > 0) {
              singleBracketDepth--;
              scan++;
              continue;
            }
            scan++;
          }
          if (closeIdx !== -1) {
            const inner = input.slice(i + 2, closeIdx);
            if (isBlank) {
              const hint = inner.slice('cloze-blank:'.length).trim() || '...';
              out += `<span data-testid="cloze_blank_badge" class="inline-flex items-center px-2 py-0.5 mx-0.5 rounded-md bg-brand-500/20 border border-brand-400/50 text-brand-300 font-bold tracking-wide">[${escapeHtmlText(
                hint
              )}]</span>`;
            } else {
              const revealed = inner.slice('cloze-reveal:'.length);
              out += `<strong data-testid="cloze_reveal_highlight" class="inline-block px-1.5 py-0.5 mx-0.5 rounded-md bg-brand-500/20 border-b-2 border-brand-400 text-brand-200 font-bold">${revealed}</strong>`;
            }
            i = closeIdx + 2;
            continue;
          }
        }
      }
      out += input[i];
      i++;
    }
    return out;
  };

  working = replaceClozeTokens(working);

  // Stage 3: Convert Markdown **bold**, *italic*, _italic_, ~~strikethrough~~, `code`, dividers,
  // headings, and lists strictly outside KaTeX math blocks (which are stashed as @@SFMATH_N@@).
  // Protect existing HTML tags while transforming Markdown syntax.
  const htmlTagPlaceholders: string[] = [];
  const stashHtmlTag = (tag: string): string => {
    const idx = htmlTagPlaceholders.push(tag) - 1;
    return `@@SFHTML_${idx}@@`;
  };
  working = working.replace(/<\/?[a-zA-Z][^>]*>/g, (tag) => stashHtmlTag(tag));

  // Protect inline `code` spans before applying bold/italic/strikethrough regexes
  const inlineCodePlaceholders: string[] = [];
  const stashInlineCode = (code: string): string => {
    const idx = inlineCodePlaceholders.push(code) - 1;
    return `@@SFCODE_${idx}@@`;
  };
  working = working.replace(/`([^`\n]+?)`/g, (_, code) =>
    stashInlineCode(
      `<code class="px-1.5 py-0.5 rounded bg-zinc-800 text-brand-300 font-mono text-xs">${code}</code>`
    )
  );

  // Convert ***bold italic*** and **bold** before line splitting so bold spans containing
  // single asterisks, math tokens, HTML placeholders, or single line breaks always render as <strong>.
  working = working.replace(
    /(?<!\*)\*\*\*(?![*\r\n])((?:(?!\*\*\*|\n\s*\n)[\s\S])+?)(?<![*\r\n])\*\*\*(?!\*)/g,
    (match, inner) => {
      const cleaned = String(inner || '').trim();
      if (!cleaned || /^\*+$/.test(cleaned)) return match;
      return `<strong class="font-bold text-white"><em class="italic">${cleaned.replace(/\r?\n/g, '<br />')}</em></strong>`;
    }
  );
  working = working.replace(
    /\*\*((?:(?!\*\*(?!\*)|\n\s*\n)[\s\S])+?)\*\*/g,
    (match, inner) => {
      const cleaned = String(inner || '').trim();
      if (!cleaned || /^\*+$/.test(cleaned)) return match;
      return `<strong class="font-bold text-white">${cleaned.replace(/\r?\n/g, '<br />')}</strong>`;
    }
  );

  // Line-level Markdown conversion (dividers, headings, bullet lists, paragraphs)
  const rawLines = working.split('\n');
  const htmlLines: string[] = [];
  let inBulletList = false;

  const formatInlineMarkdown = (line: string): string => {
    let s = line;
    // Double-tilde strikethrough ONLY (`~~text~~` -> <del>); single tildes like `~reactants~` or `~500 K` remain normal text
    s = s.replace(
      /(?<!~)~~(?!~|\s)((?:(?!~~|\n)[\s\S])+?)(?<!\s)~~(?!~)/g,
      '<del class="line-through opacity-75">$1</del>'
    );
    // *italic* -> <em> (avoid matching spaced multiplication like `2 * 3`)
    s = s.replace(
      /(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g,
      '<em class="italic text-zinc-100">$1</em>'
    );
    // _italic_ -> <em>
    s = s.replace(
      /(^|(?<=\s))_(?!\s)([^_\n]+?)(?<!\s)_(?=$|[\s.,;:!?)\]])/g,
      '<em class="italic text-zinc-100">$2</em>'
    );
    // Literal `[...]` cloze blank
    s = s.replace(
      /\[\.\.\.\]/g,
      '<span data-testid="cloze_blank_badge" class="inline-flex items-center px-2 py-0.5 mx-0.5 rounded-md bg-brand-500/20 border border-brand-400/50 text-brand-300 font-bold tracking-wide">[...]</span>'
    );
    // Restore stashed inline code spans
    s = s.replace(/@@SFCODE_(\d+)@@/g, (_, idxStr) => inlineCodePlaceholders[Number(idxStr)] ?? '');
    return s;
  };

  for (const rawLine of rawLines) {
    const trimmed = rawLine.trim();

    if (!trimmed) {
      if (inBulletList) {
        htmlLines.push('</ul>');
        inBulletList = false;
      }
      continue;
    }

    if (trimmed === '---' || trimmed === '***') {
      if (inBulletList) {
        htmlLines.push('</ul>');
        inBulletList = false;
      }
      htmlLines.push('<hr class="my-3.5 border-t border-white/15" />');
      continue;
    }

    if (/^[-*]\s+/.test(trimmed)) {
      if (!inBulletList) {
        htmlLines.push('<ul class="list-disc pl-5 my-1.5 space-y-1 text-left">');
        inBulletList = true;
      }
      htmlLines.push(`<li>${formatInlineMarkdown(trimmed.replace(/^[-*]\s+/, ''))}</li>`);
      continue;
    }

    if (inBulletList) {
      htmlLines.push('</ul>');
      inBulletList = false;
    }

    if (trimmed.startsWith('### ')) {
      htmlLines.push(
        `<h3 class="text-base font-bold text-brand-300 mt-3 mb-1.5">${formatInlineMarkdown(trimmed.slice(4))}</h3>`
      );
    } else if (trimmed.startsWith('## ')) {
      htmlLines.push(
        `<h2 class="text-lg font-bold text-accent-300 mt-3 mb-1.5">${formatInlineMarkdown(trimmed.slice(3))}</h2>`
      );
    } else if (trimmed.startsWith('# ')) {
      htmlLines.push(
        `<h1 class="text-xl font-extrabold text-white mt-3 mb-2">${formatInlineMarkdown(trimmed.slice(2))}</h1>`
      );
    } else if (trimmed.startsWith('> ')) {
      htmlLines.push(
        `<blockquote class="border-l-4 border-brand-500 pl-3 my-2 text-oled-muted italic bg-brand-500/5 py-1 rounded-r text-left">${formatInlineMarkdown(trimmed.slice(2))}</blockquote>`
      );
    } else {
      htmlLines.push(`<p class="my-1.5 leading-relaxed">${formatInlineMarkdown(rawLine)}</p>`);
    }
  }

  if (inBulletList) {
    htmlLines.push('</ul>');
  }

  // Restore stashed HTML tags before DOMPurify sanitization
  const restoredHtml = htmlLines
    .join('\n')
    .replace(/@@SFHTML_(\d+)@@/g, (_, idxStr) => htmlTagPlaceholders[Number(idxStr)] ?? '');

  // Stage 5: Sanitize safe HTML with DOMPurify, then inject rendered KaTeX HTML (so KaTeX MathML/SVG spans stay intact)
  const sanitized = DOMPurify.sanitize(restoredHtml, {
    ALLOWED_TAGS: ALLOWED_CARD_HTML_TAGS,
    ALLOWED_ATTR: ALLOWED_CARD_HTML_ATTR,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style'],
  });

  const withKatex = sanitized.replace(/@@SFMATH_(\d+)@@/g, (_, idxStr) => {
    const entry = mathPlaceholders[Number(idxStr)];
    return entry ? renderKatexHtml(entry.expr, entry.displayMode) : '';
  });

  // Split by audio & inline image placeholders so each renders as a real interactive/lazy React component
  const pieces: ParsedRichPiece[] = [];
  const tokenSplitRegex = /(@@SF(?:AUDIO|IMG)_\d+@@)/g;
  const parts = withKatex.split(tokenSplitRegex);

  for (const part of parts) {
    if (!part) continue;
    const audioMatch = part.match(/^@@SFAUDIO_(\d+)@@$/);
    if (audioMatch) {
      const audioInfo = audioTokens[Number(audioMatch[1])];
      if (audioInfo) {
        pieces.push({
          kind: 'audio',
          mediaId: audioInfo.mediaId,
          filename: audioInfo.filename,
        });
      }
      continue;
    }
    const imgMatch = part.match(/^@@SFIMG_(\d+)@@$/);
    if (imgMatch) {
      const imgInfo = imageTokens[Number(imgMatch[1])];
      if (imgInfo) {
        pieces.push({
          kind: 'image',
          mediaId: imgInfo.mediaId,
          filename: imgInfo.filename,
          directSrc: imgInfo.directSrc,
          alt: imgInfo.alt,
        });
      }
      continue;
    }
    const hasVisibleText = part.replace(/<[^>]+>/g, '').trim().length > 0;
    const hasVisualElement = /<(?:img|hr|svg|math)\b|class="[^"]*katex/i.test(part);
    if (hasVisibleText || hasVisualElement) {
      pieces.push({ kind: 'html', html: part });
    }
  }

  return pieces;
}

export interface RichCardContentProps {
  content: string;
  compact?: boolean;
  className?: string;
  side?: 'front' | 'back';
  /** Active Anki cloze index (1, 2, 3...) for runtime cloze rendering; defaults to 1 */
  activeCloze?: number;
}

/**
 * Shared flashcard content renderer used across Deck Preview lists, Study Mode Front/Back,
 * and Card Editor previews.
 */
export const RichCardContent: React.FC<RichCardContentProps> = React.memo(
  ({ content, compact = false, className = '', side, activeCloze = 1 }) => {
    const hasAudioTokens = Boolean(
      content &&
        (/\[sound:/i.test(content) ||
          /\[\[audio:/i.test(content) ||
          /!\[audio[^\]]*\]\((?:studyfey-media|media):\/\//i.test(content))
    );
    const [audioIndex, setAudioIndex] = useState<AudioAvailabilityIndex | null>(() =>
      hasAudioTokens ? peekAudioAvailabilityIndexSync() : null
    );

    useEffect(() => {
      if (!hasAudioTokens) return;
      let active = true;

      const refresh = () => {
        void getAudioAvailabilityIndex().then((idx) => {
          if (active) setAudioIndex(idx);
        });
      };

      const syncIdx = peekAudioAvailabilityIndexSync();
      if (syncIdx) {
        setAudioIndex(syncIdx);
      } else {
        refresh();
      }

      const unsubscribe = subscribeAudioAvailabilityChanges(refresh);
      return () => {
        active = false;
        unsubscribe();
      };
    }, [hasAudioTokens]);

    const pieces = useMemo(
      () => buildRichCardPieces(content, audioIndex, side, activeCloze),
      [content, audioIndex, side, activeCloze]
    );

    if (!content || pieces.length === 0) return null;

    return (
      <div
        className={`max-w-none break-words [&_strong]:font-bold [&_b]:font-bold [&_em]:italic [&_i]:italic [&_u]:underline [&_u]:decoration-brand-400/70 [&_img]:max-h-56 [&_img]:rounded-xl [&_img]:mx-auto [&_img]:my-2 ${
          compact ? 'text-xs text-zinc-200 leading-relaxed' : 'text-sm sm:text-base text-zinc-100 leading-relaxed'
        } ${className}`}
      >
        {pieces.map((piece, idx) => {
          if (piece.kind === 'audio') {
            return (
              <LazyCardAudioButton
                key={`aud-${idx}-${piece.mediaId || piece.filename || idx}`}
                mediaId={piece.mediaId}
                filename={piece.filename}
                compact={compact}
              />
            );
          }
          if (piece.kind === 'image') {
            return (
              <LazyCardInlineImage
                key={`img-${idx}-${piece.mediaId || piece.filename || piece.directSrc || idx}`}
                mediaId={piece.mediaId}
                filename={piece.filename}
                directSrc={piece.directSrc}
                alt={piece.alt}
                compact={compact}
              />
            );
          }
          return (
            <div
              key={`html-${idx}`}
              className="inline-block w-full"
              dangerouslySetInnerHTML={{ __html: piece.html || '' }}
            />
          );
        })}
      </div>
    );
  }
);

RichCardContent.displayName = 'RichCardContent';
