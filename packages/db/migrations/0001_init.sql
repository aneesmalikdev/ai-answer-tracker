-- The first schema. src/schema.ts mirrors these tables for typed queries.
-- A later schema change is a new numbered file; an applied file is never edited.

create table projects (
  id          bigint generated always as identity primary key,
  slug        text not null unique,
  name        text not null,
  created_at  timestamptz not null default now()
);

create table brands (
  id             bigint generated always as identity primary key,
  project_id     bigint not null references projects(id),
  name           text not null,
  aliases        text[] not null default '{}',
  domain         text,
  case_sensitive boolean not null default false,  -- for names that are also ordinary words
  created_at     timestamptz not null default now(),
  unique (project_id, name)
);

create table prompts (
  id          bigint generated always as identity primary key,
  project_id  bigint not null references projects(id),
  text        text not null,
  active      boolean not null default true,
  created_at  timestamptz not null default now(),
  unique (project_id, text)
);

create table engines (
  id          text primary key,          -- 'openai', 'anthropic', 'google', 'perplexity'
  label       text not null,             -- shown in the UI, e.g. 'OpenAI API, web search on'
  model       text not null,             -- the model id requested
  web_search  boolean not null,
  enabled     boolean not null default true
);

create table runs (
  id                 bigint generated always as identity primary key,
  project_id         bigint not null references projects(id),
  slot               timestamptz not null,   -- the scheduled time, truncated to the hour
  trigger            text not null check (trigger in ('schedule', 'manual')),
  status             text not null check (status in ('planned', 'running', 'done', 'partial')),
  samples_per_prompt smallint not null,
  started_at         timestamptz,
  finished_at        timestamptz,
  unique (project_id, slot)                  -- a double trigger cannot create two runs
);

create table responses (
  id                  bigint generated always as identity primary key,
  run_id              bigint not null references runs(id),
  prompt_id           bigint not null references prompts(id),
  engine_id           text not null references engines(id),
  sample_no           smallint not null,
  status              text not null default 'pending'
                      check (status in ('pending', 'running', 'ok', 'failed')),
  locked_at           timestamptz,
  attempts            smallint not null default 0,
  model               text,                  -- the model id the provider reports
  provider_request_id text,
  answer_text         text,
  citations           jsonb,                 -- normalised by the adapter: [{url, title}]
  raw                 jsonb,                 -- the provider's full response
  latency_ms          integer,
  input_tokens        integer,
  output_tokens       integer,
  search_calls        integer,
  cost_usd            numeric(10, 6),
  error_code          text,
  error_message       text,
  completed_at        timestamptz,
  parse_status        text not null default 'none'
                      check (parse_status in ('none', 'queued', 'parsed', 'failed')),
  parser_version      integer,
  parsed_at           timestamptz,
  created_at          timestamptz not null default now(),
  unique (run_id, prompt_id, engine_id, sample_no)   -- the idempotency key for one call
);
create index responses_open_idx  on responses (status) where status in ('pending', 'running');
create index responses_parse_idx on responses (parse_status, completed_at) where status = 'ok';
create index responses_run_idx   on responses (run_id, engine_id);

create table call_attempts (
  id           bigint generated always as identity primary key,
  response_id  bigint not null references responses(id) on delete cascade,
  attempt_no   smallint not null,
  started_at   timestamptz not null,
  latency_ms   integer,
  http_status  integer,
  outcome      text not null check (outcome in ('ok', 'retryable_error', 'permanent_error', 'timeout')),
  error_code   text,
  unique (response_id, attempt_no)
);

create table mentions (
  id             bigint generated always as identity primary key,
  response_id    bigint not null references responses(id) on delete cascade,
  brand_id       bigint not null references brands(id),
  position       smallint not null,     -- 1 = the first tracked brand named in the answer
  first_offset   integer not null,
  occurrences    smallint not null,
  snippet        text not null,         -- the sentence around the first mention
  cited          boolean not null default false,  -- the brand's own domain is among the citations
  parser_version integer not null,
  unique (response_id, brand_id)
);

create table citations (
  id           bigint generated always as identity primary key,
  response_id  bigint not null references responses(id) on delete cascade,
  position     smallint not null,
  url          text not null,
  domain       text not null,
  title        text,
  brand_id     bigint references brands(id),
  unique (response_id, position)
);
