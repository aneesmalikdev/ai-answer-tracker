// GET /responses and GET /responses/:id, with the bodies the contracts in
// @tracker/core (contracts/responses.ts) describe. Both are public, so
// neither returns the provider's raw payload.

import {
  ENGINE_IDS,
  ResponseListQuerySchema,
  type EngineId,
  type ResponseDetail,
  type ResponseList,
  type ResponseListQuery,
  type ResponseSummary,
  type Strength,
} from '@tracker/core';
import {
  analyses,
  brands,
  callAttempts,
  citations,
  engines,
  mentionAnalyses,
  mentions,
  otherProducts,
  prompts,
  responses,
  runs,
  type Database,
} from '@tracker/db';
import { and, asc, count, desc, eq, exists, gte, lt, sql } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import * as z from 'zod';
import { HttpError, validate } from '../errors.ts';
import { storableDays } from './days.ts';

const ParamsSchema = z.object({ id: z.coerce.number().int().positive() });
/** The contract's query string, without the days PostgreSQL cannot hold. */
const ListQuerySchema = ResponseListQuerySchema.extend(storableDays);

/**
 * Midnight UTC at the start of a `YYYY-MM-DD` day, as PostgreSQL reads it.
 * Not a JavaScript date: the day after 9999-12-31 is in the year 10000, which
 * a date sent from here would spell in a way PostgreSQL refuses.
 */
const startOfDay = (day: string) => sql`${`${day}T00:00:00Z`}::timestamptz`;

/**
 * The tracked brand at position 1, or null. A subquery rather than a join, so
 * that each answer stays one row even if two mentions ever share position 1.
 */
const firstBrand = sql<{ id: number; name: string } | null>`(
  select json_build_object('id', ${brands.id}, 'name', ${brands.name})
  from ${mentions} join ${brands} on ${brands.id} = ${mentions.brandId}
  where ${mentions.responseId} = ${responses.id} and ${mentions.position} = 1
  limit 1
)`;

/** The fields of a summary, selected from responses joined to runs and prompts. */
const summaryColumns = {
  id: responses.id,
  runId: responses.runId,
  slot: runs.slot,
  promptId: prompts.id,
  promptText: prompts.text,
  engineId: responses.engineId,
  sampleNo: responses.sampleNo,
  status: responses.status,
  parseStatus: responses.parseStatus,
  firstBrand,
  completedAt: responses.completedAt,
  latencyMs: responses.latencyMs,
};

/** What `summaryColumns` selects. */
interface SummaryRow {
  id: number;
  runId: number;
  slot: Date;
  promptId: number;
  promptText: string;
  engineId: string;
  sampleNo: number;
  status: ResponseSummary['status'];
  parseStatus: ResponseSummary['parseStatus'];
  firstBrand: { id: number; name: string } | null;
  completedAt: Date | null;
  latencyMs: number | null;
}

function toSummary(row: SummaryRow): ResponseSummary {
  return {
    id: row.id,
    runId: row.runId,
    slot: row.slot.toISOString(),
    prompt: { id: row.promptId, text: row.promptText },
    // engine_id references the engines table, which holds only these ids.
    engineId: row.engineId as EngineId,
    sampleNo: row.sampleNo,
    status: row.status,
    parseStatus: row.parseStatus,
    firstBrand: row.firstBrand,
    completedAt: row.completedAt?.toISOString() ?? null,
    latencyMs: row.latencyMs,
  };
}

/** Every engine, in the order of ENGINE_IDS. */
async function allEngines(db: Database) {
  const rows = await db
    .select({ id: engines.id, label: engines.label, model: engines.model })
    .from(engines);
  return rows
    .map((row) => ({ ...row, id: row.id as EngineId }))
    .sort((a, b) => ENGINE_IDS.indexOf(a.id) - ENGINE_IDS.indexOf(b.id));
}

export async function listResponses(
  db: Database,
  query: ResponseListQuery,
): Promise<ResponseList> {
  const filters = [
    query.projectId === undefined
      ? undefined
      : eq(runs.projectId, query.projectId),
    query.runId === undefined ? undefined : eq(responses.runId, query.runId),
    query.promptId === undefined
      ? undefined
      : eq(responses.promptId, query.promptId),
    query.engineId === undefined
      ? undefined
      : eq(responses.engineId, query.engineId),
    query.status === undefined ? undefined : eq(responses.status, query.status),
    query.brandId === undefined
      ? undefined
      : exists(
          db
            .select({ one: sql`1` })
            .from(mentions)
            .where(
              and(
                eq(mentions.responseId, responses.id),
                eq(mentions.brandId, query.brandId),
              ),
            ),
        ),
    // Days are UTC calendar days of the run's slot, both ends included.
    query.from === undefined
      ? undefined
      : gte(runs.slot, startOfDay(query.from)),
    query.to === undefined
      ? undefined
      : // 24 hours, not 1 day: a day is added in the session's time zone,
        // which need not be UTC.
        lt(runs.slot, sql`${startOfDay(query.to)} + interval '24 hours'`),
  ];

  // One row more than the page holds tells whether there is a next page.
  const rows = await db
    .select(summaryColumns)
    .from(responses)
    .innerJoin(runs, eq(runs.id, responses.runId))
    .innerJoin(prompts, eq(prompts.id, responses.promptId))
    .where(
      and(
        ...filters,
        query.cursor === undefined ? undefined : lt(responses.id, query.cursor),
      ),
    )
    .orderBy(desc(responses.id))
    .limit(query.limit + 1);
  const page = rows.slice(0, query.limit);

  const [{ total } = { total: 0 }] = await db
    .select({ total: count() })
    .from(responses)
    .innerJoin(runs, eq(runs.id, responses.runId))
    .where(and(...filters));

  return {
    items: page.map(toSummary),
    total,
    nextCursor: rows.length > query.limit ? page.at(-1)!.id : null,
    engines: await allEngines(db),
  };
}

