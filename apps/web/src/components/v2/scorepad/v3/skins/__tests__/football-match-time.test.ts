// S2-5 ruling 108 (design §7.4) — football's clock reads MATCH time.
//
// One `it` per vector row, every expected string written by hand from the
// rule, never asked of the code: a period starts at the sum of the nominal
// lengths before it (F8's rule, the engine's `phaseLengths`), and past its own
// nominal end the clock reads the time PASSED in added time, `90+2:30` at
// 92:30 (ruling 109, owner, 2026-11-08: "A"). The phone plan mirrors these
// vectors, so a row changed here is a row changed there.
import { describe, expect, it } from "vitest";
import { addedMinutesAt, clockPeriodsOf, matchClock, matchMinute } from "../football-match-time";
import { matchTimeCfgOf } from "../football-match-time-cfg";
import { buildFootballClock, buildScorebug, readClock } from "../football";
import { buildClock } from "../period-shared";
import type { PadHostView } from "../../types";
import { foldFootball, footballCfg } from "../../__tests__/_football-fold";
import { foldPeriod, hockey, periodCfg } from "../../__tests__/_period-fold";

const read = (cfg: unknown, period: string, elapsed: number) => matchClock({ period, elapsed }, matchTimeCfgOf(cfg));
const minute = (cfg: unknown, period: string, elapsed: number) => matchMinute({ period, elapsed }, matchTimeCfgOf(cfg));

const viewOf = (cfg: unknown, state: unknown): PadHostView => ({
  cfg,
  state,
  summary: {},
  phase: "live",
  band: 3,
  entitlements: {},
  personNames: {},
  squads: {
    home: { entrantId: "H", members: [], subsUsed: 0, exemptUsed: {} },
    away: { entrantId: "A", members: [], subsUsed: 0, exemptUsed: {} },
  },
  events: [],
  contextOverrides: {},
  stageKind: null,
  canOrganise: true,
  entrantNames: {},
});

describe("matchClock — the first half, 2 × 45 (engine defaults)", () => {
  it("{H1, 0} reads 0:00", () => expect(read({}, "H1", 0)).toBe("0:00"));
  it("{H1, 65} reads 1:05", () => expect(read({}, "H1", 65)).toBe("1:05"));
  it("{H1, 2699} reads 44:59", () => expect(read({}, "H1", 2699)).toBe("44:59"));
  it("{H1, 2700} reads 45:00 — the nominal end is still regulation", () => expect(read({}, "H1", 2700)).toBe("45:00"));
  it("{H1, 2759} reads 45+0:59", () => expect(read({}, "H1", 2759)).toBe("45+0:59"));
  it("{H1, 2760} reads 45+1:00", () => expect(read({}, "H1", 2760)).toBe("45+1:00"));
});

describe("matchClock — the second half starts at 45:00", () => {
  it("{H2, 0} reads 45:00", () => expect(read({}, "H2", 0)).toBe("45:00"));
  it("{H2, 1320} reads 67:00", () => expect(read({}, "H2", 1320)).toBe("67:00"));
  it("{H2, 2699} reads 89:59", () => expect(read({}, "H2", 2699)).toBe("89:59"));
  it("{H2, 2850} reads 90+2:30 (ruling 109)", () => expect(read({}, "H2", 2850)).toBe("90+2:30"));
  it("{H2, 2880} reads 90+3:00", () => expect(read({}, "H2", 2880)).toBe("90+3:00"));
  it("{H2, 3360} reads 90+11:00", () => expect(read({}, "H2", 3360)).toBe("90+11:00"));
});

describe("matchClock — extra time starts at 90:00", () => {
  const et = { extraTime: { enabled: true, halfMinutes: 15 } };
  it("{ET_H1, 0} reads 90:00", () => expect(read(et, "ET_H1", 0)).toBe("90:00"));
  it("{ET_H1, 900} reads 105:00", () => expect(read(et, "ET_H1", 900)).toBe("105:00"));
  it("{ET_H2, 0} reads 105:00", () => expect(read(et, "ET_H2", 0)).toBe("105:00"));
  it("{ET_H2, 905} reads 120+0:05", () => expect(read(et, "ET_H2", 905)).toBe("120+0:05"));
});

