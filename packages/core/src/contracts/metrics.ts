// The response bodies of the metrics routes:
//
//   GET /projects/:id/metrics/visibility
//   GET /projects/:id/metrics/volatility
//   GET /projects/:id/metrics/pipeline
//   GET /projects/:id/metrics/prompts
//   GET /projects/:id/metrics/engines
//   GET /projects/:id/metrics/sources
//   GET /projects/:id/metrics/comentions
//   GET /projects/:id/metrics/brands/:brandId
//   GET /projects/:id/metrics/perception
//
// The API validates what it sends with these schemas and the dashboard parses
// what it receives with them.
//
// One rule holds everywhere: a number never travels without its sample size.
// Every measured value is a Rate, a Mean, or a Percentiles object, and each of
// those carries `n`, the number of things it was measured on.
//
// Words used below:
// - An "answer" is a `responses` row with status `ok` that the parser has read
//   (`parse_status` is `parsed`). A row still waiting for the parser, or one
//   it failed on, is not counted as an answer.
// - A "day" is the calendar date of the answer's run slot (`runs.slot`) in the
//   query's time zone, `tz`, which is UTC when the query names none. Every
//   sample of one run falls on the same day.
// - A "group" is the set of answers of one day, one prompt, and one engine:
//   the same question asked several times that day. With one sample per run
//   the answers are hours apart, one from each of the day's runs.

import * as z from 'zod';
import { StrengthSchema } from './analysis.ts';
import { EngineIdSchema } from './engine.ts';

const Id = z.int().positive();
const Count = z.int().nonnegative();
/** A calendar date, `YYYY-MM-DD`, in the time zone of the query. */
const Day = z.iso.date();

/** Whether JavaScript's Intl knows `name` as a time zone. */
function isKnownZone(name: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: name });
    return true;
  } catch {
    return false;
  }
}

/**
 * A time zone by its IANA name, as a browser reports it: "Asia/Dubai", "UTC".
 * It must start with a letter, so an offset such as "+04:00" is refused:
 * PostgreSQL would read its sign the other way round.
 */
export const TimeZoneSchema = z
  .string()
  .max(64)
  .regex(/^[A-Za-z][A-Za-z0-9_+-]*(?:\/[A-Za-z0-9_+-]+)*$/, 'not a zone name')
  .refine(isKnownZone, 'not a known time zone');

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
 * The query string of every metrics route. Both days are inclusive. Leave one
 * out for no limit on that side.
 */
export const MetricsQuerySchema = z.object({
  from: Day.optional(),
  to: Day.optional(),
  /**
   * The time zone the days are counted in: `from`, `to`, and every day of the
   * response. UTC when left out.
   */
  tz: TimeZoneSchema.optional(),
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
   * On /metrics/pipeline, which counts calls, they are the first and last day
   * that have a finished call.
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
  /**
   * Share of voice. count = answers that mention the brand; n = the mentions
   * of all tracked brands in the slice. An answer that names three brands adds
   * three to n, so the shares of all brands add up to 1.
   */
  shareOfVoice: RateSchema,
  /**
   * Top-three rate. count = answers where the brand's position is 3 or
   * better; n = answers that mention the brand.
   */
  topThreeRate: RateSchema,
  /**
   * Cited rate. count = answers that mention the brand and also cite a page
   * on the brand's own domain (`mentions.cited`); n = answers that mention
   * the brand.
   */
  citedRate: RateSchema,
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
   * Time from `completed_at` to the first time the parser read the answer,
   * in milliseconds: how long an answer waited for the parser. `parsed_at`
   * moves when an answer is parsed again for a new brand, so it is not used.
   * n = parsed answers.
   */
  parseDelayMs: PercentilesSchema,
});
export type PipelineResponse = z.infer<typeof PipelineResponseSchema>;

// --- /metrics/prompts ----------------------------------------------------

/** A brand as the lists below name it. */
export const BrandRefSchema = z.object({ brandId: Id, name: z.string() });
export type BrandRef = z.infer<typeof BrandRefSchema>;

