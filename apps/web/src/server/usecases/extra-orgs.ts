import "server-only";
import { getStripe } from "@/lib/stripe";
import { sql, type Tx } from "@/lib/db";
import { HttpError } from "@/lib/errors";
import { hasLiveSubscription } from "@/lib/subscription-status";
import { assertPriceBillsQuantity } from "@/lib/billing";
import { billablePlanQuantity, capacityBasis, MAX_EXTRA_ORGS, ridersInUse, type CapacityBasis } from "@/lib/billing-group";
import { syncGroupQuantityTx } from "@/server/usecases/billing-groups";
import { log } from "@/server/logger";
import {
  ORG_ADDON_FEATURE_KEY,
  orgAddonForPlan,
  orgAddonPriceMinor,
  planHasOrgAddon,
  resolveOrgAddonPriceId,
  isOrgAddonItem,
} from "@/lib/org-addons";
import {
  authenticationRequiredError,
  cardDeclinedError,
  isAuthenticationRequired,
  isPaymentDecline,
  isStripeError,
  itemCadence,
  planItem,
  raiseParams,
  type BillingCadence,
} from "@/lib/subscription-items";
import type Stripe from "stripe";
import { isSupportedCurrency } from "@/lib/currency";
import { extraOrgPlacesChangedEmail } from "@/lib/email";
import type { ExtraOrgPlacesTiming } from "@/lib/email-templates";
import { enqueueEmail, expiryWithin, recipientLocale } from "@/server/email-outbox";
import { billingPayer, billingUrl } from "@/server/usecases/billing-events/lifecycle-mail";
import { reportUnrecordedRaise, sentWriteOutcome, type StripeWrite } from "@/server/usecases/unrecorded-raise";
import type { RaiseItems } from "@/lib/email";

/** Re-exported, not defined here: the bound lives in `lib/billing-group.ts`
 *  beside the capacity arithmetic. Existing importers are unaffected. */
export { MAX_EXTRA_ORGS };

/** The 409 for a group with no live paid subscription: nothing to put a place on. */
const NOT_LIVE = "Extra organisations require an active paid subscription.";
/** The 409 for a plan that sells no extra-organisation place (on any cycle, or on the bill's own). */
const noRiderOn = (planKey: string) => `Extra organisations are not available on the ${planKey} plan.`;

/**
 * How a change of places is billed (see `applyExtraOrgPlaces`): the staff path (`staffSetExtraOrgPlaces`), the only one now that
 * extra organisation places are staff-only. Places up to the period's paid mark are free, places above
 * it are billed by the bill's cadence (`raiseParams`) at the pinned moment, and every Stripe write is marked on `write` as it goes.
 * The mark is the group row's, with the period it was charged in (`placesPaidThisPeriod` reads it against the bill's current period).
 */
type PlacesBilling = {
  paidMark: number;
  paidPeriodStart: Date | null;
  trialing: boolean;
  prorationDate: number;
  /** A raise an earlier attempt sent whose outcome is unknown and which may still land (`staffPlacesFailure`); null if none. */
  intent: RaiseIntent | null;
  /** What the PLAN item should bill with `places` paid extra-organisation places (`billablePlanQuantity`). */
  planAt: (places: number) => number;
  write: PlacesWrite;
};

/**
 * A staff raise whose outcome is unknown and which may still land at Stripe: kept on the group row
 * (`subscriptions.extra_org_places_raise_intent`) by the failure path, so the retry of the same count in the same period is the SAME
 * request under the SAME idempotency key (`placesRaiseKey`), which Stripe answers from its store instead of billing it twice; or, when
 * the rider already holds `to`, the record of a raise that landed after its attempt failed. `previous` is what was billed before that
 * attempt, `from` the quantity the raise was sent from, `prorationDate` the moment it was priced at, `periodStart` its period, and
 * `plan` the plan item's move when the raise carried it (over the cap): one update, so it lands or not with the rider.
 */
export type RaiseIntent = {
  previous: number;
  from: number;
  to: number;
  prorationDate: number;
  periodStart: number;
  plan?: PlanMove;
};

/** The plan item's quantity before and after a raise that moved organisations off it onto paid places. */
type PlanMove = { from: number; to: number };

/** How long a kept raise is sent again under its own key: Stripe keeps a key's answer for at least 24 hours. */
const RAISE_INTENT_TTL_S = 23 * 60 * 60;

/** The kept raise as the group row holds it (jsonb), or null when it is absent or not one. */
function parseRaiseIntent(raw: unknown): RaiseIntent | null {
  if (typeof raw !== "object" || raw === null) return null;
  const r = raw as Record<string, unknown>;
  const keys = ["previous", "from", "to", "prorationDate", "periodStart"] as const;
  if (!keys.every((k) => Number.isSafeInteger(r[k]) && (r[k] as number) >= 0)) return null;
  const intent = { previous: r.previous, from: r.from, to: r.to, prorationDate: r.prorationDate, periodStart: r.periodStart } as RaiseIntent;
  const plan = r.plan as Record<string, unknown> | null | undefined;
  if (plan !== undefined && plan !== null) {
    if (typeof plan !== "object" || !Number.isSafeInteger(plan.from) || !Number.isSafeInteger(plan.to)) return null;
    intent.plan = { from: plan.from as number, to: plan.to as number };
  }
  return intent;
}

/** The kept raise that still speaks for this bill: in its current period, within the key's life. Whatever count is saved now. */
function keptRaise(billing: { intent: RaiseIntent | null; prorationDate: number }, live: Stripe.Subscription): RaiseIntent | null {
  const i = billing.intent;
  if (!i) return null;
  if (i.periodStart !== (planItem(live)?.current_period_start ?? null)) return null;
  const age = billing.prorationDate - i.prorationDate;
  return age >= 0 && age < RAISE_INTENT_TTL_S ? i : null;
}

