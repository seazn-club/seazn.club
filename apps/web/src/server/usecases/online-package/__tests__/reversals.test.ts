// netPackSpendSince's attribution boundary (spec 2026-11-23-online-chess-credits-design.md §7.5), read from the REAL ledger.
//
// The card-refund claw-back (stream-credits.ts `recordStreamPackRefund`) and the settle step (./settle.ts) both ask it "what has
// the pack bought at purchase P spent?", and both used to hand it P's `created_at` as a JS `Date`. The ledger stamps
// MICROSECONDS and a `Date` holds milliseconds, so the boundary was floored: a consume up to 999 µs BEFORE the purchase, in the
// same millisecond, read as spent from it. It reds the `[st]` smoke job about one run in seven (CI 2026-12-01,
// stream-credits-clawback.test.ts "credits spent BEFORE a purchase are not charged against it"). The claw-back's own table
// (stream-credits-clawback.test.ts, "a consume $offset µs from the purchase") proves it through the webhook; this file proves the
// function both callers share, so the settle step is covered by the same boundary and not by luck.
//
// Expected values come from the ruling ("consumption from this purchase's own instant onward is what it has spent", `>=`, the
// conservative direction on a tie), never from reversals.ts. Skipped without DATABASE_URL.
//
// single-sport: Online Chess is boardgame only (online-play.ts `supportsOnlinePlay`), and the ledger is sport-free anyway.
import { afterAll, describe, expect, it } from "vitest";
import { sql, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { netPackSpendSince } from "../reversals";
import { settleReversals } from "../settle";
import { buy, ocOrg, orgLedgerCount, streamSpend, suffix } from "./_oc-rig";

const HAS_DB = !!process.env.DATABASE_URL;

afterAll(async () => {
  if (HAS_DB) await sql.end({ timeout: 2 }).catch(() => undefined);
});

const inTx = <T>(fn: (tx: Tx) => Promise<T>): Promise<T> => sql.begin(fn) as unknown as Promise<T>;

/** The purchase row's id for an intent, and its instant pinned to xxx.500 ms so the sub-millisecond part is the test's own. */
async function pinnedPurchase(intent: string): Promise<string> {
  const rows = await sql<{ id: string }[]>`
    update org_stream_credits
       set created_at = date_trunc('milliseconds', created_at) + interval '500 microseconds'
     where reason = 'purchase' and stripe_payment_intent_id = ${intent}
    returning id`;
  expect(rows, "exactly one purchase row pinned").toHaveLength(1);
  return rows[0]!.id;
}

/** One bought-bucket consume `offsetMicros` µs from the purchase, computed inside Postgres (never through a JS Date). */
async function consumeNear(orgId: string, purchaseId: string, offsetMicros: number): Promise<void> {
  const rows = await sql`
    insert into org_stream_credits (org_id, delta, reason, bucket, balance_after, created_at)
    select ${orgId}, -1, 'consume', 'pack', 100, p.created_at + ${offsetMicros}::int * interval '1 microsecond'
      from org_stream_credits p where p.id = ${purchaseId}`;
  expect(rows.count, `the ${offsetMicros} µs consume was written`).toBe(1);
}

describe.skipIf(!HAS_DB)("netPackSpendSince reads the purchase's own instant to the microsecond", () => {
  // The same table the claw-back's webhook test uses, here against the shared function: spent iff offset >= 0.
  const CASES = [
    { offset: -501, spent: 0 }, // the previous millisecond
    { offset: -400, spent: 0 }, // same millisecond, before: the case a millisecond-floored boundary got wrong
    { offset: -1, spent: 0 }, //   same millisecond, 1 µs before
    { offset: 0, spent: 1 }, //    the exact tie counts as spent
    { offset: 1, spent: 1 },
    { offset: 400, spent: 1 },
  ] as const;

  it("the table straddles the boundary (anti-vacuity)", () => {
    expect(CASES.filter((c) => c.spent === 0).length).toBeGreaterThanOrEqual(2);
    expect(CASES.filter((c) => c.spent === 1).length).toBeGreaterThanOrEqual(2);
  });

  it.each(CASES)("a pack consume $offset µs from the purchase: $spent spent", async ({ offset, spent }) => {
    const o = await ocOrg();
    const purchaseId = await pinnedPurchase(await buy(o.orgId, 5));
    await consumeNear(o.orgId, purchaseId, offset);

    expect(await inTx((tx) => netPackSpendSince(tx, o.orgId, purchaseId))).toBe(spent);
  });

  it("sums the consumes on the far side of the boundary and none before it", async () => {
    const o = await ocOrg();
    const purchaseId = await pinnedPurchase(await buy(o.orgId, 5));
    await streamSpend(o.orgId, 2); // now(): well after the pinned purchase instant, so spent
    await consumeNear(o.orgId, purchaseId, -400); // before: not spent
    await consumeNear(o.orgId, purchaseId, 400); // after: spent

    expect(await inTx((tx) => netPackSpendSince(tx, o.orgId, purchaseId))).toBe(3);
  });

  it("refuses a purchase that is not there, by name, rather than reading it as wholly unspent", async () => {
    const o = await ocOrg();
    const [absent] = await sql<{ id: string }[]>`select gen_random_uuid()::text as id`;
    await buy(o.orgId, 5);
    await streamSpend(o.orgId, 1); // a consume exists, so "nothing spent" would be a wrong answer, not a vacuous one

    const err = await inTx((tx) => netPackSpendSince(tx, o.orgId, absent!.id)).catch((e: unknown) => e);

    expect(err).toBeInstanceOf(HttpError);
    expect((err as HttpError).code).toBe("reversal_purchase_missing");
  });

  it("the settle step refuses a reversal marker whose purchase row is gone, by name, and writes nothing", async () => {
    // "Cannot happen" (a marker is written only by a claw-back that MATCHED a purchase of this org), so it owes a guard that a
    // test reaches: the marker is planted by hand, with an intent no purchase row carries.
    const o = await ocOrg();
    await buy(o.orgId, 5);
    await streamSpend(o.orgId, 1);
    const orphan = `pi_orphan_${suffix()}`;
    await sql`insert into stream_pack_reversals (stripe_payment_intent_id, org_id, purchased) values (${orphan}, ${o.orgId}, 5)`;
    const before = await orgLedgerCount(o.orgId);

    const err = await inTx((tx) => settleReversals(tx, o.orgId)).catch((e: unknown) => e);

    expect((err as HttpError).code).toBe("reversal_purchase_missing");
    // The message names the INTENT: settle's own guard says it. Without it, a null purchase id would fall through to
    // netPackSpendSince's guard, which raises the same code but cannot name an intent, so the two would cover for each other.
    expect((err as HttpError).message).toContain(orphan);
    expect(await orgLedgerCount(o.orgId), "nothing was settled").toBe(before);
  });

  it("refuses another org's purchase row, and a row that is not a purchase", async () => {
    const a = await ocOrg();
    const b = await ocOrg();
    const purchaseOfA = await pinnedPurchase(await buy(a.orgId, 5));
    await streamSpend(a.orgId, 1);
    const [consumeOfA] = await sql<{ id: string }[]>`
      select id from org_stream_credits where org_id = ${a.orgId} and reason = 'consume'`;

    const foreign = await inTx((tx) => netPackSpendSince(tx, b.orgId, purchaseOfA)).catch((e: unknown) => e);
    const notAPurchase = await inTx((tx) => netPackSpendSince(tx, a.orgId, consumeOfA!.id)).catch((e: unknown) => e);

    expect((foreign as HttpError).code, "org B cannot read org A's boundary").toBe("reversal_purchase_missing");
    expect((notAPurchase as HttpError).code, "a consume row is not a boundary").toBe("reversal_purchase_missing");
  });
});
