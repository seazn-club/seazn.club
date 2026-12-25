// Football on the phone pad: what its clock, its two teams and its keys say. Every state is a strict fold of the entries beside it, and the times,
// the periods and the counts are worked out by hand from those entries and the Laws. Only football: the shared board has its own tests.
import { foldMatch, initSquads, type EventEnvelope, type LineupPair } from "@seazn/engine/core";
import type { FidelityBand, ModuleEvent } from "@seazn/engine/sport";
import { football, type FootballCfg, type FootballState } from "@seazn/engine/sports/football";
import { makeEnvelope } from "@seazn/engine/testkit";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { minContentWidth, openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { join } from "node:path";
import { footballCfg, lineupsFor, shippedVariantCfgs } from "../../__tests__/_football-fold";
import type { GameTimeStamp } from "../../clock";
import { answerStep, initialSheetState } from "../../guided-sheet";
import { claimPadClockDedicated, dedicatedEventTypes, filterTilesByBand, moreActions } from "../../pad-host";
import { ClockBoard } from "../../phone/clock-board";
import { columnMin, columnParts, fitClockBoard, GOAL_MIN, roomForGoal } from "../../phone/fit-clock-board";
import { boardKeys, coveredBy, placeKeys } from "../../phone/place-keys";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneClockBoard } from "../../phone/types";
import { tilesForPhase } from "../../tile-grid";
import { MORE_SHEET_KEY, type GuidedSheetSpec, type PadHostView } from "../../types";
import { buildRetirementSlots, buildScorebug, buildSheets, buildSwap, buildTiles, footballSkinV3, refusedEventTypes, resolvePhase, type TFn } from "../football";
import { footballPhoneBoard } from "../football-phone";

const say = (dict: unknown): TFn => (key, vars) => tRuntime(dict as Dict, key as MessageKey, vars);
const t = say(uiEn);
const SIDES = ["home", "away"] as const;
const BANDS: readonly FidelityBand[] = [0, 1, 2, 3];
const LEAGUE = footballCfg();
const QUARTERS = footballCfg({ halves: 4, halfMinutes: 15 });
const KNOCKOUT = footballCfg({ extraTime: { enabled: true, halfMinutes: 15 }, shootout: true });

/** Shirt 8 is `H-p8`, as on a team sheet that counts from 1. */
const numbered = (pair: LineupPair): LineupPair => {
  const shirts = (team: LineupPair["home"]) => ({ ...team, slots: team.slots.map((slot, i) => ({ ...slot, squadNumber: i + 1 })) });
  return { home: shirts(pair.home), away: shirts(pair.away) };
};
const NO_LINEUP: LineupPair = { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } };

type Entry = readonly [type: string, payload?: Record<string, unknown>, voids?: string];
const at = (period: string, elapsed: number): GameTimeStamp => ({ period, elapsed });
const clock = (period: string, elapsed: number, running: boolean): Entry => ["football.clock", { at: at(period, elapsed), running }];
const whistle = (phase: string): Entry => ["football.period", { phase }];
const goal = (by: "H" | "A", more: Record<string, unknown> = {}): Entry => ["football.goal", { by, ...more }];
const card = (person: string, color: string): Entry => ["football.card", { by: person.slice(0, 1), color, person }];
const sub = (off: string, on: string): Entry => ["football.sub", { by: off.slice(0, 1), off, on }];
/** Takes back the nth entry of the list. */
const undo = (nth: number): Entry => ["core.void", {}, `e-${nth}`];

type Over = Partial<PadHostView> & { cfg?: FootballCfg; lineups?: LineupPair };
/** The pad after the start and these entries, each of which the engine took as a new one. Null: before the start. */
function viewOf(entries: readonly Entry[] | null, { cfg = LEAGUE, lineups = numbered(lineupsFor(cfg)), ...over }: Over = {}): PadHostView {
  const all: Entry[] = entries === null ? [] : [["core.start"], ...entries];
  const events: EventEnvelope[] = all.map(([type, payload = {}, voids], seq) => makeEnvelope(seq, { type, payload } as ModuleEvent, voids));
  return {
    cfg,
    state: foldMatch(football, cfg, lineups, events, { strictFromSeq: 0 }),
    summary: {},
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: { "H-p8": "Novak" },
    squads: initSquads(lineups),
    events,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: { home: "Westbrook FC", away: "Harbour Town" },
    ...over,
  };
}
const phaseOf = (view: PadHostView) => (view.state as FootballState).phase;
const specOf = (view: PadHostView, tell: TFn = t): PhoneBoardSpec => {
  const built = footballPhoneBoard(view, tell);
  expect(built, "a board to draw").not.toBeNull();
  return built!;
};
const boardOf = (view: PadHostView, tell: TFn = t) => specOf(view, tell).board as PhoneClockBoard;
const column = (view: PadHostView, side: "home" | "away") => boardOf(view).columns[side === "home" ? 0 : 1];
/** What the place under the digits says, whether this period's clock was started, what stands in for the time, and what the key says while it stands. */
const clockSays = (view: PadHostView) => {
  const { words, started, shown, button } = boardOf(view).clock;
  return [words, started, shown, button?.stopped];
};
/** The board as a phone this high draws it. */
const drawnAt = (view: PadHostView, height: number, tell: TFn = t): string =>
  renderToStaticMarkup(createElement(ClockBoard, { board: boardOf(view, tell), fit: fitClockBoard(height), clock: null, covered: false, off: ({ press }: PhoneBoardKey) => press === null, onPress: () => {}, result: null, t: tell }));
