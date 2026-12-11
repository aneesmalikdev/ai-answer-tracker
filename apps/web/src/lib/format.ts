// How the dashboard writes numbers and times. Every time is UTC, because a
// "day" in the metrics is a UTC calendar date.

import type { Mean, Rate } from '@tracker/core';

/** Shown where there is nothing to measure. */
export const NONE = '–';

/** A value measured on fewer things than this is marked as a thin sample. */
export const THIN = 30;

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

/**
 * A share as a percentage: 0.631 → "63%". Under 10% it keeps one decimal,
 * 0.034 → "3.4%", so a small share does not round to nothing; a real zero
 * stays "0%". Null → "–".
 */
export function percent(value: number | null | undefined): string {
  if (value === null || value === undefined) return NONE;
  const share = value * 100;
  const text = share > 0 && share < 9.95 ? share.toFixed(1) : Math.round(share);
  return `${text}%`;
}

/** A rate with its sample: "63% (12 of 19)". With no sample: "– (0 of 0)". */
export function rateWithSample(rate: Rate): string {
  return `${percent(rate.value)} (${rate.count} of ${rate.n})`;
}

/** 1284 → "1,284". Null → "–". */
export function count(value: number | null | undefined): string {
  if (value === null || value === undefined) return NONE;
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
 * Milliseconds as seconds, as minutes from two minutes up, and as hours from
 * two hours up: 420 → "0.4 s", 2336380 → "38.9 min", 9000000 → "2.5 h".
 * Null → "–".
 */
export function seconds(ms: number | null | undefined): string {
  if (ms === null || ms === undefined) return NONE;
  const s = ms / 1000;
  if (s < 120) return `${s.toFixed(1)} s`;
  if (s < 7200) return `${(s / 60).toFixed(1)} min`;
  return `${(s / 3600).toFixed(1)} h`;
}

/** US dollars: 0.0196 → "$0.020", 23.4 → "$23.40". Null → "–". */
export function usd(value: number | null | undefined): string {
  if (value === null || value === undefined) return NONE;
  return `$${value.toFixed(value < 1 ? 3 : 2)}`;
}

/** "2026-12-09" → "9 Dec". Takes a day or a full timestamp. */
export function dayShort(iso: string): string {
  const [, month, date] = iso.slice(0, 10).split('-').map(Number);
  return `${date} ${MONTHS[(month ?? 1) - 1]}`;
}

/** "2026-12-09" → "9 Dec 2026". Takes a day or a full timestamp. */
export function day(iso: string): string {
  return `${dayShort(iso)} ${iso.slice(0, 4)}`;
}

/** "2026-12-09T18:00:00.000Z" → "18:00 UTC". */
export function time(iso: string): string {
  return `${iso.slice(11, 16)} UTC`;
}

/** "2026-12-09T18:00:00.000Z" → "9 Dec 2026, 18:00 UTC". Null → "–". */
export function dateTime(iso: string | null | undefined): string {
  return iso ? `${day(iso)}, ${time(iso)}` : NONE;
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

/**
 * What a cell prints for one measured value. `className` goes on the element
 * around the value and the sample line: design.css styles `.thin`, `.tq`, and
 * `.nd` from there.
 */
export interface ValueView {
  /** The figure, or "–" when nothing was measured. */
  value: string;
  /** The line under it: the sample, or the reason there is no figure. */
  sample: string;
  /**
   * "nd" for no data, "thin" for a sample under THIN (ring, amber label,
   * regular weight), "tq" for the quiet form of thin (regular weight only, for
   * a block that says once that all of it is thin), otherwise "".
   */
  className: '' | 'thin' | 'tq' | 'nd';
  /** The number to sort by. No data sorts last: -1, or 99 with `low`. */
  sort: number;
  /** The sample size. */
  n: number;
}

export interface RateView extends ValueView {
  /** The count alone, for a column whose header states the shared sample. */
  count: string;
  /** The share as a CSS width, for a bar: "63.2%". */
  width: string;
  href: string;
}

interface ViewOptions {
  /** Why there is no figure. Default: "no data". */
  why?: string;
  /** The sample line, in place of the default. "" leaves it empty. */
  sample?: string;
  /** Use the quiet form of thin. */
  quiet?: boolean;
}

/** A rate as a cell prints it: "79%" over "202 / 256". */
export function rate(
  value: Rate | null | undefined,
  options: ViewOptions & { href?: string } = {},
): RateView {
  const none = !value || !value.n || value.value === null;
  const thin = !none && value.n < THIN;
  return {
    value: none ? NONE : percent(value.value),
    sample: none
      ? (options.why ?? 'no data')
      : (options.sample ?? `${count(value.count)} / ${count(value.n)}`),
    count: none ? '' : count(value.count),
    className: none ? 'nd' : thin ? (options.quiet ? 'tq' : 'thin') : '',
    width: none ? '0%' : `${((value.value ?? 0) * 100).toFixed(1)}%`,
    sort: none ? -1 : (value.value ?? 0),
    n: value?.n ?? 0,
    href: options.href ?? '',
  };
}

/** A mean as a cell prints it: "2.34" over "n 256". */
export function mean(
  value: Mean | null | undefined,
  options: ViewOptions & {
    /** Decimals. Default 1. */
    digits?: number;
    /** Writes the figure, in place of the decimals: `usd`, for example. */
    format?: (value: number) => string;
    /** Lower is better, so no data sorts after every value. */
    low?: boolean;
  } = {},
): ValueView {
  const none = !value || !value.n || value.value === null;
  const thin = !none && value.n < THIN;
  const figure = value?.value ?? 0;
  return {
    value: none
      ? NONE
      : options.format
        ? options.format(figure)
        : figure.toFixed(options.digits ?? 1),
    sample: none
      ? (options.why ?? 'no data')
      : (options.sample ?? `n ${count(value.n)}`),
    className: none ? 'nd' : thin ? (options.quiet ? 'tq' : 'thin') : '',
    sort: none ? (options.low ? 99 : -1) : figure,
    n: value?.n ?? 0,
  };
}
