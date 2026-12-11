// `pnpm promote`: lets the tracker extend its own brand list, and gives every
// new brand its history. For each project, in order:
//
// 1. A product the answers name that is not tracked becomes a brand, when
//    enough answers of the last days name it (analysis/promote.ts has the
//    rule and its numbers).
// 2. Every stored answer that names or cites a brand added since the answer
//    was parsed is parsed again. That covers the brands of step 1 and the
//    brands a person added through the seed file.
//
// Then, for these projects together:
//
// 3. Every answer whose finished reading misses a brand goes back to the
//    model stage: the answers step 2 parsed in this run, and those an
//    earlier run parsed and could not hand over. Nothing else is sent. An
//    answer that was never read is the worker sweeper's, and a failed
//    reading stays with `pnpm analyse:backfill`, as does a reading of an
//    older ANALYSIS_VERSION that misses no brand. This step needs a queue:
//    WORKER_URL, and the TASKS_* settings for Cloud Tasks. Without one it is
//    left out, and the next run that has a queue does it.
//
// Options:
//   --project <slug>   only this project; every project without it
//   --dry-run          print what step 1 would add, and change nothing
//
// A second run right after the first adds the products that waited, because
// one run adds at most PROMOTE_MAX_PER_RUN brands, and parses the answers
// that name those. With nothing waiting it adds and parses nothing. Step 3
// asks again for every reading the worker has not written yet, under new
// task names; the worker skips an answer whose reading is complete by then.
// The script ends with exit code 1 when a task could not be enqueued.

import { realpathSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { createDb, projects, type Database } from '@tracker/db';
import { asc, eq } from 'drizzle-orm';
import {
  promoteProducts,
  PROMOTE_MAX_FOUND_RATIO,
  PROMOTE_WINDOW_DAYS,
  type BlockedProduct,
  type PromoteOptions,
  type Promotion,
} from '../analysis/promote.ts';
import { countReadingsMissingBrand } from '../analysis/store.ts';
import type { TaskQueue } from '../contracts/queue.ts';
import { reparseForNewBrands } from '../parser/store.ts';
import { queueFromEnv } from '../queue/from-env.ts';
import { runAnalyseBackfill } from './analyse-backfill.ts';

export interface PromoteRunOptions {
  /** Only the project with this slug. */
  project?: string;
  dryRun?: boolean;
  /** When the run started. */
  now?: Date;
  /** The rule's numbers, for a test. */
  rule?: Pick<
    PromoteOptions,
    'minShare' | 'minAnswers' | 'windowDays' | 'maxPerRun'
  >;
}

export interface PromoteRunOutcome {
  /** What the script prints. */
  lines: string[];
  /** Printed as an error; null when all went well. */
  error: string | null;
  exitCode: 0 | 1;
}

/** One product as a line: what it is added as, and why. */
function describe(product: Promotion): string {
  const share = ((product.answers / product.sample) * 100).toFixed(1);
  const details = [
    `named in ${product.answers} of ${product.sample} answers (${share}%)`,
    // The rest of the answers list it inside a longer name.
    product.listed < product.answers
      ? `listed under this name in ${product.listed}`
      : null,
    product.aliases.length > 0
      ? `also written ${product.aliases.map((a) => `"${a}"`).join(', ')}`
      : null,
    product.domain === null ? 'no site found' : `site ${product.domain}`,
    product.caseSensitive ? 'matched with its capitals only' : null,
  ].filter((detail) => detail !== null);
  return `"${product.name}": ${details.join('; ')}`;
}

/** What a person can do about a name that clashes with a brand's. */
const ALIAS_ADVICE =
  'List it as an alias of that brand in the seed file (the next `pnpm seed` parses the stored answers again for a changed brand), or add it to the ignored products.';

/**
 * One product the rule left for a person, as a line: what stopped it, and
 * what the person can do.
 */
export function describeBlocked(
  product: BlockedProduct,
  dryRun = false,
): string {
  const start = `Left for a person: "${product.name}"`;
  const named = `${start} (${product.answers} answers)`;
  switch (product.reason) {
    case 'added':
      return `${named} shares its name with "${product.by}", which this run ${dryRun ? 'would add' : 'added'}. ${ALIAS_ADVICE}`;
    case 'waiting':
      return `${named} shares its name with "${product.by}", which waits for the next run.`;
    case 'ignored':
      return `${named} holds, or is part of, the ignored name "${product.by}". List it as a brand in the seed file to track it, or add it to the ignored products to silence it.`;
    case 'common-word':
      // `answers` also counts the longer names that hold it, so it is not
      // the count the parser's was compared with.
      return `${named}: the parser finds it in ${product.found ?? 'far more'} answers, at least ${PROMOTE_MAX_FOUND_RATIO} times as many as the readings list under this very name; it may be an ordinary word. List it as a brand in the seed file with the right spelling, or add it to the ignored products.`;
    default:
      return `${named} shares its name with the brand "${product.by}". ${ALIAS_ADVICE}`;
  }
}

/** Runs the three steps and reports them. */
export async function runPromote(
  db: Database,
  queue: TaskQueue | undefined,
  opts: PromoteRunOptions = {},
): Promise<PromoteRunOutcome> {
  const now = opts.now ?? new Date();
  const list = await db
    .select({ id: projects.id, slug: projects.slug })
    .from(projects)
    .where(
      opts.project === undefined ? undefined : eq(projects.slug, opts.project),
    )
    .orderBy(asc(projects.id));
  if (list.length === 0) {
    return {
      lines: [],
      error:
        opts.project === undefined
          ? 'No project is seeded. Run `pnpm seed` first.'
          : `No project has the slug "${opts.project}".`,
      exitCode: 1,
    };
  }

  const lines: string[] = [];
  for (const project of list) {
    const result = await promoteProducts(db, project.id, {
      ...opts.rule,
      dryRun: opts.dryRun,
      now: () => now,
    });
    const days = opts.rule?.windowDays ?? PROMOTE_WINDOW_DAYS;
    lines.push(
      `Project "${project.slug}": the model stage has read ${result.sample} answers of the last ${days} days.`,
    );
    const verb = opts.dryRun ? 'Would add' : 'Added';
    if (result.promoted.length === 0) {
      lines.push(`  ${opts.dryRun ? 'Would add' : 'Added'} no brand.`);
    }
    for (const product of result.promoted) {
      lines.push(`  ${verb} ${describe(product)}`);
    }
    for (const product of result.held) {
      lines.push(`  Waits for the next run: ${describe(product)}`);
    }
    for (const product of result.blocked) {
      lines.push(`  ${describeBlocked(product, opts.dryRun)}`);
    }
    if (opts.dryRun) continue;

    const ids = await reparseForNewBrands(db, project.id);
    lines.push(
      `  Parsed again: ${ids.length} ${ids.length === 1 ? 'answer that names or cites' : 'answers that name or cite'} a brand added since they were parsed.`,
    );
  }

  if (opts.dryRun) {
    lines.push('Dry run: nothing was changed.');
    return { lines, error: null, exitCode: 0 };
  }
  // Step 3 does not go by what this run parsed: it asks the database which
  // readings miss a brand, so it also makes up for a run that failed here.
  const projectIds = list.map((project) => project.id);
  if (!queue) {
    const waiting = await countReadingsMissingBrand(db, projectIds);
    if (waiting > 0) {
      lines.push(
        `No queue is set (WORKER_URL), so the model stage was not asked to read again the ${waiting} ${waiting === 1 ? 'answer whose reading misses' : 'answers whose readings miss'} a brand. Run \`pnpm promote\` again with a queue, or \`pnpm analyse:backfill\`.`,
      );
    }
    return { lines, error: null, exitCode: 0 };
  }
  const backfill = await runAnalyseBackfill(db, queue, {
    now,
    missingBrandIn: projectIds,
  });
  return {
    lines: [...lines, ...backfill.lines],
    error: backfill.error,
    exitCode: backfill.exitCode,
  };
}

/**
 * True when this file is the script that was started. A test imports it and
 * calls runPromote itself.
 */
function startedAsScript(): boolean {
  const entry = process.argv[1];
  if (entry === undefined) return false;
  try {
    return realpathSync(entry) === fileURLToPath(import.meta.url);
  } catch {
    return false;
  }
}

if (startedAsScript()) {
  const { values } = parseArgs({
    options: {
      project: { type: 'string' },
      'dry-run': { type: 'boolean', default: false },
    },
  });
  const queue = await queueFromEnv(process.env);
  const { db, pool } = createDb();
  try {
    const outcome = await runPromote(db, queue, {
      project: values.project,
      dryRun: values['dry-run'],
    });
    for (const line of outcome.lines) console.log(line);
    if (outcome.error !== null) console.error(outcome.error);
    process.exitCode = outcome.exitCode;
    // The local queue delivers in this process: wait for it to finish.
    if (queue && 'idle' in queue) {
      await (queue as { idle(): Promise<void> }).idle();
    }
  } finally {
    await pool.end();
  }
}
