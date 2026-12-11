-- Promotion. A product the model stage keeps finding among an answer's
-- untracked products becomes a tracked brand by itself, once enough answers
-- name it. A person can still add a brand through the seed file, and can list
-- products that must never be promoted.

-- One row per brand the promotion step added, with what the step saw: the
-- answers that named the product, out of the answers it looked at. A brand
-- without a row here was added by a person.
create table promotions (
  brand_id    bigint primary key references brands(id) on delete cascade,
  answers     integer not null,
  sample      integer not null,
  promoted_at timestamptz not null default now()
);

-- Products that are never promoted and never listed as untracked: things the
-- answers name that are not products of the tracked kind, such as the
-- assistants themselves. The seed file is the only source of these rows.
create table ignored_products (
  id         bigint generated always as identity primary key,
  project_id bigint not null references projects(id),
  name       text not null,
  name_key   text not null,          -- lower case, letters and digits only
  unique (project_id, name_key)
);

-- When the parser first read the answer. `parsed_at` moves each time an
-- answer is parsed again, which happens when a brand is added; the wait for
-- the parser is measured to this column. An answer parsed before this
-- migration gets its last parse time, because the first one was not stored.
alter table responses add column first_parsed_at timestamptz;
update responses set first_parsed_at = parsed_at where parsed_at is not null;
