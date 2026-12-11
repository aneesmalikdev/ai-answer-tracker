// What the Overview works out before it draws: the order of the brand table,
// the brands the chart highlights, the squares of the hero, a full day, and
// how far a product is from the line that makes it a tracked brand. The sort
// and the highlighted brands live in the address, so both work as plain links.

import {
  ENGINE_IDS,
  type BrandListItem,
  type EngineId,
  type PerceptionResponse,
  type VisibilityResponse,
} from '@tracker/core';
import { THIN, count } from './format.ts';
import {
  lineChart,
  type ChartDay,
  type ChartSeries,
  type LineChartView,
} from './line-chart.ts';

type QueryValue = string | string[] | undefined;

// --- The order of the brand table ----------------------------------------

/** The columns of the brand table that are not an engine. */
export const SORT_COLUMNS = [
  'brand',
  'mention',
  'position',
  'first',
  'voice',
  'top3',
  'cited',
] as const;

/** A column the table can be ordered by: one of the seven, or an engine. */
export type SortColumn = (typeof SORT_COLUMNS)[number] | EngineId;
export type SortDir = 'asc' | 'desc';

export interface Sort {
  column: SortColumn;
  dir: SortDir;
}

/** The order of the API: the most named brand first. */
export const DEFAULT_SORT: Sort = { column: 'mention', dir: 'desc' };

/** A name and a position start with the lowest; every share with the highest. */
export function firstDir(column: SortColumn): SortDir {
  return column === 'brand' || column === 'position' ? 'asc' : 'desc';
}

/** `?sort=<column>&dir=asc|desc`. Anything else is the default order. */
export function toSort(query: { sort?: QueryValue; dir?: QueryValue }): Sort {
  const columns: readonly string[] = [...SORT_COLUMNS, ...ENGINE_IDS];
  const column =
    typeof query.sort === 'string' && columns.includes(query.sort)
      ? (query.sort as SortColumn)
      : undefined;
  if (!column) return DEFAULT_SORT;
  const dir =
    query.dir === 'asc' || query.dir === 'desc' ? query.dir : firstDir(column);
  return { column, dir };
}

/** The two parameters for an address. Empty for the default order. */
export function sortQuery(sort: Sort): { sort?: string; dir?: string } {
  if (sort.column === DEFAULT_SORT.column && sort.dir === DEFAULT_SORT.dir) {
    return {};
  }
  return { sort: sort.column, dir: sort.dir };
}

/** What a click on a column heading gives: the other way round, or its first. */
export function nextSort(current: Sort, column: SortColumn): Sort {
  if (current.column !== column) return { column, dir: firstDir(column) };
  return { column, dir: current.dir === 'asc' ? 'desc' : 'asc' };
}

/** The `aria-sort` of a column heading. */
export function ariaSort(
  current: Sort,
  column: SortColumn,
): 'ascending' | 'descending' | 'none' {
  if (current.column !== column) return 'none';
  return current.dir === 'asc' ? 'ascending' : 'descending';
}

export interface SortableRow {
  /** The place in the API's order, from 1. It settles a tie. */
  place: number;
  name: string;
  /** The value of each column. Null or absent is "no data". */
  values: Partial<Record<SortColumn, number | null>>;
}

/**
 * The rows in the chosen order. A row with no data in the column comes last
 * in both directions, and rows with the same value keep their place.
 */
export function sortRows<T extends SortableRow>(rows: T[], sort: Sort): T[] {
  const sign = sort.dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    if (sort.column === 'brand') {
      const byName = a.name.localeCompare(b.name, 'en', {
        sensitivity: 'base',
      });
      return byName * sign || a.place - b.place;
    }
    const x = a.values[sort.column] ?? null;
    const y = b.values[sort.column] ?? null;
    if (x === null || y === null) {
      return x === y ? a.place - b.place : x === null ? 1 : -1;
    }
    return (x - y) * sign || a.place - b.place;
  });
}

type VisibilityBrand = VisibilityResponse['brands'][number];

/** A row of the brand table: the API's numbers and what the list adds. */
export interface BrandRow extends SortableRow {
  brandId: number;
  /** The brand's site. Null when none is known. */
  domain: string | null;
  /** The daily rule added the brand, not a person. */
  auto: boolean;
  overall: VisibilityBrand['overall'];
  byEngine: VisibilityBrand['byEngine'];
  byDay: VisibilityBrand['byDay'];
}

