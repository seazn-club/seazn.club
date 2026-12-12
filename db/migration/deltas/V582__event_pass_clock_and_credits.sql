-- =============================================================================
-- V582 — the Event Pass: one rung, a clock that starts at the first qualifying event, and credits that expire with the pass
-- (design docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md; plan
-- docs/superpowers/plans/2026-12-06-plan-limits-and-streaming-credits.md, batch C).
--
-- PR 3's whole migration. V577 is merged and is never edited: this file carries the PR 3 sections the plan wrote under V577.
-- EXPAND-ONLY, like V577: it drops and renames nothing, so the app version that runs before the deploy keeps working against
-- it. The retired rung's `plans` row and its `plan_entitlements` rows stay (the old app reads them, and a larger pass that the
-- old app writes in the migrate -> deploy window still resolves from them); the contract migration that drops them is PR 6's.
-- The number is re-checked at build time; whichever branch merges second renumbers.
--
-- PROD TODAY (read 2026-12-07): no Event Pass of either size, no size pack, no pass credit redemption. Staging holds test data
-- only, so each section must run over it without an error and nothing more.
--
-- §1  One rung: a pass that names the larger rung names `event_pass` (task C1)
-- §2  The pass clock: when a pass starts and stops applying (task C2)
-- §3  Pass credits: a bucket of their own on both ledgers, and the payments that were given back (task C3)
-- =============================================================================

-- §1  One rung.
--
-- The larger rung (`event_pass_l`) stops being sold, and the one Event Pass that is sold lifts a competition at least as far on
-- every key the larger rung lifted it (more divisions, no entrant cap, the rest equal or better; the C1 test sweeps the rows), so a
-- pass that was bought as the larger rung is repointed to the one rung instead of being left naming a rung nobody sells. Only
-- `competition_passes` is repointed: a refusal row in `pass_mint_refusals` records which rung a paid session CLAIMED and is
-- history that a human resolves, and every other table that names a pass key is read through this one.
do $$
declare
  n integer;
begin
  update competition_passes set pass_key = 'event_pass' where pass_key = 'event_pass_l';
  get diagnostics n = row_count;
  raise notice 'event pass migration §1: repointed % event_pass_l pass(es) to event_pass', n;
end
$$;

