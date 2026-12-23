import "server-only";
// The organiser's card fee: after a paid checkout, take Stripe's exact processing fee back from the organiser (see ./index.ts).
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { getStripe } from "@/lib/stripe";
import { log } from "@/server/logger";
import { CARD_FEE_MARK } from "../dispute-recovery";
import { checkoutRegistrationIds } from "./checkout";

/**
 * Owner ruling 2026-12-22: the ORGANISER pays Stripe's card processing fee on an entry paid by card, exactly as Stripe charged it,
 * taken from their payout after each payment; the platform keeps only its plan cut.
 *
 * The checkout is a Connect destination charge (`./checkout.ts`: `transfer_data.destination` + `application_fee_amount`, no
 * `on_behalf_of`; accounts are created with `fees_collector: "application"`), so Stripe debits its fee from the PLATFORM balance and
 * transfers the whole charge to the organiser, less our application fee. The fee is not known until the charge settles (it depends on
 * the card's country, a currency conversion, Stripe's own pricing), so it cannot ride the checkout: this step reads it off the charge's
 * balance transaction and takes exactly that back with a partial reversal of the charge's transfer.
 *
 * Measured in Stripe test mode on this GB platform (2026-12-22): the charge's balance transaction and its transfer are both in the
 * platform's settlement currency (GBP) for GBP, USD and EUR charges, to GB, US and IE accounts alike, so the fee is reversed with no
 * conversion. A charge in another currency adds a "currency conversion" fee line, and it is part of the fee taken. That the two
 * currencies match is held as a guard (a named refusal), never assumed.
 *
 * Refunds and disputes (owner ruling A, 2026-12-22): the platform bears the card fee once the money has gone back to the player. Stripe
 * keeps its fee on a refund, and a refund's `reverse_transfer` is capped at what is left on the transfer, so a full refund, or the last
 * part of one, leaves the organiser at 0 (`./refunds.ts` stripeRefund). A lost dispute leaves them at 0 too: the recovery takes back only
 * what they still held after our cut and this fee, which it finds by its mark (`../dispute-recovery.ts`). A part refund leaves the fee
 * with the organiser. No other money path recovers it.
 *
 * Called from the webhook only (billing-events: `checkout.session.completed`, `checkout.session.async_payment_succeeded`), after
 * `handleRegistrationCheckoutCompleted` has confirmed every entry, so it can never hold a confirmation back. A transient failure
 * THROWS, which leaves the event unprocessed: Stripe re-delivers it and the stuck-event sweep (`sweepStuckEvents`) replays it up to
 * its cap, then alerts staff. Stripe not having written the fee yet is one of these, with its own name (`CardFeeNotReadyError`).
 * Replays are safe: the confirmation steps are idempotent, and this step returns at once for a charge whose row is settled. The
 * reconcile-on-return paths do not call it: they confirm early, and the webhook always follows.
 */
export async function settleRegistrationCardFee(session: Stripe.Checkout.Session): Promise<CardFeeOutcome | null> {
  if (session.metadata?.kind !== "registration_group") return null;
  if (session.payment_status !== "paid") return null;
  if (checkoutRegistrationIds(session).length === 0) return null;
  const intent = typeof session.payment_intent === "string" ? session.payment_intent : (session.payment_intent?.id ?? null);
  if (!intent) return null;
  return reverseCardFee(intent);
}

/**
 * A paid entry whose charge Stripe has not finished writing: the charge itself, its balance transaction (which holds the fee) or its
 * transfer is still missing. An expected wait, not a fault. The checkout asks for synchronous capture, so all three normally exist
 * when the webhook lands; a session opened before that shipped captures asynchronously and lacks them for some seconds.
 *
 * Handled as `BillingGroupNotLinkedError` is: the webhook route logs it as a WARNING (matched by name) and still answers 500, and
 * `runEvent` gives the event its lease back, so Stripe's next delivery runs instead of being answered 200 unrun; the stuck-event
 * sweep is the backstop. Thrown before this step writes to its ledger or to Stripe, and after the entry was confirmed.
 */
