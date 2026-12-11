import {
  analyses,
  brands,
  mentionAnalyses,
  mentions,
  otherProducts,
  responses,
  runs,
  type NewResponseRow,
} from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { and, asc, DrizzleQueryError, eq } from 'drizzle-orm';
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
import { EngineError } from '../contracts/engine.ts';
import { PARSER_VERSION } from '../contracts/parser.ts';
import { cannedFetch } from '../engines/testing.ts';
import { parseResponse } from '../parser/store.ts';
import { createFakeAnalyser, fakeReply } from './fake.ts';
import { createGeminiAnalyser } from './gemini.ts';
import { ANALYSIS_PRICES } from './prices.ts';
import {
  analyseResponse,
  countReadingsMissingBrand,
  failureMessage,
  markAnalysisFailed,
  sweepUnanalysed,
} from './store.ts';

const TEXT =
  'Acme is the usual pick for small teams. Summit is for large teams. Tidewater is a newer option.';
/** U+0000, which PostgreSQL does not store in text. */
const NUL = String.fromCharCode(0);

let t: TestDatabase;
let projectId: number;
let runId: number;
let promptId: number;
let acmeId: number;
let summitId: number;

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
  const rows = await t.db
    .insert(brands)
    .values([
      { projectId, name: 'Acme' },
      { projectId, name: 'Summit' },
    ])
    .returning({ id: brands.id });
  acmeId = rows[0]!.id;
  summitId = rows[1]!.id;
});

let nextSample = 1;
/** Inserts one answer and parses it, so its mentions exist. */
async function parsedAnswer(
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
      answerText: TEXT,
      citations: [],
      completedAt: new Date(),
      ...values,
    })
    .returning({ id: responses.id });
  await parseResponse(t.db, row!.id);
  return row!.id;
}

const analysisOf = async (id: number) =>
  (await t.db.select().from(analyses).where(eq(analyses.responseId, id)))[0];
const readings = (id: number) =>
  t.db
    .select()
    .from(mentionAnalyses)
    .where(eq(mentionAnalyses.responseId, id))
    .orderBy(asc(mentionAnalyses.brandId));
const others = (id: number) =>
  t.db
    .select({ name: otherProducts.name, position: otherProducts.position })
    .from(otherProducts)
    .where(eq(otherProducts.responseId, id))
    .orderBy(asc(otherProducts.position));

