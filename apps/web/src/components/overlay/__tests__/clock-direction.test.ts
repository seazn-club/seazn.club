// Groups 1-2, G1 — the overlay clock's DIRECTION (R15's ice hockey counts down; football and hockey up) and its READING
// (`clockReadingAt`, the ONE ticking arithmetic every label derives from). Spec §11, plan Task G1.
//
// Expected values are hand-worked from the rules, never read back off the code under test: the up table is the
// characterisation of today's `clockLabelAt` PINNED BEFORE THE CHANGE (rows 1-6, written and run green against the old
// arithmetic first); the down rows spell their own digits from the engine's period length. The period length is the
// engine's — a real ice hockey ledger folded through the module and projected by the loader's own projector
// (`projectOverlayLiveData` → `clock.nominalSeconds`) — never a typed 1200.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import fc from "fast-check";
import { foldMatch, type EventEnvelope } from "@seazn/engine/core";
import { defaultLineupPair, makeEnvelope, SIM_CONFIGS } from "@seazn/engine/testkit";
import { builtinModules } from "@seazn/engine/sports";
import { renderIsland } from "@/components/__tests__/_hook-harness";
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { FoldedFixture } from "@/server/engine-db/fold";
import { projectOverlayLiveData } from "@/server/overlay/project";
import { clockLabelAt, clockReadingAt, useOverlayClock, useOverlayClockReading } from "../use-overlay-clock";

type Clock = NonNullable<OverlayLiveData["clock"]>;

// ── the engine-derived ice hockey clock ───────────────────────────────────────────────────────────────────────────────
const WALL = "2026-11-30T19:00:00.000Z";
const WALL_MS = Date.parse(WALL);
const moduleFor = (key: string) => {
  const m = builtinModules.find((x) => x.key === key);
  if (!m) throw new Error(`premise: no builtin module ${key}`);
  return m;
};
/** `SIM_CONFIGS` is the engine's own declaration of a valid raw config per module. */
const cfgFor = (key: string) => moduleFor(key).configSchema.parse(SIM_CONFIGS[key] ?? {});

/** Folds `stream` through the real module and wraps it as the loader's `FoldedFixture` — every envelope recorded at WALL. */
function folded(key: string, stream: readonly (readonly [string, unknown])[], cfg: unknown = cfgFor(key)): FoldedFixture {
  const mod = moduleFor(key);
  const lineups = defaultLineupPair(mod.positions);
  const events: EventEnvelope[] = stream.map(([type, payload], i) => ({
    ...makeEnvelope(i, { type, payload } as never),
    recordedAt: WALL,
  }));
  const state = foldMatch(mod as never, cfg as never, lineups, events);
  const m = mod as unknown as { summary: (s: unknown) => FoldedFixture["summary"]; outcome?: (s: unknown) => FoldedFixture["outcome"] };
  return { fixtureId: "fx-ih", lastSeq: events.length, state, summary: m.summary(state), outcome: m.outcome ? m.outcome(state) : null, active: events };
}

/** The wire clock of a real ice hockey ledger that STARTED its clock at `elapsed` seconds into P1 (running or paused). */
function iceHockeyClock(elapsed: number, running: boolean): Clock {
  const f = folded("icehockey", [
    ["core.start", {}],
    ["icehockey.clock", { at: { period: "P1", elapsed }, running }],
  ]);
  const out = projectOverlayLiveData({ sportKey: null, row: { status: "in_play", summary: null, outcome: null, last_seq: 2 }, folded: f, venueTz: "UTC" });
  if (out.clock === undefined) throw new Error("premise: the ice hockey ledger projects a clock");
  return out.clock;
}

/** The engine's own period length, in seconds, off the parsed cfg (never typed). */
const PERIOD_SECONDS = (cfgFor("icehockey") as { periods: { minutes: number } }).periods.minutes * 60;
/** `mm:ss`, spelled here by hand (zero-padded minutes, as the broadcast cell prints them) so the expected digits do not
 *  come from `formatClock`. */
const spell = (s: number): string => `${String(Math.floor(s / 60)).padStart(2, "0")}:${String(s % 60).padStart(2, "0")}`;

describe("PREMISE: the ice hockey clock comes from the engine", () => {
  it("the real ledger projects a running P1 clock whose length is the module's cfg, and a paused one", () => {
    const running = iceHockeyClock(0, true);
    expect(running).toMatchObject({ phase: "P1", anchorSeconds: 0, anchorAtWallMs: WALL_MS, running: true, nominalSeconds: PERIOD_SECONDS });
    expect(iceHockeyClock(761, false)).toMatchObject({ phase: "P1", anchorSeconds: 761, running: false, nominalSeconds: PERIOD_SECONDS });
    expect(PERIOD_SECONDS, "a period long enough for the rows below (761 s in, 5 s past the end)").toBeGreaterThan(761);
  });
});

