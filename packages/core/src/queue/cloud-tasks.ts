// The queue in production: Cloud Tasks. Each task is an HTTP POST to the
// worker, signed with an OIDC token so that the private Cloud Run service
// lets it in.
// https://docs.cloud.google.com/tasks/docs/creating-http-target-tasks

import type { CloudTasksClient } from '@google-cloud/tasks';
import type { TaskQueue } from '../contracts/queue.ts';

/** gRPC status 6: a task with this name exists, or existed a short while ago. */
const ALREADY_EXISTS = 6;

export interface CloudTasksQueueOptions {
  client: Pick<CloudTasksClient, 'createTask'>;
  projectId: string;
  /** The region of the queues, such as `europe-west3`. */
  location: string;
  /** The worker's base URL. A task goes to `<workerUrl>/tasks/<queue>`. */
  workerUrl: string;
  /** The service account Cloud Tasks signs in as when it calls the worker. */
  invokerEmail: string;
}

export function createCloudTasksQueue(opts: CloudTasksQueueOptions): TaskQueue {
  const workerUrl = opts.workerUrl.replace(/\/+$/, '');

  return {
    async enqueue(queue, payload, options = {}) {
      const parent = `projects/${opts.projectId}/locations/${opts.location}/queues/${queue}`;
      try {
        await opts.client.createTask({
          parent,
          task: {
            // A named task is the dedupe: Cloud Tasks refuses a second task
            // with the same name.
            ...(options.dedupeKey !== undefined
              ? { name: `${parent}/tasks/${options.dedupeKey}` }
              : {}),
            ...(options.delaySeconds
              ? {
                  scheduleTime: {
                    seconds: Math.ceil(
                      Date.now() / 1000 + options.delaySeconds,
                    ),
                  },
                }
              : {}),
            httpRequest: {
              url: `${workerUrl}/tasks/${queue}`,
              httpMethod: 'POST',
              headers: { 'content-type': 'application/json' },
              body: Buffer.from(JSON.stringify(payload)),
              oidcToken: {
                serviceAccountEmail: opts.invokerEmail,
                audience: workerUrl,
              },
            },
          },
        });
      } catch (error) {
        if ((error as { code?: unknown }).code === ALREADY_EXISTS) return;
        throw error;
      }
    },
  };
}
