// The numbers behind /metrics/prompts, /metrics/engines, /metrics/comentions,
// and /metrics/brands/:brandId. contracts/metrics.ts in @tracker/core defines
// every number; shared.ts says what an answer and a day are.
//
// These metrics compare answers with each other: which brand leads a prompt,
// whether two engines agree, which brands are named together. Each starts
// from one row per answer (`loadAnswers`) and counts in plain code. SQL does
// the counting only where a count per engine is enough.

import {
  BRAND_EXAMPLE_LIMIT,
  BRAND_TOGETHER_LIMIT,
  type BrandDetailResponse,
  type BrandRef,
  type CoMentionsResponse,
  type EngineAgreement,
  type EngineId,
  type EngineProfile,
  type EngineRef,
  type EnginesResponse,
  type MetricsQuery,
  type PromptCell,
  type PromptsResponse,
} from '@tracker/core';
import { brands, prompts, type Database } from '@tracker/db';
import { asc, eq, sql } from 'drizzle-orm';
import { visibility } from './queries.ts';
import {
  common,
  dayOf,
  jaccard,
  loadAnswers,
  mean,
  PARSED_ANSWER,
  rate,
  scope,
  type AnswerRow,
} from './shared.ts';

/** How many of the answers mention each brand. */
function mentionCounts(answers: readonly AnswerRow[]): Map<number, number> {
  const counts = new Map<number, number>();
  for (const answer of answers) {
    for (const { brandId } of answer.named) {
      counts.set(brandId, (counts.get(brandId) ?? 0) + 1);
    }
  }
  return counts;
}

/**
 * The project's brands, the most mentioned first, as /metrics/visibility
 * orders them: brands with the same count stay in name order.
 */
async function rankedBrands(
  db: Database,
  projectId: number,
  answers: readonly AnswerRow[],
): Promise<(BrandRef & { answers: number })[]> {
  const rows = await db
    .select({ id: brands.id, name: brands.name })
    .from(brands)
    .where(eq(brands.projectId, projectId))
    .orderBy(asc(brands.name));
  const counts = mentionCounts(answers);
  return rows
    .map((row) => ({
      brandId: row.id,
      name: row.name,
      answers: counts.get(row.id) ?? 0,
    }))
    .sort((a, b) => b.answers - a.answers);
}

// --- Prompts -------------------------------------------------------------

/** One brand's cell over a set of answers: one prompt, or one prompt and engine. */
function cellOf(brandId: number, answers: readonly AnswerRow[]): PromptCell {
  let mentioned = 0;
  let positionSum = 0;
  let firstPlace = 0;
  for (const answer of answers) {
    const hit = answer.named.find((named) => named.brandId === brandId);
    if (!hit) continue;
    mentioned++;
    positionSum += hit.position;
    if (hit.position === 1) firstPlace++;
  }
  return {
    brandId,
    mentionRate: rate(mentioned, answers.length),
    averagePosition: mean(positionSum, mentioned),
    firstPlace,
  };
}

/**
 * The cell of the brand that leads: named in the most answers, then the
 * lower average position, then the name that sorts first. Null when no cell
 * has a mention. `cells` and `list` are in the same order.
 */
function leaderOf(
  cells: readonly PromptCell[],
  list: readonly BrandRef[],
): { brand: BrandRef; cell: PromptCell } | null {
  let best: { brand: BrandRef; cell: PromptCell } | null = null;
  for (const [index, cell] of cells.entries()) {
    if (cell.mentionRate.count === 0) continue;
    const candidate = { brand: list[index]!, cell };
    if (best === null || leads(candidate, best)) best = candidate;
  }
  return best;
}

/** True when `a` leads `b`: more answers, then a lower position, then the name. */
function leads(
  a: { brand: BrandRef; cell: PromptCell },
  b: { brand: BrandRef; cell: PromptCell },
): boolean {
  const byCount = a.cell.mentionRate.count - b.cell.mentionRate.count;
  if (byCount !== 0) return byCount > 0;
  // Both cells have a mention, so both have an average position.
  const byPosition =
    (a.cell.averagePosition.value ?? 0) - (b.cell.averagePosition.value ?? 0);
  if (byPosition !== 0) return byPosition < 0;
  return a.brand.name.localeCompare(b.brand.name) < 0;
}

