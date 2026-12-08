import "server-only";
// The credits that come with an Event Pass, on both ledgers (design 2026-12-06 §4): what each bucket holds that can still be spent, which bucket
// a spend takes from, and which rows a ledger owes because a pass has ended.
//
// A LEAF: lib/credits.ts (the AI wallet) and stream-credits.ts (Seazn credits) import it and write their own rows, each through its own writer.
// It writes nothing and takes no lock.
//
//  * Nothing runs on the day a pass ends. `creditHoldings` is the ONE read of a ledger's balance, and it leaves out the credits of an ended pass
//    whether or not their expiry has been written. `ended` is what the ledger still has to expire so that its rows say the same: each ledger's
//    lock writes it as soon as it is held, so no writer ever works on credits nobody can spend.
//  * When a pass ends is `pass_ends_at`'s answer, by the database's clock. A pass row that is gone (refunded, a lost dispute) reads as ended.
//  * Spending goes by what would be lost first. Bought credits are lost never, so they go last.
import type postgres from "postgres";
import type { PassKey } from "@/lib/currency";
import { sql } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { passEndsAtSql, passLiveSql } from "@/lib/event-pass-window";
import { log } from "@/server/logger";

/** The plan's own bucket on each ledger: this month's credits, lost at the end of the UTC month. */
const PLAN_BUCKET = { ai: "grant", seazn: "monthly" } as const;
export type CreditLedger = keyof typeof PLAN_BUCKET;
export type CreditBucket<L extends CreditLedger = CreditLedger> = (typeof PLAN_BUCKET)[L] | "pass" | "pack";

/** Part of a movement that touches more than one bucket. `passCompetitionId` is set exactly where the bucket is `pass`. */
export interface BucketSlice<L extends CreditLedger = CreditLedger> {
  bucket: CreditBucket<L>;
  passCompetitionId: string | null;
  credits: number;
}

export interface PassHolding {
  competitionId: string;
  credits: number;
  /** When the pass stops applying: the latest possible end for one whose clock has not started. */
  endsAt: Date;
}

export interface CreditHoldings<L extends CreditLedger = CreditLedger> {
  ledger: L;
  /** This month's credits of the plan. */
  plan: number;
  /** The live passes that hold credits, the one that ends first first. */
  passes: PassHolding[];
  /** Their sum. */
  pass: number;
  /** Bought and given credits: they never expire. */
  pack: number;
  /** What can be spent: plan + pass + pack. */
  total: number;
  /** What is left of passes that are over, not yet expired on the ledger. In no figure above. */
  ended: { competitionId: string; credits: number }[];
}

interface HoldingRow {
  bucket: CreditBucket;
  pass_competition_id: string | null;
  credits: number;
  ends_at: Date | string | null;
  live: boolean;
}

/** What `key` (the AI wallet, or the organisation) holds in each bucket, and what its ledger still has to expire. One statement, so the figures are of one
 *  moment. Reading is free: under the ledger's lock before a write, with no lock for a screen. */
export async function creditHoldings<L extends CreditLedger>(exec: postgres.ISql, ledger: L, key: string): Promise<CreditHoldings<L>> {
  const rows = await exec<HoldingRow[]>`
    select l.bucket, l.pass_competition_id, sum(l.delta)::int as credits,
           ${passEndsAtSql(exec)} as ends_at, coalesce(${passLiveSql(exec)}, false) as live
      from ${ledger === "ai" ? exec`ai_credit_ledger` : exec`org_stream_credits`} l
      left join competition_passes cp on cp.competition_id = l.pass_competition_id
     where ${ledger === "ai" ? exec`l.wallet_id = ${key}` : exec`l.org_id = ${key}`}
     group by l.bucket, l.pass_competition_id, cp.competition_id`;
  return holdingsOf(ledger, rows);
}

function holdingsOf<L extends CreditLedger>(ledger: L, rows: readonly HoldingRow[]): CreditHoldings<L> {
  const held = (bucket: CreditBucket) => rows.find((r) => r.bucket === bucket)?.credits ?? 0;
  const all = rows
    .filter((r) => r.bucket === "pass" && r.credits > 0)
    .map((r) => ({ competitionId: r.pass_competition_id!, credits: r.credits, live: r.live, endsAt: new Date(r.ends_at ?? 0) }))
    .sort((a, b) => a.endsAt.getTime() - b.endsAt.getTime() || (a.competitionId < b.competitionId ? -1 : 1));
  const passes = all.filter((p) => p.live).map(({ competitionId, credits, endsAt }) => ({ competitionId, credits, endsAt }));
  const ended = all.filter((p) => !p.live).map(({ competitionId, credits }) => ({ competitionId, credits }));
  const plan = held(PLAN_BUCKET[ledger]);
  const pack = held("pack");
  const pass = passes.reduce((n, p) => n + p.credits, 0);
  return { ledger, plan, passes, pass, pack, total: plan + pass + pack, ended };
}

