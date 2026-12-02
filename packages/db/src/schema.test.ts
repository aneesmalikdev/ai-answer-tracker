// Proves that schema.ts describes the database the migrations build.

import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import * as schema from './schema.ts';
import { createTestDatabase, type TestDatabase } from './testing.ts';

const tables = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableConfig(table));

/** 'numeric(10, 6)' and 'numeric(10,6)' are the same type. */
const normaliseType = (type: string) => type.replaceAll(', ', ',');

describe('schema.ts matches the migrated database', () => {
  let t: TestDatabase;

  beforeAll(async () => {
    t = await createTestDatabase();
  });
  afterAll(() => t.drop());

  it('describes every table', async () => {
    const { rows } = await t.pool.query<{ tablename: string }>(
      `select tablename from pg_tables
       where schemaname = 'public' and tablename <> 'schema_migrations'
       order by tablename`,
    );
    expect(tables.map((table) => table.name).sort()).toEqual(
      rows.map((row) => row.tablename),
    );
  });

  it.each(tables.map((table) => [table.name, table] as const))(
    '%s has the same columns, types, and nullability',
    async (name, table) => {
      const { rows } = await t.pool.query(
        `select attname as name,
                format_type(atttypid, atttypmod) as type,
                attnotnull as "notNull"
         from pg_attribute
         where attrelid = $1::regclass and attnum > 0 and not attisdropped
         order by attnum`,
        [name],
      );
      const declared = table.columns.map((column) => ({
        name: column.name,
        type: normaliseType(column.getSQLType()),
        notNull: column.notNull,
      }));
      expect(declared).toEqual(rows);
    },
  );

  it('lists the same allowed values as each check constraint', async () => {
    // A check written as `status in ('a', 'b')` is stored by PostgreSQL as
    // `status = ANY (ARRAY['a'::text, 'b'::text])`.
    const { rows } = await t.pool.query<{ name: string; definition: string }>(
      `select conname as name, pg_get_constraintdef(oid) as definition
       from pg_constraint
       where contype = 'c' and connamespace = 'public'::regnamespace`,
    );
    const inDatabase = Object.fromEntries(
      rows.map((row) => [
        row.name,
        [...row.definition.matchAll(/'([^']+)'::text/g)].map((m) => m[1]),
      ]),
    );

    const inSchema = Object.fromEntries(
      tables.flatMap((table) =>
        table.columns
          .filter((column) => column.enumValues !== undefined)
          .map((column) => [
            `${table.name}_${column.name}_check`,
            column.enumValues,
          ]),
      ),
    );

    expect(inSchema).toEqual(inDatabase);
  });

  it('returns ids, numerics, timestamps, arrays, and JSON as plain JavaScript values', async () => {
    const [project] = await t.db
      .insert(schema.projects)
      .values({ slug: 'types', name: 'Types' })
      .returning();
    const [brand] = await t.db
      .insert(schema.brands)
      .values({ projectId: project!.id, name: 'Acme' })
      .returning();
    const [prompt] = await t.db
      .insert(schema.prompts)
      .values({ projectId: project!.id, text: 'Which tool is best?' })
      .returning();
    await t.db.insert(schema.engines).values({
      id: 'openai',
      label: 'OpenAI API, web search on',
      model: 'example-model',
      webSearch: true,
    });
    const [run] = await t.db
      .insert(schema.runs)
      .values({
        projectId: project!.id,
        slot: new Date('2026-12-04T09:00:00Z'),
        trigger: 'manual',
        status: 'planned',
        samplesPerPrompt: 3,
      })
      .returning();
    const [response] = await t.db
      .insert(schema.responses)
      .values({
        runId: run!.id,
        promptId: prompt!.id,
        engineId: 'openai',
        sampleNo: 1,
        costUsd: 0.012345,
        citations: [{ url: 'https://example.com/a', title: 'A' }],
        raw: { nested: { ok: true } },
      })
      .returning();

    expect(project!.id).toBeTypeOf('number');
    expect(project!.createdAt).toBeInstanceOf(Date);
    expect(brand).toMatchObject({ aliases: [], caseSensitive: false });
    expect(run!.slot).toEqual(new Date('2026-12-04T09:00:00Z'));
    expect(response).toMatchObject({
      status: 'pending',
      parseStatus: 'none',
      attempts: 0,
      costUsd: 0.012345,
      citations: [{ url: 'https://example.com/a', title: 'A' }],
      raw: { nested: { ok: true } },
    });
  });
});
