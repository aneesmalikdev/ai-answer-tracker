// The unique keys are what make a repeated trigger or a retried job harmless.

import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { engines, projects, prompts, responses, runs } from './schema.ts';
import { createTestDatabase, type TestDatabase } from './testing.ts';

/** PostgreSQL's error code for a unique violation. */
const UNIQUE_VIOLATION = '23505';

/**
 * Resolves with the PostgreSQL error a query fails with. Drizzle wraps the
 * driver's error, so the code and the constraint name are on `cause`.
 */
async function databaseError(
  query: PromiseLike<unknown>,
): Promise<{ code?: string; constraint?: string }> {
  try {
    await query;
  } catch (error) {
    const cause = (error as { cause?: unknown }).cause ?? error;
    return cause as { code?: string; constraint?: string };
  }
  throw new Error('Expected the query to fail, and it succeeded');
}

describe('unique keys', () => {
  let t: TestDatabase;
  let projectId: number;
  let promptId: number;
  const slot = new Date('2026-12-04T09:00:00Z');

  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(() => t.drop());

  beforeEach(async () => {
    await t.reset();
    const [project] = await t.db
      .insert(projects)
      .values({ slug: 'demo', name: 'Demo' })
      .returning();
    const [prompt] = await t.db
      .insert(prompts)
      .values({ projectId: project!.id, text: 'Which tool is best?' })
      .returning();
    await t.db.insert(engines).values({
      id: 'openai',
      label: 'OpenAI API, web search on',
      model: 'example-model',
      webSearch: true,
    });
    projectId = project!.id;
    promptId = prompt!.id;
  });

  const newRun = () =>
    ({
      projectId,
      slot,
      trigger: 'schedule',
      status: 'planned',
      samplesPerPrompt: 3,
    }) as const;

  it('runs: a second run for the same project and slot is rejected', async () => {
    await t.db.insert(runs).values(newRun());

    const error = await databaseError(t.db.insert(runs).values(newRun()));

    expect(error.code).toBe(UNIQUE_VIOLATION);
    expect(error.constraint).toBe('runs_project_id_slot_key');
    expect(await t.db.select().from(runs)).toHaveLength(1);
  });

  it('runs: the same slot is allowed for another project', async () => {
    const [other] = await t.db
      .insert(projects)
      .values({ slug: 'other', name: 'Other' })
      .returning();
    await t.db.insert(runs).values(newRun());
    await t.db.insert(runs).values({ ...newRun(), projectId: other!.id });

    expect(await t.db.select().from(runs)).toHaveLength(2);
  });

  it('responses: a second row for the same run, prompt, engine, and sample is rejected', async () => {
    const [run] = await t.db.insert(runs).values(newRun()).returning();
    const call = {
      runId: run!.id,
      promptId,
      engineId: 'openai',
      sampleNo: 1,
    };
    await t.db.insert(responses).values(call);

    const error = await databaseError(t.db.insert(responses).values(call));

    expect(error.code).toBe(UNIQUE_VIOLATION);
    expect(error.constraint).toBe(
      'responses_run_id_prompt_id_engine_id_sample_no_key',
    );
  });

  it('responses: planning the same call twice with "on conflict do nothing" keeps one row', async () => {
    const [run] = await t.db.insert(runs).values(newRun()).returning();
    const calls = [1, 2, 3].map((sampleNo) => ({
      runId: run!.id,
      promptId,
      engineId: 'openai',
      sampleNo,
    }));

    await t.db.insert(responses).values(calls).onConflictDoNothing();
    await t.db.insert(responses).values(calls).onConflictDoNothing();

    expect(await t.db.select().from(responses)).toHaveLength(3);
  });
});
