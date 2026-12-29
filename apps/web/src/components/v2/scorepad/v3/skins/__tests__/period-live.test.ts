// What is true now in a match of either hockey: the moment everything is judged at, the break, the running cards, the strength, and
// which cards can be ended (the phone pad's hockey design, sections 6 and 7, rules R1 and R4, and O2).
//
// Every state is folded by the engine, each entry by the rules the server takes a new one by. Minutes and players are the
// rulebook's: green 2 and yellow 5 minutes, 11 a side (FIH 14.1); minor 2 and major 5 minutes, 5 skaters (IIHF 16.2, 20). What the
// engine does with a card is read from its own list, not assumed.
import { describe, expect, it } from "vitest";
import { foldMatch, initSquads, type EventEnvelope } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { makeEnvelope } from "@seazn/engine/testkit";
import type { GameTimeShape } from "@/lib/period-clock";
import type { PadHostView } from "../../types";
import { hockey, icehockey, lineupsFor, nextAdvanceOf, shippedVariantCfgs, shootoutCfgOf, summaryOf, type PeriodStateLike } from "../../__tests__/_period-fold";
import { hockeySpec } from "../hockey";
import { icehockeySpec } from "../icehockey";
import { awardedMinutes, breakAfter, endRows, nowOf, runningCards, strengthNow, type RunningCard } from "../period-live";
import { boxOf, buildClock, eventTypesOf, phaseAllows, pressStamp, suspensionStamp, whistleAt, type PeriodSkinSpec, type Side } from "../period-shared";

interface Sport {
  readonly key: "hockey" | "icehockey";
  readonly module: AnySportModule;
  readonly spec: PeriodSkinSpec;
  /** The variant with a shoot-out, so one match has every phase. */
  readonly cfg: unknown;
  readonly first: string;
  readonly second: string;
  /** The first period in seconds. */
  readonly length: number;
  /** Two minutes, one short. */
  readonly short: string;
  /** Five minutes, one short. */
  readonly long: string;
  /** Off for the rest of the match. */
  readonly forGood: string;
  readonly full: number;
  /** Hockey refuses a goal without its kind. */
  readonly goalKind: Readonly<Record<string, unknown>>;
  readonly setPiece: string;
}

const FIELD: Sport = {
  key: "hockey",
  module: hockey as AnySportModule,
  spec: hockeySpec,
  cfg: shootoutCfgOf(hockey as AnySportModule).cfg,
  first: "Q1",
  second: "Q2",
  length: 900,
  short: "green",
  long: "yellow",
  forGood: "red",
  full: 11,
  goalKind: { kind: "fg" },
  setPiece: "pc",
};
const ICE: Sport = {
  key: "icehockey",
  module: icehockey as AnySportModule,
  spec: icehockeySpec,
  cfg: shootoutCfgOf(icehockey as AnySportModule).cfg,
  first: "P1",
  second: "P2",
  length: 1200,
  short: "minor",
  long: "major",
  forGood: "game_misconduct",
  full: 5,
  goalKind: {},
  setPiece: "ps",
};
const SPORTS: readonly Sport[] = [FIELD, ICE];
const VARIANTS = SPORTS.flatMap((sport) => shippedVariantCfgs(sport.module).map(({ variant, cfg }) => ({ sport: { ...sport, cfg }, name: `${sport.key} ${variant}` })));

// ---------------------------------------------------------------------------
// A ledger, and the pad's view of it
// ---------------------------------------------------------------------------

/** `takesBack`: the place in the ledger of the entry a `core.void` takes back. */
type Entry = readonly [type: string, payload?: unknown, takesBack?: number];

const at = (period: string, elapsed: number): GameTimeShape => ({ period, elapsed });
const timed = (time: GameTimeShape | null) => (time === null ? {} : { at: time });

function padOf(s: Sport, entries: readonly Entry[], clockAt?: GameTimeShape, strictFrom = 0): PadHostView {
  const lineups = lineupsFor(s.module, s.cfg);
  const events: EventEnvelope[] = entries.map(([type, payload, takesBack], seq) =>
    makeEnvelope(seq, { type, payload: payload ?? {} }, takesBack === undefined ? undefined : `e-${takesBack}`),
  );
  const state = foldMatch(s.module as never, s.cfg as never, lineups, events, { strictFromSeq: strictFrom }) as PeriodStateLike;
  return {
    cfg: s.cfg,
    state,
    summary: summaryOf(s.module, state),
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: {},
    squads: (state.squads ?? initSquads(lineups)) as PadHostView["squads"],
    events,
    foldedEvents: events,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: {},
    ...(clockAt === undefined ? {} : { clockAt }),
  };
}

const START: Entry = ["core.start"];
const undo = (place: number): Entry => ["core.void", {}, place];
const clock = (s: Sport, running: boolean, time: GameTimeShape | null): Entry => [`${s.key}.clock`, { running, ...timed(time) }];
const goal = (s: Sport, time: GameTimeShape | null = null, more: object = {}): Entry => [`${s.key}.goal`, { by: "A", ...s.goalKind, ...timed(time), ...more }];
const whistle = (s: Sport, to: string, time: GameTimeShape): Entry => [`${s.key}.period.advance`, { to, at: time }];
const card = (s: Sport, classKey: string, time: GameTimeShape | null, more: { by?: string; person?: string; minutes?: number } = {}): Entry => [
  `${s.key}.suspension.start`,
  { by: "H", class: classKey, ...timed(time), ...more },
];
/** What a tap on a row sends. */
const endOf = (s: Sport, { classKey, person }: RunningCard, time: GameTimeShape | null): Entry => [
  `${s.key}.suspension.end`,
  { by: "H", class: classKey, ...(person === null ? {} : { person }), ...timed(time) },
];
function swap(s: Sport, time: GameTimeShape | null = null): Entry {
  const { slots } = lineupsFor(s.module, s.cfg).home;
  const off = slots.at(-3)!;
  return ["core.lineup.substitution", { side: "H", off: off.personId, on: { ...off, personId: "H-b1" }, ...timed(time) }];
}

/** Start match and the clock from 0:00. */
const running = (s: Sport): readonly Entry[] => [START, clock(s, true, at(s.first, 0))];
/** The first period with its clock, up to and with the whistle. Five entries. */
const firstPeriod = (s: Sport): readonly Entry[] => [
  ...running(s),
  clock(s, false, at(s.first, s.length)),
  whistle(s, s.second, at(s.first, s.length)),
];
/** The same without a clock. Two entries. */
const withoutClock = (s: Sport): readonly Entry[] => [START, whistle(s, s.second, at(s.first, 0))];

/** On to `phase` by whistles alone. */
function onTo(s: Sport, phase: string, entries: readonly Entry[]): readonly Entry[] {
  const all = [...entries];
  for (let step = 0; step < 8; step++) {
    const { state } = padOf(s, all);
    if ((state as PeriodStateLike).phase === phase) return all;
    const next = nextAdvanceOf(s.module, state as PeriodStateLike);
    if (next === null) break;
    all.push([`${s.key}.period.advance`, { to: next }]);
  }
  throw new Error(`${s.key}: whistles alone never reach ${phase}`);
}

