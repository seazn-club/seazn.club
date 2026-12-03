// Groups 1-2 G6 — where a match card may stand, per sport, derived from each design's DECLARED boxes (never typed here): the core's card
// region (`cardRegionFor(design.sceneCardSafeArea)`, and `cardRegionBeside` the banner slot while the scene carousel shares the picture)
// must be clear of the box + lockup the design reserves, of the sponsor slots the carousel keeps, and of the match tag; and a card never
// shares the screen with a slab, the toss or a break item (the core's scene table discards moments in every scene that draws a card).
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CARD_CLEARANCE_PX, CARD_INSET, cardRegionBeside, cardRegionFor, type CanvasBox } from "../../../canvas-geometry";
import { momentsFireIn } from "../../../overlay-scenes";
import { designFor } from "../../index";
import { SET_SPORTS, startedLedger, setFrame } from "../../set/__tests__/_set-frames";
import { SPORTS } from "../../clock-goal/__tests__/_break-frames";
import { SET_CORNER, slabSlotOf, tossBoxOf } from "../../set/set-design";

const HERE = dirname(fileURLToPath(import.meta.url));
/** The 1920 canvas the cards are laid out on (`canvas-geometry.ts`). */
const CANVAS_W = 1920;
const ALL = [...SPORTS, ...SET_SPORTS] as const;
const apart = (a: CanvasBox, b: CanvasBox, gap = 0): boolean =>
  a.x + a.width + gap <= b.x || b.x + b.width + gap <= a.x || a.y + a.height + gap <= b.y || b.y + b.height + gap <= a.y;

describe("the card region, per sport", () => {
  it("exists, stays inside the inset canvas and keeps CARD_CLEARANCE_PX from the reserved box and its lockup", () => {
    let checked = 0;
    for (const sport of ALL) {
      const design = designFor(sport);
      const region = cardRegionFor(design.sceneCardSafeArea);
      expect(region, `${sport}: a region exists, so the core names a card`).not.toBeNull();
      expect(region!.x, sport).toBeGreaterThanOrEqual(CARD_INSET.left);
      expect(region!.x + region!.width, sport).toBeLessThanOrEqual(CANVAS_W - CARD_INSET.right);
      expect(apart(region!, design.sceneCardSafeArea, CARD_CLEARANCE_PX), `${sport}: clear of the box band`).toBe(true);
      expect(apart(region!, design.lockupBox, CARD_CLEARANCE_PX) || design.lockupInsideSafeArea === true, `${sport}: clear of the lockup`).toBe(true);
      checked++;
    }
    expect(checked).toBe(7);
  });

  it("beside the carousel's banner (Starting soon / Reconnecting with a sponsor card): the narrowed region, where it exists, is clear of the banner and inside the region", () => {
    let checked = 0;
    let narrowed = 0;
    for (const sport of ALL) {
      const design = designFor(sport);
      const region = cardRegionFor(design.sceneCardSafeArea)!;
      const beside = cardRegionBeside(region, design.sponsorSlots.banner);
      checked++;
      if (beside === null) continue; // no room beside the banner: the core mounts NO carousel (the card outranks it)
      narrowed++;
      expect(apart(beside, design.sponsorSlots.banner, CARD_CLEARANCE_PX), `${sport}: clear of the banner`).toBe(true);
      expect(beside.x >= region.x && beside.y >= region.y && beside.x + beside.width <= region.x + region.width && beside.y + beside.height <= region.y + region.height, `${sport}: inside the region`).toBe(true);
    }
    expect(checked).toBe(7);
    expect(narrowed, "anti-vacuity: at least one design keeps its carousel beside a card").toBeGreaterThan(0);
  });

  it("the match tag: group 1's rides the bug's row (inside the reserved band); a TOP set box carries it beside the box; a BOTTOM set box STANDS DOWN while a card is up", () => {
    let top = 0;
    let bottom = 0;
    for (const sport of SET_SPORTS) {
      const base = setFrame(startedLedger(sport));
      const frame = (card: "result" | null) => ({ ...base, matchTag: { text: "HAR v RIV", visible: true }, scene: { scene: null, card } as never });
      const draw = (f: ReturnType<typeof frame>) => renderToStaticMarkup(createElement(designFor(sport).Component, { frame: f }));
      expect(draw(frame(null)), `${sport}: positive pair - the tag shows with no card`).toContain('data-testid="ovl-match-tag"');
      const withCard = draw(frame("result"));
      if (SET_CORNER[sport] === "bottom") {
        expect(withCard, `${sport}: the bottom box's tag (top-left, where the region starts) stands down`).not.toContain('data-testid="ovl-match-tag"');
        bottom++;
      } else {
        expect(withCard, `${sport}: the top box's tag sits beside the box, clear of the region below`).toContain('data-testid="ovl-match-tag"');
        const region = cardRegionFor(designFor(sport).sceneCardSafeArea)!;
        expect(region.y, `${sport}: region starts below the stack that carries the tag`).toBeGreaterThanOrEqual(designFor(sport).sceneCardSafeArea.y + designFor(sport).sceneCardSafeArea.height);
        top++;
      }
    }
    expect([top, bottom], "anti-vacuity: both corners exercised").toEqual([2, 2]);
    // Group 1: the tag lives in `.cg-top`, y within the bug's band, which the region keeps CARD_CLEARANCE_PX clear of.
    for (const sport of SPORTS) {
      const d = designFor(sport);
      expect(cardRegionFor(d.sceneCardSafeArea)!.y, sport).toBeGreaterThanOrEqual(d.sceneCardSafeArea.y + d.sceneCardSafeArea.height + CARD_CLEARANCE_PX);
    }
  });

  it("the core's scene table: Final fires no moments (a card alone); Starting soon and Reconnecting DO, so a slab may air over their card - the card sits UNDER the box and the slab (z-index)", () => {
    expect(momentsFireIn("final")).toBe(false);
    expect(momentsFireIn("starting")).toBe(true);
    expect(momentsFireIn("reconnecting")).toBe(true);
    const z = (css: string, selector: string): number => {
      const m = new RegExp(`${selector.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*\\{[^}]*z-index:\\s*(\\d+)`).exec(css.replace(/\/\*[\s\S]*?\*\//g, ""));
      if (m === null) throw new Error(`premise: no z-index for ${selector}`);
      return Number(m[1]);
    };
    const card = z(readFileSync(join(HERE, "../scene-cards.css"), "utf8"), ".gs-scene");
    const bug = z(readFileSync(join(HERE, "../../clock-goal/clock-goal.css"), "utf8"), ".cg-top");
    const box = z(readFileSync(join(HERE, "../../set/set.css"), "utf8"), ".st-stack");
    expect(card).toBeLessThan(bug);
    expect(card).toBeLessThan(box);
    // The slab / toss boxes DO lie inside the set designs' card regions, so the stacking above is load-bearing (anti-vacuity).
    let overlapping = 0;
    for (const sport of SET_SPORTS) {
      const corner = SET_CORNER[sport];
      const region = cardRegionFor(designFor(sport).sceneCardSafeArea)!;
      if (!apart(region, slabSlotOf(corner)) || !apart(region, tossBoxOf(corner))) overlapping++;
    }
    expect(overlapping).toBeGreaterThan(0);
  });
});
