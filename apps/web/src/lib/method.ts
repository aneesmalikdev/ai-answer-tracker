// What the Method page works out for its sentences: numbers as words, a list
// of names, and which brands the daily rule added.

import type { BrandListItem } from '@tracker/core';
import { localDay } from './format.ts';

const WORDS = [
  'no',
  'one',
  'two',
  'three',
  'four',
  'five',
  'six',
  'seven',
  'eight',
  'nine',
  'ten',
];

/** A small count as a word, "four"; from 11 up as digits, "1,284". */
export function inWords(n: number): string {
  return WORDS[n] ?? n.toLocaleString('en-US');
}

/** A share as a threshold: 0.03 → "3%", 0.025 → "2.5%". */
export function shareText(share: number): string {
  return `${Number((share * 100).toFixed(1))}%`;
}

/** "A", "A and B", "A, B, and C"; past `max` names, "A, B, and 4 more". */
export function nameList(names: string[], max = 10): string {
  const shown = names.slice(0, max);
  const rest = names.length - shown.length;
  if (rest > 0) return `${shown.join(', ')}, and ${rest} more`;
  if (shown.length <= 2) return shown.join(' and ');
  return `${shown.slice(0, -1).join(', ')}, and ${shown.at(-1)}`;
}

export interface AutoAdded {
  /** Brands the rule added, on all days. */
  total: number;
  /** Brands a person added. */
  manual: number;
  /** The day, in the reader's zone, the rule first added a brand; null for never. */
  firstDay: string | null;
  /** The brands it added on that day, in the order of the list. */
  firstNames: string[];
}

/** Which brands of the list the daily rule added, and which it added first. */
export function autoAdded(
  brands: Pick<BrandListItem, 'name' | 'promotion'>[],
  zone: string,
): AutoAdded {
  const added = brands.flatMap((brand) =>
    brand.promotion
      ? [{ name: brand.name, day: localDay(brand.promotion.promotedAt, zone) }]
      : [],
  );
  const firstDay = added.map((brand) => brand.day).sort()[0] ?? null;
  return {
    total: added.length,
    manual: brands.length - added.length,
    firstDay,
    firstNames: added
      .filter((brand) => brand.day === firstDay)
      .map((brand) => brand.name),
  };
}