type EngineCard = { classKey: string; person?: string; expiresAt?: GameTimeShape };
/** The cards the engine still holds, from its own summary. */
const heldBy = (view: PadHostView) => (view.summary as { detail: { suspensions: readonly EngineCard[] } }).detail.suspensions;
const chipOf = (view: PadHostView) => (view.summary as { detail: { strength: string | null } }).detail.strength;

const cardsIn = (s: Sport, view: PadHostView) => runningCards(view, s.module, nowOf(view));
const strengthIn = (s: Sport, view: PadHostView) => strengthNow(view, s.module, nowOf(view));
const rowsIn = (s: Sport, view: PadHostView, side: Side = "home") => endRows(view, side, s.module, nowOf(view));
const breakIn = (s: Sport, view: PadHostView) => breakAfter(view, eventTypesOf(s.spec), s.module.playPhases!(s.cfg as never));
/** Class, player and time left, in the order shown. */
const shown = (cards: readonly RunningCard[]) => cards.map(({ classKey, person, left }) => [classKey, person, left]);

/** A pad before the match's first fold. */
const nothingFolded = (s: Sport): PadHostView => ({ ...padOf(s, []), state: {}, summary: undefined, events: [], foldedEvents: undefined });

// ---------------------------------------------------------------------------
// The moment
// ---------------------------------------------------------------------------

