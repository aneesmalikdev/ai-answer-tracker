import type {
  AttemptOutcome,
  CallAttemptRow,
  ParseStatus,
  ResponseStatus,
} from '@tracker/db';
import { describe, expect, expectTypeOf, it } from 'vitest';
import type * as z from 'zod';
import type { MentionAnalysis } from './analysis.ts';
import type { ParsedCitation, ParsedMention } from './parser.ts';
import {
  AttemptOutcomeSchema,
  ParseStatusSchema,
  RESPONSE_LIST_MAX_LIMIT,
  ResponseDetailSchema,
  ResponseListQuerySchema,
  ResponseListSchema,
  ResponseStatusSchema,
  type CallAttempt,
  type ResponseCitation,
  type ResponseDetail,
  type ResponseMention,
  type ResponseSummary,
} from './responses.ts';

const engine = {
  id: 'openai',
  label: 'OpenAI API, web search on',
  model: 'example-1',
} as const;

const summary: ResponseSummary = {
  id: 501,
  runId: 12,
  slot: '2026-12-04T09:00:00.000Z',
  prompt: { id: 3, text: 'Which tool is best?' },
  engineId: 'openai',
  sampleNo: 2,
  status: 'ok',
  parseStatus: 'parsed',
  firstBrand: { id: 7, name: 'Acme' },
  completedAt: '2026-12-04T09:00:41.250Z',
  latencyMs: 6200,
};

describe('GET /responses query', () => {
  it('reads ids and the limit from query-string text', () => {
    expect(
      ResponseListQuerySchema.parse({
        projectId: '1',
        promptId: '3',
        engineId: 'google',
        brandId: '7',
        status: 'ok',
        from: '2026-12-04',
        to: '2026-12-05',
        limit: '50',
        cursor: '480',
      }),
    ).toEqual({
      projectId: 1,
      promptId: 3,
      engineId: 'google',
      brandId: 7,
      status: 'ok',
      from: '2026-12-04',
      to: '2026-12-05',
      limit: 50,
      cursor: 480,
    });
  });

  it('needs no filter and defaults to 100 rows', () => {
    expect(ResponseListQuerySchema.parse({})).toEqual({ limit: 100 });
  });

  it.each([
    ['an id that is not a number', { promptId: 'abc' }],
    ['an empty id', { runId: '' }],
    ['an id of zero', { brandId: '0' }],
    ['an unknown engine', { engineId: 'fake' }],
    ['an unknown status', { status: 'done' }],
    [
      'a limit above the maximum',
      { limit: String(RESPONSE_LIST_MAX_LIMIT + 1) },
    ],
    ['a timestamp where a day is expected', { from: '2026-12-04T00:00:00Z' }],
  ])('rejects %s', (_name, query) => {
    expect(ResponseListQuerySchema.safeParse(query).success).toBe(false);
  });
});

describe('GET /responses body', () => {
  it('accepts a page of answers', () => {
    const body = {
      items: [
        summary,
        {
          ...summary,
          id: 500,
          sampleNo: 1,
          status: 'pending',
          parseStatus: 'none',
          firstBrand: null,
          completedAt: null,
          latencyMs: null,
        },
      ],
      total: 72,
      nextCursor: 500,
      engines: [engine],
    };

    expect(ResponseListSchema.parse(body)).toEqual(body);
  });

  it('accepts an empty last page', () => {
    const body = { items: [], total: 0, nextCursor: null, engines: [engine] };

    expect(ResponseListSchema.parse(body)).toEqual(body);
  });

  it('rejects a list without its total', () => {
    const body = { items: [], nextCursor: null, engines: [engine] };

    expect(ResponseListSchema.safeParse(body).success).toBe(false);
  });
});

