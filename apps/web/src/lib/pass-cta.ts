/**
 * Which Event Pass call-to-action the /pricing column should carry (task 19,
 * spec D3 — entry point 3 of 4).
 *
 * The column used to send everyone to `/login?tab=signup`, which for a
 * signed-in organiser is a dead end: they already have an account, and the one
 * page that can actually sell them a pass — `routes.competitionUpgrade` — needs
 * a competition, which a marketing page does not have. So the signed-in path
 * hands off to the console instead, where the competition list (entry point 4)
 * offers the pass per competition.
 *
 * `included` exists for the same reason the console entry points render
 * themselves away for a paid org: Pro's matrix is a superset of the pass on
 * everything the pass lifts EXCEPT two limits, so inviting a paying customer
 * to buy one sells them a DOWNGRADE (neither rung lifts player stats, the
 * brand colour, officials or API access at all). Those two are the owner's
 * decision of 2026-12-13: places per division (the pass 128, Pro 64) and
 * divisions per competition (the pass 15, Pro 10), the keys `passOutgrowsPro`
 * names. Where an organisation on Pro is AT one of them, the pass is the honest
 * next step and `limitStep` (viewer-plan.ts) says so at that refusal; this
 * variant is the pricing page's general column, which still says "included".
 * `paidPlan` must come from
 * `isPaidPlan(orgPlanKey())` — the resolver's derivation, degradations and all,
 * not `subscriptions.plan_key` raw — so a lapsed comp or a past_due org beyond
 * its grace, both of which resolve as community, still get the offer.
 *
 * Pure so the rule is pinned by unit tests rather than a browser run.
 */
export type PassCtaVariant = "signup" | "console" | "included";

export function passCtaVariant(opts: {
  signedIn: boolean;
  /** Resolved plan of the viewer's active org; irrelevant when signed out. */
  paidPlan: boolean;
}): PassCtaVariant {
  if (!opts.signedIn) return "signup";
  return opts.paidPlan ? "included" : "console";
}
