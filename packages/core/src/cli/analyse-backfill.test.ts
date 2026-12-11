import { execFile } from 'node:child_process';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { fileURLToPath } from 'node:url';
import { brands, mentionAnalyses, responses, runs } from '@tracker/db';
import { createTestDatabase, type TestDatabase } from '@tracker/db/testing';
import { eq } from 'drizzle-orm';
import {
  afterAll,
  beforeAll,
  beforeEach,
  describe,
  expect,
  it,
  vi,
} from 'vitest';
import { createFakeAnalyser } from '../analysis/fake.ts';
import { analyseResponse, markAnalysisFailed } from '../analysis/store.ts';
import { insertProject } from '../collector/testing.ts';
import { ANALYSIS_VERSION } from '../contracts/analysis.ts';
import { PARSER_VERSION } from '../contracts/parser.ts';
import { parseResponse } from '../parser/store.ts';
import { backfillRound, runAnalyseBackfill } from './analyse-backfill.ts';

let t: TestDatabase;
let projectId: number;
let runId: number;
let promptId: number;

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
      projectId: project.projectId,
      slot: new Date('2026-12-10T06:00:00Z'),
      trigger: 'schedule',
      status: 'done',
      samplesPerPrompt: 5,
    })
    .returning({ id: runs.id });
  runId = run!.id;
  await t.db
    .insert(brands)
    .values({ projectId: project.projectId, name: 'Acme' });
});

let nextSample = 1;
/** Inserts one answer and parses it. The model stage has not read it. */
async function parsedAnswer(): Promise<number> {
  const [row] = await t.db
    .insert(responses)
    .values({
      runId,
      promptId,
      engineId: 'openai',
      sampleNo: nextSample++,
      status: 'ok',
      answerText: 'Acme is the usual pick.',
      citations: [],
      completedAt: new Date(),
    })
    .returning({ id: responses.id });
  await parseResponse(t.db, row!.id);
  return row!.id;
}
/** An answer whose reading failed: it has a row, and waits for a backfill. */
async function failedAnswer(): Promise<number> {
  const id = await parsedAnswer();
  await markAnalysisFailed(t.db, createFakeAnalyser(), id, 'gave up');
  return id;
}

const plainName = (id: number) =>
  `analyse-${id}-v${ANALYSIS_VERSION}-p${PARSER_VERSION}`;
const names = (enqueue: ReturnType<typeof vi.fn>) =>
  enqueue.mock.calls.map(
    (call) => (call[2] as { dedupeKey: string }).dedupeKey,
  );

describe('backfillRound', () => {
  it('is the time of the run to the second', () => {
    expect(backfillRound(new Date('2026-12-10T14:30:05.900Z'))).toBe(
      '20261210143005',
    );
  });
});

describe('runAnalyseBackfill', () => {
  it('enqueues every waiting answer once, batch after batch, and ends', async () => {
    const neverRead = [await parsedAnswer(), await parsedAnswer()];
    const failed = [await failedAnswer(), await failedAnswer()];
    const last = await parsedAnswer();
    const enqueue = vi.fn().mockResolvedValue(undefined);

    // Five answers in batches of two. Enqueueing changes no row, so all five
    // still match after every batch.
    const outcome = await runAnalyseBackfill(
      t.db,
      { enqueue },
      { now: new Date('2026-12-10T14:30:05Z'), batchSize: 2 },
    );

    expect(names(enqueue)).toEqual([
      plainName(neverRead[0]!),
      plainName(neverRead[1]!),
      `${plainName(failed[0]!)}-r20261210143005`,
      `${plainName(failed[1]!)}-r20261210143005`,
      plainName(last),
    ]);
    expect(outcome).toEqual({
      lines: [
        'Analysis backfill, round 20261210143005.',
        'Never read: the queue accepted 3 tasks under their plain names. It does not say which of them are new: a name that has a task, or had one in the last 24 hours, adds none.',
        'To read again (failed, older version, or missing a brand): the queue accepted 2 tasks under names of this round.',
      ],
      error: null,
      exitCode: 0,
    });
  });

  it('gives a second run in the same hour new names for the answers that have a row', async () => {
    const neverRead = await parsedAnswer();
    const failed = await failedAnswer();
    const enqueue = vi.fn().mockResolvedValue(undefined);

    await runAnalyseBackfill(
      t.db,
      { enqueue },
      { now: new Date('2026-12-10T14:30:05Z') },
    );
    await runAnalyseBackfill(
      t.db,
      { enqueue },
      { now: new Date('2026-12-10T14:31:40Z') },
    );

    expect(names(enqueue)).toEqual([
      // The never-read answer keeps one name, so the queue holds one task.
      plainName(neverRead),
      `${plainName(failed)}-r20261210143005`,
      plainName(neverRead),
      `${plainName(failed)}-r20261210143140`,
    ]);
  });

  it('ends with exit code 1 and the first error when tasks could not be enqueued', async () => {
    await parsedAnswer();
    await failedAnswer();
    await parsedAnswer();
    const enqueue = vi
      .fn()
      .mockResolvedValueOnce(undefined)
      .mockRejectedValueOnce(new Error('7 PERMISSION_DENIED: no enqueuer role'))
      .mockRejectedValue(new Error('queue down'));

    const outcome = await runAnalyseBackfill(
      t.db,
      { enqueue },
      { now: new Date('2026-12-10T14:30:05Z'), batchSize: 1 },
    );

    expect(outcome.exitCode).toBe(1);
    expect(outcome.error).toBe(
      'Could not be enqueued: 2 tasks. The first error: 7 PERMISSION_DENIED: no enqueuer role',
    );
    expect(outcome.lines[1]).toMatch(/^Never read: the queue accepted 1 tasks/);
    expect(outcome.lines[2]).toMatch(/the queue accepted 0 tasks/);
  });
});

