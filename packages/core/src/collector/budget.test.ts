import { responses } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { planRun } from './plan.ts';
import { spentUsdSince, utcDayStart } from './budget.ts';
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
