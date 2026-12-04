// The daily spending cap. The collector checks it before every call it
// claims, so a run stops close to the cap and not one whole run past it.

import { responses, type Database } from '@tracker/db';
import { gte, sql } from 'drizzle-orm';

/** Midnight, UTC, at the start of the day `at` falls in. */
export function utcDayStart(at: Date): Date {
  return new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()),
  );
}

/**
 * The estimated cost of every answer completed since `since`, in US dollars,
 * across all projects: the cap is on what the provider accounts spend.
 */
export async function spentUsdSince(
  db: Database,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({
      // pg returns `sum` of a numeric as a string; float8 comes back a number.
      total: sql<number>`coalesce(sum(${responses.costUsd}), 0)::float8`,
    })
    .from(responses)
    .where(gte(responses.completedAt, since));
  return row?.total ?? 0;
}