/** What `applyExtraOrgPlaces` did. `wrote` is false only for the staff no-op (the count Stripe already holds). */
type AppliedPlaces = {
  previous: number;
  wrote: boolean;
  charged: boolean;
  timing: ExtraOrgPlacesTiming;
  /** The bill's cycle, read off its plan item; null only when nothing was written. */
  cadence: BillingCadence | null;
  /** The bill's currency as Stripe holds it, when it sent one. */
  currency: string | null;
  /** The start of the plan item's current period (unix seconds), on the staff path; what a charge is recorded against. */
  periodStart?: number | null;
  /** The plan item's move the raise carried, or a landed kept raise's: its seats leave `quantity_paid`. */
  planMoved?: PlanMove | null;
  /** A raise over the cap charged now: the total of the invoice its one update cut (minor units, negative for a net credit), which the
   *  payer's notice reads (re-review 2, m-4). Null when no invoice was cut, or it could not be read. */
  invoiceTotalMinor?: number | null;
  /** The same for a raise over the cap LEFT FOR THE NEXT INVOICE (a monthly bill): the net of the pending invoice items its one update
   *  booked (the places' charge and the plan seats' credit), in minor units, before tax. Null when the raise carried no plan credit, or the
   *  items could not be read, or the update booked none (an answer replayed from Stripe's store): the notice then says what its timing says. */
  pendingNetMinor?: number | null;
};

/**
 * How many extra-organisation places the bill's CURRENT period has already been charged for: the group's
 * paid mark when it belongs to the period the plan item is in now (`current_period_start`), else 0. A mark from any other period
 * paid for nothing in this one: a renewal whose invoice.payment_succeeded has not been recorded yet, a monthly <-> yearly switch (it re-anchors
 * the cycle), a new checkout onto the same group. A mark with no period, or a bill that reports none, is 0 too.
 */
export function placesPaidThisPeriod(mark: number, markPeriodStart: Date | null, periodStart: number | null): number {
  if (markPeriodStart === null || periodStart === null) return 0;
  return Math.floor(markPeriodStart.getTime() / 1000) === periodStart ? mark : 0;
}

/**
 * Record that the billing period starting at `periodStart` (unix seconds) has been charged for `places` extra-organisation places:
 * raised to it within the same period, replaced by it for a new one. Never for an OLDER period than the one recorded, so a late
 * replay of last period's renewal cannot overwrite this period's mark. One statement, so a writer outside a transaction needs no read
 * first; it waits on the row lock a staff change holds across its Stripe writes.
 */
export async function recordPlacesPaid(
  db: Tx | typeof sql,
  a: { subscriptionId: string; places: number; periodStart: number },
): Promise<void> {
  await db`
    update subscriptions
       set extra_org_places_paid = case when extra_org_places_paid_period_start = to_timestamp(${a.periodStart})
                                        then greatest(extra_org_places_paid, ${a.places}) else ${a.places} end,
           extra_org_places_paid_period_start = to_timestamp(${a.periodStart})
     where id = ${a.subscriptionId}
       and (extra_org_places_paid_period_start is null or extra_org_places_paid_period_start <= to_timestamp(${a.periodStart}))`;
}

/**
 * The extra-organisation places of one billing group, set to `count` in STRIPE — the core of `staffSetExtraOrgPlaces`, the one path
 * that changes them now that they are staff-only. It writes Stripe ONLY: the org_addons row is written by
 * the customer.subscription.updated webhook (syncOrgAddonsForSubscription), the single writer, so Stripe and the DB can never diverge.
 *
 * Reads the live subscription ONCE and derives everything from that read: how many places are billed now (`previous`, across
 * duplicate items), the usage floor a reduction may not go below (423), the bill's cycle (the rider bills on the plan's) and the item that survives. Refusals all come before the first write.
 */
async function applyExtraOrgPlaces(a: {
  subscriptionId: string;
  planKey: string;
  stripeSubId: string;
  count: number;
  /** The lowest count a reduction may go to, given what is billed now (`ridersInUse` on the group's capacity basis). */
  floor: (purchased: number) => Promise<number>;
  billing: PlacesBilling;
}): Promise<AppliedPlaces> {
  const { stripeSubId, count, billing } = a;
  const live = await getStripe().subscriptions.retrieve(stripeSubId);
  const currency = typeof live.currency === "string" && live.currency ? live.currency : null;
  // FILTER, not find. "There is only ever one org-addon item" is an
  // assumption, not an invariant: two concurrent calls both see an empty item
  // list and both create one. A `find` would then see only the first, so a
  // cancel would strand the second (billed for ever, invisible to the UI), the
  // previous count would be understated, and the resolver — which SUMS
  // org_addons rows — would quietly hand out double the cap. Every branch
  // below therefore reconciles the whole set down to at most one item.
  const addonItems = live.items.data.filter((it) => isOrgAddonItem(it));
  // The total the customer is actually being billed for, across duplicates.
  // The usage floor reads this, so a stranded second item cannot make it
  // compute against the wrong number.
  const previousExtraOrgs = addonItems.reduce((n, it) => n + (it.quantity ?? 0), 0);

  // A raise an earlier staff attempt kept because it may have landed. Saved again at its count, this change repeats it
  // (`intent`). Found landed while ANOTHER count is saved (`landed`), it was charged and is recorded first.
  const kept = keptRaise(billing, live);
  const intent = kept && kept.to === count ? kept : null;
  const landed = kept && kept.to !== count && kept.to === previousExtraOrgs ? kept : null;
  // A staff save of the count Stripe already holds changes nothing: no Stripe write, no audit row, no payer email (Review Focus 5) —
  // unless it is the count a kept raise was sent to, which has then landed and is recorded (`staffWrite`).
  if (count === previousExtraOrgs && intent?.to !== previousExtraOrgs) {
    return { previous: previousExtraOrgs, wrote: false, charged: false, timing: "none", cadence: null, currency };
  }

  // The usage floor. Caps here are ADMISSION-ONLY — `assertMayOwnAnotherOrg`
  // and `assertWithinGroupCap` both check `count + 1 > limit` on the way IN and
  // are never re-evaluated against organisations that already exist. Without
  // this, the add-on is optional after month one: buy it, create org #11,
  // cancel it, and the group keeps 11 working organisations while paying for
  // 10 — the "silent reseller" V314__billing_groups.sql:244-245 names.
  //
  // Only REDUCTIONS are checked. Since `ridersInUse` is clamped to the
  // riders actually purchased, this condition is now provably REDUNDANT for
  // correctness — `floor <= previousExtraOrgs`, so `count >= previousExtraOrgs`
  // already implies `count >= floor`. It survives purely to skip three queries
  // on the common increase path; removing it would change no answer.
  if (count < previousExtraOrgs) {
    const floor = await a.floor(previousExtraOrgs);
    if (count < floor) {
      throw new HttpError(
        423,
        `This billing group is using ${floor} extra organisation(s); it cannot go below that ` +
          `until one is moved out of the group.`,
      );
    }
  }

  return staffWrite({ ...a, billing, live, addonItems, previous: previousExtraOrgs, currency, intent, landed });
}

