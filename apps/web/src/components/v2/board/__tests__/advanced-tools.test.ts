// The Advanced disclosure's pure rules: which tools stay in the open, and how
// many hand-timed matches a bulk tool could still move. Expected values are the
// numbers in each fixture, never read back out of the functions.
import { describe, expect, it } from "vitest";
import { advancedToolsLayout, handTimedAtRisk } from "../advanced-tools";

describe("advancedToolsLayout", () => {
  it("keeps Auto-schedule in the open only while the stage has nothing scheduled", () => {
    expect(advancedToolsLayout({ single: true, scheduledInStage: 0 })).toEqual({
      standaloneAuto: true,
      bulkDayTools: true,
    });
    expect(advancedToolsLayout({ single: true, scheduledInStage: 1 })).toEqual({
      standaloneAuto: false,
      bulkDayTools: true,
    });
  });

  it("offers the whole-day tools on the division board only", () => {
    expect(advancedToolsLayout({ single: false, scheduledInStage: 4 }).bulkDayTools).toBe(false);
  });
});

describe("handTimedAtRisk", () => {
  const f = (o: object) => ({
    stage_id: "s1",
    scheduled_at: "2027-01-09T09:20:00Z",
    schedule_source: "manual",
    schedule_locked: false,
    ...o,
  });

  it("counts hand-timed matches of the stage that are scheduled and not locked", () => {
    const fixtures = [
      f({}), // the one at risk
      f({ schedule_locked: true }), // locked: safe
      f({ schedule_source: "auto" }), // placed by the solver: not hand-timed
      f({ scheduled_at: null }), // not on the board
      f({ stage_id: "s2" }), // another stage
    ];
    expect(handTimedAtRisk(fixtures, "s1")).toBe(1);
  });

  it("is zero for an empty board", () => {
    expect(handTimedAtRisk([], "s1")).toBe(0);
  });
});
