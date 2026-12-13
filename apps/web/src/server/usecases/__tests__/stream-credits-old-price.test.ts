// Credits bought at the old price stay spendable (design 2026-12-06 §6: "Credits bought at the old price stay valid").
//
// A match credit carries no price. The ledger holds a COUNT (`delta`), granted from the checkout's own `credits` snapshot (or,
// when a session has none, the catalogue's credit count for the pack): never an amount the pack table could re-price. So when the
// table moved to the 2026-12-06 prices, a pack paid for at the superseded amount (set 2026-11-16, final 2026-11-17) had to keep
// every credit it granted, spend it the same way, and be refundable by count.
//
// Driven through the REAL webhook (`runEvent` -> `handleCheckoutCompleted` -> `fulfilStreamCreditsCheckout`), the real ledger
// writers (`consumeForSession`, `recordStreamPackRefund`) and a real session rig. Only Stripe is doubled (no network). The
// amounts are the owner's literals in `lib/__tests__/_owner-prices.ts`, never read back from the pack table.
// Sequence, not just the feature: an old purchase, then a purchase at the new price in the same org, then a spend and a refund
// after both; the empty case (a purchase that grants nothing spends nothing) is `stream-credits-webhook.test.ts`.
// Real Postgres required; skipped without DATABASE_URL. Sport: not applicable (a billing ledger).
import { describe, expect, it, vi, afterEach } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { streamRig } from "@/server/relay/__tests__/_session-rig";
import { streamPack } from "@/lib/stream-credit-packs";
import { OWNER_PACK_PRICES, SUPERSEDED_PACK_PRICES, type OwnerPackSize } from "@/lib/__tests__/_owner-prices";
import { runEvent } from "../billing-events";
import { NoCreditsError, consumeForSession, creditBalance, creditBreakdown, recordStreamPackRefund } from "../stream-credits";

// No customer is linked (the sessions carry none), but the module's Stripe client must not reach the network if a path ever asks.
vi.mock("@/lib/stripe", async (importOriginal) => ({
  ...(await importOriginal<typeof import("@/lib/stripe")>()),
  getStripe: () => {
    throw new Error("stream-credits old-price suite makes no Stripe calls");
  },
}));

const HAS_DB = !!process.env.DATABASE_URL;

/** A paid `stream_credits` Checkout Session as the webhook receives it. `snapshot: false` leaves out the `credits` metadata, the
 *  state the catalogue fallback exists for. `amount` is what the buyer was charged, in gbp pence. */
function paid(opts: { orgId: string; fixtureId: string; sessionId: string; size: OwnerPackSize; amount: number; snapshot?: boolean }): Stripe.Event {
  const credits = streamPack(opts.size)!.credits;
  return {
    id: `evt_${opts.sessionId}`,
    type: "checkout.session.completed",
    data: {
      object: {
        id: opts.sessionId,
        object: "checkout.session",
        payment_status: "paid",
        currency: "gbp",
        amount_total: opts.amount,
        customer: null,
        payment_intent: `pi_${opts.sessionId}`,
        metadata: {
          kind: "stream_credits",
          org_id: opts.orgId,
          fixture_id: opts.fixtureId,
          pack: String(opts.size),
          ...(opts.snapshot === false ? {} : { credits: String(credits) }),
        },
      },
    },
  } as unknown as Stripe.Event;
}

const sid = (tag: string) => `cs_test_oldprice_${tag}_${randomUUID().slice(0, 8)}`;

const purchaseRows = (orgId: string) =>
  sql<{ delta: number; amount_minor: number | null; bucket: string; pack_key: string | null }[]>`
    select delta, amount_minor, bucket, pack_key from org_stream_credits
     where org_id = ${orgId} and reason = 'purchase' order by created_at`;

afterEach(() => vi.restoreAllMocks());