/**
 * The rider this bill takes: the plan item's cycle and the catalog entry for the plan on it. Read before anything writes to Stripe: no
 * plan item, or a cycle no rider is sold on, is a refusal with nothing changed — never a rider priced on a guessed cycle.
 */
function riderFor(live: Stripe.Subscription, planKey: string) {
  const plan = planItem(live);
  if (!plan) throw new HttpError(500, "Subscription has no plan item.");
  const cadence = itemCadence(plan);
  const addon = orgAddonForPlan(planKey, cadence);
  if (!addon) throw new HttpError(409, noRiderOn(planKey));
  return { cadence, addon };
}

/** What a staff change's Stripe writes did (see `StripeWrite`), plus what the failure path needs to put the rider back: how many
 *  places it held before the change, and the quantity a raise that Stripe ANSWERED took it to (the places this period has then paid
 *  for, whatever becomes of the transaction). */
type PlacesWrite = StripeWrite & {
  previous: number | null;
  /** The raise, once it is on the wire: what the failure path records as paid, or keeps for the retry. */
  raising: RaiseIntent | null;
  periodStart: number | null;
  /** A landed kept raise this change found: recorded by the failure path too, since the change's transaction is gone. */
  landed: RaiseIntent | null;
};

/**
 * The staff path's Stripe writes.
 *
 * The period's paid mark (`subscriptions.extra_org_places_paid`) is how many places this period has already been charged for; it is
 * stamped with the period it was charged in, and a mark from any other period counts as 0 (`placesPaidThisPeriod`). So:
 *  - a lowering, or a raise that stays within `max(previous, paid mark)`: ONE write, `proration_behavior: "none"`. Nothing is refunded
 *    on the way down and nothing is charged on the way back up, so no place is ever paid for twice in a period;
 *  - a raise above it: the places up to the paid mark are put back first with `none` (R1: a staff raise never prorates a place
 *    already paid this period), then the rest are raised with `raiseParams(cadence)` — prorated onto the next invoice on a monthly
 *    bill, invoiced and charged at once (`error_if_incomplete`) on a yearly one — at the PINNED `proration_date`, with an idempotency
 *    key, so a repeat of the same raise cannot bill twice. The raise is always the LAST Stripe write, so `write.answered` speaks for it;
 *  - 0: every rider item is deleted with `none`.
 * A trial bills nothing until it converts, so on a trialing bill every write is `none` and nothing is charged (the conversion's
 * renewal sets the paid mark).
 *
 * Duplicates and an item stranded on another price are reconciled (deleted with `create_prorations`: a SWAP, not a customer
 * choosing to stop), and the credited places are put back onto the current price at `previous`, prorated, before the steps above, so a swap's
 * credit is never turned into free places.
 *
 * Over the cap: when the charged places move organisations off the PLAN item (they were billed on it this period; the
 * rider bills them from now), the raise is ONE `subscriptions.update` carrying both items — the plan item down, the rider up — under
 * the raise's billing and key. Stripe prorates them together, so the plan seats' credit lands on the SAME invoice as the places'
 * charge: on a yearly bill the card is charged the difference at the click, never the places now and the credit at the renewal. A
 * decline refuses the whole update, so neither item moves.
 */
