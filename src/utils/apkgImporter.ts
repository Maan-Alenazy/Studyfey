import JSZip from 'jszip';
import { decompress as zstdDecompress } from 'fzstd';
import initSqlJs, { type SqlJsStatic } from 'sql.js';
import sqlWasmUrl from 'sql.js/dist/sql-wasm-browser.wasm?url';
import { db } from '../db';
import type { Deck, Flashcard, FlashcardImportSummary } from '../types';
import {
  compressAndSaveFlashcardImage,
  guessImageMimeType,
} from './flashcardMedia';
import { guessMediaMimeType, saveMediaBlob } from './mediaStore';
import { createInitialFsrsState } from './fsrs';

let sqlJsPromise: Promise<SqlJsStatic> | null = null;

/**
 * Loads sql.js 100% offline using the Vite-bundled WebAssembly binary.
 * Fetching the WASM as an ArrayBuffer avoids MIME-type issues in Android WebViewAssetLoader.
 */
export async function loadSqlJsOffline(): Promise<SqlJsStatic> {
  if (sqlJsPromise) return sqlJsPromise;
  sqlJsPromise = (async () => {
    try {
      const response = await fetch(sqlWasmUrl);
      if (response.ok) {
        const wasmBinary = await response.arrayBuffer();
        return await initSqlJs({ wasmBinary });
      }
    } catch {
      // Fallback to locateFile below
    }
    return await initSqlJs({
      locateFile: () => sqlWasmUrl,
    });
  })();
  try {
    return await sqlJsPromise;
  } catch (err) {
    sqlJsPromise = null;
    throw err;
  }
}

/**
 * Detects Zstandard frame magic bytes (`0x28 0xB5 0x2F 0xFD`) used by modern
 * Anki 23.10+ `.apkg` exports (`collection.anki21b` and zstd-compressed media).
 */
function isZstdCompressed(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x28 &&
    bytes[1] === 0xb5 &&
    bytes[2] === 0x2f &&
    bytes[3] === 0xfd
  );
}

function maybeDecompressZstd(bytes: Uint8Array): Uint8Array {
  if (!isZstdCompressed(bytes)) return bytes;
  return zstdDecompress(bytes);
}

/**
 * Decodes Anki 23.10+ Protobuf `MediaEntries` (`repeated MediaEntry entries = 1;`,
 * where each `MediaEntry` has `string name = 1; uint32 size = 2; bytes sha1 = 3;`).
 * Maps each `originalName` -> its numeric zip entry key (`"0"`, `"1"`, `"2"`, ...).
 */
function parseProtobufAnkiMediaMap(bytes: Uint8Array): Map<string, string> {
  const result = new Map<string, string>();
  const decoder = new TextDecoder('utf-8', { fatal: false });

  const readVarint = (buf: Uint8Array, pos: number): { value: number; next: number } => {
    let val = 0;
    let shift = 0;
    let cursor = pos;
    while (cursor < buf.length && shift < 35) {
      const b = buf[cursor++];
      val |= (b & 0x7f) << shift;
      if ((b & 0x80) === 0) break;
      shift += 7;
    }
    return { value: val >>> 0, next: cursor };
  };

  const skipField = (buf: Uint8Array, pos: number, wireType: number): number => {
    if (wireType === 0) return readVarint(buf, pos).next;
    if (wireType === 1) return Math.min(buf.length, pos + 8);
    if (wireType === 2) {
      const len = readVarint(buf, pos);
      return Math.min(buf.length, len.next + len.value);
    }
    if (wireType === 5) return Math.min(buf.length, pos + 4);
    return buf.length;
  };

  let offset = 0;
  let entryIndex = 0;

  while (offset < bytes.length) {
    const tagInfo = readVarint(bytes, offset);
    offset = tagInfo.next;
    const fieldNumber = tagInfo.value >>> 3;
    const wireType = tagInfo.value & 0x07;

    if (fieldNumber === 1 && wireType === 2) {
      const lenInfo = readVarint(bytes, offset);
      offset = lenInfo.next;
      const entryEnd = Math.min(bytes.length, offset + lenInfo.value);

      // Parse inner MediaEntry message for field 1 (string name)
      let innerPos = offset;
      let entryName = '';
      while (innerPos < entryEnd) {
        const innerTag = readVarint(bytes, innerPos);
        innerPos = innerTag.next;
        const innerField = innerTag.value >>> 3;
        const innerWire = innerTag.value & 0x07;
        if (innerField === 1 && innerWire === 2) {
          const nameLen = readVarint(bytes, innerPos);
          innerPos = nameLen.next;
          const nameEnd = Math.min(entryEnd, innerPos + nameLen.value);
          entryName = decoder.decode(bytes.subarray(innerPos, nameEnd)).trim();
          innerPos = nameEnd;
        } else {
          innerPos = skipField(bytes, innerPos, innerWire);
        }
      }

      if (entryName) {
        const zipKey = String(entryIndex);
        result.set(entryName, zipKey);
        result.set(entryName.toLowerCase(), zipKey);
      }
      entryIndex++;
      offset = entryEnd;
    } else {
      offset = skipField(bytes, offset, wireType);
    }
  }

  return result;
}

