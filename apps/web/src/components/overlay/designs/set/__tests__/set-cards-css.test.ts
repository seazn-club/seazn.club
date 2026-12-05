// Groups 1-2 G5b - the set design's CARDS sheet (`set-cards.css`): the 30 px floor with NO exemptions, no !important, house colours only,
// every class the cards draw is a rule the sheet declares (a class with no rule is an unstyled box on a TV), the card's geometry against the
// design's own boxes, and the reduced-motion rule. Every declaration is READ from the sheet; counts are reported and zero is a failure.
import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { declaredValue } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { CARD_CLEARANCE_PX } from "../../../canvas-geometry";
import { WATERMARK_BOX } from "../../../core/watermark";
import { CLOCK_GOAL_CSS_PATH } from "../../clock-goal/__tests__/_clock-goal-css";
import { FIT_FLOOR, fitScale } from "../../cricket/fit";
import { BOX_DIV_H, BOX_ROW_H, BOX_RULE_H, ITEM_GAP, LOCKUP_H, SET_CORNER, STACK_H, safeAreaOf, setDesign } from "../set-design";
import { SET_MAJOR_BREAKS } from "../sponsor-look";
import { cardFrame, loadedSetWalks, setWalks, sponsorOnSet } from "./_set-card-frames";
import { SET_CARDS_CSS_TEXT, SET_CARDS_RULES, pxOf, valueOf } from "./_set-cards-css";
import { SET_CSS_TEXT } from "./_set-css";
import { SET_SPORTS, setFrame, startedLedger } from "./_set-frames";

const TEXT_FLOOR_PX = 30; // spec 2026-10-15 4.5 (D9): no overlay text below 30 px at 1920x1080
const strip = (t: string): string => t.replace(/\/\*[\s\S]*?\*\//g, "");

describe("the 30 px text floor (D9), no exemptions", () => {
  it("every font-size the sheet declares is px >= the floor, in a form the scan can read; a FIT size is held at its shrunk 75 % (count reported)", () => {
    const below: string[] = [];
    const unparsed: string[] = [];
    let checked = 0;
    for (const rule of SET_CARDS_RULES) {
      if (declaredValue(rule, "font") !== undefined) unparsed.push(`${rule.selector} { font } - unparsed font-size form`);
      const size = declaredValue(rule, "font-size");
      if (size === undefined) continue;
      checked++;
      const m = /^(\d+(?:\.\d+)?)px$/.exec(size);
      const fit = /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(size);
      if (m === null && fit === null) {
        unparsed.push(`${rule.selector} { font-size: ${size} }`);
        continue;
      }
      const shown = m !== null ? Number(m[1]) : Number(fit![1]) * FIT_FLOOR;
      if (shown < TEXT_FLOOR_PX) below.push(`${rule.selector} ${size} -> ${shown}`);
    }
    console.log(`set-cards.css font-size declarations checked: ${checked}`);
    expect(checked, "anti-vacuity: the sheet declares its sizes").toBeGreaterThanOrEqual(15);
    expect(unparsed).toEqual([]);
    expect(below, `rules below ${TEXT_FLOOR_PX}px`).toEqual([]);
  });
});

/** Every class the cards draw THROUGH `Fit` (the second class of `class="cx-fit <x>"`), from every surface the design raises that fits a text:
 *  the break card of every walk (default and loaded: the names, the cells, a timeout's caller), the match tag and the title banner. */
function fitClassesDrawn(): { classes: Set<string>; drawn: number } {
  const classes = new Set<string>();
  let drawn = 0;
  const add = (html: string): void => {
    for (const m of html.matchAll(/class="cx-fit ([^"]+)"/g)) {
      classes.add(m[1]!);
      drawn++;
    }
  };
  for (const w of [...setWalks(), ...loadedSetWalks()]) add(renderToStaticMarkup(createElement(setDesign(w.sport).Component, { frame: { ...cardFrame(w), matchTag: { text: "", visible: true } } })));
  for (const sport of SET_SPORTS) for (const kind of SET_MAJOR_BREAKS[sport]!) add(renderToStaticMarkup(createElement(setDesign(sport).Component, { frame: sponsorOnSet(sport, "title", kind) })));
  return { classes, drawn };
}