async function staffWrite(a: {
  subscriptionId: string;
  planKey: string;
  stripeSubId: string;
  count: number;
  billing: PlacesBilling;
  live: Stripe.Subscription;
  addonItems: Stripe.SubscriptionItem[];
  previous: number;
  currency: string | null;
  /** The kept raise this change repeats (same count), if any. */
  intent: RaiseIntent | null;
  /** A kept raise that landed, while another count is saved, if any. */
  landed: RaiseIntent | null;
}): Promise<AppliedPlaces> {
  const { subscriptionId, planKey, stripeSubId, count, billing, addonItems, previous, currency, intent, landed } = a;
  const stripe = getStripe();
  const w = billing.write;
  w.previous = previous;
  w.landed = landed;
  const { cadence, addon } = riderFor(a.live, planKey);
  // The period a charge belongs to, and what it has been charged for already.
  const periodStart = planItem(a.live)?.current_period_start ?? null;
  w.periodStart = periodStart;
  // A raise above what is billed now may be charged, and a charge with no period to record it against would make the next raise in
  // the same period charge again. Stripe always sends the period; refuse, with nothing written, if it does not.
  if (count > previous && !billing.trialing && periodStart === null) {
    throw new HttpError(500, "The subscription's plan item reports no current period.");
  }
  const paidMark = placesPaidThisPeriod(billing.paidMark, billing.paidPeriodStart, periodStart);
  // The kept raise landed after its attempt failed: Stripe billed it once, and this records it, with no write.
  if (intent && previous === intent.to) {
    const timing = raiseParams(cadence).proration_behavior === "always_invoice" ? "now" : "next_invoice";
    return { previous: intent.previous, wrote: true, charged: true, timing, cadence, currency, periodStart, planMoved: intent.plan ?? null };
  }
  // A landed kept raise (`landed`) needs no term here: Stripe holds its places, so `previous` already counts them. It is recorded, as
  // paid for its period, by the caller's transaction.
  const free = billing.trialing ? Number.POSITIVE_INFINITY : Math.max(previous, paidMark);
  // Over the cap: the charged places move organisations off the plan item, which the raise then carries. Decided, and
  // the plan item's price checked, before any write: a legacy per-unit price is a refusal with nothing changed.
  const plan = planItem(a.live)!;
  const planTo = billing.planAt(count);
  const planMove: PlanMove | null =
    count > free && planTo !== billing.planAt(previous) && planTo < (plan.quantity ?? 0) ? { from: plan.quantity ?? 0, to: planTo } : null;
  if (planMove) {
    assertPriceBillsQuantity({ priceId: plan.price.id, billingScheme: plan.price.billing_scheme, quantity: planMove.to, subscriptionId });
  }
  /** Marks a write on the wire, runs it, and marks its answer: the failure path reads both (`sentWriteOutcome`). */
  const send = async <T>(raise: boolean, call: () => Promise<T>): Promise<T> => {
    w.sent = true;
    w.answered = false;
    if (raise) w.raise = true;
    const out = await call();
    w.answered = true;
    return out;
  };

  if (count === 0) {
    for (const item of addonItems) await send(false, () => stripe.subscriptionItems.del(item.id, { proration_behavior: "none" }));
    return { previous, wrote: true, charged: false, timing: "none", cadence, currency, periodStart };
  }

  const survivor = addonItems.find((it) => it.price?.lookup_key === addon.lookupKey) ?? null;
  // Resolved before any write: a catalog that is not synced (503) is a refusal with nothing changed, never a reconcile that deleted
  // the working rider and then failed to create its replacement.
  const priceId = survivor ? null : await resolveOrgAddonPriceId(planKey, cadence);
  let itemId: string | null = survivor?.id ?? null;
  let held = survivor?.quantity ?? 0;

  /** Put the rider at `quantity`, billed as `billed` says: an update of the item, or its creation when there is none yet. */
  const put = async (
    quantity: number,
    raise: boolean,
    billed: { proration_behavior: Stripe.SubscriptionItemUpdateParams.ProrationBehavior; payment_behavior?: "error_if_incomplete"; proration_date?: number },
    opts?: Stripe.RequestOptions,
  ) => {
    if (itemId) {
      const id = itemId;
      await send(raise, () => stripe.subscriptionItems.update(id, { quantity, ...billed }, opts));
    } else {
      const created = await send(raise, () =>
        stripe.subscriptionItems.create(
          // The metadata stamp. NOT optional: recognition (isOrgAddonItem) normally goes through price.lookup_key, but a drift
          // replacement moves the key with `transfer_lookup_key`, so a live item reports `lookup_key: null` and recognition falls
          // ENTIRELY to this stamp; the webhook sweep cancels every org-addon row whose item it no longer recognises.
          { subscription: stripeSubId, price: priceId!, quantity, ...billed, metadata: { feature_key: ORG_ADDON_FEATURE_KEY } },
          opts,
        ),
      );
      if (!created?.id) throw new HttpError(500, "Stripe created a rider item with no id.");
      itemId = created.id;
    }
    held = quantity;
  };

  // The reconcile (a SWAP): everything that is not the survivor goes, credited pro-rata, and the survivor carries `previous`.
  for (const item of addonItems) {
    if (survivor && item.id === survivor.id) continue;
    await send(false, () => stripe.subscriptionItems.del(item.id, { proration_behavior: "create_prorations" }));
  }
  if (held !== previous) await put(previous, false, { proration_behavior: "create_prorations" });

  if (count <= free) {
    await put(count, false, { proration_behavior: "none" });
    return { previous, wrote: true, charged: false, timing: "none", cadence, currency, periodStart };
  }
  // R1: the places this period already paid for come back free, and only the rest is billed.
  if (free > held) await put(free, false, { proration_behavior: "none" });
  const from = held;
  const raise = raiseParams(cadence);
  // The same raise as a kept one (same from, same to, same period) is sent as THAT request: its priced moment, so its key and its
  // parameters, which Stripe answers from its store if the first send ran. Otherwise priced now.
  const sameRaise = intent !== null && intent.from === from && (intent.plan?.to ?? null) === (planMove?.to ?? null);
  const prorationDate = sameRaise ? intent.prorationDate : billing.prorationDate;
  const key = placesRaiseKey({ subscriptionId, from, to: count, prorationDate, planTo: planMove?.to });
  // A raise has a period: staffWrite refused above, before any write, when the bill reports none.
  w.raising = { previous, from, to: count, prorationDate, periodStart: periodStart!, ...(planMove ? { plan: planMove } : {}) };
  let invoiceTotalMinor: number | null = null;
  // A raise over the cap left for the next invoice books its charge and its credit as pending invoice items: which items THIS update
  // booked is told by what was pending before it, and their net is what the payer's notice reads (a monthly bill's counterpart of the
  // invoice total above). Read around the update, never part of it: a failed read only costs the notice its precision.
  const customerId = customerIdOf(a.live.customer);
  const pendingBefore = planMove && raise.proration_behavior !== "always_invoice" ? await pendingItems(customerId) : null;
  if (planMove) {
    // ONE update: the plan item and the rider, billed together.
    const rider: Stripe.SubscriptionUpdateParams.Item = itemId
      ? { id: itemId, quantity: count }
      : { price: priceId!, quantity: count, metadata: { feature_key: ORG_ADDON_FEATURE_KEY } };
    const updated = await send(true, () =>
      stripe.subscriptions.update(
        stripeSubId,
        {
          items: [{ id: plan.id, quantity: planMove.to }, rider],
          ...raise,
          proration_date: prorationDate,
          expand: ["latest_invoice"],
        },
        { idempotencyKey: key },
      ),
    );
    // Invoiced at once, the raise is on the invoice this update cut, where the places' charge and the plan seats' credit net out: its
    // total, not the cadence, says whether the payer was charged today (re-review 2, m-4). Left for the next invoice, the update cut
    // none, and the subscription's latest invoice is an older one: not read.
    if (raise.proration_behavior === "always_invoice") invoiceTotalMinor = invoiceTotal(updated.latest_invoice);
  } else {
    await put(count, true, { ...raise, proration_date: prorationDate }, { idempotencyKey: key });
  }
  const pendingNetMinor = pendingBefore ? await pendingNetSince(customerId, pendingBefore) : null;
  return {
    previous,
    wrote: true,
    charged: true,
    timing: raise.proration_behavior === "always_invoice" ? "now" : "next_invoice",
    cadence,
    currency,
    periodStart,
    planMoved: planMove,
    invoiceTotalMinor,
    pendingNetMinor,
  };
}

/** A Stripe customer id, from an id or an expanded customer; null for none or a deleted one. */
function customerIdOf(c: string | Stripe.Customer | Stripe.DeletedCustomer | null | undefined): string | null {
  if (typeof c === "string") return c;
  return c && !("deleted" in c && c.deleted) ? c.id : null;
}

/** The customer's pending invoice items, by id with their amount (minor units, before tax); null when they cannot be read. Never throws:
 *  the staff change it brackets has a Stripe write the failure must not touch. */
async function pendingItems(customerId: string | null): Promise<Map<string, number> | null> {
  if (!customerId) return null;
  try {
    const items = new Map<string, number>();
    for await (const ii of getStripe().invoiceItems.list({ customer: customerId, pending: true, limit: 100 })) items.set(ii.id, ii.amount);
    return items;
  } catch (err) {
    log.warn({ err, customerId }, "billing: the pending invoice items around a places raise could not be read");
    return null;
  }
}

