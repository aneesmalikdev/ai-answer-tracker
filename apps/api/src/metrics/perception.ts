// GET /projects/:id/metrics/perception: how the model stage read the answers.
// Sentiment, role, strengths, and "best for" of every tracked brand, the
// products the answers name that are not tracked, and how the stage itself
// is doing. contracts/metrics.ts defines every number.
//
// Readings join to mentions by answer and brand. A reading whose mention is
// gone (the answer was parsed again and no longer names the brand) is not
// counted, so the parser stays the only source of who is named.
//
// The other products were stored against the brand list of the day an answer
// was read. A product that is tracked now is left out here: by the key the
// model stage compares names with, and when the parser finds a tracked brand
// in its name. The project's ignored products are left out the same way, by
// key and by parser match.

import {
  BEST_FOR_LIMIT,
  MENTION_ROLES,
  OTHER_PRODUCT_LIMIT,
  SENTIMENTS,
  type MentionRole,
  type MetricsQuery,
  type Percentiles,
  type PerceptionResponse,
  type PerceptionStats,
  type Sentiment,
  type Strength,
} from '@tracker/core';
import { nameKey, windowStanding } from '@tracker/core/analysis';
import { parseAnswer } from '@tracker/core/parser';
import { brands, ignoredProducts, type Database } from '@tracker/db';
import { asc, eq, sql } from 'drizzle-orm';
import { common, mean, PARSED_ANSWER, rate, scope } from './shared.ts';

/** One brand and engine: its mentions, and how the read ones were read. */
interface ReadingCell extends Record<string, unknown> {
  brand_id: number;
  engine_id: string;
  mentions: number;
  analysed: number;
  positive: number;
  neutral: number;
  mixed: number;
  negative: number;
  top_pick: number;
  recommended: number;
  mentioned: number;
  cautioned: number;
}

/** A count for every sentiment and role, from generated SQL. */
const tallies = sql.join(
  [
    ...SENTIMENTS.map(
      (value) =>
        sql`count(*) filter (where ma.sentiment = ${value})::int as ${sql.identifier(value)}`,
    ),
    ...MENTION_ROLES.map(
      (value) =>
        sql`count(*) filter (where ma.role = ${value})::int as ${sql.identifier(value)}`,
    ),
  ],
  sql`, `,
);

function stats(cells: readonly ReadingCell[]): PerceptionStats {
  const sum = (key: keyof ReadingCell & string) =>
    cells.reduce((total, cell) => total + (cell[key] as number), 0);
  const analysed = sum('analysed');
  const sentiment = Object.fromEntries(
    SENTIMENTS.map((value) => [value, sum(value)]),
  ) as Record<Sentiment, number>;
  const roles = Object.fromEntries(
    MENTION_ROLES.map((value) => [value, sum(value)]),
  ) as Record<MentionRole, number>;
  return {
    mentions: sum('mentions'),
    analysed,
    sentiment,
    roles,
    netSentiment: mean(sentiment.positive - sentiment.negative, analysed),
    recommendedRate: rate(roles.top_pick + roles.recommended, analysed),
  };
}

/**
 * A "best for" phrase as it is compared: lower case, runs of white space as
 * one space, and no full stop at the end. The model writes the same phrase
 * with and without them.
 */
const PHRASE_KEY = sql`btrim(regexp_replace(
  regexp_replace(lower(ma.best_for), '\\s+', ' ', 'g'), '\\.\\s*$', ''
))`;

