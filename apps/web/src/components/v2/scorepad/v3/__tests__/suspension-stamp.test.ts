// The time on a card, a penalty and every entry that is asked first and saved later, for both hockeys (the phone pad's hockey
// design, section 7, rules R1 and R2; R3 is in whistle-at.test.ts).
//
// The match, the pad's clock and the entry sent are the real ones: every state is folded by the engine, the clock is seated by
// the host's own `reconcileClock` from the ledger's clock entries, the card comes out of the real sheet and goes through the
// host's `stampFor` with the engine's own schema, and the engine then takes it as the server would (`strictFromSeq` on it).
// Every expected time is worked out by hand: a green card and a minor are two minutes (FIH 14.1, IIHF 16.2).
import { describe, expect, it } from "vitest";
import { foldMatch, initSquads, type EventEnvelope } from "@seazn/engine/core";
import type { AnySportModule } from "@seazn/engine/sport";
import { makeEnvelope } from "@seazn/engine/testkit";
import en from "@/dictionaries/en/ui.json";
import es from "@/dictionaries/es/ui.json";
import fr from "@/dictionaries/fr/ui.json";
import nl from "@/dictionaries/nl/ui.json";
import { interpolate } from "@/lib/i18n-runtime";
import type { GameTimeShape } from "@/lib/period-clock";
import { orderedActivity, priorActivityEvents, type ActivityDetailResolver } from "../activity";
import { latestClockAnchor, reconcileClock, stampOf, type PadClock } from "../clock";
import { buildTopRibbon, stampFor } from "../pad-host";
import { buildRibbon } from "../ribbon";
import { hockeySkinV3 } from "../skins/hockey";
import { icehockeySkinV3 } from "../skins/icehockey";
import { buildClock, pressStamp, standingOf, suspensionStamp, withStamp } from "../skins/period-shared";
import type { GuidedSheetSpec, PadHostView, TileSpec } from "../types";
import { hockey, icehockey, lineupsFor, nextAdvanceOf, shootoutCfgOf, shootoutNextOf, summaryOf, type PeriodStateLike } from "./_period-fold";

const T = (key: string) => key;

interface Sport {
  readonly key: "hockey" | "icehockey";
  readonly module: AnySportModule;
  readonly skin: ReturnType<typeof hockeySkinV3>;
  /** The variant with a shoot-out, so one match has every phase. */
  readonly cfg: unknown;
  readonly first: string;
  readonly second: string;
  /** The first period's length in seconds, by the rulebook. */
  readonly length: number;
  /** A class of two minutes that leaves the team short. */
  readonly card: string;
  /** What the board says while the home team is one short. */
  readonly short: string;
  /** Hockey refuses a goal without its kind. */
  readonly goalKind: Readonly<Record<string, unknown>>;
  readonly setPiece: string;
}

const SPORTS: readonly Sport[] = [
  {
    key: "hockey",
    module: hockey as AnySportModule,
    skin: hockeySkinV3(T),
    cfg: shootoutCfgOf(hockey as AnySportModule).cfg,
    first: "Q1",
    second: "Q2",
    length: 900,
    card: "green",
    short: "10v11",
    goalKind: { kind: "fg" },
    setPiece: "pc",
  },
  {
    key: "icehockey",
    module: icehockey as AnySportModule,
    skin: icehockeySkinV3(T),
    cfg: shootoutCfgOf(icehockey as AnySportModule).cfg,
    first: "P1",
    second: "P2",
    length: 1200,
    card: "minor",
    short: "4v5",
    goalKind: {},
    setPiece: "ps",
  },
];

// ---------------------------------------------------------------------------
// A ledger, and a pad on it
// ---------------------------------------------------------------------------

/** Seconds of real time since the match was opened, for the entry's `recordedAt`. */
type Entry = readonly [type: string, payload?: unknown, sec?: number, takesBack?: number];

const OPENED = Date.parse("2026-12-24T10:00:00.000Z");
const at = (period: string, elapsed: number): GameTimeShape => ({ period, elapsed });

const envelopes = (entries: readonly Entry[]): EventEnvelope[] =>
  entries.map(([type, payload, sec = 0, takesBack], seq) => ({
    ...makeEnvelope(seq, { type, payload: payload ?? {} }, takesBack === undefined ? undefined : `e-${takesBack}`),
    recordedAt: new Date(OPENED + sec * 1000).toISOString(),
  }));

/** Folds as the server does for a new entry: everything from `strictFrom` on by the strict rules. */
function fold(sport: Sport, entries: readonly Entry[], strictFrom?: number): PeriodStateLike {
  const opts = strictFrom === undefined ? {} : { strictFromSeq: strictFrom };
  return foldMatch(sport.module as never, sport.cfg as never, lineupsFor(sport.module, sport.cfg), envelopes(entries), opts) as PeriodStateLike;
}

interface Pad {
  readonly entries: readonly Entry[];
  readonly view: PadHostView;
  readonly clock: PadClock | null;
}

/** One render of the pad, as `pad-host.tsx` does it: the view carries the reading of the clock held so far, and only then is the
 *  clock seated again from the match. So the first render after a whistle still reads the old period's time. */
function render(sport: Sport, entries: readonly Entry[], held: PadClock | null, sec: number): Pad {
  const events = envelopes(entries);
  const state = fold(sport, entries);
  const clockAt = stampOf(held, OPENED + sec * 1000);
  const view: PadHostView = {
    cfg: sport.cfg,
    state,
    summary: summaryOf(sport.module, state),
    phase: state.phase === "pre" ? "pre" : "live",
    band: 3,
    entitlements: {},
    personNames: {},
    squads: (state.squads ?? initSquads(lineupsFor(sport.module, sport.cfg))) as PadHostView["squads"],
    events,
    foldedEvents: events,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: {},
    ...(clockAt === undefined ? {} : { clockAt }),
  };
  const spec = sport.skin.clock!(view);
  const clock = reconcileClock(held, spec, latestClockAnchor(events, `${sport.key}.clock`, new Set()), 0);
  return { entries, view, clock };
}

/** The pad once it has settled on these entries. */
const settled = (sport: Sport, entries: readonly Entry[], sec: number, held: PadClock | null = null): Pad =>
  render(sport, entries, render(sport, entries, held, sec).clock, sec);

/** What the host sends for `payload`: its own time only where the entry has no `at` of its own. */
function sent(sport: Sport, pad: Pad, type: string, payload: unknown, sec: number): Record<string, unknown> {
  const spec = sport.skin.clock!(pad.view);
  const floor = spec?.seed === undefined ? undefined : at(spec.period, spec.seed);
  return stampFor(sport.module, type, payload, pad.clock, OPENED + sec * 1000, floor) as Record<string, unknown>;
}

/** The card as the sheet of the wide pad sends it. */
function cardFrom(sport: Sport, pad: Pad, sec: number): Record<string, unknown> {
  const sheet = sport.skin.sheets!(pad.view)["suspension-home"] as GuidedSheetSpec;
  return sent(sport, pad, sheet.event, sheet.buildPayload({ class: sport.card }), sec);
}

function tilePayload(sport: Sport, pad: Pad, id: string): { type: string; payload: Record<string, unknown> } {
  const tile = sport.skin.tiles(pad.view).find((one: TileSpec) => one.id === id);
  expect(tile, `${sport.key}: no tile "${id}"`).toBeDefined();
  return (tile!.action as { event: { type: string; payload: Record<string, unknown> } }).event;
}

const strengthOf = (sport: Sport, state: PeriodStateLike) =>
  (summaryOf(sport.module, state) as { detail?: { strength?: string | null } }).detail?.strength ?? null;

