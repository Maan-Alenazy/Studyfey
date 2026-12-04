import { db } from '../db';
import type { Deck, Flashcard, Folder, Note } from '../types';

export type StudyTrack = 'high_school' | 'gat' | 'university' | 'self_study';

export const ONBOARDING_DONE_KEY = 'studyfey_onboarding_completed_v1';
export const WELCOME_GUIDE_NOTE_ID = 'note-studyfey-welcome-guide';
export const QUICK_TIPS_NOTE_ID = 'note-studyfey-active-recall-tips';
export const WELCOME_DECK_ID = 'deck-studyfey-quick-start';

export interface StudyTrackOption {
  id: StudyTrack;
  emoji: string;
  label: string;
  folderName: string;
  subtitle: string;
}

export const STUDY_TRACK_OPTIONS: StudyTrackOption[] = [
  {
    id: 'high_school',
    emoji: '🎒',
    label: 'High School',
    folderName: 'High School',
    subtitle: 'Subjects, homework, summaries & exam prep',
  },
  {
    id: 'gat',
    emoji: '🎯',
    label: 'GAT / Standardized Exams',
    folderName: 'GAT & Standardized Exams',
    subtitle: 'Quantitative, verbal, practice drills & error logs',
  },
  {
    id: 'university',
    emoji: '🎓',
    label: 'University',
    folderName: 'University Courses',
    subtitle: 'Lectures, PDF readings, problem sets & finals',
  },
  {
    id: 'self_study',
    emoji: '🚀',
    label: 'Self-Study',
    folderName: 'Self-Study Vault',
    subtitle: 'Books, languages, coding & personal research',
  },
];

export function hasCompletedOnboarding(): boolean {
  try {
    return (
      typeof localStorage !== 'undefined' &&
      localStorage.getItem(ONBOARDING_DONE_KEY) === 'true'
    );
  } catch {
    return false;
  }
}

export function markOnboardingCompleted(completed = true): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (completed) {
      localStorage.setItem(ONBOARDING_DONE_KEY, 'true');
    } else {
      localStorage.removeItem(ONBOARDING_DONE_KEY);
    }
  } catch {
    // ignore storage quota issues
  }
}

/**
 * Returns true on a brand-new vault (0 notes in IndexedDB) when onboarding has not been finished or skipped.
 */
export async function shouldShowOnboarding(): Promise<boolean> {
  if (hasCompletedOnboarding()) return false;
  const noteCount = await db.notes.count();
  return noteCount === 0;
}

function buildWelcomeGuideContent(trackLabel: string): string {
  return `# Welcome to StudyFey 👋 — 60-Second Guide

Welcome to your **${trackLabel}** workspace! Everything you write, draw, or study is saved **100% offline** in your browser/device.

---

### 🗺️ Your 3-Step Study Loop

> **Step 1 ➡️ Capture Notes & PDFs**
> Write clean notes with the visual toolbar (no Markdown needed!), type \`/\` for quick blocks, or open a PDF in **Books → Split-Screen Study** to take notes side-by-side.

> **Step 2 ➡️ Turn Highlights into Active Recall**
> Highlight any sentence in a note or PDF to tap **Create Flashcard**, **Create Cloze**, or **Convert to Bullet Points** in one click.

> **Step 3 ➡️ Stress-Test in Feynman Studio**
> Open **Feynman Studio**, toggle **Test My Recall** to explain a topic from memory (typing or voice 🎙️), then click **Reveal & Compare** to spot missing key terms immediately.

---

### 🔗 Try Clicking a Wiki-Link
Connect ideas across your vault by clicking the toolbar **[[Link]]** button or typing \`[[\`:
- Open [[Active Recall Tips]] to see how spaced repetition & cloze cards work together.

---

### ✨ Quick Visual Formatting (No Code Required)
- Use the toolbar above for **Heading**, **Bold**, **Italic**, ==yellow:Highlights==, **Bullets**, and **Checklists**:
- [ ] Highlight a sentence below and click **Create Cloze**
- [ ] Try reviewing your **2 Starter Flashcards** in the **Cards** tab
- [ ] Click **Share Pack** in the top bar to share a note + deck link

---

### 🌍 Bilingual RTL & Math Ready
Write seamlessly in English, Arabic, and math equations in the same note:

التعلم النشط (Active Recall) يثبّت المعلومات في الذاكرة طويلة المدى أسرع بكثير من إعادة القراءة السلبية.

$$\\text{Retention} = \\text{Active Recall} + \\text{Spaced Repetition}$$
`;
}

