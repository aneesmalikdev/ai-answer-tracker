// Loads the JSON files in seed/ into the database: one project with its brands
// and prompts, and the rows of the `engines` table.
//
// Running it again is safe. It adds what is missing and updates what changed,
// and it never deletes a row or deactivates a prompt: removing a brand or a
// prompt is a deliberate change made through the API, not a side effect of
// editing a file.

import { brands, engines, projects, prompts, type Database } from '@tracker/db';
import { sql } from 'drizzle-orm';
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

/**
 * Creates the project, or renames it, then adds its brands and prompts.
 * A brand that exists by name gets the file's aliases, domain, and case
 * setting. A prompt that exists by text is left as it is.
 */
export async function seedProject(
  db: Database,
  file: SeedProjectFile,
): Promise<{ projectId: number; brands: number; newPrompts: number }> {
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

    return { projectId, brands: file.brands.length, newPrompts: added.length };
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
