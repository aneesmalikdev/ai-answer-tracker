# AI answer tracker

AI answer tracker asks 20 buyer-style questions about AI search visibility tools to four AI engines every 6 hours: OpenAI, Anthropic, Gemini, and Perplexity, each through its official API with web search on. It stores every answer in PostgreSQL, finds which tracked brands each answer names and which sites it cites, and shows the results on a public dashboard. Every rate on the dashboard carries its sample size and links to the answers it was counted from.

- **Dashboard:** https://tracker-web-f3ad46p25a-ey.a.run.app
- **API (JSON):** https://tracker-api-f3ad46p25a-ey.a.run.app/projects/1/metrics/volatility

![The dashboard's Overview page: the headline rate, the per-engine breakdown, and the table of tracked brands](docs/overview.png)

## The finding so far

**Asked the same question again on the same day, an engine named a different brand first in 60% of cases: 84 of 140 groups.** A group is one prompt sent to one engine on one UTC day. So far each group holds 2 or 3 answers, collected hours apart.

| Engine     | First brand changed within a day |
| ---------- | -------------------------------- |
| OpenAI     | 28 of 40 groups                  |
| Anthropic  | 23 of 40 groups                  |
| Gemini     | 12 of 20 groups                  |
| Perplexity | 21 of 40 groups                  |

Within a group, the sets of brands that two answers name have an average Jaccard similarity of 0.57 (140 groups). A single answer is one draw: the next call to the same engine on the same day often puts a different brand first and names a partly different list.

The most-named brands are OtterlyAI (321 of 400 answers), Peec AI (303), and Semrush (271). These counts describe what the engines said. They are not a judgement of the products.

The sample is 400 answers from 480 calls, in six runs from 10 December 2026, 10:00 UTC, to 11 December 2026, 12:00 UTC. The tracker keeps collecting, so the dashboard's numbers will have moved on from these.

## Follow one answer

1. **Open answer 465:** https://tracker-web-f3ad46p25a-ey.a.run.app/responses/465. The prompt "Which tools show how often Claude mentions my brand?" went to OpenAI (`gpt-6-luna`) in the run of 11 December, 12:00 UTC. The page shows the answer as the API returned it, with the tracked brands marked (Peec AI, OtterlyAI, Profound, Scrunch). It also shows the 4 cited sources, the token counts, the estimated cost, every attempt, and the model's reading of each brand.
2. **Get the same record as JSON:** `curl https://tracker-api-f3ad46p25a-ey.a.run.app/responses/465`
3. **Read the code that produced it**, in order:

| Step                                                                | Code                                                                                                                                                               |
| ------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Plan the run: one `pending` row for each prompt, engine, and sample | [`packages/core/src/collector/plan.ts`](packages/core/src/collector/plan.ts)                                                                                       |
| Claim a row and make the call, with retries                         | [`collector/run.ts`](packages/core/src/collector/run.ts), [`collector/collect-one.ts`](packages/core/src/collector/collect-one.ts)                                 |
| Call OpenAI and read its reply                                      | [`packages/core/src/engines/openai.ts`](packages/core/src/engines/openai.ts)                                                                                       |
| Find the brands, their positions, and the citations                 | [`packages/core/src/parser/parse.ts`](packages/core/src/parser/parse.ts), run by the worker's `/tasks/parse` in [`apps/worker/src/app.ts`](apps/worker/src/app.ts) |
| Have a model read each brand's mention, and check the reading       | [`packages/core/src/analysis/check.ts`](packages/core/src/analysis/check.ts)                                                                                       |
| Count the answer into the metrics                                   | [`apps/api/src/metrics/queries.ts`](apps/api/src/metrics/queries.ts)                                                                                               |
| Draw the page                                                       | [`apps/web/src/app/responses/[id]/page.tsx`](apps/web/src/app/responses/%5Bid%5D/page.tsx)                                                                         |

Every design choice, with the options rejected and why, is in [`DECISIONS.md`](DECISIONS.md).

## Architecture

```mermaid
flowchart LR
  scheduler["Cloud Scheduler"] -->|"every 6 hours"| collector["Collector<br/>Cloud Run job"]
  collector -->|"web search on"| engines["OpenAI, Anthropic,<br/>Gemini, Perplexity"]
  collector -->|"answers, attempts"| db[("PostgreSQL 18<br/>Cloud SQL")]
  collector -->|"parse task"| parseQueue[["Cloud Tasks:<br/>parse"]]
  scheduler -->|"sweep, every 10 min"| worker
  parseQueue --> worker["Worker<br/>private Cloud Run"]
  worker -->|"mentions, citations, readings"| db
  worker -->|"analyse task"| analyseQueue[["Cloud Tasks:<br/>analyse"]]
  analyseQueue --> worker
  worker -->|"reads each answer"| model["gemini-3.5-flash-lite"]
  scheduler -->|"daily, 03:30 UTC"| promote["Promote<br/>Cloud Run job"]
  promote --> db
  promote -->|"analyse task"| analyseQueue
  api["API<br/>Fastify on Cloud Run"] --> db
  web["Dashboard<br/>Next.js on Cloud Run"] --> api
```

- **The collector** is a Cloud Run job that Cloud Scheduler starts every 6 hours (`0 */6 * * *`, UTC). It calls the four providers itself, with two calls in flight per engine; it does not go through a queue yet (see [At 100 times the volume](#at-100-times-the-volume)).
- **Every saved answer gets a parse task.** The worker is a private Cloud Run service; only the queue's service account may call it. The parser is a pure function: it finds the tracked brands as whole words, their order, and the cited domains.
- **After parsing, a language model reads the answer** (`gemini-3.5-flash-lite`): the sentiment, role, and strengths for each brand the parser found, and the products it names that are not tracked. The parser alone decides who is named; the model cannot add or remove a mention. A quote the model gives is kept only if it is in the answer.
- **A daily job adds often-named products as brands:** a product named in at least 3% of the last 14 days' answers, and in at least 10 answers, at most 5 a run. It then parses the stored answers that name the new brand again, so the brand has its history from the first day.
- **The API and the dashboard are public Cloud Run services.** The dashboard has no database access: its server components read the API and check every body against the same zod schemas the API is tested with. Charts are SVG drawn on the server.
- **Keys live in Secret Manager.** Every GCP resource is created by one script, [`infra/setup.sh`](infra/setup.sh).

## Data model

The schema is in [`packages/db/migrations`](packages/db/migrations) and [`packages/db/src/schema.ts`](packages/db/src/schema.ts).

| Table              | One row per                                         | Unique key                                  |
| ------------------ | --------------------------------------------------- | ------------------------------------------- |
| `projects`         | tracked topic                                       | `slug`                                      |
| `prompts`          | question, as asked                                  | `(project_id, text)`                        |
| `brands`           | tracked brand, with its aliases and domain          | `(project_id, name)`                        |
| `engines`          | provider and model                                  | `id`                                        |
| `runs`             | project and time slot                               | `(project_id, slot)`                        |
| `responses`        | call: one prompt to one engine in one run           | `(run_id, prompt_id, engine_id, sample_no)` |
| `call_attempts`    | try of a call                                       | `(response_id, attempt_no)`                 |
| `mentions`         | tracked brand named in an answer, with its position | `(response_id, brand_id)`                   |
| `citations`        | source an answer cites                              | `(response_id, position)`                   |
| `analyses`         | model reading of an answer                          | `response_id`                               |
| `mention_analyses` | model reading of one brand in an answer             | `(response_id, brand_id)`                   |
| `other_products`   | untracked product an answer names                   | `(response_id, name_key)`                   |
| `promotions`       | brand the daily job added, and the numbers it saw   | `brand_id`                                  |

Four choices matter most:

- **The unique key on `responses` makes every call idempotent.** A retried or duplicated job finds its row and cannot create a second answer.
- **`call_attempts` is separate from `responses`,** so the failure and retry numbers come from data, not from logs.
- **`raw` keeps the provider's full payload,** so the parser can be improved and every answer parsed again without paying for a new call. Each time the brand list changed, the stored answers were parsed again this way.
- **Prompts are never edited.** A changed prompt is a new row and the old one is set inactive, so every result belongs to the exact text that was asked.

## Retries and duplicates

**Collection**

- **A run is planned in one transaction.** The unique `(project_id, slot)` means a second trigger for the same slot creates nothing.
- **A claim is one statement:** `update responses set status = 'running' where id in (select … for update skip locked limit 1)`. Two collectors on one slot never take the same call and never wait for each other; a test runs two at once and counts the provider calls. A claim older than 10 minutes is stale, so the calls of a killed collector are finished by the next one.
- **A call gets up to 3 attempts.** HTTP 408, 409, 429, and 5xx are retried; a 429 that says the account is out of credit is not, because waiting cannot fix it. The wait is the provider's `retry-after` when it sends one, and otherwise exponential backoff with full jitter (up to 2 s, then up to 4 s, at most 30 s). A wait longer than 60 s ends the retries. Every attempt is a `call_attempts` row. The one provider SDK in use has its own retries turned off, so no retry is hidden.
- **The daily budget is checked before every claim.** The deployed collector stops at an estimated $10 a day.

**Parsing and the model stage (Cloud Tasks)**

- **The answer and its `queued` parse status are saved in one transaction, and the task is added after the commit.** If adding the task fails, the answer stays saved. A sweeper, every 10 minutes, adds a task for every answer that is still not parsed 10 minutes after it was saved.
- **The task name is `parse-<answer id>-v<parser version>`,** so Cloud Tasks refuses a second task for the same answer and parser version.
- **A task delivered twice is harmless.** The parse locks the answer's row and replaces its mentions and citations in one transaction, so the second delivery finds the answer parsed.
- **The worker answers 500 to have a task delivered again** (5 attempts, 10 s to 5 min apart). On the last delivery, which it reads from the `X-CloudTasks-TaskRetryCount` header, it marks the answer `failed` and answers 200, so a failed parse shows in the data.
- **The analyse queue is slow on purpose:** 12 tasks a minute, 2 at once, and 30 attempts over about 23 hours, so the model provider's rate limit sets the pace. The model call is made outside any transaction, and a second delivery's reading replaces the first.

## Measured pipeline numbers

All 480 calls up to 11 December 2026, 17:13 UTC, from [`/pipeline`](https://tracker-web-f3ad46p25a-ey.a.run.app/pipeline):

| Engine and model               | Calls | Succeeded | Attempts per call | Latency p50 / p95 | Estimated cost per 1,000 calls |
| ------------------------------ | ----- | --------- | ----------------- | ----------------- | ------------------------------ |
| OpenAI `gpt-6-luna`            | 120   | 120       | 1.00              | 14.5 s / 24.7 s   | $30.68                         |
| Anthropic `claude-haiku-5-5`   | 120   | 120       | 1.00              | 12.4 s / 19.0 s   | $27.87                         |
| Gemini `gemini-3.1-flash-lite` | 120   | 40        | 2.33              | 4.6 s / 5.1 s     | $1.35                          |
| Perplexity `perplexity/sonar`  | 120   | 120       | 1.24              | 4.4 s / 7.2 s     | $5.03                          |
| **All**                        | 480   | 400 (83%) | 1.39              | 10.1 s / 20.7 s   | $19.21                         |

- **Gemini's 80 failures are its first four runs.** In those runs every call got HTTP 429 `RESOURCE_EXHAUSTED` until the API key's billing was fixed, and each gave up after 3 attempts. Every Gemini call since the run of 11 December, 06:00 UTC, has succeeded.
- **Perplexity's retries came from real provider errors:** 29 of its 120 calls needed a second attempt, and all 120 succeeded.
- **Parsing:** the median wait from a saved answer to a parsed one is 0.69 s. The p95, 2.4 hours, comes from the first two runs (120 answers): the time of their first parse was not recorded, and the time of a re-parse later that day stands in for it.
- **The model stage** has read all 400 answers with no failure: 1.2 s per reading at the median, 1.9 s at p95, and $1.39 per 1,000 readings.
- **A day of four runs costs about $5** in provider fees at these rates.

## Limits

- **Answers come from the official APIs with web search on.** The consumer apps (ChatGPT, Claude, Gemini, Perplexity) use their own settings and personalisation and can answer differently.
- **Every call leaves from one cloud region** (Google Cloud `europe-west3`, Frankfurt), and every prompt is in English.
- **The parser only finds the brands on the list:** 24 chosen by hand and 5 added by the daily rule. A product named less often appears only in the list of untracked products, with its count.
- **The sample is small:** 400 answers over two days, from 10 December 2026, 10:00 UTC, to 11 December 2026, 12:00 UTC, with one answer per prompt and engine in each run. Gemini has 40 answers, not 120, because of the failures above.
- **Costs are estimates.** Token and search counts are multiplied by a price table that records when each price was checked and where ([`packages/core/src/prices.ts`](packages/core/src/prices.ts)). Cached-input discounts and taxes are left out.
- **Sentiment, role, and strengths are a language model's reading,** not a measurement. Quotes are checked against the answer; the rest has not yet been checked against hand labels.
- **A brand whose name is also an English word** ("Searchable") is matched only with its capitals, so it still matches the word at the start of a sentence.

## Run it locally

You need Node.js 24 or newer, pnpm 12, and Docker. Nothing below calls a paid API: the collector uses a fake engine unless `ENGINE_MODE=live`, and the model stage here uses a fake reader.

```sh
pnpm install
docker compose up -d     # PostgreSQL 18 on localhost:5432
cp .env.example .env
```

In `.env`, set two values and leave the rest empty:

```sh
WORKER_URL=http://localhost:4001
ANALYSIS_PROVIDER=fake
```

Create the tables and load the project (4 engines, 20 prompts, 24 brands):

```sh
pnpm db:migrate
pnpm seed
```

Start the three services, each in its own terminal:

```sh
pnpm --filter @tracker/worker dev   # parses and reads answers, port 4001
pnpm --filter @tracker/api dev      # port 4000
pnpm --filter @tracker/web dev      # the dashboard, http://localhost:3000
```

Collect one run. Its 80 fake answers are parsed and read within seconds:

```sh
pnpm collect --project ai-search-visibility-tools
```

**Tests:** `pnpm test` runs the 867 tests against a real PostgreSQL. Each test file gets its own migrated database, and the engines and the model are fakes. `pnpm lint` and `pnpm typecheck` run ESLint, Prettier, and `tsc`. CI runs all three, and builds the dashboard, on every push.

| Folder                             | What it holds                                                                     |
| ---------------------------------- | --------------------------------------------------------------------------------- |
| [`apps/api`](apps/api)             | Fastify API: the metrics and the answers                                          |
| [`apps/worker`](apps/worker)       | Fastify worker: the parse and analyse tasks, and the sweeper                      |
| [`apps/web`](apps/web)             | Next.js dashboard                                                                 |
| [`packages/core`](packages/core)   | Contracts (types and zod schemas), engines, collector, queue, parser, model stage |
| [`packages/db`](packages/db)       | SQL migrations, the Drizzle schema, and the test database helper                  |
| [`seed`](seed)                     | The engines, and the project's prompts, brands, and ignored products              |
| [`infra/setup.sh`](infra/setup.sh) | Every `gcloud` command of the deployment                                          |

Node.js runs the TypeScript files directly; only the dashboard has a build step.

## At 100 times the volume

Today the tracker makes 320 calls a day (20 prompts, 4 engines, 4 runs). At 100 times that, 32,000 calls a day, these would change:

- **Collection moves to one Cloud Tasks queue per engine.** A run would hold 2,000 calls per engine. With two calls in flight and OpenAI's median of 14.5 s, OpenAI alone would take about 4 hours per run. One task per call, with each queue's rate and concurrency set to that provider's limit, turns rate limiting into queue settings. A retryable error answers 503 so the queue retries; a `retry-after` becomes a new task delayed by that long. The unique key and the claim already make a task delivered twice safe.
- **Cost becomes the first limit.** At the measured rates, provider fees go from about $5 to about $520 a day, and Gemini's free monthly searches would run out on the first day. The budget would be set per engine and per project, and not every prompt would be asked every 6 hours.
- **The model stage's queue must speed up.** At 12 tasks a minute it can read at most 17,280 answers a day, so it would never catch up with 32,000.
- **The worker and the database grow together.** The worker runs one instance, and the parse queue sends it at most 5 tasks at once, to keep connections few on the smallest Cloud SQL tier. More instances need a larger tier and a connection pool.
- **Metrics come from daily rollups.** Every request now computes from the stored rows, and the API keeps the result in memory for five minutes on one instance. A 30-day range would read about a million answers. Counts per day, prompt, engine, and brand would be written when an answer is parsed, and the cache would be shared between API instances.
- **The raw payloads move out of the main table.** About a million answers a month, each with the provider's full reply, would go to Cloud Storage, with the row keeping its key, so the tables the metrics read stay small.

## Not built yet

- Collection through the per-engine queues described above.
- A check of the model's readings against about 100 hand-labelled mentions, published on the Method page.
- Search over the text of the answers.

## Author

Built by Anees Malik. Questions, corrections, and ideas are welcome at theaneesmalik@gmail.com. Also on [GitHub](https://github.com/aneesmalikdev) and [LinkedIn](https://www.linkedin.com/in/theaneesmalik).
