// Per-sport overlay group 3 H8 Step 4b (R65) - the registry sweep: EVERY sport key the engine's registry declares draws a design of its OWN, and a real frame renders that
// design's root. The sports come from the engine's own registry (`forEachSport`), never a typed list, so a sport added to the engine reds the sweep until it is given a row.
//
// "Its own" is three facts per key: the table holds a row for it (`Object.hasOwn`, so a key that falls through to the fallback is not mistaken for one that has an entry -
// generic's own row IS the fallback's object, which `designFor`'s answer alone cannot tell apart), `designFor` answers that very row, and the design names the sport. The root the
// frame renders is the design FAMILY's markup contract (the smoke suite pins the same strings in `scripts/smoke/design-roots.ts`); a design in no family reds by name. A key the
// table lacks (junk, a sport added before its row) is the generic design, H7's rule, kept in `design-lookup.test.ts`.
// Anti-vacuity: the sweep reports how many sports it checked and how many each family drew, and zero is a failure.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { forEachSport } from "@seazn/engine/testkit";
import { DESIGN_BY_SPORT, designFor } from "../index";
import { CRICKET_DESIGN } from "../cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "../clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "../set/set-design";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "../other/other-design";
import type { SportDesign } from "../types";
import { frameOf } from "./_frame";

/** The design families and the root each one draws (a design's own markup contract). */
const FAMILIES: readonly { name: string; designs: readonly SportDesign[]; root: string }[] = [
  { name: "cricket", designs: [CRICKET_DESIGN], root: 'data-testid="cricket-design"' },
  { name: "clock-and-goal", designs: [CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY], root: 'data-testid="ovl-design-clock-goal"' },
  { name: "set", designs: [SET_TENNIS, SET_BADMINTON, SET_TABLETENNIS, SET_VOLLEYBALL], root: 'data-testid="ovl-design-set"' },
  { name: "other", designs: [OTHER_CARROM, OTHER_GENERIC, OTHER_CHESS], root: 'data-testid="ovl-design-other"' },
];

describe("the registry sweep (R65): every registry sport draws its own design", () => {
  it("each sport the engine registers has a row of its own, answered by `designFor`, naming it, and a real frame renders its family's root (counted per family)", () => {
    const perFamily = new Map<string, number>();
    const checked = forEachSport(({ key }) => {
      expect(Object.hasOwn(DESIGN_BY_SPORT, key), `${key}: a DESIGN_BY_SPORT row of its own, not the fallback`).toBe(true);
      const design = designFor(key);
      expect(design, `${key}: designFor answers that row`).toBe(DESIGN_BY_SPORT[key as keyof typeof DESIGN_BY_SPORT]);
      expect(design.sports, `${key}: its design names it`).toContain(key);
      const family = FAMILIES.find((f) => f.designs.includes(design));
      expect(family, `${key}: a design in a family this sweep knows - add its root to FAMILIES`).toBeDefined();
      const html = renderToStaticMarkup(createElement(design.Component, { frame: frameOf({ sportKey: key }) }));
      expect(html, `${key}: a real frame renders the ${family!.name} root`).toContain(family!.root);
      perFamily.set(family!.name, (perFamily.get(family!.name) ?? 0) + 1);
    });
    console.log(`registry sweep: ${checked} sports (${[...perFamily].map(([f, n]) => `${f} ${n}`).join(", ")})`);
    expect(checked, "anti-vacuity: sports checked").toBeGreaterThan(0);
    expect(checked, "every sport of the table, no more and no fewer").toBe(Object.keys(DESIGN_BY_SPORT).length);
    for (const f of FAMILIES) expect(perFamily.get(f.name) ?? 0, `anti-vacuity: the ${f.name} family drew a sport`).toBeGreaterThan(0);
    expect([...perFamily.values()].reduce((a, b) => a + b, 0), "every sport belongs to one family").toBe(checked);
  });
});