describe("matchClock — quarters (halves: 4) start at the sum of the ones before", () => {
  const quarters = { halves: 4, halfMinutes: 10 };
  it("{H1, 0} reads 0:00", () => expect(read(quarters, "H1", 0)).toBe("0:00"));
  it("{Q2, 0} reads 10:00", () => expect(read(quarters, "Q2", 0)).toBe("10:00"));
  it("{Q3, 125} reads 22:05", () => expect(read(quarters, "Q3", 125)).toBe("22:05"));
  it("{Q4, 660} reads 40+1:00", () => expect(read(quarters, "Q4", 660)).toBe("40+1:00"));
});

describe("matchClock — periodSeconds overrides only UNEQUAL halves", () => {
  const unequal = { periodSeconds: { H1: 2400, H2: 2700 } };
  it("unequal {H1: 2400, H2: 2700}: {H1, 2430} reads 40+0:30", () => expect(read(unequal, "H1", 2430)).toBe("40+0:30"));
  it("unequal {H1: 2400, H2: 2700}: {H2, 0} reads 40:00", () => expect(read(unequal, "H2", 0)).toBe("40:00"));
  it("uniform {H1: 2400, H2: 2400} is ignored: {H2, 0} reads 45:00", () =>
    expect(read({ periodSeconds: { H1: 2400, H2: 2400 } }, "H2", 0)).toBe("45:00"));
});

describe("matchClock — empty and malformed input", () => {
  it("a period the cfg does not know ({ET_H1, 65} with no extra time) reads 1:05", () =>
    expect(read({}, "ET_H1", 65)).toBe("1:05"));
  it("{H1, -5} reads 0:00", () => expect(read({}, "H1", -5)).toBe("0:00"));
  it("{H1, NaN} reads 0:00", () => expect(read({}, "H1", Number.NaN)).toBe("0:00"));
  it("a negative or NaN elapsed in a LATER period reads that period's start, never earlier", () => {
    expect(read({}, "H2", -5)).toBe("45:00");
    expect(read({}, "H2", Number.NaN)).toBe("45:00");
  });
  it("a cfg the engine refuses reads as the engine's defaults", () => {
    expect(read({ halves: 3 }, "H2", 0)).toBe("45:00");
    expect(read(null, "H2", 0)).toBe("45:00");
  });
});

// The minute an entry is said with, the one BEING PLAYED, as a scoresheet and the capture app count it: 23:10 on the clock is
// the 24th minute. A period's last second is already its first added minute.
describe("matchMinute: the minute being played (ruling 109)", () => {
  const ROWS: readonly [cfg: unknown, period: string, elapsed: number, minute: string][] = [
    [{}, "H1", 0, "1′"],
    [{}, "H1", 1445, "25′"],
    [{}, "H1", 2410, "41′"],
    [{}, "H1", 2699, "45′"],
    [{}, "H1", 2700, "45+1′"],
    [{}, "H1", 2759, "45+1′"],
    [{}, "H1", 2760, "45+2′"],
    [{}, "H2", 0, "46′"],
    [{}, "H2", 2850, "90+3′"],
    [{}, "H2", 2880, "90+4′"],
    [{ extraTime: { enabled: true, halfMinutes: 15 } }, "ET_H1", 0, "91′"],
    [{ extraTime: { enabled: true, halfMinutes: 15 } }, "ET_H2", 905, "120+1′"],
    [{ halves: 4, halfMinutes: 10 }, "Q3", 125, "23′"],
    // A first half of 40:30 ends in its 41st minute, and that one is its first added minute.
    [{ periodSeconds: { H1: 2430, H2: 2400 } }, "H1", 2399, "40′"],
    [{ periodSeconds: { H1: 2430, H2: 2400 } }, "H1", 2440, "40+1′"],
    [{ periodSeconds: { H1: 2430, H2: 2400 } }, "H2", 0, "41′"],
    // Nothing to read is the period's start, and a period the rules do not have counts its own minutes, as the clock does.
    [{}, "H2", -5, "46′"],
    [{}, "H1", Number.NaN, "1′"],
    [{}, "ET_H1", 65, "2′"],
  ];
  it.each(ROWS)("%j {%s, %d} is %s", (cfg, period, elapsed, said) => expect(minute(cfg, period, elapsed)).toBe(said));
});

