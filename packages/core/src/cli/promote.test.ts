import {
  analyses,
  brands,
  mentionAnalyses,
  mentions,
  otherProducts,
  promotions,
  responses,
  runs,
} from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { eq, inArray } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { nameKey } from '../analysis/check.ts';
import { createFakeAnalyser } from '../analysis/fake.ts';
import type { BlockedProduct } from '../analysis/promote.ts';
import { analyseResponse } from '../analysis/store.ts';
import { insertProject } from '../collector/testing.ts';
import { ANALYSIS_VERSION } from '../contracts/analysis.ts';
import { PARSER_VERSION } from '../contracts/parser.ts';
import { parseResponse } from '../parser/store.ts';
import { describeBlocked, runPromote } from './promote.ts';

let t: TestDatabase;
let demo: { projectId: number; promptIds: number[] };
let projectId: number;
let answerIds: number[];

const NOW = new Date('2026-12-11T03:30:00Z');
const NEXT_DAY = new Date('2026-12-12T03:30:00Z');
const HOUR_AGO = new Date(Date.now() - 60 * 60 * 1000);
const TWO_HOURS_AGO = new Date(HOUR_AGO.getTime() - 60 * 60 * 1000);

beforeAll(async () => {
  t = await createTestDatabase();
});
afterAll(() => t.drop());

let nextSample = 1;
/**
 * Stores one answer of a new run, parsed an hour ago. With `reading`, the
 * model stage has read it: a row of that status, and a reading for every
 * brand the parser found.
 */
async function storedAnswer(
  project: { projectId: number; promptIds: number[] },
  answerText: string,
  reading?: { status: 'done' | 'failed'; analysisVersion?: number },
): Promise<number> {
  const [run] = await t.db
    .insert(runs)
    .values({
      projectId: project.projectId,
      slot: new Date(
        Date.parse('2026-12-10T06:00:00Z') - nextSample * 21_600_000,
      ),
      trigger: 'schedule',
      status: 'done',
      samplesPerPrompt: 1,
    })
    .returning({ id: runs.id });
  const [row] = await t.db
    .insert(responses)
    .values({
      runId: run!.id,
      promptId: project.promptIds[0]!,
      engineId: 'openai',
      sampleNo: nextSample++,
      status: 'ok',
      answerText,
      citations: [],
      completedAt: HOUR_AGO,
    })
    .returning({ id: responses.id });
  const id = row!.id;
  await parseResponse(t.db, id);
  await t.db
    .update(responses)
    .set({ parsedAt: HOUR_AGO, firstParsedAt: HOUR_AGO })
    .where(eq(responses.id, id));
  if (reading) {
    await t.db.insert(analyses).values({
      responseId: id,
      status: reading.status,
      analysisVersion: reading.analysisVersion ?? ANALYSIS_VERSION,
      provider: 'fake',
    });
    const named = await t.db
      .select({ brandId: mentions.brandId })
      .from(mentions)
      .where(eq(mentions.responseId, id));
    if (reading.status === 'done' && named.length > 0) {
      await t.db.insert(mentionAnalyses).values(
        named.map(({ brandId }) => ({
          responseId: id,
          brandId,
          sentiment: 'neutral' as const,
          role: 'mentioned' as const,
        })),
      );
    }
  }
  return id;
}

// Twelve answers that name the tracked Acme and the untracked Ranketta,
// parsed and read an hour ago. Every reading covers Acme, so no answer waits
// for the model stage before a brand is added.
beforeEach(async () => {
  await t.reset();
  nextSample = 1;
  demo = await insertProject(t.db, { promptCount: 1, engineIds: ['openai'] });
  projectId = demo.projectId;
  await t.db
    .insert(brands)
    .values({ projectId, name: 'Acme', createdAt: TWO_HOURS_AGO });
  answerIds = [];
  for (let n = 1; n <= 12; n += 1) {
    const id = await storedAnswer(
      demo,
      'Ranketta is for shops. Acme is the usual pick.',
      { status: 'done' },
    );
    answerIds.push(id);
    await t.db.insert(otherProducts).values({
      responseId: id,
      position: 1,
      name: 'Ranketta',
      nameKey: nameKey('Ranketta'),
    });
  }
});

