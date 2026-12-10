import { callAttempts, responses } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { asc, eq } from 'drizzle-orm';
import { pino } from 'pino';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { PARSER_VERSION } from '../contracts/parser.ts';
import { EngineError, type EngineAdapter } from '../contracts/engine.ts';
import {
  createFakeAdapter,
  failFirst,
  type FakeAdapterOptions,
} from '../engines/fake.ts';
import {
  classifyError,
  collectOne,
  DEFAULT_COLLECT_SETTINGS,
  retryDelayMs,
  type CollectDeps,
} from './collect-one.ts';
import { planRun } from './plan.ts';
import { insertProject } from './testing.ts';

const unavailable = () =>
  new EngineError('retryable', 'Service unavailable', { httpStatus: 503 });

describe('collectOne', () => {
  let t: TestDatabase;
  let responseId: number;
  let waits: number[];

  beforeAll(async () => {
    t = await createTestDatabase();
  });
  beforeEach(async () => {
    await t.reset();
    const { projectId } = await insertProject(t.db, {
      promptCount: 1,
      engineIds: ['openai'],
    });
    await planRun(t.db, {
      projectId,
      slot: new Date('2026-12-04T09:00:00Z'),
      trigger: 'manual',
      samplesPerPrompt: 1,
      engineIds: ['openai'],
    });
    // Claimed, as the collector's loop leaves it.
    const [row] = await t.db
      .update(responses)
      .set({ status: 'running' })
      .returning({ id: responses.id });
    responseId = row!.id;
    waits = [];
  });
  afterAll(() => t.drop());

  function deps(adapter: EngineAdapter | FakeAdapterOptions): CollectDeps {
    return {
      db: t.db,
      adapters: new Map([
        [
          'openai',
          'ask' in adapter ? adapter : createFakeAdapter('openai', adapter),
        ],
      ]),
      estimateCost: async (_engine, usage) => usage.outputTokens / 1_000_000,
      logger: pino({ level: 'silent' }),
      settings: DEFAULT_COLLECT_SETTINGS,
      sleep: async (ms) => {
        waits.push(ms);
      },
      // The longest wait backoff allows, so the waits are predictable.
      random: () => 1,
    };
  }

  const response = async () => {
    const [row] = await t.db
      .select()
      .from(responses)
      .where(eq(responses.id, responseId));
    return row!;
  };
  const attempts = () =>
    t.db
      .select({
        attemptNo: callAttempts.attemptNo,
        outcome: callAttempts.outcome,
        httpStatus: callAttempts.httpStatus,
        errorCode: callAttempts.errorCode,
      })
      .from(callAttempts)
      .orderBy(asc(callAttempts.attemptNo));

  it('saves the answer and records one attempt', async () => {
    expect(await collectOne(deps({}), responseId)).toBe('ok');

    const row = await response();
    expect(row).toMatchObject({
      status: 'ok',
      attempts: 1,
      lockedAt: null,
      model: 'fake-openai',
      providerRequestId: 'fake-openai-1',
      inputTokens: expect.any(Number),
      searchCalls: 1,
      errorCode: null,
    });
    expect(row.answerText).toContain('fake openai engine');
    expect(row.citations).toEqual([
      { url: 'https://reviews.example/ai-visibility-tools' },
    ]);
    expect(row.costUsd).toBe(row.outputTokens! / 1_000_000);
    expect(row.latencyMs).toBeGreaterThanOrEqual(0);
    expect(row.completedAt).toBeInstanceOf(Date);
    expect(await attempts()).toEqual([
      { attemptNo: 1, outcome: 'ok', httpStatus: null, errorCode: null },
    ]);
  });

  it('leaves the answer unqueued when there is no queue', async () => {
    await collectOne(deps({}), responseId);

    expect((await response()).parseStatus).toBe('none');
  });

  it('marks the answer queued and enqueues its parse task', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);

    await collectOne({ ...deps({}), queue: { enqueue } }, responseId);

    expect((await response()).parseStatus).toBe('queued');
    expect(enqueue).toHaveBeenCalledExactlyOnceWith(
      'parse',
      { responseId, parserVersion: PARSER_VERSION },
      { dedupeKey: `parse-${responseId}-v${PARSER_VERSION}` },
    );
  });

  it('keeps the answer when the enqueue fails', async () => {
    const enqueue = vi.fn().mockRejectedValue(new Error('queue down'));

    expect(
      await collectOne({ ...deps({}), queue: { enqueue } }, responseId),
    ).toBe('ok');

    // Still `queued`: the sweeper finds it there and enqueues it again.
    expect(await response()).toMatchObject({
      status: 'ok',
      parseStatus: 'queued',
    });
  });

  it('enqueues nothing for a call that fails', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);
    const adapter = { failure: failFirst(9, unavailable) };

    await collectOne({ ...deps(adapter), queue: { enqueue } }, responseId);

    expect(enqueue).not.toHaveBeenCalled();
    expect((await response()).parseStatus).toBe('none');
  });

  it('retries a retryable error with growing waits, then saves the answer', async () => {
    const result = await collectOne(
      deps({ failure: failFirst(2, unavailable) }),
      responseId,
    );

    expect(result).toBe('ok');
    expect(waits).toEqual([2_000, 4_000]);
    expect(await attempts()).toEqual([
      {
        attemptNo: 1,
        outcome: 'retryable_error',
        httpStatus: 503,
        errorCode: 'http_503',
      },
      {
        attemptNo: 2,
        outcome: 'retryable_error',
        httpStatus: 503,
        errorCode: 'http_503',
      },
      { attemptNo: 3, outcome: 'ok', httpStatus: null, errorCode: null },
    ]);
    expect((await response()).attempts).toBe(3);
  });

  it('marks the response failed after the third failed attempt', async () => {
    const result = await collectOne(
      deps({ failure: failFirst(99, unavailable) }),
      responseId,
    );

    expect(result).toBe('failed');
    expect(waits).toHaveLength(2);
    expect(await attempts()).toHaveLength(3);
    expect(await response()).toMatchObject({
      status: 'failed',
      attempts: 3,
      lockedAt: null,
      errorCode: 'http_503',
      errorMessage: 'Service unavailable',
      answerText: null,
      completedAt: null,
    });
  });

  it('does not retry a permanent error', async () => {
    const result = await collectOne(
      deps({
        failure: failFirst(
          99,
          () =>
            new EngineError('permanent', 'Invalid API key', {
              httpStatus: 401,
            }),
        ),
      }),
      responseId,
    );

    expect(result).toBe('failed');
    expect(waits).toEqual([]);
    expect(await attempts()).toEqual([
      {
        attemptNo: 1,
        outcome: 'permanent_error',
        httpStatus: 401,
        errorCode: 'http_401',
      },
    ]);
  });

  it('waits as long as retry-after says', async () => {
    await collectOne(
      deps({
        failure: failFirst(
          1,
          () =>
            new EngineError('retryable', 'Slow down', {
              httpStatus: 429,
              retryAfterMs: 7_000,
            }),
        ),
      }),
      responseId,
    );

    expect(waits).toEqual([7_000]);
  });

  it('gives up when retry-after asks for a longer wait than allowed', async () => {
    const result = await collectOne(
      deps({
        failure: failFirst(
          1,
          () =>
            new EngineError('retryable', 'Quota resets in an hour', {
              httpStatus: 429,
              retryAfterMs: 3_600_000,
            }),
        ),
      }),
      responseId,
    );

    expect(result).toBe('failed');
    expect(waits).toEqual([]);
    expect(await attempts()).toHaveLength(1);
  });

  it('records a call that runs past the timeout as a timeout, and retries it', async () => {
    const slow = createFakeAdapter('openai', { delayMs: 5_000 });
    const result = await collectOne(
      {
        ...deps(slow),
        settings: { ...DEFAULT_COLLECT_SETTINGS, timeoutMs: 20 },
      },
      responseId,
    );

    expect(result).toBe('failed');
    expect(await attempts()).toEqual(
      [1, 2, 3].map((attemptNo) => ({
        attemptNo,
        outcome: 'timeout',
        httpStatus: null,
        errorCode: 'timeout',
      })),
    );
  });

  it('records an adapter that throws something else as a permanent adapter error', async () => {
    const broken: EngineAdapter = {
      id: 'openai',
      ask: () => Promise.reject(new TypeError('x is undefined')),
    };

    expect(await collectOne(deps(broken), responseId)).toBe('failed');
    expect(await response()).toMatchObject({
      errorCode: 'adapter_error',
      errorMessage: 'Adapter error: x is undefined',
    });
  });

  it('counts attempts made before a restart', async () => {
    await t.db
      .update(responses)
      .set({ attempts: 2 })
      .where(eq(responses.id, responseId));

    await collectOne(deps({ failure: failFirst(99, unavailable) }), responseId);

    expect(await attempts()).toEqual([
      expect.objectContaining({ attemptNo: 3, outcome: 'retryable_error' }),
    ]);
    expect((await response()).status).toBe('failed');
  });

  it('makes no call when every attempt was used before a restart', async () => {
    await t.db
      .update(responses)
      .set({ attempts: 3 })
      .where(eq(responses.id, responseId));
    let called = false;
    const adapter: EngineAdapter = {
      id: 'openai',
      ask: () => {
        called = true;
        return Promise.reject(new Error('should not be called'));
      },
    };

    expect(await collectOne(deps(adapter), responseId)).toBe('failed');
    expect(called).toBe(false);
    expect((await response()).errorCode).toBe('attempts_exhausted');
  });

  it('refuses a response nobody claimed', async () => {
    await t.db
      .update(responses)
      .set({ status: 'pending' })
      .where(eq(responses.id, responseId));

    await expect(collectOne(deps({}), responseId)).rejects.toThrow(
      'claim it before collecting it',
    );
  });
});

describe('retryDelayMs', () => {
  const error = new EngineError('retryable', 'x');

  it('doubles the ceiling with each attempt, up to the cap', () => {
    const delays = [1, 2, 3, 4, 5, 6].map((n) =>
      retryDelayMs(n, error, DEFAULT_COLLECT_SETTINGS, () => 1),
    );
    expect(delays).toEqual([2_000, 4_000, 8_000, 16_000, 30_000, 30_000]);
  });

  it('picks a random wait below the ceiling', () => {
    expect(retryDelayMs(2, error, DEFAULT_COLLECT_SETTINGS, () => 0.25)).toBe(
      1_000,
    );
  });
});

describe('classifyError', () => {
  it.each([
    [new EngineError('retryable', 'x', { httpStatus: 429 }), 'http_429'],
    [new EngineError('retryable', 'socket hang up'), 'network_error'],
    [new EngineError('timeout', 'aborted'), 'timeout'],
    [new EngineError('permanent', 'refused'), 'permanent_error'],
    [new Error('bug'), 'adapter_error'],
  ])('gives %s the code %s', (thrown, code) => {
    expect(classifyError(thrown).code).toBe(code);
  });
});
