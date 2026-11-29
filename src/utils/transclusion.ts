import { Note } from '../types';

export interface NoteHeadingItem {
  level: 1 | 2 | 3;
  text: string;
  lineIndex: number;
  slug: string;
}

export interface NoteBlockItem {
  lineIndex: number;
  text: string;
  blockId?: string;
}

export interface ResolvedTransclusion {
  note: Note;
  heading?: string;
  blockId?: string;
  sectionContent: string;
  startLine: number;
  endLine: number;
}

export interface NoteBacklinkItem {
  noteId: string;
  noteTitle: string;
  kind: 'embed' | 'link';
  referenceText: string;
}

export interface NoteLinksSummary {
  backlinks: NoteBacklinkItem[];
  outgoingEmbeds: NoteBacklinkItem[];
  outgoingLinks: NoteBacklinkItem[];
}

export function slugifyHeading(text: string): string {
  return text
    .toLowerCase()
    .trim()
    .replace(/[^a-z0-9\s-]/g, '')
    .replace(/\s+/g, '-')
    .replace(/-+/g, '-');
}

export function extractHeadings(content: string): NoteHeadingItem[] {
  const lines = (content || '').split('\n');
  const headings: NoteHeadingItem[] = [];
  let inFence = false;

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      return;
    }
    if (inFence) return;

    const match = line.match(/^(#{1,3})\s+(.+)$/);
    if (match) {
      const level = match[1].length as 1 | 2 | 3;
      const cleanText = match[2].replace(/\s+\^[a-zA-Z0-9_-]+\s*$/, '').trim();
      if (cleanText) {
        headings.push({
          level,
          text: cleanText,
          lineIndex: idx,
          slug: slugifyHeading(cleanText),
        });
      }
    }
  });

  return headings;
}

export function extractBlocks(content: string): NoteBlockItem[] {
  const lines = (content || '').split('\n');
  const blocks: NoteBlockItem[] = [];
  let inFence = false;

  lines.forEach((line, idx) => {
    const trimmed = line.trim();
    if (trimmed.startsWith('```')) {
      inFence = !inFence;
      return;
    }
    if (inFence || !trimmed || trimmed === '---' || trimmed === '***') return;
    if (trimmed.startsWith(':::') || trimmed.startsWith('::')) return;

    const idMatch = trimmed.match(/\s+\^([a-zA-Z0-9_-]{2,32})$/);
    const blockId = idMatch?.[1];
    const cleanText = idMatch ? trimmed.slice(0, idMatch.index).trim() : trimmed;
    if (!cleanText) return;

    blocks.push({
      lineIndex: idx,
      text: cleanText.slice(0, 120),
      blockId,
    });
  });

  return blocks;
}

/**
 * Ensures a target line inside `content` has a `^block-id` marker at the end.
 * Returns the blockId and updated note content (only changed if ID was generated).
 */
export function ensureBlockIdAtLine(
  content: string,
  lineIndex: number
): { blockId: string; updatedContent: string; changed: boolean } {
  const lines = (content || '').split('\n');
  const safeIdx = Math.max(0, Math.min(lineIndex, lines.length - 1));
  const line = lines[safeIdx] ?? '';
  const existing = line.match(/\s+\^([a-zA-Z0-9_-]{2,32})\s*$/);
  if (existing?.[1]) {
    return { blockId: existing[1], updatedContent: content, changed: false };
  }
  const blockId = `blk-${Math.random().toString(36).slice(2, 8)}`;
  lines[safeIdx] = `${line.trimEnd()} ^${blockId}`;
  return {
    blockId,
    updatedContent: lines.join('\n'),
    changed: true,
  };
}

/**
 * Parses `Note Title`, `Note Title#Heading Name`, or `Note Title#^block-id`.
 */
export function parseWikiReference(rawRef: string): {
  noteTitle: string;
  heading?: string;
  blockId?: string;
} {
  const clean = rawRef.trim();
  const hashIdx = clean.indexOf('#');
  if (hashIdx === -1) {
    return { noteTitle: clean };
  }
  const noteTitle = clean.slice(0, hashIdx).trim();
  const fragment = clean.slice(hashIdx + 1).trim();
  if (fragment.startsWith('^')) {
    return { noteTitle, blockId: fragment.slice(1).trim() };
  }
  return { noteTitle, heading: fragment };
}

export function findNoteByTitle(notes: Note[], titleQuery: string): Note | null {
  const needle = titleQuery.trim().toLowerCase();
  if (!needle) return null;
  const exact = notes.find((n) => n.title.trim().toLowerCase() === needle);
  if (exact) return exact;
  return notes.find((n) => n.title.trim().toLowerCase().includes(needle)) ?? null;
}

/**
 * Resolves `![[Note Title]]`, `![[Note Title#Heading]]`, or `![[Note Title#^block-id]]`
 * into the exact live slice of the target note's markdown.
 */