export async function getResponse(
  db: Database,
  id: number,
): Promise<ResponseDetail | undefined> {
  const [row] = await db
    .select({
      ...summaryColumns,
      engineLabel: engines.label,
      engineModel: engines.model,
      answerText: responses.answerText,
      model: responses.model,
      inputTokens: responses.inputTokens,
      outputTokens: responses.outputTokens,
      searchCalls: responses.searchCalls,
      costUsd: responses.costUsd,
      errorCode: responses.errorCode,
      errorMessage: responses.errorMessage,
      parserVersion: responses.parserVersion,
      parsedAt: responses.parsedAt,
    })
    .from(responses)
    .innerJoin(runs, eq(runs.id, responses.runId))
    .innerJoin(prompts, eq(prompts.id, responses.promptId))
    .innerJoin(engines, eq(engines.id, responses.engineId))
    .where(eq(responses.id, id));
  if (!row) return undefined;

  const [
    attemptRows,
    mentionRows,
    citationRows,
    readingRows,
    analysisRows,
    otherRows,
  ] = await Promise.all([
    db
      .select()
      .from(callAttempts)
      .where(eq(callAttempts.responseId, id))
      .orderBy(asc(callAttempts.attemptNo)),
    db
      .select({
        brandId: mentions.brandId,
        name: brands.name,
        aliases: brands.aliases,
        caseSensitive: brands.caseSensitive,
        position: mentions.position,
        firstOffset: mentions.firstOffset,
        occurrences: mentions.occurrences,
        snippet: mentions.snippet,
        cited: mentions.cited,
      })
      .from(mentions)
      .innerJoin(brands, eq(brands.id, mentions.brandId))
      .where(eq(mentions.responseId, id))
      .orderBy(asc(mentions.position)),
    db
      .select({
        position: citations.position,
        url: citations.url,
        domain: citations.domain,
        title: citations.title,
        brandId: citations.brandId,
      })
      .from(citations)
      .where(eq(citations.responseId, id))
      .orderBy(asc(citations.position)),
    db.select().from(mentionAnalyses).where(eq(mentionAnalyses.responseId, id)),
    db.select().from(analyses).where(eq(analyses.responseId, id)),
    db
      .select({ name: otherProducts.name })
      .from(otherProducts)
      .where(eq(otherProducts.responseId, id))
      .orderBy(asc(otherProducts.position)),
  ]);
  const readingOf = new Map(readingRows.map((row) => [row.brandId, row]));
  const analysis = analysisRows[0];

  return {
    ...toSummary(row),
    engine: {
      id: row.engineId as EngineId,
      label: row.engineLabel,
      model: row.engineModel,
    },
    answerText: row.answerText,
    model: row.model,
    inputTokens: row.inputTokens,
    outputTokens: row.outputTokens,
    searchCalls: row.searchCalls,
    costUsd: row.costUsd,
    errorCode: row.errorCode,
    errorMessage: row.errorMessage,
    callAttempts: attemptRows.map((attempt) => ({
      attemptNo: attempt.attemptNo,
      startedAt: attempt.startedAt.toISOString(),
      latencyMs: attempt.latencyMs,
      httpStatus: attempt.httpStatus,
      outcome: attempt.outcome,
      errorCode: attempt.errorCode,
    })),
    parserVersion: row.parserVersion,
    parsedAt: row.parsedAt?.toISOString() ?? null,
    mentions: mentionRows.map((mention) => {
      const reading = readingOf.get(mention.brandId);
      return {
        ...mention,
        reading: reading
          ? {
              sentiment: reading.sentiment,
              role: reading.role,
              // Checked against STRENGTHS before they were stored.
              strengths: reading.strengths as Strength[],
              bestFor: reading.bestFor,
              evidence: reading.evidence,
            }
          : null,
      };
    }),
    citations: citationRows,
    analysis: analysis
      ? {
          status: analysis.status,
          analysisVersion: analysis.analysisVersion,
          model: analysis.model,
          analysedAt: analysis.analysedAt.toISOString(),
        }
      : null,
    otherProducts: otherRows.map((row) => row.name),
  };
}

export function responseRoutes(app: FastifyInstance, db: Database): void {
  app.get('/responses', async (request) =>
    listResponses(db, validate(ListQuerySchema, request.query, 'query string')),
  );

  app.get('/responses/:id', async (request) => {
    const { id } = validate(ParamsSchema, request.params, 'answer id');
    const detail = await getResponse(db, id);
    if (!detail) throw new HttpError('not_found', `No answer has id ${id}.`);
    return detail;
  });
}
