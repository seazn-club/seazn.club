import { NextResponse } from "next/server";
import type Stripe from "stripe";
import { getStripe } from "@/lib/stripe";
import { log } from "@/server/logger";
import { runEvent, screenEvent, type ForeignEvent } from "@/server/usecases/billing-events";

// Signed Stripe webhook. The dispatch table lives in
// server/usecases/billing-events/, shared with the staff console's
// "process now" replay — this route owns signature verification and the
// foreign-event screen (billing-events/foreign-event.ts).

/** An event this deployment acknowledges and leaves alone, logged once. The line names the event id, its type and why
 *  (both environments, or the org), never anything else from the payload. */
function logForeign(event: Stripe.Event, foreign: ForeignEvent): void {
  if (foreign.kind === "other_env") {
    log.warn(
      { eventId: event.id, eventType: event.type, eventEnv: foreign.eventEnv, here: foreign.here },
      "stripe-webhook: another environment's event (shared Stripe test account) — acknowledged, not processed",
    );
  } else {
    log.warn(
      { eventId: event.id, eventType: event.type, orgId: foreign.orgId },
      "stripe-webhook: event names an org this database does not have — acknowledged, not processed",
    );
  }
}
export async function POST(req: Request) {
  const rawBody = await req.text();
  const sig = req.headers.get("stripe-signature");
  // Stripe's event-destinations UI splits "Your account" and "Connected
  // accounts" into separate destinations, each minting its own signing
  // secret — v1 account.updated only delivers on the Connected-accounts
  // scope. Both destinations point at this one route, so this accepts a
  // comma-separated list and verifies against each until one matches.
  const secrets = (process.env.STRIPE_WEBHOOK_SECRET ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean);

  if (!sig || secrets.length === 0) {
    return NextResponse.json({ error: "Missing signature" }, { status: 400 });
  }

  let event: Stripe.Event | undefined;
  for (const secret of secrets) {
    try {
      event = getStripe().webhooks.constructEvent(rawBody, sig, secret);
      break;
    } catch {
      // try the next configured secret
    }
  }
  if (!event) {
    return NextResponse.json({ error: "Invalid signature" }, { status: 400 });
  }

  try {
    // Before the claim, so a foreign event writes nothing, not even its ledger row. A 2xx stops Stripe's retries; a
    // screen that cannot answer (the org lookup failed) throws into the 5xx below, so Stripe retries that.
    const foreign = await screenEvent(event);
    if (foreign) {
      logForeign(event, foreign);
      return NextResponse.json({ received: true });
    }
    // runEvent claims the event atomically and processes it exactly once
    // (#229 P0-2); a duplicate or concurrent delivery is a no-op. It stamps
    // processed_at only after the handler ran, so a throw leaves the row
    // visible as "received" on /admin/billing-events for replay.
    await runEvent(event);
  } catch (err) {
    // Return 5xx so Stripe retries.
    // A paid invoice that outran customer.subscription.created (billing-events/lifecycle-mail.ts) is an expected wait, not a fault:
    // the retry succeeds once the link lands. A warning, so it raises no Sentry error. Matched by name — the route never imports the
    // usecase internals.
    if (err instanceof Error && err.name === "BillingGroupNotLinkedError") {
      log.warn({ err }, "stripe-webhook: invoice waits for its subscription link; Stripe will retry");
    } else if (err instanceof Error && err.name === "CardFeeNotReadyError") {
      // Likewise a paid entry whose card fee Stripe has not written yet (registrations/card-fee.ts): the entry is confirmed, and the
      // retry takes the fee once the charge's balance transaction and transfer exist.
      log.warn({ err }, "stripe-webhook: paid entry waits for Stripe to write its card fee; Stripe will retry");
    } else {
      log.error({ err }, "stripe-webhook: processing failed");
    }
    return NextResponse.json({ error: "Processing failed" }, { status: 500 });
  }

  return NextResponse.json({ received: true });
}
