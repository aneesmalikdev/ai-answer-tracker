import {
  brands,
  citations,
  mentions,
  projects,
  responses,
  runs,
  type NewResponseRow,
} from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { asc, eq, sql } from 'drizzle-orm';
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
import { PARSER_VERSION } from '../contracts/parser.ts';
import {
  markParseFailed,
  parseResponse,
  reparseForBrands,
  reparseForNewBrands,
  sweepUnparsed,
} from './store.ts';

let t: TestDatabase;
let runId: number;
let promptId: number;
let acmeId: number;
let summitId: number;
let projectId: number;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.drop());

beforeEach(async () => {
  await t.reset();
  const project = await insertProject(t.db, {
    promptCount: 1,
    engineIds: ['openai'],
  });
  projectId = project.projectId;
  promptId = project.promptIds[0]!;
  const [run] = await t.db
    .insert(runs)
    .values({
      projectId,
      slot: new Date('2026-12-10T06:00:00Z'),
      trigger: 'schedule',
      status: 'done',
      samplesPerPrompt: 5,
    })
    .returning({ id: runs.id });
  runId = run!.id;
  const [acme, summit] = await t.db
    .insert(brands)
    .values([
      { projectId, name: 'Acme', domain: 'acme.example' },
      { projectId, name: 'Summit', caseSensitive: true },
    ])
    .returning({ id: brands.id });
  acmeId = acme!.id;
  summitId = summit!.id;
});

let nextSample = 1;
/** Inserts one answer of the run and returns its id. */
async function insertAnswer(
  values: Partial<NewResponseRow> = {},
): Promise<number> {
  const [row] = await t.db
    .insert(responses)
    .values({
      runId,
      promptId,
      engineId: 'openai',
      sampleNo: (nextSample++ % 30000) + 1,
      status: 'ok',
      answerText: 'Acme is the usual pick. Summit is for large teams.',
      citations: [{ url: 'https://docs.acme.example/start', title: 'Start' }],
      completedAt: new Date(),
      ...values,
    })
    .returning({ id: responses.id });
  return row!.id;
}

const answer = async (id: number) =>
  (await t.db.select().from(responses).where(eq(responses.id, id)))[0]!;
const mentionsOf = (id: number) =>
  t.db
    .select()
    .from(mentions)
    .where(eq(mentions.responseId, id))
    .orderBy(asc(mentions.position));
const citationsOf = (id: number) =>
  t.db.select().from(citations).where(eq(citations.responseId, id));

describe('parseResponse', () => {
  it('writes the mentions and citations and marks the answer parsed', async () => {
    const id = await insertAnswer();

    expect(await parseResponse(t.db, id)).toBe('parsed');

    expect(await mentionsOf(id)).toMatchObject([
      {
        brandId: acmeId,
        position: 1,
        cited: true,
        parserVersion: PARSER_VERSION,
      },
      { position: 2, cited: false },
    ]);
    expect(await citationsOf(id)).toMatchObject([
      { position: 1, domain: 'acme.example', brandId: acmeId, title: 'Start' },
    ]);
    expect(await answer(id)).toMatchObject({
      parseStatus: 'parsed',
      parserVersion: PARSER_VERSION,
      parsedAt: expect.any(Date),
    });
  });

  it('leaves exactly one set of mentions when a task is delivered twice', async () => {
    const id = await insertAnswer();

    // Together, as two deliveries of one task can arrive.
    const outcomes = await Promise.all([
      parseResponse(t.db, id),
      parseResponse(t.db, id),
    ]);

    expect(outcomes.sort()).toEqual(['already_parsed', 'parsed']);
    expect(await mentionsOf(id)).toHaveLength(2);
    expect(await citationsOf(id)).toHaveLength(1);
  });

  it('parses again, replacing the old rows, when a later version is asked for', async () => {
    const id = await insertAnswer();
    await parseResponse(t.db, id);
    await t.db
      .update(brands)
      .set({ name: 'Renamed' })
      .where(eq(brands.id, acmeId));

    expect(await parseResponse(t.db, id, PARSER_VERSION + 1)).toBe('parsed');

    expect(await mentionsOf(id)).toMatchObject([{ position: 1 }]);
    expect((await mentionsOf(id))[0]?.brandId).not.toBe(acmeId);
  });

  it('marks an answer that names no brand as parsed, with no mentions', async () => {
    const id = await insertAnswer({
      answerText: 'No tool stands out.',
      citations: [],
    });

    expect(await parseResponse(t.db, id)).toBe('parsed');
    expect(await mentionsOf(id)).toEqual([]);
    expect((await answer(id)).parseStatus).toBe('parsed');
  });

  it('waits for a step that is adding a brand, and then reads the brand', async () => {
    const id = await insertAnswer({ answerText: 'Zenith first, then Acme.' });
    let parsing: Promise<string> | undefined;

    await t.db.transaction(async (tx) => {
      // As the seed and the promotion step do before they add a brand.
      await tx.execute(
        sql`select 1 from projects where id = ${projectId} for update`,
      );
      await tx.insert(brands).values({ projectId, name: 'Zenith' });
      parsing = parseResponse(t.db, id);
      const first = await Promise.race([
        parsing,
        new Promise<string>((resolve) =>
          setTimeout(() => resolve('still waiting'), 300),
        ),
      ]);
      expect(first).toBe('still waiting');
    });

    expect(await parsing).toBe('parsed');
    expect(await mentionsOf(id)).toMatchObject([
      { position: 1 },
      { brandId: acmeId, position: 2 },
    ]);
  });

  it('does nothing for a failed answer or an id that does not exist', async () => {
    const id = await insertAnswer({ status: 'failed', answerText: null });

    expect(await parseResponse(t.db, id)).toBe('nothing_to_parse');
    expect(await parseResponse(t.db, 999_999)).toBe('nothing_to_parse');
    expect((await answer(id)).parseStatus).toBe('none');
  });
});

