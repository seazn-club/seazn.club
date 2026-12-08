// W6 app PR B, Task 16 fix wave A2 (ledger T74): /present is a kiosk - nobody scrolls it - and its double-elimination slide is wider than the slide at every width
// below a 1440 screen (k=3: 1392px; the RESET column is the last), so the reset column fell off the right edge at 1280 and the grand final too at 768. The slide now
// SCALES to the width it has, and never beyond 1 (a tree that fits is not enlarged). Node env (no DOM): the pure rule is held on hand-built numbers, the markup
// contract on the server render; the browser half (the measure, the tile fully inside the screen at 320 / 768 / 1280) is the screen batch and the e2e measure.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FitToWidth, fitScale, measureBox, measureFit, measureScale, type NarrowFit } from "@/components/v2/fit-to-width";

describe("fitScale: the scale at which a tree of one width fits a box of another", () => {
  it("a tree that is wider than the box shrinks to exactly fit; one that fits is left at 1", () => {
    expect(fitScale(1152, 1392)).toBeCloseTo(1152 / 1392, 10);
    expect(fitScale(696, 1392), "half the width, half the size").toBe(0.5);
    expect(fitScale(1392, 1392), "an exact fit is not shrunk").toBe(1);
    expect(fitScale(1920, 1392), "a roomy box does not enlarge the tree").toBe(1);
  });

  it("a box with no measure yet (0, NaN, negative) or a tree with no width answers 1: never a 0 or NaN scale that would hide the slide", () => {
    for (const bad of [0, -5, Number.NaN]) expect(fitScale(bad, 1392), `box ${bad}`).toBe(1);
    expect(fitScale(1000, 0), "a tree of no width").toBe(1);
    expect(fitScale(1000, Number.NaN)).toBe(1);
  });
});

// Fix round 1 (the one mutant the review left alive: `fitScale(width, width)` in the measure - every host asked for scale 1, the markup tests above stayed green, and only the browser could
// tell). The measure is now a pure function of the host's own width, so the node-only suite holds it.
describe("measureScale: the scale a MEASURED host asks for", () => {
  it("reads the host's width, not the tree's: a 696px host holds a 1392px tree at one half", () => {
    expect(measureScale({ clientWidth: 696 }, 1392)).toBe(0.5);
    expect(measureScale({ clientWidth: 1152 }, 1392)).toBeCloseTo(1152 / 1392, 10);
    expect(measureScale({ clientWidth: 320 }, 1392), "a phone").toBeCloseTo(320 / 1392, 10);
  });

  it("a host the page has not laid out (clientWidth 0: the slide waits behind the kiosk phone card) answers 1, and the same host once shown answers its fit", () => {
    const host = { clientWidth: 0 };
    expect(measureScale(host, 1392), "hidden").toBe(1);
    host.clientWidth = 320; // the viewer taps "Show the board anyway"; the ResizeObserver reads the host again
    expect(measureScale(host, 1392), "shown").toBeLessThan(1);
    expect(measureScale({ clientWidth: 1920 }, 1392), "a roomy host does not enlarge").toBe(1);
  });
});

// Owner layout A (2026-12-08): the set columns widen every node and a big draw is tall too, so the box's HEIGHT bounds the scale as well.
describe("measureBox: the scale at which a tree fits the box both ways", () => {
  it("the tighter of the two dimensions decides, and neither enlarges the tree", () => {
    expect(measureBox({ clientWidth: 1824, clientHeight: 576 }, 1392, 1152), "too tall: half").toBe(0.5);
    expect(measureBox({ clientWidth: 696, clientHeight: 900 }, 1392, 560), "too wide: half").toBe(0.5);
    expect(measureBox({ clientWidth: 1824, clientHeight: 900 }, 1392, 560), "it fits").toBe(1);
  });

  it("a box the page has not laid out answers 1 in either dimension", () => {
    expect(measureBox({ clientWidth: 0, clientHeight: 0 }, 1392, 560)).toBe(1);
    expect(measureBox({ clientWidth: 696, clientHeight: 0 }, 1392, 560)).toBe(0.5);
  });

  it("the fitter takes its parent's height from lg only, so there is a height to fit there and none to be trapped by below it", () => {
    const classes = (narrow?: NarrowFit) => {
      const html = renderToStaticMarkup(
        <FitToWidth width={100} height={100} narrow={narrow}>
          x
        </FitToWidth>,
      );
      return /class="([^"]*)"/.exec(/<div [^>]*data-testid="fit-to-width"[^>]*>/.exec(html)![0])![1]!.split(" ");
    };
    let checked = 0;
    for (const narrow of ["scroll", "width", "fluid"] as const) {
      expect(classes(narrow), narrow).toEqual(expect.arrayContaining(["lg:h-full", "lg:min-h-0", "lg:overflow-hidden"]));
      expect(classes(narrow), `${narrow}: a height below lg would be its own content's, and the tree could never grow back`).not.toContain("h-full");
      checked++;
    }
    expect(checked).toBe(3);
    expect(classes("scroll"), "a rail").toContain("max-lg:overflow-x-auto");
    expect(classes("width")).toContain("max-lg:overflow-hidden");
    expect(classes("width")).not.toContain("max-lg:overflow-x-auto");
    expect(classes("fluid")).not.toContain("max-lg:overflow-x-auto");
  });
});

// Review 2026-12-08: fitted both ways on a phone, a tree shrank to 0.13 of its size, and — its box's height being the shrunk
// tree's own — never grew again when the phone was turned.
describe("measureFit: the fit a screen of this width asks for", () => {
  it("from lg, both ways", () => {
    expect(measureFit({ clientWidth: 1824, clientHeight: 576 }, 1392, 1152, true, "scroll")).toBe(0.5);
    expect(measureFit({ clientWidth: 696, clientHeight: 900 }, 1392, 560, true, "fluid")).toBe(0.5);
  });

  it("below lg the height never bounds it: a rail and a fluid box stay at their own size, a width fit follows the width alone", () => {
    const shrunk = { clientWidth: 358, clientHeight: 60 };
    expect(measureFit(shrunk, 1392, 560, false, "scroll")).toBe(1);
    expect(measureFit(shrunk, 1392, 560, false, "fluid")).toBe(1);
    expect(measureFit(shrunk, 1392, 560, false, "width")).toBeCloseTo(358 / 1392, 10);
    // The phone turned: wider, the box's height still what the small tree left it — and the tree grows.
    expect(measureFit({ clientWidth: 812, clientHeight: 144 }, 1392, 560, false, "width")).toBeCloseTo(812 / 1392, 10);
  });
});

describe("FitToWidth markup: the natural-size tree inside a box sized to its scaled self", () => {
  const html = renderToStaticMarkup(
    <FitToWidth width={1392} height={560}>
      <div data-testid="tree">tree</div>
    </FitToWidth>,
  );

  it("the first paint is the natural size (scale 1: the server has no measure), the child inside, and nothing is clipped by a scroller", () => {
    expect(html).toMatch(/data-testid="fit-to-width"/);
    expect(html).toMatch(/data-scale="1\.000"/);
    expect(html).toMatch(/style="width:1392px;height:560px"/);
    expect(html).toMatch(/transform:scale\(1\)/);
    expect(html).toContain('data-testid="tree"');
    expect(html, "no scroller from lg: a kiosk cannot be scrolled").not.toMatch(/[\s"]overflow-x-auto/);
  });
});