/** One brand in the answers to one prompt. */
export const PromptCellSchema = z.object({
  brandId: Id,
  /** count = answers to the prompt that mention the brand; n = answers to the prompt. */
  mentionRate: RateSchema,
  /** The mean of `mentions.position`. n = answers to the prompt that mention the brand. */
  averagePosition: MeanSchema,
  /** Answers to the prompt where the brand has position 1. */
  firstPlace: Count,
});
export type PromptCell = z.infer<typeof PromptCellSchema>;

/**
 * The brand × prompt matrix. A prompt's "leader" is the brand named in the
 * most of its answers. Two brands with the same count: the one with the lower
 * average position leads, then the one whose name sorts first. A prompt whose
 * answers name no tracked brand has no leader.
 */
export const PromptsResponseSchema = z.object({
  ...common,
  /**
   * Every brand of the project, the most mentioned first, in the order of
   * `/metrics/visibility`. The columns of the matrix.
   */
  brands: z.array(BrandRefSchema),
  /** Every prompt that has answers in the range, by prompt id. The rows. */
  prompts: z.array(
    z.object({
      promptId: Id,
      text: z.string(),
      /** Answers to the prompt, all engines. */
      answers: Count,
      /** The mean number of tracked brands an answer names. n = answers. */
      brandsPerAnswer: MeanSchema,
      leader: BrandRefSchema.extend({ mentionRate: RateSchema }).nullable(),
      /** One entry per brand in `brands`, in that order. */
      cells: z.array(PromptCellSchema),
      /**
       * One entry per engine in `engines`: its answers to the prompt, and the
       * leader among those answers alone.
       */
      byEngine: z.array(
        z.object({
          engineId: EngineIdSchema,
          answers: Count,
          leaderBrandId: Id.nullable(),
        }),
      ),
    }),
  ),
});
export type PromptsResponse = z.infer<typeof PromptsResponseSchema>;

// --- /metrics/engines ----------------------------------------------------

/** What one engine's answers look like. */
export const EngineProfileSchema = z.object({
  engineId: EngineIdSchema,
  answers: Count,
  /** The mean number of tracked brands an answer names. n = answers. */
  brandsPerAnswer: MeanSchema,
  /** The mean number of cited sources per answer. n = answers. */
  citationsPerAnswer: MeanSchema,
  /** count = answers with at least one citation; n = answers. */
  citedAnswerRate: RateSchema,
  /**
   * count = citations on a tracked brand's own domain; n = all citations of
   * the engine's answers.
   */
  ownSiteCitationRate: RateSchema,
  /** The mean length of `answer_text` in characters. n = answers. */
  answerLength: MeanSchema,
  /** The mean of `search_calls`. n = answers that report a search count. */
  searchCalls: MeanSchema,
});
export type EngineProfile = z.infer<typeof EngineProfileSchema>;

/**
 * How alike two engines answer. A "pair" is two answers to the same prompt in
 * the same run with the same sample number, one from each engine: the same
 * question at the same moment.
 */
export const EngineAgreementSchema = z.object({
  engines: z.tuple([EngineIdSchema, EngineIdSchema]),
  /**
   * The mean Jaccard similarity of the two answers' mentioned-brand sets.
   * 1 = always the same brands. Two answers that both name no brand count as
   * 1. n = pairs.
   */
  setSimilarity: MeanSchema,
  /**
   * count = pairs whose two answers name the same first brand, or both name
   * none; n = pairs.
   */
  sameFirstBrand: RateSchema,
});
export type EngineAgreement = z.infer<typeof EngineAgreementSchema>;

export const EnginesResponseSchema = z.object({
  ...common,
  /** One entry per engine in `engines`. */
  byEngine: z.array(EngineProfileSchema),
  /**
   * One entry per pair of engines in `engines`, each pair once: first with
   * second, first with third, and so on.
   */
  agreement: z.array(EngineAgreementSchema),
});
export type EnginesResponse = z.infer<typeof EnginesResponseSchema>;

// --- /metrics/sources ----------------------------------------------------

