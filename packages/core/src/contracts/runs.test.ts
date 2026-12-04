import type { ResponseStatus, RunStatus, RunTrigger } from '@tracker/db';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import {
  RUN_LIST_MAX_LIMIT,
  RunDetailSchema,
  RunListQuerySchema,
  RunListSchema,
  RunStatusSchema,
  RunTriggerSchema,
  type ResponseCounts,
  type RunSummary,
} from './runs.ts';

const summary: RunSummary = {
  id: 12,
  projectId: 1,
  slot: '2026-12-04T06:00:00.000Z',
  trigger: 'schedule',
  status: 'partial',
  samplesPerPrompt: 1,
  startedAt: '2026-12-04T06:00:03.120Z',
  finishedAt: '2026-12-04T06:04:40.000Z',
  counts: { pending: 0, running: 0, ok: 78, failed: 2 },
  costUsd: 1.31,
};

describe('GET /runs query', () => {
  it('reads ids and the limit from query-string text', () => {
    expect(
      RunListQuerySchema.parse({
        projectId: '1',
        status: 'done',
        from: '2026-12-04',
        to: '2026-12-05',
        limit: '20',
        cursor: '12',
      }),
    ).toEqual({
      projectId: 1,
      status: 'done',
      from: '2026-12-04',
      to: '2026-12-05',
      limit: 20,
      cursor: 12,
    });
  });

  it('needs no filter and defaults to 100 rows', () => {
    expect(RunListQuerySchema.parse({})).toEqual({ limit: 100 });
  });

  it.each([
    ['an id that is not a number', { projectId: 'abc' }],
    ['an unknown status', { status: 'failed' }],
    ['a date that is not a day', { from: '2026-12-04T06:00:00Z' }],
    ['a limit above the maximum', { limit: String(RUN_LIST_MAX_LIMIT + 1) }],
    ['a limit of zero', { limit: '0' }],
  ])('rejects %s', (_case, query) => {
    expect(RunListQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('run bodies', () => {
  it('accepts a page of runs', () => {
    const list = { items: [summary], total: 31, nextCursor: 12 };
    expect(RunListSchema.parse(list)).toEqual(list);
  });

  it('accepts a run that has not started', () => {
    const planned = {
      ...summary,
      status: 'planned',
      startedAt: null,
      finishedAt: null,
      counts: { pending: 80, running: 0, ok: 0, failed: 0 },
      costUsd: 0,
    };
    const list = { items: [planned], total: 1, nextCursor: null };
    expect(RunListSchema.parse(list)).toEqual(list);
  });

  it('accepts a run split by engine', () => {
    const detail = {
      ...summary,
      engines: [
        {
          engine: {
            id: 'openai',
            label: 'OpenAI API, web search on',
            model: 'example-1',
          },
          counts: { pending: 0, running: 0, ok: 19, failed: 1 },
          costUsd: 0.7,
        },
      ],
    };
    expect(RunDetailSchema.parse(detail)).toEqual(detail);
  });

  it('requires every status in the counts', () => {
    expect(
      RunDetailSchema.safeParse({
        ...summary,
        counts: { ok: 78, failed: 2 },
        engines: [],
      }).success,
    ).toBe(false);
  });

  it('uses the same values as the database', () => {
    expectTypeOf<z.infer<typeof RunStatusSchema>>().toEqualTypeOf<RunStatus>();
    expectTypeOf<
      z.infer<typeof RunTriggerSchema>
    >().toEqualTypeOf<RunTrigger>();
    expectTypeOf<keyof ResponseCounts>().toEqualTypeOf<ResponseStatus>();
  });
});
