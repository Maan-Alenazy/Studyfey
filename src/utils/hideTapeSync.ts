import { db } from '../db';
import type { Deck, Flashcard, HideTapeRegion } from '../types';

/**
 * Persists Hide Tape regions for a note/canvas and automatically synchronizes
 * every Hide Tape box as an occlusion flashcard in an SM-2 deck while preserving
 * existing review schedules (interval, repetition, efactor, dueDate).
 */
export async function syncHideTapeBoxesToSM2(
  noteId: string,
  regions: HideTapeRegion[]
): Promise<void> {
  const deckId = `deck-occlusion-${noteId}`;

  await db.transaction('rw', [db.notes, db.decks, db.cards], async () => {
    const note = await db.notes.get(noteId);
    if (note) {
      await db.notes.update(noteId, {
        hideTapeRegions: regions,
        updatedAt: Date.now(),
      });
    } else if (typeof localStorage !== 'undefined') {
      try {
        localStorage.setItem(`studyfey_hidetape_${noteId}`, JSON.stringify(regions));
      } catch {
        // ignore storage quota errors on secondary fallback
      }
    }

    const existingDeck = await db.decks.get(deckId);
    const existingCards = await db.cards.where('deckId').equals(deckId).toArray();
    const existingCardMap = new Map(existingCards.map((c) => [c.id, c]));

    const activeCardIds = new Set<string>();

    if (regions.length > 0) {
      const noteTitle = note?.title || 'Stylus Canvas';
      if (!existingDeck) {
        const newDeck: Deck = {
          id: deckId,
          title: `${noteTitle} — Occlusion`,
          description: 'Auto-synced Hide Tape occlusion flashcards',
          createdAt: Date.now(),
        };
        await db.decks.add(newDeck);
      } else if (note && existingDeck.title !== `${noteTitle} — Occlusion`) {
        await db.decks.update(deckId, { title: `${noteTitle} — Occlusion` });
      }

      const now = Date.now();
      for (let i = 0; i < regions.length; i++) {
        const region = regions[i];
        const cardId = `card-occlusion-${noteId}-${region.id}`;
        activeCardIds.add(cardId);

        const front = region.label
          ? `[Hide Tape #${i + 1}] ${noteTitle}: ${region.label}`
          : `[Hide Tape #${i + 1}] ${noteTitle} — Occluded Region`;
        const back = region.label
          ? `Answer: ${region.label} (${Math.round(region.width)}×${Math.round(region.height)} at ${Math.round(region.x)}, ${Math.round(region.y)})`
          : `Occluded canvas region (${Math.round(region.width)}×${Math.round(region.height)} at ${Math.round(region.x)}, ${Math.round(region.y)})`;

        const existing = existingCardMap.get(cardId);
        if (existing) {
          if (existing.front !== front || existing.back !== back || existing.noteId !== noteId) {
            await db.cards.put({
              ...existing,
              front,
              back,
              noteId,
            });
          }
        } else {
          const newCard: Flashcard = {
            id: cardId,
            deckId,
            noteId,
            front,
            back,
            interval: 1,
            repetition: 0,
            efactor: 2.5,
            dueDate: now,
          };
          await db.cards.add(newCard);
        }
      }
    }

    // Remove cards for deleted Hide Tape boxes
    const staleCardIds = existingCards
      .filter((c) => c.id.startsWith(`card-occlusion-${noteId}-`) && !activeCardIds.has(c.id))
      .map((c) => c.id);

    if (staleCardIds.length > 0) {
      await db.cards.bulkDelete(staleCardIds);
    }
  });
}

export async function loadHideTapeBoxes(noteId: string): Promise<HideTapeRegion[]> {
  const note = await db.notes.get(noteId);
  if (note && Array.isArray(note.hideTapeRegions)) {
    return note.hideTapeRegions;
  }
  if (typeof localStorage !== 'undefined') {
    try {
      const raw = localStorage.getItem(`studyfey_hidetape_${noteId}`);
      if (raw) {
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) return parsed;
      }
    } catch {
      // ignore
    }
  }
  return [];
}
