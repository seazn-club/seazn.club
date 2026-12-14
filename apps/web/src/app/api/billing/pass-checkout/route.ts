import { NextResponse } from "next/server";
import { z } from "zod";
import { getActiveOrgId, requireOrgRole } from "@/lib/auth";
import { handler } from "@/lib/http";
import { HttpError } from "@/lib/errors";
import { getStripe } from "@/lib/stripe";
import { withSeaznEnv } from "@/lib/stripe-env";
import { sql } from "@/lib/db";
import { baseUrl } from "@/lib/oauth";
import { buildPassCheckoutParams, competitionHasRefusedPassPayment, passCheckoutIdempotencyKey } from "@/lib/billing";
import { preferredCurrency } from "@/lib/currency-server";
import { PASS_KEYS } from "@/lib/currency";
import { routes } from "@/lib/routes";
import { competitionIsEnded, isPaidPlan, orgPlanKey } from "@/lib/entitlements";
import { passExceedsPlan } from "@/lib/pass-vs-plan";
import { requireOnSale } from "@/lib/on-sale";
import { PassPriceDriftError, requirePassPriceInSync } from "@/lib/pass-price-guard";
import { customerForCheckout } from "@/server/usecases/billing-cards";
import { openWithSaleCoupon, saleCouponId } from "@/lib/discount-checkout";

const schema = z
  .object({
    competition_id: z.string().uuid(),
    // Built from PASS_KEYS rather than a hardcoded list (a stale plan-key enumerator is a recurring failure mode), and defaulted so
    // a client that names no rung buys the one pass. A body that names the retired larger rung is a validation error (400): it
    // opens no session and takes no money, and no surface offers that rung any more.
    pass_key: z.enum(PASS_KEYS).default("event_pass"),
  })
  .strict();

/** POST /api/billing/pass-checkout — start an EMBEDDED one-time Event Pass
 *  checkout for a single competition (v3/07 §3) and return its client_secret. Same embedded_page + reconcile-on-return contract
 *  as the Pro checkout. */
