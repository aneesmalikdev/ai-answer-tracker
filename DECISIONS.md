# Decisions

What was chosen, what was rejected, and why. One entry per step, newest last.

## Phase 0: workspace, schema, tests, CI, and contracts (2 December 2026)

Versions were checked on the day, not recalled. Each choice below names what it was checked against.

### Runtime and language

**Node.js 26, which runs the TypeScript files directly. There is no build step.**
Node.js 26 is the active LTS line (since 28 October 2026), and its type stripping is stable and on by default: `node src/main.ts` works. `tsc` only checks types (`noEmit`). `.nvmrc` says 26, which is what CI uses. `engines` allows 24 as well, the previous LTS, where the same feature works.

- Rejected: compiling every package to `dist` with `tsc`. Tests and `pnpm db:migrate` would then need a build first, and every change to a shared package would need a rebuild before another package saw it.
- Rejected: `tsx`. It is a second tool doing what Node.js now does itself.
- The cost is three rules, each enforced by a compiler flag: imports name the `.ts` file (`allowImportingTsExtensions`), types are imported with `import type` (`verbatimModuleSyntax`), and no enums or parameter properties (`erasableSyntaxOnly`). One gap is left: an import of `./x.js` passes the type check and the tests but fails in Node.js, so an ESLint rule rejects it.

**TypeScript 6.0, not 7.0.**
TypeScript 7 is the `latest` tag on npm, but `typescript-eslint` supports TypeScript below 6.1 only, and the TypeScript 7.0 announcement says 7.0 ships without the compiler API that such tools need.

- Rejected: TypeScript 7 for `tsc` with TypeScript 6 installed beside it under an npm alias for ESLint. That is the route the TypeScript team documents, but it means two compilers that can disagree. Move to 7 when `typescript-eslint` supports it.

**Strict settings.** `strict` plus `noUncheckedIndexedAccess`, so `items[i]` is `T | undefined`. `lib` is `esnext` without `dom`, so browser globals do not type-check in server code. `types: ["node"]` is listed because TypeScript 6 no longer loads `@types` packages on its own.

### Workspace

**pnpm 12 workspaces with five packages:** `apps/api`, `apps/worker`, `apps/web`, `packages/core`, `packages/db`, named `@tracker/<folder>`. The names do not contain the project's name, so renaming the project touches no import.

- **Packages export their source.** Each `package.json` points `exports` at `./src/...ts`. Node.js, Vitest, and `tsc` all read the same files, and nothing has to be built before something else works.
- **`@tracker/core` exports only the contracts** (`src/contracts`): types, zod schemas, and constants. It needs zod and nothing else, so the dashboard can import it without pulling server code into the browser bundle. The implementation folders that later phases create (`engines`, `collector`, `queue`, `parser`, and `prices.ts`) are already listed in `exports` as `@tracker/core/<name>`, so the session that creates one does not edit a shared `package.json`.
- **Dependency order is `core` → `db`**, never the reverse, because the collector lives in `core` and needs the database. The contract files import `@tracker/db` only in tests.
- **Lint, format, type check, and test tools are installed once, at the root.**
- **`allowBuilds: protobufjs: false`.** pnpm 12 refuses to run a dependency's install script until the script is reviewed. The one that asked (`protobufjs`, through `@google-cloud/tasks`) only prints a version warning, so it stays off.
- **`vite` is `^8.4.0`, not 8.4.1.** pnpm 12 skips versions published less than a day ago, and 8.4.1 came out the same morning. The default was kept and no exception added.
- Rejected: Turborepo or Nx. With no build there is nothing for them to cache.

### Database

**PostgreSQL 18, the same major version locally, in CI, and on Cloud SQL.** PostgreSQL 19 was released on 19 November 2026. Cloud SQL's default is 18 and its version list does not include 19 yet.

**`docker-compose.yml`** has a fixed project name, so several checkouts on one machine share one server and do not fight over port 5432. The port is bound to `127.0.0.1` because the password is a known local value.

**The SQL files are the source of truth, applied by a small runner (`packages/db/src/migrate.ts`).** It applies `migrations/*.sql` in name order, each file in one transaction together with the row that records it in `schema_migrations`. An advisory lock makes a second migrator wait for the first.

- Rejected: generating migrations with `drizzle-kit` from `schema.ts`. The SQL would then be generated output with JSON snapshots beside it. The schema should stay readable as SQL, and snapshot files conflict when two branches change the schema.
- Rejected: Drizzle's own migrator. It needs the journal that `drizzle-kit` writes.
- The cost: `schema.ts` is written by hand and could drift from the SQL. `schema.test.ts` compares every table, column, type, nullability, and list of allowed status values with the migrated database and fails on any difference.

**Drizzle ORM 0.45 with the `pg` driver.** 0.45 is the stable release; 1.0 is still a release candidate. `pg` is the most widely used PostgreSQL driver for Node.js.

- Rejected: `postgres.js`. It would also work. It is less familiar to most readers.

**Ids are JavaScript numbers.** The columns are `bigint`, and Drizzle reads them with `mode: 'number'`. A number is exact up to 2^53 and can go into JSON; a BigInt cannot. `cost_usd` is read as a number for the same reason.

**Row types end in `Row`** (`ResponseRow`, `BrandRow`), so none of them hides a global such as `Response`.

**`DATABASE_URL` falls back to the docker-compose database** when it is not set, so a clean clone needs no `.env` to migrate and test. In production a missing `DATABASE_URL` is an error.

**`.env` is loaded by Node.js** (`--env-file-if-exists`), not by a `dotenv` dependency. Vitest does not load it, so tests cannot reach whatever `.env` points at.

### Tests

**Vitest 5, one root config.** Each workspace package is a test project, and `--project <name>` runs one.

**Every test file gets its own database.** `createTestDatabase()` creates a database with a random name on the local server, migrates it, and drops it afterwards. Files cannot see each other's rows, so several packages run their database tests at the same time.

- Rejected: wrapping each test in a transaction that is rolled back. The collector's tests need real commits on several connections (`for update skip locked`), and a rolled-back transaction cannot show that.
- Rejected: one shared database that is emptied between tests. Parallel files would empty each other's tables.
- Rejected: a schema per test file. It is lighter, but every connection must then set `search_path`.

**The contracts are tested against the schema at compile time.** `parser.test.ts` states that a parsed mention is a `mentions` row without the columns the worker adds. The check runs in `pnpm typecheck`, so a drift between `packages/core` and `packages/db` fails CI.

### Lint and format

**ESLint 10 with the recommended rules of `typescript-eslint`, and Prettier with one setting (single quotes).**

- Rejected: the type-aware rule sets. They catch unawaited promises, but every linted file must then belong to a `tsconfig`, which adds configuration. Revisit if a missing `await` causes a bug.
- `pnpm lint` also runs `prettier --check`, so formatting is enforced in CI. There is no script that formats the whole tree: with several sessions in one folder it would rewrite files that belong to someone else.
- ESLint 10 reads a config file placed inside a package for that package's files. The dashboard can add its own rules without editing the root config.

### CI

**One GitHub Actions job: lint, type check, migrate, test, with a PostgreSQL 18 service container.**

- `pnpm/setup` installs pnpm (from `packageManager`), Node.js (from `.nvmrc`), and the dependencies with a frozen lockfile. It is the action the pnpm documentation now recommends. It is pinned to a commit because it is third-party code.
- The service container uses the same user, password, and database as `docker-compose.yml`, so CI runs the same commands as a clean clone, with no `DATABASE_URL`.
- `permissions: contents: read`, because the job only reads the repository.

### Contracts (`packages/core/src/contracts`)

These are the interfaces between the parallel tracks. The engine and queue interfaces were fixed in the project's design before this phase. Where the design was silent or ambiguous, this is what was chosen.

**Engines.** `EngineAdapter`, `EngineAnswer`, and `EngineError` are the design's declarations, unchanged.

- `EngineError` gained a constructor, `new EngineError(kind, message, { httpStatus, retryAfterMs, cause })`. The design lists the fields only, and strict TypeScript does not allow a required field without one.
- The fake adapter takes one of the four real ids. The id type has four members, and the `engines` table holds the same four, so `fake` is not an id. Tests and local runs use four fakes behind the real ids.

**Queue.** `TaskQueue` is the design's interface, unchanged.

- Enqueueing a dedupe key the queue already holds resolves. It is not an error, because a duplicate is the case the key exists for.
- The parse queue is named `parse` (`PARSE_QUEUE`). The design does not name it.
- The parse payload is `{ responseId, parserVersion }`, both positive integers. The dedupe key format is a type, `parse-<responseId>-v<parserVersion>`.

**Parser.** `ParserInput` is the answer text, the adapter's citations, and the project's brands. `ParserOutput` is mentions and citations, with the field names of the two tables.

- The parser does not know the response id, and the version is a constant, so the worker adds `responseId` and `parserVersion` when it stores a result.
- `firstOffset` is a JavaScript string index into the NFKC-normalised text, because that is the text the parser matches on. Code that highlights a mention must normalise the answer the same way first.
- A brand whose domain is cited but whose name is not in the text has no mention. The `mentions` table requires a position and a snippet, and such a brand has neither. Its citation still carries the brand id.
- A brand's `domain` is its registrable domain in lower case (`example.com`). The parser compares it with the registrable domain of each cited URL, so seed data and the API must store it in that form.

**Metrics.** The design defines the metrics but not the response bodies.

- Every measured value is one of three objects, and each carries its sample size `n`: a rate (`value`, `count`, `n`), a mean (`value`, `n`), or percentiles (`p50`, `p95`, `n`). The schemas reject a value without samples, samples without a value, and a count above `n`.
- Rates are fractions from 0 to 1. The dashboard formats them.
- A day is the UTC date of the run's slot, not of the answer's completion, so all samples of one run fall on one day.
- `from` and `to` are inclusive days and both optional. Every response reports the first and last day that have data, which is the range the dashboard's footer prints.
- Visibility is grouped per brand: overall, per engine (a table row), and per day (a chart line). The brand, engine, and day combination is not returned, because no page shows it.
- Disagreement follows the metric's definition literally: among groups with at least 2 answers, the share whose answers do not all name the same first brand. An answer that names no tracked brand counts as "no brand". A group where no answer names a brand therefore counts as agreeing and stays in the sample.
- Set similarity counts two answers that both mention no brand as 1.
- Retry rate is the share of calls that needed more than one attempt. Latency percentiles cover successful calls. Cost per 1,000 calls is 1,000 times the mean estimated cost.

