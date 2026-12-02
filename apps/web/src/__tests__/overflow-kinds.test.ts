// The mobile specs' clip scan (e2e/mobile/w6-double-elim.spec.ts `expectWhole`) decides, per overflowing box between the text and <body>, whether it is a
// reachable scroller, the public site's sticky-tab-band edge bleed, or a CLIP. That decision is where a real defect could be excused by mistake (AGENTS rule
// 23: never let an exemption go unchecked), so it is pure (e2e/support/overflow-kinds.ts) and tested here: each kind both ways, the identity of the bleed
// (the box must CONTAIN the band, and spill no more than the band's own margin), and that every box lands in exactly one kind.
import { describe, expect, it } from "vitest";
import { classifyOverflow, type OverflowBox } from "../../e2e/support/overflow-kinds";

const VW = 320;
/** The band's real shape on the public page: a box that holds the sticky -mx-4 band, 16px over, ending at the viewport's edge. */
const BAND_PARENT: OverflowBox = { desc: "band parent", ox: "visible", tabIndex: -1, role: "", name: "", spill: 16, reach: 320, bandBleed: 16 };
const box = (over: Partial<OverflowBox>): OverflowBox => ({ ...BAND_PARENT, desc: "div", ...over });

describe("classifyOverflow", () => {
  it("nothing overflowing -> nothing in any kind (the empty case answers no to every question)", () => {
    expect(classifyOverflow([], VW)).toEqual({ reachable: [], bleeds: [], clipped: [] });
  });

  it("the sticky tab band's parent - visible, a 16px spill equal to the band's own margin, ending at the viewport's edge - is a bleed, not a clip", () => {
    const k = classifyOverflow([BAND_PARENT], VW);
    expect(k.bleeds).toEqual([BAND_PARENT]);
    expect(k.clipped).toEqual([]);
  });

  it("a CARD-INTERNAL 12px spill - no band inside it - is a CLIP, even though it is visible, small and ends inside the viewport (AGENTS rule 23)", () => {
    const internal = box({ desc: "card internal", spill: 12, reach: 300, bandBleed: null });
    const k = classifyOverflow([internal], VW);
    expect(k.clipped).toEqual([internal]);
    expect(k.bleeds).toEqual([]);
    // ... and the same 16px spill and edge reach as the band's own, from a box with no band, is still a clip: the shape alone excuses nothing.
    const lookalike = box({ desc: "lookalike", spill: 16, reach: 320, bandBleed: null });
    expect(classifyOverflow([lookalike], VW).clipped).toEqual([lookalike]);
  });

  it("overflow auto / scroll is a reachable scroller (and never a clip), whatever it spills", () => {
    const a = box({ ox: "auto", spill: 400, reach: 900, bandBleed: null });
    const s = box({ ox: "scroll", spill: 1, reach: 321, bandBleed: null });
    const k = classifyOverflow([a, s], VW);
    expect(k.reachable).toEqual([a, s]);
    expect(k.bleeds).toEqual([]);
    expect(k.clipped).toEqual([]);
  });

  it("overflow hidden / clip is a CLIP even when it holds the band and spills a hair (the case a bleed rule must never excuse)", () => {
    for (const ox of ["hidden", "clip"]) {
      const b = box({ ox, spill: 2, reach: 300 });
      const k = classifyOverflow([b], VW);
      expect(k.clipped, ox).toEqual([b]);
      expect(k.bleeds, ox).toEqual([]);
      expect(k.reachable, ox).toEqual([]);
    }
  });

  it("a band parent spilling MORE than the band's own margin is a clip: the extra came from something else (equal is the limit, one over is not)", () => {
    expect(classifyOverflow([box({ spill: 16, bandBleed: 16 })], VW).bleeds).toHaveLength(1);
    expect(classifyOverflow([box({ spill: 17, bandBleed: 16 })], VW).clipped).toHaveLength(1);
    // the limit is the box's OWN measured band margin, not a typed 16: a 24px band excuses 24 and not 25
    expect(classifyOverflow([box({ spill: 24, bandBleed: 24 })], VW).bleeds).toHaveLength(1);
    expect(classifyOverflow([box({ spill: 25, bandBleed: 24 })], VW).clipped).toHaveLength(1);
  });

  it("a band parent whose spill ends beyond the viewport is a clip: the content is off-screen (320 + 1 is the limit, 322 is over)", () => {
    expect(classifyOverflow([box({ spill: 8, reach: VW + 1 })], VW).bleeds).toHaveLength(1);
    expect(classifyOverflow([box({ spill: 8, reach: VW + 2 })], VW).clipped).toHaveLength(1);
  });

  it("every box lands in exactly one kind, in a mixed chain from the text up to the body (counted: a scan that classified nothing proves nothing)", () => {
    const chain = [
      box({ desc: "scroller", ox: "auto", bandBleed: null }),
      box({ desc: "bleed" }),
      box({ desc: "clip", ox: "hidden" }),
      box({ desc: "far", spill: 40 }),
      box({ desc: "off", reach: 500 }),
      box({ desc: "internal", spill: 12, bandBleed: null }),
    ];
    const k = classifyOverflow(chain, VW);
    expect(chain.length, "premise: six boxes").toBe(6);
    expect(k.reachable.length + k.bleeds.length + k.clipped.length).toBe(chain.length);
    expect(k.reachable.map((b) => b.desc)).toEqual(["scroller"]);
    expect(k.bleeds.map((b) => b.desc)).toEqual(["bleed"]);
    expect(k.clipped.map((b) => b.desc)).toEqual(["clip", "far", "off", "internal"]);
  });
});
