import type { TaskQueue } from '../contracts/queue.ts';
import { createCloudTasksQueue } from './cloud-tasks.ts';
import { createLocalQueue, httpDelivery } from './local.ts';

/**
 * The queue the environment asks for:
 * - `TASKS_LOCATION` set: Cloud Tasks. Also needs `TASKS_PROJECT`,
 *   `TASKS_INVOKER`, and `WORKER_URL`.
 * - only `WORKER_URL` set: the local queue, posting to that worker.
 * - neither: no queue. Answers wait for the worker's sweeper.
 */
export async function queueFromEnv(
  env: Readonly<Record<string, string | undefined>>,
): Promise<TaskQueue | undefined> {
  const workerUrl = env.WORKER_URL || undefined;
  if (env.TASKS_LOCATION) {
    const projectId = env.TASKS_PROJECT;
    const invokerEmail = env.TASKS_INVOKER;
    if (!projectId || !invokerEmail || !workerUrl) {
      throw new Error(
        'TASKS_LOCATION needs TASKS_PROJECT, TASKS_INVOKER, and WORKER_URL',
      );
    }
    // Loaded only here: the client is large, and tests and local runs never
    // need it.
    const { CloudTasksClient } = await import('@google-cloud/tasks');
    return createCloudTasksQueue({
      client: new CloudTasksClient(),
      projectId,
      location: env.TASKS_LOCATION,
      workerUrl,
      invokerEmail,
    });
  }
  return workerUrl
    ? createLocalQueue({ deliver: httpDelivery(workerUrl) })
    : undefined;
}
