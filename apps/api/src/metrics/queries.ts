// The numbers behind the three metrics routes. All the SQL of the metrics is
// in this file; contracts/metrics.ts in @tracker/core defines every number.
//
// Words used below, as in the contract:
// - An "answer" is a `responses` row with status `ok` that has been parsed.
//   An answer still waiting for the parser has no mentions yet, and counting
//   it would look like an answer that names no brand.
// - A "day" is the UTC date of the answer's run slot.
// - A "group" is every answer of one day to one prompt from one engine.
//
// SQL does the counting where a count is enough. The volatility numbers
// compare the answers of a group pair by pair, which is plain code over one
// row per answer.

import {
  ENGINE_IDS,
  type EngineId,
  type EngineRef,
  type Mean,
  type MetricsQuery,
  type Percentiles,
  type PipelineResponse,
  type PipelineStats,
  type Rate,
  type VisibilityResponse,
  type VisibilityStats,
  type VolatilityResponse,
  type VolatilityStats,
} from '@tracker/core';
import { brands, engines, prompts, type Database } from '@tracker/db';
import { asc, eq, sql, type SQL } from 'drizzle-orm';

const rate = (count: number, n: number): Rate => ({
  value: n === 0 ? null : count / n,
  count,
  n,
});
const mean = (sum: number, n: number): Mean => ({
  value: n === 0 ? null : sum / n,
  n,
});

/** The run's slot as a UTC day, `YYYY-MM-DD`. Every query names runs `r`. */
const DAY = sql`to_char(r.slot at time zone 'UTC', 'YYYY-MM-DD')`;

/** The project and the days asked for: both days included, by the run's slot. */
function scope(projectId: number, query: MetricsQuery): SQL {
  const parts = [sql`r.project_id = ${projectId}`];
  if (query.from) {
    parts.push(sql`r.slot >= ${`${query.from}T00:00:00Z`}::timestamptz`);
  }
  if (query.to) {
    parts.push(
      sql`r.slot < ${`${query.to}T00:00:00Z`}::timestamptz + interval '1 day'`,
    );
  }
  return sql.join(parts, sql` and `);
}

/** An answer that counts: the call succeeded and the parser has read it. */
const PARSED_ANSWER = sql`a.status = 'ok' and a.parse_status = 'parsed'`;

type Common = Pick<
  VisibilityResponse,
  'projectId' | 'range' | 'generatedAt' | 'engines'
>;