type Held = { expiresAt?: GameTimeShape; startedAt?: GameTimeShape };
const cardsIn = (state: PeriodStateLike) => state.suspensions as Held[];

/** The match played on by whistles alone, level, then the shoot-out until it is decided: the entries after each step. */
function playedOut(sport: Sport, entries: readonly Entry[]): readonly Entry[] {
  const all: Entry[] = entries.some(([type]) => type === "core.start") ? [...entries] : [...entries, ["core.start"]];
  for (let step = 0; step < 40; step++) {
    const state = fold(sport, all);
    const next = nextAdvanceOf(sport.module, state);
    if (next !== null) all.push([`${sport.key}.period.advance`, { to: next }]);
    else if (state.phase === "SHOOTOUT") {
      const side = shootoutNextOf(sport.module, state) ?? "home";
      all.push([`${sport.key}.shootout.attempt`, { by: side === "home" ? "H" : "A", scored: side === "home" }]);
    } else return all;
  }
  throw new Error(`${sport.key}: the match was never decided`);
}

const start: Entry = ["core.start"];
const clock = (s: Sport, running: boolean, time: GameTimeShape, sec: number): Entry => [`${s.key}.clock`, { running, at: time }, sec];
const goal = (s: Sport, time?: GameTimeShape, sec = 0): Entry => [`${s.key}.goal`, { by: "A", ...s.goalKind, ...(time === undefined ? {} : { at: time }) }, sec];
const whistle = (s: Sport, time?: GameTimeShape, sec = 0): Entry => [`${s.key}.period.advance`, { to: s.second, ...(time === undefined ? {} : { at: time }) }, sec];
/** The whole first period with its clock, up to and with the whistle. */
const firstPeriod = (s: Sport): readonly Entry[] => [
  start,
  clock(s, true, at(s.first, 0), 0),
  clock(s, false, at(s.first, s.length), s.length),
  whistle(s, at(s.first, s.length), s.length + 5),
];
/** The second period's clock started, a set piece at 0:05, and that Start taken back. */
const startTakenBack = (s: Sport): readonly Entry[] => {
  const before = firstPeriod(s);
  const setPiece: Entry = [`${s.key}.set_piece`, { by: "A", kind: s.setPiece, at: at(s.second, 5) }, s.length + 65];
  return [...before, clock(s, true, at(s.second, 0), s.length + 60), setPiece, ["core.void", {}, s.length + 70, before.length]];
};
/** The match up to the shoot-out, by whistles alone. */
function toShootout(s: Sport): readonly Entry[] {
  const all = playedOut(s, [start]);
  return all.slice(0, all.findIndex(([type]) => type === `${s.key}.shootout.attempt`));
}

// ---------------------------------------------------------------------------
// The card
// ---------------------------------------------------------------------------

interface Row {
  readonly state: string;
  readonly ledger: (s: Sport) => readonly Entry[];
  /** What another scorer records while the question is open. */
  readonly meanwhile?: (s: Sport) => readonly Entry[];
  /** Real seconds at which the key is tapped. */
  readonly sec: (s: Sport) => number;
  /** What the pad's clock says at that tap. Null: it does not know. */
  readonly press: (s: Sport) => GameTimeShape | null;
  /** Null: no `at` on the entry. */
  readonly stamp: (s: Sport) => GameTimeShape | null;
  readonly ends: (s: Sport) => GameTimeShape | null;
  /** Cards without a time that the ledger itself holds. */
  readonly alsoStands?: number;
}

const ROWS: readonly Row[] = [
  {
    state: "the clock runs, at 5:00 of the first period",
    ledger: (s) => [start, clock(s, true, at(s.first, 0), 0)],
    sec: () => 300,
    press: (s) => at(s.first, 300),
    stamp: (s) => at(s.first, 300),
    ends: (s) => at(s.first, 420),
  },
  {
    state: "the clock is paused at 5:00 of the first period",
    ledger: (s) => [start, clock(s, true, at(s.first, 0), 0), clock(s, false, at(s.first, 300), 300)],
    sec: () => 380,
    press: (s) => at(s.first, 300),
    stamp: (s) => at(s.first, 300),
    ends: (s) => at(s.first, 420),
  },
  {
    state: "another scorer's entry at 5:10 came in",
    ledger: (s) => [start, clock(s, true, at(s.first, 0), 0), clock(s, false, at(s.first, 300), 300)],
    meanwhile: (s) => [goal(s, at(s.first, 310), 310)],
    sec: () => 312,
    press: (s) => at(s.first, 300),
    stamp: (s) => at(s.first, 310),
    ends: (s) => at(s.first, 430),
  },
  {
    state: "after the whistle, the clock used in the first period",
    ledger: firstPeriod,
    sec: (s) => s.length + 60,
    press: () => null,
    stamp: (s) => at(s.second, 0),
    ends: (s) => at(s.second, 120),
  },
  {
    state: "a second card in the same break",
    ledger: (s) => [...firstPeriod(s), [`${s.key}.suspension.start`, { by: "A", class: s.card, at: at(s.second, 0) }, s.length + 60]],
    sec: (s) => s.length + 90,
    press: () => null,
    stamp: (s) => at(s.second, 0),
    ends: (s) => at(s.second, 120),
  },
  {
    state: "Start match tapped, the clock never started",
    ledger: () => [start],
    sec: () => 200,
    press: () => null,
    stamp: (s) => at(s.first, 0),
    ends: (s) => at(s.first, 120),
  },
  {
    state: "before Start match",
    ledger: () => [],
    sec: () => 0,
    press: () => null,
    stamp: () => at("pre", 0),
    ends: (s) => at(s.first, 120),
  },
  {
    state: "no clock in the match, and a goal without a time in this period",
    ledger: (s) => [start, goal(s)],
    sec: () => 400,
    press: () => null,
    stamp: () => null,
    ends: () => null,
  },
  {
    state: "that goal taken back",
    ledger: (s) => [start, goal(s), ["core.void", {}, 410, 1]],
    sec: () => 420,
    press: () => null,
    stamp: (s) => at(s.first, 0),
    ends: (s) => at(s.first, 120),
  },
  {
    state: "the clock used before, and a goal without a time in this break",
    ledger: (s) => [...firstPeriod(s), goal(s, undefined, s.length + 30)],
    sec: (s) => s.length + 60,
    press: () => null,
    stamp: (s) => at(s.second, 0),
    ends: (s) => at(s.second, 120),
  },
  // Nobody reads a clock, and the newest entry has a time: the earliest one the engine still takes.
  {
    state: "the clock's Start taken back, after a set piece at 0:05",
    ledger: startTakenBack,
    sec: (s) => s.length + 100,
    press: (s) => at(s.second, 5),
    stamp: (s) => at(s.second, 5),
    ends: (s) => at(s.second, 125),
  },
  {
    state: "and then the whistle taken back too, and given again",
    ledger: (s) => [...startTakenBack(s), ["core.void", {}, s.length + 80, firstPeriod(s).length - 1], whistle(s, undefined, s.length + 85)],
    sec: (s) => s.length + 100,
    press: (s) => at(s.second, 5),
    stamp: (s) => at(s.second, 5),
    ends: (s) => at(s.second, 125),
  },
  {
    state: "the shoot-out",
    ledger: toShootout,
    sec: () => 5000,
    press: () => null,
    stamp: () => at("SHOOTOUT", 0),
    ends: () => at("SHOOTOUT", 0),
  },
  {
    state: "the shoot-out, after an attempt",
    ledger: (s) => {
      const played = playedOut(s, [start]);
      return played.slice(0, played.findIndex(([type]) => type === `${s.key}.shootout.attempt`) + 1);
    },
    sec: () => 5050,
    press: () => null,
    stamp: () => at("SHOOTOUT", 0),
    ends: () => at("SHOOTOUT", 0),
  },
  {
    state: "a second card in the shoot-out",
    ledger: (s) => [...toShootout(s), [`${s.key}.suspension.start`, { by: "A", class: s.card, at: at("SHOOTOUT", 0) }, 5000]],
    sec: () => 5050,
    press: () => null,
    stamp: () => at("SHOOTOUT", 0),
    ends: () => at("SHOOTOUT", 0),
  },
  {
    state: "no clock in the match, and the goal without a time was in the period before",
    ledger: (s) => [start, goal(s), whistle(s, at(s.first, 0), 1000)],
    sec: () => 1100,
    press: () => null,
    stamp: (s) => at(s.second, 0),
    ends: (s) => at(s.second, 120),
  },
  {
    state: "another scorer's goal of the first period came in after its whistle",
    ledger: (s) => [...firstPeriod(s), goal(s, at(s.first, s.length), s.length + 20)],
    sec: (s) => s.length + 60,
    press: () => null,
    stamp: (s) => at(s.second, 0),
    ends: (s) => at(s.second, 120),
  },
  {
    state: "a card without a time was given before Start match, by an older pad",
    ledger: (s) => [[`${s.key}.suspension.start`, { by: "A", class: s.card }], start],
    sec: () => 60,
    press: () => null,
    stamp: (s) => at(s.first, 0),
    ends: (s) => at(s.first, 120),
    alsoStands: 1,
  },
  {
    state: "play stopped and resumed, without a clock: no play has been recorded",
    ledger: () => [start, ["core.suspend", { reason: "rain" }, 60], ["core.resume", {}, 90]],
    sec: () => 100,
    press: () => null,
    stamp: (s) => at(s.first, 0),
    ends: (s) => at(s.first, 120),
  },
  {
    state: "another scorer ended the period while the question was open",
    ledger: (s) => [start, clock(s, true, at(s.first, 0), 0)],
    meanwhile: (s) => [whistle(s, at(s.first, 895), 895)],
    sec: () => 890,
    press: (s) => at(s.first, 890),
    stamp: (s) => at(s.second, 0),
    ends: (s) => at(s.second, 120),
  },
];