// ── the UP table: today's behaviour, pinned BEFORE the change ─────────────────────────────────────────────────────────
// A characterisation (G1 Step 1): football first half, added time, hockey capped, paused, unknown length, server offset.
// Each label is worked by hand from the rule named in its row; the default direction must equal the explicit `"up"`.
const S0 = 1_000_000_000;
/** 2 × 45, no extra time: the wire's `matchTime`, as the projection copies it off the engine's cfg. */
const MT = { halves: 2 as const, halfMinutes: 45, extraTime: { enabled: false, halfMinutes: 15 } };
const FOOTBALL: Clock = { phase: "H1", anchorSeconds: 600, anchorAtWallMs: S0, running: true, nominalSeconds: 45 * 60, matchTime: MT };
const TWENTY_HOURS = 20 * 60 * 60 * 1000;

describe("the UP clock is byte-identical to today (characterisation)", () => {
  const rows: { why: string; clock: Clock; now: number; offset: number | null; want: string }[] = [
    // 600 s anchor + 130 s since it was stamped = 730 s = 12:10, on the server's clock.
    { why: "football first half, running", clock: FOOTBALL, now: S0 + 130_000, offset: 0, want: "12:10" },
    // H1 paused at 2850 s = 45:00 + 2:30 of added time: football spells it "45+2:30" (ruling 109).
    { why: "football added time, paused", clock: { ...FOOTBALL, anchorSeconds: 2_850, running: false }, now: S0, offset: null, want: "45+2:30" },
    // A 15-minute quarter left running for twenty hours: capped at the declared length, "15+", never 1205:25.
    {
      why: "hockey quarter capped",
      clock: { phase: "Q1", anchorSeconds: 100, anchorAtWallMs: S0, nominalSeconds: 15 * 60 },
      now: S0 + TWENTY_HOURS,
      offset: null,
      want: "15+",
    },
    // Paused: wall time alone never moves it. 761 s = 12:41.
    { why: "paused", clock: { phase: "P1", anchorSeconds: 761, anchorAtWallMs: S0, nominalSeconds: 1_200, running: false }, now: S0 + 600_000, offset: null, want: "12:41" },
    // No declared length: HOLD at the anchor, however late it is.
    { why: "unknown length", clock: { phase: "P1", anchorSeconds: 761, anchorAtWallMs: S0 }, now: S0 + TWENTY_HOURS, offset: null, want: "12:41" },
    // A viewer machine five minutes fast reads the server's clock: 761 + 5 = 766 s = 12:46, whatever this machine says.
    {
      why: "server offset",
      clock: { phase: "P1", anchorSeconds: 761, anchorAtWallMs: S0, nominalSeconds: 1_200 },
      now: S0 + 5_000 + 300_000,
      offset: -300_000,
      want: "12:46",
    },
  ];

  it("six rows, each equal to its hand-worked label with the direction left default AND named \"up\"", () => {
    let checked = 0;
    for (const r of rows) {
      expect(clockLabelAt(r.clock, r.now, 0, r.offset), r.why).toBe(r.want);
      expect(clockLabelAt(r.clock, r.now, 0, r.offset, "up"), `${r.why} (explicit up)`).toBe(r.want);
      checked++;
    }
    expect(checked, "the characterisation table").toBe(6);
  });

  it("the presentation delay still subtracts (the row that pins the offset's sign)", () => {
    // 10 s of wall time, a 3 s delay: the PICTURE is at +7 s = 761 + 7 = 768 s = 12:48.
    const clock: Clock = { phase: "P1", anchorSeconds: 761, anchorAtWallMs: S0, nominalSeconds: 1_200 };
    expect(clockLabelAt(clock, S0 + 10_000, 3_000, null)).toBe("12:48");
  });
});

