// The moment slot's PLACEMENT and the canvas's card variables, per design (per-sport overlay T1 — was per template).
//
// The bar's half of this file (stream overlay W2, final review finding 1: the slot following the bar's detail band
// through `hasDetailBand`, and `data-band`) left with the bar: the bug has no band, and the slot no longer carries the
// attribute. What remains holds for every design the table hands out: the slot class is the placement the design draws,
// it holds the slab, and the stage writes the design's declared box and its card region onto the canvas.
//
// `environment: "node"`, no jsdom — `renderToStaticMarkup` is this directory's
// precedent for a real, non-mocked render (see overlay-stage-delay.test.tsx).
import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayStage, type OverlayStageProps } from "../overlay-stage";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { cardRegionFor } from "../canvas-geometry";
import { DESIGN_BY_SPORT, LEGACY_BUG_DESIGN, designFor } from "../designs";
import { CRICKET_DESIGN } from "../designs/cricket/cricket-design";
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "../designs/clock-goal/clock-goal-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "../designs/set/set-design";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "../designs/other/other-design";
import type { SportDesign } from "../designs/types";

/** Every sport the design table declares: each is rendered through its own design. */
const SPORTS = Object.keys(DESIGN_BY_SPORT);
import { declaredValue, parseCss, readGlobalsCss } from "@/components/v2/scorepad/v3/__tests__/_globals-css";

const HERE = dirname(fileURLToPath(import.meta.url));
const DICT: Record<string, string> = JSON.parse(
  readFileSync(join(HERE, "../../../dictionaries/en/public.json"), "utf8"),
);

const SIDES: OverlayStageProps["sides"] = [
  { id: "home", name: "Milton Keynes Rovers" },
  { id: "away", name: "Northbridge Athletic" },
];

/** A live football fixture. */
function live(discipline: { side: string; classKey: string }[]): OverlayLiveData {
  return {
    status: "in_play",
    summary: {
      perSide: [
        { entrantId: "home", line: "1" },
        { entrantId: "away", line: "0" },
      ],
      ...(discipline.length > 0 ? { detail: { discipline } } : {}),
    },
    outcome: null,
    lastSeq: 4,
    venueTz: "UTC",
  } as OverlayLiveData;
}

const props = (data: OverlayLiveData): OverlayStageProps => ({
  fixtureId: "f1",
  initial: data,
  realtime: false,
  sportKey: "football",
  sides: SIDES,
  startLabel: null,
  dict: DICT,
  decidedTemplates: decidedOutcomeTemplates((k) => k),
});

// R2007 (spec 2026-10-15 §4.7) — the slab attaches where the scorebug is. The legacy bug's placement is typed from that
// spec (bug → bug), so a design that draws its slab on another placement goes red here. Per-sport overlay T6b (the
// switch): cricket's moment is no slab in a slot — it is the design's own event stage above the strip (mock v4 `.event`),
// `cricket-moment` inside the cricket design's root, carrying the moment's id.
type Placement = { slot: string } | { stage: "cricket-moment" } | { slotClass: string };
const SPEC_PLACEMENT = new Map<SportDesign, Placement>([
  [LEGACY_BUG_DESIGN, { slot: "bug" }],
  [CRICKET_DESIGN, { stage: "cricket-moment" }],
  // Groups 1-2 G4b: the clock-and-goal design's own slot (`.cg-moment-slot`, below the bug and its lockup), one design per sport.
  [CLOCK_GOAL_FOOTBALL, { slotClass: "cg-moment-slot" }],
  [CLOCK_GOAL_HOCKEY, { slotClass: "cg-moment-slot" }],
  [CLOCK_GOAL_ICEHOCKEY, { slotClass: "cg-moment-slot" }],
  // Groups 1-2 G5b: the set design's own slot (`.st-moment-slot`, beside the box in its corner), one design per sport.
  [SET_TENNIS, { slotClass: "st-moment-slot" }],
  [SET_BADMINTON, { slotClass: "st-moment-slot" }],
  [SET_TABLETENNIS, { slotClass: "st-moment-slot" }],
  [SET_VOLLEYBALL, { slotClass: "st-moment-slot" }],
  // Group 3 H6-H8: the other design's own slot (`.ot-moment-slot`, over the box in the bottom-left corner), one design per sport.
  [OTHER_CARROM, { slotClass: "ot-moment-slot" }],
  [OTHER_GENERIC, { slotClass: "ot-moment-slot" }],
  [OTHER_CHESS, { slotClass: "ot-moment-slot" }],
]);
const PINNED: OverlayMoment = { kind: "goal", headline: "GOAL", line: "Milton Keynes Rovers", tone: "led", seq: 9 };

const slotClassOf = (html: string): string | undefined =>
  /data-testid="ovl-moment-slot" class="([^"]*)"/.exec(html)?.[1];

