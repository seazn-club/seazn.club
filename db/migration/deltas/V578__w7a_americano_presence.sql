-- V578, W7a app PR B Task 7 (RB7-B7, B9, O5, A9; X-AM-1..5; design 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md
-- §5.7): who is in an americano or mexicano session's field, BY ROUND. Renumbered from the plan's V575 (taken on origin/main by
-- V575__contact_requests_and_extra_org_places.sql; V576 is PR A's fixture_absences; Flyway runs without outOfOrder).
--
-- americano_presence: one row per (stage, person) in the session's field.
--   joined_before_round  the first round the person is in the field for. A round before it was MISSED (RB7-B7): neither a bye nor a
--                        credit, it earns 0. Round 1's field is written at Generate (`writeRoundOneField`) with 1.
--   sit_out_baseline     the sit-outs a late joiner starts with (RB7-B9, `joinerSitOutBaseline`): added to the player's rotation, never
--                        to the byes the credit is paid on. 0 for round 1's field.
--   left_after_round     the last round the person was in the field for (an early leaver, RB7-O5..O9); null while never left. Never
--                        before joined_before_round - 1 (`americano_presence_leave_after_join`).
--   returned_before_round  Task 8 fix round 1 (I5): a leaver reinstated is in the field again from this round; null otherwise. The
--                        original join stays, so the field reads [joined_before_round, left_after_round] u [returned_before_round, ...):
--                        a bye sat before leaving stays a bye (B7: only rounds before JOINING are missed), the gap is missed. Only after
--                        a recorded leave, and after its round (`americano_presence_return_after_leave`).
--   earlier_gaps         T15 fix wave F4 (review I7): the CLOSED gaps of earlier stints, each `[left_after_round, returned_before_round]`
--                        (rounds strictly between them missed), oldest first. A second leave after a return that was played pushes the
--                        open gap here and records the new leave, so the first stint's byes stand. The field reads
--                        [joined_before_round, ...) less every earlier gap, less the current one. '[]' while she has left at most once.
--   baseline_before_return  T15 F4 (review N3): the sit_out_baseline the latest return raised FROM; a leave before any round of that
--                        return is played undoes the return and restores it. Null with no return (`americano_presence_baseline_with_return`).
-- THE reader is `readPresence` / the table's one read (apps/web/src/server/usecases/americano-presence.ts, americano.ts): a person
-- with no row reads joined_before_round 1, baseline 0, never left - so a stage with no rows reads {1, 0, null} for everyone.
--
-- Writers: Generate (Task 7: round 1's field, written whole when round 1 is drawn on a stage holding no round); the late
-- join, the early leave and the return (Task 8). A return keeps the original join and sets returned_before_round; `updated_at` is the
-- last write.
--
-- Cleanup: on delete cascade from the stage (a stage delete, a Format re-apply), the person and the org.
--
-- Tenancy: the writers run on the TENANT pool (`withTenant`, role app_user), so app_user gets select, insert, update and delete, each
-- under its own org-scoped policy (`current_org_id()`, V560's and V576's idiom). The insert and update checks also ask that the stage and
-- the person are visible to the caller (both tables are org-scoped under RLS), so a row can never name another org's stage or person
-- under the caller's own org id. Unlike fixture_absences, a row is edited in place (a leave sets left_after_round; a return sets
-- returned_before_round and may raise the baseline; a second leave moves the gap into earlier_gaps), hence the update grant and its policy.
--
-- entrants.session_pair (T15 fix round 3, D-1): true on a `pair` row an americano or mexicano DRAW minted to seat two players
--   (`pairEntrantsFor`, the one writer). It tells the session's own rows from a pair somebody entered, which may hold the same two people: only
--   the session's, while a court seats them, are kept off the Entrants tab and refused a roster, status or Delete (`AMERICANO_SESSION_PAIR`).
--
-- Data changes: V578, a new, empty table (no backfill); and entrants.session_pair, false on every row but the pairs earlier draws minted, set by
-- the backfill at the end of this file: a pair on a court of an americano stage written in the same transaction as that court (a draw writes both, and
-- both take the transaction's `now()`). A pair somebody entered was written in its own transaction and is never marked.

create table americano_presence (
  stage_id            uuid not null references stages(id) on delete cascade,
  person_id           uuid not null references persons(id) on delete cascade,
  org_id              uuid not null references organizations(id) on delete cascade,
  joined_before_round int  not null check (joined_before_round >= 1),
  sit_out_baseline    int  not null default 0 check (sit_out_baseline >= 0),
  left_after_round    int  null check (left_after_round >= 0),
  returned_before_round int null,
  earlier_gaps        jsonb not null default '[]'::jsonb check (jsonb_typeof(earlier_gaps) = 'array'),
  baseline_before_return int null check (baseline_before_return >= 0),
  updated_at          timestamptz not null default now(),
  primary key (stage_id, person_id),
  -- Task 8 (Task 7 review m-2): a leave is never before the round before joining - a joiner who leaves before playing a round left
  -- after round joined_before_round - 1. The table's reader (`americanoStandings`) refuses the same range by name, so a row the DB
  -- accepts can never take the whole table down.
  constraint americano_presence_leave_after_join check (left_after_round is null or left_after_round >= joined_before_round - 1),
  -- Fix round 1 (I5): a return is only after a recorded leave, and after the round she left after (the gap may be empty: back before the
  -- very next round). The reader refuses the same range by name.
  constraint americano_presence_return_after_leave check (
    returned_before_round is null or (left_after_round is not null and returned_before_round > left_after_round)),
  -- T15 F4: the baseline a return raised from exists only beside that return.
  constraint americano_presence_baseline_with_return check (baseline_before_return is null or returned_before_round is not null)
);
-- The foreign keys' own lookups: a person delete and an org delete cascade by these columns (the key's prefix serves the stage).
create index americano_presence_person_idx on americano_presence (person_id);
create index americano_presence_org_idx on americano_presence (org_id);

alter table americano_presence enable row level security;
alter table americano_presence force  row level security;
create policy americano_presence_read on americano_presence for select to app_user
  using (org_id = current_org_id());
create policy americano_presence_write on americano_presence for insert to app_user
  with check (
    org_id = current_org_id()
    and exists (select 1 from stages s where s.id = americano_presence.stage_id)
    and exists (select 1 from persons p where p.id = americano_presence.person_id)
  );
create policy americano_presence_update on americano_presence for update to app_user
  using (org_id = current_org_id())
  with check (
    org_id = current_org_id()
    and exists (select 1 from stages s where s.id = americano_presence.stage_id)
    and exists (select 1 from persons p where p.id = americano_presence.person_id)
  );
create policy americano_presence_delete on americano_presence for delete to app_user
  using (org_id = current_org_id());
grant select, insert, update, delete on americano_presence to app_user;

alter table entrants add column session_pair boolean not null default false;
update entrants e
   set session_pair = true
 where e.kind = 'pair'
   and exists (select 1 from fixtures f join stages s on s.id = f.stage_id
                where s.kind = 'americano' and e.id in (f.home_entrant_id, f.away_entrant_id) and f.created_at = e.created_at);
