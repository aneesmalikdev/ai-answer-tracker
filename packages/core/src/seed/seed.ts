// Loads the JSON files in seed/ into the database: one project with its brands
// and prompts, and the rows of the `engines` table.
//
// Running it again is safe. It adds what is missing and updates what changed.
// It never deactivates a prompt, and it deletes a brand only when asked to
// (`prune`): removing something is a deliberate change, not a side effect of
// editing a file.
//
// Brands also come from the promotion step (analysis/promote.ts), which
// marks each with a `promotions` row. The file does not list those, and
// seeding leaves them alone. A promoted brand the file does list is the
// file's from then on: it gets the file's values and loses its promotion
// row. That also holds when the file lists it under another spelling, such
// as "RankPrompt" for a promoted "Rank Prompt": the row is renamed, so two
// brands never count the same words. `ignored_products` names what the
// promotion step must never add.

import {
  brands,
  citations,
  engines,
  ignoredProducts,
  mentions,
  projects,
  promotions,
  prompts,
  type Database,
} from '@tracker/db';
import { and, asc, eq, inArray, notInArray, sql } from 'drizzle-orm';
import * as z from 'zod';
import { nameKey } from '../analysis/check.ts';
import { EngineIdSchema } from '../contracts/engine.ts';
import { parseAnswer } from '../parser/parse.ts';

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
  /**
   * Things the answers name that are not products of the tracked kind, such
   * as the assistants themselves. They are never promoted to a brand and
   * never listed among the untracked products. A name covers every product
   * that holds it as whole words: "Gemini" also covers "Google Gemini".
   */
  ignored_products: z
    .array(z.strictObject({ name: z.string().trim().min(1), ...provenance }))
    .superRefine(unique((product) => nameKey(product.name), 'ignored product'))
    .default([]),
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
/** A parsed file whose `ignored_products` may be left out: none. */
export type SeedProjectFileInput = Omit<SeedProjectFile, 'ignored_products'> &
  Partial<Pick<SeedProjectFile, 'ignored_products'>>;
export type SeedEnginesFile = z.infer<typeof SeedEnginesFileSchema>;

/** A brand as it is matched: its name and its other spellings. */
interface NameForms {
  name: string;
  aliases: readonly string[];
}

const formsOf = (brand: NameForms) => [brand.name, ...brand.aliases];

/**
 * Whether the parser finds a name or alias of `inner` in a form of `outer`,
 * as whole words. Capitals are ignored: a case setting says how answers are
 * matched, not whether two names are one product.
 */
function holds(outer: NameForms, inner: NameForms): boolean {
  const brand = {
    id: 1,
    name: inner.name,
    aliases: [...inner.aliases],
    caseSensitive: false,
    domain: null,
  };
  return formsOf(outer).some(
    (text) =>
      parseAnswer({ text, citations: [], brands: [brand] }).mentions.length > 0,
  );
}

/**
 * Whether two brands would count the same words: a name or alias has the
 * same name key on both sides ("Rank Prompt", "RankPrompt"), or one side's
 * form sits inside a form of the other ("Goodie", "Goodie AI"). The
 * promotion step keeps such a product out by the same two checks.
 */
function shareWords(a: NameForms, b: NameForms): boolean {
  const keys = new Set(formsOf(a).map(nameKey));
  keys.delete('');
  return (
    formsOf(b).some((form) => keys.has(nameKey(form))) ||
    holds(a, b) ||
    holds(b, a)
  );
}

const sameMembers = (a: readonly string[], b: readonly string[]) => {
  const left = new Set(a);
  const right = new Set(b);
  return left.size === right.size && [...left].every((x) => right.has(x));
};

const quoted = (names: readonly string[]) =>
  names.map((name) => `"${name}"`).join(', ');

export interface SeedProjectResult {
  projectId: number;
  brands: number;
  newPrompts: number;
  /**
   * The brands that existed and are matched differently now: the file
   * changed their aliases, domain, or case setting, or renamed them in a
   * takeover. The answers stored before know nothing of it, so the caller
   * parses them again (`reparseForBrands`). A new brand is not in the list:
   * `reparseForNewBrands` finds it by its age.
   */
  changedBrandIds: number[];
  /** Promoted brands that now carry the name the file lists them under. */
  renamedBrands: { from: string; to: string }[];
  /**
   * Brands deleted: a person's brands the file no longer lists, and promoted
   * brands the file now ignores or covers with a listed brand. 0 without
   * `prune`.
   */
  removedBrands: number;
  ignoredProducts: number;
}

/**
 * Creates the project, or renames it, then adds its brands and prompts.
 * A brand that exists by name gets the file's aliases, domain, and case
 * setting. A prompt that exists by text is left as it is.
 *
 * A promoted brand the file does not list by name, but which shares words
 * with a listed brand (`shareWords`), is taken over when that is the one
 * listed brand it shares words with and no brand has that name yet: the row
 * gets the file's name and values and keeps its id, mentions, and readings.
 * In every other case two brands would count the same words, so the seed
 * fails with a message that names them, and nothing is written; with
 * `prune` the promoted brand is deleted instead.
 *
 * The project's ignored products become exactly the file's list.
 *
 * With `prune`, the brands a person added that the file does not list are
 * deleted, with their mentions; a citation on such a brand's site stays,
 * linked to no brand. A promoted brand is deleted only when the file ignores
 * its name, or lists a brand that shares words with it; otherwise it is
 * kept. The other mentions of those answers keep their old positions until
 * the answers are parsed again, so run a backfill afterwards.
 */