describe("the time on a card or a penalty", () => {
  let checked = 0;
  for (const sport of SPORTS) {
    for (const row of ROWS) {
      it(`${sport.key}: ${row.state}`, () => {
        const sec = row.sec(sport);
        const press = row.press(sport);
        const stamp = row.stamp(sport);
        const tapped = settled(sport, row.ledger(sport), sec);
        expect(tapped.view.clockAt ?? null, "what the pad's clock says at the tap").toEqual(press);

        const entries = [...row.ledger(sport), ...(row.meanwhile?.(sport) ?? [])];
        // The render in which the other scorer's entry arrives, and the one after it.
        const arriving = render(sport, entries, tapped.clock, sec);
        const saved = render(sport, entries, arriving.clock, sec);
        let card: Record<string, unknown> = {};
        for (const pad of [arriving, saved]) {
          card = cardFrom(sport, pad, sec);
          expect(card.class).toBe(sport.card);
          expect("at" in card, "a card without a time has no key `at`").toBe(stamp !== null);
          expect(card.at ?? null).toEqual(stamp);
          expect(suspensionStamp(pad.view, press ?? undefined) ?? null, "asked with the press itself").toEqual(stamp);
        }

        // The engine takes it by the rules of a new entry, and works out its end from it.
        const recorded: readonly Entry[] = [...entries, [`${sport.key}.suspension.start`, card, sec]];
        const state = fold(sport, recorded, entries.length);
        expect(cardsIn(state).at(-1)!.expiresAt ?? null).toEqual(row.ends(sport));

        // Played on to the end, no timed card is left in the engine's list.
        const over = fold(sport, playedOut(sport, recorded));
        expect(over.outcome, "the match was played out").not.toBeNull();
        expect(cardsIn(over).filter(({ startedAt }) => startedAt !== undefined)).toEqual([]);
        expect(cardsIn(over).length, "only a card without a time stands until it is ended by hand").toBe((stamp === null ? 1 : 0) + (row.alsoStands ?? 0));
        checked++;
      });
    }
  }

  it("checked every state in both sports", () => {
    console.info(`[suspension-stamp] states checked: ${checked}`);
    expect(ROWS.length).toBe(20);
    expect(checked).toBe(ROWS.length * SPORTS.length);
  });

  it("is never before the newest time in the phase, where nobody has read a clock: a substitution at 5:10 came in meanwhile", () => {
    for (const sport of SPORTS) {
      const slot = sport.skin.swap!(settled(sport, [start], 300).view).find(({ id }) => id === "sub-home")!;
      const { type, payload } = slot.buildEvent!(slot.offCandidates![1]!, slot.candidates![0]!) as { type: string; payload: Record<string, unknown> };
      const entries: readonly Entry[] = [start, [type, { ...payload, at: at(sport.first, 310) }, 310]];
      const stamp = suspensionStamp(settled(sport, entries, 315).view, undefined);
      expect(stamp, sport.key).toEqual(at(sport.first, 310));
      const card: Entry = [`${sport.key}.suspension.start`, { by: "H", class: sport.card, at: stamp }, 315];
      expect(cardsIn(fold(sport, [...entries, card], entries.length))[0]!.expiresAt, sport.key).toEqual(at(sport.first, 430));
    }
  });

  it("has no time where play has been timed and the clock was unknown at the tap: 0:00 would end it too early", () => {
    for (const sport of SPORTS) {
      const pad = settled(sport, [start, goal(sport, at(sport.first, 300))], 310);
      expect(suspensionStamp(pad.view, undefined), sport.key).toBeUndefined();
      expect(suspensionStamp(pad.view, at(sport.first, 300)), sport.key).toEqual(at(sport.first, 300));
    }
  });

  it("has no time once the match is over: the engine refuses the card for that, not for a period it does not know", () => {
    for (const sport of SPORTS) {
      const pad = settled(sport, playedOut(sport, firstPeriod(sport)), 6000);
      expect(pad.view.state).toMatchObject({ phase: "done" });
      expect(suspensionStamp(pad.view, undefined), sport.key).toBeUndefined();
    }
  });
});

// ---------------------------------------------------------------------------
// R1: a scorer without a clock
// ---------------------------------------------------------------------------

