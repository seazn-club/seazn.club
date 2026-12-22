// Start match on a match page, or on Match Day's court card, whose division nobody has started (owner rulings 2026-12-22): the
// press asks the division's own Start confirmation first, and only of someone who can start the division. Everyone else keeps
// today's refusal. Owner clarification the same day: if ANY match in the division is in progress - its status says so (active,
// completed), or one of its matches is under way whatever the status says - there is NO popup: Start match just starts.
//
// The expected column is the RULEBOOK's, typed here, never read off the function: doc 12 §1 opens scoring only at the
// explicit start, so a division in `setup` or `scheduled` should hold no match under way (the scoring door refuses every event
// there, WRONG_PHASE division_not_started), and `active` / `completed` are the two states a match can have started in.
// The status domain is the column's CHECK (V209__divisions.sql: setup, scheduled, active, completed); a match's is
// `FIXTURE_STATUSES` (the fixtures CHECK), swept whole below.
import { describe, expect, it } from "vitest";
import { FIXTURE_STATUSES } from "@/lib/fixture-status";
import { matchUnderWay, startMatchStartsDivision } from "@/lib/division-start";

const ROWS: { divisionStatus: string; canStartDivision: boolean; anyMatchUnderWay: boolean; asks: boolean; why: string }[] = [
  { divisionStatus: "setup", canStartDivision: true, anyMatchUnderWay: false, asks: true, why: "a draft division: no match has begun" },
  { divisionStatus: "scheduled", canStartDivision: true, anyMatchUnderWay: false, asks: true, why: "published, not started: still none" },
  { divisionStatus: "active", canStartDivision: true, anyMatchUnderWay: false, asks: false, why: "started: its matches start on their own" },
  { divisionStatus: "active", canStartDivision: true, anyMatchUnderWay: true, asks: false, why: "another match is live: just start this one" },
  { divisionStatus: "completed", canStartDivision: true, anyMatchUnderWay: true, asks: false, why: "finished: matches started and ended" },
  { divisionStatus: "setup", canStartDivision: false, anyMatchUnderWay: false, asks: false, why: "no right to start it: today's refusal stays" },
  { divisionStatus: "scheduled", canStartDivision: false, anyMatchUnderWay: false, asks: false, why: "no right to start it: today's refusal stays" },
  // The guard (owner clarification): a status that has not caught up with a match under way never asks.
  { divisionStatus: "scheduled", canStartDivision: true, anyMatchUnderWay: true, asks: false, why: "stale status, a match is live: no popup" },
  { divisionStatus: "setup", canStartDivision: true, anyMatchUnderWay: true, asks: false, why: "stale status, a held level result of play: no popup" },
];

/** Which of a match's statuses say it is UNDER WAY (owner, 12-22: "if one match is already in progress"). Typed from what each
 *  status means (lib/fixture-status.ts), not read off the code. Only play makes a match under way: `decided` is also what a bye is
 *  written as at the draw, and a withdrawal writes `forfeited` / `abandoned` before anyone plays, so none of those can say a
 *  division's play has begun; `needs_decision` is a level result of PLAY held for the organiser, so it can. */
const UNDER_WAY: Record<(typeof FIXTURE_STATUSES)[number], boolean> = {
  scheduled: false,
  in_play: true,
  decided: false,
  finalized: false,
  abandoned: false,
  forfeited: false,
  cancelled: false,
  needs_decision: true,
};

describe("startMatchStartsDivision", () => {
  it("asks only in a division nobody has started, with no match under way, and only of someone who can start it", () => {
    let checked = 0;
    for (const row of ROWS) {
      expect(
        startMatchStartsDivision({ divisionStatus: row.divisionStatus, canStartDivision: row.canStartDivision, anyMatchUnderWay: row.anyMatchUnderWay }),
        `${row.divisionStatus}, can start ${row.canStartDivision}, a match under way ${row.anyMatchUnderWay}: ${row.why}`,
      ).toBe(row.asks);
      checked++;
    }
    expect(checked, "every row of the table was checked").toBe(ROWS.length);
    expect(ROWS.filter((r) => r.asks).length, "the table holds a yes as well as a no").toBeGreaterThan(0);
  });
});

describe("matchUnderWay", () => {
  it("every match status: under way only while play has it (swept, counted)", () => {
    let checked = 0;
    for (const status of FIXTURE_STATUSES) {
      expect(matchUnderWay(status), status).toBe(UNDER_WAY[status]);
      checked++;
    }
    expect(checked).toBe(FIXTURE_STATUSES.length);
    expect(Object.keys(UNDER_WAY).sort(), "the table names every status the column allows").toEqual([...FIXTURE_STATUSES].sort());
    expect(Object.values(UNDER_WAY).filter(Boolean).length, "the table holds a yes as well as a no").toBeGreaterThan(0);
  });
});
