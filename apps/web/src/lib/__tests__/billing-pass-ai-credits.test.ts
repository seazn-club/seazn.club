// An Event Pass grants the AI credits its catalogue row states (plan-limits F5, part 2).
//
// The amount is the pass's `ai.credits.monthly` row in `plan_entitlements`, read at the moment of the purchase, on the one writer
// every pass fulfilment funnels through (`recordPassPurchase`: the checkout webhook, the buyer's return render, an admin replay of
// the webhook event, a promotion-code pass with no payment intent, a pass bought by an organisation in a billing group). A pass is
// not a subscription, so "monthly" in the key's name is wrong for it: the credits are granted once, when the pass is bought.
//
// Expected amounts come from a direct SQL read of the row, never from a constant in the code under test; the
// one literal in this file is the design's own number, labelled as such. The cases that need a figure other than the live one use a
// TEMPORARY pass rung (its own `plans` row and its own entitlement row), so no shared catalogue row is ever edited under a parallel
// suite and the amounts can be set to anything.
//
// The sequence, not just the feature: buy -> replay on either door -> change the figure -> replay -> refund; a duplicate second
// charge; a pass with no payment intent; a row that cannot be read, then fixed, then retried; the retired L rung, which has no row.
//
// Mutant killers (task-F5-report.md, part 2):
//   m1 the grant reads a constant again                      -> "the webhook grants exactly the catalogue row" and the temp-rung cases
//   m2 the grant ignores the rung (always `event_pass`)      -> "a rung with its own row grants ITS row"
//   m3 the unread-row guard deleted (missing row)            -> "a pass whose row cannot be read is refused by name ..."
//   m4 the replay pre-check deleted                          -> "a replay after the row became unreadable"
//   m5 the claw-back reads the catalogue, not the ledger     -> "a refund after the figure changed takes back what that purchase granted"
//   m6 the L rung reads the catalogue                        -> "the retired L rung keeps its constant"
//
// Real Postgres required; skipped without DATABASE_URL.
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