// ── the DOWN direction (ice hockey) ───────────────────────────────────────────────────────────────────────────────────
describe("the DOWN clock — remaining in the period (R15; spec §11)", () => {
  const start = iceHockeyClock(0, true);
  const at = (clock: Clock, secondsAfterAnchor: number) => clockLabelAt(clock, clock.anchorAtWallMs + secondsAfterAnchor * 1000, 0, 0, "down");

  it("reads the FULL length at the period's start, and still reads it 0.4 s in (the rounding is up)", () => {
    expect(at(start, 0), "at the whistle").toBe(spell(PERIOD_SECONDS));
    expect(at(start, 0.4), "0.4 s in: ceil, never 19:59 yet").toBe(spell(PERIOD_SECONDS));
  });

  it("ticks one second at a time, from the first whole second", () => {
    expect(at(start, 1)).toBe(spell(PERIOD_SECONDS - 1));
    expect(at(start, 60)).toBe(spell(PERIOD_SECONDS - 60));
    expect(at(start, 1.2), "1.2 s in: 1198.8 s left rounds UP to 1199").toBe(spell(PERIOD_SECONDS - 1));
  });

  it("reads 0:00 exactly when the time is up, and NEVER goes negative or invents a number past it", () => {
    expect(at(start, PERIOD_SECONDS), "the whistle second").toBe("00:00");
    expect(at(start, PERIOD_SECONDS + 5), "5 s past the length").toBe("00:00");
    expect(at(start, PERIOD_SECONDS + TWENTY_HOURS / 1000), "twenty hours later").toBe("00:00");
  });

  it("a paused clock holds the remainder of the anchor, whatever the wall clock says", () => {
    const paused = iceHockeyClock(761, false);
    expect(at(paused, 0)).toBe(spell(PERIOD_SECONDS - 761));
    expect(at(paused, 600), "ten minutes of wall time later").toBe(spell(PERIOD_SECONDS - 761));
  });

  it("with no declared length there is NO countdown (null) — a wrong clock on air is worse than none", () => {
    const noLength: Clock = { phase: "P1", anchorSeconds: 761, anchorAtWallMs: S0 };
    expect(clockLabelAt(noLength, S0 + 1_000, 0, 0, "down")).toBeNull();
    // The pair: the same clock UP holds its anchor (today's rule), so the null is the direction's, not the clock's.
    expect(clockLabelAt(noLength, S0 + 1_000, 0, 0, "up")).toBe("12:41");
  });

  it("a football clock is NEVER down: asked for down it reads its match time", () => {
    expect(clockLabelAt(FOOTBALL, S0 + 130_000, 0, 0, "down")).toBe(clockLabelAt(FOOTBALL, S0 + 130_000, 0, 0, "up"));
    expect(clockLabelAt(FOOTBALL, S0 + 130_000, 0, 0, "down")).toBe("12:10");
  });

  it("reads the server's clock and the delay exactly as up does (down differs only in what it spells)", () => {
    // Machine five minutes fast, a 3 s delay: the picture is 7 s after the anchor.
    const remaining = clockLabelAt(start, WALL_MS + 300_000 + 10_000, 3_000, -300_000, "down");
    expect(remaining).toBe(spell(PERIOD_SECONDS - 7));
  });
});