const rankettaMentions = async () =>
  (
    await t.db
      .select({ position: mentions.position })
      .from(mentions)
      .innerJoin(brands, eq(brands.id, mentions.brandId))
      .where(eq(brands.name, 'Ranketta'))
  ).map((mention) => mention.position);

/** The answer ids and task names of every enqueue call, in order. */
const enqueued = (enqueue: ReturnType<typeof vi.fn>) =>
  enqueue.mock.calls.map((call) => [
    (call[1] as { responseId: number }).responseId,
    (call[2] as { dedupeKey: string }).dedupeKey,
  ]);
/** The task name of an answer that is read again in the round of `now`. */
const nameIn = (round: string) => (id: number) => [
  id,
  `analyse-${id}-v${ANALYSIS_VERSION}-p${PARSER_VERSION}-r${round}`,
];

/** Adds Ranketta as a person does, so the next run parses its answers again. */
async function addRanketta(): Promise<void> {
  await t.db.delete(otherProducts);
  await t.db.insert(brands).values({ projectId, name: 'Ranketta' });
}

const READ = 'the model stage has read';
const NO_NEW_PARSE =
  '  Parsed again: 0 answers that name or cite a brand added since they were parsed.';
const TWELVE_PARSED =
  '  Parsed again: 12 answers that name or cite a brand added since they were parsed.';

