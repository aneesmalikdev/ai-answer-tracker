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
import { asc, DrizzleQueryError, eq, gte, ne, sql } from 'drizzle-orm';
import {
  ANALYSIS_VERSION,
  type AnswerAnalyser,
} from '../contracts/analysis.ts';
import { EngineError } from '../contracts/engine.ts';
import type { TaskQueue } from '../contracts/queue.ts';
import { utcDayStart } from '../collector/budget.ts';
import { enqueueAnalysis } from '../queue/analyse-task.ts';
import { checkReply, cleanText } from './check.ts';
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
 * trusted, today's budget is spent, or the task asks for a newer
 * ANALYSIS_VERSION than this code has. Nothing is written then.
 */
const escapeRegExp = (text: string) =>
  text.replace(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

/**
 * A brand's name as the answer writes it where the parser first found it:
 * the name or the alias that starts at `offset`, an offset into the answer
 * in NFKC form as the parser stores it. The longest form wins, as in the
 * parser. Falls back to the brand's name.
 *
 * The model is told to judge only what the answer says. Given "SE Ranking"
 * for an answer that only writes "SE Visible", it finds nothing to describe.
 */
export function writtenName(
  text: string,
  offset: number,
  brand: { name: string; aliases: readonly string[]; caseSensitive: boolean },
): string {
  const rest = text.normalize('NFKC').slice(offset);
  const forms = [brand.name, ...brand.aliases].sort(
    (a, b) => b.length - a.length,
  );
  for (const form of forms) {
    const words = form.normalize('NFKC').trim().split(/\s+/u).filter(Boolean);
    if (words.length === 0) continue;
    const pattern = new RegExp(
      `^${words.map(escapeRegExp).join(String.raw`\s+`)}(?![\\p{L}\\p{N}])`,
      brand.caseSensitive ? 'u' : 'iu',
    );
    const match = pattern.exec(rest);
    if (match) return match[0].replace(/\s+/gu, ' ');
  }
  return brand.name;
}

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
    .select({
      id: brands.id,
      name: brands.name,
      aliases: brands.aliases,
      caseSensitive: brands.caseSensitive,
      firstOffset: mentions.firstOffset,
    })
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

  // A task from newer code waits for the newer worker. Read here, the answer
  // would be stored with this version and every backfill would pay for it again.
  if (wantedVersion > ANALYSIS_VERSION) {
    throw new EngineError(
      'retryable',
      `The task asks for analysis version ${wantedVersion}; this worker reads with version ${ANALYSIS_VERSION}`,
    );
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
    .select({
      id: brands.id,
      name: brands.name,
      aliases: brands.aliases,
      caseSensitive: brands.caseSensitive,
    })
    .from(brands)
    .where(eq(brands.projectId, answer.projectId));

  const { answerText } = answer;
  const started = performance.now();
  const reply = await analyser.analyse(
    {
      text: answerText,
      products: named.map((brand) =>
        writtenName(answerText, brand.firstOffset, brand),
      ),
    },
    { signal: AbortSignal.timeout(opts.timeoutMs ?? 60_000) },
  );
  const latencyMs = Math.round(performance.now() - started);
  const checked = checkReply(reply.json, {
    text: answer.answerText,
    named,
    brands: tracked,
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

/** The longest failure message that is stored. */
const ERROR_MESSAGE_MAX_LENGTH = 500;
/** How a Drizzle query error's message starts, and where its parameters start. */
const FAILED_QUERY = 'Failed query: ';
const QUERY_PARAMS = '\nparams: ';

/**
 * What is stored about a failure: one line without control characters, cut
 * to ERROR_MESSAGE_MAX_LENGTH.
 *
 * Drizzle's message for a failed query lists the query's parameters, which
 * hold what the model wrote. They are left out: a database error is
 * described by PostgreSQL's code and message, or by the start of the query
 * when only Drizzle's message is given.
 */
export function failureMessage(reason: unknown): string {
  let message: string;
  if (reason instanceof DrizzleQueryError) {
    const cause: { code?: unknown; message?: unknown } = reason.cause ?? {};
    const code = typeof cause.code === 'string' ? ` ${cause.code}` : '';
    const detail =
      typeof cause.message === 'string' ? cause.message : 'a query failed';
    message = `Database error${code}: ${detail}`;
  } else {
    try {
      // An error's message is a string by convention only.
      const text: unknown = reason instanceof Error ? reason.message : reason;
      message = typeof text === 'string' ? text : String(text);
    } catch {
      // A value that cannot be turned into text.
      message = '';
    }
    if (message.startsWith(FAILED_QUERY)) {
      const end = message.indexOf(QUERY_PARAMS);
      const query = message.slice(
        FAILED_QUERY.length,
        end === -1 ? undefined : end,
      );
      message = `Database error: a query failed: ${cleanText(query).slice(0, 120)}`;
    }
  }
  const safe = cleanText(message).trim().slice(0, ERROR_MESSAGE_MAX_LENGTH);
  return safe === '' ? 'Unknown error' : safe;
}

/**
 * Gives up on an answer after its task's last delivery. An answer that
 * already has a finished reading keeps it; the result says whether a `failed`
 * row was written.
 *
 * `reason` is the error, or its message. What is stored of it is
 * `failureMessage(reason)`, so its content cannot make this call fail.
 */
export async function markAnalysisFailed(
  db: Database,
  analyser: Pick<AnswerAnalyser, 'provider'>,
  responseId: number,
  reason: unknown,
): Promise<boolean> {
  const row = {
    status: 'failed' as const,
    analysisVersion: ANALYSIS_VERSION,
    provider: analyser.provider,
    errorMessage: failureMessage(reason),
    analysedAt: new Date(),
  };
  const written = await db
    .insert(analyses)
    .values({ responseId, ...row })
    .onConflictDoUpdate({
      target: analyses.responseId,
      set: row,
      setWhere: ne(analyses.status, 'done'),
    })
    .returning({ responseId: analyses.responseId });
  return written.length > 0;
}

export interface AnalysisSweepOptions {
  /**
   * Only never-read answers parsed at least this long ago: newer ones may
   * have a task on its way.
   */
  olderThanMs: number;
  /** The most answers one sweep enqueues. */
  limit?: number;
  /** Only answers with a higher id: the `lastId` of the batch before. */
  afterId?: number;
  /**
   * Also answers that have a reading row which failed, was made by an older
   * ANALYSIS_VERSION, or misses a brand the parser has found since. This is
   * the backfill.
   */
  includeOutdated?: boolean;
  /**
   * A suffix for the task name of an answer that has a reading row, so the
   * backfill can enqueue it again although its earlier task has run. A
   * never-read answer never gets it: its task keeps the plain name, the one
   * the parse step and the sweeper use, so the three cannot add two tasks for
   * one answer.
   */
  round?: string;
  /**
   * Only the answers of these projects that have a finished reading which
   * misses a brand the parser has found since. The promotion job asks for
   * exactly these on every run. An answer that was never read stays with the
   * sweeper, and a failed reading stays with the backfill, as does a reading
   * of an older ANALYSIS_VERSION that misses no brand. `olderThanMs` and
   * `includeOutdated` are not looked at.
   */
  missingBrandIn?: readonly number[];
}

export interface AnalysisSweepResult {
  /**
   * Tasks the queue accepted. The queue does not say whether a task is new or
   * was already there under its name, so this can be more than were added.
   */
  enqueued: number;
  /** How many of `enqueued` are for answers that have a reading row. */
  outdated: number;
  /** Tasks the queue could not accept. */
  failed: number;
  /** Why the first of the `failed` tasks was not accepted, or null. */
  firstError: string | null;
  /** The id of the last answer of this batch, or null when it was empty. */
  lastId: number | null;
}

/** The answer `a` has a mention that its reading has no row for. */
const MISSING_BRAND = sql`exists (
  select 1 from mentions m
  where m.response_id = a.id and not exists (
    select 1 from mention_analyses ma
    where ma.response_id = m.response_id and ma.brand_id = m.brand_id
  )
)`;

/**
 * For an answer `a` and its reading `an`: the reading is finished and misses
 * a brand, and the answer belongs to one of these projects. The ids go to
 * the database as one array, so an empty list is a valid query that finds
 * nothing.
 */
const missingBrandIn = (projectIds: readonly number[]) => sql`(
  an.status = 'done' and ${MISSING_BRAND}
  and a.run_id in (
    select r.id from runs r
    where r.project_id = any(${sql.param(projectIds)}::bigint[])
  )
)`;

/**
 * How many parsed answers of these projects have a finished reading that
 * misses a brand: what `sweepUnanalysed` enqueues with `missingBrandIn`.
 */
export async function countReadingsMissingBrand(
  db: Database,
  projectIds: readonly number[],
): Promise<number> {
  const { rows } = await db.execute<{ answers: number }>(sql`
    select count(*)::int as answers
    from responses a join analyses an on an.response_id = a.id
    where a.status = 'ok' and a.parse_status = 'parsed'
      and ${missingBrandIn(projectIds)}
  `);
  return rows[0]?.answers ?? 0;
}

/**
 * Enqueues an analysis task for every parsed answer that still waits for
 * one. A never-read answer is enqueued under the plain task name, so
 * enqueueing it while its task exists adds nothing. An answer that has a
 * reading row is enqueued only with `includeOutdated` or `missingBrandIn`,
 * under the name with the `round`.
 */
export async function sweepUnanalysed(
  db: Database,
  queue: TaskQueue,
  opts: AnalysisSweepOptions,
): Promise<AnalysisSweepResult> {
  const waiting = sql`(
    an.response_id is null
    and a.parsed_at < now() - make_interval(secs => ${opts.olderThanMs / 1000})
  )`;
  const outdated = sql`(
    an.response_id is not null and (
      an.status = 'failed'
      or an.analysis_version < ${ANALYSIS_VERSION}
      or ${MISSING_BRAND}
    )
  )`;
  const wanted =
    opts.missingBrandIn !== undefined
      ? missingBrandIn(opts.missingBrandIn)
      : opts.includeOutdated
        ? sql`(${waiting} or ${outdated})`
        : waiting;
  const { rows } = await db.execute<{
    id: number;
    parser_version: number;
    has_row: boolean;
  }>(sql`
    select a.id::int as id, coalesce(a.parser_version, 0) as parser_version,
      an.response_id is not null as has_row
    from responses a left join analyses an on an.response_id = a.id
    where a.status = 'ok' and a.parse_status = 'parsed'
      and a.id > ${opts.afterId ?? 0}
      and ${wanted}
    order by a.id
    limit ${opts.limit ?? 1000}
  `);

  const result: AnalysisSweepResult = {
    enqueued: 0,
    outdated: 0,
    failed: 0,
    firstError: null,
    lastId: rows.at(-1)?.id ?? null,
  };
  for (const { id, parser_version, has_row } of rows) {
    try {
      await enqueueAnalysis(
        queue,
        id,
        parser_version,
        has_row ? opts.round : undefined,
      );
      result.enqueued++;
      if (has_row) result.outdated++;
    } catch (error) {
      result.failed++;
      result.firstError ??= failureMessage(error);
    }
  }
  return result;
}
