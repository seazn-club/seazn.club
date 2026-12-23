// LIVE sandbox probe for the organiser's card fee (owner ruling 2026-12-22) — NOT a unit test.
//
// The question: after a real paid entry, does the webhook path (processStripeEvent -> registrations/card-fee.ts) take back from the
// organiser EXACTLY the fee Stripe charged, in every currency an organiser can charge in, so the platform keeps only its plan cut?
// registration-card-fee.test.ts pins the logic against a mock; only Stripe can say what its balance transaction and transfer hold.
//
// Each row is its own org on its own connected TEST account (organizations_stripe_account_idx is unique, so an account belongs to one
// org): a GBP club on the GB Express fixture, a USD club on a US account, a EUR club on an IE account, paid with a US card and a UK
// card. The REAL mintGroupCheckout opens the session. A Checkout page cannot be paid without a browser, so a PaymentIntent of the
// session's own shape is confirmed with a test card - its amount and currency, and the very payment_intent_data the mint sent Stripe
// (our application fee, the destination, the capture method) - and the session is handed to the webhook as paid with that intent. The expected reversal is read back from Stripe (the charge's balance transaction),
// never computed by us.
//
// Skipped unless BILLING_LIVE=1 with a TEST key and a database (vitest.config.ts drops STRIPE_SECRET_KEY otherwise). Refuses any key
// that is not sk_test, never prints it, and expires every session it opens. Test money moves between test accounts only. Run:
//
//   BILLING_LIVE=1 DATABASE_URL=postgresql://postgres@127.0.0.1:<port>/<db> DATABASE_SSL=disable \
//     npx vitest run --reporter=default src/server/usecases/__tests__/registration-card-fee.live.test.ts
//
// Sport: not applicable (registration payments are sport-agnostic).
import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type Stripe from "stripe";

import { sql } from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { applicationFeeMinor } from "@/lib/fee-rate";
import { generateRefCode } from "@/lib/ref-code";
import { mintGroupCheckout, settleRegistrationCardFee } from "@/server/usecases/registrations";
import { processStripeEvent } from "@/server/usecases/billing-events";
import { recoverDisputedTransfer } from "@/server/usecases/dispute-recovery";
import { asOwner, cartAsWritten, fakeSession, rig, seedOrg, seedRegistration, SETTINGS_BASE } from "./_registration-fixtures";

const LIVE = process.env.BILLING_LIVE === "1" && !!process.env.STRIPE_SECRET_KEY;
const HAS_DB = !!process.env.DATABASE_URL;
const RUN = LIVE && HAS_DB;

/** The connected TEST accounts on this platform: the GB Express fixture, and US and IE accounts made for this probe (2026-12-22). */
const ROWS = [
  { name: "GBP club, GB account, US card", currency: "gbp", account: "acct_1UHl7UPWErpLsPXw", card: "pm_card_visa", fee: 2500 },
  { name: "GBP club, GB account, UK card", currency: "gbp", account: "acct_1UHl7UPWErpLsPXw", card: "pm_card_gb", fee: 2500 },
  { name: "USD club, US account, US card", currency: "usd", account: "acct_1UpbrKAyUtVQjyA5", card: "pm_card_visa", fee: 2500 },
  { name: "EUR club, IE account, US card", currency: "eur", account: "acct_1UpbrUBODmJmCcAr", card: "pm_card_visa", fee: 2500 },
] as const;

const opened: string[] = [];
const table: string[] = [];

beforeAll(() => {
  if (!RUN) return;
  expect((process.env.STRIPE_SECRET_KEY ?? "").startsWith("sk_test"), "refusing to run against a non-test key").toBe(true);
});

afterAll(async () => {
  if (RUN) {
    for (const id of opened) await getStripe().checkout.sessions.expire(id).catch(() => undefined);
    console.log(["CARDFEE-TABLE", ...table].join("\n"));
  }
  if (!HAS_DB) return;
  const g = globalThis as { _sql?: { end(): Promise<void> } };
  const c = g._sql;
  g._sql = undefined;
  await c?.end();
}, 60_000);

/** Our cut as the platform's balance received it (the charge's application fee; `applicationFees.list({ charge })` returns nothing
 *  on this API version, measured 2026-12-23). Measured: it is booked in the CHARGE's currency (75 usd, 75 eur), not converted. */
async function applicationFeeAsBooked(chargeId: string): Promise<{ amount: number; currency: string } | null> {
  for (let i = 0; i < 40; i++) {
    const c = await getStripe().charges.retrieve(chargeId, { expand: ["application_fee.balance_transaction"] });
    const fee = c.application_fee;
    const bt = fee && typeof fee === "object" ? fee.balance_transaction : null;
    if (bt && typeof bt === "object") return { amount: bt.amount, currency: bt.currency };
    await new Promise((r) => setTimeout(r, 3000));
  }
  return null;
}

