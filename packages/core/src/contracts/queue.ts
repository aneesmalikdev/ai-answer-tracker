// The contract between code that enqueues a task and the queue that delivers
// it to the worker.

import * as z from 'zod';

/**
 * A task queue. Cloud Tasks implements it in production and an in-process
 * queue implements it for development and tests.
 */
export interface TaskQueue {
  /**
   * Adds one task. `payload` is sent to the worker as a JSON body.
   *
   * - `dedupeKey`: the queue holds at most one task per key. Enqueueing a key
   *   the queue already holds resolves without adding a second task; it is not
   *   an error.
   * - `delaySeconds`: do not deliver before this much time has passed.
   *
   * Rejects when the queue could not accept the task. The caller must be able
   * to live with that, because a database commit can succeed and the enqueue
   * after it can fail.
   */
  enqueue(
    queue: string,
    payload: unknown,
    opts?: { dedupeKey?: string; delaySeconds?: number },
  ): Promise<void>;
}

export type EnqueueOptions = NonNullable<Parameters<TaskQueue['enqueue']>[2]>;

/** The name of the queue that carries parse tasks. */
export const PARSE_QUEUE = 'parse';

/** The body of one parse task: parse this answer with this parser version. */
export const ParseTaskPayloadSchema = z.object({
  /** `responses.id` */
  responseId: z.int().positive(),
  /** The PARSER_VERSION of the code that enqueued the task. */
  parserVersion: z.int().positive(),
});
export type ParseTaskPayload = z.infer<typeof ParseTaskPayloadSchema>;

/**
 * The dedupe key of a parse task: `parse-<responseId>-v<parserVersion>`. One
 * answer is parsed once per parser version, however often it is enqueued.
 */
export type ParseTaskDedupeKey = `parse-${number}-v${number}`;
