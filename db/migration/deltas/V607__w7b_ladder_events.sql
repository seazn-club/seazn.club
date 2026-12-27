-- V607, W7b PR 1 Task 3 (RB7-D3, D4, D6, D14-D18, D24; design 2026-12-03-format-matrix-w7-americano-mexicano-ladder-design.md §6.4):
-- the log a ladder's order is replayed from, and the challenges on it.
--
-- ladder_events: one row per confirmed event of a ladder. The order is DERIVED (D3): the `start` row's order, then every later row
-- applied in `seq` order. `stages.config.ladder_order` stays as the cache of that replay.
--   seq           the replay order, unique per ladder. A bigint: the app's client hands it back as a string, so read it `::int` (as
--                 division_events.seq is).
--   kind, payload (entrant ids are `entrants.id`):
--                   start   {"order": [entrant, ...]}, top rung first. Exactly one per ladder, and it is seq 0 (`ladder_events_start_is_first`).
--                   result  {"challenger": entrant, "defender": entrant, "outcome": "challenger" | "defender" | "draw", "voided"?: true}.
--                           A walkover is a result with a winner. A result with `voided` is not replayed.
--                   place   {"entrant": entrant, "rung": n}, n counted from 1 at the top (D23).
--                   join    {"entrant": entrant}: the bottom rung (D22, D25).
--                   leave   {"entrant": entrant}: removed, and everyone below moves up one (D24).
--   fixture_id    the match of a `result`, and of nothing else (`ladder_events_match_is_a_result`). UNIQUE: one result row per
--                 match, for good (a match belongs to one stage, so this is unique per ladder too). A correction (D4) edits the row in place and
--                 keeps its seq; a void keeps the row and its seq and sets `voided`; scoring the match again takes `voided` away.
--   confirmed_at  when the event was confirmed.
--   created_by    the user who recorded it; null for the system and for the backfill below.
--
-- ladder_challenges: one row per challenge, beside its match.
--   *_rung_at_issue  the two rungs when it was issued. A challenge goes up, so the challenger's number is the larger.
--   reply_due_at, play_due_at  the deadlines (D16, D17), STORED only: nothing acts on them until W7b PR 2.
--   status        open -> accepted -> played | cancelled | walkover. `closed_at` is set exactly while the status is one of the last
--                 three (`ladder_challenges_closed_when_over`), so "still open" reads the same from either column.
--   closed_at     for a played challenge or a walkover, when its result was confirmed. This is the ONE clock of the rematch cooldown (D18): the
--                 pair's latest `closed_at` with `status in ('played', 'walkover')`. A cancelled challenge never counts.
--   cancel_reason why, when it was cancelled.
-- The caps of one open challenge sent and one received (D15) are stage settings, so they are the app's check and not a unique index.
--
-- Cleanup: on delete cascade from the stage (a stage delete, a Format re-apply), the match, the entrant and the org. An entrant
-- can be deleted while challenges exist (deleteEntrant allows it before Start, and a challenge does not wait for Start): their challenge rows
-- cascade, but their matches stay with an empty seat, and a payload has no foreign key, so their id can stay in the `start` order and in later
-- events. The loader drops ids that no longer exist before it replays. A later W7b task makes the delete append a `leave`.
--
-- Tenancy: the writers run on the TENANT pool (`withTenant`, role app_user), so app_user gets select, insert, update and delete, each
-- under its own org-scoped policy (`current_org_id()`, V580's idiom). The insert and update checks also ask that the stage, the match (of
-- that same stage) and the entrants are visible to the caller, all of them org-scoped under RLS, so a row can never name another org's
-- ladder under the caller's own org id. No policy for the public: the public ladder page reads through the server, as the americano's does.
--
-- DATA CHANGE (LOUD): the block at the end gives every ladder that has a stored order its `start` event, rewrites that stored order to match, and
-- reports what it did.
--   - `start` is the stored order with each id once, at its FIRST place (a client could store an id twice, and the replay refuses a repeated id),
--     LESS those who left (withdrawn or disqualified) and less any id whose entrant row is gone, everyone else in their stored relative order. The
--     stored order still held the departed (it was never pruned; stages/ad-hoc.ts reads around them); the log's order holds live entrants only
--     (D30).
--   - `stages.config.ladder_order` is rewritten to that same order, so the cache and the log agree from the first day. No other key moves.
--   - A ladder with a stored order and nobody live in it gets NO `start` (never an empty one) and the empty cache `[]`, which reads as "not
--     started": its first challenge writes both from the field. A ladder nobody ever challenged has no stored order and is left as it is.
--   - Results already played are inside the stored order, so they get no `result` event.
--   - THE DEPLOY WINDOW: a result the app of before this deploy scores between this migration and that deploy moves the stored order and leaves no
--     event. The new app shows the ladder without it until the ladder's next write or Finish, which first puts it on the log, dated when it was
--     confirmed (usecases/ladder/log.ts `logMissedResults`: every match of the ladder decided after its `start`, in the order they were).
--   - A second run by hand, as the migrating role, is safe and SKIPS every ladder that has a `start`: the app mends the case above, and this block
--     does not. What it does start is a ladder first challenged by the old app in that window.
--   - Existing challenge matches (ext_key 'ch-%') are NOT copied into ladder_challenges: they carry no deadline and no rung at issue, and the
--     ladders on staging and production are the owner's tests. The notice counts them.

