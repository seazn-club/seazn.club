import "server-only";
import postgres from "postgres";
import { PaymentRequiredError } from "@/lib/errors";
// AI credit wallet — the metered axis of v17 (design/v17-pricing-entitlements/
// SPEC-2 §5, §11). AI runs are available on EVERY tier; the gate is a prepaid
// credit balance, not the boolean entitlement resolver.
//
// This module owns the wallet: where an org's credits live, and how much is in
// the pool. Grant (Task 2) and reserve/settle/release spend (Task 3) build on
// `walletIdFor` + `balance`; the AI usecases call the spend wrapper, never the
// ledger directly.
//
// The ledger (`ai_credit_ledger`, V320) is append-only truth: corrections are
// compensating rows, never UPDATE/DELETE — it is money. `balance_after` is a
// cached snapshot carrying a `>= 0` CHECK that makes oversell impossible
// atomically; `balance()` here reads the authoritative running sum.
import { sql } from "@/lib/db";
import { earnGrantVolumeAlertEmail } from "@/lib/email";
// #290: resolves the grant sweep's plan via the SAME resolver every other
// entitlement read uses (orgPlanKey). This creates a deliberate two-file
// import cycle — entitlements.ts already imports walletIdFor from THIS
// file — safe because neither module calls the other's export at
// module-evaluation time, only from inside an async function body, long
// after both modules have finished loading. Verify with `npm run
// typecheck` and by actually running credits-monthly-cron.test.ts: a
// broken cycle here would surface as `orgPlanKey is not a function` at
// call time, not a compile error.
import { orgPlanKey } from "@/lib/entitlements";
// TYPE-ONLY, deliberately. `adminAdjust` writes its own org-targeted
// staff_audit_log row, so its action has to be one the /admin adjustments panel
// allowlists. A type import is erased at compile, so this module never loads
// that one at runtime (it pulls in the stream ledger, which reaches back here).
// Keep it type-only.
import type { AdjustmentAction } from "@/server/usecases/admin-adjustments-log";
import { queueStaffAlert, staffAlertsOn } from "@/server/usecases/staff-alert";
import { creditHoldings, passHoldsUntil, planSpend, type BucketSlice, type CreditBucket, type CreditHoldings } from "@/server/usecases/event-pass/credits";

type Tx = postgres.TransactionSql;
/** Anything the ledger's tagged-template queries can run against: the shared
 *  `sql` client for a plain read, or a transaction handle when the caller
 *  already holds one (`grantTrial`'s `for update`, `reserve`'s advisory
 *  lock, ...). */
type Executor = Tx | ReturnType<typeof postgres>;

/** Which independently-resettable pool a ledger row affects (SPEC-2 §5.4,
 *  V321): `grant` for monthly/trial grants (use-or-lose, resets each cycle),
 *  `pass` for the credits of an Event Pass (lost when that pass ends; the row
 *  names its competition), `pack` for bought and earned credits (never expire).
 *  `run_spend`/`refund`/`expiry` rows carry whichever bucket they debit, credit
 *  back, or expire. What ends when is server/usecases/event-pass/credits.ts's. */
type Bucket = CreditBucket<"ai">;

/** The `ai_credit_ledger_balance_after_check` CHECK-constraint violation
 *  (Postgres `23514`) — the only failure mode that means "this insert would
 *  have oversold the wallet". `ai_credit_ledger` carries two other `23514`
 *  CHECKs (`source`, `bucket` enums) that share the same Postgres error code
 *  but mean "caller passed a bad enum value", not "402 out of credits" — this
 *  must key on the constraint name, not just the code, or those enum bugs
 *  would masquerade as a normal insufficient-balance response. */
const BALANCE_CHECK_CONSTRAINT = "ai_credit_ledger_balance_after_check";
function isCheckViolation(err: unknown): boolean {
  return (
    typeof err === "object" &&
    err !== null &&
    (err as { code?: string }).code === "23514" &&
    (err as { constraint_name?: string }).constraint_name === BALANCE_CHECK_CONSTRAINT
  );
}

/**
 * The wallet an org spends from: `coalesce(group_subscription_id, org_id)`
 * (SPEC-2 §11.1).
 *
 * A grouped org resolves to its group's `subscription_id` — every org in a
 * billing group shares ONE credit pool, so buying once lets any org in the
 * group spend (`ai_credit_ledger.spent_by_org_id` records who, for reporting).
 * An org with no subscription row is a group-of-one and resolves to its own id.
 *
 * Ids are uuids in the database but the ledger keys them as `text` (a wallet is
 * either a subscription id OR an org id, so it carries no single foreign key);
 * this returns the id as a string to match.
 */
export async function walletIdFor(orgId: string): Promise<string> {
  const [row] = await sql<{ wallet_id: string }[]>`
    select coalesce(subscription_id, id)::text as wallet_id
      from organizations where id = ${orgId}`;
  if (!row) throw new Error(`walletIdFor: no organization ${orgId}`);
  return row.wallet_id;
}

/** The one read of a wallet, bucket by bucket: what can be spent, so without the
 *  credits of an ended pass (`creditHoldings`). The signed deltas are the truth;
 *  `balance_after` is only a per-row snapshot + the oversell guard. */
export async function walletHoldings(exec: Executor, walletId: string): Promise<CreditHoldings<"ai">> {
  return creditHoldings(exec, "ai", walletId);
}

/** Credits currently in the wallet (SPEC-2 §5.1). A wallet with no rows is 0. */
export async function balance(walletId: string): Promise<number> {
  return (await walletHoldings(sql, walletId)).total;
}

/** Credits left in the resetting **grant** bucket (monthly/trial grants —
 *  SPEC-2 §5.4 D1, use-or-lose). `grantMonthly`'s reset is a single `expiry` row
 *  against this bucket only. */
export async function grantBalance(walletId: string): Promise<number> {
  return (await walletHoldings(sql, walletId)).plan;
}

/** Credits left in the **pack** bucket (bought and earned — SPEC-2 §5.4 D2, never
 *  expire). A run only dips into it once everything that expires is spent. */
export async function packBalance(walletId: string): Promise<number> {
  return (await walletHoldings(sql, walletId)).pack;
}

/** The current UTC calendar-month boundary (00:00 UTC on the 1st) — the ONE
 *  anchor `monthlyPeriod()`'s idempotency key and `spentThisPeriodByOrg`'s
 *  period window both derive from (#292), so the two can never
 *  independently compute "this month" and disagree.
 *
 *  A real `Date`, handed to SQL as a `timestamptz` PARAMETER — comparing a
 *  `timestamptz` column against a `timestamptz` parameter is an
 *  absolute-instant comparison, immune to the DB session's `TimeZone` GUC
 *  (Europe/London in prod). Deliberately NOT computed in SQL:
 *  `date_trunc('month', now())` truncates in the SESSION timezone, and even
 *  `date_trunc('month', now() at time zone 'utc')` — which reads as
 *  UTC-correct — returns a bare `timestamp` (no tz); comparing THAT
 *  directly against a `timestamptz` column forces Postgres to cast it back
 *  to `timestamptz` using the session TZ, reintroducing the exact
 *  divergence this fixes (proven against a live session: under TZ
 *  Europe/London, `timestamptz '2026-06-30 23:30:00+00' >= date_trunc(
 *  'month', now() at time zone 'utc')` evaluates TRUE — a June 30 23:30 UTC
 *  spend wrongly counted as inside July). Only `date_trunc(...) at time
 *  zone 'utc'` (a SECOND conversion, back to a real timestamptz) is
 *  TZ-safe in SQL; doing the truncation in JS and passing a `Date`
 *  sidesteps the whole subtlety, and is what every call site now does.
 *
 *  `now` defaults to the current instant; pass one explicitly when the caller
 *  ALSO derives something else from the same clock (the Credits tab derives
 *  both the period window and the days-until-reset), so a request that
 *  straddles UTC midnight on the 1st cannot read two different months. */
export function utcMonthStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1));
}

/** The current UTC calendar-DAY boundary (00:00 UTC) — same #292 discipline
 *  as `utcMonthStart` (see its docstring for the full session-TZ story):
 *  truncate in JS, hand SQL a real `timestamptz` PARAMETER, never
 *  `date_trunc` in SQL — which truncates in the SESSION timezone
 *  (Europe/London in prod), so a 23:30 UTC row would be filed under the
 *  wrong day. */
export function utcDayStart(now = new Date()): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()));
}

/** Calendar-month period the monthly grant is scoped to (server clock,
 *  `YYYY-MM`) — the ONLY anchor `grantMonthly` uses, for every wallet, paid
 *  or Community (SPEC-2 §5.4 Cadence: "grant is monthly regardless of
 *  billing cadence"). Derives from `utcMonthStart()` (#292) — the SAME
 *  anchor `spentThisPeriodByOrg` compares against — rather than computing
 *  its own `new Date().toISOString().slice(0, 7)` independently, so the two
 *  can never drift apart again. Deliberately has no notion of a
 *  subscription's Stripe billing cycle at all — an annual-billed plan's
 *  `current_period_end` only advances once a year, so keying off it (a
 *  prior version of this module did, for paid wallets) collapses 12
 *  monthly grants into a single lump on the renewal date, which is the
 *  exact regression this cadence rule exists to forbid. */
function monthlyPeriod(): string {
  return utcMonthStart().toISOString().slice(0, 7);
}

/**
 * The one shared write primitive every ledger row goes through: read the
 * current running balance, compute this row's `balance_after` snapshot, and
 * insert — inside the caller's transaction, so the read+write is atomic with
 * whatever locking/guards the caller already holds (`grantTrial`'s `for
 * update of s`, `reserve`'s advisory lock, ...).
 *
 * `idempotencyKey: null` always inserts (Postgres unique constraints never
 * treat two NULLs as conflicting) — callers that don't need idempotency
 * (`reserve`, each hold is its own row) simply omit a key. Callers that do
 * (`grantMonthly`, `grantTrial`, `release`) pass one and get `ON CONFLICT DO
 * NOTHING` — the return is `null` when a prior call already won.
 *
 * Returns the inserted row's id, or `null` if the insert was skipped by the
 * idempotency guard. If the `balance_after >= 0` CHECK would be violated
 * (an oversell), the insert throws and the whole transaction rolls back —
 * that error is the caller's (`reserve`'s) to catch and translate.
 */