interface PromptMatrix {
  brands: (BrandRef & { answers: number })[];
  prompts: PromptsResponse['prompts'];
}

/** The brand × prompt matrix over answers that are already loaded. */
async function promptMatrix(
  db: Database,
  projectId: number,
  answers: readonly AnswerRow[],
  engineRefs: readonly EngineRef[],
): Promise<PromptMatrix> {
  const [list, promptRows] = await Promise.all([
    rankedBrands(db, projectId, answers),
    db
      .select({ id: prompts.id, text: prompts.text })
      .from(prompts)
      .where(eq(prompts.projectId, projectId))
      .orderBy(asc(prompts.id)),
  ]);
  const byPrompt = new Map<number, AnswerRow[]>();
  for (const answer of answers) {
    byPrompt.set(answer.prompt_id, [
      ...(byPrompt.get(answer.prompt_id) ?? []),
      answer,
    ]);
  }

  return {
    brands: list,
    prompts: promptRows.flatMap((prompt) => {
      const own = byPrompt.get(prompt.id);
      if (!own) return [];
      const cells = list.map((brand) => cellOf(brand.brandId, own));
      const leader = leaderOf(cells, list);
      return [
        {
          promptId: prompt.id,
          text: prompt.text,
          answers: own.length,
          brandsPerAnswer: mean(
            own.reduce((sum, answer) => sum + answer.named.length, 0),
            own.length,
          ),
          leader: leader && {
            brandId: leader.brand.brandId,
            name: leader.brand.name,
            mentionRate: leader.cell.mentionRate,
          },
          cells,
          byEngine: engineRefs.map((engine) => {
            const fromEngine = own.filter((a) => a.engine_id === engine.id);
            const engineLeader = leaderOf(
              list.map((brand) => cellOf(brand.brandId, fromEngine)),
              list,
            );
            return {
              engineId: engine.id,
              answers: fromEngine.length,
              leaderBrandId: engineLeader?.brand.brandId ?? null,
            };
          }),
        },
      ];
    }),
  };
}

export async function promptsMatrix(
  db: Database,
  projectId: number,
  query: MetricsQuery,
): Promise<PromptsResponse> {
  const [head, answers] = await Promise.all([
    common(db, projectId, query),
    loadAnswers(db, projectId, query),
  ]);
  const matrix = await promptMatrix(db, projectId, answers, head.engines);
  return {
    ...head,
    brands: matrix.brands.map(({ brandId, name }) => ({ brandId, name })),
    prompts: matrix.prompts,
  };
}

// --- Engines -------------------------------------------------------------

interface EngineRow extends Record<string, unknown> {
  engine_id: string;
  answers: number;
  mentions: number;
  citations: number;
  cited_answers: number;
  own_citations: number;
  length_sum: number;
  search_sum: number;
  search_n: number;
}

const NO_ANSWERS: EngineRow = {
  engine_id: '',
  answers: 0,
  mentions: 0,
  citations: 0,
  cited_answers: 0,
  own_citations: 0,
  length_sum: 0,
  search_sum: 0,
  search_n: 0,
};

/** The same question at the same moment: one prompt, one run, one sample. */
const momentKey = (answer: AnswerRow) =>
  `${answer.run_id}|${answer.prompt_id}|${answer.sample_no}`;

/** Compares every pair of answers the two engines gave at the same moment. */
function agreementOf(
  first: EngineId,
  second: EngineId,
  moments: Iterable<Map<string, AnswerRow>>,
): EngineAgreement {
  let pairs = 0;
  let similarity = 0;
  let sameFirst = 0;
  for (const moment of moments) {
    const a = moment.get(first);
    const b = moment.get(second);
    if (!a || !b) continue;
    pairs++;
    similarity += jaccard(
      a.named.map((named) => named.brandId),
      b.named.map((named) => named.brandId),
    );
    // "No brand" equals "no brand": both answers name none.
    if ((a.named[0]?.brandId ?? 0) === (b.named[0]?.brandId ?? 0)) sameFirst++;
  }
  return {
    engines: [first, second],
    setSimilarity: mean(similarity, pairs),
    sameFirstBrand: rate(sameFirst, pairs),
  };
}

