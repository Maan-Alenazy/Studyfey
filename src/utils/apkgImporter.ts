import JSZip from 'jszip';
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

  // Decode remaining numeric HTML entities (e.g. &#945; -> α, &#x03B2; -> β)
  out = out
    .replace(/&#(\d+);/g, (_, dec) => {
      const code = Number(dec);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _;
    })
    .replace(/&#x([0-9a-f]+);/gi, (_, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : _;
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
  // Inline KaTeX `$...$` cannot span raw newlines in MarkdownWithMath
  return `$${decoded.replace(/\s*\r?\n\s*/g, ' ')}$`;
}

/**
 * Safely converts an Anki HTML field into clean Markdown + KaTeX text.
 * - Protects MathJax/LaTeX (`\(...\)`, `\[...\]`, `[$]...`, `[latex]...`) BEFORE
 *   DOM parsing so inequalities like `<` and `>` inside formulas are never eaten.
 * - Preserves `[[audio:...]]` and `![...](studyfey-media://...)` tokens.
 * - Converts `<b>`/`<strong>` HTML tags into `**...**` bold markdown.
 * - Decodes HTML entities (`&times;`, `&nbsp;`, `&lt;`, `&gt;`, etc.).
 */
function sanitizeAnkiFieldToMarkdown(rawHtml: string): string {
  if (!rawHtml) return '';

  const protectedTokens: string[] = [];
  const stash = (value: string): string => {
    const idx = protectedTokens.push(value) - 1;
    return `@@SFTOK_${idx}@@`;
  };

  let text = rawHtml
    // Remove style/script blocks completely
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    // Strip any leftover raw [sound:...] tags so they can never leak into UI
    .replace(/\[sound:[^\]]+\]/gi, '');

  // Protect inline audio tokens so DOMParser/markdown cleanup never alters them
  text = text.replace(/\[\[audio:[a-zA-Z0-9_-]+(?:\|[^\]]*)?\]\]/g, (m) => stash(m));

  // Protect & normalize Anki MathJax / LaTeX blocks BEFORE HTML tag stripping
  // 1. Display MathJax \[ ... \]
  text = text.replace(/\\\[([\s\S]*?)\\\]/g, (_, expr) => stash(cleanMathExpression(expr, true)));
  // 2. Inline MathJax \( ... \)
  text = text.replace(/\\\(([\s\S]*?)\\\)/g, (_, expr) => stash(cleanMathExpression(expr, false)));
  // 3. Legacy Anki LaTeX tags [$$]...[/$$], [$]...[/$], [latex]...[/latex]
  text = text.replace(/\[\$\$\]([\s\S]*?)\[\/\$\$\]/gi, (_, expr) =>
    stash(cleanMathExpression(expr, true))
  );
  text = text.replace(/\[\$\]([\s\S]*?)\[\/\$\]/gi, (_, expr) =>
    stash(cleanMathExpression(expr, false))
  );
  text = text.replace(/\[latex\]([\s\S]*?)\[\/latex\]/gi, (_, expr) =>
    stash(cleanMathExpression(expr, false))
  );
  // 4. Existing $$...$$ and $...$ math
  text = text.replace(/\$\$([\s\S]*?)\$\$/g, (_, expr) => stash(cleanMathExpression(expr, true)));
  text = text.replace(/(?<!\\)\$([^$\n]+?)\$/g, (_, expr) => stash(cleanMathExpression(expr, false)));

  // Strip <img> tags (handled separately via media extraction)
  text = text
    .replace(/<img\b[^>]*>/gi, ' ')
    // Preserve structure & semantic formatting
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
      return cleaned ? `_${cleaned}_` : '';
    })
    .replace(/<(sub|sup|u)\b[^>]*>([\s\S]*?)<\/\1>/gi, (_, tag, inner) => {
      const cleaned = decodeHtmlEntities(String(inner || '').replace(/<[^>]+>/g, ''), false).trim();
      const lowerTag = String(tag).toLowerCase();
      return cleaned ? stash(`<${lowerTag}>${cleaned}</${lowerTag}>`) : '';
    })
    .replace(/<code\b[^>]*>([\s\S]*?)<\/code>/gi, '`$1`');

  // Strip remaining HTML tags safely while decoding HTML entities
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

  // Decode any double-encoded entities & restore protected math/audio tokens
  text = decodeHtmlEntities(text, false);
  text = text.replace(/@@SFTOK_(\d+)@@/g, (_, idxStr) => protectedTokens[Number(idxStr)] ?? '');

  return text
    .replace(/\u00a0/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

interface ParsedClozeSpan {
  start: number;
  end: number;
  index: number;
  answer: string;
  hint: string;
}

/**
 * Balanced-brace parser for Anki cloze deletions (`{{c1::answer}}` and `{{c1::answer::hint}}`).
 * Properly handles LaTeX braces inside answers like `{{c1::\(\frac{1}{1836}\)}}` or
 * `{{c1::\(6.022 \times 10^{23}\)::particles/mol}}` without terminating early on `}}`.
 */
function parseAnkiClozeSpans(text: string): ParsedClozeSpan[] {
  const spans: ParsedClozeSpan[] = [];
  if (!text || !text.includes('{{')) return spans;

  const openRegex = /\{\{c(\d+)::/gi;
  let match: RegExpExecArray | null;

  while ((match = openRegex.exec(text)) !== null) {
    const start = match.index;
    const clozeNum = parseInt(match[1], 10);
    if (!Number.isFinite(clozeNum) || clozeNum <= 0) continue;

    let cursor = start + match[0].length;
    let braceDepth = 0;
    let end = -1;

    while (cursor < text.length) {
      const ch = text[cursor];
      if (ch === '{') {
        braceDepth++;
        cursor++;
        continue;
      }
      if (ch === '}') {
        if (braceDepth === 0 && text[cursor + 1] === '}') {
          end = cursor + 2;
          break;
        }
        if (braceDepth > 0) {
          braceDepth--;
        }
        cursor++;
        continue;
      }
      cursor++;
    }

    if (end === -1) continue;

    const inner = text.slice(start + match[0].length, end - 2);
    // Split answer::hint on the LAST `::` at braceDepth 0
    let splitPos = -1;
    let d = 0;
    for (let i = 0; i < inner.length - 1; i++) {
      if (inner[i] === '{') d++;
      else if (inner[i] === '}' && d > 0) d--;
      else if (d === 0 && inner[i] === ':' && inner[i + 1] === ':') {
        splitPos = i;
      }
    }

    const answer = (splitPos >= 0 ? inner.slice(0, splitPos) : inner).trim();
    const hint = (splitPos >= 0 ? inner.slice(splitPos + 2) : '').trim();

    spans.push({
      start,
      end,
      index: clozeNum,
      answer,
      hint,
    });

    openRegex.lastIndex = end;
  }

  return spans;
}

function getUniqueClozeIndices(text: string): number[] {
  const spans = parseAnkiClozeSpans(text);
  const set = new Set<number>();
  for (const s of spans) {
    set.add(s.index);
  }
  return Array.from(set).sort((a, b) => a - b);
}

/**
 * Renders a cloze note for a specific cloze index `targetIndex`:
 * - `mode === 'front'`: replaces `{{cN::answer::hint}}` with `[[cloze-blank:hint]]`
 *   (or `[[cloze-blank:...]]`), and strips `{{cM::`/`}}` wrappers from all other clozes (`M != N`).
 * - `mode === 'back'`: reveals `{{cN::answer}}` wrapped in `[[cloze-reveal:answer]]`
 *   (rendered highlighted in bold/accent color), and strips wrappers from all other clozes (`M != N`).
 */
function renderClozeForIndex(
  text: string,
  targetIndex: number,
  mode: 'front' | 'back'
): string {
  const spans = parseAnkiClozeSpans(text);
  if (spans.length === 0) return text;

  let out = '';
  let lastPos = 0;

  for (const span of spans) {
    out += text.slice(lastPos, span.start);
    if (span.index === targetIndex) {
      if (mode === 'front') {
        const cleanHint = span.hint.replace(/\]\]/g, ']').trim();
        out += cleanHint ? `[[cloze-blank:${cleanHint}]]` : '[[cloze-blank:...]]';
      } else {
        // Keep audio buttons intact while highlighting answer text cleanly
        const answerTrimmed = span.answer.trim();
        if (!answerTrimmed) {
          out += '';
        } else {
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
          out += parts.join(' ');
        }
      }
    } else {
      // Other cloze indices (M != N): strip wrappers so text reads naturally without brackets
      out += span.answer;
    }
    lastPos = span.end;
  }

  out += text.slice(lastPos);
  // Strip redundant bold wrappers directly enclosing a cloze token (e.g. **[[cloze-blank:...]]**)
  return out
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
    // Fallback to separate decks table below
  }

  // Strategy 2: Anki 2.1.28+ normalized `decks` table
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

/**
 * Extracts Anki note model metadata (`flds` field names & cloze type) from
 * `col.models` JSON (classic/Anki 2.1) or the normalized `fields`/`notetypes` tables.
 */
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

  // Strategy 2: Anki 2.1.28+ normalized `fields` & `notetypes` tables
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

/**
 * Returns true if an Anki field name denotes an internal template toggle,
 * flag, or utility column (e.g. `Add Reverse`, `1`, `2`, `c1`, `1by1`, `Flags`).
 */
function isInternalAnkiFlagFieldName(fieldName: string): boolean {
  const clean = (fieldName || '').trim().toLowerCase();
  if (!clean) return false;
  if (INTERNAL_FLAG_FIELD_EXACT_NAMES.has(clean)) return true;
  // Purely numeric names like "1", "2", "3"
  if (/^\d+$/.test(clean)) return true;
  // Cloze flag field names like "c1", "c2", "c10", "cloze 1"
  if (/^c\d+$/i.test(clean) || /^cloze[\s_-]*\d+$/i.test(clean)) return true;
  // Internal utility prefixes
  if (
    /^(?:add[\s_-]*reverse|one[\s_-]*by[\s_-]*one|1by1|is[\s_-]+|has[\s_-]+|enable[\s_-]+|show[\s_-]+|hide[\s_-]+|toggle[\s_-]+|flag[\s_-]*\d*|internal[\s_-]+|anki[\s_-]+)/i.test(
      clean
    )
  ) {
    return true;
  }
  return false;
}

/**
 * Returns true if a sanitized field value is purely an Anki internal boolean,
 * binary tuple (`0, 0, 1`), or cloze flag map (`c1=1, c2=1...`).
 */
function isInternalAnkiFlagValue(
  sanitizedValue: string,
  options: { isPrimaryAnswerField: boolean }
): boolean {
  const val = (sanitizedValue || '').trim();
  if (!val) return true;

  // Never discard a field that contains embedded audio or images
  if (val.includes('[[audio:') || val.includes('studyfey-media://')) return false;

  // Always filter multi-flag binary/boolean tuples: "0, 0, 1", "1,0,0,1", "0 0 1"
  if (/^(?:[01]\s*[,;|/]\s*)+[01]$/.test(val) || /^(?:[01]\s+){2,}[01]$/.test(val)) {
    return true;
  }

  // Always filter key=value cloze/flag maps: "c1=1, c2=1", "c1=1, c2=0, c3=1"
  if (
    /^(?:(?:c\d+|[a-z][a-z0-9_-]*)\s*=\s*(?:0|1|true|false|yes|no)\s*(?:[,;|/\s]+|$))+$/i.test(
      val
    ) &&
    val.includes('=')
  ) {
    return true;
  }

  // Filter single-value boolean/binary flags on non-primary extra/utility fields
  if (!options.isPrimaryAnswerField) {
    if (/^(?:0|1|true|false|yes|no|y|n|on|off|null|none|x)$/i.test(val)) {
      return true;
    }
  }

  return false;
}

/**
 * Unpacks an offline Anki `.apkg` or `.colpkg` archive completely client-side using
 * `jszip` + `sql.js`, stores referenced diagram/image and audio media as Blobs in
 * IndexedDB, expands Cloze deletions (`c1`, `c2`, ... -> separate FSRS cards),
 * normalizes MathJax to KaTeX, filters internal Anki flag fields, and saves decks
 * + FSRS-initialized flashcards into StudyFeyDB.
 */
export async function importAnkiApkgFile(file: File): Promise<FlashcardImportSummary> {
  const fallbackDeckTitle =
    file.name.replace(/\.(apkg|colpkg)$/i, '').trim() || 'Imported Deck';

  const buffer = await file.arrayBuffer();
  const zip = await JSZip.loadAsync(buffer);

  // Locate SQLite collection inside the archive (prefer collection.anki21 over collection.anki2)
  const dbEntry =
    zip.file('collection.anki21') ||
    zip.file('collection.anki2') ||
    Object.values(zip.files).find(
      (f) => !f.dir && /(?:^|\/)collection\.anki21?$/i.test(f.name)
    );

  if (!dbEntry) {
    const hasAnki21b =
      Boolean(zip.file('collection.anki21b')) ||
      Object.values(zip.files).some((f) => f.name.endsWith('.anki21b'));
    if (hasAnki21b) {
      throw new Error(
        'This deck package uses a newer compressed archive format. Re-export the package with legacy compatibility enabled so it includes a standard SQLite deck database.'
      );
    }
    throw new Error(
      'Invalid deck package: no readable deck database was found inside this .apkg archive.'
    );
  }

  // Parse Anki `media` JSON map: { "0": "diagram.png", "1": "pronunciation.mp3" }
  const mediaNameToZipKey = new Map<string, string>();
  const zipEntryByLowerName = new Map<string, JSZip.JSZipObject>();
  for (const [entryName, entryObj] of Object.entries(zip.files)) {
    if (!entryObj.dir) {
      zipEntryByLowerName.set(entryName.toLowerCase(), entryObj);
    }
  }

  const mediaEntry = zip.file('media');
  if (mediaEntry) {
    try {
      const rawMediaText = await mediaEntry.async('text');
      if (rawMediaText.trim().startsWith('{')) {
        const parsedMedia = JSON.parse(rawMediaText) as Record<string, string>;
        for (const [zipKey, originalName] of Object.entries(parsedMedia)) {
          if (typeof originalName === 'string' && originalName.trim()) {
            const trimmed = originalName.trim();
            mediaNameToZipKey.set(trimmed, zipKey);
            mediaNameToZipKey.set(trimmed.toLowerCase(), zipKey);
          }
        }
      }
    } catch {
      // Non-JSON or protobuf media map; fallback direct filename lookup in zip still works below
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

  const sqliteBytes = await dbEntry.async('uint8array');
  const SQL = await loadSqlJsOffline();
  const sqlDb = new SQL.Database(sqliteBytes);

  try {
    const deckNameByDid = extractDeckNameMap(sqlDb);
    const modelMetaByMid = extractModelMetaMap(sqlDb);

    // Map note ID -> deck ID via `cards` table (each note may belong to a specific deck)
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

    // Read all notes (`id`, `mid`, `flds`) with fallback if `mid` column absent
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

    // Deduplicate media extraction across cards referencing the same image or audio filename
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
        const bytes = await zipFile.async('uint8array');
        const mime = guessImageMimeType(cleanName, 'image/png');
        const rawBlob = new Blob([bytes as BlobPart], { type: mime });
        const saved = await compressAndSaveFlashcardImage(rawBlob, cleanName);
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
        const bytes = await zipFile.async('uint8array');
        const mime = guessMediaMimeType(cleanName, 'audio');
        const rawBlob = new Blob([bytes as BlobPart], { type: mime });
        const saved = await saveMediaBlob(rawBlob, {
          kind: 'audio',
          name: 'Play Audio',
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

      // Filter out internal Anki flag/utility fields by field name (e.g. "Add Reverse", "1", "2", "c1")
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

      // Check if any field contains Anki Cloze deletions `{{cN::...}}`
      const clozeFieldIdx = candidateFields.findIndex(
        (f) => getUniqueClozeIndices(f.markdown).length > 0
      );

      if (clozeFieldIdx >= 0) {
        const mainField = candidateFields[clozeFieldIdx];
        const clozeNumbers = getUniqueClozeIndices(mainField.markdown);

        // Collect all non-flag Extra fields (everything other than the main cloze field)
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

        const extraMarkdown = extraFields
          .map((f) => f.markdown)
          .filter((t) => t.length > 0)
          .join('\n\n')
          .trim();

        // Generate ONE separate FSRS flashcard per unique cloze index N (c1, c2, c3, ...)
        for (const clozeNum of clozeNumbers) {
          const frontText = renderClozeForIndex(mainField.markdown, clozeNum, 'front').trim();
          const revealedText = renderClozeForIndex(mainField.markdown, clozeNum, 'back').trim();
          const backText = extraMarkdown
            ? `${revealedText}\n\n---\n${extraMarkdown}`
            : revealedText;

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

      // Standard (non-Cloze) multi-field Anki note:
      // Field 0 is Front; remaining non-flag fields form Back.
      const frontField = candidateFields[0];
      const backFields = candidateFields.slice(1).filter((f, pos) => {
        if (f.imgRefs.length > 0) return true;
        // Allow short answers like "0" or "1" on the primary Back field (pos === 0),
        // but still strip multi-flag tuples / key=value maps and any extra utility flag values.
        return !isInternalAnkiFlagValue(f.markdown, {
          isPrimaryAnswerField: pos === 0,
        });
      });

      const frontText = frontField.markdown;
      const backText = backFields
        .map((f) => f.markdown)
        .filter((t) => t.length > 0)
        .join('\n\n')
        .trim();

      const frontImageId = frontField.imgRefs[0]
        ? await resolveAndStoreAnkiImage(frontField.imgRefs[0])
        : undefined;
      const backImgRefs = backFields.flatMap((f) => f.imgRefs);
      const backImageId = backImgRefs[0]
        ? await resolveAndStoreAnkiImage(backImgRefs[0])
        : undefined;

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

    // Pick deck with the most cards as primary deck to jump to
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