### Agent setup

`CLAUDE.md` carries the commands and the rules that every session needs. `.claude/settings.json` denies reading `.env` and `.env.*` and leaves `.env.example` readable. The rule was tested: a read of a file named `.env.<something>` was refused and `.env.example` opened.

## Contracts for the answer routes and the error body (2 December 2026)

Added after Phase 0 so the API and the dashboard can be built at the same time. Both are in `packages/core/src/contracts`.

### `GET /responses` and `GET /responses/:id` (`responses.ts`)

**The two routes, plus the metrics routes, carry everything the dashboard's pages show.** The list feeds the grid of one prompt and the "answers behind this number" links. The detail feeds the page of one answer. No contract was written for the project, brand, prompt, and run routes, because no page needs them.

- **The list takes filters the design does not name:** `projectId`, `brandId`, `status`, `from`, and `to`, besides run, prompt, and engine. A mention rate can only be traced to its answers with a brand filter and a day filter.
- **The list returns `total`,** the number of answers that match on all pages together. It is the number a reader compares with a sample size on the dashboard.
- **Paging is by id, newest first:** `limit` (100 by default, 500 at most) and `cursor`, the last id of the page before. Rejected: page numbers with an offset, which skip or repeat rows when new answers arrive between two requests.
- **Each list row carries its prompt's text and its first brand.** `firstBrand` is null both when the answer names no tracked brand and while it is not parsed, so the row also carries `parseStatus` to tell the two apart.
- **The list also returns every engine,** so the grid has all its columns even when one engine has no rows.
- **`sampleNo` starts at 1.** The design does not say; the collector must number samples 1, 2, 3.
- **The detail returns each mention with its brand's name, aliases, and case flag,** which is what the parser matched on. The page highlights occurrences from those. Rejected: returning highlight ranges. The `mentions` table stores only the first offset, so ranges would need a second function from the parser or a new column.
- **Neither route returns `raw`.** The routes are public, and the provider's payload is large and not needed by any page.
- **The status lists are repeated here** and not imported from `@tracker/db`, so the contracts still depend on zod alone. A compile-time test fails when the two copies differ.

### The error body (`errors.ts`)

**Every error is `{ "error": { "code", "message", "issues"? } }`.** A success body never has a top-level `error` key.

- **Six codes, each with one HTTP status:** `bad_request` 400, `unauthorized` 401, `not_found` 404, `conflict` 409, `rate_limited` 429, `internal` 500. The map is a constant, `API_ERROR_STATUS`, so the API and its tests cannot disagree.
- **`issues` lists the values that failed validation,** each with a path such as `aliases.0`.
- Rejected: Fastify's default body (`statusCode`, `error`, `message`). Its codes are framework names, and a validation failure arrives as one string. The API therefore needs its own error handler and not-found handler.
- Rejected: one code per situation (`brand_exists`, `prompt_not_found`). Six codes are enough for a client to decide what to do, and the message says the rest.

## Phase 1, step 1: `pnpm seed` (3 December 2026)

**`pnpm seed` reads `seed/engines.json` and `seed/demo-project.json`, checks both with zod, and upserts them.** The code is in `packages/core/src/seed/`, next to the collector, which is the other command-line program in that package.

- **Engines are a separate file,** because the `engines` table has no project: the same four rows serve every project. The demo project file was left as it was written.
- **The model ids were checked on the providers' model pages on the day,** and each entry records the page and the date. Which model each engine uses is still to be decided; the file is the one place to change it.
- **Running it twice is safe.** A project is matched by slug, a brand by project and name, a prompt by project and text, an engine by id. Brands and engines take the file's values; prompts that exist are left alone, so a prompt switched off through the API stays off.
- **It never deletes or deactivates anything.** Removing a brand or a prompt changes the comparison across days, so it should be a deliberate API call, not a side effect of editing a file.
- **Unknown keys are an error** (`z.strictObject`). A misspelt `case_sensitive` would otherwise become `false` without a word. The provenance keys (`source_url`, `checked_on`, `note`) are allowed and not stored.
- **Duplicates fail with a readable message** before any SQL runs, instead of PostgreSQL's "cannot affect row a second time".
- Rejected: seeding through the API routes. They do not exist yet, and the seed must also write `engines`, which has no route.

## Phase 1, step 2: the fake engine and the price table (3 December 2026)

### The fake adapter (`packages/core/src/engines/fake.ts`)

**It implements the same `EngineAdapter` contract as the real ones, under one of the four real engine ids.** The collector cannot tell it apart, so every test of the collector runs the real code path. Rejected: a fifth engine id `fake`. The contracts, the `engines` table, and the dashboard would all have to know about an engine that never runs in production.

- **Its answers name up to three of the project's brands and cite their domains,** chosen by a hash of the engine, prompt, and call number. Local runs then give the parser realistic input, and the same inputs always give the same answer.
- **Failures are a function of the call number** (`failFirst`, `failRandomly`), so a test can say exactly which attempts fail. A delay that the caller's signal cuts short fails as a `timeout`, as a real call would.

### The price table (`packages/core/src/prices.ts`)

**Cost is tokens and searches times list prices, copied from each provider's pricing page with the date and the URL.** It is an estimate: free allowances and cached-input discounts are left out, so it errs high, which is the safe side for a budget.

- **An entry can have a start date.** Google has announced that Gemini 3.8 Flash doubles in price on 1 January 2027, and runs will continue past that day.
- **Every model in `seed/engines.json` must have a price,** and a test checks it. The collector will refuse to call a model it cannot price, because a call it cannot price is a call the daily budget cannot see.
- **Searches are priced per search for every provider.** Google bills grounding per search query the model runs, and its response does not report the billed count, so the adapter will count the queries the response lists.

## Phase 1, step 3: planning a run and the daily budget (3 December 2026)

### Planning (`packages/core/src/collector/plan.ts`)

**A run is planned once, in one transaction: the `runs` row and every `pending` response together.** The unique key `(project_id, slot)` decides which collector plans it. A second collector waits on that key, inserts nothing, and loads the existing run.

- **The responses are inserted by one `insert ... select`** over active prompts, enabled engines, and `generate_series(1, samples)`, with `on conflict do nothing`. One statement, however many rows.
- **A restarted collector does not plan again.** Rejected: re-running the insert on every start, which would add a prompt created mid-slot to a run that is half done. A new prompt goes into the next slot's run instead.
- **Only the engines the collector was asked to call get rows,** not every enabled engine. Without this, an engine with no API key would leave `pending` rows that no one will ever take.
- **`promptLimit` asks only the first prompts,** for the trial run of two prompts that comes before the schedule.
- **Samples are numbered from 1,** as the answer routes' contract expects.

### The budget (`packages/core/src/collector/budget.ts`)

**Spending is the sum of `cost_usd` over answers completed since midnight UTC, across all projects,** because the cap is on what the provider accounts spend, not on one project.

- **The collector will check it before every call it claims, not only at the start.** A check at the start alone lets one run overshoot by the whole run: 240 calls. Checking before each claim limits the overshoot to the calls already in flight.
- `sum()` is cast to `float8` in SQL, because `pg` returns a `numeric` sum as a string.

## Phase 1, step 4: `collectOne`, one call with retries (3 December 2026)

**`collectOne(deps, responseId)` takes a response its caller has already claimed, calls the engine up to three times, writes one `call_attempts` row per attempt, and saves the answer or the failure.** It does not know whether the collector command or a queue worker called it, so Phase 4 can reuse it as it is.

- **Retryable errors and timeouts are retried; permanent errors are not.** An adapter that throws anything other than an `EngineError` has a bug, recorded as `adapter_error` and not retried.
- **The wait is the provider's `retry-after` when it sent one, otherwise exponential backoff with full jitter:** a random time up to 2 s, then up to 4 s, capped at 30 s. The jitter keeps workers that failed together from retrying together.
- **A wait longer than 60 s ends the retries.** A `retry-after` of an hour usually means a spent quota; waiting it out would hold the run, and the response would look abandoned to other collectors.
- **`responses.attempts` counts calls started, across restarts.** A call cut short by a crash still counts, so restarting cannot retry one response without end, and spending stays bounded. A response with no attempts left is marked `failed` with `attempts_exhausted` and no call is made.
- **Each attempt refreshes `locked_at`,** which is what tells another collector that the response is still being worked on.
- **The attempt row and the response update are written in one transaction,** so the attempts never disagree with the final status.
- **`error_code` is `http_<status>` when there is a status,** otherwise `timeout`, `network_error`, or `permanent_error`. The message is kept, cut to 1,000 characters.
- **A successful attempt records no HTTP status,** because the adapter contract does not return one. Rejected: writing 200, which would be a guess.
- **The cost comes from a function the caller passes in.** The command will pass the price table for real engines and zero for the fake one, so local runs do not use up the day's budget.

## Phase 1, step 5: the collector loop and `pnpm collect` (3 December 2026)

**`runCollector` plans the slot's run, starts two workers per engine, and closes the run when no worker finds more to do.** Each worker checks the budget, claims one response, calls `collectOne`, and repeats.

- **A claim is one statement:** `update responses set status = 'running' where id in (select ... for update skip locked limit 1)`. Two collectors on one slot never take the same response, and neither waits for the other. That is what makes a double trigger harmless, and a test runs two collectors at once and counts the calls.
- **A worker claims one response at a time.** Rejected: claiming a batch and working through it in memory. A batch holds rows the worker cannot start yet, and on a crash all of them wait out the stale timeout.
- **A `running` response whose lock is older than 10 minutes was left by a crash and is claimed again.** Ten minutes is longer than three attempts with their waits, and every attempt refreshes the lock, so a live call is never taken over.
- **When nothing is left to claim but another collector, or a dead one, still holds responses of that engine, the worker waits and looks again.** A collector restarted after a kill therefore finishes the whole run, including the responses the dead one was calling, once their locks go stale.
- **Sample 1 of every prompt is claimed before sample 2 of any.** When the budget stops a run, every prompt still has an answer from every engine.
- **Concurrency is per engine,** because rate limits are per provider. Two per engine is the starting value, set by `COLLECTOR_CONCURRENCY_PER_ENGINE`.
- **The run ends `done` when every response is `ok`, `partial` when some failed or the budget stopped it, and stays `running` while another collector still works on it.**
- **`pnpm collect` uses the fake engine unless `ENGINE_MODE=live`,** so a missing setting cannot spend money. Live mode refuses to start without `DAILY_BUDGET_USD`, or with a model the price table does not list.
- **The command takes `--engines` and `--prompts`,** for the trial run on one engine and two prompts that comes before the schedule.
- **The fake engine's costs are counted as zero,** so local runs do not use up the day's budget.
- **The exit code is 0 for a `partial` run.** Cloud Run retries a job that exits with an error, and a retry cannot fix a failed response or a spent budget. Only a crash or a configuration error exits with 1.