async function appendLedgerRow(
  tx: Tx,
  row: {
    walletId: string;
    delta: number;
    source: string;
    bucket: Bucket;
    /** Set exactly where the bucket is `pass` (a CHECK holds the pair together). */
    passCompetitionId?: string | null;
    ref?: string | null;
    spentByOrgId?: string | null;
    idempotencyKey: string | null;
    // Attribution for staff-written rows (admin_adjust, SPEC-3 §1/§2): who and
    // why. Null on every machine-written row (grant/spend/refund/expiry).
    createdBy?: string | null;
    reason?: string | null;
    /** The row follows another row of this transaction in the history a person reads. */
    last?: boolean;
  },
): Promise<{ id: string } | null> {
  const [prior] = await tx<{ bal: string | null }[]>`
    select coalesce(sum(delta), 0)::text as bal
      from ai_credit_ledger where wallet_id = ${row.walletId}`;
  const balanceAfter = Number(prior?.bal ?? 0) + row.delta;
  const [inserted] = await tx<{ id: string }[]>`
    insert into ai_credit_ledger
      (wallet_id, delta, source, bucket, pass_competition_id, ref, spent_by_org_id, balance_after,
       idempotency_key, created_by, reason, created_at)
    values (${row.walletId}, ${row.delta}, ${row.source}, ${row.bucket}, ${row.passCompetitionId ?? null}, ${row.ref ?? null},
            ${row.spentByOrgId ?? null}, ${balanceAfter}, ${row.idempotencyKey},
            ${row.createdBy ?? null}, ${row.reason ?? null}, ${row.last ? tx`clock_timestamp()` : tx`now()`})
    on conflict (idempotency_key) do nothing
    returning id`;
  return inserted ?? null;
}

/** Serialise every write to one wallet until the transaction ends, and bring its
 *  rows up to date first: what is left of a pass that has ended expires here, so
 *  nothing below the lock ever counts credits nobody can spend. Re-entrant. */
export async function lockWallet(tx: Tx, walletId: string): Promise<void> {
  await tx`select pg_advisory_xact_lock(hashtext(${"ai-credit-wallet:" + walletId}))`;
  await expirePassAiCredits(tx, walletId);
}

/** Expire what is left of each pass that is over. The caller holds the wallet's lock;
 *  a second call finds nothing left. */
export async function expirePassAiCredits(tx: Tx, walletId: string): Promise<void> {
  for (const p of (await walletHoldings(tx, walletId)).ended) await expireFromPass(tx, walletId, p);
}

/** One expiry from a pass's bucket: never more than the whole wallet still holds. Another
 *  bucket can be below zero (an app version that did not know this one charged a run to
 *  it), and an expiry the balance CHECK refuses would refuse every later write with it, a
 *  pack the organiser has just paid for included. */
async function expireFromPass(tx: Tx, walletId: string, p: { competitionId: string; credits: number }): Promise<void> {
  const { total, ended } = await walletHoldings(tx, walletId);
  const credits = Math.min(p.credits, total + ended.reduce((n, e) => n + e.credits, 0));
  if (credits <= 0) return;
  await appendLedgerRow(tx, { walletId, delta: -credits, source: "expiry", bucket: "pass", passCompetitionId: p.competitionId, idempotencyKey: null });
}

/**
 * The monthly grant: `ai.credits.monthly(planKey) * quantityPaid` credits
 * (SPEC-2 §5.4 D1, §11.2 — scales the grant to a billing group's paid seats;
 * a standalone org is `quantityPaid = 1`).
 *
 * **Cadence is monthly regardless of billing interval (SPEC-2 §5.4 Cadence
 * — CRITICAL regression fix):** the period is always the calendar month
 * (`monthlyPeriod()`, `YYYY-MM`, server clock), for every wallet, paid or
 * Community. An annual-billed Pro subscription ($159/yr) still gets 60/mo
 * granted 12 times across the year — NOT a single 720 lump on its one
 * yearly renewal. This function has no notion of Stripe's billing cycle at
 * all; it must never be keyed off `subscriptions.current_period_end` — a
 * prior version of the cron (`grantMonthlyForAllWallets`) did exactly that
 * for paid wallets, which collapses to one grant per YEAR for any
 * annual-interval plan, since `current_period_end` only advances on the
 * true (yearly) renewal.
 *
 * **Use-or-lose (D1, Task 6 review CRITICAL 1):** before adding this period's
 * allowance, whatever is left in the `grant` bucket from the PRIOR period is
 * expired — a single compensating `source='expiry'`, `bucket='grant'` row
 * whose `delta` is the negative of the current grant-bucket balance. Net
 * effect: after this call the `grant` bucket holds exactly this period's
 * amount, never a carried-forward bank. The `pack` bucket (purchased packs,
 * D2) and a live pass's are never touched here.
 *
 * **Atomic + idempotent per `(wallet_id, period)`:** the whole
 * expire-then-grant sequence runs inside one transaction, serialized per
 * wallet by the same `pg_advisory_xact_lock` idiom `reserve()` uses (so two
 * overlapping cron invocations for the same wallet can't race each other). A
 * pre-check for an existing `monthly:${walletId}:${period}` row short-circuits
 * to a no-op BEFORE the expiry runs — so a second call in the same period
 * neither re-expires nor double-grants, even though by then the grant bucket
 * again holds a positive balance (this period's own grant) that would
 * otherwise look like "leftover to expire". A plan with no
 * `ai.credits.monthly` row (or `quantityPaid` of 0) grants nothing and never
 * touches the ledger (no expiry either — nothing to reset against a grant
 * that never happens).
 *
 * Returns the credits actually granted this call (0 if skipped).
 */
export async function grantMonthly(
  walletId: string,
  planKey: string,
  quantityPaid: number,
): Promise<number> {
  const perSeat = (await monthlyPerSeatByPlan([planKey])).get(planKey) ?? 0;
  return grantMonthlyDelta(walletId, perSeat * quantityPaid);
}

/**
 * `ai.credits.monthly` per seat, for a set of plan keys, in ONE read (#390).
 *
 * The sweep resolves a plan per wallet and would otherwise re-read this row
 * per wallet too — but there are only ever a handful of DISTINCT plan keys in
 * the whole matrix, so the per-row read was pure waste. A plan with no row
 * is absent from the map and reads as
 * 0 via the callers' `?? 0`, which is the same answer the per-row read gave.
 *
 * This is the ONLY place the monthly entitlement is read, so the single-wallet
 * path and the sweep can never disagree about a rate.
 */
async function monthlyPerSeatByPlan(
  planKeys: readonly string[],
): Promise<Map<string, number>> {
  const distinct = [...new Set(planKeys)];
  if (distinct.length === 0) return new Map();
  const rows = await sql<{ plan_key: string; int_value: number | null }[]>`
    select plan_key, int_value from plan_entitlements
     where feature_key = 'ai.credits.monthly' and plan_key in ${sql(distinct)}`;
  return new Map(rows.map((r) => [r.plan_key, r.int_value ?? 0]));
}

/**
 * The expire-then-grant transaction, given an ALREADY-RESOLVED delta.
 *
 * Split out of `grantMonthly` (#390) so the sweep can resolve every wallet's
 * rate in one batched read and still run the identical, single-copy
 * transaction body — the advisory lock and the in-transaction idempotency
 * check are not duplicated anywhere.
 */
async function grantMonthlyDelta(walletId: string, delta: number): Promise<number> {
  if (delta <= 0) return 0;

  const period = monthlyPeriod();
  const key = `monthly:${walletId}:${period}`;

  return sql.begin(async (tx) => {
    await lockWallet(tx, walletId);

    const [already] = await tx<{ id: string }[]>`
      select id from ai_credit_ledger where idempotency_key = ${key}`;
    if (already) return 0; // this period already granted — no re-expiry, no double grant.

    const leftover = (await walletHoldings(tx, walletId)).plan;
    if (leftover > 0) {
      await appendLedgerRow(tx, {
        walletId,
        delta: -leftover,
        source: "expiry",
        bucket: "grant",
        idempotencyKey: `monthly-expiry:${walletId}:${period}`,
      });
    }

    const inserted = await appendLedgerRow(tx, {
      walletId,
      delta,
      source: "monthly_grant",
      bucket: "grant",
      idempotencyKey: key,
    });
    return inserted ? delta : 0;
  });
}

