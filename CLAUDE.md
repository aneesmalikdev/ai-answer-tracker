# AI answer tracker

Asks a fixed list of buyer-style prompts to four AI engines on a schedule, stores every answer in PostgreSQL, parses which tracked brands each answer names, and shows the results on a public dashboard. Decisions so far are in `DECISIONS.md`.

## Commands

Run from the repository root. Needs Node.js 24 or newer (CI runs 26), pnpm 12, and Docker.

- `pnpm install`
- `docker compose up -d` starts PostgreSQL 18 on localhost:5432.
- `pnpm db:migrate` applies `packages/db/migrations/*.sql`.
- `pnpm seed` loads `seed/*.json`. When the file changes a brand's aliases, domain, or case setting, the seed parses the stored answers that concern it again. It fails, changing nothing, when a promoted brand and a listed brand match the same words and cannot be made one. `pnpm seed --prune` also deletes the brands a person added that the file no longer lists, and the promoted brands the file ignores or covers; raise `PARSER_VERSION` and run `pnpm parse:backfill` after it. A brand removed this way is promoted again if the answers keep naming it; add it to `ignored_products` to keep it out. `pnpm collect --project ai-search-visibility-tools` runs the collector once; it uses the fake engine unless `ENGINE_MODE=live`.
- `pnpm parse:backfill` enqueues a parse task for every answer the current parser has not parsed. It needs `WORKER_URL` and a running worker.
- `pnpm analyse:backfill` does the same for the model stage: every parsed answer the current `ANALYSIS_VERSION` has not read. The worker must run with `ANALYSIS_PROVIDER` set; locally, `ANALYSIS_PROVIDER=fake`.
- `pnpm promote` adds the untracked products that enough recent answers name as brands, at most 5 a run (the rule is in `packages/core/src/analysis/promote.ts`). A product is counted under every name that holds its name. A name that clashes with a brand or an ignored name, or that may be an ordinary word, is printed for a person and not added. The job then parses the stored answers that name or cite a new brand again, also a brand the seed file added, and on every run asks the model stage for the readings of its projects that miss a brand; that needs `WORKER_URL` and a worker with `ANALYSIS_PROVIDER`. `--dry-run` prints what it would add. `ignored_products` in the seed file lists what it must never add.
- `pnpm test` runs every test. PostgreSQL must be running.
- `pnpm test --project @tracker/db` runs one package: `@tracker/api`, `@tracker/worker`, `@tracker/core`, `@tracker/db`, or `@tracker/web`.
- `pnpm test packages/db/src/migrate.test.ts` runs one file.
- `pnpm lint` runs ESLint and the Prettier check. `pnpm exec prettier --write <path>` formats your files.
- `pnpm typecheck` runs `tsc` in every package.
- `pnpm --filter @tracker/api dev` starts an app. Local ports: api 4000, worker 4001, web 3000. The dashboard needs the API running.
- `pnpm --filter @tracker/web build` builds the dashboard. It is the only package with a build step.

## Layout

- `apps/api` and `apps/worker` are Fastify services.
- `apps/web` is the dashboard: Next.js (App Router), the design's stylesheet `src/app/design.css` (its class names are the designer's prototype's), and Tailwind CSS utilities beside it. Charts are SVG drawn on the server. Its server components read everything from the API through `src/lib/api.ts`; it has no database access. It imports only `@tracker/core` (the contracts). Next.js has changed since most examples were written: read the guide in `apps/web/node_modules/next/dist/docs/` before changing how a page fetches, caches, or handles errors.
- `Dockerfile` builds one image for every workload but the dashboard, which has `apps/web/Dockerfile`. `infra/setup.sh <step>` holds every `gcloud` command; only Anees runs it.
- `packages/db` holds the SQL migrations, the Drizzle schema, `createDb()`, and the test helper.
- `packages/core/src/contracts` holds the shared types and zod schemas. `@tracker/core` exports exactly this folder.
- `packages/core/src/<engines|collector|queue|parser|analysis>/index.ts` and `src/prices.ts` are mapped to `@tracker/core/<name>`. `analysis` is the model stage: a language model reads each parsed answer for sentiment, role, strengths, and other products. It is off unless `ANALYSIS_PROVIDER` is set.

## Code rules

Node.js runs the `.ts` files as they are. There is no build step and no `dist`.

- A relative import names the file with its extension: `import { x } from './x.ts'`. In `apps/web`, imports inside the app use the `@/` alias (`@/lib/format`), which Next.js resolves.
- Everything `apps/web` uses is a development dependency, because `next build` bundles it. A production dependency there would be installed into the other workloads' image.
- Import types with `import type`, or `import { type X }`.
- No enums, namespaces, or constructor parameter properties.
- Ids are JavaScript numbers. In raw SQL, `count(*)`, `sum()`, and `avg()` come back from `pg` as strings, so cast them: `::int`, `::float8`.
- A database test calls `createTestDatabase()` from `@tracker/db/testing` in `beforeAll` and `t.drop()` in `afterAll`. Every test file gets its own migrated database.
- Tests and local development use the fake engine adapter and the fake analyser. No test calls a paid API.
- New environment variables go into `.env.example` with no value.
- Do not change `packages/core/src/contracts` without asking Anees. The other packages are built against it.
- A schema change is a new numbered file (`0002_<name>.sql`) plus the matching edit to `packages/db/src/schema.ts`. Never edit a migration that has been applied.

## Rules for every session

- Fresh code only. Write everything for this repository. Do not copy code, prompts, data, schemas, or response formats from another project or product, and do not model anything on a commercial API.
- Ask Anees before anything that costs money or goes public: a paid API call, a GCP resource, a deploy, or making the repository public.
- Never read, print, or ask for a key. Keys live in `.env` (git-ignored) and in Secret Manager. `.claude/settings.json` denies reading `.env` files.
- Check current documentation; do not recall it. This covers model ids, API shapes, prices, CLI flags, and library versions.
- Stay in the scope of the step you are given, and meet its "done when" list before starting anything else.

## How the work goes

Anees reads the code after the build is finished, so the work does not stop for a review between steps.

1. Read `project-plan.md` before the first step. It is the build plan, a local file that is not committed.
2. Work directly on `main`. Do not commit or push: Anees does. Stage the finished step and suggest one commit with a message that names it.
3. Say when `pnpm lint`, `pnpm typecheck`, and `pnpm test` pass.
4. After a push, watch the CI run and fix it if it fails.
5. Draft the step's entry in `DECISIONS.md`: chosen, rejected, and why. Anees rewrites it in his own words.