export async function POST(req: Request) {
  return handler(async () => {
    const orgId = await getActiveOrgId();
    if (!orgId) throw new HttpError(400, "No active organization");

    // Only owners may spend the org's money.
    const { user } = await requireOrgRole(orgId, ["owner"]);
    const { competition_id, pass_key } = schema.parse(await req.json());
    // A3: the Event Pass's on-sale switch. The first check after the parse, before ANY read or Stripe call, so a switched-off pass
    // costs nothing. It gates NEW sales only: a session opened while on sale is still fulfilled by the webhook (I10), and a pass
    // already held keeps lifting its competition.
    requireOnSale("event_pass");

    // `name` is the Stripe invoice line description — without it an org that
    // buys three passes sees three identical rows on its billing page.
    //
    // `status` rides along for the #353 gate below. Read HERE, with the
    // row the rest of the route already needs, so the ownership check and the
    // "is this competition over" verdict cannot come from two different
    // moments — and so a sale costs no extra query.
    const [comp] = await sql<{ slug: string; name: string; org_id: string; status: string }[]>`
      select slug, name, org_id, status from competitions where id = ${competition_id}`;
    if (!comp || comp.org_id !== orgId) throw new HttpError(404, "competition not found");

    // A paid org is refused a pass that would lift NOTHING for it (v3/07 §3
    // interplay, reopened by v17 gap #327).
    //
    // Owner decision (2026-07-29): sell the rung when it genuinely exceeds the
    // plan, and only then. `passExceedsPlan` computes that from
    // `plan_entitlements`, so the gate reopens by itself when the catalogue
    // moves and closes for a rung that stops adding anything. The resolver
    // applies the pass on any plan as the BETTER of the two axes (#337), so what
    // is sold here is what is delivered.
    //
    // Judged through the RESOLVER (main), not the raw `plan_key` column: the row
    // keeps saying 'pro' after a comp lapses or a subscription is cancelled,
    // while `orgPlanKey` applies the read-time degradations and resolves such an
    // org back to community — otherwise a lapsed org is wrongly told its plan
    // already covers the pass. The row is read through the billing GROUP
    // (org→subscription join) so the payer gate below still has owner_user_id.
    const [sub] = await sql<
      {
        stripe_customer_id: string | null;
        owner_user_id: string | null;
      }[]
    >`select s.stripe_customer_id, s.owner_user_id from subscriptions s
       join organizations o on o.subscription_id = s.id
       where o.id = ${orgId}`;
    const planKey = await orgPlanKey(orgId);
    if (isPaidPlan(planKey) && !(await passExceedsPlan(pass_key, planKey))) {
      throw new HttpError(400, "Your plan already includes everything this Event Pass adds.");
    }

    // An Event Pass is genuinely ORG-scoped — one competition, one
    // competition_passes row keyed by this org — so a member org's owner keeps
    // the right to buy one for their own competition; blocking that would make
    // a club inside an association's group unable to unlock its own event.
    //
    // What must NOT happen is the charge landing on the GROUP's Stripe
    // customer, which carries the payer's saved cards: a member owner could
    // then bill the association at will. So the group's customer is reused only
    // when the buyer IS the payer; anyone else checks out against their own
    // email and Stripe mints them their own customer. Nothing links that
    // customer back to the group — handleCheckoutCompleted returns before
    // linkStripeCustomer for pass sessions — so the group's card stays untouched.
    const isPayer = !!sub?.owner_user_id && sub.owner_user_id === user.id;

    const [pass] = await sql<{ competition_id: string }[]>`
      select competition_id from competition_passes where competition_id = ${competition_id}`;
    if (pass) {
      // v17 gap #301. "already HAS an Event Pass" is present tense, and stops
      // being true the moment the pass locks — leaving a buyer told they hold
      // something every other surface has just told them has ended, with no way
      // to reconcile the two.
      //
      // Deliberately does NOT branch on lock status. The refusal itself never
      // changes (decision #248 Q4: one pass per competition, forever, no re-buy
      // even once it stops applying), so one sentence true in BOTH states beats
      // two that each describe half the rule — and it cannot drift out of step
      // with the pass's clock because it never asks it anything.
      throw new HttpError(
        400,
        "This competition already has an Event Pass on file. Passes are one-time and can't be bought again for the same competition.",
      );
    }

    // A previous purchase for this competition was PAID and then refused by the
    // mint guard (v17 gap #326, V342). The check above cannot see it — a refusal
    // deliberately writes no `competition_passes` row — so without this the
    // buyer whose money was just taken lands back on the upgrade page looking at
    // a live buy button, and can be charged again, once per attempt, for ever.
    //
    // Its own status (409) rather than joining the 400 above, because the two
    // have opposite remedies and `passCheckoutErrorKey` maps status to the
    // sentence the buyer reads: "you already have one" is resolved by reloading,
    // this one cannot be resolved by the buyer at all. Clears itself the moment
    // staff stamp `resolved_at`.
    //
    // DELIBERATELY UNWRAPPED, unlike the same read on the upgrade page (#326
    // review round 3). This one is a brake on TAKING MONEY: if it cannot be
    // evaluated, the only safe answer is "do not charge". A `catch → false` here
    // would resume charging a buyer whose refusal row happens to be unreadable —
    // exactly the defect the row was added to fix — so a 500 on this POST is the
    // correct failure and the page's catch is the one that keeps the surface
    // usable. Note the deploy consequence: shipped ahead of V342 this 500s EVERY
    // pass checkout, not only refused ones. Migration first.
    if (await competitionHasRefusedPassPayment(competition_id)) {
      throw new HttpError(409, "A payment for this competition is under review.");
    }

    // v17 gap #353 — the competition is already OVER (completed or archived), so
    // there is nothing left in it for a pass to lift. One pass per competition is
    // forever (#248 Q4, enforced by the `competition_passes` PK), so the buyer
    // would spend the money AND their one chance.
    //
    // The STATUS alone: an end date in the past refuses nothing. It is routinely
    // stale on an event still being played, and a pass runs from the first match,
    // not to the end date, so the buyer gets the whole of it. Opening a completed
    // competition again makes the pass buyable again.
    //
    // THE ROUTE IS THE AUTHORITY. The offer surfaces suppress this as of #376 —
    // before it, they suppressed it only for a competition that HELD a pass,
    // and a never-held one rendered a live checkout that landed here for a 410.
    // The refusal below is not a backstop for a bug that was fixed; it is the
    // rule, and `/upgrade` is a direct link an organiser can hold in a bookmark
    // or an email long after the event. The surfaces have been wrong about the
    // lock before — #301 is a whole wave of them saying a locked pass was
    // active. A suppressed button is a nicety; refusing to take the money is
    // the rule.
    //
    // Judged by `competitionIsEnded`, never by a status list of its own: it is
    // what `passLockReason` asks for the offer surfaces, so the offer and the
    // refusal cannot drift apart (#301's actual cause).
    //
    // 410 Gone, and its own arm in `passCheckoutErrorKey`: the generic 4xx copy
    // says "the page may be out of date, reload and try again", which is a lie
    // to this reader — reloading changes nothing.
    //
    // AFTER the two refusals above, deliberately. Both are more specific and
    // more actionable than "it ended": an org that already holds a pass is owed
    // the one-pass-forever sentence (#301 pinned that BOTH lock states get that
    // identical refusal), and an org whose money is sitting in a mint refusal is
    // owed news about the money before news about the calendar.
    if (competitionIsEnded(comp.status)) {
      throw new HttpError(
        410,
        "This competition is finished or archived, so an Event Pass can’t be bought for it.",
      );
    }

    // Priced by RUNG. The rung's one-time price id is written back by
    // `stripe:sync` per environment, so a rung that has not been synced here has
    // a NULL id and 503s — deliberately, rather than guessing a price.
    const [price] = await sql<{ price_id: string | null }[]>`
      select stripe_price_id_onetime as price_id from plans where key = ${pass_key}`;
    if (!price?.price_id) {
      throw new HttpError(503, "Billing is not yet configured. Please contact support.");
    }

    // The price the pages quote is the table's (`config/stripe-plans.json`); the price this checkout charges is whatever Stripe holds
    // under that id. `stripe:sync` runs AFTER a deploy, so for the minutes between the new app and the sync (or after a hand edit in
    // the Stripe dashboard) they can differ. A price that differs in any currency is never charged: refused before any Session exists.
    // LAST of the refusals, just before the session, so a sale that was refused for another reason never reaches Stripe. A price
    // Stripe cannot return throws its own error here and opens no Session either.
    try {
      await requirePassPriceInSync(pass_key, price.price_id);
    } catch (err) {
      // Already logged and reported once (lib/pass-price-guard.ts). Answered here with its 502 `checkout_unavailable` and returned, not
      // re-thrown: `handler` captures every HttpError >= 500 itself, which would report the same drift again on every tap.
      if (err instanceof PassPriceDriftError) {
        return NextResponse.json({ ok: false, error: err.message, code: err.code }, { status: err.status });
      }
      throw err;
    }

    const [org] = await sql<{ slug: string }[]>`
      select slug from organizations where id = ${orgId}`;
    const returnUrl =
      `${baseUrl(req)}${routes.competitionUpgrade(org.slug, comp.slug)}` +
      `?checkout=success&session_id={CHECKOUT_SESSION_ID}`;

    // The Event Pass's sale switch, read at REQUEST time (the setting's own 300 s cache is dropped on every write), so a switch flipped
    // between the page render and this click charges what the setting says now. The coupon id comes from the stored setting alone: the
    // body above is `.strict()` and has no coupon field, so a buyer cannot name one. A read that fails never blocks the sale: it logs,
    // reports and opens the checkout at the full price (`saleCouponId`).
    const saleCoupon = await saleCouponId("event_pass");
    // The currency and the customer half are read ONCE, here, so the builder is pure and `openWithSaleCoupon` can call it again without
    // the coupon. `priceId` is narrowed to a string by the refusal above; a closure would lose that narrowing on `price.price_id`.
    const currency = await preferredCurrency(orgId, req);
    const customerFacts = await customerForCheckout(isPayer ? sub?.stripe_customer_id : null, { name: user.display_name, email: user.email });
    const priceId = price.price_id;
    const session = await openWithSaleCoupon(
      "event_pass",
      saleCoupon,
      (discountCouponId) =>
        buildPassCheckoutParams({
          priceId,
          // Same rung as the price above, always: the metadata is what the webhook
          // and reconcile-on-return record, so a mismatch entitles the buyer to a
          // rung they did not pay for (or vice versa).
          passKey: pass_key,
          orgId,
          competitionId: competition_id,
          competitionName: comp.name,
          returnUrl,
          currency,
          // What the customer already has on file, so this checkout overwrites none of it (and its saved cards can be offered).
          customerFacts,
          customerId: (isPayer ? sub?.stripe_customer_id : null) ?? undefined,
          customerEmail: user.email,
          discountCouponId,
        }),
      (params) =>
        getStripe().checkout.sessions.create(
          withSeaznEnv(params),
          // Scope the key to the REQUESTING owner (org+comp+user). A double-click /
          // retry of the SAME owner's purchase still reuses one session (dedup,
          // ~24h). But two DIFFERENT owners racing the same comp send different
          // params (per-user customer_email) — an org+comp-only key would collide
          // and 400 on the param mismatch, so each owner mints a DISTINCT session;
          // the losing duplicate is caught by the pass auto-refund (P0-3b).
          //
          // Scoped by RUNG too (v17 #294) for exactly the same reason: an owner who
          // switches rung sends different params under the same key and would be
          // 400'd — stuck on whichever rung they clicked first.
          //
          // And by the PARAMETERS themselves (`passCheckoutIdempotencyKey`): they vary with what the
          // customer has on file, so a payer who saved a name or a street between two taps would
          // otherwise be refused by Stripe with a raw 500 for up to 24 hours. The sale coupon is one of those parameters, so a switch
          // flipped between two taps is a new key, never a replay of the other session; and a retry without a dead coupon is keyed by
          // its own params.
          { idempotencyKey: passCheckoutIdempotencyKey(params, { orgId, competitionId: competition_id, userId: user.id, passKey: pass_key }) },
        ),
    );

    return { client_secret: session.client_secret };
  });
}
