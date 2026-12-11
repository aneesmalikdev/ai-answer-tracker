// The time zone of a query, and the days counted in it.
//
// A query names its zone as a browser reports it, and a browser and PostgreSQL
// do not always use the same name for one zone. Chrome reports India as
// "Asia/Calcutta", an old name the PostgreSQL image may not have; it has
// "Asia/Kolkata". JavaScript's Intl reads both names as one zone, so each name
// PostgreSQL has is filed under the name Intl gives it, and a query's zone is
// looked up there.

import type { Database } from '@tracker/db';
import { sql, type SQL } from 'drizzle-orm';
import { HttpError } from './errors.ts';

/** The zone of a query that names none. */
export const DEFAULT_ZONE = 'UTC';

/** The name Intl gives the zone `name`; the same for every name of one zone. */
function intlName(name: string): string | null {
  try {
    return new Intl.DateTimeFormat('en', { timeZone: name }).resolvedOptions()
      .timeZone;
  } catch {
    return null;
  }
}

/** Finds, for a zone name, the name PostgreSQL has for that zone. */
export interface ZoneTable {
  /** PostgreSQL's name for the zone `name`, or null when it has none. */
  find(name: string): string | null;
}

/** The table for the zone names PostgreSQL has. */
export function zoneTable(postgresNames: readonly string[]): ZoneTable {
  const known = new Set(postgresNames);
  const byIntlName = new Map<string, string>();
  for (const name of postgresNames) {
    const key = intlName(name);
    if (key !== null && !byIntlName.has(key)) byIntlName.set(key, name);
  }
  return {
    find(name) {
      if (known.has(name)) return name;
      const key = intlName(name);
      return key === null ? null : (byIntlName.get(key) ?? null);
    },
  };
}

/**
 * The zone a query's days are counted in, as PostgreSQL names it: a function
 * that reads the database's zone names once and keeps them. It throws a
 * `bad_request` for a zone PostgreSQL has no name for.
 */
export function createZoneResolver(
  db: Database,
): (name: string | undefined) => Promise<string> {
  let table: Promise<ZoneTable> | undefined;
  const load = async () => {
    const { rows } = await db.execute<{ name: string }>(
      sql`select name from pg_timezone_names`,
    );
    return zoneTable(rows.map((row) => row.name));
  };
  return async (name) => {
    if (name === undefined) return DEFAULT_ZONE;
    table ??= load().catch((error: unknown) => {
      // Read them again on the next request, not never.
      table = undefined;
      throw error;
    });
    const found = (await table).find(name);
    if (found === null) {
      throw new HttpError('bad_request', `The time zone ${name} is not known.`);
    }
    return found;
  };
}

/** The first moment of `day` in `zone`. Not a JavaScript date: see below. */
export const startOfDay = (day: string, zone: string): SQL =>
  sql`(${day}::date)::timestamp at time zone ${zone}`;

/**
 * The first moment after `day` in `zone`. One day on, not 24 hours: a day
 * can be 23 or 25 hours long where clocks change. PostgreSQL does the sum,
 * because the day after 9999-12-31 is in a year a JavaScript date would write
 * in a way PostgreSQL refuses.
 */
export const endOfDay = (day: string, zone: string): SQL =>
  sql`(${day}::date + 1)::timestamp at time zone ${zone}`;
