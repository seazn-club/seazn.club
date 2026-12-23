// The organiser pays Stripe's card fee on an entry paid by card, exactly as Stripe charged it (owner, 2026-12-22):
// registrations/card-fee.ts reads the fee off the charge's balance transaction after a paid checkout and takes it back with a
// partial reversal of the charge's transfer, booked once per charge in registration_card_fee_reversals (V596).
//
// Stripe is mocked here; the live sandbox run is registration-card-fee.live.test.ts. The fee lines below are the ones Stripe stated
// in test mode on this GB platform (2026-12-22): a USD charge of 2500 settled as 1954 GBP with "Stripe processing fees" 82 and
// "Stripe currency conversion fee" 39, transferred as 1954 GBP. The expected reversal is Stripe's own statement, never our sum.
//
// Sport: not applicable (registration payments are sport-agnostic). Real Postgres for the ledger halves; skipped without DATABASE_URL.
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { randomUUID } from "node:crypto";
import type Stripe from "stripe";

const stripeMock = vi.hoisted(() => {
  const intentRetrieve = vi.fn();
  const reversalCreate = vi.fn();
  const reversalList = vi.fn();
  const refundCreate = vi.fn();
  const chargeRetrieve = vi.fn();
  const chargeCreate = vi.fn();
  const checkoutRetrieve = vi.fn();
  return {
    intentRetrieve,
    reversalCreate,
    reversalList,
    refundCreate,
    chargeRetrieve,
    chargeCreate,
    stripe: {
      paymentIntents: { retrieve: intentRetrieve },
      transfers: { createReversal: reversalCreate, listReversals: reversalList, retrieve: vi.fn() },
      refunds: { create: refundCreate },
      charges: { retrieve: chargeRetrieve, create: chargeCreate },
      checkout: { sessions: { retrieve: checkoutRetrieve } },
    },
  };
});
vi.mock("@/lib/stripe", () => ({ getStripe: () => stripeMock.stripe }));

import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { processStripeEvent, runEvent } from "../billing-events";
import { settleRegistrationCardFee, stripeRefund } from "../registrations";
import { recoverDisputedTransfer } from "../dispute-recovery";
import { fakeSession, seedRegistration, stripeRig } from "./_registration-fixtures";

const HAS_DB = !!process.env.DATABASE_URL;

/** Stripe's statement for one charge: the fee lines as Stripe wrote them, and the transfer it made. */
function intentFor(a: {
  pi: string;
  charge: string;
  feeLines: { amount: number; description: string; currency?: string }[];
  btCurrency?: string;
  transferCurrency?: string;
  transferAmount?: number;
  transferReversed?: number;
}): Stripe.PaymentIntent {
  const currency = a.btCurrency ?? "gbp";
  return {
    id: a.pi,
    latest_charge: {
      id: a.charge,
      status: "succeeded",
      balance_transaction: {
        currency,
        fee: a.feeLines.reduce((s, l) => s + l.amount, 0),
        fee_details: a.feeLines.map((l) => ({ amount: l.amount, currency: l.currency ?? currency, description: l.description, type: "stripe_fee", application: null })),
      },
      transfer: {
        id: "tr_" + a.charge,
        currency: a.transferCurrency ?? currency,
        amount: a.transferAmount ?? 1954,
        amount_reversed: a.transferReversed ?? 0,
      },
    },
  } as unknown as Stripe.PaymentIntent;
}

const USD_ON_GBP_LINES = [
  { amount: 82, description: "Stripe processing fees" },
  { amount: 39, description: "Stripe currency conversion fee" },
];

async function ledgerRow(pi: string) {
  const [row] = await sql<{ status: string; fee: number; amount: number; currency: string; reversal_id: string | null; attempts: number; error: string | null }[]>`
    select status, fee, amount, currency, reversal_id, attempts, error from registration_card_fee_reversals where payment_intent_id = ${pi}`;
  return row ?? null;
}