describe('analyseResponse', () => {
  it('stores a reading for every brand the parser found, and the other products', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser({ others: ['Tidewater'] });

    expect(await analyseResponse(t.db, analyser, id)).toBe('analysed');

    const rows = await readings(id);
    expect(rows.map((row) => row.brandId)).toEqual([acmeId, summitId]);
    expect(rows[0]).toMatchObject({
      role: 'top_pick',
      evidence: 'Acme is the usual pick for small teams.',
    });
    expect(await others(id)).toEqual([{ name: 'Tidewater', position: 1 }]);
    expect(await analysisOf(id)).toMatchObject({
      status: 'done',
      analysisVersion: ANALYSIS_VERSION,
      provider: 'fake',
      model: 'fake-analyser',
      costUsd: null,
      errorMessage: null,
    });
  });

  it('gives the model the names in the order the answer names them', async () => {
    const id = await parsedAnswer({
      answerText: 'Summit first, then Acme.',
    });
    const reply = vi.fn((input: { products: string[] }) => ({
      products: input.products.map((name) => ({
        name,
        sentiment: 'neutral',
        role: 'mentioned',
        strengths: [],
        best_for: '',
        evidence: '',
      })),
      others: [],
    }));

    await analyseResponse(t.db, createFakeAnalyser({ reply }), id);

    expect(reply.mock.calls[0]![0].products).toEqual(['Summit', 'Acme']);
  });

  it('reads an answer that names no tracked brand, for its other products', async () => {
    const id = await parsedAnswer({ answerText: 'Try Tidewater.' });

    await analyseResponse(
      t.db,
      createFakeAnalyser({ others: ['Tidewater'] }),
      id,
    );

    expect(await readings(id)).toEqual([]);
    expect(await others(id)).toHaveLength(1);
    expect((await analysisOf(id))?.status).toBe('done');
  });

  it('does not call the model a second time for the same version', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser();
    const analyse = vi.spyOn(analyser, 'analyse');
    await analyseResponse(t.db, analyser, id);

    expect(await analyseResponse(t.db, analyser, id)).toBe('already_analysed');
    expect(analyse).toHaveBeenCalledTimes(1);
  });

  it('reads the answer again when the parser has found a brand since', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser();
    await analyseResponse(t.db, analyser, id);
    // A brand added to the project, and the answer parsed again.
    const [tide] = await t.db
      .insert(brands)
      .values({ projectId, name: 'Tidewater' })
      .returning({ id: brands.id });
    await parseResponse(t.db, id, PARSER_VERSION + 1);

    expect(await analyseResponse(t.db, analyser, id)).toBe('analysed');
    expect((await readings(id)).map((row) => row.brandId)).toEqual([
      acmeId,
      summitId,
      tide!.id,
    ]);
  });

  it('keeps the readings when the answer is parsed again', async () => {
    const id = await parsedAnswer();
    await analyseResponse(t.db, createFakeAnalyser(), id);
    const before = await readings(id);

    await parseResponse(t.db, id, PARSER_VERSION + 1);

    expect(await t.db.select().from(mentions)).toHaveLength(2);
    expect(await readings(id)).toEqual(before);
  });

  it('writes nothing when the reply leaves a brand out', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser({
      reply: () => ({ products: [], others: [] }),
    });

    await expect(analyseResponse(t.db, analyser, id)).rejects.toThrow(
      EngineError,
    );
    expect(await analysisOf(id)).toBeUndefined();
    expect(await readings(id)).toEqual([]);
  });

  it('does nothing for an answer that is not parsed, or does not exist', async () => {
    const [row] = await t.db
      .insert(responses)
      .values({
        runId,
        promptId,
        engineId: 'openai',
        sampleNo: 999,
        status: 'ok',
        answerText: TEXT,
      })
      .returning({ id: responses.id });
    const analyser = createFakeAnalyser();

    expect(await analyseResponse(t.db, analyser, row!.id)).toBe(
      'nothing_to_analyse',
    );
    expect(await analyseResponse(t.db, analyser, 424242)).toBe(
      'nothing_to_analyse',
    );
  });

  it('stores the cost the provider reports, and stops at the daily budget', async () => {
    const first = await parsedAnswer();
    const second = await parsedAnswer();
    const analyser = createFakeAnalyser({ costUsd: 0.4 });
    const analyse = vi.spyOn(analyser, 'analyse');

    await analyseResponse(t.db, analyser, first, { dailyBudgetUsd: 0.4 });
    expect((await analysisOf(first))?.costUsd).toBe(0.4);

    await expect(
      analyseResponse(t.db, analyser, second, { dailyBudgetUsd: 0.4 }),
    ).rejects.toThrow(/budget/);
    expect(analyse).toHaveBeenCalledTimes(1);
  });

  it('prices a call from the table when the provider reports no cost', async () => {
    const id = await parsedAnswer();
    await analyseResponse(t.db, createFakeAnalyser(), id, {
      prices: [
        {
          provider: 'fake',
          model: 'fake-analyser',
          inputUsdPerMTok: 1_000_000,
          outputUsdPerMTok: 0,
          checkedOn: '2026-12-10',
          sourceUrl: 'https://example.com/prices',
        },
      ],
    });
    // One dollar per input token, and the fake counts 4 characters a token.
    expect((await analysisOf(id))?.costUsd).toBe(Math.ceil(TEXT.length / 4));
  });

  it('prices a Gemini call from the real table, so the daily budget counts it', async () => {
    const model = 'gemini-3.5-flash-lite';
    const price = ANALYSIS_PRICES.find(
      (entry) => entry.provider === 'gemini' && entry.model === model,
    );
    expect(price).toBeDefined();
    const first = await parsedAnswer();
    const second = await parsedAnswer();
    // Shaped like a generateContent response. It reports no cost.
    const { fetch, requests } = cannedFetch(200, {
      candidates: [
        {
          content: {
            parts: [
              {
                text: JSON.stringify(
                  fakeReply({ text: TEXT, products: ['Acme', 'Summit'] }),
                ),
              },
            ],
          },
          finishReason: 'STOP',
        },
      ],
      modelVersion: `${model}-001`,
      usageMetadata: {
        promptTokenCount: 2000,
        candidatesTokenCount: 300,
        thoughtsTokenCount: 100,
      },
    });
    const analyser = createGeminiAnalyser({ apiKey: 'test-key', model, fetch });

    await analyseResponse(t.db, analyser, first, { dailyBudgetUsd: 0.0001 });

    const cost = (await analysisOf(first))?.costUsd;
    expect(cost).toBeGreaterThan(0);
    expect(cost).toBeCloseTo(
      (2000 * price!.inputUsdPerMTok + 400 * price!.outputUsdPerMTok) / 1e6,
      6,
    );
    await expect(
      analyseResponse(t.db, analyser, second, { dailyBudgetUsd: 0.0001 }),
    ).rejects.toThrow(/budget/);
    expect(requests).toHaveLength(1);
  });

  it('leaves a task from newer code for a newer worker, without calling the model', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser();
    const analyse = vi.spyOn(analyser, 'analyse');
    await analyseResponse(t.db, analyser, id);
    const before = await analysisOf(id);

    const error = await analyseResponse(t.db, analyser, id, {
      wantedVersion: ANALYSIS_VERSION + 1,
    }).then(
      () => undefined,
      (reason: unknown) => reason,
    );

    expect(error).toBeInstanceOf(EngineError);
    expect((error as EngineError).kind).toBe('retryable');
    expect((error as EngineError).message).toContain(
      `version ${ANALYSIS_VERSION + 1}`,
    );
    expect(analyse).toHaveBeenCalledTimes(1);
    expect(await analysisOf(id)).toEqual(before);

    // Once a newer worker has read the answer, the task has nothing to do.
    await t.db
      .update(analyses)
      .set({ analysisVersion: ANALYSIS_VERSION + 1 })
      .where(eq(analyses.responseId, id));
    expect(
      await analyseResponse(t.db, analyser, id, {
        wantedVersion: ANALYSIS_VERSION + 1,
      }),
    ).toBe('already_analysed');
  });

  it('gives the model each brand under the name the answer writes', async () => {
    await t.db
      .update(brands)
      .set({ aliases: ['Acme Visible', 'AcmeHQ'] })
      .where(eq(brands.id, acmeId));
    const id = await parsedAnswer({
      answerText:
        'acme  visible is the usual pick for small teams. Summit is for large teams. Later it is called Acme.',
    });
    const seen: string[][] = [];
    const analyser = createFakeAnalyser({
      reply: (input) => {
        seen.push(input.products);
        return fakeReply(input);
      },
    });

    expect(await analyseResponse(t.db, analyser, id)).toBe('analysed');

    // The alias the answer uses first, in the answer's spelling, not "Acme".
    expect(seen).toEqual([['acme visible', 'Summit']]);
    // The reply names the alias, and the reading is stored for the brand.
    expect((await readings(id)).map((row) => row.brandId)).toEqual([
      acmeId,
      summitId,
    ]);
  });

  it("checks the reply against the brand rows: an alias names its brand, and a brand's own product is not another product", async () => {
    await t.db
      .update(brands)
      .set({ aliases: ['Acme.io'] })
      .where(eq(brands.id, acmeId));
    const id = await parsedAnswer({
      answerText:
        'Acme Pro is the usual pick. Summitry and Tidewater are newer.',
    });
    const analyser = createFakeAnalyser({
      reply: () => ({
        products: [
          {
            name: 'Acme.io',
            sentiment: 'positive',
            role: 'top_pick',
            strengths: [],
            best_for: '',
            evidence: 'Acme Pro is the usual pick.',
          },
          // Not a tracked brand: the entry is ignored.
          {
            name: 'Tidewater',
            sentiment: 'neutral',
            role: 'mentioned',
            strengths: [],
            best_for: '',
            evidence: '',
          },
        ],
        others: ['Acme Pro', 'Summitry', 'Tidewater'],
      }),
    });

    expect(await analyseResponse(t.db, analyser, id)).toBe('analysed');

    expect(await readings(id)).toMatchObject([
      { brandId: acmeId, role: 'top_pick' },
    ]);
    expect((await others(id)).map((other) => other.name)).toEqual([
      'Summitry',
      'Tidewater',
    ]);
  });

  it('stores a reading whose text came with a NUL character', async () => {
    const id = await parsedAnswer({
      answerText: 'Acme is fine. So is Tidewater.',
    });
    const analyser = createFakeAnalyser({
      reply: () => ({
        products: [
          {
            name: 'Acme',
            sentiment: 'neutral',
            role: 'mentioned',
            strengths: [],
            best_for: `small${NUL} teams`,
            evidence: `Acme is${NUL} fine.`,
          },
        ],
        others: [`Tidewater${NUL}`],
      }),
    });

    expect(await analyseResponse(t.db, analyser, id)).toBe('analysed');

    expect(await readings(id)).toMatchObject([
      { bestFor: 'small teams', evidence: 'Acme is fine.' },
    ]);
    expect(await others(id)).toEqual([{ name: 'Tidewater', position: 1 }]);
  });
});