/** The net of the pending invoice items booked since `before` was read: what the one update left for the next invoice. Null when none
 *  is new (an update answered from Stripe's store booked nothing now) or they cannot be read. */
async function pendingNetSince(customerId: string | null, before: Map<string, number>): Promise<number | null> {
  const after = await pendingItems(customerId);
  if (!after) return null;
  const fresh = [...after].filter(([id]) => !before.has(id));
  return fresh.length === 0 ? null : fresh.reduce((net, [, amount]) => net + amount, 0);
}

/** An expanded invoice's total, in minor units (negative when it nets to a credit); null when the invoice is not there to read. */
function invoiceTotal(latest: string | Stripe.Invoice | null | undefined): number | null {
  return latest !== null && typeof latest === "object" && typeof latest.total === "number" ? latest.total : null;
}

/**
 * The idempotency key of a staff raise of the places: this bill, from what quantity, to what quantity, at this priced moment. Stripe
 * answers a repeat of the key with its FIRST answer for 24 hours instead of running the update again, so a second send of the same
 * raise cannot bill the places twice; the moment is part of it because Stripe refuses a key reused with different parameters.
 */
export function placesRaiseKey(a: { subscriptionId: string; from: number; to: number; prorationDate: number; planTo?: number }): string {
  // A raise that carries the plan item is another request, so another key: the plan's target is part of its body.
  const plan = a.planTo === undefined ? "" : `:plan:${a.planTo}`;
  return `extra-org-places:${a.subscriptionId}:${a.from}:${a.to}:${a.prorationDate}${plan}`;
}

export type StaffSetExtraOrgPlacesResult = {
  subscriptionId: string;
  previous: number;
  extraOrgs: number;
  charged: boolean;
  timing: ExtraOrgPlacesTiming;
};

/**
 * STAFF sets the extra-organisation places on the billing group `orgId` bills through. The payer no longer buys places themselves; staff do it from /admin/orgs/[id] after a conversation, with a reason.
 *
 * Refusals, before anything is written: 422 a count outside 0..MAX_EXTRA_ORGS; 404 no such organisation; 409 no live paid
 * subscription, or a plan (or the bill's cycle) with no rider; 423 a reduction below the places in use.
 *
 * Inside ONE transaction, with the group row locked `for update` so two staff saves cannot interleave: the Stripe writes
 * (`staffWrite`: which places are charged and how), then the paid mark (raised to `count` when places were charged), the
 * `staff_audit_log` row (`extra_org_places_set`, with the reason) and the payer's email (`extra_org_places_changed`), so the change,
 * its record and its notice commit together or not at all. Stripe first, then commit: a declined yearly raise is refused by
 * Stripe (`error_if_incomplete`) and nothing commits — 409 `card_declined`.
 *
 * A save of the count Stripe already holds changes nothing: no Stripe write, no audit row, no email.
 *
 * When the transaction fails after a Stripe write (`staffPlacesFailure`), the rider is put back on `previous` with nothing refunded,
 * an ANSWERED raise's places are kept as paid for this period (so the retry does not charge them twice), and a raise whose result is
 * unknown, or that could not be put back, is reported to staff (`reportUnrecordedRaise`).
 *
 * The org_addons row is not written here: the customer.subscription.updated webhook stays its single writer.
 */
