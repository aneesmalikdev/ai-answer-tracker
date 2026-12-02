# AI answer tracker

Asks a fixed list of buyer-style prompts to four AI engines on a schedule, stores every answer in PostgreSQL, parses which tracked brands each answer names, and shows the results on a public dashboard. Decisions so far are in `DECISIONS.md`.

## Commands

Run from the repository root. Needs Node.js 24 or newer (CI runs 26), pnpm 12, and Docker.

- `pnpm install`
- `docker compose up -d` starts PostgreSQL 18 on localhost:5432.
- `pnpm db:migrate` applies `packages/db/migrations/*.sql`.
- `pnpm test` runs every test. PostgreSQL must be running.
- `pnpm test --project @tracker/db` runs one package: `@tracker/api`, `@tracker/worker`, `@tracker/core`, `@tracker/db`, or `@tracker/web`.
- `pnpm test packages/db/src/migrate.test.ts` runs one file.
- `pnpm lint` runs ESLint and the Prettier check. `pnpm exec prettier --write <path>` formats your files.
- `pnpm typecheck` runs `tsc` in every package.
- `pnpm --filter @tracker/api dev` starts an app. Local ports: api 4000, worker 4001, web 3000.

## Layout

- `apps/api` and `apps/worker` are Fastify services. `apps/web` is a placeholder until the dashboard is scaffolded. Next.js then needs `transpilePackages: ['@tracker/core']` in its config and `allowImportingTsExtensions` in its `tsconfig.json`, because `@tracker/core` is TypeScript source.
- `packages/db` holds the SQL migrations, the Drizzle schema, `createDb()`, and the test helper.
- `packages/core/src/contracts` holds the shared types and zod schemas. `@tracker/core` exports exactly this folder.
- `packages/core/src/<engines|collector|queue|parser>/index.ts` and `src/prices.ts` are already mapped to `@tracker/core/<name>`. Their owners create the files.

## Code rules

Node.js runs the `.ts` files as they are. There is no build step and no `dist`.

- A relative import names the file with its extension: `import { x } from './x.ts'`.
- Import types with `import type`, or `import { type X }`.
- No enums, namespaces, or constructor parameter properties.
- Ids are JavaScript numbers. In raw SQL, `count(*)`, `sum()`, and `avg()` come back from `pg` as strings, so cast them: `::int`, `::float8`.
- A database test calls `createTestDatabase()` from `@tracker/db/testing` in `beforeAll` and `t.drop()` in `afterAll`. Every test file gets its own migrated database.
- Tests and local development use the fake engine adapter. No test calls a paid API.
- New environment variables go into `.env.example` with no value.

## Rules for every session

- Fresh code only. Write everything for this repository. Do not copy code, prompts, data, schemas, or response formats from another project or product, and do not model anything on a commercial API.
- Ask Anees before anything that costs money or goes public: a paid API call, a GCP resource, a deploy, or making the repository public.
- Never read, print, or ask for a key. Keys live in `.env` (git-ignored) and in Secret Manager. `.claude/settings.json` denies reading `.env` files.
- Check current documentation; do not recall it. This covers model ids, API shapes, prices, CLI flags, and library versions.
- Stay in the scope your prompt gives you, and meet its "done when" list before starting anything else.

## Parallel work

Several sessions build at the same time, each on its own branch.

- Edit only the folders your prompt assigns you. If you need a change anywhere else, including the root config files, ask Anees.
- Do not change `packages/core/src/contracts` without asking Anees. Every track builds against it.
- Only one session writes migrations. A schema change is a new numbered file (`0002_<name>.sql`) plus the matching edit to `packages/db/src/schema.ts`. Never edit a file that has been applied.
- Write your decisions (chosen, rejected, why) to `decisions/<track>.md`, not to `DECISIONS.md`, so branches do not conflict.
- A new dependency changes `pnpm-lock.yaml`. If it conflicts in a merge, run `pnpm install` and commit the result.
- Before you finish, `pnpm lint`, `pnpm typecheck`, and `pnpm test` must pass.
