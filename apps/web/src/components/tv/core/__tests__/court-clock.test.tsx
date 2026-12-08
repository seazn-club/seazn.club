// The court board's REAL match clock (owner, 2026-12-08): football, hockey and ice hockey show the sport's own clock with its period,
// as the stream overlay does. Every case is a real engine ledger (each payload parsed by the module's own schema and folded under the
// write path's gate), read by the TV's own server step (`tvClockFactsOf`) and drawn by the screen a TV mounts (`TvScreen`, the real
// live hook on fake timers).
//
// Two witnesses per case, so neither a shared bug nor a second rule can hide:
//  - the LITERAL reading, from the sport's rule (football reads match time: the second half starts at 45:00 and added time is 90+2:00;
//    hockey counts up and reads 15+ past a quarter; ice hockey counts down) with the word from the dictionary;
//  - the overlay's own cell for the SAME ledger at the SAME instant (`clockCellOf` over `group1Frame`), in all four locales.
//
// The device's date is years away from the server's in every test: the screen never compares the two.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { SIM_CONFIGS, forEachSport } from "@seazn/engine/testkit";
import { propsOf, renderIsland } from "@/components/__tests__/_hook-harness";
import { kioskWordsFrom } from "@/components/kiosk/kiosk-words";
import { clockCellOf } from "@/components/overlay/designs/clock-goal/clock-cell";
import { PLAY_WORD_KEYS, intervalLabel, periodLabel, shootoutWord } from "@/components/overlay/designs/clock-goal/labels";
import { footballFull, started } from "@/components/overlay/designs/clock-goal/__tests__/_break-frames";
import { dictOf, group1Frame, liveOf, msgOf } from "@/components/overlay/designs/clock-goal/__tests__/_group1-frames";
import { inShootout, kick } from "@/components/overlay/designs/clock-goal/__tests__/_shootout-rigs";
import { LOCALES, type Locale } from "@/lib/i18n-constants";
import type { OverlayMsg } from "@/lib/overlay-model";
import { CLOCK_SPORT_KEYS } from "@/lib/sport-clock";
import { AWAY, HOME, PERSON_LEDGERS, T0, newLedger, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import { unavailableCourtView, type CourtView } from "@/server/tv/court-view";
import { tvClockFactsOf, type TvClockFacts } from "@/server/tv/match-clock";
import { STANDINGS, matchOf, partOf, textOf } from "../../designs/__tests__/_frame";
import type { TvFrame } from "../../designs/types";
import { TvStage } from "../tv-stage";
import { tvClockWordsFrom, tvLabelsFrom, tvReplacedLabelsFrom } from "../tv-labels";
import { TvScreen, type TvScreenProps } from "../tv-screen";
import { LIVE_POLL_MS, POLL_MS, type TvLiveDeps } from "../use-tv-live";

/** The TV's own date: years off the server's. */
const DEVICE_NOW = Date.parse("2019-03-04T05:06:07.000Z");
beforeEach(() => vi.useFakeTimers({ now: DEVICE_NOW }));
afterEach(() => vi.useRealTimers());
const advance = (ms: number) => vi.advanceTimersByTimeAsync(ms);

const factsOf = (rig: LedgerRig): TvClockFacts | null => tvClockFactsOf("fx-ledger", rig.inputs(), rig.events.length);
/** The server's time `afterS` seconds after the clock's anchor (the last event's stamp where there is no clock to anchor on). */
const serverMsOf = (rig: LedgerRig, afterS: number): number => (liveOf(rig).clock?.anchorAtWallMs ?? T0 + rig.events.length * 1000) + afterS * 1000;

const clock = (rig: LedgerRig, period: string, elapsed: number, running: boolean) => rig.add(`${rig.key}.clock`, { running, at: { period, elapsed } });
const period = (rig: LedgerRig, phase: string) => rig.add("football.period", { phase });
/** The period kernel's own next whistle (`summary().detail.nextAdvance`), `times` over. */
function whistle(rig: LedgerRig, times = 1): void {
  for (let i = 0; i < times; i++) rig.add(`${rig.key}.period.advance`, { to: (rig.summary().detail as { nextAdvance: string }).nextAdvance });
}
function whistleTo(rig: LedgerRig, phase: string): void {
  for (let i = 0; i < 12 && (rig.summary().detail as { phase: string }).phase !== phase; i++) whistle(rig);
  expect((rig.summary().detail as { phase: string }).phase, `premise: the ledger reached ${phase}`).toBe(phase);
}
const doing = <R extends LedgerRig>(rig: R, ...steps: ((r: R) => unknown)[]): R => {
  for (const step of steps) step(rig);
  return rig;
};

type Cell = { reading: string; period: string | null };
type Case = { name: string; sport: string; rig: () => LedgerRig; afterS?: number; want: (m: OverlayMsg) => Cell | null };

const reading = (value: string, key: string, vars?: Record<string, string | number>) => (m: OverlayMsg): Cell => ({ reading: value, period: m(key, vars) });
const word = (key: string, vars?: Record<string, string | number>) => (m: OverlayMsg): Cell => ({ reading: m(key, vars), period: null });
const ordinal = (value: string, n: number) => (m: OverlayMsg): Cell => ({ reading: value, period: m("overlay.period.ordinal", { ordinal: m(`overlay.ordinal.${n}`) }) });

const intoEt = () => doing(footballFull(), (r) => period(r, "HT"), (r) => period(r, "FT"));
const iceOvertime = () => doing(started("icehockey"), (r) => whistleTo(r, "OT"));
const hockeyOvertime = () =>
  doing(started("hockey", { ...(SIM_CONFIGS.hockey as object), overtime: { kind: "sudden_death", minutes: 5 } }), (r) => whistleTo(r, "OT"));

const CASES: Case[] = [
  { name: "running in the first half", sport: "football", rig: footballFull, afterS: 90, want: reading("1:30", "overlay.period.H1") },
  { name: "stopped", sport: "football", rig: () => doing(footballFull(), (r) => clock(r, "H1", 600, false)), afterS: 300, want: reading("10:00", "overlay.period.H1") },
  { name: "started again", sport: "football", rig: () => doing(footballFull(), (r) => clock(r, "H1", 600, false), (r) => clock(r, "H1", 600, true)), afterS: 30, want: reading("10:30", "overlay.period.H1") },
  { name: "half time", sport: "football", rig: () => doing(footballFull(), (r) => period(r, "HT")), want: word("overlay.clock.ht") },
  { name: "second half, from 45:00", sport: "football", rig: () => doing(footballFull(), (r) => period(r, "HT"), (r) => clock(r, "H2", 0, true)), afterS: 1090, want: reading("63:10", "overlay.period.H2") },
  { name: "added time", sport: "football", rig: () => doing(footballFull(), (r) => period(r, "HT"), (r) => clock(r, "H2", 2700, true)), afterS: 120, want: reading("90+2:00", "overlay.period.H2") },
  { name: "full time before extra time", sport: "football", rig: intoEt, want: word("overlay.clock.ft") },
  { name: "extra time", sport: "football", rig: () => doing(intoEt(), (r) => clock(r, "ET_H1", 0, true)), afterS: 65, want: reading("91:05", "overlay.period.ET_H1") },
  { name: "extra time's half time", sport: "football", rig: () => doing(intoEt(), (r) => clock(r, "ET_H1", 0, true), (r) => period(r, "ET_HT")), want: word("overlay.clock.etHt") },
  { name: "penalty shoot-out", sport: "football", rig: () => inShootoutWithClock("football"), want: word("overlay.clock.shootout.football") },
  { name: "after two kicks", sport: "football", rig: () => doing(inShootoutWithClock("football"), (r) => kick(r, HOME, true), (r) => kick(r, AWAY, false)), want: word("overlay.clock.shootout.football") },
  { name: "running in quarter 1", sport: "hockey", rig: () => started("hockey"), afterS: 75, want: reading("01:15", "overlay.period.Q", { n: 1 }) },
  { name: "stopped", sport: "hockey", rig: () => doing(started("hockey"), (r) => clock(r, "Q1", 300, false)), afterS: 60, want: reading("05:00", "overlay.period.Q", { n: 1 }) },
  { name: "past the quarter's length", sport: "hockey", rig: () => doing(started("hockey"), (r) => clock(r, "Q1", 890, true)), afterS: 30, want: reading("15+", "overlay.period.Q", { n: 1 }) },
  { name: "end of quarter 1", sport: "hockey", rig: () => doing(started("hockey"), (r) => whistle(r)), want: word("overlay.clock.endQ", { n: 1 }) },
  { name: "half time", sport: "hockey", rig: () => doing(started("hockey"), (r) => whistle(r, 2)), want: word("overlay.clock.ht") },
  { name: "quarter 3", sport: "hockey", rig: () => doing(started("hockey"), (r) => whistle(r, 2), (r) => clock(r, "Q3", 0, true)), afterS: 5, want: reading("00:05", "overlay.period.Q", { n: 3 }) },
  { name: "overtime", sport: "hockey", rig: () => doing(hockeyOvertime(), (r) => clock(r, "OT", 0, true)), afterS: 61, want: reading("01:01", "overlay.period.OT") },
  { name: "shoot-out", sport: "hockey", rig: () => inShootout("hockey"), want: word("overlay.clock.shootout.hockey") },
  { name: "counting down in the first period", sport: "icehockey", rig: () => started("icehockey"), afterS: 75, want: ordinal("18:45", 1) },
  { name: "stopped", sport: "icehockey", rig: () => doing(started("icehockey"), (r) => clock(r, "P1", 300, false)), afterS: 60, want: ordinal("15:00", 1) },
  { name: "end of the first period", sport: "icehockey", rig: () => doing(started("icehockey"), (r) => whistle(r)), want: (m) => ({ reading: m("overlay.clock.endOrdinal", { ordinal: m("overlay.ordinal.1") }), period: null }) },
  { name: "second period", sport: "icehockey", rig: () => doing(started("icehockey"), (r) => whistle(r), (r) => clock(r, "P2", 0, true)), afterS: 1, want: ordinal("19:59", 2) },
  { name: "overtime, counting down", sport: "icehockey", rig: () => doing(iceOvertime(), (r) => clock(r, "OT", 0, true)), afterS: 61, want: reading("03:59", "overlay.period.OT") },
  { name: "game-winning shots", sport: "icehockey", rig: () => inShootout("icehockey"), want: word("overlay.clock.shootout.icehockey") },
  {
    name: "periods of unequal length: no countdown",
    sport: "icehockey",
    rig: () => started("icehockey", { ...(SIM_CONFIGS.icehockey as object), periodSeconds: { P1: 900, P2: 1200, P3: 1200 } }),
    afterS: 10,
    want: () => null,
  },
];

/** Football's shoot-out, reached after the scorer had started the clock (the shared rig whistles to it). */
function inShootoutWithClock(sport: "football"): LedgerRig {
  const rig = inShootout(sport);
  expect(rig.events.some((e) => e.type === "football.clock"), "premise: the clock was started").toBe(true);
  return rig;
}

const viewWith = (sportKey: string, facts: TvClockFacts | null, over: Partial<CourtView> = {}, fixtureId = "fx-1"): CourtView => ({
  ...unavailableCourtView(),
  state: "live",
  sportKey,
  palette: { sportKey },
  courtName: "Court 3",
  match: matchOf({ fixtureId, elapsed: null, clock: facts }),
  ...over,
});

/** A read that always fails: nothing but the screen's own timer can move the board. */
const silentDeps = (): Partial<TvLiveDeps<CourtView>> => ({
  read: vi.fn(async () => {
    throw new Error("offline");
  }),
  connect: vi.fn(async () => vi.fn()),
  visibility: { hidden: () => false, subscribe: () => () => {} },
  now: () => Date.now(),
  random: () => 0.5,
});

function props(view: CourtView, serverMs: number, opts: { locale?: Locale; deps?: Partial<TvLiveDeps<CourtView>> } = {}): TvScreenProps {
  const locale = opts.locale ?? "en";
  const dict = dictOf(locale);
  return {
    code: "K7M2QX9P",
    init: { view, scoring: null, serverTime: new Date(serverMs).toISOString() },
    realtime: false,
    origin: "https://seazn.example",
    locale,
    labels: tvLabelsFrom(dict),
    replacedLabels: tvReplacedLabelsFrom(dict),
    clockWords: tvClockWordsFrom(dict),
    chrome: kioskWordsFrom(dict),
    seams: { live: opts.deps ?? silentDeps(), activity: () => () => {} },
  };
}

const cellOnBoard = (markup: string): Cell | null => {
  const value = partOf(markup, "tv-clock");
  if (value === null) return null;
  const label = partOf(markup, "tv-period");
  return { reading: textOf(value), period: label === null ? null : textOf(label) };
};

function mount(p: TvScreenProps) {
  const island = renderIsland(TvScreen, p);
  const frame = (): TvFrame => propsOf(island.tree().find((e) => e.type === TvStage)!)["frame"] as TvFrame;
  const markup = () => renderToStaticMarkup(createElement(TvStage, { frame: frame() }));
  return { ...island, frame, markup, cell: () => cellOnBoard(markup()) };
}

const overlayCell = (rig: LedgerRig, afterS: number, locale: Locale): Cell | null => {
  const cell = clockCellOf(group1Frame(rig, { clockAfterS: afterS, msg: msgOf(locale) }));
  if (cell === null) return null;
  return cell.kind === "word" ? { reading: cell.word, period: null } : { reading: cell.reading, period: cell.period };
};

describe("the court board's match clock, from a real ledger to the drawn board", () => {
  it("premise: every clock sport has cases, running, stopped and in a break or shoot-out", () => {
    for (const sport of CLOCK_SPORT_KEYS) expect(CASES.filter((c) => c.sport === sport).length, sport).toBeGreaterThanOrEqual(6);
    expect(new Set(CASES.map((c) => c.sport))).toEqual(new Set(CLOCK_SPORT_KEYS));
  });

  it("draws what the sport's rule says, and what the stream overlay says, in all four locales (counted)", () => {
    let checked = 0;
    for (const c of CASES) {
      const rig = c.rig();
      const facts = factsOf(rig);
      expect(facts, `${c.sport}, ${c.name}: premise, the clock was started`).not.toBeNull();
      for (const locale of LOCALES) {
        const screen = mount(props(viewWith(c.sport, facts), serverMsOf(rig, c.afterS ?? 0), { locale }));
        const drawn = screen.cell();
        expect(drawn, `${c.sport}, ${c.name} (${locale})`).toEqual(c.want(msgOf(locale)));
        expect(drawn, `${c.sport}, ${c.name} (${locale}): as the overlay draws it`).toEqual(overlayCell(rig, c.afterS ?? 0, locale));
        screen.unmount();
        checked++;
      }
    }
    expect(checked, "cases × locales").toBe(CASES.length * LOCALES.length);
    expect(checked).toBeGreaterThan(0);
  });

  // The TV has no dictionary of its own: it is handed `PLAY_WORD_KEYS`. A word the shared rule asks for outside that list would
  // reach a TV as its key.
  it("the TV is handed every word the shared rule can ask for, and no other, in all four locales (counted)", () => {
    const asked = new Set<string>();
    const record: OverlayMsg = (key) => {
      asked.add(key);
      return key;
    };
    const numbered = (prefix: string) => [1, 2, 3, 4, 5].map((n) => `${prefix}${n}`);
    const phases = ["H1", "H2", "ET_H1", "ET_H2", "OT", ...numbered("OT"), ...numbered("Q"), ...numbered("P")];
    for (const plan of [undefined, ["H1", "H2"], ["H1", "Q2", "Q3", "Q4"]]) {
      for (const phase of phases) {
        periodLabel(phase, plan, record);
        for (const kind of ["half_time", "period_break"]) intervalLabel({ kind, closedPhase: phase } as never, plan, record);
      }
    }
    for (const sport of CLOCK_SPORT_KEYS) shootoutWord(sport, record);
    expect([...asked].sort()).toEqual([...PLAY_WORD_KEYS].sort());

    let checked = 0;
    for (const locale of LOCALES) {
      const words = tvClockWordsFrom(dictOf(locale));
      for (const key of asked) {
        expect(dictOf(locale)[key], `${locale} ${key}`).toBeTruthy();
        expect(words[key], `${locale} ${key}`).toBe(dictOf(locale)[key]);
        checked++;
      }
    }
    expect(checked).toBe(asked.size * LOCALES.length);
    expect(checked).toBeGreaterThan(0);
  });

  it("nothing until the scorer starts the clock, and nothing again once the only start is voided", () => {
    let checked = 0;
    for (const sport of CLOCK_SPORT_KEYS) {
      const rig = newLedger(sport, sport === "football" ? {} : { variant: sport === "hockey" ? "fih-shootout" : "iihf" });
      rig.add("core.start", {});
      expect(factsOf(rig), `${sport}: started, no clock yet`).toBeNull();
      const first = clock(rig, sport === "football" ? "H1" : sport === "hockey" ? "Q1" : "P1", 0, true);
      expect(factsOf(rig), `${sport}: premise, the start is read`).not.toBeNull();
      rig.voidOf(first);
      expect(factsOf(rig), `${sport}: the start taken back`).toBeNull();
      const screen = mount(props(viewWith(sport, factsOf(rig)), serverMsOf(rig, 30)));
      expect(screen.cell(), sport).toBeNull();
      screen.unmount();
      checked++;
    }
    expect(checked).toBe(CLOCK_SPORT_KEYS.size);
  });

  it("an empty ledger has no clock", () => {
    expect(factsOf(newLedger("football"))).toBeNull();
  });

  it("only a sport with a match clock of its own has one, over every registered sport's real ledger", () => {
    let checked = 0;
    forEachSport(({ key }) => {
      const build = PERSON_LEDGERS[key];
      expect(build, `premise: a ledger for ${key}`).toBeDefined();
      expect(factsOf(build!().rig) !== null, key).toBe(CLOCK_SPORT_KEYS.has(key));
      checked++;
    });
    expect(checked).toBeGreaterThan(CLOCK_SPORT_KEYS.size);
  });

  it("carries the clock's numbers only: no person, no team", () => {
    const rig = doing(inShootoutWithClock("football"), (r) => kick(r, HOME, true), (r) => kick(r, AWAY, false));
    expect(rig.events.some((e) => JSON.stringify(e.payload).includes("-p9")), "premise: the kicks name their takers").toBe(true);
    const facts = factsOf(rig)!;
    expect(facts.shootout).toMatchObject({ taken: 2 });
    expect(JSON.stringify(facts)).not.toMatch(/[HA]-p\d|"H"|"A"/);
  });
});

describe("the court board's match clock between answers", () => {
  const secondHalf = () => doing(footballFull(), (r) => period(r, "HT"), (r) => clock(r, "H2", 0, true));

  it("counts up on its own with no answer at all, and keeps its period", async () => {
    const rig = secondHalf();
    const s = mount(props(viewWith("football", factsOf(rig)), serverMsOf(rig, 1090)));
    const label = msgOf("en")("overlay.period.H2");
    expect(s.cell()).toEqual({ reading: "63:10", period: label });
    await advance(1_000);
    expect(s.cell()).toEqual({ reading: "63:11", period: label });
    await advance(54_000);
    expect(s.cell(), "past the 20 s that marks the feed stale").toEqual({ reading: "64:05", period: label });
    s.unmount();
    expect(vi.getTimerCount(), "closed: no timer left behind").toBe(0);
  });

  it("counts DOWN on its own in ice hockey", async () => {
    const rig = started("icehockey");
    const s = mount(props(viewWith("icehockey", factsOf(rig)), serverMsOf(rig, 75)));
    expect(s.cell()!.reading).toBe("18:45");
    await advance(5_000);
    expect(s.cell()!.reading).toBe("18:40");
    s.unmount();
  });

  it("a stopped clock stays stopped, with no timer of its own", async () => {
    const running = footballFull();
    const stopped = doing(footballFull(), (r) => clock(r, "H1", 600, false));
    const held = (rig: LedgerRig) => {
      const s = mount(props(viewWith("football", factsOf(rig)), serverMsOf(rig, 0)));
      const timers = vi.getTimerCount();
      return { s, timers };
    };
    const a = held(running);
    a.s.unmount();
    const b = held(stopped);
    expect(b.timers, "fewer timers than a running clock").toBeLessThan(a.timers);
    await advance(60_000);
    expect(b.s.cell()!.reading).toBe("10:00");
    b.s.unmount();
  });

  /** A server whose clock is `skew` ahead of the TV's, answering after the next latency in the list. */
  function laggingFeed(view: () => CourtView, skew: number, latencies: readonly number[]) {
    let call = 0;
    const read = vi.fn(async () => {
      const answeredAt = Date.now() + skew;
      const wait = latencies[call++ % latencies.length]!;
      await new Promise((done) => setTimeout(done, wait));
      return { view: view(), scoring: null, serverTime: new Date(answeredAt).toISOString() };
    });
    return { read, deps: { ...silentDeps(), read } };
  }
  const seconds = (cell: Cell): number => {
    const [m, s] = cell.reading.split(":");
    return Number(m) * 60 + Number(s);
  };

  it("never steps backwards between reads, however late each answer arrives, and never runs ahead of the server", async () => {
    const rig = footballFull();
    const view = viewWith("football", factsOf(rig));
    const anchor = liveOf(rig).clock!.anchorAtWallMs;
    const skew = anchor + 100_000 - DEVICE_NOW; // the server says 100 s into the half now
    // The first paint was 2.5 s old by the time the TV had it, then reads of very different ages (each under the 8 s deadline).
    const feed = laggingFeed(() => view, skew, [3_000, 200, 4_500, 6_000, 100, 2_500, 7_000]);
    const s = mount(props(view, anchor + 97_500, { deps: feed.deps }));
    let last = seconds(s.cell()!);
    expect(last, "premise: the first paint is the old number").toBe(97);
    let samples = 0;
    let closest = Number.POSITIVE_INFINITY;
    for (let i = 0; i < 320; i++) {
      await advance(250);
      const shown = seconds(s.cell()!);
      const truth = (Date.now() + skew - anchor) / 1000;
      expect(shown, `sample ${i}: backwards`).toBeGreaterThanOrEqual(last);
      expect(shown, `sample ${i}: ahead of the server`).toBeLessThanOrEqual(truth);
      closest = Math.min(closest, truth - shown);
      last = shown;
      samples++;
    }
    expect(samples).toBe(320);
    expect(feed.read.mock.calls.length, "premise: many answers landed").toBeGreaterThanOrEqual(7);
    expect(closest, "a quick answer brought the board within a second or so").toBeLessThan(1.5);
    expect((Date.now() + skew - anchor) / 1000 - last, "and it stayed there").toBeLessThan(2.5);
    s.unmount();
  });

  it("a TV whose clock is reset between reads (an hour either way) is right again after the next answer", async () => {
    let checked = 0;
    for (const jump of [3_600_000, -3_600_000]) {
      vi.setSystemTime(DEVICE_NOW);
      const rig = footballFull();
      const view = viewWith("football", factsOf(rig));
      const anchor = liveOf(rig).clock!.anchorAtWallMs;
      let skew = anchor + 100_000 - Date.now();
      const feed = laggingFeed(() => view, 0, [100]);
      // The server's own clock does not jump with the TV's: answers are stamped from `skew`, re-based when the TV's clock moves.
      feed.read.mockImplementation(async () => {
        const answeredAt = Date.now() + skew;
        await new Promise((done) => setTimeout(done, 100));
        return { view, scoring: null, serverTime: new Date(answeredAt).toISOString() };
      });
      const s = mount(props(view, anchor + 100_000, { deps: feed.deps }));
      await advance(2_000);
      vi.setSystemTime(Date.now() + jump);
      skew -= jump;
      await advance(LIVE_POLL_MS + 2_000);
      const truth = (Date.now() + skew - anchor) / 1000;
      const shown = seconds(s.cell()!);
      expect(Math.abs(truth - shown), `a ${jump} ms reset: ${shown} against ${truth}`).toBeLessThan(2.5);
      s.unmount();
      checked++;
    }
    expect(checked).toBe(2);
  });

  it("a new answer with a stop, then a start, is followed", async () => {
    const rig = footballFull();
    let facts = factsOf(rig);
    let server = serverMsOf(rig, 100);
    const read = vi.fn(async () => ({ view: viewWith("football", facts), scoring: null, serverTime: new Date(server + (Date.now() - DEVICE_NOW)).toISOString() }));
    const s = mount(props(viewWith("football", facts), server, { deps: { ...silentDeps(), read } }));
    expect(s.cell()!.reading).toBe("1:40");
    clock(rig, "H1", 103, false);
    facts = factsOf(rig);
    await advance(LIVE_POLL_MS);
    expect(s.cell()!.reading, "stopped at the number the scorer stopped on").toBe("1:43");
    await advance(2_000);
    expect(s.cell()!.reading).toBe("1:43");
    const resumed = clock(rig, "H1", 103, true);
    facts = factsOf(rig);
    server = Date.parse(resumed.recordedAt) - (Date.now() - DEVICE_NOW);
    await advance(3_000 + 4_000);
    expect(seconds(s.cell()!), "running again").toBeGreaterThan(103);
    s.unmount();
  });

  it("the next match on the court never wears the last one's clock", async () => {
    const first = secondHalf();
    // The next match's half-time whistle was taken back after the second half had been started: it has a clock, and none to show.
    const next = footballFull();
    const half = period(next, "HT");
    clock(next, "H2", 0, true);
    next.voidOf(half);
    const nextFacts = factsOf(next)!;
    expect(nextFacts, "premise: a started match with nothing to draw").toMatchObject({ clock: null, intermission: null, shootout: null });
    const read = vi.fn(async () => ({ view: viewWith("football", nextFacts, {}, "fx-2"), scoring: null, serverTime: new Date(serverMsOf(next, 0)).toISOString() }));
    const s = mount(props(viewWith("football", factsOf(first)), serverMsOf(first, 1090), { deps: { ...silentDeps(), read } }));
    expect(s.cell()!.reading, "premise: the first match's clock").toBe("63:10");
    await advance(LIVE_POLL_MS);
    expect(s.frame().match!.fixtureId, "premise: the next match is on the court").toBe("fx-2");
    expect(s.cell()).toBeNull();
    s.unmount();
  });

  it("a court that is not live draws no clock, whatever the view carries (counted)", async () => {
    const rig = secondHalf();
    const facts = factsOf(rig);
    const quiet: [string, CourtView][] = [
      ["up next", viewWith("football", facts, { state: "upnext", match: matchOf({ status: "scheduled", elapsed: null, clock: facts }) })],
      ["day over", viewWith("football", facts, { state: "standings", match: null, standings: STANDINGS })],
      ["no link", { ...viewWith("football", facts), state: "unavailable" }],
      ["live, no clock to show", viewWith("football", null)],
    ];
    let checked = 0;
    for (const [what, view] of quiet) {
      // The timers of the same screen whose view carries no clock at all: a clock nobody draws runs no timer either.
      const bare = mount(props({ ...view, match: view.match === null ? null : { ...view.match, clock: null } }, serverMsOf(rig, 1090)));
      const timers = vi.getTimerCount();
      bare.unmount();
      const s = mount(props(view, serverMsOf(rig, 1090)));
      expect(vi.getTimerCount(), `${what}: no clock timer`).toBe(timers);
      expect(s.cell(), what).toBeNull();
      await advance(POLL_MS);
      expect(s.cell(), what).toBeNull();
      s.unmount();
      expect(vi.getTimerCount(), what).toBe(0);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("the server's paint and the TV's first paint read the same, whatever the TV's date", () => {
    const rig = secondHalf();
    const serverMs = serverMsOf(rig, 1090);
    const p = props(viewWith("football", factsOf(rig)), serverMs);
    vi.setSystemTime(serverMs + 1_500); // on the server, rendering takes a moment after the read
    const painted = cellOnBoard(renderToStaticMarkup(createElement(TvScreen, p)));
    let checked = 0;
    for (const date of [DEVICE_NOW, Date.parse("2099-01-01T00:00:00.000Z")]) {
      vi.setSystemTime(date);
      const s = mount(p);
      expect(s.cell()).toEqual(painted);
      s.unmount();
      checked++;
    }
    expect(painted).toEqual({ reading: "63:10", period: msgOf("en")("overlay.period.H2") });
    expect(checked).toBe(2);
  });

  it("the first reading is the answer's own, however long the screen takes to draw it", () => {
    const rig = secondHalf();
    // 1090.5 s into the half at the answer; the answer arrived 700 ms before this paint.
    const s = mount(props(viewWith("football", factsOf(rig)), serverMsOf(rig, 1090.5), { deps: { ...silentDeps(), now: () => Date.now() - 700 } }));
    expect(s.cell()!.reading).toBe("63:10");
    s.unmount();
  });
});
