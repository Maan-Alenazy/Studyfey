/**
 * Shared offline Anki Cloze, MathJax delimiter normalization, and flag-line
 * cleanup utilities used by both `apkgImporter.ts` and `RichCardContent.tsx`.
 *
 * Supports:
 * - Both double-curly `{{cN::answer::hint}}` and single-bracket `[cN::answer::hint]` clozes
 * - Balanced nested `{...}` and `[...]` inside answers (e.g. `k[A]^m[B]^n`, `\frac{1}{x^2}`)
 * - Clozes inside or outside MathJax `\(...\)`, `\[...\]`, `$...$`, `$$...$$`
 * - Stripping trailing Anki internal flag lines (`c1=1, c2=0`, `0, 1`)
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
 * Normalizes Anki MathJax / LaTeX delimiters into KaTeX `$ ... $` and `$$ ... $$`:
 * - `\[ ... \]` and double-escaped `\\[ ... \\]` -> `$$ ... $$`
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
    .replace(/(?:\\\\|\\)\[([\s\S]*?)(?:\\\\|\\)\]/g, (_, expr) => formatBlock(expr))
    .replace(/(?:\\\\|\\)\(([\s\S]*?)(?:\\\\|\\)\)/g, (_, expr) => formatInline(expr))
    .replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/gi, (_, expr) => formatBlock(expr))
    .replace(/\[\$\]([\s\S]*?)\[\/\$\]/gi, (_, expr) => formatInline(expr))
    .replace(/\[latex\]([\s\S]*?)\[\/latex\]/gi, (_, expr) => formatInline(expr));
}

/**
 * Strips Anki internal flag/metadata lines matching:
 * - `/^(c\d+\s*=\s*\d+[,\s;]*)+$/i` (e.g. `c1=1, c2=0`)
 * - `/^[01,\s;|]+$/` trailing lines (e.g. `0, 1` or `1 0 1`) or multi-flag binary lines
 */
export function stripAnkiFlagLines(text: string): string {
  if (!text) return '';
  const isFlagAssignmentLine = (line: string): boolean =>
    /^(?:c\d+\s*=\s*\d+[,\s;]*)+$/i.test(line);
  const isMultiBinaryFlagLine = (line: string): boolean =>
    /^[01](?:[,\s;|]+[01])+[,\s;|]*$/.test(line);
  const isTrailingBinaryFlagLine = (line: string): boolean =>
    /^[01,\s;|]+$/.test(line) ||
    /^(?:true|false|yes|no)(?:[,\s;|]+(?:true|false|yes|no))*$/i.test(line);

  const rawLines = text.split(/\r?\n/);
  const lines = rawLines.filter((rawLine) => {
    const t = rawLine.trim();
    if (!t) return true;
    if (isFlagAssignmentLine(t)) return false;
    if (isMultiBinaryFlagLine(t)) return false;
    return true;
  });

  // Pop trailing binary/boolean flag lines whenever real content precedes them
  while (lines.length > 0) {
    const lastTrimmed = lines[lines.length - 1].trim();
    if (!lastTrimmed) {
      lines.pop();
      continue;
    }
    const precedingRealLines = lines.slice(0, -1).filter((l) => {
      const t = l.trim();
      return t.length > 0 && t !== '---' && t !== '***';
    });
    if (precedingRealLines.length > 0 && isTrailingBinaryFlagLine(lastTrimmed)) {
      lines.pop();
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

/**
 * Collects all unique positive cloze indices (`1, 2, 3, ...`) from BOTH
 * `{{cN::...}}` and `[cN::...]` syntax (case-insensitive).
 */
export function getUniqueClozeIndices(text: string): number[] {
  if (!text || (!text.includes('{{') && !text.includes('['))) return [];
  const set = new Set<number>();
  const regex = /(?:\{\{|\[)\s*c(\d+)\s*::/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(text)) !== null) {
    const n = parseInt(match[1], 10);
    if (Number.isFinite(n) && n > 0) {
      set.add(n);
    }
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Finds all innermost cloze blocks in EITHER `{{cN::answer::optional_hint}}`
 * OR `[cN::answer::optional_hint]` syntax.
 * Tracks balanced `{...}` and `[...]` pairs so LaTeX/chemistry expressions
 * like `\frac{1}{x^{2}}`, `[A]^m[B]^n`, and `[H^+]` never terminate early.
 */
export function findInnermostClozeMatches(text: string): InnermostClozeMatch[] {
  const matches: InnermostClozeMatch[] = [];
  const openRegex = /(\{\{|\[)\s*c(\d+)\s*::/gi;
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
      // Detect nested `{{cM::` or `[cM::` before this cloze closes
      if (
        (text[cursor] === '{' &&
          text[cursor + 1] === '{' &&
          /^\{\{\s*c\d+\s*::/i.test(text.slice(cursor, cursor + 18))) ||
        (text[cursor] === '[' && /^\[\s*c\d+\s*::/i.test(text.slice(cursor, cursor + 18)))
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
        // Escaped `\[` inside MathJax should still pair with `\]` via bracketDepth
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
      // Resolve inner cloze on this pass; outer cloze resolves on the next pass
      continue;
    }

    const closeLen = isCurly ? 2 : 1;

    if (end === -1) {
      // Fallback for unbalanced inner brackets (e.g. half-open interval `[a, b)` inside `[c1::[a, b)]`)
      const slice = text.slice(start);
      const fallback = isCurly
        ? /^\{\{\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\}\}/i.exec(slice)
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
 * Expands BOTH `{{cN::answer::optional_hint}}` and `[cN::answer::optional_hint]`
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

  for (let pass = 0; pass < 20; pass++) {
    if (!/(?:\{\{|\[)\s*c\d+\s*::/i.test(current)) break;
    const matches = findInnermostClozeMatches(current);
    if (matches.length === 0) {
      let next = current.replace(
        /\{\{\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\}\}/gi,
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
        /\[\s*c(\d+)\s*::([\s\S]*?)(?:::([\s\S]*?))?\]/gi,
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
      if (next === current) {
        // Final safeguard for genuinely unclosed malformed tags like `[c2::orphan text`
        next = current.replace(/(?:\{\{|\[)\s*c\d+\s*::/gi, '');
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
 * Unwraps ALL remaining `{{cN::...}}` and `[cN::...]` cloze tags to plain text
 * using the balanced bracket scanner so zero `[c2::` or stray `]` ever remain.
 */
export function unwrapAllClozesBalanced(text: string): string {
  if (!text || !/(?:\{\{|\[)\s*c\d+\s*::/i.test(text)) return text;
  return renderClozeForIndex(text, -1, 'back');
}