export async function seedProject(
  db: Database,
  input: SeedProjectFileInput,
  opts: { prune?: boolean } = {},
): Promise<SeedProjectResult> {
  const file: SeedProjectFile = { ignored_products: [], ...input };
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

    // The brands as they are stored, before the file is applied.
    const stored = await tx
      .select({
        id: brands.id,
        name: brands.name,
        aliases: brands.aliases,
        domain: brands.domain,
        caseSensitive: brands.caseSensitive,
        promoted: promotions.brandId,
      })
      .from(brands)
      .leftJoin(promotions, eq(promotions.brandId, brands.id))
      .where(eq(brands.projectId, projectId))
      .orderBy(asc(brands.id));

    // A promoted brand the file lists under another spelling.
    const listed = new Set(file.brands.map((brand) => brand.name));
    const taken = new Set(stored.map((brand) => brand.name));
    const changed = new Set<number>();
    const renamedBrands: SeedProjectResult['renamedBrands'] = [];
    for (const brand of stored) {
      if (brand.promoted === null || listed.has(brand.name)) continue;
      const sharing = file.brands.filter((entry) => shareWords(brand, entry));
      const only = sharing[0];
      if (only === undefined) continue;
      if (sharing.length === 1 && !taken.has(only.name)) {
        await tx
          .update(brands)
          .set({ name: only.name })
          .where(eq(brands.id, brand.id));
        renamedBrands.push({ from: brand.name, to: only.name });
        taken.add(only.name);
        changed.add(brand.id);
        brand.name = only.name;
      } else if (!opts.prune) {
        throw new Error(
          `The promoted brand "${brand.name}" and the listed ` +
            `${sharing.length === 1 ? 'brand' : 'brands'} ` +
            `${quoted(sharing.map((entry) => entry.name))} match the same ` +
            'words, so an answer would count for both. The project was ' +
            `not changed. \`pnpm seed --prune\` deletes "${brand.name}" ` +
            'and its mentions; or change the file so that the names differ.',
        );
      }
      // With prune, the rule below deletes it.
    }

    // An existing brand the file matches differently from now on.
    const storedByName = new Map(stored.map((brand) => [brand.name, brand]));
    for (const entry of file.brands) {
      const brand = storedByName.get(entry.name);
      if (
        brand !== undefined &&
        (!sameMembers(brand.aliases, entry.aliases) ||
          brand.domain !== entry.domain ||
          brand.caseSensitive !== entry.case_sensitive)
      ) {
        changed.add(brand.id);
      }
    }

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
            // The time of the insert, not of the transaction's start: the
            // project row is locked by now, so every parse that read the old
            // brand list has an earlier `parsed_at`. Set for a new row only.
            createdAt: sql`clock_timestamp()`,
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
      // A promoted brand the file lists is the file's from now on.
      const listedIds = tx
        .select({ id: brands.id })
        .from(brands)
        .where(
          and(
            eq(brands.projectId, projectId),
            inArray(
              brands.name,
              file.brands.map((brand) => brand.name),
            ),
          ),
        );
      await tx.delete(promotions).where(inArray(promotions.brandId, listedIds));
    }

    const ignoredKeys = file.ignored_products.map((p) => nameKey(p.name));
    await tx
      .delete(ignoredProducts)
      .where(
        and(
          eq(ignoredProducts.projectId, projectId),
          notInArray(ignoredProducts.nameKey, ignoredKeys),
        ),
      );
    if (file.ignored_products.length > 0) {
      await tx
        .insert(ignoredProducts)
        .values(
          file.ignored_products.map((product) => ({
            projectId,
            name: product.name,
            nameKey: nameKey(product.name),
          })),
        )
        .onConflictDoUpdate({
          target: [ignoredProducts.projectId, ignoredProducts.nameKey],
          set: { name: sql`excluded.name` },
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
      // What the file says a promoted brand must not be. An ignored name
      // covers it by its name key, or as whole words in the promoted name,
      // the two ways the promotion step reads the ignore list. A listed
      // brand covers it when the two share words.
      const ignoredKeySet = new Set(ignoredKeys);
      const isCovered = (brand: NameForms) =>
        ignoredKeySet.has(nameKey(brand.name)) ||
        file.ignored_products.some((product) =>
          holds(
            { name: brand.name, aliases: [] },
            { name: product.name, aliases: [] },
          ),
        ) ||
        file.brands.some((entry) => shareWords(brand, entry));
      // `stored` is as old as the start; a brand renamed above is listed now.
      const ids = stored
        .filter(
          (brand) =>
            !listed.has(brand.name) &&
            (brand.promoted === null || isCovered(brand)),
        )
        .map((brand) => brand.id);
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
      changedBrandIds: [...changed].sort((a, b) => a - b),
      renamedBrands,
      removedBrands,
      ignoredProducts: file.ignored_products.length,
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