export class CardFeeNotReadyError extends Error {
  constructor(
    readonly stripeId: string,
    readonly missing: "charge" | "balance transaction" | "transfer",
  ) {
    super(`registration card fee: ${stripeId} has no settled ${missing} yet — retried once Stripe has written it`);
    this.name = "CardFeeNotReadyError";
  }
}

/** Where a charge's card fee stands once this step has run. */
export type CardFeeOutcome =
  | { status: "succeeded"; chargeId: string; reversalId: string; fee: number; amount: number; currency: string }
  | { status: "refused" | "skipped"; chargeId: string; fee: number; amount: number; currency: string; reason: string };

/** A row this step never writes again. A `failed` or `pending` one is retried. */
const SETTLED = new Set(["succeeded", "refused", "skipped"]);

interface LedgerRow {
  charge_id: string;
  status: string;
  reversal_id: string | null;
  fee: number;
  amount: number;
  currency: string;
  error: string | null;
  attempts: number;
}

/**
 * Stripe's fee on a charge, from its balance transaction: every fee line but an application fee (a platform charge carries none; a
 * line of that type would be ours, not Stripe's). Refuses, by returning the offending currency, when a line is not in the balance
 * transaction's own currency.
 */
export function stripeFeeOf(bt: Pick<Stripe.BalanceTransaction, "currency" | "fee_details">): { fee: number } | { foreignCurrency: string } {
  let fee = 0;
  for (const line of bt.fee_details) {
    if (line.type === "application_fee") continue;
    if (line.currency !== bt.currency) return { foreignCurrency: line.currency };
    fee += line.amount;
  }
  return { fee };
}

async function reverseCardFee(paymentIntentId: string): Promise<CardFeeOutcome> {
  const [booked] = await sql<LedgerRow[]>`
    select charge_id, status, reversal_id, fee, amount, currency, error, attempts
    from registration_card_fee_reversals where payment_intent_id = ${paymentIntentId}`;
  if (booked && SETTLED.has(booked.status)) return cardFeeOutcomeFromRow(booked);

  const stripe = getStripe();
  const pi = await stripe.paymentIntents.retrieve(paymentIntentId, {
    expand: ["latest_charge.balance_transaction", "latest_charge.transfer"],
  });
  const charge = pi.latest_charge;
  // A paid session's intent has a settled charge, its balance transaction and (a destination charge) its transfer. Any of them
  // missing is Stripe not having caught up yet: the named wait, so the event is retried.
  if (!charge || typeof charge === "string" || charge.status !== "succeeded") throw new CardFeeNotReadyError(paymentIntentId, "charge");
  const bt = charge.balance_transaction;
  if (!bt || typeof bt === "string") throw new CardFeeNotReadyError(charge.id, "balance transaction");
  const transfer = charge.transfer;
  if (!transfer || typeof transfer === "string") throw new CardFeeNotReadyError(charge.id, "transfer");

  const read = stripeFeeOf(bt);
  const fee = "fee" in read ? read.fee : bt.fee;
  const currency = bt.currency;
  const base = { chargeId: charge.id, paymentIntentId, transferId: transfer.id, fee, currency };

  // The guard: the fee is reversed off the transfer in the transfer's own currency, and measured they are always the same. A
  // mismatch is not converted at a guessed rate: it is refused by name, logged at error, and never retried.
  const foreign = "foreignCurrency" in read ? read.foreignCurrency : transfer.currency !== currency ? transfer.currency : null;
  if (foreign) {
    const reason = `currency_mismatch: Stripe's fee is in ${currency}${"foreignCurrency" in read ? ` with a line in ${foreign}` : ""}, the transfer is in ${transfer.currency}`;
    log.error({ ...base, transferCurrency: transfer.currency }, `registration card fee: refused, ${reason}`);
    return book({ ...base, status: "refused", amount: 0, reversalId: null, error: reason });
  }

  if (fee === 0) return book({ ...base, status: "skipped", amount: 0, reversalId: null, error: "no_fee" });

  // A reversal already at Stripe for this charge (a run whose booking was lost) is adopted by its mark, never made twice. This is the
  // durable guard: idempotency keys expire after 24 hours, and the stuck-event sweep can replay later than that.
  const prior = (await stripe.transfers.listReversals(transfer.id, { limit: 100 })).data.find((r) => r.metadata?.[CARD_FEE_MARK] === charge.id);
  if (prior) return book({ ...base, status: "succeeded", amount: prior.amount, reversalId: prior.id, error: null });

  // A refund that came first has already reversed the transfer in proportion; only what is left can be taken (owner ruling A).
  const amount = Math.min(fee, transfer.amount - transfer.amount_reversed);
  if (amount <= 0) return book({ ...base, status: "skipped", amount: 0, reversalId: null, error: "transfer_already_reversed" });

  const attempts = booked?.attempts ?? 0;
  await upsert({ ...base, status: "pending", amount, reversalId: null, error: null }, null);
  let reversal: Stripe.TransferReversal;
  try {
    reversal = await stripe.transfers.createReversal(
      transfer.id,
      { amount, metadata: { [CARD_FEE_MARK]: charge.id, kind: "registration_card_fee", payment_intent_id: paymentIntentId } },
      // One key per charge and attempt: a retry of the same attempt replays Stripe's first answer, and a later attempt (after a
      // refusal Stripe would otherwise replay for 24 hours) gets a fresh one. The adoption read above stops a second reversal.
      { idempotencyKey: `registration-card-fee:${charge.id}:${attempts}` },
    );
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await upsert({ ...base, status: "failed", amount, reversalId: null, error: message }, attempts + 1);
    log.error({ err, ...base, amount }, "registration card fee: the transfer reversal failed; the webhook event will be retried");
    throw err;
  }
  return book({ ...base, status: "succeeded", amount, reversalId: reversal.id, error: null });
}