export function resolveTransclusionTarget(
  notes: Note[],
  rawRef: string
): ResolvedTransclusion | null {
  const { noteTitle, heading, blockId } = parseWikiReference(rawRef);
  const targetNote = findNoteByTitle(notes, noteTitle);
  if (!targetNote) return null;

  const lines = (targetNote.content || '').split('\n');

  if (blockId) {
    const regex = new RegExp(`\\s+\\^${blockId.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`);
    const idx = lines.findIndex((l) => regex.test(l));
    if (idx === -1) return null;
    const strippedLine = lines[idx].replace(regex, '');
    return {
      note: targetNote,
      blockId,
      sectionContent: strippedLine,
      startLine: idx,
      endLine: idx,
    };
  }

  if (heading) {
    const targetSlug = slugifyHeading(heading);
    const headings = extractHeadings(targetNote.content || '');
    const matchedIdx = headings.findIndex(
      (h) =>
        h.text.toLowerCase() === heading.toLowerCase() ||
        h.slug === targetSlug
    );
    if (matchedIdx === -1) return null;

    const matched = headings[matchedIdx];
    let endLine = lines.length - 1;
    for (let i = matchedIdx + 1; i < headings.length; i++) {
      if (headings[i].level <= matched.level) {
        endLine = headings[i].lineIndex - 1;
        break;
      }
    }
    const slice = lines.slice(matched.lineIndex, endLine + 1).join('\n').trim();
    return {
      note: targetNote,
      heading: matched.text,
      sectionContent: slice,
      startLine: matched.lineIndex,
      endLine,
    };
  }

  return {
    note: targetNote,
    sectionContent: targetNote.content || '',
    startLine: 0,
    endLine: Math.max(0, lines.length - 1),
  };
}

/**
 * Replaces the resolved slice of a source note when the user uses "Inline Edit"
 * inside a transcluded note/section/block, preserving `^block-id` if present.
 */
export function applyInlineTransclusionEdit(
  sourceNote: Note,
  resolved: ResolvedTransclusion,
  editedSection: string
): string {
  const lines = (sourceNote.content || '').split('\n');
  if (resolved.blockId) {
    const cleanEdited = editedSection.replace(/\r?\n/g, ' ').trim();
    lines[resolved.startLine] = `${cleanEdited} ^${resolved.blockId}`;
    return lines.join('\n');
  }
  if (resolved.heading) {
    const before = lines.slice(0, resolved.startLine);
    const after = lines.slice(resolved.endLine + 1);
    return [...before, ...editedSection.split('\n'), ...after].join('\n');
  }
  return editedSection;
}

/**
 * Scans all notes for `![[...]]` embeds and `[[...]]` links to power the quiet
 * Backlinks & Outgoing Embeds bottom pill.
 */
export function computeBacklinksAndOutgoing(
  currentNote: Note | null,
  allNotes: Note[]
): NoteLinksSummary {
  if (!currentNote) {
    return { backlinks: [], outgoingEmbeds: [], outgoingLinks: [] };
  }

  const currentTitleLower = currentNote.title.trim().toLowerCase();
  const wikiRegex = /(!?)\[\[([^\[\]\n]+?)\]\]/g;

  const backlinks: NoteBacklinkItem[] = [];
  const seenBacklinks = new Set<string>();

  for (const other of allNotes) {
    if (other.id === currentNote.id) continue;
    const text = other.content || '';
    wikiRegex.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = wikiRegex.exec(text)) !== null) {
      const isEmbed = m[1] === '!';
      const refText = m[2].trim();
      const { noteTitle } = parseWikiReference(refText);
      if (noteTitle.toLowerCase() === currentTitleLower) {
        const key = `${other.id}-${isEmbed ? 'embed' : 'link'}`;
        if (!seenBacklinks.has(key)) {
          seenBacklinks.add(key);
          backlinks.push({
            noteId: other.id,
            noteTitle: other.title,
            kind: isEmbed ? 'embed' : 'link',
            referenceText: refText,
          });
        }
      }
    }
  }

  const outgoingEmbeds: NoteBacklinkItem[] = [];
  const outgoingLinks: NoteBacklinkItem[] = [];
  const seenOut = new Set<string>();
  const myText = currentNote.content || '';
  wikiRegex.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = wikiRegex.exec(myText)) !== null) {
    const isEmbed = m[1] === '!';
    const refText = m[2].trim();
    const { noteTitle } = parseWikiReference(refText);
    const target = findNoteByTitle(allNotes, noteTitle);
    if (!target || target.id === currentNote.id) continue;
    const key = `${target.id}-${isEmbed ? 'embed' : 'link'}-${refText}`;
    if (seenOut.has(key)) continue;
    seenOut.add(key);
    const entry: NoteBacklinkItem = {
      noteId: target.id,
      noteTitle: target.title,
      kind: isEmbed ? 'embed' : 'link',
      referenceText: refText,
    };
    if (isEmbed) outgoingEmbeds.push(entry);
    else outgoingLinks.push(entry);
  }

  return { backlinks, outgoingEmbeds, outgoingLinks };
}
