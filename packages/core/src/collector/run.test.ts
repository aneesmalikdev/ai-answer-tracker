import { callAttempts, responses, runs } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { and, asc, eq, sql } from 'drizzle-orm';
import { pino } from 'pino';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import type {
  EngineAdapter,
  EngineAnswer,
  EngineId,
} from '../contracts/engine.ts';
import {
  createFakeAdapter,
  failRandomly,
  type FakeAdapterOptions,
} from '../engines/fake.ts';
import { planRun } from './plan.ts';
import {
  DEFAULT_RUN_SETTINGS,
  runCollector,
  type RunDeps,
  type RunOptions,
} from './run.ts';
import { insertProject } from './testing.ts';

/** Wraps an adapter to count its calls and the most it ran at once. */
function counted(adapter: EngineAdapter) {
  const stats = { calls: 0, inFlight: 0, maxInFlight: 0 };
  const wrapped: EngineAdapter = {
    id: adapter.id,
    async ask(prompt, opts): Promise<EngineAnswer> {
      stats.calls++;
      stats.maxInFlight = Math.max(stats.maxInFlight, ++stats.inFlight);
      try {
        return await adapter.ask(prompt, opts);
      } finally {
        stats.inFlight--;
      }
    },
  };
  return { adapter: wrapped, stats };
}

