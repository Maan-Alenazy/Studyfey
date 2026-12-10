import React, { useMemo } from 'react';
import DOMPurify from 'dompurify';
import katex from 'katex';
import { useMediaBlobUrl } from '../db/examsStore';
import { LazyCardAudioButton } from './RichCardContent';

export interface RichContentProps {
  content: string;
  compact?: boolean;
  inline?: boolean;
  className?: string;
}

interface MediaToken {
  kind: 'image' | 'audio';
  mediaId?: string;
  directSrc?: string;
  alt?: string;
}

interface ParsedPiece {
  kind: 'html' | 'image' | 'audio';
  html?: string;
  mediaId?: string;
  directSrc?: string;
  alt?: string;
}

const ALLOWED_TAGS = [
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
  'hr',
  'span',
  'div',
  'code',
  'pre',
  'h1',
  'h2',
  'h3',
  'h4',
  'blockquote',
  'table',
  'thead',
  'tbody',
  'tr',
  'th',
  'td',
];

const ALLOWED_ATTR = ['class', 'colspan', 'rowspan', 'align'];

function escapeHtml(s: string): string {
  return s
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function decodeMathEntities(expr: string): string {
  return expr
    .replace(/&nbsp;/gi, ' ')
    .replace(/&times;/gi, '\\times ')
    .replace(/&divide;/gi, '\\div ')
    .replace(/&plusmn;/gi, '\\pm ')
    .replace(/&le;/gi, '\\le ')
    .replace(/&ge;/gi, '\\ge ')
    .replace(/&ne;/gi, '\\neq ')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&amp;/gi, '&')
    .trim();
}

function renderKatex(expr: string, displayMode: boolean): string {
  const clean = decodeMathEntities(expr);
  if (!clean) return '';
  try {
    const html = katex.renderToString(clean, {
      displayMode,
      throwOnError: false,
    });
    return displayMode
      ? `<span class="block my-2 overflow-x-auto text-center">${html}</span>`
      : `<span class="inline-block px-0.5 align-baseline">${html}</span>`;
  } catch {
    return `<code class="text-rose-400 font-mono text-xs">${escapeHtml(
      displayMode ? `$$${clean}$$` : `$${clean}$`
    )}</code>`;
  }
}

function isTableSeparatorRow(line: string): boolean {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  if (!trimmed.includes('-')) return false;
  const cells = trimmed.split('|').map((c) => c.trim());
  return cells.length >= 1 && cells.every((c) => /^:?-{2,}:?$/.test(c));
}

function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, '').replace(/\|$/, '');
  return trimmed.split('|').map((c) => c.trim());
}

const RichInlineImage: React.FC<{
  mediaId?: string;
  directSrc?: string;
  alt?: string;
  compact?: boolean;
}> = React.memo(({ mediaId, directSrc, alt = 'Embedded figure', compact = false }) => {
  const { url } = useMediaBlobUrl(directSrc ? null : mediaId);
  const src = directSrc || url;
  if (!src) return null;

  return (
    <div className="my-2 flex justify-center">
      <img
        src={src}
        alt={alt}
        loading="lazy"
        className={`max-w-full rounded-xl border border-oled-border object-contain bg-black/30 ${
          compact ? 'max-h-36' : 'max-h-72'
        }`}
      />
    </div>
  );
});
RichInlineImage.displayName = 'RichInlineImage';