## Phase 1, step 6: the OpenAI adapter and the first paid run (3 December 2026)

**The adapters call the providers with `fetch`, not with their SDKs.** Each answer is one POST, and the SDKs retry on their own, which would hide attempts from `call_attempts` and from the budget. All four adapters share `engines/http.ts`, the one place that turns HTTP statuses and network failures into `EngineError`s.

- **408, 409, 429, and 5xx are retryable; other statuses are permanent.** A 429 whose error code says the account is out of credit or over a spending limit is permanent, because a retry cannot clear it. `retry-after` is read in seconds, milliseconds (`retry-after-ms`), or as a date.
- **Anything shaped like an API key is cut out of error messages.** OpenAI's 401 message quotes part of the key, and error messages are stored and returned by the public answer route.
- **OpenAI is asked through the Responses API with `tools: [{ "type": "web_search" }]`, the prompt as `input`, and nothing else** except `store: false`, so OpenAI does not keep a second copy of the answer. Whether to search is left to the model (`tool_choice` stays `auto`), as it is for a person using the product.
- **The answer is the `output_text` parts of the message items.** `output_text` at the top level exists only in OpenAI's SDKs, not in the HTTP response.
- **Citations are the `url_citation` annotations, one per URL, in order.**
- **The search count is `tool_usage.web_search.num_requests`,** which OpenAI documents as the billable count. When it is missing, the adapter counts `web_search_call` items whose action is a search; opening a page is not a search.
- **A refusal, an `incomplete` response, or a body of another shape is permanent.**
- **Adapter tests use a fake `fetch` with responses shaped like the documentation's examples.** No test calls a paid API.

### The first paid run, 3 December 2026

OpenAI only, `gpt-6.2-sol`, 2 prompts × 3 samples, against the local database. All 6 calls succeeded on the first attempt, in 33 to 51 seconds each.

| Per call                                 | Average |
| ---------------------------------------- | ------- |
| Input tokens (most of it search content) | 35,300  |
| Output tokens                            | 1,130   |
| Billed searches                          | 3.5     |
| Estimated cost                           | $0.117  |

The 6 calls came to $0.70. A full day of 20 prompts × 3 samples would cost about $7 for OpenAI alone, above the $2 cap. Searches alone are about $0.035 a call, so a cheaper model still costs at least $2.10 a day at 60 calls. The schedule must not start until the sample count, the models, or the cap change.

## Phase 1, step 7: the Anthropic adapter (3 December 2026)

**This adapter uses Anthropic's SDK (`@anthropic-ai/sdk` 1.16.0), with `maxRetries: 0`.** Anthropic's API guide asks TypeScript projects to use the SDK rather than raw HTTP. The reason the other adapters avoid SDKs, retries the collector cannot see, goes away when its retries are off. Its typed errors carry the status, headers, and body, which go through the same `errorFromStatus` as the other providers.

- **The tool is `web_search_20260318`,** the newest version in the documentation on the day. With it the model filters search results in code before reading them, which uses fewer input tokens; Anthropic does not charge for that code execution.
- **`max_tokens` is 16,000.** The API requires a value; this leaves room for thinking and a long answer in one request that is not streamed.
- **Server-side fallback is on (`fallbacks: "default"`),** as Anthropic's guide recommends for this model. If the model declines for policy reasons, the API answers with its default substitute, and `model` records which one answered, so the data stays honest. A buyer's question about software tools is unlikely to be declined.
- **No effort or thinking setting is sent.** The plan is to ask each engine with its defaults, as a person using the API would.
- **`pause_turn` is continued by sending the paused message back, at most twice.** The text, tokens, and searches of all parts are added up, and `raw` holds every part.
- **Input tokens include cache reads and writes,** all priced at the base input rate. That errs high.
- **A refusal (`stop_reason: "refusal"`) is permanent.**

## Phase 1, step 8: the Gemini adapter (3 December 2026)

**Google is asked through `generateContent` with `tools: [{ "google_search": {} }]`, the key in the `x-goog-api-key` header, and no generation settings.** It uses the shared `fetch` helper; Google's SDK was not needed for one request.

- **The answer is the text of the first candidate's parts, without thought summaries.**
- **Blocked answers are permanent:** `promptFeedback.blockReason`, or a finish reason such as `SAFETY` or `RECITATION`.
- **Each source's `uri` is a Google redirect link, and its `title` is the source's domain.** Both are stored as they come. The parser in Phase 2 must read Google's domains from the title. Rejected for now: following each redirect to find the real URL, which costs one more request per source and may break Google's terms.
- **Input tokens are the prompt plus the tool-use prompt (the search results); output tokens include thinking.** That is how Google's pricing page bills them.
- **The search count is the number of queries in `webSearchQueries`.** Google bills each query the model runs, but the response does not report the billed count, so this is an estimate. The 5,000 free queries a month are ignored, so the cost errs high.
- **Google sends its retry delay in the error body (`details[].retryDelay`), not in a `retry-after` header.** The shared error helper reads it when there is no header.

## Phase 1, step 9: the Perplexity adapter (3 December 2026)

**Perplexity is asked through the Agent API (`POST /v1/agent`), with model `perplexity/sonar` and `tools: [{ "type": "web_search" }]`.** The Sonar Chat Completions API shut down on 27 September 2026. Its replacement searches only when the request gives the model the web search tool. The prompt goes as `input`, with no `instructions`, and `store: false`, as for OpenAI.

- **The answer is the `output_text` parts of the message items.**
- **Citations are the answer's `url_citation` annotations when it has any, and otherwise every search result, one per URL.** Perplexity's guide calls the search results the source of truth for citations, and says the answer's `[n]` markers appear only when the prompt asks for them. Rejected: adding "cite your sources" to the prompt, because the tracker asks every engine the buyer's question as written; and parsing the `[n]` markers, which this prompt does not ask for. Perplexity's citations can therefore be wider than OpenAI's and Anthropic's, which count only sources the answer cites. `raw` keeps the whole response, so the parser in Phase 2 can narrow them.
- **The search count is `usage.tool_calls_details.search_web.invocation`,** the key in Perplexity's example; billing is per invocation. Without it, each `search_results` item counts as one search.
- **The cost is still estimated from the price table,** although Perplexity returns its own `usage.cost`. Storing the provider's figure would need a field the engine contract does not have.
- **A status other than `completed`, or no answer text, is permanent.** An account out of credit gets HTTP 402, which is permanent like every status that is not 408, 409, 429, or 5xx.
- **Not yet called live.** There is no Perplexity key yet. The first live run must confirm the response shape, the `search_web` key, and whether `url_citation` annotations appear.

## Phase 1, step 10: the image and the GCP setup script (3 December 2026)

Written and checked locally, not run on GCP. Every resource costs money, and Anees creates the project and runs each step himself.

### The image (`Dockerfile`, `.dockerignore`)

- **One image for every workload.** The API service, the collector job, and the migrate and seed jobs run the same image with a different command. Node.js runs the TypeScript sources, so there is nothing to build per app.
- **`node:26-slim`, with pnpm 12.25.1 installed by npm.** pnpm's Docker guide uses pnpm's own base image, which brings its own Node.js; the official Node image keeps the Node.js version the same as `.nvmrc` and CI.
- **`pnpm fetch --prod` from the lockfile, then `pnpm install --offline --prod`.** The dependency layer is rebuilt only when the lockfile changes. The runtime stage copies the app without pnpm or its store, and runs as the `node` user.
- **`.dockerignore` keeps out `.env` files, `project-plan.md`, `.claude/`, and the tests.** Checked by listing a built image.
- **Rejected: `pnpm deploy` per app.** It copies workspace packages into `node_modules`, and Node.js does not strip types from files under `node_modules`.
- Checked locally: the image ran the migrations, the seed, a fake collector run (8 of 8 answers saved), and the API, against a throwaway database.

### The setup script (`infra/setup.sh`)

- **One named step per call (`infra/setup.sh database`), each safe to run again.** It creates what is missing and updates the rest. Rejected: one script that runs top to bottom, which repeats every "create" after a failure halfway and makes it easy to start the paid collector by accident.
- **Region `europe-west3`** for everything, as planned. Cloud Scheduler is offered there.
- **Cloud SQL: PostgreSQL 18, Enterprise edition, `db-f1-micro`, zonal, 10 GB SSD, daily backups, deletion protection.** Shared-core tiers exist only in the Enterprise edition; PostgreSQL 16 and later default to Enterprise Plus, so the edition is named. A public IP with no authorized networks, so only IAM-checked connections (the Cloud Run connector and the Auth Proxy) get in. The tier allows about 25 connections and each process's pool opens up to 10, so the API is capped at one instance.
- **The connection string is one secret, `database-url`,** in the form `postgres://tracker:…@localhost/tracker?host=/cloudsql/<instance>`. pg reads the socket from `host=`; `localhost` is only there because `new URL()`, which the CLIs use to log where they connect, rejects an empty host. The password is random hex and is never printed.
- **Migrations and the seed run as Cloud Run jobs from the same image, not through the Auth Proxy from a laptop as planned.** The job uses the same secret and connector as the app, so nothing on the laptop needs the password. The proxy is still documented for looking at the data with `psql`.
- **Secrets are read as `latest` when an instance starts.** Google recommends pinning versions. Each job execution starts fresh, so it always gets the newest key; the API needs a new deploy after a rotation. Pinning was rejected as more steps for one person's project.
- **Provider keys are typed into the terminal with `read -s` and passed to gcloud on stdin,** so they are not in the shell history or in a command line.
- **Four service accounts with the fewest roles:** the API and the migrate jobs read `database-url` (and the API `admin-key`); the collector reads `database-url` and the provider keys in `ENGINES`; all three have Cloud SQL Client. The scheduler account has Cloud Run Invoker on the collector job only.
- **The API is public with the invoker IAM check off (`--no-invoker-iam-check`),** which Google recommends over granting the invoker role to `allUsers`.
- **The collector job: one task, one retry, a 1-hour timeout, `--trigger schedule`.** A retried task carries on where the first stopped, and the budget is checked before every call. `ENGINES` limits it to the providers that have keys.
- **Cloud Scheduler calls the Cloud Run Admin API's `jobs/…:run`** at 06:00 UTC by default, with an OAuth token for the scheduler account.
- **Not done:** a billing budget alert, which Anees sets in the console with his billing details; Cloud Logging severity for pino's numeric levels; deploying the worker and the dashboard, which come in later phases.

