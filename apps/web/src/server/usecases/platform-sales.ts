import "server-only";
// The "Sales" table on /admin/revenue: what was really paid for each thing the
// platform sells, read from Stripe (never list prices), one row per product and
// currency. Minor units are never summed across currencies.
//
// A sale is dated by when it was made (the Checkout Session or the invoice).
// Its refunds and Stripe's charge are counted against that same row, whenever
// they happened, so a row always describes one set of sales in full.
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { cacheGet, cacheSet } from "@/lib/cache";
import { SEAZN_ENV_KEY, seaznEnvName } from "@/lib/stripe-env";
import type { PlatformRevenue } from "./platform-revenue";

const TTL_SECONDS = 300;
/** A sale can be paid after it is created (an open Checkout Session, an invoice
 *  retried by dunning), so the charge lookup reads this far past the range. */
const CHARGE_LOOKAHEAD_SECONDS = 35 * 86_400;

export const SALES_PRODUCTS = [
  "pro",
  "event_pass",
  "ai_credits",
  "seazn_credits",
  "chess_sizes",
  "organiser_fee",
] as const;
export type SalesProduct = (typeof SALES_PRODUCTS)[number];

export interface SalesRow {
  product: SalesProduct;
  currency: string;
  /** Price before discount and tax. */
  full: number;
  discount: number;
  /** Tax collected and not refunded. Never part of `keep`. */
  tax: number;
  /** Money that reached Stripe for these sales, tax included. */
  paid: number;
  refunded: number;
  stripe_fee: number;
  /** paid - refunded - tax - stripe_fee. */
  keep: number;
  count: number;
}

interface ChargeFacts {
  refunded: number;
  stripeFee: number;
}

/** Stripe's charge in the currency the customer paid in. The balance
 *  transaction is in the account's settlement currency, which can differ. */
function stripeFeeOf(charge: Stripe.Charge): number {
  const bt = charge.balance_transaction;
  if (!bt || typeof bt === "string") return 0;
  if (bt.currency === charge.currency || !bt.exchange_rate) return bt.fee;
  return Math.round(bt.fee / bt.exchange_rate);
}

/** Which one-off product a paid Checkout Session sold. The metadata is written
 *  by lib/credit-packs.ts, lib/relay-checkout.ts, lib/size-packs.ts and
 *  lib/billing.ts (Event Pass: pass_key + competition_id, no kind). */
function productOfSession(md: Stripe.Metadata | null): SalesProduct | null {
  if (!md) return null;
  if (md.kind === "credit_pack") return "ai_credits";
  if (md.kind === "stream_credits") return "seazn_credits";
  if (md.kind === "size_pack") return "chess_sizes";
  if (!md.kind && md.pass_key && md.competition_id) return "event_pass";
  return null;
}

const idOf = (v: string | { id: string } | null | undefined): string | null =>
  !v ? null : typeof v === "string" ? v : v.id;

