import {
  ANALYSE_QUEUE,
  ANALYSIS_VERSION,
  type AnalyseTaskPayload,
} from '../contracts/analysis.ts';
import type { TaskQueue } from '../contracts/queue.ts';

/**
 * Enqueues the task that sends one parsed answer to the model stage.
 *
 * The dedupe key is `analyse-<responseId>-v<analysisVersion>-p<parserVersion>`:
 * one task per answer for each pair of versions, however often it is
 * enqueued. The parser version is part of it because parsing an answer again
 * can change which brands it names. This plain name is the one for an answer
 * that was never read: the parse step, the sweeper and the backfill all use
 * it, so together they add one task.
 *
 * Cloud Tasks can refuse a name for up to 24 hours after its task has run.
 * `round` adds the suffix `-r<round>` to make a name that was not used yet.
 * The backfill passes one for an answer that has a reading row (failed, older
 * version, or missing a brand), whose plain name is used up; its round is the
 * time of the run to the second.
 */
export function enqueueAnalysis(
  queue: TaskQueue,
  responseId: number,
  parserVersion: number,
  round?: string,
): Promise<void> {
  const payload: AnalyseTaskPayload = {
    responseId,
    analysisVersion: ANALYSIS_VERSION,
  };
  const dedupeKey =
    `analyse-${responseId}-v${ANALYSIS_VERSION}-p${parserVersion}` +
    (round ? `-r${round}` : '');
  return queue.enqueue(ANALYSE_QUEUE, payload, { dedupeKey });
}