describe("the slot's placement is the design's own", () => {
  it("for every sport, the moment airs where its design places it: the bug's slot (ovl-moment-slot--<placement>, holding the slab) or the design's own stage", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      const design = designFor(sportKey);
      const placement = SPEC_PLACEMENT.get(design);
      expect(placement, `${sportKey}: a design with no typed placement — add it to SPEC_PLACEMENT`).toBeDefined();
      const html = renderToStaticMarkup(
        <OverlayStage {...props(live([]))} sportKey={sportKey} snapshotOnly pinnedMoment={PINNED} />,
      );
      if (placement === undefined) continue;
      if ("slotClass" in placement) {
        expect(slotClassOf(html)?.split(" "), sportKey).toContain(placement.slotClass);
        expect(html, `${sportKey}: the pinned slab renders in the slot`).toMatch(
          /data-testid="ovl-moment-slot"[^>]*>(?:(?!<\/div>).)*data-testid="overlay-moment"/s,
        );
      } else if ("slot" in placement) {
        expect(slotClassOf(html)?.split(" "), sportKey).toContain(`ovl-moment-slot--${placement.slot}`);
        expect(html, `${sportKey}: the pinned slab renders in the slot`).toMatch(
          /data-testid="ovl-moment-slot"[^>]*>(?:(?!<\/div>).)*data-testid="overlay-moment"/s,
        );
      } else {
        expect(html, `${sportKey}: the pinned moment airs on the design's own stage, inside its root`).toMatch(
          new RegExp(`data-testid="cricket-design"[^>]*>.*data-testid="${placement.stage}"[^>]*data-moment="${PINNED.seq}:${PINNED.kind}"`, "s"),
        );
      }
      checked++;
    }
    console.log(`sports checked: ${checked}`);
    expect(checked, "anti-vacuity").toBeGreaterThan(0);
    expect(checked).toBe(SPORTS.length);
  });

  it("no pinned moment and nothing new on the ledger: the slot is empty", () => {
    const html = renderToStaticMarkup(<OverlayStage {...props(live([]))} snapshotOnly />);
    expect(html).not.toContain('data-testid="overlay-moment"');
  });
});

// R2007 step 4.2b (coordinator decision G2) — the stage hands the card layout its box and its region as inline custom
// properties on `.ovl-canvas`. The expected values are the def's own declared box and `cardRegionFor` of it (whose rule is
// pinned with typed numbers in canvas-geometry.test.ts).
describe("the stage writes --ovl-safe-* and --ovl-card-* from the sport's design", () => {
  const canvasStyleOf = (html: string): string =>
    /data-testid="ovl-root"[^>]*style="([^"]*)"/.exec(html)?.[1] ?? "";

  it("for every sport", () => {
    let checked = 0;
    for (const sportKey of SPORTS) {
      const def = designFor(sportKey);
      const style = canvasStyleOf(renderToStaticMarkup(<OverlayStage {...props(live([]))} sportKey={sportKey} />));
      const box = def.sceneCardSafeArea;
      const region = cardRegionFor(box)!;
      const want: Record<string, number> = {
        "--ovl-safe-x": box.x,
        "--ovl-safe-y": box.y,
        "--ovl-safe-w": box.width,
        "--ovl-safe-h": box.height,
        "--ovl-card-x": region.x,
        "--ovl-card-y": region.y,
        "--ovl-card-w": region.width,
        "--ovl-card-h": region.height,
      };
      for (const [prop, px] of Object.entries(want)) expect(style, `${sportKey} ${prop}`).toContain(`${prop}:${px}px`);
      checked++;
    }
    console.log(`sports checked: ${checked}`);
    expect(checked).toBe(SPORTS.length);
    expect(checked).toBeGreaterThan(0);
  });
});

// R2007 steps 7 and 9 (review m1) — the legacy bug's `sceneCardSafeArea` is DECLARED from the bug's CSS layout rule,
// never copied from a measurement. This holds the declaration to the stylesheet it was derived from: move the bug's
// width and the box must move with it. The expected numbers are the CSS custom properties, never a render.
describe("the legacy bug's declared box is the box its CSS lays out", () => {
  const RULES = parseCss(readGlobalsCss());
  const px = (selector: string, prop: string): number => {
    let found: string | undefined;
    for (const r of RULES) if (r.selector === selector && r.conditions.length === 0) found = declaredValue(r, prop) ?? found;
    const m = /^(\d+(?:\.\d+)?)px$/.exec(found ?? "");
    if (!m) throw new Error(`${selector} { ${prop} } is not a px length: ${found}`);
    return Number(m[1]);
  };

  it("the bug: its left, top and width; height = header + two rows + footer (the most any sport shows)", () => {
    const left = px(".ovl-canvas", "--ovl-bug-left");
    const top = px(".ovl-canvas", "--ovl-bug-top");
    const width = px(".ovl-canvas", "--ovl-bug-w");
    const header = px(".ovl-canvas", "--ovl-bug-header-h");
    const row = px(".ovl-canvas", "--ovl-bug-row-h");
    const footer = px(".ovl-canvas", "--ovl-bug-footer-h");
    expect(LEGACY_BUG_DESIGN.sceneCardSafeArea).toEqual({ x: left, y: top, width, height: header + 2 * row + footer });
  });

  it("…and the bug's rules READ those properties, so the box and the paint cannot drift apart", () => {
    const decl = (selector: string, prop: string): string | undefined => {
      let found: string | undefined;
      for (const r of RULES) if (r.selector === selector && r.conditions.length === 0) found = declaredValue(r, prop) ?? found;
      return found;
    };
    expect(decl(".ovl-bug", "left")).toBe("var(--ovl-bug-left)");
    expect(decl(".ovl-bug", "top")).toBe("var(--ovl-bug-top)");
    expect(decl(".ovl-bug", "width")).toBe("var(--ovl-bug-w)");
    expect(decl(".ovl-bug-header", "height")).toBe("var(--ovl-bug-header-h)");
    expect(decl(".ovl-bug-row", "height")).toBe("var(--ovl-bug-row-h)");
    expect(decl(".ovl-bug-footer", "height")).toBe("var(--ovl-bug-footer-h)");
  });
});