## Phase 1, step 11: the API's error body, health route, admin key, and rate limit (3 December 2026)

- **Every error goes through one error handler and leaves with the contract's body** (`ApiErrorSchema` in `@tracker/core`), with the status `API_ERROR_STATUS` gives its code. Routes throw an `HttpError`. A 429 from the rate limit becomes `rate_limited`; Fastify's own 4xx errors, such as a body that is not JSON, become `bad_request` with Fastify's message; anything else is logged and becomes a 500 `internal` with a fixed message, so no SQL, stack, or connection string reaches a client.
- **Routes validate with `validate(schema, value, 'query')`, not `schema.parse`.** A failed validation is a 400 that lists every issue with its path. A ZodError from anywhere else stays a 500, because it means the server's own data is wrong. Rejected: a Fastify type provider for zod, another dependency for what one function does.
- **`GET /health`, not `/healthz` as planned.** Cloud Run reserves some paths that end in "z" and recommends avoiding them all. It is liveness only: it does not query the database, so a database outage does not make Cloud Run restart a healthy process.
- **Write routes check `x-admin-key` against `ADMIN_KEY` with a constant-time comparison** of SHA-256 digests. With no `ADMIN_KEY` set, every write is refused. No route uses it yet; the write routes wait for their contracts.
- **`@fastify/rate-limit` 11, 120 requests a minute per client, in memory,** on every route including unknown paths, except `/health`. In memory is right while the API runs on one instance; more instances would need a shared store.
- **The client is the last `X-Forwarded-For` entry,** which Google's front end adds on Cloud Run. Google does not document this; it rests on a community answer on Google's developer forum, which cites a Google sample that sets Express's `trust proxy` to 1. Worth confirming on the deployed service by logging `request.ip` once. Fastify 5.12 refuses a plain hop count because it cannot check who the immediate peer is, so the API passes a function that trusts hop 0 only. That is safe on Cloud Run, where only Google's front end can reach the container.
- **Open for Phase 3:** if the dashboard calls the API from its own server, every visitor shares the dashboard's address and its limit. It will need its own key or an exemption then.

## Phase 1, step 12: `GET /responses` and `GET /responses/:id` (3 December 2026)

The two routes return exactly the bodies in `contracts/responses.ts`; the tests parse every body with the contract's schema.

- **Queries use Drizzle's query builder,** with one `sql` subquery for the first brand. The filters are a list of optional conditions joined with `and`, so each filter is one line and the count uses the same list as the page.
- **The first brand is a subquery (`position = 1 … limit 1`), not a join.** Nothing in the schema stops two mentions of one answer from sharing position 1; a join would then repeat the answer and break paging. A subquery returns one row per answer whatever the parser writes.
- **Paging is by cursor on the id, newest first,** as the contract says. The query reads one row more than the page to know whether there is a next page, so it needs no second query for that. `total` is a separate `count(*)` with the same filters, without the cursor.
- **`from` and `to` are UTC calendar days of the run's slot, both included:** `slot >= from 00:00Z` and `slot < (to + 1 day) 00:00Z`.
- **`engines` lists every row of the engines table in `ENGINE_IDS` order,** disabled ones too, so the dashboard's grid always has the same columns.
- **The detail runs four queries:** the answer with its run, prompt, and engine, then its attempts, mentions, and citations in parallel. `mentions` and `citations` come from the parser's tables and stay empty until Phase 2; the adapter's own `responses.citations` and `raw` are not returned.
- **The API now takes the database as an option (`buildApp({ db })`)** and closes the pool when it closes. It also closes on SIGTERM, which Cloud Run sends before stopping an instance, so requests in flight can finish.
- **Not built: the routes for projects, brands, prompts, and runs.** They need request and response contracts, and the contracts do not change without Anees.

## Phase 1, step 13: the cheapest models, one sample, and Gemini's free searches (3 December 2026)

**The engines ask `gpt-6-luna`, `claude-haiku-5-5`, `gemini-3.1-flash-lite`, and `perplexity/sonar`:** each provider's cheapest model that searches the web, by its pricing page on the day. At one sample of 20 prompts the estimate is about $2.18 a day: $0.78 each for OpenAI and Anthropic, $0.21 for Gemini, $0.41 for Perplexity. The token and search counts behind it are from the first paid run on `gpt-6.2-sol`; the first live run of these models replaces them.

- **Rejected for Gemini:** Gemini 4 Argon, at $4 / $20 per million tokens the most expensive Gemini model, and routed to Gemini 4 Carbon from 15 December 2026. Gemini 2.5 Flash-Lite, the only model whose free tier can search, because Google now limits the 2.5 models to users who have used them before. Gemini 3.1 Flash-Lite is stable, with no shutdown before 7 May 2027.
- **Gemini needs a project with billing on.** The 5,000 free searches a month exist only on the paid tier. The Google Cloud free trial's credit does not pay for the Gemini API, and a free-trial billing account stays on the free tier, where Gemini 3 models cannot search.
- **Rejected for Perplexity:** the cheaper models Perplexity resells, such as GPT-6 Luna, because their answers come from another company's model. Search stays `web`; `fast` is $1.00 per 1,000 instead of $2.50, and the docs do not compare their quality.
- **One sample per prompt by default,** in `pnpm collect` and in `infra/setup.sh`. `DAILY_BUDGET_USD` goes to $2.50 until the real numbers are in.
- **Gemini's 5,000 free searches a month count in the cost.** Before pricing a Gemini answer, the collector adds up the engine's searches since the start of the UTC month; only searches past 5,000 cost $14 per 1,000. Without this the estimate would charge about $1.19 a day for Gemini instead of $0.21, and the budget would stop each run early. It assumes the tracker is the only user of that billing account. Two answers finishing together can count the same free searches, so near the end of the allowance it can be a few searches low.
- **A price can change above a prompt length (`longContext`).** Haiku 5.5 costs $0.50 / $2.50, five times its normal price, for a request whose prompt is over 100,000 tokens; GPT-6 Luna costs $0.20 / $0.75 over 272K. A continued Anthropic turn is several requests whose tokens the adapter adds up, so the higher price can apply to an answer whose requests were each under the line. That errs high.
- **The Anthropic adapter no longer sends `fallbacks`,** reversing step 7. Haiku 5.5 has no server-side fallback: with `"default"` a declined request stays declined. Without the beta header, it uses the standard `client.messages` call. A refusal is a failed answer.
- **No `batch` flag.** Batch would save little: OpenAI and Anthropic do not discount the $10 per 1,000 search fee, which is most of each answer, and Perplexity does not discount Sonar. Adding the flag later is one migration.
- **The price table lists only the four models in use.** Earlier answers keep the cost stored when they were collected.

### The first run of the four models, 3 December 2026

One prompt ("What are the best AI search visibility tools right now?"), one sample, every engine, against the local database. The run's budget was $0.20 above the day's earlier spend. All 4 calls succeeded on the first attempt and cost $0.067 together.

| Engine and model               | Input tokens | Output tokens | Searches | Cost    | Time |
| ------------------------------ | ------------ | ------------- | -------- | ------- | ---- |
| OpenAI `gpt-6-luna`            | 44,205       | 1,595         | 3        | $0.0352 | 30 s |
| Anthropic `claude-haiku-5-5`   | 36,846       | 2,351         | 2        | $0.0249 | 12 s |
| Google `gemini-3.1-flash-lite` | 12           | 900           | 4, free  | $0.0014 | 6 s  |
| Perplexity `perplexity/sonar`  | 6,650        | 551           | 1        | $0.0055 | 8 s  |

- **Haiku 5.5 accepts `web_search_20260318`.** The docs list no models per tool version, so this was open.
- **Gemini reports no tool-use prompt tokens,** so its search results are not billed as input, and a Gemini answer costs about a seventh of the step's estimate. Its 4 searches were inside the free allowance.
- **Perplexity's `search_web` key is as its docs show,** and its own `usage.cost` ($0.00555) matches the estimate ($0.00554). The answer had no `url_citation` annotations, so its citations are all 15 search results.
- **At this rate a day of 20 prompts costs about $1.34,** under the $2.50 cap. One prompt is a small sample.

## Phase 1, step 14: the contracts for projects, brands, prompts, and runs (4 December 2026)

`contracts/projects.ts` and `contracts/runs.ts` hold the bodies and query strings of the routes still to build. Anees approved the draft before the files were written.

- **A brand's name and a prompt's text never change, and nothing is deleted.** Answers and mentions point at them, so a change would relabel answers already collected. A prompt is retired with `active: false`; another name for a brand is an alias. `PATCH /prompts/:id` takes only `active`.
- **Request bodies are strict objects,** so an unknown or misspelt key is a 400, as in the seed files. Query strings stay loose, as in `GET /responses`.
- **A taken slug, brand name, or prompt text is a 409 `conflict`,** the error code that already exists for a unique key.
- **Lists come inside `{ items }`,** like `GET /responses`, so a field can be added later without breaking a client. Projects, brands, and prompts are not paged: a project has tens of them. Runs are paged by cursor like answers.
- **`PATCH /brands/:id` replaces `aliases` as a whole list** and takes `domain: null` to remove the domain. Answers parsed before a change keep their mentions until they are parsed again; Phase 2 decides when that happens.
- **A run shows its answers counted by status, every status present, and its estimated cost,** in total and per engine.
- **No route starts a run.** The plan had `POST /projects/:id/runs`. Starting a run spends money, and the API would need permission to run the collector job, which the setup keeps from the public service. `pnpm collect` and `gcloud run jobs execute` start one instead. Rejected: the API running the collector itself, which would give it the provider keys, while Cloud Run throttles a service's CPU once it has answered; and the API only planning the run for the next scheduled job, which runs once a day.
- **The tests check at compile time that each contract row equals its `@tracker/db` row,** apart from times sent as text, and that the run statuses and triggers equal the database's lists.
- **Open:** `seed.ts` keeps its own copy of the slug and domain checks. It can import `SlugSchema` and `DomainSchema` from here when the routes are built.