function buildActiveRecallTipsContent(): string {
  return `# Active Recall Tips ⚡

This linked note shows how **[[Welcome to StudyFey 👋 — 60-Second Guide]]** connects to other notes via \`[[wiki-links]]\`.

### 3 High-Leverage Habits
1. **Cloze Deletions**: Turn key definitions into \`{{c1::fill-in-the-blank}}\` cards right from any highlighted sentence.
2. **Blank-Page Feynman Recall**: Hide your reference note in **Feynman Studio**, explain from memory, and compare against your original bolded terms.
3. **PDF Split-Screen**: Read a worksheet on the left while capturing key quotes or sketching solutions with your stylus on the right.
`;
}

export interface WelcomeSeedResult {
  folderId: string;
  welcomeNoteId: string;
  deckId: string;
}

/**
 * Creates the chosen starter folder (or default "Getting Started" when skipped),
 * seeds the visual 60-Second Welcome Guide note + linked Active Recall Tips note,
 * and adds 2 starter flashcards (1 Q&A + 1 Cloze).
 */
export async function applyOnboardingTrack(
  track: StudyTrack | null
): Promise<WelcomeSeedResult> {
  const now = Date.now();
  const chosen = STUDY_TRACK_OPTIONS.find((opt) => opt.id === track);
  const folderId = chosen ? `folder-track-${chosen.id}` : 'folder-getting-started';
  const folderName = chosen ? chosen.folderName : 'Getting Started';
  const trackLabel = chosen ? chosen.label : 'Personal Study';

  const folder: Folder = {
    id: folderId,
    name: folderName,
    parentId: null,
    createdAt: now,
  };

  const welcomeNote: Note = {
    id: WELCOME_GUIDE_NOTE_ID,
    folderId,
    title: 'Welcome to StudyFey 👋 — 60-Second Guide',
    content: buildWelcomeGuideContent(trackLabel),
    paperType: 'lined',
    canvasMode: 'infinite',
    pageCount: 1,
    pageSize: 'a4',
    pageBackground: 'dark',
    tags: ['Quick Tour', trackLabel],
    createdAt: now,
    updatedAt: now,
  };

  const tipsNote: Note = {
    id: QUICK_TIPS_NOTE_ID,
    folderId,
    title: 'Active Recall Tips',
    content: buildActiveRecallTipsContent(),
    paperType: 'grid',
    canvasMode: 'infinite',
    pageCount: 1,
    pageSize: 'a4',
    pageBackground: 'dark',
    tags: ['Active Recall', 'Guide'],
    createdAt: now - 1000,
    updatedAt: now - 1000,
  };

  const starterDeck: Deck = {
    id: WELCOME_DECK_ID,
    title: 'StudyFey Quick Start',
    description: '2 starter cards showing Q&A and Cloze active recall.',
    createdAt: now,
  };

  const starterCards: Flashcard[] = [
    {
      id: 'card-welcome-qa-1',
      deckId: WELCOME_DECK_ID,
      noteId: WELCOME_GUIDE_NOTE_ID,
      front: 'What are the 3 steps in the StudyFey learning loop?',
      back: '1. Capture Notes & PDFs\n2. Turn Highlights into Flashcards / Cloze Cards\n3. Stress-Test Understanding in Feynman Studio',
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now - 1000,
    },
    {
      id: 'card-welcome-cloze-2',
      deckId: WELCOME_DECK_ID,
      noteId: WELCOME_GUIDE_NOTE_ID,
      front:
        'Using {{c1::Active Recall}} together with spaced repetition builds much stronger long-term memory than passive rereading.',
      back: 'Active Recall\n\nUsing Active Recall together with spaced repetition builds much stronger long-term memory than passive rereading.',
      interval: 1,
      repetition: 0,
      efactor: 2.5,
      dueDate: now - 1000,
    },
  ];

  await db.transaction(
    'rw',
    [db.folders, db.notes, db.decks, db.cards],
    async () => {
      const existingFolder = await db.folders.get(folderId);
      if (!existingFolder) {
        await db.folders.put(folder);
      }
      await db.notes.put(welcomeNote);
      const existingTips = await db.notes.get(QUICK_TIPS_NOTE_ID);
      if (!existingTips) {
        await db.notes.put(tipsNote);
      }
      const existingDeck = await db.decks.get(WELCOME_DECK_ID);
      if (!existingDeck) {
        await db.decks.put(starterDeck);
        await db.cards.bulkPut(starterCards);
      }
    }
  );

  markOnboardingCompleted(true);
  return {
    folderId,
    welcomeNoteId: WELCOME_GUIDE_NOTE_ID,
    deckId: WELCOME_DECK_ID,
  };
}

/**
 * Opens the existing Welcome Guide note, or recreates it if the user deleted it.
 * Used by the "Quick Tour" sidebar button.
 */
export async function openOrCreateWelcomeGuide(): Promise<string> {
  const existing = await db.notes.get(WELCOME_GUIDE_NOTE_ID);
  if (existing) {
    return existing.id;
  }
  const result = await applyOnboardingTrack(null);
  return result.welcomeNoteId;
}