describe("R1 no clock, card first", () => {
  for (const sport of SPORTS) {
    const goalOf = (pad: Pad, sec: number) => {
      const { type, payload } = tilePayload(sport, pad, "goal-away");
      return sent(sport, pad, type, { ...payload, ...sport.goalKind }, sec);
    };
    const setPieceOf = (pad: Pad, sec: number) => {
      const sheet = sport.skin.sheets!(pad.view)["set-piece"] as GuidedSheetSpec;
      return sent(sport, pad, sheet.event, sheet.buildPayload({ by: "H", kind: sport.setPiece, outcome: "saved" }), sec);
    };

    for (const [when, before] of [
      ["the first period", [start]],
      ["a later period", [start, whistle(sport, at(sport.first, 0), 1000)]],
    ] as const) {
      it(`${sport.key}, ${when}: the card is stamped 0:00, what comes after it has no time, and the card ends at the whistle`, () => {
        const phase = before.length === 1 ? sport.first : sport.second;
        const empty = settled(sport, before, 1100);
        const card = cardFrom(sport, empty, 1100);
        expect(card.at).toEqual(at(phase, 0));

        const withCard: readonly Entry[] = [...before, [`${sport.key}.suspension.start`, card, 1100]];
        const pad = settled(sport, withCard, 1500, empty.clock);
        const spec = buildClock(pad.view)!;
        expect(spec.period).toBe(phase);
        expect("seed" in spec, "0:00 is the card's own time, nobody has read a clock").toBe(false);
        expect(pad.view.clockAt).toBeUndefined();
        expect("at" in goalOf(pad, 1500)).toBe(false);
        expect("at" in setPieceOf(pad, 1500)).toBe(false);

        const scored: readonly Entry[] = [...withCard, [`${sport.key}.goal`, goalOf(pad, 1500), 1500]];
        const state = fold(sport, scored, before.length);
        expect(strengthOf(sport, state), "still short").toBe(sport.short);
        const advance = tilePayload(sport, settled(sport, scored, 1600, pad.clock), "advance");
        expect(advance.payload.at).toEqual(at(phase, 0));
        const after = fold(sport, [...scored, [advance.type, advance.payload, 1600]], scored.length);
        expect(after.phase).not.toBe(phase);
        expect(strengthOf(sport, after), "full again after that period's whistle").toBeNull();
        expect(cardsIn(after)).toEqual([]);
      });
    }

    it(`${sport.key}: a clock read in the first period only says nothing about the second: the card's 0:00 is not the time of its goals`, () => {
      const before = firstPeriod(sport);
      const sec = sport.length + 60;
      const empty = settled(sport, before, sec);
      const withCard: readonly Entry[] = [...before, [`${sport.key}.suspension.start`, cardFrom(sport, empty, sec), sec]];
      const pad = settled(sport, withCard, sec + 720, empty.clock);
      expect(buildClock(pad.view)).toEqual({ period: sport.second, shared: true });
      expect("at" in goalOf(pad, sec + 720), "twelve minutes into the second period").toBe(false);
      // Its pair: the clock started in the second period.
      const read = settled(sport, [...withCard, clock(sport, true, at(sport.second, 0), sec + 90)], sec + 100, pad.clock);
      expect(buildClock(read.view)).toEqual({ period: sport.second, seed: 0, shared: true });
      expect(goalOf(read, sec + 100).at).toEqual(at(sport.second, 10));
    });

    it(`${sport.key}: a clock entry taken back, or one without a time, is no clock entry`, () => {
      const card: Entry = [`${sport.key}.suspension.start`, { by: "H", class: sport.card, at: at(sport.first, 0) }, 30];
      const running = clock(sport, true, at(sport.first, 0), 10);
      expect(buildClock(settled(sport, [start, running, card], 40).view)!.seed).toBe(0);
      expect(buildClock(settled(sport, [start, running, card, ["core.void", {}, 35, 1]], 40).view)).toEqual({ period: sport.first, shared: true });
      expect(buildClock(settled(sport, [start, [`${sport.key}.clock`, { running: true }, 10], card], 40).view)).toEqual({ period: sport.first, shared: true });
    });
  }
});

// ---------------------------------------------------------------------------
// The time left, on the pad from 768 up
// ---------------------------------------------------------------------------

describe("the strip counts a card down only where a clock can move the number", () => {
  const boxOn = (sport: Sport, pad: Pad) => sport.skin.scorebug(pad.view).strip.find(({ id }) => id === "box")?.value;

  for (const sport of SPORTS) {
    const name = `pad.${sport.key}.class.${sport.card}`;

    it(`${sport.key}: no clock entry in the match: the card's name, at once, ten minutes later and after a goal`, () => {
      const card = (pad: Pad, sec: number): Entry => [`${sport.key}.suspension.start`, cardFrom(sport, pad, sec), sec];
      const inFirst: readonly Entry[] = [start, card(settled(sport, [start], 30), 30)];
      const later: readonly Entry[] = [start, whistle(sport, at(sport.first, 0), 1000)];
      const inSecond: readonly Entry[] = [...later, card(settled(sport, later, 1100), 1100)];
      for (const entries of [inFirst, inSecond]) {
        expect(cardsIn(fold(sport, entries))[0]!.expiresAt, "the engine knows when it ends").toBeDefined();
        expect(boxOn(sport, settled(sport, entries, 1100))).toBe(name);
        expect(boxOn(sport, settled(sport, entries, 1700))).toBe(name);
        expect(boxOn(sport, settled(sport, [...entries, goal(sport)], 1750))).toBe(name);
      }
    });

    it(`${sport.key}: in the shoot-out: the card's name, in a match with a clock too`, () => {
      const timed = playedOut(sport, firstPeriod(sport));
      const timedShootout = timed.slice(0, timed.findIndex(([type]) => type === `${sport.key}.shootout.attempt`));
      for (const entries of [toShootout(sport), timedShootout]) {
        const card = cardFrom(sport, settled(sport, entries, 5000), 5000);
        expect(card.at).toEqual(at("SHOOTOUT", 0));
        expect(boxOn(sport, settled(sport, [...entries, [`${sport.key}.suspension.start`, card, 5000]], 5060))).toBe(name);
      }
    });

    it(`${sport.key}: with a clock the number shows, moves with it, and stands at the full time in a break`, () => {
      const running = [start, clock(sport, true, at(sport.first, 0), 0)];
      const card = cardFrom(sport, settled(sport, running, 300), 300);
      const entries: readonly Entry[] = [...running, [`${sport.key}.suspension.start`, card, 300]];
      expect(boxOn(sport, settled(sport, entries, 300))).toBe("2:00");
      expect(boxOn(sport, settled(sport, entries, 340))).toBe("1:20");
      const inBreak = sport.length + 60;
      const given = cardFrom(sport, settled(sport, firstPeriod(sport), inBreak), inBreak);
      expect(boxOn(sport, settled(sport, [...firstPeriod(sport), [`${sport.key}.suspension.start`, given, inBreak]], inBreak + 30))).toBe("2:00");
    });

    it(`${sport.key}: a clock used in the first period only: the number stands in the break, and goes with the first goal of the next period`, () => {
      const sec = sport.length + 60;
      const card: Entry = [`${sport.key}.suspension.start`, cardFrom(sport, settled(sport, firstPeriod(sport), sec), sec), sec];
      const inBreak: readonly Entry[] = [...firstPeriod(sport), card];
      const pad = settled(sport, inBreak, sec + 30);
      expect(boxOn(sport, pad)).toBe("2:00");
      const { type, payload } = tilePayload(sport, pad, "goal-away");
      const scored: readonly Entry[] = [...inBreak, [type, sent(sport, pad, type, { ...payload, ...sport.goalKind }, sec + 780), sec + 780]];
      expect(scored.at(-1)![1], "nobody has started the clock, so the goal has no time").not.toHaveProperty("at");
      expect(boxOn(sport, settled(sport, scored, sec + 781, pad.clock))).toBe(name);
      // The goal taken back, and the clock started after all.
      expect(boxOn(sport, settled(sport, [...scored, ["core.void", {}, sec + 790, scored.length - 1]], sec + 791))).toBe("2:00");
      expect(boxOn(sport, settled(sport, [...scored, clock(sport, true, at(sport.second, 0), sec + 800)], sec + 830))).toBe("1:30");
    });
  }
});

// ---------------------------------------------------------------------------
// The whistle taken back, and what was recorded after it still stands
// ---------------------------------------------------------------------------