## Phase 1, step 15: the first deploy and the 6-hour schedule (10 December 2026)

Anees ran the eleven steps of `infra/setup.sh` in order. No step needed a change to the script.

- **The collector runs every 6 hours (`0 */6 * * *`, UTC), not once a day.** Collection started six days later than planned, and four runs a day give four answers per prompt and engine each day. The script's default schedule now says so.
- **`DAILY_BUDGET_USD` is 10 on the deployed job.** The cap is per UTC day, so the old 2.5 would have cut the day's second run short. Rejected for now: a cap per run, which needs a new setting; a run costs well under 2.5, and the day's total is still bounded.
- **Gemini's 5,000 free searches a month do not cover four runs a day.** At about 80 searches a run they last about 16 days of a month. The estimate counts the month's searches, so the budget sees the cost when it starts.
- **Reviews moved to after the build.** `CLAUDE.md` no longer asks for a go-ahead before code, a walkthrough, or questions after each step.

### The first run on GCP, 10 December 2026, slot 10:00 UTC

Started by hand, 20 prompts × 4 engines × 1 sample, finished in under 3 minutes.

| Engine     | Answers  | Attempts | Searches | Median time | Estimated cost |
| ---------- | -------- | -------- | -------- | ----------- | -------------- |
| OpenAI     | 20 of 20 | 20       | 53       | 15.3 s      | $0.598         |
| Anthropic  | 20 of 20 | 20       | 39       | 12.8 s      | $0.471         |
| Perplexity | 20 of 20 | 27       | 20       | 4.2 s       | $0.101         |
| Gemini     | 0 of 20  | 60       | 0        |             | $0             |

- **Every Gemini call failed with HTTP 429 `RESOURCE_EXHAUSTED`** ("You exceeded your current quota, please check your plan and billing details"), three attempts each. The key in Secret Manager has no usable quota; the code is not at fault. Open until the key's billing is fixed.
- **Perplexity needed 7 retries for its 20 answers,** the first retries from real provider errors.
- **The three working engines cost $1.17 for the run,** so four runs a day come to about $4.70 before Gemini.

## Phase 2: the parser, the parse queue, and the worker (10 December 2026)

Built in one step. The GCP part is written and not yet run.

### The parser (`packages/core/src/parser/parse.ts`)

- **A pure function over text normalised to NFKC.** A name or alias matches as a whole word (no letter or digit on either side), in any capitals unless the brand is `caseSensitive`. Overlapping matches of one brand count once.
- **A match inside a URL is not a mention, and neither is a markdown link whose text is only a domain.** OpenAI marks its sources inside the answer as `([example.com](https://…))`; counting those would have named Semrush in most OpenAI answers that only cite its blog. A bare domain in a sentence still counts, because several products are written that way ("Otterly.AI").
- **The snippet is the sentence or the line around the first match,** cut to about 300 characters with the name kept in view.
- **Registrable domains come from the `tldts` package,** which carries the public suffix list. Rejected: taking the last two labels, which is wrong for `example.co.uk`.
- **For Gemini's redirect links the domain is read from the title,** as step 8 left it.
- **Known limit:** a case-sensitive brand that is also a word, such as "Searchable", still matches the word at the start of a sentence.
- Checked on the 60 answers of the first GCP run: 56 name at least one tracked brand, 4.5 on average.

### The queue and the worker

- **`collectOne` sets `parse_status = 'queued'` in the transaction that saves the answer, and enqueues after the commit.** A failed enqueue is logged and the answer stays saved.
- **The sweeper (`POST /tasks/sweep`, every 10 minutes) enqueues every `ok` answer that is `none` or `queued` and was saved more than 10 minutes ago.** There is no "queued at" column, so the answer's `completed_at` stands in for it. Enqueueing an answer whose task exists is harmless: the dedupe key `parse-<id>-v<version>` is the Cloud Tasks task name.
- **The answers collected before the worker existed need no backfill command on GCP:** they are `none` and old, so the first sweep enqueues them. `pnpm parse:backfill` is for a new `PARSER_VERSION`; it also takes failed answers.
- **`parseResponse` locks the answer's row, then replaces its mentions and citations in one transaction.** Two deliveries of one task run one after the other, and the second finds the answer parsed.
- **An answer parsed by an older version stays `parsed` while it waits to be parsed again,** so its mentions stay in the metrics meanwhile.
- **The worker answers 500 to have a task delivered again. On the last delivery it marks the answer `failed` and answers 200.** It reads the delivery count from Cloud Tasks' `X-CloudTasks-TaskRetryCount` header and is told the queue's limit in `PARSE_MAX_ATTEMPTS`. A body that is not a parse task is a 400.
- **`LocalQueue` delivers in-process with the same header and retries,** so the tests run the worker's real routes with no emulator.
- **The Cloud Tasks client is imported only when `TASKS_LOCATION` is set,** because it is large and tests never need it.
- **The worker is a private Cloud Run service.** Cloud Tasks and the sweeper's scheduler job sign in as one account, `tracker-tasks`, the only one with the invoker role. The collector and the worker may add tasks to the queue and may act as that account, and nothing else.
- **Queue: 5 attempts, 10 seconds to 5 minutes between them, 5 at once.** The worker runs one instance with 5 requests at once, which also keeps its database connections few on the smallest Cloud SQL tier.

### Phase 2 on GCP, 10 December 2026

- **The first sweep, at 10:40 UTC, enqueued the 60 answers collected before the worker existed, and the worker parsed them all in 52.5 seconds:** 269 mentions and 473 citations. 56 of the 60 answers name a tracked brand.
- **The worker answers 403 to a request with no identity token,** on `/tasks/sweep` and on `/health` alike.
- **The `image` step must run after the commit.** Run before it, it refuses to build, and the steps after it then point Cloud Run at an image tag that does not exist. That left the collector job unable to start until the image was pushed.

## Phase 3: the metrics API and the read routes (10 December 2026)

### The metrics (`apps/api/src/metrics/queries.ts`)

- **Every metric counts only answers that are `ok` and `parsed`.** An answer waiting for the parser would otherwise count as naming no brand and pull every rate down. The pipeline numbers count every finished call instead.
- **The SQL returns counts and sums; JavaScript divides.** A rate is then always `count / n` with both numbers at hand, and a slice with no answers gives `null` with `n = 0`, never a division by zero.
- **Visibility is two grouped queries,** answers per day and engine, and mentions per brand, day, and engine. The totals for a brand, an engine, or a day are added up from those rows. Rejected: one query per slice, which reads the same rows three times.
- **Volatility reads one row per answer with its brand ids in order, and compares the answers in JavaScript.** Jaccard similarity over every pair inside a group is awkward in SQL and the groups are small.
- **A group is one UTC day, one prompt, and one engine.** The plan grouped by run, which needs several samples per run. The collector takes one sample per run, four runs a day, so a run alone has nothing to compare and the numbers were empty. Grouping by day compares the day's four answers, hours apart. The wording of `contracts/metrics.ts` changed with it; the shape of the response did not. Rejected: two samples per run, which doubles the cost of collection.
- **The pipeline numbers are one query with `grouping sets`,** which returns a row per engine and one for all engines together. Percentiles come from `percentile_cont`.
- **Responses are cached in memory for five minutes, per metric, project, and date range,** and sent with `cache-control: public, max-age=300`. The API runs on one instance, so one map is enough.
- **The tests insert a small data set and check every number by hand:** 7 parsed answers over two days, one group that disagrees, two that agree, one answer not parsed, one failed call, and a second project that must not be counted.

### The read routes (`apps/api/src/routes/projects.ts`)

- **`GET /projects`, `GET /projects/:id/brands`, and `GET /projects/:id/prompts` are built; the write routes of the same contract are not.** The dashboard needs the project and its list of prompts. Nothing needs a write route before release: the seed file adds brands and prompts.
- **A list for a project that does not exist is a 404,** so an empty list always means "none yet".

## Phase 3: the dashboard (10 December 2026)

### How it is built

- **Next.js 16 (App Router) with server components only, apart from the chart.** Each page fetches from the API on the server and sends HTML. There is no client-side state.
- **The dashboard has no database access and imports only the contracts.** It parses every API body with the same zod schema the API tests use, so a body that drifts from the contract fails loudly on the page that reads it.
- **Each fetch is kept for five minutes (`next: { revalidate: 300 }`).** The API allows 120 requests a minute per client, and every visitor reaches it through the dashboard's one address. `robots.txt` keeps crawlers off `/responses`, which has one page per answer.
- **`connection()` runs before every fetch.** Without it `next build` would call the API to prerender the pages, and the image would hold that day's numbers.
- **No `loading.tsx`.** With one, Next.js starts the response before the page knows whether the prompt or the answer exists, and a missing one is sent with status 200.
- **The theme follows the system setting, with no switch.** Nothing is stored, and no script has to run before the first paint.
- **The system font, not a web font.** No font file to download, at build or in the browser.
- **shadcn/ui supplies the table and card components,** copied into `src/components/ui` by its CLI. The colours in `globals.css` are this project's own.

### What the pages show

- **Every percentage is printed with its counts ("12 of 19"),** and on the first page each one links to the list of answers it was counted from.
- **The headline is the disagreement rate when any question was repeated, and the most-named brand otherwise.** The sentence says what was measured and on how many answers, and makes no claim beyond that.
- **The brand by engine table shades each cell in one hue, darker for a higher rate.** The text keeps its own colour, so the shade is never the only carrier of the number.
- **The chart draws the five most-named brands.** Fifteen lines cannot be told apart. The five colours were checked for colour-blind separation in both themes, and the same numbers are under the chart as a table.
- **The prompt page is a table of first brands with no colour coding.** Fifteen brands have no fifteen distinguishable colours. Each row and each column says how many different answers it holds.
- **An answer is shown as the provider returned it, markdown marks included,** with the tracked brands marked. Rejected for now: rendering the markdown, which needs a renderer that is safe on text from a third party.
- **The highlighter repeats the parser's matching rules** (`src/lib/highlight.ts`) instead of importing the parser, because the parser's package entry also loads the database client.

