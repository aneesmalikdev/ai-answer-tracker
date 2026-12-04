# AI answer tracker

Asks a fixed list of buyer-style prompts to four AI engines on a schedule, stores every answer in PostgreSQL, parses which tracked brands each answer names, and shows the results on a public dashboard. Decisions so far are in `DECISIONS.md`.

## Commands

Run from the repository root. Needs Node.js 24 or newer (CI runs 26), pnpm 12, and Docker.

- `pnpm install`
- `docker compose up -d` starts PostgreSQL 18 on localhost:5432.
- `pnpm db:migrate` applies `packages/db/migrations/*.sql`.
- `pnpm seed` loads `seed/*.json`. `pnpm collect --project ai-search-visibility-tools` runs the collector once; it uses the fake engine unless `ENGINE_MODE=live`.
- `pnpm test` runs every test. PostgreSQL must be running.
- `pnpm test --project @tracker/db` runs one package: `@tracker/api`, `@tracker/worker`, `@tracker/core`, `@tracker/db`, or `@tracker/web`.
- `pnpm test packages/db/src/migrate.test.ts` runs one file.
- `pnpm lint` runs ESLint and the Prettier check. `pnpm exec prettier --write <path>` formats your files.
- `pnpm typecheck` runs `tsc` in every package.
- `pnpm --filter @tracker/api dev` starts an app. Local ports: api 4000, worker 4001, web 3000.

## Layout

- `apps/api` and `apps/worker` are Fastify services. `apps/web` is a placeholder until the dashboard is scaffolded. Next.js then needs `transpilePackages: ['@tracker/core']` in its config and `allowImportingTsExtensions` in its `tsconfig.json`, because `@tracker/core` is TypeScript source.
- `Dockerfile` builds one image for every workload. `infra/setup.sh <step>` holds every `gcloud` command; only Anees runs it.
- `packages/db` holds the SQL migrations, the Drizzle schema, `createDb()`, and the test helper.
- `packages/core/src/contracts` holds the shared types and zod schemas. `@tracker/core` exports exactly this folder.
- `packages/core/src/<engines|collector|queue|parser>/index.ts` and `src/prices.ts` are already mapped to `@tracker/core/<name>`. Later steps create the files.

## Code rules

Node.js runs the `.ts` files as they are. There is no build step and no `dist`.

- A relative import names the file with its extension: `import { x } from './x.ts'`.
- Import types with `import type`, or `import { type X }`.
- No enums, namespaces, or constructor parameter properties.
- Ids are JavaScript numbers. In raw SQL, `count(*)`, `sum()`, and `avg()` come back from `pg` as strings, so cast them: `::int`, `::float8`.
- A database test calls `createTestDatabase()` from `@tracker/db/testing` in `beforeAll` and `t.drop()` in `afterAll`. Every test file gets its own migrated database.
- Tests and local development use the fake engine adapter. No test calls a paid API.
- New environment variables go into `.env.example` with no value.
- Do not change `packages/core/src/contracts` without asking Anees. The other packages are built against it.
- A schema change is a new numbered file (`0002_<name>.sql`) plus the matching edit to `packages/db/src/schema.ts`. Never edit a migration that has been applied.

## Rules for every session

- Fresh code only. Write everything for this repository. Do not copy code, prompts, data, schemas, or response formats from another project or product, and do not model anything on a commercial API.
- Ask Anees before anything that costs money or goes public: a paid API call, a GCP resource, a deploy, or making the repository public.
- Never read, print, or ask for a key. Keys live in `.env` (git-ignored) and in Secret Manager. `.claude/settings.json` denies reading `.env` files.
- Check current documentation; do not recall it. This covers model ids, API shapes, prices, CLI flags, and library versions.
- Stay in the scope of the step you are given, and meet its "done when" list before starting anything else.

## One step at a time, on main

Anees must be able to explain and defend every line of this project. So the work goes one step at a time, and he reviews each step before the next one starts.

1. Read `project-plan.md` before the first step. It is the build plan, a local file that is not committed. Do only the step you are given, then stop.
2. Before writing code, show the approach, the alternatives you rejected, and why. Wait for the go-ahead.
3. Work directly on `main`. Do not commit or push: leave the changes uncommitted so Anees can read the diff. Keep a change small enough to read in about 30 minutes, and pause partway for review if a step is larger.
   When several steps are built before he reviews them, save each one as a tree without committing (`GIT_INDEX_FILE=<tmp> git add -A && git write-tree`) and list the hashes. Before walking him through step N, run `git read-tree <tree of step N>`, so Source Control's "Staged Changes" shows that step alone. He commits it; then stage the next.
4. Say when `pnpm lint`, `pnpm typecheck`, and `pnpm test` pass.
5. After Anees approves, suggest one commit with a message that names the step. He commits and pushes. Then watch the CI run and fix it if it fails.
6. Draft the step's entry in `DECISIONS.md`: chosen, rejected, and why. Anees rewrites it in his own words.
7. Walk Anees through the diff. Then ask three questions a senior engineer would ask about the step, one at a time, and correct his answers.