interface Booking {
  chargeId: string;
  paymentIntentId: string;
  transferId: string;
  fee: number;
  amount: number;
  currency: string;
  status: "pending" | "succeeded" | "failed" | "refused" | "skipped";
  reversalId: string | null;
  error: string | null;
}

/** Writes the charge's row. `attempts` counts the failed reversal calls; null keeps the count the row has. */
async function upsert(b: Booking, attempts: number | null): Promise<LedgerRow> {
  const [row] = await sql<LedgerRow[]>`
    insert into registration_card_fee_reversals
      (charge_id, payment_intent_id, transfer_id, reversal_id, fee, amount, currency, status, error, attempts)
    values (${b.chargeId}, ${b.paymentIntentId}, ${b.transferId}, ${b.reversalId}, ${b.fee}, ${b.amount}, ${b.currency},
            ${b.status}, ${b.error}, ${attempts ?? 0})
    on conflict (charge_id) do update
      set transfer_id = excluded.transfer_id, reversal_id = excluded.reversal_id, fee = excluded.fee, amount = excluded.amount,
          currency = excluded.currency, status = excluded.status, error = excluded.error,
          attempts = coalesce(${attempts}::int, registration_card_fee_reversals.attempts), updated_at = now()
    returning charge_id, status, reversal_id, fee, amount, currency, error, attempts`;
  return row!;
}

async function book(b: Booking): Promise<CardFeeOutcome> {
  return cardFeeOutcomeFromRow(await upsert(b, null));
}

function cardFeeOutcomeFromRow(row: LedgerRow): CardFeeOutcome {
  if (row.status === "succeeded") {
    return { status: "succeeded", chargeId: row.charge_id, reversalId: row.reversal_id!, fee: row.fee, amount: row.amount, currency: row.currency };
  }
  if (row.status === "refused" || row.status === "skipped") {
    return { status: row.status, chargeId: row.charge_id, fee: row.fee, amount: row.amount, currency: row.currency, reason: row.error ?? "" };
  }
  // Only a settled row is answered from the ledger; a pending or failed one is retried by the caller, never reported.
  throw new Error(`card fee: ledger row ${row.charge_id} is ${row.status}, not settled`);
}