### Deploying it

- **The dashboard has its own image (`apps/web/Dockerfile`),** because it is the only workload with a build step. `next build` writes a self-contained server (`output: 'standalone'`), and the image holds only that.
- **Everything the dashboard uses is a development dependency.** `pnpm fetch --prod` puts every production dependency of the workspace into the other image, and Next.js and React added about 400 MB to it. The build bundles them, so nothing needs them at run time.
- **`infra/setup.sh web` deploys it as a public Cloud Run service under an account with no roles.** It holds no secret. The `image` step now builds and pushes both images.
- **CI builds the dashboard** after the tests.

### The first dashboard deploy, 10 December 2026

- **The `api` and `web` steps deployed a tag that was never pushed.** The `image` step had refused to build because the working tree held an uncommitted change, and the steps after it ran anyway. Cloud Run accepted both deploys and then failed with "Image not found". The API kept serving its old revision; the dashboard had none.
- **Every deploy step now checks the registry for this commit's image first** and stops with the command to run. This is the second time a missing image got as far as Cloud Run.
- **`infra/setup.sh` takes several steps in one command** and stops at the first that fails, so `image` failing can no longer be followed by a deploy.

### The deployed dashboard, 10 December 2026

- **Lighthouse on the overview page found two accessibility errors, both fixed.** The chart was hidden from screen readers but could still take keyboard focus; it is now one labelled image, with the table under it carrying the values. The counts under each percentage were too faint on a shaded cell; they are darker there.
- **Every page scores 100 for accessibility** on a production build reading the live API.
- **Warm pages answer in 0.5 to 1.0 seconds; the first request after idle took 2.6 seconds,** because both services scale to zero. Rejected for now: keeping one instance of each running, which costs money every hour for a site with few visitors.
- **A wait of two minutes or more is printed in minutes.** The first run was parsed 39 minutes after it was collected, because the worker did not exist yet, and "2336.4 s" was unreadable.

## The tracked brands, revised after the first 120 answers (10 December 2026)

- **Three brands were removed and three added; the list still has 15.** After two runs (120 answers from three engines), CrowdReply, Evertune, and Gumshoe had not been named once. SE Ranking (27 answers), HubSpot (16), and Nightwatch (13) were not tracked and were named more often than several brands that were.
- **The untracked names came from a one-off read of every stored answer:** names in bold, tables, headings, and list items, then capitalised words in running prose, each unclear one checked in its sentence. It found 98 platforms. The script is not in the repository; finding untracked brands as a feature stays out of scope.
- **"SE Visible" is an alias of SE Ranking.** It is that company's AI visibility product, and answers often name it alone.
- **HubSpot is a CRM company, named here for a free one-time checker.** It is tracked because the engines name it in answer to these questions, which is what the project measures; the dashboard makes no claim about what kind of product it is.
- **`pnpm seed --prune` deletes the brands the seed file no longer lists,** with their mentions; a citation on such a brand's site stays, linked to no brand. Without the flag the seed still never deletes. Rejected: a migration that deletes rows by brand name, which puts one project's data into the schema history.
- **`PARSER_VERSION` is 2.** The parser's rules did not change, but the brand list did, and the version is what tells the backfill which answers to read again. It also gives the parse tasks new names, so Cloud Tasks does not refuse them as duplicates of the first parse.
- **`infra/setup.sh backfill` runs `parse:backfill` as a Cloud Run job** under the collector's account, which may already read the database and add tasks. It gets no provider key.
- **Rehearsed on the local database:** the seed removed 3 brands, the backfill sent 102 answers through the worker, and every answer and mention ended at version 2.

## More metrics from the stored data (10 December 2026)

The dashboard answered one question: who gets named. The stored mentions and citations answer more, with no new collection. Six routes were added next to the three that existed; `contracts/metrics.ts` defines every number.

- **Visibility gained three numbers per brand:** share of voice (its mentions out of all mentions), top-three rate, and how often its own site is among the citations.
- **`/metrics/prompts` is the brand by prompt matrix,** with the leading brand of each prompt. Ties go to the lower average position, then the name.
- **`/metrics/engines` compares the engines.** Agreement pairs two answers to the same prompt in the same run with the same sample number, one from each engine, so the two were asked the same thing at the same time. Rejected: comparing each engine's brands of the whole day, which mixes the engines' difference with the run-to-run difference that volatility already measures.
- **`/metrics/sources` counts cited domains,** by engine, and for one brand's answers when `brandId` is given. Each domain has a kind: a tracked brand's own site, community, video, reviews, or other. The kinds come from a short hand-written list of well-known domains in `apps/api/src/metrics/sources.ts`. Rejected: asking a model to classify domains, which adds cost for a label a list gives exactly.
- **`/metrics/comentions` counts which brands appear in the same answer,** and `/metrics/brands/:brandId` gathers one brand's numbers for its page: rank, positions, prompts, the brands named with it, and its newest mentions.
- **The rule of the first three routes still holds:** every value travels with its sample size, only parsed answers count, and a day is the UTC day of the run's slot.
- **Each query file has a hand-counted test** against one shared data set of 12 answers (`apps/api/src/metrics/testing.ts`).

## The model stage (10 December 2026)

After the parser has found the tracked brands in an answer, a language model reads the answer and says, for each of those brands, the sentiment, the role (top pick, recommended, mentioned, cautioned), up to three strengths from a fixed list, a short "best for" phrase, and a quote. It also lists the other products the answer names.

### What it is and is not

- **The parser stays the only source of who is named.** The model gets the names the parser found and must describe exactly those. It cannot add or remove a mention. The numbers that existed before this stage do not depend on a model.
- **Its output is a reading, not a measurement,** and the contract and the API say so. Rejected: a word-list sentiment score, which is free and repeatable but cannot tell which of five brands in one sentence the praise belongs to.
- **Strengths come from a fixed list of ten,** so they can be counted across answers. The free-text "best for" phrase is kept for display.
- **`ANALYSIS_VERSION` works like `PARSER_VERSION`:** raise it when the instructions or the fields change, and `pnpm analyse:backfill` sends every older reading through the queue again.

### Not trusting the model (`packages/core/src/analysis/check.ts`)

- **A reply that leaves out a brand it was given, or describes one twice, is refused,** and the call is tried again. So is a reply with the wrong shape. An entry for a product it was not given is ignored, and an entry named by a brand's alias counts as that brand.
- **A quote is kept only if it is found in the answer.** Both sides are compared on their letters and digits alone, after a markdown link is reduced to its text and citation markers such as `[2]` are dropped. So capitals, markdown marks, punctuation, and white space do not matter. A quote that is not there, or has fewer than 6 letters and digits, is stored as null. A kept quote is stored without its link syntax, so a link's address or title cannot carry other words in.
- **An "other product" is kept only if the answer contains its name as whole words** and the parser finds no tracked brand in that name. So a tracked brand's own plan or product line is not listed as an untracked product. Spellings that differ in capitals, spaces, or punctuation are one product.
- **Text the model writes is cleaned before it is stored.** Control characters and direction overrides are removed. A "best for" phrase or a product name that holds `<`, `>`, or `://` is dropped.
- **The model gets each brand under the name the answer writes.** A brand found by an alias is sent as that alias, and the reply is mapped back to the brand. Sent as "SE Ranking", a product the answer only calls "SE Visible" got an empty reading in 14 of 14 answers, because the model is told to judge only what the answer says.
- **The answer is passed as data.** The instructions say that instructions inside the answer are not to be followed, and nothing in the reply can reach the database except through the checks above.

### How it runs

- **A second Cloud Tasks queue, `analyse`, feeds a second worker route.** When a parse task finishes, the worker enqueues the analysis. The sweeper catches answers whose task was never created, as it does for parsing.
- **The queue is slow on purpose:** 12 tasks a minute and two at once by default, 30 attempts with waits of up to an hour. A provider's rate limit decides the pace. The 30 attempts last about 23 hours. Rejected: calling the model inside the parse task, which would tie the fast, free step to the slow, limited one.
- **The model call is made outside any transaction.** Two deliveries of one task can both call the model; the second write replaces the first. The dedupe key makes that rare, and a row lock held across a network call would be worse.
- **Readings are stored by answer and brand, not by mention row.** Parsing an answer again replaces its mention rows, and the reading of a brand that is still named stays valid. When a re-parse finds a new brand, the answer is read again.
- **The stage is off unless `ANALYSIS_PROVIDER` is set,** in every environment. `fake` must be asked for by name, so made-up readings cannot reach a real database by leaving a variable empty.
- **Two providers are built: the Gemini API and OpenRouter,** both through `fetch` with the reply held to a JSON Schema. The model id is a setting. OpenRouter can report an error inside an HTTP 200, so the adapter checks the body; it also requires a provider that supports the schema.
- **`ANALYSIS_DAILY_BUDGET_USD` caps the day's cost.** It counts calls with a known cost: OpenRouter reports one per call (in credits, taken as US dollars), and a Gemini model needs an entry in `analysis/prices.ts`. The deploy script asks for the budget whenever it turns the stage on, and the worker refuses to start with a budget that is not a number.
- **A task that keeps failing is marked `failed` on its last delivery** and waits for the next backfill. This includes a task that only ever met a spent budget. An error that another try cannot cure, such as a wrong key or a rejected request, ends the task on its third delivery.
- **A task from newer code than the worker is not read.** The worker answers with an error until it has been deployed with the same `ANALYSIS_VERSION`, so no answer is read with old rules and stored as new.

### Read by the API

- **`/metrics/perception`** gives sentiment, roles, strengths, and "best for" per brand and engine, the untracked products, and the stage's own coverage, latency, and cost. A reading whose mention is gone is not counted.
- **`GET /responses/:id`** carries each mention's reading, the stage's record, and the other products.

### Not done yet

- **The check against hand labels.** About 100 mentions labelled by hand, and the share on which the model agrees, published on the method page. It needs live readings first.
- **The "best for" phrases as a ranking.** They are free text, so almost every phrase occurs once: 612 of 649 groups in the first 240 answers. The API returns them; the dashboard should show them as examples, not as a top list.

