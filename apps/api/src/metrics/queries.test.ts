import {
  ApiErrorSchema,
  PipelineResponseSchema,
  VisibilityResponseSchema,
  VolatilityResponseSchema,
} from '@tracker/core';
import {
  brands,
  callAttempts,
  engines,
  mentions,
  projects,
  prompts,
  responses,
  runs,
} from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import { jaccard, pipeline, visibility, volatility } from './queries.ts';

let t: TestDatabase;
let app: FastifyInstance;
let projectId: number;
let otherProjectId: number;
const brand = { a: 0, b: 0, c: 0 };
const prompt = { one: 0, two: 0 };

// The data, all in one project unless said otherwise.
//
// Day one (8 December), one run, 2 samples:
//   prompt one, openai: [A, B] and [B]    disagree, similarity 1/2
//   prompt one, google: [A] and [A]       agree, similarity 1
//   prompt two, openai: [] and []         agree, similarity 1
//   prompt two, google: one answer not parsed yet, one failed call
// Day two (9 December), one run, 1 sample:
//   prompt one, openai: [A]
// Another project asks one question to openai in three runs, one sample each:
//   8 December 06:00: [Foreign]
//   8 December 18:00: []           the same day: one group, which disagrees
//   9 December 00:30: [Foreign]    the next day: alone, so no group
//
// So there are 7 parsed answers, 5 of which name a brand; 8 `ok` calls and 1
// failed one.
beforeAll(async () => {
  t = await createTestDatabase();
  const { db } = t;
  app = await buildApp({ db, metricsCacheSeconds: 0 });

  await db.insert(engines).values(
    (['openai', 'anthropic', 'google', 'perplexity'] as const).map((id) => ({
      id,
      label: `${id} label`,
      model: `${id}-1`,
      webSearch: true,
    })),
  );
  const [project, other] = await db
    .insert(projects)
    .values([
      { slug: 'one', name: 'One' },
      { slug: 'two', name: 'Two' },
    ])
    .returning();
  projectId = project!.id;
  otherProjectId = other!.id;

  const [a, b, c, foreign] = await db
    .insert(brands)
    .values([
      { projectId, name: 'A brand' },
      { projectId, name: 'B brand' },
      { projectId, name: 'C brand' },
      { projectId: other!.id, name: 'Foreign' },
    ])
    .returning();
  Object.assign(brand, { a: a!.id, b: b!.id, c: c!.id });

  const [one, two, elsewhere] = await db
    .insert(prompts)
    .values([
      { projectId, text: 'Prompt one?' },
      { projectId, text: 'Prompt two?' },
      { projectId: other!.id, text: 'Elsewhere?' },
    ])
    .returning();
  Object.assign(prompt, { one: one!.id, two: two!.id });

  const [dayOne, dayTwo, otherRun, otherLater, otherNextDay] = await db
    .insert(runs)
    .values([
      {
        projectId,
        slot: new Date('2026-12-08T06:00:00Z'),
        trigger: 'schedule',
        status: 'partial',
        samplesPerPrompt: 2,
      },
      {
        projectId,
        // Late in the UTC day: still 9 December.
        slot: new Date('2026-12-09T23:00:00Z'),
        trigger: 'schedule',
        status: 'done',
        samplesPerPrompt: 1,
      },
      ...[
        '2026-12-08T06:00:00Z',
        '2026-12-08T18:00:00Z',
        '2026-12-09T00:30:00Z',
      ].map((slot) => ({
        projectId: other!.id,
        slot: new Date(slot),
        trigger: 'schedule' as const,
        status: 'done' as const,
        samplesPerPrompt: 1,
      })),
    ])
    .returning();

  const completedAt = new Date('2026-12-08T06:01:00Z');
  /** Inserts one call with its attempts and mentions. */
  async function call(
    runId: number,
    promptId: number,
    engineId: 'openai' | 'google',
    sampleNo: number,
    opts: {
      names?: number[];
      status?: 'ok' | 'failed';
      parsed?: boolean;
      attempts?: number;
      latencyMs?: number;
    } = {},
  ) {
    const ok = (opts.status ?? 'ok') === 'ok';
    const parsed = ok && (opts.parsed ?? true);
    const [row] = await db
      .insert(responses)
      .values({
        runId,
        promptId,
        engineId,
        sampleNo,
        status: ok ? 'ok' : 'failed',
        answerText: ok ? 'An answer.' : null,
        latencyMs: ok ? (opts.latencyMs ?? 1000) : null,
        costUsd: ok ? 0.01 : null,
        completedAt: ok ? completedAt : null,
        parseStatus: parsed ? 'parsed' : 'none',
        parserVersion: parsed ? 1 : null,
        // Every parsed answer waited 2 seconds for the parser.
        parsedAt: parsed ? new Date(completedAt.getTime() + 2000) : null,
      })
      .returning({ id: responses.id });
    const responseId = row!.id;

    const attempts = opts.attempts ?? 1;
    await db.insert(callAttempts).values(
      Array.from({ length: attempts }, (_, i) => ({
        responseId,
        attemptNo: i + 1,
        startedAt: completedAt,
        outcome:
          ok && i === attempts - 1
            ? ('ok' as const)
            : ('retryable_error' as const),
      })),
    );
    const names = opts.names ?? [];
    if (names.length > 0) {
      await db.insert(mentions).values(
        names.map((brandId, i) => ({
          responseId,
          brandId,
          position: i + 1,
          firstOffset: i * 10,
          occurrences: 1,
          snippet: 'A sentence.',
          parserVersion: 1,
        })),
      );
    }
  }

  const { a: A, b: B } = brand;
  const day1 = dayOne!.id;
  await call(day1, prompt.one, 'openai', 1, { names: [A, B], attempts: 2 });
  await call(day1, prompt.one, 'openai', 2, { names: [B], latencyMs: 3000 });
  await call(day1, prompt.one, 'google', 1, { names: [A] });
  await call(day1, prompt.one, 'google', 2, { names: [A] });
  await call(day1, prompt.two, 'openai', 1);
  await call(day1, prompt.two, 'openai', 2);
  await call(day1, prompt.two, 'google', 1, { parsed: false });
  await call(day1, prompt.two, 'google', 2, { status: 'failed', attempts: 3 });
  await call(dayTwo!.id, prompt.one, 'openai', 1, { names: [A] });
  await call(otherRun!.id, elsewhere!.id, 'openai', 1, {
    names: [foreign!.id],
  });
  await call(otherLater!.id, elsewhere!.id, 'openai', 1);
  await call(otherNextDay!.id, elsewhere!.id, 'openai', 1, {
    names: [foreign!.id],
  });
});
afterAll(async () => {
  await app.close();
  await t.drop();
});

