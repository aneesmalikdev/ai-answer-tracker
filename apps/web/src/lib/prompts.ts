// What the two prompt pages work out from the API's numbers: the sample sizes
// the matrix rests on, the cell of the first-brand grid, and the grid's rows.

import type { EngineId, PromptCell, ResponseSummary } from '@tracker/core';
import { THIN, count, day, localDay, plural } from './format.ts';

/** The smallest and the largest of some sample sizes. */
export interface SampleRange {
  min: number;
  max: number;
}

/** Null for an empty list. */
export function sampleRange(values: number[]): SampleRange | null {
  if (values.length === 0) return null;
  return { min: Math.min(...values), max: Math.max(...values) };
}

/** "15" when all are the same, otherwise "4 to 15". */
export function between(range: SampleRange): string {
  return range.min === range.max
    ? count(range.min)
    : `${count(range.min)} to ${count(range.max)}`;
}

/** A range with what it counts: "4 to 15 answers", "1 answer". */
export function amount(range: SampleRange, one: string): string {
  return `${between(range)} ${range.max === 1 ? one : `${one}s`}`;
}

/**
 * How thin a block of values is, from their sample sizes: "all" gets one
 * notice above the block, "some" a mark on each thin value, "none" nothing.
 * Samples of 0 are no data and do not count.
 */
export function thinness(samples: number[]): 'all' | 'some' | 'none' {
  const measured = samples.filter((n) => n > 0);
  const thin = measured.filter((n) => n < THIN).length;
  if (thin === 0) return 'none';
  return thin === measured.length ? 'all' : 'some';
}

/**
 * The number a prompt is shown with: its place in the project's list,
 * starting at 1. The list comes in the order the prompts were added.
 */
export function promptNumbers(prompts: { id: number }[]): Map<number, number> {
  return new Map(prompts.map((prompt, index) => [prompt.id, index + 1]));
}

/**
 * Whether the engines that answered a prompt have different most named
 * brands. "No brand named" counts as one more answer, different from any brand.
 */
export function enginesDiffer(
  byEngine: { answers: number; leaderBrandId: number | null }[],
): boolean {
  const leaders = byEngine
    .filter((cell) => cell.answers > 0)
    .map((cell) => cell.leaderBrandId);
  return new Set(leaders).size > 1;
}

/** How many of a prompt's first brands get a tint in its grid. */
export const TINTS = 5;

/**
 * The brands a prompt's answers named first, the most often first. Brands
 * with the same count keep the order of the cells: the most mentioned first.
 */
export function firstBrands(
  cells: Pick<PromptCell, 'brandId' | 'firstPlace'>[],
): { brandId: number; times: number }[] {
  return cells
    .filter((cell) => cell.firstPlace > 0)
    .map((cell) => ({ brandId: cell.brandId, times: cell.firstPlace }))
    .sort((a, b) => b.times - a.times);
}

/** 1 to 5 for one of the five most often first brands, otherwise 0. */
export function tintOf(order: { brandId: number }[], brandId: number): number {
  const place = order.findIndex((item) => item.brandId === brandId) + 1;
  return place > TINTS ? 0 : place;
}

/** What a cell of the grid says when it does not name a brand. */
export type EmptyCell =
  'failed' | 'waiting' | 'unparsed' | 'parser_failed' | 'no_brand';

/** A brand, or which of the five reasons there is none. */
export function cellKind(
  answer: Pick<ResponseSummary, 'status' | 'parseStatus' | 'firstBrand'>,
): 'brand' | EmptyCell {
  if (answer.status === 'failed') return 'failed';
  if (answer.status !== 'ok') return 'waiting';
  if (answer.parseStatus === 'failed') return 'parser_failed';
  if (answer.parseStatus !== 'parsed') return 'unparsed';
  return answer.firstBrand ? 'brand' : 'no_brand';
}

