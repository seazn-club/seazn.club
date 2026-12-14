// Shared state and helpers (pass/fail counters, check, sessions, the HTTP/DB helpers, tag): see the header of that file.
import { BASE, newSession, check, skip, signIn, tag, postSignedStripeWebhook, smokeDb, v1 } from "../harness.ts";
import { stripeArmGate } from "../stripe-target.ts";

/**
 * Revshare affiliate sale reporting, server half.
 *
 * A signed `invoice.payment_succeeded` for a group whose org carries a
 * revshare_ref_code goes through the app's REAL webhook route -> runEvent ->
 * handleInvoicePaymentSucceeded -> reportSale. Smoke cannot see the outbound
 * POST (the server dials www.revshare.so itself), so what is pinned here is the
 * half that CAN regress in a deployed build: reporting is best-effort, so an
 * attributed first charge AND a renewal both still get a 200, are marked
 * processed in the ledger, and leave the subscription active. The request body
 * (cents, GBP, invoice-id transaction, oldest ref_code) is pinned against the
 * real handler by revshare-sale-seam.test.ts.
 *
 * PASS SESSION (discount switch Task 8): a signed `checkout.session.completed` for an Event Pass bought at a SALE price (the session
 * carries Stripe's own `amount_total` and `total_details.amount_discount`) for the same attributed group goes through the pass limb and
 * `reportOneOffSale`: 200, the ledger row processed, and the pass recorded (the limb ran to its end; the report is inert without a key, so what
 * smoke owns is that a sale-priced session does not break it; the amount reported is the amount PAID, `oneOffSaleAmountCents`, pinned
 * against the real handler by one-off-sale-seam.test.ts). Needs a TEST-mode `STRIPE_SECRET_KEY` (sk_test_* or rk_test_*) and a target server started on this machine
 * (`stripeArmGate`) as well, because the pass limb's mint guard reads the session's price from Stripe; a run without either, or with a live-looking
 * key, counts the leg as a SKIP.
 *
 * Skips, loudly, in two cases:
 *  - no STRIPE_WEBHOOK_SECRET: cannot sign an event this server will accept
 *    (same convention as addonChurnWebhook);
 *  - REVSHARE_API_KEY present in THIS process: the server under test is then
 *    almost certainly holding the same live key, and the attributed leg would
 *    POST a synthetic sale to the real Revshare program. CI has no key, so the
 *    leg runs there with reporting inert (a no-op by design without a key).
 */
