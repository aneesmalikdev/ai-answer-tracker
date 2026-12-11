// The worker: a private service that receives one task per HTTP request from
// the queue.
//
//   POST /tasks/parse    parse one answer                 (from the `parse` queue)
//   POST /tasks/analyse  read one answer with the model   (from the `analyse` queue)
//   POST /tasks/sweep    enqueue answers left behind      (from Cloud Scheduler)
//
// A 2xx answer tells the queue the task is done. Anything else makes it
// deliver the task again later, up to the queue's attempt limit.

import {
  AnalyseTaskPayloadSchema,
  EngineError,
  PARSER_VERSION,
  ParseTaskPayloadSchema,
  type AnswerAnalyser,
  type TaskQueue,
} from '@tracker/core';
import {
  analyseResponse,
  markAnalysisFailed,
  sweepUnanalysed,
} from '@tracker/core/analysis';
import {
  markParseFailed,
  parseResponse,
  sweepUnparsed,
} from '@tracker/core/parser';
import { enqueueAnalysis, RETRY_COUNT_HEADER } from '@tracker/core/queue';
import type { Database } from '@tracker/db';
import Fastify, {
  type FastifyInstance,
  type FastifyServerOptions,
} from 'fastify';

/**
 * How many deliveries an analysis task gets when the model call fails with a
 * permanent error, such as a wrong key or a rejected request. The answer is
 * marked `failed` on the last of them. Any other error is retried up to the
 * queue's attempt limit.
 */
export const PERMANENT_ERROR_ATTEMPTS = 3;

/** Stored for a failed answer when the real reason could not be stored. */
export const FAILURE_NOT_STORED =
  'The analysis failed; the reason could not be stored';

export interface WorkerOptions {
  db: Database;
  /** Where the sweeper enqueues. Without it, `/tasks/sweep` answers 503. */
  queue?: TaskQueue;
  /**
   * The parse queue's attempt limit. On a task's last delivery a failing
   * answer is marked `failed`, so it cannot block the queue for ever.
   */
  maxAttempts?: number;
  /** The sweeper leaves answers newer than this alone. */
  sweepOlderThanMs?: number;
  /**
   * The model that reads parsed answers. Without it the model stage is off:
   * nothing is enqueued for it, and `/tasks/analyse` does nothing.
   */
  analyser?: AnswerAnalyser;
  /**
   * The analyse queue's attempt limit. On the last delivery a failing answer
   * is marked `failed`. A permanent error ends the task earlier, on delivery
   * PERMANENT_ERROR_ATTEMPTS.
   */
  analyseMaxAttempts?: number;
  /** The model is not called once today's analysis cost has reached this many US dollars. */
  analysisDailyBudgetUsd?: number;
  /** Replaced in tests, to make the model stage fail. */
  analyse?: typeof analyseResponse;
  /** Replaced in tests, to make storing a failure fail. */
  markFailed?: typeof markAnalysisFailed;
  /** `true` in `main.ts`. A test passes a stream to read the log lines. */
  logger?: FastifyServerOptions['logger'];
  /** Replaced in tests, to make parsing fail. */
  parse?: typeof parseResponse;
  /** Runs when the server closes. `main.ts` closes the database pool here. */
  onClose?: () => Promise<void>;
}

/**
 * Reads the ANALYSIS_DAILY_BUDGET_USD setting. Unset or empty means no cap.
 * Anything else must be a number of at least 0, or this throws: a value such
 * as `$2` would become NaN, which no amount reaches, and the cap would be off
 * without a word.
 */
export function dailyBudgetFromEnv(
  value: string | undefined,
): number | undefined {
  const text = value?.trim() ?? '';
  if (text === '') return undefined;
  const budget = Number(text);
  if (!Number.isFinite(budget) || budget < 0) {
    throw new Error(
      `ANALYSIS_DAILY_BUDGET_USD is "${text}". It must be a number of US dollars, 0 or more, such as 2 or 0.5. Leave it empty for no cap.`,
    );
  }
  return budget;
}

/**
 * Builds the worker server without starting it, so a test can call it with
 * `app.inject()` and no open port.
 */