describe.skipIf(!HAS_DB)("credits bought at the old price stay spendable", () => {
  it("a 1-pack paid at the superseded price grants its credit, which spends once; the next match is refused (the empty ledger)", async () => {
    const r = await streamRig({ fixtures: 2 });
    const oldPrice = SUPERSEDED_PACK_PRICES[1].gbp;
    expect(oldPrice, "the fixture really is a price the table no longer charges").not.toBe(OWNER_PACK_PRICES[1].gbp);
    expect(await runEvent(paid({ orgId: r.orgId, fixtureId: r.fixtureIds[0]!, sessionId: sid("one"), size: 1, amount: oldPrice }))).toBe(true);
    expect(await creditBalance(sql, r.orgId)).toBe(streamPack(1)!.credits);

    const first = await r.session(r.fixtureIds[0]!);
    const spent = await sql.begin((tx) => consumeForSession(tx, { orgId: r.orgId, fixtureId: r.fixtureIds[0]!, sessionId: first }));
    expect(spent).toMatchObject({ consumed: true, balance: 0 });
    // The positive pair of the refusal: the credit WAS spendable, and with it gone a second match is refused 402.
    const second = await r.session(r.fixtureIds[1]!);
    const refused = await sql
      .begin((tx) => consumeForSession(tx, { orgId: r.orgId, fixtureId: r.fixtureIds[1]!, sessionId: second }))
      .then(() => null, (e: unknown) => e);
    expect(refused).toBeInstanceOf(NoCreditsError);
    expect(refused).toMatchObject({ status: 402, code: "no_credits" });
  });

  it("an old 5-pack and a new 5-pack in one organisation add up as one bought balance, and a match spends from it; each row keeps what was paid", async () => {
    const r = await streamRig({ fixtures: 2 });
    const oldPaid = SUPERSEDED_PACK_PRICES[5].gbp;
    const newPaid = OWNER_PACK_PRICES[5].gbp;
    expect(oldPaid).not.toBe(newPaid);
    const credits = streamPack(5)!.credits;
    expect(await runEvent(paid({ orgId: r.orgId, fixtureId: r.fixtureIds[0]!, sessionId: sid("old5"), size: 5, amount: oldPaid }))).toBe(true);
    expect(await creditBalance(sql, r.orgId)).toBe(credits);
    // The table has moved on; a purchase at the new price lands in the same wallet.
    expect(await runEvent(paid({ orgId: r.orgId, fixtureId: r.fixtureIds[0]!, sessionId: sid("new5"), size: 5, amount: newPaid }))).toBe(true);
    expect(await creditBalance(sql, r.orgId)).toBe(2 * credits);

    const rows = await purchaseRows(r.orgId);
    expect(rows.map((x) => [x.delta, x.amount_minor, x.bucket, x.pack_key])).toEqual([
      [credits, oldPaid, "pack", streamPack(5)!.lookupKey],
      [credits, newPaid, "pack", streamPack(5)!.lookupKey],
    ]);

    // Two matches spend two credits off the one bought balance, whichever purchase they came from.
    for (const fixtureId of r.fixtureIds) {
      const session = await r.session(fixtureId);
      expect(await sql.begin((tx) => consumeForSession(tx, { orgId: r.orgId, fixtureId, sessionId: session }))).toMatchObject({ consumed: true });
    }
    expect(await creditBalance(sql, r.orgId)).toBe(2 * credits - 2);
    expect((await creditBreakdown(sql, r.orgId)).pack, "all of it is the never-expiring bought bucket").toBe(2 * credits - 2);
  });

  it("a 20-pack paid at the superseded price with no credits snapshot falls back to the catalogue's COUNT, never to anything derived from the amount", async () => {
    const r = await streamRig({ fixtures: 1 });
    const errors = vi.spyOn(log, "error").mockImplementation(() => undefined);
    const oldPaid = SUPERSEDED_PACK_PRICES[20].gbp;
    expect(await runEvent(paid({ orgId: r.orgId, fixtureId: r.fixtureIds[0]!, sessionId: sid("old20"), size: 20, amount: oldPaid, snapshot: false }))).toBe(true);
    expect(await creditBalance(sql, r.orgId)).toBe(streamPack(20)!.credits);
    expect(errors, "the fallback is logged, as it always was").toHaveBeenCalled();
    expect((await purchaseRows(r.orgId)).map((x) => [x.delta, x.amount_minor])).toEqual([[streamPack(20)!.credits, oldPaid]]);
  });

  it("a refund of the old-price charge takes back its credits by COUNT and leaves the new purchase's, after both", async () => {
    const r = await streamRig({ fixtures: 1 });
    const credits = streamPack(5)!.credits;
    const oldSession = sid("refold");
    expect(await runEvent(paid({ orgId: r.orgId, fixtureId: r.fixtureIds[0]!, sessionId: oldSession, size: 5, amount: SUPERSEDED_PACK_PRICES[5].gbp }))).toBe(true);
    expect(await runEvent(paid({ orgId: r.orgId, fixtureId: r.fixtureIds[0]!, sessionId: sid("refnew"), size: 5, amount: OWNER_PACK_PRICES[5].gbp }))).toBe(true);
    expect(await creditBalance(sql, r.orgId)).toBe(2 * credits);

    const refund = await recordStreamPackRefund({ paymentIntentId: `pi_${oldSession}`, via: "refund", reference: "ch_oldprice" });
    expect(refund).toMatchObject({ matched: true, applied: true, clawedBack: credits, purchased: credits, orgId: r.orgId });
    expect(await creditBalance(sql, r.orgId), "the new purchase's credits are untouched").toBe(credits);
    // A second delivery of the same refund writes nothing more.
    expect(await recordStreamPackRefund({ paymentIntentId: `pi_${oldSession}`, via: "refund", reference: "ch_oldprice" })).toMatchObject({ applied: false });
    expect(await creditBalance(sql, r.orgId)).toBe(credits);
  });
});
