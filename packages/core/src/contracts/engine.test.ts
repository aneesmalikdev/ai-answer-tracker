import type { ResponseRow } from '@tracker/db';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import {
  ENGINE_IDS,
  EngineError,
  EngineIdSchema,
  type EngineAnswer,
  type EngineId,
} from './engine.ts';

describe('EngineError', () => {
  it('carries its kind, status, and retry delay', () => {
    const cause = new Error('socket hang up');
    const error = new EngineError('retryable', 'rate limited', {
      httpStatus: 429,
      retryAfterMs: 2000,
      cause,
    });

    expect(error).toBeInstanceOf(EngineError);
    expect(error).toBeInstanceOf(Error);
    expect(error).toMatchObject({
      name: 'EngineError',
      kind: 'retryable',
      message: 'rate limited',
      httpStatus: 429,
      retryAfterMs: 2000,
      cause,
    });
  });

  it('leaves the optional fields undefined when they are not given', () => {
    const error = new EngineError('timeout', 'no answer in 120 seconds');

    expect(error.kind).toBe('timeout');
    expect(error.httpStatus).toBeUndefined();
    expect(error.retryAfterMs).toBeUndefined();
  });
});

describe('engine ids', () => {
  it('lists the four engines', () => {
    expect(ENGINE_IDS).toEqual(['openai', 'anthropic', 'google', 'perplexity']);
    expect(EngineIdSchema.safeParse('google').success).toBe(true);
    expect(EngineIdSchema.safeParse('fake').success).toBe(false);
  });

  // The checks below run in `pnpm typecheck`, not at test time.
  it('has one list, one schema, and one type that agree', () => {
    expectTypeOf<(typeof ENGINE_IDS)[number]>().toEqualTypeOf<EngineId>();
    expectTypeOf<z.infer<typeof EngineIdSchema>>().toEqualTypeOf<EngineId>();
  });

  it("stores an answer's citations in responses.citations as they are", () => {
    expectTypeOf<EngineAnswer['citations']>().toEqualTypeOf<
      NonNullable<ResponseRow['citations']>
    >();
  });
});
