// `pnpm parse:backfill`: enqueues a parse task for every answer that is not
// parsed by the current parser: never parsed, failed, or parsed by an older
// PARSER_VERSION. Run it after raising PARSER_VERSION.
//
// It needs a queue: WORKER_URL, and the TASKS_* settings for Cloud Tasks.
// It prints how many tasks it enqueued; the worker does the parsing.

import { createDb } from '@tracker/db';
import { sweepUnparsed } from '../parser/store.ts';
import { queueFromEnv } from '../queue/from-env.ts';

const queue = await queueFromEnv(process.env);
if (!queue) {
  console.error('Set WORKER_URL (and TASKS_* for Cloud Tasks) first.');
  process.exit(2);
}

const { db, pool } = createDb();
try {
  let total = 0;
  let failed = 0;
  // In batches by id, so one run can cover any number of answers.
  let afterId = 0;
  for (;;) {
    const batch = await sweepUnparsed(db, queue, {
      olderThanMs: 0,
      includeOutdated: true,
      limit: 500,
      afterId,
    });
    total += batch.enqueued;
    failed += batch.failed;
    if (batch.lastId === null) break;
    afterId = batch.lastId;
  }
  console.log(`Enqueued ${total} parse tasks; ${failed} could not be enqueued`);
  // The local queue delivers in this process: wait for it to finish.
  if ('idle' in queue) await (queue as { idle(): Promise<void> }).idle();
} finally {
  await pool.end();
}