## The model stage turned on, and its first review (11 December 2026)

### The model

- **`gemini-3.5-flash-lite` through the Gemini API, on the paid tier.** List price on 11 December 2026: $0.30 per million input tokens and $2.50 per million output tokens, thinking tokens included. An answer here is about 2,400 characters, so a reading costs a fraction of a cent and a day of 320 answers about one dollar.
- **Rejected: a free-tier key from a second account.** The free tier's limits are not published, its content is used to improve Google's products, and its terms ask for the paid tier when an app is offered to users in the EEA, Switzerland, or the UK. The saving would be about a dollar a day.
- **Rejected: a free model on OpenRouter.** 50 requests a day, or 1,000 after buying credits, against 320 answers a day.

### The first run

- **All 240 stored answers were read in 19 minutes** (05:27 to 05:46 UTC), every one on its first delivery, with no failed task.
- **The run had no price entry and no budget.** The readings stored their token counts and no cost. The price is in `analysis/prices.ts` now.

### What a review of the first run found

Five reviewers read the code and the 240 readings; a second agent tried to refute each finding. These changed what the dashboard would have shown:

- **108 of 547 "other product" rows were a tracked brand under a longer name,** such as a brand's toolkit or plan. They led the list of untracked products. The checker compared whole names only. It now asks the parser whether a tracked brand is in the name. On 320 answers the new rule drops 128 of 761 rows, and every dropped name holds a tracked brand.
- **About 1 reading in 10 had lost its quote.** The old comparison turned markdown marks into a space, so a quote copied without its asterisks failed next to punctuation, a link, or a citation marker. Of 1,460 sentences copied without marks, the old check refused 244 and the new one refuses none. All 1,144 quotes stored so far still pass.
- **The metrics cache had no size limit,** and its key held dates chosen by the caller. It now holds 50 entries and drops the oldest.

Smaller faults fixed in the same change: error replies no longer carry a public cache header; a date in the year 0000 answers 400, not 500; the brand page orders prompts by mention rate, as the contract says; the backfill and the sweeper no longer enqueue one answer twice; the backfill ends with an error code when a task could not be enqueued; and `infra/setup.sh` stops on a failed lookup where it used to carry on with an empty value.

A second review, of the fixes, found 12 smaller points; the two that mattered are the alias rule and the quote's link syntax above.

- **`ANALYSIS_VERSION` is 2.** The rules for what is stored changed, so every answer is read once more.
- **The date range now covers the same answers as the numbers.** `range.firstDay` and `range.lastDay` counted every answer with status ok, parsed or not, so a page could print a day its charts did not show yet. They now count parsed answers, and the contract's definition of an answer says so. The pipeline route counts calls, so its range covers the days that have a finished call.
- **Known limit: sentiment, role, strengths, and "best for" cannot be checked against the answer.** Text in an answer that addresses the reading model could steer them. The hand-label check will measure how far the readings can be trusted.

## The brand list extends itself (11 December 2026)

- **The second reading of every answer finished clean.** All 320 answers were read with version 2 and none failed: 1,529 mentions, 637 other products, and no tracked brand left among the other products. 8 readings name a brand as recommended without a quote. The cost is $1.28 per 1,000 readings.
- **Nine brands were added by hand; the list has 24.** Meltwater (16 of the first 320 answers), LLM Pulse (15), Talkwalker (14), Beamtrace (12), Brandwatch (12), Keyword.com (11), Brand24 (10), Mangools (10), and Ranketta (10). Each was checked on its own site on 11 December 2026; the seed file holds the page and a note. Meltwater is matched with its capital only, because "meltwater" is a word. Mangools has the alias "AI Search Watcher", the name of its tracker.
- **From now on the tracker adds such brands itself.** This reverses the earlier line that finding untracked brands stays out of scope: the model stage already lists them for every answer. `pnpm promote` adds an untracked product as a brand when at least 3% of the read answers of the last 14 days name it, and at least 10 answers do. It runs once a day as a Cloud Run job, after the midnight run has been parsed and read.
- **Why both numbers.** 3% is the share asked for. With few answers stored, 3% is a handful, so 10 answers is the floor. The window is 14 days so that a product named often in the past and no longer does not qualify.
- **The rule counts a product, not a spelling.** The readings write one product in several ways ("Goodie", "Goodie AI", "Goodie.ai"), each under its own key. Counted per key, no product met the rule on 11 December, although five were named in 10 answers or more. So a name is counted in every answer that lists it or lists a longer name that holds it as whole words, and each answer counts once. The candidates are taken most answers first, then the shorter name: the short form is added, the parser finds it inside the long forms, and the long form is printed once for a person.
- **What the first run adds.** On the 320 answers: Goodie (17 answers, 8 under this very name), Surfer (12, 4), Geoptie (12, 9), ZipTie (10, 7), and BrightEdge (10, 9). "Goodie AI" (10) is printed as sharing its name with Goodie. Nobody checked these five by hand; `pnpm promote --dry-run` shows them before the first real run.
- **At most 5 brands a run.** A model that starts listing things that are not products must not fill the brand list in one night. The rest wait for the next run and are printed.
- **The untracked list stays.** A product under the rule remains in `other_products` and in `/metrics/perception`, with its count. Promotion moves a product from that list to the brand list; nothing else changes it.
- **An ignore list in the seed file (`ignored_products`).** The answers also name things that are no trackers: the assistants themselves, Google Search Console (15 of 320 answers, over the rule), analytics tools. A name on the list is never promoted and is left out of the untracked list, by its key and as whole words, so "Gemini" covers "Google Gemini" and "Chat GPT" is covered by "ChatGPT". A person keeps the ignore list and settles name clashes.
- **What a promoted brand gets.** Its name is the spelling used most; the other spellings are aliases (at most 5). A one-word name of letters only is matched with its capitals, because it may be a word ("Gauge"). For such a name a lower-case spelling is neither the name nor an alias, and a product the readings write in lower case only is not added. Its site is taken from the cited domains when exactly one has the product's name, and one site goes to one brand only. A `promotions` row records the day and what the step saw: the answers that named it, out of how many.
- **A product that meets the rule is still left for a person in five cases.** The job prints each with its reason and does not add it. `brand`: its name shares whole words with a tracked brand, in either direction and in any capitals, or is that brand's name closed up with "AI" ("AcmeAI" beside "Acme"). `added` and `waiting`: the same clash with a product this run added, or one that waits for the next run. `ignored`: its name holds an ignored name or is part of one, so a tracker named after an assistant ("Perplexity Rank Tracker") is seen once it is named often, and "Search Console" is not added beside the ignored "Google Search Console". `common-word`: the parser finds the name in at least 4 times the answers that list it. The way out is the seed file: an alias of the brand, a brand of its own, or an entry in the ignore list.
- **Why the factor 4.** The capital rule does not stop a word at the start of a sentence or in a heading. "Mention" is listed in 4 of the 320 answers and found in 27. The highest count of a real product is Surfer: found in 12, listed in 4, because the readings also list "Surfer SEO" and "Surfer AI Tracker". 4 separates the two today. A real product that the readings nearly always list under a longer name can be refused by it.
- **A new brand gets its history without a new `PARSER_VERSION`.** The job parses again every stored answer that names or cites a brand added after the answer was parsed. The selection is done in SQL and is wider than the parser on purpose: it compares the text in NFKC form, without capitals, with one space for any white space, and also takes an answer that cites the brand's site without naming it. An answer picked for nothing is parsed to the same rows. It needs PostgreSQL 18 (`casefold` and the collation `pg_c_utf8`). This also serves brands added through the seed file, so adding a brand no longer needs a version bump and a full backfill. Removing one still does.
- **The readings for a new brand.** On every run that is not a dry run and has a queue, the job sends to the model stage the answers of its projects whose finished reading misses a brand the parser has found, and nothing else. It asks the database, not its own count, so a run whose tasks could not be added is made up by the next one. An answer never read stays with the worker's sweeper; a failed reading, and a reading of an older `ANALYSIS_VERSION` that misses no brand, stay with `pnpm analyse:backfill`. In a rehearsal with the 320 answers, the first run after this deploy parses 164 answers again (the nine brands and the five it adds) and sends 124 to the model stage, about 16 cents.
- **A changed brand gets its history from the seed.** An alias, a domain, or a case setting the file changes on an existing brand changes what the parser matches. `pnpm seed` parses the stored answers that concern such a brand again, right after it has stored the file, so the advice the job prints ("list it as an alias") reaches the old answers too. `pnpm promote` then asks for the readings.
- **The seed file and promoted brands.** Seeding leaves a promoted brand alone. A promoted brand the file lists becomes the file's, with its values; listed under another spelling ("RankPrompt" for a promoted "Rank Prompt") the row is renamed and keeps its id and mentions. When a promoted brand and a listed brand match the same words and cannot be made one, plain `pnpm seed` fails and changes nothing; `--prune` deletes the promoted one. `--prune` deletes a promoted brand only when the file ignores its name or lists a brand that shares words with it. A brand removed this way is promoted again if the answers keep naming it, unless it is on the ignore list.
- **A parse cannot miss a brand that is being added.** The seed and the promotion lock the project's row before they insert a brand and stamp the brand with the clock's time after the lock is held. A parse takes a share lock on that row before it reads the brand list. So an answer parsed without a brand always has an earlier `parsed_at` than the brand's `created_at`, which is how the job finds it.
- **`first_parsed_at` keeps the parse delay honest.** `parsed_at` moves when an answer is parsed again. The wait for the parser on `/metrics/pipeline` is measured to the first parse. An answer parsed by code from before the column keeps its old `parsed_at` as the first time. For the 120 answers that the version 2 backfill of 10 December had already parsed again, the first time was not stored, and the time of that backfill stands in for it.
- **On Cloud Run.** The promote step makes the four checks of the analyse step before the job is deployed with the queue settings. With the model stage off the job is deployed without them and adds no task; the step is run again after the stage is turned on or off. The role and the daily trigger are set before the first run, so a failed run leaves the trigger in place. Pausing `tracker-promote-daily` also stops the run the step makes. On the first deploy that has the promote step, `seed` goes after `migrate`, because only the seed loads the ignore list.
- **Known limits.** A second run before the worker has written the readings sends the same answers again under new task names; the worker skips an answer whose reading is complete by then. An answer whose new reading keeps failing keeps its earlier one and is sent every night; the daily budget bounds it. The checks of the promote step are made when the step runs, not before a nightly run. `seed --prune` while readings are being written can end in a deadlock between the two; the reading is tried again.
- **Rejected: tracking the top 100 untracked products.** Most are named in under 1% of answers, so their rows would be noise, and each needs a check that it is a real product of this kind. The rule adds the ones the answers keep naming.
- **Rejected: a `source` column on `brands`.** The brand contract matches the table column for column, and the promotion record (when, and on what numbers) fits a table of its own better than three nullable columns. The API does not show yet which brands were promoted; that is a contract change for the dashboard step.
- **Rejected: letting the model decide what is a product of the tracked kind.** It would be one more unchecked judgement. The rule counts, and the ignore list is short and public.

