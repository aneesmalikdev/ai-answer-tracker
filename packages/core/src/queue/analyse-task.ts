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
 * can change which brands it names. `round` adds a suffix, so a backfill can
 * enqueue an answer again whose earlier task has been used up.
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
