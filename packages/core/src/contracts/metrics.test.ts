import { describe, expect, it } from 'vitest';
import {
  MeanSchema,
  MetricsQuerySchema,
  PercentilesSchema,
  PipelineResponseSchema,
  RateSchema,
  VisibilityResponseSchema,
  VolatilityResponseSchema,
  type PipelineStats,
  type VisibilityStats,
  type VolatilityStats,
} from './metrics.ts';

const common = {
  projectId: 1,
  range: { firstDay: '2026-12-04', lastDay: '2026-12-05' },
  generatedAt: '2026-12-05T10:15:00.000Z',
  engines: [
    { id: 'openai', label: 'OpenAI API, web search on', model: 'example-1' },
    { id: 'google', label: 'Gemini API, grounding on', model: 'example-2' },
  ],
};

describe('a number and its sample size', () => {
  it('accepts a rate with its count and n', () => {
    expect(
      RateSchema.safeParse({ value: 0.25, count: 30, n: 120 }).success,
    ).toBe(true);
  });

  it('accepts "nothing to measure" as null with n = 0', () => {
    expect(RateSchema.safeParse({ value: null, count: 0, n: 0 }).success).toBe(
      true,
    );
    expect(MeanSchema.safeParse({ value: null, n: 0 }).success).toBe(true);
    expect(
      PercentilesSchema.safeParse({ p50: null, p95: null, n: 0 }).success,
    ).toBe(true);
  });

  it.each([
    ['a rate without n', RateSchema, { value: 0.25, count: 30 }],
    ['a rate above 1', RateSchema, { value: 1.5, count: 3, n: 2 }],
    ['a count greater than n', RateSchema, { value: 0.5, count: 5, n: 4 }],
    [
      'a rate with a value but no samples',
      RateSchema,
      { value: 0, count: 0, n: 0 },
    ],
    [
      'a rate with samples but no value',
      RateSchema,
      { value: null, count: 1, n: 4 },
    ],
    ['a mean without n', MeanSchema, { value: 2.4 }],
    ['a mean with a value but no samples', MeanSchema, { value: 2.4, n: 0 }],
    ['percentiles without n', PercentilesSchema, { p50: 900, p95: 4000 }],
    ['a fractional sample size', MeanSchema, { value: 2.4, n: 1.5 }],
  ])('rejects %s', (_name, schema, value) => {
    expect(schema.safeParse(value).success).toBe(false);
  });
});

describe('metrics query', () => {
  it('accepts inclusive days, one day, or no limit', () => {
    expect(
      MetricsQuerySchema.parse({ from: '2026-12-04', to: '2026-12-10' }),
    ).toEqual({ from: '2026-12-04', to: '2026-12-10' });
    expect(MetricsQuerySchema.parse({ to: '2026-12-10' })).toEqual({
      to: '2026-12-10',
    });
    expect(MetricsQuerySchema.parse({})).toEqual({});
  });

  it('rejects a timestamp where a day is expected', () => {
    expect(
      MetricsQuerySchema.safeParse({ from: '2026-12-04T00:00:00Z' }).success,
    ).toBe(false);
  });

  it('takes a time zone by its name', () => {
    for (const tz of ['Asia/Dubai', 'UTC', 'America/Argentina/Buenos_Aires']) {
      expect(MetricsQuerySchema.parse({ tz })).toEqual({ tz });
    }
  });

  it('refuses an offset, an unknown zone, and an empty one', () => {
    for (const tz of ['+04:00', '-0500', 'Mars/Olympus_Mons', '', 'Asia/']) {
      expect(MetricsQuerySchema.safeParse({ tz }).success).toBe(false);
    }
  });
});

