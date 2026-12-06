// G4b review I-A: smoke's "none of the other designs' roots is drawn" check filtered `DESIGN_ROOT_MARKUP` by CONSTANT, but football, hockey and
// ice hockey share one root string (`ovl-design-clock-goal`), so a football page "contained another design's root" - its own - and the check
// could never pass (a PR-smoke red). The filter is by markup string now (`otherRootMarkups`). These cases drive it over the REAL
// `designs/index.ts` rows. COUNTED: every case reports how many sports it checked, and zero is a failure.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { DESIGN_ROOT_MARKUP, designRootFromSource, otherRootMarkups } from "../smoke/design-roots.ts";

const INDEX = readFileSync(new URL("../../apps/web/src/components/overlay/designs/index.ts", import.meta.url), "utf8");
/** Every `<sport>: CONSTANT,` row of the designs table, read off the file. */
const ROWS = [...INDEX.matchAll(/^\s*([a-z]+):\s*([A-Z_]+),\s*$/gm)].map((m) => ({ sport: m[1]!, constant: m[2]! }));

describe("smoke design roots: the negative half compares by markup", () => {
  it("premise: the table has rows, and the three clock-and-goal constants share ONE markup string (the case the old filter got wrong), as do the four set constants", () => {
    expect(ROWS.length, "rows read off designs/index.ts").toBeGreaterThanOrEqual(10);
    const shared = [DESIGN_ROOT_MARKUP.CLOCK_GOAL_FOOTBALL, DESIGN_ROOT_MARKUP.CLOCK_GOAL_HOCKEY, DESIGN_ROOT_MARKUP.CLOCK_GOAL_ICEHOCKEY];
    expect(new Set(shared).size).toBe(1);
    const sets = [DESIGN_ROOT_MARKUP.SET_TENNIS, DESIGN_ROOT_MARKUP.SET_BADMINTON, DESIGN_ROOT_MARKUP.SET_TABLETENNIS, DESIGN_ROOT_MARKUP.SET_VOLLEYBALL];
    expect(sets.every((m) => m !== undefined), "the four set constants are all in the table").toBe(true);
    expect(new Set(sets).size).toBe(1);
    expect(sets[0], "the set root is not the clock-and-goal root").not.toBe(shared[0]);
  });

  it("the four set sports' rows read to the set root, and a tennis page's others are cricket's, the clock-and-goal, the legacy bug's and the other design's roots", () => {
    for (const sport of ["tennis", "badminton", "tabletennis", "volleyball"]) {
      expect(designRootFromSource(INDEX, sport).markup, sport).toBe(DESIGN_ROOT_MARKUP.SET_TENNIS);
    }
    const others = otherRootMarkups(DESIGN_ROOT_MARKUP.SET_TENNIS!);
    expect(others.map((o) => o.markup).sort()).toEqual([DESIGN_ROOT_MARKUP.CRICKET_DESIGN, DESIGN_ROOT_MARKUP.CLOCK_GOAL_FOOTBALL, DESIGN_ROOT_MARKUP.LEGACY_BUG_DESIGN, DESIGN_ROOT_MARKUP.OTHER_CARROM].sort());
  });

  it("generic's row reads to the SAME root as carrom's (one design, one factory, two constants), distinct from the other four (group 3 H7)", () => {
    const want = designRootFromSource(INDEX, "generic");
    expect(want.constant).toBe("OTHER_GENERIC");
    expect(want.markup).toBe(DESIGN_ROOT_MARKUP.OTHER_GENERIC);
    expect(want.markup, "the two other-design constants share one root string").toBe(DESIGN_ROOT_MARKUP.OTHER_CARROM);
    const others = otherRootMarkups(want.markup).map((o) => o.markup);
    expect(others.sort()).toEqual([DESIGN_ROOT_MARKUP.CRICKET_DESIGN, DESIGN_ROOT_MARKUP.CLOCK_GOAL_FOOTBALL, DESIGN_ROOT_MARKUP.SET_TENNIS, DESIGN_ROOT_MARKUP.LEGACY_BUG_DESIGN].sort());
    expect(others, "its own root is not among them").not.toContain(want.markup);
  });

  it("carrom's row reads to the other design's root, which is none of the four before it (group 3 H6)", () => {
    const want = designRootFromSource(INDEX, "carrom");
    expect(want.constant).toBe("OTHER_CARROM");
    expect(want.markup).toBe(DESIGN_ROOT_MARKUP.OTHER_CARROM);
    const others = otherRootMarkups(want.markup).map((o) => o.markup);
    expect(others.sort()).toEqual([DESIGN_ROOT_MARKUP.CRICKET_DESIGN, DESIGN_ROOT_MARKUP.CLOCK_GOAL_FOOTBALL, DESIGN_ROOT_MARKUP.SET_TENNIS, DESIGN_ROOT_MARKUP.LEGACY_BUG_DESIGN].sort());
    expect(others, "its own root is not among them").not.toContain(want.markup);
  });

  it("a football page's own root is never in its 'others' set; the others are exactly cricket's, the set design's, the legacy bug's and the other design's", () => {
    const want = designRootFromSource(INDEX, "football");
    const others = otherRootMarkups(want.markup);
    expect(others.some((o) => o.markup === want.markup), "the page's own root is not an 'other'").toBe(false);
    expect(others.map((o) => o.markup).sort()).toEqual([DESIGN_ROOT_MARKUP.CRICKET_DESIGN, DESIGN_ROOT_MARKUP.SET_TENNIS, DESIGN_ROOT_MARKUP.LEGACY_BUG_DESIGN, DESIGN_ROOT_MARKUP.OTHER_CARROM].sort());
  });

  it("for EVERY sport row: the root resolves, its own markup is excluded, the rest are all present, and a page drawing only its own root passes (counted)", () => {
    const all = new Set(Object.values(DESIGN_ROOT_MARKUP));
    let checked = 0;
    for (const { sport, constant } of ROWS) {
      const want = designRootFromSource(INDEX, sport);
      expect(want.constant, `${sport}: the row names its constant`).toBe(constant);
      const others = otherRootMarkups(want.markup);
      expect(others.length, `${sport}: there are other designs to rule out`).toBeGreaterThan(0);
      expect(others.every((o) => o.markup !== want.markup), `${sport}: no 'other' is the page's own root`).toBe(true);
      expect(others.length, `${sport}: every other distinct markup is present`).toBe(all.size - 1);
      // The check the suite makes: a page whose body holds ONLY its own root passes; one holding any other root fails.
      const body = `<div ${want.markup}>`;
      expect(others.every((o) => !body.includes(o.markup)), `${sport}: its own page passes the negative half`).toBe(true);
      for (const o of others) expect(others.every((x) => !`${body}<i ${o.markup}>`.includes(x.markup)), `${sport}: a page also drawing ${o.names[0]}'s root fails`).toBe(false);
      checked++;
    }
    expect(checked, "anti-vacuity: sports checked").toBe(ROWS.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("a constant the table does not know is refused by name (a new design owes its row)", () => {
    expect(() => designRootFromSource("  football: NEW_DESIGN,\n", "football")).toThrow(/NEW_DESIGN.*no root markup/);
    expect(() => designRootFromSource("  badminton: LEGACY_BUG_DESIGN,\n", "football")).toThrow(/no DESIGN_BY_SPORT row/);
  });
});