const stripeMock = vi.hoisted(() => {
  const retrieve = vi.fn();
  return {
    retrieve,
    stripe: {
      // Throws on purpose: see `passSession` below. The rung guard reads this as "the line items cannot be read" and mints unverified.
      checkout: {
        sessions: {
          retrieve,
          listLineItems: vi.fn(async () => {
            throw new Error("this suite builds sessions with no line items");
          }),
        },
      },
      refunds: { create: vi.fn(async () => ({ id: "re_test" })) },
      paymentMethods: { list: vi.fn(async () => ({ data: [] })) },
      paymentIntents: { retrieve: vi.fn(async () => ({ metadata: {} })) },
      charges: { retrieve: vi.fn(async () => ({ customer: null })) },
    },
  };
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

import { sql } from "@/lib/db";
import { reconcilePassCheckout, recordPassPurchase } from "@/lib/billing";
import { recordPackPurchase, walletIdFor } from "@/lib/credits";
import type { PassKey, RetiredPassKey } from "@/lib/currency";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { creditBalance } from "@/server/usecases/stream-credits";
import { seedPassBuyer } from "./_pass-buyer";
import { log } from "@/server/logger";

const HAS_DB = !!process.env.DATABASE_URL;
const uniq = () => randomUUID().slice(0, 8);
const FEATURE = "ai.credits.monthly";
const UNREAD = "pass_ai_credits_unread";

/** The catalogue's cell for a plan key: `undefined` for no row, `{ int }` (NULL included) for a row. */
async function cellOf(planKey: string): Promise<{ int: number | null } | undefined> {
  const [row] = await sql<{ int_value: number | null }[]>`
    select int_value from plan_entitlements where plan_key = ${planKey} and feature_key = ${FEATURE}`;
  return row ? { int: row.int_value } : undefined;
}
async function rowInt(planKey: string): Promise<number> {
  const cell = await cellOf(planKey);
  if (cell?.int == null) throw new Error(`premise: no readable ${FEATURE} row for ${planKey}`);
  return cell.int;
}

/** A temporary pass rung: its own `plans` row, and (optionally) its own AI-credit row. `cell` is `"none"` for no row at all. Torn
 *  down in `finally`, the pass rows first (`competition_passes.pass_key` references `plans`). */
async function withTempRung(
  cell: number | null | "none",
  run: (rung: { key: PassKey; setCell: (v: number | null) => Promise<void> }) => Promise<void>,
): Promise<void> {
  const key = `tmp_pass_${uniq()}`;
  await sql`insert into plans (key, name) values (${key}, ${"Temp " + key})`;
  const setCell = async (v: number | null) => {
    await sql`
      insert into plan_entitlements (plan_key, feature_key, int_value) values (${key}, ${FEATURE}, ${v})
      on conflict (plan_key, feature_key) do update set int_value = excluded.int_value`;
  };
  try {
    if (cell !== "none") await setCell(cell);
    await run({ key: key as PassKey, setCell });
  } finally {
    await sql`delete from competition_passes where pass_key = ${key}`;
    await sql`delete from plan_entitlements where plan_key = ${key}`;
    await sql`delete from plans where key = ${key}`;
  }
}

/** A paid pass checkout session with NO line items. The rung guard (`passSessionRungMatchesPrice`) compares a session's price with the
 *  GLOBAL `plans.stripe_price_id_onetime` row, which other test files stub and restore while they run in parallel workers. A session
 *  built from that row, then judged against it a few statements later, straddles a sibling's stub or restore and is refused
 *  (`reconcilePassCheckout` answers false, nothing is granted). So this file reads the row nowhere: a session carries no line items,
 *  `listLineItems` throws, and the guard takes its documented "cannot read the line items" branch and mints unverified. The guard's own
 *  verdicts are pinned where the price writes live: pass-checkout-plan-gate.test.ts, "Event Pass mint refuses a rung/price desync". */
async function passSession(
  orgId: string,
  compId: string,
  // A key the old app wrote is a legitimate claim in a session opened before the change, so the retired rung is allowed here.
  passKey: PassKey | RetiredPassKey,
  over?: { payment_intent?: string | null; payment_status?: string },
): Promise<Stripe.Checkout.Session> {
  return {
    id: "cs_ai_pass_" + uniq(),
    metadata: { org_id: orgId, competition_id: compId, pass_key: passKey },
    payment_status: over?.payment_status ?? "paid",
    payment_intent: over && "payment_intent" in over ? over.payment_intent : "pi_ai_pass_" + uniq(),
    customer: "cus_ai_pass_" + uniq(),
    currency: "gbp",
  } as unknown as Stripe.Checkout.Session;
}

const completed = (session: Stripe.Checkout.Session) =>
  ({ id: "evt_" + uniq(), type: "checkout.session.completed", data: { object: session } }) as unknown as Stripe.Event;

const refunded = (intent: string) =>
  ({
    id: "evt_" + uniq(),
    type: "charge.refunded",
    data: { object: { id: "ch_" + uniq(), refunded: true, amount_refunded: 2900, payment_intent: intent, metadata: {} } },
  }) as unknown as Stripe.Event;

const disputeClosed = (intent: string, status: Stripe.Dispute["status"]) =>
  ({
    id: "evt_" + uniq(),
    type: "charge.dispute.closed",
    data: { object: { id: "dp_" + uniq(), payment_intent: intent, status, amount: 2900, currency: "gbp" } },
  }) as unknown as Stripe.Event;

interface LedgerRow { source: string; bucket: string; delta: number; ref: string | null; idempotency_key: string | null }
/** The pass's rows in the org's AI wallet (the grant and the claw-back), oldest first. */
async function passRows(orgId: string): Promise<LedgerRow[]> {
  const walletId = await walletIdFor(orgId);
  return sql<LedgerRow[]>`
    select source, bucket, delta, ref, idempotency_key from ai_credit_ledger
     where wallet_id = ${walletId} and source in ('pass_grant', 'refund') order by created_at, balance_after desc`;
}
const walletTotal = async (orgId: string): Promise<number> => {
  const [row] = await sql<{ n: string }[]>`
    select coalesce(sum(delta), 0)::text as n from ai_credit_ledger where wallet_id = ${await walletIdFor(orgId)}`;
  return Number(row!.n);
};
async function passRowFor(compId: string) {
  const [row] = await sql<{ stripe_payment_intent: string | null; pass_key: string }[]>`
    select stripe_payment_intent, pass_key from competition_passes where competition_id = ${compId}`;
  return row;
}

beforeEach(() => {
  stripeMock.retrieve.mockReset();
});

afterAll(async () => {
  if (!HAS_DB) return;
  const globalForDb = globalThis as { _sql?: { end(): Promise<void> } };
  const client = globalForDb._sql;
  globalForDb._sql = undefined;
  await client?.end();
});

describe.skipIf(!HAS_DB)("an Event Pass grants the AI credits its catalogue row states, once, when it is bought", () => {
  it("design §2: the Event Pass row reads 10, and it is a row (the one literal in this file)", async () => {
    expect(await cellOf("event_pass")).toEqual({ int: 10 });
  });

  it("the webhook grants exactly the catalogue row: one pass_grant row in the never-expiring pack bucket, keyed on the payment", async () => {
    const want = await rowInt("event_pass");
    const { orgId, compId } = await seedPassBuyer();
    const session = await passSession(orgId, compId, "event_pass");
    await processStripeEvent(completed(session));

    const intent = session.payment_intent as string;
    expect(await passRows(orgId)).toEqual([
      { source: "pass_grant", bucket: "pack", delta: want, ref: intent, idempotency_key: `pass_grant:${intent}` },
    ]);
    expect(await walletTotal(orgId)).toBe(want);
  });

  it("the return page grants the same amount, and a second call on either door adds nothing — webhook, return, webhook, return", async () => {
    const want = await rowInt("event_pass");
    const { orgId, compId } = await seedPassBuyer();
    const session = await passSession(orgId, compId, "event_pass");
    stripeMock.retrieve.mockResolvedValue(session);

    expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);
    expect(await walletTotal(orgId), "the return page alone granted the row").toBe(want);
    await processStripeEvent(completed(session));
    await processStripeEvent(completed(session));
    expect(await reconcilePassCheckout(orgId, session.id)).toBe(true);

    expect(await walletTotal(orgId)).toBe(want);
    expect((await passRows(orgId)).filter((r) => r.source === "pass_grant")).toHaveLength(1);
  });

  it("a promotion-code pass with no payment intent is keyed on its competition and grants once", async () => {
    const want = await rowInt("event_pass");
    const { orgId, compId } = await seedPassBuyer();
    const session = await passSession(orgId, compId, "event_pass", { payment_intent: null, payment_status: "no_payment_required" });
    await processStripeEvent(completed(session));
    await processStripeEvent(completed(session));
    expect(await passRows(orgId)).toEqual([
      { source: "pass_grant", bucket: "pack", delta: want, ref: compId, idempotency_key: `pass_grant:${compId}` },
    ]);
  });

  it("a pass bought by an organisation in a billing group credits the group's wallet", async () => {
    const want = await rowInt("event_pass");
    const { orgId, compId } = await seedPassBuyer();
    const [{ wallet }] = await sql<{ wallet: string }[]>`
      select subscription_id::text as wallet from organizations where id = ${orgId}`;
    expect(wallet, "premise: the organisation sits on a billing group, so its wallet is the group's").not.toBe(orgId);
    await processStripeEvent(completed(await passSession(orgId, compId, "event_pass")));
    const [row] = await sql<{ delta: number }[]>`
      select delta from ai_credit_ledger where wallet_id = ${wallet} and source = 'pass_grant'`;
    expect(row?.delta).toBe(want);
  });

  it("a duplicate second charge for the same competition grants nothing", async () => {
    const want = await rowInt("event_pass");
    const { orgId, compId } = await seedPassBuyer();
    await recordPassPurchase({ orgId, competitionId: compId, passKey: "event_pass", paymentIntent: "pi_first_" + uniq() });
    const dup = await recordPassPurchase({ orgId, competitionId: compId, passKey: "event_pass", paymentIntent: "pi_dup_" + uniq() });
    expect(dup.duplicateIntent, "premise: this IS the duplicate arm").not.toBeNull();
    expect(await walletTotal(orgId)).toBe(want);
    expect(await passRows(orgId)).toHaveLength(1);
  });

  it("a rung with its own row grants ITS row, a figure that is neither the live pass's nor any constant", async () => {
    const live = await rowInt("event_pass");
    await withTempRung(live + 3, async ({ key }) => {
      const { orgId, compId } = await seedPassBuyer();
      await recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: "pi_tmp_" + uniq() });
      expect(await walletTotal(orgId)).toBe(live + 3);
    });
  });

  // The claw-back is `min(what the purchase granted, the pack balance)`, so a wallet holding only the pass's credits cannot tell a
  // claw-back that reads the LEDGER from one that reads today's catalogue figure: either way the balance caps it. These cases give the
  // wallet 40 other pack credits first, and move the figure both ways (up and down) after the purchase, so only the granted amount
  // takes exactly the right credits out.
  const OTHER_PACK = 40;

  it("a refund after the figure changed takes back what THAT purchase granted, up or down, and a second refund event takes nothing more", async () => {
    const live = await rowInt("event_pass");
    for (const [why, later] of [
      ["raised", live + 9],
      ["lowered", 2],
    ] as const) {
      await withTempRung(live + 3, async ({ key, setCell }) => {
        const { orgId, compId } = await seedPassBuyer();
        const intent = `pi_tmp_refund_${why}_` + uniq();
        await recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: intent });
        await recordPackPurchase(await walletIdFor(orgId), OTHER_PACK, "pi_other_pack_" + uniq());
        expect(await walletTotal(orgId), `${why}: premise: the purchase granted the row as it stood, beside the other pack`).toBe(live + 3 + OTHER_PACK);

        // The catalogue moves AFTER the purchase, to a figure no purchase ever granted.
        await setCell(later);
        await recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: intent });
        expect(await walletTotal(orgId), `${why}: the replay at the new figure granted nothing`).toBe(live + 3 + OTHER_PACK);

        for (let i = 0; i < 2; i++) await processStripeEvent(refunded(intent));
        expect(await passRowFor(compId), `${why}: the pass itself is revoked`).toBeUndefined();
        expect((await passRows(orgId)).filter((r) => r.source === "refund"), `${why}: one claw-back row, the granted figure`).toEqual([
          { source: "refund", bucket: "pack", delta: -(live + 3), ref: intent, idempotency_key: `pass_refund:${intent}` },
        ]);
        expect(await walletTotal(orgId), `${why}: exactly the granted credits left, the other pack untouched`).toBe(OTHER_PACK);
      });
    }
  });

  it("a lost dispute takes back what the purchase granted at the old figure; a won one takes nothing", async () => {
    const live = await rowInt("event_pass");
    await withTempRung(live + 3, async ({ key, setCell }) => {
      const lost = await seedPassBuyer();
      const won = await seedPassBuyer();
      const lostIntent = "pi_tmp_lost_" + uniq();
      const wonIntent = "pi_tmp_won_" + uniq();
      await recordPassPurchase({ orgId: lost.orgId, competitionId: lost.compId, passKey: key, paymentIntent: lostIntent });
      await recordPassPurchase({ orgId: won.orgId, competitionId: won.compId, passKey: key, paymentIntent: wonIntent });
      for (const { orgId } of [lost, won]) await recordPackPurchase(await walletIdFor(orgId), OTHER_PACK, "pi_other_pack_" + uniq());
      await setCell(live + 9);

      await processStripeEvent(disputeClosed(wonIntent, "won"));
      expect(await walletTotal(won.orgId), "a won dispute takes nothing").toBe(live + 3 + OTHER_PACK);
      await processStripeEvent(disputeClosed(lostIntent, "lost"));
      expect(await walletTotal(lost.orgId), "a lost dispute takes back the granted figure, whatever the row says now").toBe(OTHER_PACK);
    });
  });

  it("a session opened for the retired larger rung is fulfilled as the one pass: it credits that pass's catalogue row, and a refund takes it back", async () => {
    const { orgId, compId } = await seedPassBuyer();
    const session = await passSession(orgId, compId, "event_pass_l");
    await processStripeEvent(completed(session));
    const intent = session.payment_intent as string;
    // The figure is the one pass's row, read from the table: the buyer is given what the pass they now hold grants.
    const row = await rowInt("event_pass");
    expect(row, "premise: the pass has an AI-credit row to read").toBeGreaterThan(0);
    expect(await passRows(orgId)).toEqual([
      { source: "pass_grant", bucket: "pack", delta: row, ref: intent, idempotency_key: `pass_grant:${intent}` },
    ]);
    expect((await sql<{ pass_key: string }[]>`select pass_key from competition_passes where competition_id = ${compId}`)[0]?.pass_key).toBe(
      "event_pass",
    );

    await processStripeEvent(refunded(intent));
    expect(await walletTotal(orgId)).toBe(0);
  });
});