const rate = (count: number, n: number) => ({
  value: n === 0 ? null : count / n,
  count,
  n,
});

describe('visibility', () => {
  it('counts each brand over the whole range', async () => {
    const result = await visibility(t.db, projectId, {});

    expect(result.range).toEqual({
      firstDay: '2026-12-08',
      lastDay: '2026-12-09',
    });
    expect(result.days).toEqual([
      { day: '2026-12-08', answers: 6 },
      { day: '2026-12-09', answers: 1 },
    ]);
    expect(result.brands.map((b) => [b.brandId, b.overall] as const)).toEqual([
      [
        brand.a,
        {
          mentionRate: rate(4, 7),
          averagePosition: { value: 1, n: 4 },
          firstPlaceShare: rate(4, 5),
          // 4 of the 6 mentions; always in the top three; never cited.
          shareOfVoice: rate(4, 6),
          topThreeRate: rate(4, 4),
          citedRate: rate(0, 4),
        },
      ],
      [
        brand.b,
        {
          mentionRate: rate(2, 7),
          averagePosition: { value: 1.5, n: 2 },
          firstPlaceShare: rate(1, 5),
          shareOfVoice: rate(2, 6),
          topThreeRate: rate(2, 2),
          citedRate: rate(0, 2),
        },
      ],
      [
        // Never mentioned, and still listed.
        brand.c,
        {
          mentionRate: rate(0, 7),
          averagePosition: { value: null, n: 0 },
          firstPlaceShare: rate(0, 5),
          shareOfVoice: rate(0, 6),
          topThreeRate: rate(0, 0),
          citedRate: rate(0, 0),
        },
      ],
    ]);
  });

  it('splits a brand by engine, with every engine present', async () => {
    const { brands: list, engines: refs } = await visibility(
      t.db,
      projectId,
      {},
    );
    const a = list.find((b) => b.brandId === brand.a)!;

    expect(refs.map((e) => e.id)).toEqual([
      'openai',
      'anthropic',
      'google',
      'perplexity',
    ]);
    expect(
      a.byEngine.map((e) => [e.engineId, e.mentionRate, e.firstPlaceShare]),
    ).toEqual([
      ['openai', rate(2, 5), rate(2, 3)],
      ['anthropic', rate(0, 0), rate(0, 0)],
      ['google', rate(2, 2), rate(2, 2)],
      ['perplexity', rate(0, 0), rate(0, 0)],
    ]);
  });

  it('splits a brand by day', async () => {
    const { brands: list } = await visibility(t.db, projectId, {});
    const a = list.find((b) => b.brandId === brand.a)!;

    expect(a.byDay.map((d) => [d.day, d.mentionRate])).toEqual([
      ['2026-12-08', rate(3, 6)],
      ['2026-12-09', rate(1, 1)],
    ]);
  });

  it('keeps to the days asked for, both included', async () => {
    const result = await visibility(t.db, projectId, {
      from: '2026-12-09',
      to: '2026-12-09',
    });

    expect(result.days).toEqual([{ day: '2026-12-09', answers: 1 }]);
    expect(result.range).toEqual({
      firstDay: '2026-12-09',
      lastDay: '2026-12-09',
    });
    expect(result.brands[0]?.overall.mentionRate).toEqual(rate(1, 1));
  });

  it('gives empty numbers for a range with no answers', async () => {
    const result = await visibility(t.db, projectId, { to: '2026-12-01' });

    expect(result.range).toEqual({ firstDay: null, lastDay: null });
    expect(result.days).toEqual([]);
    expect(result.brands).toHaveLength(3);
    expect(result.brands[0]?.overall.mentionRate).toEqual(rate(0, 0));
  });
});

