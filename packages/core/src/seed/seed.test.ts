import { readFile } from 'node:fs/promises';
import {
  brands,
  citations,
  engines,
  ignoredProducts,
  mentions,
  prompts,
  projects,
  promotions,
  responses,
  runs,
} from '@tracker/db';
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

  /** Stores one answer of the project with a mention of each brand. */
  async function answerNaming(
    projectId: number,
    brandIds: number[],
  ): Promise<number> {
    await seedEngines(t.db, engineFile);
    const [prompt] = await t.db
      .select({ id: prompts.id })
      .from(prompts)
      .where(eq(prompts.projectId, projectId));
    const [run] = await t.db
      .insert(runs)
      .values({
        projectId,
        slot: new Date('2026-12-10T12:00:00Z'),
        trigger: 'schedule',
        status: 'done',
        samplesPerPrompt: 1,
      })
      .returning({ id: runs.id });
    const [answer] = await t.db
      .insert(responses)
      .values({
        runId: run!.id,
        promptId: prompt!.id,
        engineId: 'openai',
        sampleNo: 1,
        status: 'ok',
      })
      .returning({ id: responses.id });
    await t.db.insert(mentions).values(
      brandIds.map((brandId, index) => ({
        responseId: answer!.id,
        brandId,
        position: index + 1,
        firstOffset: index * 10,
        occurrences: 1,
        snippet: 'A sentence.',
        parserVersion: 1,
      })),
    );
    return answer!.id;
  }

  it('creates the project, its brands, and its prompts', async () => {
    const result = await seedProject(t.db, project);

    expect(result).toEqual({
      projectId: 1,
      brands: 2,
      newPrompts: 2,
      changedBrandIds: [],
      renamedBrands: [],
      removedBrands: 0,
      ignoredProducts: 0,
    });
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

    expect(again).toEqual({
      projectId: 1,
      brands: 2,
      newPrompts: 0,
      changedBrandIds: [],
      renamedBrands: [],
      removedBrands: 0,
      ignoredProducts: 0,
    });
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

  it('with prune, deletes the brands the file no longer lists, and their mentions', async () => {
    const { projectId } = await seedProject(t.db, project);
    // Another project's brand has the same name as the one to be removed.
    const other = await seedProject(t.db, {
      project: { slug: 'other', name: 'Other' },
      brands: [
        { name: 'Globex', aliases: [], domain: null, case_sensitive: false },
      ],
      prompts: [],
    });
    const byName = Object.fromEntries(
      (
        await t.db
          .select({ id: brands.id, name: brands.name })
          .from(brands)
          .where(eq(brands.projectId, projectId))
      ).map((brand) => [brand.name, brand.id]),
    );
    const answerId = await answerNaming(projectId, [
      byName.Acme!,
      byName.Globex!,
    ]);
    await t.db.insert(citations).values({
      responseId: answerId,
      position: 1,
      url: 'https://globex.example/pricing',
      domain: 'globex.example',
      brandId: byName.Globex!,
    });

    const result = await seedProject(
      t.db,
      { ...project, brands: [project.brands[0]!] },
      { prune: true },
    );

    expect(result).toMatchObject({ brands: 1, removedBrands: 1 });
    expect(
      await t.db
        .select({ name: brands.name, projectId: brands.projectId })
        .from(brands)
        .orderBy(brands.id),
    ).toEqual([
      { name: 'Acme', projectId },
      { name: 'Globex', projectId: other.projectId },
    ]);
    expect(
      await t.db.select({ brandId: mentions.brandId }).from(mentions),
    ).toEqual([{ brandId: byName.Acme }]);
    // The source is still cited; it just belongs to no tracked brand now.
    expect(
      await t.db
        .select({ domain: citations.domain, brandId: citations.brandId })
        .from(citations),
    ).toEqual([{ domain: 'globex.example', brandId: null }]);
  });

  it('makes the ignored products exactly the list of the file', async () => {
    const first = await seedProject(t.db, {
      ...project,
      ignored_products: [{ name: 'ChatGPT' }, { name: 'Search Console' }],
    });
    expect(first.ignoredProducts).toBe(2);

    // One entry is respelt, one is gone, one is new.
    await seedProject(t.db, {
      ...project,
      ignored_products: [{ name: 'Chat GPT' }, { name: 'Gemini' }],
    });
    expect(
      await t.db
        .select({ name: ignoredProducts.name, key: ignoredProducts.nameKey })
        .from(ignoredProducts)
        .orderBy(ignoredProducts.nameKey),
    ).toEqual([
      { name: 'Chat GPT', key: 'chatgpt' },
      { name: 'Gemini', key: 'gemini' },
    ]);

    // A file without the list ignores nothing.
    const last = await seedProject(t.db, project);
    expect(last.ignoredProducts).toBe(0);
    expect(await t.db.$count(ignoredProducts)).toBe(0);
  });

  /** Adds a brand as the promotion step does. */
  async function promoted(
    projectId: number,
    name: string,
    values: { aliases?: string[]; caseSensitive?: boolean } = {},
  ): Promise<number> {
    const [brand] = await t.db
      .insert(brands)
      .values({ projectId, name, ...values })
      .returning({ id: brands.id });
    await t.db
      .insert(promotions)
      .values({ brandId: brand!.id, answers: 12, sample: 320 });
    return brand!.id;
  }
  const names = async () =>
    (
      await t.db.select({ name: brands.name }).from(brands).orderBy(brands.id)
    ).map((brand) => brand.name);

  it('keeps a promoted brand the file does not mention, also with prune', async () => {
    const { projectId } = await seedProject(t.db, project);
    await promoted(projectId, 'Beamtrace');

    const result = await seedProject(t.db, project, { prune: true });

    expect(result.removedBrands).toBe(0);
    expect(await names()).toEqual(['Acme', 'Globex', 'Beamtrace']);
    expect(await t.db.$count(promotions)).toBe(1);
  });

  it('takes over a promoted brand that the file lists', async () => {
    const { projectId } = await seedProject(t.db, project);
    const id = await promoted(projectId, 'Beamtrace');

    const takeover = await seedProject(t.db, {
      ...project,
      brands: [
        ...project.brands,
        {
          name: 'Beamtrace',
          aliases: ['Beam Trace'],
          domain: 'beamtrace.example',
          case_sensitive: false,
        },
      ],
    });

    // Its stored answers know nothing of the alias and the domain yet.
    expect(takeover).toMatchObject({
      changedBrandIds: [id],
      renamedBrands: [],
    });

    // The same row, with the file's values, and no longer a promotion: a
    // later prune treats it like every brand a person added.
    expect(
      await t.db.select().from(brands).where(eq(brands.id, id)),
    ).toMatchObject([
      {
        name: 'Beamtrace',
        aliases: ['Beam Trace'],
        domain: 'beamtrace.example',
      },
    ]);
    expect(await t.db.$count(promotions)).toBe(0);
    const result = await seedProject(t.db, project, { prune: true });
    expect(result.removedBrands).toBe(1);
    expect(await names()).toEqual(['Acme', 'Globex']);
  });

  it.each([
    // The same name key, with the promoted spelling kept as an alias.
    {
      was: 'Rank Prompt',
      values: { aliases: ['RankPrompt'] },
      listed: 'RankPrompt',
    },
    // Other capitals, on a brand matched with its capitals.
    {
      was: 'Promptmonitor',
      values: { aliases: ['PromptMonitor'], caseSensitive: true },
      listed: 'PromptMonitor',
    },
    // The promoted name sits inside the listed one, in other capitals.
    { was: 'Goodie', values: { caseSensitive: true }, listed: 'GOODIE AI' },
    // The listed name sits inside the promoted one.
    { was: 'Beamtrace Insights', values: {}, listed: 'Beamtrace' },
  ])(
    'renames the promoted "$was" when the file lists it as "$listed"',
    async ({ was, values, listed }) => {
      const { projectId } = await seedProject(t.db, project);
      const id = await promoted(projectId, was, values);
      const answerId = await answerNaming(projectId, [id]);

      const result = await seedProject(t.db, {
        ...project,
        brands: [
          ...project.brands,
          {
            name: listed,
            aliases: [],
            domain: 'listed.example',
            case_sensitive: false,
          },
        ],
      });

      // One brand, not two: the same row under the file's name and values.
      expect(result).toMatchObject({
        changedBrandIds: [id],
        renamedBrands: [{ from: was, to: listed }],
        removedBrands: 0,
      });
      expect(await names()).toEqual(['Acme', 'Globex', listed]);
      expect(
        await t.db.select().from(brands).where(eq(brands.id, id)),
      ).toMatchObject([
        {
          name: listed,
          aliases: [],
          domain: 'listed.example',
          caseSensitive: false,
        },
      ]);
      expect(await t.db.$count(promotions)).toBe(0);
      // The mention it had is still its mention.
      expect(
        await t.db
          .select({
            responseId: mentions.responseId,
            brandId: mentions.brandId,
          })
          .from(mentions),
      ).toEqual([{ responseId: answerId, brandId: id }]);

      // A second run finds one listed brand and nothing to change.
      const again = await seedProject(t.db, {
        ...project,
        brands: [
          ...project.brands,
          {
            name: listed,
            aliases: [],
            domain: 'listed.example',
            case_sensitive: false,
          },
        ],
      });
      expect(again).toMatchObject({ changedBrandIds: [], renamedBrands: [] });
    },
  );

  it('refuses a promoted brand that shares words with a brand that exists', async () => {
    const { projectId } = await seedProject(t.db, project);
    // "Acme AI" is an alias of the listed "Acme", which has its own row, so
    // a rename is not possible.
    await promoted(projectId, 'Acme AI Watcher');
    const file = {
      ...project,
      project: { ...project.project, name: 'Renamed' },
    };

    await expect(seedProject(t.db, file)).rejects.toThrow(
      'The promoted brand "Acme AI Watcher" and the listed brand "Acme" match the same words',
    );
    // Nothing of the file was written.
    expect(await t.db.select({ name: projects.name }).from(projects)).toEqual([
      { name: 'Test project' },
    ]);
    expect(await names()).toEqual(['Acme', 'Globex', 'Acme AI Watcher']);

    // With prune the promoted brand goes, and the seed is stored.
    const result = await seedProject(t.db, file, { prune: true });
    expect(result).toMatchObject({ removedBrands: 1, renamedBrands: [] });
    expect(await names()).toEqual(['Acme', 'Globex']);
  });

  it('refuses a promoted brand that shares words with two listed brands', async () => {
    const { projectId } = await seedProject(t.db, project);
    await promoted(projectId, 'Rank Prompt');
    const file = {
      ...project,
      brands: [
        ...project.brands,
        { name: 'Rank', aliases: [], domain: null, case_sensitive: true },
        { name: 'Prompt', aliases: [], domain: null, case_sensitive: true },
      ],
    };

    // It cannot become both, so the message names all three.
    await expect(seedProject(t.db, file)).rejects.toThrow(
      'The promoted brand "Rank Prompt" and the listed brands "Rank", "Prompt" match the same words',
    );
    expect(await names()).toEqual(['Acme', 'Globex', 'Rank Prompt']);

    const result = await seedProject(t.db, file, { prune: true });
    expect(result).toMatchObject({ removedBrands: 1, renamedBrands: [] });
    expect(await names()).toEqual(['Acme', 'Globex', 'Rank', 'Prompt']);
  });

  it('renames one of two promoted brands that share words with one listed brand', async () => {
    const { projectId } = await seedProject(t.db, project);
    const first = await promoted(projectId, 'Rank Prompt');
    await promoted(projectId, 'RankPrompt Pro');
    const file = {
      ...project,
      brands: [
        ...project.brands,
        {
          name: 'RankPrompt',
          aliases: [],
          domain: null,
          case_sensitive: false,
        },
      ],
    };

    // The older one would take the name; the other would still count
    // "RankPrompt Pro" a second time.
    await expect(seedProject(t.db, file)).rejects.toThrow(
      'The promoted brand "RankPrompt Pro" and the listed brand "RankPrompt" match the same words',
    );
    expect(await names()).toEqual([
      'Acme',
      'Globex',
      'Rank Prompt',
      'RankPrompt Pro',
    ]);

    const result = await seedProject(t.db, file, { prune: true });
    expect(result).toMatchObject({
      changedBrandIds: [first],
      renamedBrands: [{ from: 'Rank Prompt', to: 'RankPrompt' }],
      removedBrands: 1,
    });
    expect(await names()).toEqual(['Acme', 'Globex', 'RankPrompt']);
    expect(await t.db.$count(promotions)).toBe(0);
  });

  it('with prune, deletes a promoted brand the file ignores or covers', async () => {
    const { projectId } = await seedProject(t.db, project);
    await promoted(projectId, 'Google Gemini');
    await promoted(projectId, 'Acme AI Watcher');
    await promoted(projectId, 'Beamtrace');
    // The ignore entry is spaced differently: the same name key.
    await promoted(projectId, 'SearchGPT', { caseSensitive: true });
    // "Globex" is matched with its capitals; a product is one in any.
    await promoted(projectId, 'globex.io');
    const file = {
      ...project,
      ignored_products: [{ name: 'gemini' }, { name: 'Search GPT' }],
    };

    // Without prune an ignored promoted brand stays. (One that shares words
    // with a listed brand stops the seed: see the tests above.)
    const ignoredOnly = { ...file, brands: [] };
    expect((await seedProject(t.db, ignoredOnly)).removedBrands).toBe(0);
    expect(await t.db.$count(brands)).toBe(7);

    // "Gemini" and "Search GPT" are ignored, "Acme AI" is an alias of a
    // listed brand, and "Globex" is a listed brand.
    const result = await seedProject(t.db, file, { prune: true });

    expect(result.removedBrands).toBe(4);
    expect(await names()).toEqual(['Acme', 'Globex', 'Beamtrace']);
    expect(await t.db.$count(promotions)).toBe(1);
  });

  it('reports the brands the file matches differently now', async () => {
    await seedProject(t.db, project);
    const ids = Object.fromEntries(
      (
        await t.db.select({ id: brands.id, name: brands.name }).from(brands)
      ).map((brand) => [brand.name, brand.id]),
    );
    const [acme, globex] = project.brands as [
      SeedProjectFile['brands'][number],
      SeedProjectFile['brands'][number],
    ];
    const seedWith = async (list: SeedProjectFile['brands']) =>
      (await seedProject(t.db, { ...project, brands: list })).changedBrandIds;

    // The same values, with the aliases in another order, and a new brand.
    expect(
      await seedWith([
        { ...acme, aliases: ['Acme AI', 'Acme Inc'] },
        globex,
        { name: 'Initech', aliases: [], domain: null, case_sensitive: false },
      ]),
    ).toEqual([ids.Acme]);
    expect(
      await seedWith([{ ...acme, aliases: ['Acme Inc', 'Acme AI'] }, globex]),
    ).toEqual([]);

    // An alias less, another domain, another case setting.
    expect(await seedWith([acme, globex])).toEqual([ids.Acme]);
    expect(await seedWith([{ ...acme, domain: 'acme.test' }, globex])).toEqual([
      ids.Acme,
    ]);
    expect(
      await seedWith([
        { ...acme, domain: null },
        { ...globex, case_sensitive: false },
      ]),
    ).toEqual([ids.Acme, ids.Globex]);
    // A brand the file leaves out is not changed.
    expect(await seedWith([{ ...globex, case_sensitive: false }])).toEqual([]);
  });

  it('keeps the creation time of a brand it updates', async () => {
    await seedProject(t.db, project);
    const times = () =>
      t.db
        .select({ name: brands.name, createdAt: brands.createdAt })
        .from(brands)
        .orderBy(brands.id);
    const before = await times();

    await seedProject(t.db, {
      ...project,
      brands: [
        { ...project.brands[0]!, aliases: ['Acme Inc'] },
        project.brands[1]!,
        { name: 'Initech', aliases: [], domain: null, case_sensitive: false },
      ],
    });

    const after = await times();
    // The two that existed keep their time; the new one is later.
    expect(after.slice(0, 2)).toEqual(before);
    expect(after[2]!.createdAt.getTime()).toBeGreaterThan(
      before[1]!.createdAt.getTime(),
    );
  });

  it('with prune and nothing left out, removes nothing', async () => {
    await seedProject(t.db, project);

    const result = await seedProject(t.db, project, { prune: true });

    expect(result.removedBrands).toBe(0);
    expect(await t.db.$count(brands)).toBe(2);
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
