// T1 (per-sport overlay plan, Batch 1): every engine sport resolves to a design through ONE table, and anything the
// table does not hold falls back to the legacy bug. The sports come from the engine's own registry (`forEachSport`),
// never a typed list, so a twelfth sport reds the count below until it is given a row.
import { describe, expect, it } from "vitest";
import { forEachSport } from "@seazn/engine/testkit";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN, designFor } from "../index";
import { CRICKET_DESIGN } from "../cricket/cricket-design";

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

  it("the ten non-cricket sports and an unknown key are the legacy bug", () => {
    const keys = ["football", "boardgame", "carrom", "generic", "volleyball", "badminton", "tabletennis", "tennis", "icehockey", "hockey", "no-such-sport"];
    let checked = 0;
    for (const k of keys) {
      expect(designFor(k), k).toBe(LEGACY_BUG_DESIGN);
      checked++;
    }
    expect(checked).toBe(11);
  });

  // Per-sport overlay T6b Step 5 (Sequencing 8): the first switch off the TEMPORARY legacy bug (R65). Cricket draws its own
  // design, read by identity, so a row that pointed back at the bug (or at a copy) reds here.
  it("cricket is the cricket design, its own row — never the legacy bug", () => {
    expect(designFor("cricket")).toBe(CRICKET_DESIGN);
    expect(DESIGN_BY_SPORT.cricket).toBe(CRICKET_DESIGN);
    expect(designFor("cricket")).not.toBe(LEGACY_BUG_DESIGN);
    expect(CRICKET_DESIGN.sports).toEqual(["cricket"]);
  });

  it("a prototype member is not a sport: designFor('toString') is the fallback, never Object.prototype's function", () => {
    expect(designFor("toString")).toBe(LEGACY_BUG_DESIGN);
    expect(designFor("__proto__")).toBe(LEGACY_BUG_DESIGN);
  });
});