describe('volatility', () => {
  it('compares the answers of each group with at least 2 answers', async () => {
    const result = await volatility(t.db, projectId, {});

    // Three groups: one disagrees (similarity 1/2), two agree (similarity 1).
    expect(result.overall.disagreementRate).toEqual(rate(1, 3));
    expect(result.overall.setSimilarity.n).toBe(3);
    expect(result.overall.setSimilarity.value).toBeCloseTo(2.5 / 3);
    expect(result.overall.answers).toBe(6);
  });

  it('splits by engine and by prompt', async () => {
    const result = await volatility(t.db, projectId, {});

    expect(
      result.byEngine.map((e) => [
        e.engineId,
        e.disagreementRate,
        e.setSimilarity.value,
        e.answers,
      ]),
    ).toEqual([
      ['openai', rate(1, 2), 0.75, 4],
      ['anthropic', rate(0, 0), null, 0],
      ['google', rate(0, 1), 1, 2],
      ['perplexity', rate(0, 0), null, 0],
    ]);
    expect(
      result.byPrompt.map((p) => [p.promptId, p.text, p.disagreementRate]),
    ).toEqual([
      [prompt.one, 'Prompt one?', rate(1, 2)],
      [prompt.two, 'Prompt two?', rate(0, 1)],
    ]);
  });

  it('groups the answers of one day across its runs, and not across days', async () => {
    const result = await volatility(t.db, otherProjectId, {});

    // The two answers of 8 December form the only group: one names a brand
    // and one names none. The answer of 9 December has nothing to compare to.
    expect(result.overall).toEqual({
      disagreementRate: rate(1, 1),
      setSimilarity: { value: 0, n: 1 },
      answers: 2,
    });
    expect(result.byPrompt.map((p) => p.text)).toEqual(['Elsewhere?']);
  });

  it('has no group on a day with one answer per question', async () => {
    const result = await volatility(t.db, projectId, { from: '2026-12-09' });

    expect(result.overall).toEqual({
      disagreementRate: rate(0, 0),
      setSimilarity: { value: null, n: 0 },
      answers: 0,
    });
    expect(result.byPrompt).toEqual([]);
  });

  it('measures how alike two sets of brands are', () => {
    expect(jaccard([1, 2], [2])).toBe(0.5);
    expect(jaccard([1, 2], [2, 1])).toBe(1);
    expect(jaccard([1], [2])).toBe(0);
    expect(jaccard([], [])).toBe(1);
    expect(jaccard([1], [])).toBe(0);
  });
});