// ── periods of UNEQUAL length (G4a, P17's countdown half) ─────────────────────────────────────────────────────────────
// The cfg's per-label `periodSeconds` overrides the scalar `periods.minutes` for periods of unequal length, which the wire's
// `nominalSeconds` (the scalar) cannot express — so a countdown from it would be WRONG. The projector flags such a phase
// (`unevenPeriods`) and the countdown reads null; the `up` clock is unchanged. The cfg is the module's own parse of a
// real override; the lengths are derived from the scalar the engine resolved, never typed.
describe("an unequal-period cfg reads NO countdown (P17), and leaves the up clock alone", () => {
  const scalar = PERIOD_SECONDS;
  /** The wire clock of a real ice hockey ledger in `period`, under a cfg whose `periodSeconds` is `overrides`. */
  const clockIn = (period: string, overrides: Record<string, number> | undefined, elapsed = 300): Clock => {
    const cfg = moduleFor("icehockey").configSchema.parse({ ...(SIM_CONFIGS.icehockey ?? {}), ...(overrides ? { periodSeconds: overrides } : {}) });
    const stream: [string, unknown][] = [["core.start", {}]];
    if (period !== "P1") stream.push(["icehockey.period.advance", { to: period }]);
    stream.push(["icehockey.clock", { at: { period, elapsed }, running: false }]);
    const out = projectOverlayLiveData({ sportKey: null, row: { status: "in_play", summary: null, outcome: null, last_seq: stream.length }, folded: folded("icehockey", stream, cfg), venueTz: "UTC" });
    if (out.clock === undefined) throw new Error(`premise: a ${period} ledger projects a clock`);
    return out.clock;
  };
  const down = (c: Clock) => clockLabelAt(c, c.anchorAtWallMs, 0, 0, "down");
  const up = (c: Clock) => clockLabelAt(c, c.anchorAtWallMs, 0, 0, "up");

  it("a period whose override differs from the scalar is flagged: the countdown is null, the up clock still reads", () => {
    const shorter = scalar - 300;
    expect(shorter, "premise: a real override that differs").not.toBe(scalar);
    const c = clockIn("P1", { P1: scalar, P2: shorter, P3: scalar }, 300);
    expect(c.unevenPeriods, "P1's own override equals the scalar: not flagged").toBeUndefined();
    expect(down(c), "P1 counts down from the scalar, correctly").toBe(spell(scalar - 300));
    // P2 is the uneven one (the fold needs P2 reached: a period marker first).
    const two = clockIn("P2", { P1: scalar, P2: shorter, P3: scalar }, 300);
    expect(two.unevenPeriods).toBe(true);
    expect(two.nominalSeconds, "the wire still carries the scalar ceiling the up clock holds against").toBe(scalar);
    expect(down(two), "no countdown from a length that may be wrong").toBeNull();
    expect(up(two), "the up clock is unchanged").toBe("05:00");
  });

  it("no override, an override equal to the scalar for every period, or an override for ANOTHER label: nothing is flagged and the countdown reads", () => {
    const cases: [string, Record<string, number> | undefined][] = [
      ["no periodSeconds", undefined],
      ["every period equals the scalar", { P1: scalar, P2: scalar, P3: scalar }],
      ["only P3 overridden, clock in P1", { P3: scalar - 300 }],
    ];
    let checked = 0;
    for (const [name, overrides] of cases) {
      const c = clockIn("P1", overrides, 300);
      expect(c.unevenPeriods, name).toBeUndefined();
      expect("unevenPeriods" in c, `${name}: the key is absent, not undefined`).toBe(false);
      expect(down(c), name).toBe(spell(scalar - 300));
      checked++;
    }
    expect(checked).toBe(cases.length);
  });

  it("the SAME clock without the flag counts down: the null is the flag's, not the clock's", () => {
    const flagged = clockIn("P2", { P1: scalar, P2: scalar - 300, P3: scalar });
    const plain: Clock = { ...flagged };
    delete plain.unevenPeriods;
    expect(down(plain), "premise: without the flag the same clock counts down").toBe(spell(scalar - 300));
    expect(down(flagged)).toBeNull();
  });
});

// ── the reading ───────────────────────────────────────────────────────────────────────────────────────────────────────
describe("clockReadingAt — the ONE ticking arithmetic", () => {
  it("no clock → no reading (the empty case)", () => {
    expect(clockReadingAt(undefined, S0, 0, null)).toBeNull();
  });

  it("names the period and the seconds into it: running advances, paused and unbounded hold the anchor", () => {
    const running: Clock = { phase: "P2", anchorSeconds: 100, anchorAtWallMs: S0, nominalSeconds: 1_200 };
    expect(clockReadingAt(running, S0 + 30_000, 0, null)).toEqual({ period: "P2", elapsed: 130 });
    expect(clockReadingAt({ ...running, running: false }, S0 + 30_000, 0, null), "paused").toEqual({ period: "P2", elapsed: 100 });
    const unbounded: Clock = { phase: "P2", anchorSeconds: 100, anchorAtWallMs: S0 };
    expect(clockReadingAt(unbounded, S0 + 30_000, 0, null), "no declared length: held").toEqual({ period: "P2", elapsed: 100 });
    // Unbounded above: it is the LABEL that caps, never the reading (a reading past the length is data, not an error).
    expect(clockReadingAt(running, S0 + TWENTY_HOURS, 0, null)!.elapsed).toBe(100 + TWENTY_HOURS / 1000);
  });

  it("never runs backwards: a wall clock behind the anchor reads the anchor; the delay and server offset apply", () => {
    const c: Clock = { phase: "P1", anchorSeconds: 761, anchorAtWallMs: S0, nominalSeconds: 1_200 };
    expect(clockReadingAt(c, S0 - 5_000, 0, null)!.elapsed).toBe(761);
    expect(clockReadingAt(c, S0 + 10_000, 3_000, null)!.elapsed, "10 s wall − 3 s delay").toBe(768);
    expect(clockReadingAt(c, S0 + 5_000 + 300_000, 0, -300_000)!.elapsed, "machine 5 min fast").toBe(766);
  });

  it("a football clock reads in its own period with the same arithmetic", () => {
    expect(clockReadingAt(FOOTBALL, S0 + 130_000, 0, 0)).toEqual({ period: "H1", elapsed: 730 });
  });

  it("the label IS the reading's arithmetic: for 50 seeded instants, up and down labels equal the hand-spelled reading (counted)", () => {
    let checked = 0;
    const clock = iceHockeyClock(0, true);
    fc.assert(
      fc.property(fc.integer({ min: 0, max: PERIOD_SECONDS * 2 * 1000 }), (ms) => {
        const now = clock.anchorAtWallMs + ms;
        const reading = clockReadingAt(clock, now, 0, 0);
        // The elapsed time the HAND way: seconds since the anchor on the server's clock (offset 0).
        expect(reading, "the reading").toEqual({ period: "P1", elapsed: ms / 1000 });
        const remaining = Math.max(0, Math.ceil(PERIOD_SECONDS - ms / 1000));
        expect(clockLabelAt(clock, now, 0, 0, "down"), `down at +${ms} ms`).toBe(spell(remaining));
        const up = ms / 1000 > PERIOD_SECONDS ? `${PERIOD_SECONDS / 60}+` : spell(Math.floor(ms / 1000));
        expect(clockLabelAt(clock, now, 0, 0, "up"), `up at +${ms} ms`).toBe(up);
        checked++;
      }),
      { numRuns: 50, seed: 20261201 },
    );
    expect(checked, "the property ran every instant it generated").toBeGreaterThanOrEqual(50);
  });
});