describe("R23 - every FIT text is wired to the fit variable, and its shrunk size holds the floor (counted)", () => {
  it("each class drawn through Fit is sized as calc(Npx * var(--cx-fit, 1)) by EVERY rule that sizes it, and N x the engine's floor is still 30 px", () => {
    const { classes, drawn } = fitClassesDrawn();
    // The four fitted texts of the sheet: the card's names, its cells' values, a timeout's calling side, the banner's name. The tag is NOT one: it is a 30 px
    // line in a 31 px box (the compact scorebug, owner ruling 2026-12-04), never shrunk - a too-long line is cut at its end, not made smaller.
    expect([...classes].sort(), "the Fit classes the cards draw").toEqual(["st-bc-by-name", "st-bc-cell-value", "st-bc-name", "st-tb-name"]);
    expect(drawn, "anti-vacuity: fitted texts drawn (the tag left Fit with the compact scorebug: 42 drawn, was 50+)").toBeGreaterThanOrEqual(40);
    const clamp = fitScale(1, 1e9); // the real clamp: a text a billion times too wide is held at the floor, never below
    expect(clamp).toBe(FIT_FLOOR);
    let rules = 0;
    for (const c of classes) {
      const sized = SET_CARDS_RULES.filter((r) => new RegExp(`\\.${c}(?![\\w-])`).test(r.selector.split(/\s+/).at(-1)!) && declaredValue(r, "font-size") !== undefined);
      expect(sized.length, `${c}: the sheet sizes it`).toBeGreaterThanOrEqual(1);
      for (const r of sized) {
        const size = declaredValue(r, "font-size")!;
        const m = /^calc\((\d+(?:\.\d+)?)px \* var\(--cx-fit, 1\)\)$/.exec(size);
        expect(m, `${r.selector} { font-size: ${size} } must scale with --cx-fit (R23), or the fit measure moves nothing`).not.toBeNull();
        expect(Number(m![1]) * clamp, `${r.selector}: the shrunk size`).toBeGreaterThanOrEqual(TEXT_FLOOR_PX);
        rules++;
      }
    }
    console.log(`fit rules checked: ${rules} over ${drawn} drawn fitted texts`);
    expect(rules, "anti-vacuity: rules checked (5 since the tag left Fit)").toBeGreaterThanOrEqual(5);
  });
});

