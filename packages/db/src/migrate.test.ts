import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { migrate } from './migrate.ts';
import { createTestDatabase, type TestDatabase } from './testing.ts';

describe('migrations', () => {
  let t: TestDatabase;

  beforeAll(async () => {
    // createTestDatabase() already ran every migration once.
    t = await createTestDatabase();
  });
  afterAll(() => t.drop());

  it('creates every table of the data model', async () => {
    const { rows } = await t.pool.query<{ tablename: string }>(
      `select tablename from pg_tables where schemaname = 'public' order by tablename`,
    );
    expect(rows.map((row) => row.tablename)).toEqual([
      'analyses',
      'brands',
      'call_attempts',
      'citations',
      'engines',
      'ignored_products',
      'mention_analyses',
      'mentions',
      'other_products',
      'projects',
      'promotions',
      'prompts',
      'responses',
      'runs',
      'schema_migrations',
    ]);
  });

  it('creates the three indexes on responses', async () => {
    const { rows } = await t.pool.query<{ indexname: string }>(
      `select indexname from pg_indexes
       where tablename = 'responses' and indexname like 'responses\\_%\\_idx'
       order by indexname`,
    );
    expect(rows.map((row) => row.indexname)).toEqual([
      'responses_open_idx',
      'responses_parse_idx',
      'responses_run_idx',
    ]);
  });

  it('records each applied file', async () => {
    const { rows } = await t.pool.query<{ name: string }>(
      'select name from schema_migrations order by name',
    );
    expect(rows[0]?.name).toBe('0001_init.sql');
  });

  it('applies nothing when it runs again', async () => {
    expect(await migrate(t.pool)).toEqual([]);
  });

  it('applies each file once when two migrators start together', async () => {
    const fresh = await createTestDatabase();
    try {
      await fresh.pool.query(
        'drop table promotions, ignored_products, other_products, mention_analyses, analyses, citations, mentions, call_attempts, responses, runs, engines, prompts, brands, projects, schema_migrations',
      );
      const results = await Promise.all([
        migrate(fresh.pool),
        migrate(fresh.pool),
      ]);
      // One of the two applied the files; the other waited and found nothing to do.
      expect(results.map((applied) => applied.length).sort()).toEqual([
        0,
        expect.any(Number),
      ]);
      expect(results.flat()).toContain('0001_init.sql');
    } finally {
      await fresh.drop();
    }
  });
});