const smallIds = (view: PadHostView, side: "home" | "away") => column(view, side).small.map((key) => key?.id ?? null);
const keyOf = (view: PadHostView, id: string): PhoneBoardKey => {
  const key = boardKeys(specOf(view)).find((one) => one.id === id);
  expect(key, `${id} is on the board`).toBeDefined();
  return key!;
};
/** The sheet a key opens, pressed at this time. */
const sheetOf = (view: PadHostView, id: string, pressed?: GameTimeStamp): GuidedSheetSpec => {
  const { press } = keyOf(view, id);
  const sheet = press !== null && "sheet" in press ? specOf(view).sheets!(pressed)[press.sheet] : undefined;
  expect(sheet, `${id} opens a sheet the board has`).toBeDefined();
  return sheet!;
};
/** Answers it step by step, as the sheet does, and gives the entry. */
const answered = (sheet: GuidedSheetSpec, ...answers: string[]): Entry => {
  let state = initialSheetState();
  for (const [i, answer] of answers.entries()) {
    const next = answerStep(sheet, state, answer);
    expect(next.done, `${sheet.event} is answered after ${answers.length}`).toBe(i === answers.length - 1);
    if (next.done) return [next.event.type, next.event.payload as Record<string, unknown>];
    state = next.state;
  }
  throw new Error("no answer was given");
};

describe("the clock", () => {
  it("after the start: the first half, not started, both teams on 0, and Start; Pause while it runs, Resume after a pause", () => {
    expect(footballPhoneBoard(viewOf(null), t), "the start screen is there instead").toBeNull();
    const kickOff = viewOf([]);
    expect(clockSays(kickOff)).toEqual(["First half", false, null, "Start"]);
    expect(boardOf(kickOff).clock.button!.running).toBe("Pause");
    expect(SIDES.map((side) => [column(kickOff, side).name, column(kickOff, side).score, column(kickOff, side).main!.label])).toEqual([["Westbrook FC", "0", "Goal"], ["Harbour Town", "0", "Goal"]]);
    expect(specOf(kickOff)).toMatchObject({ undo: "line", result: null, question: null });
    const paused = viewOf([clock("H1", 0, true), clock("H1", 95, false)], { clockAt: at("H1", 95) });
    expect(clockSays(paused)).toEqual(["First half", true, null, "Resume"]);
  });

  it("reads time from the kick-off, with the added minutes of a period after its end; the floor is said as the minute of the last entry", () => {
    const { face, atFloor } = boardOf(viewOf([])).clock;
    expect([face(0), face(1421), face(2700), face(2830)]).toEqual(["0:00", "23:41", "45:00", "45+2:10"]);
    expect(atFloor(1421)).toBe("Can't go before the last event (24′). Undo it first, or the organiser can fix it.");
    const second = boardOf(viewOf([whistle("HT"), clock("H2", 0, true)], { clockAt: at("H2", 0) })).clock;
    expect([second.face(0), second.face(60), second.atFloor(60)]).toEqual(["45:00", "46:00", "Can't go before the last event (47′). Undo it first, or the organiser can fix it."]);
  });

  it("a team without a name is Home or Away, on its column and in the name of its keys", () => {
    const nameless = viewOf([], { entrantNames: { home: "", away: "Harbour Town" } });
    expect([column(nameless, "home").name, keyOf(nameless, "goal-home").says, keyOf(nameless, "sub-away").says]).toEqual(["Home", "Goal, Home", "Substitution, Harbour Town"]);
  });
});