describe('GET /responses/:id body', () => {
  const detail: ResponseDetail = {
    ...summary,
    engine,
    answerText: 'Acme and Globex are the usual picks.',
    model: 'example-1-2026-11',
    inputTokens: 18,
    outputTokens: 412,
    searchCalls: 2,
    costUsd: 0.021375,
    errorCode: null,
    errorMessage: null,
    callAttempts: [
      {
        attemptNo: 1,
        startedAt: '2026-12-04T09:00:02.000Z',
        latencyMs: 30000,
        httpStatus: 429,
        outcome: 'retryable_error',
        errorCode: 'rate_limited',
      },
      {
        attemptNo: 2,
        startedAt: '2026-12-04T09:00:35.000Z',
        latencyMs: 6200,
        httpStatus: 200,
        outcome: 'ok',
        errorCode: null,
      },
    ],
    parserVersion: 1,
    parsedAt: '2026-12-04T09:00:42.100Z',
    mentions: [
      {
        brandId: 7,
        name: 'Acme',
        aliases: ['Acme AI'],
        caseSensitive: false,
        position: 1,
        firstOffset: 0,
        occurrences: 1,
        snippet: 'Acme and Globex are the usual picks.',
        cited: true,
        reading: {
          sentiment: 'positive',
          role: 'recommended',
          strengths: ['price'],
          bestFor: null,
          evidence: 'Acme and Globex are the usual picks.',
        },
      },
    ],
    citations: [
      {
        position: 1,
        url: 'https://acme.example/pricing',
        domain: 'acme.example',
        title: 'Pricing',
        brandId: 7,
      },
      {
        position: 2,
        url: 'https://reviews.example/best-tools',
        domain: 'reviews.example',
        title: null,
        brandId: null,
      },
    ],
    analysis: {
      status: 'done',
      analysisVersion: 1,
      model: 'reader-1',
      analysedAt: '2026-12-04T09:01:10.000Z',
    },
    otherProducts: ['Tidewater'],
  };

  it('accepts a parsed answer with a retried call', () => {
    expect(ResponseDetailSchema.parse(detail)).toEqual(detail);
  });

  it('accepts a call that failed for good', () => {
    const failed: ResponseDetail = {
      ...detail,
      status: 'failed',
      parseStatus: 'none',
      firstBrand: null,
      completedAt: null,
      latencyMs: null,
      answerText: null,
      model: null,
      inputTokens: null,
      outputTokens: null,
      searchCalls: null,
      costUsd: null,
      errorCode: 'http_401',
      errorMessage: 'The provider rejected the API key.',
      parserVersion: null,
      parsedAt: null,
      mentions: [],
      citations: [],
      analysis: null,
      otherProducts: [],
    };

    expect(ResponseDetailSchema.parse(failed)).toEqual(failed);
  });

  it("does not carry the provider's raw payload", () => {
    const parsed = ResponseDetailSchema.parse({ ...detail, raw: { any: 1 } });

    expect(parsed).not.toHaveProperty('raw');
  });

  // The checks below run in `pnpm typecheck`, not at test time. They fail
  // when these bodies and the tables in @tracker/db stop matching.

  it('uses the same status values as the database', () => {
    expectTypeOf<
      z.infer<typeof ResponseStatusSchema>
    >().toEqualTypeOf<ResponseStatus>();
    expectTypeOf<
      z.infer<typeof ParseStatusSchema>
    >().toEqualTypeOf<ParseStatus>();
    expectTypeOf<
      z.infer<typeof AttemptOutcomeSchema>
    >().toEqualTypeOf<AttemptOutcome>();
  });

  it('returns mentions and citations as the parser produced them', () => {
    expectTypeOf<
      Omit<ResponseMention, 'name' | 'aliases' | 'caseSensitive' | 'reading'>
    >().toEqualTypeOf<ParsedMention>();
    expectTypeOf<ResponseCitation>().toEqualTypeOf<ParsedCitation>();
  });

  it('returns a reading as the model stage stored it', () => {
    expectTypeOf<NonNullable<ResponseMention['reading']>>().toEqualTypeOf<
      Omit<MentionAnalysis, 'brandId'>
    >();
  });

  it('returns a call attempt as its row, with the time as text', () => {
    expectTypeOf<Omit<CallAttempt, 'startedAt'>>().toEqualTypeOf<
      Omit<CallAttemptRow, 'id' | 'responseId' | 'startedAt'>
    >();
  });
});