-- The foreign keys below lock five busy tables for a moment; none of them may queue behind a long transaction (as in V605).
set local lock_timeout = '5s';

create table ladder_events (
  id           uuid primary key default gen_random_uuid(),
  stage_id     uuid not null references stages(id) on delete cascade,
  org_id       uuid not null references organizations(id) on delete cascade,
  seq          bigint not null check (seq >= 0),
  kind         text not null check (kind in ('start', 'result', 'place', 'join', 'leave')),
  payload      jsonb not null check (jsonb_typeof(payload) = 'object'),
  fixture_id   uuid null unique references fixtures(id) on delete cascade,
  confirmed_at timestamptz not null default now(),
  created_by   uuid null references users(id) on delete set null,
  -- The key the replay reads by; its prefix serves the stage's cascade.
  unique (stage_id, seq),
  constraint ladder_events_start_is_first check ((kind = 'start') = (seq = 0)),
  constraint ladder_events_match_is_a_result check ((kind = 'result') = (fixture_id is not null))
);
-- The policies' and an org delete's own lookup.
create index ladder_events_org_idx on ladder_events (org_id);

create table ladder_challenges (
  id                       uuid primary key default gen_random_uuid(),
  stage_id                 uuid not null references stages(id) on delete cascade,
  org_id                   uuid not null references organizations(id) on delete cascade,
  fixture_id               uuid not null unique references fixtures(id) on delete cascade,
  challenger_entrant_id    uuid not null references entrants(id) on delete cascade,
  defender_entrant_id      uuid not null references entrants(id) on delete cascade,
  challenger_rung_at_issue int  not null,
  defender_rung_at_issue   int  not null check (defender_rung_at_issue >= 1),
  issued_at                timestamptz not null default now(),
  reply_due_at             timestamptz not null,
  accepted_at              timestamptz null,
  play_due_at              timestamptz null,
  status                   text not null default 'open' check (status in ('open', 'accepted', 'played', 'cancelled', 'walkover')),
  closed_at                timestamptz null,
  cancel_reason            text null,
  constraint ladder_challenges_two_entrants check (challenger_entrant_id <> defender_entrant_id),
  constraint ladder_challenges_goes_up check (challenger_rung_at_issue > defender_rung_at_issue),
  constraint ladder_challenges_closed_when_over check ((closed_at is null) = (status in ('open', 'accepted')))
);
-- An entrant's open challenges in a ladder, sent and received (the caps, a leaver, Away). The entrant leads, so the same two indexes serve
-- the entrant's cascade; one entrant has few challenges, so the status is filtered and not indexed.
create index ladder_challenges_challenger_idx on ladder_challenges (challenger_entrant_id, stage_id);
create index ladder_challenges_defender_idx on ladder_challenges (defender_entrant_id, stage_id);
-- The latest closed challenge between two entrants, whoever sent it: the rematch cooldown (D18) reads it newest first and takes the first that
-- was played or a walkover. The query spells the pair the same way, with least() and greatest(). The prefix serves a ladder's whole list and the stage's cascade.
create index ladder_challenges_pair_idx on ladder_challenges
  (stage_id, least(challenger_entrant_id, defender_entrant_id), greatest(challenger_entrant_id, defender_entrant_id), closed_at desc);
create index ladder_challenges_org_idx on ladder_challenges (org_id);

alter table ladder_events enable row level security;
alter table ladder_events force  row level security;
create policy ladder_events_read on ladder_events for select to app_user
  using (org_id = current_org_id());
create policy ladder_events_write on ladder_events for insert to app_user
  with check (
    org_id = current_org_id()
    and exists (select 1 from stages s where s.id = ladder_events.stage_id)
    and (fixture_id is null
         or exists (select 1 from fixtures f where f.id = ladder_events.fixture_id and f.stage_id = ladder_events.stage_id))
  );
create policy ladder_events_update on ladder_events for update to app_user
  using (org_id = current_org_id())
  with check (
    org_id = current_org_id()
    and exists (select 1 from stages s where s.id = ladder_events.stage_id)
    and (fixture_id is null
         or exists (select 1 from fixtures f where f.id = ladder_events.fixture_id and f.stage_id = ladder_events.stage_id))
  );
create policy ladder_events_delete on ladder_events for delete to app_user
  using (org_id = current_org_id());
