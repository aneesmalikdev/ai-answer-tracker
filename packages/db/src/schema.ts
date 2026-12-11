// The Drizzle mirror of migrations/*.sql, used for typed queries.
//
// The SQL files are the source of truth. This file creates nothing: checks and
// indexes exist only in the SQL. schema.test.ts fails when a table, a column,
// its type, its nullability, or a list of allowed values differs from the
// migrated database.
//
// Ids are `bigint` in PostgreSQL and `number` here. A JavaScript number is
// exact up to 2^53, and a number can go into JSON while a BigInt cannot.

import {
  bigint,
  boolean,
  integer,
  jsonb,
  numeric,
  pgTable,
  smallint,
  text,
  timestamp,
  unique,
} from 'drizzle-orm/pg-core';

// The allowed values of each status column. Each list equals a check
// constraint in the SQL.
export const RUN_TRIGGERS = ['schedule', 'manual'] as const;
export const RUN_STATUSES = ['planned', 'running', 'done', 'partial'] as const;
export const RESPONSE_STATUSES = [
  'pending',
  'running',
  'ok',
  'failed',
] as const;
export const PARSE_STATUSES = ['none', 'queued', 'parsed', 'failed'] as const;
export const ANALYSIS_STATUSES = ['done', 'failed'] as const;
export const SENTIMENTS = ['positive', 'neutral', 'mixed', 'negative'] as const;
export const MENTION_ROLES = [
  'top_pick',
  'recommended',
  'mentioned',
  'cautioned',
] as const;
export const ATTEMPT_OUTCOMES = [
  'ok',
  'retryable_error',
  'permanent_error',
  'timeout',
] as const;

export type RunTrigger = (typeof RUN_TRIGGERS)[number];
export type RunStatus = (typeof RUN_STATUSES)[number];
export type ResponseStatus = (typeof RESPONSE_STATUSES)[number];
export type ParseStatus = (typeof PARSE_STATUSES)[number];
export type AttemptOutcome = (typeof ATTEMPT_OUTCOMES)[number];
export type AnalysisStatus = (typeof ANALYSIS_STATUSES)[number];

/** `bigint generated always as identity primary key` */
const id = () =>
  bigint('id', { mode: 'number' }).primaryKey().generatedAlwaysAsIdentity();

/** `timestamptz`, read and written as a JavaScript Date. */
const timestamptz = (name: string) => timestamp(name, { withTimezone: true });

export const projects = pgTable('projects', {
  id: id(),
  slug: text('slug').notNull().unique('projects_slug_key'),
  name: text('name').notNull(),
  createdAt: timestamptz('created_at').notNull().defaultNow(),
});

export const brands = pgTable(
  'brands',
  {
    id: id(),
    projectId: bigint('project_id', { mode: 'number' })
      .notNull()
      .references(() => projects.id),
    name: text('name').notNull(),
    aliases: text('aliases').array().notNull().default([]),
    domain: text('domain'),
    // For names that are also ordinary words.
    caseSensitive: boolean('case_sensitive').notNull().default(false),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('brands_project_id_name_key').on(t.projectId, t.name)],
);

// One row per brand the promotion step added: the answers that named the
// product, out of the answers the step looked at. A brand without a row was
// added by a person.
export const promotions = pgTable('promotions', {
  brandId: bigint('brand_id', { mode: 'number' })
    .primaryKey()
    .references(() => brands.id, { onDelete: 'cascade' }),
  answers: integer('answers').notNull(),
  sample: integer('sample').notNull(),
  promotedAt: timestamptz('promoted_at').notNull().defaultNow(),
});

// Products that are never promoted and never listed as untracked.
export const ignoredProducts = pgTable(
  'ignored_products',
  {
    id: id(),
    projectId: bigint('project_id', { mode: 'number' })
      .notNull()
      .references(() => projects.id),
    name: text('name').notNull(),
    // Lower case, letters and digits only.
    nameKey: text('name_key').notNull(),
  },
  (t) => [
    unique('ignored_products_project_id_name_key_key').on(
      t.projectId,
      t.nameKey,
    ),
  ],
);

export const prompts = pgTable(
  'prompts',
  {
    id: id(),
    projectId: bigint('project_id', { mode: 'number' })
      .notNull()
      .references(() => projects.id),
    text: text('text').notNull(),
    active: boolean('active').notNull().default(true),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
  },
  (t) => [unique('prompts_project_id_text_key').on(t.projectId, t.text)],
);

export const engines = pgTable('engines', {
  // 'openai', 'anthropic', 'google', 'perplexity'
  id: text('id').primaryKey(),
  // Shown in the UI, e.g. 'OpenAI API, web search on'.
  label: text('label').notNull(),
  // The model id requested.
  model: text('model').notNull(),
  webSearch: boolean('web_search').notNull(),
  enabled: boolean('enabled').notNull().default(true),
});