describe('runPromote', () => {
  it('adds the product, gives it its history, and asks for new readings', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const outcome = await runPromote(t.db, { enqueue }, { now: NOW });

    expect(outcome).toMatchObject({ error: null, exitCode: 0 });
    expect(outcome.lines).toEqual([
      `Project "demo": ${READ} 12 answers of the last 14 days.`,
      '  Added "Ranketta": named in 12 of 12 answers (100.0%); no site found; matched with its capitals only',
      TWELVE_PARSED,
      'Model stage, to read again (missing a brand): the queue accepted 12 tasks under names of round 20261211033000.',
    ]);
    expect(await t.db.$count(promotions)).toBe(1);
    // The new brand comes first in every stored answer.
    expect(await rankettaMentions()).toEqual(Array(12).fill(1));
    // Each reading covers Acme and lacks the new brand, so each answer goes
    // back to the model stage once, under a name of this run.
    expect(enqueued(enqueue)).toEqual(answerIds.map(nameIn('20261211033000')));

    // The worker gets the tasks and reads each answer again.
    const analyser = createFakeAnalyser();
    for (const id of answerIds) {
      expect(await analyseResponse(t.db, analyser, id)).toBe('analysed');
    }
    expect(await t.db.$count(mentionAnalyses)).toBe(24);

    // A second run finds nothing to add, to parse, or to read.
    enqueue.mockClear();
    const again = await runPromote(t.db, { enqueue }, { now: NEXT_DAY });
    expect(again).toEqual({
      lines: [
        `Project "demo": ${READ} 12 answers of the last 14 days.`,
        '  Added no brand.',
        NO_NEW_PARSE,
        'Model stage: no reading misses a brand.',
      ],
      error: null,
      exitCode: 0,
    });
    expect(enqueue).not.toHaveBeenCalled();
    expect(await t.db.$count(brands)).toBe(2);
  });

  it('on a dry run, says what it would add and changes nothing', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const outcome = await runPromote(
      t.db,
      { enqueue },
      { now: NOW, dryRun: true },
    );

    expect(outcome.lines).toEqual([
      `Project "demo": ${READ} 12 answers of the last 14 days.`,
      '  Would add "Ranketta": named in 12 of 12 answers (100.0%); no site found; matched with its capitals only',
      'Dry run: nothing was changed.',
    ]);
    expect(await t.db.$count(brands)).toBe(1);
    expect(await rankettaMentions()).toEqual([]);
    expect(enqueue).not.toHaveBeenCalled();
  });

  it('says in how many answers the product is listed under its own name', async () => {
    // Five of the twelve readings list it under a longer name.
    await t.db
      .update(otherProducts)
      .set({ name: 'Ranketta Pro', nameKey: nameKey('Ranketta Pro') })
      .where(inArray(otherProducts.responseId, answerIds.slice(0, 5)));

    const outcome = await runPromote(t.db, undefined, {
      now: NOW,
      dryRun: true,
    });

    expect(outcome.lines).toEqual([
      `Project "demo": ${READ} 12 answers of the last 14 days.`,
      '  Would add "Ranketta": named in 12 of 12 answers (100.0%); listed under this name in 7; no site found; matched with its capitals only',
      'Dry run: nothing was changed.',
    ]);
  });

  it('gives a brand a person added its history too, and says what waits without a queue', async () => {
    await addRanketta();
    const hint =
      'No queue is set (WORKER_URL), so the model stage was not asked to read again the 12 answers whose readings miss a brand. Run `pnpm promote` again with a queue, or `pnpm analyse:backfill`.';

    // Without a queue the answers are parsed, and the readings are left to
    // a later run.
    const outcome = await runPromote(t.db, undefined, { now: NOW });

    expect(outcome).toEqual({
      lines: [
        `Project "demo": ${READ} 12 answers of the last 14 days.`,
        '  Added no brand.',
        TWELVE_PARSED,
        hint,
      ],
      error: null,
      exitCode: 0,
    });
    expect(await rankettaMentions()).toHaveLength(12);
    expect(await t.db.$count(promotions)).toBe(0);

    // The hint goes by what waits, not by what this run parsed.
    const again = await runPromote(t.db, undefined, { now: NOW });
    expect(again.lines.slice(2)).toEqual([NO_NEW_PARSE, hint]);

    // The first run with a queue hands the answers over.
    const enqueue = vi.fn().mockResolvedValue(undefined);
    await runPromote(t.db, { enqueue }, { now: NEXT_DAY });
    expect(enqueued(enqueue)).toEqual(answerIds.map(nameIn('20261212033000')));
  });

  it('says nothing about a queue when no reading misses a brand', async () => {
    await t.db.delete(otherProducts);

    const outcome = await runPromote(t.db, undefined, { now: NOW });

    expect(outcome.lines).toEqual([
      `Project "demo": ${READ} 12 answers of the last 14 days.`,
      '  Added no brand.',
      NO_NEW_PARSE,
    ]);
  });

  it('ends with exit code 1 when a task could not be enqueued, and the next run makes up for it', async () => {
    const down = vi.fn().mockRejectedValue(new Error('queue is down'));

    const outcome = await runPromote(t.db, { enqueue: down }, { now: NOW });

    expect(outcome.exitCode).toBe(1);
    expect(outcome.error).toBe(
      'Could not be enqueued: 12 tasks. The next run of `pnpm promote` tries them again. The first error: queue is down',
    );
    // The brand and its mentions are stored all the same.
    expect(await rankettaMentions()).toHaveLength(12);

    // The next day's run adds and parses nothing, and still finds the
    // answers whose readings lack the brand. The names are new, so the queue
    // does not take them for the tasks of the day before.
    const enqueue = vi.fn().mockResolvedValue(undefined);
    const next = await runPromote(t.db, { enqueue }, { now: NEXT_DAY });

    expect(next).toEqual({
      lines: [
        `Project "demo": ${READ} 12 answers of the last 14 days.`,
        '  Added no brand.',
        NO_NEW_PARSE,
        'Model stage, to read again (missing a brand): the queue accepted 12 tasks under names of round 20261212033000.',
      ],
      error: null,
      exitCode: 0,
    });
    expect(enqueued(enqueue)).toEqual(answerIds.map(nameIn('20261212033000')));
  });

  it('sends only readings that miss a brand: not a failed one, an older version, or an answer never read', async () => {
    // None of these names Ranketta. Their readings are the backfill's and
    // the sweeper's to ask for.
    const failed = await storedAnswer(demo, 'Acme again.', {
      status: 'failed',
    });
    const older = await storedAnswer(demo, 'Acme once more.', {
      status: 'done',
      analysisVersion: ANALYSIS_VERSION - 1,
    });
    const neverRead = await storedAnswer(demo, 'Acme, unread.');
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const outcome = await runPromote(t.db, { enqueue }, { now: NOW });

    expect(outcome.exitCode).toBe(0);
    const sent = enqueued(enqueue).map(([id]) => id);
    expect(sent).toEqual(answerIds);
    for (const id of [failed, older, neverRead]) expect(sent).not.toContain(id);
  });

  it('with --project, leaves the answers of another project alone', async () => {
    const other = await insertProject(t.db, {
      slug: 'other',
      promptCount: 1,
      engineIds: ['openai'],
    });
    await t.db.insert(brands).values({
      projectId: other.projectId,
      name: 'Borealis',
      createdAt: TWO_HOURS_AGO,
    });
    const theirs = await storedAnswer(other, 'Borealis is new.', {
      status: 'done',
    });
    // Its reading has lost the brand, as after a run that could not enqueue.
    await t.db
      .delete(mentionAnalyses)
      .where(eq(mentionAnalyses.responseId, theirs));
    await addRanketta();
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const one = await runPromote(
      t.db,
      { enqueue },
      { now: NOW, project: 'demo' },
    );

    expect(one.lines).toEqual([
      `Project "demo": ${READ} 12 answers of the last 14 days.`,
      '  Added no brand.',
      TWELVE_PARSED,
      'Model stage, to read again (missing a brand): the queue accepted 12 tasks under names of round 20261211033000.',
    ]);
    expect(enqueued(enqueue).map(([id]) => id)).toEqual(answerIds);

    // Without the option, every project is covered.
    enqueue.mockClear();
    const all = await runPromote(t.db, { enqueue }, { now: NEXT_DAY });

    expect(all.lines).toEqual([
      `Project "demo": ${READ} 12 answers of the last 14 days.`,
      '  Added no brand.',
      NO_NEW_PARSE,
      `Project "other": ${READ} 1 answers of the last 14 days.`,
      '  Added no brand.',
      NO_NEW_PARSE,
      'Model stage, to read again (missing a brand): the queue accepted 13 tasks under names of round 20261212033000.',
    ]);
    expect(enqueued(enqueue).map(([id]) => id)).toEqual([...answerIds, theirs]);
  });

  it('refuses a project slug that does not exist', async () => {
    expect(await runPromote(t.db, undefined, { project: 'nope' })).toEqual({
      lines: [],
      error: 'No project has the slug "nope".',
      exitCode: 1,
    });
  });
});

