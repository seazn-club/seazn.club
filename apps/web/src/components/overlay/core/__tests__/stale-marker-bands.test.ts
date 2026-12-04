// G10 review I-1 / I-2 (2026-12-03): the stale marker must NEVER cover an item on air. The first build hung the marker below the
// design's panel, which is exactly where the scene carousel's banner (Reconnecting with ticked sponsors) and the slab's slot
// (a goal arriving as the score recovers) sit: the opaque pill painted over both. The marker now takes the height that keeps clear
// of every band the screen can paint into (`staleMarkerBandsOf`: panel, lockup, the three sponsor slots, the design's `airBands`,
// the watermark).
//
// Two halves, because a declared band is only as good as the stylesheet it describes:
//   1. the OVERLAP SWEEP: for every sport key x both hosts that keep video (phone, browser), the marker's box touches none of the
//      design's bands - counted, and zero checked is a failure;
//   2. the TEETH: every `airBands` figure a design declares CONTAINS the box its stylesheet paints (the declared band may be the
//      bound of a content-sized item, never smaller than what the sheet pins), read from the sheet the page loads - never from a
//      number typed beside it.
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { declaredValue, parseCss, type CssRule } from "@/components/v2/scorepad/v3/__tests__/_globals-css";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN } from "../../designs";
import { CARD_INSET, STALE_MARKER_GAP_PX, STALE_MARKER_SIZE, staleMarkerBoxFor, type CanvasBox } from "../../canvas-geometry";
import { OVERLAY_SPORT_KEYS } from "../../overlay-tokens";
import { staleMarkerBandsOf } from "../stale-marker";
import { WATERMARK_BOX } from "../watermark";
import type { OverlayHost } from "../../live/overlay-live-transport";

const HERE = dirname(fileURLToPath(import.meta.url));
const OVERLAY = join(HERE, "../..");
const sheet = (path: string): readonly CssRule[] => parseCss(readFileSync(join(OVERLAY, path), "utf8"));
const GLOBALS = parseCss(readFileSync(join(OVERLAY, "../../app/globals.css"), "utf8"));
const CLOCK_GOAL = sheet("designs/clock-goal/clock-goal.css");
const SET = sheet("designs/set/set.css");
const SET_CARDS = sheet("designs/set/set-cards.css");
const CRICKET = sheet("designs/cricket/cricket.css");

/** What the sheet declares for `prop` on exactly `selector` (later rules win); a missing or non-px value is a thrown premise. */
function declaredPadding(rules: readonly CssRule[], selector: string): string | undefined {
  let found: string | undefined;
  for (const r of rules) if (r.selector === selector) found = declaredValue(r, "padding") ?? found;
  return found;
}
function px(rules: readonly CssRule[], selector: string, prop: string): number {
  let found: string | undefined;
  for (const r of rules) if (r.selector === selector) found = declaredValue(r, prop) ?? found;
  // `padding: 9px 24px ...` reads as its first value (the top); a bare `0` is 0.
  const first = prop.startsWith("padding-") ? declaredPadding(rules, selector) : found;
  const m = first === undefined ? null : first === "0" ? [first, "0"] : /^(-?\d+(?:\.\d+)?)px/.exec(first);
  if (m === null) throw new Error(`premise: ${selector} { ${prop} } is a px value (got ${String(found)})`);
  return Number(m[1]);
}
const OVERLAPS = (a: CanvasBox, b: CanvasBox): boolean => a.x < b.x + b.width && b.x < a.x + a.width && a.y < b.y + b.height && b.y < a.y + a.height;
const CONTAINS = (outer: CanvasBox, inner: CanvasBox): boolean =>
  outer.x <= inner.x && outer.y <= inner.y && outer.x + outer.width >= inner.x + inner.width && outer.y + outer.height >= inner.y + inner.height;
const HOSTS: readonly OverlayHost[] = ["phone", "browser"];