describe("the break", () => {
  /** What was played before the whistle, the whistle, and what the board says then and once the next period is on. The lengths are the format's. */
  const BREAKS: readonly { cfg: FootballCfg; played: readonly Entry[]; marker: string; says: string; shown: string; next: string; period: string; before: readonly [period: string, words: string] }[] = [
    { cfg: LEAGUE, played: [], marker: "HT", says: "Half-time", shown: "45:00", next: "Second half", period: "H2", before: ["H1", "First half"] },
    { cfg: QUARTERS, played: [], marker: "QT", says: "Quarter-time", shown: "15:00", next: "Second quarter", period: "Q2", before: ["H1", "First quarter"] },
    { cfg: KNOCKOUT, played: [whistle("HT")], marker: "FT", says: "Full-time", shown: "90:00", next: "Extra time — first half", period: "ET_H1", before: ["H2", "Second half"] },
  ];

  it.each(BREAKS)("after $marker: its name and the time the clock starts from, until the clock starts", ({ cfg, played, marker, says, shown, next, period }) => {
    const over = [...played, whistle(marker)];
    const pause = viewOf(over, { cfg });
    expect(phaseOf(pause), "the engine is in the next period already").toBe(period);
    expect(clockSays(pause)).toEqual([says, false, shown, "Start"]);
    expect([keyOf(pause, "goal-home").press, keyOf(pause, "yellow-home").press, keyOf(pause, "sub-home").press].includes(null), "and every key is on").toBe(false);

    const on = [...over, clock(period, 0, true)];
    expect(clockSays(viewOf(on, { cfg, clockAt: at(period, 0) }))).toEqual([next, true, null, "Resume"]);
    expect(clockSays(viewOf([...on, undo(on.length)], { cfg })), "the start taken back").toEqual([says, false, shown, "Start"]);
  });

  it.each(BREAKS)("after $marker a goal ends it without a clock, an own goal too; taken back, the break is there again", ({ cfg, played, marker, says, shown, next }) => {
    const over = [...played, whistle(marker)];
    for (const one of [goal("A"), goal("H", { ownGoal: true })]) {
      const scored = [...over, one];
      expect(clockSays(viewOf(scored, { cfg }))).toEqual([next, false, null, "Start"]);
      expect(clockSays(viewOf([...scored, undo(scored.length)], { cfg }))).toEqual([says, false, shown, "Start"]);
    }
  });

  it.each(BREAKS)("after $marker nothing else ends it: a card, a substitution, a missed penalty, or a clock that stands", ({ cfg, played, marker, says, shown, period }) => {
    const others: Entry[] = [card("H-p2", "yellow"), sub("H-p3", "H-b1"), ["football.penalty", { by: "A", outcome: "saved" }], clock(period, 0, false)];
    for (const one of others) expect(clockSays(viewOf([...played, whistle(marker), one], { cfg })).slice(0, 2), one[0]).toEqual([says, false]);
    expect(clockSays(viewOf([...played, whistle(marker), ...others], { cfg })).slice(0, 2)).toEqual([says, false]);
    // Another screen set the clock of the next period and left it standing, so the pad has a time in the break too.
    const set = viewOf([...played, whistle(marker), clock(period, 30, false)], { cfg, clockAt: at(period, 30) });
    expect(clockSays(set)).toEqual([says, false, shown.replace(/00$/, "30"), "Start"]);
  });

  it.each(BREAKS)("after $marker given again: the clock of the next period was started before that, so it runs, and there is no break; that start taken back, there is", ({ cfg, played, marker, says, shown, next, period }) => {
    const on = [...played, whistle(marker), clock(period, 0, true)];
    const without = [...on, undo(on.length - 1)];
    expect(clockSays(viewOf(without, { cfg }))[0], "premise: between the two whistles it says why there is no clock").toBe(uiEn["pad.phone.clock.noClock"]);
    const again = [...without, whistle(marker)];
    expect(clockSays(viewOf(again, { cfg, clockAt: at(period, 720) }))).toEqual([next, true, null, "Resume"]);
    expect(clockSays(viewOf([...again, card("H-p2", "yellow")], { cfg, clockAt: at(period, 720) })), "a card changes nothing").toEqual([next, true, null, "Resume"]);
    expect(clockSays(viewOf([...again, undo(on.length)], { cfg })), "the start taken back").toEqual([says, false, shown, "Start"]);
  });

  it.each(BREAKS)("after $marker given again: a goal of the next period stands from before that, and there is no break; one without a time was not in it", ({ cfg, played, marker, says, shown, next, period }) => {
    // One for each team, so a cup match goes on after the second whistle too.
    const again = (time?: GameTimeStamp) => [...played, whistle(marker), ...(["A", "H"] as const).map((by) => goal(by, time && { at: time })), undo(played.length + 1), whistle(marker)];
    expect(clockSays(viewOf(again(at(period, 60)), { cfg }))).toEqual([next, false, null, "Start"]);
    expect(clockSays(viewOf(again(), { cfg }))).toEqual([says, false, shown, "Start"]);
  });

  it.each(BREAKS)("after $marker, what another device had recorded in the period before it and saved late does not end it, a goal or a Resume; without a time it does", ({ cfg, played, marker, says, shown, next, before: [period] }) => {
    const ended: Entry[] = [...played, clock(period, 0, true), ["football.period", { phase: marker, at: at(period, 890) }]];
    for (const late of [["football.goal", { by: "A", at: at(period, 890) }], clock(period, 890, true)] as Entry[]) {
      expect(clockSays(viewOf([...ended, late], { cfg })), late[0]).toEqual([says, false, shown, "Start"]);
    }
    expect(clockSays(viewOf([...ended, goal("A")], { cfg })), "of the period it was recorded in").toEqual([next, false, null, "Start"]);
  });

  it.each(BREAKS)("$marker taken back is the period before it again, on the clock it had", ({ cfg, played, marker, before: [period, words] }) => {
    const on = [...played, clock(period, 0, true), whistle(marker)];
    expect(clockSays(viewOf([...on, undo(on.length)], { cfg, clockAt: at(period, 905) }))).toEqual([words, true, null, "Resume"]);
  });

  it("a goal that is still held on this pad ends it as well", () => {
    const events = viewOf([whistle("HT")]).events;
    const held = viewOf([whistle("HT"), goal("H")]);
    expect(clockSays({ ...held, events, foldedEvents: held.events })).toEqual(["Second half", false, null, "Start"]);
  });
});

describe("a whistle taken back while an entry of the next period stands", () => {
  // The engine takes no time in the first half then, so there is no clock to start.
  const undone = (over: Over = {}) => viewOf([clock("H1", 0, true), whistle("HT"), ["football.goal", { by: "H", at: at("H2", 60) }], undo(2)], over);

  it("says why there is no clock and what brings it back, and not the name of the period; with that entry gone the clock is back", () => {
    expect(phaseOf(undone())).toBe("H1");
    expect(footballSkinV3(t).clock!(undone()), "premise: the pad has no clock").toBeNull();
    expect(clockSays(undone())).toEqual([uiEn["pad.phone.clock.noClock"], false, null, "Start"]);
    const cleared = viewOf([clock("H1", 0, true), whistle("HT"), ["football.goal", { by: "H", at: at("H2", 60) }], undo(2), undo(3)], { clockAt: at("H1", 2705) });
    expect(clockSays(cleared)).toEqual(["First half", true, null, "Resume"]);
  });
});

