// The routes added after the first three. The numbers themselves are tested
// in metrics/breakdowns.test.ts and metrics/sources.test.ts; here it is the
// route: the body matches its contract, the query string and the path
// parameters are read, and what does not exist is a 404.

import {
  ApiErrorSchema,
  BrandDetailResponseSchema,
  CoMentionsResponseSchema,
  EnginesResponseSchema,
  PromptsResponseSchema,
  SourcesResponseSchema,
  VisibilityResponseSchema,
} from '@tracker/core';
import type { Database } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import {
  DAY_ONE,
  DAY_TWO,
  seedMetricsFixture,
  type Fixture,
} from '../metrics/testing.ts';
import { METRICS_CACHE_ENTRIES } from './metrics.ts';

let t: TestDatabase;
let app: FastifyInstance;
let f: Fixture;
let base: string;

beforeAll(async () => {
  t = await createTestDatabase();
  f = await seedMetricsFixture(t.db);
  app = await buildApp({ db: t.db, metricsCacheSeconds: 0 });
  base = `/projects/${f.projectId}/metrics`;
});
afterAll(async () => {
  await app.close();
  await t.drop();
});

const get = (path: string) => app.inject({ method: 'GET', url: path });

describe('the metrics routes', () => {
  it('answers each route with the body of its contract', async () => {
    const visibility = VisibilityResponseSchema.parse(
      (await get(`${base}/visibility`)).json(),
    );
    const prompts = PromptsResponseSchema.parse(
      (await get(`${base}/prompts`)).json(),
    );
    const engines = EnginesResponseSchema.parse(
      (await get(`${base}/engines`)).json(),
    );
    const comentions = CoMentionsResponseSchema.parse(
      (await get(`${base}/comentions`)).json(),
    );
    const sources = SourcesResponseSchema.parse(
      (await get(`${base}/sources`)).json(),
    );
    const brand = BrandDetailResponseSchema.parse(
      (await get(`${base}/brands/${f.brand.alpha}`)).json(),
    );

    expect(visibility.brands[0]?.overall.shareOfVoice.n).toBe(17);
    expect(prompts.prompts).toHaveLength(2);
    expect(engines.agreement).toHaveLength(6);
    expect(comentions.pairs).toHaveLength(3);
    expect(sources.citations).toBe(8);
    expect(brand.brand.name).toBe('Alpha');
  });

  it('takes the date range from the query string', async () => {
    const range = `from=${DAY_TWO}&to=${DAY_TWO}`;

    const prompts = PromptsResponseSchema.parse(
      (await get(`${base}/prompts?${range}`)).json(),
    );
    const brand = BrandDetailResponseSchema.parse(
      (await get(`${base}/brands/${f.brand.alpha}?${range}`)).json(),
    );
    const sources = await get(`${base}/sources?${range}`);

    expect(prompts.prompts.map((p) => p.answers)).toEqual([1, 2]);
    expect(brand.byDay.map((d) => d.day)).toEqual([DAY_TWO]);
    expect(SourcesResponseSchema.parse(sources.json()).answers).toBe(3);
    expect(sources.headers['cache-control']).toBe('public, max-age=0');
  });

  it('counts the days in the time zone of the query string', async () => {
    // The runs are at 06:00 UTC, which is 22:00 the evening before in Los
    // Angeles. A zone's older name gives the same days as its current one.
    const days = async (tz: string) =>
      BrandDetailResponseSchema.parse(
        (
          await get(
            `${base}/brands/${f.brand.alpha}?tz=${encodeURIComponent(tz)}`,
          )
        ).json(),
      ).byDay.map((d) => d.day);

    expect(await days('America/Los_Angeles')).toEqual(['2026-12-07', DAY_ONE]);
    expect(await days('Asia/Calcutta')).toEqual([DAY_ONE, DAY_TWO]);
    expect(await days('Asia/Kolkata')).toEqual([DAY_ONE, DAY_TWO]);
  });

  it('answers 400 for a time zone it does not know', async () => {
    for (const tz of ['+04:00', 'Mars/Olympus_Mons']) {
      const response = await get(
        `${base}/visibility?tz=${encodeURIComponent(tz)}`,
      );
      expect(response.statusCode).toBe(400);
    }
  });

  it('narrows the sources to one brand', async () => {
    const response = await get(`${base}/sources?brandId=${f.brand.gamma}`);
    const body = SourcesResponseSchema.parse(response.json());

    expect(body.brand?.name).toBe('Gamma');
    expect(body.answers).toBe(5);
  });

  it('answers 404 for a project that does not exist', async () => {
    for (const name of ['prompts', 'engines', 'comentions', 'sources']) {
      const response = await get(`/projects/999999/metrics/${name}`);

      expect(response.statusCode).toBe(404);
      expect(ApiErrorSchema.parse(response.json()).error.code).toBe(
        'not_found',
      );
    }
    const brand = await get(`/projects/999999/metrics/brands/${f.brand.alpha}`);
    expect(brand.statusCode).toBe(404);
  });

  it('answers 404 for a brand the project does not have', async () => {
    const foreign = await get(`${base}/brands/${f.foreignBrandId}`);
    const missing = await get(`${base}/brands/999999`);
    const sources = await get(`${base}/sources?brandId=${f.foreignBrandId}`);

    for (const response of [foreign, missing, sources]) {
      expect(response.statusCode).toBe(404);
      expect(ApiErrorSchema.parse(response.json()).error.code).toBe(
        'not_found',
      );
    }
    expect(ApiErrorSchema.parse(foreign.json()).error.message).toBe(
      `Project ${f.projectId} has no brand with id ${f.foreignBrandId}.`,
    );
  });

  it('answers 400 for a value that is not valid', async () => {
    const responses = await Promise.all([
      get(`${base}/prompts?from=yesterday`),
      get(`${base}/sources?brandId=alpha`),
      get(`${base}/brands/alpha`),
    ]);

    for (const response of responses) {
      expect(response.statusCode).toBe(400);
      expect(ApiErrorSchema.parse(response.json()).error.code).toBe(
        'bad_request',
      );
    }
  });

  it('answers 400 for a day in the year 0000, which PostgreSQL does not have', async () => {
    const responses = await Promise.all([
      get(`${base}/visibility?from=0000-01-01`),
      get(`${base}/pipeline?to=0000-12-31`),
      get(`${base}/sources?from=0000-06-15`),
      get(`${base}/brands/${f.brand.alpha}?to=0000-01-01`),
    ]);

    for (const response of responses) {
      expect(response.statusCode).toBe(400);
      expect(ApiErrorSchema.parse(response.json()).error.code).toBe(
        'bad_request',
      );
    }
    expect(ApiErrorSchema.parse(responses[0]!.json()).error.issues).toEqual([
      { path: 'from', message: 'There is no year 0000.' },
    ]);

    // The first and the last day the date format allows.
    const edges = await get(`${base}/visibility?from=0001-01-01&to=9999-12-31`);
    expect(edges.statusCode).toBe(200);
    expect(VisibilityResponseSchema.parse(edges.json()).days).toHaveLength(2);
  });

  it('lets nobody keep an error', async () => {
    const responses = await Promise.all([
      // No such project, no such brand, a bad value, and no such route.
      get('/projects/999999/metrics/perception'),
      get(`${base}/brands/999999`),
      get(`${base}/sources?brandId=${f.foreignBrandId}`),
      get(`${base}/prompts?from=yesterday`),
      get(`${base}/nothing`),
    ]);

    expect(responses.map((response) => response.statusCode)).toEqual([
      404, 404, 404, 400, 404,
    ]);
    for (const response of responses) {
      expect(response.headers['cache-control']).toBe('no-store');
    }
  });

  it('answers a URL the router cannot read with the error body, and lets nobody keep it', async () => {
    for (const url of [
      '/responses/%E0%A4%A',
      '/projects/%zz/metrics/visibility',
    ]) {
      const response = await get(url);
      expect(response.statusCode).toBe(400);
      expect(response.headers['cache-control']).toBe('no-store');
      expect(ApiErrorSchema.parse(response.json()).error.code).toBe(
        'bad_request',
      );
    }
  });

  it('lets nobody keep the answer of a database that failed', async () => {
    const broken = await buildApp({
      db: {
        select() {
          throw new Error('The database is down.');
        },
      } as unknown as Database,
    });
    const response = await broken.inject({
      method: 'GET',
      url: `${base}/visibility`,
    });
    await broken.close();

    expect(response.statusCode).toBe(500);
    expect(response.headers['cache-control']).toBe('no-store');
  });
});

