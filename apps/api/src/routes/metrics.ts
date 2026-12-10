// The three metrics routes, with the bodies contracts/metrics.ts describes:
//
//   GET /projects/:id/metrics/visibility
//   GET /projects/:id/metrics/volatility
//   GET /projects/:id/metrics/pipeline
//
// Each takes `from` and `to`, two inclusive UTC days. Public and read-only.

import { MetricsQuerySchema } from '@tracker/core';
import { projects, type Database } from '@tracker/db';
import { eq } from 'drizzle-orm';
import type { FastifyInstance } from 'fastify';
import * as z from 'zod';
import { HttpError, validate } from '../errors.ts';
import { pipeline, visibility, volatility } from '../metrics/queries.ts';

const ParamsSchema = z.object({ id: z.coerce.number().int().positive() });

/** How long a computed response is served again, here and by a browser. */
export const METRICS_CACHE_SECONDS = 300;

const METRICS = { visibility, volatility, pipeline } as const;

export function metricsRoutes(
  app: FastifyInstance,
  db: Database,
  opts: { cacheSeconds?: number } = {},
): void {
  const cacheSeconds = opts.cacheSeconds ?? METRICS_CACHE_SECONDS;
  // In memory, per instance: the API runs on one instance. One entry per
  // metric, project, and date range, so it stays small.
  const cache = new Map<string, { until: number; body: unknown }>();

  for (const [name, compute] of Object.entries(METRICS)) {
    app.get(`/projects/:id/metrics/${name}`, async (request, reply) => {
      const { id } = validate(ParamsSchema, request.params, 'project id');
      const query = validate(MetricsQuerySchema, request.query, 'query string');
      void reply.header('cache-control', `public, max-age=${cacheSeconds}`);

      const key = `${name}|${id}|${query.from ?? ''}|${query.to ?? ''}`;
      const cached = cache.get(key);
      if (cached && cached.until > Date.now()) return cached.body;

      const [project] = await db
        .select({ id: projects.id })
        .from(projects)
        .where(eq(projects.id, id));
      if (!project) {
        throw new HttpError('not_found', `No project has id ${id}.`);
      }
      const body = await compute(db, id, query);
      cache.set(key, { until: Date.now() + cacheSeconds * 1000, body });
      return body;
    });
  }
}
