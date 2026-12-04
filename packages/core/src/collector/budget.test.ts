import { responses } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planRun } from './plan.ts';
import {
  searchCallsSince,
  spentUsdSince,
  utcDayStart,
  utcMonthStart,
} from './budget.ts';
import { insertProject } from './testing.ts';
import { eq } from 'drizzle-orm';

describe('utcDayStart', () => {
  it('is midnight UTC of the same UTC day', () => {
    expect(utcDayStart(new Date('2026-12-04T23:59:59.999Z'))).toEqual(
      new Date('2026-12-04T00:00:00Z'),
    );
    expect(utcDayStart(new Date('2026-12-05T00:00:00Z'))).toEqual(
      new Date('2026-12-05T00:00:00Z'),
    );
  });
});

describe('utcMonthStart', () => {
  it('is midnight UTC on the first day of the same UTC month', () => {
    expect(utcMonthStart(new Date('2026-12-31T23:59:59.999Z'))).toEqual(
      new Date('2026-12-01T00:00:00Z'),
    );
    expect(utcMonthStart(new Date('2027-01-01T00:00:00Z'))).toEqual(
      new Date('2027-01-01T00:00:00Z'),
    );
  });
});

describe('searchCallsSince', () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(() => t.drop());

  it('adds the searches of one engine in answers completed since the given time', async () => {
    const engineIds = ['google', 'openai'] as const;
    const { projectId } = await insertProject(t.db, {
      promptCount: 1,
      engineIds,
    });
    await planRun(t.db, {
      projectId,
      slot: new Date('2026-12-04T09:00:00Z'),
      trigger: 'manual',
      samplesPerPrompt: 3,
      engineIds,
    });
    const rows = await t.db
      .select({ id: responses.id, engineId: responses.engineId })
      .from(responses)
      .orderBy(responses.id);
    const google = rows.filter((row) => row.engineId === 'google');
    const openai = rows.filter((row) => row.engineId === 'openai');
    const complete = (id: number, at: string, searchCalls: number) =>
      t.db
        .update(responses)
        .set({ status: 'ok', completedAt: new Date(at), searchCalls })
        .where(eq(responses.id, id));
    await complete(google[0]!.id, '2026-11-30T23:59:59Z', 100);
    await complete(google[1]!.id, '2026-12-01T00:00:00Z', 4);
    await complete(google[2]!.id, '2026-12-03T12:00:00Z', 3);
    await complete(openai[0]!.id, '2026-12-02T00:00:00Z', 50);

    const december = new Date('2026-12-01T00:00:00Z');
    expect(await searchCallsSince(t.db, 'google', december)).toBe(7);
    expect(await searchCallsSince(t.db, 'anthropic', december)).toBe(0);
  });
});

describe('spentUsdSince', () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(() => t.drop());

  it('is zero when nothing is completed', async () => {
    expect(await spentUsdSince(t.db, new Date(0))).toBe(0);
  });

  it('adds the cost of answers completed since the given time', async () => {
    const { projectId } = await insertProject(t.db, {
      promptCount: 2,
      engineIds: ['openai'],
    });
    await planRun(t.db, {
      projectId,
      slot: new Date('2026-12-04T09:00:00Z'),
      trigger: 'manual',
      samplesPerPrompt: 2,
      engineIds: ['openai'],
    });
    const completed = [
      ['2026-12-03T23:59:59Z', 5],
      ['2026-12-04T00:00:00Z', 0.123456],
      ['2026-12-04T12:00:00Z', 0.000004],
    ] as const;
    for (const [i, [at, cost]] of completed.entries()) {
      await t.db
        .update(responses)
        .set({ status: 'ok', completedAt: new Date(at), costUsd: cost })
        .where(eq(responses.id, i + 1));
    }

    expect(await spentUsdSince(t.db, new Date('2026-12-04T00:00:00Z'))).toBe(
      0.12346,
    );
  });
});
