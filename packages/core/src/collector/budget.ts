// The daily spending cap. The collector checks it before every call it
// claims, so a run stops close to the cap and not one whole run past it.
// Also the month's search count, which a free search allowance is measured
// against.

import { responses, type Database } from '@tracker/db';
import { and, eq, gte, sql } from 'drizzle-orm';
import type { EngineId } from '../contracts/engine.ts';

/** Midnight, UTC, at the start of the day `at` falls in. */
export function utcDayStart(at: Date): Date {
  return new Date(
    Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()),
  );
}

/** Midnight, UTC, on the first day of the month `at` falls in. */
export function utcMonthStart(at: Date): Date {
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), 1));
}

/**
 * The searches `engineId` reported in answers completed since `since`, across
 * all projects and models: a provider's free searches are per account.
 */
export async function searchCallsSince(
  db: Database,
  engineId: EngineId,
  since: Date,
): Promise<number> {
  const [row] = await db
    .select({
      // pg returns `sum` of an integer as a bigint string; cast it back.
      total: sql<number>`coalesce(sum(${responses.searchCalls}), 0)::int`,
    })
    .from(responses)
    .where(
      and(eq(responses.engineId, engineId), gte(responses.completedAt, since)),
    );
  return row?.total ?? 0;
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