export async function staffSetExtraOrgPlaces(args: {
  staffUserId: string;
  orgId: string;
  count: number;
  reason: string;
  /** The moment the raise is priced at (ms); now by default. */
  nowMs?: number;
}): Promise<StaffSetExtraOrgPlacesResult> {
  const { staffUserId, orgId, count, reason } = args;
  if (!Number.isInteger(count) || count < 0 || count > MAX_EXTRA_ORGS) {
    throw new HttpError(422, `extra organisations must be an integer between 0 and ${MAX_EXTRA_ORGS}.`);
  }
  const [org] = await sql<
    {
      name: string;
      subscription_id: string | null;
      plan_key: string | null;
      stripe_subscription_id: string | null;
      status: string | null;
    }[]
  >`
    select o.name, o.subscription_id, s.plan_key, s.stripe_subscription_id, s.status
      from organizations o left join subscriptions s on s.id = o.subscription_id
     where o.id = ${orgId} and o.deleted_at is null`;
  if (!org) throw new HttpError(404, "Organisation not found.");
  // The order: no live subscription first (nothing to put a place on), then a plan with no rider. Both again under the
  // lock below; these spare the floor's reads and the lock for a group that can never take a place.
  if (!org.subscription_id || !org.plan_key || !hasLiveSubscription(org)) throw new HttpError(409, NOT_LIVE);
  const subscriptionId = org.subscription_id;
  const planKey = org.plan_key;
  if (!planHasOrgAddon(planKey)) throw new HttpError(409, noRiderOn(planKey));
  // The usage floor's ingredients, read before the transaction (they are pool reads); the floor itself is taken against what Stripe
  // bills, inside it.
  const basis = await capacityBasis(subscriptionId, planKey, ORG_ADDON_FEATURE_KEY);
  const prorationDate = Math.floor((args.nowMs ?? Date.now()) / 1000);
  const write: PlacesWrite = {
    sent: false,
    answered: false,
    raise: false,
    previous: null,
    raising: null,
    periodStart: null,
    landed: null,
  };
  /** What the plan item should bill with `places` paid places. */
  const planAt = (places: number) => billablePlanQuantity(basis.liveOrgs, placesBasis(basis, places));
  // The plan item's write, when the change moves it: what the failure path puts back.
  const planWrite: StripeWrite = { sent: false, answered: false, raise: false };
  let stripeSubId: string | null = null;

  try {
    return await sql.begin(async (tx) => {
      const [group] = await tx<
        {
          stripe_subscription_id: string | null;
          status: string | null;
          plan_key: string;
          extra_org_places_paid: number;
          extra_org_places_paid_period_start: Date | null;
          extra_org_places_raise_intent: unknown;
        }[]
      >`select stripe_subscription_id, status, plan_key, extra_org_places_paid, extra_org_places_paid_period_start,
               extra_org_places_raise_intent
          from subscriptions where id = ${subscriptionId} for update`;
      const locked = group ?? undefined;
      if (!hasLiveSubscription(locked)) throw new HttpError(409, NOT_LIVE);
      // The floor's basis was read for this plan; a plan change since is a retry, not a floor on the wrong base.
      if (locked.plan_key !== planKey) throw new HttpError(409, "The plan changed while this was saved. Try again.");
      stripeSubId = locked.stripe_subscription_id;

      const applied = await applyExtraOrgPlaces({
        subscriptionId,
        planKey,
        stripeSubId,
        count,
        floor: async (purchased) => ridersInUse(basis, purchased),
        billing: {
          paidMark: locked.extra_org_places_paid,
          paidPeriodStart: locked.extra_org_places_paid_period_start,
          trialing: locked.status === "trialing",
          prorationDate,
          intent: parseRaiseIntent(locked.extra_org_places_raise_intent),
          planAt,
          write,
        },
      });
      const result: StaffSetExtraOrgPlacesResult = {
        subscriptionId,
        previous: applied.previous,
        extraOrgs: applied.wrote ? count : applied.previous,
        charged: applied.charged,
        timing: applied.timing,
      };
      if (!applied.wrote) return result;

      // A kept raise found landed while another count is saved is recorded first (`staffWrite` marks it before any write).
      if (write.landed) await recordLandedRaise(tx, subscriptionId, write.landed);
      // A charge has a period (staffWrite refuses a raise without one), and the mark is recorded against it.
      if (applied.charged) await recordPlacesPaid(tx, { subscriptionId, places: count, periodStart: applied.periodStart! });
      // The organisations the paid places now carry leave the plan item, in this change: already moved by the raise
      // itself when it charged them, else by the group's own sync, credited.
      if (applied.planMoved) {
        await creditPlanSeats(tx, subscriptionId, applied.planMoved);
      } else {
        const after = placesBasis(basis, count);
        if (planAt(count) !== planAt(applied.previous)) {
          await syncGroupQuantityTx(tx, subscriptionId, after, { creditLowering: true, stripeWrite: planWrite });
        }
      }
      // A committed change supersedes any kept raise: it landed and is recorded now, or this change moved the places elsewhere.
      if (locked.extra_org_places_raise_intent !== null) {
        await tx`update subscriptions set extra_org_places_raise_intent = null where id = ${subscriptionId}`;
      }
      const cadence = applied.cadence!;
      const currency = isSupportedCurrency(applied.currency) ? applied.currency : "usd";
      const priceMinor = orgAddonPriceMinor(planKey, currency, cadence) ?? 0;
      // Mirror logStaffAction's columns (lib/admin.ts) on THIS tx. logStaffAction takes a tx as its last argument (`db`), so passing the
      // tx as `db` logs inside it; this hand-written insert predates that and is left as it was.
      const [audit] = await tx<{ id: string }[]>`
        insert into staff_audit_log (actor_id, action, target_type, target_id, detail)
        values (${staffUserId}, 'extra_org_places_set', 'org', ${orgId}, ${tx.json({
          subscription_id: subscriptionId,
          previous: applied.previous,
          next: count,
          interval: cadence,
          price_minor: priceMinor,
          currency,
          charged: applied.charged,
          reason,
        } as never)})
        returning id`;
      await queuePlacesNotice(tx, {
        subscriptionId,
        auditId: audit!.id,
        orgName: org.name,
        previous: applied.previous,
        next: count,
        priceMinor,
        currency,
        interval: cadence,
        timing: applied.timing,
        invoiceTotalMinor: applied.invoiceTotalMinor ?? null,
        pendingNetMinor: applied.pendingNetMinor ?? null,
      });
      return result;
    });
  } catch (err) {
    if (planWrite.sent && stripeSubId && planWrite.from !== undefined) await restorePlanItem(stripeSubId, planWrite.from, subscriptionId);
    throw await staffPlacesFailure(err, write, { orgId, subscriptionId, stripeSubscriptionId: stripeSubId, planKey, prorationDate });
  }
}

/** The payer's notice of a staff change, queued on the change's own transaction (the `queueDetachNotice` pattern): in the payer's
 *  language, to their account, transactional (it is about their own bill). A group with no reachable payer is logged and mails
 *  nobody; the change itself still commits. */
async function queuePlacesNotice(
  tx: Tx,
  a: {
    subscriptionId: string;
    auditId: string;
    orgName: string;
    previous: number;
    next: number;
    priceMinor: number;
    currency: string;
    interval: BillingCadence;
    timing: ExtraOrgPlacesTiming;
    invoiceTotalMinor: number | null;
    pendingNetMinor: number | null;
  },
): Promise<void> {
  const payer = await billingPayer(tx, a.subscriptionId);
  if (!payer) {
    log.warn({ subscriptionId: a.subscriptionId }, "billing: extra organisation places — group has no reachable payer");
    return;
  }
  const locale = await recipientLocale(tx, { pick: null, userId: payer.ownerUserId, orgDefault: payer.orgDefaultLocale });
  const content = await extraOrgPlacesChangedEmail(
    {
      orgName: a.orgName,
      previous: a.previous,
      next: a.next,
      priceMinor: a.priceMinor,
      currency: a.currency,
      interval: a.interval,
      timing: a.timing,
      invoiceTotalMinor: a.invoiceTotalMinor,
      pendingNetMinor: a.pendingNetMinor,
      billingUrl: billingUrl(payer.orgSlug),
    },
    locale,
  );
  await enqueueEmail(tx, {
    kind: "extra_org_places_changed",
    refType: "extra_org_places",
    refId: a.auditId,
    orgId: null,
    to: payer.ownerEmail,
    recipientUserId: payer.ownerUserId,
    ...content,
    transactional: true,
    expiresAt: expiryWithin(null),
  });
}

/**
 * Put the rider back on `previous` after a staff change whose transaction failed, with nothing refunded or charged
 * (`proration_behavior: "none"`). Reads Stripe afresh, because the failure may have come at any of the change's writes. Returns
 * whether the rider now holds `previous`; more than one rider item is left for a human (logged, false), never guessed at.
 */
async function restorePlaces(ctx: { subscriptionId: string; stripeSubId: string; planKey: string; previous: number }): Promise<boolean> {
  try {
    const stripe = getStripe();
    const live = await stripe.subscriptions.retrieve(ctx.stripeSubId);
    const items = live.items.data.filter((it) => isOrgAddonItem(it));
    if (items.reduce((n, it) => n + (it.quantity ?? 0), 0) === ctx.previous) return true;
    if (items.length > 1) {
      log.error({ ...ctx, items: items.length }, "billing: extra organisation places — more than one rider item, not put back");
      return false;
    }
    const [item] = items;
    if (ctx.previous === 0) {
      if (item) await stripe.subscriptionItems.del(item.id, { proration_behavior: "none" });
    } else if (item) {
      await stripe.subscriptionItems.update(item.id, { quantity: ctx.previous, proration_behavior: "none" });
    } else {
      const { cadence } = riderFor(live, ctx.planKey);
      await stripe.subscriptionItems.create({
        subscription: ctx.stripeSubId,
        price: await resolveOrgAddonPriceId(ctx.planKey, cadence),
        quantity: ctx.previous,
        proration_behavior: "none",
        metadata: { feature_key: ORG_ADDON_FEATURE_KEY },
      });
    }
    return true;
  } catch (err) {
    log.error({ ...ctx, err }, "billing: extra organisation places — could not put the rider back after the change failed");
    return false;
  }
}