/**
 * Cron entry point (Task 6, `api/cron/billing-grant`): grant every wallet
 * with at least one live org its monthly allowance for this period.
 *
 * **Grants on the RESOLVED plan, not the raw subscription row (#290).** A
 * prior version filtered `subscriptions.status in ('trialing', 'active',
 * 'past_due')` before granting anything — so a churned subscription
 * (`canceled`, `incomplete`, ...) was skipped by the query entirely and its
 * org got 0 credits forever, even though `orgPlanKey` (entitlements.ts)
 * already resolves that SAME row to `'community'` for every other
 * entitlement read (hasFeature, getLimit, the billing page). This sweep now
 * scans every subscription with a live org — no status filter — and calls
 * `orgPlanKey` per wallet to learn what it should ACTUALLY be granted, so a
 * churned org gets its Community 10/mo like any other Community wallet
 * instead of silently nothing. No retroactive back-grant for months already
 * missed (v17-gap design decision) — this only fixes the sweep going
 * forward. Two visible deploy-day effects follow from that, both expected:
 * a wallet ALREADY granted this month (a trialing group, say) is not topped
 * up to a newly-resolved rate mid-month — `grantMonthly`'s
 * `monthly:${walletId}:${period}` key short-circuits it to a no-op until the
 * next period — and conversely the FIRST sweep to reach a previously-skipped
 * (churned) wallet expires whatever stale grant bucket it was still carrying
 * before granting the resolved rate, so that wallet's balance visibly DROPS,
 * one way, to the Community 10; that is the correct outcome of D1's
 * use-or-lose grant meeting a wallet the old sweep had frozen, not a
 * regression.
 *
 * **Why one scan of `subscriptions` reaches every wallet:** every org has a
 * `subscriptions` row — `lib/auth.ts`'s `createOrgForUser` inserts a
 * Community group-of-one and stamps `organizations.subscription_id` with it
 * in the same transaction as the org itself, so an ungrouped org is simply a
 * group of one — which is why scanning `subscriptions` with the live-org
 * lateral below covers every wallet in a single pass, with no second scan
 * over ungrouped orgs. (`countOrgsWithoutGroup`, run daily by the
 * billing-quantity cron, is the standing alarm on that invariant.)
 *
 * **Which org answers for the group:** `orgPlanKey` takes a single org id,
 * but a wallet can back several orgs (a billing group). The `rep` lateral
 * below picks the SAME representative `lib/billing-group.ts`'s
 * `groupOrgLimit` does — the oldest LIVE org that is not suspended, falling
 * back to a suspended one only if every org in the group is suspended — so
 * a single suspended member cannot silently change which plan the whole
 * group's credits resolve against. Re-implemented as SQL here rather than
 * imported: `billing-group.ts` imports `lib/entitlements.ts` (for
 * `getLimit`), which imports `lib/credits.ts` (for `walletIdFor`) — so
 * `credits.ts` importing FROM `billing-group.ts` would close a second,
 * avoidable cycle on top of the one this file already takes on for
 * `orgPlanKey`. Keep this ORDER BY in step with `groupOrgLimit`'s by hand
 * if that one ever changes. The `live` lateral's predicate carries a SECOND
 * hand-sync obligation: `subscription_id = s.id and deleted_at is null` must
 * stay identical both to the `rep` lateral's filter above (or the
 * representative could come from outside the set being counted) and to
 * `syncGroupQuantity`'s own active count (`billing-groups.ts`, the
 * `count(*) ... where subscription_id = $1 and deleted_at is null` it feeds
 * to the Stripe item) — that agreement is exactly what makes a trialing
 * group's grant match the quantity its trial-end invoice will bill.
 *
 * A representative org that is itself community-suspended (a fully
 * moderation-suspended group) grants flat Community — a deliberate,
 * minimal reading of #290 that does NOT special-case that edge the way
 * `groupOrgLimit` special-cases the ORG CAP; see the plan task that added
 * this function for the reasoning.
 *
 * **Trial grant scales to live orgs, not the frozen paid count (#291):**
 * `syncGroupQuantity` (#279) freezes `quantity_paid` at its pre-trial
 * baseline for the whole trial — a second org that joins mid-trial rides
 * free and raises the ACTIVE org count without moving `quantity_paid` (by
 * design: nothing has been billed yet). Granting on the frozen
 * `quantity_paid` alone would under-grant that org's own seat's worth of
 * credits, so a trialing PAID wallet's quantity is `max(quantity_paid,
 * liveOrgCount)` — never less than what's actually live, and never less than
 * what was actually paid for either (a customer who bought 3 seats and had
 * orgs leave mid-trial keeps granting on 3). A trialing wallet whose
 * representative org RESOLVES to community still grants the flat 1: the
 * `community` arm is checked first, on purpose. #279's own tests
 * (`billing-group-trial-seat.test.ts`) assert `quantity_paid` itself stays
 * frozen — this reads `live_org_count` alongside it rather than touching
 * that column, so both stay true at once.
 *
 * **Organisations on PAID extra-organisation places:**
 * those are billed on the rider item and left OUT of the plan item, so
 * `quantity_paid` no longer counts them. A paid, non-trialing wallet therefore
 * grants on `quantity_paid + paidRiderOrgsForGrant(...)` — one seat's worth per
 * organisation, whichever item bills it. The trialing `max(quantity_paid,
 * live_org_count)` already counts every live org and is left as it is. The
 * term is read only when the plan grants anything (`perSeat > 0`), so a
 * zero-grant wallet keeps the #390 statement budget.
 *
 * **Anchor (README §7 item 7): calendar month for EVERY wallet, paid or
 * Community — never `current_period_end`.** SPEC-2 §5.4's Cadence rule is
 * explicit that the grant is monthly *regardless of billing cadence* (an
 * annual Pro at $159/yr must still get 60/mo × 12, not a single 720 lump),
 * so `grantMonthly`'s own `monthlyPeriod()` (UTC `YYYY-MM`) is the only
 * anchor this function uses.
 *
 * One wallet's failure (a bad plan_key, a transient DB error) is logged and
 * skipped rather than aborting the whole sweep, matching
 * `reconcileGroupQuantities`'s per-group try/catch — `failed` is returned
 * so the caller (the cron route, then `billing-grant-stg.yml`) can warn on a
 * persistent per-wallet grant failure instead of it going unnoticed.
 */
export async function grantMonthlyForAllWallets(
  opts: { walletIds?: readonly string[] } = {},
): Promise<{
  wallets: number;
  granted: number;
  failed: number;
}> {
  // The cron calls this with NO scope — every wallet, which is the product
  // behaviour and must stay that way. `walletIds` exists for tests: the
  // assertions here are about what a SCHEMA-WIDE sweep did, and vitest runs
  // files in parallel against one shared schema, so an unscoped sweep's answer
  // depends on which sibling suite happened to be mid-fixture (#351). It also
  // takes the sweep's cost from "every row the whole session accumulated" down
  // to the rows the test made, which is what pushed these cases past their
  // 20s timeout in full runs.
  //
  // #390 — the anti-join below is a PRE-FILTER, not a replacement for the
  // guard. Two overlapping runs can both pass it (neither sees a key yet), so
  // the `pg_advisory_xact_lock` and the in-transaction `idempotency_key` check
  // in `grantMonthlyDelta` (:326-330) stay exactly as written. This filter may
  // only ever REDUCE the candidate set — never decide whether a grant is safe.
  //
  // It does not reach zero rows on its own: `delta <= 0` returns before the
  // key is written (:320), so a wallet whose plan grants nothing (a plan with
  // no `ai.credits.monthly` row) never writes one and re-qualifies
  // every day. Harmless, and the reason the grant amount is resolved in the
  // sweep rather than per row (see `monthlyPerSeatByPlan` below).
  //
  // `wallets` consequently means "wallets this run CONSIDERED", not "every
  // subscription in the schema". That is the number worth alerting on: it is
  // the work the run actually had to do.
  //
  // The DAILY cadence stays. It is deliberate — retry after a failed run, no
  // 28/29/30/31 or timezone edges, and it carries `checkEarnGrantVolumeAlert`,
  // which needs a genuinely daily poll. This makes the daily run cheap; it
  // does not make it rarer.
  const ids = opts.walletIds ?? null;
  const period = monthlyPeriod();
  const rows = await sql<
    {
      id: string;
      status: string;
      plan_key: string;
      quantity_paid: number;
      rep_org_id: string;
      live_org_count: number;
    }[]
  >`
    select s.id, s.status, s.plan_key, s.quantity_paid, rep.id as rep_org_id, live.n as live_org_count
      from subscriptions s
      cross join lateral (
        select o.id from organizations o
         where o.subscription_id = s.id and o.deleted_at is null
         order by (o.status = 'suspended'), o.created_at
         limit 1
      ) rep
      cross join lateral (
        select count(*)::int as n from organizations o
         where o.subscription_id = s.id and o.deleted_at is null
      ) live
     where not exists (
       select 1 from ai_credit_ledger l
        where l.idempotency_key = 'monthly:' || s.id::text || ':' || ${period}
     )
     ${ids ? sql`and s.id in ${sql(ids as string[])}` : sql``}`;
  let granted = 0;
  let failed = 0;

  // Pass 1 — resolve each wallet's plan and seat count.
  //
  // `orgPlanKey` stays ONE QUERY PER ROW, deliberately (#390). It is a
  // seven-arm read-time resolver (lapsed comp, past_due grace anchored on the
  // status transition, trial-end backstop, incomplete, canceled, per-org
  // moderation suspension), and the app has already paid once for three
  // divergent copies of it — see `__tests__/entitlements-duplicate-resolvers`.
  // Inlining a fourth copy into the cron to save a round trip would risk the
  // sweep granting a DIFFERENT amount than every other entitlement read of the
  // same org resolves, which is a far worse bug than an N+1. It stays the
  // single source of truth; only the entitlement read below is batched.
  const resolved: {
    walletId: string;
    planKey: string;
    qty: number;
    /** Set when organisations on paid rider places are owed on top of `qty`. */
    riders: { groupPlanKey: string; liveOrgs: number } | null;
  }[] = [];
  for (const row of rows) {
    try {
      const planKey = await orgPlanKey(row.rep_org_id);
      const qty =
        planKey === "community"
          ? 1
          : row.status === "trialing"
            ? Math.max(row.quantity_paid, row.live_org_count)
            : row.quantity_paid;
      const riders =
        planKey !== "community" && row.status !== "trialing"
          ? { groupPlanKey: row.plan_key, liveOrgs: row.live_org_count }
          : null;
      resolved.push({ walletId: row.id, planKey, qty, riders });
    } catch (err) {
      failed++;
      console.error(`[credits] monthly plan resolve failed for wallet ${row.id}`, err);
    }
  }

  // Pass 2 — ONE entitlement read for every distinct plan key in the batch,
  // instead of one per wallet inside `grantMonthly`. This is what makes a
  // zero-grant wallet (Event Pass, which never writes a key and so re-qualifies
  // every single day past the anti-join) cost one statement rather than two.
  const perSeatByPlan = await monthlyPerSeatByPlan(resolved.map((r) => r.planKey));

  // Pass 3 — grant. Still strictly sequential and still per-wallet isolated: one
  // wallet's failure is logged and skipped rather than aborting the sweep.
  for (const r of resolved) {
    try {
      const perSeat = perSeatByPlan.get(r.planKey) ?? 0;
      const qty =
        r.riders && perSeat > 0
          ? r.qty + (await paidRiderOrgsForGrant(r.walletId, r.riders.groupPlanKey, r.riders.liveOrgs))
          : r.qty;
      granted += await grantMonthlyDelta(r.walletId, perSeat * qty);
    } catch (err) {
      failed++;
      console.error(`[credits] monthly grant failed for wallet ${r.walletId}`, err);
    }
  }
  return { wallets: rows.length, granted, failed };
}

/**
 * Organisations standing on PAID extra-organisation places in `walletId`'s
 * group — billed on the rider item, so absent from `quantity_paid` — which a paid, non-trialing wallet's monthly grant adds
 * back. `lib/billing-group.ts`'s `paidRiderPlacesInUse` over the group's
 * `capacityBasis`, so it is the SAME count `billablePlanQuantity` took off the
 * plan item, never a second derive.
 *
 * @param groupPlanKey the group's own `subscriptions.plan_key` — the key
 *   `syncGroupQuantity` reads its basis through — not the resolved plan.
 * @param liveOrgs the live organisations billing through the group.
 *
 * Imported lazily: `billing-group.ts` imports `entitlements.ts`, which imports
 * this file, so a static import here would close the cycle described above
 * `grantMonthlyForAllWallets`.
 */