export async function platformSales(
  range: { from: Date; to: Date },
  organiserFees: PlatformRevenue["byMonth"],
): Promise<SalesRow[]> {
  const key = `platform:sales:${range.from.toISOString()}:${range.to.toISOString()}`;
  const cached = await cacheGet<SalesRow[]>(key);
  if (cached) return cached;

  const stripe = getStripe();
  const env = seaznEnvName();
  // Staging and local share one Stripe test account: skip another deployment's
  // objects. An untagged object (made before the tag existed) is kept.
  const foreign = (md: Stripe.Metadata | null | undefined) =>
    md?.[SEAZN_ENV_KEY] !== undefined && md[SEAZN_ENV_KEY] !== env;

  const gte = Math.floor(range.from.getTime() / 1000);
  const lt = Math.floor(range.to.getTime() / 1000);
  const created = { gte, lt };

  const rows = new Map<string, SalesRow>();
  const rowFor = (product: SalesProduct, currency: string): SalesRow => {
    const k = `${product}:${currency}`;
    let row = rows.get(k);
    if (!row) {
      row = { product, currency, full: 0, discount: 0, tax: 0, paid: 0, refunded: 0, stripe_fee: 0, keep: 0, count: 0 };
      rows.set(k, row);
    }
    return row;
  };

  // Every charge on the platform account: refunds and Stripe's charge by
  // PaymentIntent. Organisers' payments are destination charges, so Stripe's
  // charge on them is ours too; it is set against the fee we took.
  const chargeByIntent = new Map<string, ChargeFacts>();
  for await (const charge of stripe.charges.list({
    created: { gte, lt: lt + CHARGE_LOOKAHEAD_SECONDS },
    limit: 100,
    expand: ["data.balance_transaction"],
  })) {
    if (!charge.paid) continue;
    const stripeFee = stripeFeeOf(charge);
    if (charge.application_fee_amount !== null) {
      if (charge.created < lt) rowFor("organiser_fee", charge.currency).stripe_fee += stripeFee;
      continue;
    }
    const intent = idOf(charge.payment_intent);
    if (!intent) continue;
    const facts = chargeByIntent.get(intent) ?? { refunded: 0, stripeFee: 0 };
    facts.refunded += charge.amount_refunded;
    facts.stripeFee += stripeFee;
    chargeByIntent.set(intent, facts);
  }

  const addSale = (
    product: SalesProduct,
    currency: string,
    sale: { full: number; discount: number; tax: number; paid: number; intents: string[] },
  ) => {
    let refunded = 0;
    let stripeFee = 0;
    for (const intent of sale.intents) {
      const facts = chargeByIntent.get(intent);
      refunded += facts?.refunded ?? 0;
      stripeFee += facts?.stripeFee ?? 0;
    }
    // A refund hands the tax back with it, in proportion.
    const kept = sale.paid - refunded;
    const tax = sale.paid > 0 ? Math.round((Math.min(sale.tax, sale.paid) * kept) / sale.paid) : 0;
    const row = rowFor(product, currency);
    row.full += sale.full;
    row.discount += sale.discount;
    row.tax += tax;
    row.paid += sale.paid;
    row.refunded += refunded;
    row.stripe_fee += stripeFee;
    row.count += 1;
  };

  for await (const session of stripe.checkout.sessions.list({ created, status: "complete", limit: 100 })) {
    if (session.mode !== "payment" || session.payment_status !== "paid" || !session.currency) continue;
    if (foreign(session.metadata)) continue;
    const product = productOfSession(session.metadata);
    if (!product) continue;
    const intent = idOf(session.payment_intent);
    addSale(product, session.currency, {
      full: session.amount_subtotal ?? 0,
      discount: session.total_details?.amount_discount ?? 0,
      tax: session.total_details?.amount_tax ?? 0,
      paid: session.amount_total ?? 0,
      intents: intent ? [intent] : [],
    });
  }

  for await (const invoice of stripe.invoices.list({ created, status: "paid", limit: 100, expand: ["data.payments"] })) {
    const subscription = invoice.parent?.subscription_details;
    if (!subscription || foreign(subscription.metadata)) continue;
    const intents = (invoice.payments?.data ?? [])
      .map((p) => idOf(p.payment.payment_intent))
      .filter((id): id is string => id !== null);
    addSale("pro", invoice.currency, {
      full: invoice.subtotal,
      discount: (invoice.total_discount_amounts ?? []).reduce((sum, d) => sum + d.amount, 0),
      tax: invoice.total_excluding_tax === null ? 0 : invoice.total - invoice.total_excluding_tax,
      paid: invoice.amount_paid,
      intents,
    });
  }

  // Our fee on organisers' payments, from the application-fee rollup the page
  // already reads.
  for (const [currency, months] of Object.entries(organiserFees)) {
    const row = rowFor("organiser_fee", currency);
    for (const bucket of Object.values(months)) {
      row.full += bucket.gross;
      row.paid += bucket.gross;
      row.refunded += bucket.refunded;
      row.count += bucket.count;
    }
  }

  const result = [...rows.values()]
    .map((row) => ({ ...row, keep: row.paid - row.refunded - row.tax - row.stripe_fee }))
    .sort(
      (a, b) =>
        SALES_PRODUCTS.indexOf(a.product) - SALES_PRODUCTS.indexOf(b.product) || a.currency.localeCompare(b.currency),
    );
  await cacheSet(key, result, TTL_SECONDS);
  return result;
}