/**
 * What kind of site a cited domain is.
 * - `tracked_brand`: the domain of a brand the project tracks.
 * - `community`: forums and social sites, where the text is written by users.
 * - `video`: video sites.
 * - `reviews`: software review sites and product directories.
 * - `other`: everything else. Most blogs and news sites land here.
 *
 * The API holds a short hand-written list of well-known domains for the three
 * middle kinds. A tracked brand's domain is always `tracked_brand`.
 */
export const SOURCE_KINDS = [
  'tracked_brand',
  'community',
  'video',
  'reviews',
  'other',
] as const;
export const SourceKindSchema = z.enum(SOURCE_KINDS);
export type SourceKind = z.infer<typeof SourceKindSchema>;

/**
 * The query string of `/metrics/sources`: the date range, and optionally one
 * brand. With `brandId`, only the answers that mention that brand count.
 */
export const SourcesQuerySchema = MetricsQuerySchema.extend({
  brandId: z.coerce.number().int().positive().optional(),
});
export type SourcesQuery = z.infer<typeof SourcesQuerySchema>;

/** How many cited domains `/metrics/sources` lists. */
export const SOURCE_DOMAIN_LIMIT = 50;

/**
 * What the engines cite. A "citation" is one `citations` row: one source of
 * one answer. The "domain" is the registrable domain of its URL.
 */
export const SourcesResponseSchema = z.object({
  ...common,
  /** The brand the answers were narrowed to, or null for every answer. */
  brand: BrandRefSchema.nullable(),
  /** The answers the numbers below are measured on. */
  answers: Count,
  /** count = answers with at least one citation; n = `answers`. */
  citedAnswers: RateSchema,
  /** All citations of those answers. */
  citations: Count,
  /** count = citations on a tracked brand's own domain; n = `citations`. */
  ownSite: RateSchema,
  /** One entry per kind in SOURCE_KINDS, in that order. They add up to `citations`. */
  kinds: z.array(z.object({ kind: SourceKindSchema, citations: Count })),
  /**
   * The domains cited by the most answers, at most SOURCE_DOMAIN_LIMIT, the
   * most cited first.
   */
  domains: z.array(
    z.object({
      domain: z.string(),
      kind: SourceKindSchema,
      /** The tracked brand that owns the domain, or null. */
      brandId: Id.nullable(),
      /** Citations of this domain. One answer can cite a domain several times. */
      citations: Count,
      /** count = answers that cite the domain at least once; n = `answers`. */
      answers: RateSchema,
      /** One entry per engine in `engines`: its answers that cite the domain. */
      byEngine: z.array(z.object({ engineId: EngineIdSchema, answers: Count })),
    }),
  ),
});
export type SourcesResponse = z.infer<typeof SourcesResponseSchema>;

// --- /metrics/comentions -------------------------------------------------

/** Which brands the answers name together. */
export const CoMentionsResponseSchema = z.object({
  ...common,
  /**
   * Every brand of the project with the answers that mention it, the most
   * mentioned first, in the order of `/metrics/visibility`.
   */
  brands: z.array(BrandRefSchema.extend({ answers: Count })),
  /**
   * Every pair of brands that at least one answer names together, the most
   * frequent pair first.
   */
  pairs: z.array(
    z.object({
      /** The two brand ids, the lower one first. */
      brandIds: z.tuple([Id, Id]),
      /** Answers that mention both brands. */
      together: Count,
      /**
       * count = `together`; n = answers that mention at least one of the two.
       * 1 = the two brands are never named apart.
       */
      similarity: RateSchema,
    }),
  ),
});
export type CoMentionsResponse = z.infer<typeof CoMentionsResponseSchema>;

// --- /metrics/brands/:brandId --------------------------------------------

/** How many other brands `together` lists, and how many example mentions. */
export const BRAND_TOGETHER_LIMIT = 8;
export const BRAND_EXAMPLE_LIMIT = 6;