export async function paidRiderOrgsForGrant(
  walletId: string,
  groupPlanKey: string,
  liveOrgs: number,
): Promise<number> {
  const { capacityBasis, paidRiderPlacesInUse } = await import("@/lib/billing-group");
  const basis = await capacityBasis(walletId, groupPlanKey, "orgs.max_owned");
  return paidRiderPlacesInUse(liveOrgs, basis);
}

/**
 * The one-time trial grant (SPEC-2 §5.4): `ai.credits.trial`, read from the
 * matrix — pro (15 since V395; it was 20) and enterprise (still 20, set per
 * deal) only. Community and event_pass carry no row for this key, so they
 * simply grant nothing, and no figure is written into this file. **Once per
 * org**, guarded by the
 * org's billing-group `subscriptions.trial_used_at` — the same "has this org
 * ever had a paid trial" marker `checkoutTrialDays` reads (`lib/billing.ts`,
 * V277's one-trial-per-org flag). Reusing it is deliberate, not incidental:
 * SPEC-2 §5.4 names `trial_used_at` as the guard, bundling the 14-day
 * checkout trial and the free AI credits into one "first time on Pro"
 * moment rather than tracking two independent one-shot flags. Wiring exactly
 * when this is called relative to checkout/sync is a later task; this
 * function only owns the guard-and-grant, atomically (`for update` on the
 * subscription row) so two concurrent calls can't both see it unused.
 *
 * An org with no billing group at all (never subscribed) has no
 * `subscriptions` row to guard on and gets nothing here — expected, since
 * Community never carries `ai.credits.trial` either.
 *
 * Returns the credits actually granted this call (0 if ineligible or the
 * trial was already used).
 */
export async function grantTrial(orgId: string): Promise<number> {
  return sql.begin(async (tx) => {
    const [row] = await tx<
      { subscription_id: string; plan_key: string | null; trial_used_at: string | null }[]
    >`
      select s.id as subscription_id, s.plan_key, s.trial_used_at
        from organizations o
        join subscriptions s on s.id = o.subscription_id
       where o.id = ${orgId}
       for update of s`;
    if (!row || row.trial_used_at) return 0;
    return grantTrialForRow(tx, row.subscription_id, row.plan_key);
  });
}

/**
 * The trial-grant primitive `grantTrial` (above) and `syncSubscriptionForGroup`
 * (`lib/billing.ts`, v17 Task 6) both build on: given a subscription row
 * ALREADY locked (`for update`) by the caller in an open transaction, and the
 * plan key to grant against, insert the `ai.credits.trial` row and stamp
 * `trial_used_at` if eligible.
 *
 * Split out so `syncSubscriptionForGroup` can decide the grant from the SAME
 * lock it takes to stamp `trial_used_at` itself — sharing one transaction is
 * what makes "trial credits land before/with the stamp, never after" atomic
 * rather than a best-effort ordering. The caller is responsible for the
 * `for update` lock and for checking `trial_used_at is null` first (this
 * function does not re-check — `grantTrial` above checks via its own `row`
 * read; `syncSubscriptionForGroup` checks via its own).
 *
 * Takes `planKey` explicitly rather than re-reading `subscriptions.plan_key`:
 * a caller mid-sync (a brand-new paid subscription is still `'community'` in
 * the DB until its own UPDATE commits) must pass the plan this grant is
 * ABOUT to apply, or the `ai.credits.trial` matrix lookup silently reads the
 * wrong (usually pre-upgrade) plan and grants 0.
 */
export async function grantTrialForRow(
  tx: Tx,
  subscriptionId: string,
  planKey: string | null,
): Promise<number> {
  const [entitlement] = await tx<{ int_value: number | null }[]>`
    select int_value from plan_entitlements
     where plan_key = ${planKey} and feature_key = 'ai.credits.trial'`;
  const delta = entitlement?.int_value ?? 0;
  if (delta <= 0) return 0;

  const inserted = await appendLedgerRow(tx, {
    walletId: subscriptionId,
    delta,
    source: "trial_grant",
    bucket: "grant",
    idempotencyKey: `trial:${subscriptionId}`,
  });
  if (!inserted) return 0;

  await tx`
    update subscriptions set trial_used_at = now()
     where id = ${subscriptionId} and trial_used_at is null`;
  return delta;
}

/**
 * Record a paid credit pack (SPEC-2 §5.1/§6, v17 Phase 3 Task 1): append a
 * `pack_purchase` row (`bucket='pack'`, never-expire per D2) to the wallet —
 * the ledger row IS the purchase record, per the plan's "prefer the ledger
 * row" note; there is no separate purchases table.
 *
 * **Idempotent on the Stripe id:** `stripeRef` (a payment_intent id, or the
 * checkout session id when no intent is present) becomes both `ref` (the
 * ledger's "which Stripe object paid for this" column, SPEC-2 §5.1) and the
 * `idempotency_key` (`pack:${stripeRef}`) — a webhook replay of the SAME
 * completed checkout conflicts on the unique constraint and no-ops rather
 * than double-crediting, exactly like `grantMonthly`'s per-period key and
 * `grantTrialForRow`'s per-org key.
 *
 * Same advisory-lock idiom as `reserve()`/`grantMonthly()`, even though a
 * pure credit can never trip the `balance_after >= 0` CHECK by itself: without
 * it, two concurrent credits to one wallet (this pack racing another pack, or
 * an admin_adjust) could each read the same prior sum and each write a
 * `balance_after` snapshot that undercounts the other's credit. That is
 * cosmetic for `balance()`/`packBalance()` (always a live `sum(delta)`), but
 * the reconcile job (SPEC-2 §5.3) asserts `balance_after` against that same
 * running sum, so it has to stay accurate.
 *
 * Returns the credits actually granted (0 if this Stripe id was already
 * recorded — a replay).
 */
export async function recordPackPurchase(
  walletId: string,
  credits: number,
  stripeRef: string,
): Promise<number> {
  if (!Number.isInteger(credits) || credits <= 0) {
    throw new Error(`recordPackPurchase: credits must be a positive integer, got ${credits}`);
  }
  return sql.begin(async (tx) => {
    await lockWallet(tx, walletId);
    const inserted = await appendLedgerRow(tx, {
      walletId,
      delta: credits,
      source: "pack_purchase",
      bucket: "pack",
      ref: stripeRef,
      idempotencyKey: `pack:${stripeRef}`,
    });
    return inserted ? credits : 0;
  });
}

/**
 * The one-time Event Pass credit grant (SPEC-1 fn3 / SPEC-2 §5, SPEC-6 §A7): a
 * paid Event Pass tops the buyer's wallet up once. The amount is the caller's
 * (`grantPassAiCredits`, lib/pass-ai-credits.ts, reads the plan's catalogue row).
 * The credits go to the **`pass`** bucket with the pass's competition, and are lost
 * when that pass ends.
 *
 * **Idempotent on the payment intent, falling back to the competition:** the
 * anchor is `paymentIntent ?? competitionId`. A replay of the SAME payment finds
 * `pass_grant:${paymentIntent}` taken; a genuine RE-purchase of the same competition
 * (after a refund revoked the first pass) carries a NEW intent and grants again. A
 * pass with no intent (a promotion code) falls back to the competition id, unique per
 * pass (V271). The anchor is also stamped as `ref`, for the money trace.
 *
 * The bucket is the competition's, not the purchase's, so a new pass starts it empty:
 * credits of an earlier pass that are still there expire first. Only after the replay
 * check, or the second delivery of one payment would expire the first one's grant.
 *
 * Returns the credits actually granted (0 if this purchase's grant was already
 * recorded — a replay).
 */
export async function recordPassGrant(
  walletId: string,
  credits: number,
  competitionId: string,
  paymentIntent?: string | null,
): Promise<number> {
  if (!Number.isInteger(credits) || credits <= 0) {
    throw new Error(`recordPassGrant: credits must be a positive integer, got ${credits}`);
  }
  const anchor = paymentIntent ?? competitionId;
  return sql.begin(async (tx) => {
    await lockWallet(tx, walletId);
    if (await passGrantRecorded(anchor, tx)) return 0;
    const earlier = (await walletHoldings(tx, walletId)).passes.find((p) => p.competitionId === competitionId);
    if (earlier) await expireFromPass(tx, walletId, earlier);
    const inserted = await appendLedgerRow(tx, {
      walletId,
      delta: credits,
      source: "pass_grant",
      bucket: "pass",
      passCompetitionId: competitionId,
      ref: anchor,
      idempotencyKey: `pass_grant:${anchor}`,
    });
    return inserted ? credits : 0;
  });
}

/** Whether this purchase's grant is already on the ledger: the same key `recordPassGrant` writes, so a replay can answer before it
 *  reads any figure. */
export async function passGrantRecorded(anchor: string, exec: Executor = sql): Promise<boolean> {
  const [row] = await exec`select 1 from ai_credit_ledger where idempotency_key = ${`pass_grant:${anchor}`}`;
  return !!row;
}

/**
 * Per-source earn amounts + the lifetime cap (SPEC-5 §2 — the PLG "earn free
 * credits" loop). All three are tunable knobs that bound COGS: the two grant
 * amounts are what an org gets for each milestone, and `LIFETIME_EARN_CAP` is
 * the hard ceiling on how many `earn_grant` credits ANY single wallet can ever
 * accrue across all earn sources combined — so the loop can never mint unbounded
 * free credits no matter how many milestones an org hits. Defaults: 10 for onboarding, 10 for the first paid
 * competition, 100 lifetime — a new org can earn its way to at most 100 free
 * credits ($25 of COGS at $0.25/credit) before every further earn no-ops.
 */
export const ONBOARDING_EARN = 10;
export const FIRST_PAID_EARN = 10;
export const LIFETIME_EARN_CAP = 100;

