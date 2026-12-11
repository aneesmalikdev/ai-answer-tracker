import {
  analyses,
  brands,
  citations,
  ignoredProducts,
  otherProducts,
  projects,
  promotions,
  responses,
  runs,
} from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { asc, eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { insertProject } from '../collector/testing.ts';
import { ANALYSIS_VERSION } from '../contracts/analysis.ts';
import { PARSER_VERSION } from '../contracts/parser.ts';
import { nameKey } from './check.ts';
import { promoteProducts, windowStanding } from './promote.ts';

let t: TestDatabase;
let projectId: number;
let promptId: number;
let runId: number;

const NOW = new Date('2026-12-11T03:30:00Z');
const now = () => NOW;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.drop());

/** A finished run of the project at `slot`. */
async function insertRun(slot: string, project = projectId): Promise<number> {
  const [run] = await t.db
    .insert(runs)
    .values({
      projectId: project,
      slot: new Date(slot),
      trigger: 'schedule',
      status: 'done',
      samplesPerPrompt: 5,
    })
    .returning({ id: runs.id });
  return run!.id;
}

beforeEach(async () => {
  await t.reset();
  const project = await insertProject(t.db, {
    promptCount: 1,
    engineIds: ['openai'],
  });
  projectId = project.projectId;
  promptId = project.promptIds[0]!;
  runId = await insertRun('2026-12-10T06:00:00Z');
  await t.db.insert(brands).values({ projectId, name: 'Acme' });
});

let nextSample = 1;
/**
 * Inserts `count` answers that the parser and the model stage have read,
 * each listing `products` as its untracked products. The answer's text names
 * them, unless `text` gives another one. `reading: 'failed'` stores a reading
 * that did not succeed.
 */
async function readAnswers(
  count: number,
  products: readonly string[] = [],
  opts: {
    run?: number;
    read?: boolean;
    reading?: 'done' | 'failed';
    text?: string;
  } = {},
): Promise<number[]> {
  if (count === 0) return [];
  // One statement for each table: a test stores hundreds of answers.
  const rows = await t.db
    .insert(responses)
    .values(
      Array.from({ length: count }, () => ({
        runId: opts.run ?? runId,
        promptId,
        engineId: 'openai',
        sampleNo: nextSample++,
        status: 'ok' as const,
        answerText: opts.text ?? `Acme, and also ${products.join(', ')}.`,
        citations: [],
        completedAt: NOW,
        parseStatus: 'parsed' as const,
        parserVersion: PARSER_VERSION,
        parsedAt: NOW,
      })),
    )
    .returning({ id: responses.id });
  const ids = rows.map((row) => row.id).sort((x, y) => x - y);
  if (opts.read === false) return ids;
  await t.db.insert(analyses).values(
    ids.map((id) => ({
      responseId: id,
      status: opts.reading ?? ('done' as const),
      analysisVersion: ANALYSIS_VERSION,
      provider: 'fake',
    })),
  );
  if (products.length > 0) {
    await t.db.insert(otherProducts).values(
      ids.flatMap((id) =>
        products.map((name, index) => ({
          responseId: id,
          position: index + 1,
          name,
          nameKey: nameKey(name),
        })),
      ),
    );
  }
  return ids;
}

const brandNames = async () =>
  (
    await t.db
      .select({ name: brands.name })
      .from(brands)
      .where(eq(brands.projectId, projectId))
      .orderBy(asc(brands.id))
  ).map((brand) => brand.name);