/** The fields every metrics response starts with. */
async function common(
  db: Database,
  projectId: number,
  query: MetricsQuery,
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
    select min(${DAY}) as first_day, max(${DAY}) as last_day
    from responses a join runs r on r.id = a.run_id
    where ${scope(projectId, query)} and a.status = 'ok'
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

// --- Visibility ----------------------------------------------------------

/** One day and engine: its answers, and those that name any tracked brand. */
interface AnswerCell extends Record<string, unknown> {
  day: string;
  engine_id: string;
  answers: number;
  with_mention: number;
}

/** One brand, day, and engine: how its mentions add up. */
interface MentionCell extends Record<string, unknown> {
  brand_id: number;
  day: string;
  engine_id: string;
  mentioned: number;
  position_sum: number;
  first_place: number;
}

export async function visibility(
  db: Database,
  projectId: number,
  query: MetricsQuery,
): Promise<VisibilityResponse> {
  const [head, answerCells, mentionCells, brandRows] = await Promise.all([
    common(db, projectId, query),
    db.execute<AnswerCell>(sql`
      select ${DAY} as day, a.engine_id,
        count(*)::int as answers,
        count(*) filter (
          where exists (select 1 from mentions m where m.response_id = a.id)
        )::int as with_mention
      from responses a join runs r on r.id = a.run_id
      where ${scope(projectId, query)} and ${PARSED_ANSWER}
      group by 1, 2
    `),
    db.execute<MentionCell>(sql`
      select m.brand_id::int as brand_id, ${DAY} as day, a.engine_id,
        count(*)::int as mentioned,
        sum(m.position)::int as position_sum,
        count(*) filter (where m.position = 1)::int as first_place
      from mentions m
        join responses a on a.id = m.response_id
        join runs r on r.id = a.run_id
      where ${scope(projectId, query)} and ${PARSED_ANSWER}
      group by 1, 2, 3
    `),
    db
      .select({ id: brands.id, name: brands.name })
      .from(brands)
      .where(eq(brands.projectId, projectId))
      .orderBy(asc(brands.name)),
  ]);

  /** The stats of one brand over the cells that `keep` selects. */
  const stats = (
    brandId: number,
    keep: (cell: { day: string; engine_id: string }) => boolean,
  ): VisibilityStats => {
    let answers = 0;
    let withMention = 0;
    for (const cell of answerCells.rows.filter(keep)) {
      answers += cell.answers;
      withMention += cell.with_mention;
    }
    let mentioned = 0;
    let positionSum = 0;
    let firstPlace = 0;
    for (const cell of mentionCells.rows) {
      if (cell.brand_id !== brandId || !keep(cell)) continue;
      mentioned += cell.mentioned;
      positionSum += cell.position_sum;
      firstPlace += cell.first_place;
    }
    return {
      mentionRate: rate(mentioned, answers),
      averagePosition: mean(positionSum, mentioned),
      firstPlaceShare: rate(firstPlace, withMention),
    };
  };

  const answersByDay = new Map<string, number>();
  for (const cell of answerCells.rows) {
    answersByDay.set(
      cell.day,
      (answersByDay.get(cell.day) ?? 0) + cell.answers,
    );
  }
  const days = [...answersByDay]
    .map(([day, answers]) => ({ day, answers }))
    .sort((a, b) => a.day.localeCompare(b.day));

  return {
    ...head,
    days,
    brands: brandRows
      .map((brand) => ({
        brandId: brand.id,
        name: brand.name,
        overall: stats(brand.id, () => true),
        byEngine: head.engines.map((engine) => ({
          engineId: engine.id,
          ...stats(brand.id, (cell) => cell.engine_id === engine.id),
        })),
        byDay: days.map(({ day }) => ({
          day,
          ...stats(brand.id, (cell) => cell.day === day),
        })),
      }))
      // The most mentioned brand first. The sort is stable, so brands with
      // the same count stay in name order.
      .sort(
        (a, b) => b.overall.mentionRate.count - a.overall.mentionRate.count,
      ),
  };
}

// --- Volatility ----------------------------------------------------------

/** One answer: where it belongs, and the brands it names in order. */
interface AnswerBrands extends Record<string, unknown> {
  day: string;
  prompt_id: number;
  engine_id: string;
  brand_ids: number[];
}

/** One group with at least 2 answers, already compared. */
interface Group {
  promptId: number;
  engineId: string;
  answers: number;
  /** The answers do not all name the same first brand. */
  disagrees: boolean;
  /** The mean Jaccard similarity over every pair of its answers. */
  similarity: number;
}

/**
 * The group an answer belongs to: one UTC day, one prompt, one engine. Not one
 * run: with one sample per run, a run alone has nothing to compare.
 */
const groupKey = (answer: AnswerBrands) =>
  `${answer.day}|${answer.prompt_id}|${answer.engine_id}`;

/** Shared brands divided by all brands of the two answers; 1 when both name none. */
export function jaccard(a: readonly number[], b: readonly number[]): number {
  if (a.length === 0 && b.length === 0) return 1;
  const inB = new Set(b);
  const shared = a.filter((id) => inB.has(id)).length;
  return shared / (a.length + b.length - shared);
}

function compare(
  answers: AnswerBrands[],
): Omit<Group, 'promptId' | 'engineId'> {
  // "No brand" is a first brand of its own: it differs from every brand.
  const firstBrands = new Set(
    answers.map((answer) => answer.brand_ids[0] ?? 0),
  );
  let pairs = 0;
  let total = 0;
  for (let i = 0; i < answers.length; i++) {
    for (let j = i + 1; j < answers.length; j++) {
      total += jaccard(answers[i]!.brand_ids, answers[j]!.brand_ids);
      pairs++;
    }
  }
  return {
    answers: answers.length,
    disagrees: firstBrands.size > 1,
    similarity: total / pairs,
  };
}

function volatilityStats(groups: Group[]): VolatilityStats {
  return {
    disagreementRate: rate(
      groups.filter((group) => group.disagrees).length,
      groups.length,
    ),
    setSimilarity: mean(
      groups.reduce((sum, group) => sum + group.similarity, 0),
      groups.length,
    ),
    answers: groups.reduce((sum, group) => sum + group.answers, 0),
  };
}

export async function volatility(
  db: Database,
  projectId: number,
  query: MetricsQuery,
): Promise<VolatilityResponse> {
  const [head, answers, promptRows] = await Promise.all([
    common(db, projectId, query),
    db.execute<AnswerBrands>(sql`
      select ${DAY} as day, a.prompt_id::int as prompt_id, a.engine_id,
        coalesce(
          (
            select array_agg(m.brand_id::int order by m.position)
            from mentions m where m.response_id = a.id
          ),
          '{}'
        ) as brand_ids
      from responses a join runs r on r.id = a.run_id
      where ${scope(projectId, query)} and ${PARSED_ANSWER}
    `),
    db
      .select({ id: prompts.id, text: prompts.text })
      .from(prompts)
      .where(eq(prompts.projectId, projectId))
      .orderBy(asc(prompts.id)),
  ]);

  const members = new Map<string, AnswerBrands[]>();
  for (const answer of answers.rows) {
    const key = groupKey(answer);
    members.set(key, [...(members.get(key) ?? []), answer]);
  }
  const groups: Group[] = [...members.values()]
    // One answer has nothing to disagree with.
    .filter((group) => group.length >= 2)
    .map((group) => ({
      promptId: group[0]!.prompt_id,
      engineId: group[0]!.engine_id,
      ...compare(group),
    }));

  return {
    ...head,
    overall: volatilityStats(groups),
    byEngine: head.engines.map((engine) => ({
      engineId: engine.id,
      ...volatilityStats(groups.filter((g) => g.engineId === engine.id)),
    })),
    byPrompt: promptRows
      .map((prompt) => ({
        promptId: prompt.id,
        text: prompt.text,
        ...volatilityStats(groups.filter((g) => g.promptId === prompt.id)),
      }))
      .filter((prompt) => prompt.disagreementRate.n > 0),
  };
}

// --- Pipeline ------------------------------------------------------------

interface PipelineRow extends Record<string, unknown> {
  /** Null on the row for all engines together. */
  engine_id: string | null;
  calls: number;
  ok: number;
  attempts: number;
  retried: number;
  latency_p50: number | null;
  latency_p95: number | null;
  latency_n: number;
  cost_mean: number | null;
  cost_n: number;
}

const NO_CALLS: PipelineRow = {
  engine_id: null,
  calls: 0,
  ok: 0,
  attempts: 0,
  retried: 0,
  latency_p50: null,
  latency_p95: null,
  latency_n: 0,
  cost_mean: null,
  cost_n: 0,
};

const pipelineStats = (row: PipelineRow): PipelineStats => ({
  calls: row.calls,
  okRate: rate(row.ok, row.calls),
  attemptsPerCall: mean(row.attempts, row.calls),
  retryRate: rate(row.retried, row.calls),
  latencyMs: { p50: row.latency_p50, p95: row.latency_p95, n: row.latency_n },
  costPer1000CallsUsd: {
    value: row.cost_mean === null ? null : row.cost_mean * 1000,
    n: row.cost_n,
  },
});

export async function pipeline(
  db: Database,
  projectId: number,
  query: MetricsQuery,
): Promise<PipelineResponse> {
  const [head, calls, delay] = await Promise.all([
    common(db, projectId, query),
    // One row per engine, and one for all engines, whose engine_id is null.
    db.execute<PipelineRow>(sql`
      select a.engine_id,
        count(*)::int as calls,
        count(*) filter (where a.status = 'ok')::int as ok,
        coalesce(sum(tries.n), 0)::int as attempts,
        count(*) filter (where tries.n > 1)::int as retried,
        (percentile_cont(0.5) within group (order by a.latency_ms)
          filter (where a.status = 'ok'))::float8 as latency_p50,
        (percentile_cont(0.95) within group (order by a.latency_ms)
          filter (where a.status = 'ok'))::float8 as latency_p95,
        count(a.latency_ms) filter (where a.status = 'ok')::int as latency_n,
        avg(a.cost_usd)::float8 as cost_mean,
        count(a.cost_usd)::int as cost_n
      from responses a
        join runs r on r.id = a.run_id
        cross join lateral (
          select count(*)::int as n from call_attempts c
          where c.response_id = a.id
        ) tries
      where ${scope(projectId, query)} and a.status in ('ok', 'failed')
      group by grouping sets ((a.engine_id), ())
    `),
    db.execute<Percentiles>(sql`
      select
        (percentile_cont(0.5) within group (order by waited.ms))::float8 as p50,
        (percentile_cont(0.95) within group (order by waited.ms))::float8 as p95,
        count(*)::int as n
      from (
        select extract(epoch from a.parsed_at - a.completed_at) * 1000 as ms
        from responses a join runs r on r.id = a.run_id
        where ${scope(projectId, query)} and ${PARSED_ANSWER}
          and a.parsed_at is not null and a.completed_at is not null
      ) waited
    `),
  ]);

  const rowOf = (engineId: string | null) =>
    calls.rows.find((row) => row.engine_id === engineId) ?? NO_CALLS;

  return {
    ...head,
    overall: pipelineStats(rowOf(null)),
    byEngine: head.engines.map((engine) => ({
      engineId: engine.id,
      ...pipelineStats(rowOf(engine.id)),
    })),
    parseDelayMs: delay.rows[0] ?? { p50: null, p95: null, n: 0 },
  };
}
