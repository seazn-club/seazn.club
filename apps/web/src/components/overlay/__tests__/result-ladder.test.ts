// Owner ruling (1), 2026-10-19, relayed by the coordinator (PR #982 review round 1, item 2's residual): the Result
// card's headline is a MEASURED ladder — the full result sentence, then the same sentence with the winner's short code,
// then that short sentence at the compact headline size, then the highlights give way. Each rung is taken only when the
// one before it does not fit on ONE line.
//
// This file holds the arithmetic (`pickResultRung`) and the rung texts (`resultLadderTexts`). The measurement itself —
// a probe's natural width against the card's content width — needs a browser; gallery check 4c drives it through the
// real result producer in every locale.
import { describe, expect, it } from "vitest";
import { layoutWidthOf, pickResultRung, RESULT_RUNG_NAMES, resultLadderTexts, transformScale } from "../result-ladder";

describe("pickResultRung — the first rung whose one line fits, else the highlights give way", () => {
  // [full, short, compact] natural widths against 1004 px of content width (the 1100 px card less its 48 px pads).
  const AVAILABLE = 1004;
  const cases: { name: string; widths: [number, number, number]; want: 0 | 1 | 2 | 3 }[] = [
    { name: "the full sentence fits", widths: [900, 400, 300], want: 0 },
    { name: "exactly the width fits (a line of 1004 px in 1004 px does not wrap)", widths: [1004, 400, 300], want: 0 },
    { name: "full one px over: the short sentence", widths: [1005, 400, 300], want: 1 },
    { name: "short at exactly the width", widths: [2000, 1004, 753], want: 1 },
    { name: "short over, compact fits", widths: [2000, 1190, 893], want: 2 },
    { name: "compact at exactly the width", widths: [2000, 1339, 1004], want: 2 },
    { name: "nothing fits on one line: the highlights give way", widths: [2600, 1500, 1125], want: 3 },
    // The ladder reads the rungs in order: a later rung that would fit never jumps the queue past one that does.
    { name: "full fits even though short would too", widths: [1000, 10, 10], want: 0 },
  ];
  it.each(cases)("$name", ({ widths, want }) => {
    expect(pickResultRung(widths, AVAILABLE)).toBe(want);
  });

  it("anti-vacuity: every rung is reached by some case (4 rungs, each at least once)", () => {
    const reached = new Set(cases.map((c) => pickResultRung(c.widths, AVAILABLE)));
    expect([...reached].sort()).toEqual([0, 1, 2, 3]);
    expect(RESULT_RUNG_NAMES).toEqual(["full", "short", "compact", "yield"]);
  });

  it("refuses an unmeasured card or probe by name — a 0 or NaN would otherwise read as 'nothing fits'", () => {
    expect(() => pickResultRung([100, 100, 100], 0)).toThrow(/available/);
    expect(() => pickResultRung([100, 100, 100], Number.NaN)).toThrow(/available/);
    expect(() => pickResultRung([Number.NaN, 100, 100], 1004)).toThrow(/width/);
    expect(() => pickResultRung([100, Number.POSITIVE_INFINITY, 100], 1004)).toThrow(/width/);
  });
});

describe("resultLadderTexts — the full sentence, then the short one twice (the compact rung is a SIZE, not new words)", () => {
  it("a decided result: [result, short, short]", () => {
    expect(resultLadderTexts("Milton Keynes Rovers won by 44 runs", "MIL won by 44 runs")).toEqual([
      "Milton Keynes Rovers won by 44 runs",
      "MIL won by 44 runs",
      "MIL won by 44 runs",
    ]);
  });

  it("no short form (a void with no verdict, the ended fallback): the full text on every rung", () => {
    expect(resultLadderTexts("Match ended", undefined)).toEqual(["Match ended", "Match ended", "Match ended"]);
  });
});

// Gallery check 4c, red on CI's Linux fonts (run 46653353630): the nl "decided by the organiser" short sentence is 1436.61 px
// in a 1440 px headline room — one line — and the ladder took the compact rung. The probes were read as 1496.47 px: the cricket
// plate (`.cx-sn`) enters with `scale(0.96) -> none` (`cx-card-in`, 0.4 s), the hook measures at the animation's first frame, and
// `probeLayoutWidth` divided the probe's painted width by the PLATE's painted/layout ratio — which carries that animation —
// though the probes sit OUTSIDE the plate and are never scaled by it: 4.17 % too wide, and a transform does not move a box, so no
// ResizeObserver ever asked again. It is a product bug on every platform (a headline within 4 % of the room stepped down for
// good); only Linux's widths put a real sentence in that band.
describe("layoutWidthOf — the probe's natural width in layout px, whatever the plate is animating", () => {
  const CARD_LAYOUT = 1536; // the plate's `width`
  // The browser's numbers for a world we build: a preview scaled by `preview`, a plate whose entry animation is at `entry`.
  const read = (probeLayout: number, preview: number, entry: number) => ({
    probePainted: probeLayout * preview, // outside the plate: the preview's scale alone
    cardPainted: CARD_LAYOUT * preview * entry, // the plate: the preview's scale, times its own animation
    cardLayout: CARD_LAYOUT,
    cardOwnScale: entry,
  });

  it("recovers the layout width at every preview scale and every point of the plate's entry animation (counted)", () => {
    let checked = 0;
    for (const preview of [1, 0.5, 844 / 1920, 390 / 1920]) {
      for (const entry of [0.96, 0.97, 0.99, 1]) {
        for (const probeLayout of [1000, 1436.61, 1440, 1496.47]) {
          const { probePainted, cardPainted, cardLayout, cardOwnScale } = read(probeLayout, preview, entry);
          expect(layoutWidthOf(probePainted, cardPainted, cardLayout, cardOwnScale), `preview ${preview}, entry ${entry}, probe ${probeLayout}`).toBeCloseTo(probeLayout, 6);
          checked++;
        }
      }
    }
    expect(checked, "anti-vacuity").toBe(4 * 4 * 4);
  });

  it("the CI case: 1436.61 px probe, a 1440 px room, the plate at the first frame of its entry — the short rung fits", () => {
    const { probePainted, cardPainted, cardLayout, cardOwnScale } = read(1436.61, 0.5, 0.96);
    const width = layoutWidthOf(probePainted, cardPainted, cardLayout, cardOwnScale);
    expect(pickResultRung([2900, width, width * 0.75], 1440), "the short sentence, not the compact one").toBe(1);
  });
});

describe("transformScale — a computed `transform`'s scale, 1 when there is none", () => {
  it.each([
    ["none", 1],
    ["matrix(0.96, 0, 0, 0.96, 0, 38.4)", 0.96],
    ["matrix(1, 0, 0, 1, 0, 40)", 1],
    ["matrix(0.5, 0, 0, 0.5, 12, 6)", 0.5],
    ["matrix3d(0.97, 0, 0, 0, 0, 0.97, 0, 0, 0, 0, 1, 0, 0, 24, 0, 1)", 0.97],
  ])("%s -> %d", (css, want) => {
    expect(transformScale(css)).toBeCloseTo(want, 9);
  });

  it("a transform it cannot read counts as no scale (1), and never as 0 or NaN — which would blow every width up", () => {
    for (const css of ["", "garbage", "matrix(", "matrix(a, b, c, d, e, f)", "matrix(0, 0, 0, 0, 0, 0)"]) {
      expect(transformScale(css), css).toBe(1);
    }
  });
});