describe("the marker never covers a band the screen paints into (11 sport keys x 2 hosts)", () => {
  it("clears the panel, the lockup, every sponsor slot, every declared air band and the watermark, inside the inset canvas", () => {
    const keys = Object.keys(DESIGN_BY_SPORT);
    expect(keys.length, "the table holds every sport the overlay knows").toBe(OVERLAY_SPORT_KEYS.length);
    expect(keys.length).toBeGreaterThanOrEqual(11);
    let checked = 0;
    let bandChecks = 0;
    for (const sport of keys) {
      const design = DESIGN_BY_SPORT[sport]!;
      for (const host of HOSTS) {
        const box = staleMarkerBoxFor(staleMarkerBandsOf(design));
        const name = `${sport}/${host}`;
        const named: [string, CanvasBox][] = [
          ["panel", design.sceneCardSafeArea],
          ["lockup", design.lockupBox],
          ["banner slot", design.sponsorSlots.banner],
          ["lower-third slot", design.sponsorSlots.lower_third],
          ["chip slot", design.sponsorSlots.chip],
          ["watermark", WATERMARK_BOX],
          ...design.airBands.map((b, i): [string, CanvasBox] => [`air band ${i}`, b]),
        ];
        expect(design.airBands.length, `${name}: the design declares where it airs slabs and cards`).toBeGreaterThanOrEqual(2);
        for (const [what, band] of named) {
          expect(OVERLAPS(box, band), `${name}: the marker (${JSON.stringify(box)}) must not touch the ${what} (${JSON.stringify(band)})`).toBe(false);
          bandChecks++;
        }
        expect(box.x, `${name}: inside the inset (left)`).toBeGreaterThanOrEqual(CARD_INSET.left);
        expect(box.x + box.width, `${name}: inside the inset (right)`).toBeLessThanOrEqual(1920 - CARD_INSET.right);
        expect(box.y, `${name}: inside the inset (top)`).toBeGreaterThanOrEqual(CARD_INSET.top);
        expect(box.y + box.height, `${name}: inside the inset (bottom)`).toBeLessThanOrEqual(1080 - CARD_INSET.bottom);
        expect(box.width).toBe(STALE_MARKER_SIZE.width);
        expect(box.height).toBe(STALE_MARKER_SIZE.height);
        checked++;
      }
    }
    expect(checked, "sport keys x hosts").toBe(keys.length * HOSTS.length);
    expect(bandChecks, "every design reported at least panel + lockup + 3 slots + watermark + 2 air bands").toBeGreaterThanOrEqual(checked * 8);
  });

  it("keeps the declared air from each band (a sliver beside a banner is still a cover)", () => {
    const g = STALE_MARKER_GAP_PX;
    let checked = 0;
    for (const sport of Object.keys(DESIGN_BY_SPORT)) {
      const design = DESIGN_BY_SPORT[sport]!;
      const box = staleMarkerBoxFor(staleMarkerBandsOf(design));
      for (const band of staleMarkerBandsOf(design)) {
        const outset = { x: band.x - g, y: band.y - g, width: band.width + 2 * g, height: band.height + 2 * g };
        expect(OVERLAPS(box, outset), `${sport}: ${JSON.stringify(box)} within ${g}px of ${JSON.stringify(band)}`).toBe(false);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(Object.keys(DESIGN_BY_SPORT).length * 7);
  });

  it("each design's marker lands where the design's own items are not: pinned values, one per design family", () => {
    // The expected heights come from the families' own declarations, worked by hand: the inset floor is 1080 - 72 - 56 = 952.
    const at = (sport: string): CanvasBox => staleMarkerBoxFor(staleMarkerBandsOf(DESIGN_BY_SPORT[sport]!));
    expect(at("football").y, "clock-goal: the panel and every item hang from the top, the floor is free").toBe(952);
    expect(at("hockey").y).toBe(952);
    expect(at("icehockey").y).toBe(952);
    expect(at("badminton").y, "set, top corner: the floor").toBe(952);
    expect(at("volleyball").y).toBe(952);
    // Bottom-corner set designs: the stack fills the floor; the marker goes UNDER the match tag (36 + 9 + 48 + 36 + 9 = 138, plus the gap).
    expect(at("tennis").y).toBe(36 + 9 + 48 + 36 + 9 + STALE_MARKER_GAP_PX);
    expect(at("tabletennis").y).toBe(36 + 9 + 48 + 36 + 9 + STALE_MARKER_GAP_PX);
    // Cricket: the strip fills the floor; the marker goes under the match tag (bottom edge 81.6, plus the gap).
    expect(at("cricket").y).toBe(81.6 + STALE_MARKER_GAP_PX);
    // The legacy bug's sports: the floor, 22 px under the lower third / lockup (930).
    const legacySports = Object.keys(DESIGN_BY_SPORT).filter((s) => DESIGN_BY_SPORT[s] === LEGACY_BUG_DESIGN);
    expect(legacySports.length, "the legacy bug still draws some sports").toBeGreaterThanOrEqual(1);
    for (const s of legacySports) expect(at(s).y, `${s}: legacy`).toBe(952);
  });

  it("the bands the core hands the marker are exactly: panel, lockup, the three slots, the design's air bands, the watermark - and each one moves the marker", () => {
    let checked = 0;
    for (const sport of Object.keys(DESIGN_BY_SPORT)) {
      const design = DESIGN_BY_SPORT[sport]!;
      const bands = staleMarkerBandsOf(design);
      expect(bands.length, `${sport}: count`).toBe(2 + 3 + design.airBands.length + 1);
      for (const want of [design.sceneCardSafeArea, design.lockupBox, ...Object.values(design.sponsorSlots), ...design.airBands, WATERMARK_BOX]) {
        expect(bands, `${sport}: carries ${JSON.stringify(want)}`).toContainEqual(want);
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(Object.keys(DESIGN_BY_SPORT).length * 7);
    // The differential: on a design whose ONLY item on the floor is one declared band, each band class, alone, pushes the marker off the floor.
    const floor = 1080 - CARD_INSET.bottom - STALE_MARKER_SIZE.height;
    const onFloor: CanvasBox = { x: 0, y: floor - 8, width: 1920, height: 80 };
    const base = DESIGN_BY_SPORT.football!;
    const variants = {
      "the panel": { ...base, sceneCardSafeArea: onFloor },
      "the lockup": { ...base, lockupBox: onFloor },
      "the banner slot": { ...base, sponsorSlots: { ...base.sponsorSlots, banner: onFloor } },
      "the lower-third slot": { ...base, sponsorSlots: { ...base.sponsorSlots, lower_third: onFloor } },
      "the chip slot": { ...base, sponsorSlots: { ...base.sponsorSlots, chip: onFloor } },
      "an air band": { ...base, airBands: [...base.airBands, onFloor] },
    };
    expect(staleMarkerBoxFor(staleMarkerBandsOf(base)).y, "premise: the unmoved design sits on the floor").toBe(floor);
    for (const [what, design] of Object.entries(variants)) {
      const box = staleMarkerBoxFor(staleMarkerBandsOf(design));
      expect(box.y, `${what} on the floor moves the marker off it`).not.toBe(floor);
      expect(OVERLAPS(box, onFloor), `${what}: and not onto it`).toBe(false);
      checked++;
    }
    // The watermark is the core's own band: a marker may not reach the top-right (only a wide band-free canvas could put it there).
    expect(OVERLAPS(staleMarkerBoxFor(staleMarkerBandsOf(base)), WATERMARK_BOX)).toBe(false);
  });

  it("the fallback is the inset floor when NOTHING is free, and the sweep above would refuse such a design", () => {
    const everything: CanvasBox = { x: 0, y: 0, width: 1920, height: 1080 };
    expect(staleMarkerBoxFor([everything])).toEqual({ x: CARD_INSET.left, y: 1080 - CARD_INSET.bottom - STALE_MARKER_SIZE.height, ...STALE_MARKER_SIZE });
    expect(OVERLAPS(staleMarkerBoxFor([everything]), everything), "a refused design: the fallback overlaps its band").toBe(true);
  });

  it("with only a bottom band the marker goes to the top, with only a top band to the bottom (two-case differential)", () => {
    const bottomBand: CanvasBox = { x: 0, y: 936, width: 1920, height: 144 };
    const topBand: CanvasBox = { x: 0, y: 0, width: 1920, height: 200 };
    expect(staleMarkerBoxFor([bottomBand]).y).toBe(CARD_INSET.top);
    expect(staleMarkerBoxFor([topBand]).y).toBe(1080 - CARD_INSET.bottom - STALE_MARKER_SIZE.height);
  });
});

describe("the declared air bands contain what the stylesheets paint", () => {
  const bandsOf = (sport: string): readonly CanvasBox[] => DESIGN_BY_SPORT[sport]!.airBands;
  const some = (sport: string, rect: CanvasBox): boolean => bandsOf(sport).some((b) => CONTAINS(b, rect));

  it("clock-goal (football, hockey, icehockey): the slab slot, the break card, the title banner, the state column", () => {
    const slab: CanvasBox = {
      x: px(CLOCK_GOAL, ".cg-moment-slot", "left"),
      y: px(CLOCK_GOAL, ".cg-moment-slot", "top"),
      width: px(CLOCK_GOAL, ".cg-moment-slot", "width"),
      height: px(CLOCK_GOAL, ".cg-moment-slot", "height"),
    };
    const card: CanvasBox = { x: px(CLOCK_GOAL, ".cg-bc", "left"), y: px(CLOCK_GOAL, ".cg-bc", "top"), width: px(CLOCK_GOAL, ".cg-bc", "width"), height: 1 };
    const title: CanvasBox = { x: px(CLOCK_GOAL, ".cg-tb", "left"), y: px(CLOCK_GOAL, ".cg-tb", "top"), width: px(CLOCK_GOAL, ".cg-tb", "max-width"), height: 1 };
    const under: CanvasBox = { x: px(CLOCK_GOAL, ".cg-under", "left"), y: px(CLOCK_GOAL, ".cg-under", "top"), width: 1, height: 1 };
    let checked = 0;
    for (const sport of ["football", "hockey", "icehockey"]) {
      for (const [what, rect] of [["slab slot", slab], ["break card", card], ["title banner", title], ["state column", under]] as const) {
        expect(some(sport, rect), `${sport}: an air band contains the ${what} ${JSON.stringify(rect)}`).toBe(true);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });

  it("set (tennis, tabletennis, badminton, volleyball): the slab slot, the break card, the title banner, the toss card, the tag", () => {
    let checked = 0;
    for (const [sport, corner] of [["tennis", "bottom"], ["tabletennis", "bottom"], ["badminton", "top"], ["volleyball", "top"]] as const) {
      const slab: CanvasBox = {
        x: px(SET, ".st-moment-slot", "left"),
        y: px(SET, `.st--${corner} .st-moment-slot`, "top"),
        width: px(SET, ".st-moment-slot", "width"),
        height: px(SET, ".st-moment-slot", "height"),
      };
      // A break card grows away from the stack: down from its `top` on a top corner, up from its `bottom` on a bottom one (one `ITEM_GAP` off the stack). Its first row is the 1px edge at the origin.
      const cardEdge = corner === "top" ? px(SET_CARDS, ".st--top .st-bc", "top") : 1080 - px(SET_CARDS, ".st--bottom .st-bc", "bottom") - 1;
      const card: CanvasBox = { x: px(SET_CARDS, ".st-bc", "left"), y: cardEdge, width: px(SET_CARDS, ".st-bc", "width"), height: 1 };
      const title: CanvasBox = { x: px(SET_CARDS, ".st-tb", "left"), y: cardEdge, width: px(SET_CARDS, ".st-tb", "max-width"), height: 1 };
      const rects: [string, CanvasBox][] = [["slab slot", slab], ["break card", card], ["title banner", title]];
      if (sport === "tennis") {
        rects.push(["toss card", { x: px(SET, ".st-toss", "left"), y: px(SET, `.st--${corner} .st-toss`, "top"), width: px(SET, ".st-toss", "max-width"), height: px(SET, ".st-toss", "height") }]);
      }
      if (corner === "bottom") {
        const sides = px(SET_CARDS, ".st-mt-sides", "line-height");
        const label = px(SET_CARDS, ".st-mt-label", "line-height");
        const pad = px(SET_CARDS, ".st-mt", "padding-top");
        rects.push(["match tag", { x: px(SET_CARDS, ".st--bottom > .st-mt", "left"), y: px(SET_CARDS, ".st--bottom > .st-mt", "top"), width: px(SET_CARDS, ".st-mt", "max-width"), height: 2 * pad + sides + label }]);
      }
      for (const [what, rect] of rects) {
        expect(some(sport, rect), `${sport}: an air band contains the ${what} ${JSON.stringify(rect)}`).toBe(true);
        checked++;
      }
    }
    expect(checked, "4 sports x (3 + tennis' toss + 2 bottom tags)").toBe(4 * 3 + 1 + 2);
  });

  it("cricket: the match tag and the event layer (word, dismissal and the over / batter / innings / toss cards)", () => {
    const tag: CanvasBox = { x: px(CRICKET, ".cx-tag", "left"), y: px(CRICKET, ".cx-tag", "top"), width: px(CRICKET, ".cx-tag", "max-width"), height: 1 };
    const event: CanvasBox = {
      x: 0,
      y: 1080 - px(CRICKET, ".cx-event", "bottom") - px(CRICKET, ".cx-event", "height"),
      width: 1920,
      height: px(CRICKET, ".cx-event", "height"),
    };
    // The cards (left 48, bottom 192) sit inside the event layer: their bottom edge is above the event layer's.
    const cardEdge: CanvasBox = { x: px(CRICKET, ".cx-card", "left"), y: 1080 - px(CRICKET, ".cx-card", "bottom") - 1, width: 1, height: 1 };
    expect(some("cricket", tag), "the match tag").toBe(true);
    expect(some("cricket", event), "the event layer").toBe(true);
    expect(some("cricket", cardEdge), "the cards' foot").toBe(true);
  });

  it("legacy bug (the sports with no design of their own): the slab slot right of the bug, the toss card centred", () => {
    const left = px(GLOBALS, ".ovl-canvas", "--ovl-bug-left");
    const top = px(GLOBALS, ".ovl-canvas", "--ovl-bug-top");
    const w = px(GLOBALS, ".ovl-canvas", "--ovl-bug-w");
    const header = px(GLOBALS, ".ovl-canvas", "--ovl-bug-header-h");
    const slab: CanvasBox = { x: left + w, y: top + header, width: 1920 - (left + w), height: px(GLOBALS, ".ovl-moment-slot--bug", "height") };
    const tossW = px(GLOBALS, ".ovl-toss-card", "max-width");
    const toss: CanvasBox = { x: (1920 - tossW) / 2, y: 0.42 * 1080, width: tossW, height: 1 };
    expect(bandsOf("football").length).toBeGreaterThan(0);
    expect(LEGACY_BUG_DESIGN.airBands.some((b) => CONTAINS(b, slab)), "the slab slot").toBe(true);
    expect(LEGACY_BUG_DESIGN.airBands.some((b) => CONTAINS(b, toss)), "the toss card's centre line").toBe(true);
  });
});