/**
 * The plan seats a raise moved onto paid places were credited: they leave `quantity_paid`, never below what the plan item
 * now bills — the rule `syncGroupQuantityTx` applies to a credited lowering, so the two paths agree.
 */
async function creditPlanSeats(db: Tx | typeof sql, subscriptionId: string, move: PlanMove): Promise<void> {
  await db`
    update subscriptions set quantity_paid = greatest(${move.to}::int, quantity_paid - ${move.from - move.to}::int), updated_at = now()
     where id = ${subscriptionId}`;
}

/** A kept raise that landed: its places are paid for its period, and a plan move it carried was credited. */
async function recordLandedRaise(db: Tx | typeof sql, subscriptionId: string, landed: RaiseIntent): Promise<void> {
  await recordPlacesPaid(db, { subscriptionId, places: landed.to, periodStart: landed.periodStart });
  if (landed.plan) await creditPlanSeats(db, subscriptionId, landed.plan);
}

/**
 * The group's capacity basis with `places` paid extra-organisation places, whatever org_addons holds yet: the webhook writes org_addons
 * after this change (the single writer, R4), but the plan item's quantity follows the places Stripe bills from this change on
 * (an organisation on a PAID place leaves the plan item). Granted places are unchanged.
 */
function placesBasis(basis: CapacityBasis, places: number): CapacityBasis {
  return { ...basis, totalBonus: basis.grantedBonus + places };
}

/**
 * Put the plan item back on `quantity` after a staff change whose transaction failed AFTER it moved the plan item. The
 * move was a credited lowering, so the way back is prorated too (`create_prorations`): the credit and its reversal net out on the next
 * invoice, and the payer is billed for the organisations on the plan item as before. Logged, never thrown.
 */
async function restorePlanItem(stripeSubId: string, quantity: number, subscriptionId: string): Promise<boolean> {
  try {
    const stripe = getStripe();
    const plan = planItem(await stripe.subscriptions.retrieve(stripeSubId));
    if (!plan) return false;
    if (plan.quantity === quantity) return true;
    await stripe.subscriptions.update(stripeSubId, {
      items: [{ id: plan.id, quantity }],
      proration_behavior: "create_prorations",
    });
    return true;
  } catch (err) {
    log.error({ subscriptionId, err }, "billing: extra organisation places — could not put the plan item back after the change failed");
    return false;
  }
}

/** The rider places Stripe holds now, or null when it cannot be read. */
async function riderHeld(stripeSubId: string): Promise<number | null> {
  try {
    const live = await getStripe().subscriptions.retrieve(stripeSubId);
    return live.items.data.filter((it) => isOrgAddonItem(it)).reduce((n, it) => n + (it.quantity ?? 0), 0);
  } catch (err) {
    log.error({ stripeSubId, err }, "billing: extra organisation places — could not read the rider after the change failed");
    return null;
  }
}

/** Both items of a raise over the cap as Stripe holds them now, for the staff alert; null when the subscription cannot be read. */
async function itemsNow(stripeSubId: string): Promise<{ rider: number; plan: number | null } | null> {
  try {
    const live = await getStripe().subscriptions.retrieve(stripeSubId);
    const rider = live.items.data.filter((it) => isOrgAddonItem(it)).reduce((n, it) => n + (it.quantity ?? 0), 0);
    return { rider, plan: planItem(live)?.quantity ?? null };
  } catch (err) {
    log.error({ stripeSubId, err }, "billing: extra organisation places — could not read the items after the change failed");
    return null;
  }
}

/** Keep (or drop, with null) the raise a retry repeats (`RaiseIntent`). On the pool: the change's own transaction has rolled back. */
async function keepRaiseIntent(subscriptionId: string, intent: RaiseIntent | null): Promise<void> {
  try {
    await sql`update subscriptions set extra_org_places_raise_intent = ${intent === null ? null : sql.json(intent)}
               where id = ${subscriptionId}`;
  } catch (err) {
    log.error({ subscriptionId, err }, "billing: extra organisation places — could not keep the raise for the retry");
  }
}

/**
 * What a staff change whose transaction failed tells its caller (the attach's `attachFailure`, on the staff path).
 *
 *  - A raise whose outcome is UNKNOWN (no answer, a 5xx, a 409/429 to the SDK's re-send) is looked for at Stripe first. Not found, it
 *    may still land — its first send can still be running — so nothing is written over it and nothing is claimed put back: the raise is KEPT (`keepRaiseIntent`) so the retry of the same count repeats it under its own idempotency key, which
 *    Stripe answers from its store instead of billing it twice, or records it once it has landed.
 *  - Otherwise the rider is put back on `previous` (`restorePlaces`), whatever the outcome, because an earlier write of the change
 *    (the reconcile, R1's free places) may have been applied even when the last one was refused; and a raise Stripe applied (it
 *    answered, or it was found) has been paid for this period, so its places are recorded as paid and the retry is free. Any kept
 *    raise is dropped: a refused one is answered from Stripe's store with the refusal for a day, so it must not be repeated.
 *  - A raise that carried the plan item (over the cap) is put back with it: the rider as above, unbilled, and THEN the plan
 *    item, prorated (`restorePlanItem`), which reverses its credit. Two writes, because the two items go back on different terms: the
 *    places Stripe charged stay paid for this period (the retry is free), while the plan seats' credit is undone. The plan item goes
 *    back only once the rider has; when the rider stays, so does the plan item (re-review 2, m-1). The alert names both items and
 *    where each stands. A refused raise moved neither item, so both reads find nothing to do.
 *  - A kept raise this change found landed is recorded here too: the change's transaction, which would have, is gone.
 *  - Every raise that was not refused is reported to staff (`reportUnrecordedRaise`).
 *  - Then: a declined raise (`error_if_incomplete`) is the 409 `card_declined` refusal (`authentication_required` when the bank asked
 *    the payer to confirm it); a raise that was applied or may still be is
 *    502 with what to do; any other write that went out is 502 (retry); a refusal the change itself made is passed through; another
 *    Stripe failure is 502; anything else is rethrown.
 */
