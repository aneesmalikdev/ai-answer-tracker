// A whole run: plan it, let a few workers per engine claim and collect its
// responses until none are left or the budget is reached, then close it.
//
// Several collectors may run the same slot at once, and one may be killed
// half way. Both are safe: a response is claimed with `for update skip
// locked`, so only one collector calls it, and a response left `running` by
// a crash is taken back once its lock is older than `staleAfterMs`.

import {
  responses,
  runs,
  type Database,
  type ResponseStatus,
  type RunStatus,
  type RunTrigger,
} from '@tracker/db';
import { and, asc, eq, inArray, lt, notInArray, or, sql } from 'drizzle-orm';
import type { EngineId } from '../contracts/engine.ts';
import { spentUsdSince, utcDayStart } from './budget.ts';
import {
  collectOne,
  DEFAULT_COLLECT_SETTINGS,
  type CollectDeps,
  type CollectSettings,
} from './collect-one.ts';
import { planRun } from './plan.ts';

export interface RunSettings extends CollectSettings {
  /** Calls in flight at once, per engine. */
  concurrencyPerEngine: number;
  /** A `running` response whose lock is older than this was left by a crash. */
  staleAfterMs: number;
  /** How often to look again while another collector holds the last responses. */
  pollMs: number;
}

export const DEFAULT_RUN_SETTINGS: RunSettings = {
  ...DEFAULT_COLLECT_SETTINGS,
  concurrencyPerEngine: 2,
  // Longer than three attempts with their waits: 3 × 120 s + 2 × 60 s.
  staleAfterMs: 10 * 60_000,
  pollMs: 5_000,
};

export interface RunDeps extends CollectDeps {
  settings: RunSettings;
  now?: () => Date;
}

export interface RunOptions {
  projectId: number;
  slot: Date;
  trigger: RunTrigger;
  samplesPerPrompt: number;
  promptLimit?: number;
  /** Claiming stops once today's spending reaches this. `Infinity` for no cap. */
  dailyBudgetUsd: number;
}

export interface RunSummary {
  runId: number;
  created: boolean;
  status: RunStatus;
  counts: Record<ResponseStatus, number>;
  budgetReached: boolean;
}

/**
 * Claims the next response of one engine in a run: a `pending` one, or one
 * left `running` by a crash. Sample 1 of every prompt comes before sample 2
 * of any, so a run stopped by the budget still covers every prompt.
 */
export async function claimNext(
  db: Database,
  runId: number,
  engineId: EngineId,
  staleAfterMs: number,
): Promise<{ id: number; attempts: number } | undefined> {
  const next = db
    .select({ id: responses.id })
    .from(responses)
    .where(
      and(
        eq(responses.runId, runId),
        eq(responses.engineId, engineId),
        or(
          eq(responses.status, 'pending'),
          and(
            eq(responses.status, 'running'),
            lt(
              responses.lockedAt,
              sql`now() - make_interval(secs => ${staleAfterMs / 1000})`,
            ),
          ),
        ),
      ),
    )
    .orderBy(asc(responses.sampleNo), asc(responses.promptId))
    .limit(1)
    // Rows another collector is claiming right now are skipped, not waited for.
    .for('update', { skipLocked: true });

  const [claimed] = await db
    .update(responses)
    .set({ status: 'running', lockedAt: sql`now()` })
    .where(inArray(responses.id, next))
    .returning({ id: responses.id, attempts: responses.attempts });
  return claimed;
}

/** Whether another collector still works on a response of this engine. */
async function othersHoldResponses(
  db: Database,
  runId: number,
  engineId: EngineId,
  ours: ReadonlySet<number>,
): Promise<boolean> {
  const count = await db.$count(
    responses,
    and(
      eq(responses.runId, runId),
      eq(responses.engineId, engineId),
      eq(responses.status, 'running'),
      ours.size > 0 ? notInArray(responses.id, [...ours]) : undefined,
    ),
  );
  return count > 0;
}

/**
 * Sets the run's status from its responses. While some are still open and
 * the budget did not stop the run, it stays `running`: another collector, or
 * the next start after a crash, finishes it.
 */
async function closeRun(
  db: Database,
  runId: number,
  budgetReached: boolean,
): Promise<{ status: RunStatus; counts: Record<ResponseStatus, number> }> {
  const rows = await db
    .select({ status: responses.status, count: sql<number>`count(*)::int` })
    .from(responses)
    .where(eq(responses.runId, runId))
    .groupBy(responses.status);
  const counts = { pending: 0, running: 0, ok: 0, failed: 0 };
  for (const row of rows) counts[row.status] = row.count;

  const open = counts.pending + counts.running;
  const status: RunStatus =
    open > 0
      ? budgetReached
        ? 'partial'
        : 'running'
      : counts.failed > 0
        ? 'partial'
        : 'done';

  await db
    .update(runs)
    .set({ status, finishedAt: status === 'running' ? null : sql`now()` })
    .where(eq(runs.id, runId));
  return { status, counts };
}

/** Plans the run of `opts.slot`, collects it with the adapters in `deps`, and closes it. */
export async function runCollector(
  deps: RunDeps,
  opts: RunOptions,
): Promise<RunSummary> {
  const { db, settings, logger } = deps;
  const now = deps.now ?? (() => new Date());
  const sleep =
    deps.sleep ?? ((ms) => new Promise((resolve) => setTimeout(resolve, ms)));
  const engineIds = [...deps.adapters.keys()];

  const { run, created } = await planRun(db, { ...opts, engineIds });
  const log = logger.child({ runId: run.id });
  log.info(
    { slot: run.slot, created, engineIds, trigger: run.trigger },
    created ? 'run planned' : 'continuing the planned run',
  );

  await db
    .update(runs)
    .set({
      status: 'running',
      startedAt: sql`coalesce(${runs.startedAt}, now())`,
      finishedAt: null,
    })
    .where(eq(runs.id, run.id));

  let budgetReached = false;
  const ours = new Set<number>();

  const worker = async (engineId: EngineId) => {
    for (;;) {
      if (budgetReached) return;
      const spent = await spentUsdSince(db, utcDayStart(now()));
      if (spent >= opts.dailyBudgetUsd) {
        if (!budgetReached) {
          log.warn(
            { spentUsd: spent, budgetUsd: opts.dailyBudgetUsd },
            'daily budget reached: stopping the run',
          );
        }
        budgetReached = true;
        return;
      }

      const claimed = await claimNext(
        db,
        run.id,
        engineId,
        settings.staleAfterMs,
      );
      if (claimed) {
        if (claimed.attempts > 0) {
          log.warn(
            { responseId: claimed.id, attempts: claimed.attempts },
            'taking back a response a crashed collector left running',
          );
        }
        ours.add(claimed.id);
        try {
          await collectOne(deps, claimed.id);
        } finally {
          ours.delete(claimed.id);
        }
        continue;
      }

      // Nothing to claim. Wait while another collector, or a crashed one,
      // holds responses: they either finish or become stale and claimable.
      if (!(await othersHoldResponses(db, run.id, engineId, ours))) return;
      await sleep(settings.pollMs);
    }
  };

  await Promise.all(
    engineIds.flatMap((engineId) =>
      Array.from({ length: settings.concurrencyPerEngine }, () =>
        worker(engineId),
      ),
    ),
  );

  const { status, counts } = await closeRun(db, run.id, budgetReached);
  log.info({ status, counts, budgetReached }, 'run closed');
  return { runId: run.id, created, status, counts, budgetReached };
}