export async function perception(
  db: Database,
  projectId: number,
  query: MetricsQuery,
  /** The time the promotion rule's window ends at; a test sets it. */
  now: () => Date = () => new Date(),
): Promise<PerceptionResponse> {
  const inScope = sql`${scope(projectId, query)} and ${PARSED_ANSWER}`;
  // A mention with its reading, when it has one.
  const readMentions = sql`
    mentions m
      join responses a on a.id = m.response_id
      join runs r on r.id = a.run_id
      left join mention_analyses ma
        on ma.response_id = m.response_id and ma.brand_id = m.brand_id`;

  const brandRows = await db
    .select({
      id: brands.id,
      name: brands.name,
      aliases: brands.aliases,
      caseSensitive: brands.caseSensitive,
    })
    .from(brands)
    .where(eq(brands.projectId, projectId))
    .orderBy(asc(brands.name));
  const ignoredRows = await db
    .select({ name: ignoredProducts.name, nameKey: ignoredProducts.nameKey })
    .from(ignoredProducts)
    .where(eq(ignoredProducts.projectId, projectId));
  // Names that are no "other product": every tracked brand and every ignored
  // name, as the parser matches them.
  const covering = [
    ...brandRows.map(({ name, aliases, caseSensitive }) => ({
      name,
      aliases: [...aliases],
      caseSensitive,
    })),
    ...ignoredRows.map(({ name }) => ({
      name,
      aliases: [] as string[],
      caseSensitive: false,
    })),
  ].map((entry, index) => ({ ...entry, id: index + 1, domain: null }));
  const isCovered = (name: string) =>
    covering.length > 0 &&
    parseAnswer({ text: name, citations: [], brands: covering }).mentions
      .length > 0;
  // Every name and alias the project tracks now and every ignored name, as
  // other_products.name_key spells a name.
  const coveredKeys = [
    ...new Set([
      ...brandRows.flatMap((brand) =>
        [brand.name, ...brand.aliases].map(nameKey),
      ),
      ...ignoredRows.map((row) => row.nameKey),
    ]),
  ];

  const [head, cells, strengths, phrases, others, stage, delays] =
    await Promise.all([
      common(db, projectId, query),
      db.execute<ReadingCell>(sql`
        select m.brand_id::int as brand_id, a.engine_id,
          count(*)::int as mentions,
          count(ma.id)::int as analysed,
          ${tallies}
        from ${readMentions}
        where ${inScope}
        group by 1, 2
      `),
      db.execute<{
        brand_id: number;
        strength: Strength;
        mentions: number;
      }>(sql`
        select m.brand_id::int as brand_id, s.strength,
          count(*)::int as mentions
        from ${readMentions}
          cross join lateral unnest(ma.strengths) as s(strength)
        where ${inScope}
        group by 1, 2
        order by 3 desc, 2
      `),
      // One row per brand and phrase, with the spelling used most. Phrases
      // with the same count: the one from the newest answer first.
      db.execute<{ brand_id: number; phrase: string; mentions: number }>(sql`
        select m.brand_id::int as brand_id,
          mode() within group (order by ma.best_for) as phrase,
          count(*)::int as mentions
        from ${readMentions}
        where ${inScope} and ma.best_for is not null and ${PHRASE_KEY} <> ''
        group by 1, ${PHRASE_KEY}
        order by 3 desc, max(r.slot) desc, max(a.id) desc, 2
      `),
      db.execute<{ name: string; engine_id: string; answers: number }>(sql`
        with named as (
          select o.name_key, o.name, a.engine_id
          from other_products o
            join responses a on a.id = o.response_id
            join runs r on r.id = a.run_id
          where ${inScope}
            and o.name_key <> all(${sql.param(coveredKeys)}::text[])
        ),
        -- The most common spelling of each product, across every engine.
        spelling as (
          select name_key, mode() within group (order by name) as name
          from named
          group by name_key
        )
        select spelling.name, named.engine_id, count(*)::int as answers
        from named join spelling using (name_key)
        group by name_key, spelling.name, named.engine_id
      `),
      db.execute<{
        answers: number;
        analysed: number;
        failed: number;
        cost_mean: number | null;
        cost_n: number;
        models: string[] | null;
      }>(sql`
        select
          count(*)::int as answers,
          count(*) filter (where an.status = 'done')::int as analysed,
          count(*) filter (where an.status = 'failed')::int as failed,
          (avg(an.cost_usd) filter (where an.status = 'done'))::float8 as cost_mean,
          count(an.cost_usd) filter (where an.status = 'done')::int as cost_n,
          (
            select array_agg(used.model order by used.n desc, used.model)
            from (
              select an2.model, count(*) as n
              from analyses an2
                join responses a2 on a2.id = an2.response_id
                join runs r on r.id = a2.run_id
              where ${scope(projectId, query)}
                and a2.status = 'ok' and a2.parse_status = 'parsed'
                and an2.status = 'done' and an2.model is not null
              group by an2.model
            ) used
          ) as models
        from responses a
          join runs r on r.id = a.run_id
          left join analyses an on an.response_id = a.id
        where ${inScope}
      `),
      db.execute<Percentiles>(sql`
        select
          (percentile_cont(0.5) within group (order by an.latency_ms))::float8 as p50,
          (percentile_cont(0.95) within group (order by an.latency_ms))::float8 as p95,
          count(*)::int as n
        from analyses an
          join responses a on a.id = an.response_id
          join runs r on r.id = a.run_id
        where ${inScope} and an.status = 'done' and an.latency_ms is not null
      `),
    ]);

  const totals = stage.rows[0] ?? {
    answers: 0,
    analysed: 0,
    failed: 0,
    cost_mean: null,
    cost_n: 0,
    models: null,
  };

  // One product per name key: its answers per engine, added up.
  const products = new Map<string, Map<string, number>>();
  for (const row of others.rows) {
    const byEngine = products.get(row.name) ?? new Map<string, number>();
    byEngine.set(
      row.engine_id,
      (byEngine.get(row.engine_id) ?? 0) + row.answers,
    );
    products.set(row.name, byEngine);
  }
  const total = (byEngine: Map<string, number>) =>
    [...byEngine.values()].reduce((sum, n) => sum + n, 0);
  const ranked = [...products]
    .map(([name, byEngine]) => ({
      name,
      answers: rate(total(byEngine), totals.analysed),
      byEngine: head.engines.map((engine) => ({
        engineId: engine.id,
        answers: byEngine.get(engine.id) ?? 0,
      })),
    }))
    .sort(
      (a, b) =>
        b.answers.count - a.answers.count || a.name.localeCompare(b.name),
    );
  // The parser check is the slow part of this route. It runs down the ranked
  // list and stops when the list is full, so it reads about as many names as
  // the response shows, not every product of the date range.
  const shown: typeof ranked = [];
  for (const product of ranked) {
    if (shown.length === OTHER_PRODUCT_LIMIT) break;
    if (!isCovered(product.name)) shown.push(product);
  }
  // Where each shown product stands against the promotion rule. The rule
  // has its own window, so this does not follow the request's date range.
  const standing = await windowStanding(db, projectId, { now });

  return {
    ...head,
    coverage: rate(totals.analysed, totals.answers),
    stage: {
      analysed: totals.analysed,
      failed: totals.failed,
      waiting: totals.answers - totals.analysed - totals.failed,
      models: totals.models ?? [],
      latencyMs: delays.rows[0] ?? { p50: null, p95: null, n: 0 },
      costPer1000Usd: {
        value: totals.cost_mean === null ? null : totals.cost_mean * 1000,
        n: totals.cost_n,
      },
    },
    overall: stats(cells.rows),
    brands: brandRows
      .map((brand) => {
        const own = cells.rows.filter((cell) => cell.brand_id === brand.id);
        return {
          brandId: brand.id,
          name: brand.name,
          overall: stats(own),
          byEngine: head.engines.map((engine) => ({
            engineId: engine.id,
            ...stats(own.filter((cell) => cell.engine_id === engine.id)),
          })),
          strengths: strengths.rows
            .filter((row) => row.brand_id === brand.id)
            .map(({ strength, mentions }) => ({ strength, mentions })),
          bestFor: phrases.rows
            .filter((row) => row.brand_id === brand.id)
            .slice(0, BEST_FOR_LIMIT)
            .map(({ phrase, mentions }) => ({ phrase, mentions })),
        };
      })
      // The most mentioned brand first; the sort is stable, so equal counts
      // stay in name order. The same order as the visibility response.
      .sort((a, b) => b.overall.mentions - a.overall.mentions),
    others: shown.map((product) => ({
      ...product,
      windowAnswers: standing.answersOf(nameKey(product.name)),
      nextRun: standing.outcomeOf(nameKey(product.name)),
    })),
    promotion: {
      minShare: standing.minShare,
      minAnswers: standing.minAnswers,
      windowDays: standing.windowDays,
      sample: standing.sample,
      line: standing.line,
      maxPerRun: standing.maxPerRun,
    },
  };
}