beforeEach(() => {
  for (const f of [stripeMock.intentRetrieve, stripeMock.reversalCreate, stripeMock.reversalList, stripeMock.refundCreate, stripeMock.chargeRetrieve, stripeMock.chargeCreate]) {
    f.mockReset();
  }
  stripeMock.reversalList.mockResolvedValue({ data: [] });
  stripeMock.reversalCreate.mockImplementation(async (_tr: string, params: { amount: number }) => ({ id: "trr_" + randomUUID().slice(0, 8), amount: params.amount }));
});

afterEach(() => {
  vi.restoreAllMocks();
});

afterAll(async () => {
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
});

describe.skipIf(!HAS_DB)("the organiser's card fee after a paid checkout", () => {
  it("takes back exactly Stripe's fee, conversion line included, and a second delivery does nothing", async () => {
    const pi = "pi_cf_" + randomUUID().slice(0, 8);
    const charge = "ch_cf_" + randomUUID().slice(0, 8);
    stripeMock.intentRetrieve.mockResolvedValue(intentFor({ pi, charge, feeLines: USD_ON_GBP_LINES }));
    const session = { ...fakeSession(randomUUID(), 2500), payment_intent: pi } as Stripe.Checkout.Session;

    const first = await settleRegistrationCardFee(session);
    expect(first).toMatchObject({ status: "succeeded", fee: 121, amount: 121, currency: "gbp" });
    expect(stripeMock.reversalCreate).toHaveBeenCalledTimes(1);
    const [transferId, params, opts] = stripeMock.reversalCreate.mock.calls[0]!;
    expect(transferId).toBe("tr_" + charge);
    expect(params).toMatchObject({ amount: 121, metadata: { seazn_card_fee_charge: charge } });
    expect(opts).toEqual({ idempotencyKey: `registration-card-fee:${charge}:0` });
    expect(await ledgerRow(pi)).toMatchObject({ status: "succeeded", fee: 121, amount: 121, currency: "gbp", attempts: 0 });

    // A replayed webhook (Stripe's at-least-once delivery, the stuck-event sweep): the ledger answers, Stripe is not asked again.
    const second = await settleRegistrationCardFee(session);
    expect(second).toEqual(first);
    expect(stripeMock.intentRetrieve).toHaveBeenCalledTimes(1);
    expect(stripeMock.reversalCreate).toHaveBeenCalledTimes(1);
  });

  it("a reversal Stripe refuses is booked failed and thrown, and the retry takes a fresh key", async () => {
    const pi = "pi_cf_" + randomUUID().slice(0, 8);
    const charge = "ch_cf_" + randomUUID().slice(0, 8);
    stripeMock.intentRetrieve.mockResolvedValue(intentFor({ pi, charge, feeLines: [{ amount: 99, description: "Stripe processing fees" }], transferAmount: 2500 }));
    stripeMock.reversalCreate.mockRejectedValueOnce(Object.assign(new Error("Stripe is down"), { statusCode: 500 }));
    const session = { ...fakeSession(randomUUID(), 2500), payment_intent: pi } as Stripe.Checkout.Session;
    const logged = vi.spyOn(log, "error");

    await expect(settleRegistrationCardFee(session)).rejects.toThrow("Stripe is down");
    expect(await ledgerRow(pi)).toMatchObject({ status: "failed", amount: 99, attempts: 1, error: "Stripe is down" });
    expect(logged).toHaveBeenCalled();

    const retried = await settleRegistrationCardFee(session);
    expect(retried).toMatchObject({ status: "succeeded", amount: 99 });
    expect(stripeMock.reversalCreate.mock.calls.map((c) => (c[2] as { idempotencyKey: string }).idempotencyKey)).toEqual([
      `registration-card-fee:${charge}:0`,
      `registration-card-fee:${charge}:1`,
    ]);
    expect(await ledgerRow(pi)).toMatchObject({ status: "succeeded", attempts: 1, error: null });
  });

  it("a reversal Stripe already holds for the charge is adopted: booked under its id, and no second one is made", async () => {
    const pi = "pi_cf_" + randomUUID().slice(0, 8);
    const charge = "ch_cf_" + randomUUID().slice(0, 8);
    const prior = "trr_prior_" + randomUUID().slice(0, 8);
    stripeMock.intentRetrieve.mockResolvedValue(
      intentFor({ pi, charge, feeLines: [{ amount: 99, description: "Stripe processing fees" }], transferAmount: 2500, transferReversed: 99 }),
    );
    // A run that made the reversal and died before booking it. The other row is a refund's own reversal: it is not ours to adopt.
    stripeMock.reversalList.mockResolvedValue({
      data: [
        { id: "trr_refund", amount: 40, metadata: {} },
        { id: prior, amount: 99, metadata: { seazn_card_fee_charge: charge } },
      ],
    });
    const out = await settleRegistrationCardFee({ ...fakeSession(randomUUID(), 2500), payment_intent: pi } as Stripe.Checkout.Session);
    expect(out).toMatchObject({ status: "succeeded", reversalId: prior, fee: 99, amount: 99 });
    expect(stripeMock.reversalCreate).not.toHaveBeenCalled();
    expect(await ledgerRow(pi)).toMatchObject({ status: "succeeded", reversal_id: prior, amount: 99 });
  });

  it("after a refund, only what is left on the transfer is taken: the rest of it, or nothing at all", async () => {
    const cases = [
      { refunded: 2440, expected: { status: "succeeded", fee: 99, amount: 60 } },
      { refunded: 2500, expected: { status: "skipped", fee: 99, amount: 0, reason: "transfer_already_reversed" } },
    ];
    let checked = 0;
    for (const { refunded, expected } of cases) {
      stripeMock.reversalCreate.mockClear();
      const pi = "pi_cf_" + randomUUID().slice(0, 8);
      const charge = "ch_cf_" + randomUUID().slice(0, 8);
      stripeMock.intentRetrieve.mockResolvedValue(
        intentFor({ pi, charge, feeLines: [{ amount: 99, description: "Stripe processing fees" }], transferAmount: 2500, transferReversed: refunded }),
      );
      const out = await settleRegistrationCardFee({ ...fakeSession(randomUUID(), 2500), payment_intent: pi } as Stripe.Checkout.Session);
      expect(out, `${refunded} refunded`).toMatchObject(expected);
      const taken = stripeMock.reversalCreate.mock.calls.map((c) => (c[1] as { amount: number }).amount);
      expect(taken, `${refunded} refunded: what Stripe was asked for`).toEqual(expected.amount ? [expected.amount] : []);
      expect((await ledgerRow(pi))?.amount).toBe(expected.amount);
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a run that died while asking Stripe leaves a pending row, and the next delivery finishes it", async () => {
    const pi = "pi_cf_" + randomUUID().slice(0, 8);
    const charge = "ch_cf_" + randomUUID().slice(0, 8);
    stripeMock.intentRetrieve.mockResolvedValue(intentFor({ pi, charge, feeLines: [{ amount: 99, description: "Stripe processing fees" }], transferAmount: 2500 }));
    await sql`
      insert into registration_card_fee_reversals (charge_id, payment_intent_id, transfer_id, fee, amount, currency, status)
      values (${charge}, ${pi}, ${"tr_" + charge}, 99, 99, 'gbp', 'pending')`;
    const out = await settleRegistrationCardFee({ ...fakeSession(randomUUID(), 2500), payment_intent: pi } as Stripe.Checkout.Session);
    expect(out).toMatchObject({ status: "succeeded", amount: 99 });
    // Same attempt, same key: had Stripe made the reversal, it answers with that one.
    expect(stripeMock.reversalCreate.mock.calls.map((c) => c[2])).toEqual([{ idempotencyKey: `registration-card-fee:${charge}:0` }]);
    expect(await ledgerRow(pi)).toMatchObject({ status: "succeeded", amount: 99, attempts: 0 });
  });

  it("refuses by name when Stripe's fee is not in the transfer's currency, and never reverses", async () => {
    const pi = "pi_cf_" + randomUUID().slice(0, 8);
    const charge = "ch_cf_" + randomUUID().slice(0, 8);
    stripeMock.intentRetrieve.mockResolvedValue(intentFor({ pi, charge, feeLines: USD_ON_GBP_LINES, transferCurrency: "usd" }));
    const session = { ...fakeSession(randomUUID(), 2500), payment_intent: pi } as Stripe.Checkout.Session;
    const logged = vi.spyOn(log, "error");

    const outcome = await settleRegistrationCardFee(session);
    expect(outcome).toMatchObject({ status: "refused", fee: 121, amount: 0 });
    expect(outcome && "reason" in outcome ? outcome.reason : "").toMatch(/^currency_mismatch/);
    expect(stripeMock.reversalCreate).not.toHaveBeenCalled();
    expect(logged.mock.calls.some((c) => String(c[1]).includes("currency_mismatch"))).toBe(true);
    expect(await ledgerRow(pi)).toMatchObject({ status: "refused", amount: 0 });
  });

  it("the webhook confirms the entry and then takes the fee; a failed reversal leaves the entry confirmed and the event for the retry", async () => {
    const { competition, division } = await stripeRig({ feeCents: 2500 });
    let checked = 0;
    for (const reversalFails of [false, true]) {
      const seeded = await seedRegistration(competition.id, division.id, { fee_cents: 2500, currency: "gbp", payment_method: "stripe" });
      const pi = "pi_cf_" + randomUUID().slice(0, 8);
      const charge = "ch_cf_" + randomUUID().slice(0, 8);
      stripeMock.intentRetrieve.mockResolvedValue(intentFor({ pi, charge, feeLines: [{ amount: 99, description: "Stripe processing fees" }], transferAmount: 2500 }));
      if (reversalFails) stripeMock.reversalCreate.mockRejectedValueOnce(new Error("Stripe is down"));
      const session = { ...fakeSession(seeded.registration.id, 2500), payment_intent: pi } as Stripe.Checkout.Session;
      const event = { id: "evt_" + randomUUID().slice(0, 8), type: "checkout.session.completed", data: { object: session } } as unknown as Stripe.Event;

      const run = processStripeEvent(event);
      if (reversalFails) await expect(run).rejects.toThrow("Stripe is down");
      else await run;

      const [reg] = await sql<{ status: string }[]>`select status from registrations where id = ${seeded.registration.id}`;
      expect(reg?.status, `reversal ${reversalFails ? "failed" : "ran"}: the entry is confirmed either way`).toBe("confirmed");
      expect((await ledgerRow(pi))?.status).toBe(reversalFails ? "failed" : "succeeded");
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a payment that clears after checkout (async_payment_succeeded) pays its card fee too, and only then", async () => {
    const { competition, division } = await stripeRig({ feeCents: 2500 });
    const seeded = await seedRegistration(competition.id, division.id, { fee_cents: 2500, currency: "gbp", payment_method: "stripe" });
    const pi = "pi_cf_" + randomUUID().slice(0, 8);
    const charge = "ch_cf_" + randomUUID().slice(0, 8);
    stripeMock.intentRetrieve.mockResolvedValue(intentFor({ pi, charge, feeLines: [{ amount: 99, description: "Stripe processing fees" }], transferAmount: 2500 }));
    const session = { ...fakeSession(seeded.registration.id, 2500), payment_intent: pi } as Stripe.Checkout.Session;
    const deliver = (type: string, payment_status: string) =>
      processStripeEvent({ id: "evt_" + randomUUID().slice(0, 8), type, data: { object: { ...session, payment_status } } } as unknown as Stripe.Event);

    await deliver("checkout.session.completed", "unpaid");
    expect(await ledgerRow(pi), "not paid yet: no fee to take").toBeNull();
    await deliver("checkout.session.async_payment_succeeded", "paid");
    const [reg] = await sql<{ status: string }[]>`select status from registrations where id = ${seeded.registration.id}`;
    expect(reg?.status).toBe("confirmed");
    expect(await ledgerRow(pi)).toMatchObject({ status: "succeeded", fee: 99, amount: 99 });
  });
});

// Stripe not having caught up with a payment is an expected wait, not a fault. The checkout asks for synchronous capture
// (registrations/checkout.ts), so this is the exception: a session opened before that shipped, or Stripe lagging. Asserted by NAME,
// because the webhook route matches the name (it never imports the usecase internals).
describe.skipIf(!HAS_DB)("a payment Stripe has not finished writing", () => {
  it("each missing part (charge, balance transaction, transfer) is the named not-ready error: nothing booked, reversed or logged as an error", async () => {
    const whole = (pi: string, charge: string) => intentFor({ pi, charge, feeLines: [{ amount: 99, description: "Stripe processing fees" }], transferAmount: 2500 });
    const cases: { missing: string; strip: (i: Stripe.PaymentIntent) => void }[] = [
      { missing: "charge", strip: (i) => void (i.latest_charge = null) },
      { missing: "balance transaction", strip: (i) => void ((i.latest_charge as Stripe.Charge).balance_transaction = null) },
      { missing: "transfer", strip: (i) => void ((i.latest_charge as { transfer: unknown }).transfer = null) },
    ];
    const logged = vi.spyOn(log, "error");
    let checked = 0;
    for (const { missing, strip } of cases) {
      const pi = "pi_cf_" + randomUUID().slice(0, 8);
      const intent = whole(pi, "ch_cf_" + randomUUID().slice(0, 8));
      strip(intent);
      stripeMock.intentRetrieve.mockResolvedValue(intent);
      const session = { ...fakeSession(randomUUID(), 2500), payment_intent: pi } as Stripe.Checkout.Session;
      await expect(settleRegistrationCardFee(session), missing).rejects.toMatchObject({
        name: "CardFeeNotReadyError",
        message: expect.stringContaining(missing),
      });
      expect(await ledgerRow(pi), `${missing}: nothing booked`).toBeNull();
      checked++;
    }
    expect(checked).toBe(3);
    expect(stripeMock.reversalCreate).not.toHaveBeenCalled();
    expect(logged).not.toHaveBeenCalled();
  });

  it("the event stays unprocessed with its lease given back, so Stripe's next delivery runs at once and takes the fee", async () => {
    const { competition, division } = await stripeRig({ feeCents: 2500 });
    const seeded = await seedRegistration(competition.id, division.id, { fee_cents: 2500, currency: "gbp", payment_method: "stripe" });
    const pi = "pi_cf_" + randomUUID().slice(0, 8);
    const charge = "ch_cf_" + randomUUID().slice(0, 8);
    const ready = () => intentFor({ pi, charge, feeLines: [{ amount: 99, description: "Stripe processing fees" }], transferAmount: 2500 });
    const early = ready();
    (early.latest_charge as Stripe.Charge).balance_transaction = null;
    stripeMock.intentRetrieve.mockResolvedValueOnce(early).mockResolvedValue(ready());
    const session = { ...fakeSession(seeded.registration.id, 2500), payment_intent: pi } as Stripe.Checkout.Session;
    const event = { id: "evt_" + randomUUID().slice(0, 12), type: "checkout.session.completed", data: { object: session } } as unknown as Stripe.Event;
    const ledger = async () =>
      (await sql<{ processed_at: Date | null; processing_started_at: Date | null }[]>`
        select processed_at, processing_started_at from billing_events where id = ${event.id}`)[0];
    const entry = async () => (await sql<{ status: string }[]>`select status from registrations where id = ${seeded.registration.id}`)[0]?.status;

    await expect(runEvent(event)).rejects.toMatchObject({ name: "CardFeeNotReadyError" });
    expect(await entry(), "the wait never holds the confirmation back").toBe("confirmed");
    expect(await ledger(), "unprocessed, and free to run again").toEqual({ processed_at: null, processing_started_at: null });

    expect(await runEvent(event), "the redelivery runs inside the ten-minute lease window").toBe(true);
    expect(await ledgerRow(pi)).toMatchObject({ status: "succeeded", amount: 99 });
    expect((await ledger())?.processed_at).not.toBeNull();
    expect(await entry()).toBe("confirmed");
    expect(await runEvent(event), "and a third delivery is a no-op").toBe(false);
    expect(stripeMock.reversalCreate).toHaveBeenCalledTimes(1);
  });
});

// Owner ruling A (2026-12-22): Stripe keeps its fee on a refund, and a refund's reverse_transfer stops at what is left on the
// transfer, so on a full refund (or the last part of one) the platform bears the card fee. No other money path recovers it. On a
// lost dispute the platform bears it too: the recovery leaves out what the card fee step already took.
describe("refunds and lost disputes after the card fee was taken (owner ruling A)", () => {
  it("a refund is one Stripe refund that reverses the transfer and our fee, with nothing added to recover the card fee", async () => {
    stripeMock.refundCreate.mockResolvedValue({ id: "re_1" });
    await stripeRefund("pi_full", 2500);
    expect(stripeMock.refundCreate).toHaveBeenCalledTimes(1);
    expect(stripeMock.refundCreate.mock.calls[0]![0]).toEqual({
      payment_intent: "pi_full",
      amount: 2500,
      reverse_transfer: true,
      refund_application_fee: true,
    });
    expect(stripeMock.reversalCreate).not.toHaveBeenCalled();
    expect(stripeMock.chargeCreate).not.toHaveBeenCalled();
  });

  // The organiser's side of one charge, in Stripe's own movements: the transfer in, our cut out (part of it given back with a refund),
  // and everything reversed off the transfer: the card fee, a refund, the dispute recovery. Ruling A: a lost dispute leaves them where
  // they were without the payment, at 0, and the platform bears the card fee. The recovered figures are worked by hand.
  it("a lost dispute leaves the organiser at exactly 0: what comes back is what they still held after our cut and the card fee", async () => {
    const cases = [
      // 2500 - 75 - 99 = 2326 held.
      { name: "card fee above our cut", cut: 75, fee: 99, refunded: 0, cutBack: 0, disputed: 2500, recovered: 2326, left: 0 },
      // 2500 - 75 - 58 = 2367 held (a UK card).
      { name: "card fee below our cut", cut: 75, fee: 58, refunded: 0, cutBack: 0, disputed: 2500, recovered: 2367, left: 0 },
      // Half the charge disputed: half of the 2326 held comes back, the other half is still theirs.
      { name: "half the charge disputed", cut: 75, fee: 99, refunded: 0, cutBack: 0, disputed: 1250, recovered: 1163, left: 1163 },
      // 1000 refunded first (30 of our cut went back with it, none of the card fee): 2500 - 75 - 99 - 1000 + 30 = 1356 held.
      { name: "part refunded, then the rest disputed", cut: 75, fee: 99, refunded: 1000, cutBack: 30, disputed: 1500, recovered: 1356, left: 0 },
      // No card fee was taken (a sponsor order, or an entry paid before this shipped): 2500 - 75 = 2425, as it always was.
      { name: "no card fee taken", cut: 75, fee: 0, refunded: 0, cutBack: 0, disputed: 2500, recovered: 2425, left: 0 },
    ];
    let checked = 0;
    for (const c of cases) {
      stripeMock.reversalCreate.mockClear();
      stripeMock.chargeRetrieve.mockResolvedValue({
        id: "ch_d",
        amount: 2500,
        amount_refunded: c.refunded,
        application_fee_amount: c.cut,
        transfer: { id: "tr_d", amount: 2500, amount_reversed: c.fee + c.refunded },
      });
      stripeMock.reversalList.mockResolvedValue({
        data: [
          ...(c.refunded ? [{ id: "trr_refund", amount: c.refunded, metadata: {} }] : []),
          ...(c.fee ? [{ id: "trr_fee", amount: c.fee, metadata: { seazn_card_fee_charge: "ch_d" } }] : []),
        ],
      });
      const notes: string[] = [];
      const out = await recoverDisputedTransfer({ id: "dp_1", charge: "ch_d", amount: c.disputed } as unknown as Stripe.Dispute, {
        auditNote: async (type) => {
          notes.push(type);
        },
      });
      expect(out, c.name).toEqual({ recoveredCents: c.recovered, already: false });
      const moved = (stripeMock.reversalCreate.mock.calls[0]![1] as { amount: number }).amount;
      expect(2500 - c.cut + c.cutBack - c.fee - c.refunded - moved, `${c.name}: what the organiser is left with`).toBe(c.left);
      expect(notes, c.name).toEqual(["dispute_recovered"]);
      checked++;
    }
    expect(checked).toBe(5);
  });
});
