import { execFile } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { ANALYSIS_VERSION, EngineError, PARSER_VERSION } from '@tracker/core';
import { createFakeAnalyser, markAnalysisFailed } from '@tracker/core/analysis';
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
import { DrizzleQueryError, eq } from 'drizzle-orm';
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
import {
  buildApp,
  dailyBudgetFromEnv,
  FAILURE_NOT_STORED,
  type WorkerOptions,
} from './app.ts';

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

/** A logger setting that keeps the worker's log lines, as parsed JSON. */
function logLines() {
  const lines: { level: number; msg: string; [field: string]: unknown }[] = [];
  const stream = {
    write: (line: string) => void lines.push(JSON.parse(line)),
  };
  return { logger: { level: 'info', stream }, lines };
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
      failure: () =>
        new EngineError('retryable', 'HTTP 503', { httpStatus: 503 }),
    });
    const { logger, lines } = logLines();
    const app = worker({ analyser, analyseMaxAttempts: 5, logger });

    // Not a permanent error: every delivery before the last is retried.
    for (const retryCount of [2, 3]) {
      const early = await app.inject(analyseTask(id, retryCount));
      expect(early.statusCode).toBe(500);
    }
    expect(await analysisOf(id)).toBeUndefined();

    const response = await app.inject(analyseTask(id, 4));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'failed' });
    expect(await analysisOf(id)).toMatchObject({
      status: 'failed',
      errorMessage: 'HTTP 503',
    });
    expect(lines.filter((line) => line.level === 50)).toMatchObject([
      {
        msg: 'analysis failed on the last attempt; marked failed',
        rule: 'last_attempt',
        responseId: id,
        retryCount: 4,
      },
    ]);
  });

  it('gives up on a permanent error on the third delivery', async () => {
    const id = await parsedAnswer();
    const analyse = vi.fn(() => {
      throw new EngineError('permanent', 'HTTP 401: the key is not valid', {
        httpStatus: 401,
      });
    });
    const { logger, lines } = logLines();
    // The default attempt limit, 20: far more than three.
    const app = worker({ analyser: createFakeAnalyser(), analyse, logger });

    for (const retryCount of [0, 1]) {
      const early = await app.inject(analyseTask(id, retryCount));
      expect(early.statusCode).toBe(500);
      expect(early.json()).toEqual({ outcome: 'retry' });
    }
    expect(await analysisOf(id)).toBeUndefined();

    const third = await app.inject(analyseTask(id, 2));

    expect(third.statusCode).toBe(200);
    expect(third.json()).toEqual({ outcome: 'failed' });
    expect(analyse).toHaveBeenCalledTimes(3);
    expect(await analysisOf(id)).toMatchObject({
      status: 'failed',
      errorMessage: 'HTTP 401: the key is not valid',
    });
    // The two retries are warnings; one error line names the rule.
    expect(
      lines.filter((line) => line.level === 40).map((line) => line.msg),
    ).toEqual([
      'analysis failed; the queue delivers the task again',
      'analysis failed; the queue delivers the task again',
    ]);
    expect(lines.filter((line) => line.level === 50)).toMatchObject([
      {
        msg: 'analysis failed with a permanent error on delivery 3; marked failed',
        rule: 'permanent_error',
        responseId: id,
        retryCount: 2,
      },
    ]);
  });

  it('names the last attempt as the rule when it comes before the third delivery', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser({
      failure: () => new EngineError('permanent', 'HTTP 400: bad request'),
    });
    const { logger, lines } = logLines();

    const response = await worker({
      analyser,
      analyseMaxAttempts: 2,
      logger,
    }).inject(analyseTask(id, 1));

    expect(response.json()).toEqual({ outcome: 'failed' });
    expect(lines.filter((line) => line.level === 50)).toMatchObject([
      { rule: 'last_attempt' },
    ]);
  });

  it('stores what the database said when a query failed, not the query parameters', async () => {
    const id = await parsedAnswer();
    const analyse = vi.fn(() => {
      throw new DrizzleQueryError(
        'insert into "other_products" values ($1)',
        ['words the model wrote'],
        Object.assign(new Error('invalid byte sequence for encoding "UTF8"'), {
          code: '22021',
        }),
      );
    });

    await worker({
      analyser: createFakeAnalyser(),
      analyse,
      analyseMaxAttempts: 1,
    }).inject(analyseTask(id));

    expect((await analysisOf(id))?.errorMessage).toBe(
      'Database error 22021: invalid byte sequence for encoding "UTF8"',
    );
  });

  it('says the answer keeps its earlier reading when a re-read fails', async () => {
    const id = await parsedAnswer();
    await worker({ analyser: createFakeAnalyser() }).inject(analyseTask(id));
    const before = await analysisOf(id);
    expect(before?.status).toBe('done');
    const { logger, lines } = logLines();

    // The reading is asked for again and the model call fails for good.
    const response = await worker({
      analyser: createFakeAnalyser(),
      analyse: () => {
        throw new EngineError('permanent', 'HTTP 400: bad request');
      },
      analyseMaxAttempts: 1,
      logger,
    }).inject(analyseTask(id));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'kept_earlier_reading' });
    expect(await analysisOf(id)).toEqual(before);
    expect(lines.filter((line) => line.level === 50)).toMatchObject([
      {
        msg: 'analysis failed on the last attempt; the answer keeps its earlier reading',
        marked: false,
      },
    ]);
  });

  it('stores a fixed message when the failure itself cannot be stored', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser({
      failure: () => new EngineError('permanent', 'HTTP 400: bad request'),
    });
    const markFailed = vi
      .fn<typeof markAnalysisFailed>()
      .mockRejectedValueOnce(new Error('the insert failed'))
      .mockImplementation(markAnalysisFailed);
    const { logger, lines } = logLines();

    const response = await worker({
      analyser,
      analyseMaxAttempts: 1,
      markFailed,
      logger,
    }).inject(analyseTask(id));

    expect(response.statusCode).toBe(200);
    expect(response.json()).toEqual({ outcome: 'failed' });
    expect(markFailed).toHaveBeenCalledTimes(2);
    expect(await analysisOf(id)).toMatchObject({
      status: 'failed',
      errorMessage: FAILURE_NOT_STORED,
    });
    expect(
      lines.filter((line) => line.level === 50).map((line) => line.msg),
    ).toEqual([
      'the failure could not be stored; storing a fixed message instead',
      'analysis failed on the last attempt; marked failed',
    ]);
  });

  it('answers 500 when the failure cannot be stored at all', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser({
      failure: () => new EngineError('permanent', 'HTTP 400: bad request'),
    });
    const markFailed = vi
      .fn<typeof markAnalysisFailed>()
      .mockRejectedValue(new Error('the database is away'));
    const { logger, lines } = logLines();

    const response = await worker({
      analyser,
      analyseMaxAttempts: 1,
      markFailed,
      logger,
    }).inject(analyseTask(id));

    expect(response.statusCode).toBe(500);
    expect(markFailed).toHaveBeenCalledTimes(2);
    expect(await analysisOf(id)).toBeUndefined();
    expect(
      lines.find(
        (line) => line.msg === 'analysis failed and could not be marked failed',
      ),
    ).toMatchObject({ level: 50, reason: 'HTTP 400: bad request' });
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
      analysis: { enqueued: 1, outdated: 0, failed: 0, firstError: null },
    });
    // The plain name, the one the parse step gave the task.
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(
      'analyse',
      { responseId: id, analysisVersion: ANALYSIS_VERSION },
      { dedupeKey: `analyse-${id}-v${ANALYSIS_VERSION}-p${PARSER_VERSION}` },
    );
  });

  it('leaves a failed reading to the backfill, and reports why an enqueue failed', async () => {
    const analyser = createFakeAnalyser();
    const failed = await insertAnswer();
    const waiting = await insertAnswer();
    for (const id of [failed, waiting]) await worker().inject(task(id));
    await t.db
      .update(responses)
      .set({ parsedAt: new Date(Date.now() - 60 * 60 * 1000) });
    await markAnalysisFailed(t.db, analyser, failed, 'gave up');
    const enqueue = vi.fn().mockRejectedValue(new Error('queue down'));

    const response = await worker({ analyser, queue: { enqueue } }).inject({
      method: 'POST',
      url: '/tasks/sweep',
    });

    expect(enqueue).toHaveBeenCalledTimes(1);
    expect(enqueue.mock.calls[0]![1]).toMatchObject({ responseId: waiting });
    expect(response.json()).toMatchObject({
      analysis: { enqueued: 0, failed: 1, firstError: 'queue down' },
    });
  });
});

