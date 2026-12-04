import { engines, prompts, responses, runs } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { asc, eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { planRun, slotOf, type PlanOptions } from './plan.ts';
import { insertProject } from './testing.ts';

describe('slotOf', () => {
  it('truncates to the start of the hour in UTC', () => {
    expect(slotOf(new Date('2026-12-04T09:41:07.123Z'))).toEqual(
      new Date('2026-12-04T09:00:00.000Z'),
    );
  });
});

describe('planRun', () => {
  let t: TestDatabase;
  let projectId: number;
  let options: PlanOptions;

  beforeAll(async () => {
    t = await createTestDatabase();
  });
  beforeEach(async () => {
    await t.reset();
    ({ projectId } = await insertProject(t.db, {
      promptCount: 3,
      engineIds: ['openai', 'google'],
    }));
    options = {
      projectId,
      slot: new Date('2026-12-04T09:00:00Z'),
      trigger: 'schedule',
      samplesPerPrompt: 2,
      engineIds: ['openai', 'google'],
    };
  });
  afterAll(() => t.drop());

  const plannedRows = () =>
    t.db
      .select({
        promptId: responses.promptId,
        engineId: responses.engineId,
        sampleNo: responses.sampleNo,
        status: responses.status,
      })
      .from(responses)
      .orderBy(
        asc(responses.promptId),
        asc(responses.engineId),
        asc(responses.sampleNo),
      );

  it('creates the run and one pending row per prompt, engine, and sample', async () => {
    const { run, created } = await planRun(t.db, options);

    expect(created).toBe(true);
    expect(run).toMatchObject({
      projectId,
      slot: options.slot,
      trigger: 'schedule',
      status: 'planned',
      samplesPerPrompt: 2,
    });
    const rows = await plannedRows();
    expect(rows).toHaveLength(3 * 2 * 2);
    expect(rows.slice(0, 4)).toEqual([
      { promptId: 1, engineId: 'google', sampleNo: 1, status: 'pending' },
      { promptId: 1, engineId: 'google', sampleNo: 2, status: 'pending' },
      { promptId: 1, engineId: 'openai', sampleNo: 1, status: 'pending' },
      { promptId: 1, engineId: 'openai', sampleNo: 2, status: 'pending' },
    ]);
  });

  it('leaves out inactive prompts, disabled engines, and engines not asked for', async () => {
    await t.db.update(prompts).set({ active: false }).where(eq(prompts.id, 2));
    await t.db
      .update(engines)
      .set({ enabled: false })
      .where(eq(engines.id, 'google'));
    // Enabled, but the collector was not asked to call it.
    await t.db.insert(engines).values({
      id: 'anthropic',
      label: 'anthropic test engine',
      model: 'anthropic-model',
      webSearch: true,
    });

    await planRun(t.db, options);

    const rows = await plannedRows();
    expect(new Set(rows.map((row) => row.promptId))).toEqual(new Set([1, 3]));
    expect(new Set(rows.map((row) => row.engineId))).toEqual(
      new Set(['openai']),
    );
  });

  it('asks only the first prompts when given a limit', async () => {
    await planRun(t.db, { ...options, promptLimit: 2 });

    const rows = await plannedRows();
    expect(new Set(rows.map((row) => row.promptId))).toEqual(new Set([1, 2]));
  });

  it('returns the existing run for the same slot and adds nothing', async () => {
    const first = await planRun(t.db, options);
    // A prompt added after the run was planned waits for the next slot.
    await t.db.insert(prompts).values({ projectId, text: 'A new question?' });

    const again = await planRun(t.db, { ...options, trigger: 'manual' });

    expect(again).toEqual({ run: first.run, created: false });
    expect(await plannedRows()).toHaveLength(12);

    const next = await planRun(t.db, {
      ...options,
      slot: new Date('2026-12-05T09:00:00Z'),
    });
    expect(next.created).toBe(true);
    expect(await t.db.$count(responses, eq(responses.runId, next.run.id))).toBe(
      4 * 2 * 2,
    );
  });

  it('creates one run when several collectors plan the same slot at once', async () => {
    const results = await Promise.all(
      Array.from({ length: 5 }, () => planRun(t.db, options)),
    );

    expect(results.filter((r) => r.created)).toHaveLength(1);
    expect(new Set(results.map((r) => r.run.id)).size).toBe(1);
    expect(await t.db.$count(runs)).toBe(1);
    expect(await t.db.$count(responses)).toBe(12);
  });

  it('refuses to plan a run with no engines', async () => {
    await expect(planRun(t.db, { ...options, engineIds: [] })).rejects.toThrow(
      'at least one engine',
    );
  });
});
