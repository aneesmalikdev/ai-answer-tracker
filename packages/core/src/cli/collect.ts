// `pnpm collect --project <slug>`: runs the collector once for the current
// hour's slot. Cloud Scheduler starts it with `--trigger schedule`.
//
// Options:
//   --project <slug>     the project to collect (required)
//   --trigger <kind>     manual (default) or schedule
//   --samples <n>        samples per prompt and engine, 1 by default
//   --engines <ids>      a comma-separated subset of the enabled engines
//   --prompts <n>        only the first n active prompts, for a trial run
//
// Settings from the environment (.env locally):
//   ENGINE_MODE                       fake (default) or live. Live costs money.
//   DAILY_BUDGET_USD                  required in live mode
//   COLLECTOR_CONCURRENCY_PER_ENGINE  calls in flight per engine, 2 by default
//   FAKE_ENGINE_DELAY_MS              how long each fake answer takes
//   FAKE_ENGINE_FAILURE_RATE          the share of fake calls that fail, 0 to 1
//   WORKER_URL, TASKS_*               where parse tasks go; see queue/from-env.ts

import { parseArgs } from 'node:util';
import { brands, createDb, engines, projects, RUN_TRIGGERS } from '@tracker/db';
import { eq } from 'drizzle-orm';
import { pino } from 'pino';
import * as z from 'zod';
import { EngineIdSchema, type EngineId } from '../contracts/engine.ts';
import { searchCallsSince, utcMonthStart } from '../collector/budget.ts';
import { DEFAULT_RUN_SETTINGS, runCollector } from '../collector/run.ts';
import { slotOf } from '../collector/plan.ts';
import { createAdapter } from '../engines/create.ts';
import { failRandomly } from '../engines/fake.ts';
import { queueFromEnv } from '../queue/from-env.ts';
import { estimateCostUsd, findPrice } from '../prices.ts';

/** `.env.example` lists every variable with an empty value: empty means unset. */
const unsetIfEmpty = <T extends z.ZodType>(schema: T) =>
  z.preprocess((value) => (value === '' ? undefined : value), schema);

const ArgsSchema = z.object({
  project: z.string().min(1, 'Give the project: --project <slug>'),
  trigger: z.enum(RUN_TRIGGERS).default('manual'),
  samples: z.coerce.number().int().min(1).max(10).default(1),
  engines: z
    .string()
    .optional()
    .transform((list) => list?.split(',').map((id) => id.trim()))
    .pipe(z.array(EngineIdSchema).min(1).optional()),
  prompts: z.coerce.number().int().positive().optional(),
});

const EnvSchema = z.object({
  ENGINE_MODE: unsetIfEmpty(z.enum(['fake', 'live']).default('fake')),
  DAILY_BUDGET_USD: unsetIfEmpty(z.coerce.number().positive().optional()),
  COLLECTOR_CONCURRENCY_PER_ENGINE: unsetIfEmpty(
    z.coerce.number().int().min(1).max(10).default(2),
  ),
  FAKE_ENGINE_DELAY_MS: unsetIfEmpty(z.coerce.number().int().min(0).default(0)),
  FAKE_ENGINE_FAILURE_RATE: unsetIfEmpty(
    z.coerce.number().min(0).max(1).default(0),
  ),
});

const logger = pino({ name: 'collector' });

/** A mistake in the options or the data: say what, and exit with 1. */
class UsageError extends Error {}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      project: { type: 'string', default: '' },
      trigger: { type: 'string' },
      samples: { type: 'string' },
      engines: { type: 'string' },
      prompts: { type: 'string' },
    },
  });
  const args = ArgsSchema.parse(values);
  const env = EnvSchema.parse(process.env);
  if (env.ENGINE_MODE === 'live' && env.DAILY_BUDGET_USD === undefined) {
    throw new UsageError('Live mode needs DAILY_BUDGET_USD');
  }

  const { db, pool } = createDb();
  try {
    const [project] = await db
      .select({ id: projects.id })
      .from(projects)
      .where(eq(projects.slug, args.project));
    if (!project) {
      throw new UsageError(
        `No project has the slug "${args.project}". Run pnpm seed first.`,
      );
    }

    const enabled = await db
      .select({ id: engines.id, model: engines.model })
      .from(engines)
      .where(eq(engines.enabled, true));
    const chosen = enabled
      .map((engine) => ({ ...engine, id: EngineIdSchema.parse(engine.id) }))
      .filter((engine) => !args.engines || args.engines.includes(engine.id));
    const missing = (args.engines ?? []).filter(
      (id) => !chosen.some((engine) => engine.id === id),
    );
    if (missing.length > 0 || chosen.length === 0) {
      throw new UsageError(
        `Not enabled in the engines table: ${missing.join(', ') || 'any engine'}`,
      );
    }

    // In live mode every call must have a price, or the budget cannot see it.
    if (env.ENGINE_MODE === 'live') {
      for (const engine of chosen) {
        if (!findPrice(engine.id, engine.model)) {
          throw new UsageError(
            `No price for ${engine.id} ${engine.model}: add it to packages/core/src/prices.ts`,
          );
        }
      }
    }

    const brandRows = await db
      .select({ name: brands.name, domain: brands.domain })
      .from(brands)
      .where(eq(brands.projectId, project.id));
    const adapters = new Map(
      chosen.map((engine) => [
        engine.id,
        createAdapter(engine, {
          mode: env.ENGINE_MODE,
          env: process.env,
          fake: {
            brands: brandRows,
            delayMs: env.FAKE_ENGINE_DELAY_MS,
            failure: failRandomly(env.FAKE_ENGINE_FAILURE_RATE),
          },
        }),
      ]),
    );

    // Two answers finishing together can both count the same free searches,
    // so near the end of a month's free allowance the estimate can be a few
    // searches low.
    const estimateCost =
      env.ENGINE_MODE === 'live'
        ? async (
            engine: { id: EngineId; model: string },
            usage: Parameters<typeof estimateCostUsd>[1],
          ) => {
            const price = findPrice(engine.id, engine.model);
            if (!price) return null;
            const searchesThisMonth = price.freeSearchesPerMonth
              ? await searchCallsSince(db, engine.id, utcMonthStart(new Date()))
              : 0;
            return estimateCostUsd(price, usage, searchesThisMonth);
          }
        : async () => 0;

    logger.info(
      {
        mode: env.ENGINE_MODE,
        project: args.project,
        engines: chosen.map((engine) => `${engine.id}:${engine.model}`),
        budgetUsd: env.DAILY_BUDGET_USD ?? null,
      },
      'collector starting',
    );
    await runCollector(
      {
        db,
        adapters,
        estimateCost,
        logger,
        // Each saved answer becomes a parse task. With no queue configured,
        // the worker's sweeper finds the answers later.
        queue: await queueFromEnv(process.env),
        settings: {
          ...DEFAULT_RUN_SETTINGS,
          concurrencyPerEngine: env.COLLECTOR_CONCURRENCY_PER_ENGINE,
        },
      },
      {
        projectId: project.id,
        slot: slotOf(new Date()),
        trigger: args.trigger,
        samplesPerPrompt: args.samples,
        promptLimit: args.prompts,
        dailyBudgetUsd: env.DAILY_BUDGET_USD ?? Infinity,
      },
    );
  } finally {
    await pool.end();
  }
}

try {
  await main();
} catch (error) {
  if (error instanceof UsageError || error instanceof z.ZodError) {
    logger.error(
      error instanceof z.ZodError ? z.prettifyError(error) : error.message,
    );
  } else {
    logger.error(error);
  }
  process.exitCode = 1;
}
