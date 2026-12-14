// Where a refusal at a limit the Event Pass lifts sends its reader (plan limits PR 4, D8 fix 1). The rule is the owner's, from the review:
// Community -> Pro (as always); Pro -> the Event Pass, while one is on sale for the competition; a pass already held, or nothing left on
// sale -> a conversation, never "Go Pro" and never "raise your plan". The expected steps below are written from that rule, not read back
// from `limitStep`.
import { describe, expect, it } from "vitest";
import { limitStep, limitStepKey, type LimitStep, type ViewerPlan } from "@/lib/viewer-plan";

type Row = { viewerPlan: ViewerPlan; passGateState: string; passOffered: boolean; heldPassAbovePro?: boolean; want: LimitStep; why: string };

const ROWS: Row[] = [
  { viewerPlan: "community", passGateState: "none", passOffered: true, want: "upgrade", why: "Community's next step is Pro" },
  { viewerPlan: "community", passGateState: "none", passOffered: false, want: "upgrade", why: "pass off sale: the plan is still the step" },
  { viewerPlan: "community", passGateState: "ended", passOffered: false, want: "upgrade", why: "an ended pass lifts nothing: back on Community" },
  { viewerPlan: "community", passGateState: "closed", passOffered: false, want: "upgrade", why: "a finished competition sold no pass" },
  { viewerPlan: "community", passGateState: "held", passOffered: false, heldPassAbovePro: true, want: "contact", why: "a held pass is bigger than Pro here: Pro is no step" },
  { viewerPlan: "community", passGateState: "held", passOffered: true, heldPassAbovePro: true, want: "contact", why: "held beats an offer that cannot exist" },
  { viewerPlan: "community", passGateState: "held", passOffered: false, heldPassAbovePro: false, want: "upgrade", why: "a held pass that is NOT bigger than Pro: Pro is the step again" },
  { viewerPlan: "pro", passGateState: "none", passOffered: true, want: "pass", why: "Pro with a pass on sale: the pass" },
  { viewerPlan: "pro", passGateState: "none", passOffered: false, want: "contact", why: "Pro with no pass on sale: nothing self-serve" },
  { viewerPlan: "pro", passGateState: "paid_plan", passOffered: false, want: "contact", why: "Pro with the pass held (or none to sell): the most we sell" },
  { viewerPlan: "pro", passGateState: "paid_plan", passOffered: true, want: "contact", why: "paid_plan means nothing is left to sell" },
  { viewerPlan: "enterprise", passGateState: "none", passOffered: true, want: "contact", why: "above Pro: never the plan" },
  { viewerPlan: "unknown", passGateState: "none", passOffered: true, want: "upgrade", why: "unknown degrades to what the refusal said before" },
  { viewerPlan: "unknown", passGateState: "paid_plan", passOffered: false, want: "contact", why: "the layout says a paid plan: believed" },
  { viewerPlan: "unknown", passGateState: "held", passOffered: false, heldPassAbovePro: true, want: "contact", why: "the layout says a bigger pass is held: believed" },
];

describe("limitStep", () => {
  it("answers each plan x pass state x offer from the owner's rule", () => {
    for (const r of ROWS) {
      expect(limitStep({ viewerPlan: r.viewerPlan, passGateState: r.passGateState, passOffered: r.passOffered, heldPassAbovePro: r.heldPassAbovePro ?? false }), `${r.viewerPlan}/${r.passGateState}/offered=${r.passOffered}: ${r.why}`).toBe(r.want);
    }
    expect(ROWS.length, "anti-vacuity: every row was read").toBe(15);
    expect(new Set(ROWS.map((r) => r.want)), "and the table reaches all three steps").toEqual(new Set(["upgrade", "pass", "contact"]));
  });

  it("only a Pro organisation with a pass on sale is sent to the pass, and only Community is sent to the plan", () => {
    const steps = (want: LimitStep) => ROWS.filter((r) => r.want === want).map((r) => r.viewerPlan);
    expect(new Set(steps("pass"))).toEqual(new Set(["pro"]));
    expect(new Set(steps("upgrade")), "the plan is no step for an organisation that holds Pro or a pass").toEqual(new Set(["community", "unknown"]));
  });
});

describe("limitStepKey", () => {
  it("keeps the door's own sentence for the plan and uses the shared lines for the pass and a conversation", () => {
    expect(limitStepKey("upgrade", "reg.promote.planLimit.stepUpgrade")).toBe("reg.promote.planLimit.stepUpgrade");
    expect(limitStepKey("pass", "reg.promote.planLimit.stepUpgrade")).toBe("limitStep.pass");
    expect(limitStepKey("contact", "reg.promote.planLimit.stepUpgrade")).toBe("limitStep.contact");
  });
});
