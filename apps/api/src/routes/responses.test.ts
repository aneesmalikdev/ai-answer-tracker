import {
  ApiErrorSchema,
  ResponseDetailSchema,
  ResponseListSchema,
} from '@tracker/core';
import {
  analyses,
  brands,
  callAttempts,
  citations,
  engines,
  mentionAnalyses,
  mentions,
  otherProducts,
  projects,
  prompts,
  responses,
  runs,
} from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';

let t: TestDatabase;
let app: FastifyInstance;
/** Ids of the rows the tests read, filled in by `beforeAll`. */
const ids = {
  project: 0,
  otherProject: 0,
  prompt: 0,
  otherPrompt: 0,
  brand: 0,
  dayOneRun: 0,
  dayTwoRun: 0,
  answered: 0,
  failed: 0,
};

// Two runs on two days. Day one: 4 answers. Day two: 2 answers, one of which
// names a brand and has attempts and citations. Another project has 1 answer.
beforeAll(async () => {
  t = await createTestDatabase();
  const { db } = t;
  app = await buildApp({ db: t.db });

  // Inserted out of order, to check that the list follows ENGINE_IDS.
  await db.insert(engines).values([
    { id: 'perplexity', label: 'P label', model: 'p-1', webSearch: true },
    { id: 'openai', label: 'O label', model: 'o-1', webSearch: true },
    { id: 'google', label: 'G label', model: 'g-1', webSearch: true },
    { id: 'anthropic', label: 'A label', model: 'a-1', webSearch: true },
  ]);
  const [project, otherProject] = await db
    .insert(projects)
    .values([
      { slug: 'one', name: 'One' },
      { slug: 'two', name: 'Two' },
    ])
    .returning();
  ids.project = project!.id;
  ids.otherProject = otherProject!.id;

  const [prompt, otherPrompt, foreignPrompt] = await db
    .insert(prompts)
    .values([
      { projectId: ids.project, text: 'Which tool is best?' },
      { projectId: ids.project, text: 'Which tool is cheapest?' },
      { projectId: ids.otherProject, text: 'Elsewhere?' },
    ])
    .returning();
  ids.prompt = prompt!.id;
  ids.otherPrompt = otherPrompt!.id;

  const [brand, otherBrand] = await db
    .insert(brands)
    .values([
      { projectId: ids.project, name: 'Acme', aliases: ['Acme AI'] },
      { projectId: ids.project, name: 'Globex' },
    ])
    .returning();
  ids.brand = brand!.id;

  const [dayOne, dayTwo, foreignRun] = await db
    .insert(runs)
    .values([
      {
        projectId: ids.project,
        slot: new Date('2026-12-01T06:00:00Z'),
        trigger: 'schedule',
        status: 'done',
        samplesPerPrompt: 1,
      },
      {
        projectId: ids.project,
        slot: new Date('2026-12-02T23:00:00Z'),
        trigger: 'schedule',
        status: 'partial',
        samplesPerPrompt: 1,
      },
      {
        projectId: ids.otherProject,
        slot: new Date('2026-12-02T06:00:00Z'),
        trigger: 'manual',
        status: 'done',
        samplesPerPrompt: 1,
      },
    ])
    .returning();
  ids.dayOneRun = dayOne!.id;
  ids.dayTwoRun = dayTwo!.id;

  const completedAt = new Date('2026-12-02T23:01:00Z');
  await db.insert(responses).values(
    (['openai', 'anthropic', 'google', 'perplexity'] as const).map(
      (engineId) => ({
        runId: ids.dayOneRun,
        promptId: ids.prompt,
        engineId,
        sampleNo: 1,
        status: 'ok' as const,
        answerText: 'Some answer.',
        completedAt: new Date('2026-12-01T06:01:00Z'),
        latencyMs: 900,
      }),
    ),
  );
  const [answered, failed] = await db
    .insert(responses)
    .values([
      {
        runId: ids.dayTwoRun,
        promptId: ids.prompt,
        engineId: 'openai',
        sampleNo: 1,
        status: 'ok',
        model: 'o-1-2026',
        answerText: 'Acme is the usual pick, then Globex.',
        citations: [{ url: 'https://acme.example/' }],
        raw: { secret: 'provider payload' },
        latencyMs: 1200,
        inputTokens: 1000,
        outputTokens: 200,
        searchCalls: 2,
        costUsd: 0.0123,
        completedAt,
        parseStatus: 'parsed',
        parserVersion: 1,
        parsedAt: completedAt,
      },
      {
        runId: ids.dayTwoRun,
        promptId: ids.otherPrompt,
        engineId: 'google',
        sampleNo: 1,
        status: 'failed',
        errorCode: 'http_429',
        errorMessage: 'Gemini returned HTTP 429',
      },
      {
        runId: foreignRun!.id,
        promptId: foreignPrompt!.id,
        engineId: 'openai',
        sampleNo: 1,
        status: 'pending',
      },
    ])
    .returning();
  ids.answered = answered!.id;
  ids.failed = failed!.id;

  await db.insert(callAttempts).values([
    {
      responseId: ids.answered,
      attemptNo: 2,
      startedAt: new Date('2026-12-02T23:00:40Z'),
      latencyMs: 1200,
      outcome: 'ok',
    },
    {
      responseId: ids.answered,
      attemptNo: 1,
      startedAt: new Date('2026-12-02T23:00:05Z'),
      latencyMs: 300,
      httpStatus: 503,
      outcome: 'retryable_error',
      errorCode: 'http_503',
    },
  ]);
  await db.insert(mentions).values([
    {
      responseId: ids.answered,
      brandId: otherBrand!.id,
      position: 2,
      firstOffset: 29,
      occurrences: 1,
      snippet: 'then Globex.',
      parserVersion: 1,
    },
    {
      responseId: ids.answered,
      brandId: ids.brand,
      position: 1,
      firstOffset: 0,
      occurrences: 1,
      snippet: 'Acme is the usual pick',
      cited: true,
      parserVersion: 1,
    },
  ]);
  await db.insert(citations).values({
    responseId: ids.answered,
    position: 1,
    url: 'https://acme.example/',
    domain: 'acme.example',
    brandId: ids.brand,
  });
});

