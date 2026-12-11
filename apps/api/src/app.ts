import rateLimit from '@fastify/rate-limit';
import type { Database } from '@tracker/db';
import Fastify, { type FastifyInstance } from 'fastify';
import { badUrlReply, notFoundBody, registerErrorHandlers } from './errors.ts';
import { metricsRoutes } from './routes/metrics.ts';
import { projectRoutes } from './routes/projects.ts';
import { responseRoutes } from './routes/responses.ts';

/** Requests per minute that one client may make, on every route but /health. */
export const RATE_LIMIT_PER_MINUTE = 120;

export interface AppOptions {
  db: Database;
  logger?: boolean;
  /** The value write routes expect in `x-admin-key`. Unset, they refuse every call. */
  adminKey?: string;
  rateLimitPerMinute?: number;
  /** How long a metrics response is served from memory. Tests set 0. */
  metricsCacheSeconds?: number;
}

/**
 * Builds the API server without starting it, so a test can call it with
 * `app.inject()` and no open port.
 */
export async function buildApp(opts: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    // Fastify logs with pino, as JSON.
    logger: opts.logger ?? false,
    // On Cloud Run, Google's front end adds the caller's address as the last
    // X-Forwarded-For entry. Trusting the immediate peer (hop 0), and no
    // further, makes that entry `request.ip`: a caller can add entries in
    // front of it but cannot replace it. This is safe only because nothing
    // but Google's front end can reach a Cloud Run container. Fastify no
    // longer accepts a plain hop count, for that reason.
    trustProxy: (_address, hop) => hop === 0,
    frameworkErrors: badUrlReply,
  });
  registerErrorHandlers(app);

  // In memory, per instance. The API runs on one instance (infra/setup.sh).
  await app.register(rateLimit, {
    max: opts.rateLimitPerMinute ?? RATE_LIMIT_PER_MINUTE,
    timeWindow: '1 minute',
  });
  app.setNotFoundHandler({ preHandler: app.rateLimit() }, (request, reply) =>
    reply
      .code(404)
      .header('cache-control', 'no-store')
      .send(notFoundBody(request.method, request.url)),
  );

  // Liveness only: it answers while the process runs and does not touch the
  // database. Not /healthz: Cloud Run reserves some paths that end in "z".
  app.get('/health', { config: { rateLimit: false } }, async () => ({
    status: 'ok',
  }));
  projectRoutes(app, opts.db);
  responseRoutes(app, opts.db);
  metricsRoutes(app, opts.db, { cacheSeconds: opts.metricsCacheSeconds });

  return app;
}
