// How the dashboard writes numbers and times. Every time is UTC, because a
// "day" in the metrics is a UTC calendar date.

import type { Rate } from '@tracker/core';

/** Shown where there is nothing to measure. */
export const NONE = '–';

const MONTHS = [
  'Jan',
  'Feb',
  'Mar',
  'Apr',
  'May',
  'Jun',
  'Jul',
  'Aug',
  'Sep',
  'Oct',
  'Nov',
  'Dec',
];

/** 0.631 → "63%". Null → "–". */
export function percent(value: number | null): string {
  return value === null ? NONE : `${Math.round(value * 100)}%`;
}

/** A rate with its sample: "63% (12 of 19)". With no sample: "– (0 of 0)". */
export function rateWithSample(rate: Rate): string {
  return `${percent(rate.value)} (${rate.count} of ${rate.n})`;
}

/** 1284 → "1,284". */
export function count(value: number): string {
  return value.toLocaleString('en-US');
}

/** "an answer" or "12 answers". */
export function plural(n: number, one: string, many = `${one}s`): string {
  return `${count(n)} ${n === 1 ? one : many}`;
}

/** A number with at most `digits` decimals: 1.333 → "1.33". Null → "–". */
export function decimal(value: number | null, digits = 2): string {
  if (value === null) return NONE;
  return value.toLocaleString('en-US', { maximumFractionDigits: digits });
}

/**
 * Milliseconds as seconds, or as minutes from two minutes up: 12840 → "12.8 s",
 * 420 → "0.4 s", 2336380 → "38.9 min". Null → "–".
 */
export function seconds(ms: number | null): string {
  if (ms === null) return NONE;
  if (ms >= 120_000) return `${(ms / 60_000).toFixed(1)} min`;
  return `${(ms / 1000).toFixed(1)} s`;
}

/** US dollars: 0.0196 → "$0.020", 23.4 → "$23.40". Null → "–". */
export function usd(value: number | null): string {
  if (value === null) return NONE;
  return `$${value.toFixed(value < 1 ? 3 : 2)}`;
}

/** "2026-12-09" → "9 Dec 2026". */
export function day(isoDay: string): string {
  const [year, month, date] = isoDay.split('-').map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]} ${year}`;
}

/** "2026-12-09T18:00:00.000Z" → "9 Dec 2026, 18:00 UTC". */
export function dateTime(iso: string): string {
  return `${day(iso.slice(0, 10))}, ${iso.slice(11, 16)} UTC`;
}

/** The days the data covers: "9 Dec 2026" or "8 Dec 2026 to 10 Dec 2026". */
export function dayRange(range: {
  firstDay: string | null;
  lastDay: string | null;
}): string | null {
  if (!range.firstDay || !range.lastDay) return null;
  if (range.firstDay === range.lastDay) return day(range.firstDay);
  return `${day(range.firstDay)} to ${day(range.lastDay)}`;
}
