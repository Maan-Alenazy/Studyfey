import {
  createEmptyCard,
  fsrs,
  generatorParameters,
  Rating,
  State,
  type Card,
  type FSRS,
  type Grade,
  type RecordLogItem,
} from 'ts-fsrs';
import type { Flashcard, SerializedFsrsCard } from '../types';

export { Rating, State };
export type FsrsGrade = Grade;

export interface FsrsSettings {
  desiredRetention: number; // 0.80 to 0.97 (default 0.90)
  dailyNewCardLimit: number; // 1 to 200 (default 20)
  enableFuzz: boolean;
}

export const FSRS_SETTINGS_KEY = 'studyfey_fsrs_settings_v1';
export const FSRS_SETTINGS_EVENT = 'studyfey-fsrs-settings-changed';
const FSRS_DAILY_NEW_LOG_KEY = 'studyfey_fsrs_daily_new_v1';

export const DEFAULT_FSRS_SETTINGS: FsrsSettings = {
  desiredRetention: 0.9,
  dailyNewCardLimit: 20,
  enableFuzz: true,
};

export function loadFsrsSettings(): FsrsSettings {
  if (typeof localStorage === 'undefined') {
    return { ...DEFAULT_FSRS_SETTINGS };
  }
  try {
    const raw = localStorage.getItem(FSRS_SETTINGS_KEY);
    if (!raw) return { ...DEFAULT_FSRS_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<FsrsSettings>;
    const retention =
      typeof parsed.desiredRetention === 'number' && Number.isFinite(parsed.desiredRetention)
        ? Math.min(0.97, Math.max(0.8, Number(parsed.desiredRetention.toFixed(2))))
        : DEFAULT_FSRS_SETTINGS.desiredRetention;
    const limit =
      typeof parsed.dailyNewCardLimit === 'number' && Number.isFinite(parsed.dailyNewCardLimit)
        ? Math.min(200, Math.max(1, Math.round(parsed.dailyNewCardLimit)))
        : DEFAULT_FSRS_SETTINGS.dailyNewCardLimit;
    return {
      desiredRetention: retention,
      dailyNewCardLimit: limit,
      enableFuzz:
        typeof parsed.enableFuzz === 'boolean'
          ? parsed.enableFuzz
          : DEFAULT_FSRS_SETTINGS.enableFuzz,
    };
  } catch {
    return { ...DEFAULT_FSRS_SETTINGS };
  }
}

export function saveFsrsSettings(patch: Partial<FsrsSettings>): FsrsSettings {
  const current = loadFsrsSettings();
  const next: FsrsSettings = {
    desiredRetention:
      typeof patch.desiredRetention === 'number' && Number.isFinite(patch.desiredRetention)
        ? Math.min(0.97, Math.max(0.8, Number(patch.desiredRetention.toFixed(2))))
        : current.desiredRetention,
    dailyNewCardLimit:
      typeof patch.dailyNewCardLimit === 'number' && Number.isFinite(patch.dailyNewCardLimit)
        ? Math.min(200, Math.max(1, Math.round(patch.dailyNewCardLimit)))
        : current.dailyNewCardLimit,
    enableFuzz:
      typeof patch.enableFuzz === 'boolean' ? patch.enableFuzz : current.enableFuzz,
  };
  if (typeof localStorage !== 'undefined') {
    try {
      localStorage.setItem(FSRS_SETTINGS_KEY, JSON.stringify(next));
    } catch {
      // ignore quota error
    }
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(FSRS_SETTINGS_EVENT, { detail: next }));
  }
  return next;
}

export function createFsrsScheduler(settings?: Partial<FsrsSettings>): FSRS {
  const resolved = { ...loadFsrsSettings(), ...settings };
  const params = generatorParameters({
    request_retention: resolved.desiredRetention,
    enable_fuzz: resolved.enableFuzz,
    enable_short_term: true,
  });
  return fsrs(params);
}

export function serializeFsrsCard(card: Card): SerializedFsrsCard {
  return {
    due: card.due instanceof Date ? card.due.getTime() : new Date(card.due).getTime(),
    stability: Number(card.stability || 0),
    difficulty: Number(card.difficulty || 0),
    elapsed_days: Number(card.elapsed_days || 0),
    scheduled_days: Number(card.scheduled_days || 0),
    learning_steps: Number(card.learning_steps || 0),
    reps: Number(card.reps || 0),
    lapses: Number(card.lapses || 0),
    state: Number(card.state ?? State.New),
    ...(card.last_review
      ? {
          last_review:
            card.last_review instanceof Date
              ? card.last_review.getTime()
              : new Date(card.last_review).getTime(),
        }
      : {}),
  };
}

