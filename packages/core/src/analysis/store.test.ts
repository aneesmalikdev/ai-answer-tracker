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
import { and, asc, eq } from 'drizzle-orm';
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
import { parseResponse } from '../parser/store.ts';
import { createFakeAnalyser } from './fake.ts';
import {
  analyseResponse,
  markAnalysisFailed,
  sweepUnanalysed,
} from './store.ts';

const TEXT =
  'Acme is the usual pick for small teams. Summit is for large teams. Tidewater is a newer option.';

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
});

describe('markAnalysisFailed', () => {
  it('records the failure, and a later success replaces it', async () => {
    const id = await parsedAnswer();
    const analyser = createFakeAnalyser();

    await markAnalysisFailed(t.db, analyser, id, 'HTTP 500');
    expect(await analysisOf(id)).toMatchObject({
      status: 'failed',
      errorMessage: 'HTTP 500',
    });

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

    await markAnalysisFailed(t.db, analyser, id, 'late failure');

    expect((await analysisOf(id))?.status).toBe('done');
  });
});

describe('sweepUnanalysed', () => {
  const hourAgo = { parsedAt: new Date(Date.now() - 60 * 60 * 1000) };
  const age = (id: number) =>
    t.db.update(responses).set(hourAgo).where(eq(responses.id, id));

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

    expect(result).toEqual({ enqueued: 1, failed: 0, lastId: waiting });
    expect(enqueue).toHaveBeenCalledWith(
      'analyse',
      { responseId: waiting, analysisVersion: ANALYSIS_VERSION },
      {
        dedupeKey: `analyse-${waiting}-v${ANALYSIS_VERSION}-p${PARSER_VERSION}`,
      },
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
      { olderThanMs: 0, includeOutdated: true, round: '2026121014' },
    );

    expect(enqueue.mock.calls.map((call) => call[1].responseId)).toEqual([
      failed,
      old,
      incomplete,
    ]);
    expect(enqueue.mock.calls[0]![2]).toEqual({
      dedupeKey: `analyse-${failed}-v${ANALYSIS_VERSION}-p${PARSER_VERSION}-r2026121014`,
    });
    expect(result.enqueued).toBe(3);
  });

  it('counts an answer the queue refused, and goes on', async () => {
    const a = await parsedAnswer();
    const b = await parsedAnswer();
    const enqueue = vi
      .fn()
      .mockRejectedValueOnce(new Error('queue down'))
      .mockResolvedValue(undefined);

    const result = await sweepUnanalysed(t.db, { enqueue }, { olderThanMs: 0 });

    expect(result).toEqual({ enqueued: 1, failed: 1, lastId: b });
    expect(a).toBeLessThan(b);
  });
});