/**
 * Grant an org free AI credits for a growth milestone (SPEC-5 §2): onboarding
 * completion or its first paid competition. Mirror of `recordPassGrant` — the
 * credits land in the never-expire **`pack`** bucket (SPEC-2 §5.4 D2, earned
 * credits are kept, not the monthly-reset `grant` bucket), `source='earn_grant'`,
 * under the same wallet advisory lock every credit write takes.
 *
 * **Idempotent on `earn:${reason}:${ref}`:** the caller chooses `ref` so each
 * milestone fires at most once — `ref = orgId` for BOTH sources here. Onboarding
 * is naturally once-per-org (one org, one onboarding). "First paid competition"
 * is made once-per-ORG by keying on the org, NOT the competition:
 * `earn:first_paid:${orgId}` — so the org's first paid competition grants and
 * every later paid competition conflicts on the unique key and no-ops (simpler
 * and correct vs a separate "has any prior paid comp" query). A replay of the
 * same milestone grants nothing.
 *
 * **Lifetime earn cap (money-safety):** before granting, sum this wallet's
 * existing `earn_grant` credits and grant only `min(amount, LIFETIME_EARN_CAP −
 * alreadyEarned)`, floored at 0 — so the total earned can never exceed the cap
 * even across sources (a wallet 5 below the cap earning 10 gets exactly 5; a
 * wallet at the cap gets 0 and writes no row). The read+cap+insert all sit under
 * the advisory lock so two concurrent earns can't both see the same headroom and
 * jointly overshoot the cap.
 *
 * Returns the credits actually granted this call (`{ granted: 0 }` on a replay
 * or when the cap leaves no headroom).
 */
export async function recordEarnGrant(
  walletId: string,
  orgId: string,
  reason: "onboarding" | "first_paid",
  ref: string,
  amount: number,
): Promise<{ granted: number }> {
  if (!Number.isInteger(amount) || amount <= 0) {
    throw new Error(`recordEarnGrant: amount must be a positive integer, got ${amount}`);
  }
  const key = `earn:${reason}:${ref}`;
  return sql.begin(async (tx) => {
    await lockWallet(tx, walletId);

    // Idempotency pre-check under the lock (same shape as grantMonthly): a
    // milestone already granted (or a cap-floored partial grant already
    // recorded) short-circuits to a no-op before we touch the ledger again.
    const [already] = await tx<{ id: string }[]>`
      select id from ai_credit_ledger where idempotency_key = ${key}`;
    if (already) return { granted: 0 };

    // Lifetime earn cap: how much this wallet has earned across ALL earn
    // sources, so the ceiling is enforced pool-wide, not per source.
    const [earned] = await tx<{ total: string | null }[]>`
      select coalesce(sum(delta), 0)::text as total
        from ai_credit_ledger
       where wallet_id = ${walletId} and source = 'earn_grant'`;
    const alreadyEarned = Math.max(0, Number(earned?.total ?? 0));
    const grantable = Math.max(0, Math.min(amount, LIFETIME_EARN_CAP - alreadyEarned));
    if (grantable <= 0) return { granted: 0 };

    const inserted = await appendLedgerRow(tx, {
      walletId,
      delta: grantable,
      source: "earn_grant",
      bucket: "pack",
      ref,
      spentByOrgId: orgId,
      idempotencyKey: key,
    });
    return { granted: inserted ? grantable : 0 };
  });
}

/**
 * Best-effort wrapper around `recordEarnGrant` for the growth-loop HOOK sites
 * (onboarding-complete route + the Event Pass checkout webhook, SPEC-5 §2 B/C).
 * Resolves the wallet and grants, but NEVER throws — a credit-grant failure must
 * not fail the onboarding flow or the money-row webhook it rides on (same
 * discipline as the other post-commit grants in `usecases/billing-events/` and the
 * bootstrap grant in `createOrgForUser`). Logs and returns 0 on any error.
 *
 * `ref = orgId` for both sources: onboarding is one-per-org, and first_paid is
 * keyed on the org (not the competition) so ONLY the org's first paid
 * competition grants (see `recordEarnGrant`'s idempotency note).
 */
export async function tryEarnGrant(
  orgId: string,
  reason: "onboarding" | "first_paid",
  amount: number,
): Promise<number> {
  try {
    const walletId = await walletIdFor(orgId);
    const { granted } = await recordEarnGrant(walletId, orgId, reason, orgId, amount);
    return granted;
  } catch (err) {
    console.error(`[credits] earn grant failed (org ${orgId}, ${reason})`, err);
    return 0;
  }
}

/** The pack credits a wallet has spent since one of its own ledger rows (a grant or a purchase), net of the runs released after: the figure
 *  that says how much of a payment's credits can still be there. Credits are fungible, so the oldest credits are taken to be the first spent:
 *  everything spent since the row counts against it, whichever credits it was, which can only make the take-back smaller. A spend in the same
 *  instant counts, and the instant is the row's own, read inside Postgres. The caller holds the wallet's lock. */
async function packSpentSince(tx: Tx, walletId: string, rowId: string): Promise<number> {
  const [since] = await tx<{ spent: number }[]>`
    select coalesce(sum(-h.delta - coalesce((
             select sum(r.delta) from ai_credit_ledger r where r.source = 'refund' and r.ref = h.id::text), 0)), 0)::int as spent
      from ai_credit_ledger h
     where h.wallet_id = ${walletId} and h.bucket = 'pack' and h.source = 'run_spend'
       and h.created_at >= (select g.created_at from ai_credit_ledger g where g.id = ${rowId})`;
  return since!.spent;
}

/**
 * Take back the AI credits of a refunded / disputed pass that was granted BEFORE a
 * pass's credits had their own bucket: they sit in `pack`, beside what the buyer paid
 * for separately, and the end of the pass does not reach them. (A grant in `pass`
 * needs nothing here: the pass is gone, so what is left of it expires.) Runs in the
 * transaction that deletes the pass (event-pass/revoke.ts).
 *
 * At most what that grant still EXPLAINS: the pack credits spent since the grant are
 * taken to have been the pass's, so only `granted − spent since` can still be its own
 * — and never more than `pack` holds. That reading errs towards the buyer: credits
 * bought beside the pass are never what goes back. A run counts as spent net of its
 * release; the boundary is the grant row's own instant, read inside Postgres.
 *
 * Idempotent on `pass_refund:${anchor}` (the payment intent the grant was keyed on): a
 * replayed refund, or a dispute lost after it, takes nothing more. Returns the credits
 * taken by this call.
 */
export async function takeBackPackPassGrant(tx: Tx, anchor: string): Promise<number> {
  const [grant] = await tx<{ id: string; wallet_id: string; delta: number }[]>`
    select id, wallet_id, delta from ai_credit_ledger
     where source = 'pass_grant' and bucket = 'pack' and ref = ${anchor}`;
  if (!grant) return 0;
  await lockWallet(tx, grant.wallet_id);
  const spent = await packSpentSince(tx, grant.wallet_id, grant.id);
  const { pack } = await walletHoldings(tx, grant.wallet_id);
  const clawback = Math.min(grant.delta - spent, pack);
  if (clawback <= 0) return 0;
  const inserted = await appendLedgerRow(tx, {
    walletId: grant.wallet_id,
    delta: -clawback,
    source: "refund",
    bucket: "pack",
    ref: anchor,
    idempotencyKey: `pass_refund:${anchor}`,
  });
  return inserted ? clawback : 0;
}

/** The AI credit pack a payment bought: the wallet that was credited and what it was credited with. The `pack_purchase` row is the
 *  record of the purchase (`recordPackPurchase`), keyed by the same Stripe id a refund or a dispute names, and it never moves: the wallet
 *  is the one the credits went to, whatever has happened to the organisation since. Null for a payment that bought no pack. */
export async function findPackPurchase(exec: Executor, stripeRef: string): Promise<{ id: string; walletId: string; credits: number } | null> {
  const [row] = await exec<{ id: string; wallet_id: string; delta: number }[]>`
    select id, wallet_id, delta from ai_credit_ledger
     where source = 'pack_purchase' and ref = ${stripeRef}`;
  return row ? { id: row.id, walletId: row.wallet_id, credits: row.delta } : null;
}

/**
 * Claw back a refunded credit pack (SPEC-2 §5, v17 Phase 3 Task 4): a Stripe
 * `charge.refunded` for a pack purchase, or a dispute on it that was lost
 * (billing-events/disputes.ts: the money went back either way), debits ONLY the
 * credits of THAT purchase that the customer has not spent from the `pack` bucket.
 * `stripeRef` is the same value `recordPackPurchase` stamped as `ref` (the
 * payment_intent id) — the buy and refund paths MUST agree on it or nothing
 * matches.
 *
 * **Never over-claws, never goes negative, never touches `grant`:** the debit is
 * `min(originalGrant − spent since the purchase, packBalance)`. Spent credits are
 * gone and are not charged back; and a pack bought AFTER this one is not what a
 * refund of this one takes. A bare `min(originalGrant, packBalance)` read the whole
 * bucket, so a pack spent in full, followed by a new purchase, paid for itself out
 * of the new one: the attribution (`packSpentSince`: what was spent since this
 * purchase counts against it) is what keeps a take-back to its own credits, in the
 * conservative direction. The pack bucket is the only one read or written; the
 * resetting `grant` bucket (monthly/trial) is a separate pool and a refund of a paid
 * pack must never expire free grant credits.
 *
 * **Under the SAME wallet advisory lock the spend path takes** (`reserve`):
 * the spent-since and `packBalance` reads and the debit insert happen inside one
 * `pg_advisory_xact_lock`'d transaction on the wallet, so a spend racing this
 * refund can't lost-update the balance — without it, a concurrent reserve and
 * this claw-back could both read the same `packBalance` and each write a
 * `balance_after` that individually satisfies `>= 0` while the true post-write
 * total oversells (the exact hazard `reserve`'s lock exists for). The
 * immutable `pack_purchase` row (its `wallet_id` never changes) is read first
 * to LEARN which wallet to lock; the balance-sensitive reads and the write then
 * all sit under the lock.
 *
 * **Idempotent on `pack_refund:${stripeRef}`, and the key is written even when
 * nothing is taken** (a pack spent in full writes a row of 0): a replayed
 * `charge.refunded`, a dispute lost after the refund, or the refund after the
 * dispute conflicts on the unique idempotency key and no-ops (`ON CONFLICT DO
 * NOTHING`) — the payment is taken back exactly once however many events say so,
 * and what a later event finds in the wallet is never taken for it.
 *
 * Returns `{matched:false}` when no `pack_purchase` row exists for this ref
 * (the caller decides silent-no-op vs staff-alert — a non-pack charge vs a
 * paid-but-never-granted pack). Otherwise `{matched:true, clawedBack, takenBack}`:
 * `clawedBack` is the credits debited THIS call (0 on a replay), `takenBack` what
 * this payment's take-back holds in total (what the first call took, on a replay).
 */
