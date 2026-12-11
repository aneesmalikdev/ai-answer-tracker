// The metrics routes, with the bodies contracts/metrics.ts describes:
//
//   GET /projects/:id/metrics/visibility
//   GET /projects/:id/metrics/volatility
//   GET /projects/:id/metrics/pipeline
//   GET /projects/:id/metrics/prompts
//   GET /projects/:id/metrics/engines
//   GET /projects/:id/metrics/comentions
//   GET /projects/:id/metrics/perception       what the model stage read
//   GET /projects/:id/metrics/sources          also takes `brandId`
//   GET /projects/:id/metrics/brands/:brandId
//
// Each takes `from` and `to`, two inclusive days, and `tz`, the time zone they
// and the days of the body are in: UTC when left out. Public and read-only.
// A body is kept in memory for five minutes; cache.ts bounds how many.

import { MetricsQuerySchema, SourcesQuerySchema } from '@tracker/core';
import { projects, type Database } from '@tracker/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance, FastifyReply } from 'fastify';
import * as z from 'zod';
import { HttpError, validate } from '../errors.ts';
import {
  brandDetail,
  coMentions,
  engineProfiles,
  promptsMatrix,
} from '../metrics/breakdowns.ts';
import { perception } from '../metrics/perception.ts';
import { pipeline, visibility, volatility } from '../metrics/queries.ts';
import { sources } from '../metrics/sources.ts';
import { createZoneResolver } from '../zones.ts';
import { createBoundedCache } from './cache.ts';
import { storableDays } from './days.ts';

const Id = z.coerce.number().int().positive();
const ParamsSchema = z.object({ id: Id });
const BrandParamsSchema = z.object({ id: Id, brandId: Id });

// The contract's query strings, without the days PostgreSQL cannot hold.
const RangeSchema = MetricsQuerySchema.extend(storableDays);
const SourcesRangeSchema = SourcesQuerySchema.extend(storableDays);

/** How long a computed response is served again, here and by a browser. */
export const METRICS_CACHE_SECONDS = 300;

/**
 * How many responses are kept in memory. A body can be hundreds of kilobytes
 * and the service has 512 MiB. Without a date range the dashboard needs one
 * entry per route and per time zone of its readers, and two more per brand
 * page.
 */
export const METRICS_CACHE_ENTRIES = 100;

/** The routes that take a project and a date range and nothing else. */
const METRICS = {
  visibility,
  volatility,
  pipeline,
  prompts: promptsMatrix,
  engines: engineProfiles,
  comentions: coMentions,
  perception,
} as const;

export function metricsRoutes(
  app: FastifyInstance,
  db: Database,
  opts: { cacheSeconds?: number } = {},
): void {
  const cacheSeconds = opts.cacheSeconds ?? METRICS_CACHE_SECONDS;
  // In memory, per instance: the API runs on one instance. One entry per
  // metric, project, brand, and date range. A caller chooses the range, so
  // the number of entries is bounded: the oldest one makes room.
  const cache = createBoundedCache<unknown>({
    maxEntries: METRICS_CACHE_ENTRIES,
    ttlMs: cacheSeconds * 1000,
  });
  const zoneFor = createZoneResolver(db);

  /** The query with `tz` as PostgreSQL names the zone, always set. */
  async function inZone<T extends { tz?: string | undefined }>(
    query: T,
  ): Promise<T & { tz: string }> {
    return { ...query, tz: await zoneFor(query.tz) };
  }

  /** The part of a cache key that the date range and its zone make. */
  const rangeKey = (query: { from?: string; to?: string; tz: string }) =>
    `${query.from ?? ''}|${query.to ?? ''}|${query.tz}`;

  /**
   * Serves `key` from memory while it is fresh. Otherwise checks that the
   * project exists and computes the body; a body of null means that what the
   * request names beside the project does not exist, and `missing` says what.
   * Only a body gets the public cache header: an error is sent with `no-store`.
   */
  async function cached(
    reply: FastifyReply,
    key: string,
    projectId: number,
    compute: () => Promise<unknown>,
    missing = '',
  ): Promise<unknown> {
    const cacheable = () =>
      void reply.header('cache-control', `public, max-age=${cacheSeconds}`);
    const hit = cache.get(key);
    if (hit !== undefined) {
      cacheable();
      return hit;
    }

    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.id, projectId));
    if (!project) {
      throw new HttpError('not_found', `No project has id ${projectId}.`);
    }
    const body = await compute();
    if (body === null) throw new HttpError('not_found', missing);
    cache.set(key, body);
    cacheable();
    return body;
  }

  for (const [name, compute] of Object.entries(METRICS)) {
    app.get(`/projects/:id/metrics/${name}`, async (request, reply) => {
      const { id } = validate(ParamsSchema, request.params, 'project id');
      const query = await inZone(
        validate(RangeSchema, request.query, 'query string'),
      );
      const key = `${name}|${id}|${rangeKey(query)}`;
      return cached(reply, key, id, () => compute(db, id, query));
    });
  }

  app.get('/projects/:id/metrics/sources', async (request, reply) => {
    const { id } = validate(ParamsSchema, request.params, 'project id');
    const query = await inZone(
      validate(SourcesRangeSchema, request.query, 'query string'),
    );
    const key = `sources|${id}|${rangeKey(query)}|${query.brandId ?? ''}`;
    return cached(
      reply,
      key,
      id,
      () => sources(db, id, query),
      `Project ${id} has no brand with id ${query.brandId}.`,
    );
  });

  app.get('/projects/:id/metrics/brands/:brandId', async (request, reply) => {
    const { id, brandId } = validate(
      BrandParamsSchema,
      request.params,
      'project id or brand id',
    );
    const query = await inZone(
      validate(RangeSchema, request.query, 'query string'),
    );
    const key = `brand|${id}|${brandId}|${rangeKey(query)}`;
    return cached(
      reply,
      key,
      id,
      () => brandDetail(db, id, brandId, query),
      `Project ${id} has no brand with id ${brandId}.`,
    );
  });
}
