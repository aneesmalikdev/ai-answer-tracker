// Loads the JSON files in seed/ into the database: one project with its brands
// and prompts, and the rows of the `engines` table.
//
// Running it again is safe. It adds what is missing and updates what changed.
// It never deactivates a prompt, and it deletes a brand only when asked to
// (`prune`): removing something is a deliberate change, not a side effect of
// editing a file.

import {
  brands,
  citations,
  engines,
  mentions,
  projects,
  prompts,
  type Database,
} from '@tracker/db';
import { and, eq, inArray, notInArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import { EngineIdSchema } from '../contracts/engine.ts';

// The seed files use snake_case keys, like the columns they fill.
// `strictObject` rejects unknown keys, so a misspelt `case_sensitive` fails
// instead of quietly becoming `false`.

/** Where a value was checked, for the person who maintains the file. Not stored. */
const provenance = {
  source_url: z.url().optional(),
  checked_on: z.iso.date().optional(),
  note: z.string().optional(),
};

/** A registrable domain in lower case, such as `peec.ai`: no scheme, path, or `www.` */
const DomainSchema = z
  .string()
  .regex(/^(?!www\.)[a-z0-9-]+(\.[a-z0-9-]+)+$/, 'Expected a bare domain');

const SeedBrandSchema = z.strictObject({
  name: z.string().trim().min(1),
  aliases: z.array(z.string().trim().min(1)).default([]),
  domain: DomainSchema.nullable().default(null),
  case_sensitive: z.boolean().default(false),
  ...provenance,
});

/** Fails with a readable message when two entries share a key. */
function unique<T>(key: (item: T) => string, what: string) {
  return (items: T[], ctx: z.RefinementCtx) => {
    const seen = new Set<string>();
    for (const item of items) {
      if (seen.has(key(item))) {
        ctx.addIssue({
          code: 'custom',
          message: `Duplicate ${what}: ${key(item)}`,
        });
      }
      seen.add(key(item));
    }
  };
}

export const SeedProjectFileSchema = z.strictObject({
  project: z.strictObject({
    slug: z
      .string()
      .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/, 'Expected a kebab-case slug'),
    name: z.string().trim().min(1),
  }),
  brands: z
    .array(SeedBrandSchema)
    .superRefine(unique((brand) => brand.name, 'brand name')),
  prompts: z
    .array(z.strictObject({ text: z.string().trim().min(1) }))
    .superRefine(unique((prompt) => prompt.text, 'prompt')),
});

export const SeedEnginesFileSchema = z.strictObject({
  engines: z
    .array(
      z.strictObject({
        id: EngineIdSchema,
        label: z.string().trim().min(1),
        model: z.string().trim().min(1),
        web_search: z.boolean(),
        enabled: z.boolean(),
        ...provenance,
      }),
    )
    .superRefine(unique((engine) => engine.id, 'engine id')),
});

export type SeedProjectFile = z.infer<typeof SeedProjectFileSchema>;
export type SeedEnginesFile = z.infer<typeof SeedEnginesFileSchema>;

export interface SeedProjectResult {
  projectId: number;
  brands: number;
  newPrompts: number;
  /** Brands deleted because the file no longer lists them. 0 without `prune`. */
  removedBrands: number;
}

/**
 * Creates the project, or renames it, then adds its brands and prompts.
 * A brand that exists by name gets the file's aliases, domain, and case
 * setting. A prompt that exists by text is left as it is.
 *
 * With `prune`, the project's brands that the file does not list are deleted,
 * with their mentions; a citation on such a brand's site stays, linked to no
 * brand. The other mentions of those answers keep their old positions until
 * the answers are parsed again, so run a backfill afterwards.
 */
export async function seedProject(
  db: Database,
  file: SeedProjectFile,
  opts: { prune?: boolean } = {},
): Promise<SeedProjectResult> {
  return db.transaction(async (tx) => {
    const [project] = await tx
      .insert(projects)
      .values(file.project)
      .onConflictDoUpdate({
        target: projects.slug,
        set: { name: sql`excluded.name` },
      })
      .returning({ id: projects.id });
    // An insert with `on conflict do update` always returns its row.
    const projectId = project!.id;

    if (file.brands.length > 0) {
      await tx
        .insert(brands)
        .values(
          file.brands.map((brand) => ({
            projectId,
            name: brand.name,
            aliases: brand.aliases,
            domain: brand.domain,
            caseSensitive: brand.case_sensitive,
          })),
        )
        .onConflictDoUpdate({
          target: [brands.projectId, brands.name],
          set: {
            aliases: sql`excluded.aliases`,
            domain: sql`excluded.domain`,
            caseSensitive: sql`excluded.case_sensitive`,
          },
        });
    }

    const added =
      file.prompts.length === 0
        ? []
        : await tx
            .insert(prompts)
            .values(file.prompts.map(({ text }) => ({ projectId, text })))
            .onConflictDoNothing({ target: [prompts.projectId, prompts.text] })
            .returning({ id: prompts.id });

    let removedBrands = 0;
    if (opts.prune) {
      const gone = await tx
        .select({ id: brands.id })
        .from(brands)
        .where(
          and(
            eq(brands.projectId, projectId),
            notInArray(
              brands.name,
              file.brands.map((brand) => brand.name),
            ),
          ),
        );
      const ids = gone.map((brand) => brand.id);
      if (ids.length > 0) {
        await tx.delete(mentions).where(inArray(mentions.brandId, ids));
        await tx
          .update(citations)
          .set({ brandId: null })
          .where(inArray(citations.brandId, ids));
        await tx.delete(brands).where(inArray(brands.id, ids));
      }
      removedBrands = ids.length;
    }

    return {
      projectId,
      brands: file.brands.length,
      newPrompts: added.length,
      removedBrands,
    };
  });
}

/**
 * Writes the engines file into the `engines` table. The file is the only
 * source of these rows, so an existing engine takes every value from it.
 */
export async function seedEngines(
  db: Database,
  file: SeedEnginesFile,
): Promise<{ engines: number }> {
  if (file.engines.length > 0) {
    await db
      .insert(engines)
      .values(
        file.engines.map((engine) => ({
          id: engine.id,
          label: engine.label,
          model: engine.model,
          webSearch: engine.web_search,
          enabled: engine.enabled,
        })),
      )
      .onConflictDoUpdate({
        target: engines.id,
        set: {
          label: sql`excluded.label`,
          model: sql`excluded.model`,
          webSearch: sql`excluded.web_search`,
          enabled: sql`excluded.enabled`,
        },
      });
  }
  return { engines: file.engines.length };
}
