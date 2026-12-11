// What the Answers list and the page of one answer work out from the API's
// rows: the filters in the address, why a cell is empty, the facts of a call,
// and where each tracked brand is first named in the text.

import {
  ENGINE_IDS,
  ResponseStatusSchema,
  type EngineId,
  type ResponseDetail,
  type ResponseMention,
  type ResponseSummary,
} from '@tracker/core';
import { NONE, count, dateTime, day, seconds, usd } from './format.ts';
import type { Segment } from './highlight.ts';
import { toDay, toId, toOneOf, type DateRange } from './params.ts';
import { addDays } from './range.ts';

type Query = Record<string, string | string[] | undefined>;
type Status = ResponseSummary['status'];

/** The four states of a call, in the order the filter lists them. */
export const STATUSES: readonly Status[] = [
  'ok',
  'failed',
  'pending',
  'running',
];

/** The filters of the list. Each is absent when the address does not set it. */
export interface CallFilters {
  engineId?: EngineId | undefined;
  promptId?: number | undefined;
  brandId?: number | undefined;
  status?: Status | undefined;
  /** One UTC day, inside the date range of the header. */
  day?: string | undefined;
}

/**
 * The filters in the address. `engine` is read as `engineId`, so a link
 * written with either name works.
 */
export function toFilters(query: Query): CallFilters {
  return {
    engineId:
      toOneOf(query.engineId, ENGINE_IDS) ?? toOneOf(query.engine, ENGINE_IDS),
    promptId: toId(query.promptId),
    brandId: toId(query.brandId),
    status: toOneOf(query.status, ResponseStatusSchema.options),
    day: toDay(query.day),
  };
}

/**
 * Other pages link to one day's calls as a range of that single day
 * (`from` and `to` the same). The list reads such a range as its day filter
 * over the whole period, so the form shows the day and can change it.
 */
export function dayOfRange(
  range: DateRange,
  one?: string,
): { range: DateRange; day: string | undefined } {
  if (!one && range.from && range.from === range.to) {
    return { range: {}, day: range.from };
  }
  return { range, day: one };
}

/**
 * The days to ask the API for: the range, or one day of it. A day outside the
 * range gives a range that ends before it starts, which matches no call.
 */
export function narrowToDay(range: DateRange, one?: string): DateRange {
  if (!one) return range;
  return {
    from: range.from && range.from > one ? range.from : one,
    to: range.to && range.to < one ? range.to : one,
  };
}

/** Every day from `first` to `last`, oldest first; at most `max` of them, the newest. */
export function daysBetween(
  first: string | null,
  last: string | null,
  max = 366,
): string[] {
  if (!first || !last || first > last) return [];
  const days: string[] = [];
  for (let at = last; at >= first && days.length < max; at = addDays(at, -1)) {
    days.push(at);
  }
  return days.reverse();
}

/** A prompt's text for a select: cut to 60 characters. */
export function promptOption(text: string): string {
  return text.length > 60 ? `${text.slice(0, 58)}…` : text;
}

export interface ActiveFilter {
  key: keyof CallFilters;
  label: string;
}

/** The filters in force, in the order of the form, each as the words to show. */
export function activeFilters(
  filters: CallFilters,
  names: {
    engines: Record<EngineId, string>;
    prompts: Map<number, string>;
    brands: Map<number, string>;
  },
): ActiveFilter[] {
  const list: ActiveFilter[] = [];
  if (filters.engineId) {
    list.push({ key: 'engineId', label: names.engines[filters.engineId] });
  }
  if (filters.promptId !== undefined) {
    const text = names.prompts.get(filters.promptId);
    list.push({
      key: 'promptId',
      label: text ? promptOption(text) : `prompt ${filters.promptId}`,
    });
  }
  if (filters.brandId !== undefined) {
    list.push({
      key: 'brandId',
      label: names.brands.get(filters.brandId) ?? `brand ${filters.brandId}`,
    });
  }
  if (filters.status) list.push({ key: 'status', label: filters.status });
  if (filters.day) list.push({ key: 'day', label: day(filters.day) });
  return list;
}

type CallState = Pick<ResponseSummary, 'status' | 'parseStatus'>;

/**
 * Why a call has no first brand. A failed call, a call still running, an
 * answer the parser has not read or could not read, and an answer that names
 * no tracked brand are five different things.
 */
export function noBrandReason(call: CallState): string {
  if (call.status === 'failed') return 'call failed';
  if (call.status !== 'ok') return 'not answered yet';
  if (call.parseStatus === 'failed') return 'parser failed';
  if (call.parseStatus !== 'parsed') return 'not parsed yet';
  return 'no tracked brand';
}

/** Why a call has no value that only a finished answer has. */
function noAnswerReason(status: Status, failed: string, ok: string): string {
  if (status === 'failed') return failed;
  return status === 'ok' ? ok : 'not answered yet';
}

/** Why a call has no latency. */
export function noLatencyReason(status: Status): string {
  return noAnswerReason(status, 'no successful try', 'not recorded');
}

