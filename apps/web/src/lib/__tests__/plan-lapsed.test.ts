// The "Current plan" card once printed the RAW subscription row: a trial whose
// `status` was stuck at `trialing` past its `trial_end` showed "Pro / trialing"
// with a contradictory "Trial ended" note, even though the resolver had already
// degraded the org to Community. `isPlanLapsed` is the pure derivation the page
// uses to notice that disagreement and switch to the resolved plan + a
// resubscribe path.
//
// Plan-limits PR 5 retired Enterprise, so the product holds exactly two plans (`PLAN_KEYS`) and one of them is paid. A row naming any
// other key (Pro Plus, Enterprise, a pass rung) is read as Community (`knownPlanKey`): it is not a paid plan the resolver dropped,
// so it is not a lapse. The expectations are worked from `PLAN_KEYS`, not typed per plan.
import { describe, expect, it } from "vitest";
import { isPlanLapsed } from "@/lib/entitlements";
import { PLAN_KEYS } from "@/lib/types";

/** Every plan an organisation can hold except Community, the plan with the least access. */
const PAID = PLAN_KEYS.filter((key) => key !== "community");
/** Keys that have been, or look like, plans but are none: retired tiers, pass rungs, and strings off the wire. */
const NOT_PLANS = ["pro_plus", "enterprise", "event_pass", "event_pass_l", "", "constructor", "__proto__"];

describe("isPlanLapsed", () => {
  it("is true when the row claims a paid plan the resolver dropped to community", () => {
    // Lapsed trial / expired comp / exhausted dunning: raw pro, effective free.
    expect(PAID.length, "anti-vacuity: at least one paid plan is declared").toBeGreaterThan(0);
    for (const paid of PAID) expect(isPlanLapsed(paid, "community"), paid).toBe(true);
  });

  it("is false while a trial is live — resolver still reads the paid plan (grace)", () => {
    // A sub inside its trial (or within the 1-day grace) resolves to pro, so the
    // card must keep showing "Pro / trialing", not a lapse.
    expect(PAID.length, "anti-vacuity: at least one paid plan is declared").toBeGreaterThan(0);
    for (const paid of PAID) expect(isPlanLapsed(paid, paid), paid).toBe(false);
  });

  it("is false for an honest community org — nothing to reconcile", () => {
    expect(isPlanLapsed("community", "community")).toBe(false);
    expect(isPlanLapsed(null, "community")).toBe(false);
    expect(isPlanLapsed(undefined, "community")).toBe(false);
  });

  it("is false for a row that names no plan the product holds, whatever the resolver says — it was Community all along (PR 5)", () => {
    // The two directions of the same fact: against a Community resolver (the old test's "paid row dropped to community" shape,
    // which `pro_plus` used to satisfy) and against a paid one (the old "between two paid tiers" shape). Neither is a lapse.
    let checked = 0;
    for (const raw of NOT_PLANS) {
      for (const effective of PLAN_KEYS) {
        expect(isPlanLapsed(raw, effective), `${JSON.stringify(raw)} resolved ${effective}`).toBe(false);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: every key against every plan").toBe(NOT_PLANS.length * PLAN_KEYS.length);
  });
});
