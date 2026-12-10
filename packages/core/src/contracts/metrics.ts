// The response bodies of the three metrics routes:
//
//   GET /projects/:id/metrics/visibility
//   GET /projects/:id/metrics/volatility
//   GET /projects/:id/metrics/pipeline
//
// The API validates what it sends with these schemas and the dashboard parses
// what it receives with them.
//
// One rule holds everywhere: a number never travels without its sample size.
// Every measured value is a Rate, a Mean, or a Percentiles object, and each of
// those carries `n`, the number of things it was measured on.
//
// Words used below:
// - An "answer" is a `responses` row with status `ok`.
// - A "day" is the UTC calendar date of the answer's run slot (`runs.slot`), so
//   every sample of one run falls on the same day.
// - A "group" is the set of answers of one day, one prompt, and one engine:
//   the same question asked several times that day. With one sample per run
//   the answers are hours apart, one from each of the day's runs.

import * as z from 'zod';
import { EngineIdSchema } from './engine.ts';

const Id = z.int().positive();
const Count = z.int().nonnegative();
/** A UTC calendar date, `YYYY-MM-DD`. */
const Day = z.iso.date();

/** A value exists exactly when there was something to measure. */
const hasValueOnlyWithSamples = (value: number | null, n: number) =>
  (value === null) === (n === 0);

/**
 * A share: `count` out of `n`. `value` is `count / n`, between 0 and 1, and
 * null when `n` is 0.
 */
export const RateSchema = z
  .object({
    value: z.number().min(0).max(1).nullable(),
    count: Count,
    /** The sample size: how many things could have been counted. */
    n: Count,
  })
  .refine((rate) => rate.count <= rate.n, 'count is greater than n')
  .refine(
    (rate) => hasValueOnlyWithSamples(rate.value, rate.n),
    'value must be null exactly when n is 0',
  );
export type Rate = z.infer<typeof RateSchema>;

/** A mean over `n` things. `value` is null when `n` is 0. */
export const MeanSchema = z
  .object({
    value: z.number().nullable(),
    /** The sample size: how many things were averaged. */
    n: Count,
  })
  .refine(
    (mean) => hasValueOnlyWithSamples(mean.value, mean.n),
    'value must be null exactly when n is 0',
  );
export type Mean = z.infer<typeof MeanSchema>;

/** The median and the 95th percentile of `n` measurements. Both are null when `n` is 0. */
export const PercentilesSchema = z
  .object({
    p50: z.number().nullable(),
    p95: z.number().nullable(),
    /** The sample size: how many measurements there were. */
    n: Count,
  })
  .refine(
    (p) =>
      hasValueOnlyWithSamples(p.p50, p.n) &&
      hasValueOnlyWithSamples(p.p95, p.n),
    'p50 and p95 must be null exactly when n is 0',
  );
export type Percentiles = z.infer<typeof PercentilesSchema>;

/**
 * The query string of all three routes. Both days are inclusive. Leave one out
 * for no limit on that side.
 */
export const MetricsQuerySchema = z.object({
  from: Day.optional(),
  to: Day.optional(),
});
export type MetricsQuery = z.infer<typeof MetricsQuerySchema>;

/** An engine as the dashboard names it. */
export const EngineRefSchema = z.object({
  id: EngineIdSchema,
  /** The honest display name, for example "OpenAI API, web search on". */
  label: z.string(),
  /** The model id that was requested. */
  model: z.string(),
});
export type EngineRef = z.infer<typeof EngineRefSchema>;

/** The fields every metrics response starts with. */
const common = {
  projectId: Id,
  /**
   * The first and last day that have answers inside the requested range. Both
   * are null when there are none. This is the date range the dashboard prints.
   */
  range: z.object({ firstDay: Day.nullable(), lastDay: Day.nullable() }),
  /** When the numbers were computed. Responses are cached for five minutes. */
  generatedAt: z.iso.datetime(),
  /**
   * The engines the response covers. Every `byEngine` list below has one entry
   * per engine listed here, in this order.
   */
  engines: z.array(EngineRefSchema),
};

// --- /metrics/visibility -------------------------------------------------

