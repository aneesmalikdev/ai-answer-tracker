import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { projects } from './schema.ts';
import { createTestDatabase, type TestDatabase } from './testing.ts';

describe('createTestDatabase', () => {
  let a: TestDatabase;
  let b: TestDatabase;

  beforeAll(async () => {
    // Created together, the way test files in several packages start together.
    [a, b] = await Promise.all([createTestDatabase(), createTestDatabase()]);
  });
  afterAll(() => Promise.all([a.drop(), b.drop()]));

  it('gives each caller its own database', async () => {
    await a.db.insert(projects).values({ slug: 'only-in-a', name: 'A' });

    expect(await a.db.select().from(projects)).toHaveLength(1);
    expect(await b.db.select().from(projects)).toHaveLength(0);
    expect(a.url).not.toBe(b.url);
  });

  it('reset() empties the tables and restarts the ids', async () => {
    await a.reset();
    const [project] = await a.db
      .insert(projects)
      .values({ slug: 'after-reset', name: 'A' })
      .returning();

    expect(project?.id).toBe(1);
    expect(await a.db.select().from(projects)).toHaveLength(1);
  });

  it('drop() removes the database from the server', async () => {
    const extra = await createTestDatabase();
    const name = new URL(extra.url).pathname.slice(1);
    await extra.drop();

    const { rows } = await a.pool.query(
      'select 1 from pg_database where datname = $1',
      [name],
    );
    expect(rows).toHaveLength(0);
  });
});
