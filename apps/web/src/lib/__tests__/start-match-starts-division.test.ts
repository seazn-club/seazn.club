// Start match on a match page whose division nobody has started (owner ruling 2026-12-22): the press asks the division's own
// Start confirmation first, and only of someone who can start the division. Everyone else keeps today's refusal.
//
// The expected column is the RULEBOOK's, typed here, never read off the function: doc 12 §1 opens scoring only at the
// explicit start, so a division in `setup` or `scheduled` has no match that can have started (the scoring door refuses every
// event there, WRONG_PHASE division_not_started), and `active` / `completed` are the two states a match can have started in.
// The status domain is the column's CHECK (V209__divisions.sql: setup, scheduled, active, completed).
import { describe, expect, it } from "vitest";
import { startMatchStartsDivision } from "@/lib/division-start";

const ROWS: { divisionStatus: string; canStartDivision: boolean; asks: boolean; why: string }[] = [
  { divisionStatus: "setup", canStartDivision: true, asks: true, why: "a draft division: no match can have started" },
  { divisionStatus: "scheduled", canStartDivision: true, asks: true, why: "published, not started: still no match started" },
  { divisionStatus: "active", canStartDivision: true, asks: false, why: "started: its matches start on their own" },
  { divisionStatus: "completed", canStartDivision: true, asks: false, why: "finished: matches started and ended" },
  { divisionStatus: "setup", canStartDivision: false, asks: false, why: "no right to start it: today's refusal stays" },
  { divisionStatus: "scheduled", canStartDivision: false, asks: false, why: "no right to start it: today's refusal stays" },
];

describe("startMatchStartsDivision", () => {
  it("asks only in a division nobody has started, and only of someone who can start it", () => {
    let checked = 0;
    for (const row of ROWS) {
      expect(
        startMatchStartsDivision({ divisionStatus: row.divisionStatus, canStartDivision: row.canStartDivision }),
        `${row.divisionStatus}, can start ${row.canStartDivision}: ${row.why}`,
      ).toBe(row.asks);
      checked++;
    }
    expect(checked, "every row of the table was checked").toBe(ROWS.length);
    expect(ROWS.filter((r) => r.asks).length, "the table holds a yes as well as a no").toBeGreaterThan(0);
  });
});
