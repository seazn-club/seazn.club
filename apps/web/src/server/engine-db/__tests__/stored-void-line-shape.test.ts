// W6 Task 12b (review R-2): where the desk's `isStoredVoidLine` (lib/bye-line.ts) agrees with the open count's void reading
// (`stageOpenCount` -> `unsettledCount`, stage-open-count.ts / stage-finals.ts: the engine's SETTLED_FIXTURE_STATUSES over
// `completionEngineStatus` over `engineFixtureStatus`), and the places it deliberately differs. Pure: no database.
//
// The rows are derived from the status list the SQL reading maps (`FIXTURE_STATUSES` through `engineFixtureStatus`), never from the predicate
// under test. The two readings answer different questions: the open count asks "is anything still owed on this line" (settled), the desk asks
// "did a match begin" - so a line the count settles can still be a begun match to the desk.
import { describe, expect, it } from "vitest";
import { FIXTURE_STATUSES } from "@/lib/fixture-status";
import { engineFixtureStatus } from "@/lib/fixture-engine-status";
import { isStoredVoidLine } from "@/lib/bye-line";
import { unsettledCount, type StageFinalsRow } from "@/server/engine-db/stage-finals";

const NOBODY = { home_entrant_id: null, away_entrant_id: null } as const;
const finals = (status: string, outcome: unknown = null): StageFinalsRow => ({ status, outcome, has_active_abandon: false, expunged: false, no_result: false });
/** The open count's answer for one line of a double elimination: is it settled (owes nothing)? */
const settledByOpenCount = (status: string, outcome: unknown = null): boolean => unsettledCount("double_elim", [finals(status, outcome)]) === 0;

describe("W6 isStoredVoidLine against the open count's void reading", () => {
  it("every status the count reads as void (engine 'void') is settled by it; the desk's void line is one of them, and `cancelled` is the other, deliberately", () => {
    const voidStatuses = FIXTURE_STATUSES.filter((s) => engineFixtureStatus(s) === "void");
    expect(voidStatuses.length, "anti-vacuity: the count reads some status as void").toBeGreaterThan(0);
    let checked = 0;
    const agree: string[] = [];
    const differ: string[] = [];
    for (const s of FIXTURE_STATUSES) {
      const emptyLine = { status: s, outcome: null, ...NOBODY };
      // The desk's void line is always one the count settles: a line the desk calls void never holds a stage open.
      if (isStoredVoidLine(emptyLine)) expect(settledByOpenCount(s), `${s}: a stored void line is settled by the open count`).toBe(true);
      // Agreement is per status: both read it as void, or neither does.
      (isStoredVoidLine(emptyLine) === (engineFixtureStatus(s) === "void") ? agree : differ).push(s);
      checked++;
    }
    expect(checked, "every fixtures.status is read").toBe(FIXTURE_STATUSES.length);
    expect(agree.length, "anti-vacuity: the two readings agree on most statuses").toBeGreaterThan(0);
    // The one deliberate difference: a `cancelled` line is void to the count (settled) yet a begun match to the desk - someone scheduled and
    // then cancelled a real match, which `matchesBegun` still counts. Logged for the whole-PR review; not changed here.
    expect(differ, "the statuses where the desk's void line is NOT the count's void").toEqual(["cancelled"]);
    expect(voidStatuses, "the count's void statuses").toContain("cancelled");
    expect(isStoredVoidLine({ status: "abandoned", outcome: null, ...NOBODY }), "abandoned with nobody on it is the desk's void line").toBe(true);
  });

  it("an abandoned line that carries a result or a seat is settled by the count when no abandon is owed, and is NOT the desk's void line (a match was played)", () => {
    const rows: [string, { status: string; outcome: unknown; home_entrant_id: string | null; away_entrant_id: string | null }][] = [
      ["an outcome", { status: "abandoned", outcome: { kind: "award" }, ...NOBODY }],
      ["a home seat", { status: "abandoned", outcome: null, home_entrant_id: "a", away_entrant_id: null }],
      ["both seats", { status: "abandoned", outcome: null, home_entrant_id: "a", away_entrant_id: "b" }],
    ];
    for (const [why, line] of rows) {
      expect(settledByOpenCount(line.status, line.outcome), `${why}: the count settles it`).toBe(true);
      expect(isStoredVoidLine(line), `${why}: but it is not the desk's void line`).toBe(false);
    }
    expect(rows.length, "anti-vacuity").toBe(3);
  });
});
