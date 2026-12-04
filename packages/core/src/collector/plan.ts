// Step 1 of a run: create the run for this slot and one `pending` response
// for every active prompt, enabled engine, and sample number.

import { runs, type Database, type RunRow, type RunTrigger } from '@tracker/db';
import { and, eq, sql } from 'drizzle-orm';
import type { EngineId } from '../contracts/engine.ts';

/** The slot `at` belongs to: the start of its hour, in UTC. */
export function slotOf(at: Date): Date {
  const slot = new Date(at);
  slot.setUTCMinutes(0, 0, 0);
  return slot;
}

export interface PlanOptions {
  projectId: number;
  slot: Date;
  trigger: RunTrigger;
  samplesPerPrompt: number;
  /** The engines to ask. Of these, only the ones enabled in `engines` get rows. */
  engineIds: readonly EngineId[];
  /** Asks only the first this-many active prompts, by id: for a cheap trial run. */
  promptLimit?: number;
}

/**
 * Returns the run of this project and slot, creating it and its responses
 * when it does not exist yet. `created` says which happened.
 *
 * A run is planned once, in one transaction, so it never exists without its
 * responses. When the collector starts again for a slot that already has a
 * run, it keeps that run's responses as they are: a prompt added in between
 * goes into the next slot's run.
 */
export async function planRun(
  db: Database,
  opts: PlanOptions,
): Promise<{ run: RunRow; created: boolean }> {
  if (opts.engineIds.length === 0) {
    throw new Error('planRun needs at least one engine');
  }

  return db.transaction(async (tx) => {
    // When two collectors start at once, the second waits here on the unique
    // key (project_id, slot) until the first commits, then inserts nothing.
    const [created] = await tx
      .insert(runs)
      .values({
        projectId: opts.projectId,
        slot: opts.slot,
        trigger: opts.trigger,
        status: 'planned',
        samplesPerPrompt: opts.samplesPerPrompt,
      })
      .onConflictDoNothing({ target: [runs.projectId, runs.slot] })
      .returning();

    if (!created) {
      const [existing] = await tx
        .select()
        .from(runs)
        .where(
          and(eq(runs.projectId, opts.projectId), eq(runs.slot, opts.slot)),
        );
      return { run: existing!, created: false };
    }

    // One row per prompt, engine, and sample number, numbered from 1. A
    // LIMIT of null means no limit.
    await tx.execute(sql`
      insert into responses (run_id, prompt_id, engine_id, sample_no)
      select ${created.id}, p.id, e.id, s.n
      from (
        select id from prompts
        where project_id = ${opts.projectId} and active
        order by id
        limit ${opts.promptLimit ?? null}
      ) as p
      cross join engines as e
      cross join generate_series(1, ${opts.samplesPerPrompt}::int) as s (n)
      where e.enabled and e.id in ${opts.engineIds}
      on conflict do nothing
    `);

    return { run: created, created: true };
  });
}
