import { describe, expect, it, vi } from 'vitest';
import { PARSER_VERSION } from '../contracts/parser.ts';
import { createCloudTasksQueue } from './cloud-tasks.ts';
import { queueFromEnv } from './from-env.ts';
import { createLocalQueue, type Deliver } from './local.ts';
import { enqueueParse } from './parse-task.ts';

const noSleep = () => Promise.resolve();

describe('local queue', () => {
  it('delivers a task once when the worker answers 200', async () => {
    const deliver = vi.fn<Deliver>().mockResolvedValue(200);
    const queue = createLocalQueue({ deliver, sleep: noSleep });

    await queue.enqueue('parse', { responseId: 1 });
    await queue.idle();

    expect(deliver).toHaveBeenCalledExactlyOnceWith(
      'parse',
      { responseId: 1 },
      0,
    );
  });

  it('delivers again after a failure, counting the retries', async () => {
    const deliver = vi
      .fn<Deliver>()
      .mockResolvedValueOnce(500)
      .mockRejectedValueOnce(new Error('connection refused'))
      .mockResolvedValue(200);
    const queue = createLocalQueue({ deliver, sleep: noSleep });

    await queue.enqueue('parse', { responseId: 1 });
    await queue.idle();

    expect(deliver.mock.calls.map((call) => call[2])).toEqual([0, 1, 2]);
  });

  it('gives up after the last attempt', async () => {
    const deliver = vi.fn<Deliver>().mockResolvedValue(500);
    const queue = createLocalQueue({ deliver, maxAttempts: 3, sleep: noSleep });

    await queue.enqueue('parse', { responseId: 1 });
    await queue.idle();

    expect(deliver).toHaveBeenCalledTimes(3);
  });

  it('holds at most one task per dedupe key', async () => {
    const deliver = vi.fn<Deliver>().mockResolvedValue(200);
    const queue = createLocalQueue({ deliver, sleep: noSleep });

    await queue.enqueue(
      'parse',
      { responseId: 1 },
      { dedupeKey: 'parse-1-v1' },
    );
    await queue.enqueue(
      'parse',
      { responseId: 1 },
      { dedupeKey: 'parse-1-v1' },
    );
    await queue.enqueue(
      'parse',
      { responseId: 2 },
      { dedupeKey: 'parse-2-v1' },
    );
    await queue.idle();

    expect(deliver).toHaveBeenCalledTimes(2);
  });

  it('waits for the delay before the first delivery', async () => {
    const waits: number[] = [];
    const queue = createLocalQueue({
      deliver: () => Promise.resolve(200),
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    });

    await queue.enqueue('parse', {}, { delaySeconds: 30 });
    await queue.idle();

    expect(waits).toEqual([30_000]);
  });
});

describe('Cloud Tasks queue', () => {
  const settings = {
    projectId: 'demo-project',
    location: 'europe-west3',
    workerUrl: 'https://worker.example/',
    invokerEmail: 'tasks@demo-project.iam.gserviceaccount.com',
  };

  it('creates a named HTTP task that signs in to the worker', async () => {
    const createTask = vi.fn().mockResolvedValue([{}]);
    const queue = createCloudTasksQueue({
      client: { createTask },
      ...settings,
    });

    await queue.enqueue(
      'parse',
      { responseId: 7, parserVersion: 1 },
      { dedupeKey: 'parse-7-v1' },
    );

    const parent = 'projects/demo-project/locations/europe-west3/queues/parse';
    const [request] = createTask.mock.calls[0]!;
    expect(request).toMatchObject({
      parent,
      task: {
        name: `${parent}/tasks/parse-7-v1`,
        httpRequest: {
          url: 'https://worker.example/tasks/parse',
          httpMethod: 'POST',
          headers: { 'content-type': 'application/json' },
          oidcToken: {
            serviceAccountEmail: settings.invokerEmail,
            audience: 'https://worker.example',
          },
        },
      },
    });
    expect(JSON.parse(String(request.task.httpRequest.body))).toEqual({
      responseId: 7,
      parserVersion: 1,
    });
  });

  it('leaves the name to Cloud Tasks when there is no dedupe key', async () => {
    const createTask = vi.fn().mockResolvedValue([{}]);
    const queue = createCloudTasksQueue({
      client: { createTask },
      ...settings,
    });

    await queue.enqueue('parse', {});

    expect(createTask.mock.calls[0]![0].task.name).toBeUndefined();
  });

  it('treats a task that already exists as enqueued', async () => {
    const exists = Object.assign(new Error('ALREADY_EXISTS'), { code: 6 });
    const queue = createCloudTasksQueue({
      client: { createTask: vi.fn().mockRejectedValue(exists) },
      ...settings,
    });

    await expect(
      queue.enqueue('parse', {}, { dedupeKey: 'parse-7-v1' }),
    ).resolves.toBeUndefined();
  });

  it('rejects when Cloud Tasks does not accept the task', async () => {
    const denied = Object.assign(new Error('PERMISSION_DENIED'), { code: 7 });
    const queue = createCloudTasksQueue({
      client: { createTask: vi.fn().mockRejectedValue(denied) },
      ...settings,
    });

    await expect(queue.enqueue('parse', {})).rejects.toThrow(
      'PERMISSION_DENIED',
    );
  });
});

describe('parse tasks', () => {
  it('enqueues the answer id with the parser version as the dedupe key', async () => {
    const enqueue = vi.fn().mockResolvedValue(undefined);

    await enqueueParse({ enqueue }, 42);

    expect(enqueue).toHaveBeenCalledExactlyOnceWith(
      'parse',
      { responseId: 42, parserVersion: PARSER_VERSION },
      { dedupeKey: `parse-42-v${PARSER_VERSION}` },
    );
  });
});

describe('queueFromEnv', () => {
  it('gives no queue when nothing is set', async () => {
    expect(await queueFromEnv({})).toBeUndefined();
    expect(await queueFromEnv({ WORKER_URL: '' })).toBeUndefined();
  });

  it('gives the local queue when only the worker URL is set', async () => {
    const queue = await queueFromEnv({ WORKER_URL: 'http://localhost:4001' });

    expect(queue).toHaveProperty('idle');
  });

  it('refuses Cloud Tasks settings that are not complete', async () => {
    await expect(
      queueFromEnv({ TASKS_LOCATION: 'europe-west3' }),
    ).rejects.toThrow('TASKS_LOCATION needs');
  });
});
