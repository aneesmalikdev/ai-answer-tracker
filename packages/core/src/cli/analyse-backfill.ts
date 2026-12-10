// `pnpm analyse:backfill`: enqueues an analysis task for every parsed answer
// the model stage has not read with the current ANALYSIS_VERSION: never read,
// failed, read by an older version, or missing a brand the parser has found
// since. Run it after turning the stage on, after raising ANALYSIS_VERSION,
// and after a parse backfill.
//
// It needs a queue: WORKER_URL, and the TASKS_* settings for Cloud Tasks.
// It prints how many tasks it enqueued; the worker does the reading.

import { createDb } from '@tracker/db';
import { sweepUnanalysed } from '../analysis/store.ts';
import { queueFromEnv } from '../queue/from-env.ts';

const queue = await queueFromEnv(process.env);
if (!queue) {
  console.error('Set WORKER_URL (and TASKS_* for Cloud Tasks) first.');
  process.exit(2);
}

// The hour of this run, such as 2026121014. It is part of each task's dedupe
// key, so a second backfill an hour later can enqueue the same answers again.
const round = new Date().toISOString().slice(0, 13).replace(/\D/g, '');

const { db, pool } = createDb();
try {
  let total = 0;
  let failed = 0;
  // In batches by id, so one run can cover any number of answers.
  let afterId = 0;
  for (;;) {
    const batch = await sweepUnanalysed(db, queue, {
      olderThanMs: 0,
      includeOutdated: true,
      limit: 500,
      afterId,
      round,
    });
    total += batch.enqueued;
    failed += batch.failed;
    if (batch.lastId === null) break;
    afterId = batch.lastId;
  }
  console.log(
    `Enqueued ${total} analysis tasks; ${failed} could not be enqueued`,
  );
  // The local queue delivers in this process: wait for it to finish.
  if ('idle' in queue) await (queue as { idle(): Promise<void> }).idle();
} finally {
  await pool.end();
}
