// The parser's side of the database: parse one stored answer and save the
// result, and find the answers that still wait to be parsed. The worker calls
// these for the `parse` and `sweep` tasks.

import {
  brands,
  citations,
  mentions,
  responses,
  runs,
  type Database,
} from '@tracker/db';
import { and, asc, eq, gt, inArray, lt, ne, or, sql } from 'drizzle-orm';
import { PARSER_VERSION } from '../contracts/parser.ts';
import type { TaskQueue } from '../contracts/queue.ts';
import { enqueueParse } from '../queue/parse-task.ts';
import { parseAnswer } from './parse.ts';

export type ParseOutcome =
  /** Mentions and citations were written. */
  | 'parsed'
  /** Already parsed at the wanted version or a later one. Nothing changed. */
  | 'already_parsed'
  /** No such answer, or it has no text to parse. Nothing changed. */
  | 'nothing_to_parse';

/**
 * Parses one answer and replaces its mentions and citations, in one
 * transaction. Safe to call twice for the same answer: the row is locked, and
 * the second call finds it parsed.
 */
export async function parseResponse(
  db: Database,
  responseId: number,
  wantedVersion: number = PARSER_VERSION,
): Promise<ParseOutcome> {
  return db.transaction(async (tx) => {
    const [answer] = await tx
      .select({
        status: responses.status,
        answerText: responses.answerText,
        citations: responses.citations,
        parseStatus: responses.parseStatus,
        parserVersion: responses.parserVersion,
        projectId: runs.projectId,
      })
      .from(responses)
      .innerJoin(runs, eq(runs.id, responses.runId))
      .where(eq(responses.id, responseId))
      // Two deliveries of one task wait here, one after the other.
      .for('update', { of: responses });

    if (!answer || answer.status !== 'ok' || answer.answerText === null) {
      return 'nothing_to_parse';
    }
    if (
      answer.parseStatus === 'parsed' &&
      (answer.parserVersion ?? 0) >= wantedVersion
    ) {
      return 'already_parsed';
    }

    const projectBrands = await tx
      .select()
      .from(brands)
      .where(eq(brands.projectId, answer.projectId));
    const parsed = parseAnswer({
      text: answer.answerText,
      citations: answer.citations ?? [],
      brands: projectBrands,
    });

    await tx.delete(mentions).where(eq(mentions.responseId, responseId));
    await tx.delete(citations).where(eq(citations.responseId, responseId));
    if (parsed.mentions.length > 0) {
      await tx.insert(mentions).values(
        parsed.mentions.map((mention) => ({
          ...mention,
          responseId,
          parserVersion: PARSER_VERSION,
        })),
      );
    }
    if (parsed.citations.length > 0) {
      await tx
        .insert(citations)
        .values(parsed.citations.map((c) => ({ ...c, responseId })));
    }
    await tx
      .update(responses)
      .set({
        parseStatus: 'parsed',
        parserVersion: PARSER_VERSION,
        parsedAt: sql`now()`,
      })
      .where(eq(responses.id, responseId));
    return 'parsed';
  });
}

/** Gives up on an answer after its last delivery. A parsed answer is left alone. */
export async function markParseFailed(
  db: Database,
  responseId: number,
): Promise<void> {
  await db
    .update(responses)
    .set({ parseStatus: 'failed' })
    .where(
      and(eq(responses.id, responseId), ne(responses.parseStatus, 'parsed')),
    );
}

export interface SweepOptions {
  /** Only answers saved at least this long ago: newer ones may have a task on its way. */
  olderThanMs: number;
  /** The most answers one sweep enqueues. */
  limit?: number;
  /** Only answers with a higher id: the `lastId` of the batch before. */
  afterId?: number;
  /**
   * Also answers parsed by an older parser version, and answers whose parsing
   * failed. This is the backfill after the parser changes.
   */
  includeOutdated?: boolean;
}

/**
 * Enqueues a parse task for every `ok` answer that still waits: the ones
 * whose task was never created, because a database commit can succeed and the
 * enqueue after it can fail. Enqueueing an answer whose task already exists
 * is harmless, because the dedupe key is the same.
 */
export async function sweepUnparsed(
  db: Database,
  queue: TaskQueue,
  opts: SweepOptions,
): Promise<{ enqueued: number; failed: number; lastId: number | null }> {
  const waiting = and(
    inArray(responses.parseStatus, ['none', 'queued']),
    lt(
      responses.completedAt,
      sql`now() - make_interval(secs => ${opts.olderThanMs / 1000})`,
    ),
  );
  const outdated = or(
    eq(responses.parseStatus, 'failed'),
    and(
      eq(responses.parseStatus, 'parsed'),
      lt(responses.parserVersion, PARSER_VERSION),
    ),
  );
  const rows = await db
    .select({ id: responses.id })
    .from(responses)
    .where(
      and(
        eq(responses.status, 'ok'),
        gt(responses.id, opts.afterId ?? 0),
        opts.includeOutdated ? or(waiting, outdated) : waiting,
      ),
    )
    .orderBy(asc(responses.id))
    .limit(opts.limit ?? 1000);

  const enqueued: number[] = [];
  let failed = 0;
  for (const { id } of rows) {
    try {
      await enqueueParse(queue, id);
      enqueued.push(id);
    } catch {
      failed++;
    }
  }
  if (enqueued.length > 0) {
    // An answer parsed by an older version stays `parsed`, so its mentions
    // stay in the metrics until the new ones replace them.
    await db
      .update(responses)
      .set({ parseStatus: 'queued' })
      .where(
        and(
          inArray(responses.id, enqueued),
          inArray(responses.parseStatus, ['none', 'failed']),
        ),
      );
  }
  return {
    enqueued: enqueued.length,
    failed,
    // Null when there was nothing left to look at.
    lastId: rows.at(-1)?.id ?? null,
  };
}
