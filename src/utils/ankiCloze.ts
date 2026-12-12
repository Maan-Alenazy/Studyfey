/**
 * Shared offline Anki Cloze, MathJax delimiter normalization, Image Occlusion hash
 * filtering, and flag-line cleanup utilities used by `apkgImporter.ts` and `RichCardContent.tsx`.
 *
 * Supports:
 * - Double-curly `{{cN::answer::hint}}`, double-bracket `[[cN::answer::hint]]`,
 *   single-bracket `[cN::answer::hint]`, and single-curly `{cN::answer::hint}` clozes
 * - Escaped/bold-wrapped cloze tags (`\[cN::...\]`, `[**cN::**...]`)
 * - Balanced nested `{...}` and `[...]` inside answers (e.g. `k[A]^m[B]^n`, `\frac{1}{x^2}`)
 * - Clozes inside or outside MathJax `\(...\)`, `\[...\]`, `$...$`, `$$...$$`
 * - Stripping trailing Anki internal flag lines (`c1=1, c2=0`, `0, 1`)
 * - Detecting / stripping Anki Image Occlusion MD5 hash cards (`/^[a-f0-9]{32}\s+c\d+/i`)
 */

export interface InnermostClozeMatch {
  start: number;
  end: number;
  index: number;
  answer: string;
  hint: string;
}