describe("its words on the narrowest phone, in four languages", () => {
  // At 320 (clock-board.tsx): beside the clock's key the words under the digits have two lines of 180 px. A column has 139 px inside, which is the
  // room of its note, and three small keys with 3 px between them and an edge of 1.5 px.
  const FONTS = join(process.cwd(), "assets/fonts");
  const geist = openFace(join(FONTS, "Geist-Regular.ttf"), "Geist");
  const barlow = openFace(join(FONTS, "BarlowCondensed-SemiBold.ttf"), "Barlow Condensed");
  const DICTS = [uiEn, uiEs, uiFr, uiNl];

  const linesOf = (words: string, size: number, room: number): string[] => {
    expect(minContentWidth(geist, words, size), words).toBeLessThanOrEqual(room);
    return words.split(" ").reduce<string[]>((so, word) => {
      const longer = `${so.at(-1)} ${word}`;
      return so.length > 0 && textWidth(geist, longer, size) <= room ? [...so.slice(0, -1), longer] : [...so, word];
    }, []);
  };

  it("why there is no clock is whole in two lines, and says who can help when the entry is another device's", () => {
    for (const { "pad.phone.clock.noClock": words } of DICTS) {
      expect(linesOf(words, 13, 180).length, words).toBeLessThanOrEqual(2);
      expect(words).toMatch(/organi[sz]/);
    }
  });

  it("the break before extra time is the end of normal time and not of the match, in two lines", () => {
    const before = viewOf([whistle("HT"), whistle("FT")], { cfg: KNOCKOUT });
    const said = DICTS.map((dict) => boardOf(before, say(dict)).clock.words);
    expect(said).toEqual(["Full-time", "Final del tiempo reglamentario", "Fin du temps réglementaire", "Einde reguliere speeltijd"]);
    for (const words of said) expect(linesOf(words, words.length > 12 ? 13 : 15, 180).length, words).toBeLessThanOrEqual(2);
  });

  it("why the clock cannot go back is in the two lines its sheet keeps for it, at any minute", () => {
    // clock-sheet.tsx: 15 px, with 14 px at each side. The minutes of the longest match there is, each with half an hour added.
    const minutes = ["1′", "45′", "45+2′", "90+30′", "105+30′", "120+30′"];
    for (const { "pad.phone.clock.atFloor": words } of DICTS) {
      for (const minute of minutes) expect(linesOf(words.replace("{minute}", minute), 15, 320 - 2 * 14).length, `${minute}: ${words}`).toBeLessThanOrEqual(2);
    }
  });

  it("the note of a team is whole", () => {
    for (const dict of DICTS) for (const note of [dict["pad.phone.noLineup"], dict["pad.football.phone.noSubs"]]) expect(textWidth(geist, note, 13), note).toBeLessThanOrEqual(139);
  });

  it("the word on Sub has 3 px of its key free at each side", () => {
    const free = DICTS.map((dict) => {
      const [, inside] = drawnAt(viewOf([]), 568, say(dict)).match(/data-key="sub-home"[^>]*>([\s\S]*?)<\/button>/)!;
      const [, classes, word] = inside!.match(/<span aria-hidden="true" class="([^"]*)">([^<]*)</)!;
      expect(word).toBe(dict["pad.football.phone.sub"]);
      const size = classes!.match(/max-width:\d+px\)\]:text-\[(\d+)px\]/);
      return ((139 - 2 * 3) / 3 - 2 * 1.5 - textWidth(barlow, word!, size === null ? 15 : Number(size[1]))) / 2;
    });
    expect(Math.min(...free), free.map((px) => px.toFixed(1)).join(" ")).toBeGreaterThanOrEqual(3);
  });

  it("two kinds of card and a sin bin that is over are whole on one line", () => {
    // clock-board.tsx, `mark`: 16 px; a card is 11 px wide, 4 px before its count, and 8 px are between two marks.
    const cfg = footballCfg({ sinBinMinutes: 10 });
    const entries: Entry[] = [card("H-p2", "yellow"), card("H-p3", "red"), ["football.sinbin.start", { by: "H", person: "H-p8", at: at("H1", 600) }]];
    for (const dict of DICTS) {
      const { marks } = boardOf(viewOf(entries, { cfg, clockAt: at("H1", 1200) }), say(dict)).columns[0];
      expect(marks.map(({ look }) => look)).toEqual(["caution", "dismissal", "plain"]);
      const wide = marks.reduce((sum, { look, text }) => sum + (look === "plain" ? 0 : 11 + 4) + textWidth(barlow, text, 16), 2 * 8);
      expect(wide, marks.at(-1)!.text).toBeLessThanOrEqual(139);
    }
  });
});

describe("the end of the period", () => {
  it("is in its place from the start, off until something was recorded, and off again when that is taken back", () => {
    const end = (entries: Entry[]) => {
      const { label, press } = keyOf(viewOf(entries), "period-end");
      return [label, press];
    };
    const ON = { sheet: "period-end:HT" };
    expect(end([])).toEqual(["Half-time", null]);
    for (const one of [clock("H1", 0, true), goal("H"), card("H-p2", "yellow")]) expect(end([one]), one[0]).toEqual(["Half-time", ON]);
    expect(end([goal("H"), undo(1)])).toEqual(["Half-time", null]);
  });

  /** Whistle by whistle with the board's own sheet, level all the way, until the board has no such key: what the key said each time. */
  function whistles(cfg: FootballCfg): { said: string[]; last: PadHostView } {
    const played: Entry[] = [goal("H"), goal("A")];
    const said: string[] = [];
    for (;;) {
      const view = viewOf(played, { cfg });
      const end = boardKeys(specOf(view)).find(({ id }) => id === "period-end");
      if (end === undefined) return { said, last: view };
      said.push(end.label);
      played.push(answered(sheetOf(view, "period-end"), "yes"));
      expect(said.length, "it ends").toBeLessThan(9);
    }
  }

  it("names the one whistle that comes next, in every format, and the engine takes each", () => {
    const HALVES = ["Half-time", "Full-time"];
    const FOUR = ["Quarter-time", "Half-time", "Three-quarter-time", "Full-time"];
    const EXTRA = ["Extra time — half-time", "End of extra time"];
    let checked = 0;
    for (const { variant, cfg } of shippedVariantCfgs()) {
      const league = variant === "mini-soccer" ? FOUR : HALVES;
      const { said, last } = whistles(cfg);
      expect(said, variant).toEqual(league);
      expect(resolvePhase(last), variant).toBe("post");
      const cup = whistles(footballCfg({ ...cfg, extraTime: { enabled: true, halfMinutes: 5 }, shootout: true }));
      expect(cup.said, `${variant}, extra time`).toEqual([...league, ...EXTRA]);
      expect(phaseOf(cup.last), variant).toBe("SHOOTOUT");
      checked += said.length + cup.said.length;
    }
    console.info(`[football-phone] whistles checked: ${checked}`);
    expect(checked, "five formats of halves and one of quarters, each with extra time too").toBe(5 * (2 + 4) + (4 + 6));
  });

  it("carries the time of the press and the added minutes, whatever the time is at the confirm", () => {
    const view = viewOf([clock("H1", 0, true)], { clockAt: at("H1", 2900) });
    expect(answered(sheetOf(view, "period-end", at("H1", 2830)), "yes")).toEqual(["football.period", { phase: "HT", at: at("H1", 2830), addedMinutes: 2 }]);
  });
});

