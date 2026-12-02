// W6 app PR B, Task 16 fix wave A2 (ledger T74): /present is a kiosk - nobody scrolls it - and its double-elimination slide is wider than the slide at every width
// below a 1440 screen (k=3: 1392px; the RESET column is the last), so the reset column fell off the right edge at 1280 and the grand final too at 768. The slide now
// SCALES to the width it has, and never beyond 1 (a tree that fits is not enlarged). Node env (no DOM): the pure rule is held on hand-built numbers, the markup
// contract on the server render; the browser half (the measure, the tile fully inside the screen at 320 / 768 / 1280) is the screen batch and the e2e measure.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { FitToWidth, fitScale } from "@/components/v2/fit-to-width";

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
    expect(html, "no scroller: a kiosk cannot be scrolled").not.toMatch(/overflow-x-auto/);
  });
});