/** Everything the page of one brand shows. */
export const BrandDetailResponseSchema = z.object({
  ...common,
  brand: BrandRefSchema.extend({
    domain: z.string().nullable(),
    aliases: z.array(z.string()),
  }),
  /**
   * The brand's place among the project's brands by answers that mention it:
   * 1 plus the number of brands mentioned in more answers, so brands with the
   * same count share a place. Null when no answer mentions the brand. `of` is
   * the number of brands in the project.
   */
  rank: z.object({ place: z.int().positive().nullable(), of: Count }),
  /** All engines, the whole range. */
  overall: VisibilityStatsSchema,
  /** The whole range, one entry per engine in `engines`. */
  byEngine: z.array(VisibilityStatsSchema.extend({ engineId: EngineIdSchema })),
  /** One entry per day in the range that has answers, oldest first. */
  byDay: z.array(
    VisibilityStatsSchema.extend({
      day: Day,
      /** Answers of that day, all engines. */
      answers: Count,
      /**
       * One entry per engine in `engines`. count = that engine's answers of
       * the day that mention the brand; n = that engine's answers of the day.
       */
      byEngine: z.array(
        z.object({ engineId: EngineIdSchema, mentionRate: RateSchema }),
      ),
    }),
  ),
  /**
   * How often the brand was named first, second, and so on: one entry per
   * position from 1 to the lowest place it ever had, including positions it
   * never had. Empty when no answer mentions the brand.
   */
  positions: z.array(
    z.object({ position: z.int().positive(), answers: Count }),
  ),
  /**
   * Every prompt that has answers in the range, the brand's best prompt
   * first: by mention rate, then by average position.
   */
  prompts: z.array(
    PromptCellSchema.omit({ brandId: true }).extend({
      promptId: Id,
      text: z.string(),
      /** The prompt's leader, as in `/metrics/prompts`. Null when it has none. */
      leaderBrandId: Id.nullable(),
    }),
  ),
  /**
   * The other brands named most often in the same answers, at most
   * BRAND_TOGETHER_LIMIT. count = answers that mention both; n = answers that
   * mention this brand.
   */
  together: z.array(BrandRefSchema.extend({ rate: RateSchema })),
  /** The newest answers that mention the brand, at most BRAND_EXAMPLE_LIMIT. */
  examples: z.array(
    z.object({
      /** `responses.id`, for the link to the answer. */
      responseId: Id,
      engineId: EngineIdSchema,
      promptId: Id,
      day: Day,
      position: z.int().positive(),
      /** The sentence that holds the first mention. */
      snippet: z.string(),
    }),
  ),
});
export type BrandDetailResponse = z.infer<typeof BrandDetailResponseSchema>;

// --- /metrics/perception -------------------------------------------------

/**
 * How the model stage read a set of mentions: one `mention_analyses` row per
 * mention it has read. Everything here is a language model's reading of the
 * answers, not a measurement; contracts/analysis.ts defines each value.
 */
export const PerceptionStatsSchema = z.object({
  /** Mentions in the slice, read by the model stage or not. */
  mentions: Count,
  /** Mentions the model stage has read: the sample size of every number below. */
  analysed: Count,
  /** How many of the read mentions got each sentiment. They add up to `analysed`. */
  sentiment: z.object({
    positive: Count,
    neutral: Count,
    mixed: Count,
    negative: Count,
  }),
  /** How many of the read mentions got each role. They add up to `analysed`. */
  roles: z.object({
    top_pick: Count,
    recommended: Count,
    mentioned: Count,
    cautioned: Count,
  }),
  /**
   * Net sentiment: positive minus negative, divided by `analysed`. Between -1
   * and 1. n = `analysed`.
   */
  netSentiment: MeanSchema,
  /** count = mentions read as `top_pick` or `recommended`; n = `analysed`. */
  recommendedRate: RateSchema,
});
export type PerceptionStats = z.infer<typeof PerceptionStatsSchema>;

/** The most `bestFor` phrases listed for one brand. */
export const BEST_FOR_LIMIT = 5;
/** The most untracked products listed. */
export const OTHER_PRODUCT_LIMIT = 50;

