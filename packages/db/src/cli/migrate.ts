// `pnpm db:migrate`: applies the pending migrations to DATABASE_URL, or to the
// docker-compose database when DATABASE_URL is not set.

import type pg from 'pg';
import { createDb, databaseUrl } from '../client.ts';
import { migrate } from '../migrate.ts';

/**
 * `docker compose up -d` returns before PostgreSQL accepts connections, so
 * keep trying for a while before giving up.
 */
async function waitForDatabase(pool: pg.Pool, timeoutMs = 30_000) {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    try {
      await pool.query('select 1');
      return;
    } catch (error) {
      if (Date.now() >= deadline) throw error;
      await new Promise((resolve) => setTimeout(resolve, 500));
    }
  }
}

const { pool } = createDb();
try {
  await waitForDatabase(pool);
  const applied = await migrate(pool);
  // Print where the migrations went, without the password.
  const { host, pathname } = new URL(databaseUrl());
  console.log(
    applied.length > 0
      ? `Applied ${applied.join(', ')} to ${host}${pathname}`
      : `Nothing to apply: ${host}${pathname} is up to date`,
  );
} finally {
  await pool.end();
}
