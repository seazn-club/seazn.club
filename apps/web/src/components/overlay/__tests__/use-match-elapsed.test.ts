import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { builtinModules } from "@seazn/engine/sports";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import { decidedOutcomeTemplates } from "@/lib/scoring-vocab";
import { designFor } from "../designs";
import { OverlayStage, type OverlayStageProps } from "../overlay-stage";
import { CLOCK_SPORT_KEYS, MATCH_ELAPSED_CAP_MS, matchElapsedLabel, matchElapsedShown } from "../use-match-elapsed";
import { NO_CLOCK_STATUSES } from "../use-overlay-clock";

// The corner badge's match timer (owner, 2026-11-17): time since the match started, for every sport.
const START = Date.parse("2026-11-17T10:00:00.000Z");
const at = (h: number, m: number, s: number) => START + ((h * 60 + m) * 60 + s) * 1000;

describe("matchElapsedLabel", () => {
  it("reads m:ss under an hour and h:mm:ss from the hour on", () => {
    const cases: readonly (readonly [number, string])[] = [
      [at(0, 0, 0), "0:00"],
      [at(0, 0, 59), "0:59"],
      [at(0, 12, 34), "12:34"],
      [at(0, 59, 59), "59:59"],
      [at(1, 0, 0), "1:00:00"],
      [at(1, 2, 3), "1:02:03"],
      [at(3, 45, 9), "3:45:09"],
    ];
    expect(cases.length).toBe(7);
    for (const [now, label] of cases) expect(matchElapsedLabel(START, now), label).toBe(label);
  });

  it("never runs backward: a picture time before the start (stream delay, clock skew) reads 0:00", () => {
    expect(matchElapsedLabel(START, START - 90_000)).toBe("0:00");
  });

  it("F16 — never an implausible number: a match left in play shows NO timer past the cap, at the cap exactly it still shows", () => {
    expect(matchElapsedLabel(START, START + MATCH_ELAPSED_CAP_MS)).not.toBeNull();
    expect(matchElapsedLabel(START, START + MATCH_ELAPSED_CAP_MS + 1000)).toBeNull();
    expect(matchElapsedLabel(START, START + 20 * 3600_000)).toBeNull();
  });

  it("a start that is not a finite number yields no timer", () => {
    expect(matchElapsedLabel(Number.NaN, START)).toBeNull();
  });
});

describe("matchElapsedShown", () => {
  it("only while in play, with a start, and when the scorebug carries no clock of its own", () => {
    expect(matchElapsedShown({ startedAtMs: START, status: "in_play", sportHasClock: false })).toBe(true);
    // A football-family scorebug already shows match time in its header: never two timers on one picture.
    expect(matchElapsedShown({ startedAtMs: START, status: "in_play", sportHasClock: true })).toBe(false);
    expect(matchElapsedShown({ startedAtMs: undefined, status: "in_play", sportHasClock: false })).toBe(false);
  });

  it("every status the header clock goes dark for, the corner timer goes dark for too", () => {
    expect(NO_CLOCK_STATUSES.size).toBeGreaterThan(0);
    for (const status of NO_CLOCK_STATUSES) {
      expect(matchElapsedShown({ startedAtMs: START, status, sportHasClock: false }), status).toBe(false);
    }
  });
});

