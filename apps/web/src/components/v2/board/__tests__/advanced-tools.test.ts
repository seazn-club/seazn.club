// The Advanced disclosure's pure rules: which tools stay in the open, and how
// many hand-timed matches a bulk tool could still move. Expected values are the
// numbers in each fixture, never read back out of the functions.
import { describe, expect, it } from "vitest";
import { advancedToolsLayout, dayMoveCount, handTimedAtRisk, latestRoundWaiting } from "../advanced-tools";

describe("advancedToolsLayout", () => {
  it("keeps Auto-schedule in the open only while the stage has nothing scheduled", () => {
    expect(advancedToolsLayout({ single: true, scheduledInStage: 0, latestRoundWaiting: false })).toEqual({
      standaloneAuto: true,
      bulkDayTools: true,
    });
    expect(advancedToolsLayout({ single: true, scheduledInStage: 1, latestRoundWaiting: false })).toEqual({
      standaloneAuto: false,
      bulkDayTools: true,
    });
  });
});

describe("latestRoundWaiting", () => {
  // A Swiss stage of three rounds: round 1 is on the board, round 2 is not.
  const m = (round_no: number, scheduled_at: string | null) => ({ stage_id: "sw", round_no, scheduled_at });
  const swiss = { id: "sw", kind: "swiss" };

  it("brings Auto-schedule back into view for a Swiss round with nothing scheduled, and puts it away once one is", () => {
    const round1 = [m(1, "2027-01-09T09:00:00Z"), m(1, "2027-01-09T09:20:00Z")];
    const waiting = [...round1, m(2, null), m(2, null)];
    expect(latestRoundWaiting(waiting, swiss)).toBe(true);
    expect(advancedToolsLayout({ single: true, scheduledInStage: 2, latestRoundWaiting: true }).standaloneAuto).toBe(true);
    const oneOfRound2Placed = [...round1, m(2, "2027-01-09T10:00:00Z"), m(2, null)];
    expect(latestRoundWaiting(oneOfRound2Placed, swiss)).toBe(false);
    // A league has every round up front: the same shape of data answers no.
    expect(latestRoundWaiting(waiting, { id: "sw", kind: "league" })).toBe(false);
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
});

describe("dayMoveCount", () => {
  // 10:00 UTC on both days: the same local day in every zone from UTC-10 to UTC+13.
  const f = (o: object) => ({ scheduled_at: "2027-01-09T10:00:00Z", status: "scheduled", ...o });

  it("counts what the whole-day shift will really move on that day", () => {
    const fixtures = [
      f({}),
      f({ scheduled_at: "2027-01-09T10:20:00Z" }),
      f({ scheduled_at: "2027-01-09T10:40:00Z" }),
      f({ status: "in_progress" }), // not a scheduled match: refused, so not counted
      f({ held: true }), // holds a result: the shift passes over it
      f({ scheduled_at: "2027-01-10T10:00:00Z" }), // another day
      f({ scheduled_at: null }), // not on the board
    ];
    expect(dayMoveCount(fixtures, "2027-01-09")).toBe(3);
    expect(dayMoveCount(fixtures, "2027-01-11")).toBe(0);
  });
});
