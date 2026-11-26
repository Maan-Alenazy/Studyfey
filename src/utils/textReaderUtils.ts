export interface TextTocItem {
  id: string;
  label: string;
  ratio: number; // 0..1 scroll fraction through the document
  depth: number;
}

export interface TextSectionBlock {
  id: string;
  heading?: string;
  depth?: number;
  body: string;
}

/**
 * Extracts a Table of Contents from Markdown headings or Plain Text chapter markers,
 * falling back to evenly spaced section landmarks for large plain-text files.
 */
export function extractTextToc(
  content: string,
  type: 'md' | 'txt'
): TextTocItem[] {
  const totalLen = Math.max(1, content.length);
  const lines = content.split('\n');
  const items: TextTocItem[] = [];
  let charOffset = 0;

  for (let i = 0; i < lines.length; i++) {
    const line = lines[i];
    const trimmed = line.trim();

    if (type === 'md') {
      const mdMatch = trimmed.match(/^(#{1,3})\s+(.+)$/);
      if (mdMatch) {
        items.push({
          id: `txt-toc-${items.length}`,
          label: mdMatch[2].replace(/[*_`]/g, '').trim(),
          ratio: Math.min(1, charOffset / totalLen),
          depth: mdMatch[1].length - 1,
        });
      }
    } else {
      const txtChapterMatch = trimmed.match(
        /^(chapter|section|part|unit|lecture|module)\s+([0-9ivxlcdm]+[\.:]?.*)$/i
      );
      if (txtChapterMatch) {
        items.push({
          id: `txt-toc-${items.length}`,
          label: trimmed.slice(0, 80),
          ratio: Math.min(1, charOffset / totalLen),
          depth: 0,
        });
      }
    }

    charOffset += line.length + 1;
  }

  // Fallback landmarks for plain text without explicit Chapter headings
  if (items.length === 0 && content.trim().length > 0) {
    const chunkCount = Math.min(12, Math.max(1, Math.ceil(totalLen / 2200)));
    for (let c = 0; c < chunkCount; c++) {
      const ratio = chunkCount === 1 ? 0 : c / chunkCount;
      const startIdx = Math.floor(ratio * totalLen);
      const snippet = content
        .slice(startIdx, startIdx + 90)
        .replace(/\s+/g, ' ')
        .trim();
      items.push({
        id: `txt-toc-${c}`,
        label:
          c === 0
            ? 'Beginning'
            : `Section ${c + 1}: ${snippet.slice(0, 36)}...`,
        ratio,
        depth: 0,
      });
    }
  }

  return items;
}

/**
 * Splits plain text into clean readable paragraphs for formatted `.txt` reading.
 */
export function formatPlainTextParagraphs(content: string): string[] {
  return content
    .replace(/\r\n/g, '\n')
    .split(/\n{2,}/)
    .map((p) => p.trim())
    .filter(Boolean);
}
