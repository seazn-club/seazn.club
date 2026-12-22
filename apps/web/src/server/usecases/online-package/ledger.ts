import "server-only";
// server/usecases/online-package/ledger.ts — an Online Chess package's rows on the Seazn credits ledger (spec
// 2026-11-23-online-chess-credits-design.md §7.1, §7.4, §7.5; P4, P6, P21). The ONE module of the package code that writes
// `org_stream_credits`: a package debit, a package return, and the settle step's claw-back of a reversed pack
// (`revokeForReversal`, §7.5). The payment, move-down, refund and settle usecases (Tasks 5, 6) call it and own the package
// row and the attribution.
//
//  * Rows: a debit is a `consume`, a return a `refund`. Each names the package (`online_package_id`) and no stream session,
//    has no staff author (`created_by` null: how the stream code tells a platform refund from staff) and no key; the ledger's
//    reason CHECK is unchanged (V561 pins this shape: org_stream_credits_package_row_check). One row per bucket the credits
//    move in, never a zero row (V410: delta <> 0). `balance_after` is the running ORG total, row by row. Readers net a
//    package's rows by `online_package_id`, never `session_id` (it is null on every one of them).
//  * Each package row carries `package_size` (V561): the package's size AT THE TIME of the row, written at insert and never
//    updated (the ledger is append-only). The callers pass the TARGET size — the size a payment or a move down leaves the package
//    at, the size a full refund gives back — because the package row itself is only rewritten after the credits move. The credit
//    history reads it, so "up to 32" stays true of an earlier row when the package is resized later. A size is not derivable from
//    a debit (2 credits is 32 players without cameras and 16 with).
//  * Three buckets: a debit draws what would be lost first, `monthly` (this month's included credits) and `pass` (an Event Pass's,
//    until that pass ends) by when each ends, and `pack` last (P4). A return goes the other way round: bought credits first, then the
//    credits that last longest, and then the ones that cannot come back: an ended pass's, which the ledger writes back and expires at
//    once, and included credits of an earlier month, which are forfeited (P6, P21). Each returned credit goes to the bucket it came from.
//  * ONE CLOCK, the database's. Every ledger row is dated by its transaction's `now()`, so "this month" is that same
//    `now()`, read inside the transaction — for the rollover a debit runs, and for the split of what a package can give
//    back. No function here takes a clock from its caller: a caller-supplied month could make last month's included
//    credits read as this month's and return them. (`returnableLater` takes a LATER moment, for a figure on a screen: it can only
//    take credits away from today's split, and no writer reads it.)
//  * The money lock: the caller holds it (lock order §7.3: the `division:` lock, then `lockOrg`, then the package row
//    `for update`). Both writers take `lockOrg` themselves too — the debit as its first statement, the return right after
//    checking its counts: an advisory lock is re-entrant within a transaction, so that never waits on the caller's own
//    hold, and a caller that forgot it still cannot race another writer of the org. The debit's take is the ONE that
//    covers its rollover (stream-credits.ts `rollMonthlyUnderLock` takes none). The reads here (`returnableFor`) are only
//    true under it.
//  * Exactly once is the CALLER's (by state under the locks, spec §7.4): these writers move what they are told to, after
//    refusing anything the package's own ledger or its state cannot account for.
import type { Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { ONLINE_PACKAGE_CODES, type OnlineSize } from "@/lib/online-chess-package";
import { InsufficientCredits, credit, debit } from "@/server/relay/domain/credits";
import { monthEndsAt, passHoldsUntil, planSpend, type BucketSlice, type CreditHoldings } from "@/server/usecases/event-pass/credits";
import { creditBreakdown, expireReturnedToPass, lockOrg, rollMonthlyUnderLock, streamHoldings, streamMonthlyPeriod } from "@/server/usecases/stream-credits";
import type { BucketSplit, PassInPackage, ReturnPlan, Returnable } from "./types";

/** 402 `ONLINE_CHESS_NO_CREDITS` (plan Global Constraints): the org's balance cannot cover what the package owes. Carries
 *  `owed` and `balance`. Never the stream ledger's `no_credits`, which carries `featureKey: "streaming.relay"` and which the
 *  stream UI keys on (stream-credits.ts NoCreditsError). */
export class OnlineChessNoCreditsError extends HttpError {
  constructor(readonly owed: number, readonly balance: number) {
    super(402, `This organisation holds ${balance} Seazn credits and ${owed} are needed`, ONLINE_PACKAGE_CODES.noCredits, { owed, balance });
  }
}

/** A return that is more than the package can give back: one code for the plan and for the writer, both "cannot happen"
 *  (the package's value never exceeds what its own ledger rows hold), so a 500 that names it, never a write. */
const RETURN_EXCEEDS_DEBIT = "online_package_return_exceeds_debit";

/** The transaction's own clock: `now()` is fixed at the transaction's start, and it is what every row written in it is
 *  dated by. Exported for the quote (quote.ts), which dates "this month" and the month's expiry by the same clock. */
export async function transactionNow(tx: Tx): Promise<Date> {
  const [r] = await tx<{ now: Date }[]>`select now() as now`;
  return r!.now;
}

/** Where a package debit of `credits` comes from (P4, `planSpend`): the credits that would be lost first, a bought one last. Throws
 *  402 `OnlineChessNoCreditsError` when the buckets together cannot cover it, and the ledger's own error (`debit amount must be a
 *  positive integer`) for a debit that is not a positive whole number: that is a bug upstream, never a price. */
export function planDebit(held: CreditHoldings<"seazn">, credits: number, now: Date): BucketSlice<"seazn">[] {
  // "Cannot happen" as a guard (planMonthlyRoll's): no writer takes a bucket below zero. Read as a number, a negative
  // monthly bucket would be passed over and the whole debit drawn from the pack, and a negative pack would let the monthly
  // bucket cover a debit the org total cannot. Two comparisons, so each limb can be mutated on its own.
  if (held.plan < 0 || held.pack < 0) {
    throw new HttpError(500, `This organisation's Seazn credit buckets are monthly ${held.plan}, pack ${held.pack}; refusing to debit a negative ledger`, "ledger_negative");
  }
  try {
    debit(held.total, credits); // the stream consume's own check, in memory: a positive whole debit the balance covers
  } catch (e) {
    if (e instanceof InsufficientCredits) throw new OnlineChessNoCreditsError(credits, held.total);
    throw e;
  }
  return planSpend(held, credits, now)!; // covered, as just checked
}

/** The three figures of a debit, as the receipt shows them. */
export function splitOf(slices: readonly BucketSlice<"seazn">[]): BucketSplit {
  const from = (bucket: BucketSlice["bucket"]) => slices.reduce((n, s) => (s.bucket === bucket ? n + s.credits : n), 0);
  return { monthly: from("monthly"), pass: from("pass"), pack: from("pack") };
}

/** "Cannot happen" as guards, each a named 500: the caller resolved the package from the org's own division, under the
 *  package row's lock, and checked its state. A package of another org (or none: a stale id) would put one org's credits
 *  on another's package — money moved across tenants, which an append-only ledger can only compensate, never correct. A
 *  REFUNDED package is history (spec §7.1): nothing is debited for it and nothing more comes back from it. A FROZEN one
 *  has opened a round (P7, P8; §7.1 "Nothing changes", §7.4 item 3 "Refused: frozen", the mid-event rule: the size "can
 *  no longer be raised"): nothing is debited for it and nothing comes back. Paying and moving down happen only BEFORE
 *  the freeze. Postgres returns uuids lower-case; a caller's id may not be. */
async function assertPackageWritable(tx: Tx, a: { orgId: string; packageId: string }, op: "debit" | "refund"): Promise<void> {
  const [p] = await tx<{ org_id: string; frozen_at: Date | null; refunded_at: Date | null }[]>`
    select org_id, frozen_at, refunded_at from division_online_packages where id = ${a.packageId}`;
  if (!p || p.org_id !== a.orgId.toLowerCase()) {
    throw new HttpError(500, `Online Chess package ${a.packageId} does not belong to organisation ${a.orgId}; nothing was written`, "online_package_not_of_org");
  }
  if (p.refunded_at !== null) {
    throw new HttpError(500, `Online Chess package ${a.packageId} was refunded; refusing a ${op} on it`, "online_package_refunded");
  }
  if (p.frozen_at !== null) {
    throw new HttpError(500, `Online Chess package ${a.packageId} is frozen (a round has opened); refusing a ${op} on it`, "online_package_frozen");
  }
}

/** Debit `credits` for a package: first the org's monthly rollover at the transaction's own `now()` (`rate` is the org's
 *  resolved plan rate, `streamMonthlyRate`, read before the transaction), so last month's leftover included credits are
 *  expired and this month's granted before anything is drawn; then `planDebit`'s slices, written as one `consume` row each
 *  (a pass's row names its competition), each `balance_after` the running org total. Answers the split. 402 when the
 *  balance is short, before any consume row (the rollover's rows roll back with the caller's transaction). REFUSED,
 *  before the rollover and any row, on a refunded or frozen package. `size` is the package's size the payment leaves it at (the
 *  target size), written on each row. */
export async function debitForPackage(
  tx: Tx, a: { orgId: string; packageId: string; credits: number; rate: number; size: OnlineSize },
): Promise<BucketSplit> {
  await lockOrg(tx, a.orgId);
  await assertPackageWritable(tx, a, "debit");
  const now = await transactionNow(tx);
  await rollMonthlyUnderLock(tx, a.orgId, a.rate, now);
  const held = await streamHoldings(tx, a.orgId);
  const slices = planDebit(held, a.credits, now);
  let balance = held.total;
  for (const s of slices) {
    ({ balanceAfter: balance } = debit(balance, s.credits));
    await tx`
      insert into org_stream_credits (org_id, delta, reason, bucket, pass_competition_id, online_package_id, package_size, balance_after)
      values (${a.orgId}, ${-s.credits}, 'consume', ${s.bucket}, ${s.passCompetitionId}, ${a.packageId}, ${a.size}, ${balance})`;
  }
  return splitOf(slices);
}

/** `returnableFor` at a clock the module read itself (never one a caller handed in). */
async function returnableAt(tx: Tx, a: { orgId: string; packageId: string }, now: Date): Promise<Returnable> {
  const period = streamMonthlyPeriod(now);
  const [r] = await tx<{ pack: number; this_month: number; expired: number }[]>`
    select coalesce(-sum(delta) filter (where bucket = 'pack'), 0)::int as pack,
           coalesce(-sum(delta) filter (where bucket = 'monthly'
                                          and to_char(created_at at time zone 'UTC', 'YYYY-MM') = ${period}), 0)::int as this_month,
           coalesce(-sum(delta) filter (where bucket = 'monthly'
                                          and to_char(created_at at time zone 'UTC', 'YYYY-MM') <> ${period}), 0)::int as expired
      from org_stream_credits
     where org_id = ${a.orgId} and online_package_id = ${a.packageId} and reason in ('consume', 'refund')`;
  const drawn = await tx<{ pass_competition_id: string; credits: number; spent_at: string }[]>`
    select pass_competition_id, -sum(delta)::int as credits, (max(created_at) filter (where reason = 'consume'))::text as spent_at
      from org_stream_credits
     where org_id = ${a.orgId} and online_package_id = ${a.packageId} and bucket = 'pass'
     group by pass_competition_id having sum(delta) <> 0`;
  const passes: PassInPackage[] = [];
  for (const d of drawn) {
    passes.push({
      competitionId: d.pass_competition_id, credits: d.credits, spentAt: d.spent_at, endsAt: await passHoldsUntil(tx, d.pass_competition_id, d.spent_at),
    });
  }
  return { pack: r!.pack, monthlyThisMonth: r!.this_month, monthlyExpired: r!.expired, passes };
}

/** What the package can still give back, from its OWN ledger rows (spec §7.4), in the UTC month of the transaction's own
 *  `now()`. `monthlyThisMonth` is the included credits debited in that month minus those returned in it; `monthlyExpired`
 *  is every other included credit still debited. A monthly return is only ever written in the month of the consume it
 *  returns (P6, enforced by `refundForPackage`), so each month nets on its own. The row's `credits_forfeited` is NOT
 *  netted here: the caller subtracts it from `monthlyExpired`. The month is `streamMonthlyPeriod`'s, compared on the
 *  row's UTC date, never `date_trunc` in the session time zone (#292). Under the caller's money lock. */
export async function returnableFor(tx: Tx, a: { orgId: string; packageId: string }): Promise<Returnable> {
  return returnableAt(tx, a, await transactionNow(tx));
}

/** What the package can be counted on to give back at `at`, the moment an archived division can first be deleted (spec §11), read now for the
 *  archive dialog. Never for a return: the writers read `returnableFor`. Today's split, less what runs out in the wait: a pass's credits when
 *  the pass is over by `at`, and every included credit. The wait is 30 days, so an included credit could outlast it only when it was spent on
 *  the first day of a 31-day month, and then for hours: not a promise to make. Once `at` has come, this is today's split. */
export async function returnableLater(tx: Tx, a: { orgId: string; packageId: string }, at: Date): Promise<Returnable> {
  const today = await returnableFor(tx, a);
  if (at.getTime() <= (await transactionNow(tx)).getTime()) return today;
  return {
    pack: today.pack,
    monthlyThisMonth: 0,
    monthlyExpired: today.monthlyThisMonth + today.monthlyExpired,
    passes: today.passes.map((p) => (p.endsAt !== null && p.endsAt.getTime() > at.getTime() ? p : { ...p, endsAt: null })),
  };
}

function assertCount(n: number, what: string, min: 0 | 1): void {
  if (!Number.isInteger(n) || n < min) throw new RangeError(`${what} must be a whole number of credits of at least ${min}, got ${String(n)}`);
}

/** A return of `credits` in P21's order: bought credits first (they always return), then this month's included credits and the live
 *  passes', the ones that last longest first (the reverse of what a debit takes), then what cannot come back: the credits of a pass
 *  that is over, and included credits from an earlier month. 500 when `credits` is more than the package holds; a RangeError for a
 *  count that is not one. */
export function planReturn(r: Returnable, credits: number, now: Date): ReturnPlan {
  assertCount(credits, "a package return", 1);
  assertCount(r.pack, "the returnable bought credits", 0);
  assertCount(r.monthlyThisMonth, "the returnable included credits of this month", 0);
  assertCount(r.monthlyExpired, "the included credits of an earlier month", 0);
  const held = r.pack + r.monthlyThisMonth + r.monthlyExpired + passCredits(r.passes);
  if (credits > held) {
    throw new HttpError(500, `An Online Chess package holding ${held} credits cannot return ${credits}`, RETURN_EXCEEDS_DEBIT);
  }
  let left = credits;
  const take = (n: number): number => {
    const t = Math.min(n, left);
    left -= t;
    return t;
  };
  const live = r.passes.filter((p) => p.endsAt !== null);
  const outlasting = live.filter((p) => p.endsAt!.getTime() > monthEndsAt(now));
  const pack = take(r.pack);
  const longer = take(passCredits(outlasting));
  const monthly = take(r.monthlyThisMonth);
  const pass = longer + take(passCredits(live) - passCredits(outlasting));
  const passEnded = take(passCredits(r.passes) - passCredits(live));
  return { pack, pass, monthly, forfeited: passEnded + left, passEnded };
}

const passCredits = (passes: readonly PassInPackage[]): number => passes.reduce((n, p) => n + p.credits, 0);

/** `credits` over `passes`, the one that ends last first. */
function overPasses(passes: readonly PassInPackage[], credits: number): PassInPackage[] {
  let left = credits;
  return [...passes]
    .sort((a, b) => (b.endsAt?.getTime() ?? 0) - (a.endsAt?.getTime() ?? 0))
    .map((p) => {
      const n = Math.min(p.credits, left);
      left -= n;
      return { ...p, credits: n };
    })
    .filter((p) => p.credits > 0);
}

/** Return a plan's credits to the org, each to the bucket it came from, as one `refund` row per bucket (and per pass) that moves
 *  (pack first, P21), each `balance_after` the running org total. The credits of a pass that is over (`passEnded`) are written back
 *  too, and expire in the same transaction. Nothing to return (everything forfeited) writes nothing. Answers what the ledger
 *  returned: what the package row adds to `credits_refunded`. Every part must be a whole non-negative count, checked before anything is read or written, so a caller
 *  that catches the refusal inside its transaction never commits half a return. REFUSED, before any row, on a refunded
 *  or frozen package, and when a part is more than the package can give back from that bucket: bought credits net
 *  of what returned already, and included credits debited in the UTC month of the transaction's own `now()` net of what
 *  returned in it — so an included credit from an earlier month cannot come back through here (P6), and no caller can
 *  move the month. `size` is the package's size once the return is done (a move down's target size; a full refund's own size),
 *  written on each row. */
export async function refundForPackage(
  tx: Tx, a: { orgId: string; packageId: string; size: OnlineSize } & Omit<ReturnPlan, "forfeited">,
): Promise<number> {
  assertCount(a.pack, "the bought credits to return", 0);
  assertCount(a.monthly, "the included credits to return", 0);
  assertCount(a.pass, "the Event Pass credits to return", 0);
  assertCount(a.passEnded, "the credits of an ended Event Pass to return", 0);
  await lockOrg(tx, a.orgId);
  await assertPackageWritable(tx, a, "refund");
  const returned = a.pack + a.monthly + a.pass + a.passEnded;
  if (returned === 0) return 0;
  const can = await returnableAt(tx, a, await transactionNow(tx));
  const live = can.passes.filter((p) => p.endsAt !== null);
  const over = can.passes.filter((p) => p.endsAt === null);
  if (a.pass > passCredits(live) || a.passEnded > passCredits(over)) {
    throw new HttpError(
      500,
      `Online Chess package ${a.packageId} holds ${passCredits(live)} credits of live Event Passes and ${passCredits(over)} of ended ones; refusing to return ${a.pass} and ${a.passEnded}`,
      RETURN_EXCEEDS_DEBIT,
    );
  }
  // Two comparisons, so each bucket's limb can be mutated on its own.
  if (a.pack > can.pack || a.monthly > can.monthlyThisMonth) {
    throw new HttpError(
      500,
      `Online Chess package ${a.packageId} can give back ${can.pack} bought and ${can.monthlyThisMonth} included credits this month; refusing to return ${a.pack} and ${a.monthly}`,
      RETURN_EXCEEDS_DEBIT,
    );
  }
  const { total } = await creditBreakdown(tx, a.orgId);
  let balance = total;
  const back = [
    { bucket: "pack", credits: a.pack, from: null },
    { bucket: "monthly", credits: a.monthly, from: null },
    ...[...overPasses(live, a.pass), ...overPasses(over, a.passEnded)].map((p) => ({ bucket: "pass", credits: p.credits, from: p })),
  ];
  for (const b of back) {
    if (b.credits === 0) continue;
    ({ balanceAfter: balance } = credit(balance, b.credits));
    await tx`
      insert into org_stream_credits (org_id, delta, reason, bucket, pass_competition_id, online_package_id, package_size, balance_after)
      values (${a.orgId}, ${b.credits}, 'refund', ${b.bucket}, ${b.from?.competitionId ?? null}, ${a.packageId}, ${a.size}, ${balance})`;
  }
  // After every return, so that the history's running balance reads in the order the rows were written.
  for (const b of back) {
    if (b.from !== null && b.credits > 0) balance = await expireReturnedToPass(tx, { orgId: a.orgId, ...b.from, balance });
  }
  return returned;
}

/** The settle step's claw-back (§7.5 item 2): take `credits` bought credits back against the reversed pack `intent`, as ONE
 *  `revoke` row in the `pack` bucket carrying the intent (so a human walks it back to the Stripe object, and the attribution counts
 *  it as already revoked) and NO key: settle rows are bounded by the attribution, not by a key (the claw-back's own
 *  `stream_pack_refund:{intent}` row stays the replay guard). No session, no package, no staff author: the shape of the
 *  claw-back's own row. Floored on the PACK, as every revoke is (V426): asking for more than the pack holds is a named 500, never
 *  a write that drives the bucket below zero. Answers the org total after the row. Takes the money lock (re-entrant). */
export async function revokeForReversal(tx: Tx, a: { orgId: string; intent: string; credits: number }): Promise<number> {
  assertCount(a.credits, "the credits to take back", 1);
  await lockOrg(tx, a.orgId);
  const split = await creditBreakdown(tx, a.orgId);
  if (a.credits > split.pack) {
    throw new HttpError(
      500,
      `Organisation ${a.orgId} holds ${split.pack} bought credits; refusing to take back ${a.credits} for payment intent ${a.intent}`,
      "reversal_exceeds_pack",
    );
  }
  debit(split.pack, a.credits); // the floor, in memory, against the pack (the claw-back's own check)
  const balanceAfter = split.total - a.credits;
  await tx`
    insert into org_stream_credits (org_id, delta, reason, bucket, balance_after, note, stripe_payment_intent_id)
    values (${a.orgId}, ${-a.credits}, 'revoke', 'pack', ${balanceAfter},
            ${`Stripe claw-back settled after an Online Chess package returned credits — payment intent ${a.intent}`}, ${a.intent})`;
  return balanceAfter;
}