/** How visible one brand is in one slice of the answers. */
export const VisibilityStatsSchema = z.object({
  /**
   * Mention rate. count = answers that mention the brand; n = all answers in
   * the slice.
   */
  mentionRate: RateSchema,
  /**
   * Average position: the mean of `mentions.position`. n = answers that
   * mention the brand.
   */
  averagePosition: MeanSchema,
  /**
   * First-place share. count = answers where the brand has position 1;
   * n = answers that mention at least one tracked brand.
   */
  firstPlaceShare: RateSchema,
});
export type VisibilityStats = z.infer<typeof VisibilityStatsSchema>;

export const VisibilityResponseSchema = z.object({
  ...common,
  /**
   * Every day in the range that has answers, oldest first, with how many. The
   * x-axis of the chart, and the number that marks a thin day.
   */
  days: z.array(z.object({ day: Day, answers: Count })),
  /** One entry per brand of the project, including brands never mentioned. */
  brands: z.array(
    z.object({
      brandId: Id,
      name: z.string(),
      /** All engines, the whole range. */
      overall: VisibilityStatsSchema,
      /** The whole range, one entry per engine in `engines`: a row of the table. */
      byEngine: z.array(
        VisibilityStatsSchema.extend({ engineId: EngineIdSchema }),
      ),
      /** All engines, one entry per day in `days`: a line of the chart. */
      byDay: z.array(VisibilityStatsSchema.extend({ day: Day })),
    }),
  ),
});
export type VisibilityResponse = z.infer<typeof VisibilityResponseSchema>;

// --- /metrics/volatility -------------------------------------------------

/**
 * How much the answers to one repeated question differ. Only groups with at
 * least 2 answers count; those groups are the sample.
 */
export const VolatilityStatsSchema = z.object({
  /**
   * Disagreement rate. count = groups whose answers do not all name the same
   * first brand; n = groups with at least 2 answers. An answer that names no
   * tracked brand counts as naming "no brand", which differs from any brand.
   */
  disagreementRate: RateSchema,
  /**
   * Set similarity: for each group, the mean Jaccard similarity of the
   * mentioned-brand sets over every pair of its answers; then the mean of
   * those over the groups. 1 = always the same brands. Two answers that both
   * mention no brand count as 1. n = groups with at least 2 answers.
   */
  setSimilarity: MeanSchema,
  /** How many answers those groups hold. */
  answers: Count,
});
export type VolatilityStats = z.infer<typeof VolatilityStatsSchema>;

export const VolatilityResponseSchema = z.object({
  ...common,
  /** Every group in the range. The headline finding is `overall.disagreementRate`. */
  overall: VolatilityStatsSchema,
  /** One entry per engine in `engines`. */
  byEngine: z.array(VolatilityStatsSchema.extend({ engineId: EngineIdSchema })),
  /** One entry per prompt that has at least one group, for the link to its page. */
  byPrompt: z.array(
    VolatilityStatsSchema.extend({ promptId: Id, text: z.string() }),
  ),
});
export type VolatilityResponse = z.infer<typeof VolatilityResponseSchema>;

// --- /metrics/pipeline ---------------------------------------------------

/**
 * How the collection pipeline behaved. A "call" is a `responses` row that has
 * finished: status `ok` or `failed`.
 */
export const PipelineStatsSchema = z.object({
  /** Finished calls. The sample size of the three numbers below. */
  calls: Count,
  /** count = calls that ended `ok`; n = calls. */
  okRate: RateSchema,
  /** The mean number of `call_attempts` rows per call. n = calls. */
  attemptsPerCall: MeanSchema,
  /** count = calls that needed more than one attempt; n = calls. */
  retryRate: RateSchema,
  /** `responses.latency_ms` of the calls that ended `ok`, in milliseconds. n = those calls. */
  latencyMs: PercentilesSchema,
  /**
   * Estimated cost of 1,000 calls in US dollars: 1,000 times the mean
   * `cost_usd`. n = calls that have a cost. An estimate from a price table.
   */
  costPer1000CallsUsd: MeanSchema,
});
export type PipelineStats = z.infer<typeof PipelineStatsSchema>;

export const PipelineResponseSchema = z.object({
  ...common,
  /** All engines together. */
  overall: PipelineStatsSchema,
  /** One entry per engine in `engines`. */
  byEngine: z.array(PipelineStatsSchema.extend({ engineId: EngineIdSchema })),
  /**
   * Time from `completed_at` to `parsed_at` in milliseconds: how long an
   * answer waited for the parser. n = parsed answers.
   */
  parseDelayMs: PercentilesSchema,
});
export type PipelineResponse = z.infer<typeof PipelineResponseSchema>;
