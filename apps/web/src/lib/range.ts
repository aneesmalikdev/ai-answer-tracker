// The date range in the header: three links that write `from` and `to` into
// the address of the page the reader is on.

import { count, day, dayShort, localDay } from './format.ts';
import { toDay, type DateRange } from './params.ts';

export const RANGE_PRESETS = [
  { label: 'Whole period', days: null },
  { label: 'Last 7 days', days: 7 },
  { label: 'Last 30 days', days: 30 },
] as const;

/** Today's date in the reader's `zone`, `YYYY-MM-DD`. */
export function today(zone: string, now: Date = new Date()): string {
  return localDay(now.toISOString(), zone);
}

/** The day `n` days after `day`; before it when `n` is negative. */
export function addDays(day: string, n: number): string {
  const date = new Date(`${day}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + n);
  return date.toISOString().slice(0, 10);
}

/** The last `days` days up to and including `end`. Null means no limit. */
export function presetRange(days: number | null, end: string): DateRange {
  return days === null ? {} : { from: addDays(end, 1 - days), to: end };
}

/**
 * The address with the range set, or removed for an empty range. The other
 * parameters stay, except the page cursor: it belongs to the old range.
 */
export function withRange(
  pathname: string,
  search: string,
  range: DateRange,
): string {
  const params = new URLSearchParams(search);
  params.delete('from');
  params.delete('to');
  params.delete('cursor');
  if (range.from) params.set('from', range.from);
  if (range.to) params.set('to', range.to);
  const text = params.toString();
  return text ? `${pathname}?${text}` : pathname;
}

export interface RangeLink {
  label: string;
  href: string;
  /** This is the range the page shows now. */
  on: boolean;
}

/**
 * The three links of the control, for the page at `pathname` + `search`.
 * `end` is today in the reader's zone: the last day of the presets.
 */
export function rangeLinks(
  pathname: string,
  search: string,
  end: string,
): RangeLink[] {
  const params = new URLSearchParams(search);
  const from = toDay(params.get('from') ?? undefined);
  const to = toDay(params.get('to') ?? undefined);
  return RANGE_PRESETS.map((preset) => {
    const range = presetRange(preset.days, end);
    return {
      label: preset.label,
      href: withRange(pathname, search, range),
      on: range.from === from && range.to === to,
    };
  });
}

/** `?from=…&to=…` for a link to another page, or "" with no range. */
export function rangeQuery(search: string): string {
  const params = new URLSearchParams(search);
  const from = toDay(params.get('from') ?? undefined);
  const to = toDay(params.get('to') ?? undefined);
  return withRange('', '', { from, to });
}

/** The range in words, for the header: "5 Dec to 11 Dec 2026". "" for none. */
export function rangeLabel(search: string): string {
  const params = new URLSearchParams(search);
  const from = toDay(params.get('from') ?? undefined);
  const to = toDay(params.get('to') ?? undefined);
  if (from && to) {
    if (from === to) return day(from);
    const sameYear = from.slice(0, 4) === to.slice(0, 4);
    return `${sameYear ? dayShort(from) : day(from)} to ${day(to)}`;
  }
  if (from) return `from ${day(from)}`;
  if (to) return `to ${day(to)}`;
  return '';
}

/** "5 Dec to 11 Dec 2026", or "20 Dec 2026 to 2 Jan 2027" across a year. */
function span(from: string, to: string): string {
  if (from === to) return day(from);
  const sameYear = from.slice(0, 4) === to.slice(0, 4);
  return `${sameYear ? dayShort(from) : day(from)} to ${day(to)}`;
}

/**
 * What the header says the page covers: the days with answers inside the
 * range in the address, or in the whole period without one. `days` are the
 * days with answers, `YYYY-MM-DD`.
 */
export function coverageLabel(days: readonly string[], search: string): string {
  const params = new URLSearchParams(search);
  const from = toDay(params.get('from') ?? undefined);
  const to = toDay(params.get('to') ?? undefined);
  const inRange = days
    // `filter` makes a copy, so the sort leaves `days` alone.
    .filter((d) => (!from || d >= from) && (!to || d <= to))
    .sort();
  const first = inRange[0];
  const last = inRange.at(-1);
  if (first === undefined || last === undefined) {
    return days.length === 0 ? 'No answers yet' : 'No answers in this range';
  }
  const n = inRange.length;
  return `${span(first, last)} · ${count(n)} ${n === 1 ? 'day' : 'days'}`;
}
