-- =============================================================================
-- V577 — plan limits, the Event Pass and streaming credits (design
-- docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md; plan
-- docs/superpowers/plans/2026-12-06-plan-limits-and-streaming-credits.md).
--
-- EXPAND-ONLY; AMENDED IN-BRANCH. This file only ADDS rows, REPOINTS rows, widens CHECKs and re-issues functions with the
-- same signature. It drops and renames nothing, so it is expand-only for every money and quota path: the app version still
-- running in prod keeps working against it while the new one builds (prod.yml's migrate -> build -> deploy window). The one
-- accepted exception is the help pages: a page that renders the NULL per-division entrants token (Pro and Event Pass are now
-- NULL) may error between migrate and deploy (server/help-tokens.ts refuses a token with no integer), until the new app is
-- live. Owner ruling 2026-12-06: that risk is accepted for help pages only. A second accepted effect of the same window: the
-- old app may sell the old pass to a Pro org at the old price between migrate and deploy; the window is minutes and the product
-- change (the one-rung pass now beats Pro) is intended. Later tasks of PR 1 append their sections below;
-- the contract migration that drops what this one replaced is PR 2's. The number is re-checked at build time; whichever
-- branch merges second renumbers.
--
-- A0 CENSUS (read-only SELECTs on prod, 2026-12-06; counts only, the organisation ids stay in the orchestrator's ledger):
--   C1  Community orgs holding more than the new active-competition figure ........ 1  (a platform system org, 3 live
--                                                                                         competitions against the new 2)
--   C2  Community divisions not started, holding more than the new entrant figure .. 0
--   C3  Community registration capacities above the new entrant figure ............ 0
--   C4  Pro competitions above the new division figure ............................ 0
--   C5  Enterprise subscriptions .................................................. 0
--   C6  Event Pass rows ........................................................... 0
--   C7  Staff fee overrides ....................................................... 0
--   C11 Paid, unfinished online-chess packages .................................... 0
--   C12 Pro organisations paying by subscription .................................. 2
-- Every organisation in C1-C4 is covered by a STAFF override at its current usage, applied through /admin/orgs/[id]
-- BEFORE deploy (apps/web/src/app/api/admin/orgs/[id]/entitlement-override/route.ts writes the staff_audit_log row). This
-- migration writes NO override: the figures below are the plan's, and an org already above one keeps its events through
-- its override until that override's expires_at. Today's list is one row (C1).
--
-- Resolver semantics (V393's header): for an int key only `int_value` is read, NULL means unlimited, and a key with NO ROW
-- resolves to 0. Every write below goes through a pg_temp helper that RAISES unless exactly one row is written, so a row
-- that was not where this file expects it fails the migration instead of silently doing nothing, and an insert that finds
-- its row already there fails on the primary key.
--
-- §1  The plan figures
-- §2  The keys this programme introduces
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