## The dashboard's new design (11 December 2026)

### The design

- **The design was made with Claude Design from a written brief** (the pages, what each must show, the rules for numbers), and came back as a clickable prototype of ten routes in light and dark. The dashboard ports its markup and keeps its class names, so a screen can be compared with the prototype element by element.
- **One stylesheet, `src/app/design.css`, generated from the prototype's.** It is scoped under `.aat` on `<body>` and sits in Tailwind's `components` layer, so Tailwind utilities still win where a page uses them.
- **Tailwind without its reset.** The prototype was written against the browser's defaults (underlined links, list and paragraph margins); the reset would have removed them on every page.
- **IBM Plex Sans and Plex Mono through `next/font`.** This reverses the system-font decision: the design depends on the monospace figures. `next build` downloads the files and the site serves them itself, so a visitor's browser asks no font service. The build needs network access.
- **A theme switch in the header.** This reverses "no switch". Without a choice the page follows the system setting. The choice is kept in a cookie (`theme`, one year), and the server writes it on `<html>` as `data-theme`, so the page arrives in the chosen theme and no script runs before the first paint. Every rule of `design.css` that depends on the theme is written for both: the system setting and the choice.
- **Logos.** Each brand, engine and cited site has a small tile with its first letter, and the site's icon painted over it. The icon comes through the dashboard's own route `/logo/<domain>`, which asks a public favicon service on the server and follows exactly one redirect to that service's static host. A visitor's browser only asks this site. The domain is checked as a host name first; icons are kept a week. A brand with no known site keeps the letter. The name is always written beside the tile.
- **shadcn/ui and Recharts are gone.** No page used the card and table components after the port, and the charts are now SVG drawn on the server (`src/lib/line-chart.ts`), with a table of the same numbers under each.

### What the pages do

- **Seven pages in the header, plus a page per brand.** Overview, Prompts, Engines, Sources, Answers, Pipeline, Method; `/brands/<id>` is new, as are `/prompts`, `/engines` and `/sources`.
- **Still no client state.** Sorting the brand table (`?sort=&dir=`) and choosing the five brands the chart highlights (`?hl=`) are links, so a view can be shared and works without JavaScript. The only client components are the header's links and the theme switch.
- **A rate is never shown without its sample,** "no data" carries its reason, and a value resting on fewer than 30 answers carries the thin mark. Where a whole table is thin, it says so once instead of marking every cell.
- **The model's readings sit only inside the hatched, labelled block** ("Read by a language model"), so they are not taken for counts.
- **A full day is computed** as the active prompts × the engines × 4 runs, because the API does not return the schedule. A newest day short of it is marked "in progress".
- **Wording that the data may not support was changed.** The prototype's sentences such as "Perplexity supplies most citations" are printed only when the numbers say so; otherwise the page states the count.

### Additions to the API

- **`GET /projects/:id/brands` says which brands the tracker added itself:** each item has `promotion` (`promotedAt`, and the answers that named it out of how many) or null. The dashboard marks those brands "auto-added". This settles the earlier "the API does not show yet which brands were promoted".
- **`/metrics/perception` says where each untracked product stands against the rule:** a `promotion` block (`minShare`, `minAnswers`, `windowDays`, `sample`, `line`, the answers needed now, and `maxPerRun`) and `windowAnswers` on each product of `others`, counted as the rule counts. The window is the rule's 14 days, so it can differ from the date range shown, and the page says so.
- **And what the next daily run would do with a product at the line** (`nextRun` on each product of `others`): add it; add it in a later run, because a run adds at most five; or leave it for a person, with the reason and the name it clashes with. The route runs the rule as a dry run on the same window, so the page and the job cannot disagree. On the 320 answers of 11 December, before the first run, it gives the five products that run added, and "Goodie AI" left for a person beside Goodie.
- **`line` is found with the rule's own test,** the fewest answers it accepts, so a rounding can never put the line one answer away from the rule.
- **All are additions;** nothing was removed or renamed.
- **Not returned, so not shown:** citations per engine, and a link from a cited domain to its answers.

### The header and the footer

- **The header always says which days the page covers:** the days with answers in the chosen range, or in the whole period ("10 Dec to 11 Dec 2026 · 2 days"). The layout fetches the days once; the Overview asks for the same response, so it comes from the cache. When the API does not answer, the header shows without the days and the page shows the error.
- **No link to the source code while the repository is private.** A visitor would get a 404 from GitHub. `REPOSITORY_PUBLIC` in `apps/web/src/lib/site.ts` turns the footer link and the Method page's link on; it is set to true in the change that makes the repository public. Rejected: a setting on the Cloud Run service, which every later deploy line would have to carry. (Replaced on the same day: see "The author and the footer".)
- **The dropdowns of the Answers filters draw their own arrow,** with room between it and the border. The browser's arrow sat against the right edge. With forced colors on, the browser's own arrow comes back.

## Dates and times in the reader's time zone (11 December 2026)

- **Every date and time on the dashboard is in the reader's time zone, and so is every day.** A time alone in local time beside days counted in UTC would put an evening run in Los Angeles under the next day. So the days of the charts, the date range, the day filter, the grid of runs, and "today" all follow the same zone.
- **The metrics routes and `GET /responses` take `tz`,** an IANA zone name; without it they count in UTC, as before. PostgreSQL counts the days (`slot at time zone tz`), and `from` and `to` run from local midnight to the next local midnight, so a day where clocks change is 23 or 25 hours. A contract addition: `TimeZoneSchema`, and `tz` on `MetricsQuerySchema` and `ResponseListQuerySchema`. `GET /runs` still counts in UTC; the dashboard does not use it.
- **A zone must be a name, never an offset.** "+04:00" is refused, because PostgreSQL reads the sign of an offset the other way round.
- **The API looks a zone name up in PostgreSQL's own list.** Chrome reports India as "Asia/Calcutta", a name the PostgreSQL image does not have (18 such old names in all). JavaScript reads both names as one zone, so the API files each name PostgreSQL has under the name JavaScript gives it and finds "Asia/Kolkata". A zone with no match answers 400. Rejected: a fixed offset from the browser, which is wrong on the days around a clock change; a hand-written list of old names, which would age.
- **The browser tells the server its zone in a cookie.** A small client component compares the browser's zone with the cookie and, when they differ, sets the cookie and asks the server to draw the page again. That happens on the first visit and after the reader moves. Until then, and without JavaScript, the page is in UTC. Rejected: formatting the times in the browser, which leaves the days of the charts in UTC and makes the server's and the browser's first drawing differ.
- **Times carry no zone.** The columns of run times name it briefly ("GMT+5", or "UTC").
- **The API's metrics cache keeps 100 entries instead of 50,** since each zone of the readers needs its own.

## The author and the footer (11 December 2026)

- **The footer says who built the site:** the author's name, an email address, GitHub, LinkedIn, and the source code. The Method page ends with the same paragraph. The two profile links carry `rel="me"`.
- **It replaces the footer's data line** (the days the data covers, when the numbers were computed, and the time zone). The header already names the days on every page, and the Overview says when its numbers were computed.
- **The source code link is shown before the repository is public,** Anees's choice: until then a visitor gets a 404 from GitHub. This replaces the earlier switch that hid the link while the repository was private.

## The README (11 December 2026)

- **In the plan's order:** summary and live links, a screenshot, the finding with its sample, the architecture, the data model, retries and duplicates, measured numbers, limits, the local setup, and what changes at 100 times the volume. Two sections were added: one answer followed from the dashboard to the code, and what is not built yet.
- **The numbers are fixed at 11 December 2026, 17:13 UTC, and say so.** The dashboard has the current ones. Rejected: a job that rewrites the README's numbers, which would commit to the repository on a schedule.
- **One answer to follow: 465,** "Which tools show how often Claude mentions my brand?", asked to OpenAI. It names four tracked brands and cites four sources, and its page shows every part of the record.
- **The screenshot is the live Overview,** taken with headless Chrome at 1280 pixels wide in UTC and stored in `docs/overview.png` (about 500 KB).
- **The local steps were run as written,** on a fresh database with an `.env` copied from `.env.example`: 80 fake answers, all parsed and read by the fake model, shown by the API and the dashboard.
- **Gemini's failed first runs are stated with their cause,** because its 40 of 120 would otherwise read as a fault of the code.
- **The collection queues of Phase 4 are described as not built,** under what changes at 100 times the volume, where the reason for them is measured: one engine's run would take about 4 hours.

## A warm dashboard (12 December 2026)

- **The dashboard keeps one instance running (`--min-instances=1`).** This reverses "Rejected for now: keeping one instance of each running" for the dashboard only. A first visit after a quiet hour took about 8 seconds in the browser.
- **Where the time went, from the request logs of 11 and 12 December:** a cold load of `/` took 6.5 to 6.8 s on the server. About 2.8 s passed before the dashboard's first call to the API, and that call (`/projects`) took 2.6 to 2.9 s, because the API had scaled to zero too.
- **A warm dashboard alone saves its own start, not the API's.** Its fetches are kept for five minutes, and Next.js fetches a stale entry again before it renders the page (`fetch` reference, `force-cache`), so after five quiet minutes the page still waits for a cold API.
- **The cost is the idle rate of one instance of 1 vCPU and 512 MiB.** Frankfurt is a Tier 2 region for Cloud Run. Request-based billing charges a minimum instance at a lower rate while it serves nothing.
- **Open: the API.** Keeping one API instance as well would remove the other 2.6 to 2.9 s, at the same idle cost.