describe("the sheet's discipline", () => {
  it("declares no !important", () => {
    expect(strip(SET_CARDS_CSS_TEXT)).not.toMatch(/!important/);
  });

  it("every colour is one the house sheet (clock-goal.css) already writes (count reported)", () => {
    const colours = (t: string): Set<string> => new Set((strip(t).match(/#[0-9a-fA-F]{3,8}\b|rgba?\([^)]*\)/g) ?? []).map((c) => c.toLowerCase().replace(/\s+/g, "")));
    const house = colours(readFileSync(CLOCK_GOAL_CSS_PATH, "utf8"));
    const mine = colours(SET_CARDS_CSS_TEXT);
    console.log(`set-cards.css colours checked: ${mine.size}`);
    expect(mine.size, "anti-vacuity").toBeGreaterThanOrEqual(8);
    expect([...mine].filter((c) => !house.has(c))).toEqual([]);
  });

  it("every animation is on a one-class (or the card's own) selector, and reduced motion switches the break slot's entry off by name", () => {
    const anim = SET_CARDS_RULES.filter((r) => declaredValue(r, "animation") !== undefined && !/^\.st\.st-frozen /.test(r.selector));
    expect(anim.length, "anti-vacuity: the sheet animates").toBeGreaterThanOrEqual(4);
    const frozen = SET_CARDS_RULES.filter((r) => r.selector.startsWith(".st.st-frozen"));
    expect(frozen.length).toBeGreaterThanOrEqual(1);
    for (const r of frozen) expect(declaredValue(r, "animation"), r.selector).toBe("none");
    // The frozen rule must outrank the entry it switches off: five classes against the entry's four (`.st .st-bslot .ovl-sponsor-card--in[data-style]`).
    expect(frozen.map((r) => r.selector)).toContain(".st.st-frozen .st-bslot .ovl-sponsor-card--in[data-style=\"banner\"]");
  });
});

describe("every class the cards draw has a rule in the sheet (counted)", () => {
  it("break card, tag and title banner: each st-bc / st-mt / st-tb class in the drawn markup is a selector of the sheet", () => {
    const sheetClasses = new Set(SET_CARDS_RULES.flatMap((r) => [...r.selector.matchAll(/\.(st-(?:bc|mt|tb|bslot)[\w-]*)/g)].map((m) => m[1]!)));
    const drawn = new Set<string>();
    const scan = (html: string): void => {
      for (const m of html.matchAll(/class="([^"]+)"/g)) for (const c of m[1]!.split(/\s+/)) if (/^st-(bc|mt|tb|bslot)/.test(c)) drawn.add(c);
    };
    for (const w of setWalks()) scan(renderToStaticMarkup(createElement(setDesign(w.sport).Component, { frame: { ...cardFrame(w), matchTag: { text: "x", visible: true } } })));
    for (const sport of SET_SPORTS) {
      scan(renderToStaticMarkup(createElement(setDesign(sport).Component, { frame: sponsorOnSet(sport, "title", sport === "tennis" || sport === "volleyball" ? "set_end" : "game_end") })));
      scan(renderToStaticMarkup(createElement(setDesign(sport).Component, { frame: sponsorOnSet(sport, "gold", "timeout") })));
    }
    // The long-name two-line form is a class too.
    scan(renderToStaticMarkup(createElement(setDesign("tennis").Component, { frame: { ...cardFrame(setWalks()[0]!, { sides: [{ id: "H", name: "Harbourside Hawks Academy", kind: "team", masked: false }, { id: "A", name: "Riverside Royals Juniors", kind: "team", masked: false }] }) } })));
    console.log(`classes drawn: ${drawn.size}`);
    expect(drawn.size, "anti-vacuity").toBeGreaterThanOrEqual(20);
    expect([...drawn].filter((c) => !sheetClasses.has(c) && !/--(in|hold|out)$/.test(c)), "drawn but undeclared").toEqual([]);
    // the three phases of the card and the banner each have their state declared (in / out animate, hold sits still)
    for (const c of ["st-bc--in", "st-bc--out", "st-tb--in", "st-tb--out"]) expect(sheetClasses.has(c), c).toBe(true);
  });
});

describe("the card's geometry against the design's own boxes", () => {
  it("the card is 1050 wide at left 48 and keeps ITEM_GAP clear of the box and its lockup, on the side the picture leaves free; the tag stays off the watermark", () => {
    expect(pxOf(".st-bc", "width")).toBe(1050);
    expect(pxOf(".st-bc", "left")).toBe(48);
    const stackBottom = safeAreaOf("top");
    for (const sport of SET_SPORTS) {
      const corner = SET_CORNER[sport];
      const area = safeAreaOf(corner);
      // EXACTLY one ITEM_GAP off the band, never just "at least": a card left at the old 306 / 273 still clears a smaller box and says nothing.
      if (corner === "top") expect(pxOf(".st--top .st-bc", "top"), `${sport}: one gap below the box's band`).toBe(area.y + area.height + ITEM_GAP);
      else expect(1080 - pxOf(".st--bottom .st-bc", "bottom"), `${sport}: one gap above the box's band`).toBe(area.y - ITEM_GAP);
    }
    expect(stackBottom.y).toBeLessThan(safeAreaOf("bottom").y);
    expect(STACK_H, "the stack is the box and its lockup, from the token's four heights").toBe(BOX_RULE_H + 2 * BOX_ROW_H + BOX_DIV_H + LOCKUP_H);
    // A top box's row is the watermark's clearance wide: the tag never reaches the mark.
    expect(1920 - 0 - pxOf(".st--top .st-stack", "max-width")).toBeGreaterThanOrEqual(1920 - WATERMARK_BOX.x + CARD_CLEARANCE_PX);
    // The card and the tag are above the box's own stacking (z-index 3), never under the picture's other items.
    expect(valueOf(".st-bc", "z-index")).toBe("3");
    expect(SET_CSS_TEXT).toContain(".st-stack");
  });
});

void startedLedger;
void setFrame;
