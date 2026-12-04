// Rows the collector tests start from. Not exported from the package.

import { engines, projects, prompts, type Database } from '@tracker/db';
import type { EngineId } from '../contracts/engine.ts';

/** Creates a project with `promptCount` active prompts and the given engines. */
export async function insertProject(
  db: Database,
  opts: { promptCount: number; engineIds: readonly EngineId[]; slug?: string },
): Promise<{ projectId: number; promptIds: number[] }> {
  const [project] = await db
    .insert(projects)
    .values({ slug: opts.slug ?? 'demo', name: 'Demo' })
    .returning({ id: projects.id });
  const projectId = project!.id;

  const rows =
    opts.promptCount === 0
      ? []
      : await db
          .insert(prompts)
          .values(
            Array.from({ length: opts.promptCount }, (_, i) => ({
              projectId,
              text: `Question ${i + 1}?`,
            })),
          )
          .returning({ id: prompts.id });

  await db
    .insert(engines)
    .values(
      opts.engineIds.map((id) => ({
        id,
        label: `${id} test engine`,
        model: `${id}-model`,
        webSearch: true,
      })),
    )
    .onConflictDoNothing();

  return { projectId, promptIds: rows.map((row) => row.id) };
}
