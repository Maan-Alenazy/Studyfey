import { db } from '../db';
import type { Note } from '../types';

const DEFAULT_STARTER_BODY_LINE =
  'write your thoughts, formulas ($e=mc^2$), and summaries here...';

export function isDefaultNoteTitle(title: string): boolean {
  const normalized = (title || '').trim().replace(/\s+/g, ' ').toLowerCase();
  if (!normalized) return true;
  return /^(?:untitled(?:\s+note)?(?:\s*\(?\d+\)?)?|new\s+note(?:\s*\(?\d+\)?)?)$/i.test(
    normalized
  );
}

/**
 * Extracts the first real Markdown `# H1` heading outside fenced code blocks.
 * Returns `null` if no non-default `# H1` heading exists.
 */
export function extractFirstH1Heading(markdown: string): string | null {
  if (!markdown) return null;
  const cleaned = markdown.replace(/^\uFEFF/, '');
  const lines = cleaned.split(/\r?\n/);
  let inFence = false;
  for (const rawLine of lines) {
    const trimmed = rawLine.trim();
    if (trimmed.startsWith('```') || trimmed.startsWith('~~~')) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = rawLine.match(/^\s*#\s+(.+?)\s*#*$/);
    if (match && match[1]) {
      const heading = match[1]
        .replace(/^\*\*(.+)\*\*$/, '$1')
        .replace(/^__(.+)__$/, '$1')
        .replace(/^\*(.+)\*$/, '$1')
        .replace(/^`(.+)`$/, '$1')
        .trim();
      if (heading && !isDefaultNoteTitle(heading)) {
        return heading;
      }
    }
  }
  return null;
}

/**
 * Returns true if the note content is completely blank or still contains only
 * the untouched default `Untitled Note` placeholder template.
 */
export function isUntouchedEmptyNoteContent(content: string): boolean {
  const trimmed = (content || '').replace(/^\uFEFF/, '').trim();
  if (!trimmed) return true;
  const nonEmptyLines = trimmed
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter(Boolean);
  if (nonEmptyLines.length === 0) return true;
  return nonEmptyLines.every((line) => {
    const lower = line.toLowerCase();
    if (lower === DEFAULT_STARTER_BODY_LINE) return true;
    const h1 = line.match(/^#\s+(.+?)\s*#*$/);
    if (h1 && isDefaultNoteTitle(h1[1])) return true;
    return isDefaultNoteTitle(line);
  });
}

export async function isEmptyDefaultUntitledNote(note: Note): Promise<boolean> {
  if (!isDefaultNoteTitle(note.title)) return false;
  if (note.sourceBlobId) return false;
  if ((note.attachments?.length ?? 0) > 0) return false;
  if ((note.canvasImages?.length ?? 0) > 0) return false;
  if ((note.canvasVoicePins?.length ?? 0) > 0) return false;
  if ((note.hideTapeRegions?.length ?? 0) > 0) return false;
  if (!isUntouchedEmptyNoteContent(note.content)) return false;
  try {
    const strokeCount = await db.strokes.where('noteId').equals(note.id).count();
    return strokeCount === 0;
  } catch {
    return false;
  }
}

/**
 * Runs on startup and whenever the Notes workspace loads:
 * 1. Immediately syncs any default-titled note whose Markdown starts with `# H1`
 *    so its real heading displays everywhere (sidebar, header, search, Mind Graph).
 * 2. Deduplicates redundant untouched empty `"Untitled Note"` entries (keeping at
 *    most one newest empty note so user work is never touched while duplicate blank
 *    entries never accumulate).
 */
export async function syncNoteH1TitlesAndDeduplicateEmpty(): Promise<{
  notes: Note[];
  syncedCount: number;
  removedDuplicateCount: number;
}> {
  const rawNotes = await db.notes.toArray();
  const toPersist: Note[] = [];
  const syncedNotes = rawNotes.map((n) => {
    if (isDefaultNoteTitle(n.title)) {
      const derived = extractFirstH1Heading(n.content);
      if (derived) {
        const updated: Note = { ...n, title: derived, updatedAt: Date.now() };
        toPersist.push(updated);
        return updated;
      }
    }
    return n;
  });

  if (toPersist.length > 0) {
    await db.notes.bulkPut(toPersist);
  }

  // Identify untouched empty `"Untitled Note"` entries (0 strokes, 0 media/attachments, empty/placeholder text)
  const emptyUntitled: Note[] = [];
  for (const n of syncedNotes) {
    if (await isEmptyDefaultUntitledNote(n)) {
      emptyUntitled.push(n);
    }
  }

  const idsToDelete = new Set<string>();
  if (emptyUntitled.length > 1) {
    // Keep only the single most recently updated untouched empty note; remove duplicates
    const sorted = [...emptyUntitled].sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
    for (const dup of sorted.slice(1)) {
      idsToDelete.add(dup.id);
    }
  }

  if (idsToDelete.size > 0) {
    await db.notes.bulkDelete(Array.from(idsToDelete));
  }

  const finalNotes =
    idsToDelete.size > 0
      ? syncedNotes.filter((n) => !idsToDelete.has(n.id))
      : syncedNotes;

  return {
    notes: finalNotes,
    syncedCount: toPersist.length,
    removedDuplicateCount: idsToDelete.size,
  };
}
