import "server-only";
// lib/pass-price-guard.ts — the Event Pass checkout's price guard, on the Seazn-credit pack guard's pattern (lib/relay-checkout.ts
// `resolveStreamPackPriceId`): before the pass checkout opens a session it retrieves the live Stripe price it is about to charge and
// compares it with the table every page quotes from (`lib/pass-price-drift.ts`). A price that differs is NEVER charged: the checkout is
// refused 502 `checkout_unavailable` (the code the buy button already reads as "Checkout didn't open. Try again.") before any Session
// exists, logged, and reported to staff once per price per UTC day.
//
// Why it exists: `npm run stripe:sync` runs AFTER a deploy (prod.yml, stg.yml), so for the minutes between the new app and the sync a
// price edited in `config/stripe-plans.json` is quoted by the pages while `plans.stripe_price_id_onetime` still names the old one.
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { HttpError } from "@/lib/errors";
import type { PassKey } from "@/lib/currency";
import { passLookupKey, passPriceDrift } from "@/lib/pass-price-drift";
import { passPriceDriftAlertEmail } from "@/lib/email-templates/pass-price-drift-alert";
import { captureError } from "@/lib/sentry";
import { log } from "@/server/logger";
import { queueStaffAlert } from "@/server/usecases/staff-alert";

/** The guard's refusal: 502 `checkout_unavailable`, the same status, code and sentence as the pack guard's
 *  (`StreamPackPriceDriftError`). Typed so the route answers it without reporting it a second time (it is reported here, once). */
export class PassPriceDriftError extends HttpError {
  constructor(
    readonly passKey: PassKey,
    readonly lookupKey: string,
    readonly priceId: string,
    readonly drift: string,
  ) {
    super(502, "Checkout could not be opened. Please try again.", "checkout_unavailable");
  }
}

/**
 * Retrieve the live price a pass checkout is about to charge and refuse (throw `PassPriceDriftError`) when it differs from the table in
 * any currency. A price Stripe cannot return throws Stripe's own error, so no Session is opened in that case either: this fails closed.
 */
export async function requirePassPriceInSync(passKey: PassKey, priceId: string): Promise<void> {
  const price = await getStripe().prices.retrieve(priceId, { expand: ["currency_options"] });
  const drift = passPriceDrift(passKey, price as Pick<Stripe.Price, "currency" | "unit_amount" | "currency_options">);
  if (drift.length === 0) return;
  const diff = drift.map((d) => `${d.at}: live ${d.live ?? "none"}, table ${d.want ?? "none"}`).join("; ");
  const err = new PassPriceDriftError(passKey, passLookupKey(passKey), price.id, diff);
  log.error({ passKey, lookupKey: err.lookupKey, priceId: price.id, drift: diff }, "pass-checkout: pass price differs from the table — checkout refused");
  await alertPassPriceDrift(err);
  throw err;
}

/** Drifted prices already reported by THIS process today, keyed `<price>:<UTC day>`. Every checkout for a drifted rung meets the guard,
 *  so without it each tap would report to Sentry and reach the alert's insert; the log line is every refusal. The day in the key lets a
 *  long-lived server page again tomorrow, as the once-key below allows. */
const driftAlerted = new Set<string>();

/** Test seam: forget which drifted prices this process has reported (what a deploy or a second instance starts with), so a test can
 *  witness the alert's once-key on its own. */
export function forgetPassPriceDriftAlertsForTests(): void {
  driftAlerted.clear();
}

/**
 * Report a drifted pass price: to Sentry, and to staff as an alert queued on the email outbox, once per price per UTC day
 * (`<price>:<lookup key>:<yyyy-mm-dd>`). It rides the outbox kind `staff_stream_pack_price_drift`, the staff page for a Stripe price that
 * differs from its table (the kind's name predates the pass; a new kind would widen the outbox's CHECK for no behaviour). While the
 * drift lasts every checkout for the rung is refused, so staff hear about it again each day it lasts, and fixing the price mints a new
 * price id, a new key. The in-process `Set` short-circuits the same price on the same day before either report; the once-key holds the
 * page to one across processes. Never throws (the queue logs and reports its own failure), so the buyer always gets the guard's refusal.
 */
export async function alertPassPriceDrift(err: PassPriceDriftError): Promise<void> {
  const day = new Date().toISOString().slice(0, 10);
  const seen = `${err.priceId}:${day}`;
  if (driftAlerted.has(seen)) return;
  driftAlerted.add(seen);
  captureError(err, { route: "billing/pass-checkout.price_drift", extra: { passKey: err.passKey, lookupKey: err.lookupKey, priceId: err.priceId, drift: err.drift } });
  await queueStaffAlert({
    kind: "staff_stream_pack_price_drift",
    refType: "stripe_price",
    id: err.priceId,
    suffix: `${err.lookupKey}:${day}`,
    render: () => passPriceDriftAlertEmail({ lookupKey: err.lookupKey, priceId: err.priceId, drift: err.drift }),
  });
}