describe("the marks of a team", () => {
  const marks = (view: PadHostView, side: "home" | "away" = "home") => column(view, side).marks;

  it("one card for each colour, with how many; a second yellow is a red, and the first one stays a yellow", () => {
    expect(marks(viewOf([]))).toEqual([]);
    const two = viewOf([card("H-p2", "yellow"), card("H-p3", "yellow")]);
    expect(marks(two)).toEqual([{ look: "caution", text: "2", says: "Yellow card, 2" }]);
    expect(marks(two, "away"), "the other team has none").toEqual([]);
    const off = viewOf([card("H-p2", "yellow"), card("H-p3", "yellow"), card("H-p2", "second_yellow"), card("H-p4", "red")]);
    expect(marks(off)).toEqual([{ look: "caution", text: "2", says: "Yellow card, 2" }, { look: "dismissal", text: "2", says: "Red card, 2" }]);
    expect(marks(viewOf([card("H-p2", "yellow"), undo(1)]))).toEqual([]);
  });

  const BINS = footballCfg({ sinBinMinutes: 10 });
  const bin = (time: GameTimeStamp, person?: string): Entry => ["football.sinbin.start", { by: "H", ...(person === undefined ? {} : { person }), at: time }];
  const binAt = (entries: Entry[], now?: GameTimeStamp) => marks(viewOf(entries, { cfg: BINS, clockAt: now }));

  it("a sin bin is the player's shirt, and says when it is over: at its last second and not before", () => {
    const entries = [bin(at("H1", 600), "H-p8")];
    expect((viewOf(entries, { cfg: BINS }).state as FootballState).squads.home.sinBin?.[0]?.expiresAt, "ten minutes").toEqual(at("H1", 1200));
    expect(binAt(entries, at("H1", 1199))).toEqual([{ look: "plain", text: "#8", says: "Sin bin, #8 Novak" }]);
    expect(binAt(entries, at("H1", 1200))).toEqual([{ look: "plain", text: "#8 · bin over", says: "Sin bin, #8 Novak, bin over" }]);
    expect(binAt(entries)[0]!.text, "without a clock nobody can say").toBe("#8");
    // An end in a period this format does not have, as after a change of the format: later than any the clock is in, and no reason to draw nothing.
    const view = viewOf(entries, { cfg: BINS, clockAt: at("H1", 1200) });
    const state = structuredClone(view.state) as { squads: { home: { sinBin: { expiresAt: GameTimeStamp }[] } } };
    state.squads.home.sinBin[0]!.expiresAt = at("Q3", 10);
    expect(marks({ ...view, state })[0]!.text).toBe("#8");
  });

  it("goes on in the next half: ten minutes from 41:00 end six minutes into it", () => {
    const entries = [bin(at("H1", 2460), "H-p8"), whistle("HT"), clock("H2", 0, true)];
    expect(binAt(entries, at("H2", 359))[0]!.text).toBe("#8");
    expect(binAt(entries, at("H2", 360))[0]!.text).toBe("#8 · bin over");
  });

  it("a player without a shirt number is there by name, and nobody named as a sin bin", () => {
    const view = viewOf([bin(at("H1", 600), "H-p8"), bin(at("H1", 600))], { cfg: BINS, lineups: lineupsFor(BINS) });
    expect(marks(view)).toEqual([{ look: "plain", text: "Novak", says: "Sin bin, Novak" }, { look: "plain", text: "Sin bin", says: "Sin bin" }]);
  });
});

