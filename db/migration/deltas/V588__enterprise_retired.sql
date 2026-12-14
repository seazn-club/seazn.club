-- =============================================================================
-- Plan limits PR 5: the Enterprise plan is retired (design docs/superpowers/specs/2026-12-06-plan-limits-and-streaming-credits-design.md;
-- plan docs/superpowers/plans/2026-12-06-plan-limits-and-streaming-credits.md, batch E, task E2).
--
-- EXPAND-ONLY: it drops and renames nothing. The `enterprise` rows of `plans` and `plan_entitlements` STAY until PR 6 deletes them, so the
-- app version that runs against this schema during prod.yml's migrate -> build -> deploy window reads what it always read. The number is
-- re-checked at build time; whichever branch merges second renumbers.
--
-- OWNER RULING 2026-12-14: there is no Enterprise subscription anywhere (prod census the same day: 0; community 5, pro 3). So this file
-- moves no data. It ASSERTS the premise, and the day the premise is false it stops the deploy instead of repointing a customer on a guess.
--
-- §1  The guard: refuse to run over an Enterprise subscription
-- §2  The resolver reads a plan key the way TypeScript does: Community unless it is Community or Pro
-- =============================================================================

-- §1  The guard.
--
-- Any row, whatever its status: a cancelled Enterprise subscription still carries the key, and it is the key that PR 6's delete of the plan
-- row would trip over. A refusal raises inside Flyway's transaction for this file, so nothing below it has run and the schema is left at the
-- version before; once the rows are moved by hand the same run applies. The message names the count, so the person reading the failed deploy
-- knows how many to look for (`select id, owner_user_id, status from subscriptions where plan_key = 'enterprise'`).
do $$
declare
  n integer;
  total integer;
begin
  select count(*) filter (where plan_key = 'enterprise'), count(*) into n, total from subscriptions;
  if n > 0 then
    raise exception 'Enterprise retirement: % on the retired enterprise plan. Enterprise was retired 2026-12 and none was expected. Move each to pro or community, with an org_entitlement_overrides row for any key it needs, then migrate again.',
      format('%s %s', n, case when n = 1 then 'subscription is' else 'subscriptions are' end);
  end if;
  raise notice 'Enterprise retirement: no subscription is on the retired enterprise plan (% subscriptions checked)', total;
end
$$;

-- §2  The resolver.
--
-- lib/plan-keys.ts `knownPlanKey` is the ONE place the app turns a raw plan key into a plan it knows: anything that is not `community` or `pro`
-- is Community, so a stray `plans` row (a pass rung, a retired plan) can never read as a paying organisation. org_has_feature took the raw
-- key instead, so a subscription on `event_pass` resolved the whole pass matrix on every public surface while the app resolved Community.
-- The body is V582's with the one arm that names the plan changed and nothing else; the signature and every attribute are restated, because
-- CREATE OR REPLACE replaces each one it is given. No view is reissued: none reads a plan key, they bind the function by its OID. The list
-- is the TypeScript declaration `PLAN_KEYS`, and entitlements-sql-parity ties the two.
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
        -- A plan the product knows is Community or Pro (lib/plan-keys.ts); any other key, and no subscription at all, is Community.
        else case when s.plan_key in ('community', 'pro') then s.plan_key else 'community' end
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
