import "server-only";
// Stripe event processing: platform-charge disputes (see ./index.ts).
import type Stripe from "stripe";
import { sql } from "@/lib/db";
import { log } from "@/server/logger";
import { revokePassForReversedPayment } from "@/lib/billing";
import { findPackPurchase, recordPackRefund } from "@/lib/credits";
// The PURCHASE grant of a Seazn-credit pack lives in stream-credits-checkout.ts,
// shared with reconcile-on-return (Task 14 G1).
import { findStreamPurchase, recordStreamPackRefund } from "@/server/usecases/stream-credits";
import { isPassKey } from "@/lib/currency";
import { SEAT_ADDON } from "@/lib/seat-addons";
import { ORG_ADDON_FEATURE_KEY } from "@/lib/org-addons";
import { invalidateGroupEntitlements } from "@/lib/entitlements";
import { getStripe } from "@/lib/stripe";
import { STREAM_CLAWBACK_REASON, alertStreamClawback, notifyStaffDispute } from "./staff-alerts";
import { groupForCustomer, primaryOrgForGroup } from "./group-resolution";
import { paymentBelongsToSubscription } from "./subscription-charge";

// ---------------------------------------------------------------------------
// Platform-charge disputes (Task 7, P1-4, decisions §6.2)
// ---------------------------------------------------------------------------

/** The Stripe customer behind a dispute's charge, and the description Stripe wrote on it. A charge.dispute.* event
 *  carries `charge` as an id STRING, so reading either needs a charge retrieve — done OUTSIDE any tx and guarded on
 *  STRIPE_SECRET_KEY (mirroring platform-revenue); keyless envs skip it and the subscription branch no-ops.
 *  An already-expanded charge object (tests) is read inline, no Stripe call. */
async function disputedCharge(dispute: Stripe.Dispute): Promise<{ customer: string | null; description: string | null }> {
  const read = (c: Stripe.Charge) => ({
    customer: typeof c.customer === "string" ? c.customer : (c.customer?.id ?? null),
    description: c.description ?? null,
  });
  const charge = dispute.charge;
  if (typeof charge === "object" && charge) return read(charge);
  if (typeof charge === "string" && process.env.STRIPE_SECRET_KEY) {
    try {
      return read(await getStripe().charges.retrieve(charge));
    } catch {
      /* a retrieve failure must never block the webhook ACK */
    }
  }
  return { customer: null, description: null };
}

/** The organisation a staff alert about a wallet names: a member of the billing group whose wallet it is, or the organisation itself when the
 *  wallet is its own id (an organisation with no subscription row is a group of one). Null when the wallet is neither. */
async function orgOfWallet(walletId: string): Promise<string | null> {
  const inGroup = await primaryOrgForGroup(walletId);
  if (inGroup) return inGroup;
  const [own] = await sql<{ id: string }[]>`select id from organizations where id = ${walletId}`;
  return own?.id ?? null;
}

/**
 * Disputes on PLATFORM charges (decisions 2026-07-18 §6.2): `created` = flag +
 * staff alert; `closed lost` on a subscription charge = auto-downgrade the org;
 * `closed lost` on a pass charge = revoke the pass; `closed lost` on a credit
 * pack (AI or Seazn) = take the pack's credits back; `closed won` clears the
 * flag. Unlike a destination-charge dispute there is NO transfer to reverse —
 * a platform charge's money left the platform account directly, so recovery is
 * entitlement truth-up, never recoverDisputedTransfer. Registration + sponsor
 * handlers already no-op'd (no matching rows) before this runs; it is dispatched
 * LAST in both dispute cases.
 *
 * Replay-safe: the flag / clear / downgrade / revoke writes all converge, and
 * the staff breadcrumb + email never throw. Stripe calls (charge retrieve) stay
 * OUTSIDE any sql tx.
 */
