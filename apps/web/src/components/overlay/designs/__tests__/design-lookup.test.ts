// T1 (per-sport overlay plan, Batch 1): every engine sport resolves to a design through ONE table, and anything the
// table does not hold falls back to the GENERIC design (group 3 H7, R65). The sports come from the engine's own registry (`forEachSport`),
// never a typed list, so a twelfth sport reds the count below until it is given a row.
import { describe, expect, it } from "vitest";
import { forEachSport } from "@seazn/engine/testkit";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN, designFor } from "../index";
import { CRICKET_DESIGN } from "../cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "../clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "../set/set-design";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC, otherDesign } from "../other/other-design";

describe("designFor — the one lookup", () => {
  it("every engine sport resolves to a design, counted", () => {
    const n = forEachSport(({ key }) => {
      const d = designFor(key);
      expect(d.id).toBe("default");
      expect(d.sports, `${key}: its design names it`).toContain(key);
      expect(Object.hasOwn(DESIGN_BY_SPORT, key), `${key}: a row of its own, not the fallback`).toBe(true);
    });
    expect(n).toBeGreaterThan(0);
    expect(n).toBe(Object.keys(DESIGN_BY_SPORT).length);
  });

  // Group 3 H8: the last switch. Chess (engine key `boardgame`) draws the "other" design, read by identity, naming only its own sport; no group 3 sport is left on the bug.
  it("chess (boardgame) is the other design, its own row, memoised by the factory", () => {
    expect(designFor("boardgame")).toBe(OTHER_CHESS);
    expect(DESIGN_BY_SPORT.boardgame).toBe(OTHER_CHESS);
    expect(OTHER_CHESS.sports).toEqual(["boardgame"]);
    expect(otherDesign("boardgame"), "the factory is memoised: one object per sport").toBe(OTHER_CHESS);
    expect(OTHER_CHESS, "its own object, not carrom's or generic's").not.toBe(OTHER_CARROM);
    expect(OTHER_CHESS).not.toBe(OTHER_GENERIC);
  });

  // Group 3 H7 (R65): the fallback is the generic design, never the legacy bug and never null. T1's "unknown key -> legacy bug" row, REWRITTEN: a key the table lacks
  // (junk, a sport added before its row) draws generic's box, and the known keys still resolve to their own designs (counted, so a fallback that swallowed every key reds).
  it("an unknown key is the generic design (R65): never the legacy bug, never null; the known keys still resolve to their own rows", () => {
    const unknown = ["no-such-sport", "", "Carrom", "chess", "tennis ", "constructor"];
    let checked = 0;
    for (const k of unknown) {
      expect(Object.hasOwn(DESIGN_BY_SPORT, k), `premise: ${JSON.stringify(k)} is no registered key`).toBe(false);
      expect(designFor(k), JSON.stringify(k)).toBe(OTHER_GENERIC);
      expect(designFor(k), JSON.stringify(k)).not.toBe(LEGACY_BUG_DESIGN);
      checked++;
    }
    expect(checked, "unknown keys checked").toBe(unknown.length);
    let known = 0;
    for (const [key, design] of Object.entries(DESIGN_BY_SPORT)) {
      expect(designFor(key), key).toBe(design);
      known++;
    }
    expect(known, "registered keys checked").toBe(Object.keys(DESIGN_BY_SPORT).length);
    expect(new Set(Object.values(DESIGN_BY_SPORT)).size, "the fallback did not collapse the table onto one design").toBeGreaterThan(1);
  });

  // Group 3 H7: the fifth switch. Generic draws the "other" design, read by identity, naming only its own sport; the factory is memoised.
  it("generic is the other design, its own row", () => {
    expect(designFor("generic")).toBe(OTHER_GENERIC);
    expect(DESIGN_BY_SPORT.generic).toBe(OTHER_GENERIC);
    expect(OTHER_GENERIC.sports).toEqual(["generic"]);
    expect(otherDesign("generic"), "the factory is memoised: one object per sport").toBe(OTHER_GENERIC);
    expect(OTHER_GENERIC).not.toBe(OTHER_CARROM);
  });

  // Group 3 H6: the fourth switch. Carrom draws the "other" design, read by identity (a row that pointed back at the bug, or at a copy, reds), naming only its
  // own sport; the factory is memoised, so the constant IS what the factory hands out.
  it("carrom is the other design, its own row", () => {
    expect(designFor("carrom")).toBe(OTHER_CARROM);
    expect(DESIGN_BY_SPORT.carrom).toBe(OTHER_CARROM);
    expect(OTHER_CARROM.sports).toEqual(["carrom"]);
    expect(otherDesign("carrom"), "the factory is memoised: one object per sport").toBe(OTHER_CARROM);
  });

  // Groups 1-2 G5b: the third switch. Tennis, badminton, table tennis and volleyball each draw the set design, read by identity (a row that
  // pointed back at the bug, or at a copy, reds), each design naming only its own sport.
  it("tennis, badminton, tabletennis and volleyball are the set design, each its own row", () => {
    const rows: [string, unknown][] = [
      ["tennis", SET_TENNIS],
      ["badminton", SET_BADMINTON],
      ["tabletennis", SET_TABLETENNIS],
      ["volleyball", SET_VOLLEYBALL],
    ];
    let checked = 0;
    for (const [key, design] of rows) {
      expect(designFor(key), key).toBe(design);
      expect(DESIGN_BY_SPORT[key as keyof typeof DESIGN_BY_SPORT], key).toBe(design);
      expect((design as { sports: string[] }).sports, key).toEqual([key]);
      checked++;
    }
    expect(checked).toBe(4);
  });

  // Groups 1-2 G4b: the second switch. Football, hockey and ice hockey each draw the clock-and-goal design, read by identity
  // (so a row that pointed back at the bug, or at a copy, reds), and each design names only its own sport.
  it("football, hockey and icehockey are the clock-and-goal design, each its own row", () => {
    const rows: [string, unknown][] = [
      ["football", CLOCK_GOAL_FOOTBALL],
      ["hockey", CLOCK_GOAL_HOCKEY],
      ["icehockey", CLOCK_GOAL_ICEHOCKEY],
    ];
    let checked = 0;
    for (const [key, design] of rows) {
      expect(designFor(key), key).toBe(design);
      expect(DESIGN_BY_SPORT[key as keyof typeof DESIGN_BY_SPORT], key).toBe(design);
      expect((design as { sports: string[] }).sports, key).toEqual([key]);
      checked++;
    }
    expect(checked).toBe(3);
  });

  // Per-sport overlay T6b Step 5 (Sequencing 8): the first switch off the TEMPORARY legacy bug (R65). Cricket draws its own
  // design, read by identity, so a row that pointed back at the bug (or at a copy) reds here.
  it("cricket is the cricket design, its own row", () => {
    expect(designFor("cricket")).toBe(CRICKET_DESIGN);
    expect(DESIGN_BY_SPORT.cricket).toBe(CRICKET_DESIGN);
    expect(CRICKET_DESIGN.sports).toEqual(["cricket"]);
  });

  it("a prototype member is not a sport: designFor('toString') is the fallback, never Object.prototype's function", () => {
    expect(designFor("toString")).toBe(OTHER_GENERIC);
    expect(designFor("__proto__")).toBe(OTHER_GENERIC);
  });
});
