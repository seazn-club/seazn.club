// The mobile specs' clip scan (e2e/mobile/w6-double-elim.spec.ts `expectWhole`) decides, per overflowing box between the text and <body>, whether it is a
// reachable scroller, a harmless edge bleed, or a CLIP. That decision is where a real defect could be excused by mistake, so it is pure
// (e2e/support/overflow-kinds.ts) and tested here: each kind both ways, the boundary of each limit, and that every box lands in exactly one kind.
import { describe, expect, it } from "vitest";
import { EDGE_BLEED_MAX, classifyOverflow, type OverflowBox } from "../../e2e/support/overflow-kinds";

const VW = 320;
const box = (over: Partial<OverflowBox>): OverflowBox => ({ desc: "div", ox: "visible", tabIndex: -1, role: "", name: "", spill: 16, reach: 320, ...over });

describe("classifyOverflow", () => {
  it("nothing overflowing -> nothing in any kind (the empty case answers no to every question)", () => {
    expect(classifyOverflow([], VW)).toEqual({ reachable: [], bleeds: [], clipped: [] });
  });

  it("the sticky tab band's real shape - visible, a 16px spill, ending at the viewport's edge - is a bleed, not a clip", () => {
    const band = box({ desc: "tab-band parent", spill: 16, reach: 320 });
    const k = classifyOverflow([band], VW);
    expect(k.bleeds).toEqual([band]);
    expect(k.clipped).toEqual([]);
  });

  it("overflow auto / scroll is a reachable scroller (and never a clip), whatever it spills", () => {
    const a = box({ ox: "auto", spill: 400, reach: 900 });
    const s = box({ ox: "scroll", spill: 1, reach: 321 });
    const k = classifyOverflow([a, s], VW);
    expect(k.reachable).toEqual([a, s]);
    expect(k.bleeds).toEqual([]);
    expect(k.clipped).toEqual([]);
  });

  it("overflow hidden / clip is a CLIP, even with a tiny spill that ends inside the viewport (the case a bleed rule must never excuse)", () => {
    for (const ox of ["hidden", "clip"]) {
      const b = box({ ox, spill: 2, reach: 300 });
      const k = classifyOverflow([b], VW);
      expect(k.clipped, ox).toEqual([b]);
      expect(k.bleeds, ox).toEqual([]);
      expect(k.reachable, ox).toEqual([]);
    }
  });

  it("a visible spill past the gutter is a clip: 16 is the limit, 17 is over (a wide table spilling out of its card)", () => {
    expect(classifyOverflow([box({ spill: EDGE_BLEED_MAX })], VW).bleeds).toHaveLength(1);
    expect(classifyOverflow([box({ spill: EDGE_BLEED_MAX + 1 })], VW).clipped).toHaveLength(1);
  });

  it("a visible spill that ends beyond the viewport is a clip: the content is off-screen (320 + 1 is the limit, 322 is over)", () => {
    expect(classifyOverflow([box({ spill: 8, reach: VW + 1 })], VW).bleeds).toHaveLength(1);
    expect(classifyOverflow([box({ spill: 8, reach: VW + 2 })], VW).clipped).toHaveLength(1);
  });

  it("every box lands in exactly one kind, in a mixed chain from the text up to the body (counted: a scan that classified nothing proves nothing)", () => {
    const chain = [box({ desc: "scroller", ox: "auto" }), box({ desc: "bleed" }), box({ desc: "clip", ox: "hidden" }), box({ desc: "far", spill: 40 }), box({ desc: "off", reach: 500 })];
    const k = classifyOverflow(chain, VW);
    expect(chain.length, "premise: five boxes").toBe(5);
    expect(k.reachable.length + k.bleeds.length + k.clipped.length).toBe(chain.length);
    expect(k.reachable.map((b) => b.desc)).toEqual(["scroller"]);
    expect(k.bleeds.map((b) => b.desc)).toEqual(["bleed"]);
    expect(k.clipped.map((b) => b.desc)).toEqual(["clip", "far", "off"]);
  });
});