export function createInitialFsrsState(nowMs = Date.now()): SerializedFsrsCard {
  const empty = createEmptyCard(new Date(nowMs));
  return serializeFsrsCard(empty);
}

/**
 * Safely hydrates a Flashcard into a valid ts-fsrs `Card`, seamlessly migrating
 * legacy SM-2 cards without losing their existing dueDate, repetition count, or interval.
 */
export function toFsrsCard(flashcard: Flashcard, nowMs = Date.now()): Card {
  if (flashcard.fsrs && typeof flashcard.fsrs.due === 'number') {
    const f = flashcard.fsrs;
    return {
      due: new Date(f.due),
      stability: Number.isFinite(f.stability) ? f.stability : 0,
      difficulty: Number.isFinite(f.difficulty) ? f.difficulty : 0,
      elapsed_days: Number.isFinite(f.elapsed_days) ? f.elapsed_days : 0,
      scheduled_days: Number.isFinite(f.scheduled_days) ? f.scheduled_days : 0,
      learning_steps: Number.isFinite(f.learning_steps) ? f.learning_steps : 0,
      reps: Number.isFinite(f.reps) ? f.reps : 0,
      lapses: Number.isFinite(f.lapses) ? f.lapses : 0,
      state:
        f.state === State.New ||
        f.state === State.Learning ||
        f.state === State.Review ||
        f.state === State.Relearning
          ? (f.state as State)
          : State.New,
      ...(typeof f.last_review === 'number' && Number.isFinite(f.last_review)
        ? { last_review: new Date(f.last_review) }
        : {}),
    };
  }

  // Legacy card without FSRS metadata:
  const reps = Math.max(0, Number(flashcard.repetition) || 0);
  const dueTimestamp =
    typeof flashcard.dueDate === 'number' && Number.isFinite(flashcard.dueDate)
      ? flashcard.dueDate
      : nowMs;

  if (reps === 0 && !flashcard.lastReviewed) {
    return createEmptyCard(new Date(dueTimestamp));
  }

  // Reviewed legacy SM-2 card -> preserve progress as an FSRS Review card
  const intervalDays = Math.max(1, Number(flashcard.interval) || 1);
  const ef = Math.max(1.3, Math.min(3.5, Number(flashcard.efactor) || 2.5));
  // Map SM-2 efactor (1.3..3.0) inversely to FSRS difficulty (1..10, where 2.5 -> ~5.0)
  const estimatedDifficulty = Math.min(10, Math.max(1, Number((5 + (2.5 - ef) * 3.5).toFixed(2))));
  const lastReviewMs =
    typeof flashcard.lastReviewed === 'number' && Number.isFinite(flashcard.lastReviewed)
      ? flashcard.lastReviewed
      : Math.max(0, dueTimestamp - intervalDays * 24 * 60 * 60 * 1000);
  const elapsedDays = Math.max(
    0,
    Math.round((nowMs - lastReviewMs) / (24 * 60 * 60 * 1000))
  );

  return {
    due: new Date(dueTimestamp),
    stability: Math.max(0.5, intervalDays),
    difficulty: estimatedDifficulty,
    elapsed_days: elapsedDays,
    scheduled_days: Math.round(intervalDays),
    learning_steps: 0,
    reps,
    lapses: 0,
    state: State.Review,
    last_review: new Date(lastReviewMs),
  };
}

/**
 * Ensures a Flashcard object has initialized `fsrs` metadata without mutating input.
 */
export function ensureFlashcardFsrs(flashcard: Flashcard, nowMs = Date.now()): Flashcard {
  if (flashcard.fsrs && typeof flashcard.fsrs.due === 'number') {
    return flashcard;
  }
  const hydrated = toFsrsCard(flashcard, nowMs);
  return {
    ...flashcard,
    fsrs: serializeFsrsCard(hydrated),
  };
}

export interface FsrsRatingPreviewEntry {
  grade: Grade;
  item: RecordLogItem;
  intervalLabel: string;
  dueMs: number;
}

export interface FsrsRatingPreviews {
  [Rating.Again]: FsrsRatingPreviewEntry;
  [Rating.Hard]: FsrsRatingPreviewEntry;
  [Rating.Good]: FsrsRatingPreviewEntry;
  [Rating.Easy]: FsrsRatingPreviewEntry;
}