describe("a period ended by mistake, a card in that break, then the whistle taken back", () => {
  /** What the pad's own keys send, or null where the pad does not have the key. */
  const goalFrom = (sport: Sport, pad: Pad, sec: number): Entry => {
    const { type, payload } = tilePayload(sport, pad, "goal-away");
    return [type, sent(sport, pad, type, { ...payload, ...sport.goalKind }, sec), sec];
  };
  const whistleFrom = (sport: Sport, pad: Pad, sec: number): Entry => {
    const { type, payload } = tilePayload(sport, pad, "advance");
    return [type, sent(sport, pad, type, payload, sec), sec];
  };
  const startCard = (sport: Sport, payload: unknown, sec: number): Entry => [`${sport.key}.suspension.start`, payload, sec];
  /** The pad's list of entries, newest first: the line under the board is the first of them (`buildTopRibbon`). */
  const linesOf = (sport: Sport, pad: Pad, dict: object = en): string[] => {
    const t = (key: string, vars?: Record<string, string | number>) => interpolate((dict as Record<string, string>)[key] ?? `no copy for ${key}`, vars);
    const skin = (sport.key === "hockey" ? hockeySkinV3 : icehockeySkinV3)(t);
    const rows = pad.view.events.map(({ id, seq, type, payload, voids }) => ({ id, seq, type, payload, voids: voids ?? null }));
    const resolve: ActivityDetailResolver = (eventType, payload, history) =>
      skin.activityDetail!({ t, eventType, payload, history, cfg: pad.view.cfg, state: pad.view.state, personNames: {} });
    const newestFirst = orderedActivity(rows);
    const list = newestFirst.map(({ type, payload }, i) =>
      buildRibbon(type, payload as Record<string, unknown>, (id) => id, t, resolve(type, payload as Record<string, unknown>, priorActivityEvents(newestFirst, i))).text,
    );
    expect(buildTopRibbon(rows, (id) => id, t, resolve)?.text, "premise: the last line is the list's first").toBe(list[0]);
    return list;
  };

  for (const sport of SPORTS) {
    for (const [name, before] of [
      ["with a clock", [start, clock(sport, true, at(sport.first, 0), 0), clock(sport, false, at(sport.first, 600), 600)]],
      ["without a clock", [start]],
    ] as const) {
      const mistake = whistle(sport, before.length > 1 ? at(sport.first, 600) : at(sport.first, 0), 610);
      const ended: readonly Entry[] = [...before, mistake];

      it(`${sport.key}, ${name}: the pad goes on, and the card still ends two minutes into the next period`, () => {
        const inBreak = settled(sport, ended, 620);
        const card = cardFrom(sport, inBreak, 620);
        expect(card.at).toEqual(at(sport.second, 0));
        let entries: readonly Entry[] = [...ended, startCard(sport, card, 620), ["core.void", {}, 630, before.length]];
        let pad = settled(sport, entries, 640, inBreak.clock);
        expect(pad.view.state).toMatchObject({ phase: sport.first });
        // Why: the engine refuses every time of the first period while the card stands in the second.
        expect(() => fold(sport, [...entries, goal(sport, at(sport.first, 700))], entries.length)).toThrow(/before the newest accepted stamp/);
        expect(pad.view.clockAt, "so the pad has no clock").toBeUndefined();
        expect(pressStamp(pad.view, at(sport.first, 700))).toBeUndefined();
        expect("at" in cardFrom(sport, pad, 640), "a second card").toBe(false);
        expect(sport.skin.scorebug(pad.view).strip.find(({ id }) => id === "box")?.value, "no number: it runs in no period yet").toBe(`pad.${sport.key}.class.${sport.card}`);

        for (const next of [goalFrom, whistleFrom]) {
          const entry = next(sport, pad, 700);
          expect("at" in (entry[1] as object), entry[0]).toBe(false);
          const state = fold(sport, [...entries, entry], entries.length);
          expect(cardsIn(state).map(({ expiresAt }) => expiresAt)).toEqual([at(sport.second, 120)]);
          entries = [...entries, entry];
          pad = settled(sport, entries, 705, pad.clock);
        }
        expect(pad.view.state).toMatchObject({ phase: sport.second, goals: { home: 0, away: 1 } });
        expect(buildClock(pad.view), "the second period has its clock").toEqual({ period: sport.second, shared: true });
        expect(strengthOf(sport, pad.view.state as PeriodStateLike)).toBe(sport.short);
        const over = [...entries, clock(sport, true, at(sport.second, 0), 800), goal(sport, at(sport.second, 121), 921)];
        expect(cardsIn(fold(sport, over, entries.length))).toEqual([]);
      });

      it(`${sport.key}, ${name}: the card taken back as well: the pad's clock is where it was`, () => {
        const card = cardFrom(sport, settled(sport, ended, 620), 620);
        const stranded: readonly Entry[] = [...ended, startCard(sport, card, 620), ["core.void", {}, 630, before.length]];
        const pad = settled(sport, stranded, 640);
        expect(pad.clock).toBeNull();
        const back = settled(sport, [...stranded, ["core.void", {}, 650, before.length + 1]], 660, pad.clock);
        expect(back.view.clockAt ?? null).toEqual(before.length > 1 ? at(sport.first, 600) : null);
        expect((goalFrom(sport, back, 660)[1] as { at?: unknown }).at ?? null).toEqual(before.length > 1 ? at(sport.first, 600) : null);
        expect((whistleFrom(sport, back, 660)[1] as { at?: unknown }).at).toEqual(before.length > 1 ? at(sport.first, 600) : at(sport.first, 0));
      });
    }

    const running: readonly Entry[] = [start, clock(sport, true, at(sport.first, 0), 0), clock(sport, false, at(sport.first, 600), 600)];
    const late = (by: string, sec: number) => startCard(sport, { by, class: sport.card, at: at(sport.second, 0) }, sec);

    it(`${sport.key}: the newest line says how to get the clock back, for as long as it is gone`, () => {
      const HINT = "Void the entry from the later period to get the clock back.";
      const [recorded, card] = sport.key === "hockey" ? ["Card recorded", "Green card"] : ["Penalty recorded", "Minor"];
      const mistake = whistle(sport, at(sport.first, 600), 610);
      const stranded: readonly Entry[] = [...running, mistake, late("H", 620), ["core.void", {}, 630, 3]];
      const twoCards: readonly Entry[] = [...running, mistake, late("H", 620), late("A", 625), ["core.void", {}, 630, 3]];
      // Two periods ended by mistake and both taken back, with a card of the later one still there.
      const third = nextAdvanceOf(sport.module, fold(sport, [...running, mistake]))!;
      const twice: readonly Entry[] = [
        ...running, mistake, [`${sport.key}.period.advance`, { to: third }, 615], startCard(sport, { by: "H", class: sport.card, at: at(third, 0) }, 620), ["core.void", {}, 630, 4], ["core.void", {}, 631, 3],
      ];
      const ended = sport.key === "hockey" ? "1st quarter ended" : "1st period ended";
      const cases: readonly { state: string; entries: readonly Entry[]; clock: boolean; newest: string; hint: boolean }[] = [
        { state: "the card given in the break", entries: stranded.slice(0, 5), clock: true, newest: `${recorded} \u2014 Home · ${card}`, hint: false },
        { state: "the whistle taken back, the card not", entries: stranded, clock: false, newest: "Entry undone \u2014 ", hint: true },
        { state: "a goal after that", entries: [...stranded, goal(sport, undefined, 640)], clock: false, newest: "Goal recorded \u2014 Away · ", hint: true },
        { state: "that goal taken back: a second undo", entries: [...stranded, goal(sport, undefined, 640), ["core.void", {}, 645, 6]], clock: false, newest: "Entry undone \u2014 ", hint: true },
        { state: "the card taken back as well", entries: [...stranded, ["core.void", {}, 650, 4]], clock: true, newest: "Entry undone", hint: false },
        { state: "two cards of that break, one of them taken back", entries: [...twoCards, ["core.void", {}, 650, 4]], clock: false, newest: "Entry undone \u2014 ", hint: true },
        { state: "and the other one", entries: [...twoCards, ["core.void", {}, 650, 4], ["core.void", {}, 655, 5]], clock: true, newest: "Entry undone", hint: false },
        { state: "a second scorer's card arrives after the undo", entries: [...running, mistake, ["core.void", {}, 630, 3], late("H", 635)], clock: false, newest: `${recorded} \u2014 Home · ${card} · `, hint: true },
        { state: "a second scorer's Start arrives after the undo", entries: [...running, mistake, ["core.void", {}, 630, 3], clock(sport, true, at(sport.second, 0), 635)], clock: false, newest: "Clock updated \u2014 ", hint: true },
        { state: "the period ended again instead", entries: [...stranded, whistle(sport, undefined, 660)], clock: true, newest: ended, hint: false },
        { state: "the first of two periods ended again, the card is of the one after", entries: [...twice, whistle(sport, undefined, 660)], clock: false, newest: `${ended} \u2014 `, hint: true },
        { state: "an entry of this period taken back", entries: [...running, goal(sport, at(sport.first, 600), 605), ["core.void", {}, 606, 3]], clock: true, newest: "Entry undone", hint: false },
        // No clock there anyway, so nothing to get back.
        { state: "Start match taken back", entries: [start, startCard(sport, { by: "H", class: sport.card, at: at(sport.first, 0) }, 10), ["core.void", {}, 20, 0]], clock: false, newest: "Entry undone", hint: false },
        { state: "Start match alone", entries: [start], clock: true, newest: "Match started", hint: false },
      ];
      let checked = 0;
      for (const { state, entries, clock: hasClock, newest, hint } of cases) {
        // Each entry as the server took it, the second scorer's too.
        for (let n = 1; n <= entries.length; n++) fold(sport, entries.slice(0, n), n - 1);
        const pad = settled(sport, entries, 700);
        expect(buildClock(pad.view) !== null, `premise, ${state}: the pad has a clock`).toBe(hasClock);
        const lines = linesOf(sport, pad);
        expect(lines[0], state).toBe(newest + (hint ? HINT : ""));
        expect(lines.filter((line) => line.includes("clock back")).length, `${state}, once: ${lines.join(" | ")}`).toBe(hint ? 1 : 0);
        checked += 1;
      }
      expect(checked).toBe(14);
    });

    it(`${sport.key}: the match over: there is no clock to get back, so the line says only what ended it`, () => {
      const HINT = "Void the entry from the later period to get the clock back.";
      const stranded: readonly Entry[] = [...running, whistle(sport, at(sport.first, 600), 610), late("H", 620), ["core.void", {}, 630, 3]];
      const ends: { by: string; before: readonly Entry[]; hint: string; last: Entry; phase: string; newest: string }[] = [
        { by: "a withdrawal", before: stranded, hint: `Entry undone \u2014 ${HINT}`, last: ["core.forfeit", { by: "H", reason: "withdrew" }, 640], phase: "done", newest: "Withdrawal recorded" },
        { by: "an abandoned match", before: stranded, hint: `Entry undone \u2014 ${HINT}`, last: ["core.abandon", { reason: "floodlight failure" }, 640], phase: "abandoned", newest: "Match abandoned" },
      ];
      if (sport.key === "icehockey") {
        // Overtime ended by mistake, a penalty in the shoot-out, the whistle taken back, and then the goal that wins in overtime.
        const level: readonly Entry[] = [...running, ...["P2", "P3", "FT", "FT"].map((to, i): Entry => ["icehockey.period.advance", { to }, 700 + i])];
        expect(fold(sport, level).phase, "premise").toBe("SHOOTOUT");
        const penalty = startCard(sport, cardFrom(sport, settled(sport, level, 710), 710), 710);
        expect(penalty[1], "premise: the penalty is of the shoot-out").toMatchObject({ at: { period: "SHOOTOUT" } });
        const before: readonly Entry[] = [...level, penalty, ["core.void", {}, 720, level.length - 1]];
        expect(fold(sport, before).phase, "premise").toBe("OT");
        ends.push({ by: "the overtime winner", before, hint: `Entry undone \u2014 ${HINT}`, last: goalFrom(sport, settled(sport, before, 730), 730), phase: "done", newest: "Goal recorded \u2014 Away" });
      }
      for (const { by, before, hint, last, phase, newest } of ends) {
        expect(linesOf(sport, settled(sport, before, 735))[0], `${by}: the pair, still in play`).toBe(hint);
        const over = [...before, last];
        const pad = settled(sport, over, 740);
        expect((fold(sport, over, over.length - 1) as { phase: string }).phase, `premise, ${by}: the engine takes it, and it ends the match`).toBe(phase);
        expect(buildClock(pad.view), `premise, ${by}`).toBeNull();
        expect(linesOf(sport, pad)[0], by).toBe(newest);
      }
      expect(ends.length).toBe(sport.key === "icehockey" ? 3 : 2);
    });

    it(`${sport.key}: a list that is behind the pad's state calls no entry one to void either`, () => {
      // The second period, with a card of the third left behind by a whistle taken back.
      const third = nextAdvanceOf(sport.module, fold(sport, firstPeriod(sport)))!;
      const card: Entry = startCard(sport, { by: "H", class: sport.card, at: at(third, 0) }, 1500);
      const [first, end] = [firstPeriod(sport).slice(0, -1), firstPeriod(sport).at(-1)!];
      const all: readonly Entry[] = [...first, end, [`${sport.key}.period.advance`, { to: third }, 1490], card, ["core.void", {}, 1510, first.length + 1]];
      const pad = settled(sport, all, 1520);
      expect(pad.view.state).toMatchObject({ phase: sport.second });
      expect(linesOf(sport, pad)[0], "the pair: the whole list").toBe("Entry undone \u2014 Void the entry from the later period to get the clock back.");
      // The same list before the first whistle has reached it.
      const events = pad.view.events.filter((_, place) => place !== first.length);
      expect(events.length).toBe(all.length - 1);
      expect(linesOf(sport, { ...pad, view: { ...pad.view, events } })[0]).toBe("Entry undone");
    });

    it(`${sport.key}: a list that is ahead of the pad's state calls no entry one to void`, () => {
      // Another scorer's whistle and Start are in the list, and the state is still of the first period.
      const ahead: readonly Entry[] = [...running, whistle(sport, at(sport.first, 600), 610), clock(sport, true, at(sport.second, 0), 700)];
      const behind = settled(sport, running, 705);
      expect(linesOf(sport, { ...behind, view: { ...behind.view, events: envelopes(ahead) } })[0]).toBe("Clock updated");
      // The pair: the same Start in the list, and no whistle before it.
      const alone: readonly Entry[] = [...running, clock(sport, true, at(sport.second, 0), 700)];
      expect(linesOf(sport, { ...behind, view: { ...behind.view, events: envelopes(alone) } })[0]).toBe("Clock updated \u2014 Void the entry from the later period to get the clock back.");
    });

    it(`${sport.key}: it calls the button by its own name, in the four languages`, () => {
      const pad = settled(sport, [...running, whistle(sport, at(sport.first, 600), 610), late("H", 620), ["core.void", {}, 630, 3]], 700);
      const words: readonly [dict: Readonly<Record<string, unknown>>, button: string, line: string][] = [
        [en, "Void", "Entry undone \u2014 Void the entry from the later period to get the clock back."],
        [es, "Anular", "Entrada anulada \u2014 Anula la entrada del periodo posterior para recuperar el reloj."],
        [fr, "Annuler", "Entrée annulée \u2014 Annulez l'entrée de la période ultérieure pour retrouver le chrono."],
        [nl, "Ongeldig maken", "Invoer ongedaan gemaakt \u2014 Maak de invoer uit de latere periode ongeldig om de klok terug te krijgen."],
      ];
      for (const [dict, button, line] of words) {
        expect(dict["pad.activity.void"], "the button on each entry of the list: another word there is another word here").toBe(button);
        expect(linesOf(sport, pad, dict)[0]).toBe(line);
      }
      expect(words.length).toBe(4);
    });

    // The engine ends every card due before the newest time, and the break card's is 0:00 of the next period. So while it stands
    // the engine itself says the other team is whole again, and the strip says what the engine says.
    it(`${sport.key}: earlier cards that still ran: the strip shows the engine's own strength, and the line says what to void`, () => {
      const [long, both, one] = sport.key === "hockey" ? ["yellow", "10v10", "10v11"] : ["major", "4v4", "4v5"];
      const stripOf = (pad: Pad) => sport.skin.scorebug(pad.view).strip.find(({ id }) => id === "strength")?.value;
      const hinted = (pad: Pad) => linesOf(sport, pad).filter((line) => line.includes("Void the entry from the later period")).length;
      const ended: readonly Entry[] = [
        start,
        clock(sport, true, at(sport.first, 0), 0),
        startCard(sport, { by: "H", class: long, at: at(sport.first, 500) }, 500),
        startCard(sport, { by: "A", class: sport.card, at: at(sport.first, 560) }, 560),
        whistle(sport, at(sport.first, 600), 600),
      ];
      const inBreak = settled(sport, ended, 620);
      const given: readonly Entry[] = [...ended, startCard(sport, cardFrom(sport, inBreak, 620), 620)];
      const undone: readonly Entry[] = [...given, ["core.void", {}, 655, 4]];
      const states: readonly [state: string, entries: readonly Entry[], strength: string, cards: number, hints: number][] = [
        ["before the mistake", ended.slice(0, 4), both, 2, 0],
        ["the period taken back, the break card not", undone, one, 1, 1],
        ["the break card taken back too", [...undone, ["core.void", {}, 670, 5]], both, 2, 0],
      ];
      for (const [state, entries, strength, cards, hints] of states) {
        const pad = settled(sport, entries, 671, inBreak.clock);
        expect(strengthOf(sport, pad.view.state as PeriodStateLike), `${state}: the engine`).toBe(strength);
        expect(cardsIn(pad.view.state as PeriodStateLike).length, `${state}: the engine's list`).toBe(cards);
        expect(stripOf(pad), `${state}: the strip`).toBe(strength);
        expect(hinted(pad), `${state}: the line`).toBe(hints);
      }
      expect(states.length).toBe(3);
    });

    describe(`${sport.key}: a clock started in the next period, and the whistle before it taken back`, () => {
      const started: readonly Entry[] = [start, clock(sport, true, at(sport.first, 0), 0), whistle(sport, at(sport.first, 600), 600), clock(sport, true, at(sport.second, 0), 610), ["core.void", {}, 640, 2]];
      const refusal = /before the newest accepted stamp/;
      const add = (entries: readonly Entry[], entry: Entry) => fold(sport, [...entries, entry], entries.length);

      it("the end of the period is refused until that clock is taken back, and then the next period opens with its clock at rest", () => {
        const pad = settled(sport, started, 650);
        expect(pad.view.state).toMatchObject({ phase: sport.first });
        const end = whistleFrom(sport, pad, 895);
        expect(end[1]).toEqual({ to: sport.second, at: at(sport.first, 0) });
        expect(() => add(started, end)).toThrow(refusal);
        // The rest goes on, without a time.
        expect(() => add(started, goalFrom(sport, pad, 700))).not.toThrow();
        expect(() => add(started, startCard(sport, cardFrom(sport, pad, 700), 700))).not.toThrow();

        const taken: readonly Entry[] = [...started, ["core.void", {}, 900, 3]];
        const back = settled(sport, taken, 905, pad.clock);
        const again = whistleFrom(sport, back, 905);
        expect(again[1]).toEqual({ to: sport.second, at: at(sport.first, 905) });
        expect(add(taken, again).phase).toBe(sport.second);
        expect(settled(sport, [...taken, again], 1000, back.clock).view.clockAt).toBeUndefined();
      });

      it("a card of that break as well: refused too, and once the clock is taken back the end needs no time", () => {
        const entries: readonly Entry[] = [...started.slice(0, 3), late("H", 605), ...started.slice(3, 4), ["core.void", {}, 640, 2]];
        expect(() => add(entries, whistleFrom(sport, settled(sport, entries, 650), 895))).toThrow(refusal);
        const taken: readonly Entry[] = [...entries, ["core.void", {}, 900, 4]];
        const end = whistleFrom(sport, settled(sport, taken, 905), 905);
        expect(end[1]).toEqual({ to: sport.second });
        const after = add(taken, end);
        expect(after.phase).toBe(sport.second);
        expect(cardsIn(after).map(({ expiresAt }) => expiresAt), "the card is not lost").toEqual([at(sport.second, 120)]);
      });

      it("the first whistle taken back in the third period: the clock of the third stands in the way the same", () => {
        const second: readonly Entry[] = [...firstPeriod(sport), clock(sport, true, at(sport.second, 0), 1300)];
        const third = nextAdvanceOf(sport.module, fold(sport, second))!;
        const ledger: readonly Entry[] = [...second, [`${sport.key}.period.advance`, { to: third, at: at(sport.second, 900) }, 2210], clock(sport, true, at(third, 0), 2300), ["core.void", {}, 2310, 3]];
        const pad = settled(sport, ledger, 2320);
        expect(pad.view.state).toMatchObject({ phase: sport.second });
        const end = whistleFrom(sport, pad, 2330);
        expect(() => add(ledger, end)).toThrow(refusal);
        const taken: readonly Entry[] = [...ledger, ["core.void", {}, 2340, 6]];
        expect(add(taken, whistleFrom(sport, settled(sport, taken, 2350), 2350)).phase).toBe(third);
      });
    });

    it(`${sport.key}: the whistle into the shoot-out, and Start match, taken back the same way`, () => {
      const level = toShootout(sport);
      const inShootout = [...level, startCard(sport, { by: "H", class: sport.card, at: at("SHOOTOUT", 0) }, 5000), ["core.void", {}, 5010, level.length - 1]] as readonly Entry[];
      const pad = settled(sport, inShootout, 5020);
      expect((pad.view.state as PeriodStateLike).phase).not.toBe("SHOOTOUT");
      const again = whistleFrom(sport, pad, 5030);
      expect("at" in (again[1] as object)).toBe(false);
      expect(fold(sport, [...inShootout, again], inShootout.length).phase).toBe("SHOOTOUT");

      const unstarted: readonly Entry[] = [start, startCard(sport, { by: "H", class: sport.card, at: at(sport.first, 0) }, 10), ["core.void", {}, 20, 0]];
      const early = settled(sport, unstarted, 30);
      expect(early.view.state).toMatchObject({ phase: "pre" });
      const card = cardFrom(sport, early, 30);
      expect("at" in card).toBe(false);
      expect(() => fold(sport, [...unstarted, startCard(sport, card, 30)], unstarted.length)).not.toThrow();
    });
  }
});

