// Groups 1-2 G6 — CSS teeth for `shared/scene-cards.css` (no DOM here: `environment: "node"`, so the cascade is read from the sheet). Each
// rule below fails if its declaration is removed:
//   - D9: every text is 30 px or more, a FIT box's BASE too (its floor is `FIT_FLOOR` of the base, the engine of `fit.tsx`);
//   - R23: every `<Fit>` the cards draw has its font-size on `--cx-fit` (else the shrink does nothing);
//   - R20 / R53: the region paints nothing, the plate is the only painted box, bounded (never spilling the region);
//   - no `!important`; reduced motion stops the cards' own animations in BOTH designs and spares only the countdown (a number to read).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { FIT_FLOOR } from "../../cricket/fit";

const HERE = dirname(fileURLToPath(import.meta.url));
const read = (rel: string): string => readFileSync(join(HERE, rel), "utf8");
const strip = (css: string): string => css.replace(/\/\*[\s\S]*?\*\//g, "");
const CSS = strip(read("../scene-cards.css"));
const TSX = read("../scene-card.tsx");

/** Every rule: selectors -> declarations text. */
function rules(css: string): { selector: string; body: string }[] {
  return [...css.matchAll(/([^{}]+)\{([^{}]*)\}/g)].map((m) => ({ selector: m[1]!.trim(), body: m[2]! }));
}
const ruleFor = (selector: string): string => {
  const hit = rules(CSS).find((r) => r.selector.split(",").map((s) => s.trim()).includes(selector));
  if (hit === undefined) throw new Error(`premise: no rule for ${selector}`);
  return hit.body;
};

describe("scene-cards.css", () => {
  it("D9: every font-size is 30 px or more - a literal px, or a FIT calc whose floor (base x FIT_FLOOR) is still 30 px", () => {
    let checked = 0;
    for (const { selector, body } of rules(CSS)) {
      for (const m of body.matchAll(/font-size:\s*([^;]+);/g)) {
        const value = m[1]!.trim();
        const literal = /^([\d.]+)px$/.exec(value);
        const fit = /^calc\(([\d.]+)px \* var\(--cx-fit, 1\)\)$/.exec(value);
        expect(literal !== null || fit !== null, `${selector}: font-size "${value}" is a px literal or a --cx-fit calc`).toBe(true);
        const floor = literal !== null ? Number(literal[1]) : Number(fit![1]) * FIT_FLOOR;
        expect(floor, `${selector}: ${value}`).toBeGreaterThanOrEqual(30);
        checked++;
      }
    }
    expect(checked, "anti-vacuity: declarations checked").toBeGreaterThanOrEqual(20);
  });

  it("R23: every <Fit> class the cards draw scales its font-size on --cx-fit, and no other class does", () => {
    const fitClasses = [...TSX.matchAll(/<Fit className="([^"]+)"/g)].map((m) => m[1]!);
    expect(fitClasses.length, "anti-vacuity").toBeGreaterThanOrEqual(10);
    for (const cls of new Set(fitClasses)) expect(ruleFor(`.${cls}`), cls).toMatch(/font-size:\s*calc\([\d.]+px \* var\(--cx-fit, 1\)\)/);
    const scaled = rules(CSS).filter((r) => r.body.includes("--cx-fit")).flatMap((r) => r.selector.split(",").map((s) => s.trim().split(/\s+/).pop()!.replace(/^\./, "")));
    for (const cls of scaled) expect(new Set(fitClasses).has(cls), `${cls} is scaled by --cx-fit but no <Fit> draws it`).toBe(true);
  });

  it("R20 / R53: the region paints nothing; the plate is the only painted box, bounded and clipped", () => {
    const region = ruleFor(".gs-scene");
    expect(region).not.toMatch(/background|border|box-shadow|filter/);
    for (const v of ["--ovl-card-x", "--ovl-card-y", "--ovl-card-w", "--ovl-card-h"]) expect(region, v).toContain(`var(${v})`);
    const plate = ruleFor(".gs-card");
    expect(plate).toMatch(/background:\s*rgba\(/);
    expect(plate).toMatch(/max-height:\s*100%/);
    expect(plate).toMatch(/overflow:\s*hidden/);
    expect(region).toMatch(/align-items:\s*center/);
  });

  it("no !important anywhere in the sheet", () => {
    expect(CSS).not.toMatch(/!important/);
  });

  it("the sheet is registered with the design sheets (both designs' pages load it) and its animations exist", () => {
    const sheets = read("../../../core/design-sheets.ts");
    expect(sheets).toContain('designs/shared/scene-cards.css');
    const cricket = read("../../cricket/cricket.css");
    for (const anim of [...CSS.matchAll(/animation:\s*([\w-]+)/g)].map((m) => m[1]!)) expect(cricket, `@keyframes ${anim}`).toMatch(new RegExp(`@keyframes ${anim}\\b`));
    expect([...CSS.matchAll(/animation:/g)].length, "anti-vacuity: the sheet animates").toBeGreaterThanOrEqual(2);
  });

  it("reduced motion: each design's frozen rule reaches the cards (the universal selector) and spares ONLY the countdown's three classes", () => {
    const frozen = {
      "clock-goal": strip(read("../../clock-goal/clock-goal.css")).match(/\.cg-frozen \*:not\(([^)]*)\)/),
      set: strip(read("../../set/set.css")).match(/\.st\.st-frozen \*:not\(([^)]*)\)/),
    };
    for (const [design, m] of Object.entries(frozen)) {
      expect(m, `${design}: the frozen rule`).not.toBeNull();
      expect(m![1]!.split(",").map((s) => s.trim()).sort(), design).toEqual([".cx-count-digits", ".cx-reel-strip", ".cx-shortly"]);
    }
  });
});
