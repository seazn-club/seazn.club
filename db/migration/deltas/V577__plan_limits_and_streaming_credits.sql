-- =============================================================================
-- V577 — plan limits, the Event Pass and streaming credits (design
-- docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md; plan
-- docs/superpowers/plans/2026-12-06-plan-limits-and-streaming-credits.md).
--
-- EXPAND-ONLY; AMENDED IN-BRANCH. This file UPDATES plan figures in place, INSERTS new plan rows (and carries each existing fee
-- override into basis points), and ADDS two lock columns, one trigger function and its two triggers. It widens no CHECK and
-- re-issues no existing function. It drops and renames nothing, so it is expand-only for every money and quota path: the app
-- version still running in prod keeps working against it while the new one builds (prod.yml's migrate -> build -> deploy
-- window). The one accepted exception is the help pages: a page that renders the NULL per-division entrants token (Pro and
-- Event Pass are now NULL) may error between migrate and deploy (server/help-tokens.ts refuses a token with no integer), until
-- the new app is live. Owner ruling 2026-12-06: that risk is accepted for help pages only. A second accepted effect of the same
-- window: the old app may sell the old pass to a Pro org at the old price between migrate and deploy; the window is minutes and
-- the product change (the one-rung pass now beats Pro) is intended. This file is PR 1's whole migration, §1 to §3 below; every
-- later PR of the programme takes its own migration number, and the contract migration that drops what this one replaced is
-- PR 6's (batch G). The number is re-checked at build time; whichever branch merges second renumbers.
--
-- A0 CENSUS (read-only SELECTs on prod, 2026-12-06; counts only, the organisation ids stay in the orchestrator's ledger):
--   C1  Community orgs holding more than the new active-competition figure ........ 1  (a platform system org, 3 live
--                                                                                         competitions against the new 2; it
--                                                                                         holds a no-limit override, V506)
--   C2  Community divisions not started, holding more than the new entrant figure .. 0
--   C3  Community registration capacities above the new entrant figure ............ 0
--   C4  Pro competitions above the new division figure ............................ 0
--   C5  Enterprise subscriptions .................................................. 0
--   C6  Event Pass rows ........................................................... 0
--   C7  Staff fee overrides ....................................................... 0
--   C11 Paid, unfinished online-chess packages .................................... 0
--   C12 Pro organisations paying by subscription .................................. 2
-- No organisation needs an override written for this migration: C2-C4 are 0, and the one organisation in C1 is a platform
-- system organisation that already holds a no-limit override (V506), so the new figure never applies to it. This migration
-- writes NO override for a limit: the figures below are the plan's. The only override rows it writes are the fee overrides
-- §3 carries into basis points. An organisation a later census finds above a figure is covered by a staff override at its
-- current usage (apps/web/src/app/api/admin/orgs/[id]/entitlement-override/route.ts writes the staff_audit_log row), and keeps
-- its events through that override until its expires_at.
--
-- Resolver semantics (V393's header): for an int key only `int_value` is read, NULL means unlimited, and a key with NO ROW
-- resolves to 0. Every write below goes through a pg_temp helper that RAISES unless exactly one row is written, so a row
-- that was not where this file expects it fails the migration instead of silently doing nothing, and an insert that finds
-- its row already there fails on the primary key.
--
-- §1  The plan figures
-- §2  The keys this programme introduces
-- §3  Card fee rates in basis points, beside the percent key and columns
-- =============================================================================

create function pg_temp.v577_set_int(p_plan text, p_key text, p_value integer) returns void
  language plpgsql as $$
declare
  n integer;
begin
  update plan_entitlements set int_value = p_value
   where plan_key = p_plan and feature_key = p_key;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'V577: expected to update exactly one plan_entitlements row for % / %, updated %', p_plan, p_key, n;
  end if;
end
$$;

create function pg_temp.v577_add(p_plan text, p_key text, p_bool boolean, p_int integer) returns void
  language plpgsql as $$
declare
  n integer;
begin
  insert into plan_entitlements (plan_key, feature_key, bool_value, int_value)
  values (p_plan, p_key, p_bool, p_int);
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'V577: expected to insert exactly one plan_entitlements row for % / %, inserted %', p_plan, p_key, n;
  end if;
end
$$;

-- §1  The plan figures (owner rulings 2026-12-06; design §2).
do $$
begin
  -- Community: 32 entrants per division, 16 saved teams, 2 active competitions, 5 Seazn credits a month.
  perform pg_temp.v577_set_int('community', 'entrants.per_division.max',   32);
  perform pg_temp.v577_set_int('community', 'teams.max',                   16);
  perform pg_temp.v577_set_int('community', 'competitions.max_active',      2);
  perform pg_temp.v577_set_int('community', 'streaming.credits.monthly',    5);

  -- Pro: entrants per division follow the format's own maximum (NULL here = no plan figure), 15 divisions per
  -- competition, 20 Seazn credits a month per organisation.
  perform pg_temp.v577_set_int('pro', 'entrants.per_division.max',    null);
  perform pg_temp.v577_set_int('pro', 'divisions.per_competition.max',  15);
  perform pg_temp.v577_set_int('pro', 'streaming.credits.monthly',      20);

  -- Event Pass (one rung): entrants follow the format's maximum, 25 divisions, and 10 Seazn credits once, at purchase
  -- (`streaming.credits.monthly` on a pass key is a ONE-OFF amount, stream-credits.ts `grantPassStreamCredits`).
  perform pg_temp.v577_set_int('event_pass', 'entrants.per_division.max',    null);
  perform pg_temp.v577_set_int('event_pass', 'divisions.per_competition.max',  25);
  perform pg_temp.v577_set_int('event_pass', 'streaming.credits.monthly',      10);
  -- 10 AI credits, granted once at purchase like the Seazn credits above. The pass had no `ai.credits.monthly` row.
  perform pg_temp.v577_add('event_pass', 'ai.credits.monthly', null, 10);
end
$$;

-- §2  The keys this programme introduces.
do $$
begin
  -- `streaming.own_channel_free`: a stream to the organiser's OWN channel (YouTube, Facebook, Twitch, Kick, custom
  -- RTMP) costs no Seazn credit. A bool key: only the Event Pass grants it (a pass bool only ever GRANTS, never revokes).
  perform pg_temp.v577_add('community',  'streaming.own_channel_free', false, null);
  perform pg_temp.v577_add('pro',        'streaming.own_channel_free', false, null);
  perform pg_temp.v577_add('event_pass', 'streaming.own_channel_free', true,  null);

  -- `streaming.courts_at_once.max`: how many courts of one organisation may stream at the same time (phone and
  -- Seazn-hosted sessions; OBS never counts). NULL would be unlimited.
  perform pg_temp.v577_add('community',  'streaming.courts_at_once.max', null, 1);
  perform pg_temp.v577_add('pro',        'streaming.courts_at_once.max', null, 4);
  perform pg_temp.v577_add('event_pass', 'streaming.courts_at_once.max', null, 8);

  -- `online_chess.credits_per_16`: the Seazn credits an online-chess package costs per 16 players (design §6).
  -- Community and Pro only. There is NO event_pass row, deliberately: a passed competition falls through to its
  -- organisation's plan, and a pass row would lose anyway, because `betterInt` (lib/pass-vs-plan.ts) takes the HIGHER
  -- value for any key outside LOWER_IS_BETTER, which on a price is the worse one.
  perform pg_temp.v577_add('community', 'online_chess.credits_per_16', null, 2);
  perform pg_temp.v577_add('pro',       'online_chess.credits_per_16', null, 2);
end
$$;

-- §3  Card fee rates in basis points (Task A2a; FP1: `plan_entitlements.int_value` and both lock columns are INTEGER percents,
-- which cannot say the Event Pass's 2.5%).
--
-- EXPAND-ONLY, beside the percent key and columns. The running old app keeps reading and writing `registration.fee_percent`,
-- `competitions.fee_percent` and `registration_groups.fee_percent` (all kept; the contract migration, PR 6, G1, drops them).
-- The new app reads ONLY the bps key and columns, and writes BOTH lock columns (the percent rounded down, so a rollback never
-- charges more than the bps rate). A competition that locked a rate keeps it, in bps: 2 reads 200 (Q3; the lock rule is
-- unchanged).
--
-- The new app refuses a paid checkout whose bps rate is missing, NULL, 0 or below, or above 10 000 (`fee_rate_unread`): the
-- admin platform default is no longer a silent fallback (FP16). So every plan that carries a percent row gets a bps row here:
-- the four named plans by `v577_add` (which raises unless it inserts exactly one row) and every other one by the insert-select
-- below, so no plan with a percent row can be left without a bps row.
--
-- Staff may WRITE a fee rate only from 100 to 10 000 bps until batch G drops the percent columns (owner ruling 2026-12-06, A2a
-- fix round 1, M4): below 1% the rounded-down percent the dual-write keeps beside the rate is 0, which the old app reads as "not
-- locked". The floor is the app's staff guard on both staff doors (`staffFeeBpsRefusal`, lib/fee-rate.ts), not a constraint here.
do $$
declare
  n integer;
begin
  -- The plan figures (owner rulings 2026-12-06; design §2): Community 5%, Pro 3%, the Event Pass 2.5%.
  perform pg_temp.v577_add('community',  'registration.fee_bps', null, 500);
  perform pg_temp.v577_add('pro',        'registration.fee_bps', null, 300);
  perform pg_temp.v577_add('event_pass', 'registration.fee_bps', null, 250);
  -- The retired L rung is the Event Pass's twin on every key but its documented headroom caps (entitlements-sql-parity): it charges
  -- what the Event Pass charges. This file leaves its rows and any L pass where they are, so a row here also means a competition
  -- holding an L pass cannot fall to the refusal above.
  perform pg_temp.v577_add('event_pass_l', 'registration.fee_bps', null, 250);

  -- Every OTHER plan carrying a percent row keeps today's rate, in bps (today, `enterprise`): a row here means no plan that carries a
  -- percent row can fall to the refusal above, whatever happens to that plan's other rows.
  insert into plan_entitlements (plan_key, feature_key, bool_value, int_value)
  select plan_key, 'registration.fee_bps', null, int_value * 100
    from plan_entitlements
   where feature_key = 'registration.fee_percent'
     and plan_key not in ('community', 'pro', 'event_pass', 'event_pass_l');
  get diagnostics n = row_count;
  raise notice 'V577 §3: % other plan fee rows carried into basis points', n;

  -- A staff fee deal is a per-organisation override: each keeps its value (× 100), its expiry and its reason. NULL stays NULL,
  -- which the new app refuses by name rather than charging an unknown rate (A0 census C7: prod holds none today).
  insert into org_entitlement_overrides (org_id, feature_key, bool_value, int_value, expires_at, reason)
  select org_id, 'registration.fee_bps', bool_value, int_value * 100, expires_at, reason
    from org_entitlement_overrides
   where feature_key = 'registration.fee_percent';
  get diagnostics n = row_count;
  raise notice 'V577 §3: % fee overrides carried into basis points', n;
end
$$;

-- The lock columns: NULL until the first paid entry (V312), so NULL stays NULL.
alter table competitions add column fee_bps integer;
alter table registration_groups add column fee_bps integer;

comment on column competitions.fee_bps is
  'The card fee rate this competition locked at its first paid entry, in basis points (250 = 2.5%). NULL = not locked. '
  'Replaces fee_percent (kept for the old app until the contract migration).';
comment on column registration_groups.fee_bps is
  'The card fee rate this cart''s checkout was minted at, in basis points. Replaces fee_percent (kept until the contract migration).';

do $$
declare
  n integer;
begin
  update competitions set fee_bps = fee_percent * 100 where fee_percent is not null;
  get diagnostics n = row_count;
  raise notice 'V577 §3: % locked competitions carried into basis points', n;
  update registration_groups set fee_bps = fee_percent * 100 where fee_percent is not null;
  get diagnostics n = row_count;
  raise notice 'V577 §3: % stamped carts carried into basis points', n;
end
$$;

-- The old app writes only the percent columns, and it keeps running between this migration and the new app's deploy
-- (prod.yml: migrate -> build -> deploy). A competition it locks, or a cart it stamps, in that window must not read as unlocked
-- to the new app, which reads only bps: the new app would re-rate it at the live rate and then lock THAT (Q3). So a write that
-- moves the percent and leaves bps where it was is carried into bps. The new app's own writes move both, and are left alone.
-- Dropped with the percent columns by the contract migration.
create function fee_bps_from_legacy_percent() returns trigger
  language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    if new.fee_bps is null and new.fee_percent is not null then
      new.fee_bps := new.fee_percent * 100;
    end if;
  elsif new.fee_percent is distinct from old.fee_percent and new.fee_bps is not distinct from old.fee_bps then
    new.fee_bps := new.fee_percent * 100;
  end if;
  return new;
end
$$;

create trigger trg_competitions_fee_bps_from_percent before insert or update of fee_percent on competitions
  for each row execute function fee_bps_from_legacy_percent();
create trigger trg_registration_groups_fee_bps_from_percent before insert or update of fee_percent on registration_groups
  for each row execute function fee_bps_from_legacy_percent();
