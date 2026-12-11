// `pnpm analyse:backfill`: enqueues an analysis task for every parsed answer
// the model stage has not read with the current ANALYSIS_VERSION: never read,
// failed, read by an older version, or missing a brand the parser has found
// since. Run it after turning the stage on, after raising ANALYSIS_VERSION,
// and after a parse backfill.
//
// It needs a queue: WORKER_URL, and the TASKS_* settings for Cloud Tasks.
// It prints what the queue accepted; the worker does the reading. It ends
// with exit code 1 when a task could not be enqueued.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { createDb, type Database } from '@tracker/db';
import { sweepUnanalysed } from '../analysis/store.ts';
import type { TaskQueue } from '../contracts/queue.ts';
import { queueFromEnv } from '../queue/from-env.ts';

/**
 * The round of one run: its start time to the second, such as
 * 20261210143005. It is part of the task name of every answer that is read
 * again, so each run makes names the queue has not seen. A round by the hour
 * made a second run in the same hour do nothing.
 */
export function backfillRound(now: Date): string {
  return now.toISOString().slice(0, 19).replace(/\D/g, '');
}

export interface BackfillOptions {
  /** When the run started. The round is made from it. */
  now?: Date;
  /** How many answers one query fetches. */
  batchSize?: number;
  /**
   * Only the answers of these projects whose finished reading misses a brand
   * the parser has found since, and nothing else that waits. `pnpm promote`
   * runs the backfill this way.
   */
  missingBrandIn?: readonly number[];
}

/** A count of tasks as it is printed: "1 task", "12 tasks". */
const tasks = (count: number) => `${count} ${count === 1 ? 'task' : 'tasks'}`;

export interface BackfillOutcome {
  /** What the script prints. */
  lines: string[];
  /** Printed as an error when tasks could not be enqueued; null otherwise. */
  error: string | null;
  /** 1 when a task could not be enqueued, so the job counts as failed. */
  exitCode: 0 | 1;
}

/**
 * Enqueues every answer that waits for a reading and reports it.
 *
 * A never-read answer goes under the plain task name, the one the parse step
 * and the sweeper use, so the sweeper adds no second task for it. An answer
 * that has a reading row goes under a name with this run's round.
 *
 * With `missingBrandIn` it enqueues less: see BackfillOptions.
 */
export async function runAnalyseBackfill(
  db: Database,
  queue: TaskQueue,
  opts: BackfillOptions = {},
): Promise<BackfillOutcome> {
  const round = backfillRound(opts.now ?? new Date());
  let neverRead = 0;
  let again = 0;
  let failed = 0;
  let firstError: string | null = null;
  // In batches by id, so one run can cover any number of answers. Enqueueing
  // changes no row, so every answer still matches afterwards: the loop ends
  // because each batch starts after the last id of the one before.
  let afterId = 0;
  for (;;) {
    const batch = await sweepUnanalysed(db, queue, {
      olderThanMs: 0,
      includeOutdated: true,
      limit: opts.batchSize ?? 500,
      afterId,
      round,
      missingBrandIn: opts.missingBrandIn,
    });
    neverRead += batch.enqueued - batch.outdated;
    again += batch.outdated;
    failed += batch.failed;
    firstError ??= batch.firstError;
    if (batch.lastId === null) break;
    afterId = batch.lastId;
  }

  // The queue answers the same for a new task and for a name it already
  // holds or has used in the last 24 hours, so "accepted" is all that is known.
  const lines =
    opts.missingBrandIn === undefined
      ? [
          `Analysis backfill, round ${round}.`,
          `Never read: the queue accepted ${neverRead} tasks under their plain names. It does not say which of them are new: a name that has a task, or had one in the last 24 hours, adds none.`,
          `To read again (failed, older version, or missing a brand): the queue accepted ${again} tasks under names of this round.`,
        ]
      : again + failed === 0
        ? ['Model stage: no reading misses a brand.']
        : [
            `Model stage, to read again (missing a brand): the queue accepted ${tasks(again)} under names of round ${round}.`,
          ];
  if (failed === 0) return { lines, error: null, exitCode: 0 };
  // An answer that misses a brand still does on the next run, which finds it.
  const retry =
    opts.missingBrandIn === undefined
      ? ''
      : ' The next run of `pnpm promote` tries them again.';
  return {
    lines,
    error: `Could not be enqueued: ${tasks(failed)}.${retry} The first error: ${firstError ?? 'unknown'}`,
    exitCode: 1,
  };
}

/**
 * True when this file is the script that was started. A test imports it and
 * calls runAnalyseBackfill itself.
 */
function startedAsScript(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (startedAsScript()) {
  const queue = await queueFromEnv(process.env);
  if (!queue) {
    console.error('Set WORKER_URL (and TASKS_* for Cloud Tasks) first.');
    process.exit(2);
  }

  const { db, pool } = createDb();
  try {
    const outcome = await runAnalyseBackfill(db, queue);
    for (const line of outcome.lines) console.log(line);
    if (outcome.error !== null) console.error(outcome.error);
    process.exitCode = outcome.exitCode;
    // The local queue delivers in this process: wait for it to finish.
    if ('idle' in queue) await (queue as { idle(): Promise<void> }).idle();
  } finally {
    await pool.end();
  }
}
