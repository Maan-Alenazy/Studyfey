import React, { useEffect, useRef, useState } from 'react';
import katex from 'katex';
import { Pause, Play, Volume2 } from 'lucide-react';
import { getMediaBlob } from './mediaStore';

interface MathProps {
  math: string;
  block?: boolean;
}

function decodeEntitiesForRender(input: string, forMath = false): string {
  if (!input) return '';
  let out = input
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ')
    .replace(/&times;|&#215;|&#x0*d7;/gi, forMath ? '\\times ' : '×')
    .replace(/&divide;|&#247;|&#x0*f7;/gi, forMath ? '\\div ' : '÷')
    .replace(/&plusmn;|&#177;|&#x0*b1;/gi, forMath ? '\\pm ' : '±')
    .replace(/&minus;|&#8722;|&#x2212;/gi, '-')
    .replace(/&le;|&#8804;|&#x2264;/gi, forMath ? '\\le ' : '≤')
    .replace(/&ge;|&#8805;|&#x2265;/gi, forMath ? '\\ge ' : '≥')
    .replace(/&ne;|&#8800;|&#x2260;/gi, forMath ? '\\neq ' : '≠')
    .replace(/&rarr;|&#8594;|&#x2192;/gi, forMath ? '\\rightarrow ' : '→')
    .replace(/&larr;|&#8592;|&#x2190;/gi, forMath ? '\\leftarrow ' : '←')
    .replace(/&harr;|&#8596;|&#x2194;/gi, forMath ? '\\leftrightarrow ' : '↔')
    .replace(/&deg;|&#176;|&#x0*b0;/gi, forMath ? '^\\circ ' : '°')
    .replace(/&middot;|&#183;|&#x0*b7;/gi, forMath ? '\\cdot ' : '·')
    .replace(/&lt;|&#60;|&#x0*3c;/gi, '<')
    .replace(/&gt;|&#62;|&#x0*3e;/gi, '>')
    .replace(/&quot;|&#34;|&#x0*22;/gi, '"')
    .replace(/&apos;|&#39;|&#x0*27;/gi, "'")
    .replace(/&amp;|&#38;|&#x0*26;/gi, '&');

  out = out
    .replace(/&#(\d+);/g, (m, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : m;
    })
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : m;
    });

  return out;
}

/**
 * Normalizes Anki MathJax (`\(...\)`, `\[...\]`), legacy LaTeX tags,
 * HTML entities (`&times;`, `&nbsp;`, `&lt;`, `&gt;`), and strips any
 * leftover raw `[sound:...]` tags before KaTeX rendering.
 */
export function normalizeAnkiMathAndEntities(raw: string): string {
  if (!raw) return '';

  let text = raw
    // Never display raw [sound:filename.mp3] tags
    .replace(/\[sound:[^\]]+\]/gi, '')
    // Normalize Anki display MathJax \[ ... \] -> $$ ... $$
    .replace(/\\\[([\s\S]*?)\\\]/g, (_, expr) => {
      const cleaned = decodeEntitiesForRender(String(expr || ''), true).trim();
      return cleaned ? `\n$$${cleaned}$$\n` : '';
    })
    // Normalize Anki inline MathJax \( ... \) -> $ ... $
    .replace(/\\\(([\s\S]*?)\\\)/g, (_, expr) => {
      const cleaned = decodeEntitiesForRender(String(expr || ''), true)
        .replace(/\s*\r?\n\s*/g, ' ')
        .trim();
      return cleaned ? `$${cleaned}$` : '';
    })
    // Legacy Anki LaTeX delimiters
    .replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/gi, (_, expr) => {
      const cleaned = decodeEntitiesForRender(String(expr || ''), true).trim();
      return cleaned ? `\n$$${cleaned}$$\n` : '';
    })
    .replace(/\[\$\]([\s\S]*?)\[\/\$\]/gi, (_, expr) => {
      const cleaned = decodeEntitiesForRender(String(expr || ''), true)
        .replace(/\s*\r?\n\s*/g, ' ')
        .trim();
      return cleaned ? `$${cleaned}$` : '';
    });

  // Decode entities inside existing $$...$$ and $...$ math expressions cleanly for KaTeX
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => {
    const cleaned = decodeEntitiesForRender(String(expr || ''), true).trim();
    return `$$${cleaned}$$`;
  });
  text = text.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_, expr) => {
    const cleaned = decodeEntitiesForRender(String(expr || ''), true).trim();
    return `$${cleaned}$`;
  });

  // Decode remaining HTML entities in regular text
  return decodeEntitiesForRender(text, false);
}

/**
 * Interactive Play Audio button backed by an HTMLAudioElement + Blob URL from
 * `mediaStore` (IndexedDB). Stops click/pointer propagation so tapping it inside
 * a flashcard plays audio without flipping the card.
 */
const InlineCardAudioButton: React.FC<{ mediaId: string }> = ({ mediaId }) => {
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const [blobUrl, setBlobUrl] = useState<string | null>(null);
  const [isPlaying, setIsPlaying] = useState(false);
  const [unavailable, setUnavailable] = useState(false);

  useEffect(() => {
    let active = true;
    let createdUrl: string | null = null;
    setIsPlaying(false);
    setUnavailable(false);

    void (async () => {
      try {
        const rec = await getMediaBlob(mediaId);
        if (!active) return;
        if (!rec?.blob) {
          setUnavailable(true);
          setBlobUrl(null);
          return;
        }
        createdUrl = URL.createObjectURL(rec.blob);
        setBlobUrl(createdUrl);
      } catch {
        if (active) {
          setUnavailable(true);
          setBlobUrl(null);
        }
      }
    })();

    return () => {
      active = false;
      if (audioRef.current) {
        audioRef.current.pause();
        audioRef.current = null;
      }
      if (createdUrl) {
        URL.revokeObjectURL(createdUrl);
      }
    };
  }, [mediaId]);

  const handleToggle = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (!blobUrl) return;

    if (!audioRef.current) {
      const audio = new Audio(blobUrl);
      audio.onended = () => setIsPlaying(false);
      audio.onpause = () => setIsPlaying(false);
      audio.onplay = () => setIsPlaying(true);
      audioRef.current = audio;
    }

    const audio = audioRef.current;
    if (audio.paused) {
      try {
        audio.currentTime = 0;
        await audio.play();
        setIsPlaying(true);
      } catch {
        setIsPlaying(false);
      }
    } else {
      audio.pause();
      setIsPlaying(false);
    }
  };

  if (unavailable) {
    return null;
  }

  return (
    <button
      type="button"
      onClick={handleToggle}
      onPointerDown={(e) => e.stopPropagation()}
      disabled={!blobUrl}
      data-testid="flashcard_play_audio_button"
      aria-label={isPlaying ? 'Pause Audio' : 'Play Audio'}
      className={`inline-flex items-center gap-1.5 px-3 py-1.5 my-0.5 mx-1 min-h-[36px] rounded-full border text-xs font-semibold align-middle transition shadow-sm disabled:opacity-45 ${
        isPlaying
          ? 'bg-brand-500 text-white border-brand-400 shadow-brand-500/30'
          : 'bg-brand-500/15 hover:bg-brand-500/25 text-brand-200 border-brand-500/40'
      }`}
    >
      {isPlaying ? (
        <Pause className="w-3.5 h-3.5 fill-current shrink-0" />
      ) : (
        <Play className="w-3.5 h-3.5 fill-current shrink-0" />
      )}
      <Volume2 className="w-3.5 h-3.5 opacity-80 shrink-0" />
      <span>{isPlaying ? 'Pause Audio' : 'Play Audio'}</span>
    </button>
  );
};

export const MathView: React.FC<MathProps> = ({ math, block = false }) => {
  try {
    const cleanMath = decodeEntitiesForRender(math, true).trim();
    const html = katex.renderToString(cleanMath, {
      displayMode: block,
      throwOnError: false,
    });
    return (
      <span
        className={block ? 'block my-3 overflow-x-auto text-center' : 'inline-block px-0.5 align-baseline'}
        dangerouslySetInnerHTML={{ __html: html }}
      />
    );
  } catch {
    return (
      <span className="text-red-400 font-mono text-xs">
        {block ? `$$${math}$$` : `$${math}$`}
      </span>
    );
  }
};

/**
 * Parses markdown-like text containing inline ($...$) and block ($$...$$) math equations,
 * Anki MathJax (\(...\), \[...\]), cloze blank/reveal tokens, inline audio players,
 * headers, lists, dividers, code, bold (*text* / **text**), italic, and safe inline HTML.
 */
export const MarkdownWithMath: React.FC<{ content: string; className?: string }> = ({
  content,
  className = '',
}) => {
  if (!content) return null;

  const normalized = normalizeAnkiMathAndEntities(content);

  // Split by double dollar block math first: $$...$$
  const blockParts = normalized.split(/(\$\$[\s\S]*?\$\$)/g);

  return (
    <div className={`prose dark:prose-invert max-w-none text-oled-text ${className}`}>
      {blockParts.map((blockPart, bIdx) => {
        if (blockPart.startsWith('$$') && blockPart.endsWith('$$') && blockPart.length >= 4) {
          const formula = blockPart.slice(2, -2);
          return <MathView key={bIdx} math={formula} block={true} />;
        }

        // Process lines in non-block section
        const lines = blockPart.split('\n');
        return (
          <React.Fragment key={bIdx}>
            {lines.map((line, lIdx) => {
              const trimmed = line.trim();

              // Empty line
              if (!trimmed) {
                return <div key={lIdx} className="h-2.5" />;
              }

              // Headings
              if (line.startsWith('### ')) {
                return (
                  <h3 key={lIdx} className="text-lg font-bold text-brand-300 mt-4 mb-2">
                    <InlineParser text={line.slice(4)} />
                  </h3>
                );
              }
              if (line.startsWith('## ')) {
                return (
                  <h2 key={lIdx} className="text-xl font-bold text-accent-300 mt-5 mb-2 border-b border-oled-border pb-1">
                    <InlineParser text={line.slice(3)} />
                  </h2>
                );
              }
              if (line.startsWith('# ')) {
                return (
                  <h1 key={lIdx} className="text-2xl font-extrabold text-white mt-6 mb-3">
                    <InlineParser text={line.slice(2)} />
                  </h1>
                );
              }

              // Subtle divider (also separates Anki Cloze revealed text from Extra field)
              if (trimmed === '---' || trimmed === '***') {
                return <hr key={lIdx} className="my-3.5 border-t border-white/15" />;
              }

              // Blockquotes
              if (line.startsWith('> ')) {
                return (
                  <blockquote
                    key={lIdx}
                    className="border-l-4 border-brand-500 pl-3 my-2 text-oled-muted italic bg-brand-500/5 py-1 rounded-r"
                  >
                    <InlineParser text={line.slice(2)} />
                  </blockquote>
                );
              }

              // Bullet points
              if (line.startsWith('- ') || line.startsWith('* ')) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 my-1 pl-2 text-left">
                    <span className="text-brand-400 mt-1.5 h-1.5 w-1.5 rounded-full bg-brand-400 flex-shrink-0" />
                    <div>
                      <InlineParser text={line.slice(2)} />
                    </div>
                  </div>
                );
              }

              // Numbered list
              const numMatch = line.match(/^(\d+)\.\s+(.*)$/);
              if (numMatch) {
                return (
                  <div key={lIdx} className="flex items-start gap-2 my-1 pl-2 text-left">
                    <span className="text-brand-400 font-mono text-xs mt-0.5 font-bold flex-shrink-0">
                      {numMatch[1]}.
                    </span>
                    <div>
                      <InlineParser text={numMatch[2]} />
                    </div>
                  </div>
                );
              }

              // Regular paragraph
              return (
                <p key={lIdx} className="my-1.5 leading-relaxed text-sm sm:text-base text-zinc-200">
                  <InlineParser text={line} />
                </p>
              );
            })}
          </React.Fragment>
        );
      })}
    </div>
  );
};

type InlineSegment =
  | { kind: 'text'; value: string }
  | { kind: 'math'; value: string }
  | { kind: 'audio'; mediaId: string }
  | { kind: 'cloze-blank'; label: string }
  | { kind: 'cloze-reveal'; inner: string };

/**
 * Balanced tokenizer for inline StudyFey tokens:
 * - `[[audio:<mediaId>|...]]`
 * - `[[cloze-blank:<hint>]]`
 * - `[[cloze-reveal:<content>]]`
 * - `$...$` inline KaTeX math
 */
function tokenizeInlineSegments(input: string): InlineSegment[] {
  const segments: InlineSegment[] = [];
  let cursor = 0;
  let textStart = 0;

  const flushText = (end: number) => {
    if (end > textStart) {
      segments.push({ kind: 'text', value: input.slice(textStart, end) });
    }
  };

  while (cursor < input.length) {
    // 1. Check `[[...]]` tokens (audio / cloze-blank / cloze-reveal)
    if (input[cursor] === '[' && input[cursor + 1] === '[') {
      const rest = input.slice(cursor);
      const isAudio = rest.startsWith('[[audio:');
      const isBlank = rest.startsWith('[[cloze-blank:');
      const isReveal = rest.startsWith('[[cloze-reveal:');

      if (isAudio || isBlank || isReveal) {
        let depth = 0;
        let scan = cursor;
        let closeIdx = -1;
        while (scan < input.length - 1) {
          if (input[scan] === '[' && input[scan + 1] === '[') {
            depth++;
            scan += 2;
            continue;
          }
          if (input[scan] === ']' && input[scan + 1] === ']') {
            depth--;
            if (depth === 0) {
              closeIdx = scan;
              break;
            }
            scan += 2;
            continue;
          }
          scan++;
        }

        if (closeIdx !== -1) {
          flushText(cursor);
          const rawInner = input.slice(cursor + 2, closeIdx);
          if (isAudio) {
            const payload = rawInner.slice('audio:'.length);
            const mediaId = payload.split('|')[0].trim();
            if (mediaId) {
              segments.push({ kind: 'audio', mediaId });
            }
          } else if (isBlank) {
            const label = rawInner.slice('cloze-blank:'.length).trim() || '...';
            segments.push({ kind: 'cloze-blank', label });
          } else if (isReveal) {
            const inner = rawInner.slice('cloze-reveal:'.length);
            segments.push({ kind: 'cloze-reveal', inner });
          }
          cursor = closeIdx + 2;
          textStart = cursor;
          continue;
        }
      }
    }

    // 2. Check inline KaTeX `$ ... $` (ignore escaped `\$` and double `$$`)
    if (
      input[cursor] === '$' &&
      input[cursor + 1] !== '$' &&
      (cursor === 0 || input[cursor - 1] !== '\\')
    ) {
      let scan = cursor + 1;
      let foundEnd = -1;
      while (scan < input.length) {
        if (input[scan] === '\n') break;
        if (input[scan] === '$' && input[scan - 1] !== '\\') {
          foundEnd = scan;
          break;
        }
        scan++;
      }
      if (foundEnd > cursor + 1) {
        flushText(cursor);
        segments.push({ kind: 'math', value: input.slice(cursor + 1, foundEnd) });
        cursor = foundEnd + 1;
        textStart = cursor;
        continue;
      }
    }

    cursor++;
  }

  flushText(input.length);
  return segments;
}

const InlineParser: React.FC<{ text: string }> = ({ text }) => {
  const segments = tokenizeInlineSegments(text);

  return (
    <>
      {segments.map((seg, idx) => {
        if (seg.kind === 'math') {
          return <MathView key={idx} math={seg.value} block={false} />;
        }
        if (seg.kind === 'audio') {
          return <InlineCardAudioButton key={idx} mediaId={seg.mediaId} />;
        }
        if (seg.kind === 'cloze-blank') {
          return (
            <span
              key={idx}
              data-testid="cloze_blank_badge"
              className="inline-flex items-center px-2 py-0.5 mx-0.5 rounded-md bg-brand-500/20 border border-brand-400/50 text-brand-300 font-bold tracking-wide"
            >
              [{seg.label}]
            </span>
          );
        }
        if (seg.kind === 'cloze-reveal') {
          return (
            <span
              key={idx}
              data-testid="cloze_reveal_highlight"
              className="inline-block px-1.5 py-0.5 mx-0.5 rounded-md bg-brand-500/20 border-b-2 border-brand-400 text-brand-200 font-bold"
            >
              <InlineParser text={seg.inner} />
            </span>
          );
        }
        return <FormattedText key={idx} text={seg.value} />;
      })}
    </>
  );
};

const FormattedText: React.FC<{ text: string }> = ({ text }) => {
  // Parse **bold**, *bold*, _italic_, `code`, [...], and safe inline HTML tags (<b>, <strong>, <i>, <em>, <u>, <sup>, <sub>)
  const tokenRegex =
    /(\*\*[^*\n]+?\*\*|\*(?!\s)[^*\n]+?(?<!\s)\*|(?:^|(?<=\s))_(?!\s)[^_\n]+?(?<!\s)_(?=$|[\s.,;:!?)\]])|`[^`\n]+?`|\[\.\.\.\]|<(?:b|strong)>[\s\S]*?<\/(?:b|strong)>|<(?:i|em)>[\s\S]*?<\/(?:i|em)>|<u>[\s\S]*?<\/u>|<sup>[\s\S]*?<\/sup>|<sub>[\s\S]*?<\/sub>)/gi;

  const tokens = text.split(tokenRegex);

  return (
    <>
      {tokens.map((token, i) => {
        if (!token) return null;

        if (token === '[...]') {
          return (
            <span
              key={i}
              data-testid="cloze_blank_badge"
              className="inline-flex items-center px-2 py-0.5 mx-0.5 rounded-md bg-brand-500/20 border border-brand-400/50 text-brand-300 font-bold tracking-wide"
            >
              [...]
            </span>
          );
        }

        if (token.startsWith('**') && token.endsWith('**') && token.length > 4) {
          return (
            <strong key={i} className="font-bold text-white">
              {token.slice(2, -2)}
            </strong>
          );
        }

        if (token.startsWith('*') && token.endsWith('*') && token.length > 2) {
          return (
            <strong key={i} className="font-bold text-white">
              {token.slice(1, -1)}
            </strong>
          );
        }

        if (token.startsWith('_') && token.endsWith('_') && token.length > 2) {
          return (
            <em key={i} className="italic text-zinc-200">
              {token.slice(1, -1)}
            </em>
          );
        }

        if (token.startsWith('`') && token.endsWith('`') && token.length > 2) {
          return (
            <code
              key={i}
              className="px-1.5 py-0.5 rounded bg-zinc-800 text-brand-300 font-mono text-xs"
            >
              {token.slice(1, -1)}
            </code>
          );
        }

        const boldHtml = token.match(/^<(?:b|strong)>([\s\S]*?)<\/(?:b|strong)>$/i);
        if (boldHtml) {
          return (
            <strong key={i} className="font-bold text-white">
              {boldHtml[1]}
            </strong>
          );
        }

        const emHtml = token.match(/^<(?:i|em)>([\s\S]*?)<\/(?:i|em)>$/i);
        if (emHtml) {
          return (
            <em key={i} className="italic text-zinc-200">
              {emHtml[1]}
            </em>
          );
        }

        const uHtml = token.match(/^<u>([\s\S]*?)<\/u>$/i);
        if (uHtml) {
          return (
            <u key={i} className="underline decoration-brand-400/70 underline-offset-2">
              {uHtml[1]}
            </u>
          );
        }

        const supHtml = token.match(/^<sup>([\s\S]*?)<\/sup>$/i);
        if (supHtml) {
          return <sup key={i}>{supHtml[1]}</sup>;
        }

        const subHtml = token.match(/^<sub>([\s\S]*?)<\/sub>$/i);
        if (subHtml) {
          return <sub key={i}>{subHtml[1]}</sub>;
        }

        return <span key={i}>{token}</span>;
      })}
    </>
  );
};