export async function engineProfiles(
  db: Database,
  projectId: number,
  query: MetricsQuery,
): Promise<EnginesResponse> {
  const [head, answers, counted] = await Promise.all([
    common(db, projectId, query),
    loadAnswers(db, projectId, query),
    db.execute<EngineRow>(sql`
      select a.engine_id,
        count(*)::int as answers,
        coalesce(sum(named.n), 0)::int as mentions,
        coalesce(sum(cited.n), 0)::int as citations,
        count(*) filter (where cited.n > 0)::int as cited_answers,
        coalesce(sum(cited.own), 0)::int as own_citations,
        coalesce(sum(char_length(a.answer_text)), 0)::float8 as length_sum,
        coalesce(sum(a.search_calls), 0)::int as search_sum,
        count(a.search_calls)::int as search_n
      from responses a
        join runs r on r.id = a.run_id
        cross join lateral (
          select count(*)::int as n from mentions m where m.response_id = a.id
        ) named
        cross join lateral (
          select count(*)::int as n, count(c.brand_id)::int as own
          from citations c where c.response_id = a.id
        ) cited
      where ${scope(projectId, query)} and ${PARSED_ANSWER}
      group by a.engine_id
    `),
  ]);

  const byEngine: EngineProfile[] = head.engines.map((engine) => {
    const row =
      counted.rows.find((r) => r.engine_id === engine.id) ?? NO_ANSWERS;
    return {
      engineId: engine.id,
      answers: row.answers,
      brandsPerAnswer: mean(row.mentions, row.answers),
      citationsPerAnswer: mean(row.citations, row.answers),
      citedAnswerRate: rate(row.cited_answers, row.answers),
      ownSiteCitationRate: rate(row.own_citations, row.citations),
      answerLength: mean(row.length_sum, row.answers),
      searchCalls: mean(row.search_sum, row.search_n),
    };
  });

  const moments = new Map<string, Map<string, AnswerRow>>();
  for (const answer of answers) {
    const key = momentKey(answer);
    const moment = moments.get(key) ?? new Map<string, AnswerRow>();
    moment.set(answer.engine_id, answer);
    moments.set(key, moment);
  }
  const agreement: EngineAgreement[] = [];
  head.engines.forEach((first, i) => {
    for (const second of head.engines.slice(i + 1)) {
      agreement.push(agreementOf(first.id, second.id, moments.values()));
    }
  });

  return { ...head, byEngine, agreement };
}

// --- Co-mentions ---------------------------------------------------------

/** Answers that name both brands of a pair, keyed `lowerId|higherId`. */
function togetherCounts(answers: readonly AnswerRow[]): Map<string, number> {
  const together = new Map<string, number>();
  for (const answer of answers) {
    const ids = answer.named
      .map((named) => named.brandId)
      .sort((a, b) => a - b);
    for (let i = 0; i < ids.length; i++) {
      for (let j = i + 1; j < ids.length; j++) {
        const key = `${ids[i]}|${ids[j]}`;
        together.set(key, (together.get(key) ?? 0) + 1);
      }
    }
  }
  return together;
}

export async function coMentions(
  db: Database,
  projectId: number,
  query: MetricsQuery,
): Promise<CoMentionsResponse> {
  const [head, answers] = await Promise.all([
    common(db, projectId, query),
    loadAnswers(db, projectId, query),
  ]);
  const list = await rankedBrands(db, projectId, answers);
  const counts = new Map(list.map((brand) => [brand.brandId, brand.answers]));

  const pairs = [...togetherCounts(answers)]
    .map(([key, together]) => {
      const [a, b] = key.split('|').map(Number) as [number, number];
      const either = (counts.get(a) ?? 0) + (counts.get(b) ?? 0) - together;
      return {
        brandIds: [a, b] as [number, number],
        together,
        similarity: rate(together, either),
      };
    })
    .sort(
      (x, y) =>
        y.together - x.together ||
        (y.similarity.value ?? 0) - (x.similarity.value ?? 0) ||
        x.brandIds[0] - y.brandIds[0] ||
        x.brandIds[1] - y.brandIds[1],
    );

  return { ...head, brands: list, pairs };
}

// --- One brand -----------------------------------------------------------

interface ExampleRow extends Record<string, unknown> {
  response_id: number;
  engine_id: string;
  prompt_id: number;
  day: string;
  position: number;
  snippet: string;
}

