// W6 app PR B, Task 16 fix wave A2 (ledger T86 / T87 / T74): a sideways scroller says there is more beyond its edge, and a keyboard can reach and a screen reader can name it.
// The double-elimination bracket is wider than the card it sits in at every width up to 1280 and past (its reset column is the last one), and its scroller was a bare
// `overflow-x-auto`: the reset tile read as CUT, with nothing to say it scrolls (the signed-off screens missed it, `overflow-x: clip` on the page pinned the scan to 0).
//
// Two halves, on purpose (vitest is `environment: "node"`, no DOM): (1) the PURE rules - which edges have more behind them, and the mask that fades exactly those - read
// off hand-built measures, never off the component; (2) the SERVER-RENDERED markup contract - role, focusable, named, the mask absent until a measure says otherwise.
// The browser's half (the measure running, the fade on screen) is e2e/mobile/w6-double-elim.spec.ts and the 320 / 768 / 1280 screen batch.
import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { SCROLL_FADE_PX, ScrollHintX, edgesOf, maskOf } from "@/components/ui/scroll-hint-x";

describe("edgesOf: which edges of a sideways scroller have more behind them", () => {
  it("nothing to scroll (the content fits, or is within a pixel of fitting) hints nothing", () => {
    expect(edgesOf({ scrollLeft: 0, scrollWidth: 800, clientWidth: 800 })).toEqual({ left: false, right: false });
    expect(edgesOf({ scrollLeft: 0, scrollWidth: 801, clientWidth: 800 }), "a sub-pixel rounding gap is no overflow").toEqual({ left: false, right: false });
  });

  it("every state of one scroller: at the start only the right edge, in the middle both, at the end only the left", () => {
    const m = { scrollWidth: 1140, clientWidth: 1088 }; // the console bracket at 1280: 52 px to go
    expect(edgesOf({ ...m, scrollLeft: 0 })).toEqual({ left: false, right: true });
    expect(edgesOf({ ...m, scrollLeft: 26 })).toEqual({ left: true, right: true });
    expect(edgesOf({ ...m, scrollLeft: 52 })).toEqual({ left: true, right: false });
    expect(edgesOf({ ...m, scrollLeft: 51.4 }), "a fractional scrollLeft one pixel short of the end is the end").toEqual({ left: true, right: false });
  });
});

describe("maskOf: the fade is on exactly the edges that have more behind them", () => {
  it("no edge, no mask (the empty case first: a bracket that fits is not faded)", () => {
    expect(maskOf({ left: false, right: false })).toBeUndefined();
  });

  it("the right edge fades the last stretch only; the left edge the first only; both, both", () => {
    const fade = `${SCROLL_FADE_PX}px`;
    const right = maskOf({ left: false, right: true })!;
    expect(right).toContain(`calc(100% - ${fade})`);
    expect(right, "the left stays solid").toMatch(/#000 0/);
    const left = maskOf({ left: true, right: false })!;
    expect(left).toContain(`transparent 0, #000 ${fade}`);
    expect(left, "the right stays solid").toMatch(/#000 100%/);
    const both = maskOf({ left: true, right: true })!;
    expect(both).toContain(`transparent 0, #000 ${fade}`);
    expect(both).toContain(`calc(100% - ${fade})`);
    expect(new Set([right, left, both]).size, "three states, three masks").toBe(3);
  });
});

describe("ScrollHintX markup: reachable and named before any measure runs", () => {
  const render = (props: Partial<Parameters<typeof ScrollHintX>[0]> = {}) =>
    renderToStaticMarkup(
      <ScrollHintX label="Bracket" className="overflow-x-auto bracket-bleed" data-bracket="double-elim" {...props}>
        <div style={{ width: 2000 }}>tree</div>
      </ScrollHintX>,
    );

  it("a focusable group with its accessible name, its classes and its data hook, and no mask yet (nothing is measured on the server)", () => {
    const html = render();
    expect(html).toMatch(/\brole="group"/);
    expect(html).toMatch(/\btabindex="0"/);
    expect(html).toMatch(/\baria-label="Bracket"/);
    expect(html).toMatch(/class="[^"]*\boverflow-x-auto\b[^"]*\bbracket-bleed\b[^"]*"/);
    expect(html).toMatch(/data-bracket="double-elim"/);
    expect(html, "no mask until a measure says there is more").not.toMatch(/mask-image/i);
    expect(html).toContain("tree");
  });

  it("a name by reference (the console card's own heading) is carried instead of a literal one", () => {
    const html = render({ label: undefined, labelledBy: "bracket-heading" });
    expect(html).toMatch(/\baria-labelledby="bracket-heading"/);
    expect(html).not.toMatch(/\baria-label=/);
  });

  it("a scroller handed no name is refused by name, never rendered nameless (rule 23: a scroller owes a role and an accessible name)", () => {
    expect(() => render({ label: undefined, labelledBy: undefined })).toThrow(/accessible name/);
  });

  // Fix round 1: an EMPTY name is no name - axe's scrollable-region rule reads `aria-label=""` as unnamed - and a lookup that comes back blank (a missing dictionary word) is exactly how one arrives.
  it("an empty or blank name is refused like a missing one, by either route - and a real name beside an empty one still renders", () => {
    let refused = 0;
    for (const props of [{ label: "" }, { label: "   " }, { label: undefined, labelledBy: "" }, { label: "", labelledBy: " " }] as const) {
      expect(() => render(props), JSON.stringify(props)).toThrow(/accessible name/);
      refused++;
    }
    expect(refused, "anti-vacuity: all four blank shapes were tried").toBe(4);
    const byRef = render({ label: "", labelledBy: "bracket-heading" });
    expect(byRef, "the reference alone names it").toMatch(/\baria-labelledby="bracket-heading"/);
    expect(byRef, "and no empty aria-label is emitted beside it").not.toMatch(/aria-label=/);
    const byLiteral = render({ label: "Bracket", labelledBy: "" });
    expect(byLiteral, "the literal alone names it").toMatch(/\baria-label="Bracket"/);
    expect(byLiteral, "and no empty aria-labelledby beside it").not.toMatch(/aria-labelledby=/);
  });
});
