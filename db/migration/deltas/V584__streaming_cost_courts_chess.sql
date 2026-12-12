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
