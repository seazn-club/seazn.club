// Quick match streaming, the watch link (spec docs/superpowers/specs/2026-12-27-quick-match-streaming-design.md §12): what `/watch/<code>` shows for each
// state of a quick match's streams, how often an open page asks, and what counts as a code. Pure. The states are the ones the server
// answers (quick-match-stream.test.ts); the expected steps and times are the spec's, typed here.
//
// Sport: not applicable (states and ids).
import { describe, expect, it } from "vitest";
import { routes } from "@/lib/routes";
import type { GuestStream } from "@/server/usecases/quick-match-stream";
import { isWatchCode, isWatchedStream, watchCodeIn, watchPollMs, watchedStep, type WatchStep, type WatchedStream } from "../quick-match-watch";

const M1 = "00000000-0000-4000-8000-000000000001";
const M2 = "00000000-0000-4000-8000-000000000002";
const ENDS = "2026-12-28T11:00:00.000Z";
const CODE = "Ab3-_xYz0123456789QrSt";

const stream = (over: Partial<GuestStream> = {}): GuestStream => ({
  available: true, left: 3, active: null, phone: { standing: "none", model: null, battery: null }, videoFixtureId: null, replays: [], replayComingFixtureId: null, ...over,
});
const running = (state: "warming" | "live" | "ending", fixtureId = M1): GuestStream["active"] => ({
  fixtureId, sessionId: "00000000-0000-4000-9000-000000000001", state, endsAt: state === "warming" ? null : ENDS,
});

describe("what the link shows", () => {
  const CASES: [what: string, GuestStream, WatchStep, fixtureId: string | null, earlier: boolean][] = [
    ["nothing was ever streamed", stream(), "waiting", null, false],
    ["a phone is ready, and nobody has gone live", stream({ phone: { standing: "ready", model: "Pixel 8", battery: 80 } }), "waiting", null, false],
    ["streaming is off, and nothing was streamed", stream({ available: false }), "waiting", null, false],
    ["asked for, no picture yet", stream({ left: 2, active: running("warming") }), "starting", M1, false],
    ["on air", stream({ left: 2, active: running("live"), videoFixtureId: M1 }), "live", M1, false],
    ["on air, with the replay of an earlier match there too", stream({ left: 1, active: running("live", M2), videoFixtureId: M2 }), "live", M2, false],
    ["being stopped", stream({ left: 2, active: running("ending") }), "preparing", M1, false],
    ["over, its replay on the way", stream({ left: 2, replayComingFixtureId: M1 }), "preparing", M1, false],
    ["the same match streamed twice: the first replay plays while the second is made", stream({ left: 1, replayComingFixtureId: M1, videoFixtureId: M1 }), "preparing", M1, true],
    ["another match's replay plays, this one's is on the way", stream({ left: 1, replayComingFixtureId: M2, videoFixtureId: M1 }), "preparing", M2, false],
    ["a replay", stream({ left: 2, videoFixtureId: M1 }), "replay", M1, false],
    ["a replay, the last free stream used", stream({ left: 0, videoFixtureId: M2 }), "replay", M2, false],
    ["a replay, streaming turned off since", stream({ available: false, left: 2, videoFixtureId: M1 }), "replay", M1, false],
    ["a stream has ended and left no replay, and free ones remain", stream({ left: 2 }), "over", null, false],
    ["the same with streaming turned off since", stream({ available: false, left: 2 }), "over", null, false],
    ["ended with no replay, then started again: no picture yet", stream({ left: 1, active: running("warming", M2) }), "starting", M2, false],
    ["ended with no replay, then started again: on air", stream({ left: 1, active: running("live", M2), videoFixtureId: M2 }), "live", M2, false],
    ["every free stream used, none of them can be watched", stream({ left: 0 }), "over", null, false],
    ["the same with streaming turned off since", stream({ available: false, left: 0 }), "over", null, false],
  ];
  it.each(CASES)("%s", (_what, state, step, fixtureId, earlier) => {
    expect(watchedStep(state)).toEqual({ step, fixtureId, earlier });
  });

  it("the cases reach every step", () => {
    expect(new Set(CASES.map((c) => c[2]))).toEqual(new Set<WatchStep>(["waiting", "starting", "live", "preparing", "replay", "over"]));
  });
});

describe("how often an open page asks", () => {
  const SEC = 1000;
  const MIN = 60 * SEC;
  it("a stream on its way or on air: every 15 seconds, however long it goes on", () => {
    let checked = 0;
    for (const step of ["starting", "live", "preparing"] as const) {
      for (const quiet of [0, 10 * MIN, 60 * MIN, 600 * MIN]) {
        expect(watchPollMs(step, quiet), `${step} after ${quiet}`).toBe(15 * SEC);
        checked++;
      }
    }
    expect(checked).toBe(12);
  });

  it("with nothing on it slows down: 15 seconds, 30 after ten minutes, a minute after an hour, and never slower", () => {
    const paces: [quiet: number, every: number][] = [
      [0, 15], [10 * MIN - 1, 15], [10 * MIN, 30], [60 * MIN - 1, 30], [60 * MIN, 60], [24 * 60 * MIN, 60],
    ];
    let checked = 0;
    for (const step of ["waiting", "replay", "over"] as const) {
      for (const [quiet, every] of paces) {
        expect(watchPollMs(step, quiet), `${step} after ${quiet}`).toBe(every * SEC);
        checked++;
      }
    }
    expect(checked).toBe(18);
  });
});

describe("what is a watch code", () => {
  it("22 url-safe characters, alone or in the link that carries it; never a home token, an id or a longer word", () => {
    const link = `https://seazn.example${routes.quickMatchWatch(CODE)}`;
    expect(isWatchCode(CODE)).toBe(true);
    let found = 0;
    for (const pasted of [CODE, `  ${CODE}\n`, link, `${link}/`, `${link}?utm_source=chat`, `${link}#x`, routes.quickMatchWatch(CODE), routes.quickMatchWatchStream(CODE), `Video report: ${link}`]) {
      expect(watchCodeIn(pasted), pasted).toBe(CODE);
      found++;
    }
    expect(found).toBe(9);
    let refused = 0;
    for (const other of ["", CODE.slice(1), `${CODE}x`, `${link}x`, `qm_${"T".repeat(43)}`, `https://seazn.example/q/qm_${"T".repeat(43)}`, M1, `${CODE.slice(0, 21)}+`, `/tv/${CODE}`]) {
      expect(isWatchCode(other), other).toBe(false);
      expect(watchCodeIn(other), other).toBeNull();
      refused++;
    }
    expect(refused).toBe(9);
  });
});

describe("the answer's shape, before the page draws from it", () => {
  const GOOD: WatchedStream = { step: "live", match: { fixtureId: M1, home: "Ravi", away: null }, earlier: false, replays: [] };
  it("takes the route's own answer and refuses anything else", () => {
    expect(isWatchedStream(GOOD)).toBe(true);
    expect(isWatchedStream({ step: "waiting", match: null, earlier: false, replays: [] })).toBe(true);
    let refused = 0;
    for (const bad of [
      null, [], "live", {}, { ...GOOD, step: "paused" }, { ...GOOD, earlier: undefined }, { step: "live", earlier: false }, { ...GOOD, match: M1 },
      { ...GOOD, match: { home: "Ravi", away: null } }, { ...GOOD, match: { fixtureId: M1, home: 1, away: null } }, { ...GOOD, match: { fixtureId: M1, home: "Ravi" } },
    ]) {
      expect(isWatchedStream(bad), JSON.stringify(bad)).toBe(false);
      refused++;
    }
    expect(refused).toBe(11);
  });
});