describe('a brand added after an answer was parsed', () => {
  /** Sets when the answer was parsed, as if that was a while ago. */
  const parsedAt = (id: number, at: Date) =>
    t.db
      .update(responses)
      .set({ parsedAt: at, firstParsedAt: at })
      .where(eq(responses.id, id));
  const HOUR_AGO = new Date(Date.now() - 60 * 60 * 1000);
  // The brands of every test are older than that.
  beforeEach(async () => {
    await t.db
      .update(brands)
      .set({ createdAt: new Date(HOUR_AGO.getTime() - 60 * 60 * 1000) });
  });

  it('with force, parses again at the same version and keeps the first time', async () => {
    const id = await insertAnswer({ answerText: 'Zenith first, then Acme.' });
    await parseResponse(t.db, id);
    const first = await answer(id);
    expect(first.firstParsedAt).toEqual(first.parsedAt);
    await parsedAt(id, HOUR_AGO);
    await t.db.insert(brands).values({ projectId, name: 'Zenith' });

    // The parser has not changed, so without force nothing happens.
    expect(await parseResponse(t.db, id)).toBe('already_parsed');
    expect(await mentionsOf(id)).toHaveLength(1);

    expect(await parseResponse(t.db, id, PARSER_VERSION, { force: true })).toBe(
      'parsed',
    );
    // The new brand is first now, and Acme moved to second.
    expect(await mentionsOf(id)).toMatchObject([
      { position: 1 },
      { brandId: acmeId, position: 2 },
    ]);
    const again = await answer(id);
    expect(again.firstParsedAt).toEqual(HOUR_AGO);
    expect(again.parsedAt!.getTime()).toBeGreaterThan(HOUR_AGO.getTime());
  });

  it('takes the old parse time as the first one when the first one is missing', async () => {
    const id = await insertAnswer();
    await parseResponse(t.db, id);
    // As code from before the column leaves an answer it parses.
    await t.db
      .update(responses)
      .set({ parsedAt: HOUR_AGO, firstParsedAt: null })
      .where(eq(responses.id, id));

    await parseResponse(t.db, id, PARSER_VERSION, { force: true });

    const again = await answer(id);
    expect(again.firstParsedAt).toEqual(HOUR_AGO);
    expect(again.parsedAt!.getTime()).toBeGreaterThan(HOUR_AGO.getTime());
  });

  it('parses again only the answers that name the new brand, and only once', async () => {
    const names = await insertAnswer({ answerText: 'Acme, or Zenith.' });
    // The alias does not hold the name, so only the alias can pick it.
    const byAlias = await insertAnswer({ answerText: 'Try ZN Cloud today.' });
    const other = await insertAnswer({ answerText: 'Acme is enough.' });
    const unparsed = await insertAnswer({ answerText: 'Zenith, unparsed.' });
    const failed = await insertAnswer({
      status: 'failed',
      answerText: null,
    });
    for (const id of [names, byAlias, other]) {
      await parseResponse(t.db, id);
      await parsedAt(id, HOUR_AGO);
    }
    await t.db
      .insert(brands)
      .values({ projectId, name: 'Zenith', aliases: ['ZN Cloud'] });

    expect(await reparseForNewBrands(t.db, projectId)).toEqual([
      names,
      byAlias,
    ]);

    expect(await mentionsOf(names)).toHaveLength(2);
    expect(await mentionsOf(byAlias)).toHaveLength(1);
    expect((await answer(other)).parsedAt).toEqual(HOUR_AGO);
    expect((await answer(unparsed)).parseStatus).toBe('none');
    expect((await answer(failed)).parseStatus).toBe('none');
    // Every answer is now newer than the brand.
    expect(await reparseForNewBrands(t.db, projectId)).toEqual([]);
  });

  it('finds a name whose words the answer joins with other white space', async () => {
    const noBreak = await insertAnswer({
      answerText: 'Zenith\u00a0Cloud is new.',
    });
    const narrow = await insertAnswer({
      answerText: 'Some like ZENITH\u202fCLOUD more.',
    });
    const lineBreak = await insertAnswer({
      answerText: 'A newer one is Zenith\n  Cloud.',
    });
    const oneWord = await insertAnswer({
      answerText: 'ZenithCloud is not it.',
    });
    for (const id of [noBreak, narrow, lineBreak, oneWord]) {
      await parseResponse(t.db, id);
      await parsedAt(id, HOUR_AGO);
    }
    // Two spaces in the stored name, as a person may type it.
    const [zenith] = await t.db
      .insert(brands)
      .values({ projectId, name: 'Zenith  Cloud' })
      .returning({ id: brands.id });

    expect(await reparseForNewBrands(t.db, projectId)).toEqual([
      noBreak,
      narrow,
      lineBreak,
    ]);

    for (const id of [noBreak, narrow, lineBreak]) {
      expect(await mentionsOf(id)).toMatchObject([{ brandId: zenith!.id }]);
    }
    expect((await answer(oneWord)).parsedAt).toEqual(HOUR_AGO);
  });

  it('finds a name in other capitals, also a letter with two small forms', async () => {
    // The parser takes the sigma at the end of the word for the capital one.
    const greek = await insertAnswer({ answerText: 'Try οδος cloud first.' });
    const wide = await insertAnswer({ answerText: 'Or ＯＤＯＳ Cloud.' });
    for (const id of [greek, wide]) {
      await parseResponse(t.db, id);
      await parsedAt(id, HOUR_AGO);
    }
    await t.db.insert(brands).values([
      { projectId, name: 'ΟΔΟΣ Cloud' },
      { projectId, name: 'odos cloud' },
    ]);

    expect(await reparseForNewBrands(t.db, projectId)).toEqual([greek, wide]);

    expect(await mentionsOf(greek)).toHaveLength(1);
    expect(await mentionsOf(wide)).toHaveLength(1);
  });

  it("parses again an answer that only cites the new brand's site", async () => {
    const cites = await insertAnswer({
      answerText: 'A newer tool leads here.',
      citations: [{ url: 'https://docs.zenith.example/start', title: 'Site' }],
    });
    // The brand's stored domain is a subdomain; the parser links it by its
    // registrable domain.
    const citesMain = await insertAnswer({
      answerText: 'Another tool follows.',
      citations: [{ url: 'https://nadir.example/pricing', title: 'Site' }],
    });
    const citesOther = await insertAnswer({
      answerText: 'No tool stands out.',
      citations: [{ url: 'https://notzenith.example/', title: 'Site' }],
    });
    for (const id of [cites, citesMain, citesOther]) {
      await parseResponse(t.db, id);
      await parsedAt(id, HOUR_AGO);
    }
    expect(await citationsOf(cites)).toMatchObject([{ brandId: null }]);
    const [zenith, nadir] = await t.db
      .insert(brands)
      .values([
        { projectId, name: 'Zenith', domain: 'zenith.example' },
        { projectId, name: 'Nadir', domain: 'app.nadir.example' },
      ])
      .returning({ id: brands.id });

    expect(await reparseForNewBrands(t.db, projectId)).toEqual([
      cites,
      citesMain,
    ]);

    expect(await citationsOf(cites)).toMatchObject([
      { domain: 'zenith.example', brandId: zenith!.id },
    ]);
    expect(await citationsOf(citesMain)).toMatchObject([
      { domain: 'nadir.example', brandId: nadir!.id },
    ]);
    // It names no brand, so the model stage has nothing new to read.
    expect(await mentionsOf(cites)).toEqual([]);
    expect((await answer(citesOther)).parsedAt).toEqual(HOUR_AGO);
    expect(await reparseForNewBrands(t.db, projectId)).toEqual([]);
  });

  it('leaves the answers of another project alone', async () => {
    const id = await insertAnswer({ answerText: 'Zenith and Acme.' });
    await parseResponse(t.db, id);
    await parsedAt(id, HOUR_AGO);
    const [other] = await t.db
      .insert(projects)
      .values({ slug: 'other', name: 'Other' })
      .returning({ id: projects.id });
    await t.db.insert(brands).values({ projectId: other!.id, name: 'Zenith' });

    expect(await reparseForNewBrands(t.db, projectId)).toEqual([]);
    expect(await reparseForNewBrands(t.db, other!.id)).toEqual([]);
  });
});