function decodeHtmlEntities(input: string, forMath = false): string {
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

function extractImageSrcsFromHtml(html: string): string[] {
  if (!html) return [];
  const results: string[] = [];
  const imgRegex = /<img\b[^>]*\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
  let match: RegExpExecArray | null;
  while ((match = imgRegex.exec(html)) !== null) {
    const raw = (match[1] || match[2] || match[3] || '').trim();
    if (!raw || raw.startsWith('http://') || raw.startsWith('https://') || raw.startsWith('data:')) {
      continue;
    }
    try {
      results.push(decodeURIComponent(raw));
    } catch {
      results.push(raw);
    }
  }
  return results;
}

/**
 * Replaces every `[sound:filename.ext]` tag in raw Anki HTML/text (including
 * tags nested inside `{{c1::[sound:...]}}`) with a StudyFey inline audio token
 * `[[audio:<mediaId>|Play Audio]]`, or strips it cleanly if the clip is absent
 * from the `.apkg` archive so raw `[sound:...]` or `.mp3` text never renders.
 */
async function replaceAnkiSoundTagsWithTokens(
  rawText: string,
  resolveAudio: (filename: string) => Promise<string | undefined>
): Promise<string> {
  if (!rawText || !/\[sound:/i.test(rawText)) return rawText;

  const soundRegex = /\[sound:([^\]]+)\]/gi;
  let out = '';
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = soundRegex.exec(rawText)) !== null) {
    out += rawText.slice(lastIndex, match.index);
    const rawName = (match[1] || '').trim();
    let decodedName = rawName;
    try {
      decodedName = decodeURIComponent(rawName);
    } catch {
      decodedName = rawName;
    }

    const mediaId = decodedName ? await resolveAudio(decodedName) : undefined;
    if (mediaId) {
      out += ` [[audio:${mediaId}|Play Audio]] `;
    }
    lastIndex = match.index + match[0].length;
  }

  out += rawText.slice(lastIndex);
  return out;
}

function cleanMathExpression(expr: string, block: boolean): string {
  const withoutTags = expr
    .replace(/<br\s*\/?>/gi, ' ')
    .replace(/<\/?(?:span|div|p|font|b|strong|i|em|u)\b[^>]*>/gi, '');
  const decoded = decodeHtmlEntities(withoutTags, true)
    .replace(/\u00a0/g, ' ')
    .trim();
  if (!decoded) return '';
  if (block) {
    return `\n$$${decoded}$$\n`;
  }
  return `$${decoded.replace(/\s*\r?\n\s*/g, ' ')}$`;
}

/**
 * Safely converts an Anki HTML field into clean Markdown + KaTeX text.
 * - Protects MathJax/LaTeX (`\(...\)`, `\[...\]`, `[$]...`, `[latex]...`) BEFORE
 *   DOM parsing so inequalities like `<` and `>` inside formulas are never eaten.
 * - Preserves `[[audio:...]]` and safe inline tags (`<sub>`, `<sup>`, `<u>`).
 * - Converts `<b>`/`<strong>` HTML tags into `**...**` bold and `<i>`/`<em>` into `*...*` italic.
 * - Decodes HTML entities (`&times;`, `&nbsp;`, `&lt;`, `&gt;`, `&amp;`, etc.).
 */
/**
 * Strips Anki internal metadata/flag lines such as `c1=1, c2=0` or trailing `0, 1`
 * lines that sometimes appear inside multi-line Anki fields or after dividers.
 */
function stripAnkiFlagLines(text: string): string {
  if (!text) return '';
  const isFlagAssignmentLine = (line: string): boolean =>
    /^(?:c\d+\s*=\s*\d+[,\s;]*)+$/i.test(line);
  const isTrailingBinaryFlagLine = (line: string): boolean =>
    /^[01,\s;|]+$/.test(line) ||
    /^(?:true|false|yes|no)(?:[,\s;|]+(?:true|false|yes|no))*$/i.test(line);

  const lines = text.split(/\r?\n/).filter((rawLine) => {
    const t = rawLine.trim();
    if (!t) return true;
    return !isFlagAssignmentLine(t);
  });

  // Pop trailing binary/boolean flag lines only when real card content precedes them
  while (lines.length > 0) {
    const lastTrimmed = lines[lines.length - 1].trim();
    if (!lastTrimmed) {
      lines.pop();
      continue;
    }
    const precedingRealLines = lines
      .slice(0, -1)
      .filter((l) => {
        const t = l.trim();
        return t.length > 0 && t !== '---' && t !== '***';
      });
    if (precedingRealLines.length > 0 && isTrailingBinaryFlagLine(lastTrimmed)) {
      lines.pop();
      // Also pop a dangling divider left directly above the stripped trailing flag
      while (lines.length > 0 && !lines[lines.length - 1].trim()) {
        lines.pop();
      }
      if (
        lines.length > 0 &&
        (lines[lines.length - 1].trim() === '---' || lines[lines.length - 1].trim() === '***')
      ) {
        lines.pop();
      }
      continue;
    }
    break;
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

function sanitizeAnkiFieldToMarkdown(rawHtml: string): string {
  if (!rawHtml) return '';

  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.push(value) - 1;
    return `@@SFTOK_${idx}@@`;
  };

  let text = rawHtml
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/\[sound:[^\]]+\]/gi, '');

  // Protect inline audio tokens
  text = text.replace(/\[\[audio:[a-zA-Z0-9_-]+(?:\|[^\]]*)?\]\]/g, (m) => stash(m));

  // Protect & normalize Anki MathJax / LaTeX blocks BEFORE HTML tag stripping
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, expr) => stash(cleanMathExpression(expr, true)));
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_, expr) => stash(cleanMathExpression(expr, false)));
  text = text.replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/gi, (_, expr) =>
    stash(cleanMathExpression(expr, true))
  );
  text = text.replace(/\[\$\]([\s\S]*?)\[\/\$\]/gi, (_, expr) =>
    stash(cleanMathExpression(expr, false))
  );
  text = text.replace(/\[latex\]([\s\S]*?)\[\/latex\]/gi, (_, expr) =>
    stash(cleanMathExpression(expr, false))
  );
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => stash(cleanMathExpression(expr, true)));
  text = text.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_, expr) => stash(cleanMathExpression(expr, false)));

  // Strip <img> tags (handled separately via media extraction)
  text = text
    .replace(/<img\b[^>]*>/gi, ' ')
    .replace(/<hr\b[^>]*\/?>/gi, '\n---\n')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(div|p|h[1-6]|tr|blockquote)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n- ')
    .replace(/<\/li>/gi, '')
    .replace(/<(b|strong)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => {
      const cleaned = String(inner || '').trim();
      return cleaned ? `**${cleaned}**` : '';
    })
    .replace(/<(i|em)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, _tag, inner) => {
      const cleaned = String(inner || '').trim();
      return cleaned ? `*${cleaned}*` : '';
    })
    .replace(/<(sub|sup|u)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, inner) => {
      const cleaned = decodeHtmlEntities(String(inner || '').replace(/<[^>]+>/g, ''), false).trim();
      const lowerTag = String(tag).toLowerCase();
      return cleaned ? stash(`<${lowerTag}>${cleaned}</${lowerTag}>`) : '';
    })
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');

  if (typeof DOMParser !== 'undefined') {
    try {
      const doc = new DOMParser().parseFromString(text, 'text/html');
      text = doc.body?.textContent ?? text;
    } catch {
      text = decodeHtmlEntities(text.replace(/<[^>]+>/g, ''), false);
    }
  } else {
    text = decodeHtmlEntities(text.replace(/<[^>]+>/g, ''), false);
  }

  text = decodeHtmlEntities(text, false);
  text = text.replace(/@@SFTOK_(\d+)@@/g, (_, idxStr) => protectedTokens[Number(idxStr)] ?? '');

  const normalized = text
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();

  return stripAnkiFlagLines(normalized);
}