/** "top_pick" → "Top pick", "ease_of_use" → "Ease of use". */
export function words(value: string): string {
  const text = value.replace(/_/g, ' ');
  return text.charAt(0).toUpperCase() + text.slice(1);
}

/** "retryable_error" → "retryable error". */
export function outcomeLabel(outcome: string): string {
  return outcome.replace(/_/g, ' ');
}

/** "2026-12-10T06:00:12.345Z" → "06:00:12 UTC". */
export function clock(iso: string): string {
  return `${iso.slice(11, 19)} UTC`;
}

/** The address when it is an http or https one, or null: nothing else becomes a link. */
export function safeUrl(url: string): string | null {
  try {
    const { protocol } = new URL(url);
    return protocol === 'http:' || protocol === 'https:' ? url : null;
  } catch {
    return null;
  }
}

export interface MarkedSegment extends Segment {
  /** The tracked name of the brand, which can differ from the alias in the text. */
  name?: string;
  /** The brand's position, on the first place the text names it. */
  position?: number;
}

/**
 * The segments of `highlight()` with each brand's position on its first
 * occurrence: the small number the page prints after the name.
 */
export function markFirst(
  segments: Segment[],
  mentions: Pick<ResponseMention, 'brandId' | 'name' | 'position'>[],
): MarkedSegment[] {
  const byId = new Map(mentions.map((mention) => [mention.brandId, mention]));
  const seen = new Set<number>();
  return segments.map((segment) => {
    if (segment.brandId === undefined) return segment;
    const mention = byId.get(segment.brandId);
    if (!mention) return segment;
    const first = !seen.has(segment.brandId);
    seen.add(segment.brandId);
    return first
      ? { ...segment, name: mention.name, position: mention.position }
      : { ...segment, name: mention.name };
  });
}

export interface FactView {
  label: string;
  value: string;
  /** Where the value comes from, or why there is none. */
  why?: string;
}

type CallDetail = Pick<
  ResponseDetail,
  | 'engine'
  | 'model'
  | 'slot'
  | 'sampleNo'
  | 'status'
  | 'parseStatus'
  | 'completedAt'
  | 'latencyMs'
  | 'inputTokens'
  | 'outputTokens'
  | 'searchCalls'
  | 'costUsd'
  | 'parserVersion'
  | 'parsedAt'
>;

/** The facts of one call, in the order the page lists them. */
export function callFacts(call: CallDetail): FactView[] {
  const { status } = call;
  const counted = (label: string, value: number | null): FactView =>
    value === null
      ? {
          label,
          value: NONE,
          why: noAnswerReason(status, 'no answer', 'not reported'),
        }
      : { label, value: count(value) };
  const parsed = call.parsedAt !== null && call.parserVersion !== null;
  return [
    { label: 'Engine', value: call.engine.label },
    call.model
      ? { label: 'Model', value: call.model, why: 'reported by the provider' }
      : {
          label: 'Model',
          value: call.engine.model,
          why: 'requested; the provider reported none',
        },
    call.sampleNo > 1
      ? {
          label: 'Scheduled run',
          value: dateTime(call.slot),
          why: `sample ${call.sampleNo} of this run`,
        }
      : { label: 'Scheduled run', value: dateTime(call.slot) },
    call.completedAt
      ? { label: 'Completed', value: dateTime(call.completedAt) }
      : {
          label: 'Completed',
          value: NONE,
          why: noAnswerReason(status, 'the call failed', 'not recorded'),
        },
    call.latencyMs === null
      ? { label: 'Latency', value: NONE, why: noLatencyReason(status) }
      : { label: 'Latency', value: seconds(call.latencyMs) },
    counted('Input tokens', call.inputTokens),
    counted('Output tokens', call.outputTokens),
    counted('Web searches', call.searchCalls),
    call.costUsd === null
      ? {
          label: 'Estimated cost',
          value: NONE,
          why: noAnswerReason(
            status,
            'failed calls have no cost',
            'no price known',
          ),
        }
      : {
          label: 'Estimated cost',
          value: usd(call.costUsd),
          why: 'from price lists',
        },
    parsed
      ? {
          label: 'Parser',
          value: `version ${call.parserVersion}`,
          why: `read ${dateTime(call.parsedAt)}`,
        }
      : {
          label: 'Parser',
          value: NONE,
          why:
            status === 'ok' && call.parseStatus === 'failed'
              ? 'the parser stopped with an error'
              : noAnswerReason(status, 'nothing to parse', 'not parsed yet'),
        },
  ];
}

/** Which model read the answer and when, as one sentence. Null: not read. */
export function analysisLine(
  analysis: ResponseDetail['analysis'],
): string | null {
  if (!analysis) return null;
  const when = `on ${dateTime(analysis.analysedAt)} (reading version ${analysis.analysisVersion})`;
  if (analysis.status === 'failed') {
    return `The model stage tried to read this answer ${when} and failed${
      analysis.model ? `; the model was ${analysis.model}` : ''
    }.`;
  }
  return `Read by ${analysis.model ?? 'a model that did not report its id'} ${when}.`;
}