export const PerceptionResponseSchema = z.object({
  ...common,
  /** count = answers the model stage has read; n = answers. */
  coverage: RateSchema,
  /** The model stage itself, over the answers in the range. */
  stage: z.object({
    /** Answers it has read. */
    analysed: Count,
    /** Answers it gave up on after the last attempt. */
    failed: Count,
    /** Answers it has not finished with. With `analysed` and `failed`, all answers. */
    waiting: Count,
    /** The model ids the providers reported, most used first. */
    models: z.array(z.string()),
    /** The time one model call took, in milliseconds. n = read answers that have it. */
    latencyMs: PercentilesSchema,
    /**
     * Estimated cost of reading 1,000 answers in US dollars. n = read answers
     * with a known cost; a model with no price has none.
     */
    costPer1000Usd: MeanSchema,
  }),
  /** Every mention of every tracked brand. */
  overall: PerceptionStatsSchema,
  /** One entry per brand of the project, most mentioned first, as in visibility. */
  brands: z.array(
    z.object({
      brandId: Id,
      name: z.string(),
      overall: PerceptionStatsSchema,
      /** One entry per engine in `engines`. */
      byEngine: z.array(
        PerceptionStatsSchema.extend({ engineId: EngineIdSchema }),
      ),
      /**
       * What the answers praise the brand for, most frequent first.
       * `mentions` = read mentions that carry the strength; compare it with
       * `overall.analysed`.
       */
      strengths: z.array(
        z.object({ strength: StrengthSchema, mentions: Count }),
      ),
      /**
       * The most frequent "best for" phrases, compared without regard to
       * capitals, at most BEST_FOR_LIMIT. `mentions` = read mentions with the phrase.
       */
      bestFor: z.array(z.object({ phrase: z.string(), mentions: Count })),
    }),
  ),
  /**
   * Products the answers name that the project neither tracks nor ignores,
   * most named first, at most OTHER_PRODUCT_LIMIT. A name that holds a
   * tracked brand or an ignored name is left out. Spellings that differ only
   * in capitals, spaces, or punctuation are one product.
   */
  others: z.array(
    z.object({
      /** The most common spelling. */
      name: z.string(),
      /** count = read answers that name it; n = read answers. */
      answers: RateSchema,
      /** One entry per engine in `engines`: read answers of that engine that name it. */
      byEngine: z.array(z.object({ engineId: EngineIdSchema, answers: Count })),
      /**
       * Read answers in the window of `promotion` that name it, counted as the
       * rule counts them: also under a longer name that holds this one. It
       * does not follow the date range of the request. Null when no answer of
       * the window lists it, or the rule leaves the name out.
       */
      windowAnswers: Count.nullable(),
      /**
       * What the next daily run would do with it, from a dry run of the rule.
       * Null below the line, and when `windowAnswers` is null.
       * 'added': it adds it. 'held': it adds others first, and this one in a
       * later run, because a run adds at most five. The rest leave it for a
       * person: 'brand', 'product', 'ignored': its name shares words with the
       * tracked brand, the product the rule takes first, or the ignored name
       * `by`; 'common-word': the parser finds the name in at least four times
       * the answers that list it, so it may be an ordinary word.
       */
      nextRun: z
        .object({
          outcome: z.enum([
            'added',
            'held',
            'brand',
            'product',
            'ignored',
            'common-word',
          ]),
          /** The name it clashes with; null for 'added', 'held', 'common-word'. */
          by: z.string().nullable(),
        })
        .nullable(),
    }),
  ),
  /**
   * The rule that turns a product of `others` into a tracked brand, and where
   * it stands now. A product is added when its `windowAnswers` reaches `line`
   * and no name clash leaves it for a person.
   */
  promotion: z.object({
    /** The share of the window's read answers that must name a product. */
    minShare: z.number(),
    /** And at least this many answers. */
    minAnswers: Count,
    /** The window: runs of the last this many days. */
    windowDays: Count,
    /** Read answers in the window. */
    sample: Count,
    /** The answers a product needs: both thresholds together. */
    line: Count,
    /** The most products one run adds; it runs once a day. */
    maxPerRun: Count,
  }),
});
export type PerceptionResponse = z.infer<typeof PerceptionResponseSchema>;