export async function recordPackRefund(
  stripeRef: string,
): Promise<{ clawedBack: number; takenBack: number; matched: boolean }> {
  const idempotencyKey = `pack_refund:${stripeRef}`;
  return sql.begin(async (tx) => {
    const purchase = await findPackPurchase(tx, stripeRef);
    if (!purchase) return { clawedBack: 0, takenBack: 0, matched: false };

    const walletId = purchase.walletId;
    await lockWallet(tx, walletId);

    const spent = await packSpentSince(tx, walletId, purchase.id);
    const clawback = Math.max(0, Math.min(purchase.credits - spent, (await walletHoldings(tx, walletId)).pack));

    const inserted = await appendLedgerRow(tx, {
      walletId,
      delta: 0 - clawback,
      source: "refund",
      bucket: "pack",
      ref: stripeRef,
      idempotencyKey,
    });
    if (inserted) return { clawedBack: clawback, takenBack: clawback, matched: true };
    const [prior] = await tx<{ delta: number }[]>`select delta from ai_credit_ledger where idempotency_key = ${idempotencyKey}`;
    return { clawedBack: 0, takenBack: 0 - (prior?.delta ?? 0), matched: true };
  });
}

/**
 * Merge one wallet's balance into another (#285): called INSIDE
 * attachOrgToGroup's own transaction, immediately after
 * `organizations.subscription_id` is rewritten, so the credit balance the
 * departing wallet held moves atomically with the org — otherwise it is
 * stranded on a subscription id nothing points at any more (and
 * dropEmptyGroup can delete the row outright).
 *
 * Bucket-preserving (SPEC-2 §5.4 / V321): each non-zero bucket gets its OWN
 * pair of compensating rows — a debit on `oldWalletId`, a credit on
 * `newWalletId` — so a grant-bucket balance lands back in `grant`, a
 * pack-bucket balance in `pack`, and each pass's in `pass` with its competition.
 * `recordEarnGrant`'s `LIFETIME_EARN_CAP` sums `source = 'earn_grant'` rows
 * only (credits.ts:592-596) — a `group_merge` row never carries that source,
 * so merged earn credits do NOT retroactively count against the new wallet's
 * earn cap (decided default).
 *
 * **Locks both wallets, sorted, to avoid deadlock:** unlike every other write
 * in this module (one wallet, one lock), this touches two wallets in the
 * same transaction. Taking the locks in a fixed (lexicographic) order
 * regardless of which one is "old" or "new" is what stops two concurrent
 * attaches whose old/new pairs share a wallet from deadlocking each other.
 *
 * Transaction-atomic, not idempotency-keyed: this only ever runs once per
 * successful attach, inside the SAME transaction that rewrites
 * `organizations.subscription_id` — if anything later in that transaction
 * fails, the whole thing (org move + merge) rolls back together, and a
 * caller retrying `attachOrgToGroup` for the same org+group sees it already
 * moved and skips the merge entirely (attachOrgToGroup's own idempotency
 * guard, billing-groups.ts:654).
 *
 * Returns the credits moved per bucket (0/0 when the old wallet was empty —
 * the common case for an org that never spun up any AI runs).
 */
export async function mergeWalletOnAttach(
  tx: Tx,
  oldWalletId: string,
  newWalletId: string,
): Promise<{ grant: number; pack: number }> {
  if (oldWalletId === newWalletId) return { grant: 0, pack: 0 };
  await lockBothWallets(tx, oldWalletId, newWalletId);
  const { plan, pack, passes } = await walletHoldings(tx, oldWalletId);
  const moved = { grant: Math.max(0, plan), pack: Math.max(0, pack) };
  await moveBuckets(tx, oldWalletId, newWalletId, [
    { bucket: "grant", passCompetitionId: null, credits: moved.grant },
    ...passes.map((p) => ({ bucket: "pass" as const, passCompetitionId: p.competitionId, credits: p.credits })),
    { bucket: "pack", passCompetitionId: null, credits: moved.pack },
  ]);
  return moved;
}

/**
 * The credits of `orgId`'s OWN passes go with it when it leaves a wallet that other
 * organisations go on using (both directions: a detach, and an attach elsewhere).
 * Everything else there is a shared pool it takes no share of, but a pass is bought by
 * an owner of the organisation whose competition it is for, so its credits were never
 * the group's: leaving them behind would take them from whoever paid. The siblings'
 * passes stay with the siblings, for the same reason.
 */
export async function movePassCreditsWithOrg(tx: Tx, orgId: string, oldWalletId: string, newWalletId: string): Promise<void> {
  await lockBothWallets(tx, oldWalletId, newWalletId);
  const { passes } = await walletHoldings(tx, oldWalletId);
  if (passes.length === 0) return;
  const own = await tx<{ id: string }[]>`
    select id from competitions where org_id = ${orgId} and id in ${tx(passes.map((p) => p.competitionId))}`;
  const ids = new Set(own.map((c) => c.id));
  await moveBuckets(
    tx, oldWalletId, newWalletId,
    passes.filter((p) => ids.has(p.competitionId)).map((p) => ({ bucket: "pass", passCompetitionId: p.competitionId, credits: p.credits })),
  );
}

async function lockBothWallets(tx: Tx, a: string, b: string): Promise<void> {
  for (const id of [a, b].sort()) await lockWallet(tx, id);
}

async function moveBuckets(tx: Tx, from: string, to: string, slices: readonly BucketSlice<"ai">[]): Promise<void> {
  for (const { credits, ...bucket } of slices) {
    if (credits === 0) continue;
    const row = { ...bucket, source: "group_merge", idempotencyKey: null };
    await appendLedgerRow(tx, { ...row, walletId: from, delta: -credits, ref: to });
    await appendLedgerRow(tx, { ...row, walletId: to, delta: credits, ref: from });
  }
}

/**
 * Record, for accountability, that `orgId` left a shared wallet holding
 * `oldWalletId`'s balance behind (#285, "leaver takes no wallet share" —
 * a decided default, not a bug: a shared group wallet has no notion of a
 * per-org share to carry out, so `detachOrgFromGroup` mints the departing
 * org a brand-new wallet at `newWalletId` rather than attempting to split
 * anything off `oldWalletId`; only its own passes' credits go along,
 * `movePassCreditsWithOrg`).
 *
 * Writes to `staff_audit_log` (V103), not the money ledger: no credits
 * actually move, so there is nothing for `ai_credit_ledger` — append-only
 * TRUTH about money, SPEC-2 §5.1 — to record. `staff_audit_log` is the only
 * generic actor+target+detail audit sink the schema has (`db/migration/
 * deltas/V103__admin.sql`); `actor_id` carries no `is_staff` constraint at
 * the database level, and every detach (staff-initiated or self-service) is
 * exactly the kind of money-adjacent event that table exists to leave a
 * trail for.
 *
 * Called INSIDE detachOrgFromGroup's own transaction, right after the fresh
 * subscription row is minted, so the snapshot and the move commit together.
 *
 * **Also used by the ATTACH path**, which reaches the same forfeit whenever the
 * old group still holds live sibling orgs (attachOrgToGroup, billing-groups.ts)
 * — that wallet is a shared pool too, so the joiner takes no share of it and
 * only a SOLE org's wallet is merged. Both paths write the same action name, so
 * `via` records which one produced the row; without it the two are
 * indistinguishable in `staff_audit_log`.
 */
export async function auditWalletForfeitedOnDetach(
  tx: Tx,
  actorUserId: string,
  orgId: string,
  oldWalletId: string,
  newWalletId: string,
  via: "attach" | "detach",
): Promise<void> {
  const left = await walletHoldings(tx, oldWalletId);
  const [grant, pack] = [Math.max(0, left.plan), Math.max(0, left.pack)];
  // Nothing was left behind, so there is nothing to be accountable for (#308).
  // This row exists to answer "what did that organisation forfeit"; written when
  // the answer is "nothing" it is pure volume, and it is the common case — most
  // organisations detach with an empty wallet. Every such row also had to be
  // filtered back out of /admin, so the cheapest fix is not to create it.
  if (grant === 0 && pack === 0) return;
  await tx`
    insert into staff_audit_log (actor_id, action, target_type, target_id, detail)
    values (${actorUserId}, 'billing_group.detach_wallet_not_carried', 'org', ${orgId},
            ${tx.json({
              old_wallet_id: oldWalletId,
              new_wallet_id: newWalletId,
              via,
              old_wallet_balance_left_behind: { grant, pack },
            } as never)})`;
}

/**
 * Net credits `orgId` has spent on `walletId` THIS calendar month (SPEC-5 §1) —
 * the derived quantity the operator allocation cap is checked against. There is
 * deliberately NO `spent_this_period` counter: the ledger is the single source
 * of truth (no reset job, no drift, no reserve/settle race), and the spend is
 * already recorded as the `run_spend` hold tagged `spent_by_org_id = orgId`.
 *
 * **Nets refunds via the ref link, not a tag.** A failed run's `release()`
 * writes a `source='refund'` row with `ref = hold.id` and NO `spent_by_org_id`
 * (it doesn't re-tag the org), so the derive nets each hold by summing the
 * refund rows that reference it — a released/failed run correctly gives its
 * allowance back without touching `release()`. Pack refunds also use
 * `source='refund'` but `ref` = a payment-intent id, never a `run_spend` row
 * id, so they can't match a hold here.
 *
 * **Period bound** = `utcMonthStart()` (#292), the same UTC calendar-month
 * anchor `grantMonthly`'s `monthlyPeriod()` resets on — so the cap resets
 * implicitly with the grant cycle, and the two can never independently
 * compute "this month" and disagree (a prior version compared against bare
 * `date_trunc('month', now())`, truncated in the DB session's TimeZone GUC
 * — Europe/London in prod — which could disagree with the UTC-anchored
 * grant cycle by up to an hour around a month boundary). A hold from a
 * prior month is excluded (its refund, if any, is moot — only holds inside
 * the period are summed). Runs inside the caller's executor (`reserve`'s
 * advisory-locked tx) so the check sees this reserve's own prior writes.
 * Returns a non-negative integer.
 *
 * Exported (Phase 6 Task 2, SPEC-5 §1) so the operator allocation console
 * (`server/usecases/operator-allocation.ts`) reports each member org's burn
 * from the SAME derive the `reserve()` cap gate checks against — one source of
 * truth for the period-spend rule. The console passes the plain `sql` client
 * (a read, no transaction); `reserve` passes its advisory-locked `tx`.
 */
