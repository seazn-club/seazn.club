// A WHOLE over reads "N.0" in the strip's overs pill (found by T9's seam walkthrough, CI run 46857222954, where the strip read "1"
// and the engine's fold "1.0"). The owner's reference draws it so: mock v4 / v5 (spec 6.3's "visual source of truth",
// `~/seazn-artifacts/2026-11-29_cricket-overlay-mockups_ovc29a11`) read `17.0 OV` after a closed over and `20.0 OV` at the innings
// break, the match-screens mock reads `4.0 OV`; the engine's scorecard (`total.overs`) writes "1.0"; and the END OF OVER card on
// the same screen reads `${over}.0 OV` (`over-card.tsx`). The module summary the strip draws from (`OverlaySide.sub`, "(1)",
// `oversText`) writes a whole over BARE, which is why mid-over (where the two agree, "0.3") every other test was green.
//
// The expected value is the ENGINE's scorecard of the same ledger, as the sibling assertions in `cricket-strip.test.tsx` take it,
// across every whole-over count a T4 innings reaches AND a part over (the positive pair: a part over is unchanged), so a pill that
// appended ".0" to everything, or to nothing, fails here.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { CRICKET_DESIGN } from "../cricket-design";
import { dictOf, cricketFrame } from "./_cricket-frame";
import { oneByTestId, textOf } from "./_markup";
import { firstOver } from "./_card-frames";

const EN = dictOf("en");

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(Date.parse("2026-12-01T10:00:00.000Z"));
});
afterEach(() => vi.useRealTimers());

const pillOf = (l: ReturnType<typeof firstOver>): string => {
  const html = renderToStaticMarkup(createElement(CRICKET_DESIGN.Component, { frame: cricketFrame(l) }));
  return textOf(oneByTestId(oneByTestId(html, "cricket-plate"), "cricket-overs"));
};

describe("the strip's overs pill on a whole over", () => {
  it("premise: the engine's scorecard writes a whole over as N.0 and a part over as N.r", () => {
    const whole = firstOver().scorecard().innings.at(-1)!.total;
    expect(whole.legalBalls, "premise: six legal balls make one whole over of a T4's ballsPerOver").toBe(6);
    expect(whole.overs, "the engine's whole-over notation").toBe("1.0");
    const part = firstOver();
    part.ball({ bat: 0 });
    expect(part.scorecard().innings.at(-1)!.total.overs, "the engine's part-over notation").toMatch(/^1\.[1-9]$/);
  });

  it("a whole over reads the engine's N.0, as mock v4/v5 draw it", () => {
    const l = firstOver();
    expect(pillOf(l), "the overs pill after one whole over").toBe(`${l.scorecard().innings.at(-1)!.total.overs} ${EN["overlay.cricket.ov"]}`);
  });

  it("a part over reads the engine's N.r unchanged (the pill adds no .0 to a number that already has its point)", () => {
    const l = firstOver();
    l.ball({ bat: 0 });
    const expected = l.scorecard().innings.at(-1)!.total.overs;
    expect(expected, "premise: a part over has a remainder").not.toMatch(/\.0$/);
    expect(pillOf(l), "the overs pill one ball into the next over").toBe(`${expected} ${EN["overlay.cricket.ov"]}`);
  });
});