export const runs = pgTable(
  'runs',
  {
    id: id(),
    projectId: bigint('project_id', { mode: 'number' })
      .notNull()
      .references(() => projects.id),
    // The scheduled time, truncated to the hour.
    slot: timestamptz('slot').notNull(),
    trigger: text('trigger', { enum: RUN_TRIGGERS }).notNull(),
    status: text('status', { enum: RUN_STATUSES }).notNull(),
    samplesPerPrompt: smallint('samples_per_prompt').notNull(),
    startedAt: timestamptz('started_at'),
    finishedAt: timestamptz('finished_at'),
  },
  // A double trigger cannot create two runs.
  (t) => [unique('runs_project_id_slot_key').on(t.projectId, t.slot)],
);

export const responses = pgTable(
  'responses',
  {
    id: id(),
    runId: bigint('run_id', { mode: 'number' })
      .notNull()
      .references(() => runs.id),
    promptId: bigint('prompt_id', { mode: 'number' })
      .notNull()
      .references(() => prompts.id),
    engineId: text('engine_id')
      .notNull()
      .references(() => engines.id),
    sampleNo: smallint('sample_no').notNull(),
    status: text('status', { enum: RESPONSE_STATUSES })
      .notNull()
      .default('pending'),
    lockedAt: timestamptz('locked_at'),
    attempts: smallint('attempts').notNull().default(0),
    // The model id the provider reports.
    model: text('model'),
    providerRequestId: text('provider_request_id'),
    answerText: text('answer_text'),
    // Normalised by the adapter.
    citations: jsonb('citations').$type<{ url: string; title?: string }[]>(),
    // The provider's full response.
    raw: jsonb('raw').$type<unknown>(),
    latencyMs: integer('latency_ms'),
    inputTokens: integer('input_tokens'),
    outputTokens: integer('output_tokens'),
    searchCalls: integer('search_calls'),
    costUsd: numeric('cost_usd', { precision: 10, scale: 6, mode: 'number' }),
    errorCode: text('error_code'),
    errorMessage: text('error_message'),
    completedAt: timestamptz('completed_at'),
    parseStatus: text('parse_status', { enum: PARSE_STATUSES })
      .notNull()
      .default('none'),
    parserVersion: integer('parser_version'),
    parsedAt: timestamptz('parsed_at'),
    createdAt: timestamptz('created_at').notNull().defaultNow(),
    // When the parser first read the answer; `parsedAt` moves on a re-parse.
    firstParsedAt: timestamptz('first_parsed_at'),
  },
  // The idempotency key for one call.
  (t) => [
    unique('responses_run_id_prompt_id_engine_id_sample_no_key').on(
      t.runId,
      t.promptId,
      t.engineId,
      t.sampleNo,
    ),
  ],
);

export const callAttempts = pgTable(
  'call_attempts',
  {
    id: id(),
    responseId: bigint('response_id', { mode: 'number' })
      .notNull()
      .references(() => responses.id, { onDelete: 'cascade' }),
    attemptNo: smallint('attempt_no').notNull(),
    startedAt: timestamptz('started_at').notNull(),
    latencyMs: integer('latency_ms'),
    httpStatus: integer('http_status'),
    outcome: text('outcome', { enum: ATTEMPT_OUTCOMES }).notNull(),
    errorCode: text('error_code'),
  },
  (t) => [
    unique('call_attempts_response_id_attempt_no_key').on(
      t.responseId,
      t.attemptNo,
    ),
  ],
);

export const mentions = pgTable(
  'mentions',
  {
    id: id(),
    responseId: bigint('response_id', { mode: 'number' })
      .notNull()
      .references(() => responses.id, { onDelete: 'cascade' }),
    brandId: bigint('brand_id', { mode: 'number' })
      .notNull()
      .references(() => brands.id),
    // 1 = the first tracked brand named in the answer.
    position: smallint('position').notNull(),
    firstOffset: integer('first_offset').notNull(),
    occurrences: smallint('occurrences').notNull(),
    // The sentence around the first mention.
    snippet: text('snippet').notNull(),
    // The brand's own domain is among the citations.
    cited: boolean('cited').notNull().default(false),
    parserVersion: integer('parser_version').notNull(),
  },
  (t) => [
    unique('mentions_response_id_brand_id_key').on(t.responseId, t.brandId),
  ],
);

