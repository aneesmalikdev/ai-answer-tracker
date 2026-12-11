// What every metrics file shares: the scope of a request, the definition of
// an answer that counts, the fields every response starts with, and one row
// per answer for the numbers that compare answers in plain code.
//
// Words used here, as in contracts/metrics.ts:
// - An "answer" is a `responses` row with status `ok` that has been parsed.
//   An answer still waiting for the parser has no mentions yet, and counting
//   it would look like an answer that names no brand.
// - A "day" is the date of the answer's run slot in the query's time zone,
//   UTC when it names none. The routes have already turned `tz` into the name
//   PostgreSQL has for the zone.

import {
  ENGINE_IDS,
  type EngineId,
  type EngineRef,
  type Mean,
  type MetricsQuery,
  type Rate,
  type VisibilityResponse,
} from '@tracker/core';
import { engines, type Database } from '@tracker/db';
import { sql, type SQL } from 'drizzle-orm';
import { DEFAULT_ZONE, endOfDay, startOfDay } from '../zones.ts';

export const rate = (count: number, n: number): Rate => ({
  value: n === 0 ? null : count / n,
  count,
  n,
});
export const mean = (sum: number, n: number): Mean => ({
  value: n === 0 ? null : sum / n,
  n,
});

/** The time zone of the query's days. */
const zoneOf = (query: MetricsQuery): string => query.tz ?? DEFAULT_ZONE;

/**
 * The run's slot as a day in the query's time zone, `YYYY-MM-DD`. Every query
 * names runs `r`.
 */
export const dayOf = (query: MetricsQuery): SQL =>
  sql`to_char(r.slot at time zone ${zoneOf(query)}, 'YYYY-MM-DD')`;

/** The project and the days asked for: both days included, by the run's slot. */
export function scope(projectId: number, query: MetricsQuery): SQL {
  const parts = [sql`r.project_id = ${projectId}`];
  if (query.from) {
    parts.push(sql`r.slot >= ${startOfDay(query.from, zoneOf(query))}`);
  }
  if (query.to) {
    parts.push(sql`r.slot < ${endOfDay(query.to, zoneOf(query))}`);
  }
  return sql.join(parts, sql` and `);
}

/** An answer that counts: the call succeeded and the parser has read it. */
export const PARSED_ANSWER = sql`a.status = 'ok' and a.parse_status = 'parsed'`;

/** A call that has finished, whatever came of it. /metrics/pipeline counts these. */
export const FINISHED_CALL = sql`a.status in ('ok', 'failed')`;

export type Common = Pick<
  VisibilityResponse,
  'projectId' | 'range' | 'generatedAt' | 'engines'
>;

/**
 * The fields every metrics response starts with. `counted` says which rows
 * of `responses a` the route counts: the range covers the days that have one,
 * so the dates a page prints are the dates its numbers come from.
 */
export async function common(
  db: Database,
  projectId: number,
  query: MetricsQuery,
  counted: SQL = PARSED_ANSWER,
): Promise<Common> {
  const engineRows = await db
    .select({ id: engines.id, label: engines.label, model: engines.model })
    .from(engines);
  const engineRefs: EngineRef[] = engineRows
    // engines.id holds only these ids.
    .map((row) => ({ ...row, id: row.id as EngineId }))
    .sort((a, b) => ENGINE_IDS.indexOf(a.id) - ENGINE_IDS.indexOf(b.id));

  const { rows } = await db.execute<{
    first_day: string | null;
    last_day: string | null;
  }>(sql`
    select min(${dayOf(query)}) as first_day, max(${dayOf(query)}) as last_day
    from responses a join runs r on r.id = a.run_id
    where ${scope(projectId, query)} and ${counted}
  `);
  return {
    projectId,
    range: {
      firstDay: rows[0]?.first_day ?? null,
      lastDay: rows[0]?.last_day ?? null,
    },
    generatedAt: new Date().toISOString(),
    engines: engineRefs,
  };
}

/** One tracked brand named in one answer. */
export interface Named {
  brandId: number;
  position: number;
  /** The brand's own domain is among the answer's citations. */
  cited: boolean;
}

/** One answer: where it belongs, and the brands it names in order. */
export interface AnswerRow extends Record<string, unknown> {
  id: number;
  day: string;
  run_id: number;
  prompt_id: number;
  engine_id: string;
  sample_no: number;
  /** Ordered by position: the first entry is the first brand named. */
  named: Named[];
}

/** Every answer in scope, oldest first, with the brands it names. */
export async function loadAnswers(
  db: Database,
  projectId: number,
  query: MetricsQuery,
): Promise<AnswerRow[]> {
  const { rows } = await db.execute<AnswerRow>(sql`
    select a.id::int as id, ${dayOf(query)} as day, a.run_id::int as run_id,
      a.prompt_id::int as prompt_id, a.engine_id,
      a.sample_no::int as sample_no,
      coalesce(
        (
          select json_agg(
            json_build_object(
              'brandId', m.brand_id::int,
              'position', m.position::int,
              'cited', m.cited
            )
            order by m.position
          )
          from mentions m where m.response_id = a.id
        ),
        '[]'::json
      ) as named
    from responses a join runs r on r.id = a.run_id
    where ${scope(projectId, query)} and ${PARSED_ANSWER}
    order by a.id
  `);
  return rows;
}

/** Shared brands divided by all brands of the two answers; 1 when both name none. */
export function jaccard(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const inB = new Set(b);
  const shared = a.filter((id) => inB.has(id)).length;
  return shared / (a.length + b.length - shared);
}
