// The Advanced disclosure's pure counts: how many hand-timed matches a bulk tool
// could still move, and how many matches the whole-day shift moves. Expected values are the
// numbers in each fixture, never read back out of the functions.
import { describe, expect, it } from "vitest";
import { dayMoveCount, handTimedAtRisk } from "../advanced-tools";

describe("handTimedAtRisk", () => {
  const f = (o: object) => ({
    stage_id: "s1",
    scheduled_at: "2027-01-09T09:20:00Z",
    schedule_source: "manual",
    schedule_locked: false,
    status: "scheduled",
    ...o,
  });

  it("counts hand-timed matches of the stage that are scheduled and not locked", () => {
    const fixtures = [
      f({}), // the one at risk
      f({ schedule_locked: true }), // locked: safe
      f({ schedule_source: "auto" }), // placed by the solver: not hand-timed
      f({ scheduled_at: null }), // not on the board
      f({ stage_id: "s2" }), // another stage
      f({ status: "decided" }), // finished: no tool moves it
    ];
    expect(handTimedAtRisk(fixtures, "s1")).toBe(1);
  });
});

describe("dayMoveCount", () => {
  // 10:00 UTC on both days: the same local day in every zone from UTC-10 to UTC+13.
  const f = (o: object) => ({ scheduled_at: "2027-01-09T10:00:00Z", status: "scheduled", schedule_locked: false, ...o });

  it("counts what the whole-day shift will really move on that day", () => {
    const fixtures = [
      f({}),
      f({ scheduled_at: "2027-01-09T10:20:00Z" }),
      f({ scheduled_at: "2027-01-09T10:40:00Z" }),
      f({ status: "in_progress" }), // not a scheduled match: refused, so not counted
      f({ held: true }), // holds a result: the shift passes over it
      f({ schedule_locked: true }), // locked: keeps its time
      f({ scheduled_at: "2027-01-10T10:00:00Z" }), // another day
      f({ scheduled_at: null }), // not on the board
    ];
    expect(dayMoveCount(fixtures, "2027-01-09", "UTC")).toBe(3);
    expect(dayMoveCount(fixtures, "2027-01-11", "UTC")).toBe(0);
  });
});
