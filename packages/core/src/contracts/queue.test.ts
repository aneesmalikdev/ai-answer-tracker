import { describe, expect, expectTypeOf, it } from 'vitest';
import {
  PARSE_QUEUE,
  ParseTaskPayloadSchema,
  type ParseTaskDedupeKey,
  type ParseTaskPayload,
  type TaskQueue,
} from './queue.ts';

describe('parse task payload', () => {
  it('accepts a response id and a parser version', () => {
    expect(
      ParseTaskPayloadSchema.parse({ responseId: 42, parserVersion: 1 }),
    ).toEqual({ responseId: 42, parserVersion: 1 });
  });

  it.each([
    ['a missing parser version', { responseId: 42 }],
    ['an id sent as a string', { responseId: '42', parserVersion: 1 }],
    ['a fractional id', { responseId: 4.2, parserVersion: 1 }],
    ['a version of zero', { responseId: 42, parserVersion: 0 }],
  ])('rejects %s', (_name, body) => {
    expect(ParseTaskPayloadSchema.safeParse(body).success).toBe(false);
  });
});

describe('TaskQueue', () => {
  it('can be implemented and called as the contract describes', async () => {
    const sent: unknown[] = [];
    const queue: TaskQueue = {
      async enqueue(name, payload, opts) {
        sent.push({ name, payload, opts });
      },
    };
    const payload: ParseTaskPayload = { responseId: 42, parserVersion: 1 };
    const dedupeKey: ParseTaskDedupeKey = `parse-${payload.responseId}-v${payload.parserVersion}`;

    await queue.enqueue(PARSE_QUEUE, payload, { dedupeKey });

    expect(sent).toEqual([
      { name: 'parse', payload, opts: { dedupeKey: 'parse-42-v1' } },
    ]);
    expectTypeOf<ParseTaskDedupeKey>().toExtend<string>();
  });
});