describe('markAnalysisFailed', () => {
  it('records the failure, and a later success replaces it', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser();

    expect(await markAnalysisFailed(t.db, analyser, id, 'HTTP 500')).toBe(true);
    expect(await analysisOf(id)).toMatchObject({
      status: 'failed',
      errorMessage: 'HTTP 500',
    });
    // A second failure replaces the first.
    expect(await markAnalysisFailed(t.db, analyser, id, 'HTTP 502')).toBe(true);

    await analyseResponse(t.db, analyser, id);
    expect(await analysisOf(id)).toMatchObject({
      status: 'done',
      errorMessage: null,
    });
  });

  it('leaves a finished reading alone', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser();
    await analyseResponse(t.db, analyser, id);

    expect(await markAnalysisFailed(t.db, analyser, id, 'late failure')).toBe(
      false,
    );

    expect((await analysisOf(id))?.status).toBe('done');
  });

  it('stores a message that came with control characters, on one line and cut to length', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser();

    await markAnalysisFailed(
      t.db,
      analyser,
      id,
      `The model described "Ac${NUL}me" twice\n${'x'.repeat(600)}`,
    );

    const stored = (await analysisOf(id))?.errorMessage;
    expect(stored).toHaveLength(500);
    expect(stored).toMatch(/^The model described "Acme" twice x+$/);
  });

  it('leaves the parameters of a failed query out of the message', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser();
    // A real failure: PostgreSQL refuses the NUL in what the model wrote.
    const error: unknown = await t.db
      .insert(otherProducts)
      .values({
        responseId: id,
        name: `secret words${NUL}`,
        nameKey: 'secretwords',
        position: 1,
      })
      .then(
        () => undefined,
        (reason: unknown) => reason,
      );
    expect(error).toBeInstanceOf(DrizzleQueryError);
    expect((error as Error).message).toContain('secret words');

    // Given the error itself.
    await markAnalysisFailed(t.db, analyser, id, error);
    expect((await analysisOf(id))?.errorMessage).toMatch(
      /^Database error 22021: invalid byte sequence/,
    );

    // Given only its message, as a caller that has no more may do.
    await markAnalysisFailed(t.db, analyser, id, (error as Error).message);
    const stored = (await analysisOf(id))?.errorMessage;
    expect(stored).toMatch(
      /^Database error: a query failed: insert into "other_products"/,
    );
    expect(stored).not.toContain('secret');
  });
});

