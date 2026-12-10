import { ANALYSIS_VERSION, EngineError, PARSER_VERSION } from '@tracker/core';
import { createFakeAnalyser } from '@tracker/core/analysis';
import { createLocalQueue, RETRY_COUNT_HEADER } from '@tracker/core/queue';
import {
  analyses,
  brands,
  mentionAnalyses,
  engines,
  mentions,
  projects,
  prompts,
  responses,
  runs,
  type NewResponseRow,
} from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { buildApp, type WorkerOptions } from './app.ts';

let t: TestDatabase;
let runId: number;
let promptId: number;
const apps: FastifyInstance[] = [];

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(async () => {
  await Promise.all(apps.map((app) => app.close()));
  await t.drop();
});

beforeEach(async () => {
  await t.reset();
  const [project] = await t.db
    .insert(projects)
    .values({ slug: 'demo', name: 'Demo' })
    .returning({ id: projects.id });
  const projectId = project!.id;
  const [prompt] = await t.db
    .insert(prompts)
    .values({ projectId, text: 'Which tool is best?' })
    .returning({ id: prompts.id });
  promptId = prompt!.id;
  await t.db.insert(engines).values({
    id: 'openai',
    label: 'OpenAI test engine',
    model: 'openai-model',
    webSearch: true,
  });
  await t.db.insert(brands).values({ projectId, name: 'Acme' });
  const [run] = await t.db
    .insert(runs)
    .values({
      projectId,
      slot: new Date('2026-12-10T06:00:00Z'),
      trigger: 'schedule',
      status: 'done',
      samplesPerPrompt: 5,
    })
    .returning({ id: runs.id });
  runId = run!.id;
});

let sampleNo = 0;
async function insertAnswer(
  values: Partial<NewResponseRow> = {},
): Promise<number> {
  const [row] = await t.db
    .insert(responses)
    .values({
      runId,
      promptId,
      engineId: 'openai',
      sampleNo: ++sampleNo,
      status: 'ok',
      answerText: 'Acme is the usual pick.',
      citations: [],
      completedAt: new Date(),
      parseStatus: 'queued',
      ...values,
    })
    .returning({ id: responses.id });
  return row!.id;
}

function worker(opts: Partial<WorkerOptions> = {}): FastifyInstance {
  const app = buildApp({ db: t.db, ...opts });
  apps.push(app);
  return app;
}

const parseStatus = async (id: number) =>
  (await t.db.select().from(responses).where(eq(responses.id, id)))[0]!
    .parseStatus;
const mentionCount = async (id: number) =>
  (await t.db.select().from(mentions).where(eq(mentions.responseId, id)))
    .length;

const task = (responseId: number, retryCount = 0) => ({
  method: 'POST' as const,
  url: '/tasks/parse',
  headers: { [RETRY_COUNT_HEADER]: String(retryCount) },
  payload: { responseId, parserVersion: PARSER_VERSION },
});

describe('POST /tasks/parse', () => {
  it('parses the answer and answers 200', async () => {
    const id = await insertAnswer();

    const response = await worker().inject(task(id));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'parsed' });
    expect(await parseStatus(id)).toBe('parsed');
    expect(await mentionCount(id)).toBe(1);
  });

  it('leaves exactly one set of mentions when the task is delivered twice', async () => {
    const id = await insertAnswer();
    const app = worker();

    await app.inject(task(id));
    const second = await app.inject(task(id));

    expect(second.json()).toEqual({ outcome: 'already_parsed' });
    expect(await mentionCount(id)).toBe(1);
  });

  it('answers 200 for an answer that no longer exists', async () => {
    const response = await worker().inject(task(999_999));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'nothing_to_parse' });
  });

  it('answers 400 for a body that is not a parse task', async () => {
    const response = await worker().inject({
      method: 'POST',
      url: '/tasks/parse',
      payload: { responseId: 'seven' },
    });

    expect(response.statusCode).toBe(400);
  });

  it('answers 500 when parsing fails, so the queue delivers again', async () => {
    const id = await insertAnswer();
    const parse = vi.fn().mockRejectedValue(new Error('database down'));

    const response = await worker({ parse, maxAttempts: 5 }).inject(
      task(id, 3),
    );

    expect(response.statusCode).toBe(500);
    expect(await parseStatus(id)).toBe('queued');
  });

  it('marks the answer failed on the last attempt and answers 200', async () => {
    const id = await insertAnswer();
    const parse = vi.fn().mockRejectedValue(new Error('always fails'));

    const response = await worker({ parse, maxAttempts: 5 }).inject(
      task(id, 4),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'failed' });
    expect(await parseStatus(id)).toBe('failed');
  });
});