// ---------------------------------------------------------------------------
// R2: asked first, saved later
// ---------------------------------------------------------------------------

describe("pressStamp: the time of the first tap, read when the entry is saved", () => {
  for (const sport of SPORTS) {
    const setPiece = `${sport.key}.set_piece`;
    const asked = { by: "H", kind: sport.setPiece, outcome: "saved" };
    /** The entry of a question asked at `press` and answered now, as the host sends it. */
    const answered = (pad: Pad, press: GameTimeShape | undefined, sec: number) =>
      sent(sport, pad, setPiece, withStamp(asked, pressStamp(pad.view, press)), sec);
    const breakEnds = sport.length + 100;

    it(`${sport.key}: the clock was unknown at the tap and another scorer starts it: the start's own time, not the answer's`, () => {
      const tapped = settled(sport, firstPeriod(sport), breakEnds - 10);
      expect(tapped.view.clockAt).toBeUndefined();
      const entries = [...firstPeriod(sport), clock(sport, true, at(sport.second, 0), breakEnds)];
      const pad = settled(sport, entries, breakEnds + 35, tapped.clock);
      expect(pad.view.clockAt, "the pad's clock at the answer").toEqual(at(sport.second, 35));
      const entry = answered(pad, undefined, breakEnds + 35);
      expect(entry.at).toEqual(at(sport.second, 0));
      expect(fold(sport, [...entries, [setPiece, entry, breakEnds + 35]], entries.length).asOf).toEqual(at(sport.second, 0));
      // The card of the same tap, through its own rule.
      expect(suspensionStamp(pad.view, undefined)).toEqual(at(sport.second, 0));
    });

    it(`${sport.key}: and that scorer also recorded a goal at 0:20: not before it`, () => {
      const entries = [...firstPeriod(sport), clock(sport, true, at(sport.second, 0), breakEnds), goal(sport, at(sport.second, 20), breakEnds + 20)];
      const pad = settled(sport, entries, breakEnds + 35);
      const entry = answered(pad, undefined, breakEnds + 35);
      expect(entry.at).toEqual(at(sport.second, 20));
      expect(fold(sport, [...entries, [setPiece, entry, breakEnds + 35]], entries.length).asOf).toEqual(at(sport.second, 20));
    });

    it(`${sport.key}: nobody starts the clock: no key at all, though the first period had one`, () => {
      const pad = settled(sport, firstPeriod(sport), breakEnds);
      expect("at" in answered(pad, undefined, breakEnds)).toBe(false);
      // Nor does another scorer's card at 0:00 of this break say when the key was tapped: nobody has read a clock in this period.
      const card: Entry = [`${sport.key}.suspension.start`, { by: "A", class: sport.card, at: at(sport.second, 0) }, breakEnds + 5];
      expect(pressStamp(settled(sport, [...firstPeriod(sport), card], breakEnds + 10).view, undefined)).toBeUndefined();
    });

    it(`${sport.key}: a clock entry without a time is no clock entry`, () => {
      const entries: readonly Entry[] = [start, [`${sport.key}.clock`, { running: true }, 10]];
      const pad = settled(sport, entries, 60);
      expect(pressStamp(pad.view, undefined)).toBeUndefined();
      expect("at" in answered(pad, undefined, 60)).toBe(false);
    });

    it(`${sport.key}: a press the clock knew stands, and a press from a period that is over counts as unknown`, () => {
      const running = [start, clock(sport, true, at(sport.first, 0), 0)];
      const pad = settled(sport, running, 320);
      expect(answered(pad, at(sport.first, 300), 320).at).toEqual(at(sport.first, 300));
      const over = settled(sport, [...running, whistle(sport, at(sport.first, 895), 895)], 900);
      expect(pressStamp(over.view, at(sport.first, 890))).toBeUndefined();
      const again = [...running, whistle(sport, at(sport.first, 895), 895), clock(sport, true, at(sport.second, 0), 1000)];
      expect(pressStamp(settled(sport, again, 1040).view, at(sport.first, 890))).toEqual(at(sport.second, 0));
    });

    // The engine counts a substitution's time for "never before the last entry", and does not put it in the state's `asOf`.
    it(`${sport.key}: another scorer's substitution at 5:10 lifts it too, in a question and on a key of one tap`, () => {
      const running = [start, clock(sport, true, at(sport.first, 0), 0), clock(sport, false, at(sport.first, 300), 300)];
      const before = settled(sport, running, 305);
      const slot = sport.skin.swap!(before.view).find(({ id }) => id === "sub-home")!;
      const { type, payload } = slot.buildEvent!(slot.offCandidates![1]!, slot.candidates![0]!) as { type: string; payload: Record<string, unknown> };
      const entries: readonly Entry[] = [...running, [type, withStamp(payload, at(sport.first, 310)), 310]];
      const pad = settled(sport, entries, 315, before.clock);
      expect((pad.view.state as { asOf?: unknown }).asOf, "the trap: the state still says 5:00").toEqual(at(sport.first, 300));
      expect(() => fold(sport, [...entries, [setPiece, withStamp(asked, at(sport.first, 300)), 315]], entries.length), "5:00 is refused").toThrow(/before the newest accepted stamp/);

      const entry = answered(pad, at(sport.first, 300), 315);
      expect(entry.at).toEqual(at(sport.first, 310));
      expect(() => fold(sport, [...entries, [setPiece, entry, 315]], entries.length)).not.toThrow();
      const oneTap = sent(sport, pad, `${sport.key}.goal`, { by: "H", ...sport.goalKind }, 315);
      expect(oneTap.at).toEqual(at(sport.first, 310));
      expect(() => fold(sport, [...entries, [`${sport.key}.goal`, oneTap, 315]], entries.length)).not.toThrow();
    });
  }
});