/** Null when the project has no such brand. */
export async function brandDetail(
  db: Database,
  projectId: number,
  brandId: number,
  query: MetricsQuery,
): Promise<BrandDetailResponse | null> {
  const [brand] = await db.select().from(brands).where(eq(brands.id, brandId));
  if (!brand || brand.projectId !== projectId) return null;

  const [overview, answers, examples] = await Promise.all([
    visibility(db, projectId, query),
    loadAnswers(db, projectId, query),
    db.execute<ExampleRow>(sql`
      select a.id::int as response_id, a.engine_id,
        a.prompt_id::int as prompt_id, ${dayOf(query)} as day,
        m.position::int as position, m.snippet
      from mentions m
        join responses a on a.id = m.response_id
        join runs r on r.id = a.run_id
      where ${scope(projectId, query)} and ${PARSED_ANSWER}
        and m.brand_id = ${brandId}
      order by r.slot desc, a.id desc
      limit ${BRAND_EXAMPLE_LIMIT}
    `),
  ]);
  const { brands: all, days, ...head } = overview;
  // /metrics/visibility lists every brand of the project.
  const own = all.find((entry) => entry.brandId === brandId)!;
  const matrix = await promptMatrix(db, projectId, answers, head.engines);

  const mentioned = own.overall.mentionRate.count;
  const ahead = all.filter(
    (entry) => entry.overall.mentionRate.count > mentioned,
  ).length;

  const withBrand = answers.filter((answer) =>
    answer.named.some((named) => named.brandId === brandId),
  );
  const atPosition = new Map<number, number>();
  for (const answer of withBrand) {
    const { position } = answer.named.find((n) => n.brandId === brandId)!;
    atPosition.set(position, (atPosition.get(position) ?? 0) + 1);
  }
  const lowestPlace = Math.max(0, ...atPosition.keys());

  const others = mentionCounts(withBrand);
  others.delete(brandId);

  const column = matrix.brands.findIndex((entry) => entry.brandId === brandId);

  return {
    ...head,
    brand: {
      brandId,
      name: brand.name,
      domain: brand.domain,
      aliases: brand.aliases,
    },
    rank: { place: mentioned === 0 ? null : ahead + 1, of: all.length },
    overall: own.overall,
    byEngine: own.byEngine,
    byDay: own.byDay.map((stats, index) => {
      const ofDay = answers.filter((answer) => answer.day === stats.day);
      return {
        ...stats,
        answers: days[index]!.answers,
        byEngine: head.engines.map((engine) => {
          const fromEngine = ofDay.filter((a) => a.engine_id === engine.id);
          return {
            engineId: engine.id,
            mentionRate: cellOf(brandId, fromEngine).mentionRate,
          };
        }),
      };
    }),
    positions: Array.from({ length: lowestPlace }, (_, index) => ({
      position: index + 1,
      answers: atPosition.get(index + 1) ?? 0,
    })),
    prompts: matrix.prompts
      .map((prompt) => {
        const { mentionRate, averagePosition, firstPlace } =
          prompt.cells[column]!;
        return {
          promptId: prompt.promptId,
          text: prompt.text,
          mentionRate,
          averagePosition,
          firstPlace,
          leaderBrandId: prompt.leader?.brandId ?? null,
        };
      })
      // The best prompt first: the highest mention rate, not the most
      // mentions, because prompts differ in how many answers they have. The
      // sort is stable, so prompts that tie stay in id order.
      .sort(
        (a, b) =>
          // Every prompt listed has answers, so every rate has a value.
          (b.mentionRate.value ?? 0) - (a.mentionRate.value ?? 0) ||
          // Equal rates above zero: both have an average position.
          (a.averagePosition.value ?? 0) - (b.averagePosition.value ?? 0),
      ),
    together: matrix.brands
      // Already the most mentioned first, then by name.
      .filter((entry) => (others.get(entry.brandId) ?? 0) > 0)
      .map((entry) => ({
        brandId: entry.brandId,
        name: entry.name,
        rate: rate(others.get(entry.brandId)!, withBrand.length),
      }))
      .sort((a, b) => b.rate.count - a.rate.count)
      .slice(0, BRAND_TOGETHER_LIMIT),
    examples: examples.rows.map((row) => ({
      responseId: row.response_id,
      // engines.id holds only these ids.
      engineId: row.engine_id as EngineId,
      promptId: row.prompt_id,
      day: row.day,
      position: row.position,
      snippet: row.snippet,
    })),
  };
}