describe('a brand that changed after its answers were parsed', () => {
  const HOUR_AGO = new Date(Date.now() - 60 * 60 * 1000);
  // The brands are older than every parse.
  beforeEach(async () => {
    await t.db
      .update(brands)
      .set({ createdAt: new Date(HOUR_AGO.getTime() - 60 * 60 * 1000) });
  });
  /** Parses the answer, as if that was an hour ago. */
  const parsedHourAgo = async (id: number) => {
    await parseResponse(t.db, id);
    await t.db
      .update(responses)
      .set({ parsedAt: HOUR_AGO, firstParsedAt: HOUR_AGO })
      .where(eq(responses.id, id));
  };

  it('gives an alias added to an old brand its stored answers', async () => {
    // No citation, so only the new alias can pick it.
    const byAlias = await insertAnswer({
      answerText: 'Many pick Ace Tools.',
      citations: [],
    });
    const byName = await insertAnswer({ answerText: 'Acme is enough.' });
    // It neither names the brand nor cites its site.
    const other = await insertAnswer({
      answerText: 'Summit is for teams.',
      citations: [],
    });
    for (const id of [byAlias, byName, other]) await parsedHourAgo(id);
    expect(await mentionsOf(byAlias)).toEqual([]);
    await t.db
      .update(brands)
      .set({ aliases: ['Ace Tools'] })
      .where(eq(brands.id, acmeId));

    // The brand is as old as before, so this finds nothing.
    expect(await reparseForNewBrands(t.db, projectId)).toEqual([]);
    expect(await reparseForBrands(t.db, projectId, [acmeId])).toEqual([
      byAlias,
      byName,
    ]);

    expect(await mentionsOf(byAlias)).toMatchObject([{ brandId: acmeId }]);
    expect(await mentionsOf(byName)).toMatchObject([{ brandId: acmeId }]);
    expect((await answer(byAlias)).firstParsedAt).toEqual(HOUR_AGO);
    expect((await answer(other)).parsedAt).toEqual(HOUR_AGO);
  });

  it('takes the stored mention of a removed alias away', async () => {
    await t.db
      .update(brands)
      .set({ aliases: ['Peak'] })
      .where(eq(brands.id, summitId));
    const byAlias = await insertAnswer({
      answerText: 'Peak first, then Acme.',
    });
    await parsedHourAgo(byAlias);
    expect(await mentionsOf(byAlias)).toMatchObject([
      { brandId: summitId, position: 1 },
      { brandId: acmeId, position: 2 },
    ]);
    await t.db
      .update(brands)
      .set({ aliases: [] })
      .where(eq(brands.id, summitId));

    // The text no longer names the brand: the stored mention picks it.
    expect(await reparseForBrands(t.db, projectId, [summitId])).toEqual([
      byAlias,
    ]);

    expect(await mentionsOf(byAlias)).toMatchObject([
      { brandId: acmeId, position: 1 },
    ]);
  });

  it("links and unlinks citations when a brand's domain changes", async () => {
    const citesOld = await insertAnswer({ answerText: 'No tool stands out.' });
    const citesNew = await insertAnswer({
      answerText: 'No tool stands out.',
      citations: [{ url: 'https://www.acme.test/', title: 'Site' }],
    });
    for (const id of [citesOld, citesNew]) await parsedHourAgo(id);
    await t.db
      .update(brands)
      .set({ domain: 'acme.test' })
      .where(eq(brands.id, acmeId));

    expect(await reparseForBrands(t.db, projectId, [acmeId])).toEqual([
      citesOld,
      citesNew,
    ]);

    expect(await citationsOf(citesOld)).toMatchObject([{ brandId: null }]);
    expect(await citationsOf(citesNew)).toMatchObject([{ brandId: acmeId }]);
  });

  it('does nothing without a brand, or for a brand of another project', async () => {
    const id = await insertAnswer();
    await parsedHourAgo(id);
    const [other] = await t.db
      .insert(projects)
      .values({ slug: 'other', name: 'Other' })
      .returning({ id: projects.id });

    expect(await reparseForBrands(t.db, projectId, [])).toEqual([]);
    expect(await reparseForBrands(t.db, other!.id, [acmeId])).toEqual([]);
    expect((await answer(id)).parsedAt).toEqual(HOUR_AGO);
  });
});

