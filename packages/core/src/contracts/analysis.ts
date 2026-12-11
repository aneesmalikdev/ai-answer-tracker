// The contract of the model stage: a language model reads one parsed answer
// and says how it speaks about each tracked brand the parser found in it, and
// which other products it names.
//
// The parser stays the only source of who is named. This stage never adds or
// removes a mention; it describes the ones that exist. Its output is a
// model's reading, not a measurement, and the dashboard says so.

import * as z from 'zod';

/**
 * Raise this when the instructions, the output fields, or their meaning
 * change. Every analysis stores the version that produced it, and a backfill
 * sends every answer below the current version through the queue again.
 *
 * 2 (11 December 2026): a quote is compared on its letters and digits, a
 * product that carries a tracked brand's name is no longer an "other"
 * product, and the instructions say so.
 */
export const ANALYSIS_VERSION = 2;

/**
 * How the answer speaks about a brand.
 * - `positive`: praised or recommended, with no real reservation.
 * - `neutral`: named or described without a judgement.
 * - `mixed`: clear strengths and clear drawbacks, both stated.
 * - `negative`: criticised or advised against.
 */
export const SENTIMENTS = ['positive', 'neutral', 'mixed', 'negative'] as const;
export const SentimentSchema = z.enum(SENTIMENTS);
export type Sentiment = z.infer<typeof SentimentSchema>;

/**
 * What the answer does with a brand.
 * - `top_pick`: the best or first choice, overall or for the need asked about.
 * - `recommended`: one of several the answer recommends.
 * - `mentioned`: named in passing, as an example or a comparison, with no
 *   recommendation.
 * - `cautioned`: the answer advises against it, or calls it a poor fit.
 */
export const MENTION_ROLES = [
  'top_pick',
  'recommended',
  'mentioned',
  'cautioned',
] as const;
export const MentionRoleSchema = z.enum(MENTION_ROLES);
export type MentionRole = z.infer<typeof MentionRoleSchema>;

/**
 * What the answer praises a brand for. A fixed list, so the praise of many
 * answers can be counted. It names what a buyer of any software weighs.
 */
export const STRENGTHS = [
  'price',
  'ease_of_use',
  'features',
  'data_quality',
  'coverage',
  'integrations',
  'reporting',
  'support',
  'enterprise',
  'small_teams',
] as const;
export const StrengthSchema = z.enum(STRENGTHS);
export type Strength = z.infer<typeof StrengthSchema>;

/** The most strengths one brand gets in one answer. */
export const MAX_STRENGTHS = 3;
/** The longest `bestFor` phrase and `evidence` quote that are stored. */
export const BEST_FOR_MAX_LENGTH = 80;
export const EVIDENCE_MAX_LENGTH = 400;
/** The most other products kept from one answer. */
export const MAX_OTHER_PRODUCTS = 40;

/**
 * The reading of one tracked brand in one answer. Stored as a
 * `mention_analyses` row; the worker adds `responseId`.
 */
export const MentionAnalysisSchema = z.object({
  brandId: z.int().positive(),
  sentiment: SentimentSchema,
  role: MentionRoleSchema,
  /** At most MAX_STRENGTHS, without repeats. Empty when the answer praises nothing. */
  strengths: z.array(StrengthSchema).max(MAX_STRENGTHS),
  /** Who or what the answer says the brand suits, in a few words. Null when it does not say. */
  bestFor: z.string().min(1).max(BEST_FOR_MAX_LENGTH).nullable(),
  /**
   * The words of the answer the reading rests on. Kept only when their
   * letters and digits are found in the answer's text, in the same order;
   * null otherwise.
   */
  evidence: z.string().min(1).max(EVIDENCE_MAX_LENGTH).nullable(),
});
export type MentionAnalysis = z.infer<typeof MentionAnalysisSchema>;

/**
 * A product the answer names that the project does not track. A plan or a
 * product line of a tracked brand is not one: its name carries the brand's.
 */
export const OtherProductSchema = z.object({
  /** As the answer spells it. */
  name: z.string().min(1).max(BEST_FOR_MAX_LENGTH),
  /** `name` in lower case with only its letters and digits: one key per product. */
  nameKey: z.string().min(1),
});
export type OtherProduct = z.infer<typeof OtherProductSchema>;

/** Everything the stage stores for one answer, after it has been checked. */
export interface AnswerAnalysis {
  /** Exactly one per brand the parser found, in the parser's order. */
  mentions: MentionAnalysis[];
  /** In the model's order, without repeats and without tracked brands. */
  others: OtherProduct[];
}

/** The services that can do the reading. `fake` calls nothing. */
export const ANALYSIS_PROVIDERS = ['fake', 'gemini', 'openrouter'] as const;
export type AnalysisProvider = (typeof ANALYSIS_PROVIDERS)[number];

export interface AnalyserInput {
  /** `responses.answer_text`. */
  text: string;
  /**
   * The tracked brands the parser found in the answer, in order, each under
   * the name or alias the answer writes.
   */
  products: string[];
}

/** What a model call gives back, before anything is checked. */
export interface AnalyserReply {
  /** The model's JSON, parsed and otherwise untouched. `checkReply` validates it. */
  json: unknown;
  /** The model id as the provider reports it. */
  model: string;
  usage: { inputTokens: number; outputTokens: number };
  /** The cost the provider reports for the call, when it reports one. */
  costUsd?: number;
}

/**
 * One language model behind one provider. `analyse` makes one request and
 * rejects with an EngineError, as an engine adapter does. The caller owns
 * the timeout and the retries.
 */
export interface AnswerAnalyser {
  provider: AnalysisProvider;
  /** The model id that is requested, which the price table is keyed by. */
  model: string;
  analyse(
    input: AnalyserInput,
    opts: { signal: AbortSignal },
  ): Promise<AnalyserReply>;
}

/** The JSON a model is asked for. Empty strings stand for "nothing to say". */
export const AnalyserReplySchema = z.object({
  products: z.array(
    z.object({
      name: z.string(),
      sentiment: SentimentSchema,
      role: MentionRoleSchema,
      strengths: z.array(z.string()),
      best_for: z.string(),
      evidence: z.string(),
    }),
  ),
  others: z.array(z.string()),
});

// --- The queue ------------------------------------------------------------

/** The name of the queue that carries analysis tasks. */
export const ANALYSE_QUEUE = 'analyse';

/** The body of one analysis task: read this answer with this version. */
export const AnalyseTaskPayloadSchema = z.object({
  /** `responses.id` */
  responseId: z.int().positive(),
  /** The ANALYSIS_VERSION of the code that enqueued the task. */
  analysisVersion: z.int().positive(),
});
export type AnalyseTaskPayload = z.infer<typeof AnalyseTaskPayloadSchema>;
