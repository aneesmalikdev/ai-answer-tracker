import { readdir, readFile } from 'node:fs/promises';
import type pg from 'pg';

/** The checked-in SQL files, applied in file-name order. */
const MIGRATIONS_DIR = new URL('../migrations/', import.meta.url);

/** Any fixed number. Two migrators on one database wait on the same lock. */
const MIGRATION_LOCK_ID = 7_061_512;

/**
 * Applies every migration file that the database has not recorded yet and
 * returns the names of the files it applied.
 *
 * - Each file runs in its own transaction together with the row that records
 *   it, so a file that fails leaves no trace and can be run again.
 * - An advisory lock makes a second migrator wait for the first, so two
 *   processes that start together cannot apply the same file twice.
 */
export async function migrate(pool: pg.Pool): Promise<string[]> {
  const client = await pool.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [MIGRATION_LOCK_ID]);
    await client.query(`
      create table if not exists schema_migrations (
        name        text primary key,
        applied_at  timestamptz not null default now()
      )`);

    const done = await client.query<{ name: string }>(
      'select name from schema_migrations',
    );
    const applied = new Set(done.rows.map((row) => row.name));
    const files = (await readdir(MIGRATIONS_DIR))
      .filter((file) => file.endsWith('.sql'))
      .sort();

    const newlyApplied: string[] = [];
    for (const file of files) {
      if (applied.has(file)) continue;
      const sql = await readFile(new URL(file, MIGRATIONS_DIR), 'utf8');
      await client.query('begin');
      try {
        await client.query(sql);
        await client.query('insert into schema_migrations (name) values ($1)', [
          file,
        ]);
        await client.query('commit');
      } catch (error) {
        await client.query('rollback');
        throw new Error(`Migration ${file} failed`, { cause: error });
      }
      newlyApplied.push(file);
    }
    return newlyApplied;
  } finally {
    // Closing the connection also drops the advisory lock.
    client.release(true);
  }
}
