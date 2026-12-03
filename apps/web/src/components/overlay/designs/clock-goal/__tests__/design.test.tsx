// Groups 1-2 G4a (review m2): the clock-and-goal design's two non-bug draws - the title sponsor's "presented by" lockup under the bug
// and a break sponsor's card in its declared slot - each drawn for every clock-and-goal sport, read back through the design's own
// declarations (the boxes it publishes) and the sponsor components' own markup. The positive pair of each row is its absence.
import { describe, expect, it } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import { SPONSOR_TIERS } from "@/lib/sponsor-tiers";
import { frameOf, SPONSOR_STYLES } from "../../__tests__/_frame";
import { sponsorFrameFor } from "../../__tests__/_samples";
import type { OverlayFrame } from "../../types";
import { CLOCK_GOAL_BREAK_CARDS } from "../break-cards";
import { LOCKUP_BOX, clockGoalDesign, type ClockGoalSport } from "../clock-goal-design";
import { msgOf } from "./_group1-frames";

const SPORTS = Object.keys(CLOCK_GOAL_BREAK_CARDS) as ClockGoalSport[];
const draw = (sport: ClockGoalSport, frame: OverlayFrame): string => renderToStaticMarkup(createElement(clockGoalDesign(sport).Component, { frame: { ...frame, sportKey: sport } }));
/** The markup's own escaping of a text node (a card name may carry `&`). */
const esc = (t: string): string => t.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&#x27;");
const TITLE = { ...GALLERY_SPONSOR_CARDS[0]!, tier: SPONSOR_TIERS[0] };

describe("the title sponsor's lockup (R10): always on while a title sponsor exists, in the box the design declares", () => {
  it("every sport: drawn in lockupBox with the sponsor's name and the dictionary's own 'presented by'; absent with no title sponsor; still there while a break card airs", () => {
    let checked = 0;
    for (const sport of SPORTS) {
      const design = clockGoalDesign(sport);
      const msg = msgOf("en");
      const withTitle = draw(sport, frameOf({ msg, titleSponsor: TITLE }));
      expect(withTitle, `${sport}: the lockup slot`).toContain('data-testid="ovl-lockup-slot"');
      expect(withTitle, `${sport}: the sponsor's lockup`).toContain('data-testid="ovl-title-lockup"');
      expect(withTitle, `${sport}: the sponsor's name`).toContain(esc(TITLE.name));
      expect(withTitle, `${sport}: the dictionary's own words`).toContain(msg("overlay.sponsor.presentedBy"));
      const { x, y, width, height } = design.lockupBox;
      // React writes a numeric 0 as `0` and any other length in px.
      const len = (n: number): string => (n === 0 ? "0" : `${n}px`);
      expect(withTitle, `${sport}: placed in the declared box`).toContain(`style="left:${len(x)};top:${len(y)};width:${len(width)};height:${len(height)}"`);
      expect(design.lockupBox, `${sport}: the box is the design's export`).toEqual(LOCKUP_BOX);
      // The empty case: no title sponsor, no lockup.
      const without = draw(sport, frameOf({ msg, titleSponsor: null }));
      expect(without, `${sport}: no title sponsor`).not.toContain("ovl-lockup-slot");
      expect(without, `${sport}: no title sponsor`).not.toContain("ovl-title-lockup");
      // The lockup is not an airing: a break sponsor's card on air leaves it up.
      const during = draw(sport, { ...sponsorFrameFor("banner"), titleSponsor: TITLE, msg });
      expect(during, `${sport}: the lockup stays up while a card airs`).toContain('data-testid="ovl-lockup-slot"');
      expect(during, `${sport}: ... and the card airs`).toContain('data-testid="ovl-sponsor-slot"');
      checked++;
    }
    expect(checked, "sports").toBe(SPORTS.length);
  });
});

describe("a break sponsor's card (R4 S7): in the slot declared for its look, only while a sponsor is on air", () => {
  it("every sport x every look the planner can air: the slot carries the look and the box's variables; nothing on air, or a moment on air, draws no sponsor slot", () => {
    expect(SPONSOR_STYLES.length, "anti-vacuity: looks").toBeGreaterThan(1);
    let checked = 0;
    for (const sport of SPORTS) {
      const design = clockGoalDesign(sport);
      for (const style of SPONSOR_STYLES) {
        const html = draw(sport, sponsorFrameFor(style));
        const box = design.sponsorSlots[style];
        expect(html, `${sport}/${style}: the slot`).toContain(`data-testid="ovl-sponsor-slot" data-slot="${style}"`);
        for (const [name, value] of [["x", box.x], ["y", box.y], ["w", box.width], ["h", box.height]] as const) {
          expect(html, `${sport}/${style}: --ovl-sponsor-${name}`).toContain(`--ovl-sponsor-${name}:${value}px`);
        }
        expect(html, `${sport}/${style}: the card inside the slot`).toContain(esc(GALLERY_SPONSOR_CARDS[0]!.name));
        checked++;
      }
      const idle = draw(sport, frameOf({ msg: msgOf("en") }));
      expect(idle, `${sport}: idle`).not.toContain("ovl-sponsor-slot");
      const moment = draw(sport, frameOf({ msg: msgOf("en"), onAir: { kind: "moment", moment: { seq: 41, kind: "football.goal", headline: "GOAL", tone: "led" } } }));
      expect(moment, `${sport}: a moment on air draws no sponsor slot`).not.toContain("ovl-sponsor-slot");
    }
    expect(checked, "sports x looks").toBe(SPORTS.length * SPONSOR_STYLES.length);
  });
});