describe.each(SPORTS)("$key: nowOf", (s) => {
  it("is what the clock reads, and never before the newest entry of the period", () => {
    expect(nowOf(padOf(s, running(s), at(s.first, 65)))).toEqual(at(s.first, 65));
    const paused = [...running(s), clock(s, false, at(s.first, 300)), goal(s, at(s.first, 310))];
    expect(nowOf(padOf(s, paused, at(s.first, 300)))).toEqual(at(s.first, 310));
  });

  it("is a substitution's time too, which the state's own newest time leaves out", () => {
    const view = padOf(s, [...running(s), card(s, s.short, at(s.first, 60)), swap(s, at(s.first, 200))], at(s.first, 150));
    expect((view.state as { asOf: GameTimeShape }).asOf).toEqual(at(s.first, 60));
    expect(nowOf(view)).toEqual(at(s.first, 200));
    // Two minutes from 1:00: over by then, though at the clock's own 2:30 it was not.
    expect(cardsIn(s, view)).toEqual([]);
  });

  it("is nothing after a whistle is taken back with a card of that break still standing, until the card goes too", () => {
    const { first, second, length, short, long, full } = s;
    // Five minutes from 1:40 before the end run into the second period. The period is ended 30 seconds early, by mistake.
    const ledger = [
      ...running(s),
      card(s, long, at(first, length - 100), { person: "H-p4" }),
      whistle(s, second, at(first, length - 30)),
      card(s, short, at(second, 0), { person: "H-p5" }),
      undo(3),
    ];
    const view = padOf(s, ledger, at(first, length - 20));
    expect((view.state as PeriodStateLike).phase).toBe(first);
    expect(nowOf(view)).toBeNull();
    expect(shown(cardsIn(s, view))).toEqual([
      [short, "H-p5", null],
      [long, "H-p4", null],
    ]);
    expect(strengthIn(s, view)).toEqual({ home: full - 2, away: full });
    expect(breakIn(s, view)).toBeNull();

    const cardGone = padOf(s, [...ledger, undo(4)], at(first, length - 20));
    expect(nowOf(cardGone)).toEqual(at(first, length - 20));
    expect(shown(cardsIn(s, cardGone))).toEqual([[long, "H-p4", 220]]);
  });

  it("is nothing after a whistle is taken back with the next period's clock still standing: the pad has no clock then", () => {
    const ledger = [...firstPeriod(s), clock(s, true, at(s.second, 0)), undo(3)];
    const view = padOf(s, ledger, at(s.first, s.length));
    expect((view.state as PeriodStateLike).phase).toBe(s.first);
    expect([nowOf(view), buildClock(view)]).toEqual([null, null]);
    const clockGone = padOf(s, [...ledger, undo(4)], at(s.first, s.length));
    expect(nowOf(clockGone)).toEqual(at(s.first, s.length));
    expect(buildClock(clockGone)).not.toBeNull();
  });

  it("O2: is 0:00 of the next period in a break, whatever the clock still says of the last one", () => {
    expect(nowOf(padOf(s, firstPeriod(s)))).toEqual(at(s.second, 0));
    expect(nowOf(padOf(s, firstPeriod(s), at(s.first, s.length + 8)))).toEqual(at(s.second, 0));
  });

  it("is the newest entry's time while this pad has no reading of the period's clock", () => {
    const started = [...firstPeriod(s), clock(s, true, at(s.second, 0)), goal(s, at(s.second, 20))];
    expect(nowOf(padOf(s, started))).toEqual(at(s.second, 20));
  });

  it("R1: is nothing while no clock entry stands in the match", () => {
    const noClock: readonly (readonly [string, readonly Entry[]])[] = [
      ["only Start match", [START]],
      ["a card at 0:00", [START, card(s, s.short, at(s.first, 0))]],
      ["a clock entry without a time", [START, clock(s, true, null)]],
      ["the only clock entry taken back", [START, clock(s, true, at(s.first, 0)), undo(1)]],
    ];
    for (const [name, ledger] of noClock) expect(nowOf(padOf(s, ledger, at(s.first, 90))), name).toBeNull();
    // The pair: with one that stands, the same pad has a time.
    expect(nowOf(padOf(s, running(s), at(s.first, 90)))).toEqual(at(s.first, 90));
  });

  it("is the shoot-out's own 0:00 there, with a clock in the match and without one", () => {
    expect(nowOf(padOf(s, onTo(s, "SHOOTOUT", firstPeriod(s)), at(s.second, 30)))).toEqual(at("SHOOTOUT", 0));
    expect(nowOf(padOf(s, onTo(s, "SHOOTOUT", [START])))).toEqual(at("SHOOTOUT", 0));
  });

  it("is nothing before the start, after the match and before anything is folded", () => {
    expect(nowOf(padOf(s, []))).toBeNull();
    const over = padOf(s, onTo(s, "done", [...running(s), goal(s, at(s.first, 60))]), at(s.first, 60));
    expect(nowOf(over)).toBeNull();
    expect(nowOf(nothingFolded(s))).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// The time left: the board's cards and the strip of the pad from 768 up (`boxOf`) say the same one, but for past the end of the last period
// ---------------------------------------------------------------------------

describe.each(SPORTS)("$key: a card's time left, where the clock was used in the first period and then not", (s) => {
  const { second, short } = s;
  const third = nextAdvanceOf(s.module, padOf(s, firstPeriod(s)).state as PeriodStateLike)!;
  /** The first period with its clock, its whistle, and a card of two minutes in that break. Five entries: the card is entry 4. */
  const inBreak = [...firstPeriod(s), card(s, short, at(second, 0), { person: "H-p5" })];
  const lateGoal = [...firstPeriod(s), goal(s, at(s.first, s.length)), card(s, short, at(second, 0), { person: "H-p5" })];
  const setPiece: Entry = [`${s.key}.set_piece`, { by: "H", kind: s.setPiece }];
  const shot: Entry = [`${s.key}.shot`, { by: "H", outcome: "saved" }];
  const timed = ([type, payload]: Entry, when: GameTimeShape): Entry => [type, { ...(payload as object), at: when }];
  const rows: readonly (readonly [name: string, ledger: readonly Entry[], clockAt: GameTimeShape | undefined, left: number | null])[] = [
    ["the card, in the break", inBreak, undefined, 120],
    ["then a goal: play is on, and nobody reads a clock", [...inBreak, goal(s)], undefined, null],
    ["then an own goal", [...inBreak, goal(s, null, { kind: "og" })], undefined, null],
    ["that goal taken back", [...inBreak, goal(s), undo(5)], undefined, 120],
    ["that goal taken back, and another one", [...inBreak, goal(s), undo(5), goal(s)], undefined, null],
    ["then a set piece, a shot and a substitution: they do not end a break", [...inBreak, setPiece, shot, swap(s)], undefined, 120],
    ["a goal, then the clock started at 0:40", [...inBreak, goal(s), clock(s, true, at(second, 40))], at(second, 50), 70],
    ["then Start", [...inBreak, clock(s, true, at(second, 0))], at(second, 30), 90],
    ["then Start, taken back", [...inBreak, clock(s, true, at(second, 0)), undo(5)], undefined, 120],
    // The short team's own goal: the other team's would end a minor (IIHF 16.2).
    ["then Start and a goal at 0:20, and Start taken back", [...inBreak, clock(s, true, at(second, 0)), goal(s, at(second, 20), { by: "H" }), undo(5)], undefined, null],
    ["then Start and a shot at 0:20, and Start taken back", [...inBreak, clock(s, true, at(second, 0)), timed(shot, at(second, 20)), undo(5)], undefined, null],
    ["then Start and a goal at 0:20, and both taken back", [...inBreak, clock(s, true, at(second, 0)), goal(s, at(second, 20), { by: "H" }), undo(5), undo(6)], undefined, 120],
    ["then Start, and another scorer's substitution at 0:50, ahead of this pad's clock", [...inBreak, clock(s, true, at(second, 0)), swap(s, at(second, 50))], at(second, 30), 70],
    ["then the clock set to 1:00, not started", [...inBreak, clock(s, false, at(second, 60))], at(second, 60), 60],
    ["the only clock of the match taken back", [START, clock(s, true, at(s.first, 0)), whistle(s, second, at(s.first, 0)), card(s, short, at(second, 0), { person: "H-p5" }), undo(1)], undefined, null],
    ["no clock in the match", [...withoutClock(s), card(s, short, at(second, 0), { person: "H-p5" })], undefined, null],
    ["a card in the next break", [...firstPeriod(s), whistle(s, third, at(second, 0)), card(s, short, at(third, 0), { person: "H-p5" })], undefined, 120],
    ["a goal in the period before does not count", [...firstPeriod(s), goal(s), whistle(s, third, at(second, 0)), card(s, short, at(third, 0), { person: "H-p5" })], undefined, 120],
    // Which period a goal is of, its own time says, as in `breakAfter`.
    ["a goal of the last second, saved after the whistle, then the card", lateGoal, undefined, 120],
    ["and then a goal of this period", [...lateGoal, goal(s)], undefined, null],
    ["then a goal with its time, the whistle taken back and given again", [...inBreak, goal(s, at(second, 5), { by: "H" }), undo(3), [`${s.key}.period.advance`, { to: second }]], undefined, null],
  ];

  it.each(rows)("%s", (_, ledger, clockAt, left) => {
    const view = padOf(s, ledger, clockAt);
    expect(boxOf(view).map(({ remaining }) => remaining), "the strip").toEqual([left]);
    expect(shown(cardsIn(s, view)), "the board").toEqual([[short, "H-p5", left]]);
  });

  it("a shot, a set piece or a goal of this period, and the whistle taken back and given again: a word, and never a number that stands still", () => {
    const { first, length, long } = s;
    // The card is a minute old at the whistle, entry 3. Start is entry 4, and somebody took it back.
    const carried = [START, clock(s, true, at(first, 0)), card(s, long, at(first, length - 60), { person: "H-p4" }), whistle(s, second, at(first, length)), clock(s, true, at(second, 0))];
    const again: readonly Entry[] = [undo(3), [`${s.key}.period.advance`, { to: second }]];
    const made = { shot, "set piece": setPiece, goal: goal(s, null, { by: "H" }) };
    for (const [name, entry] of Object.entries(made)) {
      const ledger = [...carried, timed(entry, at(second, 5))];
      for (const [how, entries, clockAt, left] of [
        ["with its Start", [...ledger, ...again], at(second, 5), 235],
        ["Start taken back", [...ledger, undo(4)], undefined, null],
        ["Start taken back, and the whistle given again", [...ledger, undo(4), ...again], undefined, null],
      ] as const) {
        const view = padOf(s, entries, clockAt);
        expect(boxOf(view).map(({ remaining }) => remaining), `${name}, ${how}: the strip`).toEqual([left]);
        expect(shown(cardsIn(s, view)), `${name}, ${how}: the board`).toEqual([[long, "H-p4", left]]);
      }
    }
  });

  it("a card carried over the whistle keeps its time on the board when a goal of the last second is saved late", () => {
    const { first, length, long } = s;
    const carried = [START, clock(s, true, at(first, 0)), card(s, long, at(first, length - 60), { person: "H-p4" }), whistle(s, second, at(first, length))];
    for (const [name, ledger] of [["the break", carried], ["with the late goal", [...carried, goal(s, at(first, length))]]] as const) {
      const view = padOf(s, ledger);
      expect(breakIn(s, view), name).toBe(first);
      expect(shown(cardsIn(s, view)), `${name}: the board`).toEqual([[long, "H-p4", 240]]);
      // The strip does not count over a whistle: a word there, with the goal and without it.
      expect(boxOf(view).map(({ remaining }) => remaining), `${name}: the strip`).toEqual([null]);
    }
  });
});

describe.each(SPORTS)("$key: past the end of the last period", (s) => {
  // The engine has no later period to put the card's end in. The board stands still from the end on, and the strip counts through.
  it("is the one place where the strip and the board have two different numbers", () => {
    const { overtime, periods } = s.cfg as { overtime: { minutes: number } | null; periods: { minutes: number } };
    const last = s.module.playPhases!(s.cfg as never).filter((phase) => phase !== "SHOOTOUT").at(-1)!;
    const end = (overtime ?? periods).minutes * 60;
    const ledger = [...onTo(s, last, firstPeriod(s)), clock(s, true, at(last, 0)), card(s, s.long, at(last, end - 60), { person: "H-p4" })];
    const both = (elapsed: number) => {
      const view = padOf(s, ledger, at(last, elapsed));
      return { strip: boxOf(view).map(({ remaining }) => remaining), board: cardsIn(s, view).map(({ left }) => left) };
    };
    expect(both(end - 30)).toEqual({ strip: [270], board: [270] });
    expect(both(end)).toEqual({ strip: [240], board: [240] });
    expect(both(end + 60)).toEqual({ strip: [180], board: [240] });
  });
});

describe("the strip and the board show the same time left for a card, up to the end of the last period", () => {
  /** What a scorer can do next. Each entry gets the time the pad gives it. Null: the pad does not offer it here. */
  type Step = (s: Sport, view: PadHostView, entries: readonly Entry[]) => Entry | null;
  const phaseOf = (view: PadHostView) => (view.state as PeriodStateLike).phase as string;
  const standing = (entries: readonly Entry[], type: string) => {
    const gone = new Set(entries.map(([, , takesBack]) => takesBack));
    return entries.findLastIndex(([one], place) => one === type && !gone.has(place));
  };
  const back = (place: number): Entry | null => (place < 0 ? null : undo(place));
  const STEPS: Readonly<Record<string, Step>> = {
    card: (s, view, entries) => card(s, s.short, suspensionStamp(view, view.clockAt) ?? null, { person: `H-p${2 + entries.length}` }),
    goal: (s, view) => goal(s, pressStamp(view, view.clockAt) ?? null),
    start: (s, view) => {
      const spec = buildClock(view);
      return spec === null ? null : clock(s, true, at(spec.period, view.clockAt?.elapsed ?? spec.seed ?? 0));
    },
    whistle: (s, view) => {
      const to = nextAdvanceOf(s.module, view.state as PeriodStateLike);
      const time = whistleAt(view, view.clockAt);
      return to === null ? null : [`${s.key}.period.advance`, { to, ...timed(time ?? null) }];
    },
    "goal back": (s, _, entries) => back(standing(entries, `${s.key}.goal`)),
    "start back": (s, _, entries) => back(standing(entries, `${s.key}.clock`)),
    "whistle back": (s, _, entries) => back(standing(entries, `${s.key}.period.advance`)),
  };

  /** The pad after these entries, 40 seconds of its clock later. It has a clock where one was read in the period that is on. */
  function later(s: Sport, entries: readonly Entry[]): PadHostView {
    const view = padOf(s, entries, undefined, entries.length);
    const gone = new Set(entries.map(([, , takesBack]) => takesBack));
    const read = entries.some(
      ([type, payload], place) => type === `${s.key}.clock` && !gone.has(place) && (payload as { at: GameTimeShape }).at.period === phaseOf(view),
    );
    const seed = buildClock(view)?.seed;
    return !read || seed === undefined ? view : { ...view, clockAt: at(phaseOf(view), seed + 40) };
  }

  it("after every four things a scorer can do, from the first Start and from the first break", () => {
    const counted = { ledgers: 0, refused: 0, "one number in both": 0, "over in both": 0, "a number in neither": 0, "carried over, so a word on the strip": 0, "the shoot-out, a word on the strip": 0 };
    const perSport: Record<string, number> = {};
    const check = (s: Sport, view: PadHostView, name: string) => {
      const now = nowOf(view);
      const board = new Map(runningCards(view, s.module, now).map((one) => [one.person, one.left]));
      const stampedHere = view.clockAt !== undefined || view.foldedEvents!.some(({ payload }) => (payload as { at?: GameTimeShape }).at?.period === phaseOf(view));
      const held = (view.state as { suspensions: readonly { person: string; expiresAt?: GameTimeShape }[] }).suspensions;
      expect(boxOf(view).length, name).toBe(held.length);
      boxOf(view).forEach(({ remaining }, index) => {
        const { person, expiresAt } = held[index]!;
        const left = board.get(person);
        if (phaseOf(view) === "SHOOTOUT") {
          // No clock there: the board takes a card of two minutes as over when it is given, and the strip has its name.
          expect(remaining, name).toBeNull();
          counted["the shoot-out, a word on the strip"] += 1;
        } else if (remaining !== null) {
          expect(now, `${name}: a number on the strip, and the board has no time`).not.toBeNull();
          expect(left, `${name}: ${person}`).toBe(remaining === 0 ? undefined : remaining);
          counted[remaining === 0 ? "over in both" : "one number in both"] += 1;
          perSport[s.key] = (perSport[s.key] ?? 0) + 1;
        } else if (left === null) counted["a number in neither"] += 1;
        else {
          // The one difference: the strip does not count over a whistle, so a card that came from the last period is a word there until
          // something has a time in this one, or for as long as it ends in a later one.
          expect(!stampedHere || expiresAt?.period !== phaseOf(view), `${name}: ${person} has ${left} on the board and no number on the strip`).toBe(true);
          counted["carried over, so a word on the strip"] += 1;
        }
      });
      counted.ledgers += 1;
    };
    const walk = (s: Sport, entries: readonly Entry[], name: string, steps: number) => {
      const view = later(s, entries);
      check(s, view, name);
      if (steps === 0) return;
      for (const [step, next] of Object.entries(STEPS)) {
        const entry = next(s, view, entries);
        if (entry === null || (entry[2] === undefined && !phaseAllows(s.spec, entry[0], view))) continue;
        const added = [...entries, entry];
        if (entry[2] === undefined && refuses(s, entries, entry)) {
          // Only the end of a period, while a clock of a later one stands: the scorer takes that one back first.
          expect(step, `${name}: the engine refuses what the pad sends`).toBe("whistle");
          counted.refused += 1;
        } else walk(s, added, `${name}, ${step}`, steps - 1);
      }
    };
    const refuses = (s: Sport, entries: readonly Entry[], entry: Entry) => {
      try {
        padOf(s, [...entries, entry], undefined, entries.length);
        return false;
      } catch (error) {
        expect((error as { code?: string }).code).toBe("NON_MONOTONIC_TIME");
        return true;
      }
    };
    for (const s of SPORTS) {
      walk(s, running(s), `${s.key}: Start`, 4);
      walk(s, firstPeriod(s), `${s.key}: first break`, 4);
    }
    console.log(`the strip and the board: ${JSON.stringify({ ...counted, ...perSport })}`);
    expect(counted.ledgers).toBeGreaterThan(2000);
    for (const [what, count] of [...Object.entries(counted), ...SPORTS.map(({ key }) => [key, perSport[key] ?? 0] as const)]) expect(count, what).toBeGreaterThan(0);
  });
});

// ---------------------------------------------------------------------------
// The break
// ---------------------------------------------------------------------------

describe.each(SPORTS)("$key: breakAfter", (s) => {
  const { first, second } = s;
  const third = nextAdvanceOf(s.module, padOf(s, firstPeriod(s)).state as PeriodStateLike)!;
  const secondOver = whistle(s, third, at(second, 0));
  /** Without a time: the engine takes none here that is before what stands of the next period. */
  const again: Entry = [`${s.key}.period.advance`, { to: second }];
  /** The ledger is one of the two first periods, then these. The whistle is entry 3 with a clock and entry 1 without. */
  const rows: readonly (readonly [name: string, ledger: readonly Entry[], after: string | null])[] = [
    ["the period has ended", firstPeriod(s), first],
    ["the period has ended, no clock", withoutClock(s), first],
    ["a goal before the whistle", [START, goal(s), whistle(s, second, at(first, 0))], first],
    ["then a goal", [...withoutClock(s), goal(s)], null],
    ["then an own goal", [...withoutClock(s), goal(s, null, { kind: "og" })], null],
    ["then a goal, taken back", [...withoutClock(s), goal(s), undo(2)], first],
    ["then a goal, taken back, and another", [...withoutClock(s), goal(s), undo(2), goal(s)], null],
    ["then a card", [...withoutClock(s), card(s, s.short, at(second, 0))], first],
    ["then a set piece", [...withoutClock(s), [`${s.key}.set_piece`, { by: "H", kind: s.setPiece }]], first],
    ["then a shot", [...withoutClock(s), [`${s.key}.shot`, { by: "H", outcome: "saved" }]], first],
    ["then a substitution", [...withoutClock(s), swap(s)], first],
    ["then Start", [...firstPeriod(s), clock(s, true, at(second, 0))], null],
    ["then Start and Pause", [...firstPeriod(s), clock(s, true, at(second, 0)), clock(s, false, at(second, 9))], null],
    ["then Start, taken back", [...firstPeriod(s), clock(s, true, at(second, 0)), undo(4)], first],
    ["then Start, taken back, and Start", [...firstPeriod(s), clock(s, true, at(second, 0)), undo(4), clock(s, true, at(second, 0))], null],
    ["then the clock corrected, not started", [...firstPeriod(s), clock(s, false, at(second, 60))], first],
    ["a card, a substitution, then Start", [...firstPeriod(s), card(s, s.short, at(second, 0)), swap(s), clock(s, true, at(second, 0))], null],
    ["the whistle taken back", [...firstPeriod(s), undo(3)], null],
    ["the next period has ended too", [...firstPeriod(s), clock(s, true, at(second, 0)), secondOver], second],
    ["and that whistle taken back", [...firstPeriod(s), clock(s, true, at(second, 0)), secondOver, undo(5)], null],
    ["and that whistle taken back, nothing played since the first", [...withoutClock(s), secondOver, undo(2)], first],
    // The entry's own time says which period it is of. Without one it is of the period it was saved in.
    ["the next clock started, the whistle taken back and given again", [...firstPeriod(s), clock(s, true, at(second, 0)), undo(3), again], null],
    ["a goal with its time, the whistle taken back and given again", [...firstPeriod(s), goal(s, at(second, 5)), undo(3), again], null],
    ["a goal without a time, the whistle taken back and given again", [...withoutClock(s), goal(s), undo(1), again], first],
    ["the next clock put right, the whistle taken back and given again", [...firstPeriod(s), clock(s, false, at(second, 3)), undo(3), again], first],
    ["then a goal of the last second, saved late", [...firstPeriod(s), goal(s, at(first, s.length))], first],
    ["then a clock of the period that ended, saved late", [...firstPeriod(s), clock(s, true, at(first, s.length))], first],
    ["then a goal saved late, then Start", [...firstPeriod(s), goal(s, at(first, s.length)), clock(s, true, at(second, 0))], null],
    ["before the start", [], null],
    ["before the first Start", [START], null],
    ["into the shoot-out", onTo(s, "SHOOTOUT", firstPeriod(s)), null],
    ["the match is over", onTo(s, "done", [START, goal(s)]), null],
  ];

  it.each(rows)("%s", (_, ledger, after) => {
    expect(breakIn(s, padOf(s, ledger))).toBe(after);
  });

  it("is none before anything is folded", () => {
    expect(breakIn(s, nothingFolded(s))).toBeNull();
  });
});

describe("breakAfter, every whistle of every variant", () => {
  it("names the period just ended, overtime's too, and none once play is over", () => {
    // Two overtime periods have a break between them, and no shipped variant plays two.
    const twoOvertimes = { ...ICE, cfg: ICE.module.configSchema.parse({ overtime: { kind: "periods", count: 2, minutes: 10 } }) };
    const checked: string[] = [];
    for (const { sport, name } of [...VARIANTS, { sport: twoOvertimes, name: "icehockey, two overtime periods" }]) {
      const ledger: Entry[] = [START];
      for (;;) {
        const before = padOf(sport, ledger);
        const ended = (before.state as PeriodStateLike).phase as string;
        const next = nextAdvanceOf(sport.module, before.state as PeriodStateLike);
        if (next === null) break;
        ledger.push([`${sport.key}.period.advance`, { to: next }]);
        const view = padOf(sport, ledger);
        const phase = (view.state as PeriodStateLike).phase as string;
        const over = phase === "SHOOTOUT" || phase === "done";
        expect(breakIn(sport, view), `${name}: ${ended} to ${phase}`).toBe(over ? null : ended);
        checked.push(`${ended}>${phase}`);
      }
    }
    expect(checked).toEqual(expect.arrayContaining(["P3>OT", "P3>OT1", "OT1>OT2", "OT2>SHOOTOUT", "Q4>SHOOTOUT", "Q4>done"]));
    console.log(`breakAfter: ${checked.length} whistles checked`);
    expect(checked).toHaveLength(4 * 3 + 4 + 3 + 5);
  });
});

// ---------------------------------------------------------------------------
// The running cards
// ---------------------------------------------------------------------------

describe.each(SPORTS)("$key: runningCards", (s) => {
  const { first, second, length, short, long, forGood } = s;

  it("leaves out the one whose time is up, though the engine still holds it", () => {
    const view = padOf(s, [...running(s), card(s, short, at(first, 60)), card(s, long, at(first, 60))], at(first, 210));
    expect(heldBy(view).map(({ classKey }) => classKey)).toEqual([short, long]);
    expect(shown(cardsIn(s, view))).toEqual([[long, null, 150]]);
  });

  it("goes the second its time is up", () => {
    const ledger = [...running(s), card(s, short, at(first, 300), { person: "H-p7" })];
    expect(shown(cardsIn(s, padOf(s, ledger, at(first, 419))))).toEqual([[short, "H-p7", 1]]);
    expect(cardsIn(s, padOf(s, ledger, at(first, 420)))).toEqual([]);
  });

  it("puts the first to end first, over a whistle too, then those without a time, then those for the rest of the match", () => {
    const view = padOf(
      s,
      [
        ...running(s),
        card(s, forGood, at(first, 10), { person: "H-p2" }),
        card(s, short, null, { person: "H-p3" }),
        card(s, long, at(first, length - 100), { person: "H-p4" }), // ends at 3:20 of the second
        card(s, short, at(first, length - 100), { person: "H-p5" }), // ends at 0:20 of the second
        card(s, short, at(first, length - 100), { by: "A", minutes: 1 }), // ends 40 seconds before the whistle
      ],
      at(first, length - 80),
    );
    expect(shown(cardsIn(s, view))).toEqual([
      [short, null, 40],
      [short, "H-p5", 100],
      [long, "H-p4", 280],
      [short, "H-p3", null],
      [forGood, "H-p2", null],
    ]);
    expect(cardsIn(s, view).map(({ side, permanent }) => [side, permanent])).toEqual([
      ["away", false],
      ["home", false],
      ["home", false],
      ["home", false],
      ["home", true],
    ]);
  });

  it("O2: shows the time left in a break, of a card from the last period and of one shown in the break", () => {
    const ledger: readonly Entry[] = [
      ...running(s),
      card(s, long, at(first, length - 60), { person: "H-p4" }),
      clock(s, false, at(first, length)),
      whistle(s, second, at(first, length)),
    ];
    // The whistle's own first drawing still has the old period's clock.
    for (const clockAt of [undefined, at(first, length + 5)]) {
      expect(shown(cardsIn(s, padOf(s, ledger, clockAt)))).toEqual([[long, "H-p4", 240]]);
    }
    const another = padOf(s, [...ledger, card(s, short, at(second, 0), { person: "H-p5" })]);
    expect(shown(cardsIn(s, another))).toEqual([
      [short, "H-p5", 120],
      [long, "H-p4", 240],
    ]);
  });

  it("R1: shows no time while no clock entry stands in the match, and keeps the order they end in", () => {
    const ledger = [START, card(s, long, at(first, 0), { person: "H-p4" }), card(s, short, at(first, 0), { person: "H-p5" })];
    expect(shown(cardsIn(s, padOf(s, ledger)))).toEqual([
      [short, "H-p5", null],
      [long, "H-p4", null],
    ]);
    // The pair: Start gives both their time.
    expect(shown(cardsIn(s, padOf(s, [...ledger, clock(s, true, at(first, 0))], at(first, 30))))).toEqual([
      [short, "H-p5", 90],
      [long, "H-p4", 270],
    ]);
  });

  it("without a clock entry a card goes when a substitution's time says that it is played out, and not a second before", () => {
    // Start, a card at 0:00, a substitution, and then the clock's Start is taken back: nobody reads a clock, and the engine holds on to the card. The pad's
    // own clock is ten minutes on by then, and is not asked.
    const view = (seconds: number) => padOf(s, [...running(s), card(s, s.short, at(s.first, 0), { person: "H-p5" }), swap(s, at(s.first, seconds)), undo(1)], at(s.first, seconds + 600));
    const [before, after] = [view(119), view(120)];
    expect([before, after].map((one) => [nowOf(one), heldBy(one).length])).toEqual([[null, 1], [null, 1]]);
    expect([shown(cardsIn(s, before)), strengthIn(s, before), rowsIn(s, before).length], "one second before: no time to show").toEqual([[[s.short, "H-p5", null]], { home: s.full - 1, away: s.full }, 1]);
    expect([cardsIn(s, after), strengthIn(s, after), rowsIn(s, after)], "played out").toEqual([[], null, []]);
  });

  it("follows an early end and a card taken back", () => {
    const given = [...running(s), card(s, long, at(first, 60), { person: "H-p4" }), card(s, long, at(first, 60), { person: "H-p5" })];
    const [four, five] = cardsIn(s, padOf(s, given, at(first, 70)));
    expect([four!.person, five!.person]).toEqual(["H-p4", "H-p5"]);
    expect(cardsIn(s, padOf(s, [...given, endOf(s, four!, at(first, 70))], at(first, 70)))).toEqual([five]);
    expect(cardsIn(s, padOf(s, [...given, undo(3)], at(first, 70)))).toEqual([four]);
  });

  it("gives every card an id of its own, which it keeps when another one goes", () => {
    const { short: cls } = s;
    const ledger = [
      ...running(s),
      card(s, cls, at(first, 60)),
      card(s, cls, at(first, 100)),
      card(s, cls, at(first, 100)),
      card(s, cls, at(first, 100), { by: "A" }),
      card(s, long, at(first, 100)),
    ];
    const all = cardsIn(s, padOf(s, ledger, at(first, 110)));
    expect(new Set(all.map(({ id }) => id)).size).toBe(5);
    const later = cardsIn(s, padOf(s, ledger, at(first, 190)));
    expect(later.map(({ id }) => id)).toEqual(all.slice(1).map(({ id }) => id));
    // The home team's three short ones ended: the away team's of the same second and the long one keep theirs.
    const tap = endOf(s, all[0]!, at(first, 110));
    const two = cardsIn(s, padOf(s, [...ledger, tap, tap, tap], at(first, 110)));
    expect(two.map(({ side, classKey }) => [side, classKey])).toEqual([
      ["away", cls],
      ["home", long],
    ]);
    const others = all.filter(({ side, classKey }) => side === "away" || classKey === long);
    expect(two.map(({ id }) => id)).toEqual(others.map(({ id }) => id));
  });

  it("keeps the id of the longer of two cards of one second when the shorter one goes", () => {
    const ledger = [...running(s), card(s, long, at(first, 60), { minutes: 6 }), card(s, long, at(first, 60), { minutes: 10 })];
    const [, ten] = cardsIn(s, padOf(s, ledger, at(first, 100)));
    expect(ten!.left).toBe(560);
    // Any entry with a time clears the one that has run out.
    const cleared = padOf(s, [...ledger, goal(s, at(first, 430))], at(first, 430));
    expect(heldBy(cleared)).toHaveLength(1);
    expect(cardsIn(s, cleared)).toEqual([{ ...ten, left: 230 }]);
    expect(cardsIn(s, padOf(s, [...ledger, undo(2)], at(first, 100)))).toEqual([ten]);
  });

  it("keeps the id of a card of the same second of another period when the first one goes", () => {
    const start = [START, clock(s, true, at(first, 0))];
    const both: readonly (readonly [string, readonly Entry[], number, GameTimeShape])[] = [
      ["0:00 before the start and of the first period", [card(s, short, at("pre", 0)), ...start, card(s, short, at(first, 0))], 0, at(first, 30)],
      ["1:00 of two periods", [...start, card(s, forGood, at(first, 60)), whistle(s, second, at(first, length)), card(s, forGood, at(second, 60))], 2, at(second, 70)],
    ];
    for (const [name, ledger, place, clockAt] of both) {
      const all = cardsIn(s, padOf(s, ledger, clockAt));
      expect(all, name).toHaveLength(2);
      expect(cardsIn(s, padOf(s, [...ledger, undo(place)], clockAt)), name).toEqual([all[1]]);
    }
  });

  it("shows no time on one for the rest of the match that was entered with minutes, and lets it go when the engine will", () => {
    // The pad sends no minutes with it (`awardedMinutes`). An entry from elsewhere can have them, and then the engine ends it.
    const ledger = [...running(s), card(s, forGood, at(first, 10), { minutes: 5 }), card(s, long, at(first, 30))];
    const during = padOf(s, ledger, at(first, 60));
    expect(heldBy(during)[0]!.expiresAt).toEqual(at(first, 310));
    expect(shown(cardsIn(s, during))).toEqual([
      [long, null, 270],
      [forGood, null, null],
    ]);
    const next = padOf(s, [...ledger, goal(s, at(first, 310))], at(first, 310));
    expect(heldBy(next).map(({ classKey }) => classKey)).toEqual([long]);
    expect(shown(cardsIn(s, padOf(s, ledger, at(first, 310))))).toEqual([[long, null, 20]]);
  });

  it("is empty for an empty ledger and before anything is folded", () => {
    expect(cardsIn(s, padOf(s, []))).toEqual([]);
    expect(cardsIn(s, nothingFolded(s))).toEqual([]);
  });
});

describe("runningCards in the shoot-out", () => {
  const there = at("SHOOTOUT", 0);

  it("field: a yellow is over as it is given, a red stays", () => {
    const view = padOf(FIELD, [...onTo(FIELD, "SHOOTOUT", firstPeriod(FIELD)), card(FIELD, "red", there), card(FIELD, "yellow", there)]);
    expect(heldBy(view).map(({ classKey }) => classKey)).toEqual(["red", "yellow"]);
    expect(shown(cardsIn(FIELD, view))).toEqual([["red", null, null]]);
  });

  it("ice: a minor is over as it is given, a misconduct and a game misconduct stay", () => {
    const given = [card(ICE, "game_misconduct", there), card(ICE, "misconduct", there), card(ICE, "minor", there)];
    const view = padOf(ICE, [...onTo(ICE, "SHOOTOUT", firstPeriod(ICE)), ...given]);
    expect(heldBy(view).map(({ classKey }) => classKey)).toEqual(["game_misconduct", "misconduct", "minor"]);
    expect(shown(cardsIn(ICE, view))).toEqual([
      ["misconduct", null, null],
      ["game_misconduct", null, null],
    ]);
  });

  it("ice: of the match's own penalties, those that the engine's last whistle left", () => {
    // Ten minutes from 19:00 of the third are not served when overtime ends, and that whistle ends them all the same.
    const third = [...onTo(ICE, "P3", firstPeriod(ICE)), card(ICE, "misconduct", at("P3", 1140)), card(ICE, "game_misconduct", at("P3", 1140))];
    const inPlay = padOf(ICE, third);
    expect(cardsIn(ICE, inPlay).map(({ classKey }) => classKey)).toEqual(["misconduct", "game_misconduct"]);
    const view = padOf(ICE, onTo(ICE, "SHOOTOUT", third));
    const left = heldBy(view).map(({ classKey }) => classKey);
    expect(left).toContain("game_misconduct");
    expect(cardsIn(ICE, view).map(({ classKey }) => classKey)).toEqual(left);
  });
});

// ---------------------------------------------------------------------------
// The strength
// ---------------------------------------------------------------------------

describe.each(SPORTS)("$key: strengthNow", (s) => {
  const { first, short, long, full } = s;

  it("is one player down while a card runs, and nothing from the second it is over", () => {
    const ledger = [...running(s), card(s, short, at(first, 60))];
    expect(strengthIn(s, padOf(s, ledger, at(first, 179)))).toEqual({ home: full - 1, away: full });
    const after = padOf(s, ledger, at(first, 185));
    expect(heldBy(after)).toHaveLength(1);
    expect(chipOf(after)).toBe(`${full - 1}v${full}`);
    expect(strengthIn(s, after)).toBeNull();
  });

  it("counts the ones that still run, of either team", () => {
    const ledger = [...running(s), card(s, short, at(first, 60)), card(s, long, at(first, 60)), card(s, long, at(first, 60), { by: "A" })];
    const view = padOf(s, ledger, at(first, 200));
    expect(chipOf(view)).toBe(`${full - 2}v${full - 1}`);
    expect(strengthIn(s, view)).toEqual({ home: full - 1, away: full - 1 });
  });

  it("R1: without a clock entry nothing is known to be over", () => {
    expect(strengthIn(s, padOf(s, [START, card(s, short, at(first, 0))]))).toEqual({ home: full - 1, away: full });
  });

  it("is nothing without a card, for an empty ledger and before anything is folded", () => {
    expect(strengthIn(s, padOf(s, running(s), at(first, 30)))).toBeNull();
    expect(strengthIn(s, padOf(s, []))).toBeNull();
    expect(strengthIn(s, nothingFolded(s))).toBeNull();
  });
});

describe("strengthNow by the rules of the match", () => {
  it("ice overtime: the other team has one skater more", () => {
    const overtime = [...onTo(ICE, "OT", firstPeriod(ICE)), clock(ICE, true, at("OT", 0)), card(ICE, "minor", at("OT", 10))];
    expect(strengthIn(ICE, padOf(ICE, overtime, at("OT", 20)))).toEqual({ home: 3, away: 4 });
    expect(strengthIn(ICE, padOf(ICE, overtime, at("OT", 130)))).toBeNull();
  });

  it("every class of every variant, for either team: one short where the class says so, nobody where it does not", () => {
    let short = 0;
    let level = 0;
    for (const { sport, name } of VARIANTS) {
      const { strength, suspensions } = sport.cfg as { strength: { base: number }; suspensions: { classes: Record<string, { teamShort: boolean }> } };
      for (const [classKey, { teamShort }] of Object.entries(suspensions.classes)) {
        for (const [by, side] of [["H", "home"], ["A", "away"]] as const) {
          const view = padOf(sport, [...running(sport), card(sport, classKey, at(sport.first, 5), { by })], at(sport.first, 10));
          const expected = teamShort ? { home: strength.base, away: strength.base, [side]: strength.base - 1 } : null;
          expect(strengthIn(sport, view), `${name}: ${classKey} for ${side}`).toEqual(expected);
          if (teamShort) short++;
          else level++;
        }
      }
    }
    console.log(`strengthNow: ${short + level} cards checked, ${level} of them leave the team full`);
    // Field: 3 classes in each of 3 variants. Ice: 7 and 2, of which misconduct and game misconduct leave the team full.
    expect([short, level]).toEqual([2 * (9 + 9 - 2), 2 * 2]);
  });

  it("every variant: one card more than its floor takes does not go below it", () => {
    let floors = 0;
    for (const { sport, name } of VARIANTS) {
      const { base, min } = (sport.cfg as { strength: { base: number; min: number } }).strength;
      const many = Array.from({ length: base - min + 1 }, () => card(sport, sport.short, at(sport.first, 5)));
      const view = padOf(sport, [...running(sport), ...many], at(sport.first, 10));
      expect(strengthIn(sport, view), name).toEqual({ home: min, away: base });
      floors++;
    }
    console.log(`strengthNow: ${floors} floors checked`);
    expect(floors).toBe(5);
  });
});

// ---------------------------------------------------------------------------
// Which cards can be ended (R4)
// ---------------------------------------------------------------------------

describe.each(SPORTS)("$key: endRows", (s) => {
  const { first, short, long, forGood } = s;
  const NOW = at(first, 200);
  /** Two minutes from 1:00 are over at 3:20. The same from 2:00 has 40 seconds left. */
  const EARLY = at(first, 60);
  const LATE = at(first, 120);
  const read = (ledger: readonly Entry[], side: Side = "home") =>
    rowsIn(s, padOf(s, ledger, NOW), side).map(({ card: { classKey, person, left }, blockedBy, again }) => ({
      classKey,
      person,
      left,
      blockedBy: blockedBy === null ? null : (blockedBy.person ?? "one without a player"),
      again,
    }));
  const engineHolds = (ledger: readonly Entry[]) => heldBy(padOf(s, ledger, NOW)).map(({ person, expiresAt }) => [person ?? null, expiresAt!.elapsed]);

  const behindRunOut = [
    { name: "(a) two without a player, the first run out", one: {}, two: {} },
    { name: "(b) number 7's run-out card before one without a player", one: { person: "H-p7" }, two: {} },
    { name: "one player's two cards, the first run out", one: { person: "H-p7" }, two: { person: "H-p7" } },
  ];
  it.each(behindRunOut)("R4 behind a run-out card: $name", ({ one, two }) => {
    const person = two.person ?? null;
    const ledger = [...running(s), card(s, short, EARLY, one), card(s, short, LATE, two)];
    expect(engineHolds(ledger)).toEqual([
      [one.person ?? null, 180],
      [person, 240],
    ]);
    expect(read(ledger)).toEqual([{ classKey: short, person, left: 40, blockedBy: null, again: true }]);

    const [row] = rowsIn(s, padOf(s, ledger, NOW));
    const once = [...ledger, endOf(s, row!.card, NOW)];
    expect(engineHolds(once)).toEqual([[person, 240]]);
    expect(cardsIn(s, padOf(s, once, NOW))).toEqual([row!.card]);
    expect(read(once)).toEqual([{ classKey: short, person, left: 40, blockedBy: null, again: false }]);

    const twice = [...once, endOf(s, row!.card, NOW)];
    expect(engineHolds(twice)).toEqual([]);
    expect(read(twice)).toEqual([]);
  });

  it("(c) one without a player waits for the named one before it, which the engine would end instead", () => {
    const ledger = [...running(s), card(s, short, LATE, { person: "H-p7" }), card(s, short, LATE)];
    expect(read(ledger)).toEqual([
      { classKey: short, person: "H-p7", left: 40, blockedBy: null, again: false },
      { classKey: short, person: null, left: 40, blockedBy: "H-p7", again: false },
    ]);
    const [seven, waiting] = rowsIn(s, padOf(s, ledger, NOW));
    expect(waiting!.blockedBy).toEqual(seven!.card);
    // Why it waits: its own entry takes number 7's card.
    expect(engineHolds([...ledger, endOf(s, waiting!.card, NOW)])).toEqual([[null, 240]]);
    // And once number 7's is ended it can be.
    const ended = [...ledger, endOf(s, seven!.card, NOW)];
    expect(read(ended)).toEqual([{ classKey: short, person: null, left: 40, blockedBy: null, again: false }]);
    expect(engineHolds([...ended, endOf(s, waiting!.card, NOW)])).toEqual([]);
  });

  it("a named one waits for nobody, and its entry takes its own card", () => {
    const ledger = [...running(s), card(s, short, LATE), card(s, short, LATE, { person: "H-p7" })];
    expect(read(ledger)).toEqual([
      { classKey: short, person: null, left: 40, blockedBy: null, again: false },
      { classKey: short, person: "H-p7", left: 40, blockedBy: null, again: false },
    ]);
    const seven = rowsIn(s, padOf(s, ledger, NOW))[1]!;
    expect(engineHolds([...ledger, endOf(s, seven.card, NOW)])).toEqual([[null, 240]]);
  });

  it("one player's card of another class stands in nobody's way, running or run out", () => {
    const seven = { person: "H-p7" };
    const longRow = { classKey: long, person: "H-p7", left: 220, blockedBy: null, again: false };
    const bothRun = [...running(s), card(s, short, LATE, seven), card(s, long, LATE, seven)];
    expect(read(bothRun)).toEqual([{ classKey: short, person: "H-p7", left: 40, blockedBy: null, again: false }, longRow]);
    const second = rowsIn(s, padOf(s, bothRun, NOW))[1]!;
    expect(engineHolds([...bothRun, endOf(s, second.card, NOW)])).toEqual([["H-p7", 240]]);

    const firstOver = [...running(s), card(s, short, EARLY, seven), card(s, long, LATE, seven)];
    expect(engineHolds(firstOver)).toEqual([
      ["H-p7", 180],
      ["H-p7", 420],
    ]);
    expect(read(firstOver)).toEqual([longRow]);
    const [only] = rowsIn(s, padOf(s, firstOver, NOW));
    expect(engineHolds([...firstOver, endOf(s, only!.card, NOW)])).toEqual([]);
  });

  it("(d) one for the rest of the match has no row and stands in nobody's way", () => {
    const ledger = [...running(s), card(s, forGood, LATE, { person: "H-p2" }), card(s, long, LATE)];
    expect(cardsIn(s, padOf(s, ledger, NOW))).toHaveLength(2);
    expect(read(ledger)).toEqual([{ classKey: long, person: null, left: 220, blockedBy: null, again: false }]);
  });

  it("gives two of a kind one row, and one tap ends one of them", () => {
    const ledger = [...running(s), card(s, long, EARLY), card(s, long, LATE)];
    expect(read(ledger)).toEqual([{ classKey: long, person: null, left: 160, blockedBy: null, again: false }]);
    const [row] = rowsIn(s, padOf(s, ledger, NOW));
    expect(engineHolds([...ledger, endOf(s, row!.card, NOW)])).toEqual([[null, 420]]);
  });

  it("keeps the teams apart", () => {
    const ledger = [...running(s), card(s, short, EARLY, { by: "A" }), card(s, short, LATE, { by: "A", person: "A-p7" }), card(s, short, LATE)];
    expect(read(ledger, "home")).toEqual([{ classKey: short, person: null, left: 40, blockedBy: null, again: false }]);
    expect(read(ledger, "away")).toEqual([{ classKey: short, person: "A-p7", left: 40, blockedBy: null, again: false }]);
  });

  it("R1: without a clock entry nothing is known to be over, so no row needs a second tap", () => {
    const ledger = [START, card(s, short, at(first, 0)), card(s, long, null)];
    expect(read(ledger)).toEqual([
      { classKey: short, person: null, left: null, blockedBy: null, again: false },
      { classKey: long, person: null, left: null, blockedBy: null, again: false },
    ]);
  });

  it("has no row for an empty ledger and before anything is folded", () => {
    expect(rowsIn(s, padOf(s, []))).toEqual([]);
    expect(rowsIn(s, nothingFolded(s))).toEqual([]);
  });
});

// ---------------------------------------------------------------------------
// The minutes on an entry
// ---------------------------------------------------------------------------

describe("awardedMinutes", () => {
  it("every class of every variant: only a number that is not the class's own, and none for a class without minutes", () => {
    let withMinutes = 0;
    let without = 0;
    for (const { sport, name } of VARIANTS) {
      const declared = (sport.cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions.classes;
      const { min, max } = sport.spec.rules.suspensionMinutes(sport.cfg);
      for (const classKey of sport.spec.rules.suspensionClasses(sport.cfg)) {
        const own = declared[classKey]!.minutes;
        const sent = (chosen: number | null) => awardedMinutes(sport.cfg, classKey, chosen);
        expect(sent(null), `${name} ${classKey}: nothing chosen`).toEqual({});
        if (own === null) {
          for (let minutes = min; minutes <= max; minutes++) expect(sent(minutes), `${name} ${classKey}: ${minutes}`).toEqual({});
          without++;
          continue;
        }
        expect(sent(own), `${name} ${classKey}: its own`).toEqual({});
        expect(sent(own + 1), `${name} ${classKey}: one more`).toEqual({ minutes: own + 1 });
        expect(sent(own), `${name} ${classKey}: back again`).toEqual({});
        withMinutes++;
      }
    }
    console.log(`awardedMinutes: ${withMinutes + without} classes checked, ${without} of them without minutes`);
    // Field: green, yellow and red in 3 variants. Ice: the seven classes of the IIHF, then two. Red and game misconduct have no minutes.
    expect([withMinutes, without]).toEqual([6 + 6 + 2, 3 + 1]);
  });

  it("sends nothing for a class the match does not have, or a match without cards", () => {
    expect(awardedMinutes(FIELD.cfg, "minor", 3)).toEqual({});
    expect(awardedMinutes({ ...(FIELD.cfg as object), suspensions: null }, "green", 3)).toEqual({});
    expect(awardedMinutes(undefined, "green", 3)).toEqual({});
  });
});