describe.skipIf(!HAS_DB)("a pass whose AI-credit row cannot be read is refused by name, never fulfilled with zero credits", () => {
  const UNREADABLE: { name: string; cell: number | null | "none" }[] = [
    { name: "no row at all", cell: "none" },
    { name: "a NULL row", cell: null },
    { name: "a row of 0", cell: 0 },
    { name: "a negative row", cell: -4 },
  ];

  for (const c of UNREADABLE) {
    it(`${c.name}: the purchase fails by name, the pass is live, no credit row is written, and fixing the row then replaying the same payment heals it once`, async () => {
      await withTempRung(c.cell, async ({ key, setCell }) => {
        const { orgId, compId } = await seedPassBuyer();
        const intent = "pi_tmp_unread_" + uniq();
        const buy = () => recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: intent });
        const errorLog = vi.spyOn(log, "error");

        const err = await buy().then(() => null, (e: unknown) => e as Error & { code?: string; status?: number });
        expect(err, "a paid pass was fulfilled with no credits and no refusal").not.toBeNull();
        expect(err!.code).toBe(UNREAD);
        expect(err!.message, "the refusal names the rung and the row").toContain(key);
        expect(err!.message).toContain(FEATURE);
        expect(err!.status, "a webhook answers 5xx on it, so Stripe retries").toBe(500);
        expect(await passRows(orgId), "no credit row for a grant that was refused").toEqual([]);
        expect(await passRowFor(compId), "the buyer's pass is live: the credits are owed, the entitlement is not withheld").toMatchObject({
          stripe_payment_intent: intent,
        });
        expect(errorLog, "staff are told: the detail goes to the server log").toHaveBeenCalledWith(
          expect.objectContaining({ passKey: key, featureKey: FEATURE, read: c.cell === "none" ? null : c.cell }),
          expect.stringContaining(UNREAD),
        );
        errorLog.mockRestore();

        // The catalogue is fixed; Stripe's retry is the same payment arriving again.
        await setCell(11);
        await buy();
        expect(await passRows(orgId)).toEqual([
          { source: "pass_grant", bucket: "pack", delta: 11, ref: intent, idempotency_key: `pass_grant:${intent}` },
        ]);
        await buy();
        expect(await walletTotal(orgId), "a further replay adds nothing").toBe(11);
      });
    });
  }

  // The two one-time grants of a pass are independent: a refusal of the AI grant (its row is broken) must never withhold the Seazn
  // (match) credits the same payment also owes, and the retry that heals the AI grant must not grant the Seazn credits a second time.
  it("an unreadable AI row does not withhold the readable Seazn credits, and the healing retry grants the Seazn credits once only", async () => {
    await withTempRung("none", async ({ key, setCell }) => {
      const STREAM = 3;
      await sql`insert into plan_entitlements (plan_key, feature_key, int_value) values (${key}, 'streaming.credits.monthly', ${STREAM})`;
      const { orgId, compId } = await seedPassBuyer();
      const intent = "pi_tmp_both_" + uniq();
      const buy = () => recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: intent });
      const streamRows = async () => {
        const rows = await sql<{ delta: number }[]>`
          select delta from org_stream_credits where idempotency_key = ${"stream-pass:" + intent}`;
        return rows.map((r) => r.delta);
      };

      const err = await buy().then(() => null, (e: unknown) => e as Error & { code?: string });
      expect(err, "the AI refusal still reaches the caller, so the webhook answers 5xx and Stripe retries").not.toBeNull();
      expect(err!.code).toBe(UNREAD);
      expect(await passRowFor(compId), "the pass is live").toMatchObject({ stripe_payment_intent: intent });
      expect(await passRows(orgId), "no AI credits were written").toEqual([]);
      expect(await streamRows(), "the readable Seazn credits were granted despite the AI refusal").toEqual([STREAM]);
      expect(await creditBalance(sql, orgId)).toBe(STREAM);

      // The AI row is fixed; Stripe's retry is the same payment arriving again.
      await setCell(11);
      await buy();
      expect(await passRows(orgId), "the AI credits arrive on the retry").toEqual([
        { source: "pass_grant", bucket: "pack", delta: 11, ref: intent, idempotency_key: `pass_grant:${intent}` },
      ]);
      expect(await streamRows(), "the Seazn credits are unchanged: granted once, not twice").toEqual([STREAM]);
      expect(await creditBalance(sql, orgId)).toBe(STREAM);

      await buy();
      expect(await walletTotal(orgId), "a further replay adds no AI credits").toBe(11);
      expect(await streamRows(), "and no Seazn credits").toEqual([STREAM]);
    });
  });

  it("the other way round: a refused Seazn grant (a negative streaming figure) does not withhold the readable AI credits, and the error still reaches the caller", async () => {
    await withTempRung(11, async ({ key }) => {
      await sql`insert into plan_entitlements (plan_key, feature_key, int_value) values (${key}, 'streaming.credits.monthly', ${-2})`;
      const { orgId, compId } = await seedPassBuyer();
      const intent = "pi_tmp_stream_refused_" + uniq();
      const err = await recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: intent }).then(
        () => null,
        (e: unknown) => e as Error,
      );
      expect(err, "the Seazn refusal reaches the caller, so the webhook answers 5xx and Stripe retries").not.toBeNull();
      expect(await passRowFor(compId), "the pass is live").toMatchObject({ stripe_payment_intent: intent });
      expect(await passRows(orgId), "the AI credits were granted despite the Seazn refusal").toEqual([
        { source: "pass_grant", bucket: "pack", delta: 11, ref: intent, idempotency_key: `pass_grant:${intent}` },
      ]);
      expect(await creditBalance(sql, orgId), "no Seazn credits for a refused figure").toBe(0);
    });
  });

  // F5 m1 (plan-limits PR 1 gate fix): both grants refusing used to raise the first error and DROP the second without a trace, so a
  // second broken row was found only after the first was fixed and the retry failed again. The second is logged now; the first is
  // still the one raised (the webhook answers 5xx either way).
  it("both grants refusing: the first failure is raised and the second is logged, and a single failure logs no 'also failed' line", async () => {
    const ALSO = "also failed";
    const alsoFailed = (spy: { mock: { calls: unknown[][] } }) => spy.mock.calls.filter((c) => typeof c[1] === "string" && c[1].includes(ALSO));
    await withTempRung("none", async ({ key }) => {
      // The AI row is missing (refused by name) AND the streaming figure is negative (refused by the Seazn grant).
      await sql`insert into plan_entitlements (plan_key, feature_key, int_value) values (${key}, 'streaming.credits.monthly', ${-2})`;
      const { orgId, compId } = await seedPassBuyer();
      const intent = "pi_tmp_both_refused_" + uniq();
      const errorLog = vi.spyOn(log, "error");
      try {
        const err = await recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: intent }).then(
          () => null,
          (e: unknown) => e as Error & { code?: string },
        );
        expect(err, "the purchase still fails").not.toBeNull();
        expect(err!.code, "the FIRST failure (the AI grant runs first) is the one raised").toBe(UNREAD);
        const second = alsoFailed(errorLog);
        expect(second.length, "the second failure is logged once").toBe(1);
        expect(second[0]![0], "with the error itself, the organisation and the pass").toMatchObject({ orgId, passKey: key });
        const logged = (second[0]![0] as { err: unknown }).err;
        expect(logged, "the logged error is the Seazn grant's, not the one raised").toBeInstanceOf(Error);
        expect(logged).not.toBe(err);
        expect((logged as Error).message, "and it is not the AI refusal said twice").not.toContain(UNREAD);
      } finally {
        errorLog.mockRestore();
      }
    });
    // One failure only: the AI row is missing, the Seazn credits are fine. Nothing "also failed".
    await withTempRung("none", async ({ key }) => {
      await sql`insert into plan_entitlements (plan_key, feature_key, int_value) values (${key}, 'streaming.credits.monthly', ${3})`;
      const { orgId, compId } = await seedPassBuyer();
      const errorLog = vi.spyOn(log, "error");
      try {
        const err = await recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: "pi_tmp_one_refused_" + uniq() }).then(
          () => null,
          (e: unknown) => e as Error & { code?: string },
        );
        expect(err!.code).toBe(UNREAD);
        expect(errorLog.mock.calls.length, "anti-vacuity: the AI refusal itself was logged").toBeGreaterThan(0);
        expect(alsoFailed(errorLog), "a single failure logs no 'also failed' line").toEqual([]);
      } finally {
        errorLog.mockRestore();
      }
    });
  });

  it("a replay after the row became unreadable grants nothing and does not throw: a grant already made needs no figure", async () => {
    await withTempRung(7, async ({ key, setCell }) => {
      const { orgId, compId } = await seedPassBuyer();
      const intent = "pi_tmp_replay_" + uniq();
      await recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: intent });
      expect(await walletTotal(orgId), "premise: the grant landed").toBe(7);

      await setCell(null);
      await expect(
        recordPassPurchase({ orgId, competitionId: compId, passKey: key, paymentIntent: intent }),
      ).resolves.toMatchObject({ recorded: false, duplicateIntent: null });
      expect(await walletTotal(orgId)).toBe(7);
    });
  });
});
