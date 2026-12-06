// Task 5d — the consumer half of the delay-compensation seam.
// page.tsx's own `__tests__/page.test.ts` proves `?delay=` resolves into
// `<OverlayStage delayMs=.../>`'s prop; this proves that SAME prop reaches
// `presentationNowOffsetMs` (via the real `useLiveFixture`) and then the
// CLOCK TEXT a viewer on air actually sees (via the real `useOverlayClock`
// and `OverlayBug`) — the full producer→consumer chain, never a hook called
// with a hand-written prop (both hooks already have their own isolated
// suites: `use-live-fixture.test.ts`'s delayMs describe block,
// `use-overlay-clock.test.ts`).
//
// `environment: "node"`, no jsdom. `OverlayStage` calls `useLayoutEffect`
// directly (the canvas-scale effect) — `renderIsland`'s dispatcher
// (`_hook-harness.tsx`) has no slot for that hook, only `useEffect`, so it
// cannot drive this component. `renderToStaticMarkup` is the repo's other
// precedent for a real, non-mocked render of a hook-using client component
// under `environment: "node"` (the sibling public fixture page's own
// page.test.ts renders `<MatchCentre>` this way). `useLayoutEffect`/
// `useEffect` are no-ops under SSR, which is fine here: the clock's INITIAL
// text is computed synchronously inside a `useState` initializer
// (`useOverlayClock`'s `compute()`), not inside an effect.
import { afterEach, describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { OverlayStage, type OverlayStageProps } from "../overlay-stage";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";

const FIXED_NOW = 1_700_000_000_000;
// The clock's anchor is 60s of wall time before FIXED_NOW — an in-play
// fixture with 60s elapsed, undelayed.
const ANCHOR_MS = FIXED_NOW - 60_000;

afterEach(() => {
  vi.useRealTimers();
});

function baseProps(delayMs: number | undefined, sportKey = "football"): OverlayStageProps {
  const initial: OverlayLiveData = {
    status: "in_play",
    summary: null,
    outcome: null,
    lastSeq: 1,
    venueTz: "UTC",
    // `nominalSeconds` (F16) is what makes the clock ADVANCE at all: with no
    // declared period length the hook holds at the anchor rather than ticking
    // against a bound it does not have, and every reading below would be
    // 00:00. `project.ts` emits it for both clock-bearing kernels, so this is
    // the production shape, not a prop added to satisfy the test.
    clock: { phase: "H1", anchorSeconds: 0, anchorAtWallMs: ANCHOR_MS, nominalSeconds: 45 * 60 },
  };
  return {
    fixtureId: "f1",
    initial,
    realtime: false,
    sportKey,
    sides: [
      { id: "home", name: "Home XI" },
      { id: "away", name: "Away XI" },
    ],
    startLabel: null,
    dict: {},
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    delayMs,
  };
}

/** The clock cell of the design the sport draws: `OverlayBug`'s `<span class="ovl-bug-clock ovl-display">` (the legacy bug), or the
 *  clock-and-goal design's `<b data-testid="cg-clock-reading">` (football, hockey, ice hockey since G4b's switch).
 *  Fix round 5, I3 — the bug's was `.ovl-bug-brand`, which the clock BORROWED; the clock has its own token now, and this selector
 *  must follow it: matching the brand's class again would find the wordmark cell, not a clock. */
function clockTextOf(html: string): string {
  const match = html.match(/(?:ovl-bug-clock ovl-display"|data-testid="cg-clock-reading")[^>]*>([^<]*)</);
  if (!match) throw new Error(`no .ovl-bug-clock cell found in:\n${html}`);
  return match[1]!;
}

/** One sport per design that draws a clock this static render can read: the legacy bug's (boardgame, the last sport on it; carrom left it at group 3's H6) and the clock-and-goal
 *  design's. The set design (G5b) has NO analogue here: its header's match timer is the match's own `useMatchElapsed` (effect-driven, so a
 *  static render never holds it) and its sports carry no `clock`. The timer takes the same `presentationNowOffsetMs` the clock does (`overlay-core.tsx`); a rendered-header proof of the
 *  delayed timer needs an island with timers - OWED, reported with G5b's close-out. */
const CLOCK_SPORTS = [
  ["boardgame", "the legacy bug"],
  ["football", "the clock-and-goal design"],
] as const;

describe.each(CLOCK_SPORTS)("OverlayStage — delayMs reaches the rendered clock end to end (Task 5d, closing R2's seam): %s draws %s", (sportKey) => {
  it("delayMs absent (undefined): the clock reads the full 60s elapsed, no offset subtracted", () => {
    vi.useFakeTimers({ now: FIXED_NOW });
    const html = renderToStaticMarkup(<OverlayStage {...baseProps(undefined, sportKey)} />);
    expect(clockTextOf(html)).toBe("01:00");
  });

  // Fix round I1 (2026-09-10) — this case used to assert `00:55` here, at t=0.
  // It cannot any more, and the reason is the fix, not a weakening: a delayed
  // stage presents NOTHING until `delayMs` has elapsed (a snapshot taken at
  // t=0 is not evidence about t−delayMs, so painting it leaks the score ahead
  // of the picture — see `overlay-stage-hold.test.tsx`). There is therefore no
  // clock cell to read at t=0 under a delay. The `00:55`-shaped assertion —
  // that the offset really does move the clock text — is not dropped: it moves
  // to `overlay-stage-hold.test.tsx`, which drives this same real stage
  // THROUGH the hold on fake timers and reads the delayed clock afterwards.
  it("delayMs=5000 at t=0: no clock cell at all — the stage is still holding (see overlay-stage-hold.test.tsx)", () => {
    vi.useFakeTimers({ now: FIXED_NOW });
    const html = renderToStaticMarkup(<OverlayStage {...baseProps(5000, sportKey)} />);
    expect(() => clockTextOf(html)).toThrow(/no \.ovl-bug-clock cell/);
  });

  it("delayMs=0 explicitly behaves exactly like delayMs absent (the pre-Task-5d default)", () => {
    vi.useFakeTimers({ now: FIXED_NOW });
    const html = renderToStaticMarkup(<OverlayStage {...baseProps(0, sportKey)} />);
    expect(clockTextOf(html)).toBe("01:00");
  });
});
