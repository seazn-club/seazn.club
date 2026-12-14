/**
 * What plan the VIEWER's organization already holds, as a paywall needs to
 * know it (entitlements v18 W3-B).
 *
 * `featurePlan(featureKey)` in feature-copy.ts answers a different question —
 * which tier grants a key — and it is a pure function of the KEY. It therefore
 * cannot tell "you need Pro" from "you have Pro": a Community org at 64
 * entrants and a Pro org at 256 hit the SAME feature key and need opposite
 * answers. That distinction has to arrive from outside the component.
 *
 * Deliberately COARSER than `plan_key`. A paywall's only question is "is the
 * plan I would sell you the plan you hold", and answering it needs three
 * classes, not the plan catalogue. Keeping the vocabulary small also keeps
 * plan keys out of the client bundle, which is the same reason
 * CompetitionPassProvider carries `paidPlan` as a boolean rather than a key.
 *
 * `unknown` is a real answer, not a missing one — but it currently has NO
 * production caller, and that finding is worth more than the value itself.
 *
 * It was introduced for app/directory, app/clubs/[id] and app/import, on the
 * premise that those routes render a paywall with no organization in server
 * scope. The premise was false: all three call `requirePageAuth()`, which
 * always resolves an `auth.orgId` — app/directory was already passing it to
 * `hasFeature()` a few lines from the gate. All three now resolve the real
 * plan. The premise came from a survey that answered "is this route under
 * app/o/[orgSlug]", which is a different question, and it survived into a
 * dispatch brief as though it were the answer to this one.
 *
 * Kept in the union because a route genuinely outside auth could arrive, and
 * because the honest value has to exist before it is needed. It degrades to
 * the behaviour that shipped before this prop (offer the plan) — the safe
 * direction: it can leave an upsell in front of a paying org, never withdraw
 * one from an org that needs it. `viewer-plan-coverage.test.ts` asserts the
 * production count is zero, so re-introducing one is a deliberate act.
 */
export type ViewerPlan = "community" | "pro" | "enterprise" | "unknown";

/**
 * Fold a resolved `plan_key` into the three classes a paywall reasons about.
 *
 * Takes the RESOLVED key — `lib/entitlements.ts`'s `orgPlanKey()`, degradations
 * and all — never a raw `subscriptions.plan_key`. A lapsed trial, an expired
 * staff comp and exhausted dunning all resolve to community at read time, and
 * such an org must be sold Pro: reading the raw row would classify it as paying
 * and withdraw the upsell it actually needs.
 *
 * Everything that is not community and not a name we know is `enterprise`
 * rather than `unknown`, and the direction is deliberate. Both suppress the
 * priced CTA — `enterprise` because nothing above it is self-serve, `unknown`
 * because we do not know — but only `unknown` claims ignorance, and a plan key
 * we can see is not ignorance. A plan added to the catalogue without a line
 * here is therefore treated as the top tier, which withholds a sale until
 * someone looks, rather than quoting Pro to an org that may already exceed it.
 */
export function viewerPlanFrom(planKey: string): ViewerPlan {
  if (planKey === "community") return "community";
  if (planKey === "pro") return "pro";
  return "enterprise";
}

/**
 * Does the viewer already hold the plan a paywall would otherwise sell them?
 *
 * Two independent signals, OR'd, and both are server-resolved:
 *
 *  - `viewerPlan`, the org's own resolved plan, which reaches the gate as a
 *    required prop and is the only signal available OUTSIDE a competition.
 *  - `passGateState === "paid_plan"`, resolved by the competition layout.
 *    `usePassGateState` puts that arm ahead of every other one ("a paid plan
 *    beats everything"), so inside a competition it is already authoritative.
 *
 * OR rather than a precedence order because the two cannot legitimately
 * disagree — both derive from `orgPlanKey()` — so a disagreement is a wiring
 * fault, and OR fails it towards "do not sell them what they have". The
 * alternative fails towards charging a paying customer twice.
 *
 * `unknown` contributes nothing on its own and falls through to the pass
 * signal, so a competition-scoped gate on a route with no org in server scope
 * still gets the right answer rather than none.
 */
export function planAlreadyHeld(viewerPlan: ViewerPlan, passGateState: string): boolean {
  return passGateState === "paid_plan" || viewerPlan === "pro" || viewerPlan === "enterprise";
}

/**
 * What a refusal at a limit the Event Pass lifts should send its reader to (plan limits PR 4, D8 fix 1).
 *
 *  - `upgrade`: a Community organisation, whose next step is Pro (the pass is offered beside it by the gate).
 *  - `pass`: an organisation that already holds Pro and can still buy a pass here. The pass is bigger than Pro on divisions and teams or
 *    players per division, so "raise your plan" is no step: the Event Pass is.
 *  - `contact`: nothing self-serve is left. A pass already held (it is the most we sell: Pro holds less than it on these keys), a Pro
 *    organisation with a pass held or none on sale, a plan above Pro.
 *
 * `heldPassAbovePro` is the layout's answer to "is the pass this competition holds bigger than Pro on the divisions and the teams or players
 * per division" (`passOutgrowsProIn`). `passOffered` is "a rung is on sale and still beats the plan" (`usePassSellableRungs` non-empty and the pass on sale): the answer the
 * competition layout already worked out, never asked again here. `unknown` degrades to `upgrade`, what every such refusal said before.
 */
export type LimitStep = "upgrade" | "pass" | "contact";

export function limitStep(i: { viewerPlan: ViewerPlan; passGateState: string; passOffered: boolean; heldPassAbovePro: boolean }): LimitStep {
  // A pass held on a competition whose pass is bigger than Pro on these limits: Pro is no step up from it. Where the pass is NOT bigger
  // (a catalogue that moves Pro past it) the plan is the step again, as it is for any other key.
  if (i.passGateState === "held") return i.heldPassAbovePro ? "contact" : "upgrade";
  if (!planAlreadyHeld(i.viewerPlan, i.passGateState)) return "upgrade";
  // Only Pro is below the pass on these keys; a plan above Pro has nothing the pass could add.
  return i.viewerPlan === "pro" && i.passGateState === "none" && i.passOffered ? "pass" : "contact";
}

/** The dictionary key of the sentence that names a refusal's next step: the door's own wording for the plan (each door has its own verb,
 *  "promote more" or "add another team"), the shared lines for the pass and for a conversation. */
export function limitStepKey<K extends string>(step: LimitStep, upgradeKey: K): K | "limitStep.pass" | "limitStep.contact" {
  return step === "pass" ? "limitStep.pass" : step === "contact" ? "limitStep.contact" : upgradeKey;
}
