import { db } from './index';

export const SAMPLES_CLEARED_KEY = 'studyfey_samples_cleared';

export const SAMPLE_DATA_IDS = {
  folders: ['folder-physics-math'],
  notes: ['note-welcome'],
  mindNodes: ['node-quantum', 'node-wavefunction', 'node-schrodinger', 'node-uncertainty'],
  mindEdges: ['edge-1', 'edge-2', 'edge-3', 'edge-4'],
  decks: ['deck-calculus-algebra'],
  cards: ['card-1', 'card-2', 'card-3', 'card-4', 'card-5'],
  feynmanSessions: ['feynman-doppler'],
  tasks: ['task-1', 'task-2', 'task-3', 'task-4'],
  books: ['book-primer'],
} as const;

export function hasUserClearedSamples(): boolean {
  try {
    return typeof localStorage !== 'undefined' && localStorage.getItem(SAMPLES_CLEARED_KEY) === 'true';
  } catch {
    return false;
  }
}

export function markSamplesCleared(cleared: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (cleared) {
      localStorage.setItem(SAMPLES_CLEARED_KEY, 'true');
    } else {
      localStorage.removeItem(SAMPLES_CLEARED_KEY);
    }
  } catch {
    // ignore storage quota errors
  }
}

/**
 * Deletes only the built-in starter sample notes, folders, mind maps, flashcards,
 * decks, books, tasks, and Feynman sessions — leaving all user-created or imported data untouched.
 */
export async function deleteAllSampleData(): Promise<{ deletedCount: number }> {
  let deletedCount = 0;

  await db.transaction(
    'rw',
    [
      db.folders,
      db.notes,
      db.strokes,
      db.mindNodes,
      db.mindEdges,
      db.decks,
      db.cards,
      db.feynmanSessions,
      db.tasks,
      db.books,
    ],
    async () => {
      const sampleStrokeNoteIds = [
        ...SAMPLE_DATA_IDS.notes,
        ...SAMPLE_DATA_IDS.feynmanSessions.map((id) => `feynman-canvas-${id}`),
      ];

      const existingFolders = await db.folders.bulkGet([...SAMPLE_DATA_IDS.folders]);
      const existingNotes = await db.notes.bulkGet([...SAMPLE_DATA_IDS.notes]);
      const existingNodes = await db.mindNodes.bulkGet([...SAMPLE_DATA_IDS.mindNodes]);
      const existingEdges = await db.mindEdges.bulkGet([...SAMPLE_DATA_IDS.mindEdges]);
      const existingDecks = await db.decks.bulkGet([...SAMPLE_DATA_IDS.decks]);
      const existingCards = await db.cards.bulkGet([...SAMPLE_DATA_IDS.cards]);
      const existingSessions = await db.feynmanSessions.bulkGet([...SAMPLE_DATA_IDS.feynmanSessions]);
      const existingTasks = await db.tasks.bulkGet([...SAMPLE_DATA_IDS.tasks]);
      const existingBooks = await db.books.bulkGet([...SAMPLE_DATA_IDS.books]);
      const sampleStrokesCount = await db.strokes.where('noteId').anyOf(sampleStrokeNoteIds).count();

      deletedCount =
        existingFolders.filter(Boolean).length +
        existingNotes.filter(Boolean).length +
        existingNodes.filter(Boolean).length +
        existingEdges.filter(Boolean).length +
        existingDecks.filter(Boolean).length +
        existingCards.filter(Boolean).length +
        existingSessions.filter(Boolean).length +
        existingTasks.filter(Boolean).length +
        existingBooks.filter(Boolean).length +
        sampleStrokesCount;

      await db.folders.bulkDelete([...SAMPLE_DATA_IDS.folders]);
      await db.notes.bulkDelete([...SAMPLE_DATA_IDS.notes]);
      await db.strokes.where('noteId').anyOf(sampleStrokeNoteIds).delete();
      await db.mindNodes.bulkDelete([...SAMPLE_DATA_IDS.mindNodes]);
      await db.mindEdges.bulkDelete([...SAMPLE_DATA_IDS.mindEdges]);
      await db.decks.bulkDelete([...SAMPLE_DATA_IDS.decks]);
      await db.cards.bulkDelete([...SAMPLE_DATA_IDS.cards]);
      await db.feynmanSessions.bulkDelete([...SAMPLE_DATA_IDS.feynmanSessions]);
      await db.tasks.bulkDelete([...SAMPLE_DATA_IDS.tasks]);
      await db.books.bulkDelete([...SAMPLE_DATA_IDS.books]);
    }
  );

  markSamplesCleared(true);
  return { deletedCount };
}

export async function seedDatabaseIfEmpty(options?: { force?: boolean }) {
  // Fresh vaults are initialized via the 1-question Onboarding card (src/services/welcomeSeed.ts).
  // Only seed on explicit user request (e.g. "Restore Quick-Start Guide" from Settings).
  if (!options?.force) {
    return;
  }

  markSamplesCleared(false);
  const { applyOnboardingTrack } = await import('../services/welcomeSeed');
  await applyOnboardingTrack(null);
}