export function decodeAnkiHtmlEntities(input: string, forMath = false): string {
  if (!input) return '';
  let out = input
    .replace(/&nbsp;|&#160;|&#x0*a0;/gi, ' ')
    .replace(/&lbrack;|&lsqb;|&#91;|&#x0*5b;/gi, '[')
    .replace(/&rbrack;|&rsqb;|&#93;|&#x0*5d;/gi, ']')
    .replace(/&lbrace;|&lcub;|&#123;|&#x0*7b;/gi, '{')
    .replace(/&rbrace;|&rcub;|&#125;|&#x0*7d;/gi, '}')
    .replace(/&colon;|&#58;|&#x0*3a;/gi, ':')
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
    .replace(/&quot;|&#34;|&#x0*22;/gi, '"')
    .replace(/&apos;|&#39;|&#x0*27;/gi, "'");

  if (forMath) {
    out = out
      .replace(/&lt;|&#60;|&#x0*3c;/gi, '<')
      .replace(/&gt;|&#62;|&#x0*3e;/gi, '>')
      .replace(/&amp;|&#38;|&#x0*26;/gi, '&');
  }

  out = out
    .replace(/&#(\d+);/g, (m, dec) => {
      const code = Number(dec);
      if (!forMath && (code === 60 || code === 62 || code === 38)) return m;
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : m;
    })
    .replace(/&#x([0-9a-f]+);/gi, (m, hex) => {
      const code = parseInt(hex, 16);
      if (!forMath && (code === 60 || code === 62 || code === 38)) return m;
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : m;
    });

  return out;
}

/**
 * Normalizes escaped or Markdown-bold-corrupted Anki cloze prefixes before parsing:
 * - `\[c1::answer\]` -> `[c1::answer]` (prevents MathJax `\[...\]` from swallowing clozes)
 * - `[**c1::**answer]` or `**[c1::**answer]` -> `[c1::answer]`
 */
export function normalizeMalformedClozeSyntax(input: string): string {
  if (!input) return '';
  let out = input;

  // Unescape Markdown-escaped single-bracket clozes `\[c1::...\]`
  out = out.replace(/\\\[(\s*c\d+\s*::[\s\S]*?)\\\]/gi, '[$1]');
  out = out.replace(/\\\[(\s*c\d+\s*::)/gi, '[$1');

  // Unwrap accidental Markdown bold/italic markers wrapped around the `cN::` prefix itself
  out = out.replace(
    /(\{\{|\[\[|\[|\{)\s*\*{1,2}\s*(c\d+\s*::)\s*\*{1,2}/gi,
    '$1$2'
  );
  out = out.replace(
    /\*{1,2}(\{\{|\[\[|\[|\{)\s*(c\d+\s*::)\s*\*{1,2}/gi,
    '$1$2'
  );

  return out;
}

/**
 * Normalizes Anki MathJax / LaTeX delimiters into KaTeX `$ ... $` and `$$ ... $$`:
 * - `\[ ... \]` and double-escaped `\\[ ... \\]` -> `$$ ... $$` (never swallows `\[cN::...\]`)
 * - `\( ... \)` and double-escaped `\\( ... \\)` -> `$ ... $`
 * - `[$$]...[/$$]`, `[$]...[/$]`, `[latex]...[/latex]` -> `$$...$$` / `$...$`
 */
export function normalizeMathJaxDelimiters(input: string): string {
  if (!input) return '';

  const formatBlock = (rawExpr: string): string => {
    const cleaned = decodeAnkiHtmlEntities(
      String(rawExpr || '')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/?(?:span|div|p|font|b|strong|i|em|u)\b[^>]*>/gi, ''),
      true
    )
      .replace(/\u00a0/g, ' ')
      .trim();
    return cleaned ? `\n$$${cleaned}$$\n` : '';
  };

  const formatInline = (rawExpr: string): string => {
    const cleaned = decodeAnkiHtmlEntities(
      String(rawExpr || '')
        .replace(/<br\s*\/?>/gi, ' ')
        .replace(/<\/?(?:span|div|p|font|b|strong|i|em|u)\b[^>]*>/gi, ''),
      true
    )
      .replace(/\u00a0/g, ' ')
      .replace(/\s*\r?\n\s*/g, ' ')
      .trim();
    return cleaned ? `$${cleaned}$` : '';
  };

  return input
    .replace(/(?:\\\\|\\)\[(?!\s*c\d+\s*::)([\s\S]*?)(?:\\\\|\\)\]/gi, (_, expr) =>
      formatBlock(expr)
    )
    .replace(/(?:\\\\|\\)\(([\s\S]*?)(?:\\\\|\\)\)/g, (_, expr) => formatInline(expr))
    .replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/gi, (_, expr) => formatBlock(expr))
    .replace(/\[\$\]([\s\S]*?)\[\/\$\]/gi, (_, expr) => formatInline(expr))
    .replace(/\[latex\]([\s\S]*?)\[\/latex\]/gi, (_, expr) => formatInline(expr));
}

/**
 * Returns true if the text is an Anki Image Occlusion hash-only or occlusion-mask
 * coordinate string that carries no human-readable study text:
 * - `/^[a-f0-9]{32}\s+c\d+/i` (e.g. `a1b2c3d4e5f60718293a4b5c6d7e8f90 c1`)
 * - `/^[a-f0-9]{32}(?:[-_](?:ao|io|q|a|mask)[-_]?\d*)?$/i` (IO Enhanced unique ID)
 * - `image-occlusion:rect:...` / `{{c1::image-occlusion:...}}` (Anki 23.10+ native IO)
 */
export function isAnkiImageOcclusionHashText(text: string): boolean {
  const trimmed = (text || '').trim();
  if (!trimmed) return false;

  const lines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (lines.length === 0) return false;

  return lines.every((line) => isAnkiImageOcclusionNoiseLine(line));
}

export function isAnkiImageOcclusionNoiseLine(line: string): boolean {
  const t = (line || '').trim();
  if (!t) return false;
  // Classic & IO Enhanced MD5 hash lines: `a1b2...8f90 c1`, `a1b2...8f90-ao-1`, `a1b2...8f90`
  if (
    /^[a-f0-9]{32}(?:\s+c\d+|[\s_-]+(?:ao|io|mask|q|a)[\s_-]*\d*)*(?:\s*[,;|]\s*c\d+)*$/i.test(t)
  ) {
    return true;
  }
  // Anki 23.10+ built-in Image Occlusion coordinate clozes
  if (
    /^(?:(?:\{\{|\[\[|\[|\{)\s*c\d+\s*::\s*)?image-occlusion:(?:rect|ellipse|poly):[^\n]+$/i.test(
      t
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Strips raw Anki Image Occlusion MD5 hash lines and coordinate metadata lines
 * from card text while keeping any real header/explanation text intact.
 */
export function stripImageOcclusionNoiseLines(text: string): string {
  if (!text) return '';
  return text
    .split(/\r?\n/)
    .filter((rawLine) => {
      const t = rawLine.trim();
      if (!t) return true;
      return !isAnkiImageOcclusionNoiseLine(t);
    })
    .join('\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

/**
 * Strips Anki internal flag/metadata lines matching:
 * - `/^(c\d+\s*[:=]\s*(?:\d+|true|false|yes|no)[,\s;.|]*)+$/i` (e.g. `c1=1, c2=1...`)
 * - Inline trailing flag lists (e.g. `Answer text  c1=1, c2=1`)
 * - `/^[01,\s;|]+$/` trailing lines (e.g. `0, 1` or `1 0 1`) or multi-flag binary lines
 */
export function stripAnkiFlagLines(text: string): string {
  if (!text) return '';
  const isFlagAssignmentLine = (line: string): boolean =>
    /^(?:c\d+\s*[:=]\s*(?:\d+|true|false|yes|no)\s*(?:[,;|.\s]+|$))+$/i.test(line);
  const isMultiBinaryFlagLine = (line: string): boolean =>
    /^[01](?:[,\s;|]+[01])+[,\s;|]*$/.test(line);
  const isTrailingBinaryFlagLine = (line: string): boolean =>
    /^[01,\s;|]+$/.test(line) ||
    /^(?:true|false|yes|no)(?:[,\s;|]+(?:true|false|yes|no))*$/i.test(line);

  const rawLines = text.split(/\r?\n/);
  const lines: string[] = [];

  for (const rawLine of rawLines) {
    const t = rawLine.trim();
    if (!t) {
      lines.push(rawLine);
      continue;
    }
    if (isFlagAssignmentLine(t) || isMultiBinaryFlagLine(t)) {
      continue;
    }
    // Strip inline trailing `c1=1, c2=1...` flag metadata appended to the end of a content line
    const cleanedLine = rawLine
      .replace(
        /(?:\s+|(?:\s*[,;|]\s*))(?:c\d+\s*=\s*(?:\d+|true|false)\s*(?:[,;|.\s]+|$)){2,}$/i,
        ''
      )
      .trimEnd();
    if (cleanedLine.trim()) {
      lines.push(cleanedLine);
    }
  }

  // Pop trailing binary/boolean flag lines and any dangling `---` dividers left behind
  while (lines.length > 0) {
    const lastTrimmed = lines[lines.length - 1].trim();
    if (!lastTrimmed) {
      lines.pop();
      continue;
    }
    if (lastTrimmed === '---' || lastTrimmed === '***') {
      lines.pop();
      continue;
    }
    const precedingRealLines = lines.slice(0, -1).filter((l) => {
      const t = l.trim();
      return t.length > 0 && t !== '---' && t !== '***';
    });
    if (precedingRealLines.length > 0 && isTrailingBinaryFlagLine(lastTrimmed)) {
      lines.pop();
      continue;
    }
    break;
  }

  return lines.join('\n').replace(/\n{3,}/g, '\n\n').trim();
}

const CLOZE_ANY_OPEN_REGEX = /(?:\{\{|\[\[|\[|\{)\s*c(\d+)\s*::/gi;

/**
 * Collects all unique positive cloze indices (`1, 2, 3, ...`) from
 * `{{cN::...}}`, `[[cN::...]]`, `[cN::...]`, and `{cN::...}` syntax (case-insensitive).
 */
export function getUniqueClozeIndices(text: string): number[] {
  if (!text) return [];
  const normalized = normalizeMalformedClozeSyntax(text);
  if (!normalized.includes('::')) return [];
  const set = new Set<number>();
  const regex = new RegExp(CLOZE_ANY_OPEN_REGEX.source, 'gi');
  let match: RegExpExecArray | null;
  while ((match = regex.exec(normalized)) !== null) {
    const n = parseInt(match[1], 10);
    if (Number.isFinite(n) && n > 0) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Finds all innermost cloze blocks in `{{cN::answer::hint}}`, `[[cN::answer::hint]]`,
 * `[cN::answer::hint]`, or `{cN::answer::hint}` syntax.
 * Tracks balanced `{...}` and `[...]` pairs so LaTeX/chemistry expressions
 * like `\frac{1}{x^{2}}`, `[A]^m[B]^n`, and `[H^+]` never terminate early.
 */
export function findInnermostClozeMatches(text: string): InnermostClozeMatch[] {
  const matches: InnermostClozeMatch[] = [];
  const openRegex = /(\{\{|\[\[|\[|\{)\s*c(\d+)\s*::/gi;
  let openMatch: RegExpExecArray | null;

  while ((openMatch = openRegex.exec(text)) !== null) {
    const start = openMatch.index;
    const opener = openMatch[1];
    const isDoubleCurly = opener === '{{';
    const isSingleCurly = opener === '{';
    const isDoubleBracket = opener === '[[';
    const isSingleBracket = opener === '[';
    const clozeNum = parseInt(openMatch[2], 10);
    if (!Number.isFinite(clozeNum) || clozeNum <= 0) continue;

    let cursor = start + openMatch[0].length;
    let braceDepth = 0;
    let bracketDepth = 0;
    let end = -1;
    let hasNestedOpen = false;

    while (cursor < text.length) {
      // Detect nested cloze opener before this cloze closes
      const sliceHead = text.slice(cursor, cursor + 18);
      if (
        (text[cursor] === '{' && /^\{\{?\s*c\d+\s*::/i.test(sliceHead)) ||
        (text[cursor] === '[' && /^\[\[?\s*c\d+\s*::/i.test(sliceHead))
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
        if (isDoubleCurly && braceDepth === 0 && text[cursor + 1] === '}') {
          end = cursor + 2;
          break;
        }
        if (isSingleCurly && braceDepth === 0 && bracketDepth === 0) {
          end = cursor + 1;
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
        if (isDoubleBracket && bracketDepth === 0 && braceDepth === 0 && text[cursor + 1] === ']') {
          end = cursor + 2;
          break;
        }
        if (isSingleBracket && bracketDepth === 0 && braceDepth === 0) {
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
      // Resolve inner cloze on this pass; outer cloze resolves on the next pass
      continue;
    }

    const closeLen = isDoubleCurly || isDoubleBracket ? 2 : 1;

    if (end === -1) {
      // Fallback for unbalanced inner brackets (e.g. half-open interval `[a, b)` inside `[c1::[a, b)]`)
      const slice = text.slice(start);
      const fallback = isDoubleCurly
        ? /^\{\{\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\}\}/i.exec(slice)
        : isDoubleBracket
          ? /^\[\[\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\]\]/i.exec(slice)
          : isSingleCurly
            ? /^\{\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\}/i.exec(slice)
            : /^\[\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\]/i.exec(slice);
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
    // Split answer::optional_hint on the FIRST `::` at brace/bracket depth 0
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
 * Expands ALL Anki cloze syntaxes (`{{cN::...}}`, `[[cN::...]]`, `[cN::...]`, `{cN::...}`)
 * for a given `targetIndex`:
 * - Active `cN` (`N === targetIndex`):
 *   - Front: `[[cloze-blank:hint]]` or `[[cloze-blank:...]]`
 *   - Back:  `[[cloze-reveal:answer]]` (preserving `[[audio:...]]` outside the highlight span)
 * - Non-active `cM` (`M !== targetIndex`):
 *   - Unwrapped cleanly to plain `answer` with ZERO `[c2::` or `]` brackets left behind.
 */
export function renderClozeForIndex(
  text: string,
  targetIndex: number,
  mode: 'front' | 'back'
): string {
  if (!text) return '';
  let current = normalizeMalformedClozeSyntax(text);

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

  for (let pass = 0; pass < 24; pass++) {
    if (!/(?:\{\{|\[\[|\[|\{)\s*c\d+\s*::/i.test(current)) break;
    const matches = findInnermostClozeMatches(current);
    if (matches.length === 0) {
      let next = current.replace(
        /\{\{\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi,
        (_, numStr, ans, hint) =>
          formatMatch({
            start: 0,
            end: 0,
            index: parseInt(String(numStr), 10),
            answer: String(ans || '').trim(),
            hint: String(hint || '').trim(),
          })
      );
      next = next.replace(
        /\[\[\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\]\]/gi,
        (_, numStr, ans, hint) =>
          formatMatch({
            start: 0,
            end: 0,
            index: parseInt(String(numStr), 10),
            answer: String(ans || '').trim(),
            hint: String(hint || '').trim(),
          })
      );
      next = next.replace(
        /\[\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\]/gi,
        (_, numStr, ans, hint) =>
          formatMatch({
            start: 0,
            end: 0,
            index: parseInt(String(numStr), 10),
            answer: String(ans || '').trim(),
            hint: String(hint || '').trim(),
          })
      );
      next = next.replace(
        /\{\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\}/gi,
        (_, numStr, ans, hint) =>
          formatMatch({
            start: 0,
            end: 0,
            index: parseInt(String(numStr), 10),
            answer: String(ans || '').trim(),
            hint: String(hint || '').trim(),
          })
      );
      if (next === current) {
        // Final safeguard for genuinely unclosed malformed tags like `[c2::orphan text`
        next = current.replace(/(?:\{\{|\[\[|\[|\{)\s*c\d+\s*::/gi, '');
        if (next === current) break;
      }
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

  // Strip redundant bold/italic wrappers directly enclosing a cloze token
  return current
    .replace(/\*\*(\[\[(?:cloze-blank|cloze-reveal):[\s\S]*?\]\])\*\*/g, '$1')
    .replace(/(?<!\*)\*(\[\[(?:cloze-blank|cloze-reveal):[\s\S]*?\]\])\*(?!\*)/g, '$1');
}

/**
 * Unwraps ALL remaining cloze tags (`{{cN::...}}`, `[[cN::...]]`, `[cN::...]`, `{cN::...}`)
 * to plain text using the balanced bracket scanner so ZERO `[c2::` or stray `]` ever remain.
 */
export function unwrapAllClozesBalanced(text: string): string {
  if (!text) return text;
  const normalized = normalizeMalformedClozeSyntax(text);
  if (!/(?:\{\{|\[\[|\[|\{)\s*c\d+\s*::/i.test(normalized)) return text;
  return renderClozeForIndex(normalized, -1, 'back');
}
