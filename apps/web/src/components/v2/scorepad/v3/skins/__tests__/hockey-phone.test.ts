// Field hockey's board on the phone pad: the clock and its breaks, the cards in each team's column, the strength, and which keys are there.
//
// Every state is folded by the engine, each entry by the rules the server takes a new one by, so a match that could not have been recorded
// fails here. The time comes from the pad's own clock (`reconcileClock`), so one it could not show fails too. What the board should say is typed from the phone pad's hockey design (sections 6 and 7) and the rulebook
// (FIH 14.1: green 2 minutes, yellow 5, red for good, 11 a side), and in the sweep at the end comes from `_hockey-rules.ts`, the rulebook
// written out by hand.
//
// Field hockey only, because these are its facts. "The builder names no sport" gives the same builder ice hockey's way of showing a match.
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { foldMatch, initSquads, mulberry32, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import { hockeyPadRules } from "@seazn/engine/pad";
import type { AnySportModule, FidelityBand } from "@seazn/engine/sport";
import { makeEnvelope } from "@seazn/engine/testkit";
import { minContentWidth, openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import publicEn from "@/dictionaries/en/public.json";
import uiEn from "@/dictionaries/en/ui.json";
import publicEs from "@/dictionaries/es/public.json";
import uiEs from "@/dictionaries/es/ui.json";
import publicFr from "@/dictionaries/fr/public.json";
import uiFr from "@/dictionaries/fr/ui.json";
import publicNl from "@/dictionaries/nl/public.json";
import uiNl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { interpolate, lookup } from "@/lib/i18n-runtime";
import type { GameTimeShape } from "@/lib/period-clock";
import { formatLineOf } from "@/server/engine-db/rules-version";
import { latestClockAnchor, reconcileClock, stampOf, type PadClock } from "../../clock";
import { claimPadClockDedicated, dedicatedEventTypes, filterTilesByBand, moreActions } from "../../pad-host";
import { ClockBoard } from "../../phone/clock-board";
import { faceFontSize, fitClockBoard } from "../../phone/fit-clock-board";
import { boardKeys, coveredBy, placeKeys } from "../../phone/place-keys";
import { resolvePad } from "../../registry";
import { withSideWords } from "../../side-words";
import { tilesForPhase } from "../../tile-grid";
import { MORE_SHEET_KEY, type PadHostView } from "../../types";
import { hockey, icehockey, lineupsFor, nextAdvanceOf, periodCfg, shippedVariantCfgs, shootoutCfgOf, summaryOf, type PeriodStateLike } from "../../__tests__/_period-fold";
import { hockeySpec } from "../hockey";
import { hockeyPhoneFacts } from "../hockey-phone";
import { icehockeySpec } from "../icehockey";
import { makePeriodPhone, type PeriodBoardSpec, type PeriodPhone, type PeriodPhoneFacts } from "../period-phone";
import { buildClock, buildTiles, resolvePhase, type PeriodSkinSpec, type Side, type TFn } from "../period-shared";
import { FIH_OUTDOOR, FIH_SHOOTOUT, FIH_YOUTH, fieldBoard, type FieldFormat, type RuleEntry } from "./_hockey-rules";

// ---------------------------------------------------------------------------
// A match, and the board of it
// ---------------------------------------------------------------------------

/** The English dictionary. A key it does not have comes back, as the pad's own does; that one also writes a warning, once a key and board. */
const english: TFn = (key, vars) => {
  const words = lookup(uiEn as Dict, key);
  return typeof words === "string" ? interpolate(words, vars) : key;
};
const t = withSideWords(english, { home: "Westbrook", away: "Eastfield" });

interface Sport {
  readonly module: AnySportModule;
  readonly spec: PeriodSkinSpec;
  readonly facts: PeriodPhoneFacts;
}
const FIELD: Sport = { module: hockey as AnySportModule, spec: hockeySpec, facts: hockeyPhoneFacts };
const OUTDOOR = periodCfg(FIELD.module);
const SHOOTOUT = shootoutCfgOf(FIELD.module).cfg;
const YOUTH = periodCfg(FIELD.module, hockey.variants.youth as Record<string, unknown>);
const HALVES = periodCfg(FIELD.module, { periods: { count: 2, minutes: 35 } });

/** `takesBack`: the place in the ledger of the entry a `core.void` takes back. */
type Entry = readonly [type: string, payload?: Record<string, unknown>, takesBack?: number];
interface Match {
  cfg?: unknown;
  band?: FidelityBand;
  /** Look when the pad's clock reads this. Left out: at the moment of the newest entry. */
  clockAt?: GameTimeShape;
  /** Look this many seconds of real time after the newest entry. */
  later?: number;
  /** The entries are another scorer's, and this pad only watches. */
  watching?: boolean;
  /** The pad was opened after the newest entry. Otherwise it was there for all of them. */
  openedNow?: boolean;
  /** A whistle was taken back and blown again. What was saved in between stands before it now, and the strict rules would refuse it there. */
  blownAgain?: boolean;
  lineups?: LineupPair;
  sport?: Sport;
  personNames?: Record<string, string>;
}

/** Both teams of the sport's own catalogue, and two on the bench. The shirt number is the place in the list. An id is in "~", which is in no
 *  word of a board, so one that gets there is seen wherever it stands. */
function teams(sport: Sport, cfg: unknown, shirts: "numbered" | "without numbers" = "numbered"): LineupPair {
  const { home, away } = lineupsFor(sport.module, cfg);
  const named = (side: typeof home) => ({ ...side, slots: side.slots.map((slot, i) => ({ ...slot, personId: `~${slot.personId}~`, ...(shirts === "numbered" ? { squadNumber: i + 1 } : {}) })) });
  return { home: named(home), away: named(away) };
}
const TEAMS = teams(FIELD, OUTDOOR);
/** The player with this shirt number. */
const no = (side: Side, shirt: number) => TEAMS[side].slots[shirt - 1]!.personId;

/** The second of real time each entry was made in. Real time stands still where the match clock would, so a running clock reads the time in the
 *  entry: one with a time is made at that second of its period, one without together with the entry before it. */
function madeAt(entries: readonly Entry[], phases: readonly string[]): number[] {
  let second = 0;
  return entries.map(([, payload]) => {
    const time = payload?.at as GameTimeShape | undefined;
    if (time !== undefined) second = Math.max(second, phases.indexOf(time.period) * 10_000 + time.elapsed);
    return second;
  });
}

const envelopesOf = (entries: readonly Entry[]) => entries.map(([type, payload = {}, takesBack], seq) => makeEnvelope(seq, { type, payload }, takesBack === undefined ? undefined : `e-${takesBack}`));

/** The match on a pad, with the clock that pad holds: the same three functions in the same order as `pad-host.tsx`, after each entry. */
function padOf(entries: readonly Entry[], match: Match = {}): { view: PadHostView; running: boolean } {
  const { cfg = OUTDOOR, band = 3, sport = FIELD, lineups = teams(sport, cfg), clockAt, later = 0, watching = false, openedNow = false, blownAgain = false, personNames = {} } = match;
  const seconds = madeAt(entries, sport.module.playPhases!(cfg));
  const ledger: EventEnvelope[] = envelopesOf(entries).map((event, seq) => ({ ...event, recordedAt: new Date(seconds[seq]! * 1000).toISOString() }));
  const own = new Set(watching ? [] : ledger.map(({ id }) => id));
  const viewAfter = (count: number): PadHostView => {
    const events = ledger.slice(0, count);
    // The server holds the newest entry to the strict rules. Opened now there is no walk through the older ones, so all are held to them here.
    const state = foldMatch(sport.module as never, cfg as never, lineups, events, { strictFromSeq: openedNow && !blownAgain ? 0 : count - 1 }) as PeriodStateLike;
    return {
      cfg,
      state,
      summary: summaryOf(sport.module, state),
      phase: "live",
      band,
      entitlements: {},
      personNames,
      squads: (state.squads ?? initSquads(lineups)) as PadHostView["squads"],
      events,
      foldedEvents: events,
      contextOverrides: {},
      stageKind: null,
      canOrganise: true,
      entrantNames: { home: "Westbrook", away: "Eastfield" },
    };
  };
  let clock: PadClock | null = null;
  let view = viewAfter(openedNow ? ledger.length : 0);
  for (let count = openedNow ? ledger.length : 1; count <= ledger.length; count++) {
    view = viewAfter(count);
    clock = reconcileClock(clock, buildClock(view), latestClockAnchor(view.events, `${sport.module.key}.clock`, own), 0);
  }
  const runningSince = clock?.runningSince ?? null;
  const now = clockAt !== undefined && clock !== null && runningSince !== null ? runningSince + (clockAt.elapsed - clock.base) * 1000 : ((seconds.at(-1) ?? 0) + later) * 1000;
  const reading = stampOf(clock, now);
  if (clockAt !== undefined) expect(reading, "the pad's clock never reads this").toEqual(clockAt);
  return { view: reading === undefined ? view : { ...view, clockAt: reading }, running: runningSince !== null };
}
const viewOf = (entries: readonly Entry[], match?: Match): PadHostView => padOf(entries, match).view;

/** The board of play and of its end. The shoot-out's is another one, in period-phone-shootout.test.ts. */
function clockOnly(spec: ReturnType<PeriodPhone["board"]>): PeriodBoardSpec | null {
  if (spec !== null && spec.board.kind !== "clock") throw new Error(`a ${spec.board.kind} board`);
  return spec as PeriodBoardSpec | null;
}
const drawn = (view: PadHostView, sport: Sport = FIELD): PeriodBoardSpec | null => clockOnly(makePeriodPhone(sport.spec, sport.facts).board(view, t));
function boardOf(entries: readonly Entry[], match: Match = {}): PeriodBoardSpec {
  const spec = drawn(viewOf(entries, match), match.sport);
  expect(spec, "a board to draw").not.toBeNull();
  return spec!;
}
const clockOf = (entries: readonly Entry[], match?: Match) => boardOf(entries, match).board.clock;
const columnOf = (spec: PeriodBoardSpec, side: Side) => spec.board.columns[side === "home" ? 0 : 1];
/** The key that ends the period. */
function endKeyOf(spec: PeriodBoardSpec) {
  return spec.rows.flatMap(({ keys }) => keys).flatMap((key) => ("board" in key ? [key.board] : [])).find(({ id }) => id === "period-end");
}
/** The marks of a side as drawn: shape and text of each line, then what the second line ends in. */
function marksOf(spec: PeriodBoardSpec, side: Side): (string | null)[] {
  const { lines, rest } = columnOf(spec, side).running!;
  return [...lines.map((mark) => mark && [mark.shape, mark.text, mark.time].filter(Boolean).join(" ")), rest];
}
/** Every key of the board, in reading order. */
const keysOf = (spec: PeriodBoardSpec) => [
  ...spec.board.columns.flatMap(({ main, small }) => [main, ...small]).filter((key) => key !== null),
  ...spec.rows.flatMap(({ keys }) => keys.flatMap((key) => ("board" in key ? [key.board] : []))),
];

const at = (period: string, elapsed: number): GameTimeShape => ({ period, elapsed });
const mmss = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
const timed = (time?: GameTimeShape) => (time === undefined ? {} : { at: time });
const START: Entry = ["core.start"];
const undo = (place: number): Entry => ["core.void", {}, place];
const clock = (running: boolean, time: GameTimeShape): Entry => ["hockey.clock", { running, at: time }];
const goal = (by: "H" | "A", time?: GameTimeShape, kind = "fg"): Entry => ["hockey.goal", { by, kind, ...timed(time) }];
const whistle = (to: string, time: GameTimeShape): Entry => ["hockey.period.advance", { to, at: time }];
const corner = (by: "H" | "A", time?: GameTimeShape): Entry => ["hockey.set_piece", { by, kind: "pc", ...timed(time) }];
const card = (side: Side, colour: string, shirt: number | null, time?: GameTimeShape): Entry => [
  "hockey.suspension.start",
  { by: side === "home" ? "H" : "A", class: colour, ...(shirt === null ? {} : { person: no(side, shirt) }), ...timed(time) },
];
const swap = (time?: GameTimeShape): Entry => {
  const off = TEAMS.home.slots[4]!;
  return ["core.lineup.substitution", { side: "H", off: off.personId, on: { personId: TEAMS.home.slots.at(-1)!.personId, slot: off.slot, positionKey: off.positionKey, orderNo: off.orderNo }, ...timed(time) }];
};

/** Start match and the clock from 0:00. */
const RUNNING: readonly Entry[] = [START, clock(true, at("Q1", 0))];
/** The first quarter with its clock, up to and with the whistle: five entries. */
const FIRST_QUARTER: readonly Entry[] = [...RUNNING, clock(false, at("Q1", 900)), whistle("Q2", at("Q1", 900))];
/** The same for a scorer who never uses the clock. */
const NO_CLOCK: readonly Entry[] = [START, whistle("Q2", at("Q1", 0))];

/** On by whistles alone, each where the engine says it goes, until it has none left or `stop` says so. */
function playOn(cfg: unknown, entries: readonly Entry[], stop: (state: PeriodStateLike) => boolean = () => false): readonly Entry[] {
  const all = [...entries];
  for (let step = 0; step < 8; step++) {
    const state = viewOf(all, { cfg }).state as PeriodStateLike;
    const next = nextAdvanceOf(FIELD.module, state);
    if (next === null || stop(state)) return all;
    all.push(["hockey.period.advance", { to: next }]);
  }
  throw new Error("eight whistles did not end the match");
}
const reaches = (phase: string) => (state: PeriodStateLike) => state.phase === phase;

it("a match that goes back in time is refused, so nothing here is folded that the server would not take", () => {
  const back = [...RUNNING, goal("H", at("Q1", 300)), goal("A", at("Q1", 299))];
  for (const openedNow of [false, true]) expect(() => viewOf(back, { openedNow })).toThrow(/before the newest accepted stamp/);
});
it("a time the pad's clock would not show is refused: before its Start, and after its Pause", () => {
  expect(() => viewOf([START], { clockAt: at("Q1", 5) })).toThrow(/never reads this/);
  expect(() => viewOf([...RUNNING, clock(false, at("Q1", 60))], { clockAt: at("Q1", 61) })).toThrow(/never reads this/);
});

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

describe("the clock", () => {
  it("after Start match: the first quarter at 0:00, and Start", () => {
    const face = clockOf([START]);
    expect([face.shown, face.words, face.face(0), face.started, face.button]).toEqual([null, "1st quarter", "0:00", false, { stopped: "Start", running: "Pause" }]);
  });

  it("running and stopped: the time played, Pause, and Resume once it has been started", () => {
    const running = clockOf(RUNNING, { clockAt: at("Q1", 65) });
    expect([running.shown, running.words, running.face(65), running.started, running.button]).toEqual([null, "1st quarter", "1:05", true, { stopped: "Resume", running: "Pause" }]);
    const stopped = clockOf([...RUNNING, clock(false, at("Q1", 65))]);
    expect([stopped.started, stopped.button?.stopped]).toEqual([true, "Resume"]);
  });

  it("counts on over the end of the quarter, and has no length to count down from", () => {
    const face = clockOf(RUNNING, { clockAt: at("Q1", 930) });
    expect(face.face(930)).toBe("15:30");
    expect(face).not.toHaveProperty("countsDownFrom");
  });

  it("says why it cannot go back past the last entry", () => {
    expect(clockOf(RUNNING, { clockAt: at("Q1", 400) }).atFloor(300)).toBe("Can't go before the last event (5:00). Undo it first, or the organiser can fix it.");
  });
});

// ---------------------------------------------------------------------------
// The end of a period
// ---------------------------------------------------------------------------

describe("the key that ends the period", () => {
  it("is in its place and off until something follows Start match, and off again when that is taken back", () => {
    const press = { sheet: "period-end:Q1" };
    const cases: [string, readonly Entry[], object | null][] = [
      ["nothing yet", [START], null],
      ["the clock started", RUNNING, press],
      ["a goal without a clock", [START, goal("H")], press],
      ["a substitution", [START, swap()], press],
      ["the clock's start taken back", [...RUNNING, undo(1)], null],
      ["one of two entries taken back", [...RUNNING, goal("H", at("Q1", 5)), undo(2)], press],
      // What was there before Start match does not follow it: the second half of a double tap would still end the quarter.
      ["a card before the start", [card("home", "green", 7), START], null],
      ["a substitution before the start", [swap(), START], null],
      ["a note before the start", [["core.note", { text: "Wet pitch" }], START], null],
      ["a card before the start, and then the clock", [card("home", "green", 7), START, clock(true, at("Q1", 0))], press],
    ];
    for (const [name, entries, expected] of cases) {
      const key = endKeyOf(boardOf(entries));
      expect([key?.label, key?.press], name).toEqual(["End Q1", expected]);
    }
  });

  it("lights up when the time is played, and not a second before", () => {
    const lit = (elapsed: number, period = "Q1", entries: readonly Entry[] = RUNNING, cfg = OUTDOOR) => endKeyOf(boardOf(entries, { cfg, clockAt: at(period, elapsed) }))!.lit;
    expect([899, 900, 930].map((elapsed) => lit(elapsed))).toEqual([undefined, true, true]);
    expect([599, 600].map((elapsed) => lit(elapsed, "Q1", RUNNING, YOUTH)), "a youth quarter is 10 minutes").toEqual([undefined, true]);
    // Another scorer's clock is ahead: his entry is the later time.
    expect(lit(890, "Q1", [...RUNNING, goal("A", at("Q1", 901))])).toBe(true);
    expect(endKeyOf(boardOf(FIRST_QUARTER)), "in the break none of the next quarter is played").not.toHaveProperty("lit");
    expect(endKeyOf(boardOf([...NO_CLOCK, goal("H")])), "nobody knows the time").not.toHaveProperty("lit");
  });

  it("names the period it ends, in every shipped format and in two halves", () => {
    const quarters = ["End Q1", "End Q2", "End Q3", "Full time"];
    const formats = [...shippedVariantCfgs(FIELD.module), { variant: "two halves", cfg: HALVES }];
    let checked = 0;
    for (const { variant, cfg } of formats) {
      const labels: string[] = [];
      for (let entries: readonly Entry[] = [START, goal("H")]; ; ) {
        const view = viewOf(entries, { cfg });
        const key = endKeyOf(drawn(view)!);
        if (key === undefined) break;
        labels.push(key.label);
        const { phase } = view.state as { phase: string };
        expect(key, `${variant} ${phase}`).toMatchObject({ press: { sheet: `period-end:${phase}` }, covers: ["advance"] });
        entries = [...entries, ["hockey.period.advance", { to: nextAdvanceOf(FIELD.module, view.state as PeriodStateLike)! }]];
        checked++;
      }
      expect(labels, variant).toEqual(variant === "two halves" ? ["End H1", "Full time"] : quarters);
    }
    expect(checked).toBe(14);
  });
});

// ---------------------------------------------------------------------------
// The breaks
// ---------------------------------------------------------------------------

describe("the breaks", () => {
  const said = (entries: readonly Entry[], match?: Match) => {
    const { shown, words, started, button } = clockOf(entries, match);
    return { shown, words, started, start: button?.stopped };
  };
  const QUARTER_TIME = { shown: "Quarter-time", words: "Next: 2nd quarter", started: false, start: "Start the 2nd quarter" };
  const SECOND_NOT_STARTED = { shown: null, words: "2nd quarter", started: false, start: "Start" };

  it("have their word in place of the digits, what comes next under it, and the wide key starts that", () => {
    expect(said(FIRST_QUARTER)).toEqual(QUARTER_TIME);
    expect(said(playOn(OUTDOOR, FIRST_QUARTER, reaches("Q3")))).toEqual({ shown: "Half-time", words: "Next: 3rd quarter", started: false, start: "Start the 3rd quarter" });
    expect(said(playOn(OUTDOOR, FIRST_QUARTER, reaches("Q4")))).toEqual({ shown: "Three-quarter-time", words: "Next: 4th quarter", started: false, start: "Start the 4th quarter" });
    expect(said([START, whistle("H2", at("H1", 0))], { cfg: HALVES })).toEqual({ shown: "Half-time", words: "Next: 2nd half", started: false, start: "Start the 2nd half" });
  });

  it("with no word of their own show the digits: a match of three periods", () => {
    const face = clockOf([START, whistle("P2", at("P1", 0))], { cfg: periodCfg(FIELD.module, { periods: { count: 3, minutes: 20 } }) });
    expect([face.shown, face.face(0), face.words, face.button?.stopped]).toEqual([null, "0:00", "Next: 2nd period", "Start the 2nd period"]);
  });

  it("on the narrowest phone each word is at least 20 px, in four languages", () => {
    const WORDS = {
      en: [uiEn, "Quarter-time", "Half-time", "Three-quarter-time"],
      es: [uiEs, "Fin del 1.er cuarto", "Descanso", "Fin del 3.er cuarto"],
      fr: [uiFr, "Fin du 1er quart", "Mi-temps", "Fin du 3e quart"],
      nl: [uiNl, "Einde eerste kwart", "Rust", "Einde derde kwart"],
    } as const;
    // 320 px, less 8 at each side, the key of 118 beside the clock and the 6 between them.
    const place = 320 - 2 * 8 - 118 - 6;
    const { digits, buttonBeside } = fitClockBoard(568);
    expect(buttonBeside, "premise: the key is beside it").toBe(true);
    const type = openFace(join(process.cwd(), "assets/fonts/BarlowCondensed-Bold.ttf"), "Barlow Condensed");
    const sizes: Record<string, number> = {};
    for (const [language, [dict, ...said]] of Object.entries(WORDS)) {
      const words: TFn = (key, vars) => interpolate(lookup(dict as Dict, key) as string, vars);
      expect(["Q1", "Q2", "Q3"].map((after) => hockeyPhoneFacts.words.breakWord(after, "", words)), language).toEqual(said);
      expect(hockeyPhoneFacts.words.breakWord("H1", "H2", words), `${language}, halves`).toBe(said[1]);
      for (const word of said) {
        const [, px, cqw] = /^min\(([\d.]+)px, ([\d.]+)cqw\)$/.exec(faceFontSize(word, digits))!.map(Number) as [number, number, number];
        sizes[word] = Math.min(px, (cqw * place) / 100);
        expect(textWidth(type, word, sizes[word]), word).toBeLessThanOrEqual(place);
      }
    }
    console.info(`the break's words at 320 x 568: ${Object.entries(sizes).map(([word, px]) => `${word} ${px.toFixed(1)}`).join(", ")}`);
    expect(Object.keys(sizes)).toHaveLength(12);
    expect(Object.entries(sizes).filter(([, px]) => px < 20)).toEqual([]);
  });

  it("on a short phone the key beside the clock holds its words whole, in four languages", () => {
    // 118 px wide, less 8 at each side, the 18 of its picture and the 8 beside that. Its lines stand on each other without a gap.
    const room = 118 - 2 * 8 - 18 - 8;
    const type = openFace(join(process.cwd(), "assets/fonts/BarlowCondensed-Bold.ttf"), "Barlow Condensed");
    const { board } = boardOf(FIRST_QUARTER);
    const fit = fitClockBoard(568);
    expect(fit.buttonBeside, "premise: beside the clock, not under it").toBe(true);
    let checked = 0;
    for (const dict of [uiEn, uiEs, uiFr, uiNl]) {
      const words: TFn = (key, vars) => interpolate(lookup(dict as Dict, key) as string, vars);
      for (const next of ["Q2", "Q3", "Q4", "H2"]) {
        const label = hockeyPhoneFacts.words.startOf(next, words);
        const face = { ...board.clock, button: { stopped: label, running: words("scorepad.clock.pause") } };
        const clock = { running: false, onToggle: () => {}, read: () => ({ elapsed: 0, floor: 0 }), onCorrect: () => {} };
        const html = renderToStaticMarkup(createElement(ClockBoard, { board: { ...board, clock: face }, fit, clock, covered: false, result: null, off: () => false, onPress: () => {}, t: words }));
        const key = /<button[^>]*data-role="phone-clock-toggle"[^>]*>/.exec(html)![0];
        const [, exact, height] = /(?:text-lg|text-\[(\d+)px\]).*height:(\d+)px/.exec(key)!;
        const size = exact === undefined ? 18 : Number(exact);
        expect(key).toContain("w-[118px]");
        expect(minContentWidth(type, label, size), `${label}: its longest word`).toBeLessThanOrEqual(room);
        const lines = label.split(" ").reduce<string[]>((so, word) => {
          const longer = [...so.slice(-1), word].join(" ");
          return so.length > 0 && textWidth(type, longer, size) <= room ? [...so.slice(0, -1), longer] : [...so, word];
        }, []);
        expect(lines.length * size, lines.join(" / ")).toBeLessThanOrEqual(Number(height));
        expect(lines.length, `${lines.join(" / ")}: with room over and under them`).toBeLessThanOrEqual(2);
        checked++;
      }
    }
    expect(checked).toBe(16);
  });

  it("keep every key of the board", () => {
    expect(keysOf(boardOf(FIRST_QUARTER)).map(({ id }) => id)).toEqual(["goal-home", "card-home", "corner-home", "goal-away", "card-away", "corner-away", "period-end"]);
  });

  it("a clock put right in the break does not end it, and the wide key still starts the quarter", () => {
    const corrected = [...FIRST_QUARTER, clock(false, at("Q2", 0))];
    expect(viewOf(corrected).clockAt, "the pad knows the time").toEqual(at("Q2", 0));
    expect(said(corrected)).toEqual(QUARTER_TIME);
  });

  it("end when the clock starts, and are back when that Start is taken back", () => {
    const started = [...FIRST_QUARTER, clock(true, at("Q2", 0))];
    expect(said(started)).toEqual({ shown: null, words: "2nd quarter", started: true, start: "Resume" });
    expect(said([...started, undo(4)])).toEqual(QUARTER_TIME);
    expect(said([...FIRST_QUARTER, undo(3)]), "the whistle taken back").toMatchObject({ shown: null, words: "1st quarter" });
  });

  it("without a clock: a card, a corner and a substitution stay in the break, a goal ends it, and the goal taken back brings it back", () => {
    for (const entry of [card("home", "green", 7, at("Q2", 0)), corner("H"), swap()]) expect(said([...NO_CLOCK, entry]), entry[0]).toEqual(QUARTER_TIME);
    for (const entry of [goal("H"), goal("H", undefined, "og")]) {
      expect(said([...NO_CLOCK, entry]), String(entry[1]?.kind)).toEqual(SECOND_NOT_STARTED);
      expect(said([...NO_CLOCK, entry, undo(2)])).toEqual(QUARTER_TIME);
    }
    // The first quarter had a clock and this one has none yet: the same.
    expect(said([...FIRST_QUARTER, goal("H")])).toEqual(SECOND_NOT_STARTED);
  });
});

describe("a Start taken back", () => {
  const YELLOW = [...RUNNING, card("away", "yellow", 4, at("Q1", 840)), whistle("Q2", at("Q1", 900))];
  const BREAK = { running: false, shown: "Quarter-time", words: "Next: 2nd quarter", key: "Start the 2nd quarter", away: ["square #4 4:00", null, null], strength: "11 v 10" };
  const NOT_STARTED = { running: false, shown: null, words: "1st quarter", key: "Start", away: [null, null, null], strength: undefined };
  /** The wide key is as the frame draws it: the label for a clock that runs, or the one for a clock that does not. */
  const seen = (entries: readonly Entry[], match: Match) => {
    const pad = padOf(entries, match);
    const spec = drawn(pad.view)!;
    const { shown, words, button, beside } = spec.board.clock;
    return { running: pad.running, shown, words, key: pad.running ? button?.running : button?.stopped, away: marksOf(spec, "away"), strength: beside?.says };
  };
  const TAKEN_BACK: readonly [string, readonly Entry[], boolean, object][] = [
    ["in a break, on the pad that pressed it", [...YELLOW, clock(true, at("Q2", 0)), undo(4)], false, BREAK],
    ["in a break, on a pad that watches", [...YELLOW, clock(true, at("Q2", 0)), undo(4)], true, BREAK],
    ["the first of the match", [START, clock(true, at("Q1", 0)), undo(1)], false, NOT_STARTED],
  ];

  it("a pad opened after it, and one where nobody pressed Start, show the clock not started, a minute later too", () => {
    expect(seen(YELLOW, { later: 65 })).toEqual(BREAK);
    expect(seen([START], { later: 65 })).toEqual(NOT_STARTED);
    for (const [name, entries, watching, right] of TAKEN_BACK) expect(seen(entries, { later: 65, watching, openedNow: true }), name).toEqual(right);
  });

  // The pad was there when the clock was started, and its own clock has to stop with it.
  it.each(TAKEN_BACK)("%s: a minute later the clock is still not started", (_name, entries, watching, right) => {
    expect(seen(entries, { later: 65, watching })).toEqual(right);
  });
});

describe("no clock: the whistle taken back while a card of the break stands", () => {
  it("has no 0:00 and no Start for a quarter that was played; the keys stay", () => {
    const entries = [...FIRST_QUARTER, card("home", "green", 7, at("Q2", 0)), undo(3)];
    expect(buildClock(viewOf(entries)), "the pad has none").toBeNull();
    const spec = boardOf(entries);
    const { shown, words, started, button } = spec.board.clock;
    expect({ shown, words, started, button }).toEqual({ shown: "1st quarter", words: "", started: false, button: null });
    expect(keysOf(spec)).toHaveLength(7);
    expect(marksOf(spec, "home")).toEqual(["triangle #7", null, null]);
    // The card taken back as well: the clock is there again, at the time it had.
    expect(clockOf([...entries, undo(4)])).toMatchObject({ shown: null, words: "1st quarter", started: true, button: { stopped: "Resume" } });
  });
});

// ---------------------------------------------------------------------------
// Who is off
// ---------------------------------------------------------------------------

describe("the running cards", () => {
  const three = [...RUNNING, card("home", "red", 9, at("Q1", 30)), card("home", "yellow", 4, at("Q1", 40)), card("home", "green", 7, at("Q1", 60))];

  it("are a shape, the shirt number and the time left; the first to end on top, a red card last and without a time", () => {
    expect(marksOf(boardOf(three.slice(0, 4), { clockAt: at("Q1", 50) }), "home")).toEqual(["square #4 4:50", "circle #9", null]);
    expect(marksOf(boardOf([...RUNNING, card("away", "yellow", 4, at("Q1", 40)), card("away", "green", 7, at("Q1", 60))], { clockAt: at("Q1", 108) }), "away")).toEqual(["triangle #7 1:12", "square #4 3:52", null]);
    const { marks, running } = columnOf(boardOf(three, { clockAt: at("Q1", 60) }), "home");
    expect(marks, "the shared line stays empty").toEqual([]);
    expect(running!.lines.map((mark) => mark?.look)).toEqual(["advisory", "caution"]);
  });

  it("each class the engine has: its shape, its look and what is read out", () => {
    const of = (colour: string) => columnOf(boardOf([...RUNNING, card("home", colour, 7, at("Q1", 60))], { clockAt: at("Q1", 108) }), "home").running!.lines[0]!;
    const expected: Record<string, object> = {
      green: { shape: "triangle", look: "advisory", text: "#7", time: "1:12", says: "Green card, number 7, 1:12 left" },
      yellow: { shape: "square", look: "caution", text: "#7", time: "4:12", says: "Yellow card, number 7, 4:12 left" },
      red: { shape: "circle", look: "dismissal", text: "#7", says: "Red card, #7, Rest of match" },
    };
    for (const colour of hockeyPadRules.suspensionClassKeys) expect(of(colour), colour).toEqual(expected[colour]);
    expect(hockeyPadRules.suspensionClassKeys).toHaveLength(3);
  });

  it("more than two: the second line ends in how many more", () => {
    expect(marksOf(boardOf(three, { clockAt: at("Q1", 60) }), "home")).toEqual(["triangle #7 2:00", "square #4 4:40", "+1"]);
    expect(marksOf(boardOf([...three, card("home", "green", 8, at("Q1", 60))], { clockAt: at("Q1", 60) }), "home")).toEqual(["triangle #7 2:00", "triangle #8 2:00", "+2"]);
    expect(marksOf(boardOf(three, { clockAt: at("Q1", 60) }), "away")).toEqual([null, null, null]);
  });

  it("go the second their time is up, though the engine still holds them", () => {
    const off = [...RUNNING, card("home", "green", 7, at("Q1", 60))];
    expect(marksOf(boardOf(off, { clockAt: at("Q1", 179) }), "home")).toEqual(["triangle #7 0:01", null, null]);
    expect(marksOf(boardOf(off, { clockAt: at("Q1", 180) }), "home")).toEqual([null, null, null]);
    expect((viewOf(off, { clockAt: at("Q1", 180) }).state as { suspensions: unknown[] }).suspensions).toHaveLength(1);
  });

  it("show the time left in a break too, counted on over the whistle", () => {
    const late = [...RUNNING, card("home", "yellow", 4, at("Q1", 840)), whistle("Q2", at("Q1", 900))];
    expect(marksOf(boardOf(late), "home")).toEqual(["square #4 4:00", null, null]);
    expect(marksOf(boardOf([...FIRST_QUARTER, card("away", "green", 7, at("Q2", 0))]), "away")).toEqual(["triangle #7 2:00", null, null]);
  });

  it("have no number where nobody reads a clock", () => {
    expect(marksOf(boardOf([START, card("home", "green", 7, at("Q1", 0)), card("home", "yellow", 4)]), "home")).toEqual(["triangle #7", "square #4", null]);
    // The first quarter had a clock, but play went on in this one before anybody started it.
    expect(marksOf(boardOf([...FIRST_QUARTER, card("home", "green", 7, at("Q2", 0)), goal("A")]), "home")).toEqual(["triangle #7", null, null]);
    expect(columnOf(boardOf([START, card("home", "green", 7, at("Q1", 0))]), "home").running!.lines[0]!.says).toBe("Green card, #7");
  });

  it("without a shirt number have the name; without a player only the time", () => {
    const entries = [...RUNNING, card("home", "green", 7, at("Q1", 0)), card("home", "yellow", null, at("Q1", 0))];
    const { lines } = columnOf(boardOf(entries, { clockAt: at("Q1", 0), lineups: teams(FIELD, OUTDOOR, "without numbers"), personNames: { [no("home", 7)]: "Silva" } }), "home").running!;
    expect(lines.map((mark) => [mark?.text, mark?.time, mark?.says])).toEqual([["Silva", "2:00", "Green card, Silva, 2:00"], ["", "5:00", "Yellow card, 5:00"]]);
  });

  it("of a class an organiser added: its name, and no card nobody holds up", () => {
    const own = periodCfg(FIELD.module, { suspensions: { classes: { blue: { minutes: 3, teamShort: true } } } });
    const [mark] = columnOf(boardOf([...RUNNING, card("home", "blue", 7, at("Q1", 0))], { cfg: own, clockAt: at("Q1", 0) }), "home").running!.lines;
    expect(mark).toEqual({ look: "plain", text: "blue #7", time: "3:00", says: "blue, number 7, 3:00 left" });
  });
});

describe("the strength", () => {
  const off = [...RUNNING, card("away", "green", 7, at("Q1", 60))];

  it("is beside the period, home first, only while a side is short, and gone the second the card is over", () => {
    expect(clockOf(RUNNING, { clockAt: at("Q1", 60) })).not.toHaveProperty("beside");
    expect(clockOf(off, { clockAt: at("Q1", 179) }).beside).toEqual({ home: "11", away: "10", coloured: false, says: "11 v 10" });
    expect(clockOf(off, { clockAt: at("Q1", 180) })).not.toHaveProperty("beside");
  });

  it("counts both teams, goes on in a break, and is a youth side's seven", () => {
    expect(clockOf([...off, card("home", "red", 9, at("Q1", 61)), card("home", "yellow", 4, at("Q1", 62))]).beside?.says).toBe("9 v 10");
    expect(clockOf([...FIRST_QUARTER, card("home", "yellow", 4, at("Q2", 0))])).toMatchObject({ words: "Next: 2nd quarter", beside: { says: "10 v 11" } });
    expect(clockOf([...RUNNING, card("away", "yellow", 4, at("Q1", 5))], { cfg: YOUTH }).beside?.says).toBe("7 v 6");
  });
});

// ---------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------

describe("the keys", () => {
  it("a column: the team, its score, Goal, Card and Corner, each with its team for a screen reader", () => {
    const spec = boardOf([...RUNNING, goal("A", at("Q1", 5)), goal("A", at("Q1", 9)), goal("A", at("Q1", 12), "og")]);
    expect(spec.board.columns.map(({ side, name, score, note }) => [side, name, score, note])).toEqual([["home", "Westbrook", "1", null], ["away", "Eastfield", "2", null]]);
    for (const [side, team, by] of [["home", "Westbrook", "H"], ["away", "Eastfield", "A"]] as const) {
      const { main, small } = columnOf(spec, side);
      expect(main).toEqual({ id: `goal-${side}`, label: "Goal", says: `Goal, ${team}`, press: { sheet: `goal:${side}` }, covers: [`goal-${side}`] });
      expect(small).toEqual([
        { id: `card-${side}`, label: "Card", says: `Card, ${team}`, press: { sheet: `card:${side}` }, covers: [`suspension-${side}`] },
        // No `at`: the pad gives an entry sent at once the time of its press.
        { id: `corner-${side}`, label: "Corner", says: `Corner, ${team}`, press: { event: { type: "hockey.set_piece", payload: { by, kind: "pc" } } }, covers: ["set-piece"] },
      ]);
    }
    expect(spec.rows).toEqual([{ height: "action", keys: [{ board: expect.objectContaining({ id: "period-end" }) }, { control: "more" }] }]);
    expect(spec.undo).toBe("line");
  });

  it("Corner's entry is one the engine takes, in play and in a break", () => {
    let checked = 0;
    for (const entries of [[START], RUNNING, FIRST_QUARTER, [...NO_CLOCK, goal("H")]]) {
      for (const side of ["home", "away"] as const) {
        const { press } = columnOf(boardOf(entries), side).small[1]!;
        if (press === null || !("event" in press)) throw new Error("Corner sends no entry");
        const { state } = viewOf([...entries, [press.event.type, press.event.payload]]);
        expect((state as { setPieces?: unknown }).setPieces).toEqual({ home: {}, away: {}, [side]: { pc: { awarded: 1, scored: 0, resolved: 0 } } });
        checked++;
      }
    }
    expect(checked).toBe(8);
  });

  it("follow the recording level, and one it leaves out is gone, not empty", () => {
    const levels = ([0, 1, 2, 3] as const).map((band) => {
      const spec = boardOf(RUNNING, { band });
      return keysOf(spec).map(({ id }) => id);
    });
    expect(levels).toEqual([
      ["goal-home", "goal-away", "period-end"],
      ["goal-home", "card-home", "goal-away", "card-away", "period-end"],
      ["goal-home", "card-home", "corner-home", "goal-away", "card-away", "corner-away", "period-end"],
      ["goal-home", "card-home", "corner-home", "goal-away", "card-away", "corner-away", "period-end"],
    ]);
    expect(boardOf(RUNNING, { band: 0 }).board.columns.map(({ small }) => small)).toEqual([[], []]);
  });

  it("a match that records no cards has no Card, and one without penalty corners no Corner", () => {
    const small = (over: Record<string, unknown>) => columnOf(boardOf(RUNNING, { cfg: periodCfg(FIELD.module, over) }), "home").small.map((key) => key?.id);
    expect(small({ suspensions: null })).toEqual(["corner-home"]);
    expect(small({ setPieceKinds: ["stroke"] })).toEqual(["card-home"]);
    expect(small({ setPieceKinds: [] })).toEqual(["card-home"]);
  });

  it("a team without a line-up keeps its keys and says so; its substitution is neither a key nor in More", () => {
    const nobody = (...sides: Side[]): LineupPair => ({ home: sides.includes("home") ? { ...TEAMS.home, slots: [] } : TEAMS.home, away: sides.includes("away") ? { ...TEAMS.away, slots: [] } : TEAMS.away });
    const injured = ["core.lineup.retirement", "retire-away", "retire-home"];
    const cases: [LineupPair, (string | null)[], string[]][] = [
      [nobody(), [null, null], injured],
      [nobody("away"), [null, "No lineup submitted."], [...injured, "sub-away"]],
      [nobody("home", "away"), ["No lineup submitted.", "No lineup submitted."], [...injured, "core.lineup.substitution", "sub-away", "sub-home"]],
    ];
    for (const [lineups, notes, hidden] of cases) {
      const spec = boardOf(RUNNING, { lineups });
      expect(spec.board.columns.map(({ note }) => note)).toEqual(notes);
      expect([...spec.hidden!].sort()).toEqual([...hidden].sort());
      expect(keysOf(spec)).toHaveLength(7);
    }
  });

  it("the frame can place it: a key or a row stands for every tile, so none is left over for More", () => {
    const view = viewOf([...RUNNING, card("home", "green", 7, at("Q1", 5))]);
    const spec = drawn(view)!;
    const placed = placeKeys(spec.rows, buildTiles(hockeySpec, view, t), coveredBy(spec));
    const tiles = buildTiles(hockeySpec, view, t).map(({ id }) => id);
    expect(tiles).toEqual(expect.arrayContaining(["release", "sub-home", "sub-away", "set-piece"]));
    expect(placed.more).toEqual([]);
    expect(placed.rows).toHaveLength(1);
  });

  /** The tiles and the entries of today's pad that a key or a row does the work of. From the design, not from what the key says it `covers`. */
  const standsFor = (id: string): readonly string[] => {
    const [what, side] = id.split("-");
    const kinds: Record<string, readonly string[]> = {
      goal: [`goal-${side}`, "hockey.goal"],
      card: [`suspension-${side}`, "hockey.suspension.start"],
      corner: ["set-piece", "hockey.set_piece"],
      stroke: ["set-piece", "hockey.set_piece"],
      shot: ["hockey.shot"],
      swap: [`sub-${side}`, "core.lineup.substitution"],
      end: ["release", "hockey.suspension.end"],
      period: ["advance", "hockey.period.advance"],
    };
    // Each is for whichever team is next. Before the first attempt the names of the teams are in the place of two of them.
    const attempts = ["first", "scored", "missed", "retake"];
    return attempts.includes(what!) ? ["attempt-home", "attempt-away", "hockey.shootout.attempt"] : (kinds[what!] ?? []);
  };

  it("nothing is lost and nothing is twice: every tile and every entry of the engine is a key, or stood for by one, or in More, once", () => {
    const skin = resolvePad("hockey", t)!;
    const nobody: LineupPair = { home: { ...TEAMS.home, slots: [] }, away: { ...TEAMS.away, slots: [] } };
    /** Hidden: what the sport leaves out, a substitution where nobody can go on, and the end of a card once every card's time is up. */
    const seen = { views: 0, placed: 0, hidden: { "left out": 0, "nobody to change": 0, "no card to end": 0 }, inMore: 0, phases: new Set<string>() };
    const formats = [
      ...shippedVariantCfgs(FIELD.module).map(({ variant, cfg }) => ({ name: variant, cfg })),
      { name: "two halves", cfg: HALVES },
      { name: "overtime, then the shoot-out", cfg: periodCfg(FIELD.module, { overtime: { kind: "sudden_death", minutes: 5, skaters: 7 }, shootout: { attempts: 5 } }) },
      { name: "no cards and no set pieces", cfg: periodCfg(FIELD.module, { suspensions: null, setPieceKinds: [] }) },
    ];
    for (const { name, cfg } of formats) {
      const padSpec = hockey.padSpec!(cfg as never);
      const phases = FIELD.module.playPhases!(cfg).filter((phase) => phase !== "pre");
      const cards = (cfg as { suspensions: unknown }).suspensions !== null;
      for (const lineups of [teams(FIELD, cfg), nobody]) {
        const who = (side: Side, shirt: number) => (lineups === nobody ? {} : { person: teams(FIELD, cfg)[side].slots[shirt - 1]!.personId });
        const carded = (side: Side, colour: string, shirt: number, time?: GameTimeShape): Entry => ["hockey.suspension.start", { by: side === "home" ? "H" : "A", class: colour, ...who(side, shirt), ...timed(time) }];
        const states: { entries: readonly Entry[]; clockAt?: GameTimeShape }[] = [{ entries: [] }, { entries: [START] }];
        for (const phase of [...phases, "over"]) {
          const there = playOn(cfg, [START], phase === "over" ? undefined : reaches(phase));
          states.push({ entries: there });
          if (phase === "over") continue;
          if (cards) states.push({ entries: [...there, carded("home", "green", 3), carded("away", "red", 4)] });
          if (phase === "SHOOTOUT") states.push({ entries: [...there, ["hockey.shootout.attempt", { by: "H", scored: true }]] });
        }
        // Ten minutes after a green card, with nothing recorded since: his time is up, and the engine has not been told.
        if (cards) states.push({ entries: [START, clock(true, at(phases[0]!, 0)), carded("home", "green", 3, at(phases[0]!, 0))], clockAt: at(phases[0]!, 600) });
        for (const { entries, clockAt } of states) {
          const shootout = reaches("SHOOTOUT")(viewOf(entries, { cfg, lineups }).state as PeriodStateLike);
          const picks: Record<string, string>[] = shootout ? [{}, { firstKicker: "away" }] : [{}];
          for (const contextOverrides of picks) {
            for (const band of [0, 1, 2, 3] as const) {
              const view: PadHostView = { ...viewOf(entries, { cfg, lineups, band, ...(clockAt === undefined ? {} : { clockAt }) }), contextOverrides };
              const phase = resolvePhase(view);
              const inPhase = String((view.state as PeriodStateLike).phase);
              const where = `${name}, ${lineups === nobody ? "no line-up" : "line-ups"}, ${inPhase}, ${entries.length} entries, level ${band}`;
              const spec = skin.phoneBoard!(view, t);
              seen.phases.add(inPhase);
              if (phase === "pre") {
                expect(spec, where).toBeNull();
                continue;
              }
              const [sheets, swaps] = [skin.sheets!(view), skin.swap!(view)];
              const tiles = filterTilesByBand(skin.tiles(view), sheets, swaps, padSpec.fidelity, band);
              const dedicated = claimPadClockDedicated(dedicatedEventTypes(tiles, sheets, swaps, skin.scorebug(view)), skin, padSpec.fidelity);
              const actions = moreActions(padSpec, { state: view.state, summary: view.summary, phase, band }, dedicated, new Set(skin.refusedEventTypes!(view))).map(({ type }) => type);
              const offered = tilesForPhase(tiles, phase).filter(({ action }) => !("sheet" in action && action.sheet === MORE_SHEET_KEY));

              const [hidden, covered, keys] = [new Set(spec!.hidden), coveredBy(spec), boardKeys(spec!)];
              const inMore = [...placeKeys(spec!.rows, offered, covered).more.map(({ id }) => id), ...actions.filter((type) => !covered.has(type))];
              const named = [...new Set(keys.flatMap(({ id }) => standsFor(id)))];
              for (const id of [...offered.map((tile) => tile.id), ...actions]) {
                const times = [...inMore, ...named].filter((one) => one === id).length;
                if (!hidden.has(id)) {
                  expect(times, `${where}: ${id}`).toBe(1);
                  seen.placed++;
                  if (inMore.includes(id)) seen.inMore++;
                  continue;
                }
                expect(times, `${where}: ${id} is hidden, and somewhere as well`).toBe(0);
                if (/^(retire-(home|away)|core\.lineup\.retirement)$/.test(id)) seen.hidden["left out"]++;
                else if (/^(sub-(home|away)|core\.lineup\.substitution)$/.test(id)) {
                  expect(lineups, `${where}: ${id}`).toBe(nobody);
                  seen.hidden["nobody to change"]++;
                } else {
                  expect(id, where).toBe("release");
                  seen.hidden["no card to end"]++;
                }
              }
              // The other way round: what a key sends, or its sheet, is what it stands for.
              for (const { id, press } of keys) {
                if (press === null) continue;
                if ("sheet" in press) expect(standsFor(id), `${where}: ${id}`).toContain(spec!.sheets!(undefined)[press.sheet]?.event);
                else if ("event" in press) expect(standsFor(id), `${where}: ${id}`).toContain(press.event.type);
                else if ("select" in press) expect(press.select.slotId, `${where}: ${id}`).toBe("firstKicker");
                else if ("question" in press) expect(spec!.context!.slots.map((slot) => slot.id), `${where}: ${id}`).toEqual(press.question.slots);
                else throw new Error(`${id} presses something this test does not know`);
              }
              seen.views++;
            }
          }
        }
      }
    }
    console.info(`[hockey-phone] boards: ${seen.views}; placed once: ${seen.placed}, of them in More as they are: ${seen.inMore}; hidden: ${JSON.stringify(seen.hidden)}; phases: ${[...seen.phases].join(" ")}`);
    expect(seen.placed).toBeGreaterThan(0);
    expect(Object.entries(seen.hidden).filter(([, times]) => times === 0), "each reason was met").toEqual([]);
    expect([...seen.phases].sort()).toEqual(["H1", "H2", "OT", "Q1", "Q2", "Q3", "Q4", "SHOOTOUT", "done", "pre"]);
  });

  it("no key takes a name of the frame's own, and no two have one name", () => {
    const ids = keysOf(boardOf(RUNNING)).map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    expect(ids.filter((id) => ["clock", "undo", "more"].includes(id))).toEqual([]);
  });

  it("nothing but the marks and the clock changes from one second to the next, so an open question is not disturbed", () => {
    const off = [...RUNNING, card("home", "green", 7, at("Q1", 60)), card("away", "red", 9, at("Q1", 61))];
    const still = (elapsed: number) => {
      const spec = boardOf(off, { clockAt: at("Q1", elapsed) });
      const { words, shown, button, beside } = spec.board.clock;
      return { keys: keysOf(spec), more: spec.more, words, shown, button, beside };
    };
    expect(still(101)).toEqual(still(100));
    expect(marksOf(boardOf(off, { clockAt: at("Q1", 101) }), "home")).not.toEqual(marksOf(boardOf(off, { clockAt: at("Q1", 100) }), "home"));
  });
});

// ---------------------------------------------------------------------------
// Before, after, and the shoot-out
// ---------------------------------------------------------------------------

describe("when there is no match to score", () => {
  const over = (entries: readonly Entry[], cfg = OUTDOOR) => boardOf(playOn(cfg, entries), { cfg });
  const goals = (...by: ("H" | "A")[]) => [START, ...by.map((side) => goal(side))];

  it("before Start match there is no board, and the shoot-out has one of its own", () => {
    expect(drawn(viewOf([]))).toBeNull();
    const level = playOn(SHOOTOUT, [START], reaches("SHOOTOUT"));
    expect((viewOf(level, { cfg: SHOOTOUT }).state as { phase: string }).phase).toBe("SHOOTOUT");
    expect(makePeriodPhone(hockeySpec, hockeyPhoneFacts).board(viewOf(level, { cfg: SHOOTOUT }), t)?.board.kind).toBe("kicks");
  });

  it("over: who won and the score, the winner's first, and no keys", () => {
    const spec = over(goals("H", "A", "H", "A", "H"));
    expect(spec.result).toBe("Westbrook won 3–2");
    expect(over(goals("A", "H", "A")).result).toBe("Eastfield won 2–1");
    expect(keysOf(spec)).toEqual([]);
    expect([spec.rows, spec.board.columns.map(({ main, small, score, note }) => [main, small, score, note])]).toEqual([[], [[null, [], "3", null], [null, [], "2", null]]]);
    expect([spec.board.clock.shown, spec.board.clock.words, spec.board.clock.button]).toEqual(["Full time", "", null]);
    expect(over(goals("H", "A")).result, "a league match can end level").toBe("Draw");
  });

  it("over: a team without a line-up is not told so any more", () => {
    const lineups = { home: { ...TEAMS.home, slots: [] }, away: { ...TEAMS.away, slots: [] } };
    expect(boardOf([START, goal("H")], { lineups }).board.columns.map(({ note }) => note)).toEqual(["No lineup submitted.", "No lineup submitted."]);
    expect(boardOf(playOn(OUTDOOR, [START, goal("H")]), { lineups }).board.columns.map(({ note }) => note)).toEqual([null, null]);
  });

  it("over: nobody is off any more, though a red card is for the rest of the match", () => {
    const spec = over([START, card("home", "red", 9), goal("H")]);
    expect(marksOf(spec, "home")).toEqual([null, null, null]);
    expect(spec.board.clock).not.toHaveProperty("beside");
  });

  it("won in the shoot-out: the attempts, and the score stays level", () => {
    const level = playOn(SHOOTOUT, goals("H", "A"), reaches("SHOOTOUT"));
    const attempt = (by: "H" | "A", scored: boolean): Entry => ["hockey.shootout.attempt", { by, scored }];
    const taken = [attempt("H", false), attempt("A", true), attempt("H", true), attempt("A", true), attempt("H", false), attempt("A", true), attempt("H", false)];
    const spec = makePeriodPhone(hockeySpec, hockeyPhoneFacts).board(viewOf([...level, ...taken], { cfg: SHOOTOUT }), t)!;
    expect([spec.result, "title" in spec.board && spec.board.title]).toEqual(["Eastfield won 3–1 in the shoot-out", "Shoot-out, match score 1–1"]);
  });

  it("abandoned, awarded and closed: the words every sport has for it", () => {
    const abandoned = boardOf([...RUNNING, card("home", "yellow", 4, at("Q1", 5)), ["core.abandon", { reason: "floodlight failure" }]]);
    expect(abandoned.result).toBe("This match was abandoned. To decide it, settle the match. If it is being replayed, void the abandon first.");
    expect([keysOf(abandoned), abandoned.rows, marksOf(abandoned, "home"), abandoned.board.clock.shown]).toEqual([[], [], [null, null, null], "Abandoned"]);
    expect(boardOf([START, ["core.forfeit", { by: "H", reason: "withdrew" }]]).result).toMatch(/^Eastfield won \(/);
    const closed = boardOf([...playOn(OUTDOOR, goals("H")), ["core.finalize"]]);
    expect([closed.result, closed.board.clock.shown]).toEqual(["Westbrook won 1–0", "Final"]);
  });
});

// ---------------------------------------------------------------------------
// What a board must never hold
// ---------------------------------------------------------------------------

it("no board has a field without a value, or a player's id anywhere in it", () => {
  /** The paths of fields that are there and undefined. */
  const empty = (value: unknown, path = ""): string[] =>
    value === undefined ? [path] : value !== null && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => empty(inner, `${path}.${key}`)) : [];
  const off = [card("home", "green", 7, at("Q1", 5)), card("home", "red", 9), card("away", "yellow", null)];
  const matches: (readonly Entry[])[] = [[START], RUNNING, [...RUNNING, ...off], FIRST_QUARTER, [...NO_CLOCK, goal("H")], playOn(OUTDOOR, [START, goal("H")]), [START, ["core.abandon", { reason: "rain" }]]];
  const NOBODY = { home: { ...TEAMS.home, slots: [] }, away: { ...TEAMS.away, slots: [] } };
  let checked = 0;
  const who = new Set<string>();
  for (const entries of matches) {
    const named = entries.some(([, payload]) => payload?.person !== undefined);
    for (const band of [0, 1, 2, 3] as const) {
      // With shirt numbers; with neither number nor name; and nobody entered, so nobody who can be named on a card.
      for (const lineups of [TEAMS, teams(FIELD, OUTDOOR, "without numbers"), ...(named ? [] : [NOBODY])]) {
        const view = viewOf(entries, { band, lineups });
        const spec = drawn(view)!;
        expect(empty(spec)).toEqual([]);
        // A row that ends a card has to send the player. What is drawn of it does not name him.
        const { more = [], ...board } = spec;
        const everything = JSON.stringify([board, more.map((row) => ({ ...row, press: undefined })), spec.board.clock.face(0), spec.board.clock.atFloor(0)]);
        expect(everything).not.toContain("~");
        if (named) {
          expect(JSON.stringify(view.state), "the match has the ids").toContain(no("home", 7));
          who.add(marksOf(spec, "home").join(", "));
        }
        checked++;
      }
    }
  }
  expect(checked).toBe(80);
  expect([...who]).toEqual(["triangle #7 2:00, circle #9, ", "triangle Unknown 2:00, circle Unknown, "]);
});

// A quarter, a half and a period do not take the same article in every language, and the same three sentences are said of all of them.
it("the period that starts or ends is said in each language's own grammar", () => {
  const LANGUAGES = {
    en: [uiEn, "Start the 3rd quarter", "Start the 2nd half", "End the 1st half?", "Its time starts with the 3rd quarter."],
    es: [uiEs, "Iniciar el 3.er cuarto", "Iniciar la 2.ª parte", "¿Terminar la 1.ª parte?", "Su tiempo empieza con el 3.er cuarto."],
    fr: [uiFr, "Démarrer le 3e quart", "Démarrer la 2e mi-temps", "Terminer la 1re mi-temps ?", "Son temps commence avec le 3e quart."],
    nl: [uiNl, "Start het 3e kwart", "Start de 2e helft", "Wil je de 1e helft beëindigen?", "De tijd begint met het 3e kwart."],
  } as const;
  let checked = 0;
  for (const [language, [dictionary, ...said]] of Object.entries(LANGUAGES)) {
    const spoken: TFn = (key, vars) => {
      const words = lookup(dictionary as Dict, key);
      if (typeof words !== "string") throw new Error(`${language} has no ${key}`);
      return interpolate(words, vars);
    };
    const spec = (entries: readonly Entry[], cfg: unknown = OUTDOOR) => makePeriodPhone(hockeySpec, hockeyPhoneFacts).board(viewOf(entries, { cfg }), spoken) as PeriodBoardSpec;
    const quarters: Entry[] = [START, ["hockey.period.advance", { to: "Q2" }], ["hockey.period.advance", { to: "Q3", at: at("Q2", 900) }]];
    const [first] = spec([START, goal("H")], HALVES).sheets!(undefined)["period-end:H1"]!.steps;
    const [card] = spec(quarters).sheets!(undefined)["card:home"]!.steps as readonly { context?: (answers: object) => readonly { text: string }[] }[];
    expect([
      spec(quarters).board.clock.button?.stopped,
      spec([START, ["hockey.period.advance", { to: "H2" }]], HALVES).board.clock.button?.stopped,
      (first as { titleText?: string }).titleText,
      card!.context!({}).map(({ text }) => text).join(" "),
    ], language).toEqual(said);
    checked++;
  }
  expect(checked).toBe(4);
});

// The scorer goes from the start screen, with its line about the format, to the pad. The FIH's own word, in every language; ice hockey has others
// (icehockey-phone.test.ts).
it("the shoot-out has one word: in the start screen's line, before it and over its board", () => {
  const LANGUAGES = {
    en: [publicEn, uiEn, "shoot-out (5 each)"],
    es: [publicEs, uiEs, "shoot-out (5 por equipo)"],
    fr: [publicFr, uiFr, "shoot-out (5 chacun)"],
    nl: [publicNl, uiNl, "shoot-out (5 per team)"],
  } as const;
  const level = playOn(SHOOTOUT, [START], reaches("SHOOTOUT"));
  let checked = 0;
  for (const [language, [startScreen, pad, clause]] of Object.entries(LANGUAGES)) {
    const words: TFn = (key, vars) => interpolate(lookup(pad as Dict, key) as string, vars);
    const spec = (entries: readonly Entry[]) => makePeriodPhone(hockeySpec, hockeyPhoneFacts).board(viewOf(entries, { cfg: SHOOTOUT }), words)!;
    expect(formatLineOf("hockey", FIELD.module, SHOOTOUT, { kind: "league", config: {} }, SHOOTOUT, startScreen as unknown as Dict)?.split(", ").at(-1), language).toBe(clause);
    const [question] = spec(level.slice(0, -1)).sheets!(undefined)["period-end:Q4"]!.steps as readonly { context?: (answers: object) => readonly { text: string }[] }[];
    const { board } = spec(level);
    for (const said of [question!.context!({}).at(-1)!.text, String("title" in board && board.title)]) {
      expect(said.toLowerCase(), language).toContain("shoot-out");
      checked++;
    }
  }
  expect(checked).toBe(8);
});

// ---------------------------------------------------------------------------
// Another sport
// ---------------------------------------------------------------------------

describe("the builder names no sport", () => {
  // Ice hockey as its design has it (sections 5 and 6): time left, digits in a break, a goal sent at its tap, one small key. Not its real facts:
  // those come with the ice pad, and the words here are only for this test.
  const ICE: Sport = {
    module: icehockey as AnySportModule,
    spec: icehockeySpec,
    facts: {
      ...hockeyPhoneFacts,
      module: icehockey as AnySportModule,
      direction: "down",
      small: ["card"],
      mark: (_classKey, minutes) => ({ look: "plain", word: minutes === null ? null : `${minutes} min` }),
      goal: { kindFirst: false, switches: [] },
      leftOut: [],
      breakIs: "digits",
      strengthColoured: true,
      words: {
        ...hockeyPhoneFacts.words,
        breakWord: (_after, next) => (next === "OT" ? "Overtime" : "Intermission"),
        startOf: (next) => `Start ${next}`,
        endOf: (phase) => (phase === "OT" ? "End overtime" : `End ${phase}`),
        atFloor: (time) => `Can't show more time left than at the last event (${time}).`,
        result: () => ({ line: "Westbrook won", note: "Shoot-out 2–1" }),
      },
    },
  };
  const cfg = shootoutCfgOf(ICE.module).cfg;
  const start: Entry[] = [START, ["icehockey.clock", { running: true, at: at("P1", 0) }]];
  const ice = (entries: readonly Entry[], elapsed?: number) => boardOf(entries, { cfg, sport: ICE, ...(elapsed === undefined ? {} : { clockAt: at("P1", elapsed) }) });

  it("a clock that counts down stands at 0:00, and gives the length of its period", () => {
    const { face, countsDownFrom, atFloor } = ice(start, 5).board.clock;
    expect([0, 5, 1199, 1200, 1230].map(face)).toEqual(["20:00", "19:55", "0:01", "0:00", "0:00"]);
    expect(countsDownFrom).toBe(1200);
    expect(atFloor(300)).toBe("Can't show more time left than at the last event (15:00).");
  });

  it("the digits stay in a break, with its word where the period was", () => {
    const { shown, words, face, button } = ice([...start, ["icehockey.period.advance", { to: "P2", at: at("P1", 1200) }]]).board.clock;
    expect([shown, words, face(0), button?.stopped]).toEqual([null, "Intermission", "20:00", "Start P2"]);
  });

  it("a goal goes out at its tap, and there is one small key", () => {
    const { main, small } = columnOf(ice(start), "away");
    expect(main?.press).toEqual({ event: { type: "icehockey.goal", payload: { by: "A" } } });
    expect(small.map((key) => key?.label)).toEqual(["Penalty"]);
  });

  it("a mark is a word where the sport has one, with the minutes of its class, and each number of the strength can have its colour", () => {
    const penalty = (by: "H" | "A", kind: string, place: number): Entry => ["icehockey.suspension.start", { by, class: kind, person: teams(ICE, cfg)[by === "H" ? "home" : "away"].slots[place - 1]!.personId, at: at("P1", 0) }];
    expect(marksOf(ice([...start, penalty("A", "double_minor", 6)], 5), "away")).toEqual(["4 min #6 3:55", null, null]);
    const spec = ice([...start, penalty("H", "minor", 5)], 5);
    expect(marksOf(spec, "home")).toEqual(["2 min #5 1:55", null, null]);
    expect(spec.board.clock.beside).toEqual({ home: "4", away: "5", coloured: true, says: "4 v 5" });
  });

  it("overtime: the break before it, the key that ends it, and a name for it that nobody has yet", () => {
    // Level at "FT": the engine goes on to overtime.
    const toOvertime = [...start, ...["P2", "P3", "FT"].map((to): Entry => ["icehockey.period.advance", { to }])];
    const { words, face, button } = ice(toOvertime).board.clock;
    expect([words, face(0), button?.stopped]).toEqual(["Overtime", mmss(60 * (cfg as { overtime: { minutes: number } }).overtime.minutes), "Start OT"]);
    // The match ends with it, as with the last period: the key still says what it ends.
    expect(endKeyOf(ice(toOvertime))).toMatchObject({ label: "End overtime", press: { sheet: "period-end:OT" } });
    const asked: string[] = [];
    // Played to its end: in sudden death the board says that the next goal wins, and not its name.
    const playedOut = periodCfg(ICE.module, { overtime: { kind: "periods", count: 1, minutes: 5 } });
    const playing = viewOf([...toOvertime, ["icehockey.clock", { running: true, at: at("OT", 0) }]], { cfg: playedOut, sport: ICE });
    const spec = makePeriodPhone(ICE.spec, ICE.facts).board(playing, (key, vars) => (asked.push(key), t(key, vars))) as PeriodBoardSpec;
    expect(spec.board.clock.words).toBe("OT");
    expect(asked.length).toBeGreaterThan(10);
    expect(asked.filter((key) => /^pad\.phone\.(the)?[Pp]eriod\./.test(key) && lookup(uiEn as Dict, key) === undefined), "a text nobody has is a warning on every drawing").toEqual([]);
  });

  it("its injured player is not left out, and its result can have a second line", () => {
    expect(ice(start).hidden).toEqual([]);
    const decided = ice([...start, ["icehockey.goal", { by: "H" }], ...["P2", "P3", "FT"].map((to): Entry => ["icehockey.period.advance", { to }])]);
    expect([decided.result, decided.resultNote]).toEqual(["Westbrook won", "Shoot-out 2–1"]);
    expect(boardOf(playOn(OUTDOOR, [START, goal("H")]))).not.toHaveProperty("resultNote");
  });
});

// ---------------------------------------------------------------------------
// The board against the rulebook
// ---------------------------------------------------------------------------

describe("against the rulebook written out by hand", () => {
  const LEDGERS = 1000;
  const SEED = 12345;
  interface Format {
    name: string;
    book: FieldFormat;
    cfg: unknown;
    lineups: LineupPair;
  }
  const FORMATS: readonly Format[] = ([
    { name: "outdoor", book: FIH_OUTDOOR, cfg: OUTDOOR },
    { name: "with a shoot-out", book: FIH_SHOOTOUT, cfg: SHOOTOUT },
    { name: "youth", book: FIH_YOUTH, cfg: YOUTH },
    { name: "two halves", book: { ...FIH_OUTDOOR, periods: 2, minutes: 35 }, cfg: HALVES },
  ] satisfies Omit<Format, "lineups">[]).map((format) => ({ ...format, lineups: teams(FIELD, format.cfg) }));
  const periodsOf = ({ book }: Format) => (book.periods === 4 ? ["Q1", "Q2", "Q3", "Q4"] : ["H1", "H2"]);

  /** The match as whoever scores it knows it, from the entries that stand. */
  interface Known {
    period: number;
    /** Seconds on his clock, or of the newest entry in this period. */
    now: number;
    /** Somebody has read a clock in this period; it runs. */
    read: boolean;
    runs: boolean;
    goals: { home: number; away: number };
    over: boolean;
    /** Players with a card. The book and the engine differ on a second card for a player who is off (the model's F1), so nobody gets two. */
    carded: readonly string[];
    /** An entry of this period, or of a later one, has a time. */
    stamped: boolean;
    ahead: boolean;
    /** The clock stopped before the newest entry. */
    behind: boolean;
    /** The newest second of the period before, and whether somebody read a clock in it. */
    before: number;
    readBefore: boolean;
  }

  interface Ledger {
    format: Format;
    entries: readonly Entry[];
    clock: GameTimeShape | null;
    undone: number;
    /** How often: an older entry was taken back; a goal was saved after the whistle of its period; a whistle was taken back and blown again. */
    older: number;
    late: number;
    again: number;
  }

  const isWhistle = ([type]: Entry) => type === "hockey.period.advance";
  const standingIn = (entries: readonly Entry[]) => entries.map((entry, place) => ({ entry, place })).filter(({ entry: [type], place }) => type !== "core.void" && !entries.some(([, , takesBack]) => takesBack === place));

  function knownFrom(entries: readonly Entry[], periods: readonly string[]): Known {
    const standing = standingIn(entries).map(({ entry }) => entry);
    const whistles = standing.filter(isWhistle).length;
    const period = Math.min(whistles, periods.length - 1);
    const times = standing.flatMap(([type, payload]) => {
      const time = payload?.at as GameTimeShape | undefined;
      return time === undefined ? [] : [{ type, place: periods.indexOf(time.period), elapsed: time.elapsed, running: payload?.running === true }];
    });
    const own = times.filter(({ place }) => place === period);
    const clocks = own.filter(({ type }) => type === "hockey.clock");
    const scored = standing.filter(([type]) => type === "hockey.goal").map(([, payload]) => ((payload!.kind === "og") === (payload!.by === "H") ? "away" : "home"));
    const before = times.filter(({ place }) => place === period - 1);
    return {
      period,
      now: Math.max(0, ...own.map(({ elapsed }) => elapsed)),
      read: clocks.length > 0,
      runs: clocks.at(-1)?.running === true,
      goals: { home: scored.filter((side) => side === "home").length, away: scored.filter((side) => side === "away").length },
      over: whistles === periods.length,
      carded: standing.flatMap(([type, payload]) => (type === "hockey.suspension.start" && payload?.person !== undefined ? [String(payload.person)] : [])),
      stamped: own.length > 0,
      ahead: times.some(({ place }) => place > period),
      behind: clocks.at(-1)?.running === false && own.some(({ elapsed }) => elapsed > clocks.at(-1)!.elapsed),
      before: Math.max(0, ...before.map(({ elapsed }) => elapsed)),
      readBefore: before.some(({ type }) => type === "hockey.clock"),
    };
  }

  /** Whether the match can still be told without this entry. Not without the start or a whistle that is not the newest; not a card a later early end
   *  can have been for; and nothing that would leave an entry of a period that has not begun: the model refuses that match, the board has no clock in it.
   *  Nor the Start after a stop, with entries since: every pad's clock then goes back to the stop and stands behind the newest entry (`clock.ts`, not
   *  this board's), and the book knows of no such clock. */
  function canGo(entries: readonly Entry[], place: number, periods: readonly string[]): boolean {
    const standing = standingIn(entries);
    const [type, payload] = entries[place]!;
    if (type === "core.start" || (isWhistle(entries[place]!) && standing.findLast(({ entry }) => isWhistle(entry))?.place !== place)) return false;
    if (type === "hockey.suspension.start" && standing.some(({ entry: [later, other], place: after }) => later === "hockey.suspension.end" && other?.by === payload?.by && after > place)) return false;
    const { ahead, behind } = knownFrom([...entries, undo(place)], periods);
    return !ahead && !behind;
  }

  /** Not in here, because the model says the engine or the board differs there, by its own names: F1; F2 and F4, the shoot-out (its board has
   *  tests of its own); F3, a red with minutes; F5, an entry timed after its period's end. Where the two are compared, nothing is left out.
   *
   *  Not played either: what `canGo` says, a substitution, and a recording level below 3. */
  function play(random: () => number): Ledger {
    const int = (below: number) => Math.floor(random() * below);
    const format = FORMATS[int(FORMATS.length)]!;
    const periods = periodsOf(format);
    const length = format.book.minutes * 60;
    const usesClock = random() < 0.75;
    const entries: Entry[] = [START];
    let known = knownFrom(entries, periods);
    let [undone, older, late, again] = [0, 0, 0, 0];
    const record = (...made: readonly Entry[]) => {
      for (const entry of made) {
        entries.push(entry);
        // The engine holds a new entry to its strict rules at the moment it is saved. Without a whistle blown again the last fold of all does it.
        if (again > 0) foldMatch(FIELD.module as never, format.cfg as never, format.lineups, envelopesOf(entries), { strictFromSeq: entries.length - 1 });
      }
      known = knownFrom(entries, periods);
    };
    /** Blown too early, taken back, and blown again. Once the new period has a time the pad knows none for the old one. */
    const blowAgain = () => {
      const whistled = standingIn(entries).findLast(({ entry }) => isWhistle(entry));
      if (whistled === undefined) return;
      const { period, stamped, before } = known;
      again++;
      record(undo(whistled.place), ["hockey.period.advance", { to: periods[period]!, ...(stamped ? {} : { at: at(periods[period - 1]!, before) }) }]);
    };
    for (let step = 4 + int(30); step > 0 && !known.over; step--) {
      const period = periods[known.period]!;
      if (known.runs) known = { ...known, now: Math.min(length, known.now + int(240)) };
      const time = at(period, known.now);
      // The pad takes the newest time in the period for its clock's, also when the clock's start was taken back since.
      const stamp = known.read || known.now > 0 ? { at: time } : {};
      const side: Side = random() < 0.5 ? "home" : "away";
      const by = side === "home" ? "H" : "A";
      const roll = random();
      // The goal of the last seconds, saved by somebody else after the whistle. Not once this period has a time: the engine takes no older one then.
      if (known.readBefore && !known.stamped && random() < 0.3) {
        record(["hockey.goal", { by, kind: "fg", at: at(periods[known.period - 1]!, Math.min(length, known.before + int(20))) }]);
        late++;
        continue;
      }
      if (usesClock && (!known.read ? roll < 0.25 : roll < 0.08)) {
        record(["hockey.clock", { running: !known.runs, at: time }]);
      } else if (roll < 0.6) {
        const colour = random() < 0.5 ? "green" : random() < 0.75 ? "yellow" : "red";
        const player = format.lineups[side].slots.map(({ personId }) => personId).find((id) => !known.carded.includes(id));
        const person = random() < 0.7 ? player : undefined;
        const minutes = colour !== "red" && random() < 0.2 ? { minutes: 1 + int(6) } : {};
        // Without a clock a card is given at 0:00 or has no time at all.
        const given = "at" in stamp ? stamp : random() < 0.7 ? { at: at(period, 0) } : {};
        record(["hockey.suspension.start", { by, class: colour, ...(person === undefined ? {} : { person }), ...minutes, ...given }]);
      } else if (roll < 0.66) {
        const kind = random() < 0.2 ? "og" : ["fg", "pc", "stroke"][int(3)]!;
        record(["hockey.goal", { by, kind, ...stamp }]);
      } else if (roll < 0.7) {
        record(["hockey.set_piece", { by, kind: "pc", ...stamp }]);
      } else if (roll < 0.76) {
        const { suspensions } = foldMatch(FIELD.module as never, format.cfg as never, format.lineups, envelopesOf(entries), { strictFromSeq: entries.length - 1 }) as unknown as { suspensions: { side: string; classKey: string; person?: string; permanent?: boolean }[] };
        const held = suspensions.filter((one) => one.permanent !== true);
        if (held.length === 0) continue;
        const { side: its, classKey, person } = held[int(held.length)]!;
        record(["hockey.suspension.end", { by: its === "home" ? "H" : "A", class: classKey, ...(person === undefined ? {} : { person }), ...stamp }]);
      } else if (roll < 0.86) {
        const places = standingIn(entries).map(({ place }) => place).filter((place) => canGo(entries, place, periods));
        // The newest one, any one, or an entry of the clock.
        const [which, clocks] = [random(), places.filter((one) => entries[one]![0] === "hockey.clock")];
        const place = which < 0.4 ? places.at(-1) : which < 0.7 || clocks.length === 0 ? places[int(places.length)] : clocks[int(clocks.length)];
        if (place === undefined) continue;
        if (place < standingIn(entries).at(-1)!.place) older++;
        record(undo(place));
        undone++;
      } else if (roll < 0.92) {
        blowAgain();
      } else {
        const ends = known.period === periods.length - 1;
        if (ends && known.goals.home === known.goals.away && format.book.shootout !== null) continue;
        record(["hockey.period.advance", { to: ends ? "FT" : periods[known.period + 1]!, at: time }]);
      }
    }
    // The last thing that happens: the only Start of this period is taken back, and then the whistle too, which is blown again.
    const starts = standingIn(entries).filter(({ entry: [type, payload] }) => type === "hockey.clock" && (payload!.at as GameTimeShape).period === periods[known.period]);
    if (known.period > 0 && !known.over && known.now > 0 && starts.length === 1 && canGo(entries, starts[0]!.place, periods) && random() < 0.5) {
      record(undo(starts[0]!.place));
      undone++;
      older++;
      if (random() < 0.5) blowAgain();
    }
    // The clock goes on after the last entry, also past the end of the period.
    const clockNow = known.read && !known.over ? at(periods[known.period]!, known.now + (known.runs ? int(330) + (random() < 0.2 ? length - known.now : 0) : 0)) : null;
    return { format, entries, clock: clockNow, undone, older, late, again };
  }

  const SHAPE: Record<string, string> = { green: "triangle", yellow: "square", red: "circle" };
  const BREAKS: Record<number, readonly string[]> = { 4: ["Quarter-time", "Half-time", "Three-quarter-time"], 2: ["Half-time"] };

  it("strength, cards with their order and time left, the break's word, the end key, the face and the score", () => {
    const random = mulberry32(SEED);
    const seen = { ledgers: 0, withCards: 0, timed: 0, untimed: 0, more: 0, ordered: 0, short: 0, breaks: 0, over: 0, undone: 0, older: 0, late: 0, again: 0 };
    const rare = { ranOver: 0, unread: 0, lateInBreak: 0, startGone: 0, bothGone: 0 };
    const different = new Set<string>();
    for (let i = 0; i < LEDGERS; i++) {
      const { format, entries, clock: reading, undone, older, late, again } = play(random);
      const rules = fieldBoard(entries.map(([type, payload = {}, takesBack]): RuleEntry => (takesBack === undefined ? [type, payload] : [type, payload, `e-${takesBack}`])), format.book, reading);
      const { lineups } = format;
      const shirt = (person: string) => [...lineups.home.slots, ...lineups.away.slots].find(({ personId }) => personId === person)!.squadNumber;
      const column = (side: Side) => {
        const marks = rules.marks[side];
        const text = marks.map(({ classKey, person, left }) => [SHAPE[classKey], person === null ? null : `#${shirt(person)}`, left === null ? null : mmss(left)].filter((part) => part !== null).join(" "));
        seen.timed += marks.filter(({ left }) => left !== null).length;
        seen.untimed += marks.filter(({ left, classKey }) => left === null && classKey !== "red").length;
        if (marks.length > 2) seen.more++;
        if (marks.length > 1 && new Set(text).size > 1) seen.ordered++;
        return [text[0] ?? null, text[1] ?? null, text.length > 2 ? `+${text.length - 2}` : null];
      };
      const over = rules.stage === "over";
      const expected = {
        home: column("home"),
        away: column("away"),
        strength: rules.strength === null ? undefined : `${rules.strength.home} v ${rules.strength.away}`,
        shown: over ? "Full time" : rules.stage === "break" ? BREAKS[format.book.periods]![periodsOf(format).indexOf(rules.period) - 1] : null,
        end: rules.endsWith === null ? undefined : rules.endsWith === "FT" ? "Full time" : `End ${rules.endsWith}`,
        face: over ? undefined : mmss(rules.face),
        score: [String(rules.score.home), String(rules.score.away)],
      };
      // On a pad opened now. One that was there all along is in "a Start taken back", above.
      const view = viewOf(entries, { cfg: format.cfg, lineups, openedNow: true, blownAgain: again > 0, ...(reading === null ? {} : { clockAt: reading }) });
      const spec = drawn(view)!;
      const face = spec.board.clock;
      const actual = {
        home: marksOf(spec, "home"),
        away: marksOf(spec, "away"),
        strength: face.beside?.says,
        shown: face.shown,
        end: endKeyOf(spec)?.label,
        face: over ? undefined : face.face(view.clockAt?.elapsed ?? 0),
        score: spec.board.columns.map(({ score }) => score),
      };
      const ledger = JSON.stringify([format.name, reading, entries]);
      expect(actual, `ledger ${i} of seed ${SEED}: ${ledger}`).toEqual(expected);
      different.add(ledger);
      seen.ledgers++;
      if (rules.marks.home.length + rules.marks.away.length > 0) seen.withCards++;
      if (rules.strength !== null) seen.short++;
      if (rules.stage === "break") seen.breaks++;
      if (over) seen.over++;
      if (undone > 0) seen.undone++;
      if (older > 0) seen.older++;
      if (late > 0) seen.late++;
      if (again > 0) seen.again++;
      // The two this comparison once left out: a card that runs when the clock is past the last period's end, and one in a period nobody has
      // read a clock in, after a period that had one.
      const carded = [...rules.marks.home, ...rules.marks.away].filter(({ classKey }) => classKey !== "red");
      if (rules.endsWith === "FT" && reading !== null && reading.elapsed > format.book.minutes * 60 && carded.length > 0) rare.ranOver++;
      if (rules.stage === "break" && carded.length > 0 && standingIn(entries).at(-1)!.entry[0] === "hockey.goal") rare.lateInBreak++;
      // The clock's start taken back after an entry with a time: the word of the break, and no number.
      if (rules.stage === "break" && reading === null && rules.face > 0 && carded.length > 0) {
        rare.startGone++;
        if (isWhistle(entries.at(-1)!)) rare.bothGone++;
      }
      if (rules.stage === "play" && reading === null && carded.length > 0 && entries.some(([type], place) => type === "hockey.clock" && !entries.some(([, , takesBack]) => takesBack === place))) rare.unread++;
    }
    console.info(`field hockey's board against the rulebook: ${JSON.stringify({ ...seen, ...rare, different: different.size })}`);
    expect(seen.ledgers).toBe(LEDGERS);
    expect(different.size, "different matches, each compared in full").toBeGreaterThanOrEqual(300);
    // Each of them has to have come up, or the comparison says nothing about it.
    expect(Object.entries(seen).filter(([, count]) => count < 100)).toEqual([]);
    expect(Object.entries(rare).filter(([, count]) => count < 5)).toEqual([]);
  });
});