afterAll(async () => {
  await app.close();
  await t.drop();
});

async function list(query: string) {
  const response = await app.inject({
    method: 'GET',
    url: `/responses${query}`,
  });
  expect(response.statusCode).toBe(200);
  return ResponseListSchema.parse(response.json());
}

describe('GET /responses', () => {
  it('lists every answer, newest first, with every engine', async () => {
    const body = await list('');

    expect(body.total).toBe(7);
    expect(body.items.map((item) => item.id)).toEqual([7, 6, 5, 4, 3, 2, 1]);
    expect(body.nextCursor).toBeNull();
    expect(body.engines).toEqual([
      { id: 'openai', label: 'O label', model: 'o-1' },
      { id: 'anthropic', label: 'A label', model: 'a-1' },
      { id: 'google', label: 'G label', model: 'g-1' },
      { id: 'perplexity', label: 'P label', model: 'p-1' },
    ]);
  });

  it('summarises an answer with its prompt and first brand', async () => {
    const body = await list(`?runId=${ids.dayTwoRun}`);

    expect(body.items).toEqual([
      {
        id: ids.failed,
        runId: ids.dayTwoRun,
        slot: '2026-12-02T23:00:00.000Z',
        prompt: { id: ids.otherPrompt, text: 'Which tool is cheapest?' },
        engineId: 'google',
        sampleNo: 1,
        status: 'failed',
        parseStatus: 'none',
        firstBrand: null,
        completedAt: null,
        latencyMs: null,
      },
      {
        id: ids.answered,
        runId: ids.dayTwoRun,
        slot: '2026-12-02T23:00:00.000Z',
        prompt: { id: ids.prompt, text: 'Which tool is best?' },
        engineId: 'openai',
        sampleNo: 1,
        status: 'ok',
        parseStatus: 'parsed',
        firstBrand: { id: ids.brand, name: 'Acme' },
        completedAt: '2026-12-02T23:01:00.000Z',
        latencyMs: 1200,
      },
    ]);
  });

  it.each([
    ['projectId', () => `?projectId=${ids.otherProject}`, 1],
    ['promptId', () => `?promptId=${ids.prompt}`, 5],
    ['engineId', () => '?engineId=openai', 3],
    ['status', () => '?status=failed', 1],
    ['brandId', () => `?brandId=${ids.brand}`, 1],
    ['several filters', () => `?projectId=${ids.project}&engineId=openai`, 2],
  ])('filters by %s', async (_name, query, total) => {
    const body = await list(query());

    expect(body.total).toBe(total);
    expect(body.items).toHaveLength(total);
  });

  it("filters by the UTC day of the run's slot, both ends included", async () => {
    expect((await list('?from=2026-12-02')).total).toBe(3);
    expect((await list('?to=2026-12-01')).total).toBe(4);
    // The day-two run is at 23:00 UTC, still on 2 December.
    expect((await list('?from=2026-12-02&to=2026-12-02')).total).toBe(3);
    expect((await list('?from=2026-12-03')).total).toBe(0);
  });

  it('filters by the day in the time zone of the query', async () => {
    // 23:00 UTC on 2 December is 03:00 on 3 December in Dubai; the other
    // project's run, at 06:00 UTC, stays on 2 December.
    const dubai = '&tz=Asia%2FDubai';
    expect((await list(`?from=2026-12-03&to=2026-12-03${dubai}`)).total).toBe(
      2,
    );
    expect((await list(`?to=2026-12-02${dubai}`)).total).toBe(5);
  });

  it('answers 400 for a day in the year 0000, which PostgreSQL does not have', async () => {
    for (const query of ['?from=0000-01-01', '?to=0000-12-31']) {
      const response = await app.inject({
        method: 'GET',
        url: `/responses${query}`,
      });

      expect(response.statusCode).toBe(400);
      expect(ApiErrorSchema.parse(response.json()).error.issues).toEqual([
        {
          path: query.slice(1, query.indexOf('=')),
          message: 'There is no year 0000.',
        },
      ]);
    }
  });

  it('takes the first and the last day the date format allows', async () => {
    // The day after 9999-12-31 is in the year 10000.
    expect((await list('?from=0001-01-01&to=9999-12-31')).total).toBe(7);
  });

  it('pages with the cursor, and counts every page in total', async () => {
    const first = await list('?limit=3');
    expect(first.items.map((item) => item.id)).toEqual([7, 6, 5]);
    expect(first).toMatchObject({ total: 7, nextCursor: 5 });

    const second = await list(`?limit=3&cursor=${first.nextCursor}`);
    expect(second.items.map((item) => item.id)).toEqual([4, 3, 2]);
    expect(second).toMatchObject({ total: 7, nextCursor: 2 });

    const last = await list(`?limit=3&cursor=${second.nextCursor}`);
    expect(last.items.map((item) => item.id)).toEqual([1]);
    expect(last.nextCursor).toBeNull();
  });

  it('rejects a bad query string, naming each bad value', async () => {
    const response = await app.inject({
      method: 'GET',
      url: '/responses?engineId=bing&limit=0',
    });

    expect(response.statusCode).toBe(400);
    const body = ApiErrorSchema.parse(response.json());
    expect(body.error.issues?.map((issue) => issue.path)).toEqual([
      'engineId',
      'limit',
    ]);
  });
});

