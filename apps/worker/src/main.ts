import { analyserFromEnv } from '@tracker/core/analysis';
import { queueFromEnv } from '@tracker/core/queue';
import { createDb } from '@tracker/db';
import { buildApp, dailyBudgetFromEnv } from './app.ts';

// First, so a budget that is not a number stops the worker before it serves.
const analysisDailyBudgetUsd = dailyBudgetFromEnv(
  process.env.ANALYSIS_DAILY_BUDGET_USD,
);

const { db, pool } = createDb();
const app = buildApp({
  db,
  queue: await queueFromEnv(process.env),
  maxAttempts: Number(process.env.PARSE_MAX_ATTEMPTS) || undefined,
  analyser: analyserFromEnv(process.env),
  analyseMaxAttempts: Number(process.env.ANALYSE_MAX_ATTEMPTS) || undefined,
  analysisDailyBudgetUsd,
  logger: true,
  onClose: () => pool.end(),
});

// Cloud Run sends SIGTERM before it stops an instance. Closing lets the task
// in flight finish.
for (const signal of ['SIGTERM', 'SIGINT'] as const) {
  process.once(signal, () => void app.close());
}

// Cloud Run passes the port in PORT. 4001 is the local default for the worker.
await app.listen({ host: '0.0.0.0', port: Number(process.env.PORT) || 4001 });