describe('promoteProducts', () => {
  it('adds a product that enough answers name, with what it saw', async () => {
    await readAnswers(12, ['Beamtrace.io']);
    await readAnswers(88);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result).toEqual({
      sample: 100,
      promoted: [
        {
          name: 'Beamtrace.io',
          aliases: [],
          caseSensitive: false,
          domain: null,
          answers: 12,
          listed: 12,
          sample: 100,
        },
      ],
      held: [],
      blocked: [],
    });
    const [brand] = await t.db
      .select()
      .from(brands)
      .where(eq(brands.name, 'Beamtrace.io'));
    expect(brand).toMatchObject({
      projectId,
      aliases: [],
      domain: null,
      caseSensitive: false,
    });
    expect(await t.db.select().from(promotions)).toEqual([
      { brandId: brand!.id, answers: 12, sample: 100, promotedAt: NOW },
    ]);
  });

  it('leaves a product under the share, or under the minimum of answers', async () => {
    // 10 of 400 answers is 2.5%: enough answers, too small a share.
    await readAnswers(10, ['Small Share']);
    await readAnswers(390);
    expect((await promoteProducts(t.db, projectId, { now })).promoted).toEqual(
      [],
    );

    // 9 of 20 answers is 45%: a large share of too few answers.
    await t.reset();
    const project = await insertProject(t.db, {
      promptCount: 1,
      engineIds: ['openai'],
    });
    projectId = project.projectId;
    promptId = project.promptIds[0]!;
    runId = await insertRun('2026-12-10T06:00:00Z');
    await readAnswers(9, ['Few Answers']);
    await readAnswers(11);
    const result = await promoteProducts(t.db, projectId, { now });
    expect(result.sample).toBe(20);
    expect(result.promoted).toEqual([]);
    expect(await brandNames()).toEqual([]);
  });

  it('counts only the read answers of this project in the window', async () => {
    const old = await insertRun('2026-11-20T06:00:00Z');
    const [other] = await t.db
      .insert(projects)
      .values({ slug: 'other', name: 'Other' })
      .returning({ id: projects.id });
    const otherRun = await insertRun('2026-12-10T06:00:00Z', other!.id);
    // Named often, but in an old run, in another project, in answers the
    // model stage has not read, and in answers it failed to read.
    await readAnswers(15, ['Old Tool'], { run: old });
    await readAnswers(15, ['Other Tool'], { run: otherRun });
    await readAnswers(15, ['Unread Tool'], { read: false });
    await readAnswers(15, ['Failed Tool'], { reading: 'failed' });
    await readAnswers(20);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result).toEqual({
      sample: 20,
      promoted: [],
      held: [],
      blocked: [],
    });
  });

  it('adds up the spellings of one product and keeps the others as aliases', async () => {
    await readAnswers(7, ['LLM Pulse']);
    await readAnswers(4, ['LLMPulse']);
    await readAnswers(2, ['llm pulse']);
    await readAnswers(7);

    const { promoted } = await promoteProducts(t.db, projectId, { now });

    // "llm pulse" differs from the name by case only, which the parser
    // matches anyway.
    expect(promoted).toMatchObject([
      { name: 'LLM Pulse', aliases: ['LLMPulse'], answers: 13, sample: 20 },
    ]);
  });

  it('matches a one-word name of letters with its capitals only', async () => {
    await readAnswers(10, ['Gauge', 'Brand24', 'Rank Prompt']);

    const { promoted } = await promoteProducts(t.db, projectId, { now });

    expect(
      promoted.map((product) => [product.name, product.caseSensitive]),
    ).toEqual([
      // All three are in 10 answers: the shorter name comes first.
      ['Gauge', true],
      ['Brand24', false],
      ['Rank Prompt', false],
    ]);
  });

  it('takes the site from the one cited domain that has the name', async () => {
    const [first] = await readAnswers(10, ['Keyword.com', 'Trakkr', 'Sitely']);
    await t.db.insert(citations).values([
      // The domain's key is the name's key.
      { responseId: first!, position: 1, url: 'u1', domain: 'keyword.com' },
      // The first label is the name.
      { responseId: first!, position: 2, url: 'u2', domain: 'trakkr.ai' },
      // Two domains fit: none is taken.
      { responseId: first!, position: 3, url: 'u3', domain: 'sitely.io' },
      { responseId: first!, position: 4, url: 'u4', domain: 'sitely.com' },
    ]);

    const { promoted } = await promoteProducts(t.db, projectId, { now });

    expect(promoted.map((product) => [product.name, product.domain])).toEqual([
      ['Sitely', null],
      ['Trakkr', 'trakkr.ai'],
      ['Keyword.com', 'keyword.com'],
    ]);
  });

  it('leaves out an ignored product and one that holds a tracked brand', async () => {
    await t.db.insert(ignoredProducts).values([
      { projectId, name: 'Gemini', nameKey: nameKey('Gemini') },
      {
        projectId,
        name: 'Google Search Console',
        nameKey: nameKey('Google Search Console'),
      },
    ]);
    await readAnswers(12, [
      // On the list, and a longer name that holds a listed one.
      'Google Search Console',
      'Google Gemini',
      // A reading from before Acme was tracked can list its product.
      'Acme AI Watcher',
      'Ranketta',
    ]);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result.promoted.map((product) => product.name)).toEqual([
      'Ranketta',
    ]);
    // The exact ignored name and Acme's product are left out without a
    // word. The longer name is not added either, but it is reported.
    expect(result.blocked).toEqual([
      { name: 'Google Gemini', answers: 12, by: 'Gemini', reason: 'ignored' },
    ]);
  });

  it('blocks a product whose name is part of another brand', async () => {
    await t.db.insert(brands).values({ projectId, name: 'Goodie AI' });
    // "Goodie" is part of the tracked "Goodie AI". "Rank" is counted in the
    // 15 answers that list it or "Rank Prompt": as many as "Rank Prompt"
    // has, and the shorter name is accepted first.
    await readAnswers(12, ['Goodie', 'Rank Prompt', 'Rank']);
    await readAnswers(3, ['Rank Prompt']);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result.promoted).toMatchObject([
      { name: 'Rank', answers: 15, listed: 12 },
    ]);
    expect(result.blocked).toEqual([
      { name: 'Rank Prompt', answers: 15, by: 'Rank', reason: 'added' },
      { name: 'Goodie', answers: 12, by: 'Goodie AI', reason: 'brand' },
    ]);
    expect(await brandNames()).toEqual(['Acme', 'Goodie AI', 'Rank']);
  });

  it('counts a product under all the names that hold its name', async () => {
    // One product under four keys, none of them in 10 answers.
    await readAnswers(3, ['Surfer']);
    await readAnswers(4, ['Surfer SEO']);
    await readAnswers(4, ['Surfer AI Tracker']);
    // An answer that lists two of the names is counted once.
    await readAnswers(1, ['Surfer', "Surfer's AI Tracker"]);
    // Not a whole word of the name: not counted.
    await readAnswers(5, ['Surferly']);
    await readAnswers(83);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result).toEqual({
      sample: 100,
      promoted: [
        {
          name: 'Surfer',
          aliases: [],
          caseSensitive: true,
          domain: null,
          answers: 12,
          listed: 4,
          sample: 100,
        },
      ],
      held: [],
      blocked: [],
    });
    expect(await t.db.select().from(promotions)).toMatchObject([
      { answers: 12, sample: 100 },
    ]);
  });

  it('counts a spelling in other capitals for the shorter name', async () => {
    await readAnswers(7, ['ZipTie']);
    await readAnswers(2, ['Ziptie.ai']);
    await readAnswers(1, ['ZIPTIE Dev']);

    const { promoted } = await promoteProducts(t.db, projectId, { now });

    expect(promoted).toMatchObject([
      { name: 'ZipTie', answers: 10, listed: 7 },
    ]);
  });

  it('adds the short name and reports the long one, also when the long one is listed more', async () => {
    await readAnswers(12, ['Goodie AI']);
    await readAnswers(10, ['Goodie']);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result.promoted).toMatchObject([
      { name: 'Goodie', answers: 22, listed: 10 },
    ]);
    expect(result.blocked).toEqual([
      { name: 'Goodie AI', answers: 12, by: 'Goodie', reason: 'added' },
    ]);
  });

  it('refuses a name the answers mostly use as a word, and still adds a longer name', async () => {
    await readAnswers(10, ['Signal']);
    await readAnswers(12, ['Signal AI']);
    // The parser finds "Signal" in these too, and no reading lists it.
    await readAnswers(18, [], { text: 'Signal strength matters. Acme helps.' });

    const result = await promoteProducts(t.db, projectId, { now });

    // Found in 40 answers and listed in 10: four times. "Signal AI" is then
    // judged on the 12 answers that list it.
    expect(result.blocked).toEqual([
      { name: 'Signal', answers: 22, by: '', reason: 'common-word', found: 40 },
    ]);
    expect(result.promoted).toMatchObject([
      { name: 'Signal AI', answers: 12, listed: 12, caseSensitive: false },
    ]);
    expect(await brandNames()).toEqual(['Acme', 'Signal AI']);
  });

  it('adds a name found in fewer than four times the answers that list it', async () => {
    await readAnswers(10, ['Signal']);
    await readAnswers(29, [], { text: 'Signal strength matters.' });

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result.promoted.map((product) => product.name)).toEqual(['Signal']);
    expect(result.blocked).toEqual([]);
  });

  it('compares names with tracked brands in any capitals', async () => {
    await t.db.insert(brands).values([
      { projectId, name: 'Scrunch', caseSensitive: true },
      { projectId, name: 'GOODIE AI', caseSensitive: true },
    ]);
    await readAnswers(12, ['scrunch.com', 'SCRUNCH AI', 'Goodie', 'Ranketta']);

    const result = await promoteProducts(t.db, projectId, { now });

    // The two spellings of Scrunch hold a tracked brand: left out.
    expect(result.promoted.map((product) => product.name)).toEqual([
      'Ranketta',
    ]);
    expect(result.blocked).toEqual([
      { name: 'Goodie', answers: 12, by: 'GOODIE AI', reason: 'brand' },
    ]);
  });

  it('takes no lower-case spelling as the name or an alias of a one-word name', async () => {
    await readAnswers(8, ['Gauge']);
    await readAnswers(3, ['gauge']);
    await readAnswers(1, ['GAUGE']);
    // A tie goes to the spelling with the capital.
    await readAnswers(6, ['beacon']);
    await readAnswers(6, ['Beacon']);
    await readAnswers(6, ['llm pulse']);
    await readAnswers(6, ['LLM Pulse']);
    // Lower case is the most common spelling, but it is the ordinary word.
    await readAnswers(6, ['mention']);
    await readAnswers(5, ['Mention']);
    // Only ever written in lower case: left alone.
    await readAnswers(12, ['rocketblue']);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(
      result.promoted.map((product) => [
        product.name,
        product.aliases,
        product.caseSensitive,
        product.answers,
      ]),
    ).toEqual([
      ['Gauge', ['GAUGE'], true, 12],
      ['Beacon', [], true, 12],
      ['LLM Pulse', [], false, 12],
      ['Mention', [], true, 11],
    ]);
    expect(result.held).toEqual([]);
    expect(result.blocked).toEqual([]);
  });

  it('checks the aliases as well as the name', async () => {
    await t.db.insert(brands).values({ projectId, name: 'Pulse' });
    await t.db
      .insert(ignoredProducts)
      .values({ projectId, name: 'Gemini', nameKey: nameKey('Gemini') });
    // The names written closed up hold nothing as whole words; the rarer
    // spellings, which would be aliases, hold a tracked and an ignored name.
    await readAnswers(10, ['LLMPulse', 'GoogleGemini']);
    await readAnswers(3, ['LLM Pulse', 'Google Gemini']);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result.promoted).toEqual([]);
    expect(result.blocked).toEqual([
      { name: 'GoogleGemini', answers: 13, by: 'Gemini', reason: 'ignored' },
    ]);
  });

  it('reports a name that holds an ignored name or is part of one', async () => {
    await t.db
      .insert(ignoredProducts)
      .values(
        ['Google Search Console', 'META AI', 'Perplexity', 'Gemini'].map(
          (name) => ({ projectId, name, nameKey: nameKey(name) }),
        ),
      );
    await readAnswers(12, [
      'Search Console',
      'Meta',
      'perplexity rank tracker',
      'Ranketta',
    ]);
    // A name that holds an ignored name gives no answers to a shorter one:
    // "Vista" stays at 6 answers, under the rule, and so does the long name.
    await readAnswers(6, ['Vista']);
    await readAnswers(6, ['Vista for Gemini']);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result.promoted.map((product) => product.name)).toEqual([
      'Ranketta',
    ]);
    expect(result.blocked).toEqual([
      { name: 'Meta', answers: 12, by: 'META AI', reason: 'ignored' },
      {
        name: 'Search Console',
        answers: 12,
        by: 'Google Search Console',
        reason: 'ignored',
      },
      {
        name: 'perplexity rank tracker',
        answers: 12,
        by: 'Perplexity',
        reason: 'ignored',
      },
    ]);
  });

  it('gives one site to one brand only', async () => {
    const [first] = await readAnswers(12, ['SitelyIO', 'Sitely']);
    await readAnswers(1, ['SitelyIO']);
    // Fits both: the domain's key is one name, its first label the other.
    await t.db.insert(citations).values({
      responseId: first!,
      position: 1,
      url: 'u',
      domain: 'sitely.io',
    });

    const { promoted } = await promoteProducts(t.db, projectId, { now });

    expect(promoted.map((product) => [product.name, product.domain])).toEqual([
      ['SitelyIO', 'sitely.io'],
      ['Sitely', null],
    ]);
  });

  it('blocks a name that is another name closed up with "AI"', async () => {
    await t.db
      .insert(brands)
      .values({ projectId, name: 'Scrunch', caseSensitive: true });
    await readAnswers(11, ['TrakkrAI', 'Trakkr', 'ScrunchAI']);
    await readAnswers(1, ['TrakkrAI']);

    const result = await promoteProducts(t.db, projectId, { now });

    expect(result.promoted.map((product) => product.name)).toEqual([
      'TrakkrAI',
    ]);
    expect(result.blocked).toEqual([
      { name: 'Trakkr', answers: 11, by: 'TrakkrAI', reason: 'added' },
      { name: 'ScrunchAI', answers: 11, by: 'Scrunch', reason: 'brand' },
    ]);
  });

  it('says whether the product a name clashes with was added or waits', async () => {
    await readAnswers(20, ['Alpha', 'Alpha Pro']);
    await readAnswers(12, ['Beta', 'Beta Pro']);
    const expected = {
      promoted: [{ name: 'Alpha' }],
      held: [{ name: 'Beta' }],
      blocked: [
        { name: 'Alpha Pro', answers: 20, by: 'Alpha', reason: 'added' },
        { name: 'Beta Pro', answers: 12, by: 'Beta', reason: 'waiting' },
      ],
    };

    // On a dry run, 'added' reads "would be added".
    const dry = await promoteProducts(t.db, projectId, {
      now,
      maxPerRun: 1,
      dryRun: true,
    });
    expect(dry).toMatchObject(expected);
    expect(dry.blocked).toEqual(expected.blocked);

    const real = await promoteProducts(t.db, projectId, { now, maxPerRun: 1 });
    expect(real).toMatchObject(expected);
    expect(real.blocked).toEqual(expected.blocked);
    expect(await brandNames()).toEqual(['Acme', 'Alpha']);
  });

  it('returns only the brands the insert added', async () => {
    await readAnswers(12, ['Ranketta', 'Ranketta Pro', 'Zeta Tool']);
    // A brand of the same name is added after the step has read the brand
    // list and before it inserts.
    const transaction = t.db.transaction.bind(t.db);
    const spy = vi.spyOn(t.db, 'transaction').mockImplementationOnce((async (
      ...args: Parameters<typeof transaction>
    ) => {
      await t.db.insert(brands).values({ projectId, name: 'Ranketta' });
      return transaction(...args);
    }) as typeof transaction);

    let result;
    try {
      result = await promoteProducts(t.db, projectId, { now });
    } finally {
      spy.mockRestore();
    }

    expect(result.promoted.map((product) => product.name)).toEqual([
      'Zeta Tool',
    ]);
    // "Ranketta" is a brand now, though not one this run added.
    expect(result.blocked).toEqual([
      { name: 'Ranketta Pro', answers: 12, by: 'Ranketta', reason: 'brand' },
    ]);
    expect(await brandNames()).toEqual(['Acme', 'Ranketta', 'Zeta Tool']);
    expect(await t.db.$count(promotions)).toBe(1);
  });

  it('waits for a parse under way, and stamps the brand after it', async () => {
    await readAnswers(12, ['Ranketta']);
    // A parse holds a share lock on the project's row while it works.
    const parse = await t.pool.connect();
    let run: Promise<void>;
    let done = false;
    let parseEnded: Date;
    try {
      await parse.query('begin');
      await parse.query('select 1 from projects where id = $1 for share', [
        projectId,
      ]);
      run = promoteProducts(t.db, projectId, { now }).then(() => {
        done = true;
      });
      await new Promise((resolve) => setTimeout(resolve, 300));
      expect(done).toBe(false);
      expect(await brandNames()).toEqual(['Acme']);
      const clock = await parse.query<{ at: Date }>(
        'select clock_timestamp() as at',
      );
      parseEnded = clock.rows[0]!.at;
      await parse.query('commit');
    } finally {
      // Ends the transaction when a check above failed; nothing otherwise.
      await parse.query('rollback');
      parse.release();
    }
    await run;

    // Both times are the database's clock. The start time of the inserting
    // transaction would be earlier than the end of the parse.
    const [brand] = await t.db
      .select()
      .from(brands)
      .where(eq(brands.name, 'Ranketta'));
    expect(brand!.createdAt.getTime()).toBeGreaterThanOrEqual(
      parseEnded.getTime(),
    );
  });

  it('adds the most named first and holds the rest for the next run', async () => {
    await readAnswers(10, ['Alpha One', 'Beta Two', 'Gamma Three']);
    await readAnswers(2, ['Gamma Three', 'Beta Two']);
    await readAnswers(1, ['Gamma Three']);

    const first = await promoteProducts(t.db, projectId, {
      now,
      maxPerRun: 2,
    });
    expect(first.promoted.map((product) => product.name)).toEqual([
      'Gamma Three',
      'Beta Two',
    ]);
    expect(first.held.map((product) => product.name)).toEqual(['Alpha One']);

    // The next run takes what was held, and the one after it has nothing.
    const second = await promoteProducts(t.db, projectId, {
      now,
      maxPerRun: 2,
    });
    expect(second.promoted.map((product) => product.name)).toEqual([
      'Alpha One',
    ]);
    const third = await promoteProducts(t.db, projectId, { now, maxPerRun: 2 });
    expect(third).toMatchObject({ promoted: [], held: [] });
    expect(await t.db.$count(promotions)).toBe(3);
  });

  it('changes nothing on a dry run', async () => {
    await readAnswers(10, ['Ranketta']);

    const result = await promoteProducts(t.db, projectId, {
      now,
      dryRun: true,
    });

    expect(result.promoted.map((product) => product.name)).toEqual([
      'Ranketta',
    ]);
    expect(await brandNames()).toEqual(['Acme']);
    expect(await t.db.$count(promotions)).toBe(0);
  });

  it('reports nothing when the model stage has read no answer', async () => {
    await readAnswers(15, ['Ranketta'], { read: false });

    expect(await promoteProducts(t.db, projectId, { now })).toEqual({
      sample: 0,
      promoted: [],
      held: [],
      blocked: [],
    });
  });
});

