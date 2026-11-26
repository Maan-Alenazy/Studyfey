export type SM2Rating = 'again' | 'hard' | 'good' | 'easy';

export const MIN_SM2_EFACTOR = 1.3;

export interface SM2Result {
  interval: number; // in days
  repetition: number;
  efactor: number;
  dueDate: number; // timestamp
}

export interface SM2Options {
  applyFuzz?: boolean;
  fuzzSeed?: number; // optional normalized seed in [0, 1) for deterministic preview & commit
}

function applyIntervalFuzz(interval: number, fuzzSeed?: number): number {
  if (interval <= 7) return interval;
  const maxFuzz = Math.max(1, Math.round(interval * 0.05));
  const unit =
    typeof fuzzSeed === 'number' && Number.isFinite(fuzzSeed)
      ? Math.min(0.999999, Math.max(0, fuzzSeed))
      : Math.random();
  const delta = Math.round((unit * 2 - 1) * maxFuzz);
  return Math.max(8, interval + delta);
}

export function formatSM2Interval(intervalDays: number): string {
  if (intervalDays < 1) return '< 1d';
  return `${Math.round(intervalDays)}d`;
}

export function calculateSM2(
  rating: SM2Rating,
  prevInterval: number,
  prevRepetition: number,
  prevEfactor: number,
  options: SM2Options = {}
): SM2Result {
  const { applyFuzz = true, fuzzSeed } = options;

  let quality: number;
  switch (rating) {
    case 'again':
      quality = 0;
      break;
    case 'hard':
      quality = 3; // Passing with difficulty; reduces ease factor without full reset
      break;
    case 'good':
      quality = 4;
      break;
    case 'easy':
      quality = 5;
      break;
  }

  let interval: number;
  let repetition: number;
  let efactor = Math.max(MIN_SM2_EFACTOR, prevEfactor || 2.5);

  if (quality < 3) {
    // Failure / Again / Reset
    repetition = 0;
    interval = 1;
  } else {
    // Success (Hard, Good, Easy)
    if (prevRepetition === 0) {
      interval = rating === 'easy' ? 4 : rating === 'good' ? 2 : 1;
    } else if (prevRepetition === 1) {
      interval = rating === 'easy' ? 9 : rating === 'good' ? 6 : 3;
    } else {
      const bonusMultiplier = rating === 'easy' ? 1.3 : rating === 'hard' ? 0.8 : 1.0;
      interval = Math.max(1, Math.round(prevInterval * efactor * bonusMultiplier));
    }
    repetition = prevRepetition + 1;

    if (applyFuzz && interval > 7) {
      interval = applyIntervalFuzz(interval, fuzzSeed);
    }
  }

  // Update E-Factor with strict minimum floor of 1.30
  efactor = efactor + (0.1 - (5 - quality) * (0.08 + (5 - quality) * 0.02));
  if (efactor < MIN_SM2_EFACTOR) efactor = MIN_SM2_EFACTOR;

  const oneDayMs = 24 * 60 * 60 * 1000;
  const dueDate = Date.now() + interval * oneDayMs;

  return {
    interval,
    repetition,
    efactor: Number(efactor.toFixed(2)),
    dueDate,
  };
}
