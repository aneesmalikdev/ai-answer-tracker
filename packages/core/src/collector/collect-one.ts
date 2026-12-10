// Steps 4 and 5 of a run, for one response: call the engine, retry what can
// be retried, record every attempt, and save the answer or the failure.
//
// `collectOne` does not know who claimed the response or why. The collector
// command calls it now; a queue worker will call it in Phase 4.

import {
  callAttempts,
  engines,
  prompts,
  responses,
  type AttemptOutcome,
  type Database,
} from '@tracker/db';
import { eq, sql } from 'drizzle-orm';
import type { Logger } from 'pino';
import type { TaskQueue } from '../contracts/queue.ts';
import { enqueueParse } from '../queue/parse-task.ts';
import {
  EngineError,
  EngineIdSchema,
  type EngineAdapter,
  type EngineAnswer,
  type EngineErrorKind,
  type EngineId,
  type EngineUsage,
} from '../contracts/engine.ts';

export interface CollectSettings {
  /** Each call is aborted after this long. */
  timeoutMs: number;
  /** Calls per response, counted across restarts of the collector. */
  maxAttempts: number;
  /** The first retry waits up to this long, each later one up to twice as long as the one before. */
  backoffBaseMs: number;
  backoffMaxMs: number;
  /** A wait longer than this, from backoff or `retry-after`, ends the retries. */
  maxWaitMs: number;
}

export const DEFAULT_COLLECT_SETTINGS: CollectSettings = {
  timeoutMs: 120_000,
  maxAttempts: 3,
  backoffBaseMs: 2_000,
  backoffMaxMs: 30_000,
  maxWaitMs: 60_000,
};

export interface CollectDeps {
  db: Database;
  /** The adapter of each engine this collector may call. */
  adapters: ReadonlyMap<EngineId, EngineAdapter>;
  /**
   * The estimated cost of one answer in US dollars, or null when it is not
   * known. Async, because a free search allowance needs the month's count.
   */
  estimateCost: (
    engine: { id: EngineId; model: string },
    usage: EngineUsage,
  ) => Promise<number | null>;
  logger: Logger;
  settings: CollectSettings;
  /**
   * Where a saved answer's parse task goes. Without a queue the answer keeps
   * `parse_status = 'none'` and waits for the worker's sweeper.
   */
  queue?: TaskQueue;
  /** Replaced in tests, so retries do not really wait. */
  sleep?: (ms: number) => Promise<void>;
  random?: () => number;
}

const OUTCOMES: Record<EngineErrorKind, AttemptOutcome> = {
  retryable: 'retryable_error',
  permanent: 'permanent_error',
  timeout: 'timeout',
};

/** `error_message` is for a person reading one failure, not for a stack trace. */
const MAX_ERROR_MESSAGE = 1_000;

/**
 * The error as an EngineError, and the short code stored in `error_code`:
 * `http_429` when there is a status, otherwise `timeout`, `network_error`,
 * or `permanent_error`. An adapter that throws anything else has a bug; that
 * is `adapter_error`, and it is not retried.
 */
export function classifyError(thrown: unknown): {
  error: EngineError;
  code: string;
} {
  if (!(thrown instanceof EngineError)) {
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    return {
      error: new EngineError('permanent', `Adapter error: ${message}`, {
        cause: thrown,
      }),
      code: 'adapter_error',
    };
  }
  if (thrown.httpStatus !== undefined) {
    return { error: thrown, code: `http_${thrown.httpStatus}` };
  }
  const codes = {
    timeout: 'timeout',
    retryable: 'network_error',
    permanent: 'permanent_error',
  } as const;
  return { error: thrown, code: codes[thrown.kind] };
}

/**
 * How long to wait before attempt `attemptNo + 1`: the provider's
 * `retry-after` when it sent one, otherwise exponential backoff with full
 * jitter, a random time up to base × 2^(attempt − 1), capped. The jitter
 * keeps several workers that failed together from retrying together.
 */
export function retryDelayMs(
  attemptNo: number,
  error: EngineError,
  settings: CollectSettings,
  random: () => number,
): number {
  if (error.retryAfterMs !== undefined) return error.retryAfterMs;
  const ceiling = Math.min(
    settings.backoffMaxMs,
    settings.backoffBaseMs * 2 ** (attemptNo - 1),
  );
  return Math.round(random() * ceiling);
}

/**
 * Collects one response that the caller has claimed (status `running`).
 * Resolves with the final status. It rejects only when the database fails;
 * engine errors are recorded, not thrown.
 */