describe('the parse queue end to end', () => {
  it('ends a task that always fails as failed, and keeps the queue moving', async () => {
    const bad = await insertAnswer();
    const good = await insertAnswer();
    const realParse = (await import('@tracker/core/parser')).parseResponse;
    const app = worker({
      maxAttempts: 3,
      parse: (db, id, version) =>
        id === bad
          ? Promise.reject(new Error('always fails'))
          : realParse(db, id, version),
    });
    const queue = createLocalQueue({
      maxAttempts: 3,
      sleep: () => Promise.resolve(),
      deliver: async (name, payload, retryCount) =>
        (
          await app.inject({
            method: 'POST',
            url: `/tasks/${name}`,
            headers: { [RETRY_COUNT_HEADER]: String(retryCount) },
            payload: payload as object,
          })
        ).statusCode,
    });

    for (const responseId of [bad, good]) {
      await queue.enqueue('parse', {
        responseId,
        parserVersion: PARSER_VERSION,
      });
    }
    await queue.idle();

    expect(await parseStatus(bad)).toBe('failed');
    expect(await parseStatus(good)).toBe('parsed');
  });
});

describe('POST /tasks/sweep', () => {
  it('enqueues an answer whose task was never created', async () => {
    const lost = await insertAnswer({
      completedAt: new Date(Date.now() - 60 * 60 * 1000),
    });
    await insertAnswer(); // Saved just now: its task may still be on its way.
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const response = await worker({ queue: { enqueue } }).inject({
      method: 'POST',
      url: '/tasks/sweep',
    });

    expect(response.json()).toMatchObject({ enqueued: 1, failed: 0 });
    expect(enqueue.mock.calls[0]![1]).toEqual({
      responseId: lost,
      parserVersion: PARSER_VERSION,
    });
  });

  it('answers 503 when the worker has no queue', async () => {
    const response = await worker().inject({
      method: 'POST',
      url: '/tasks/sweep',
    });

    expect(response.statusCode).toBe(503);
  });
});

describe('POST /tasks/analyse', () => {
  const analyseTask = (responseId: number, retryCount = 0) => ({
    method: 'POST' as const,
    url: '/tasks/analyse',
    headers: { [RETRY_COUNT_HEADER]: String(retryCount) },
    payload: { responseId, analysisVersion: ANALYSIS_VERSION },
  });
  const analysisOf = async (id: number) =>
    (await t.db.select().from(analyses).where(eq(analyses.responseId, id)))[0];
  /** An answer the parser has already read. */
  async function parsedAnswer(): Promise<number> {
    const id = await insertAnswer();
    await worker().inject(task(id));
    return id;
  }

  it('reads the answer with the model and answers 200', async () => {
    const id = await parsedAnswer();

    const response = await worker({ analyser: createFakeAnalyser() }).inject(
      analyseTask(id),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'analysed' });
    expect(await t.db.select().from(mentionAnalyses)).toHaveLength(1);
    expect((await analysisOf(id))?.status).toBe('done');
  });

  it('drops the task when the model stage is off', async () => {
    const id = await parsedAnswer();

    const response = await worker().inject(analyseTask(id));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'disabled' });
    expect(await analysisOf(id)).toBeUndefined();
  });

  it('answers 400 for a body that is not an analysis task', async () => {
    const response = await worker({ analyser: createFakeAnalyser() }).inject({
      method: 'POST',
      url: '/tasks/analyse',
      payload: { responseId: 'seven' },
    });

    expect(response.statusCode).toBe(400);
  });

  it('answers 500 when the model call fails, so the queue delivers again', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser({
      failure: () =>
        new EngineError('retryable', 'HTTP 503', { httpStatus: 503 }),
    });

    const response = await worker({ analyser }).inject(analyseTask(id));

    expect(response.statusCode).toBe(500);
    expect(await analysisOf(id)).toBeUndefined();
  });

  it('marks the answer failed on the last attempt and answers 200', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser({
      failure: () => new EngineError('permanent', 'HTTP 400: bad request'),
    });

    const response = await worker({ analyser, analyseMaxAttempts: 3 }).inject(
      analyseTask(id, 2),
    );

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'failed' });
    expect(await analysisOf(id)).toMatchObject({
      status: 'failed',
      errorMessage: 'HTTP 400: bad request',
    });
  });

  it('does not call the model once the daily budget is spent', async () => {
    const first = await parsedAnswer();
    const second = await parsedAnswer();
    const analyser = createFakeAnalyser({ costUsd: 1 });
    const app = worker({ analyser, analysisDailyBudgetUsd: 1 });

    expect((await app.inject(analyseTask(first))).statusCode).toBe(200);
    expect((await app.inject(analyseTask(second))).statusCode).toBe(500);
    expect(await analysisOf(second)).toBeUndefined();
  });
});

