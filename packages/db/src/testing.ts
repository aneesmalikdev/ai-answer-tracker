// The integration-test helper. Import it from '@tracker/db/testing'.
//
//   let t: TestDatabase;
//   beforeAll(async () => {
//     t = await createTestDatabase();
//   });
//   afterAll(() => t.drop());
//
// Each call creates a new, migrated database with a random name on the
// PostgreSQL server that DATABASE_URL (or docker-compose) points at. One test
// file uses one database, so files never see each other's rows and can run at
// the same time, across packages too.

import { randomUUID } from 'node:crypto';
import { is } from 'drizzle-orm';
import { getTableConfig, PgTable } from 'drizzle-orm/pg-core';
import pg from 'pg';
import { createDb, databaseUrl, type Database } from './client.ts';
import { migrate } from './migrate.ts';
import * as schema from './schema.ts';

export interface TestDatabase {
  /** Typed queries against the test database. */
  db: Database;
  /** The node-postgres pool underneath, for raw SQL. */
  pool: pg.Pool;
  /** The connection string, for code that opens its own connection. */
  url: string;
  /** Empties every table and restarts the id counters. */
  reset(): Promise<void>;
  /** Closes the pool and drops the database. Call it in `afterAll`. */
  drop(): Promise<void>;
}

/** Runs one statement on the server's main database, outside any test database. */
async function onServer(statement: string): Promise<void> {
  const client = new pg.Client({ connectionString: databaseUrl() });
  await client.connect();
  try {
    await client.query(statement);
  } finally {
    await client.end();
  }
}

/** Every table in schema.ts, so a table added later is emptied too. */
const TABLE_NAMES = Object.values(schema)
  .filter((value) => is(value, PgTable))
  .map((table) => getTableConfig(table).name);

export async function createTestDatabase(): Promise<TestDatabase> {
  // The name contains only letters, digits, and underscores, so it is safe to
  // put into the statements below.
  const name = `tracker_test_${randomUUID().replaceAll('-', '')}`;
  await onServer(`create database ${name}`);

  const url = new URL(databaseUrl());
  url.pathname = `/${name}`;
  const { db, pool } = createDb(url.toString());
  await migrate(pool);

  return {
    db,
    pool,
    url: url.toString(),
    async reset() {
      await pool.query(
        `truncate table ${TABLE_NAMES.join(', ')} restart identity cascade`,
      );
    },
    async drop() {
      // pool.end() resolves before its connections have closed, so `with
      // (force)` below can cut one off while it closes. PostgreSQL then sends
      // it 57P01 (terminated by an administrator), which the pool would throw
      // as an unhandled error. Only that error is expected here.
      pool.on('error', (error: Error & { code?: string }) => {
        if (error.code !== '57P01') throw error;
      });
      await pool.end();
      await onServer(`drop database if exists ${name} with (force)`);
    },
  };
}
