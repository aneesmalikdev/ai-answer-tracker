import { PARSER_VERSION } from '../contracts/parser.ts';
import {
  PARSE_QUEUE,
  type ParseTaskDedupeKey,
  type ParseTaskPayload,
  type TaskQueue,
} from '../contracts/queue.ts';

/** Enqueues the task that parses one answer with the current parser. */
export function enqueueParse(
  queue: TaskQueue,
  responseId: number,
): Promise<void> {
  const payload: ParseTaskPayload = {
    responseId,
    parserVersion: PARSER_VERSION,
  };
  const dedupeKey: ParseTaskDedupeKey = `parse-${responseId}-v${PARSER_VERSION}`;
  return queue.enqueue(PARSE_QUEUE, payload, { dedupeKey });
}
