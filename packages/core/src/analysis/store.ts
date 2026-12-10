// The model stage's side of the database: read one parsed answer with the
// model and save the checked result, and find the answers that still wait.
// The worker calls these for the `analyse` and `sweep` tasks.

import {
  analyses,
  brands,
  mentionAnalyses,
  mentions,
  otherProducts,
  responses,
  runs,
  type Database,
} from '@tracker/db';
import { asc, eq, gte, ne, sql } from 'drizzle-orm';
import {
  ANALYSIS_VERSION,
  type AnswerAnalyser,
} from '../contracts/analysis.ts';
import { EngineError } from '../contracts/engine.ts';
import type { TaskQueue } from '../contracts/queue.ts';
import { utcDayStart } from '../collector/budget.ts';
import { enqueueAnalysis } from '../queue/analyse-task.ts';
import { checkReply } from './check.ts';
import { analysisCostUsd, type AnalysisPrice } from './prices.ts';

export type AnalyseOutcome =
  /** The reading was written. */
  | 'analysed'
  /** Already read at the wanted version, every named brand covered. Nothing changed. */
  | 'already_analysed'
  /** No such answer, or it is not parsed yet. Nothing changed. */
  | 'nothing_to_analyse';

export interface AnalyseOptions {
  wantedVersion?: number;
  /** How long one model call may take. */
  timeoutMs?: number;
  /**
   * The model is not called once today's analysis cost has reached this many
   * US dollars. It counts only calls that have a known cost.
   */
  dailyBudgetUsd?: number;
  /** Replaced in tests. */
  prices?: readonly AnalysisPrice[];
  now?: () => Date;
}

/** The estimated cost of every analysis finished since `since`, in US dollars. */
export async function analysisSpentUsdSince(
  db: Database,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({
      // pg returns `sum` of a numeric as a string; float8 comes back a number.
      total: sql<number>`coalesce(sum(${analyses.costUsd}), 0)::float8`,
    })
    .from(analyses)
    .where(gte(analyses.analysedAt, since));
  return row?.total ?? 0;
}

/**
 * Sends one parsed answer to the model and replaces its stored reading.
 *
 * The model call happens outside any transaction, so no row stays locked
 * while it runs. Two deliveries of one task can therefore both call the
 * model; the second write replaces the first with an equal result. The task's
 * dedupe key makes that rare.
 *
 * Rejects with an EngineError when the call fails, the reply cannot be
 * trusted, or today's budget is spent. Nothing is written then.
 */
export async function analyseResponse(
  db: Database,
  analyser: AnswerAnalyser,
  responseId: number,
  opts: AnalyseOptions = {},
): Promise<AnalyseOutcome> {
  const wantedVersion = opts.wantedVersion ?? ANALYSIS_VERSION;
  const now = opts.now ?? (() => new Date());

  const [answer] = await db
    .select({
      status: responses.status,
      parseStatus: responses.parseStatus,
      answerText: responses.answerText,
      projectId: runs.projectId,
    })
    .from(responses)
    .innerJoin(runs, eq(runs.id, responses.runId))
    .where(eq(responses.id, responseId));
  if (
    !answer ||
    answer.status !== 'ok' ||
    answer.parseStatus !== 'parsed' ||
    answer.answerText === null
  ) {
    return 'nothing_to_analyse';
  }

  // The brands the parser found, in the order the answer names them.
  const named = await db
    .select({ id: brands.id, name: brands.name })
    .from(mentions)
    .innerJoin(brands, eq(brands.id, mentions.brandId))
    .where(eq(mentions.responseId, responseId))
    .orderBy(asc(mentions.position));

  const [existing] = await db
    .select({
      status: analyses.status,
      analysisVersion: analyses.analysisVersion,
    })
    .from(analyses)
    .where(eq(analyses.responseId, responseId));
  if (
    existing?.status === 'done' &&
    existing.analysisVersion >= wantedVersion
  ) {
    const covered = await db
      .select({ brandId: mentionAnalyses.brandId })
      .from(mentionAnalyses)
      .where(eq(mentionAnalyses.responseId, responseId));
    const have = new Set(covered.map((row) => row.brandId));
    // Parsing again can add a brand: then the answer is read again.
    if (named.every((brand) => have.has(brand.id))) return 'already_analysed';
  }

  if (opts.dailyBudgetUsd !== undefined) {
    const today = utcDayStart(now());
    const spent = await analysisSpentUsdSince(db, today);
    if (spent >= opts.dailyBudgetUsd) {
      throw new EngineError(
        'retryable',
        `Today's analysis budget of $${opts.dailyBudgetUsd} is spent`,
        { retryAfterMs: today.getTime() + 86_400_000 - now().getTime() },
      );
    }
  }

  const tracked = await db
    .select({ name: brands.name, aliases: brands.aliases })
    .from(brands)
    .where(eq(brands.projectId, answer.projectId));

  const started = performance.now();
  const reply = await analyser.analyse(
    { text: answer.answerText, products: named.map((brand) => brand.name) },
    { signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000) },
  );
  const latencyMs = Math.round(performance.now() - started);
  const checked = checkReply(reply.json, {
    text: answer.answerText,
    named,
    tracked: tracked.flatMap((brand) => [brand.name, ...brand.aliases]),
  });

  const row = {
    status: 'done' as const,
    analysisVersion: ANALYSIS_VERSION,
    provider: analyser.provider,
    model: reply.model,
    inputTokens: reply.usage.inputTokens,
    outputTokens: reply.usage.outputTokens,
    costUsd:
      reply.costUsd ??
      analysisCostUsd(
        analyser.provider,
        analyser.model,
        reply.usage,
        opts.prices,
      ),
    latencyMs,
    errorMessage: null,
    analysedAt: now(),
  };
  await db.transaction(async (tx) => {
    await tx
      .delete(mentionAnalyses)
      .where(eq(mentionAnalyses.responseId, responseId));
    await tx
      .delete(otherProducts)
      .where(eq(otherProducts.responseId, responseId));
    if (checked.mentions.length > 0) {
      await tx
        .insert(mentionAnalyses)
        .values(checked.mentions.map((m) => ({ ...m, responseId })));
    }
    if (checked.others.length > 0) {
      await tx.insert(otherProducts).values(
        checked.others.map((other, index) => ({
          ...other,
          responseId,
          position: index + 1,
        })),
      );
    }
    await tx
      .insert(analyses)
      .values({ responseId, ...row })
      .onConflictDoUpdate({ target: analyses.responseId, set: row });
  });
  return 'analysed';
}