export async function revshareSaleSuite(): Promise<void> {
  if (!process.env.STRIPE_WEBHOOK_SECRET) {
    check(
      "revshare sale: skipped (no STRIPE_WEBHOOK_SECRET — cannot sign a webhook this server will accept); revshare-sale-seam.test.ts covers the handler",
      true,
    );
    return;
  }
  if (process.env.REVSHARE_API_KEY) {
    check(
      "revshare sale: skipped (REVSHARE_API_KEY is set — the server under test would POST a synthetic sale to the LIVE Revshare program); unset it to run this leg",
      true,
    );
    return;
  }

  const db = smokeDb();
  try {
    const s = newSession();
    const email = `delivered+revshare_${tag}@resend.dev`;
    const orgId = (await signIn(s, email)).org_id;
    const subId = `sub_smoke_rs_${tag}`;
    const cusId = `cus_smoke_rs_${tag}`;
    const [row] = await db<{ wallet_id: string }[]>`
      select coalesce(subscription_id::text, id::text) as wallet_id
        from organizations where id = ${orgId}`;
    await db`
      update subscriptions
         set stripe_subscription_id = ${subId}, stripe_customer_id = ${cusId}
       where id = ${row.wallet_id}`;
    await db`update subscriptions set revshare_ref_code = ${`smoke_${tag}`} where id = ${row.wallet_id}`;

    const [fixture] = await db<{ ref: string | null; sub: string | null }[]>`
      select revshare_ref_code as ref, stripe_subscription_id as sub
        from subscriptions where id = ${row.wallet_id}`;
    check(
      "revshare sale: fixture built — a paying group stamped with a ref_code that Stripe can match",
      fixture?.ref === `smoke_${tag}` && fixture?.sub === subId,
    );

    const invoice = (id: string) => ({
      object: "invoice",
      id,
      customer: cusId,
      amount_paid: 4900,
      currency: "gbp",
      billing_reason: "subscription_cycle",
      metadata: {},
      lines: { data: [] },
      parent: { subscription_details: { subscription: subId } },
    });

    for (const [label, invoiceId] of [
      ["first charge", `in_smoke_rs_a_${tag}`],
      ["renewal", `in_smoke_rs_b_${tag}`],
    ] as const) {
      const eventId = `evt_smoke_${tag}_rs_${label.replace(" ", "_")}`;
      const status = await postSignedStripeWebhook("invoice.payment_succeeded", invoice(invoiceId), eventId);
      check(`revshare sale: the app accepts the signed ${label} invoice for an attributed group (200)`, status === 200);
      const [ev] = await db<{ processed_at: Date | null }[]>`
        select processed_at from billing_events where id = ${eventId}`;
      check(
        `revshare sale: the ${label} event is marked processed — reporting never leaves the ledger row stuck at 'received'`,
        !!ev?.processed_at,
      );
    }

    const [sub] = await db<{ status: string }[]>`select status from subscriptions where id = ${row.wallet_id}`;
    check("revshare sale: the subscription is still active after both attributed invoices", sub?.status === "active");

    // --- the pass session leg (discount switch Task 8) --------------------------------------------------------------------------
    // Only a TEST-mode key (the SANDBOX), secret or restricted (`sk_test_` / `rk_test_`, the same two `smokeStripe` accepts; this env's own
    // is a restricted one): the pass limb's mint guard reads the session's price from Stripe, and a live key would put this run's
    // synthetic session id in front of the live account. A live-looking or missing key skips the leg, counted, never passes it.
    const gate = stripeArmGate(BASE, process.env.STRIPE_SECRET_KEY);
    if (!gate.ok) {
      skip(`revshare sale: the pass-session leg is skipped (the pass limb's mint guard reads the session's price from Stripe; ${gate.why})`);
    } else {
      const comp = await v1(s, "/api/v1/competitions", "POST", { ends_on: "2030-12-31", name: `Revshare Pass Cup ${tag}`, visibility: "unlisted" });
      const compId = (comp.json.data as { id?: string } | undefined)?.id;
      check("revshare sale: the attributed group's competition for the pass exists", comp.status === 201 && !!compId);
      const sessionId = `cs_smoke_rs_pass_${tag}`;
      const eventId = `evt_smoke_${tag}_rs_pass`;
      // A sale-priced session: Stripe's own subtotal, its discount line, and the total the buyer paid. The figures only need to be a
      // consistent triple; the webhook reports what was PAID.
      const subtotal = 2900;
      const discount = 1450;
      const status = await postSignedStripeWebhook(
        "checkout.session.completed",
        {
          id: sessionId,
          object: "checkout.session",
          mode: "payment",
          status: "complete",
          payment_status: "paid",
          currency: "usd",
          // null, as passGrants builds it: a fake customer id would make the pass limb ask Stripe about a customer that is not there. The
          // report then falls back to the group's own stored customer, which is the one stamped above.
          customer: null,
          payment_intent: `pi_smoke_rs_${tag}`,
          amount_subtotal: subtotal,
          amount_total: subtotal - discount,
          total_details: { amount_discount: discount, amount_tax: 0 },
          metadata: { org_id: orgId, competition_id: compId, pass_key: "event_pass" },
        },
        eventId,
      );
      check("revshare sale: the app accepts the signed, sale-priced pass session for an attributed group (200)", status === 200);
      const [ev] = await db<{ processed_at: Date | null }[]>`select processed_at from billing_events where id = ${eventId}`;
      check("revshare sale: the pass-session event is marked processed", !!ev?.processed_at);
      const [pass] = await db<{ n: number }[]>`select count(*)::int as n from competition_passes where competition_id = ${compId ?? null}`;
      check(
        "revshare sale: the sale-priced pass session recorded its pass (the webhook limb the one-off report sits in ran to its end; the report itself is inert without a key)",
        pass?.n === 1,
      );
      const [after] = await db<{ status: string }[]>`select status from subscriptions where id = ${row.wallet_id}`;
      check("revshare sale: the group's subscription row is untouched by the pass session", after?.status === "active");
    }
  } finally {
    await db.end();
  }
}
