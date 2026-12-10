// The worker: a private service that receives one task per HTTP request from
// the queue.
//
//   POST /tasks/parse    parse one answer            (from the `parse` queue)
//   POST /tasks/sweep    enqueue answers left behind (from Cloud Scheduler)
//
// A 2xx answer tells the queue the task is done. Anything else makes it
// deliver the task again later, up to the queue's attempt limit.

import { ParseTaskPayloadSchema, type TaskQueue } from '@tracker/core';
import {
  markParseFailed,
  parseResponse,
  sweepUnparsed,
} from '@tracker/core/parser';
import { RETRY_COUNT_HEADER } from '@tracker/core/queue';
import type { Database } from '@tracker/db';
import Fastify, { type FastifyInstance } from 'fastify';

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
  logger?: boolean;
  /** Replaced in tests, to make parsing fail. */
  parse?: typeof parseResponse;
  /** Runs when the server closes. `main.ts` closes the database pool here. */
  onClose?: () => Promise<void>;
}

/**
 * Builds the worker server without starting it, so a test can call it with
 * `app.inject()` and no open port.
 */
export function buildApp(opts: WorkerOptions): FastifyInstance {
  const maxAttempts = opts.maxAttempts ?? 5;
  const parse = opts.parse ?? parseResponse;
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

  app.post('/tasks/sweep', async (request, reply) => {
    if (!opts.queue) {
      return reply.code(503).send({ error: 'The worker has no queue.' });
    }
    const result = await sweepUnparsed(opts.db, opts.queue, {
      olderThanMs: opts.sweepOlderThanMs ?? 10 * 60 * 1000,
    });
    request.log.info(result, 'sweep done');
    return result;
  });

  return app;
}
