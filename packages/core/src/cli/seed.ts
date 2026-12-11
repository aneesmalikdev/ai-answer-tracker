// `pnpm seed`: loads seed/engines.json and seed/demo-project.json into
// DATABASE_URL, or into the docker-compose database when it is not set.
// Run `pnpm db:migrate` first.
//
//   --prune   also delete the brands a person added that the file no longer
//             lists, and the promoted brands that the file now ignores or
//             covers with a listed brand, with their mentions. Raise
//             PARSER_VERSION and run `pnpm parse:backfill` afterwards. A
//             brand removed this way is promoted again if the answers keep
//             naming it; add it to `ignored_products` to keep it out.
//
// A brand the file adds gets its mentions in the stored answers from
// `pnpm promote`, which parses those answers again.
//
// A brand that exists and gets other aliases, another domain, or another
// case setting, and a promoted brand the file takes over under another
// spelling, is matched differently from now on. The stored answers that
// concern such a brand are parsed again here, after the seed is stored.
// `pnpm promote` (or `pnpm analyse:backfill`) then asks the model stage for
// the new mentions.
//
// The seed fails, and changes nothing in the project, when a promoted brand
// and a listed brand would count the same words; the message names both.

import { readFile } from 'node:fs/promises';
import { createDb, databaseUrl } from '@tracker/db';
import { reparseForBrands } from '../parser/store.ts';
import {
  seedEngines,
  SeedEnginesFileSchema,
  seedProject,
  SeedProjectFileSchema,
} from '../seed/seed.ts';

const seedDir = new URL('../../../../seed/', import.meta.url);

async function readJson(name: string): Promise<unknown> {
  return JSON.parse(await readFile(new URL(name, seedDir), 'utf8'));
}

// Validate both files before writing anything.
const enginesFile = SeedEnginesFileSchema.parse(await readJson('engines.json'));
const projectFile = SeedProjectFileSchema.parse(
  await readJson('demo-project.json'),
);

const { db, pool } = createDb();
try {
  const engines = await seedEngines(db, enginesFile);
  const project = await seedProject(db, projectFile, {
    prune: process.argv.includes('--prune'),
  });
  // Print where the rows went, without the password.
  const { host, pathname } = new URL(databaseUrl());
  console.log(
    `Seeded ${host}${pathname}: ${engines.engines} engines; project ` +
      `"${projectFile.project.slug}" (id ${project.projectId}) with ` +
      `${project.brands} brands and ${project.newPrompts} new prompts; ` +
      `${project.removedBrands} brands removed; ` +
      `${project.ignoredProducts} ignored products`,
  );
  for (const { from, to } of project.renamedBrands) {
    console.log(
      `The promoted brand "${from}" is now the listed brand "${to}", with ` +
        "the file's aliases. It keeps its mentions.",
    );
  }

  const changed = project.changedBrandIds;
  if (changed.length > 0) {
    const brandCount = `${changed.length} ${changed.length === 1 ? 'brand is' : 'brands are'}`;
    try {
      const parsed = await reparseForBrands(db, project.projectId, changed);
      console.log(
        `${brandCount} matched differently now: parsed ${parsed.length} ` +
          `stored ${parsed.length === 1 ? 'answer' : 'answers'} again. ` +
          '`pnpm promote` (or `pnpm analyse:backfill`) then asks the model ' +
          'stage for the new mentions.',
      );
    } catch (error) {
      // The seed is stored, and a second run would find nothing changed.
      console.error(
        `${brandCount} matched differently now (ids ${changed.join(', ')}), ` +
          'but the stored answers could not be parsed again: ' +
          `${error instanceof Error ? error.message : String(error)}. ` +
          'Raise PARSER_VERSION and run `pnpm parse:backfill` to repair it.',
      );
      process.exitCode = 1;
    }
  }
} finally {
  await pool.end();
}