export async function handlePlatformDispute(
  dispute: Stripe.Dispute,
  phase: "created" | "closed",
): Promise<boolean> {
  const intent =
    typeof dispute.payment_intent === "string" ? dispute.payment_intent : dispute.payment_intent?.id;

  // Pass charge? Matched by payment intent — works keyless. `pass_key` comes
  // along so the staff alert names the RUNG that was actually bought (v17 #294):
  // a disputed $59 Event Pass L labelled "Event Pass" sends whoever triages it
  // hunting for a $29 charge that never existed.
  if (intent) {
    const [pass] = await sql<{ org_id: string; pass_key: string }[]>`
      select org_id, pass_key from competition_passes where stripe_payment_intent = ${intent}`;
    // A lost dispute is a refund by another name: the pass and what is left of its
    // credits go, and the payment is remembered.
    if (phase === "closed" && dispute.status === "lost") await revokePassForReversedPayment(intent);
    if (pass) {
      // isPassKey, not a cast: the column is `not null default 'event_pass'` and
      // a row written before #294 (or by a future rung this build predates) must
      // still produce a valid label rather than a missing i18n key.
      await notifyStaffDispute(
        isPassKey(pass.pass_key) ? pass.pass_key : "event_pass",
        pass.org_id,
        dispute,
        phase,
      );
      return true;
    }

    // Match-credit pack charge? Also matched by payment intent (streaming R1,
    // OWNER RULING 2026-09-28). This MUST sit ahead of the subscription branch
    // below: that one matches on the Stripe CUSTOMER and returns false for a
    // pack charge, so a disputed pack would fall out of the dispatcher entirely
    // — a `created` would throw and retry forever, a lost `closed` would leave
    // the credits with a customer who took the money back.
    const stream = await findStreamPurchase(sql, intent);
    if (stream) {
      if (phase === "closed" && dispute.status === "lost") {
        // The SAME writer, the SAME key (`stream_pack_refund:${intent}`) as the
        // refund arm — a dispute AFTER a refund cannot double-claw, and the key
        // is what makes that true where the refund WROTE a row: the balance cap
        // cannot, because an org that has since bought another pack has a
        // non-zero balance again. Where the refund clawed nothing there is no
        // key, and the writer's attribution bound is what holds instead.
        const res = await recordStreamPackRefund({ paymentIntentId: intent, via: "dispute", reference: dispute.id });
        // The ruling says a lost dispute claws back ON THE SAME TERMS as a
        // refund, and the staff alert is part of those terms. Without these two
        // lines a lost dispute is the only money write on this path with no
        // figure anywhere a human reads: the ledger row is the whole trail,
        // `notifyStaffDispute`'s audit detail carries no credit counts, and the
        // outcome copy says "capped at the balance left" without saying by how
        // much. Same condition as the refund arm, so the two cannot drift.
        log.info(
          { disputeId: dispute.id, intent, orgId: res.orgId, purchased: res.purchased, clawedBack: res.clawedBack, applied: res.applied },
          "billing: match-credit pack clawed back on a lost dispute",
        );
        if (res.matched && res.clawedBack < res.purchased) {
          await alertStreamClawback({
            shape: "lost",
            refType: "dispute",
            refId: dispute.id,
            orgId: res.orgId ?? stream.orgId,
            purchased: res.purchased,
            clawedBack: res.clawedBack,
            reason: STREAM_CLAWBACK_REASON.short,
          });
        }
      }
      await notifyStaffDispute("stream_credits", stream.orgId, dispute, phase);
      return true;
    }

    // AI credit pack charge? Matched by payment intent too, from the `pack_purchase` row that granted it, and ahead of the subscription branch for
    // the same reason as the pack above: that branch matches on the Stripe CUSTOMER and returns false for a pack, so a disputed pack fell out
    // of the dispatcher — a `created` failed for the sweeper to retry for ever, and a lost `closed` reached only the question of whether the
    // payment bought a pass, leaving the credits with the organisation that took its money back.
    //
    // A lost dispute takes the credits back on the terms of a full refund, by the same writer and the same key (`pack_refund:${intent}`), so a
    // dispute after a refund, or the other way round, takes nothing twice: at most what this payment granted and has not been spent since (a
    // pack bought later is never what goes back), only from the `pack` bucket (never the monthly allowance), from the wallet that was
    // credited, which for a billing group is the group's. A dispute that is won, or still open, takes nothing.
    const aiPack = await findPackPurchase(sql, intent);
    if (aiPack) {
      let taken = 0;
      if (phase === "closed" && dispute.status === "lost") {
        const res = await recordPackRefund(intent);
        // What this payment's take-back holds in total, not this call's: a redelivery after a failed ACK finds the key taken and writes
        // nothing, and the alert must still say what the first call took.
        taken = res.takenBack;
        log.info(
          { disputeId: dispute.id, intent, walletId: aiPack.walletId, purchased: aiPack.credits, takenBack: res.takenBack },
          "billing: AI credit pack clawed back on a lost dispute",
        );
      }
      await notifyStaffDispute("ai_credits", (await orgOfWallet(aiPack.walletId)) ?? aiPack.walletId, dispute, phase, { taken, purchased: aiPack.credits });
      return true;
    }
  }

  // Subscription charge? Matched by the Stripe customer on the charge.
  const { customer, description } = await disputedCharge(dispute);
  if (!customer) return false;
  const subscriptionId = await groupForCustomer(customer);
  if (!subscriptionId) return false; // not a platform subscription charge
  // The customer does not say what the charge was for: a group's payer pays for a pass, an AI credit pack and a Seazn credit pack on the GROUP's
  // own customer too. The subscription's arm below acts only on a charge that belongs to the subscription, so a purchase whose row is not here
  // (not recorded yet, taken back already, or a product whose disputes are not matched by payment) is not this arm's: unmatched, the dispatcher
  // keeps a `created` for the sweeper's retry and asks the pass question of a lost `closed` (dispatch.ts, unrecorded-pass.ts). One Stripe
  // question per delivery, asked only here and only when the charge's own description does not say.
  if (intent && !(await paymentBelongsToSubscription(intent, description))) return false;
  // The dispute is against the GROUP's invoice; staff notification still needs
  // one org to name, so the group's primary org stands in for it.
  const orgId = await primaryOrgForGroup(subscriptionId);
  if (!orgId) return false;

  if (phase === "created") {
    // coalesce keeps the FIRST flag time so a duplicate created (or a manual
    // /admin/billing-events re-process) never re-stamps disputed_at — mirrors
    // sponsors.ts's created path.
    await sql`update subscriptions set disputed_at = coalesce(disputed_at, now()),
              dispute_id = ${dispute.id}, updated_at = now() where id = ${subscriptionId}`;
  } else if (dispute.status === "won") {
    // Guard on dispute_id: a win resolving long after the customer re-bought
    // clears ONLY the flag it set, never a newer dispute's — and clears
    // dispute_id too so no sticky flag is left behind.
    await sql`update subscriptions set disputed_at = null, dispute_id = null, updated_at = now()
              where id = ${subscriptionId} and dispute_id = ${dispute.id}`;
  } else if (dispute.status === "lost") {
    // Same guard: a stale loss (60+ days on) must not clobber a subscription the
    // customer has since renewed/re-bought under a different (or no) dispute.
    await sql`update subscriptions set plan_key = 'community', status = 'canceled',
              updated_at = now() where id = ${subscriptionId} and dispute_id = ${dispute.id}`;
    // The plan is one axis; recurring add-ons sit on TOP of it (#331). Losing a
    // dispute is churn by another route — nothing else cancels these rows on
    // this path, because syncOrgAddonsForSubscription runs only on
    // `customer.subscription.updated`, which a dispute never emits — so the
    // group kept `community base + N` on orgs.max_owned AND members.max, for
    // ever and unpaid. Scoped exactly like the churn cancel: these two
    // Stripe-billed families only, `stripe_item_id is not null` so an
    // ADMIN-granted comp (SPEC-3, status='granted', null item id) survives, and
    // FROZEN rather than deleted so the qty stays for history and a re-buy.
    // Guarded on dispute_id like the update above — via `exists`, since the
    // update may have to fire on a group whose plan row was already community —
    // so a stale loss that clobbered no plan strips no capacity either.
    await sql`
      update org_addons set status = 'canceled'
       where wallet_id = ${subscriptionId}
         and feature_key in ${sql([ORG_ADDON_FEATURE_KEY, SEAT_ADDON.featureKey])}
         and stripe_item_id is not null and status = 'active'
         and exists (select 1 from subscriptions s
                      where s.id = ${subscriptionId} and s.dispute_id = ${dispute.id})`;
    // A lost dispute cancels the plan for every org in the group.
    await invalidateGroupEntitlements(subscriptionId);
  }
  await notifyStaffDispute("subscription", orgId, dispute, phase);
  return true;
}