/**
 * Gives up on an answer after its task's last delivery. An answer that
 * already has a finished reading keeps it.
 */
export async function markAnalysisFailed(
  db: Database,
  analyser: Pick<AnswerAnalyser, 'provider'>,
  responseId: number,
  message: string,
): Promise<void> {
  const row = {
    status: 'failed' as const,
    analysisVersion: ANALYSIS_VERSION,
    provider: analyser.provider,
    errorMessage: message.slice(0, 500),
    analysedAt: new Date(),
  };
  await db
    .insert(analyses)
    .values({ responseId, ...row })
    .onConflictDoUpdate({
      target: analyses.responseId,
      set: row,
      setWhere: ne(analyses.status, 'done'),
    });
}

export interface AnalysisSweepOptions {
  /** Only answers parsed at least this long ago: newer ones may have a task on its way. */
  olderThanMs: number;
  /** The most answers one sweep enqueues. */
  limit?: number;
  /** Only answers with a higher id: the `lastId` of the batch before. */
  afterId?: number;
  /**
   * Also answers whose reading failed, was made by an older
   * ANALYSIS_VERSION, or misses a brand the parser has found since. This is
   * the backfill.
   */
  includeOutdated?: boolean;
  /** A suffix for the dedupe key, so a backfill can enqueue an answer again. */
  round?: string;
}

/**
 * Enqueues an analysis task for every parsed answer that still waits for
 * one. Enqueueing an answer whose task already exists is harmless, because
 * the dedupe key is the same.
 */
export async function sweepUnanalysed(
  db: Database,
  queue: TaskQueue,
  opts: AnalysisSweepOptions,
): Promise<{ enqueued: number; failed: number; lastId: number | null }> {
  const waiting = sql`(
    an.response_id is null
    and a.parsed_at < now() - make_interval(secs => ${opts.olderThanMs / 1000})
  )`;
  const outdated = sql`(
    an.status = 'failed'
    or an.analysis_version < ${ANALYSIS_VERSION}
    or exists (
      select 1 from mentions m
      where m.response_id = a.id and not exists (
        select 1 from mention_analyses ma
        where ma.response_id = m.response_id and ma.brand_id = m.brand_id
      )
    )
  )`;
  const { rows } = await db.execute<{ id: number; parser_version: number }>(sql`
    select a.id::int as id, coalesce(a.parser_version, 0) as parser_version
    from responses a left join analyses an on an.response_id = a.id
    where a.status = 'ok' and a.parse_status = 'parsed'
      and a.id > ${opts.afterId ?? 0}
      and ${opts.includeOutdated ? sql`(${waiting} or ${outdated})` : waiting}
    order by a.id
    limit ${opts.limit ?? 1000}
  `);

  let enqueued = 0;
  let failed = 0;
  for (const { id, parser_version } of rows) {
    try {
      await enqueueAnalysis(queue, id, parser_version, opts.round);
      enqueued++;
    } catch {
      failed++;
    }
  }
  return { enqueued, failed, lastId: rows.at(-1)?.id ?? null };
}
