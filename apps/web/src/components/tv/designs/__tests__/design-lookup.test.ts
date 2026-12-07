// Hall TV Task 4: every engine sport resolves to a TV design through ONE table, and anything the table does not hold falls back
// to the generic design. The sports come from the engine's own registry (`forEachSport`), never a typed list, so a twelfth sport
// reds the count below until it is given a row (the overlay's `design-lookup.test.ts`, same shape).
import { describe, expect, it } from "vitest";
import { forEachSport } from "@seazn/engine/testkit";
import { BADMINTON_DESIGN } from "../badminton/badminton-design";
import { DESIGN_BY_SPORT, GENERIC_DESIGN, designFor } from "../index";

describe("designFor, the one lookup", () => {
  it("every engine sport resolves to a design with a board and a wall cell, each with a row of its own (counted)", () => {
    const seen: string[] = [];
    const n = forEachSport(({ key }) => {
      const d = designFor(key);
      expect(typeof d.Board, `${key}: Board`).toBe("function");
      expect(typeof d.WallCell, `${key}: WallCell`).toBe("function");
      expect(Object.hasOwn(DESIGN_BY_SPORT, key), `${key}: a row of its own, not the fallback`).toBe(true);
      seen.push(key);
    });
    expect(n, "anti-vacuity: the registry has sports").toBeGreaterThan(0);
    expect(n, "the table holds exactly the engine's sports: no stale row, no missing one").toBe(Object.keys(DESIGN_BY_SPORT).length);
    expect([...seen].sort()).toEqual(Object.keys(DESIGN_BY_SPORT).sort());
  });

  it("an unknown key is the generic design", () => {
    expect(designFor("no-such-sport")).toBe(GENERIC_DESIGN);
    expect(designFor("")).toBe(GENERIC_DESIGN);
  });

  it("a prototype member is not a sport: the lookup answers the fallback, never Object.prototype's member", () => {
    let checked = 0;
    for (const k of ["toString", "__proto__", "constructor", "hasOwnProperty", "valueOf"]) {
      expect(designFor(k), k).toBe(GENERIC_DESIGN);
      checked++;
    }
    expect(checked).toBe(5);
  });

  // Task 5: badminton is the first sport with a design of its own. The swap is ONE row (positive: badminton resolves to it; negative: a
  // sport without one still resolves to the generic design), and the sweeps that walk the table's designs see two of them.
  it("badminton resolves to its own design; a sport with none still draws the generic one (positive pair)", () => {
    expect(designFor("badminton")).toBe(BADMINTON_DESIGN);
    expect(DESIGN_BY_SPORT.badminton).toBe(BADMINTON_DESIGN);
    expect(BADMINTON_DESIGN).not.toBe(GENERIC_DESIGN);
    expect(BADMINTON_DESIGN.Board).not.toBe(GENERIC_DESIGN.Board);
    expect(BADMINTON_DESIGN.WallCell).not.toBe(GENERIC_DESIGN.WallCell);
    expect(designFor("tennis")).toBe(GENERIC_DESIGN);
    const distinct = new Set(Object.values(DESIGN_BY_SPORT));
    expect(distinct.size, "the table holds two designs today: the generic one and badminton's").toBeGreaterThanOrEqual(2);
    expect(distinct).toContain(BADMINTON_DESIGN);
    expect(distinct).toContain(GENERIC_DESIGN);
  });

  it("every row of the table is a real design (the generic one until a sport has its own)", () => {
    const rows = Object.entries(DESIGN_BY_SPORT);
    expect(rows.length).toBeGreaterThan(0);
    for (const [key, d] of rows) {
      expect(typeof d.Board, `${key}`).toBe("function");
      expect(typeof d.WallCell, `${key}`).toBe("function");
    }
  });
});