describe('GET /responses/:id', () => {
  it('returns one answer in full, without the raw payload', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/responses/${ids.answered}`,
    });

    expect(response.statusCode).toBe(200);
    expect(response.body).not.toContain('provider payload');
    const body = ResponseDetailSchema.parse(response.json());
    expect(body).toMatchObject({
      id: ids.answered,
      engine: { id: 'openai', label: 'O label', model: 'o-1' },
      answerText: 'Acme is the usual pick, then Globex.',
      model: 'o-1-2026',
      inputTokens: 1000,
      outputTokens: 200,
      searchCalls: 2,
      costUsd: 0.0123,
      errorCode: null,
      parserVersion: 1,
      parsedAt: '2026-12-02T23:01:00.000Z',
    });
    expect(body.callAttempts).toEqual([
      {
        attemptNo: 1,
        startedAt: '2026-12-02T23:00:05.000Z',
        latencyMs: 300,
        httpStatus: 503,
        outcome: 'retryable_error',
        errorCode: 'http_503',
      },
      {
        attemptNo: 2,
        startedAt: '2026-12-02T23:00:40.000Z',
        latencyMs: 1200,
        httpStatus: null,
        outcome: 'ok',
        errorCode: null,
      },
    ]);
    expect(body.mentions.map((m) => [m.position, m.name])).toEqual([
      [1, 'Acme'],
      [2, 'Globex'],
    ]);
    expect(body.mentions[0]).toMatchObject({
      aliases: ['Acme AI'],
      caseSensitive: false,
      cited: true,
    });
    expect(body.citations).toEqual([
      {
        position: 1,
        url: 'https://acme.example/',
        domain: 'acme.example',
        title: null,
        brandId: ids.brand,
      },
    ]);
  });

  it("adds the model stage's reading once the stage has read the answer", async () => {
    const before = ResponseDetailSchema.parse(
      (await app.inject(`/responses/${ids.answered}`)).json(),
    );
    expect(before.analysis).toBeNull();
    expect(before.otherProducts).toEqual([]);
    expect(before.mentions.map((m) => m.reading)).toEqual([null, null]);

    await t.db.insert(analyses).values({
      responseId: ids.answered,
      status: 'done',
      analysisVersion: 1,
      provider: 'fake',
      model: 'reader-1',
      analysedAt: new Date('2026-12-02T23:02:00Z'),
    });
    await t.db.insert(mentionAnalyses).values({
      responseId: ids.answered,
      brandId: ids.brand,
      sentiment: 'positive',
      role: 'top_pick',
      strengths: ['price'],
      bestFor: 'small teams',
      evidence: 'Acme is the usual pick',
    });
    await t.db.insert(otherProducts).values([
      {
        responseId: ids.answered,
        position: 2,
        name: 'Nimbus',
        nameKey: 'nimbus',
      },
      {
        responseId: ids.answered,
        position: 1,
        name: 'Tidewater',
        nameKey: 'tidewater',
      },
    ]);

    const body = ResponseDetailSchema.parse(
      (await app.inject(`/responses/${ids.answered}`)).json(),
    );
    expect(body.analysis).toEqual({
      status: 'done',
      analysisVersion: 1,
      model: 'reader-1',
      analysedAt: '2026-12-02T23:02:00.000Z',
    });
    expect(body.otherProducts).toEqual(['Tidewater', 'Nimbus']);
    expect(body.mentions.map((m) => m.reading)).toEqual([
      {
        sentiment: 'positive',
        role: 'top_pick',
        strengths: ['price'],
        bestFor: 'small teams',
        evidence: 'Acme is the usual pick',
      },
      // Globex has no reading yet.
      null,
    ]);
  });

  it('returns a failed answer with its error and empty lists', async () => {
    const response = await app.inject({
      method: 'GET',
      url: `/responses/${ids.failed}`,
    });

    expect(ResponseDetailSchema.parse(response.json())).toMatchObject({
      status: 'failed',
      answerText: null,
      errorCode: 'http_429',
      errorMessage: 'Gemini returned HTTP 429',
      callAttempts: [],
      mentions: [],
      citations: [],
    });
  });

  it('answers 404 for an id with no answer, and 400 for a bad id', async () => {
    const missing = await app.inject({ method: 'GET', url: '/responses/99' });
    expect(missing.statusCode).toBe(404);
    expect(missing.json()).toEqual({
      error: { code: 'not_found', message: 'No answer has id 99.' },
    });

    const bad = await app.inject({ method: 'GET', url: '/responses/abc' });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('bad_request');
  });
});
