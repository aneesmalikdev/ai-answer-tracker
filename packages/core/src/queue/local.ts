// The queue for development and tests: it delivers each task itself, in this
// process, and retries a failed delivery as Cloud Tasks would. No emulator.

import type { TaskQueue } from '../contracts/queue.ts';

/**
 * Sends one task to the worker and resolves with the HTTP status it answered.
 * `retryCount` is 0 on the first delivery, as in Cloud Tasks' header.
 */
export type Deliver = (
  queue: string,
  payload: unknown,
  retryCount: number,
) => Promise<number>;

/** The header in which Cloud Tasks tells the worker how often it has retried. */
export const RETRY_COUNT_HEADER = 'x-cloudtasks-taskretrycount';

export interface LocalQueueOptions {
  deliver: Deliver;
  /** Deliveries per task, the first one included. */
  maxAttempts?: number;
  /** The wait before the first retry; each later wait is twice as long. */
  backoffMs?: number;
  /** Replaced in tests, so retries do not really wait. */
  sleep?: (ms: number) => Promise<void>;
}

export interface LocalQueue extends TaskQueue {
  /** Resolves when every task enqueued so far has been delivered or given up. */
  idle(): Promise<void>;
}

/** A `Deliver` that POSTs to `<workerUrl>/tasks/<queue>`, like the real queue. */
export function httpDelivery(workerUrl: string): Deliver {
  return async (queue, payload, retryCount) => {
    const response = await fetch(new URL(`/tasks/${queue}`, workerUrl), {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        [RETRY_COUNT_HEADER]: String(retryCount),
      },
      body: JSON.stringify(payload),
    });
    return response.status;
  };
}

export function createLocalQueue(opts: LocalQueueOptions): LocalQueue {
  const maxAttempts = opts.maxAttempts ?? 5;
  const backoffMs = opts.backoffMs ?? 200;
  const sleep =
    opts.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const seenKeys = new Set<string>();
  const inFlight = new Set<Promise<void>>();

  async function run(queue: string, payload: unknown, delayMs: number) {
    if (delayMs > 0) await sleep(delayMs);
    for (let retry = 0; retry < maxAttempts; retry++) {
      if (retry > 0) await sleep(backoffMs * 2 ** (retry - 1));
      try {
        const status = await opts.deliver(queue, payload, retry);
        if (status >= 200 && status < 300) return;
      } catch {
        // The worker could not be reached: the same as a failed delivery.
      }
    }
  }

  return {
    async enqueue(queue, payload, options = {}) {
      if (options.dedupeKey !== undefined) {
        if (seenKeys.has(options.dedupeKey)) return;
        seenKeys.add(options.dedupeKey);
      }
      // Delivery runs in the background, as with a real queue: `enqueue`
      // resolves once the task is accepted.
      const task = run(queue, payload, (options.delaySeconds ?? 0) * 1000);
      inFlight.add(task);
      void task.finally(() => inFlight.delete(task));
    },
    async idle() {
      while (inFlight.size > 0) await Promise.all(inFlight);
    },
  };
}
