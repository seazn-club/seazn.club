// The ticket's drawing rule: the stub is exactly the share. Pure markup, so it is driven with shares the programme does not use today
// (25 and 60): a ticket that ignored its input and drew the current 40% would still pass the page test, whose share is that 40%.
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { Bold, PlanTicket, shareStyle } from "../kit-static";

const ticket = (percent: number, nil = false) =>
  renderToStaticMarkup(
    <ul>
      <PlanTicket testId="t" name="Plan" price="PRICE" priceNote="note" keepLabel="keep" keep="KEEP" keepNote="stub note" nil={nil} percent={percent} />
    </ul>,
  );

describe("shareStyle / PlanTicket", () => {
  it("draws the stub at the share it is given, for any share", () => {
    expect(shareStyle(25)).toEqual({ "--ak-share": "25%" });
    expect(shareStyle(60)).toEqual({ "--ak-share": "60%" });
    expect(ticket(25)).toContain("--ak-share:25%");
    expect(ticket(60)).toContain("--ak-share:60%");
    expect(ticket(25)).not.toContain("--ak-share:60%");
  });
  it("prints the price on the body and the amount kept on the stub, each under its own test id", () => {
    const html = ticket(25);
    expect(html).toMatch(/data-testid="t"/);
    expect(html).toMatch(/<span class="ak-tk-v" data-testid="t-keep">KEEP<\/span>/);
    expect(html).toContain("PRICE");
  });
  it("a plan that earns nothing has a grey stub, an earning one does not (negative pair)", () => {
    expect(ticket(40, true)).toContain("ak-tk-stub is-nil");
    expect(ticket(40, false)).not.toContain("is-nil");
  });
});

describe("Bold", () => {
  it("marks the phrase between asterisks, in any language, and leaves the rest alone", () => {
    expect(renderToStaticMarkup(<Bold text="a *b* c *d*" />)).toBe("a <b>b</b> c <b>d</b>");
    expect(renderToStaticMarkup(<Bold text="no markup" />)).toBe("no markup");
  });
});