describe("standingOf and withStamp", () => {
  const sport = SPORTS[0]!; // One sport: neither reads a sport's rule.
  const idsOf = (view: PadHostView) => standingOf(view).map(({ id }) => id);

  it("the entries the state was folded from, without a void and what it took back", () => {
    const { view } = settled(sport, [start, goal(sport), goal(sport), ["core.void", {}, 5, 1]], 10);
    expect(idsOf(view)).toEqual(["e-0", "e-2"]);
    // An entry the fold refused is in `events` only.
    expect(idsOf({ ...view, events: [...view.events, ...envelopes([goal(sport)])] })).toEqual(["e-0", "e-2"]);
    const { foldedEvents, ...without } = view;
    expect(foldedEvents).toBeDefined();
    expect(idsOf(without)).toEqual(["e-0", "e-2"]);
    expect(idsOf(settled(sport, [], 0).view)).toEqual([]);
  });

  it("a void whose entry this pad has not received yet takes nothing down with it", () => {
    const { view } = settled(sport, [start, goal(sport)], 10);
    const stray = envelopes([start, goal(sport), ["core.void", {}, 5, 99]]);
    expect(idsOf({ ...view, events: stray, foldedEvents: stray })).toEqual(["e-0", "e-1"]);
  });

  it("puts the time on, or leaves the key out", () => {
    expect(withStamp({ by: "H" }, at("Q1", 5))).toEqual({ by: "H", at: { period: "Q1", elapsed: 5 } });
    expect("at" in withStamp({ by: "H" }, undefined)).toBe(false);
  });
});