describe('visibility response', () => {
  const stats: VisibilityStats = {
    mentionRate: { value: 0.25, count: 30, n: 120 },
    averagePosition: { value: 2.4, n: 30 },
    firstPlaceShare: { value: 0.1, count: 9, n: 90 },
    shareOfVoice: { value: 0.15, count: 30, n: 200 },
    topThreeRate: { value: 0.8, count: 24, n: 30 },
    citedRate: { value: 0.2, count: 6, n: 30 },
  };
  const never: VisibilityStats = {
    mentionRate: { value: 0, count: 0, n: 120 },
    averagePosition: { value: null, n: 0 },
    firstPlaceShare: { value: 0, count: 0, n: 90 },
    shareOfVoice: { value: 0, count: 0, n: 200 },
    topThreeRate: { value: null, count: 0, n: 0 },
    citedRate: { value: null, count: 0, n: 0 },
  };
  const example = {
    ...common,
    days: [
      { day: '2026-12-04', answers: 60 },
      { day: '2026-12-05', answers: 60 },
    ],
    brands: [
      {
        brandId: 7,
        name: 'Acme',
        overall: stats,
        byEngine: [
          { engineId: 'openai', ...stats },
          { engineId: 'google', ...never },
        ],
        byDay: [
          { day: '2026-12-04', ...stats },
          { day: '2026-12-05', ...never },
        ],
      },
    ],
  };

  it('accepts a full example', () => {
    expect(VisibilityResponseSchema.parse(example)).toEqual(example);
  });

  it('rejects a cell whose rate has no sample size', () => {
    const broken = structuredClone(example);
    // @ts-expect-error -- removing a required field on purpose
    delete broken.brands[0].byEngine[0].mentionRate.n;

    expect(VisibilityResponseSchema.safeParse(broken).success).toBe(false);
  });

  it('rejects an engine id that is not one of the four', () => {
    const broken = structuredClone(example);
    broken.brands[0]!.byEngine[0]!.engineId = 'fake';

    expect(VisibilityResponseSchema.safeParse(broken).success).toBe(false);
  });
});

describe('volatility response', () => {
  const stats: VolatilityStats = {
    disagreementRate: { value: 0.375, count: 15, n: 40 },
    setSimilarity: { value: 0.62, n: 40 },
    answers: 120,
  };
  const example = {
    ...common,
    overall: stats,
    byEngine: [
      { engineId: 'openai', ...stats },
      { engineId: 'google', ...stats },
    ],
    byPrompt: [{ promptId: 3, text: 'Which tool is best?', ...stats }],
  };

  it('accepts a full example', () => {
    expect(VolatilityResponseSchema.parse(example)).toEqual(example);
  });

  it('accepts a project with no answers yet', () => {
    const empty: VolatilityStats = {
      disagreementRate: { value: null, count: 0, n: 0 },
      setSimilarity: { value: null, n: 0 },
      answers: 0,
    };
    const response = {
      ...common,
      range: { firstDay: null, lastDay: null },
      overall: empty,
      byEngine: [],
      byPrompt: [],
    };

    expect(VolatilityResponseSchema.safeParse(response).success).toBe(true);
  });
});

describe('pipeline response', () => {
  const stats: PipelineStats = {
    calls: 240,
    okRate: { value: 0.975, count: 234, n: 240 },
    attemptsPerCall: { value: 1.08, n: 240 },
    retryRate: { value: 0.05, count: 12, n: 240 },
    latencyMs: { p50: 6200, p95: 19500, n: 234 },
    costPer1000CallsUsd: { value: 21.5, n: 234 },
  };
  const example = {
    ...common,
    overall: stats,
    byEngine: [
      { engineId: 'openai', ...stats },
      { engineId: 'google', ...stats },
    ],
    parseDelayMs: { p50: 850, p95: 2400, n: 234 },
  };

  it('accepts a full example', () => {
    expect(PipelineResponseSchema.parse(example)).toEqual(example);
  });

  it('rejects percentiles without a sample size', () => {
    const broken = { ...example, parseDelayMs: { p50: 850, p95: 2400 } };

    expect(PipelineResponseSchema.safeParse(broken).success).toBe(false);
  });
});