describe('runAnalyseBackfill for the readings that miss a brand', () => {
  const now = new Date('2026-12-11T03:30:00Z');

  it('enqueues only those, under names of the round, and says how many', async () => {
    await parsedAnswer(); // Never read: the sweeper's.
    await failedAnswer(); // Failed: the full backfill's.
    const missing = [await parsedAnswer(), await parsedAnswer()];
    for (const id of missing) {
      await analyseResponse(t.db, createFakeAnalyser(), id);
      await t.db
        .delete(mentionAnalyses)
        .where(eq(mentionAnalyses.responseId, id));
    }
    const enqueue = vi.fn().mockResolvedValue(undefined);

    const outcome = await runAnalyseBackfill(
      t.db,
      { enqueue },
      { now, batchSize: 1, missingBrandIn: [projectId] },
    );

    expect(names(enqueue)).toEqual(
      missing.map((id) => `${plainName(id)}-r20261211033000`),
    );
    expect(outcome).toEqual({
      lines: [
        'Model stage, to read again (missing a brand): the queue accepted 2 tasks under names of round 20261211033000.',
      ],
      error: null,
      exitCode: 0,
    });
  });

  it('says so when nothing waits, and when the queue took nothing', async () => {
    await parsedAnswer();
    await failedAnswer();
    const enqueue = vi.fn().mockRejectedValue(new Error('queue down'));

    expect(
      await runAnalyseBackfill(
        t.db,
        { enqueue },
        { now, missingBrandIn: [projectId] },
      ),
    ).toEqual({
      lines: ['Model stage: no reading misses a brand.'],
      error: null,
      exitCode: 0,
    });
    expect(enqueue).not.toHaveBeenCalled();

    const id = await parsedAnswer();
    await analyseResponse(t.db, createFakeAnalyser(), id);
    await t.db
      .delete(mentionAnalyses)
      .where(eq(mentionAnalyses.responseId, id));

    expect(
      await runAnalyseBackfill(
        t.db,
        { enqueue },
        { now, missingBrandIn: [projectId] },
      ),
    ).toEqual({
      lines: [
        'Model stage, to read again (missing a brand): the queue accepted 0 tasks under names of round 20261211033000.',
      ],
      error:
        'Could not be enqueued: 1 task. The next run of `pnpm promote` tries them again. The first error: queue down',
      exitCode: 1,
    });
  });
});

describe('the script', () => {
  it('runs when it is started, delivers through the local queue, and exits 0', async () => {
    const neverRead = await parsedAnswer();
    const failed = await failedAnswer();
    // A stand-in for the worker: it takes every task.
    const delivered: { url?: string; body: unknown }[] = [];
    const server = createServer((request, response) => {
      let body = '';
      request.on('data', (chunk: Buffer) => (body += chunk.toString()));
      request.on('end', () => {
        delivered.push({ url: request.url, body: JSON.parse(body) });
        response.end('{}');
      });
    });
    await new Promise<void>((resolve) =>
      server.listen(0, '127.0.0.1', resolve),
    );
    const { port } = server.address() as AddressInfo;
    const script = fileURLToPath(
      new URL('./analyse-backfill.ts', import.meta.url),
    );

    try {
      const result = await new Promise<{ code: unknown; stdout: string }>(
        (resolve) =>
          execFile(
            process.execPath,
            [script],
            {
              env: {
                PATH: process.env.PATH,
                DATABASE_URL: t.url,
                WORKER_URL: `http://127.0.0.1:${port}`,
              },
              timeout: 30_000,
            },
            (error, stdout) =>
              resolve({ code: error ? error.code : 0, stdout }),
          ),
      );

      expect(result.stdout).toMatch(
        /^Analysis backfill, round \d{14}\.\nNever read: the queue accepted 1 tasks/,
      );
      expect(result.code).toBe(0);
      // Two deliveries at once: they can arrive in either order.
      delivered.sort(
        (x, y) =>
          (x.body as { responseId: number }).responseId -
          (y.body as { responseId: number }).responseId,
      );
      expect(delivered).toEqual([
        {
          url: '/tasks/analyse',
          body: { responseId: neverRead, analysisVersion: ANALYSIS_VERSION },
        },
        {
          url: '/tasks/analyse',
          body: { responseId: failed, analysisVersion: ANALYSIS_VERSION },
        },
      ]);
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });

  it('ends with exit code 2 when no queue is set', async () => {
    const script = fileURLToPath(
      new URL('./analyse-backfill.ts', import.meta.url),
    );

    const result = await new Promise<{ code: unknown; stderr: string }>(
      (resolve) =>
        execFile(
          process.execPath,
          [script],
          { env: { PATH: process.env.PATH, DATABASE_URL: t.url } },
          (error, _stdout, stderr) =>
            resolve({ code: error ? error.code : 0, stderr }),
        ),
    );

    expect(result.code).toBe(2);
    expect(result.stderr).toContain('Set WORKER_URL');
  });
});
