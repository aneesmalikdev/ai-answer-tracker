// The bodies of the two routes that show runs:
//
//   GET /runs        a filtered, paged list
//   GET /runs/:id    one run, with its counts per engine
//
// Both are public. The API cannot start a run: the collector does, on its
// schedule or through `pnpm collect`. So the public service never holds the
// power to spend money.
//
// Times are UTC strings as `Date.prototype.toISOString()` writes them.

import * as z from 'zod';
import { EngineRefSchema } from './metrics.ts';

const Id = z.int().positive();
const Count = z.int().nonnegative();
/** A UTC calendar date, `YYYY-MM-DD`. */
const Day = z.iso.date();
const Timestamp = z.iso.datetime();
/** A whole number that arrives as text in a query string. */
const QueryId = z.coerce.number().int().positive();

// The values of the two run columns. runs.test.ts checks at compile time that
// each list equals the one in @tracker/db.
export const RunStatusSchema = z.enum([
  'planned',
  'running',
  'done',
  'partial',
]);
export const RunTriggerSchema = z.enum(['schedule', 'manual']);

/** How many of a run's answers are in each status. Every status is present. */
export const ResponseCountsSchema = z.object({
  pending: Count,
  running: Count,
  ok: Count,
  failed: Count,
});
export type ResponseCounts = z.infer<typeof ResponseCountsSchema>;

/** The estimated cost in US dollars, from a price table. Fake answers cost 0. */
const CostUsd = z.number().nonnegative();

// --- GET /runs -----------------------------------------------------------

/** The most rows one page can hold. */
export const RUN_LIST_MAX_LIMIT = 500;

/**
 * The query string of `GET /runs`. Every filter is optional and they combine
 * with "and". Rows come newest first, by id.
 */
export const RunListQuerySchema = z.object({
  projectId: QueryId.optional(),
  status: RunStatusSchema.optional(),
  /** Inclusive UTC days of the run's slot, as in `GET /responses`. */
  from: Day.optional(),
  to: Day.optional(),
  limit: z.coerce.number().int().min(1).max(RUN_LIST_MAX_LIMIT).default(100),
  /** `nextCursor` of the page before. Leave it out for the first page. */
  cursor: QueryId.optional(),
});
export type RunListQuery = z.infer<typeof RunListQuerySchema>;

export const RunSummarySchema = z.object({
  id: Id,
  projectId: Id,
  /** The scheduled time, truncated to the hour. One run per project and slot. */
  slot: Timestamp,
  trigger: RunTriggerSchema,
  status: RunStatusSchema,
  /** How many times each prompt is asked of each engine. */
  samplesPerPrompt: z.int().positive(),
  startedAt: Timestamp.nullable(),
  finishedAt: Timestamp.nullable(),
  /** All engines together. */
  counts: ResponseCountsSchema,
  costUsd: CostUsd,
});
export type RunSummary = z.infer<typeof RunSummarySchema>;

export const RunListSchema = z.object({
  items: z.array(RunSummarySchema),
  /** How many runs match the filters, on all pages together. */
  total: Count,
  /** Send it as `cursor` to get the next page. Null on the last page. */
  nextCursor: Id.nullable(),
});
export type RunList = z.infer<typeof RunListSchema>;

// --- GET /runs/:id -------------------------------------------------------

/** One run in full: everything in the summary, split by engine. */
export const RunDetailSchema = RunSummarySchema.extend({
  /** One entry per engine the run asked, in `ENGINE_IDS` order. */
  engines: z.array(
    z.object({
      engine: EngineRefSchema,
      counts: ResponseCountsSchema,
      costUsd: CostUsd,
    }),
  ),
});
export type RunDetail = z.infer<typeof RunDetailSchema>;