export async function spentThisPeriodByOrg(
  exec: Executor,
  walletId: string,
  orgId: string,
): Promise<number> {
  const periodStart = utcMonthStart();
  const [row] = await exec<{ spent: string | null }[]>`
    select coalesce(sum(
      -h.delta - coalesce((
        select sum(r.delta) from ai_credit_ledger r
         where r.source = 'refund' and r.ref = h.id::text
      ), 0)
    ), 0)::text as spent
      from ai_credit_ledger h
     where h.wallet_id = ${walletId}
       and h.spent_by_org_id = ${orgId}
       and h.source = 'run_spend'
       and h.created_at >= ${periodStart}`;
  return Math.max(0, Number(row?.spent ?? 0));
}

/**
 * Reserve `cost` credits against `walletId` for an AI run started by `orgId`
 * (SPEC-2 §5.2 step 2, §5.4 spend order). The ledger's `source` CHECK has no
 * distinct "hold" value, so the hold IS the debit from the moment it's
 * written — one or two `run_spend` rows (see below) with `ref` left `null`
 * until `settle()` links the eventual `ai_run_id`.
 *
 * **Spend order (§5.4, and design 2026-12-06 §4 for a pass):** what would be
 * lost first goes first (`planSpend`): the month's grant and the live passes by
 * when they end, then `pack`, so a run never wastes a paid pack credit while
 * credits that expire remain. This writes **one ledger row per bucket it
 * takes from** (never a mixed-bucket row). Returns the row id(s) as a
 * comma-joined "hold id" — a single id when the whole cost came from one
 * bucket (the common case). `settle`/`release` below both accept either shape.
 *
 * **Oversell guard:** the ledger has no counter row to `select ... for
 * update`, so two concurrent reserves against the same wallet are
 * serialized with a `pg_advisory_xact_lock` on the wallet id (the same
 * idiom `usecases/schedule/`/`usecases/stages/` use to serialize per-division writes) —
 * without it, two transactions could both read the same prior sum and both
 * insert a `balance_after` that individually satisfies `>= 0` while the
 * true post-insert total goes negative (classic lost-update; the CHECK
 * alone can't see other rows). With the lock, the second reserve computes
 * its balance from the first's committed result and is refused when the
 * wallet cannot cover it; the CHECK is the backstop, translated here to the same
 * `PaymentRequiredError` (402) rather than a raw Postgres error. Every bucket's
 * debit for one reserve happens inside this same locked section, so a split spend
 * is atomic too.
 */
export async function reserve(walletId: string, orgId: string, cost: number): Promise<string> {
  if (!Number.isInteger(cost) || cost <= 0) {
    throw new Error(`reserve: cost must be a positive integer, got ${cost}`);
  }
  try {
    return await sql.begin(async (tx) => {
      await lockWallet(tx, walletId);

      // Operator allocation cap (SPEC-5 §1): a member org on a shared group
      // wallet can be capped to a per-month credit share. NO row = free-for-all
      // (spend up to the pool); NULL cap = unlimited share; a number = a HARD
      // cap. Checked HERE, inside the advisory lock and BEFORE the bucket cuts,
      // so the derive sees this reserve's own prior holds and the cap stays
      // tight under concurrency (no over-spend race). A cap hit emits a DISTINCT
      // 402 `ai.credits.allocation` (UI: "ask your operator to raise your cap")
      // vs the pool-empty `ai.credits` ("buy credits") thrown by the CHECK below.
      const [alloc] = await tx<{ monthly_cap: number | null }[]>`
        select monthly_cap from org_credit_allocation
         where wallet_id = ${walletId} and org_id = ${orgId}`;
      if (alloc && alloc.monthly_cap != null) {
        const spent = await spentThisPeriodByOrg(tx, walletId, orgId);
        if (spent + cost > alloc.monthly_cap) {
          throw new PaymentRequiredError("ai.credits.allocation");
        }
      }

      const slices = planSpend(await walletHoldings(tx, walletId), cost, new Date());
      if (!slices) throw new PaymentRequiredError("ai.credits");
      const ids: string[] = [];
      for (const { credits, ...bucket } of slices) {
        const inserted = await appendLedgerRow(tx, {
          walletId,
          delta: -credits,
          source: "run_spend",
          ...bucket,
          spentByOrgId: orgId,
          idempotencyKey: null,
        });
        // idempotencyKey is null, which never conflicts under the unique
        // constraint (Postgres treats every NULL as distinct) — appendLedgerRow
        // always inserts here, or the CHECK aborts the transaction first (see
        // catch below). `inserted` is therefore never null on this path; the
        // fallback is only to satisfy the type checker.
        ids.push(inserted?.id ?? "");
      }
      return ids.join(",");
    });
  } catch (err) {
    if (isCheckViolation(err)) throw new PaymentRequiredError("ai.credits");
    throw err;
  }
}

/**
 * Settle a hold (SPEC-2 §5.2 step 4a): the AI run succeeded, so link every
 * row of the hold to the `ai_run_id` it paid for (a hold is one row, or several
 * comma-joined ids when `reserve()` split the spend across buckets — see
 * `reserve`). No new row — the hold already moved the balance when
 * `reserve()` wrote it; this only backfills `ref`.
 *
 * **Idempotent:** the `where ref is null` guard means a second `settle()`
 * call for the same hold — whatever `aiRunId` it's called with — is a
 * no-op that leaves the original link(s) untouched, rather than an error or
 * a silent overwrite.
 *
 * Returns whether this call was the one that linked it (`false` if the
 * hold doesn't exist, isn't a `run_spend` row, or was already settled).
 */
export async function settle(holdId: string, aiRunId: string): Promise<boolean> {
  const ids = holdId.split(",");
  const rows = await sql<{ id: string }[]>`
    update ai_credit_ledger
       set ref = ${aiRunId}
     where id in ${sql(ids)} and source = 'run_spend' and ref is null
    returning id`;
  return rows.length > 0;
}

/**
 * Release a hold (SPEC-2 §5.2 step 4b): the AI run failed, so refund the
 * cost via a compensating credit row per original row (net zero — the user
 * isn't charged for our error) rather than deleting or editing the original
 * hold (the ledger is append-only, it's money). Each refund lands back in
 * the same bucket its debit came from, so a split spend refunds to each
 * independently. A credit whose pass is over by now comes back and expires at
 * once, both rows on the ledger.
 *
 * **Not-yet-settled guard:** only holds with `ref is null` are refunded — a
 * hold with `ref` already set means the AI run genuinely happened and
 * incurred real COGS (`settle()` linked it), so releasing it would hand back
 * a credit for consumed work rather than for our error. This mirrors
 * `settle()`'s own `ref is null` check from the other direction.
 *
 * **Idempotent per hold:** each compensating row is keyed
 * `release:${rowId}`, so a second `release()` of the same hold is a
 * no-op (`ON CONFLICT DO NOTHING`) — no double refund.
 *
 * Throws if no row of the hold exists at all (a caller bug — an unknown
 * `holdId`). Returns the total refunded across the hold's row(s) — 0 if
 * every row was already settled or already released.
 */
export async function release(holdId: string): Promise<number> {
  return sql.begin(async (tx) => {
    const ids = holdId.split(",");
    const holds = await tx<{ id: string; wallet_id: string; delta: number; bucket: Bucket; pass_competition_id: string | null; ref: string | null; spent_at: string }[]>`
      select id, wallet_id, delta, bucket, pass_competition_id, ref, created_at::text as spent_at from ai_credit_ledger
       where id in ${tx(ids)} and source = 'run_spend'`;
    if (holds.length === 0) throw new Error(`release: no hold ${holdId}`);
    await lockWallet(tx, holds[0]!.wallet_id); // one hold, one wallet

    let total = 0;
    for (const hold of holds) {
      if (hold.ref !== null) continue; // already settled — a real run
      // happened and incurred real COGS; refunding it would hand back a
      // credit for consumed work, not for our error.
      const cost = -hold.delta;
      const back = { walletId: hold.wallet_id, bucket: hold.bucket, passCompetitionId: hold.pass_competition_id };
      const inserted = await appendLedgerRow(tx, {
        ...back,
        delta: cost,
        source: "refund",
        ref: hold.id,
        idempotencyKey: `release:${hold.id}`,
      });
      if (!inserted) continue;
      total += cost;
      if (hold.pass_competition_id !== null && !(await passHoldsUntil(tx, hold.pass_competition_id, hold.spent_at))) {
        await appendLedgerRow(tx, { ...back, delta: -cost, source: "expiry", last: true, idempotencyKey: null });
      }
    }
    return total;
  });
}

/**
 * The full spend cycle (SPEC-2 §5.2): reserve → run `fn` → settle on
 * success, or release + rethrow on failure. This is what the AI usecases
 * call (Task 4) instead of touching `reserve`/`settle`/`release` directly.
 *
 * `fn` is expected to perform the metered work (the model call) and return
 * the `ai_run_id` it produced alongside its own result — `settle` needs
 * that id to link the ledger row (SPEC-2 §5.3, `ref → ai_runs`). If the
 * wallet has insufficient balance, `reserve` throws `PaymentRequiredError`
 * (402) and `fn` never runs at all — no partial charge, no partial run.
 *
 * **Only a failure of `fn` itself refunds.** If `fn` throws (model error,
 * timeout, ...) no run happened and no COGS was incurred, so the hold is
 * released before the error is rethrown — a failed run never costs a
 * credit. But if `fn` *succeeds* and it is `settle()` that then throws (a DB
 * blip linking `ref`, say), the run genuinely happened and genuinely cost
 * real COGS — releasing in that case would hand back a credit for consumed
 * work, exactly what `release()`'s not-yet-settled guard exists to prevent.
 * So that failure is only logged and rethrown, never released.
 *
 * `onHoldReleased` reports THAT distinction to the caller. "The reserve
 * succeeded" and "the organiser was charged" are different facts, and the gap
 * between them is exactly the released-hold case above: a caller that spent
 * something else on the strength of this run — W5's single-use instruction
 * preview (#400) — has to give it back when the credit came back, and must NOT
 * give it back when settle fails, because there the credit is genuinely gone.
 * Only this function knows which happened.
 */
export async function spendCredit<T>(
  walletId: string,
  orgId: string,
  cost: number,
  fn: () => Promise<{ aiRunId: string; result: T }>,
  opts: {
    /** Called after the hold is refunded and before the error is rethrown —
     *  i.e. exactly when this run cost the org nothing. */
    onHoldReleased?: () => void;
  } = {},
): Promise<T> {
  const holdId = await reserve(walletId, orgId, cost);
  let ran: { aiRunId: string; result: T };
  try {
    ran = await fn();
  } catch (err) {
    await release(holdId);
    opts.onHoldReleased?.();
    throw err;
  }
  try {
    await settle(holdId, ran.aiRunId);
  } catch (err) {
    console.error(
      `[credits] settle failed for hold ${holdId} (run ${ran.aiRunId}) — NOT releasing, the run already consumed COGS`,
      err,
    );
    throw err;
  }
  return ran.result;
}