describe('describeBlocked', () => {
  const blocked = (
    reason: BlockedProduct['reason'],
    by: string,
    found?: number,
  ): BlockedProduct => ({
    name: 'Goodie',
    answers: 14,
    by,
    reason,
    ...(found === undefined ? {} : { found }),
  });
  const alias =
    'List it as an alias of that brand in the seed file (the next `pnpm seed` parses the stored answers again for a changed brand), or add it to the ignored products.';

  it('says which brand holds the name, and how an alias gets its history', () => {
    expect(describeBlocked(blocked('brand', 'Goodie AI'))).toBe(
      `Left for a person: "Goodie" (14 answers) shares its name with the brand "Goodie AI". ${alias}`,
    );
  });

  it('says when the other name was added, or would be added, by this run', () => {
    expect(describeBlocked(blocked('added', 'Goodie AI'))).toBe(
      `Left for a person: "Goodie" (14 answers) shares its name with "Goodie AI", which this run added. ${alias}`,
    );
    expect(describeBlocked(blocked('added', 'Goodie AI'), true)).toBe(
      `Left for a person: "Goodie" (14 answers) shares its name with "Goodie AI", which this run would add. ${alias}`,
    );
  });

  it('does not call a product that waits a brand', () => {
    expect(describeBlocked(blocked('waiting', 'Goodie AI'))).toBe(
      'Left for a person: "Goodie" (14 answers) shares its name with "Goodie AI", which waits for the next run.',
    );
  });

  it('names the ignored name, and both ways out', () => {
    expect(describeBlocked(blocked('ignored', 'Goodie Bag'))).toBe(
      'Left for a person: "Goodie" (14 answers) holds, or is part of, the ignored name "Goodie Bag". List it as a brand in the seed file to track it, or add it to the ignored products to silence it.',
    );
  });

  it('gives both counts for a name that may be an ordinary word', () => {
    expect(describeBlocked(blocked('common-word', '', 140))).toBe(
      'Left for a person: "Goodie" (14 answers): the parser finds it in 140 answers, at least 4 times as many as the readings list under this very name; it may be an ordinary word. List it as a brand in the seed file with the right spelling, or add it to the ignored products.',
    );
  });
});