export function formatFsrsInterval(dueMs: number, nowMs = Date.now()): string {
  const diffMs = Math.max(0, dueMs - nowMs);
  const diffMinutes = diffMs / (60 * 1000);
  const diffHours = diffMinutes / 60;
  const diffDays = diffHours / 24;

  if (diffMinutes < 1.2) return '< 1m';
  if (diffMinutes < 60) return `${Math.round(diffMinutes)}m`;
  if (diffHours < 23.5) {
    const h = Math.round(diffHours);
    return `${h}h`;
  }
  if (diffDays < 30) {
    const d = Math.max(1, Math.round(diffDays));
    return `${d}d`;
  }
  if (diffDays < 365) {
    const mo = diffDays / 30;
    return mo >= 10 ? `${Math.round(mo)}mo` : `${Number(mo.toFixed(1))}mo`;
  }
  const yr = diffDays / 365;
  return yr >= 10 ? `${Math.round(yr)}y` : `${Number(yr.toFixed(1))}y`;
}

/**
 * Generates exact ts-fsrs interval previews for all 4 grades (Again, Hard, Good, Easy)
 * using ts-fsrs's scheduler preview pipeline (`f.repeat(card, now)`).
 */
export function previewFsrsCard(
  flashcard: Flashcard,
  nowDate = new Date(),
  settings?: Partial<FsrsSettings>
): FsrsRatingPreviews {
  const scheduler = createFsrsScheduler(settings);
  const card = toFsrsCard(flashcard, nowDate.getTime());
  const preview = scheduler.repeat(card, nowDate);
  const nowMs = nowDate.getTime();

  const wrap = (grade: Grade): FsrsRatingPreviewEntry => {
    const item = preview[grade];
    const dueMs = item.card.due.getTime();
    return {
      grade,
      item,
      dueMs,
      intervalLabel: formatFsrsInterval(dueMs, nowMs),
    };
  };

  return {
    [Rating.Again]: wrap(Rating.Again),
    [Rating.Hard]: wrap(Rating.Hard),
    [Rating.Good]: wrap(Rating.Good),
    [Rating.Easy]: wrap(Rating.Easy),
  };
}

/**
 * Applies a chosen ts-fsrs grade (or precomputed RecordLogItem) and returns the updated Flashcard.
 */
export function applyFsrsRating(
  flashcard: Flashcard,
  grade: Grade,
  precomputed?: RecordLogItem,
  nowDate = new Date(),
  settings?: Partial<FsrsSettings>
): Flashcard {
  const item =
    precomputed ??
    createFsrsScheduler(settings).next(
      toFsrsCard(flashcard, nowDate.getTime()),
      nowDate,
      grade
    );
  const nextFsrs = serializeFsrsCard(item.card);
  const nowMs = nowDate.getTime();
  const approxIntervalDays =
    nextFsrs.scheduled_days > 0
      ? nextFsrs.scheduled_days
      : Math.max(0, Number(((nextFsrs.due - nowMs) / (24 * 60 * 60 * 1000)).toFixed(3)));

  return {
    ...flashcard,
    fsrs: nextFsrs,
    dueDate: nextFsrs.due,
    interval: approxIntervalDays,
    repetition: nextFsrs.reps,
    lastReviewed: nowMs,
  };
}

export function getCardFsrsState(flashcard: Flashcard): State {
  if (flashcard.fsrs) {
    return flashcard.fsrs.state as State;
  }
  return flashcard.repetition > 0 || flashcard.lastReviewed ? State.Review : State.New;
}

export function getFsrsStateLabel(state: State): string {
  switch (state) {
    case State.New:
      return 'New';
    case State.Learning:
      return 'Learning';
    case State.Review:
      return 'Review';
    case State.Relearning:
      return 'Relearning';
    default:
      return 'New';
  }
}

// ============================================================================
// Daily New Card Limit Tracking (Per-Day, Per-Deck)
// ============================================================================