describe.skipIf(!RUN)("live: the organiser pays Stripe's exact card fee after each payment", () => {
  it.each(ROWS)(
    "$name",
    async (row) => {
      const stripe = getStripe();
      await sql`update organizations set stripe_account_id = null where stripe_account_id = ${row.account}`;
      const { orgId, ownerId } = await seedOrg();
      await sql`
        update organizations set stripe_account_id = ${row.account}, stripe_charges_enabled = true, currency = ${row.currency}
        where id = ${orgId}`;
      const { competition, division } = await rig(asOwner(orgId, ownerId));
      await sql`
        insert into registration_settings (division_id, enabled, entrant_kind, fee_cents, payment_method, approval, allow_free_agents)
        values (${division.id}, true, 'individual', ${row.fee}, 'stripe', 'auto', false)`;
      const seeded = await seedRegistration(
        competition.id,
        division.id,
        { ...SETTINGS_BASE, fee_cents: row.fee, currency: row.currency, payment_method: "stripe" },
        { refCode: generateRefCode(), displayName: `Card fee ${row.currency}` },
      );
      const create = vi.spyOn(stripe.checkout.sessions, "create"); // passes through: it only records what our mint sent
      const url = await mintGroupCheckout(
        seeded.registration.group_id,
        division.id,
        "https://live-probe.test",
        seeded.access_token,
        await cartAsWritten(seeded.registration.group_id, division.id),
      );
      expect(url).toContain("checkout.stripe.com");
      const sent = (create.mock.calls[0]![0] as Stripe.Checkout.SessionCreateParams).payment_intent_data!;
      create.mockRestore();
      const [grp] = await sql<{ checkout_session_id: string }[]>`
        select checkout_session_id from registration_groups where id = ${seeded.registration.group_id}`;
      opened.push(grp!.checkout_session_id);
      const minted = await stripe.checkout.sessions.retrieve(grp!.checkout_session_id);
      expect(minted.metadata?.destination_account).toBe(row.account);
      const cut = applicationFeeMinor(minted.amount_subtotal!, Number(minted.metadata!.fee_bps));

      // The session's own charge, paid with a test card.
      const intent = await stripe.paymentIntents.create({
        amount: minted.amount_total!,
        currency: minted.currency!,
        payment_method_types: ["card"],
        payment_method: row.card,
        confirm: true,
        application_fee_amount: sent.application_fee_amount,
        transfer_data: sent.transfer_data,
        capture_method: sent.capture_method,
        metadata: { ...sent.metadata, live_probe: "registration-card-fee" },
      });
      expect(intent.status).toBe("succeeded");
      const paid = { ...minted, status: "complete", payment_status: "paid", payment_intent: intent.id } as Stripe.Checkout.Session;
      const deliver = (n: number) =>
        processStripeEvent({ id: `evt_probe${n}_${intent.id}`, type: "checkout.session.completed", data: { object: paid } } as unknown as Stripe.Event);

      // Delivered at once, before Stripe has had any time to catch up. The checkout asks for synchronous capture, so the fee and the
      // transfer are there and the FIRST delivery settles. (With Stripe's asynchronous default the same first delivery found neither,
      // on all four rows, for 4-5 s; measured 2026-12-23.)
      const t0 = Date.now();
      const first = await deliver(1).then(
        () => "settled",
        (e: unknown) => (e instanceof Error ? `${e.name}: ${e.message}` : String(e)),
      );
      const firstMs = Date.now() - t0;
      expect(first, "the first delivery finds Stripe's fee").toBe("settled");
      const [reg] = await sql<{ status: string }[]>`select status from registrations where id = ${seeded.registration.id}`;
      expect(reg?.status, "the entry is confirmed").toBe("confirmed");

      // Stripe's own statement of the charge, read independently of card-fee.ts.
      const charge = await stripe.charges.retrieve(intent.latest_charge as string, { expand: ["balance_transaction", "transfer"] });
      const bt = charge.balance_transaction as Stripe.BalanceTransaction;
      const transfer = await stripe.transfers.retrieve((charge.transfer as Stripe.Transfer).id);
      const [ledger] = await sql<{ status: string; fee: number; amount: number; currency: string; reversal_id: string }[]>`
        select status, fee, amount, currency, reversal_id from registration_card_fee_reversals where charge_id = ${charge.id}`;
      expect(ledger, "the card fee is booked").toMatchObject({ status: "succeeded", fee: bt.fee, amount: bt.fee, currency: bt.currency });
      expect(transfer.currency, "the transfer is in the fee's currency").toBe(bt.currency);
      expect(transfer.amount_reversed, "exactly Stripe's fee came back off the transfer").toBe(bt.fee);
      // The platform received the charge, paid Stripe, sent the transfer and took the fee back: what is left is our cut alone.
      expect(transfer.amount, "the transfer carried the whole charge").toBe(bt.amount);
      const platformCut = await applicationFeeAsBooked(charge.id);
      expect(platformCut, "our cut reached the platform").not.toBeNull();
      expect(platformCut!.amount, "our cut is the session's own application fee").toBe(cut);
      // What the organiser keeps, before our cut: the transfer less Stripe's fee. In one currency, also after it.
      const organiserBeforeCut = transfer.amount - transfer.amount_reversed;
      if (platformCut!.currency === transfer.currency) {
        expect(organiserBeforeCut - platformCut!.amount, "the organiser keeps the entry less our cut and Stripe's fee").toBe(
          minted.amount_total! - platformCut!.amount - bt.fee,
        );
      }

      // A further delivery of the same checkout reverses nothing more.
      await deliver(2);
      const again = await stripe.transfers.retrieve(transfer.id);
      expect(again.amount_reversed, "a replay takes nothing more").toBe(bt.fee);

      const feeLines = (bt.fee_details ?? []).map((d) => `${d.description} ${d.amount}`).join(" + ");
      table.push(
        `${row.name} | charged ${minted.amount_total} ${minted.currency} | settled ${bt.amount} ${bt.currency} | Stripe fee ${bt.fee} (${feeLines}) | ` +
          `reversed ${transfer.amount_reversed} | our cut ${platformCut!.amount} ${platformCut!.currency} | organiser ${organiserBeforeCut} ${transfer.currency} before our cut | ` +
          `capture ${sent.capture_method}, first delivery ${first} in ${firstMs} ms`,
      );
    },
    180_000,
  );

  // Owner ruling A: a lost dispute leaves the organiser at 0, card fee and all. Only Stripe can say what its objects hold after a real
  // chargeback, so the test card that is disputed at once is paid, the dispute is conceded, and the organiser's side is read back.
  it("a lost dispute leaves the organiser at exactly 0 after our cut and the card fee", async () => {
    const stripe = getStripe();
    const cut = 75;
    const intent = await stripe.paymentIntents.create({
      amount: 2500,
      currency: "gbp",
      payment_method_types: ["card"],
      payment_method: "pm_card_createDispute",
      confirm: true,
      application_fee_amount: cut,
      transfer_data: { destination: ROWS[0].account },
      capture_method: "automatic",
      metadata: { live_probe: "registration-card-fee-dispute" },
    });
    expect(intent.status).toBe("succeeded");
    const settled = await settleRegistrationCardFee({ ...fakeSession(randomUUID(), 2500), payment_intent: intent.id } as Stripe.Checkout.Session);
    expect(settled).toMatchObject({ status: "succeeded" });

    let dispute: Stripe.Dispute | undefined;
    for (let i = 0; i < 40 && !dispute; i++) {
      dispute = (await stripe.disputes.list({ payment_intent: intent.id, limit: 1 })).data[0];
      if (!dispute) await new Promise((r) => setTimeout(r, 1500));
    }
    expect(dispute, "Stripe disputed the payment").toBeDefined();
    const lost = await stripe.disputes.close(dispute!.id);
    expect(lost.status).toBe("lost");

    const notes: string[] = [];
    const out = await recoverDisputedTransfer(lost, { auditNote: async (type) => void notes.push(type) });
    expect(notes).toEqual(["dispute_recovered"]);
    const charge = await stripe.charges.retrieve(intent.latest_charge as string, { expand: ["transfer", "application_fee"] });
    const transfer = charge.transfer as Stripe.Transfer;
    const ourCut = charge.application_fee as Stripe.ApplicationFee;
    expect(ourCut.amount - ourCut.amount_refunded, "our cut stays earned").toBe(cut);
    expect(transfer.amount_reversed, "the card fee and the recovery, nothing else").toBe(settled!.fee + out.recoveredCents);
    expect(transfer.amount - transfer.amount_reversed - cut, "what the organiser is left with").toBe(0);
    table.push(`lost dispute | charged 2500 gbp | card fee ${settled!.fee} | recovered ${out.recoveredCents} | refunded on the charge ${charge.amount_refunded} | organiser 0`);
  }, 180_000);
});
