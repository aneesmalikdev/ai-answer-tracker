import { responses, runs } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { pipeline, visibility } from './queries.ts';
import { sources } from './sources.ts';
import {
  DAY_ONE,
  DAY_TWO,
  seedMetricsFixture,
  type Fixture,
} from './testing.ts';

// Two days after the fixture's last day: on the first the one answer is not
// parsed yet, on the second the one call failed.
const WAITING_DAY = '2026-12-12';
const FAILED_DAY = '2026-12-13';

let t: TestDatabase;
let f: Fixture;

beforeAll(async () => {
  t = await createTestDatabase();
  f = await seedMetricsFixture(t.db);

  const added = await t.db
    .insert(runs)
    .values(
      [WAITING_DAY, FAILED_DAY].map((day) => ({
        projectId: f.projectId,
        slot: new Date(`${day}T06:00:00Z`),
        trigger: 'schedule' as const,
        status: 'done' as const,
        samplesPerPrompt: 1,
      })),
    )
    .returning({ id: runs.id });
  await t.db.insert(responses).values([
    {
      runId: added[0]!.id,
      promptId: f.prompt.one,
      engineId: 'openai',
      sampleNo: 1,
      status: 'ok',
      answerText: 'An answer.',
      latencyMs: 1000,
      completedAt: new Date(`${WAITING_DAY}T06:01:00Z`),
    },
    {
      runId: added[1]!.id,
      promptId: f.prompt.one,
      engineId: 'openai',
      sampleNo: 1,
      status: 'failed',
      completedAt: new Date(`${FAILED_DAY}T06:01:00Z`),
    },
  ]);
});
afterAll(() => t.drop());

describe('the range of a metrics response', () => {
  it('ends on the last day that has a parsed answer, as its numbers do', async () => {
    const result = await visibility(t.db, f.projectId, {});

    expect(result.range).toEqual({ firstDay: DAY_ONE, lastDay: DAY_TWO });
    expect(result.days.at(-1)?.day).toBe(DAY_TWO);
    const cited = await sources(t.db, f.projectId, {});
    expect(cited?.range).toEqual(result.range);
  });

  it('is empty for days that only have an answer the parser has not read', async () => {
    const result = await visibility(t.db, f.projectId, {
      from: WAITING_DAY,
      to: FAILED_DAY,
    });

    expect(result.range).toEqual({ firstDay: null, lastDay: null });
    expect(result.days).toEqual([]);
  });

  it('counts the days in the time zone of the query', async () => {
    // The runs are at 06:00 UTC: 22:00 the evening before in Los Angeles.
    const zone = 'America/Los_Angeles';
    const result = await visibility(t.db, f.projectId, { tz: zone });
    expect(result.range).toEqual({ firstDay: '2026-12-07', lastDay: DAY_ONE });
    expect(result.days.map((entry) => entry.day)).toEqual([
      '2026-12-07',
      DAY_ONE,
    ]);

    // There, 8 December holds the run of 9 December, UTC.
    const one = await visibility(t.db, f.projectId, {
      from: DAY_ONE,
      to: DAY_ONE,
      tz: zone,
    });
    const utc = await visibility(t.db, f.projectId, {
      from: DAY_TWO,
      to: DAY_TWO,
    });
    const numbers = (response: typeof one) => ({
      answers: response.days.map((entry) => entry.answers),
      brands: response.brands.map((brand) => brand.overall),
    });
    expect(one.days.map((entry) => entry.day)).toEqual([DAY_ONE]);
    expect(numbers(one)).toEqual(numbers(utc));
  });

  it('covers every day with a finished call on the pipeline route', async () => {
    const result = await pipeline(t.db, f.projectId, {});

    expect(result.range).toEqual({ firstDay: DAY_ONE, lastDay: FAILED_DAY });
    // Both added calls are counted there, parsed or not, failed or not.
    const only = await pipeline(t.db, f.projectId, {
      from: WAITING_DAY,
      to: FAILED_DAY,
    });
    expect(only.overall.calls).toBe(2);
    expect(only.range).toEqual({ firstDay: WAITING_DAY, lastDay: FAILED_DAY });
  });
});
