import { db } from '../db';
import { saveBlobToDevice } from './nativeBridge';
import {
  extractMediaIdsFromMarkdown,
  restoreSerializedMediaRecords,
  serializeAllMediaToRecords,
  serializeMediaIdsToRecords,
} from './mediaStore';
import type {
  Book,
  Deck,
  FeynmanSession,
  FeyNotebookBackup,
  FeyVaultBackup,
  Flashcard,
  Folder,
  HideTapeRegion,
  MindEdge,
  MindNode,
  Note,
  Stroke,
} from '../types';

function makeUniqueId(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

/**
 * Serializes a single notebook (Note) and all of its associated state:
 * - S-Pen canvas strokes (including linked Feynman scratchpad strokes)
 * - PDF / textbook reference
 * - Feynman nodes & sessions
 * - Hide Tape occlusion regions
 * - SM-2 flashcard schedules & linked decks
 */
export async function serializeNotebookToFey(noteId: string): Promise<FeyNotebookBackup> {
  const note = await db.notes.get(noteId);
  if (!note) {
    throw new Error('Notebook not found in local vault.');
  }

  const [
    folder,
    noteStrokes,
    allMindNodes,
    allMindEdges,
    allSessions,
    allBooks,
    allDecks,
    allCards,
  ] = await Promise.all([
    note.folderId ? db.folders.get(note.folderId) : Promise.resolve(undefined),
    db.strokes.where('noteId').equals(noteId).toArray(),
    db.mindNodes.toArray(),
    db.mindEdges.toArray(),
    db.feynmanSessions.toArray(),
    db.books.toArray(),
    db.decks.toArray(),
    db.cards.toArray(),
  ]);

  // Feynman sessions & MindNodes linked to this notebook (via legacy linkedNoteId or attachments)
  const linkedSessions = allSessions.filter((s) => s.linkedNoteId === noteId);
  const linkedMindNodes = allMindNodes.filter(
    (n) =>
      n.linkedNoteId === noteId ||
      (Array.isArray(n.attachments) &&
        n.attachments.some((a) => a.type === 'note' && a.targetId === noteId))
  );
  const linkedNodeIds = new Set(linkedMindNodes.map((n) => n.id));
  const linkedMindEdges = allMindEdges.filter(
    (e) => linkedNodeIds.has(e.source) && linkedNodeIds.has(e.target)
  );

  // Include Feynman scratchpad strokes linked to those sessions
  const feynmanCanvasIds = linkedSessions.map((s) => `feynman-canvas-${s.id}`);
  const feynmanStrokes =
    feynmanCanvasIds.length > 0
      ? await db.strokes.where('noteId').anyOf(feynmanCanvasIds).toArray()
      : [];

  // PDF reference (explicit linkedBookId or matching book reference)
  let pdfReference: Book | null = null;
  if (note.linkedBookId) {
    pdfReference = allBooks.find((b) => b.id === note.linkedBookId) || null;
  }

  // Hide Tape regions stored on note (or fallback from localStorage if present)
  let hideTapeRegions: HideTapeRegion[] = Array.isArray(note.hideTapeRegions)
    ? note.hideTapeRegions
    : [];
  if (hideTapeRegions.length === 0 && typeof localStorage !== 'undefined') {
    try {
      const lsRaw = localStorage.getItem(`studyfey_hidetape_${noteId}`);
      if (lsRaw) {
        const parsed = JSON.parse(lsRaw);
        if (Array.isArray(parsed)) hideTapeRegions = parsed;
      }
    } catch {
      // ignore malformed localStorage
    }
  }

  // SM-2 flashcards & decks linked to this notebook or its MindNodes
  const linkedDeckIds = new Set<string>();
  linkedMindNodes.forEach((n) => {
    if (n.linkedDeckId) linkedDeckIds.add(n.linkedDeckId);
    (n.attachments || []).forEach((a) => {
      if (a.type === 'deck') linkedDeckIds.add(a.targetId);
    });
  });

  const matchingCards = allCards.filter(
    (c) => c.noteId === noteId || linkedDeckIds.has(c.deckId)
  );
  matchingCards.forEach((c) => linkedDeckIds.add(c.deckId));

  const matchingDecks = allDecks.filter((d) => linkedDeckIds.has(d.id));

  // Collect all offline media IDs (Markdown images/audio, canvas images/voice pins, flashcards, book voice notes)
  const referencedMediaIds = new Set<string>(extractMediaIdsFromMarkdown(note.content || ''));
  (note.canvasImages || []).forEach((img) => {
    if (img.mediaId) referencedMediaIds.add(img.mediaId);
  });
  (note.canvasVoicePins || []).forEach((pin) => {
    if (pin.mediaId) referencedMediaIds.add(pin.mediaId);
  });
  matchingCards.forEach((c) => {
    if (c.frontImageId) referencedMediaIds.add(c.frontImageId);
    if (c.backImageId) referencedMediaIds.add(c.backImageId);
    if (c.frontAudioId) referencedMediaIds.add(c.frontAudioId);
    if (c.backAudioId) referencedMediaIds.add(c.backAudioId);
  });
  (pdfReference?.voiceNotes || []).forEach((vn) => {
    if (vn.mediaId) referencedMediaIds.add(vn.mediaId);
  });

  const mediaBlobs = await serializeMediaIdsToRecords(Array.from(referencedMediaIds));

  return {
    format: 'studyfey.fey',
    kind: 'notebook',
    version: 1,
    exportedAt: new Date().toISOString(),
    notebook: {
      ...note,
      hideTapeRegions,
    },
    folder: folder || null,
    strokes: [...noteStrokes, ...feynmanStrokes],
    pdfReference,
    feynmanNodes: {
      mindNodes: linkedMindNodes,
      mindEdges: linkedMindEdges,
      sessions: linkedSessions,
    },
    hideTapeRegions,
    flashcards: {
      decks: matchingDecks,
      cards: matchingCards,
    },
    ...(mediaBlobs.length > 0 ? { mediaBlobs } : {}),
  };
}

/**
 * Restores a `.fey` JSON notebook backup cleanly into IndexedDB
 * without overwriting any existing notebooks or unrelated vault records.
 */
export async function restoreNotebookFromFey(raw: unknown): Promise<Note> {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid .fey backup file.');
  }

  const candidate = raw as Omit<Partial<FeyNotebookBackup>, 'kind'> & {
    kind?: 'notebook' | 'vault';
    notebooks?: FeyNotebookBackup[];
  };

  // Handle if user picks a vault-level .fey bundle inside the notebook importer
  if (candidate.kind === 'vault' && Array.isArray(candidate.notebooks)) {
    if (candidate.notebooks.length === 0) {
      throw new Error('This .fey vault backup contains no notebooks.');
    }
    let lastRestored: Note | null = null;
    for (const nb of candidate.notebooks) {
      lastRestored = await restoreSingleNotebookBundle(nb);
    }
    return lastRestored!;
  }

  if (!candidate.notebook || typeof candidate.notebook !== 'object') {
    throw new Error('Invalid .fey notebook backup: missing notebook payload.');
  }

  return restoreSingleNotebookBundle(candidate as FeyNotebookBackup);
}