// The core's half of the timer (R25), THROUGH THE REAL STAGE: the core decides the reading and its gate (`useMatchElapsed`), the sport's design draws it. The
// design here is carrom's (a sport outside `CLOCK_SPORT_KEYS` whose box draws the timer in its header strip, `ot-head-timer`); chess draws none (R41, `no-chess-clock.test.tsx`).
describe("the timer through the stage: the core decides the reading, the design draws it", () => {
  const HERE = dirname(fileURLToPath(import.meta.url));
  const DICT: Record<string, string> = JSON.parse(readFileSync(join(HERE, "../../../dictionaries/en/public.json"), "utf8"));
  const NOW = START + (12 * 60 + 34) * 1000;
  const live = (over: Partial<OverlayLiveData> = {}): OverlayLiveData => ({
    status: "in_play",
    summary: null,
    outcome: null,
    lastSeq: 3,
    venueTz: "Europe/London",
    matchStartedAtMs: START,
    ...over,
  });
  const props = (over: Partial<OverlayStageProps>): OverlayStageProps => ({
    fixtureId: "f1",
    initial: live(),
    realtime: false,
    sportKey: "carrom",
    sides: [
      { id: "home", name: "Dev Patel" },
      { id: "away", name: "Arjun Mehta" },
    ],
    startLabel: "Sat 14:30 BST",
    dict: DICT,
    decidedTemplates: decidedOutcomeTemplates((k) => k),
    ...over,
  });
  const render = (over: Partial<OverlayStageProps>) => renderToStaticMarkup(createElement(OverlayStage, props(over)));
  /** The strip's timer text, or null when the strip draws none. */
  const timerOf = (html: string): string | null => html.match(/data-testid="ot-head-timer"[^>]*>([^<]*)</)?.[1] ?? null;

  /** The reading the core hands the sport's design, read where it is handed over (the frame): a design may draw no strip at all for a finished match, so its markup cannot tell. */
  function readingOf(over: Partial<OverlayStageProps>): (string | null)[] {
    const seen: (string | null)[] = [];
    const design = designFor(over.sportKey ?? "carrom");
    const original = design.Component;
    const spy = vi.spyOn(design, "Component").mockImplementation((p) => {
      seen.push(p.frame.matchElapsed);
      return original(p);
    });
    try {
      render(over);
    } finally {
      spy.mockRestore();
    }
    expect(seen.length, "the design was handed a frame").toBeGreaterThan(0);
    return seen;
  }

  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
  });
  afterEach(() => vi.useRealTimers());

  it("reads the time since the match started - 12:34 here, off matchStartedAtMs and nothing else", () => {
    const html = render({});
    expect(timerOf(html)).toBe("12:34");
    // One timer per picture: the reading is drawn exactly once.
    expect(html.split(">12:34<").length - 1, "the reading is drawn exactly once").toBe(1);
    // A different start gives a different reading: the timer is not a constant.
    expect(timerOf(render({ initial: live({ matchStartedAtMs: START + 60_000 }) }))).toBe("11:34");
  });

  it("hands no reading before the match starts, once it is over, or without a start - and the in-play frame beside them does get one", () => {
    expect(readingOf({}), "the positive pair: in play with a start").toContain("12:34");
    const cases = [
      live({ status: "scheduled", matchStartedAtMs: undefined }),
      live({ status: "decided" }),
      live({ status: "finalized" }),
      live({ matchStartedAtMs: undefined }),
    ];
    let checked = 0;
    for (const initial of cases) {
      const seen = readingOf({ initial });
      expect(seen, `${initial.status}: the design is handed no reading`).toEqual(seen.map(() => null));
      expect(timerOf(render({ initial })), `${initial.status}: no timer drawn`).toBeNull();
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  // Owner, 2026-11-17: before the scorer starts the match clock a football scorebug has no clock yet - and a timer shown then would vanish the moment the clock
  // starts. A clock sport never gets the elapsed timer: the core's gate, whichever design the sport draws.
  it.each([...CLOCK_SPORT_KEYS])("%s: the core hands its design NO elapsed reading even while its own clock is not on air yet (the carrom frame beside it does get one)", (sportKey) => {
    const seen = readingOf({ sportKey, initial: live() });
    expect(seen, "no elapsed reading in any frame").toEqual(seen.map(() => null));
    expect(render({ sportKey, initial: live() }), "the clock sport's own design is drawn").toContain('data-testid="ovl-design-clock-goal"');
    // The positive pair: the same live snapshot on a sport outside the set IS handed its reading.
    expect(readingOf({ sportKey: "carrom" })).toContain("12:34");
  });

  it("CLOCK_SPORT_KEYS is exactly the engine's modules that declare a clock event", () => {
    const declared = builtinModules
      .filter((m) => (m.eventSchemas as Record<string, unknown> | undefined)?.[`${m.key}.clock`] !== undefined)
      .map((m) => m.key)
      .sort();
    expect(declared.length).toBeGreaterThan(0);
    expect([...CLOCK_SPORT_KEYS].sort()).toEqual(declared);
  });
});
