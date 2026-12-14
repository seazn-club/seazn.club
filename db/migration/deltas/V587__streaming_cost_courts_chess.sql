-- =============================================================================
-- Plan limits PR 4: what a stream costs, courts streaming at once, online chess and prices (design
-- docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md §6; plan
-- docs/superpowers/plans/2026-12-06-plan-limits-and-streaming-credits.md, batch D).
--
-- PR 4's whole migration, a section per task. The PR 1 and PR 3 migrations are merged and never edited. EXPAND-ONLY: it drops and
-- renames nothing, and every column it adds defaults to what the app version running before the deploy does, so that version
-- keeps working against it (prod.yml's migrate -> build -> deploy window). The number is re-checked at build time; whichever
-- branch merges second renumbers.
--
-- PROD TODAY: no Event Pass, so no stream is free yet. Staging holds test data only, so each section must run over it without an
-- error and nothing more.
--
-- §1  What a stream session costs, decided at its start (task D1)
-- §2  Places per division: Community 16, Pro 64, Event Pass 128 (task D8)
-- §3  Divisions per competition: Community 4, Pro 10, Event Pass 15 (task D8)
-- §4  The rate an Online Chess package was priced at (task D4)
-- =============================================================================

-- §1  What a stream session costs.
--
-- The start decides the cost once, from one table (apps/web/src/server/relay/domain/stream-cost.ts), and stores it here; the
-- go-live consumes a credit only for a session that stored 1, and reads nothing else, so a pass that ends between the start and the
-- go-live changes nothing. A stream to the organiser's own channel on a competition with a live Event Pass stores 0. Every row that
-- exists now, and every row the app before this deploy inserts, gets the default 1, which is what that app charges at go-live: a
-- session started across the deploy is charged as it was admitted.
alter table fixture_stream_sessions
  add column credit_cost smallint not null default 1 check (credit_cost in (0, 1));

-- Written once, at the insert, and never updated: a guard, not a comment (V541's destination_kind precedent). An update that
-- changes the cost of a session is refused, so nothing after the start can re-decide what its go-live charges.
create function fixture_stream_sessions_credit_cost_fixed() returns trigger language plpgsql as $$
begin
  raise exception 'fixture_stream_sessions.credit_cost is decided once, at the start (session %)', old.id
    using errcode = 'check_violation', constraint = 'fixture_stream_sessions_credit_cost_fixed';
end $$;
create trigger fixture_stream_sessions_credit_cost_fixed
  before update of credit_cost on fixture_stream_sessions
  for each row when (new.credit_cost is distinct from old.credit_cost)
  execute function fixture_stream_sessions_credit_cost_fixed();

-- §2  Places per division (owner decision 2026-12-13): Community 16 (was 32), Pro 64 (was NULL, the format's own maximum), Event Pass
-- 128 (was NULL).
--
-- A place is one entrant: a team, a pair or a player each count as 1, and the members of a squad inside a team do not (that is how the
-- cap already counts). The effective limit stays the LOWER of the plan's figure and the format's own maximum
-- (lib/format-max-entrants.ts), so a league that tops out under 64 is still capped by the format.
--
-- This moves what can be ADDED to a division and nothing else: no entrant, registration or division is deleted or changed. A division
-- already above its new figure keeps every place (a division that has started is never judged by the plan, and an organiser may
-- withdraw or finish as before), and a staff override (`org_entitlement_overrides`) still wins over the plan's figure, so this section
-- writes none and touches none. Prod holds no division above 14 places (read 2026-12-13), so nobody is cut off; staging holds test data
-- only, and the section runs over it without an error.
--
-- Written the way V577 writes its figures: through a helper that RAISES unless exactly one row was updated, so a row that is not where
-- this file expects it fails the migration instead of silently doing nothing. The event_pass_l row of the retired larger rung stays as
-- it is for the app version still running before the deploy; the contract migration drops it.
create function pg_temp.set_plan_figure_once(p_plan text, p_key text, p_value integer) returns void
  language plpgsql as $$
declare
  n integer;
begin
  update plan_entitlements set int_value = p_value
   where plan_key = p_plan and feature_key = p_key;
  get diagnostics n = row_count;
  if n <> 1 then
    raise exception 'expected to update exactly one plan_entitlements row for % / %, updated %', p_plan, p_key, n;
  end if;
end
$$;

do $$
begin
  perform pg_temp.set_plan_figure_once('community',  'entrants.per_division.max',  16);
  perform pg_temp.set_plan_figure_once('pro',        'entrants.per_division.max',  64);
  perform pg_temp.set_plan_figure_once('event_pass', 'entrants.per_division.max', 128);
end
$$;

-- §3  Divisions per competition (owner decision 2026-12-13): Community 4 (unchanged, stated so the file is the whole decision), Pro 10 (was 15),
-- Event Pass 15 (was 25).
--
-- Written by the helper of §2, so a row that is not where this file expects it fails the migration. It moves what can be CREATED: a
-- competition that already holds more divisions than its new figure keeps every one of them, and only a NEW division is refused
-- (the door counts at creation and nowhere else). A staff override still wins and none is written or touched. Prod's largest
-- competition holds 9 divisions (read 2026-12-13), so nobody is above the new figures there; staging holds test data only, and the
-- section runs over it without an error.
do $$
begin
  perform pg_temp.set_plan_figure_once('community',  'divisions.per_competition.max',  4);
  perform pg_temp.set_plan_figure_once('pro',        'divisions.per_competition.max', 10);
  perform pg_temp.set_plan_figure_once('event_pass', 'divisions.per_competition.max', 15);
end
$$;

-- §4  The rate an Online Chess package was priced at (owner decisions 2026-12-13: online chess costs 2 credits per 16 players, 4 with
-- cameras, and a package keeps the rate it was bought at).
--
-- The catalogue rate is `plan_entitlements` `online_chess.credits_per_16` (V577: Community 2, Pro 2). A package stores the rate it was
-- priced at, so a package bought at the old rate is still valued at what it paid (its books balance, its receipt shows what it paid) until
-- the organiser changes it; any paid change then re-prices at the catalogue rate and writes that rate here. EXPAND-ONLY: every row that
-- exists now, and every row the app version running before this deploy inserts (it never names the column), gets the default 1, which
-- is what that app charges per 16 players. The table's size CHECK is not touched: size 256 comes off sale in the app, and a row that
-- holds it stays valid.
--
-- No event_pass row of `online_chess.credits_per_16` is written, on purpose (V577 §2): a competition with a live pass reads the key from the
-- organisation's plan, and a pass row would only ever LOSE (`betterInt`, lib/pass-vs-plan.ts, takes the higher number for any key outside
-- LOWER_IS_BETTER, which on a price is the worse one for the organiser).
alter table division_online_packages
  add column credits_per_16 smallint not null default 1
    constraint division_online_packages_credits_per_16_check check (credits_per_16 >= 1);