describe('failureMessage', () => {
  it('describes any reason in a few safe words', () => {
    expect(failureMessage(new EngineError('retryable', 'HTTP 503'))).toBe(
      'HTTP 503',
    );
    expect(failureMessage('  gave up\r\n')).toBe('gave up');
    expect(failureMessage(NUL)).toBe('Unknown error');
    expect(failureMessage(undefined)).toBe('undefined');
    // A value that cannot be turned into text.
    expect(failureMessage(Object.create(null))).toBe('Unknown error');
    // An error whose message is not a string.
    expect(
      failureMessage(Object.assign(new Error('x'), { message: undefined })),
    ).toBe('undefined');
    expect(
      failureMessage(Object.assign(new Error('x'), { message: { a: 1 } })),
    ).toBe('[object Object]');
  });
});

describe('sweepUnanalysed', () => {
  const hourAgo = { parsedAt: new Date(Date.now() - 60 * 60 * 1000) };
  const age = (id: number) =>
    t.db.update(responses).set(hourAgo).where(eq(responses.id, id));
  const plainName = (id: number) =>
    `analyse-${id}-v${ANALYSIS_VERSION}-p${PARSER_VERSION}`;
  /** The answer ids and task names of every enqueue call, in order. */
  const enqueuedNames = (enqueue: ReturnType<typeof vi.fn>) =>
    enqueue.mock.calls.map((call) => [
      (call[1] as { responseId: number }).responseId,
      (call[2] as { dedupeKey: string }).dedupeKey,
    ]);

  it('enqueues parsed answers that have no reading, and leaves new ones alone', async () => {
    const waiting = await parsedAnswer();
    await age(waiting);
    await parsedAnswer(); // Parsed just now: its task may be on its way.
    const done = await parsedAnswer();
    await age(done);
    await analyseResponse(t.db, createFakeAnalyser(), done);
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const result = await sweepUnanalysed(
      t.db,
      { enqueue },
      { olderThanMs: 10 * 60 * 1000 },
    );

    expect(result).toEqual({
      enqueued: 1,
      outdated: 0,
      failed: 0,
      firstError: null,
      lastId: waiting,
    });
    expect(enqueue).toHaveBeenCalledWith(
      'analyse',
      { responseId: waiting, analysisVersion: ANALYSIS_VERSION },
      { dedupeKey: plainName(waiting) },
    );
  });

  it('with includeOutdated, also enqueues failed, older, and incomplete readings', async () => {
    const analyser = createFakeAnalyser();
    const fine = await parsedAnswer();
    await analyseResponse(t.db, analyser, fine);
    const failed = await parsedAnswer();
    await markAnalysisFailed(t.db, analyser, failed, 'gave up');
    const old = await parsedAnswer();
    await analyseResponse(t.db, analyser, old);
    await t.db
      .update(analyses)
      .set({ analysisVersion: ANALYSIS_VERSION - 1 })
      .where(eq(analyses.responseId, old));
    const incomplete = await parsedAnswer();
    await analyseResponse(t.db, analyser, incomplete);
    await t.db
      .delete(mentionAnalyses)
      .where(
        and(
          eq(mentionAnalyses.responseId, incomplete),
          eq(mentionAnalyses.brandId, summitId),
        ),
      );
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const result = await sweepUnanalysed(
      t.db,
      { enqueue },
      { olderThanMs: 0, includeOutdated: true, round: '20261210143005' },
    );

    expect(enqueuedNames(enqueue)).toEqual([
      [failed, `${plainName(failed)}-r20261210143005`],
      [old, `${plainName(old)}-r20261210143005`],
      [incomplete, `${plainName(incomplete)}-r20261210143005`],
    ]);
    expect(result).toMatchObject({ enqueued: 3, outdated: 3, failed: 0 });
  });

  it('with missingBrandIn, enqueues only finished readings that miss a brand, in those projects', async () => {
    const analyser = createFakeAnalyser();
    /** Takes the reading of Summit away, as when the parser found it later. */
    const loseSummit = (id: number) =>
      t.db
        .delete(mentionAnalyses)
        .where(
          and(
            eq(mentionAnalyses.responseId, id),
            eq(mentionAnalyses.brandId, summitId),
          ),
        );
    const fine = await parsedAnswer();
    await analyseResponse(t.db, analyser, fine);
    const neverRead = await parsedAnswer();
    await age(neverRead);
    const failed = await parsedAnswer();
    await markAnalysisFailed(t.db, analyser, failed, 'gave up');
    const old = await parsedAnswer();
    await analyseResponse(t.db, analyser, old);
    await t.db
      .update(analyses)
      .set({ analysisVersion: ANALYSIS_VERSION - 1 })
      .where(eq(analyses.responseId, old));
    const incomplete = await parsedAnswer();
    await analyseResponse(t.db, analyser, incomplete);
    await loseSummit(incomplete);
    // An older version that also misses a brand: the brand needs its reading.
    const oldIncomplete = await parsedAnswer();
    await analyseResponse(t.db, analyser, oldIncomplete);
    await loseSummit(oldIncomplete);
    await t.db
      .update(analyses)
      .set({ analysisVersion: ANALYSIS_VERSION - 1 })
      .where(eq(analyses.responseId, oldIncomplete));
    // The same gap in another project.
    const other = await insertProject(t.db, {
      slug: 'other',
      promptCount: 1,
      engineIds: ['openai'],
    });
    const [otherRun] = await t.db
      .insert(runs)
      .values({
        projectId: other.projectId,
        slot: new Date('2026-12-10T06:00:00Z'),
        trigger: 'schedule',
        status: 'done',
        samplesPerPrompt: 1,
      })
      .returning({ id: runs.id });
    await t.db
      .insert(brands)
      .values({ projectId: other.projectId, name: 'Tidewater' });
    const theirs = await parsedAnswer({
      runId: otherRun!.id,
      promptId: other.promptIds[0]!,
    });
    await analyseResponse(t.db, analyser, theirs);
    await t.db
      .delete(mentionAnalyses)
      .where(eq(mentionAnalyses.responseId, theirs));
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const result = await sweepUnanalysed(
      t.db,
      { enqueue },
      {
        olderThanMs: 0,
        // Not looked at: the failed and the older reading stay out.
        includeOutdated: true,
        missingBrandIn: [projectId],
        round: '20261211033000',
      },
    );

    expect(enqueuedNames(enqueue)).toEqual([
      [incomplete, `${plainName(incomplete)}-r20261211033000`],
      [oldIncomplete, `${plainName(oldIncomplete)}-r20261211033000`],
    ]);
    expect(result).toEqual({
      enqueued: 2,
      outdated: 2,
      failed: 0,
      firstError: null,
      lastId: oldIncomplete,
    });
    expect(await countReadingsMissingBrand(t.db, [projectId])).toBe(2);
    expect(
      await countReadingsMissingBrand(t.db, [projectId, other.projectId]),
    ).toBe(3);

    // No project: nothing.
    enqueue.mockClear();
    expect(
      await sweepUnanalysed(
        t.db,
        { enqueue },
        { olderThanMs: 0, missingBrandIn: [] },
      ),
    ).toMatchObject({ enqueued: 0, lastId: null });
    expect(enqueue).not.toHaveBeenCalled();
    expect(await countReadingsMissingBrand(t.db, [])).toBe(0);
  });

  it('gives a never-read answer the plain name, also in a backfill with a round', async () => {
    const analyser = createFakeAnalyser();
    const neverRead = await parsedAnswer();
    const failed = await parsedAnswer();
    await markAnalysisFailed(t.db, analyser, failed, 'gave up');
    // It names no brand, so it has no mention the model could have missed.
    const noBrand = await parsedAnswer({ answerText: 'Nothing fits.' });
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const backfill = await sweepUnanalysed(
      t.db,
      { enqueue },
      { olderThanMs: 0, includeOutdated: true, round: '20261210143005' },
    );

    // The same names as the parse step and the sweeper use, so the queue
    // holds one task for each of these answers.
    expect(enqueuedNames(enqueue)).toEqual([
      [neverRead, plainName(neverRead)],
      [failed, `${plainName(failed)}-r20261210143005`],
      [noBrand, plainName(noBrand)],
    ]);
    expect(backfill).toMatchObject({ enqueued: 3, outdated: 1 });

    // The sweeper: no round, never-read answers only.
    enqueue.mockClear();
    const sweep = await sweepUnanalysed(t.db, { enqueue }, { olderThanMs: 0 });

    expect(enqueuedNames(enqueue)).toEqual([
      [neverRead, plainName(neverRead)],
      [noBrand, plainName(noBrand)],
    ]);
    expect(sweep).toMatchObject({ enqueued: 2, outdated: 0 });
  });

  it('with includeOutdated, still leaves a never-read answer alone that was parsed just now', async () => {
    const fresh = await parsedAnswer(); // It names brands and has no reading.
    const failed = await parsedAnswer();
    await markAnalysisFailed(t.db, createFakeAnalyser(), failed, 'gave up');
    const enqueue = vi.fn().mockResolvedValue(undefined);

    await sweepUnanalysed(
      t.db,
      { enqueue },
      { olderThanMs: 10 * 60 * 1000, includeOutdated: true },
    );

    expect(fresh).toBeLessThan(failed);
    expect(enqueuedNames(enqueue)).toEqual([[failed, plainName(failed)]]);
  });

  it('counts the answers the queue refused, keeps the first error, and goes on', async () => {
    const a = await parsedAnswer();
    const b = await parsedAnswer();
    const c = await parsedAnswer();
    const enqueue = vi
      .fn()
      .mockRejectedValueOnce(
        new Error('7 PERMISSION_DENIED:\nno enqueuer role'),
      )
      .mockRejectedValueOnce(new Error('queue down'))
      .mockResolvedValue(undefined);

    const result = await sweepUnanalysed(t.db, { enqueue }, { olderThanMs: 0 });

    expect(result).toEqual({
      enqueued: 1,
      outdated: 0,
      failed: 2,
      // One line, as failureMessage makes it.
      firstError: '7 PERMISSION_DENIED: no enqueuer role',
      lastId: c,
    });
    expect([a, b, c]).toEqual([...[a, b, c]].sort((x, y) => x - y));
  });
});