function buildRichPieces(raw: string, inline: boolean): ParsedPiece[] {
  if (!raw) return [];

  // 1. Normalize Anki/LaTeX delimiters \(...\) and \[...\] into $...$ and $$...$$
  let working = raw
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, expr) => `\n$$${String(expr || '').trim()}$$\n`)
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, expr) => {
      const cleaned = String(expr || '').replace(/\s*\r?\n\s*/g, ' ').trim();
      return cleaned ? `$${cleaned}$` : '';
    });

  // 2. Stash KaTeX math blocks BEFORE Markdown/HTML parsing
  const mathTokens: Array<{ expr: string; displayMode: boolean }> = [];
  const stashMath = (expr: string, displayMode: boolean) => {
    const idx = mathTokens.push({ expr, displayMode }) - 1;
    return `@@RC_MATH_${idx}@@`;
  };
  working = working.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => stashMath(String(expr || ''), true));
  working = working.replace(/(?<!\\)\$(?!\s)([^$\n]+?)(?<!\s)\$/g, (_, expr) =>
    stashMath(String(expr || ''), false)
  );

  // 3. Extract media tokens: ![audio...](media://id), ![alt](media://id), [[audio:id]], <img src="...">
  const mediaTokens: MediaToken[] = [];
  const stashMedia = (token: MediaToken) => {
    const idx = mediaTokens.push(token) - 1;
    return `@@RC_MEDIA_${idx}@@`;
  };

  working = working.replace(
    /!\[([^\]]*)\]\((?:studyfey-media|media):\/\/([a-zA-Z0-9_-]+)\)/gi,
    (_, rawAlt, rawId) => {
      const alt = String(rawAlt || '').trim();
      const mediaId = String(rawId || '').trim();
      if (!mediaId) return '';
      if (/^audio(?::|\b)/i.test(alt) || mediaId.startsWith('aud-')) {
        return stashMedia({ kind: 'audio', mediaId, alt: alt || 'Play Audio' });
      }
      return stashMedia({ kind: 'image', mediaId, alt: alt || 'Figure' });
    }
  );

  working = working.replace(/\[\[audio:([a-zA-Z0-9_-]+)(?:\|([^\]]*))?\]\]/gi, (_, id, lbl) => {
    const mediaId = String(id || '').trim();
    if (!mediaId) return '';
    return stashMedia({ kind: 'audio', mediaId, alt: String(lbl || 'Play Audio').trim() });
  });

  working = working.replace(/<img\b([^>]*)>/gi, (_, rawAttrs) => {
    const attrs = String(rawAttrs || '');
    const srcMatch = attrs.match(/\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/i);
    const altMatch = attrs.match(/\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i);
    const rawSrc = (srcMatch?.[1] || srcMatch?.[2] || srcMatch?.[3] || '').trim();
    const alt = (altMatch?.[1] || altMatch?.[2] || 'Figure').trim();
    if (!rawSrc) return '';
    const mediaScheme = rawSrc.match(/^(?:studyfey-media|media):\/\/([a-zA-Z0-9_-]+)$/i);
    if (mediaScheme) {
      return stashMedia({ kind: 'image', mediaId: mediaScheme[1], alt });
    }
    if (/^(?:https?:\/\/|data:image\/)/i.test(rawSrc)) {
      return stashMedia({ kind: 'image', directSrc: rawSrc, alt });
    }
    return '';
  });

  // 4. Protect inline code spans
  const codeTokens: string[] = [];
  const stashCode = (code: string) => {
    const idx = codeTokens.push(code) - 1;
    return `@@RC_CODE_${idx}@@`;
  };
  working = working.replace(/`([^`\n]+?)`/g, (_, code) =>
    stashCode(
      `<code class="px-1.5 py-0.5 rounded bg-zinc-800 text-brand-300 font-mono text-xs">${escapeHtml(
        String(code)
      )}</code>`
    )
  );

  const formatInline = (text: string): string => {
    let s = escapeHtml(text);
    // Allow safe <sub>, <sup>, <u>, <br> that might have been escaped
    s = s
      .replace(/&lt;(sub|sup|u)&gt;([\s\S]*?)&lt;\/\1&gt;/gi, '<$1>$2</$1>')
      .replace(/&lt;br\s*\/?&gt;/gi, '<br />');

    // ***bold italic***
    s = s.replace(
      /(?<!\*)\*\*\*([^*\n]+?)\*\*\*(?!\*)/g,
      '<strong class="font-bold text-white"><em class="italic">$1</em></strong>'
    );
    // **bold**
    s = s.replace(
      /\*\*((?:(?!\*\*).)+?)\*\*/g,
      '<strong class="font-bold text-white">$1</strong>'
    );
    // ~~strikethrough~~ (double tilde only)
    s = s.replace(
      /(?<!~)~~(?!~|\s)([^~\n]+?)(?<!\s)~~(?!~)/g,
      '<del class="line-through opacity-75">$1</del>'
    );
    // *italic*
    s = s.replace(
      /(?<!\*)\*(?!\s)([^*\n]+?)(?<!\s)\*(?!\*)/g,
      '<em class="italic text-zinc-100">$1</em>'
    );
    // _italic_
    s = s.replace(
      /(^|(?<=\s))_(?!\s)([^_\n]+?)(?<!\s)_(?=$|[\s.,;:!?)\]])/g,
      '<em class="italic text-zinc-100">$2</em>'
    );
    // Restore inline code
    s = s.replace(/@@RC_CODE_(\d+)@@/g, (_, idxStr) => codeTokens[Number(idxStr)] ?? '');
    return s;
  };

  let htmlOutput = '';

  if (inline) {
    htmlOutput = formatInline(working.replace(/\r?\n/g, ' '));
  } else {
    const lines = working.split(/\r?\n/);
    const outLines: string[] = [];
    let i = 0;

    while (i < lines.length) {
      const trimmed = lines[i].trim();

      if (!trimmed) {
        i++;
        continue;
      }

      // Markdown GFM Table detection
      if (
        trimmed.includes('|') &&
        i + 1 < lines.length &&
        isTableSeparatorRow(lines[i + 1])
      ) {
        const headers = splitTableRow(lines[i]);
        i += 2;
        const bodyRows: string[][] = [];
        while (i < lines.length && lines[i].trim().includes('|')) {
          bodyRows.push(splitTableRow(lines[i]));
          i++;
        }
        const theadHtml = `<thead><tr class="border-b border-oled-border bg-oled-card/80">${headers
          .map(
            (h) =>
              `<th class="px-3 py-2 text-left text-xs font-bold text-zinc-200 border-r border-oled-border last:border-r-0">${formatInline(
                h
              )}</th>`
          )
          .join('')}</tr></thead>`;
        const tbodyHtml = `<tbody>${bodyRows
          .map(
            (row) =>
              `<tr class="border-b border-oled-border/60 last:border-b-0">${headers
                .map(
                  (_, colIdx) =>
                    `<td class="px-3 py-2 text-xs text-zinc-300 border-r border-oled-border/60 last:border-r-0">${formatInline(
                      row[colIdx] ?? ''
                    )}</td>`
                )
                .join('')}</tr>`
          )
          .join('')}</tbody>`;
        outLines.push(
          `<div class="my-2.5 overflow-x-auto rounded-xl border border-oled-border"><table class="w-full border-collapse text-left">${theadHtml}${tbodyHtml}</table></div>`
        );
        continue;
      }

      // Horizontal rule
      if (trimmed === '---' || trimmed === '***') {
        outLines.push('<hr class="my-3 border-t border-white/15" />');
        i++;
        continue;
      }

      // Unordered list
      if (/^[-*•]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^[-*•]\s+/.test(lines[i].trim())) {
          items.push(
            `<li>${formatInline(lines[i].trim().replace(/^[-*•]\s+/, ''))}</li>`
          );
          i++;
        }
        outLines.push(`<ul class="list-disc pl-5 my-1.5 space-y-1">${items.join('')}</ul>`);
        continue;
      }

      // Ordered list
      if (/^\d+[.)]\s+/.test(trimmed)) {
        const items: string[] = [];
        while (i < lines.length && /^\d+[.)]\s+/.test(lines[i].trim())) {
          items.push(
            `<li>${formatInline(lines[i].trim().replace(/^\d+[.)]\s+/, ''))}</li>`
          );
          i++;
        }
        outLines.push(`<ol class="list-decimal pl-5 my-1.5 space-y-1">${items.join('')}</ol>`);
        continue;
      }

      // Headings
      if (trimmed.startsWith('### ')) {
        outLines.push(
          `<h3 class="text-sm font-bold text-brand-300 mt-2.5 mb-1">${formatInline(
            trimmed.slice(4)
          )}</h3>`
        );
        i++;
        continue;
      }
      if (trimmed.startsWith('## ')) {
        outLines.push(
          `<h2 class="text-base font-bold text-accent-300 mt-2.5 mb-1">${formatInline(
            trimmed.slice(3)
          )}</h2>`
        );
        i++;
        continue;
      }
      if (trimmed.startsWith('# ')) {
        outLines.push(
          `<h1 class="text-lg font-extrabold text-white mt-2.5 mb-1.5">${formatInline(
            trimmed.slice(2)
          )}</h1>`
        );
        i++;
        continue;
      }

      // Blockquote
      if (trimmed.startsWith('> ')) {
        outLines.push(
          `<blockquote class="border-l-4 border-brand-500 pl-3 my-2 text-oled-muted italic bg-brand-500/5 py-1 rounded-r">${formatInline(
            trimmed.slice(2)
          )}</blockquote>`
        );
        i++;
        continue;
      }

      // Standard paragraph
      outLines.push(`<p class="my-1 leading-relaxed">${formatInline(lines[i])}</p>`);
      i++;
    }

    htmlOutput = outLines.join('\n');
  }

  // 5. Sanitize safe HTML with DOMPurify, then inject KaTeX
  const sanitized = DOMPurify.sanitize(htmlOutput, {
    ALLOWED_TAGS,
    ALLOWED_ATTR,
    FORBID_TAGS: ['script', 'style', 'iframe', 'object', 'embed', 'form'],
    FORBID_ATTR: ['onerror', 'onload', 'onclick', 'onmouseover', 'style'],
  });

  const withKatex = sanitized.replace(/@@RC_MATH_(\d+)@@/g, (_, idxStr) => {
    const entry = mathTokens[Number(idxStr)];
    return entry ? renderKatex(entry.expr, entry.displayMode) : '';
  });

  // 6. Split by media placeholders so images/audio render via React with strict Blob URL cleanup
  const pieces: ParsedPiece[] = [];
  const parts = withKatex.split(/(@@RC_MEDIA_\d+@@)/g);
  for (const part of parts) {
    if (!part) continue;
    const m = part.match(/^@@RC_MEDIA_(\d+)@@$/);
    if (m) {
      const token = mediaTokens[Number(m[1])];
      if (token) {
        pieces.push({
          kind: token.kind,
          mediaId: token.mediaId,
          directSrc: token.directSrc,
          alt: token.alt,
        });
      }
      continue;
    }
    const hasText = part.replace(/<[^>]+>/g, '').trim().length > 0;
    const hasVisual = /<(?:hr|svg|math|table)\b|class="[^"]*katex/i.test(part);
    if (hasText || hasVisual) {
      pieces.push({ kind: 'html', html: part });
    }
  }

  return pieces;
}

/**
 * Shared rich content renderer across Exam questions, options, passages, and explanations.
 * Supports KaTeX ($...$, $$...$$, \(...\), \[...\]), Markdown bold/italics/tables/lists,
 * and IndexedDB mediaStore blobs with strict URL.revokeObjectURL cleanup.
 */
export const RichContent: React.FC<RichContentProps> = React.memo(
  ({ content, compact = false, inline = false, className = '' }) => {
    const pieces = useMemo(() => buildRichPieces(content, inline), [content, inline]);
    if (!content || pieces.length === 0) return null;

    if (inline) {
      return (
        <span className={`break-words ${className}`}>
          {pieces.map((piece, idx) => {
            if (piece.kind === 'audio') {
              return (
                <LazyCardAudioButton
                  key={`rc-aud-${idx}`}
                  mediaId={piece.mediaId}
                  label={piece.alt || 'Play Audio'}
                  compact
                />
              );
            }
            if (piece.kind === 'image') {
              return (
                <RichInlineImage
                  key={`rc-img-${idx}`}
                  mediaId={piece.mediaId}
                  directSrc={piece.directSrc}
                  alt={piece.alt}
                  compact
                />
              );
            }
            return (
              <span
                key={`rc-html-${idx}`}
                dangerouslySetInnerHTML={{ __html: piece.html || '' }}
              />
            );
          })}
        </span>
      );
    }

    return (
      <div
        className={`max-w-none break-words ${
          compact
            ? 'text-xs text-zinc-200 leading-relaxed'
            : 'text-sm sm:text-[15px] text-zinc-100 leading-relaxed'
        } ${className}`}
      >
        {pieces.map((piece, idx) => {
          if (piece.kind === 'audio') {
            return (
              <LazyCardAudioButton
                key={`rc-aud-${idx}`}
                mediaId={piece.mediaId}
                label={piece.alt || 'Play Audio'}
                compact={compact}
              />
            );
          }
          if (piece.kind === 'image') {
            return (
              <RichInlineImage
                key={`rc-img-${idx}`}
                mediaId={piece.mediaId}
                directSrc={piece.directSrc}
                alt={piece.alt}
                compact={compact}
              />
            );
          }
          return (
            <div
              key={`rc-html-${idx}`}
              dangerouslySetInnerHTML={{ __html: piece.html || '' }}
            />
          );
        })}
      </div>
    );
  }
);

RichContent.displayName = 'RichContent';