/**
 * The rows in the API's order, the most named brand first. A brand without a
 * site has no cited rate, whatever the API counts: a site that is not known
 * cannot be cited.
 */
export function brandRows(
  brands: VisibilityBrand[],
  list: Pick<BrandListItem, 'id' | 'domain' | 'promotion'>[],
): BrandRow[] {
  const known = new Map(list.map((item) => [item.id, item]));
  return brands.map((brand, index) => {
    const item = known.get(brand.brandId);
    const domain = item?.domain ?? null;
    const { overall } = brand;
    const values: BrandRow['values'] = {
      mention: overall.mentionRate.value,
      position: overall.averagePosition.value,
      first: overall.firstPlaceShare.value,
      voice: overall.shareOfVoice.value,
      top3: overall.topThreeRate.value,
      cited: domain ? overall.citedRate.value : null,
    };
    for (const entry of brand.byEngine) {
      values[entry.engineId] = entry.mentionRate.value;
    }
    return {
      brandId: brand.brandId,
      name: brand.name,
      place: index + 1,
      domain,
      auto: !!item?.promotion,
      overall,
      byEngine: brand.byEngine,
      byDay: brand.byDay,
      values,
    };
  });
}

// --- The brands the chart highlights -------------------------------------

/** One colour and dash per highlighted line; design.css has five. */
export const MAX_HIGHLIGHTED = 5;

/** In the address when the reader removed every brand. */
const NO_HIGHLIGHT = 'none';

/**
 * `?hl=3,1,5`: the highlighted brands in the order they were chosen, which is
 * the order of their colours. `ordered` is every brand id, the most named
 * first. Without the parameter, or with nothing usable in it, the five most
 * named.
 */
export function toHighlighted(value: QueryValue, ordered: number[]): number[] {
  const usual = ordered.slice(0, MAX_HIGHLIGHTED);
  if (typeof value !== 'string') return usual;
  if (value === NO_HIGHLIGHT) return [];
  const chosen: number[] = [];
  for (const part of value.split(',')) {
    if (!/^[1-9]\d{0,14}$/.test(part)) continue;
    const id = Number(part);
    if (ordered.includes(id) && !chosen.includes(id)) chosen.push(id);
  }
  return chosen.length ? chosen.slice(0, MAX_HIGHLIGHTED) : usual;
}

/** The parameter for an address. Undefined for the five most named. */
export function highlightQuery(
  chosen: number[],
  ordered: number[],
): string | undefined {
  if (chosen.length === 0) return NO_HIGHLIGHT;
  const usual = ordered.slice(0, MAX_HIGHLIGHTED);
  const same =
    chosen.length === usual.length && chosen.every((id, i) => id === usual[i]);
  return same ? undefined : chosen.join(',');
}

/**
 * The choice after a click on a brand: without it when it was highlighted,
 * with it at the end otherwise. Null when five are highlighted already.
 */
export function toggleHighlighted(
  chosen: number[],
  id: number,
): number[] | null {
  if (chosen.includes(id)) return chosen.filter((item) => item !== id);
  return chosen.length < MAX_HIGHLIGHTED ? [...chosen, id] : null;
}

// --- The hero ------------------------------------------------------------

/** The squares one engine may take in the hero: four rows of forty. */
export const MAX_SQUARES = 160;

/** How many groups one square stands for, so the largest row still fits. */
export function groupsPerSquare(largest: number, limit = MAX_SQUARES): number {
  return Math.max(1, Math.ceil(largest / limit));
}

/**
 * The row of squares for `count` changed groups out of `n`. With more than
 * one group per square the filled ones are rounded, but a row never reads as
 * "none changed" or "all changed" unless that is the count.
 */
export function squares(
  changed: number,
  n: number,
  per = 1,
): { on: number; total: number } {
  const total = Math.ceil(n / per);
  if (changed === 0 || total === 0) return { on: 0, total };
  let on = Math.max(1, Math.round(changed / per));
  if (changed < n && total > 1) on = Math.min(on, total - 1);
  return { on: Math.min(on, total), total };
}

const WORDS = [
  'zero',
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
  'eleven',
  'twelve',
  'thirteen',
  'fourteen',
  'fifteen',
  'sixteen',
  'seventeen',
  'eighteen',
  'nineteen',
  'twenty',
];

