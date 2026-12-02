import Fastify, { type FastifyInstance } from 'fastify';

/**
 * Builds the worker server without starting it, so a test can call it with
 * `app.inject()` and no open port. It has no routes yet.
 */
export function buildApp(opts: { logger?: boolean } = {}): FastifyInstance {
  // Fastify logs with pino, as JSON.
  return Fastify({ logger: opts.logger ?? false });
}