grant select, insert, update, delete on ladder_events to app_user;

alter table ladder_challenges enable row level security;
alter table ladder_challenges force  row level security;
create policy ladder_challenges_read on ladder_challenges for select to app_user
  using (org_id = current_org_id());
create policy ladder_challenges_write on ladder_challenges for insert to app_user
  with check (
    org_id = current_org_id()
    and exists (select 1 from stages s where s.id = ladder_challenges.stage_id)
    and exists (select 1 from fixtures f where f.id = ladder_challenges.fixture_id and f.stage_id = ladder_challenges.stage_id)
    and exists (select 1 from entrants e where e.id = ladder_challenges.challenger_entrant_id)
    and exists (select 1 from entrants e where e.id = ladder_challenges.defender_entrant_id)
  );
create policy ladder_challenges_update on ladder_challenges for update to app_user
  using (org_id = current_org_id())
  with check (
    org_id = current_org_id()
    and exists (select 1 from stages s where s.id = ladder_challenges.stage_id)
    and exists (select 1 from fixtures f where f.id = ladder_challenges.fixture_id and f.stage_id = ladder_challenges.stage_id)
    and exists (select 1 from entrants e where e.id = ladder_challenges.challenger_entrant_id)
    and exists (select 1 from entrants e where e.id = ladder_challenges.defender_entrant_id)
  );
create policy ladder_challenges_delete on ladder_challenges for delete to app_user
  using (org_id = current_org_id());
grant select, insert, update, delete on ladder_challenges to app_user;

-- The backfill (see DATA CHANGE above).
do $$
declare
  n_ladders    int;
  n_started    int;
  n_no_order   int;
  n_nobody     int;
  n_rewritten  int;
  n_left       int;
  n_deleted    int;
  n_repeated   int;
  n_challenges int;
begin
  with ladders as (
    select s.id, s.org_id, s.division_id,
           coalesce(jsonb_typeof(s.config->'ladder_order') = 'array', false) as has_order,
           case when jsonb_typeof(s.config->'ladder_order') = 'array' then s.config->'ladder_order' else '[]'::jsonb end as stored
      from stages s
     where s.kind = 'ladder'
       and not exists (select 1 from ladder_events e where e.stage_id = s.id)
  ), rungs as (
    -- Each id once, at its first place. The status is null when the entrant's row is gone.
    select l.id as stage_id, o.entrant, min(o.ord) as ord, e.status
      from ladders l
      cross join lateral jsonb_array_elements_text(l.stored) with ordinality as o(entrant, ord)
      left join entrants e on e.id::text = o.entrant and e.division_id = l.division_id
     group by l.id, o.entrant, e.status
  ), orders as (
    select l.id, l.org_id, l.stored,
           coalesce((select jsonb_agg(r.entrant order by r.ord) from rungs r
                      where r.stage_id = l.id and r.status in ('registered', 'confirmed')), '[]'::jsonb) as live
      from ladders l
     where l.has_order
  ), started as (
    insert into ladder_events (stage_id, org_id, seq, kind, payload)
    select id, org_id, 0, 'start', jsonb_build_object('order', live) from orders where live <> '[]'::jsonb
    returning stage_id
  ), rewritten as (
    update stages s set config = s.config || jsonb_build_object('ladder_order', o.live)
      from orders o
     where s.id = o.id and o.stored <> o.live
    returning s.id
  )
  select (select count(*) from ladders),
         (select count(*) from started),
         (select count(*) from ladders where not has_order),
         (select count(*) from orders where live = '[]'::jsonb),
         (select count(*) from rewritten),
         (select count(*) from rungs where status in ('withdrawn', 'disqualified')),
         (select count(*) from rungs where status is null),
         (select coalesce(sum(jsonb_array_length(stored)), 0) from ladders) - (select count(*) from rungs),
         (select count(*) from fixtures f join ladders l on l.id = f.stage_id where f.ext_key like 'ch-%')
    into n_ladders, n_started, n_no_order, n_nobody, n_rewritten, n_left, n_deleted, n_repeated, n_challenges;

  raise notice 'W7b ladder backfill: % ladder(s) without an event, % started from their stored order', n_ladders, n_started;
  raise notice 'W7b ladder backfill: % without a start (never challenged, no stored order), % without a start (a stored order with nobody live in it)', n_no_order, n_nobody;
  raise notice 'W7b ladder backfill: % stored order(s) in stages.config rewritten to match', n_rewritten;
  raise notice 'W7b ladder backfill: % withdrawn or disqualified id(s) dropped, % id(s) of deleted entrants dropped, % repeat(s) of an id dropped', n_left, n_deleted, n_repeated;
  raise notice 'W7b ladder backfill: % existing challenge match(es) NOT copied into ladder_challenges (owner tests; their matches stay as they are)', n_challenges;
end
$$;
