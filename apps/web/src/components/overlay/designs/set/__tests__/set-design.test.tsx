// Groups 1-2 G5a - what the set designs DECLARE: one memoised design per sport, the kinds each draws, the boxes that keep every item
// clear of the others, and the draw's own shape (a hookless pure function of the frame, one root per corner, reduced motion as one class).
// The contract and sponsor-slot sweeps (`design-contract.test.tsx`, `sponsor-slots.test.ts`) hold the cross-design rules; this holds the
// numbers THIS design chose. Every sport, both corners.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { declaresToss } from "@/lib/overlay-toss";
import { GAME_UNIT_SPORTS } from "@/lib/public-site";
import { builtinModules } from "@seazn/engine/sports";
import { CARD_CLEARANCE_PX } from "../../../canvas-geometry";
import { WATERMARK_BOX } from "../../../core/watermark";
import { frameOf, keyMsg } from "../../__tests__/_frame";
import type { CanvasBox } from "../../../canvas-geometry";
import { SET_BREAK_CARDS } from "../break-cards";
import { SET_CORNER, lockupBoxOf, safeAreaOf, setDesign, slabSlotOf, sponsorSlotsOf, tossBoxOf } from "../set-design";
import { SET_SPORTS } from "./_set-frames";

const apart = (a: CanvasBox, b: CanvasBox, gap = 0): boolean =>
  a.x + a.width + gap <= b.x || b.x + b.width + gap <= a.x || a.y + a.height + gap <= b.y || b.y + b.height + gap <= a.y;
const inCanvas = (b: CanvasBox): boolean => b.x >= 0 && b.y >= 0 && b.x + b.width <= 1920 && b.y + b.height <= 1080;

describe("the set designs' declarations", () => {
  it("one memoised design per sport, covering exactly the sports the engine declares as set sports (count reported)", () => {
    // The set sports, by the ENGINE's own declaration: a sport whose module keeps a set table (`setBased` serve rotation) or tennis's nested kernel.
    const engineSetSports = builtinModules
      .filter((m) => (m as { serveRotation?: unknown }).serveRotation !== undefined || m.key === "tennis")
      .map((m) => m.key)
      .sort();
    expect(engineSetSports, "premise: the engine declares these four").toEqual(["badminton", "tabletennis", "tennis", "volleyball"]);
    expect([...SET_SPORTS].sort()).toEqual(engineSetSports);
    for (const sport of SET_SPORTS) {
      const d = setDesign(sport);
      expect(setDesign(sport), `${sport}: memoised`).toBe(d);
      expect(d.sports).toEqual([sport]);
      expect(d.outcomeMoments, `${sport}: MATCH WON`).toEqual(["matchWon"]);
      expect(d.draws.includes("toss"), `${sport}: toss iff the engine declares one`).toBe(declaresToss(sport));
      expect(d.draws).toEqual(expect.arrayContaining(["moment", "sponsor"]));
      expect(d.breakCards, `${sport}: the break kinds its card draws (G5b: the data file, held to the engine by break-mapping.test.ts)`).toEqual(SET_BREAK_CARDS[sport]);
      expect(d.draws.includes("break-card"), `${sport}: draws the card it declares`).toBe(true);
    }
    expect(SET_SPORTS).toHaveLength(4);
  });

  it("every item keeps clear: the lockup is inside the band, the slab slot, the toss card and every sponsor slot lie outside it, in the canvas, off the watermark", () => {
    let checked = 0;
    for (const sport of SET_SPORTS) {
      const d = setDesign(sport);
      const corner = SET_CORNER[sport];
      const area = d.sceneCardSafeArea;
      expect(area, `${sport}: the declared band`).toEqual(safeAreaOf(corner));
      expect(d.lockupBox, `${sport}: the declared lockup`).toEqual(lockupBoxOf(corner));
      expect(d.lockupInsideSafeArea).toBe(true);
      const items: [string, CanvasBox][] = [
        ["slab slot", slabSlotOf(corner)],
        ["toss card", tossBoxOf(corner)],
        ...Object.entries(d.sponsorSlots).map(([k, b]) => [`sponsor ${k}`, b] as [string, CanvasBox]),
      ];
      for (const [name, box] of items) {
        expect(inCanvas(box), `${sport} ${name}: in the canvas`).toBe(true);
        expect(apart(box, area), `${sport} ${name}: clear of the band`).toBe(true);
        expect(apart(box, WATERMARK_BOX, CARD_CLEARANCE_PX) || name === "slab slot" || name === "toss card", `${sport} ${name}: off the watermark`).toBe(true);
        checked++;
      }
      expect(sponsorSlotsOf(corner), `${sport}: the declared slots`).toEqual(d.sponsorSlots);
    }
    expect(checked).toBe(SET_SPORTS.length * 5);
  });

  it("the two corners are opposite: tennis and table tennis sit low, badminton and volleyball sit high", () => {
    expect(SET_CORNER).toEqual({ tennis: "bottom", tabletennis: "bottom", badminton: "top", volleyball: "top" });
    expect(safeAreaOf("top").y).toBeLessThan(safeAreaOf("bottom").y);
  });
});

describe("what a design draws", () => {
  it("each sport draws one root, tagged with its sport, in its corner; a frozen frame adds exactly one class and no other markup", () => {
    for (const sport of SET_SPORTS) {
      const draw = (reducedMotion: boolean): string => renderToStaticMarkup(createElement(setDesign(sport).Component, { frame: frameOf({ sportKey: sport, reducedMotion }) }));
      const live = draw(false);
      const frozen = draw(true);
      expect(live).toContain(`data-sport="${sport}"`);
      expect(live).toContain(`st--${SET_CORNER[sport]}`);
      expect(live).not.toContain("st-frozen");
      expect(frozen.replace(" st-frozen", ""), `${sport}: the same DOM, one class more`).toBe(live);
    }
  });

  it("is a pure function of the frame (a second call with the same frame draws the same markup) and draws no link, media or handler", () => {
    for (const sport of SET_SPORTS) {
      const frame = frameOf({ sportKey: sport });
      const a = renderToStaticMarkup(createElement(setDesign(sport).Component, { frame }));
      const b = renderToStaticMarkup(createElement(setDesign(sport).Component, { frame }));
      expect(b).toBe(a);
      expect(a).not.toMatch(/<(a|audio|video|iframe)\b|\son[a-z]+=/);
    }
  });

  it("game-unit sports say GAME and the others SET before the first point (the engine's own unit)", () => {
    for (const sport of SET_SPORTS) {
      const html = renderToStaticMarkup(createElement(setDesign(sport).Component, { frame: frameOf({ sportKey: sport, msg: keyMsg }) }));
      expect(html, sport).toContain(GAME_UNIT_SPORTS.has(sport) ? "overlay.header.game" : "overlay.header.set");
    }
  });
});
