import { drizzle, type NodePgDatabase } from 'drizzle-orm/node-postgres';
import pg from 'pg';
import * as schema from './schema.ts';

/** The docker-compose database. A fixed local value, not a secret. */
export const LOCAL_DATABASE_URL =
  'postgres://tracker:tracker@localhost:5432/tracker';

/**
 * The connection string to use: DATABASE_URL when it is set, otherwise the
 * docker-compose database. In production a missing DATABASE_URL is an error,
 * so a misconfigured service fails loudly and does not look for localhost.
 */
export function databaseUrl(): string {
  const url = process.env.DATABASE_URL;
  if (url) return url;
  if (process.env.NODE_ENV === 'production') {
    throw new Error('DATABASE_URL is not set');
  }
  return LOCAL_DATABASE_URL;
}

/** The typed query interface every package uses. */
export type Database = NodePgDatabase<typeof schema>;

/** What `db.transaction(async (tx) => ...)` passes to its callback. */
export type Transaction = Parameters<Parameters<Database['transaction']>[0]>[0];

/**
 * Opens a connection pool. `db` runs typed queries and `pool` is the
 * node-postgres pool underneath. Call `pool.end()` when the process is done.
 */
export function createDb(url: string = databaseUrl()): {
  db: Database;
  pool: pg.Pool;
} {
  const pool = new pg.Pool({ connectionString: url });
  return { db: drizzle({ client: pool, schema }), pool };
}
