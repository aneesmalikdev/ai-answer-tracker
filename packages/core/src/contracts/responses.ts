// The bodies of the two routes that return answers:
//
//   GET /responses        a filtered, paged list
//   GET /responses/:id    one answer in full
//
// With the metrics routes, these give the dashboard everything its pages show:
// the list feeds the grid of one prompt and the "answers behind this number"
// links, and the detail feeds the page of one answer.
//
// Both routes are public, so neither returns the provider's raw payload.
// Times are UTC strings as `Date.prototype.toISOString()` writes them.

import * as z from 'zod';
import { MentionAnalysisSchema } from './analysis.ts';
import { EngineIdSchema } from './engine.ts';
import { EngineRefSchema, TimeZoneSchema } from './metrics.ts';

const Id = z.int().positive();
const Count = z.int().nonnegative();
/** A calendar date, `YYYY-MM-DD`, in the time zone of the query. */
const Day = z.iso.date();
const Timestamp = z.iso.datetime();
/** A whole number that arrives as text in a query string. */
const QueryId = z.coerce.number().int().positive();

// The values of the three status columns. responses.test.ts checks at compile
// time that each list equals the one in @tracker/db.
export const ResponseStatusSchema = z.enum([
  'pending',
  'running',
  'ok',
  'failed',
]);
export const ParseStatusSchema = z.enum(['none', 'queued', 'parsed', 'failed']);
export const AttemptOutcomeSchema = z.enum([
  'ok',
  'retryable_error',
  'permanent_error',
  'timeout',
]);

// --- GET /responses ------------------------------------------------------

/** The most rows one page can hold. */
export const RESPONSE_LIST_MAX_LIMIT = 500;

/**
 * The query string of `GET /responses`. Every filter is optional and they
 * combine with "and". Rows come newest first, by id.
 */
export const ResponseListQuerySchema = z.object({
  projectId: QueryId.optional(),
  runId: QueryId.optional(),
  promptId: QueryId.optional(),
  engineId: EngineIdSchema.optional(),
  /** Only answers that mention this brand. */
  brandId: QueryId.optional(),
  status: ResponseStatusSchema.optional(),
  /** Inclusive days by the run's slot, the same days the metrics routes use. */
  from: Day.optional(),
  to: Day.optional(),
  /** The time zone of `from` and `to`. UTC when left out. */
  tz: TimeZoneSchema.optional(),
  limit: z.coerce
    .number()
    .int()
    .min(1)
    .max(RESPONSE_LIST_MAX_LIMIT)
    .default(100),
  /** `nextCursor` of the page before. Leave it out for the first page. */
  cursor: QueryId.optional(),
});
export type ResponseListQuery = z.infer<typeof ResponseListQuerySchema>;

/** One answer as a row of a list or a cell of a grid. */
export const ResponseSummarySchema = z.object({
  id: Id,
  runId: Id,
  /**
   * The run's scheduled time. Its date in the query's time zone is the
   * answer's day in the metrics.
   */
  slot: Timestamp,
  prompt: z.object({ id: Id, text: z.string() }),
  engineId: EngineIdSchema,
  /** Which repeat of the same question this is, starting at 1. */
  sampleNo: z.int().positive(),
  status: ResponseStatusSchema,
  parseStatus: ParseStatusSchema,
  /**
   * The tracked brand at position 1. Null when the answer names no tracked
   * brand, and also while it is not parsed: read `parseStatus` to tell the two
   * apart.
   */
  firstBrand: z.object({ id: Id, name: z.string() }).nullable(),
  completedAt: Timestamp.nullable(),
  /** How long the successful attempt took, in milliseconds. */
  latencyMs: Count.nullable(),
});
export type ResponseSummary = z.infer<typeof ResponseSummarySchema>;