describe('runCollector', () => {
  let t: TestDatabase;
  let projectId: number;
  const slot = new Date('2026-12-04T09:00:00Z');
  const engineIds: EngineId[] = ['openai', 'google'];

  beforeAll(async () => {
    t = await createTestDatabase();
  });
  beforeEach(async () => {
    await t.reset();
    ({ projectId } = await insertProject(t.db, { promptCount: 3, engineIds }));
  });
  afterAll(() => t.drop());

  const options = (over: Partial<RunOptions> = {}): RunOptions => ({
    projectId,
    slot,
    trigger: 'manual',
    samplesPerPrompt: 2,
    dailyBudgetUsd: Infinity,
    ...over,
  });

  function deps(
    fake: FakeAdapterOptions = {},
    over: Partial<RunDeps> = {},
  ): RunDeps & { stats: Map<EngineId, ReturnType<typeof counted>['stats']> } {
    const stats = new Map<EngineId, ReturnType<typeof counted>['stats']>();
    const adapters = new Map(
      engineIds.map((id) => {
        const c = counted(createFakeAdapter(id, fake));
        stats.set(id, c.stats);
        return [id, c.adapter] as const;
      }),
    );
    return {
      db: t.db,
      adapters,
      estimateCost: async () => 0,
      logger: pino({ level: 'silent' }),
      settings: { ...DEFAULT_RUN_SETTINGS, pollMs: 20 },
      sleep: (ms) =>
        new Promise((resolve) => setTimeout(resolve, Math.min(ms, 20))),
      stats,
      ...over,
    };
  }

  const totalCalls = (d: ReturnType<typeof deps>) =>
    [...d.stats.values()].reduce((sum, s) => sum + s.calls, 0);

  it('collects every response once and closes the run as done', async () => {
    const d = deps();
    const summary = await runCollector(d, options());

    expect(summary).toMatchObject({
      runId: 1,
      created: true,
      status: 'done',
      counts: { pending: 0, running: 0, ok: 12, failed: 0 },
      budgetReached: false,
    });
    expect(totalCalls(d)).toBe(12);
    const [run] = await t.db.select().from(runs);
    expect(run).toMatchObject({ status: 'done', trigger: 'manual' });
    expect(run!.startedAt).toBeInstanceOf(Date);
    expect(run!.finishedAt).toBeInstanceOf(Date);
  });

  it('keeps each engine within its concurrency limit', async () => {
    const d = deps({ delayMs: 30 });
    await runCollector(d, options());

    for (const stats of d.stats.values()) expect(stats.maxInFlight).toBe(2);
  });

  it('makes no duplicate calls when two collectors run the same slot', async () => {
    const a = deps({ delayMs: 10 });
    const b = deps({ delayMs: 10 });

    const [first, second] = await Promise.all([
      runCollector(a, options()),
      runCollector(b, options({ trigger: 'schedule' })),
    ]);

    expect(totalCalls(a) + totalCalls(b)).toBe(12);
    expect(first.runId).toBe(second.runId);
    expect([first.status, second.status]).toEqual(['done', 'done']);
    expect(await t.db.$count(runs)).toBe(1);
    expect(await t.db.$count(responses)).toBe(12);
    expect(await t.db.$count(callAttempts)).toBe(12);
  });

  it('finishes a run that a killed collector left half done', async () => {
    // A collector planned the run, finished two responses, and died during
    // the calls of two more.
    const { run } = await planRun(t.db, { ...options(), engineIds });
    await t.db.execute(sql`
      update responses set status = 'ok', attempts = 1, completed_at = now()
      where run_id = ${run.id} and id <= 2`);
    await t.db.execute(sql`
      update responses
      set status = 'running', attempts = 1, locked_at = now() - interval '11 minutes'
      where run_id = ${run.id} and id in (3, 4)`);
    await t.db.update(runs).set({ status: 'running' });

    const d = deps();
    const summary = await runCollector(d, options());

    expect(summary).toMatchObject({ created: false, status: 'done' });
    expect(summary.counts.ok).toBe(12);
    expect(totalCalls(d)).toBe(10);
    // The two calls cut short count as attempts.
    const taken = await t.db
      .select({ attempts: responses.attempts })
      .from(responses)
      .where(and(eq(responses.runId, run.id), sql`${responses.id} in (3, 4)`));
    expect(taken).toEqual([{ attempts: 2 }, { attempts: 2 }]);
  });

  it('waits for responses another collector holds until they finish or go stale', async () => {
    const { run } = await planRun(t.db, { ...options(), engineIds });
    // Locked just now by a collector that then died.
    await t.db.execute(sql`
      update responses set status = 'running', locked_at = now()
      where run_id = ${run.id} and id = 1`);

    const d = deps(
      {},
      { settings: { ...DEFAULT_RUN_SETTINGS, staleAfterMs: 300, pollMs: 20 } },
    );
    const summary = await runCollector(d, options());

    expect(summary.status).toBe('done');
    expect(totalCalls(d)).toBe(12);
  });

  it('records forced failures as attempts and failed responses', async () => {
    const d = deps({ failure: failRandomly(1) });
    const summary = await runCollector(d, options());

    expect(summary.status).toBe('partial');
    expect(summary.counts).toEqual({
      pending: 0,
      running: 0,
      ok: 0,
      failed: 12,
    });
    expect(await t.db.$count(callAttempts)).toBe(12 * 3);
    expect(
      await t.db.$count(
        callAttempts,
        eq(callAttempts.outcome, 'retryable_error'),
      ),
    ).toBe(36);
  });

  it('stops at the daily budget and covers each prompt once before the second samples', async () => {
    const d = deps(
      {},
      {
        adapters: new Map([['openai', createFakeAdapter('openai')]]),
        estimateCost: async () => 1,
        settings: { ...DEFAULT_RUN_SETTINGS, concurrencyPerEngine: 1 },
      },
    );

    const summary = await runCollector(d, options({ dailyBudgetUsd: 2.5 }));

    expect(summary).toMatchObject({ status: 'partial', budgetReached: true });
    expect(summary.counts).toEqual({
      pending: 3,
      running: 0,
      ok: 3,
      failed: 0,
    });
    const done = await t.db
      .select({ promptId: responses.promptId, sampleNo: responses.sampleNo })
      .from(responses)
      .where(eq(responses.status, 'ok'))
      .orderBy(asc(responses.promptId));
    expect(done).toEqual([
      { promptId: 1, sampleNo: 1 },
      { promptId: 2, sampleNo: 1 },
      { promptId: 3, sampleNo: 1 },
    ]);
  });

  it('makes no call when the day has already used its budget', async () => {
    const d = deps({}, { estimateCost: async () => 1 });
    await runCollector(d, options({ slot: new Date('2026-12-04T08:00:00Z') }));

    const later = deps();
    const summary = await runCollector(later, options({ dailyBudgetUsd: 5 }));

    expect(totalCalls(later)).toBe(0);
    expect(summary).toMatchObject({ status: 'partial', budgetReached: true });
  });
});