export async function collectOne(
  deps: CollectDeps,
  responseId: number,
): Promise<'ok' | 'failed'> {
  const { db, settings, logger } = deps;
  const sleep =
    deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const random = deps.random ?? Math.random;

  const [work] = await db
    .select({
      status: responses.status,
      attempts: responses.attempts,
      engineId: responses.engineId,
      model: engines.model,
      prompt: prompts.text,
    })
    .from(responses)
    .innerJoin(prompts, eq(prompts.id, responses.promptId))
    .innerJoin(engines, eq(engines.id, responses.engineId))
    .where(eq(responses.id, responseId));

  if (!work) throw new Error(`No response has id ${responseId}`);
  if (work.status !== 'running') {
    throw new Error(
      `Response ${responseId} is ${work.status}: claim it before collecting it`,
    );
  }
  const engineId = EngineIdSchema.parse(work.engineId);
  const adapter = deps.adapters.get(engineId);
  if (!adapter) throw new Error(`No adapter for engine ${engineId}`);
  const log = logger.child({ responseId, engineId });

  const fail = async (code: string, message: string) => {
    await db
      .update(responses)
      .set({
        status: 'failed',
        lockedAt: null,
        errorCode: code,
        errorMessage: message.slice(0, MAX_ERROR_MESSAGE),
      })
      .where(eq(responses.id, responseId));
  };

  // `attempts` counts calls started. A call cut short by a crash counts too,
  // so restarts cannot retry one response without end.
  let attemptNo = work.attempts;
  for (;;) {
    attemptNo += 1;
    if (attemptNo > settings.maxAttempts) {
      await fail(
        'attempts_exhausted',
        `All ${settings.maxAttempts} attempts were used before a restart`,
      );
      log.warn('no attempts left after a restart');
      return 'failed';
    }

    // Taking an attempt also refreshes the lock, so another collector does
    // not take this response back as abandoned while the call runs.
    await db
      .update(responses)
      .set({ attempts: attemptNo, lockedAt: sql`now()` })
      .where(eq(responses.id, responseId));

    const startedAt = new Date();
    const start = performance.now();
    let answer: EngineAnswer;
    try {
      answer = await adapter.ask(work.prompt, {
        signal: AbortSignal.timeout(settings.timeoutMs),
      });
    } catch (thrown) {
      const latencyMs = Math.round(performance.now() - start);
      const { error, code } = classifyError(thrown);
      const wait =
        error.kind === 'permanent' || attemptNo >= settings.maxAttempts
          ? undefined
          : retryDelayMs(attemptNo, error, settings, random);
      const final = wait === undefined || wait > settings.maxWaitMs;

      await db.transaction(async (tx) => {
        await tx.insert(callAttempts).values({
          responseId,
          attemptNo,
          startedAt,
          latencyMs,
          httpStatus: error.httpStatus ?? null,
          outcome: OUTCOMES[error.kind],
          errorCode: code,
        });
        if (final) {
          await tx
            .update(responses)
            .set({
              status: 'failed',
              lockedAt: null,
              errorCode: code,
              errorMessage: error.message.slice(0, MAX_ERROR_MESSAGE),
            })
            .where(eq(responses.id, responseId));
        }
      });

      log.warn({ attemptNo, code, final, waitMs: wait }, error.message);
      if (final) return 'failed';
      await sleep(wait);
      continue;
    }

    const latencyMs = Math.round(performance.now() - start);
    const costUsd = await deps.estimateCost(
      { id: engineId, model: work.model },
      answer.usage,
    );
    await db.transaction(async (tx) => {
      await tx.insert(callAttempts).values({
        responseId,
        attemptNo,
        startedAt,
        latencyMs,
        // The adapter contract returns no status on success.
        httpStatus: null,
        outcome: 'ok',
        errorCode: null,
      });
      await tx
        .update(responses)
        .set({
          status: 'ok',
          lockedAt: null,
          model: answer.model,
          providerRequestId: answer.requestId ?? null,
          answerText: answer.text,
          citations: answer.citations,
          raw: answer.raw,
          latencyMs,
          inputTokens: answer.usage.inputTokens,
          outputTokens: answer.usage.outputTokens,
          searchCalls: answer.usage.searchCalls ?? null,
          costUsd,
          errorCode: null,
          errorMessage: null,
          completedAt: sql`now()`,
          // Set with the answer, so an answer is never saved without it.
          ...(deps.queue ? { parseStatus: 'queued' as const } : {}),
        })
        .where(eq(responses.id, responseId));
    });
    log.info({ attemptNo, latencyMs, costUsd }, 'answer saved');

    // After the commit: a task must not point at an answer that is not there
    // yet. If this fails the answer is still saved, and the sweeper enqueues
    // it later.
    if (deps.queue) {
      try {
        await enqueueParse(deps.queue, responseId);
      } catch (error) {
        log.warn({ err: error }, 'parse task not enqueued; the sweeper will');
      }
    }
    return 'ok';
  }
}