-- §2  The pass clock.
--
-- Design §4: the clock starts at the first match that is started or scored, in any division, and runs 30 days; a safety stop ends the
-- pass 90 days after the purchase whatever was played. Before this file a pass ended with its competition (V343 `pass_applies`: completed,
-- archived, or 7 days past the end date), so an end date could end a pass or revive it.
--
-- Two columns hold the facts, and three functions are the only places that read them or say what play is:
--   starts_pass_clock     is this match event play? (the append's stamp, the purchase and the data step below)
--   competition_has_play  has anything that still stands been played? (the purchase and the data step)
--   pass_ends_at          when does this pass stop applying? (the resolver, the active count, every screen)
-- `pass_applies` stays for the app version that runs before the deploy; the contract migration drops it.

alter table competition_passes
  add column clock_started_at timestamptz,
  add column safety_stop_at timestamptz;

comment on column competition_passes.clock_started_at is
  'When the first match was started or scored. Null: nothing has been played yet. Set once, never cleared or moved.';
comment on column competition_passes.safety_stop_at is
  'The pass never applies after this. The purchase writes 2160 hours (90 days) from itself; null (a row written by an app version without the column) reads as exactly that.';

-- Play is a match started, scored, or awarded to one side. Not play: taking back, annotating, confirming, pausing and resuming, and naming who
-- is on the court (the engine kernel's other event types).
-- Nor is closing a match nobody played: an abandon (the organiser's, or an online board's No result), a forfeit by both sides, and a
-- withdrawal's forfeit, whose reason only the cascade may record (CASCADE_ONLY_FORFEIT_REASONS, apps/web/src/lib/forfeit-phase-refusal.ts).
-- A match that was played has its own start or score on the ledger and counts through that. The one exception is an online game, whose moves
-- stay on its own row until it ends: closed before that, its closing event is the only one the ledger gets, so it is play if a move was made.
-- A withdrawal's expunge is never play, moves or not: it takes the match out of the table.
-- A sport's own event is always play. The app suite event-pass-clock.test.ts classes every type the engine declares, so a new one fails there
-- first.
create function starts_pass_clock(p_fixture_id uuid, p_type text, p_payload jsonb) returns boolean
  language sql stable as $$
    select case
      when p_type in ('core.void', 'core.finalize', 'core.note', 'core.award', 'core.suspend', 'core.resume')
        or starts_with(p_type, 'core.lineup.')
        or (p_type = 'core.abandon' and p_payload -> 'expunge' = 'true'::jsonb)
        then false
      when p_type = 'core.abandon'
        or (p_type = 'core.forfeit' and (p_payload ->> 'reason' in ('withdrew') or p_payload ->> 'by' = 'both'))
        then exists (select 1 from fixture_external_play x where x.fixture_id = p_fixture_id and x.move_count > 0)
      else true
    end
  $$;

-- Only what stands is play. A match started by mistake and taken back leaves both events on the ledger. A match a withdrawal expunged keeps its
-- start there (the cascade takes back the result alone), so the expunge speaks for the whole match until a Reinstate takes it back.
create function competition_has_play(p_competition_id uuid) returns boolean
  language sql stable as $$
    select exists (
      select 1
        from divisions d
        join fixtures f on f.division_id = d.id
        join score_events e on e.fixture_id = f.id
       where d.competition_id = p_competition_id
         and starts_pass_clock(e.fixture_id, e.type, e.payload)
         and not exists (select 1 from score_events v where v.voids_event_id = e.id)
         and not exists (
           select 1 from score_events x
            where x.fixture_id = f.id and x.type = 'core.abandon' and x.payload -> 'expunge' = 'true'::jsonb
              and not exists (select 1 from score_events v where v.voids_event_id = x.id)))
  $$;

-- Hours, not days: an interval of days follows the session's time zone across a clock change, and 30 days here are 720 hours everywhere.
-- The two figures are apps/web/src/lib/event-pass-window.ts's; a test holds the two together.
-- LEAST skips a null, so a clock that has not started leaves the stop; and three nulls (a left join that found no pass) answer null, never a
-- date, so no pass can read as a live one.
create function pass_ends_at(p_purchased_at timestamptz, p_clock_started_at timestamptz, p_safety_stop_at timestamptz)
  returns timestamptz
  language sql stable as $$
    select least(
      p_clock_started_at + interval '720 hours',
      coalesce(p_safety_stop_at, p_purchased_at + interval '2160 hours'))
  $$;

-- The append that records the first match starts the clock in its own transaction, as the tenant role, which until now could only read this
-- table. It gets the one column and nothing else, and the policy lets it do one thing: start a clock of its own organisation that has not
-- started, at the present time. It can neither move nor clear one, nor date one back or ahead. now() here and in the append is the same
-- instant, its transaction's start, so an append that takes long is never refused; the minute either way is for a writer that sends its own.
grant update (clock_started_at) on competition_passes to app_user;
create policy competition_passes_start_clock on competition_passes for update to app_user
  using (org_id = current_org_id() and clock_started_at is null)
  with check (org_id = current_org_id() and clock_started_at between now() - interval '1 minute' and now() + interval '1 minute');

-- The passes that exist (owner ruling I1, refined): one that applies today keeps applying, with its clock started now if its competition has
-- been played and waiting for its first match if not, and with the 90 days counted from now, so that an old purchase date ends nothing at
-- once. One that had ended stays ended. Only a row without a stop is dated, so a second run changes nothing.
do $$
declare
  n_started integer;
  n_waiting integer;
  n_ended integer;
begin
  with judged as (
    select cp.competition_id as id, pass_applies(c.status, c.ends_on, (now() at time zone 'utc')::date) as applies
      from competition_passes cp
      join competitions c on c.id = cp.competition_id
     where cp.safety_stop_at is null
  ), dated as (
    update competition_passes cp
       set clock_started_at = case when j.applies and competition_has_play(cp.competition_id) then now() end,
           safety_stop_at = case when j.applies then now() + interval '2160 hours' else now() end
      from judged j
     where j.id = cp.competition_id
    returning j.applies, cp.clock_started_at is not null as started
  )
  select count(*) filter (where started), count(*) filter (where applies and not started), count(*) filter (where not applies)
    into n_started, n_waiting, n_ended
    from dated;
  raise notice 'event pass migration §2: passes dated: started %, waiting %, ended %', n_started, n_waiting, n_ended;
end
$$;

-- The resolver asks the clock. The body is V537's with the pass arm changed and nothing else; the signature and every attribute are restated,
-- because CREATE OR REPLACE replaces each one it is given. No view is reissued: they bind the function by its OID.
create or replace function org_has_feature(
  p_org_id uuid,
  p_feature_key text,
  p_competition_id uuid
) returns boolean
  language plpgsql stable security definer
  set search_path = ${flyway:defaultSchema}, pg_temp as $$
#variable_conflict use_column
begin
  return (
    with plan as (
      select case
        -- MODERATION, not billing (mirrors entitlements.ts): a suspended ORG
        -- resolves community whatever its group pays for, scoped to that one org
        -- so a moderator cannot degrade siblings that merely share a payer.
        when o.status = 'suspended' then 'community'
        when s.comped_until is not null and s.comped_until <= now()
             and (s.stripe_subscription_id is null
                  or coalesce(s.status, '') not in
                     ('trialing', 'active', 'past_due'))
             then 'community'
        when s.status = 'past_due'
             and coalesce(s.status_changed_at, s.updated_at) <= now() - interval '14 days'
             then 'community'
        -- Trial-end backstop: a trialing sub whose trial ended over a day ago is a
        -- MISSED transition webhook (Stripe moves trialing→active/past_due/canceled at
        -- trial_end). The resolver stops trusting the stale status, cron-free, the same
        -- way the past_due arm above does. 1-day grace absorbs Stripe's transition lag.
        -- trial_end IS null on a never-trialed sub → guard it so those stay on plan.
        when s.status = 'trialing'
             and s.trial_end is not null
             and s.trial_end <= now() - interval '1 day'
             then 'community'
        -- v17 #287/#288: a never-paid first invoice conveys NO plan (mirrors
        -- entitlements.ts's orgPlanKey). Must NOT inherit the past_due grace
        -- above, which is for a renewal that failed on a subscription that WAS
        -- active; 'incomplete' never was.
        when s.status = 'incomplete' then 'community'
        -- A CANCELLED subscription does not convey its plan (V313). The
        -- comped_at guard keeps an INDEFINITE staff comp alive; a lapsed comp is
        -- already community via the comped_until arm above.
        when s.status = 'canceled' and s.comped_at is null
             then 'community'
        else coalesce(s.plan_key, 'community')
      end as plan_key
      from organizations o
      left join subscriptions s on s.id = o.subscription_id
      where o.id = p_org_id
    )
    select coalesce(
      (select bool_value from org_entitlement_overrides
        where org_id = p_org_id and feature_key = p_feature_key
          and (expires_at is null or expires_at > now())),
      -- Event Pass: competition in scope, ANY plan (V344). A key absent from the
      -- pass matrix falls through to the plan row rather than denying, and so
      -- does a key the pass answers FALSE: `and pe.bool_value` makes this arm
      -- grant-only, so a pass can never take a Pro feature away. The pass stops
      -- applying when its own window is over (`pass_ends_at`), whatever the
      -- competition's status and end date say; lib/entitlements.ts asks the same
      -- function.
      (select pe.bool_value
         from competition_passes cp
         join plan_entitlements pe
           on pe.plan_key = cp.pass_key and pe.feature_key = p_feature_key
        where p_competition_id is not null
          and cp.competition_id = p_competition_id
          and cp.org_id = p_org_id
          and pe.bool_value
          and pass_ends_at(cp.purchased_at, cp.clock_started_at, cp.safety_stop_at) > now()),
      (select pe.bool_value from plan_entitlements pe
        where pe.feature_key = p_feature_key
          and pe.plan_key = (select plan_key from plan)),
      false)
  );
end
$$;

-- §3  Pass credits.
--
-- A pass brings AI credits and Seazn credits once. They were written to the `pack` bucket, beside the credits an organiser bought, and never
-- expired. From here on they have a bucket of their own, `pass`, on both ledgers, and each row in it names the competition whose pass it
-- belongs to. The credits of a pass that has ended are nobody's to spend. WHEN that is stays with `pass_ends_at` and the pass row: no date is
-- copied to the ledger, so a pass whose clock starts, or that is refunded, needs no write here. A pass row that is gone reads as ended.
--
-- No foreign key on the competition: the ledger is append-only and outlives what it names.
-- The rows that exist stay as they are: a pass granted before this file has its credits in `pack`, and those still never expire.
-- The CHECK is re-issued under the same name with one more value, which every row already satisfies.
alter table org_stream_credits
  add column pass_competition_id uuid,
  drop constraint org_stream_credits_bucket_check,
  add constraint org_stream_credits_bucket_check check (bucket in ('monthly', 'pack', 'pass')),
  add constraint org_stream_credits_pass_row_check check ((bucket = 'pass') = (pass_competition_id is not null));

alter table ai_credit_ledger
  add column pass_competition_id uuid,
  drop constraint ai_credit_ledger_bucket_check,
  add constraint ai_credit_ledger_bucket_check check (bucket in ('grant', 'pack', 'pass')),
  add constraint ai_credit_ledger_pass_row_check check ((bucket = 'pass') = (pass_competition_id is not null));

comment on column org_stream_credits.pass_competition_id is
  'The competition whose Event Pass these credits came with: set on every row of the `pass` bucket and on no other.';
comment on column ai_credit_ledger.pass_competition_id is
  'The competition whose Event Pass these credits came with: set on every row of the `pass` bucket and on no other.';

-- A refund asks which wallet holds a pass's credits now: an organisation that joined or left a shared bill took them along.
create index ai_credit_ledger_pass_competition
  on ai_credit_ledger (pass_competition_id) where pass_competition_id is not null;

-- The card payment of an Event Pass that was given back in full, or lost in a dispute. Fulfilling a pass asks this first, so a purchase event that
-- arrives or is replayed later, or the return page opened again, cannot bring back a pass whose money went back (the pass row itself is
-- deleted). Passes only, and only for that question: it is not a list of refunds. Money state, sealed as the ledgers are: RLS forced, no policy,
-- no grant to the tenant role.
create table reversed_payments (
  stripe_payment_intent text primary key,
  created_at timestamptz not null default now()
);
alter table reversed_payments enable row level security;
alter table reversed_payments force  row level security;