/** A small count as a word, "twenty"; from 21 up as figures. */
export function inWords(n: number): string {
  return WORDS[n] ?? count(n);
}

/** "a", "a and b", "a, b and c". */
export function listOf(items: string[]): string {
  if (items.length <= 1) return items.join('');
  return `${items.slice(0, -1).join(', ')} and ${items[items.length - 1]}`;
}

/**
 * The sentence under the brand table about the engines whose every number is
 * thin, or null when no engine is: "Every number in the Gemini column does:
 * that engine has 20 answers."
 */
export function thinEnginesNote(
  engines: { name: string; answers: number }[],
): string | null {
  const thin = engines.filter((engine) => engine.answers < THIN);
  if (thin.length === 0) return null;
  const names = listOf(thin.map((engine) => engine.name));
  const answers = listOf(thin.map((engine) => count(engine.answers)));
  return thin.length === 1
    ? `Every number in the ${names} column does: that engine has ${answers} answers.`
    : `Every number in the ${names} columns does: those engines have ${answers} answers.`;
}

// --- A full day ----------------------------------------------------------

/** The collector starts every 6 hours. The API does not state this. */
export const RUNS_PER_DAY = 4;

/** The answers of a day on which every prompt got an answer in every run. */
export function fullDay(prompts: number, engines: number): number {
  return prompts * engines * RUNS_PER_DAY;
}

/**
 * Whether the newest day is still being collected: it is today's date in the
 * reader's zone and has fewer answers than a full day. An older day with few
 * answers is a short day, not one in progress.
 */
export function inProgress(
  days: { day: string; answers: number }[],
  full: number,
  today: string,
): boolean {
  const last = days[days.length - 1];
  return !!last && last.day === today && last.answers < full;
}

/**
 * The line chart of rates per day. It draws the newest day as in progress
 * (hatched band, hollow points, a tag) only when `inProgress` says so.
 */
export function dayChart(
  series: ChartSeries[],
  days: ChartDay[],
  full: number,
  today: string,
): LineChartView {
  const chart = lineChart(series, days, full);
  if (inProgress(days, full, today)) return chart;
  return {
    ...chart,
    band: null,
    points: chart.points.map((point) => ({
      ...point,
      className: point.className.replace(/ ho$/, ''),
    })),
    labels: chart.labels.map((label) => ({ ...label, tag: '' })),
  };
}

// --- The line that makes a product a tracked brand -----------------------

export interface LineDistance {
  /** The rule's window holds no count for the product. */
  none: boolean;
  /** At the line or over it. */
  over: boolean;
  /** The fill of the bar, whose middle is the line: a CSS width. */
  width: string;
  /** "3 short", "at the line", "+6 over the line". */
  text: string;
}

/**
 * How far a product is from the line. `answers` is its count in the rule's
 * window, or null; `line` is the count a product needs.
 */
export function lineDistance(
  answers: number | null,
  line: number,
): LineDistance {
  if (answers === null || line <= 0) {
    return { none: true, over: false, width: '0%', text: '' };
  }
  const distance = answers - line;
  return {
    none: false,
    over: distance >= 0,
    width: `${(Math.min(answers / (2 * line), 1) * 100).toFixed(1)}%`,
    text:
      distance > 0
        ? `+${count(distance)} over the line`
        : distance === 0
          ? 'at the line'
          : `${count(-distance)} short`,
  };
}

type NextRun = PerceptionResponse['others'][number]['nextRun'];

/**
 * What the next daily run does with a product at or over the line, in words.
 * Null under the line. `maxPerRun` is how many products one run adds.
 */
export function nextRunText(
  nextRun: NextRun,
  maxPerRun: number,
): string | null {
  if (nextRun === null) return null;
  const by = nextRun.by ?? 'another name';
  switch (nextRun.outcome) {
    case 'added':
      return 'the next daily run adds it';
    case 'held':
      return `waits for a later run: a run adds at most ${count(maxPerRun)}, the most named first`;
    case 'brand':
      return `left for a person: the name shares words with the tracked brand ${by}`;
    case 'product':
      return `left for a person: the name shares words with ${by}, which the rule takes first`;
    case 'ignored':
      return `left for a person: the name shares words with the ignored name ${by}`;
    case 'common-word':
      return 'left for a person: the answers use the name as an ordinary word far more often than as a product';
  }
}