describe('the metrics cache', () => {
  it('keeps one entry per brand and per query', async () => {
    const cached = await buildApp({ db: t.db, metricsCacheSeconds: 300 });
    const body = async (path: string) =>
      (await cached.inject({ method: 'GET', url: path })).json();

    const alpha = BrandDetailResponseSchema.parse(
      await body(`${base}/brands/${f.brand.alpha}`),
    );
    const beta = BrandDetailResponseSchema.parse(
      await body(`${base}/brands/${f.brand.beta}`),
    );
    const all = SourcesResponseSchema.parse(await body(`${base}/sources`));
    const gamma = SourcesResponseSchema.parse(
      await body(`${base}/sources?brandId=${f.brand.gamma}`),
    );
    const again = BrandDetailResponseSchema.parse(
      await body(`${base}/brands/${f.brand.alpha}`),
    );
    await cached.close();

    expect(alpha.brand.name).toBe('Alpha');
    expect(beta.brand.name).toBe('Beta');
    expect(all.answers).toBe(11);
    expect(gamma.answers).toBe(5);
    // Served from memory: the same body, computed once.
    expect(again.generatedAt).toBe(alpha.generatedAt);
  });

  it('holds a fixed number of entries, and drops the oldest for a new one', async () => {
    const cached = await buildApp({ db: t.db, metricsCacheSeconds: 300 });
    /** When the body for the range that ends `days` days into 2026 was computed. */
    const computedAt = async (days: number): Promise<string> => {
      const to = new Date(Date.UTC(2026, 0, 1 + days))
        .toISOString()
        .slice(0, 10);
      const response = await cached.inject({
        method: 'GET',
        url: `${base}/pipeline?to=${to}`,
      });
      return response.json().generatedAt;
    };

    const first = await computedAt(0);
    expect(await computedAt(0)).toBe(first);
    // As many other ranges as the cache holds: the first one has to go.
    let newest = '';
    for (let days = 1; days <= METRICS_CACHE_ENTRIES; days++) {
      newest = await computedAt(days);
    }
    const firstAgain = await computedAt(0);
    const newestAgain = await computedAt(METRICS_CACHE_ENTRIES);
    await cached.close();

    expect(firstAgain).not.toBe(first);
    expect(newestAgain).toBe(newest);
  });
});