describe("the small keys", () => {
  it("yellow, red and Sub in that order, with the team in what is read out", () => {
    const view = viewOf([]);
    expect(SIDES.map((side) => smallIds(view, side))).toEqual([["yellow-home", "red-home", "sub-home"], ["yellow-away", "red-away", "sub-away"]]);
    expect(column(view, "away").small.map((key) => [key!.label, key!.says, key!.mark ?? key!.glyph])).toEqual([
      ["Yellow card", "Yellow card, Harbour Town", "caution"], ["Red card", "Red card, Harbour Town", "dismissal"], ["Sub", "Substitution, Harbour Town", "swap"],
    ]);
    expect(SIDES.map((side) => column(view, side).note), "nothing to say, and the row for it is there").toEqual(["", ""]);
    expect(specOf(view).hidden ?? []).toEqual([]);
  });

  it("a team without a line-up: the two cards share the row, both on, it says so, and Sub is nowhere; the other team has all three", () => {
    const view = viewOf([], { lineups: { ...numbered(lineupsFor(LEAGUE)), home: NO_LINEUP.home } });
    expect([smallIds(view, "home"), smallIds(view, "away")]).toEqual([["yellow-home", "red-home"], ["yellow-away", "red-away", "sub-away"]]);
    expect([column(view, "home").note, column(view, "away").note]).toEqual(["No lineup submitted.", ""]);
    expect(specOf(view).hidden).toEqual(["sub-home", "football.sub"]);
    for (const [id, color] of [["yellow-home", "yellow"], ["red-home", "red"]] as const) {
      const entry = answered(sheetOf(view, id), "dissent");
      expect(entry).toEqual(["football.card", { by: "H", color, reason: "dissent" }]);
      expect((viewOf([entry], { lineups: { ...lineupsFor(LEAGUE), home: NO_LINEUP.home } }).state as FootballState).cards).toHaveLength(1);
    }
  });

  it("no substitution left: it says so and Sub's place stays empty; taken back, or in extra time that allows one more, Sub is there again", () => {
    const one = footballCfg({ maxSubs: 1, extraTime: { enabled: true, halfMinutes: 15 }, extraTimeSubs: { subs: 1, windows: 1 } });
    const said = (entries: Entry[]) => {
      const view = viewOf(entries, { cfg: one });
      return [smallIds(view, "home"), column(view, "home").note, specOf(view).hidden ?? []];
    };
    const LEFT = [["yellow-home", "red-home", "sub-home"], "", []];
    const NONE = [["yellow-home", "red-home", null], "No subs left", ["sub-home", "football.sub"]];
    const used = sub("H-p3", "H-b1");
    expect(said([])).toEqual(LEFT);
    expect(said([used])).toEqual(NONE);
    expect(column(viewOf([used], { cfg: one }), "away").note, "the other team has its own").toBe("");
    expect(said([used, undo(1)])).toEqual(LEFT);
    expect(said([used, whistle("HT")])).toEqual(NONE);
    expect(said([used, whistle("HT"), whistle("FT")])).toEqual(LEFT);
    expect(said([used, whistle("HT"), whistle("FT"), sub("H-p4", "H-b2")])).toEqual(NONE);
  });

  it("nobody left on the bench is no substitution left; a sheet with no bench at all has none to begin with", () => {
    const bare = (pair: LineupPair): LineupPair => ({ ...pair, home: { ...pair.home, slots: pair.home.slots.filter(({ slot }) => slot === "starting") } });
    for (const view of [viewOf([sub("H-p3", "H-b1"), sub("H-p4", "H-b2")]), viewOf([], { lineups: bare(lineupsFor(LEAGUE)) })]) {
      expect([smallIds(view, "home"), column(view, "home").note]).toEqual([["yellow-home", "red-home", null], "No subs left"]);
    }
  });

  // Two phones of 320 px, one of 360 and 375 in a browser, and a common one in a browser and on its own.
  const SCREENS = [[320, 568], [320, 900], [375, 553], [360, 640], [390, 664], [390, 844]] as const;
  /** By screen and by team: how high Goal is, and how far Goal and the keys under it stand from the foot of the column, which never moves. What the board
   *  draws is read off its markup; the room for Goal is the layout's own (`roomForGoal`, with the row that is not there added back). */
  const placesOf = (view: PadHostView) =>
    SCREENS.flatMap(([width, height]) => {
      const parts = columnParts(fitClockBoard(height));
      const html = drawnAt(view, height);
      const least = Number(html.match(/min-height:(\d+)px"><div role="group"/)![1]);
      const goal = Math.max(GOAL_MIN, Math.min(0.41 * width, 176, roomForGoal(height) + columnMin(parts, { small: true, note: true }) - least));
      return html.split('data-role="phone-column"').slice(1).map((own, i) => {
        const under = [["phone-small", parts.small], ["phone-note", parts.note]].flatMap(([role, px]) => (own.includes(`data-role="${role}"`) ? [parts.gap + Number(px)] : []));
        return { screen: `${width}x${height}`, side: SIDES[i], goal, goalFrom: parts.bottom + under.reduce((a, b) => a + b, 0), smallFrom: parts.bottom + under.slice(1).reduce((a, b) => a + b, 0) };
      });
    });

  it("no key moves and none changes its height when the last substitution is used, taken back, or allowed again: on neither side", () => {
    const one = footballCfg({ maxSubs: 1, extraTime: { enabled: true, halfMinutes: 15 }, extraTimeSubs: { subs: 1, windows: 1 } });
    const windows = footballCfg({ rollingSubs: true, subWindows: 1 });
    const used = sub("H-p3", "H-b1");
    const early: Entry = ["football.sub", { by: "A", off: "A-p3", on: "A-b1", at: at("H1", 600) }];
    const matches: readonly { cfg: FootballCfg; states: readonly (readonly [notes: readonly string[], entries: readonly Entry[], now?: GameTimeStamp])[] }[] = [
      { cfg: one, states: [
        [["No subs left", ""], [used]], [["", ""], [used, undo(1)]], [["", "No subs left"], [sub("A-p3", "A-b1")]], [["No subs left", ""], [used, whistle("HT")]],
        [["", ""], [used, whistle("HT"), whistle("FT")]], [["No subs left", ""], [used, whistle("HT"), whistle("FT"), sub("H-p4", "H-b2")]],
      ] },
      // No cap, and nobody left on the bench.
      { cfg: LEAGUE, states: [[["No subs left", ""], [used, sub("H-p4", "H-b2")]]] },
      // One stop to change players: over two minutes later it is another one, and nobody has touched the pad.
      { cfg: windows, states: [[["", ""], [early], at("H1", 660)], [["", "No subs left"], [early], at("H1", 800)]] },
    ];
    let checked = 0;
    for (const { cfg, states } of matches) {
      const start = placesOf(viewOf([], { cfg }));
      expect(start.map(({ side }) => side)).toEqual(SCREENS.flatMap(() => ["home", "away"]));
      for (const [notes, entries, clockAt] of states) {
        const view = viewOf(entries, { cfg, clockAt });
        expect(SIDES.map((side) => column(view, side).note ?? ""), "premise").toEqual(notes);
        expect(placesOf(view), notes.join(" / ")).toEqual(start);
        checked += start.length;
      }
    }
    console.info(`[football-phone] places compared: ${checked}`);
    expect(checked).toBe(9 * 6 * 2);
  });

  it("that row costs Goal some of its height on a short screen, so a match where substitutions cannot run out has none; the other team's note brings it", () => {
    const goals = (view: PadHostView) => Object.fromEntries(placesOf(view).map(({ screen, goal }) => [screen, Math.round(goal)]));
    // 41% of the width, or what the screen has left: the design's sizes, added up by hand.
    const WITH = { "320x568": 131, "320x900": 131, "375x553": 143, "360x640": 114, "390x664": 138, "390x844": 160 };
    const WITHOUT = { "320x568": 131, "320x900": 131, "375x553": 154, "360x640": 136, "390x664": 160, "390x844": 160 };
    const rolling = footballCfg({ rollingSubs: true });
    expect(goals(viewOf([]))).toEqual(WITH);
    expect(goals(viewOf([], { cfg: rolling }))).toEqual(WITHOUT);
    expect(goals(viewOf([sub("H-p3", "H-b1"), sub("H-p4", "H-b2"), sub("H-p5", "H-p3")], { cfg: rolling })), "who was taken off comes back").toEqual(WITHOUT);
    expect(goals(viewOf([], { cfg: footballCfg({ rollingSubs: true, subWindows: 3 }) })), "the stops are counted all the same").toEqual(WITH);
    expect(goals(viewOf([], { cfg: rolling, lineups: { ...lineupsFor(rolling), home: NO_LINEUP.home } }))).toEqual(WITH);
  });

  it("below the level that records cards there are none, for either team, and nothing to explain", () => {
    for (const band of [0, 1] as const) {
      const view = viewOf([], { band });
      expect(SIDES.map((side) => [column(view, side).small, column(view, side).note]), `band ${band}`).toEqual([[[], null], [[], null]]);
    }
  });
});

describe("a card", () => {
  it("asks for the player, on the pitch, then on the bench, then in the sin bin; the entry is that team's, at the time of the press", () => {
    const cfg = footballCfg({ sinBinMinutes: 10 });
    const binned: Entry = ["football.sinbin.start", { by: "A", person: "A-p7" }];
    const view = viewOf([binned], { cfg });
    const step = sheetOf(view, "red-away").steps[0]!;
    if (step.kind !== "person") throw new Error("not a list of people");
    expect(step.groups!.map(({ heading, ids }) => [heading, ids.length, ids[0]])).toEqual([[undefined, 10, "A-p1"], ["Bench", 2, "A-b1"], ["Sin bin", 1, "A-p7"]]);
    expect(step.candidateMeta!["A-p1"]!.lead, "by his shirt").toBe("1");
    const entry = answered(sheetOf(view, "red-away", at("H1", 65)), "A-b1");
    expect(entry).toEqual(["football.card", { by: "A", color: "red", person: "A-b1", at: at("H1", 65) }]);
    expect((viewOf([binned, entry], { cfg }).state as FootballState).cards).toHaveLength(1);
  });

  it("a yellow for somebody who has one is his second, and his row says so; who was sent off is not in the list", () => {
    const booked = [card("H-p2", "yellow"), card("H-p4", "red")];
    const sheet = sheetOf(viewOf(booked), "yellow-home");
    const step = sheet.steps[0]!;
    if (step.kind !== "person") throw new Error("not a list of people");
    expect([step.candidateMeta!["H-p2"]!.tag, step.candidateMeta!["H-p3"]!.tag]).toEqual(["Second yellow", undefined]);
    expect(step.groups!.flatMap(({ ids }) => ids)).not.toContain("H-p4");
    const [fresh, second] = [answered(sheet, "H-p3"), answered(sheet, "H-p2")];
    expect([fresh[1]!.color, second[1]!.color]).toEqual(["yellow", "second_yellow"]);
    expect((viewOf([...booked, second]).state as FootballState).squads.home.sentOff).toEqual(["H-p4", "H-p2"]);
    expect(viewOf([...booked, fresh]), "and the engine takes the other one").toBeDefined();
  });

  it("without a name: Don't know under the list, and the entry has none; a yellow stays a yellow though somebody is on one, and nobody is sent off", () => {
    const booked = [card("H-p2", "yellow")];
    for (const [id, color, look] of [["yellow-home", "yellow", "caution"], ["red-home", "red", "dismissal"]] as const) {
      const sheet = sheetOf(viewOf(booked), id, at("H1", 65));
      expect(sheet.steps[0]).toMatchObject({ kind: "person", optional: true, noneLabel: "pad.phone.ask.dontKnow" });
      const entry = answered(sheet, "");
      expect(entry).toEqual(["football.card", { by: "H", color, at: at("H1", 65) }]);
      const after = viewOf([...booked, entry]);
      const { cards, squads } = after.state as FootballState;
      expect([cards.length, cards[1]!.color, cards[1]!.person, squads.home.sentOff]).toEqual([2, color, undefined, []]);
      expect(column(after, "home").marks.find((mark) => mark.look === look)!.text).toBe(color === "yellow" ? "2" : "1");
    }
  });

  it("with everybody sent off there is nobody to ask for, so no sheet; the other team has its own", () => {
    const { home, away } = numbered(lineupsFor(LEAGUE));
    const alone = viewOf([card("H-p1", "red")], { lineups: { home: { ...home, slots: home.slots.slice(0, 1) }, away } });
    expect(Object.keys(specOf(alone).sheets!(undefined)).filter((key) => key.startsWith("card:"))).toEqual(["card:away:yellow", "card:away:red"]);
  });
});

describe("nothing is lost and nothing is twice", () => {
  /** The tile and the entry that a key with a sheet of its own takes the place of. From the design, not from what the key says it `covers`. */
  const standsFor = (id: string): string[] => (id === "period-end" ? ["period", "football.period"] : /^(yellow|red)-/.test(id) ? [id.replace(/^\w+/, "card"), "football.card"] : []);

  /** Every period of this format, and its end: level all the way to the last whistle, then two kicks where there are any. */
  function matches(cfg: FootballCfg, lineups: LineupPair): PadHostView[] {
    const people = lineups.home.slots.length > 0;
    const views = [viewOf(null, { cfg, lineups }), viewOf([], { cfg, lineups })];
    const played: Entry[] = [goal("H"), goal("A"), ...(people ? [card("H-p2", "yellow"), sub("H-p3", "H-b1")] : [])];
    for (let i = 0; i < 9; i++) {
      const view = viewOf(played, { cfg, lineups });
      views.push(view);
      const end = resolvePhase(view) === "live" ? boardKeys(specOf(view)).find(({ id }) => id === "period-end") : undefined;
      if (end === undefined) break;
      played.push(answered(sheetOf(view, "period-end"), "yes"));
    }
    if (phaseOf(views.at(-1)!) === "SHOOTOUT") views.push(viewOf([...played, ["football.shootout.kick", { by: "H", scored: true }]], { cfg, lineups }));
    return views;
  }

  it("every tile and every engine action is a key, is stood for by one, or is in More, once; only a Sub that cannot be is hidden", () => {
    const formats = [
      ...shippedVariantCfgs().flatMap(({ variant, cfg }) => [
        { name: variant, cfg },
        { name: `${variant}, one sub, extra time and kicks`, cfg: footballCfg({ ...cfg, rollingSubs: false, maxSubs: 1, sinBinMinutes: 10, extraTime: { enabled: true, halfMinutes: 5 }, shootout: true }) },
      ]),
    ];
    const seen = { placed: 0, hidden: 0, phases: new Set<string>(), views: 0 };
    for (const { name, cfg } of formats) {
      const padSpec = football.padSpec!(cfg);
      for (const lineups of [numbered(lineupsFor(cfg)), NO_LINEUP]) {
        for (const match of matches(cfg, lineups)) {
          const phase = resolvePhase(match);
          seen.phases.add(phaseOf(match));
          if (phase === "pre") {
            expect(footballPhoneBoard(match, t)).toBeNull();
            continue;
          }
          for (const band of BANDS) {
            const view: PadHostView = { ...match, band };
            const where = `${name}, ${lineups === NO_LINEUP ? "no line-up" : "line-ups"}, ${phaseOf(view)}, band ${band}`;
            const [sheets, slots] = [buildSheets(view, t), [...buildSwap(view, t), ...buildRetirementSlots(view, t)]];
            const tiles = filterTilesByBand(buildTiles(view), sheets, slots, padSpec.fidelity, band);
            const dedicated = claimPadClockDedicated(dedicatedEventTypes(tiles, sheets, slots, buildScorebug(view, t)), footballSkinV3(t), padSpec.fidelity);
            const actions = moreActions(padSpec, { state: view.state, summary: {}, phase, band }, dedicated, new Set(refusedEventTypes(view))).map(({ type }) => type);

            const spec = specOf(view);
            const hidden = new Set(spec.hidden ?? []);
            const covered = coveredBy(spec);
            const drawn = tilesForPhase(tiles, phase);
            const placed = placeKeys(spec.rows, drawn, covered);
            const inMore = [...placed.more.map(({ id }) => id), ...actions.filter((type) => !covered.has(type))];
            const inRows = placed.rows.flatMap(({ keys }) => keys.flatMap((key) => (key.kind === "tile" ? [key.tile.id] : [])));
            const pressed = boardKeys(spec).flatMap(({ press }) => (press !== null && "tile" in press ? [press.tile] : []));
            const named = [...new Set(boardKeys(spec).flatMap(({ id }) => standsFor(id)))];

            for (const id of [...drawn.filter(({ action }) => !("sheet" in action && action.sheet === MORE_SHEET_KEY)).map((tile) => tile.id), ...actions]) {
              const times = [inMore, inRows, pressed, named].flat().filter((one) => one === id).length;
              if (hidden.has(id)) {
                expect(times, `${where}: ${id} is hidden and somewhere as well`).toBe(0);
                const side = id.endsWith("home") ? 0 : 1;
                expect(id, where).toMatch(/^sub-(home|away)$/);
                expect((spec.board as PhoneClockBoard).columns[side]!.note, `${where}: ${id}`).toMatch(/^(No lineup submitted\.|No subs left)$/);
                seen.hidden++;
              } else {
                expect(times, `${where}: ${id}`).toBe(1);
                seen.placed++;
              }
            }
            // The other way round: a key that presses a tile has it, and one that opens a sheet has that.
            for (const key of boardKeys(spec)) {
              if (key.press === null) continue;
              if ("tile" in key.press) expect(drawn.map(({ id }) => id), `${where}: ${key.id}`).toContain(key.press.tile);
              else if ("sheet" in key.press) expect(standsFor(key.id), `${where}: ${key.id}`).toContain(spec.sheets!(undefined)[key.press.sheet]?.event);
              else throw new Error(`${key.id} presses something this test does not know`);
            }
            seen.views++;
          }
        }
      }
    }
    console.info(`[football-phone] boards: ${seen.views}; placed once: ${seen.placed}; hidden: ${seen.hidden}; phases: ${[...seen.phases].join(" ")}`);
    expect(seen.placed).toBeGreaterThan(0);
    expect(seen.hidden).toBeGreaterThan(0);
    expect([...seen.phases].sort()).toEqual(["ET_H1", "ET_H2", "H1", "H2", "Q2", "Q3", "Q4", "SHOOTOUT", "done", "pre"]);
  });
});

describe("the end of the match", () => {
  const played = [goal("H"), whistle("HT"), whistle("FT")];
  const ending = (view: PadHostView) => {
    const { board, rows, result, sheets } = specOf(view);
    const { clock: face, columns } = board as PhoneClockBoard;
    return { result, rows, words: face.words, button: face.button, shown: face.shown, scores: columns.map(({ score }) => score), keys: columns.map(({ main, small, note }) => [main, small, note]), sheets: Object.keys(sheets?.(undefined) ?? {}) };
  };
  const NO_KEYS = { rows: [], button: null, keys: [[null, [], null], [null, [], null]], sheets: [] };

  it("who won, by the score, the time it stopped at, and no key; the whistle taken back, the match goes on", () => {
    expect(ending(viewOf(played))).toEqual({ ...NO_KEYS, result: "Westbrook FC won", words: "Match over", shown: "45:00", scores: ["1", "0"] });
    const timed = viewOf([goal("H"), whistle("HT"), clock("H2", 0, true), ["football.period", { phase: "FT", at: at("H2", 2880), addedMinutes: 3 }]]);
    expect(ending(timed).shown).toBe("90+3:00");
    const half = viewOf([goal("H"), clock("H1", 0, true), ["football.period", { phase: "HT", at: at("H1", 2830), addedMinutes: 2 }], whistle("FT")]);
    expect(ending(half).shown, "no clock in the second half: not the time of the first one").toBe("45:00");
    const back = specOf(viewOf([...played, undo(3)]));
    expect([back.result, back.rows.length]).toEqual([null, 1]);
  });

  it("abandoned: what the organiser has to do, the time it stopped at, and no key", () => {
    const view = viewOf([goal("A"), clock("H1", 0, true), clock("H1", 1421, false), ["core.abandon", { reason: "weather" }]]);
    expect(ending(view)).toEqual({
      ...NO_KEYS, words: "Abandoned", shown: "23:41", scores: ["0", "1"],
      result: "This match was abandoned. To decide it, settle the match. If it is being replayed, void the abandon first.",
    });
  });
});
