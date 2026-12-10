-- The model stage. After the parser has found the tracked brands an answer
-- names, a language model reads the answer and says how it speaks about each
-- of them, and which other products it names. The parser stays the only
-- source of who is named; this stage adds a reading on top.

-- One row per answer the model stage has finished with: done, or given up on.
-- An answer with no row is still waiting.
create table analyses (
  response_id      bigint primary key references responses(id) on delete cascade,
  status           text not null check (status in ('done', 'failed')),
  analysis_version integer not null,      -- the ANALYSIS_VERSION that produced it
  provider         text not null,         -- 'gemini', 'openrouter', or 'fake'
  model            text,                  -- the model id the provider reports
  input_tokens     integer,
  output_tokens    integer,
  cost_usd         numeric(10, 6),        -- null when the price is not known
  latency_ms       integer,
  error_message    text,
  analysed_at      timestamptz not null default now()
);
create index analyses_day_idx on analyses (analysed_at);

-- How one answer speaks about one tracked brand it names. Keyed by answer and
-- brand, not by `mentions.id`: parsing an answer again replaces its mentions,
-- and the reading of a brand that is still named stays valid.
create table mention_analyses (
  id          bigint generated always as identity primary key,
  response_id bigint not null references responses(id) on delete cascade,
  brand_id    bigint not null references brands(id) on delete cascade,
  sentiment   text not null check (sentiment in ('positive', 'neutral', 'mixed', 'negative')),
  role        text not null check (role in ('top_pick', 'recommended', 'mentioned', 'cautioned')),
  strengths   text[] not null default '{}',  -- values from STRENGTHS, checked before the insert
  best_for    text,                          -- who or what the answer says it suits, in a few words
  evidence    text,                          -- a quote from the answer; null when none was found in it
  unique (response_id, brand_id)
);
create index mention_analyses_brand_idx on mention_analyses (brand_id);

-- A product the answer names that the project does not track.
create table other_products (
  id          bigint generated always as identity primary key,
  response_id bigint not null references responses(id) on delete cascade,
  position    smallint not null,     -- its place in the model's list, starting at 1
  name        text not null,         -- as the answer spells it
  name_key    text not null,         -- lower case, letters and digits only: one key per product
  unique (response_id, name_key)
);
create index other_products_key_idx on other_products (name_key);
