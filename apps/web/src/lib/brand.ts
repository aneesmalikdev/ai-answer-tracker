// What the page of one brand works out before it draws.

import type { SourceKind, Strength } from '@tracker/core';
import { THIN, count } from './format.ts';

/** 1 → "1st", 2 → "2nd", 11 → "11th", 22 → "22nd". */
export function ordinal(n: number): string {
  const tens = n % 100;
  if (tens >= 11 && tens <= 13) return `${n}th`;
  const suffix = ['th', 'st', 'nd', 'rd'][n % 10] ?? 'th';
  return `${n}${suffix}`;
}

/** The strengths the model stage can name, as the page writes them. */
export const STRENGTH_LABELS: Record<Strength, string> = {
  price: 'Price',
  ease_of_use: 'Ease of use',
  features: 'Features',
  data_quality: 'Data quality',
  coverage: 'Coverage',
  integrations: 'Integrations',
  reporting: 'Reporting',
  support: 'Support',
  enterprise: 'Enterprise',
  small_teams: 'Small teams',
};

/** The kinds of cited site. */
export const KIND_LABELS: Record<SourceKind, string> = {
  tracked_brand: 'Tracked brand',
  community: 'Community',
  video: 'Video',
  reviews: 'Reviews',
  other: 'Other',
};

/** The start of every longer word of a phrase: "enterprise teams" → enter, teams. */
function stems(phrase: string): string[] {
  return phrase
    .toLowerCase()
    .split(/[^a-z]+/)
    .filter((word) => word.length > 4)
    .map((word) => word.slice(0, 5));
}

/** The most "best for" phrases shown as quotes. */
export const BEST_FOR_SHOWN = 3;

/**
 * The "best for" phrases to quote: at most three, in the order given. A
 * phrase that shares the start of a longer word with one already shown says
 * the same thing again and is left out; `repeats` counts those. The rule is
 * crude: it knows nothing of meaning.
 */
export function bestForExamples(
  phrases: string[],
  limit = BEST_FOR_SHOWN,
): { shown: string[]; repeats: number } {
  const shown: string[] = [];
  let repeats = 0;
  for (const phrase of phrases) {
    const own = stems(phrase);
    const repeat = shown.some((earlier) =>
      stems(earlier).some((stem) => own.includes(stem)),
    );
    if (repeat) repeats += 1;
    else if (shown.length < limit) shown.push(phrase);
  }
  return { shown, repeats };
}

/**
 * The notice above the prompt table when every prompt has a thin sample, or
 * null when at least one is solid. `answers` holds the answers per prompt.
 */
export function thinPromptsNote(answers: number[]): string | null {
  if (answers.length === 0) return null;
  const least = Math.min(...answers);
  const most = Math.max(...answers);
  if (most >= THIN) return null;
  const each =
    least === most
      ? `each prompt has ${count(most)} ${most === 1 ? 'answer' : 'answers'} so far`
      : `the prompts have ${count(least)} to ${count(most)} answers each so far`;
  return `Every value in this table is thin: ${each}. Read the order as provisional.`;
}