export const ResponseListSchema = z.object({
  items: z.array(ResponseSummarySchema),
  /**
   * How many answers match the filters, on all pages together. This is the
   * number to compare with a sample size on the dashboard.
   */
  total: Count,
  /** Send it as `cursor` to get the next page. Null on the last page. */
  nextCursor: Id.nullable(),
  /** Every engine, so a grid has all its columns even when one has no rows. */
  engines: z.array(EngineRefSchema),
});
export type ResponseList = z.infer<typeof ResponseListSchema>;

// --- GET /responses/:id --------------------------------------------------

/**
 * A `mentions` row with its brand. `name`, `aliases`, and `caseSensitive` are
 * what the parser matched on, so the page can highlight every occurrence.
 * `firstOffset` is an index into `answerText.normalize('NFKC')`.
 */
export const ResponseMentionSchema = z.object({
  brandId: Id,
  name: z.string(),
  aliases: z.array(z.string()),
  caseSensitive: z.boolean(),
  /** 1 = the first tracked brand named in the answer. */
  position: z.int().positive(),
  firstOffset: Count,
  occurrences: z.int().positive(),
  snippet: z.string(),
  /** True when one of the citations is on the brand's own domain. */
  cited: z.boolean(),
  /**
   * How the model stage read this mention: a `mention_analyses` row. Null
   * until the stage has read the answer, and when the stage is off.
   */
  reading: MentionAnalysisSchema.omit({ brandId: true }).nullable(),
});
export type ResponseMention = z.infer<typeof ResponseMentionSchema>;

/** A `citations` row: one cited source. */
export const ResponseCitationSchema = z.object({
  position: z.int().positive(),
  url: z.string(),
  domain: z.string(),
  title: z.string().nullable(),
  /** The tracked brand that owns `domain`, or null. */
  brandId: Id.nullable(),
});
export type ResponseCitation = z.infer<typeof ResponseCitationSchema>;

/** A `call_attempts` row: one try at calling the engine. */
export const CallAttemptSchema = z.object({
  attemptNo: z.int().positive(),
  startedAt: Timestamp,
  latencyMs: Count.nullable(),
  httpStatus: z.int().nullable(),
  outcome: AttemptOutcomeSchema,
  errorCode: z.string().nullable(),
});
export type CallAttempt = z.infer<typeof CallAttemptSchema>;

/** One answer in full: everything in the summary, and the fields below. */
export const ResponseDetailSchema = ResponseSummarySchema.extend({
  engine: EngineRefSchema,
  /** The answer as the provider returned it. Null unless the call succeeded. */
  answerText: z.string().nullable(),
  /** The model id the provider reported. */
  model: z.string().nullable(),
  inputTokens: Count.nullable(),
  outputTokens: Count.nullable(),
  searchCalls: Count.nullable(),
  /** In US dollars. An estimate from a price table. */
  costUsd: z.number().nonnegative().nullable(),
  /** Set when the call failed for good. */
  errorCode: z.string().nullable(),
  errorMessage: z.string().nullable(),
  /** Every try in order. More than one entry means the call was retried. */
  callAttempts: z.array(CallAttemptSchema),
  parserVersion: z.int().positive().nullable(),
  parsedAt: Timestamp.nullable(),
  /** Ordered by position. Empty until the answer is parsed. */
  mentions: z.array(ResponseMentionSchema),
  /** The cited sources, ordered by position. Empty until the answer is parsed. */
  citations: z.array(ResponseCitationSchema),
  /**
   * The model stage's record for this answer: an `analyses` row. Null while
   * the answer waits for the stage, and when the stage is off.
   */
  analysis: z
    .object({
      status: z.enum(['done', 'failed']),
      analysisVersion: z.int().positive(),
      /** The model id the provider reported. Null when the call never answered. */
      model: z.string().nullable(),
      analysedAt: Timestamp,
    })
    .nullable(),
  /**
   * Products the answer names that the project does not track, as the model
   * stage listed them, in the order they appear. Empty until it has read the answer.
   */
  otherProducts: z.array(z.string()),
});
export type ResponseDetail = z.infer<typeof ResponseDetailSchema>;
