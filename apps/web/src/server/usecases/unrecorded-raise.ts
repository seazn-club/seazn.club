import "server-only";
// What became of a Stripe write sent from INSIDE a database transaction that then failed, and the report when a raise that bills may
// be at Stripe with nothing here recording it.
//
// Two callers send a raise before their commit (Stripe first, then commit): an attach's plan item
// (billing-groups.ts attachOrgToGroup) and a staff change of extra-organisation places (extra-orgs.ts staffSetExtraOrgPlaces). Both
// classify a failure the same way and report it the same way, so the rule lives here once.
import { log } from "@/server/logger";
import { captureError } from "@/lib/sentry";
import { unrecordedRaiseAlertEmail, type RaiseItems } from "@/lib/email";
import { isStripeRefusal } from "@/lib/subscription-items";
import { queueStaffAlert } from "@/server/usecases/staff-alert";

/** When a raise bills: charged to the card now (a yearly bill, `always_invoice`), or on the next invoice (a monthly one). */
export type RaiseTiming = "now" | "next_invoice";

/** What a transaction's Stripe update did on the wire: sent; answered with success; whether it was a raise, which bills; and, for a
 *  raise, when it bills. A caller whose transaction can still fail AFTER the update marks these as it goes, so its failure path knows
 *  whether Stripe may hold a change it never recorded. */
export type StripeWrite = {
  sent: boolean;
  answered: boolean;
  raise: boolean;
  timing?: RaiseTiming;
  /** The item's quantity before the update, and the quantity it was sent to: what a caller puts back after a failure. */
  from?: number;
  to?: number;
};

/**
 * What became of a transaction's Stripe update, once the transaction has failed:
 *  - `refused`: Stripe answered with a 4xx (`isStripeRefusal`), so it applied nothing;
 *  - `accepted`: Stripe answered with success, and something AFTER it failed (a later write, the commit), so it applied the update;
 *  - `unknown`: the call threw without a refusal — no answer, a 5xx, a 409/429 answered to the SDK's re-send of a keyed request
 *    (`isStripeRefusal`), or a throw that is not Stripe's — so it may have applied it.
 */
export type SentWriteOutcome = "refused" | "accepted" | "unknown";

export function sentWriteOutcome(w: StripeWrite, err: unknown): SentWriteOutcome {
  if (w.answered) return "accepted";
  return isStripeRefusal(err) ? "refused" : "unknown";
}

/** Which change the raise was for. */
export type RaiseSource = "attach" | "extra_org_places";

export type UnrecordedRaise = {
  source: RaiseSource;
  /** The organisation the change was made from (the attached org, or the org staff changed the places of). */
  orgId: string;
  /** The billing group (subscriptions.id). */
  subscriptionId: string;
  stripeSubscriptionId: string | null;
  outcome: SentWriteOutcome;
  /** Whether the item was put back after the failure. */
  restored: boolean;
  /** A raise that moved two items (over the cap): both, and where each stands now (re-review 2, m-1). */
  items?: RaiseItems;
  /** Unix seconds the raise was priced at: with the source and the org, what makes one incident one alert. */
  prorationDate: number;
  err: unknown;
};

/**
 * A raise Stripe applied, or may have applied, for a change that did not commit, left for a human: the payer may have been charged for
 * something that is not on the bill, and nothing here could put it right.
 *
 * The caller reports every raise whose outcome is not a refusal : UNKNOWN (no answer, a
 * Stripe 5xx, a 409/429 on the SDK's re-send), even after the item was put back, because whether the card was charged is not known;
 * applied, and putting the item back FAILED; and applied and put back, because the payer paid for something nothing stands on until
 * they act on it.
 *
 * Three ways, because each reaches a different person: the log line (Sentry Logs), a Sentry ISSUE (`captureError`; a log line alone
 * pages nobody), and a staff email on the outbox (kind `staff_billing_raise_unrecorded`), queued on the
 * pool, never on the failed transaction, once per source, org and priced moment. Never throws: `queueStaffAlert` logs and drops an
 * alert it cannot queue.
 *
 * A process killed between the Stripe answer and the commit (a deploy) reaches neither the undo nor this report. It is a known residual.
 */
export async function reportUnrecordedRaise(a: UnrecordedRaise): Promise<void> {
  const fields = {
    source: a.source,
    orgId: a.orgId,
    subscriptionId: a.subscriptionId,
    stripeSubscriptionId: a.stripeSubscriptionId,
    outcome: a.outcome,
    restored: a.restored,
    ...(a.items ? { items: a.items } : {}),
  };
  log.error(
    { ...fields, err: a.err },
    a.source === "attach"
      ? "billing: attach — Stripe may have billed a raise for an organisation that is not on the bill"
      : "billing: extra organisation places — Stripe may have billed a raise that is not on the bill",
  );
  captureError(a.err, {
    orgId: a.orgId,
    route: a.source === "attach" ? "billing-group-attach" : "admin-extra-org-places",
    extra: fields,
  });
  await queueStaffAlert({
    kind: "staff_billing_raise_unrecorded",
    refType: "subscription",
    id: a.subscriptionId,
    suffix: `${a.source}:${a.orgId}:${a.prorationDate}`,
    render: () =>
      unrecordedRaiseAlertEmail({
        source: a.source,
        subscriptionId: a.subscriptionId,
        stripeSubscriptionId: a.stripeSubscriptionId,
        orgId: a.orgId,
        outcome: a.outcome,
        restored: a.restored,
        items: a.items,
      }),
  });
}
