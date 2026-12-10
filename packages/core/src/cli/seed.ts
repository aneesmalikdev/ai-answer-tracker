// `pnpm seed`: loads seed/engines.json and seed/demo-project.json into
// DATABASE_URL, or into the docker-compose database when it is not set.
// Run `pnpm db:migrate` first.
//
//   --prune   also delete the project's brands that the file no longer lists,
//             with their mentions. Run `pnpm parse:backfill` afterwards.

import { readFile } from 'node:fs/promises';
import { createDb, databaseUrl } from '@tracker/db';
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
      `${project.removedBrands} brands removed`,
  );
} finally {
  await pool.end();
}