async function restoreSingleNotebookBundle(bundle: FeyNotebookBackup): Promise<Note> {
  if (Array.isArray(bundle.mediaBlobs) && bundle.mediaBlobs.length > 0) {
    await restoreSerializedMediaRecords(bundle.mediaBlobs);
  }

  const sourceNote = bundle.notebook;
  const hideTapeRegions: HideTapeRegion[] = Array.isArray(bundle.hideTapeRegions)
    ? bundle.hideTapeRegions
    : Array.isArray(sourceNote.hideTapeRegions)
    ? sourceNote.hideTapeRegions
    : [];

  return db.transaction(
    'rw',
    [
      db.folders,
      db.notes,
      db.strokes,
      db.mindNodes,
      db.mindEdges,
      db.books,
      db.decks,
      db.cards,
      db.feynmanSessions,
    ],
    async () => {
      // 1. Resolve Folder without overwriting existing folders
      let targetFolderId: string | null = sourceNote.folderId ?? null;
      if (bundle.folder) {
        const existingFolder = await db.folders.get(bundle.folder.id);
        if (!existingFolder) {
          await db.folders.add(bundle.folder);
          targetFolderId = bundle.folder.id;
        } else {
          targetFolderId = existingFolder.id;
        }
      } else if (targetFolderId) {
        const existingFolder = await db.folders.get(targetFolderId);
        if (!existingFolder) targetFolderId = null;
      }

      // 2. Resolve PDF Reference without overwriting existing books
      let targetBookId = sourceNote.linkedBookId;
      if (bundle.pdfReference) {
        const existingBook = await db.books.get(bundle.pdfReference.id);
        if (!existingBook) {
          await db.books.add(bundle.pdfReference);
          targetBookId = bundle.pdfReference.id;
        } else {
          targetBookId = existingBook.id;
        }
      }

      // 3. Determine Note ID safely (never overwrite an existing notebook)
      const existingNote = await db.notes.get(sourceNote.id);
      const isCollision = Boolean(existingNote);
      const newNoteId = isCollision ? makeUniqueId('note') : sourceNote.id;

      const restoredNote: Note = {
        ...sourceNote,
        id: newNoteId,
        folderId: targetFolderId,
        linkedBookId: targetBookId,
        hideTapeRegions,
        title: isCollision ? `${sourceNote.title} (Restored)` : sourceNote.title,
        updatedAt: Date.now(),
      };

      await db.notes.add(restoredNote);

      // 4. Restore Feynman Sessions & remap IDs if colliding
      const sessionIdMap = new Map<string, string>();
      const sourceSessions = bundle.feynmanNodes?.sessions || [];
      for (const sess of sourceSessions) {
        const existingSess = await db.feynmanSessions.get(sess.id);
        const newSessId = existingSess || isCollision ? makeUniqueId('feynman') : sess.id;
        sessionIdMap.set(sess.id, newSessId);

        const restoredSess: FeynmanSession = {
          ...sess,
          id: newSessId,
          linkedNoteId: newNoteId,
          updatedAt: Date.now(),
        };
        await db.feynmanSessions.add(restoredSess);
      }

      // 5. Restore S-Pen Canvas Strokes (for note and Feynman scratchpads)
      const sourceStrokes = bundle.strokes || [];
      const strokesToInsert: Stroke[] = [];
      for (const stroke of sourceStrokes) {
        const existingStroke = await db.strokes.get(stroke.id);
        const newStrokeId = existingStroke || isCollision ? makeUniqueId('stroke') : stroke.id;

        let targetStrokeNoteId = newNoteId;
        if (stroke.noteId.startsWith('feynman-canvas-')) {
          const oldSessId = stroke.noteId.replace('feynman-canvas-', '');
          const mappedSessId = sessionIdMap.get(oldSessId);
          targetStrokeNoteId = mappedSessId
            ? `feynman-canvas-${mappedSessId}`
            : `feynman-canvas-${newNoteId}`;
        }

        strokesToInsert.push({
          ...stroke,
          id: newStrokeId,
          noteId: targetStrokeNoteId,
        });
      }
      if (strokesToInsert.length > 0) {
        await db.strokes.bulkAdd(strokesToInsert);
      }

      // 6. Restore Linked Decks & SM-2 Flashcard Schedules without overwriting existing decks/cards
      const deckIdMap = new Map<string, string>();
      const sourceDecks = bundle.flashcards?.decks || [];
      for (const deck of sourceDecks) {
        const existingDeck = await db.decks.get(deck.id);
        if (!existingDeck) {
          await db.decks.add(deck);
          deckIdMap.set(deck.id, deck.id);
        } else if (isCollision) {
          const newDeckId = makeUniqueId('deck');
          await db.decks.add({
            ...deck,
            id: newDeckId,
            title: `${deck.title} (Restored)`,
          });
          deckIdMap.set(deck.id, newDeckId);
        } else {
          deckIdMap.set(deck.id, existingDeck.id);
        }
      }

      const sourceCards = bundle.flashcards?.cards || [];
      const cardsToInsert: Flashcard[] = [];
      for (const card of sourceCards) {
        const existingCard = await db.cards.get(card.id);
        // If not colliding and card already exists, skip to avoid overwriting another notebook's card schedule
        if (existingCard && !isCollision) {
          continue;
        }
        const newCardId = existingCard || isCollision ? makeUniqueId('card') : card.id;
        const mappedDeckId = deckIdMap.get(card.deckId) || card.deckId;

        cardsToInsert.push({
          ...card,
          id: newCardId,
          deckId: mappedDeckId,
          noteId: newNoteId,
        });
      }
      if (cardsToInsert.length > 0) {
        await db.cards.bulkAdd(cardsToInsert);
      }

      // 7. Restore MindNodes & MindEdges linked to this notebook
      const nodeIdMap = new Map<string, string>();
      const sourceNodes = bundle.feynmanNodes?.mindNodes || [];
      for (const node of sourceNodes) {
        const existingNode = await db.mindNodes.get(node.id);
        const newNodeId = existingNode || isCollision ? makeUniqueId('node') : node.id;
        nodeIdMap.set(node.id, newNodeId);

        const restoredAttachments = Array.isArray(node.attachments)
          ? node.attachments.map((att) => {
              if (att.type === 'note' && att.targetId === sourceNote.id) {
                return { ...att, targetId: newNoteId };
              }
              if (att.type === 'deck' && deckIdMap.has(att.targetId)) {
                return { ...att, targetId: deckIdMap.get(att.targetId)! };
              }
              return att;
            })
          : undefined;

        const restoredNode: MindNode = {
          ...node,
          id: newNodeId,
          linkedNoteId: newNoteId,
          linkedDeckId: node.linkedDeckId
            ? deckIdMap.get(node.linkedDeckId) || node.linkedDeckId
            : undefined,
          ...(restoredAttachments ? { attachments: restoredAttachments } : {}),
        };
        await db.mindNodes.add(restoredNode);
      }

      const sourceEdges = bundle.feynmanNodes?.mindEdges || [];
      const edgesToInsert: MindEdge[] = [];
      for (const edge of sourceEdges) {
        const mappedSource = nodeIdMap.get(edge.source);
        const mappedTarget = nodeIdMap.get(edge.target);
        if (!mappedSource || !mappedTarget) continue;

        const existingEdge = await db.mindEdges.get(edge.id);
        const newEdgeId = existingEdge || isCollision ? makeUniqueId('edge') : edge.id;
        edgesToInsert.push({
          ...edge,
          id: newEdgeId,
          source: mappedSource,
          target: mappedTarget,
        });
      }
      if (edgesToInsert.length > 0) {
        await db.mindEdges.bulkAdd(edgesToInsert);
      }

      return restoredNote;
    }
  );
}

