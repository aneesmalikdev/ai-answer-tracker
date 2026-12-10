import {
  brands,
  citations,
  mentions,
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
import { markParseFailed, parseResponse, sweepUnparsed } from './store.ts';

let t: TestDatabase;
let runId: number;
let promptId: number;
let acmeId: number;

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.drop());

beforeEach(async () => {
  await t.reset();
  const { projectId, promptIds } = await insertProject(t.db, {
    promptCount: 1,
    engineIds: ['openai'],
  });
  promptId = promptIds[0]!;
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
  const [acme] = await t.db
    .insert(brands)
    .values([
      { projectId, name: 'Acme', domain: 'acme.example' },
      { projectId, name: 'Summit', caseSensitive: true },
    ])
    .returning({ id: brands.id });
  acmeId = acme!.id;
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

  it('does nothing for a failed answer or an id that does not exist', async () => {
    const id = await insertAnswer({ status: 'failed', answerText: null });

    expect(await parseResponse(t.db, id)).toBe('nothing_to_parse');
    expect(await parseResponse(t.db, 999_999)).toBe('nothing_to_parse');
    expect((await answer(id)).parseStatus).toBe('none');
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
