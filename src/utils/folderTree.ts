import type {
  Book,
  Deck,
  Exam,
  Folder,
  MindMapAttachment,
  MindNode,
  Note,
} from '../types';

export type VaultItemKind = 'note' | 'book' | 'deck' | 'exam';

export interface VaultDragItem {
  kind: 'folder' | VaultItemKind;
  id: string;
  title: string;
  currentParentId: string | null;
}

/**
 * Returns the ordered ancestor chain from root-most folder down to `folderId`
 * (e.g. `[Grade 10, Chemistry, Module 8]`). Cycle-safe.
 */
export function getFolderAncestors(
  folderId: string | null | undefined,
  folders: Folder[]
): Folder[] {
  if (!folderId) return [];
  const byId = new Map(folders.map((f) => [f.id, f]));
  const chain: Folder[] = [];
  const visited = new Set<string>();
  let curr: string | null = folderId;

  while (curr && !visited.has(curr)) {
    visited.add(curr);
    const folder = byId.get(curr);
    if (!folder) break;
    chain.unshift(folder);
    curr = folder.parentId ?? null;
  }

  return chain;
}

/**
 * Returns a Set containing all recursive descendant folder IDs under `folderId`.
 * Does NOT include `folderId` itself. Cycle-safe.
 */
export function getDescendantFolderIds(
  folderId: string,
  folders: Folder[]
): Set<string> {
  const childrenByParent = new Map<string | null, Folder[]>();
  for (const f of folders) {
    const key = f.parentId ?? null;
    const arr = childrenByParent.get(key) || [];
    arr.push(f);
    childrenByParent.set(key, arr);
  }

  const descendants = new Set<string>();
  const stack: string[] = [folderId];

  while (stack.length > 0) {
    const curr = stack.pop()!;
    const kids = childrenByParent.get(curr) || [];
    for (const child of kids) {
      if (child.id === folderId || descendants.has(child.id)) continue;
      descendants.add(child.id);
      stack.push(child.id);
    }
  }

  return descendants;
}

/**
 * Validates whether `sourceFolderId` can legally be moved into `targetFolderId` (`null` = root).
 * Prevents dropping a folder into itself or into any of its own descendants.
 */
export function canMoveFolder(
  sourceFolderId: string,
  targetFolderId: string | null,
  folders: Folder[]
): boolean {
  if (!sourceFolderId) return false;
  if (targetFolderId === sourceFolderId) return false;
  if (targetFolderId === null) return true;

  const descendants = getDescendantFolderIds(sourceFolderId, folders);
  return !descendants.has(targetFolderId);
}

/**
 * Returns direct child folders of `parentId` sorted alphabetically by name.
 */
export function getChildFolders(
  parentId: string | null,
  folders: Folder[]
): Folder[] {
  const norm = parentId ?? null;
  return folders
    .filter((f) => (f.parentId ?? null) === norm)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: 'base' }));
}

/**
 * Sanitizes an array of folders (e.g., on JSON backup restore) so no folder references
 * itself or forms a parent cycle, and normalizes missing `parentId` to `null`.
 */
export function sanitizeFoldersHierarchy(folders: Folder[]): Folder[] {
  const validIds = new Set(folders.map((f) => f.id));
  const normalized: Folder[] = folders.map((f) => ({
    ...f,
    parentId:
      f.parentId && f.parentId !== f.id && validIds.has(f.parentId)
        ? f.parentId
        : null,
  }));

  const byId = new Map(normalized.map((f) => [f.id, f]));
  for (const folder of normalized) {
    const seen = new Set<string>([folder.id]);
    let curr = folder.parentId;
    while (curr) {
      if (seen.has(curr)) {
        folder.parentId = null;
        break;
      }
      seen.add(curr);
      curr = byId.get(curr)?.parentId ?? null;
    }
  }

  return normalized;
}

export interface FolderContentCounts {
  directSubfolders: number;
  recursiveSubfolders: number;
  directItems: number;
  recursiveItems: number;
}

/**
 * Computes direct and recursive subfolder + vault item counts for a given folder.
 */
export function getFolderContentCounts(
  folderId: string,
  folders: Folder[],
  notes: Note[],
  books: Book[],
  decks: Deck[],
  exams: Exam[]
): FolderContentCounts {
  const descendants = getDescendantFolderIds(folderId, folders);
  const subtreeIds = new Set<string>([folderId, ...descendants]);
  const directSubfolders = folders.filter((f) => (f.parentId ?? null) === folderId).length;

  let directItems = 0;
  let recursiveItems = 0;

  const tally = (fid?: string | null) => {
    const norm = fid ?? null;
    if (norm === folderId) directItems += 1;
    if (norm && subtreeIds.has(norm)) recursiveItems += 1;
  };

  for (const n of notes) tally(n.folderId);
  for (const b of books) tally(b.folderId);
  for (const d of decks) tally(d.folderId);
  for (const ex of exams) tally(ex.folderId);

  return {
    directSubfolders,
    recursiveSubfolders: descendants.size,
    directItems,
    recursiveItems,
  };
}

/**
 * Returns the unified list of MindMapAttachments for a node, seamlessly including
 * legacy `linkedNoteId` and `linkedDeckId` fields if not already represented in `attachments`.
 */
export function getEffectiveMindAttachments(
  node: MindNode,
  lookups?: {
    notesById?: Map<string, Note>;
    decksById?: Map<string, Deck>;
    booksById?: Map<string, Book>;
    examsById?: Map<string, Exam>;
  }
): MindMapAttachment[] {
  const base: MindMapAttachment[] = Array.isArray(node.attachments)
    ? node.attachments.map((att) => {
        if (att.title) return att;
        if (att.type === 'note') {
          return { ...att, title: lookups?.notesById?.get(att.targetId)?.title || 'Linked Note' };
        }
        if (att.type === 'deck') {
          return { ...att, title: lookups?.decksById?.get(att.targetId)?.title || 'Flashcard Deck' };
        }
        if (att.type === 'book') {
          return { ...att, title: lookups?.booksById?.get(att.targetId)?.title || 'Imported Book' };
        }
        return { ...att, title: lookups?.examsById?.get(att.targetId)?.title || 'Study Exam' };
      })
    : [];

  const result = [...base];

  if (
    node.linkedNoteId &&
    !result.some((a) => a.type === 'note' && a.targetId === node.linkedNoteId)
  ) {
    result.push({
      id: `legacy-note-${node.linkedNoteId}`,
      type: 'note',
      targetId: node.linkedNoteId,
      title: lookups?.notesById?.get(node.linkedNoteId)?.title || 'Linked Note',
    });
  }

  if (
    node.linkedDeckId &&
    !result.some((a) => a.type === 'deck' && a.targetId === node.linkedDeckId)
  ) {
    result.push({
      id: `legacy-deck-${node.linkedDeckId}`,
      type: 'deck',
      targetId: node.linkedDeckId,
      title: lookups?.decksById?.get(node.linkedDeckId)?.title || 'Linked Deck',
    });
  }

  return result;
}
