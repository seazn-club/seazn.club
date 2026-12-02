// DEFECT FOUND BY T9's walkthrough (CI run 46857222954), handed back rather than fixed (T9 touches no production code).
//
// A WHOLE over reads "1" in the strip's overs pill, where the owner's reference reads "1.0":
//   - mock v4 / v5 (the spec's 6.3 "visual source of truth", `~/seazn-artifacts/2026-11-29_cricket-overlay-mockups_ovc29a11`):
//     the plate's `class="overs"` pill reads `17.0 OV` after sixteen overs and a closed over, and `20.0 OV` at the innings break
//     (14 and 2 occurrences); the match-screens mock reads `4.0 OV`;
//   - the engine's scorecard (`total.overs`, `fmtOvers`) writes "1.0", and the product's own END OF OVER card on the same screen
//     reads `${over}.0 OV` (`over-card.tsx`) - so the strip's "1 OV" and the card's "1.0 OV" disagree within one over's end;
//   - the strip draws `OverlaySide.sub` ("(1)", the module SUMMARY line, `oversText`: a whole over has no ".0"), which
//     `cricket-strip.test.tsx` records as a known difference ("the summary's form, where the scorecard writes '4.0'") without an
//     owner ruling; mid-over the two agree ("0.3"), which is why every other test in that file is green.
// The expected value below is the ENGINE's scorecard of the same ledger, as the sibling assertions in `cricket-strip.test.tsx`
// (lines 166, 184) already take it. FIX (production, a later task): draw `N.0` where the engine's overs line is a bare number
// (in `oversOf`, strip.tsx, which also feeds the innings card), then change `it.fails` to `it` here.
//
// `it.fails` so the PR stays green while the defect stands; the day the strip is fixed this test goes RED ("expected to fail but
// passed"), which is the prompt to flip it.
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

describe("the strip's overs pill on a whole over", () => {
  it("premise: the engine's scorecard writes a whole over as N.0 and a part over as N.r (so the engine states the form the mock draws)", () => {
    const l = firstOver();
    const total = l.scorecard().innings.at(-1)!.total;
    expect(total.legalBalls, "premise: six legal balls make one whole over of a T4's ballsPerOver").toBe(6);
    expect(total.overs, "the engine's whole-over notation").toBe("1.0");
  });

  it.fails("a whole over reads the engine's N.0, as mock v4/v5 draw it (a defect: the strip draws the summary's bare N)", () => {
    const l = firstOver();
    const expected = l.scorecard().innings.at(-1)!.total.overs;
    const html = renderToStaticMarkup(createElement(CRICKET_DESIGN.Component, { frame: cricketFrame(l) }));
    const pill = textOf(oneByTestId(oneByTestId(html, "cricket-plate"), "cricket-overs"));
    expect(pill, "the overs pill after one whole over").toBe(`${expected} ${EN["overlay.cricket.ov"]}`);
  });
});