// Law 7: the referee plays at least the time announced, so the whole minutes PLAYED count: 45+2:10 is two, though the minute being played is the
// third. Over 30 the clock was left running (the engine's own form stops there).
describe("addedMinutesAt: whole minutes past the period's length", () => {
  const extraTime = { extraTime: { enabled: true, halfMinutes: 15 } };
  const quarters = { halves: 4, halfMinutes: 10 };
  const unequal = { periodSeconds: { H1: 2400, H2: 2700 } };
  it.each<[name: string, cfg: unknown, period: string, elapsed: number, minutes: number | undefined]>([
    ["45, a second before its end", {}, "H1", 2699, undefined],
    ["45, at its end", {}, "H1", 2700, undefined],
    ["45, 59 seconds over", {}, "H1", 2759, undefined],
    ["45, one minute over", {}, "H1", 2760, 1],
    ["45+2:10", {}, "H1", 2830, 2],
    ["45, 30 minutes over", {}, "H1", 4500, 30],
    ["45, 31 minutes over", {}, "H1", 4560, undefined],
    ["the second half counts from its own start", {}, "H2", 2880, 3],
    ["a quarter of 10, 59 seconds over", quarters, "Q3", 659, undefined],
    ["a quarter of 10, two minutes over", quarters, "Q3", 720, 2],
    ["extra time of 15, one minute over", extraTime, "ET_H2", 960, 1],
    ["a first half of 40, 40+1:00", unequal, "H1", 2460, 1],
    ["and its second half of 45, 41:00 played", unequal, "H2", 2460, undefined],
    ["a period the rules do not have", {}, "ET_H1", 3000, undefined],
    ["no number", {}, "H1", Number.NaN, undefined],
  ])("%s", (_, cfg, period, elapsed, minutes) => expect(addedMinutesAt({ period, elapsed }, matchTimeCfgOf(cfg))).toBe(minutes));
  it("without a reading", () => expect(addedMinutesAt(undefined, matchTimeCfgOf({}))).toBeUndefined());
});