/**
 * Collects all unique Anki cloze numbers (`c1`, `c2`, `c3`, ...) across the field,
 * supporting BOTH standard `{{c1::answer::hint}}` and bracketed `[c1::answer::hint]`
 * syntax, including nested clozes.
 */
function getUniqueClozeIndices(text: string): number[] {
  if (!text || (!text.includes('{{') && !text.includes('['))) return [];
  const set = new Set<number>();
  const regex = /(?:\{\{|\[)c(\d+)::/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const n = parseInt(match[1], 10);
    if (Number.isFinite(n) && n > 0) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

interface InnermostClozeMatch {
  start: number;
  end: number;
  index: number;
  answer: string;
  hint: string;
}

/**
 * Finds the next innermost cloze block in EITHER `{{cN::answer::optional_hint}}`
 * OR `[cN::answer::optional_hint]` syntax (one that does not contain another
 * `{{cM::` or `[cM::` inside it). Respects balanced `{...}` and `[...]` pairs
 * so LaTeX expressions like `$\frac{1}{x^{2}}$` or `[H^+]` never close early.
 */
function findInnermostClozeMatches(text: string): InnermostClozeMatch[] {
  const matches: InnermostClozeMatch[] = [];
  const openRegex = /(\{\{|\[)c(\d+)::/gi;
  let openMatch: RegExpExecArray | null;

  while ((openMatch = openRegex.exec(text)) !== null) {
    const start = openMatch.index;
    const isCurly = openMatch[1] === '{{';
    const clozeNum = parseInt(openMatch[2], 10);
    if (!Number.isFinite(clozeNum) || clozeNum <= 0) continue;

    let cursor = start + openMatch[0].length;
    let braceDepth = 0;
    let bracketDepth = 0;
    let end = -1;
    let hasNestedOpen = false;

    while (cursor < text.length) {
      // Detect nested `{{c<digit>::` or `[c<digit>::` before this cloze closes
      if (
        (text[cursor] === '{' &&
          text[cursor + 1] === '{' &&
          /^\{\{c\d+::/i.test(text.slice(cursor, cursor + 14))) ||
        (text[cursor] === '[' && /^\[c\d+::/i.test(text.slice(cursor, cursor + 14)))
      ) {
        hasNestedOpen = true;
        break;
      }

      const ch = text[cursor];
      if (ch === '{') {
        braceDepth++;
        cursor++;
        continue;
      }
      if (ch === '}') {
        if (isCurly && braceDepth === 0 && text[cursor + 1] === '}') {
          end = cursor + 2;
          break;
        }
        if (braceDepth > 0) {
          braceDepth--;
        }
        cursor++;
        continue;
      }
      if (ch === '[') {
        bracketDepth++;
        cursor++;
        continue;
      }
      if (ch === ']') {
        if (!isCurly && bracketDepth === 0 && braceDepth === 0) {
          end = cursor + 1;
          break;
        }
        if (bracketDepth > 0) {
          bracketDepth--;
        }
        cursor++;
        continue;
      }
      cursor++;
    }

    if (hasNestedOpen) {
      // Skip outer cloze on this pass; inner cloze will be resolved first
      continue;
    }

    const closeLen = isCurly ? 2 : 1;

    if (end === -1) {
      // Fallback non-greedy regex match if braces/brackets inside text were unbalanced
      const slice = text.slice(start);
      const fallback = isCurly
        ? /^\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/i.exec(slice)
        : /^\[c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\]/i.exec(slice);
      if (fallback) {
        end = start + fallback[0].length;
        matches.push({
          start,
          end,
          index: clozeNum,
          answer: (fallback[2] || '').trim(),
          hint: (fallback[3] || '').trim(),
        });
        openRegex.lastIndex = end;
      }
      continue;
    }

    const inner = text.slice(start + openMatch[0].length, end - closeLen);
    // Split answer::optional_hint on the FIRST `::` at depth 0
    let splitPos = -1;
    let bDepth = 0;
    let sqDepth = 0;
    for (let i = 0; i < inner.length - 1; i++) {
      const c = inner[i];
      if (c === '{') bDepth++;
      else if (c === '}' && bDepth > 0) bDepth--;
      else if (c === '[') sqDepth++;
      else if (c === ']' && sqDepth > 0) sqDepth--;
      else if (bDepth === 0 && sqDepth === 0 && c === ':' && inner[i + 1] === ':') {
        splitPos = i;
        break;
      }
    }

    const answer = (splitPos >= 0 ? inner.slice(0, splitPos) : inner).trim();
    const hint = (splitPos >= 0 ? inner.slice(splitPos + 2) : '').trim();

    matches.push({
      start,
      end,
      index: clozeNum,
      answer,
      hint,
    });
    openRegex.lastIndex = end;
  }

  return matches;
}

/**
 * Expands Anki cloze deletions (`{{cN::answer::optional_hint}}` AND `[cN::answer::optional_hint]`)
 * in an iterative loop so nested clozes and multi-colon clozes resolve cleanly:
 * - Active cloze `N` on Front: `[hint]` if `hint.trim()` non-empty, else `[...]`.
 * - Active cloze `N` on Back: reveals `answer` bolded/highlighted (`[[cloze-reveal:...]]`).
 * - All other clozes `M !== N`: replaced with plain `answer` on BOTH Front and Back
 *   with zero brackets left behind.
 */
function renderClozeForIndex(
  text: string,
  targetIndex: number,
  mode: 'front' | 'back'
): string {
  let current = text;

  const formatMatch = (m: InnermostClozeMatch): string => {
    if (m.index !== targetIndex) {
      return m.answer;
    }
    if (mode === 'front') {
      const cleanHint = m.hint.replace(/\]\]/g, ']').trim();
      return cleanHint ? `[[cloze-blank:${cleanHint}]]` : '[[cloze-blank:...]]';
    }
    const answerTrimmed = m.answer.trim();
    if (!answerTrimmed) return '';
    const audioTokens = answerTrimmed.match(/\[\[audio:[a-zA-Z0-9_-]+(?:\|[^\]]*)?\]\]/g) || [];
    const textOnly = answerTrimmed
      .replace(/\[\[audio:[a-zA-Z0-9_-]+(?:\|[^\]]*)?\]\]/g, '')
      .trim();
    const parts: string[] = [];
    if (textOnly) {
      parts.push(`[[cloze-reveal:${textOnly}]]`);
    }
    if (audioTokens.length > 0) {
      parts.push(audioTokens.join(' '));
    }
    return parts.join(' ');
  };

  // Run iteratively (max 16 passes) to unwind arbitrarily nested clozes cleanly
  for (let pass = 0; pass < 16; pass++) {
    if (!/(?:\{\{|\[)c\d+::/i.test(current)) break;
    const matches = findInnermostClozeMatches(current);
    if (matches.length === 0) {
      // Final regex fallbacks for any remaining malformed curly or bracket cloze tags
      let next = current.replace(
        /\{\{c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi,
        (_, numStr, ans, hint) => {
          const idx = parseInt(String(numStr), 10);
          return formatMatch({
            start: 0,
            end: 0,
            index: idx,
            answer: String(ans || '').trim(),
            hint: String(hint || '').trim(),
          });
        }
      );
      next = next.replace(
        /\[c(\d+)::([\s\S]*?)(?:::([\s\S]*?))?\]/gi,
        (_, numStr, ans, hint) => {
          const idx = parseInt(String(numStr), 10);
          return formatMatch({
            start: 0,
            end: 0,
            index: idx,
            answer: String(ans || '').trim(),
            hint: String(hint || '').trim(),
          });
        }
      );
      if (next === current) break;
      current = next;
      continue;
    }

    let rebuilt = '';
    let lastPos = 0;
    for (const m of matches) {
      rebuilt += current.slice(lastPos, m.start);
      rebuilt += formatMatch(m);
      lastPos = m.end;
    }
    rebuilt += current.slice(lastPos);
    if (rebuilt === current) break;
    current = rebuilt;
  }

  // Strip redundant bold wrappers directly enclosing a cloze token (e.g. **[[cloze-blank:...]]**)
  return current
    .replace(/\*\*(\[\[(?:cloze-blank|cloze-reveal):[\s\S]*?\]\])\*\*/g, '$1')
    .replace(/(?<!\*)\*(\[\[(?:cloze-blank|cloze-reveal):[\s\S]*?\]\])\*(?!\*)/g, '$1');
}

interface ParsedAnkiDecksMap {
  [deckId: string]: string;
}

interface ParsedAnkiModelMeta {
  id: string;
  name: string;
  isCloze: boolean;
  fieldNames: string[];
}

function extractDeckNameMap(sqlDb: {
  exec: (sql: string) => Array<{ columns: string[]; values: unknown[][] }>;
}): ParsedAnkiDecksMap {
  const map: ParsedAnkiDecksMap = {};

  // Strategy 1: Classic & Anki 2.1 `col.decks` JSON column
  try {
    const colRes = sqlDb.exec('SELECT decks FROM col LIMIT 1');
    const rawDecks = colRes?.[0]?.values?.[0]?.[0];
    if (typeof rawDecks === 'string' && rawDecks.trim().startsWith('{')) {
      const parsed = JSON.parse(rawDecks) as Record<string, { name?: string }>;
      for (const [did, meta] of Object.entries(parsed)) {
        if (meta && typeof meta.name === 'string' && meta.name.trim()) {
          map[String(did)] = meta.name.trim();
        }
      }
    }
  } catch {
    // Fallback to normalized decks table below
  }

  // Strategy 2: Anki 2.1.28+ / `.anki21b` normalized `decks` table
  if (Object.keys(map).length === 0) {
    try {
      const decksRes = sqlDb.exec('SELECT id, name FROM decks');
      const rows = decksRes?.[0]?.values || [];
      for (const row of rows) {
        const id = row[0] != null ? String(row[0]) : '';
        const name = typeof row[1] === 'string' ? row[1].replace(/\u001f/g, '::').trim() : '';
        if (id && name) {
          map[id] = name;
        }
      }
    } catch {
      // ignore if table absent
    }
  }

  return map;
}

function extractModelMetaMap(sqlDb: {
  exec: (sql: string) => Array<{ columns: string[]; values: unknown[][] }>;
}): Map<string, ParsedAnkiModelMeta> {
  const map = new Map<string, ParsedAnkiModelMeta>();

  // Strategy 1: Classic & Anki 2.1 `col.models` JSON column
  try {
    const colRes = sqlDb.exec('SELECT models FROM col LIMIT 1');
    const rawModels = colRes?.[0]?.values?.[0]?.[0];
    if (typeof rawModels === 'string' && rawModels.trim().startsWith('{')) {
      const parsed = JSON.parse(rawModels) as Record<
        string,
        {
          id?: string | number;
          name?: string;
          type?: number;
          flds?: Array<{ name?: string; ord?: number }>;
        }
      >;
      for (const [midKey, model] of Object.entries(parsed)) {
        if (!model || typeof model !== 'object') continue;
        const sortedFlds = Array.isArray(model.flds)
          ? [...model.flds]
              .sort((a, b) => (Number(a?.ord) || 0) - (Number(b?.ord) || 0))
              .map((f) => String(f?.name || '').trim())
          : [];
        const modelName = String(model.name || '').trim();
        map.set(String(model.id ?? midKey), {
          id: String(model.id ?? midKey),
          name: modelName,
          isCloze: model.type === 1 || /cloze/i.test(modelName),
          fieldNames: sortedFlds,
        });
      }
    }
  } catch {
    // Fallback to normalized tables below
  }

  // Strategy 2: Anki 2.1.28+ / `.anki21b` normalized `fields` & `notetypes` tables
  if (map.size === 0) {
    try {
      const namesByNtid = new Map<string, string>();
      try {
        const ntRes = sqlDb.exec('SELECT id, name FROM notetypes');
        for (const row of ntRes?.[0]?.values || []) {
          const id = row[0] != null ? String(row[0]) : '';
          const name = typeof row[1] === 'string' ? row[1].trim() : '';
          if (id) namesByNtid.set(id, name);
        }
      } catch {
        // ignore
      }

      const fldsRes = sqlDb.exec('SELECT ntid, ord, name FROM fields ORDER BY ntid, ord');
      const grouped = new Map<string, string[]>();
      for (const row of fldsRes?.[0]?.values || []) {
        const ntid = row[0] != null ? String(row[0]) : '';
        const name = typeof row[2] === 'string' ? row[2].trim() : '';
        if (!ntid) continue;
        const list = grouped.get(ntid) || [];
        list.push(name);
        grouped.set(ntid, list);
      }

      for (const [ntid, fieldNames] of grouped.entries()) {
        const modelName = namesByNtid.get(ntid) || '';
        map.set(ntid, {
          id: ntid,
          name: modelName,
          isCloze: /cloze/i.test(modelName),
          fieldNames,
        });
      }
    } catch {
      // ignore if tables absent
    }
  }

  return map;
}

const INTERNAL_FLAG_FIELD_EXACT_NAMES = new Set([
  'add reverse',
  'addreverse',
  'reverse',
  'make reverse',
  'reverse card',
  'add reversed',
  'add_reverse',
  'one by one',
  '1by1',
  'one_by_one',
  'cloze',
  'clozes',
  'flag',
  'flags',
  'status',
  'suspended',
  'buried',
  'leech',
  'id',
  'nid',
  'cid',
  'guid',
  'note id',
  'card id',
  'sort',
  'sort field',
  'order',
  'tags',
  'deck',
  'subdeck',
  'auto reveal',
  'reveal',
  'type answer',
  'type in',
  'hint toggle',
  'masks',
  'original mask',
  'header mask',
  'image occlusion',
]);

function isInternalAnkiFlagFieldName(fieldName: string): boolean {
  const clean = (fieldName || '').trim().toLowerCase();
  if (!clean) return false;
  if (INTERNAL_FLAG_FIELD_EXACT_NAMES.has(clean)) return true;
  if (/^\d+$/.test(clean)) return true;
  if (/^c\d+$/i.test(clean) || /^cloze[\s_-]*\d+$/i.test(clean)) return true;
  if (
    /^(?:add[\s_-]*reverse|one[\s_-]*by[\s_-]*one|1by1|is[\s_-]+|has[\s_-]+|enable[\s_-]+|show[\s_-]+|hide[\s_-]+|toggle[\s_-]+|flag[\s_-]*\d*|internal[\s_-]+|anki[\s_-]+)/i.test(
      clean
    )
  ) {
    return true;
  }
  return false;
}

function isInternalAnkiFlagValue(
  sanitizedValue: string,
  options: { isPrimaryAnswerField: boolean }
): boolean {
  const val = (sanitizedValue || '').trim();
  if (!val) return true;
  if (val.includes('[[audio:') || val.includes('studyfey-media://')) return false;

  if (/^(?:[01]\s*[,;|/]\s*)+[01]$/.test(val) || /^(?:[01]\s+){2,}[01]$/.test(val)) {
    return true;
  }

  if (
    /^(?:(?:c\d+|[a-z][a-z0-9_-]*)\s*=\s*(?:0|1|true|false|yes|no)\s*(?:[,;|/\s]+|$))+$/i.test(
      val
    ) &&
    val.includes('=')
  ) {
    return true;
  }

  if (!options.isPrimaryAnswerField) {
    if (/^(?:0|1|true|false|yes|no|y|n|on|off|null|none|x)$/i.test(val)) {
      return true;
    }
  }

  return false;
}

/**
 * Unpacks an offline Anki `.apkg` or `.colpkg` archive (both classic SQLite and modern
 * Zstandard-compressed `.anki21b` + zstd media) completely client-side using `jszip`,
 * `fzstd`, and `sql.js`, stores referenced images & audio in IndexedDB, expands nested
 * Cloze deletions (`c1`, `c2`, ... -> separate FSRS cards), normalizes MathJax to KaTeX,
 * filters internal Anki flag fields, and saves decks + flashcards into StudyFeyDB.
 */
export async function importAnkiApkgFile(file: File): Promise<FlashcardImportSummary> {
  const fallbackDeckTitle =
    file.name.replace(/\.(apkg|colpkg)$/i, '').trim() || 'Imported Deck';

  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);

  // Locate SQLite collection inside the archive:
  // Prefer modern `collection.anki21b` (zstd-compressed) first, then `collection.anki21`, then `collection.anki2`
  const dbEntry =
    zip.file('collection.anki21b') ||
    Object.values(zip.files).find((f) => !f.dir && /(?:^|\/)collection\.anki21b$/i.test(f.name)) ||
    zip.file('collection.anki21') ||
    zip.file('collection.anki2') ||
    Object.values(zip.files).find((f) => !f.dir && /(?:^|\/)collection\.anki21?$/i.test(f.name));

  if (!dbEntry) {
    throw new Error(
      'Invalid deck package: no readable deck database was found inside this .apkg archive.'
    );
  }

  // Parse Anki `media` lookup table (supports classic JSON AND modern zstd + Protobuf MediaEntries)
  const mediaNameToZipKey = new Map<string, string>();
  const zipEntryByLowerName = new Map<string, JSZip.JSZipObject>();
  for (const [entryName, entryObj] of Object.entries(zip.files)) {
    if (!entryObj.dir) {
      zipEntryByLowerName.set(entryName.toLowerCase(), entryObj);
    }
  }

  const mediaEntry = zip.file('media') || zipEntryByLowerName.get('media') || null;
  if (mediaEntry) {
    try {
      const rawMediaBytes = await mediaEntry.async('uint8array');
      const mediaBytes = maybeDecompressZstd(rawMediaBytes);
      const textPreview = new TextDecoder('utf-8', { fatal: false })
        .decode(mediaBytes.subarray(0, Math.min(mediaBytes.length, 64)))
        .trim();

      if (textPreview.startsWith('{')) {
        const rawMediaText = new TextDecoder('utf-8', { fatal: false }).decode(mediaBytes);
        const parsedMedia = JSON.parse(rawMediaText) as Record<string, string>;
        for (const [zipKey, originalName] of Object.entries(parsedMedia)) {
          if (typeof originalName === 'string' && originalName.trim()) {
            const trimmed = originalName.trim();
            mediaNameToZipKey.set(trimmed, zipKey);
            mediaNameToZipKey.set(trimmed.toLowerCase(), zipKey);
          }
        }
      } else if (mediaBytes.length > 0) {
        const protoMap = parseProtobufAnkiMediaMap(mediaBytes);
        for (const [k, v] of protoMap.entries()) {
          mediaNameToZipKey.set(k, v);
        }
      }
    } catch {
      // Fallback direct filename lookup in zip still works below
    }
  }

  const findZipMediaEntry = (cleanName: string): JSZip.JSZipObject | null => {
    const cacheKey = cleanName.toLowerCase();
    const zipKey =
      mediaNameToZipKey.get(cleanName) ||
      mediaNameToZipKey.get(cacheKey) ||
      cleanName;

    return (
      zip.file(zipKey) ||
      zip.file(cleanName) ||
      zipEntryByLowerName.get(zipKey.toLowerCase()) ||
      zipEntryByLowerName.get(cacheKey) ||
      null
    );
  };

  // Decompress zstd-compressed `collection.anki21b` if needed before opening with sql.js
  const rawSqliteBytes = await dbEntry.async('uint8array');
  const sqliteBytes = maybeDecompressZstd(rawSqliteBytes);
  const SQL = await loadSqlJsOffline();
  const sqlDb = new SQL.Database(sqliteBytes);

  try {
    const deckNameByDid = extractDeckNameMap(sqlDb);
    const modelMetaByMid = extractModelMetaMap(sqlDb);

    // Map note ID -> deck ID via `cards` table
    const noteToDid = new Map<string, string>();
    try {
      const cardsRes = sqlDb.exec('SELECT DISTINCT nid, did FROM cards');
      const cardRows = cardsRes?.[0]?.values || [];
      for (const row of cardRows) {
        const nid = row[0] != null ? String(row[0]) : '';
        const did = row[1] != null ? String(row[1]) : '';
        if (nid && did && !noteToDid.has(nid)) {
          noteToDid.set(nid, did);
        }
      }
    } catch {
      // Fallback: assign all notes to fallbackDeckTitle
    }

    let noteRows: unknown[][] = [];
    let hasMidColumn = true;
    try {
      const notesRes = sqlDb.exec('SELECT id, mid, flds FROM notes');
      noteRows = notesRes?.[0]?.values || [];
    } catch {
      hasMidColumn = false;
      const notesRes = sqlDb.exec('SELECT id, flds FROM notes');
      noteRows = notesRes?.[0]?.values || [];
    }

    if (noteRows.length === 0) {
      throw new Error('This deck package contains no flashcards.');
    }

    const savedMediaIdByFilename = new Map<string, string>();
    const savedAudioIdByFilename = new Map<string, string>();
    let extractedMediaCount = 0;

    const resolveAndStoreAnkiImage = async (rawFileName: string): Promise<string | undefined> => {
      const cleanName = rawFileName.trim();
      if (!cleanName) return undefined;
      const cacheKey = cleanName.toLowerCase();
      const cached = savedMediaIdByFilename.get(cacheKey);
      if (cached) return cached;

      const zipFile = findZipMediaEntry(cleanName);
      if (!zipFile) return undefined;

      try {
        const rawBytes = await zipFile.async('uint8array');
        const bytes = maybeDecompressZstd(rawBytes);
        if (!bytes || bytes.length === 0) return undefined;
        const mime = guessImageMimeType(cleanName, 'image/png');
        const rawBlob = new Blob([bytes as BlobPart], { type: mime });
        const saved = await compressAndSaveFlashcardImage(rawBlob, cleanName);
        try {
          await saveMediaBlob(saved.blob, {
            id: saved.id,
            kind: 'image',
            name: cleanName,
            mimeType: saved.mimeType,
          });
        } catch {
          // Non-fatal: flashcardMediaDb still holds the image blob
        }
        savedMediaIdByFilename.set(cacheKey, saved.id);
        extractedMediaCount++;
        return saved.id;
      } catch (err) {
        console.warn(`Skipped unreadable deck media "${cleanName}":`, err);
        return undefined;
      }
    };

    const resolveAndStoreAnkiAudio = async (rawFileName: string): Promise<string | undefined> => {
      const cleanName = rawFileName.trim();
      if (!cleanName) return undefined;
      const cacheKey = cleanName.toLowerCase();
      const cached = savedAudioIdByFilename.get(cacheKey);
      if (cached) return cached;

      const zipFile = findZipMediaEntry(cleanName);
      if (!zipFile) return undefined;

      try {
        const rawBytes = await zipFile.async('uint8array');
        const bytes = maybeDecompressZstd(rawBytes);
        if (!bytes || bytes.length === 0) return undefined;
        const mime = guessMediaMimeType(cleanName, 'audio');
        const rawBlob = new Blob([bytes as BlobPart], { type: mime });
        const saved = await saveMediaBlob(rawBlob, {
          kind: 'audio',
          name: cleanName,
          mimeType: mime,
        });
        savedAudioIdByFilename.set(cacheKey, saved.id);
        extractedMediaCount++;
        return saved.id;
      } catch (err) {
        console.warn(`Skipped unreadable deck audio "${cleanName}":`, err);
        return undefined;
      }
    };

    const now = Date.now();
    const decksByName = new Map<string, Deck>();
    const createdCards: Flashcard[] = [];

    const getOrCreateDeck = (rawDeckName: string): Deck => {
      const normalized =
        !rawDeckName || rawDeckName === 'Default' ? fallbackDeckTitle : rawDeckName;
      const existing = decksByName.get(normalized);
      if (existing) return existing;
      const deck: Deck = {
        id: `deck-apkg-${now}-${decksByName.size}-${Math.random().toString(36).slice(2, 6)}`,
        title: normalized,
        description: `Imported offline from ${file.name} (FSRS enabled)`,
        createdAt: now + decksByName.size,
      };
      decksByName.set(normalized, deck);
      return deck;
    };

    for (let idx = 0; idx < noteRows.length; idx++) {
      const row = noteRows[idx];
      const nid = row[0] != null ? String(row[0]) : String(idx);
      const mid = hasMidColumn && row[1] != null ? String(row[1]) : '';
      const rawFlds = hasMidColumn
        ? typeof row[2] === 'string'
          ? row[2]
          : ''
        : typeof row[1] === 'string'
          ? row[1]
          : '';
      if (!rawFlds) continue;

      const modelMeta = mid ? modelMetaByMid.get(mid) : undefined;
      const fieldNames = modelMeta?.fieldNames || [];
      const rawFields = rawFlds.split('\u001f');

      interface ProcessedField {
        originalIndex: number;
        name: string;
        rawHtml: string;
        imgRefs: string[];
        markdown: string;
      }

      const candidateFields: ProcessedField[] = [];
      for (let fIdx = 0; fIdx < rawFields.length; fIdx++) {
        const rawFieldHtml = rawFields[fIdx] || '';
        const fieldName = fieldNames[fIdx] || '';

        if (fieldName && isInternalAnkiFlagFieldName(fieldName)) {
          continue;
        }
        if (!rawFieldHtml.trim()) continue;

        const imgRefs = extractImageSrcsFromHtml(rawFieldHtml);
        const withAudioTokens = await replaceAnkiSoundTagsWithTokens(
          rawFieldHtml,
          resolveAndStoreAnkiAudio
        );
        const markdown = sanitizeAnkiFieldToMarkdown(withAudioTokens);

        if (!markdown && imgRefs.length === 0) continue;

        candidateFields.push({
          originalIndex: fIdx,
          name: fieldName,
          rawHtml: rawFieldHtml,
          imgRefs,
          markdown,
        });
      }

      if (candidateFields.length === 0) continue;

      const did = noteToDid.get(nid);
      const ankiDeckName = did ? deckNameByDid[did] || '' : '';
      const targetDeck = getOrCreateDeck(ankiDeckName);

      // Check if any field contains Anki Cloze deletions (`{{cN::...}}` or `[cN::...]`)
      const clozeFieldIdx = candidateFields.findIndex(
        (f) => getUniqueClozeIndices(f.markdown).length > 0
      );

      const resolveAdditionalInlineImages = async (refs: string[]): Promise<string> => {
        if (refs.length <= 1) return '';
        const mdLines: string[] = [];
        for (const extraRef of refs.slice(1)) {
          const extraId = await resolveAndStoreAnkiImage(extraRef);
          if (extraId) {
            mdLines.push(`![image](media://${extraId})`);
          }
        }
        return mdLines.join('\n');
      };

      if (clozeFieldIdx >= 0) {
        const mainField = candidateFields[clozeFieldIdx];
        const clozeNumbers = getUniqueClozeIndices(mainField.markdown);

        const extraFields = candidateFields.filter((f, pos) => {
          if (pos === clozeFieldIdx) return false;
          if (f.imgRefs.length > 0) return true;
          return !isInternalAnkiFlagValue(f.markdown, { isPrimaryAnswerField: false });
        });

        const frontImgRefs = mainField.imgRefs;
        const extraImgRefs = extraFields.flatMap((f) => f.imgRefs);
        const frontImageId = frontImgRefs[0]
          ? await resolveAndStoreAnkiImage(frontImgRefs[0])
          : undefined;
        const backImageId = extraImgRefs[0]
          ? await resolveAndStoreAnkiImage(extraImgRefs[0])
          : undefined;
        const extraFrontImagesMd = await resolveAdditionalInlineImages(frontImgRefs);
        const extraBackImagesMd = await resolveAdditionalInlineImages(extraImgRefs);

        const rawExtraMarkdown = extraFields
          .map((f) => f.markdown)
          .filter((t) => t.length > 0)
          .join('\n\n')
          .trim();
        const extraMarkdown = stripAnkiFlagLines(
          [
            rawExtraMarkdown ? renderClozeForIndex(rawExtraMarkdown, -1, 'back') : '',
            extraBackImagesMd,
          ]
            .filter(Boolean)
            .join('\n\n')
        );

        for (const clozeNum of clozeNumbers) {
          const frontBase = stripAnkiFlagLines(
            renderClozeForIndex(mainField.markdown, clozeNum, 'front').trim()
          );
          const frontText = [frontBase, extraFrontImagesMd].filter(Boolean).join('\n\n').trim();
          const revealedText = stripAnkiFlagLines(
            renderClozeForIndex(mainField.markdown, clozeNum, 'back').trim()
          );
          const backText = stripAnkiFlagLines(
            extraMarkdown ? `${revealedText}\n\n---\n${extraMarkdown}` : revealedText
          );

          if (!frontText && !frontImageId && !backText && !backImageId) {
            continue;
          }

          createdCards.push({
            id: `card-apkg-${now}-${idx}-c${clozeNum}-${Math.random().toString(36).slice(2, 6)}`,
            deckId: targetDeck.id,
            front: frontText || (frontImageId ? 'Identify this diagram / image:' : '(Front)'),
            back: backText || (backImageId ? 'See attached answer diagram.' : '(No answer)'),
            ...(frontImageId ? { frontImageId } : {}),
            ...(backImageId ? { backImageId } : {}),
            fsrs: createInitialFsrsState(now),
            interval: 0,
            repetition: 0,
            efactor: 2.5,
            dueDate: now,
          });
        }
        continue;
      }

      // Standard (non-Cloze) multi-field Anki note
      const frontField = candidateFields[0];
      const backFields = candidateFields.slice(1).filter((f, pos) => {
        if (f.imgRefs.length > 0) return true;
        return !isInternalAnkiFlagValue(f.markdown, {
          isPrimaryAnswerField: pos === 0,
        });
      });

      const frontImageId = frontField.imgRefs[0]
        ? await resolveAndStoreAnkiImage(frontField.imgRefs[0])
        : undefined;
      const backImgRefs = backFields.flatMap((f) => f.imgRefs);
      const backImageId = backImgRefs[0]
        ? await resolveAndStoreAnkiImage(backImgRefs[0])
        : undefined;
      const extraFrontImagesMd = await resolveAdditionalInlineImages(frontField.imgRefs);
      const extraBackImagesMd = await resolveAdditionalInlineImages(backImgRefs);

      const frontText = stripAnkiFlagLines(
        [frontField.markdown, extraFrontImagesMd].filter(Boolean).join('\n\n')
      );
      const backText = stripAnkiFlagLines(
        [
          backFields
            .map((f) => f.markdown)
            .filter((t) => t.length > 0)
            .join('\n\n')
            .trim(),
          extraBackImagesMd,
        ]
          .filter(Boolean)
          .join('\n\n')
      );

      if (!frontText && !frontImageId && !backText && !backImageId) {
        continue;
      }

      createdCards.push({
        id: `card-apkg-${now}-${idx}-${Math.random().toString(36).slice(2, 6)}`,
        deckId: targetDeck.id,
        front: frontText || (frontImageId ? 'Identify this diagram / image:' : '(Front)'),
        back: backText || (backImageId ? 'See attached answer diagram.' : '(No answer)'),
        ...(frontImageId ? { frontImageId } : {}),
        ...(backImageId ? { backImageId } : {}),
        fsrs: createInitialFsrsState(now),
        interval: 0,
        repetition: 0,
        efactor: 2.5,
        dueDate: now,
      });
    }

    if (createdCards.length === 0) {
      throw new Error('No importable cards were found inside this deck package.');
    }

    const decks = Array.from(decksByName.values());
    await db.transaction('rw', [db.decks, db.cards], async () => {
      await db.decks.bulkAdd(decks);
      await db.cards.bulkAdd(createdCards);
    });

    const countByDeck = new Map<string, number>();
    for (const c of createdCards) {
      countByDeck.set(c.deckId, (countByDeck.get(c.deckId) || 0) + 1);
    }
    const primaryDeck =
      [...decks].sort(
        (a, b) => (countByDeck.get(b.id) || 0) - (countByDeck.get(a.id) || 0)
      )[0] || decks[0];

    return {
      deckId: primaryDeck.id,
      deckTitle: primaryDeck.title,
      deckCount: decks.length,
      cardCount: createdCards.length,
      mediaCount: extractedMediaCount,
      sourceFileName: file.name,
    };
  } finally {
    try {
      sqlDb.close();
    } catch {
      // ignore
    }
  }
}