/** The five empty cells in the order the page explains them. */
export const EMPTY_CELLS: {
  kind: EmptyCell;
  mark: string;
  label: string;
  /** The classes of the cell in design.css. */
  className: string;
  meaning: string;
}[] = [
  {
    kind: 'failed',
    mark: '✕',
    label: 'Call failed',
    className: 'gc gx gf',
    meaning: 'The engine returned an error after every retry.',
  },
  {
    kind: 'waiting',
    mark: '○',
    label: 'Not answered yet',
    className: 'gc gx gp',
    meaning: 'The run is scheduled or in progress.',
  },
  {
    kind: 'unparsed',
    mark: '◐',
    label: 'Not parsed yet',
    className: 'gc gx gp',
    meaning: 'The answer is stored; the parser has not read it.',
  },
  {
    kind: 'parser_failed',
    mark: '!',
    label: 'Parser failed',
    className: 'gc gx gf',
    meaning: 'The answer is stored; the parser stopped with an error.',
  },
  {
    kind: 'no_brand',
    mark: '∅',
    label: 'No tracked brand',
    className: 'gc gx',
    meaning: 'The answer was read and names none of the tracked brands.',
  },
];

/** One row of the grid: one run (and sample), one call per engine. */
export interface GridRun {
  key: string;
  /** The run's scheduled time. */
  slot: string;
  sampleNo: number;
  cells: Partial<Record<EngineId, ResponseSummary>>;
}

/** The runs of one day in the reader's zone. */
export interface GridDay {
  day: string;
  runs: GridRun[];
}

/**
 * The calls of one prompt as rows by day in `zone`, the newest day and run
 * first.
 */
export function gridDays(items: ResponseSummary[], zone: string): GridDay[] {
  const runs = new Map<string, GridRun>();
  for (const item of items) {
    const key = `${item.runId}|${item.sampleNo}`;
    const run = runs.get(key) ?? {
      key,
      slot: item.slot,
      sampleNo: item.sampleNo,
      cells: {},
    };
    run.cells[item.engineId] = item;
    runs.set(key, run);
  }
  const sorted = [...runs.values()].sort(
    (a, b) =>
      (a.slot < b.slot ? 1 : a.slot > b.slot ? -1 : 0) ||
      a.sampleNo - b.sampleNo,
  );
  const days: GridDay[] = [];
  for (const run of sorted) {
    const day = localDay(run.slot, zone);
    const last = days.at(-1);
    if (last && last.day === day) last.runs.push(run);
    else days.push({ day, runs: [run] });
  }
  return days;
}

/** How many days of runs one page of the grid shows. */
export const GRID_DAYS = 10;

/**
 * The days one page of the grid shows, and the day whose earlier runs the
 * "older runs" link opens (null when nothing is older).
 *
 * `cut` says the list of calls ended at its size limit. The oldest day may
 * then lack some of its runs, so it is left for the next page.
 */
export function gridPage(
  days: GridDay[],
  cut: boolean,
  limit: number = GRID_DAYS,
): { shown: GridDay[]; olderThan: string | null } {
  const whole = cut && days.length > 1 ? days.slice(0, -1) : days;
  const shown = whole.slice(0, limit);
  const last = shown.at(-1);
  const more = cut || days.length > shown.length;
  return { shown, olderThan: more && last ? last.day : null };
}

/** Which runs a page of the grid shows, as a sentence under it. */
export function shownRuns(page: {
  /** Days on this page. */
  days: number;
  /** The page shows the runs before this day. */
  before?: string | undefined;
  /** Older runs exist. */
  older: boolean;
  /** The header narrows the page to a date range. */
  ranged: boolean;
}): string {
  if (page.older) {
    return page.before
      ? `These are the runs of the ${plural(page.days, 'day')} before ${day(page.before)}.`
      : `These are the runs of the newest ${plural(page.days, 'day')}.`;
  }
  if (page.before)
    return `These are the oldest runs, before ${day(page.before)}.`;
  return `These are all runs ${page.ranged ? 'in this date range' : 'so far'}. Older runs appear as a link here once there are more than ${GRID_DAYS} days.`;
}