describe("the football skin shows match time; hockey is unchanged", () => {
  it("buildFootballClock's display reads match time, from a real fold in H2", () => {
    const cfg = footballCfg();
    const state = foldFootball(cfg, [["core.start"], ["football.period", { phase: "HT" }]]);
    expect(state.phase).toBe("H2");
    const spec = buildFootballClock(viewOf(cfg, state))!;
    expect(spec.period).toBe("H2");
    expect(spec.display!(0)).toBe("45:00");
    expect(spec.display!(1320)).toBe("67:00");
  });

  it("a period the cfg no longer has comes after those it has: a time from the one before does not take the clock away", () => {
    const state = { phase: "ET_H1", asOf: { period: "H2", elapsed: 2760 } };
    expect(buildFootballClock(viewOf(footballCfg(), state as never))).toMatchObject({ period: "ET_H1", shared: true });
    expect(buildFootballClock(viewOf(footballCfg(), state as never))!.seed, "nor does it floor this one").toBeUndefined();
  });

  it("the display follows the cfg the view carries (quarters)", () => {
    const cfg = footballCfg({ halves: 4, halfMinutes: 10 });
    const state = foldFootball(cfg, [["core.start"], ["football.period", { phase: "QT" }]]);
    expect(state.phase).toBe("Q2");
    expect(buildFootballClock(viewOf(cfg, state))!.display!(30)).toBe("10:30");
  });

  it("hockey's buildClock spec is shared, and has no match-time display", () => {
    const cfg = periodCfg(hockey);
    const state = foldPeriod(hockey, cfg, [["core.start"]]);
    const spec = buildClock(viewOf(cfg, state))!;
    expect(spec).not.toBeNull();
    expect(spec.shared).toBe(true);
    expect(spec).not.toHaveProperty("display");
  });

  it("readClock reads the fold's asOf in match time", () => {
    expect(readClock({ asOf: { period: "H2", elapsed: 1320 } }, "H2", {})).toBe("67:00");
    expect(readClock({ asOf: { period: "H2", elapsed: 2850 } }, "H2", {})).toBe("90+2:30");
  });

  it("the board shows the running clock, as the bar beside it does, and never one behind the ledger", () => {
    const cfg = footballCfg();
    const goalAt = (elapsed: number) => foldFootball(cfg, [["core.start"], ["football.goal", { by: "H", at: { period: "H1", elapsed } }]]);
    const board = (state: unknown, clockAt?: PadHostView["clockAt"]) =>
      buildScorebug({ ...viewOf(cfg, state), ...(clockAt === undefined ? {} : { clockAt }) }, (key) => key).strip.find(({ id }) => id === "clock")?.value;
    const started = foldFootball(cfg, [["core.start"]]);

    expect(board(started, { period: "H1", elapsed: 3 }), "no entry has a time yet").toBe("0:03");
    expect(board(goalAt(1202), { period: "H1", elapsed: 1238 }), "after the last entry").toBe("20:38");
    expect(board(goalAt(1202), { period: "H1", elapsed: 1190 }), "another screen's entry is newer than this pad's clock").toBe("20:02");
    expect(board(goalAt(1202)), "a pad that does not know the time").toBe("20:02");
    expect(board(started), "nor does the ledger").toBeUndefined();
    // The render between a whistle and the pad's clock moving on: a time of the first half is no time of the second.
    const second = foldFootball(cfg, [["core.start"], ["football.period", { phase: "HT" }]]);
    expect(board(second, { period: "H1", elapsed: 2700 })).toBeUndefined();
    expect(board(second, { period: "H2", elapsed: 12 })).toBe("45:12");
    const secondHalfGoal = foldFootball(cfg, [["core.start"], ["football.period", { phase: "HT" }], ["football.goal", { by: "A", at: { period: "H2", elapsed: 60 } }]]);
    expect(board(secondHalfGoal, { period: "H1", elapsed: 2700 }), "the ledger is in the second half already").toBe("46:00");
    // The bar and the board say one time.
    expect(buildFootballClock(viewOf(cfg, second))!.display!(12)).toBe("45:12");
  });
});

// S2-5 ruling 110: the viewers' overlay shows a football clock only in a clock period, and reads a period after the
// anchor's as starting from its own start — so the list is the engine's period order (F8), written here by hand.
describe("clockPeriodsOf — the clock periods, in match order (ruling 110)", () => {
  it("halves, then extra time when it is enabled", () => {
    expect(clockPeriodsOf(matchTimeCfgOf({}))).toEqual(["H1", "H2"]);
    expect(clockPeriodsOf(matchTimeCfgOf({ extraTime: { enabled: true, halfMinutes: 15 } }))).toEqual([
      "H1",
      "H2",
      "ET_H1",
      "ET_H2",
    ]);
  });

  it("quarters at halves: 4", () => {
    expect(clockPeriodsOf(matchTimeCfgOf({ halves: 4, halfMinutes: 20 }))).toEqual(["H1", "Q2", "Q3", "Q4"]);
  });
});