describe('the model stage after a parse', () => {
  it('enqueues the analysis of an answer once it is parsed', async () => {
    const id = await insertAnswer();
    const enqueue = vi.fn().mockResolvedValue(undefined);

    await worker({
      analyser: createFakeAnalyser(),
      queue: { enqueue },
    }).inject(task(id));

    expect(enqueue).toHaveBeenCalledWith(
      'analyse',
      { responseId: id, analysisVersion: ANALYSIS_VERSION },
      { dedupeKey: `analyse-${id}-v${ANALYSIS_VERSION}-p${PARSER_VERSION}` },
    );
  });

  it('enqueues nothing when the stage is off, and nothing for a repeated task', async () => {
    const id = await insertAnswer();
    const enqueue = vi.fn().mockResolvedValue(undefined);

    await worker({ queue: { enqueue } }).inject(task(id));
    expect(enqueue).not.toHaveBeenCalled();

    // Already parsed: the second delivery changes nothing and enqueues nothing.
    await worker({
      analyser: createFakeAnalyser(),
      queue: { enqueue },
    }).inject(task(id));
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('still answers 200 for the parse when the analysis cannot be enqueued', async () => {
    const id = await insertAnswer();
    const enqueue = vi.fn().mockRejectedValue(new Error('queue down'));

    const response = await worker({
      analyser: createFakeAnalyser(),
      queue: { enqueue },
    }).inject(task(id));

    expect(response.statusCode).toBe(200);
    expect(await parseStatus(id)).toBe('parsed');
  });

  it('goes from a parse task to a stored reading through the local queue', async () => {
    const id = await insertAnswer();
    const analyser = createFakeAnalyser();
    const queue = createLocalQueue({
      deliver: async (name, payload, retryCount) =>
        (
          await app.inject({
            method: 'POST',
            url: `/tasks/${name}`,
            headers: { [RETRY_COUNT_HEADER]: String(retryCount) },
            payload: payload as object,
          })
        ).statusCode,
    });
    const app = worker({ analyser, queue });

    await queue.enqueue('parse', {
      responseId: id,
      parserVersion: PARSER_VERSION,
    });
    await queue.idle();

    expect(await mentionCount(id)).toBe(1);
    expect(await t.db.select().from(mentionAnalyses)).toHaveLength(1);
  });

  it('sweeps parsed answers the stage has not read', async () => {
    const id = await insertAnswer();
    await worker().inject(task(id));
    await t.db
      .update(responses)
      .set({ parsedAt: new Date(Date.now() - 60 * 60 * 1000) })
      .where(eq(responses.id, id));
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const response = await worker({
      analyser: createFakeAnalyser(),
      queue: { enqueue },
    }).inject({ method: 'POST', url: '/tasks/sweep' });

    expect(response.json()).toMatchObject({
      enqueued: 0,
      analysis: { enqueued: 1, failed: 0 },
    });
  });
});

describe('other routes', () => {
  it('answers /health without the database', async () => {
    const response = await worker().inject({ method: 'GET', url: '/health' });

    expect(response.json()).toEqual({ status: 'ok' });
  });

  it('answers an unknown route with 404', async () => {
    const response = await worker().inject({ method: 'POST', url: '/nope' });

    expect(response.statusCode).toBe(404);
  });
});
