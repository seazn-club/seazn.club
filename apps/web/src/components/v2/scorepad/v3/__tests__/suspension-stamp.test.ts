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
import type { GameTimeShape } from "@/lib/period-clock";
import { latestClockAnchor, reconcileClock, stampOf, type PadClock } from "../clock";
import { stampFor } from "../pad-host";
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
    press: (s) => at(s.second, 0),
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
    state: "no clock in the match, and the goal without a time was in the period before",
    ledger: (s) => [start, goal(s), whistle(s, at(s.first, 0), 1000)],
    sec: () => 1100,
    press: () => null,
    stamp: (s) => at(s.second, 0),
    ends: (s) => at(s.second, 120),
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
        expect(cardsIn(over).length, "only a card without a time stands until it is ended by hand").toBe(stamp === null ? 1 : 0);
        checked++;
      });
    }
  }

  it("checked every state in both sports", () => {
    console.info(`[suspension-stamp] states checked: ${checked}`);
    expect(ROWS.length).toBe(15);
    expect(checked).toBe(ROWS.length * SPORTS.length);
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

    it(`${sport.key}: with a clock entry in the match, a goal in the same break as the card carries 0:00`, () => {
      const before = firstPeriod(sport);
      const sec = sport.length + 60;
      const empty = settled(sport, before, sec);
      const card = cardFrom(sport, empty, sec);
      const pad = settled(sport, [...before, [`${sport.key}.suspension.start`, card, sec]], sec + 30, empty.clock);
      expect(buildClock(pad.view)).toEqual({ period: sport.second, seed: 0, shared: true });
      expect(goalOf(pad, sec + 30).at).toEqual(at(sport.second, 0));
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