/** The instant this month's credits of the plan are lost: the end of the UTC month of `now`. */
export const monthEndsAt = (now: Date) => Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 1);

/** Which buckets `credits` come from: the soonest to be lost first, the plan's own on a tie, what was bought last. Null when the holdings cannot
 *  cover it, so a caller never takes part of a price. */
export function planSpend<L extends CreditLedger>(h: CreditHoldings<L>, credits: number, now: Date): BucketSlice<L>[] | null {
  if (credits > h.total) return null;
  const lost = [
    { at: monthEndsAt(now), slice: { bucket: PLAN_BUCKET[h.ledger] as CreditBucket<L>, passCompetitionId: null, credits: h.plan } },
    ...h.passes.map((p) => ({ at: p.endsAt.getTime(), slice: { bucket: "pass" as const, passCompetitionId: p.competitionId, credits: p.credits } })),
  ].sort((a, b) => a.at - b.at); // stable: the plan's is listed first, so a tie is its
  const order: BucketSlice<L>[] = [...lost.map((l) => l.slice), { bucket: "pack", passCompetitionId: null, credits: h.pack }];
  const out: BucketSlice<L>[] = [];
  let left = credits;
  for (const s of order) {
    const take = Math.min(left, Math.max(0, s.credits));
    if (take === 0) continue;
    out.push({ ...s, credits: take });
    left -= take;
  }
  return out;
}

/** The catalogue rows whose pass cell is what a pass grants. The keys say "monthly" because they were written for subscriptions; for a pass the
 *  same cell is paid out ONCE, when it is bought. */
const GRANT = {
  ai: { feature: "ai.credits.monthly", word: "AI", code: "pass_ai_credits_unread" },
  seazn: { feature: "streaming.credits.monthly", word: "Seazn", code: "pass_seazn_credits_unread" },
} as const;

/** The rows above by name: what a pass gives once and a plan gives every month, so the two figures are not the same kind of thing. */
export const PASS_GRANT_FEATURES: ReadonlySet<string> = new Set(Object.values(GRANT).map((g) => g.feature));

/** A pass was bought and the row that says how many credits it grants cannot be read: no row, a NULL (unlimited), or a figure that is not a
 *  positive whole number. Thrown by NAME so a paid pass is never fulfilled with zero credits and nobody told: on the checkout webhook it is a
 *  5xx, so Stripe retries and the same payment heals once the row is fixed; the pass row is already written by then, so the buyer's entitlement
 *  is not withheld. A 500 because the cause is the catalogue, never the buyer. Its message names no organisation, competition or payment (those
 *  go to the server log, which is how staff hear). */
export class PassCreditsUnreadError extends HttpError {
  constructor(ledger: CreditLedger, passKey: string) {
    const { feature, word, code } = GRANT[ledger];
    super(500, `The ${word} credits for the ${passKey} pass cannot be read from ${feature}.`, code);
  }
}

/** The credits a pass of this rung grants on `ledger`, read from the catalogue at the moment of purchase. Refuses by name (above), after logging
 *  what staff need to find the row. */
export async function passCreditsFor(ledger: CreditLedger, passKey: PassKey, where: Record<string, unknown>): Promise<number> {
  const { feature, word, code } = GRANT[ledger];
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements where plan_key = ${passKey} and feature_key = ${feature}`;
  const read = row?.int_value ?? null;
  if (read === null || read <= 0) {
    log.error(
      { ...where, passKey, featureKey: feature, read },
      `${code}: the pass's ${word}-credit row cannot be read; the purchase was recorded and the credits were NOT granted`,
    );
    throw new PassCreditsUnreadError(ledger, passKey);
  }
  return read;
}

/** Can a credit that was spent from this competition's pass at `spentAt` go back into it, and until when does it last there? Only into the pass it
 *  came from: that pass is live, and it is not one that was bought after the spend (the competition's earlier pass was refunded). Null: it cannot.
 *  `spentAt` is the ledger row's `created_at::text`: a JS date would round the moment. */
export async function passHoldsUntil(exec: postgres.ISql, competitionId: string, spentAt: string): Promise<Date | null> {
  const [row] = await exec<{ ends_at: Date | string }[]>`
    select ${passEndsAtSql(exec)} as ends_at from competition_passes cp
     where cp.competition_id = ${competitionId} and ${passLiveSql(exec)} and cp.purchased_at <= ${spentAt}::timestamptz`;
  return row ? new Date(row.ends_at) : null;
}
