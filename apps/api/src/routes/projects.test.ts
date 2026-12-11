import {
  ApiErrorSchema,
  BrandListSchema,
  ProjectListSchema,
  PromptListSchema,
} from '@tracker/core';
import { brands, projects, promotions, prompts } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import type { FastifyInstance } from 'fastify';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { buildApp } from '../app.ts';

let t: TestDatabase;
let app: FastifyInstance;
const project = { one: 0, empty: 0 };

beforeAll(async () => {
  t = await createTestDatabase();
  app = await buildApp({ db: t.db });

  const [one, empty] = await t.db
    .insert(projects)
    .values([
      { slug: 'one', name: 'One' },
      { slug: 'empty', name: 'Empty' },
    ])
    .returning();
  Object.assign(project, { one: one!.id, empty: empty!.id });

  await t.db.insert(brands).values([
    {
      projectId: project.one,
      name: 'Acme',
      aliases: ['Acme Inc'],
      domain: 'acme.example',
    },
    { projectId: project.one, name: 'Globex', caseSensitive: true },
  ]);
  await t.db.insert(prompts).values([
    { projectId: project.one, text: 'First?' },
    { projectId: project.one, text: 'Second?', active: false },
  ]);
});
afterAll(async () => {
  await app.close();
  await t.drop();
});

const get = (path: string) => app.inject({ method: 'GET', url: path });

describe('GET /projects', () => {
  it('lists every project, oldest first', async () => {
    const body = ProjectListSchema.parse((await get('/projects')).json());

    expect(body.items.map((item) => item.slug)).toEqual(['one', 'empty']);
  });
});

describe('GET /projects/:id/brands', () => {
  it('lists the brands of the project in the order they were added', async () => {
    const response = await get(`/projects/${project.one}/brands`);
    const body = BrandListSchema.parse(response.json());

    expect(
      body.items.map((item) => [
        item.name,
        item.aliases,
        item.domain,
        item.caseSensitive,
      ]),
    ).toEqual([
      ['Acme', ['Acme Inc'], 'acme.example', false],
      ['Globex', [], null, true],
    ]);
  });

  it('says which brands the tracker added itself, and what it saw', async () => {
    const before = BrandListSchema.parse(
      (await get(`/projects/${project.one}/brands`)).json(),
    );
    expect(before.items.map((item) => item.promotion)).toEqual([null, null]);

    const globex = before.items.find((item) => item.name === 'Globex')!;
    const promotedAt = new Date('2026-12-11T03:30:00Z');
    await t.db
      .insert(promotions)
      .values({ brandId: globex.id, answers: 12, sample: 320, promotedAt });
    try {
      const after = BrandListSchema.parse(
        (await get(`/projects/${project.one}/brands`)).json(),
      );
      expect(after.items.map((item) => [item.name, item.promotion])).toEqual([
        ['Acme', null],
        [
          'Globex',
          { promotedAt: promotedAt.toISOString(), answers: 12, sample: 320 },
        ],
      ]);
    } finally {
      await t.db.delete(promotions);
    }
  });

  it('answers an empty list for a project with no brands', async () => {
    const response = await get(`/projects/${project.empty}/brands`);

    expect(response.json()).toEqual({ items: [] });
  });

  it('answers 404 for a project that does not exist', async () => {
    const response = await get('/projects/999999/brands');

    expect(response.statusCode).toBe(404);
    expect(ApiErrorSchema.parse(response.json()).error.code).toBe('not_found');
  });
});

describe('GET /projects/:id/prompts', () => {
  it('lists every prompt, or only the active or inactive ones', async () => {
    const texts = async (query: string) =>
      PromptListSchema.parse(
        (await get(`/projects/${project.one}/prompts${query}`)).json(),
      ).items.map((item) => item.text);

    expect(await texts('')).toEqual(['First?', 'Second?']);
    expect(await texts('?active=true')).toEqual(['First?']);
    expect(await texts('?active=false')).toEqual(['Second?']);
  });

  it('answers 400 for an `active` that is not true or false', async () => {
    const response = await get(`/projects/${project.one}/prompts?active=yes`);

    expect(response.statusCode).toBe(400);
  });

  it('answers 404 for a project that does not exist', async () => {
    const response = await get('/projects/999999/prompts');

    expect(response.statusCode).toBe(404);
  });
});