// ── the hook: one timer, two spellings ────────────────────────────────────────────────────────────────────────────────
describe("useOverlayClockReading — one 1 Hz timer hands the core its reading, the design's label and the model's", () => {
  const clock = iceHockeyClock(0, true);
  // The hook reads the wall clock once at mount and re-reads it from a zero-delay timer: both stubbed, so a push is read
  // against a known instant (10 s after the anchor) and no real interval outlives the test.
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    vi.stubGlobal("setInterval", (() => 1) as unknown as typeof setInterval);
    vi.stubGlobal("clearInterval", (() => {}) as typeof clearInterval);
    vi.spyOn(Date, "now").mockReturnValue(WALL_MS + 10_000);
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });
  function harness(c: Clock | undefined, direction: "up" | "down") {
    let latest: ReturnType<typeof useOverlayClockReading> | null = null;
    renderIsland(
      (p: { clock: Clock | undefined; direction: "up" | "down" }) => {
        latest = useOverlayClockReading(p.clock, "in_play", 0, () => 0, p.direction);
        return null;
      },
      { clock: c, direction },
    );
    return () => latest!;
  }

  it("down: the design's label counts down while the MODEL's label (the legacy header) keeps counting up", () => {
    const read = harness(clock, "down");
    expect(read().reading).toEqual({ period: "P1", elapsed: 10 });
    expect(read().label, "the design's spelling: remaining").toBe(spell(PERIOD_SECONDS - 10));
    expect(read().modelLabel, "the model's spelling: elapsed (today's header)").toBe(spell(10));
  });

  it("up: both spellings are the same label, equal to what the plain hook returns", () => {
    const read = harness(clock, "up");
    expect(read().label).toBe(read().modelLabel);
    let plain: string | null = null;
    renderIsland(
      (p: { clock: Clock }) => {
        plain = useOverlayClock(p.clock, "in_play", 0, () => 0);
        return null;
      },
      { clock },
    );
    expect(read().modelLabel).toBe(plain);
  });

  it("a poll that only ADDS the unequal-period flag is a NEW clock: the HOLD that follows keeps the flagged one (sameClock sees the flag)", () => {
    // A poll hands over a fresh object with identical values and must not count as a push — but a clock that differs ONLY in
    // `unevenPeriods` is a different clock. `shown` is what the HOLD (a later poll with no clock: half-time) re-reads, so a
    // stale `shown` would put the old numeric countdown back on air.
    let latest: ReturnType<typeof useOverlayClockReading> | null = null;
    const island = renderIsland(
      (p: { clock: Clock | undefined }) => {
        latest = useOverlayClockReading(p.clock, "in_play", 0, () => 0, "down");
        return null;
      },
      { clock: clock as Clock | undefined },
    );
    expect(latest!.label, "premise: the plain clock counts down").toBe(spell(PERIOD_SECONDS - 10));
    island.rerender({ clock: { ...clock, unevenPeriods: true } });
    expect(latest!.label, "the flagged poll: no countdown").toBeNull();
    island.rerender({ clock: undefined });
    expect(latest!.label, "the HOLD keeps the flagged clock, not the plain one it replaced").toBeNull();
  });

  it("no clock: nothing at all (the empty case) — null reading, null labels", () => {
    const read = harness(undefined, "down");
    expect(read()).toEqual({ reading: null, label: null, modelLabel: null });
  });
});
