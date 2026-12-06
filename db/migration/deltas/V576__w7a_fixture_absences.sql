-- V576, W7a app PR A Task 7 (RB7-O13, O1; spec 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md §11): the per-player
-- absent mark on a fixture. Renumbered from the plan's V570 (taken by origin/feat/cron-worker-db-gate, V570__stream_cron_gate.sql).
--
-- fixture_absences: one row per PERSON recorded absent from an americano or mexicano match ("no-show"). Written by ONE writer,
-- `recordAmericanoNoShow` (apps/web/src/server/usecases/americano-off-script.ts), in the same transaction as the match's walkover
-- forfeit, so a forfeit by a pair never stands without the rows that say which of its persons were missing (O1: a lone absentee's
-- partner is present). A re-record replaces the fixture's whole set.
--
-- forfeit_event_id names the `core.forfeit` ledger row the set belongs to (the walkover the writer recorded, or the standing walkover a
-- same-side re-record kept). THE reading rule (Task 9; `standingAbsences` in the writer's module): the rows count only while that event
-- is the fixture's standing forfeit - the fixture is `forfeited` (or `finalized` after it) and the event is not voided. A no-show undone (`core.void` of its
-- walkover) and then forfeited again by the scorer (another walkover, a retirement) leaves the old rows naming a voided event, so they
-- are never read as the new forfeit's absentees. Rows are never deleted by an undo; the next no-show replaces them.
--
-- Cleanup: on delete cascade from the fixture (a stage delete, a Format re-apply), the person, the org and the forfeit event.
-- `recorded_by` is history and outlives its user. A person merge repoints person_id to the survivor (person-merge.ts).
--
-- Tenancy: the writer runs on the TENANT pool (`withTenant`, role app_user), so app_user gets select, insert and delete, each under
-- its own org-scoped policy (`current_org_id()`, V560's idiom). The insert check also asks that the fixture, the person and the
-- forfeit event (on that same fixture) are visible to the caller - all three tables are org-scoped under RLS - so a row can never name
-- another org's fixture, person or ledger row under the caller's own org id. No update grant: a row is replaced, never edited (a person
-- merge runs on the same tenant pool and moves rows by delete + insert of the survivor's, see person-merge.ts).
--
-- Data changes: a new, empty table; no backfill.

create table fixture_absences (
  fixture_id  uuid not null references fixtures(id) on delete cascade,
  person_id   uuid not null references persons(id) on delete cascade,
  org_id      uuid not null references organizations(id) on delete cascade,
  forfeit_event_id uuid not null references score_events(id) on delete cascade,
  recorded_by uuid null references users(id) on delete set null,
  created_at  timestamptz not null default now(),
  primary key (fixture_id, person_id)
);
-- The foreign keys' own lookups: a person delete and an org delete cascade by these columns.
create index fixture_absences_person_idx on fixture_absences (person_id);
create index fixture_absences_org_idx on fixture_absences (org_id);
create index fixture_absences_forfeit_idx on fixture_absences (forfeit_event_id);

alter table fixture_absences enable row level security;
alter table fixture_absences force  row level security;
create policy fixture_absences_read on fixture_absences for select to app_user
  using (org_id = current_org_id());
create policy fixture_absences_write on fixture_absences for insert to app_user
  with check (
    org_id = current_org_id()
    and exists (select 1 from fixtures f where f.id = fixture_absences.fixture_id)
    and exists (select 1 from persons p where p.id = fixture_absences.person_id)
    and exists (select 1 from score_events e
                 where e.id = fixture_absences.forfeit_event_id and e.fixture_id = fixture_absences.fixture_id)
  );
create policy fixture_absences_delete on fixture_absences for delete to app_user
  using (org_id = current_org_id());
grant select, insert, delete on fixture_absences to app_user;