async function staffPlacesFailure(
  err: unknown,
  write: PlacesWrite,
  ctx: { orgId: string; subscriptionId: string; stripeSubscriptionId: string | null; planKey: string; prorationDate: number },
): Promise<unknown> {
  if (write.landed) {
    try {
      await recordLandedRaise(sql, ctx.subscriptionId, write.landed);
    } catch (markErr) {
      log.error({ ...ctx, err: markErr }, "billing: extra organisation places — could not record a kept raise that landed");
    }
  }
  if (write.sent && ctx.stripeSubscriptionId && write.previous !== null) {
    const outcome = sentWriteOutcome(write, err);
    const raised = write.raise ? write.raising : null;
    const billed = raised !== null && outcome !== "refused";
    const pending = billed && outcome === "unknown" && (await riderHeld(ctx.stripeSubscriptionId)) !== raised.to;
    let restored = false;
    let items: RaiseItems | undefined;
    if (pending) {
      await keepRaiseIntent(ctx.subscriptionId, raised);
    } else {
      if (billed) {
        try {
          await recordPlacesPaid(sql, { subscriptionId: ctx.subscriptionId, places: raised.to, periodStart: raised.periodStart });
        } catch (markErr) {
          log.error({ ...ctx, err: markErr }, "billing: extra organisation places — could not keep the paid places after a failed change");
        }
      }
      const riderBack = await restorePlaces({
        subscriptionId: ctx.subscriptionId,
        stripeSubId: ctx.stripeSubscriptionId,
        planKey: ctx.planKey,
        previous: write.previous,
      });
      restored = riderBack;
      const raising = write.raising;
      if (raising?.plan) {
        // The plan item goes back only once the rider has (re-review 2, m-1): alone, it would put the moved organisations back on the
        // plan item while the rider still bills them. When the rider stayed, the plan item is left where the raise put it, so the two
        // items still agree, and staff are told where each stands.
        const planBack = riderBack ? await restorePlanItem(ctx.stripeSubscriptionId, raising.plan.from, ctx.subscriptionId) : null;
        restored = riderBack && planBack === true;
        const now = await itemsNow(ctx.stripeSubscriptionId);
        items = {
          rider: { from: raising.from, to: raising.to, now: now?.rider ?? null, back: riderBack },
          plan: { from: raising.plan.from, to: raising.plan.to, now: now?.plan ?? null, back: planBack },
        };
      }
      await keepRaiseIntent(ctx.subscriptionId, null);
    }
    if (billed) {
      await reportUnrecordedRaise({
        source: "extra_org_places",
        orgId: ctx.orgId,
        subscriptionId: ctx.subscriptionId,
        stripeSubscriptionId: ctx.stripeSubscriptionId,
        outcome,
        restored,
        items,
        // The raise's own priced moment: a retry that repeats a kept raise is the same incident, and one alert.
        prorationDate: raised.prorationDate,
        err,
      });
    } else {
      // The caller's 502 says only "put back": the cause goes to the log (reportUnrecordedRaise logs its own).
      log.error({ ...ctx, err, outcome, restored, items }, "billing: extra organisation places — the change failed after a Stripe write");
    }
    if (pending) {
      return new HttpError(
        502,
        "Stripe did not confirm the change and may still apply it. Save the same number again: Stripe will not bill it twice.",
      );
    }
    if (billed) {
      return new HttpError(
        502,
        restored
          ? "Stripe billed the new places, but the change could not be saved, so it was put back. Save it again: they are not billed twice."
          : "Stripe billed the new places, but the change could not be saved or put back. Staff have been alerted: check Stripe before saving again.",
      );
    }
    if (outcome !== "refused") {
      return new HttpError(502, "Stripe was updated but the change could not be saved, so it was put back. Try again.");
    }
  }
  if (isPaymentDecline(err)) return isAuthenticationRequired(err) ? authenticationRequiredError("places") : cardDeclinedError();
  if (err instanceof HttpError) return err;
  if (isStripeError(err)) {
    log.error({ ...ctx, err }, "billing: extra organisation places — the Stripe update failed, so nothing was changed");
    return new HttpError(502, "Stripe refused the change, so nothing was changed. Try again.");
  }
  return err;
}

/** What /admin/orgs/[id] shows of the places: what Stripe bills now, what this period has paid for, and one place's price on the
 *  bill's own cycle. Null when the org's group has no live paid subscription, or its plan sells no place. Reads Stripe (the source of
 *  truth for what is billed); the caller decides what to show when that read fails. */
export async function getExtraOrgPlaces(orgId: string): Promise<{
  subscriptionId: string;
  places: number;
  paidThisPeriod: number;
  interval: BillingCadence;
  priceMinor: number;
  currency: string;
} | null> {
  const [row] = await sql<
    {
      id: string;
      stripe_subscription_id: string | null;
      status: string | null;
      plan_key: string;
      extra_org_places_paid: number;
      extra_org_places_paid_period_start: Date | null;
    }[]
  >`select s.id, s.stripe_subscription_id, s.status, s.plan_key, s.extra_org_places_paid, s.extra_org_places_paid_period_start
      from organizations o join subscriptions s on s.id = o.subscription_id
     where o.id = ${orgId}`;
  const group = row ?? undefined;
  if (!hasLiveSubscription(group) || !planHasOrgAddon(group.plan_key)) return null;
  const live = await getStripe().subscriptions.retrieve(group.stripe_subscription_id);
  const plan = planItem(live);
  if (!plan) return null;
  const interval = itemCadence(plan);
  const currency = isSupportedCurrency(live.currency) ? live.currency : "usd";
  const priceMinor = orgAddonPriceMinor(group.plan_key, currency, interval);
  if (priceMinor === null) return null;
  return {
    subscriptionId: group.id,
    places: live.items.data.filter((it) => isOrgAddonItem(it)).reduce((n, it) => n + (it.quantity ?? 0), 0),
    paidThisPeriod: placesPaidThisPeriod(
      group.extra_org_places_paid,
      group.extra_org_places_paid_period_start,
      plan.current_period_start ?? null,
    ),
    interval,
    priceMinor,
    currency,
  };
}
