import { PLAN_KEYS, type PlanKey } from "@/lib/types";

/**
 * The ONE place a raw plan key becomes a plan the product knows.
 *
 * `subscriptions.plan_key` is a free string as far as the code is concerned (a foreign key to `plans`, whose rows include the
 * pass rungs and whatever was retired), and a value can also arrive off the wire. Anything that is not Community or Pro is not a
 * plan an organisation can hold, so it resolves Community: the plan with the least access and the one a paywall sells Pro to.
 * Never the other way, where an unknown key would read as paid or as a top tier.
 *
 * Total over `unknown`, and a membership test on the declared list: `"constructor"` and `"__proto__"` are not plans.
 */
export function knownPlanKey(raw: unknown): PlanKey {
  return typeof raw === "string" && (PLAN_KEYS as readonly string[]).includes(raw) ? (raw as PlanKey) : "community";
}

/**
 * `knownPlanKey` for the key of a `plans` row found behind a Stripe price, and LOUD about it: a price that maps to a plan the product does
 * not know lands the group Community, which downgrades a possibly paying customer, so a drift we never see is a drift nobody fixes. The
 * line names the price id and the raw key, the two things a human needs to find the row (the sibling guard in `syncSubscriptionForGroup`
 * logs a price on NO row; this one is a price on a row with the wrong key).
 */
export function knownPlanKeyForPrice(rawKey: string, priceId: string): PlanKey {
  const plan = knownPlanKey(rawKey);
  if (plan !== rawKey) console.error("planKeyForPrice: a price on a plan the product does not know lands Community", priceId, rawKey);
  return plan;
}
