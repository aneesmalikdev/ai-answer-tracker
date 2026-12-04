import { ApiErrorSchema } from '@tracker/core';
import { createDb } from '@tracker/db';
import type { FastifyInstance } from 'fastify';
import { afterAll, afterEach, describe, expect, it } from 'vitest';
import * as z from 'zod';
import { requireAdminKey } from './admin.ts';
import { buildApp, type AppOptions } from './app.ts';
import { HttpError, validate } from './errors.ts';

// These tests never query the database. The pool connects only on a first
// query, so it opens no connection here.
const { db, pool } = createDb();
afterAll(() => pool.end());

let app: FastifyInstance;
afterEach(() => app.close());

/** The app with test routes added: each fails in its own way. */
async function appWithProbes(opts: Omit<AppOptions, 'db'> = {}) {
  app = await buildApp({ db, ...opts });
  app.get('/probe', async () => ({ ok: true }));
  app.get('/probe/missing', async () => {
    throw new HttpError('not_found', 'No probe has id 9.');
  });
  app.get('/probe/query', async (request) => {
    validate(z.object({ n: z.coerce.number().int() }), request.query, 'query');
    return { ok: true };
  });
  app.post('/probe/body', async () => ({ ok: true }));
  app.get('/probe/bug', async () => {
    throw new Error('connect ECONNREFUSED 10.0.0.5:5432 password=hunter2');
  });
  app.post(
    '/probe/write',
    { preHandler: requireAdminKey(opts.adminKey) },
    async () => ({ ok: true }),
  );
  return app;
}

describe('the API', () => {
  it('answers /health without limit', async () => {
    await appWithProbes({ rateLimitPerMinute: 1 });

    for (let i = 0; i < 3; i++) {
      const response = await app.inject({ method: 'GET', url: '/health' });
      expect(response.statusCode).toBe(200);
      expect(response.json()).toEqual({ status: 'ok' });
    }
  });

  it('answers an unknown route with the error body', async () => {
    await appWithProbes();
    const response = await app.inject({ method: 'GET', url: '/nothing?x=1' });

    expect(response.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(response.json())).toEqual({
      error: {
        code: 'not_found',
        message: 'No route matches GET /nothing.',
      },
    });
  });

  it('sends a thrown HttpError with the status for its code', async () => {
    await appWithProbes();
    const response = await app.inject({ method: 'GET', url: '/probe/missing' });

    expect(response.statusCode).toBe(404);
    expect(response.json()).toEqual({
      error: { code: 'not_found', message: 'No probe has id 9.' },
    });
  });

  it('lists every invalid value in a 400', async () => {
    await appWithProbes();
    const response = await app.inject({
      method: 'GET',
      url: '/probe/query?n=abc',
    });

    expect(response.statusCode).toBe(400);
    const body = ApiErrorSchema.parse(response.json());
    expect(body.error).toMatchObject({
      code: 'bad_request',
      message: 'The query is not valid.',
      issues: [{ path: 'n' }],
    });
  });

  it("turns Fastify's own request errors into bad_request", async () => {
    await appWithProbes();
    const response = await app.inject({
      method: 'POST',
      url: '/probe/body',
      headers: { 'content-type': 'application/json' },
      payload: '{not json',
    });

    expect(response.statusCode).toBe(400);
    expect(response.json().error.code).toBe('bad_request');
  });

  it('hides the details of an unexpected error', async () => {
    await appWithProbes();
    const response = await app.inject({ method: 'GET', url: '/probe/bug' });

    expect(response.statusCode).toBe(500);
    expect(response.json()).toEqual({
      error: {
        code: 'internal',
        message: 'Something went wrong on the server.',
      },
    });
    expect(response.body).not.toContain('hunter2');
  });

  it('limits each client separately, by its forwarded address', async () => {
    await appWithProbes({ rateLimitPerMinute: 2 });
    const from = (ip: string) =>
      app.inject({
        method: 'GET',
        url: '/probe',
        headers: { 'x-forwarded-for': ip },
      });

    expect((await from('203.0.113.1')).statusCode).toBe(200);
    expect((await from('203.0.113.1')).statusCode).toBe(200);
    const limited = await from('203.0.113.1');
    expect(limited.statusCode).toBe(429);
    expect(limited.headers['retry-after']).toBeDefined();
    expect(limited.json().error.code).toBe('rate_limited');

    expect((await from('203.0.113.2')).statusCode).toBe(200);
  });

  it('ignores X-Forwarded-For entries a caller adds in front', async () => {
    await appWithProbes({ rateLimitPerMinute: 1 });
    const from = (forwardedFor: string) =>
      app.inject({
        method: 'GET',
        url: '/probe',
        headers: { 'x-forwarded-for': forwardedFor },
      });

    expect((await from('203.0.113.1')).statusCode).toBe(200);
    // The last entry is the one Google's front end adds.
    expect((await from('198.51.100.7, 203.0.113.1')).statusCode).toBe(429);
  });

  it('counts unknown routes against the limit too', async () => {
    await appWithProbes({ rateLimitPerMinute: 1 });
    await app.inject({ method: 'GET', url: '/nothing' });

    const response = await app.inject({ method: 'GET', url: '/nothing' });
    expect(response.statusCode).toBe(429);
  });
});

describe('the admin key', () => {
  const write = (headers: Record<string, string> = {}) =>
    app.inject({ method: 'POST', url: '/probe/write', headers });

  it('lets a write through with the right key', async () => {
    await appWithProbes({ adminKey: 'right-key' });

    expect((await write({ 'x-admin-key': 'right-key' })).statusCode).toBe(200);
  });

  it('refuses a missing or wrong key', async () => {
    await appWithProbes({ adminKey: 'right-key' });

    for (const response of [
      await write(),
      await write({ 'x-admin-key': 'wrong-key' }),
      await write({ 'x-admin-key': 'right-key-and-more' }),
    ]) {
      expect(response.statusCode).toBe(401);
      expect(response.json().error.code).toBe('unauthorized');
    }
  });

  it('refuses every write when no key is configured', async () => {
    await appWithProbes();

    expect((await write({ 'x-admin-key': '' })).statusCode).toBe(401);
    expect((await write({ 'x-admin-key': 'anything' })).statusCode).toBe(401);
  });
});
