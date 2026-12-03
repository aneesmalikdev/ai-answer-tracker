import { readFile } from 'node:fs/promises';
import { brands, engines, prompts, projects } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { eq } from 'drizzle-orm';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  seedEngines,
  SeedEnginesFileSchema,
  seedProject,
  SeedProjectFileSchema,
  type SeedEnginesFile,
  type SeedProjectFile,
} from './seed.ts';

const seedDir = new URL('../../../../seed/', import.meta.url);
const readJson = async (name: string): Promise<unknown> =>
  JSON.parse(await readFile(new URL(name, seedDir), 'utf8'));

const project: SeedProjectFile = SeedProjectFileSchema.parse({
  project: { slug: 'test-project', name: 'Test project' },
  brands: [
    { name: 'Acme', aliases: ['Acme AI'], domain: 'acme.example' },
    { name: 'Globex', case_sensitive: true, note: 'An ordinary word.' },
  ],
  prompts: [{ text: 'Which tool is best?' }, { text: 'What do teams use?' }],
});

const engineFile: SeedEnginesFile = SeedEnginesFileSchema.parse({
  engines: [
    {
      id: 'openai',
      label: 'OpenAI API, web search on',
      model: 'model-a',
      web_search: true,
      enabled: true,
    },
  ],
});

describe('the committed seed files', () => {
  it('pass validation', async () => {
    const projectFile = SeedProjectFileSchema.parse(
      await readJson('demo-project.json'),
    );
    const enginesFile = SeedEnginesFileSchema.parse(
      await readJson('engines.json'),
    );

    expect(projectFile.prompts.length).toBeGreaterThan(0);
    expect(enginesFile.engines.map((engine) => engine.id).sort()).toEqual([
      'anthropic',
      'google',
      'openai',
      'perplexity',
    ]);
  });
});

describe('seeding', () => {
  let t: TestDatabase;
  beforeAll(async () => {
    t = await createTestDatabase();
  });
  beforeEach(() => t.reset());
  afterAll(() => t.drop());

  it('creates the project, its brands, and its prompts', async () => {
    const result = await seedProject(t.db, project);

    expect(result).toEqual({ projectId: 1, brands: 2, newPrompts: 2 });
    expect(
      await t.db
        .select({
          name: brands.name,
          aliases: brands.aliases,
          domain: brands.domain,
          caseSensitive: brands.caseSensitive,
        })
        .from(brands)
        .orderBy(brands.name),
    ).toEqual([
      {
        name: 'Acme',
        aliases: ['Acme AI'],
        domain: 'acme.example',
        caseSensitive: false,
      },
      { name: 'Globex', aliases: [], domain: null, caseSensitive: true },
    ]);
  });

  it('adds nothing when it runs a second time', async () => {
    await seedProject(t.db, project);
    const again = await seedProject(t.db, project);

    expect(again).toEqual({ projectId: 1, brands: 2, newPrompts: 0 });
    expect(await t.db.$count(projects)).toBe(1);
    expect(await t.db.$count(brands)).toBe(2);
    expect(await t.db.$count(prompts)).toBe(2);
  });

  it('updates brands and the project name, and leaves prompts alone', async () => {
    await seedProject(t.db, project);
    // Someone switched a prompt off through the API.
    await t.db
      .update(prompts)
      .set({ active: false })
      .where(eq(prompts.text, 'What do teams use?'));

    await seedProject(t.db, {
      ...project,
      project: { ...project.project, name: 'Renamed' },
      brands: [{ ...project.brands[0]!, aliases: ['Acme', 'ACME Inc'] }],
      prompts: [],
    });

    expect(await t.db.select({ name: projects.name }).from(projects)).toEqual([
      { name: 'Renamed' },
    ]);
    const [acme] = await t.db
      .select({ aliases: brands.aliases })
      .from(brands)
      .where(eq(brands.name, 'Acme'));
    expect(acme?.aliases).toEqual(['Acme', 'ACME Inc']);
    // A brand or prompt left out of the file is not deleted.
    expect(await t.db.$count(brands)).toBe(2);
    expect(
      await t.db
        .select({ text: prompts.text, active: prompts.active })
        .from(prompts)
        .orderBy(prompts.id),
    ).toEqual([
      { text: 'Which tool is best?', active: true },
      { text: 'What do teams use?', active: false },
    ]);
  });

  it('writes the engines and takes every value from the file', async () => {
    await seedEngines(t.db, engineFile);
    await seedEngines(t.db, {
      engines: [
        { ...engineFile.engines[0]!, model: 'model-b', enabled: false },
      ],
    });

    expect(await t.db.select().from(engines)).toEqual([
      {
        id: 'openai',
        label: 'OpenAI API, web search on',
        model: 'model-b',
        webSearch: true,
        enabled: false,
      },
    ]);
  });
});

describe('seed file validation', () => {
  const valid = {
    project: { slug: 'demo', name: 'Demo' },
    brands: [{ name: 'Acme', domain: 'acme.example' }],
    prompts: [{ text: 'Which tool is best?' }],
  };

  it('accepts a minimal file', () => {
    expect(SeedProjectFileSchema.safeParse(valid).success).toBe(true);
  });

  it.each([
    [
      'a misspelt key',
      { ...valid, brands: [{ name: 'Acme', case_sensitve: true }] },
    ],
    [
      'a domain with a scheme',
      { ...valid, brands: [{ name: 'Acme', domain: 'https://acme.example' }] },
    ],
    [
      'a domain with www.',
      { ...valid, brands: [{ name: 'Acme', domain: 'www.acme.example' }] },
    ],
    [
      'a domain in capitals',
      { ...valid, brands: [{ name: 'Acme', domain: 'Acme.example' }] },
    ],
    [
      'two brands with one name',
      { ...valid, brands: [{ name: 'Acme' }, { name: 'Acme' }] },
    ],
    [
      'two identical prompts',
      { ...valid, prompts: [{ text: 'Same?' }, { text: 'Same?' }] },
    ],
    ['an empty prompt', { ...valid, prompts: [{ text: '  ' }] }],
    [
      'a slug with spaces',
      { ...valid, project: { slug: 'my demo', name: 'Demo' } },
    ],
  ])('rejects %s', (_name, file) => {
    expect(SeedProjectFileSchema.safeParse(file).success).toBe(false);
  });

  it('rejects an engine id that is not one of the four', () => {
    const file = {
      engines: [{ ...engineFile.engines[0]!, id: 'fake' }],
    };

    expect(SeedEnginesFileSchema.safeParse(file).success).toBe(false);
  });
});