describe('markParseFailed', () => {
  it('marks an unparsed answer failed and leaves a parsed one alone', async () => {
    const stuck = await insertAnswer({ parseStatus: 'queued' });
    const done = await insertAnswer();
    await parseResponse(t.db, done);

    await markParseFailed(t.db, stuck);
    await markParseFailed(t.db, done);

    expect((await answer(stuck)).parseStatus).toBe('failed');
    expect((await answer(done)).parseStatus).toBe('parsed');
  });
});

describe('sweepUnparsed', () => {
  const longAgo = new Date(Date.now() - 60 * 60 * 1000);
  const tenMinutes = 10 * 60 * 1000;

  it('enqueues old answers that still wait, and marks them queued', async () => {
    const neverQueued = await insertAnswer({ completedAt: longAgo });
    const lostTask = await insertAnswer({
      completedAt: longAgo,
      parseStatus: 'queued',
    });
    const fresh = await insertAnswer();
    const failedCall = await insertAnswer({
      status: 'failed',
      answerText: null,
    });
    const gaveUp = await insertAnswer({
      completedAt: longAgo,
      parseStatus: 'failed',
    });
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const result = await sweepUnparsed(
      t.db,
      { enqueue },
      { olderThanMs: tenMinutes },
    );

    expect(result).toMatchObject({ enqueued: 2, failed: 0 });
    expect(enqueue.mock.calls.map((call) => call[1].responseId)).toEqual([
      neverQueued,
      lostTask,
    ]);
    expect((await answer(neverQueued)).parseStatus).toBe('queued');
    expect((await answer(fresh)).parseStatus).toBe('none');
    expect((await answer(failedCall)).parseStatus).toBe('none');
    expect((await answer(gaveUp)).parseStatus).toBe('failed');
  });

  it('counts an enqueue that fails and leaves that answer for the next sweep', async () => {
    const id = await insertAnswer({ completedAt: longAgo });
    const enqueue = vi.fn().mockRejectedValue(new Error('queue down'));

    const result = await sweepUnparsed(
      t.db,
      { enqueue },
      { olderThanMs: tenMinutes },
    );

    expect(result).toMatchObject({ enqueued: 0, failed: 1 });
    expect((await answer(id)).parseStatus).toBe('none');
  });

  it('as a backfill, also takes failed answers and older parser versions', async () => {
    const gaveUp = await insertAnswer({ parseStatus: 'failed' });
    const oldVersion = await insertAnswer();
    await parseResponse(t.db, oldVersion);
    await t.db
      .update(responses)
      .set({ parserVersion: sql`${PARSER_VERSION} - 1` })
      .where(eq(responses.id, oldVersion));
    const current = await insertAnswer();
    await parseResponse(t.db, current);
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const result = await sweepUnparsed(
      t.db,
      { enqueue },
      { olderThanMs: 0, includeOutdated: true },
    );

    expect(result.enqueued).toBe(2);
    expect((await answer(gaveUp)).parseStatus).toBe('queued');
    // Still `parsed`, so its mentions stay in the metrics meanwhile.
    expect((await answer(oldVersion)).parseStatus).toBe('parsed');
  });
});
