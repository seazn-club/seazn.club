-- V595: person_distinct_pairs, "Not the same person" (docs/superpowers/specs/2026-12-21-directory-redesign-design.md, Players).
--
-- The Directory suggests two people of one name as a possible duplicate. An organiser who knows they are two people says so once, and the
-- queue (`usecases/person-duplicates.ts`) leaves that pair out until they take the answer back. Pairs are only ever compared, never
-- written, by the queue; `usecases/person-distinct.ts` is the one writer.
--
-- A merge removes nothing from this table: undoing it must find the answer still given. The number is re-checked at merge time.

-- The foreign keys lock `persons`, `organizations` and `users` for a moment; do not queue behind a long transaction (V413's reasoning).
set local lock_timeout = '5s';

create table if not exists person_distinct_pairs (
  org_id      uuid not null references organizations(id) on delete cascade,
  -- The same two people make one row whichever way round they were named: the lower id always comes first.
  person_low  uuid not null references persons(id) on delete cascade,
  person_high uuid not null references persons(id) on delete cascade,
  created_by  uuid references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (org_id, person_low, person_high),
  check (person_low < person_high)
);
-- The key starts with the organisation, so it does not serve the two `on delete cascade` lookups from persons.
create index if not exists person_distinct_pairs_low_idx on person_distinct_pairs (person_low);
create index if not exists person_distinct_pairs_high_idx on person_distinct_pairs (person_high);

alter table person_distinct_pairs enable row level security;
alter table person_distinct_pairs force  row level security;
drop policy if exists person_distinct_pairs_tenant on person_distinct_pairs;
create policy person_distinct_pairs_tenant on person_distinct_pairs for all to app_user
  using (org_id = current_org_id()) with check (org_id = current_org_id());
grant select, insert, update, delete on person_distinct_pairs to app_user;

comment on table person_distinct_pairs is
  'Two people an organiser said are not the same person. The duplicates queue skips the pair until the row is deleted (Restore).';