describe('dailyBudgetFromEnv', () => {
  it('reads no cap from a setting that is unset or empty', () => {
    expect(dailyBudgetFromEnv(undefined)).toBeUndefined();
    expect(dailyBudgetFromEnv('')).toBeUndefined();
    expect(dailyBudgetFromEnv('  ')).toBeUndefined();
  });

  it.each([
    ['2', 2],
    ['0.5', 0.5],
    [' 10 ', 10],
    ['0', 0],
  ])('reads %j as a budget', (value, budget) => {
    expect(dailyBudgetFromEnv(value)).toBe(budget);
  });

  it.each(['$2', '2 USD', '2,5', 'two', 'NaN', 'Infinity', '-1'])(
    'refuses %j',
    (value) => {
      expect(() => dailyBudgetFromEnv(value)).toThrow(
        `ANALYSIS_DAILY_BUDGET_USD is "${value}". It must be a number of US dollars, 0 or more`,
      );
    },
  );

  it('stops the worker at startup when the budget is not a number', async () => {
    const main = fileURLToPath(new URL('./main.ts', import.meta.url));
    // Only what the check needs: it runs before the database and the port.
    const env = { PATH: process.env.PATH, ANALYSIS_DAILY_BUDGET_USD: '$2' };

    const result = await new Promise<{ code: unknown; stderr: string }>(
      (resolve) =>
        execFile(
          process.execPath,
          [main],
          { env, timeout: 20_000 },
          (error, _stdout, stderr) =>
            resolve({ code: error ? error.code : 0, stderr }),
        ),
    );

    expect(result.code).toBe(1);
    expect(result.stderr).toContain(
      'ANALYSIS_DAILY_BUDGET_USD is "$2". It must be a number of US dollars',
    );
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