export function buildApp(opts: WorkerOptions): FastifyInstance {
  const maxAttempts = opts.maxAttempts ?? 5;
  const parse = opts.parse ?? parseResponse;
  const analyseMaxAttempts = opts.analyseMaxAttempts ?? 20;
  const analyse = opts.analyse ?? analyseResponse;
  const markFailed = opts.markFailed ?? markAnalysisFailed;
  // Fastify logs with pino, as JSON.
  const app = Fastify({ logger: opts.logger ?? false });
  if (opts.onClose) app.addHook('onClose', opts.onClose);

  // Liveness only: it does not query the database.
  app.get('/health', async () => ({ status: 'ok' }));

  app.post('/tasks/parse', async (request, reply) => {
    const payload = ParseTaskPayloadSchema.safeParse(request.body);
    if (!payload.success) {
      // No retry can fix a malformed task. The queue drops it at its limit.
      request.log.error({ body: request.body }, 'parse task is not valid');
      return reply.code(400).send({ outcome: 'invalid' });
    }
    const { responseId, parserVersion } = payload.data;
    // 0 on the first delivery, as Cloud Tasks counts.
    const retryCount = Number(request.headers[RETRY_COUNT_HEADER] ?? 0) || 0;

    try {
      const outcome = await parse(opts.db, responseId, parserVersion);
      request.log.info({ responseId, outcome }, 'parse task done');
      if (outcome === 'parsed' && opts.analyser && opts.queue) {
        // The answer's brands are known now: hand it to the model stage. A
        // failed enqueue is not a failed parse; the sweeper finds the answer.
        await enqueueAnalysis(opts.queue, responseId, PARSER_VERSION).catch(
          (err: unknown) =>
            request.log.warn({ err, responseId }, 'analysis was not enqueued'),
        );
      }
      return { outcome };
    } catch (error) {
      if (retryCount + 1 < maxAttempts) {
        request.log.warn(
          { err: error, responseId, retryCount },
          'parse failed',
        );
        return reply.code(500).send({ outcome: 'retry' });
      }
      await markParseFailed(opts.db, responseId);
      request.log.error(
        { err: error, responseId, retryCount },
        'parse failed on the last attempt; marked failed',
      );
      return { outcome: 'failed' };
    }
  });

  app.post('/tasks/analyse', async (request, reply) => {
    const payload = AnalyseTaskPayloadSchema.safeParse(request.body);
    if (!payload.success) {
      request.log.error({ body: request.body }, 'analyse task is not valid');
      return reply.code(400).send({ outcome: 'invalid' });
    }
    // A task that arrives while the stage is off is dropped, not retried.
    if (!opts.analyser) return { outcome: 'disabled' };
    const { responseId, analysisVersion } = payload.data;
    const retryCount = Number(request.headers[RETRY_COUNT_HEADER] ?? 0) || 0;

    try {
      const outcome = await analyse(opts.db, opts.analyser, responseId, {
        wantedVersion: analysisVersion,
        dailyBudgetUsd: opts.analysisDailyBudgetUsd,
      });
      request.log.info({ responseId, outcome }, 'analyse task done');
      return { outcome };
    } catch (error) {
      const delivery = retryCount + 1;
      const permanent =
        error instanceof EngineError && error.kind === 'permanent';
      // The rule that ends the task on this delivery, if one does. Trying a
      // wrong key or a rejected request for a day cannot help; the first
      // deliveries cover an error that was classed permanent by mistake.
      // Deliveries are counted from the task's first one, whatever failed.
      const rule =
        delivery >= analyseMaxAttempts
          ? 'last_attempt'
          : permanent && delivery >= PERMANENT_ERROR_ATTEMPTS
            ? 'permanent_error'
            : undefined;
      if (rule === undefined) {
        request.log.warn(
          { err: error, responseId, retryCount, permanent },
          'analysis failed; the queue delivers the task again',
        );
        return reply.code(500).send({ outcome: 'retry' });
      }

      // False when the answer has a finished reading, which is kept.
      let marked: boolean;
      try {
        marked = await markFailed(opts.db, opts.analyser, responseId, error);
      } catch (markError) {
        // Without a row the answer would stay unread for ever: the sweeper
        // would enqueue it again and again. Try once more with a message
        // that cannot be the cause.
        request.log.error(
          { err: markError, responseId },
          'the failure could not be stored; storing a fixed message instead',
        );
        try {
          marked = await markFailed(
            opts.db,
            opts.analyser,
            responseId,
            FAILURE_NOT_STORED,
          );
        } catch (secondError) {
          request.log.error(
            {
              err: secondError,
              reason: error instanceof Error ? error.message : String(error),
              responseId,
              retryCount,
              rule,
            },
            'analysis failed and could not be marked failed',
          );
          // If the queue still has a delivery left, it tries again.
          return reply.code(500).send({ outcome: 'retry' });
        }
      }
      const ended =
        rule === 'last_attempt'
          ? 'analysis failed on the last attempt'
          : `analysis failed with a permanent error on delivery ${delivery}`;
      request.log.error(
        { err: error, responseId, retryCount, rule, marked },
        marked
          ? `${ended}; marked failed`
          : `${ended}; the answer keeps its earlier reading`,
      );
      return { outcome: marked ? 'failed' : 'kept_earlier_reading' };
    }
  });

  app.post('/tasks/sweep', async (request, reply) => {
    if (!opts.queue) {
      return reply.code(503).send({ error: 'The worker has no queue.' });
    }
    const olderThanMs = opts.sweepOlderThanMs ?? 10 * 60 * 1000;
    const result = await sweepUnparsed(opts.db, opts.queue, { olderThanMs });
    // Parsed answers the model stage has not seen, when the stage is on.
    const analysis = opts.analyser
      ? await sweepUnanalysed(opts.db, opts.queue, { olderThanMs })
      : undefined;
    request.log.info({ ...result, analysis }, 'sweep done');
    return analysis ? { ...result, analysis } : result;
  });

  return app;
}