/**
 * A staff credit DEDUCT that would drive the wallet (or a bucket) below zero
 * (SPEC-3 §2 "no adjustment can push a balance below 0"). Thrown by
 * `adminAdjust`; the admin credits route maps it to HTTP 422. A distinct typed
 * error (not the spend path's `PaymentRequiredError`/402) because this is a
 * staff mis-click on an over-large clawback, not an org running out of credit
 * mid-run.
 */
export class InsufficientBalanceError extends Error {
  constructor(message = "This deduction would drive the wallet below zero.") {
    super(message);
    this.name = "InsufficientBalanceError";
  }
}

/**
 * The staff grant/deduct primitive (SPEC-3 §1, the first adjustment
 * write-path; reuses SPEC-2 §5.1's `admin_adjust` source + `created_by` +
 * `reason` — no new store). Appends attributed `admin_adjust` ledger row(s)
 * to a wallet the caller has already resolved via `walletIdFor(orgId)` (SPEC-2
 * §11), so the adjustment benefits every org in a billing group.
 *
 * **Bucket (SPEC-2 §5.4 / V321):** a POSITIVE grant lands in the resetting
 * `grant` bucket — the bucket `admin_adjust` writes per V321's own column
 * comment — unless `opts.bucket` pins it (e.g. a comped pack into `pack`). A
 * DEDUCT takes credits in the order `reserve()` spends them, so a clawback never
 * wastes a paid pack credit while credits that expire remain, and writes one row
 * per bucket it touches.
 *
 * **Never below zero (§2):** the whole read→compute→insert runs inside one
 * transaction serialized per wallet by the same
 * `pg_advisory_xact_lock(hashtext('ai-credit-wallet:' || walletId))` idiom
 * `reserve()`/`grantMonthly()` take, so a deduct racing a spend can't
 * lost-update the balance. A deduct larger than the wallet's total balance is
 * refused with `InsufficientBalanceError` before any row is written — the
 * ledger stays append-only (a deduct is a negative row, never an edit/delete).
 *
 * **Idempotent (§2 "no double-grant on double-click"):** a replay of the same
 * `idempotencyKey` finds the prior row (checked under the lock) and no-ops,
 * returning `{ applied: false, balanceAfter: <current> }`. A straddling deduct
 * writes its further rows under derived keys so all satisfy the unique
 * constraint while a replay still conflicts on the base key.
 *
 * **Self-audits atomically (PR-B follow-up):** when `opts.audit` is given, the
 * `staff_audit_log` row for this adjustment is written INSIDE this same
 * `sql.begin` transaction, right after the ledger delta — so the money move
 * and its audit trail commit or roll back together (a crash between the
 * ledger write and a separate post-commit `logStaffAction` call used to be
 * able to leave an adjustment with no audit row). Only written on a real
 * applied adjustment: the idempotent-replay early-return above skips it, so a
 * double-click never writes a second audit row either.
 */
export async function adminAdjust(
  walletId: string,
  delta: number,
  opts: {
    createdBy: string;
    reason: string;
    idempotencyKey: string;
    bucket?: "grant" | "pack";
    /** Staff-audit target for this adjustment. Omit only for a caller that
     *  audits itself some other way; every current caller (the admin credits
     *  route) passes this. `target_type` is always `"org"` here.
     *
     *  `action` is narrowed to `AdjustmentAction`, not `string`: this row is
     *  org-targeted, so an action outside the /admin allowlist produces an
     *  adjustment that is audited and unreadable. Widening it back re-opens the
     *  last freehand org-audit action in the codebase (guarded by a
     *  `@ts-expect-error` in credits-admin-adjust.test.ts). */
    audit?: { orgId: string; action: AdjustmentAction; details?: Record<string, unknown> };
  },
): Promise<{ applied: boolean; balanceAfter: number }> {
  if (!Number.isInteger(delta) || delta === 0) {
    throw new Error(`adminAdjust: delta must be a non-zero integer, got ${delta}`);
  }
  const { createdBy, reason, idempotencyKey, audit } = opts;
  return sql.begin(async (tx) => {
    await lockWallet(tx, walletId);

    const [already] = await tx<{ id: string }[]>`
      select id from ai_credit_ledger where idempotency_key = ${idempotencyKey}`;
    if (already) {
      return { applied: false, balanceAfter: (await walletHoldings(tx, walletId)).total };
    }

    async function auditApplied(balanceAfter: number): Promise<void> {
      if (!audit) return;
      await tx`
        insert into staff_audit_log (actor_id, action, target_type, target_id, detail)
        values (${createdBy}, ${audit.action}, 'org', ${audit.orgId},
                ${tx.json({ ...audit.details, balance_after: balanceAfter } as never)})`;
    }

    if (delta > 0) {
      await appendLedgerRow(tx, {
        walletId,
        delta,
        source: "admin_adjust",
        bucket: opts.bucket ?? "grant",
        createdBy,
        reason,
        idempotencyKey,
      });
      const balanceAfter = (await walletHoldings(tx, walletId)).total;
      await auditApplied(balanceAfter);
      return { applied: true, balanceAfter };
    }

    const held = await walletHoldings(tx, walletId);
    const slices = planSpend(held, -delta, new Date());
    if (!slices) {
      throw new InsufficientBalanceError(
        `adminAdjust: deduct of ${-delta} exceeds wallet ${walletId} balance ${held.total}`,
      );
    }
    for (const [i, { credits, ...bucket }] of slices.entries()) {
      await appendLedgerRow(tx, {
        walletId,
        delta: -credits,
        source: "admin_adjust",
        ...bucket,
        createdBy,
        reason,
        idempotencyKey: i === 0 ? idempotencyKey : `${idempotencyKey}#${bucket.passCompetitionId ?? bucket.bucket}`,
      });
    }
    const balanceAfter = (await walletHoldings(tx, walletId)).total;
    await auditApplied(balanceAfter);
    return { applied: true, balanceAfter };
  });
}

/**
 * The org-facing label for a staff credit adjustment in the org's OWN history
 * (SPEC-3 §5) — "+20 credits — Seazn goodwill". The internal `reason_code`
 * (`sales_comp`, etc.) is operational and stays internal; this maps it to warm
 * public phrasing and must NEVER echo the raw code. A deduct reads as a
 * neutral "Account adjustment" regardless of code (a removal isn't goodwill),
 * and any unrecognised code falls back to the same neutral phrase rather than
 * leaking. The org-history VIEW that renders this is SPEC-6; this is data only.
 */
export function friendlyAdjustLabel(deltaSign: 1 | -1, reason_code: string): string {
  if (deltaSign < 0) return "Account adjustment";
  switch (reason_code) {
    case "support_goodwill":
    case "promo":
    case "bug_fix":
      return "Seazn goodwill";
    case "sales_comp":
      return "Account credit";
    case "refund_adjust":
      return "Refund adjustment";
    default:
      return "Account adjustment";
  }
}

/**
 * Daily earn_grant volume — farm-watch backstop for the publish-with-division
 * gate (v17 gap #296). Counts EVERY `earn_grant` ledger row created at or
 * after `dayStart` (default: the current UTC day boundary via
 * `utcDayStart()` — a `timestamptz` parameter, NOT SQL `date_trunc('day',
 * now())`, which truncates in the session TZ; #292 discipline, see
 * `utcMonthStart`). Across every wallet — a farming attempt spreads across
 * many throwaway orgs (each its own wallet), so a per-wallet count would
 * never trip; only the platform-wide daily total catches the pattern.
 */
export async function earnGrantVolumeToday(dayStart: Date = utcDayStart()): Promise<number> {
  const [row] = await sql<{ n: string }[]>`
    select count(*)::text as n from ai_credit_ledger
     where source = 'earn_grant' and created_at >= ${dayStart}`;
  return Number(row?.n ?? 0);
}

/** Tunable dial (README §7 style). Pre-launch baseline: v17 has no
 *  production traffic yet, so even generous organic daily earn activity
 *  should be well under this — raise it once real usage sets a higher
 *  organic floor. */
export const EARN_GRANT_DAILY_ALERT_THRESHOLD = 20;

/** Pure decision, split from the DB/email wiring below so it is unit
 *  testable without depending on today's real (shared-schema) count. */
export function shouldAlertOnEarnGrantVolume(
  count: number,
  threshold: number = EARN_GRANT_DAILY_ALERT_THRESHOLD,
): boolean {
  return count >= threshold;
}

/**
 * Best-effort staff alert (v17 gap #296): checks today's earn_grant volume
 * against EARN_GRANT_DAILY_ALERT_THRESHOLD and queues a staff alert when
 * crossed (kind `staff_earn_grant_volume`, on the email outbox), once per UTC
 * day: the key is the day itself (P-W5-15), the one staff key with no row or
 * Stripe id, because the alert is global by nature. The cron runs daily with
 * `retry: true`, so a retry or a second pass the same day finds the key taken
 * and pages nothing more; the next high day pages again. Returns the queued
 * row's id, or null.
 *
 * Never throws — called from the daily billing-grant cron alongside the real
 * monthly grant sweep, and a check failure here must never fail that grant
 * (`queueStaffAlert` logs and drops an alert it cannot queue). Cheap guard
 * first: with no STAFF_ALERT_EMAIL (the normal case) the volume is never
 * counted.
 */
export async function checkEarnGrantVolumeAlert(): Promise<string | null> {
  if (!staffAlertsOn()) return null;
  // One instant for the count and the key, so a pass that straddles UTC midnight cannot count one day and key the other.
  const dayStart = utcDayStart();
  let count: number;
  try {
    count = await earnGrantVolumeToday(dayStart);
  } catch (err) {
    console.error("[credits] earn_grant volume alert check failed", err);
    return null;
  }
  if (!shouldAlertOnEarnGrantVolume(count)) return null;
  return queueStaffAlert({
    kind: "staff_earn_grant_volume",
    refType: "utc_day",
    id: dayStart.toISOString().slice(0, 10),
    render: () => earnGrantVolumeAlertEmail({ count, threshold: EARN_GRANT_DAILY_ALERT_THRESHOLD }),
  });
}
