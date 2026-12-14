// The ticket's drawing rule: the stub is exactly the share. Pure markup, so it is driven with shares the programme does not use today
// (25 and 60): a ticket that ignored its input and drew the current 40% would still pass the page test, whose share is that 40%.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Bold, PlanTicket, fitChars, fitStyle, shareStyle } from "../kit-static";

const ticket = (percent: number, nil = false) =>
  renderToStaticMarkup(
    <ul>
      <PlanTicket testId="t" name="Plan" price="PRICE" priceNote="note" keepLabel="keep" keep="KEEP" keepNote="stub note" nil={nil} percent={percent} />
    </ul>,
  );

describe("shareStyle / PlanTicket", () => {
  it("draws the stub at the share it is given, for any share", () => {
    expect(shareStyle(25)).toEqual({ "--ak-share": "25%", "--ak-share-n": 25 });
    expect(shareStyle(60)).toEqual({ "--ak-share": "60%", "--ak-share-n": 60 });
    expect(ticket(25)).toContain("--ak-share:25%");
    expect(ticket(60)).toContain("--ak-share:60%");
    expect(ticket(25)).not.toContain("--ak-share:60%");
    // the bare number the stylesheet sizes the amounts from rides along with the percentage that draws the columns
    expect(ticket(25)).toContain("--ak-share-n:25");
    expect(ticket(60)).toContain("--ak-share-n:60");
  });
  it("prints the price on the body and the amount kept on the stub, each under its own test id", () => {
    const html = ticket(25);
    expect(html).toMatch(/data-testid="t"/);
    expect(html).toMatch(/<span class="ak-tk-v" style="--ak-chars:4" data-testid="t-keep">KEEP<\/span>/);
    expect(html).toContain("PRICE");
  });
  it("a plan that earns nothing has a grey stub, an earning one does not (negative pair)", () => {
    expect(ticket(40, true)).toContain("ak-tk-stub is-nil");
    expect(ticket(40, false)).not.toContain("is-nil");
  });
});

// An amount is sized so that its longest unbreakable word fits the box it is in (affiliate-kit.css, `.ak-tk-v`), and the stylesheet can only
// do that if the markup says how wide the amount is. The measurement of whether it then FITS is the browser's; what is pinned here is that
// every amount carries its own width, and that it is the width of what is printed (the longest word: "from" may wrap, a number may not).
describe("fitChars / fitStyle", () => {
  it("counts the longest word, so a prefix that may wrap is not counted but a number that may not is", () => {
    expect(fitChars("£8.80")).toBe(5);
    expect(fitChars("from £24.99")).toBe(6);
    expect(fitChars("à partir de €27.99")).toBe(6);
    expect(fitChars("₹1,999.60")).toBe(9);
    expect(fitChars("Free")).toBe(4);
    expect(fitChars("")).toBe(1);
  });
  it("counts characters, not UTF-16 units (a rupee sign is one)", () => {
    expect(fitChars("₹239.60")).toBe(7);
    expect(fitChars("𝟙𝟚𝟛")).toBe(3);
  });
  it("every amount on a ticket carries its width, the body's price and the stub's keep each its own", () => {
    expect(fitStyle("₹1,999.60")).toEqual({ "--ak-chars": 9 });
    const html = renderToStaticMarkup(
      <ul>
        <PlanTicket testId="t" name="Plan" price="PRICE1" priceNote="n" keepLabel="keep" keep="₹1,999.60" keepNote="n" percent={40} />
      </ul>,
    );
    expect(html).toMatch(/<span class="ak-tk-v" style="--ak-chars:6">PRICE1<\/span>/);
    expect(html).toMatch(/<span class="ak-tk-v" style="--ak-chars:9" data-testid="t-keep">₹1,999\.60<\/span>/);
  });
});

describe("Bold", () => {
  it("marks the phrase between asterisks, in any language, and leaves the rest alone", () => {
    expect(renderToStaticMarkup(<Bold text="a *b* c *d*" />)).toBe("a <b>b</b> c <b>d</b>");
    expect(renderToStaticMarkup(<Bold text="no markup" />)).toBe("no markup");
  });
});