describe('windowStanding', () => {
  it('gives the line and counts a product as the rule does, changing nothing', async () => {
    await readAnswers(388);
    await readAnswers(7, ['Zenith']);
    await readAnswers(5, ['Zenith Pro']);

    const standing = await windowStanding(t.db, projectId, { now });

    expect(standing).toMatchObject({
      minShare: 0.03,
      minAnswers: 10,
      windowDays: 14,
      sample: 400,
      // 3% of 400 answers is more than the minimum of 10.
      line: 12,
    });
    // "Zenith" is also counted in the answers that list "Zenith Pro".
    expect(standing.answersOf(nameKey('Zenith'))).toBe(12);
    expect(standing.answersOf(nameKey('Zenith Pro'))).toBe(5);
    // A tracked brand, and a name no answer lists.
    expect(standing.answersOf(nameKey('Acme'))).toBeNull();
    expect(standing.answersOf('nosuchproduct')).toBeNull();
    expect(await t.db.select().from(brands)).toHaveLength(1);
  });

  it('says what the next run would do with each product at the line', async () => {
    await t.db
      .insert(brands)
      .values({ projectId, name: 'Scrunch', caseSensitive: true });
    await readAnswers(20, ['Alpha', 'Alpha Pro']);
    await readAnswers(12, ['Beta']);
    await readAnswers(11, ['ScrunchAI']);
    await readAnswers(10, ['Signal']);
    await readAnswers(30, [], { text: 'Signal strength matters. Acme helps.' });
    await readAnswers(9, ['Gamma']);

    const standing = await windowStanding(t.db, projectId, {
      now,
      maxPerRun: 1,
    });

    expect(standing.line).toBe(10);
    const outcome = (name: string) => standing.outcomeOf(nameKey(name));
    expect(outcome('Alpha')).toEqual({ outcome: 'added', by: null });
    expect(outcome('Beta')).toEqual({ outcome: 'held', by: null });
    expect(outcome('Alpha Pro')).toEqual({ outcome: 'product', by: 'Alpha' });
    expect(outcome('ScrunchAI')).toEqual({ outcome: 'brand', by: 'Scrunch' });
    expect(outcome('Signal')).toEqual({ outcome: 'common-word', by: null });
    // Under the line.
    expect(standing.answersOf(nameKey('Gamma'))).toBe(9);
    expect(outcome('Gamma')).toBeNull();
    // A dry run: nothing was added.
    expect(await brandNames()).toEqual(['Acme', 'Scrunch']);
  });

  it('puts the line at the fewest answers the rule accepts', async () => {
    // 3% of 401 answers is 12.03, so 12 answers are not enough.
    await readAnswers(401);
    const standing = await windowStanding(t.db, projectId, {
      now,
      minAnswers: 1,
    });
    expect(standing.line).toBe(13);
  });
});