function getLocalDateKey(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

interface DailyNewLog {
  dateKey: string;
  byDeck: Record<string, number>;
}

function loadDailyNewLog(): DailyNewLog {
  const today = getLocalDateKey();
  if (typeof localStorage === 'undefined') {
    return { dateKey: today, byDeck: {} };
  }
  try {
    const raw = localStorage.getItem(FSRS_DAILY_NEW_LOG_KEY);
    if (!raw) return { dateKey: today, byDeck: {} };
    const parsed = JSON.parse(raw) as DailyNewLog;
    if (!parsed || parsed.dateKey !== today || !parsed.byDeck) {
      return { dateKey: today, byDeck: {} };
    }
    return parsed;
  } catch {
    return { dateKey: today, byDeck: {} };
  }
}

export function getIntroducedNewCountToday(deckId: string): number {
  const log = loadDailyNewLog();
  return Number(log.byDeck[deckId] || 0);
}

export function recordNewCardIntroducedToday(deckId: string): void {
  if (typeof localStorage === 'undefined') return;
  const log = loadDailyNewLog();
  log.byDeck[deckId] = (log.byDeck[deckId] || 0) + 1;
  try {
    localStorage.setItem(FSRS_DAILY_NEW_LOG_KEY, JSON.stringify(log));
  } catch {
    // ignore
  }
}

export interface DeckFsrsStats {
  total: number;
  newTotal: number;
  newRemainingToday: number;
  learningCount: number;
  reviewDueCount: number;
  totalDueToday: number;
}

export function getDeckFsrsStats(
  deckCards: Flashcard[],
  deckId: string,
  settings: FsrsSettings = loadFsrsSettings(),
  nowMs = Date.now()
): DeckFsrsStats {
  let newTotal = 0;
  let learningCount = 0;
  let reviewDueCount = 0;

  for (const card of deckCards) {
    const state = getCardFsrsState(card);
    const dueMs = card.fsrs?.due ?? card.dueDate ?? nowMs;
    if (state === State.New) {
      newTotal++;
    } else if (state === State.Learning || state === State.Relearning) {
      learningCount++;
    } else if (dueMs <= nowMs) {
      reviewDueCount++;
    }
  }

  const introducedToday = getIntroducedNewCountToday(deckId);
  const remainingAllowance = Math.max(0, settings.dailyNewCardLimit - introducedToday);
  const newRemainingToday = Math.min(newTotal, remainingAllowance);
  const totalDueToday = learningCount + reviewDueCount + newRemainingToday;

  return {
    total: deckCards.length,
    newTotal,
    newRemainingToday,
    learningCount,
    reviewDueCount,
    totalDueToday,
  };
}

/**
 * Builds today's prioritized FSRS due study queue for a deck:
 * 1. Learning / Relearning cards due now (and in-progress learning steps)
 * 2. Due Review cards (oldest overdue first)
 * 3. New cards capped by the remaining Daily New Card Limit
 */
export function buildDueFsrsQueue(
  deckCards: Flashcard[],
  deckId: string,
  settings: FsrsSettings = loadFsrsSettings(),
  nowMs = Date.now()
): Flashcard[] {
  const learning: Flashcard[] = [];
  const reviewsDue: Flashcard[] = [];
  const newCards: Flashcard[] = [];

  for (const card of deckCards) {
    const state = getCardFsrsState(card);
    const dueMs = card.fsrs?.due ?? card.dueDate ?? nowMs;
    if (state === State.Learning || state === State.Relearning) {
      learning.push(card);
    } else if (state === State.Review) {
      if (dueMs <= nowMs) reviewsDue.push(card);
    } else {
      newCards.push(card);
    }
  }

  learning.sort((a, b) => (a.fsrs?.due ?? a.dueDate) - (b.fsrs?.due ?? b.dueDate));
  reviewsDue.sort((a, b) => (a.fsrs?.due ?? a.dueDate) - (b.fsrs?.due ?? b.dueDate));

  const introducedToday = getIntroducedNewCountToday(deckId);
  const newQuota = Math.max(0, settings.dailyNewCardLimit - introducedToday);

  return [...learning, ...reviewsDue, ...newCards.slice(0, newQuota)];
}

export interface ForecastDayBucket {
  dateKey: string;
  label: string;
  count: number;
  isToday: boolean;
}

/**
 * Builds a compact 7-day upcoming review forecast bar dataset (Today + next 6 days).
 */
export function build7DayForecast(
  cards: Flashcard[],
  nowDate = new Date()
): ForecastDayBucket[] {
  const startOfToday = new Date(
    nowDate.getFullYear(),
    nowDate.getMonth(),
    nowDate.getDate(),
    0,
    0,
    0,
    0
  );
  const startMs = startOfToday.getTime();
  const dayMs = 24 * 60 * 60 * 1000;

  const buckets: ForecastDayBucket[] = Array.from({ length: 7 }, (_, i) => {
    const d = new Date(startMs + i * dayMs);
    const label =
      i === 0
        ? 'Today'
        : d.toLocaleDateString(undefined, { weekday: 'short' });
    return {
      dateKey: getLocalDateKey(d),
      label,
      count: 0,
      isToday: i === 0,
    };
  });

  for (const card of cards) {
    const state = getCardFsrsState(card);
    const dueMs = card.fsrs?.due ?? card.dueDate ?? nowDate.getTime();
    if (state === State.New) {
      // Unseen new cards don't clutter future review days; count only active/scheduled reviews & learning
      continue;
    }
    if (dueMs < startMs + dayMs) {
      // Overdue + due today fall into Today bucket
      buckets[0].count += 1;
    } else {
      const offsetDays = Math.floor((dueMs - startMs) / dayMs);
      if (offsetDays >= 1 && offsetDays < 7) {
        buckets[offsetDays].count += 1;
      }
    }
  }

  return buckets;
}