export const citations = pgTable(
  'citations',
  {
    id: id(),
    responseId: bigint('response_id', { mode: 'number' })
      .notNull()
      .references(() => responses.id, { onDelete: 'cascade' }),
    position: smallint('position').notNull(),
    url: text('url').notNull(),
    domain: text('domain').notNull(),
    title: text('title'),
    brandId: bigint('brand_id', { mode: 'number' }).references(() => brands.id),
  },
  (t) => [
    unique('citations_response_id_position_key').on(t.responseId, t.position),
  ],
);

// One row per answer the model stage has finished with. No row: still waiting.
export const analyses = pgTable('analyses', {
  responseId: bigint('response_id', { mode: 'number' })
    .primaryKey()
    .references(() => responses.id, { onDelete: 'cascade' }),
  status: text('status', { enum: ANALYSIS_STATUSES }).notNull(),
  // The ANALYSIS_VERSION that produced it.
  analysisVersion: integer('analysis_version').notNull(),
  provider: text('provider').notNull(),
  // The model id the provider reports.
  model: text('model'),
  inputTokens: integer('input_tokens'),
  outputTokens: integer('output_tokens'),
  // Null when the price is not known.
  costUsd: numeric('cost_usd', { precision: 10, scale: 6, mode: 'number' }),
  latencyMs: integer('latency_ms'),
  errorMessage: text('error_message'),
  analysedAt: timestamptz('analysed_at').notNull().defaultNow(),
});

// How one answer speaks about one tracked brand it names.
export const mentionAnalyses = pgTable(
  'mention_analyses',
  {
    id: id(),
    responseId: bigint('response_id', { mode: 'number' })
      .notNull()
      .references(() => responses.id, { onDelete: 'cascade' }),
    brandId: bigint('brand_id', { mode: 'number' })
      .notNull()
      .references(() => brands.id, { onDelete: 'cascade' }),
    sentiment: text('sentiment', { enum: SENTIMENTS }).notNull(),
    role: text('role', { enum: MENTION_ROLES }).notNull(),
    // Values from STRENGTHS in @tracker/core, checked before the insert.
    strengths: text('strengths').array().notNull().default([]),
    bestFor: text('best_for'),
    // A quote from the answer. Null when none was found in it.
    evidence: text('evidence'),
  },
  (t) => [
    unique('mention_analyses_response_id_brand_id_key').on(
      t.responseId,
      t.brandId,
    ),
  ],
);

// A product the answer names that the project does not track.
export const otherProducts = pgTable(
  'other_products',
  {
    id: id(),
    responseId: bigint('response_id', { mode: 'number' })
      .notNull()
      .references(() => responses.id, { onDelete: 'cascade' }),
    // Its place in the model's list, starting at 1.
    position: smallint('position').notNull(),
    name: text('name').notNull(),
    // Lower case, letters and digits only: one key per product.
    nameKey: text('name_key').notNull(),
  },
  (t) => [
    unique('other_products_response_id_name_key_key').on(
      t.responseId,
      t.nameKey,
    ),
  ],
);

// Row types: what a select returns, and what an insert accepts. They end in
// `Row` so that none of them hides a global such as `Response`.
export type ProjectRow = typeof projects.$inferSelect;
export type NewProjectRow = typeof projects.$inferInsert;
export type BrandRow = typeof brands.$inferSelect;
export type NewBrandRow = typeof brands.$inferInsert;
export type PromptRow = typeof prompts.$inferSelect;
export type NewPromptRow = typeof prompts.$inferInsert;
export type EngineRow = typeof engines.$inferSelect;
export type NewEngineRow = typeof engines.$inferInsert;
export type RunRow = typeof runs.$inferSelect;
export type NewRunRow = typeof runs.$inferInsert;
export type ResponseRow = typeof responses.$inferSelect;
export type NewResponseRow = typeof responses.$inferInsert;
export type CallAttemptRow = typeof callAttempts.$inferSelect;
export type NewCallAttemptRow = typeof callAttempts.$inferInsert;
export type MentionRow = typeof mentions.$inferSelect;
export type NewMentionRow = typeof mentions.$inferInsert;
export type CitationRow = typeof citations.$inferSelect;
export type NewCitationRow = typeof citations.$inferInsert;
export type AnalysisRow = typeof analyses.$inferSelect;
export type NewAnalysisRow = typeof analyses.$inferInsert;
export type MentionAnalysisRow = typeof mentionAnalyses.$inferSelect;
export type NewMentionAnalysisRow = typeof mentionAnalyses.$inferInsert;
export type PromotionRow = typeof promotions.$inferSelect;
export type IgnoredProductRow = typeof ignoredProducts.$inferSelect;
export type OtherProductRow = typeof otherProducts.$inferSelect;
export type NewOtherProductRow = typeof otherProducts.$inferInsert;
