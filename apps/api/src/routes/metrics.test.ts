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
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';
import {
  DAY_TWO,
  seedMetricsFixture,
  type Fixture,
} from '../metrics/testing.ts';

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
});