/**
 * Serializes the entire StudyFey vault using the unified `.fey` JSON bundle format.
 * Used by Vault Backup (Settings) and any Drive/Cloud backup integration so every
 * backup shares the exact same `.fey` schema.
 */
export async function serializeVaultToFeyBundle(): Promise<FeyVaultBackup> {
  const [
    folders,
    taskFolders,
    notes,
    strokes,
    mindNodes,
    mindEdges,
    books,
    decks,
    cards,
    tasks,
    feynmanSessions,
  ] = await Promise.all([
    db.folders.toArray(),
    db.taskFolders.toArray(),
    db.notes.toArray(),
    db.strokes.toArray(),
    db.mindNodes.toArray(),
    db.mindEdges.toArray(),
    db.books.toArray(),
    db.decks.toArray(),
    db.cards.toArray(),
    db.tasks.toArray(),
    db.feynmanSessions.toArray(),
  ]);

  const [notebooks, mediaBlobs] = await Promise.all([
    Promise.all(notes.map((note) => serializeNotebookToFey(note.id))),
    serializeAllMediaToRecords(),
  ]);

  // Also include any flashcard media blobs stored in legacy flashcardMediaDb
  const extraCardMediaIds = new Set<string>();
  const existingMediaIds = new Set(mediaBlobs.map((m) => m.id));
  cards.forEach((c) => {
    if (c.frontImageId && !existingMediaIds.has(c.frontImageId)) extraCardMediaIds.add(c.frontImageId);
    if (c.backImageId && !existingMediaIds.has(c.backImageId)) extraCardMediaIds.add(c.backImageId);
    if (c.frontAudioId && !existingMediaIds.has(c.frontAudioId)) extraCardMediaIds.add(c.frontAudioId);
    if (c.backAudioId && !existingMediaIds.has(c.backAudioId)) extraCardMediaIds.add(c.backAudioId);
  });
  const extraCardMedia =
    extraCardMediaIds.size > 0
      ? await serializeMediaIdsToRecords(Array.from(extraCardMediaIds))
      : [];
  const allMediaBlobs = [...mediaBlobs, ...extraCardMedia];

  return {
    format: 'studyfey.fey',
    kind: 'vault',
    version: 1,
    exportedAt: new Date().toISOString(),
    notebooks,
    folders,
    taskFolders,
    notes,
    strokes,
    mindNodes,
    mindEdges,
    books,
    decks,
    cards,
    tasks,
    feynmanSessions,
    ...(allMediaBlobs.length > 0 ? { mediaBlobs: allMediaBlobs } : {}),
  };
}

export function downloadFeyFile(
  data: FeyNotebookBackup | FeyVaultBackup,
  filename: string
) {
  const jsonStr = JSON.stringify(data, null, 2);
  const blob = new Blob([jsonStr], { type: 'application/octet-stream' });
  const finalName = filename.endsWith('.fey') ? filename : `${filename}.fey`;
  return saveBlobToDevice(blob, finalName);
}