describe('pipeline', () => {
  it('counts calls, attempts, retries, time, and cost', async () => {
    const result = await pipeline(t.db, projectId, {});

    expect(result.overall).toEqual({
      calls: 9,
      okRate: rate(8, 9),
      // 7 calls with 1 attempt, one with 2, and the failed one with 3.
      attemptsPerCall: { value: 12 / 9, n: 9 },
      retryRate: rate(2, 9),
      // Seven answers took 1000 ms and one took 3000 ms.
      latencyMs: { p50: 1000, p95: expect.closeTo(2300), n: 8 },
      costPer1000CallsUsd: { value: expect.closeTo(10), n: 8 },
    });
  });

  it('splits by engine, with every engine present', async () => {
    const result = await pipeline(t.db, projectId, {});

    expect(result.byEngine.map((e) => [e.engineId, e.calls, e.okRate])).toEqual(
      [
        ['openai', 5, rate(5, 5)],
        ['anthropic', 0, rate(0, 0)],
        ['google', 4, rate(3, 4)],
        ['perplexity', 0, rate(0, 0)],
      ],
    );
    expect(result.byEngine[1]?.latencyMs).toEqual({
      p50: null,
      p95: null,
      n: 0,
    });
  });

  it('measures how long answers waited for the parser', async () => {
    const result = await pipeline(t.db, projectId, {});

    expect(result.parseDelayMs).toEqual({ p50: 2000, p95: 2000, n: 7 });
  });

  it('measures that wait to the first parse, not to a later one', async () => {
    // Every answer was parsed again an hour later, for a new brand.
    await t.db.execute(sql`
      update responses
      set first_parsed_at = parsed_at, parsed_at = parsed_at + interval '1 hour'
      where parsed_at is not null
    `);
    try {
      const result = await pipeline(t.db, projectId, {});

      expect(result.parseDelayMs).toEqual({ p50: 2000, p95: 2000, n: 7 });
    } finally {
      await t.db.execute(sql`
        update responses
        set parsed_at = first_parsed_at, first_parsed_at = null
        where first_parsed_at is not null
      `);
    }
  });
});

describe('the metrics routes', () => {
  const get = (path: string) => app.inject({ method: 'GET', url: path });

  it('answers each route with the body of its contract', async () => {
    const base = `/projects/${projectId}/metrics`;

    const visibilityBody = (await get(`${base}/visibility`)).json();
    const volatilityBody = (await get(`${base}/volatility`)).json();
    const pipelineBody = (await get(`${base}/pipeline`)).json();

    expect(VisibilityResponseSchema.parse(visibilityBody).projectId).toBe(
      projectId,
    );
    expect(VolatilityResponseSchema.parse(volatilityBody).overall.answers).toBe(
      6,
    );
    expect(PipelineResponseSchema.parse(pipelineBody).overall.calls).toBe(9);
  });

  it('takes the date range from the query string', async () => {
    const response = await get(
      `/projects/${projectId}/metrics/visibility?from=2026-12-09&to=2026-12-09`,
    );

    expect(VisibilityResponseSchema.parse(response.json()).days).toEqual([
      { day: '2026-12-09', answers: 1 },
    ]);
    expect(response.headers['cache-control']).toBe('public, max-age=0');
  });

  it('answers 404 for a project that does not exist', async () => {
    const response = await get('/projects/999999/metrics/pipeline');

    expect(response.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(response.json()).error.code).toBe('not_found');
  });

  it('answers 400 for a date that is not a day', async () => {
    const response = await get(
      `/projects/${projectId}/metrics/visibility?from=yesterday`,
    );

    expect(response.statusCode).toBe(400);
    expect(ApiErrorSchema.parse(response.json()).error.code).toBe(
      'bad_request',
    );
  });

  it('serves a response again from memory for five minutes', async () => {
    const cached = await buildApp({ db: t.db });
    const path = `/projects/${projectId}/metrics/pipeline`;

    const first = await cached.inject({ method: 'GET', url: path });
    const second = await cached.inject({ method: 'GET', url: path });
    await cached.close();

    expect(first.headers['cache-control']).toBe('public, max-age=300');
    expect(second.json().generatedAt).toBe(first.json().generatedAt);
  });
});
