// Ice hockey's board on the phone pad: a clock that counts down, the intermissions, the penalties in each team's column, the strength, and which keys
// are there. The entries are folded by the engine (`_ice-phone.ts`). What the board should say is typed from the phone pad's hockey design (sections
// 5 to 7) and the rulebook (IIHF 16 to 23: a minor 2 minutes, a double minor 4, a major 5, a misconduct 10 with a substitute on the ice; five skaters
// a side and never fewer than three, three in overtime, where a penalty gives the other team one more).
//
// Ice hockey only, because these are its facts. The builder is field hockey's too, and is held in `hockey-phone.test.ts`.
import { join } from "node:path";
import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { icehockeyPadRules } from "@seazn/engine/pad";
import { minContentWidth, openFace, textWidth } from "@/components/public-site/__tests__/font-advance";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import publicEn from "@/dictionaries/en/public.json";
import publicEs from "@/dictionaries/es/public.json";
import publicFr from "@/dictionaries/fr/public.json";
import publicNl from "@/dictionaries/nl/public.json";
import type { Dict } from "@/lib/i18n-constants";
import { formatLineOf } from "@/server/engine-db/rules-version";
import { claimPadClockDedicated, dedicatedEventTypes, filterTilesByBand, moreActions } from "../../pad-host";
import { ClockBoard } from "../../phone/clock-board";
import { fitClockBoard } from "../../phone/fit-clock-board";
import { boardKeys, coveredBy, placeKeys } from "../../phone/place-keys";
import { withSideWords } from "../../side-words";
import { tilesForPhase } from "../../tile-grid";
import { MORE_SHEET_KEY } from "../../types";
import { icehockey, periodCfg, shippedVariantCfgs } from "../../__tests__/_period-fold";
import { icehockeyPhoneFacts } from "../icehockey-phone";
import { resolvePhase, type Side } from "../period-shared";
import { IIHF, KNOCKOUT, MODULE, Phone, RECREATIONAL, RUNNING, START, TEAMS, TO_OVERTIME, at, clock, goal, id, keysOf, no, penalty, skinOf, spokenIn, t, undo, whistle, without, type Entry, type Match } from "./_ice-phone";

const LANGUAGES = { en: uiEn, es: uiEs, fr: uiFr, nl: uiNl } as const;
/** The first period with its clock, up to and with the whistle. */
const FIRST_PERIOD: readonly Entry[] = [...RUNNING, clock(false, at("P1", 1200)), whistle("P2", at("P1", 1200))];
/** The clock of the first period has run for so long. */
const after = (seconds: number, entries: readonly Entry[] = [], match?: Match) => new Phone([...RUNNING, ...entries], match).wait(seconds);

// ---------------------------------------------------------------------------
// The clock
// ---------------------------------------------------------------------------

describe("the clock", () => {
  it("counts down from 20:00, stands at 0:00, and the entries go on in seconds played", () => {
    expect(new Phone([START]).face).toEqual({ digits: "20:00", words: "1st period", key: "Start" });
    for (const [seconds, digits] of [[1, "19:59"], [1199, "0:01"], [1200, "0:00"], [1290, "0:00"]] as const) {
      expect(after(seconds).face, `${seconds} seconds played`).toEqual({ digits, words: "1st period", key: "Pause" });
    }
    const late = after(1290).press("goal-home");
    expect(late.entry).toEqual({ by: "H", at: at("P1", 1290) });
    expect(late.board.board.clock.countsDownFrom).toBe(1200);
  });

  it("stopped it says Resume, and why it cannot go back past the last entry", () => {
    const stopped = new Phone([...RUNNING, clock(false, at("P1", 65))]);
    expect(stopped.face).toEqual({ digits: "18:55", words: "1st period", key: "Resume" });
    expect(stopped.board.board.clock.atFloor(300)).toBe("Can't show more time left than at the last event (15:00).");
  });
});

describe("the breaks", () => {
  it("keep the digits at the next period's full time, with the word of the break under them, and the wide key starts it", () => {
    expect(new Phone(FIRST_PERIOD).face).toEqual({ digits: "20:00", words: "Intermission", key: "Start 2nd period" });
    expect(new Phone(FIRST_PERIOD).playOn("P3").face).toEqual({ digits: "20:00", words: "Intermission", key: "Start 3rd period" });
    expect(new Phone(TO_OVERTIME).face).toEqual({ digits: "5:00", words: "Overtime", key: "Start overtime" });
    expect(new Phone(TO_OVERTIME, { cfg: KNOCKOUT }).face).toEqual({ digits: "10:00", words: "Overtime", key: "Start overtime" });
    expect(new Phone(FIRST_PERIOD).board.board.clock.shown, "no word takes the digits' place").toBeNull();
  });

  it("end when the clock starts, or with a goal where nobody uses it", () => {
    expect(new Phone([...FIRST_PERIOD, clock(true, at("P2", 0))]).face).toEqual({ digits: "20:00", words: "2nd period", key: "Pause" });
    expect(new Phone([...TO_OVERTIME, clock(true, at("OT", 0))]).wait(30).face, "sudden death").toEqual({ digits: "4:30", words: "Next goal wins", key: "Pause" });
    const playedOut = periodCfg(MODULE, { overtime: { kind: "periods", count: 1, minutes: 5 } });
    expect(new Phone([...TO_OVERTIME, clock(true, at("OT", 0))], { cfg: playedOut }).wait(30).face, "a goal does not end it").toEqual({ digits: "4:30", words: "Overtime", key: "Pause" });
    const noClock = [START, whistle("P2")];
    expect(new Phone(noClock).face).toEqual({ digits: "20:00", words: "Intermission", key: "Start 2nd period" });
    expect(new Phone([...noClock, goal("H")]).face).toEqual({ digits: "20:00", words: "2nd period", key: "Start" });
    expect(new Phone([...noClock, goal("H"), undo(2)]).face, "the goal taken back").toEqual({ digits: "20:00", words: "Intermission", key: "Start 2nd period" });
  });

  it("a penalty shows the time it has left there, and one given in it starts with the next period", () => {
    const late = new Phone([...RUNNING, penalty("away", "minor", 5, at("P1", 1140)), whistle("P2", at("P1", 1200))]);
    expect([late.marks("away"), late.strength]).toEqual([["2 min #5 1:00"], "5 v 4"]);
    const given = new Phone(FIRST_PERIOD).press("card-away").pick("Minor · 2 min");
    expect([given.entry.at, given.marks("away")]).toEqual([at("P2", 0), ["2 min 2:00"]]);
  });

  // An overtime of more than one period has none of the names above: its token stands, which is what the scoreboard has.
  it("an overtime of two periods: Overtime before the first, Intermission before the second", () => {
    const cfg = periodCfg(MODULE, { overtime: { kind: "periods", count: 2, minutes: 10 } });
    const first = new Phone(TO_OVERTIME, { cfg });
    expect(first.face).toEqual({ digits: "10:00", words: "Overtime", key: "Start OT1" });
    expect(first.playOn("OT2").face).toEqual({ digits: "10:00", words: "Intermission", key: "Start OT2" });
  });

  it("are said in each language, and the key's words fit on a short phone", () => {
    // 118 px wide, less 8 at each side, the 18 of its picture and the 8 beside that. Its lines stand on each other without a gap.
    const room = 118 - 2 * 8 - 18 - 8;
    const type = openFace(join(process.cwd(), "assets/fonts/BarlowCondensed-Bold.ttf"), "Barlow Condensed");
    const fit = fitClockBoard(568);
    expect(fit.buttonBeside, "premise: beside the clock, not under it").toBe(true);
    const said: Record<string, (string | undefined)[]> = {};
    let checked = 0;
    for (const [language, dictionary] of Object.entries(LANGUAGES)) {
      const words = spokenIn(dictionary);
      const breaks = [new Phone(FIRST_PERIOD, { t: words }), new Phone(FIRST_PERIOD, { t: words }).playOn("P3"), new Phone(TO_OVERTIME, { t: words })];
      said[language] = breaks.flatMap((one, i) => (i === 1 ? [] : [one.face.words, one.face.key]));
      for (const one of breaks) {
        const { board } = one.board;
        const still = { running: false, onToggle: () => {}, read: () => ({ elapsed: 0, floor: 0 }), onCorrect: () => {} };
        const html = renderToStaticMarkup(createElement(ClockBoard, { board, fit, clock: still, covered: false, result: null, off: () => false, onPress: () => {}, t: words }));
        const key = /<button[^>]*data-role="phone-clock-toggle"[^>]*>/.exec(html)![0];
        const [, exact, height] = /(?:text-lg|text-\[(\d+)px\]).*height:(\d+)px/.exec(key)!;
        const size = exact === undefined ? 18 : Number(exact);
        const label = one.face.key!;
        expect(minContentWidth(type, label, size), `${label}: its longest word`).toBeLessThanOrEqual(room);
        const lines = label.split(" ").reduce<string[]>((so, word) => {
          const longer = [...so.slice(-1), word].join(" ");
          return so.length > 0 && textWidth(type, longer, size) <= room ? [...so.slice(0, -1), longer] : [...so, word];
        }, []);
        expect(lines.length * size, lines.join(" / ")).toBeLessThanOrEqual(Number(height));
        checked++;
      }
    }
    expect(checked).toBe(12);
    expect(said).toEqual({
      en: ["Intermission", "Start 2nd period", "Overtime", "Start overtime"],
      es: ["Descanso", "Iniciar el 2.º periodo", "Prórroga", "Iniciar la prórroga"],
      fr: ["Entracte", "Démarrer la 2e période", "Prolongation", "Démarrer la prolongation"],
      nl: ["Pauze", "Start 2e periode", "Verlenging", "Start verlenging"],
    });
  });
});

// ---------------------------------------------------------------------------
// The end of a period
// ---------------------------------------------------------------------------

describe("the key that ends the period", () => {
  it("names it, in every shipped format, and leads as far as the engine does", () => {
    const labels = (cfg: unknown) => {
      const match = new Phone([START, clock(true, at("P1", 0))], { cfg });
      const said: string[] = [];
      while (match.key("period-end") !== null) {
        said.push(match.key("period-end")!.label);
        const { phase } = match.view.state as { phase: string };
        expect(match.press("period-end").offers, "its question says the same").toEqual([said.at(-1)]);
        match.pick(said.at(-1)!);
        expect((match.view.state as { phase: string }).phase, `${phase} is over`).not.toBe(phase);
        if (phasesWithoutClock(match)) break;
      }
      return { said, over: resolvePhase(match.view) === "post" ? match.board.result : (match.view.state as { phase: string }).phase };
    };
    const phasesWithoutClock = (match: Phone) => (match.view.state as { phase: string }).phase === "SHOOTOUT";
    const formats = shippedVariantCfgs(MODULE).map(({ variant, cfg }) => [variant, labels(cfg)] as const);
    expect(Object.fromEntries(formats)).toEqual({
      iihf: { said: ["End P1", "End P2", "Full time", "End overtime"], over: "SHOOTOUT" },
      // No overtime and no shoot-out: a level match is a draw.
      recreational: { said: ["End P1", "End P2", "Full time"], over: "Draw" },
    });
  });

  it("lights up once the time is played: 20 minutes, and 5 in overtime", () => {
    const lit = (match: Phone) => match.key("period-end")!.lit;
    expect([1199, 1200].map((seconds) => lit(after(seconds)))).toEqual([undefined, true]);
    const overtime = (seconds: number) => new Phone([...TO_OVERTIME, clock(true, at("OT", 0))]).wait(seconds);
    expect([299, 300].map((seconds) => lit(overtime(seconds)))).toEqual([undefined, true]);
  });

  const NO_OVERTIME = periodCfg(MODULE, { overtime: null });
  const NO_SHOOTOUT = periodCfg(MODULE, { shootout: null });
  /** Overtime that is played to its end, whatever falls in it. One period of it has the name sudden death has. */
  const PLAYED_OUT = (count: number) => periodCfg(MODULE, { overtime: { kind: "periods", count, minutes: 10 } });
  const TO_THE_LAST = [START, whistle("P2"), whistle("P3")];
  const FROM_THE_LAST = [...TO_THE_LAST, whistle("FT")];
  const LEVEL = [goal("H"), goal("A")];

  it.each<[name: string, cfg: unknown, entries: readonly Entry[], title: string, says: readonly string[], then: string]>([
    ["the 1st period", IIHF, [START, goal("H")], "End the 1st period?", ["1st period", "1–0", "The intermission comes next."], "P2"],
    ["the 2nd", IIHF, [START, whistle("P2")], "End the 2nd period?", ["2nd period", "0–0", "The intermission comes next."], "P3"],
    ["the 3rd, won", IIHF, [...TO_THE_LAST, goal("A")], "End the match?", ["3rd period", "0–1", "Eastfield wins."], "win"],
    ["the 3rd, level", IIHF, [...TO_THE_LAST, ...LEVEL], "End the 3rd period?", ["3rd period", "1–1", "The score is level, 1–1. Overtime comes next."], "OT"],
    ["the 3rd, level, and no overtime", NO_OVERTIME, [...TO_THE_LAST, ...LEVEL], "End the match?", ["3rd period", "1–1", "The score is level, so the shoot-out comes next."], "SHOOTOUT"],
    ["the 3rd, level, recreational", RECREATIONAL, [...TO_THE_LAST, ...LEVEL], "End the match?", ["3rd period", "1–1", "The match ends level."], "draw"],
    ["overtime", IIHF, [...FROM_THE_LAST], "End overtime?", ["Overtime", "0–0", "No goal in overtime. The shoot-out comes next."], "SHOOTOUT"],
    ["overtime, and no shoot-out", NO_SHOOTOUT, [...FROM_THE_LAST], "End overtime?", ["Overtime", "0–0", "The match ends level."], "draw"],
    ["overtime with a goal each", PLAYED_OUT(1), [...FROM_THE_LAST, ...LEVEL], "End overtime?", ["Overtime", "1–1", "The score is level, so the shoot-out comes next."], "SHOOTOUT"],
    ["overtime played to its end, and won", PLAYED_OUT(1), [...FROM_THE_LAST, goal("H")], "End overtime?", ["Overtime", "1–0", "Westbrook wins."], "win"],
    ["the first of two periods of overtime", PLAYED_OUT(2), [...FROM_THE_LAST], "End OT1?", ["OT1", "0–0", "The intermission comes next."], "OT2"],
  ])("asks before it ends %s, says what comes next, and the engine goes there", (_name, cfg, entries, title, says, then) => {
    const match = new Phone(entries, { cfg }).press("period-end");
    expect([match.title, match.says]).toEqual([title, says]);
    match.pick(match.offers[0]!);
    const { phase, outcome } = match.view.state as { phase: string; outcome?: { kind: string } | null };
    expect(outcome?.kind ?? phase).toBe(then);
  });

  it("says how much is left on the clock, and nothing of it at 0:00", () => {
    const LAST = [...TO_THE_LAST, ...LEVEL, clock(true, at("P3", 0))];
    expect(new Phone(LAST).wait(1070).press("period-end").says).toEqual(["3rd period · 2:10", "1–1", "2:10 is left on the clock.", "The score is level, 1–1. Overtime comes next."]);
    expect(new Phone(LAST).wait(1200).press("period-end").says).toEqual(["3rd period · 0:00", "1–1", "The score is level, 1–1. Overtime comes next."]);
    const overtime = new Phone([...TO_OVERTIME, clock(true, at("OT", 0))]).wait(100).press("period-end");
    expect([overtime.title, overtime.says]).toEqual(["End overtime?", ["Overtime · 3:20", "0–0", "3:20 is left on the clock.", "No goal in overtime. The shoot-out comes next."]]);
  });

  it("asks and says it in each language", () => {
    const said = Object.entries(LANGUAGES).map(([language, dictionary]) => {
      const words = spokenIn(dictionary);
      const asked = (entries: readonly Entry[], seconds = 0) => new Phone(entries, { t: words }).wait(seconds).press("period-end");
      const [first, last, overtime] = [asked(RUNNING, 60), asked([...TO_THE_LAST, ...LEVEL]), asked(TO_OVERTIME)];
      return [language, [first.title, ...first.says.slice(-2), last.says.at(-1), overtime.title, overtime.says.at(-1)]];
    });
    expect(Object.fromEntries(said)).toEqual({
      en: ["End the 1st period?", "19:00 is left on the clock.", "The intermission comes next.", "The score is level, 1–1. Overtime comes next.", "End overtime?", "No goal in overtime. The shoot-out comes next."],
      es: ["¿Terminar el 1.er periodo?", "Quedan 19:00 en el reloj.", "Ahora viene el descanso.", "El marcador está igualado, 1–1. Ahora viene la prórroga.", "¿Terminar la prórroga?", "Sin goles en la prórroga. Ahora viene la tanda de penaltis."],
      fr: ["Terminer la 1re période ?", "Il reste 19:00 au chronomètre.", "Place à l'entracte.", "Le score est à égalité, 1–1. Place à la prolongation.", "Terminer la prolongation ?", "Aucun but en prolongation. Place aux tirs au but."],
      nl: ["Wil je de 1e periode beëindigen?", "Er staat nog 19:00 op de klok.", "Nu volgt de pauze.", "De stand is gelijk, 1–1. Nu volgt de verlenging.", "Wil je de verlenging beëindigen?", "Geen doelpunt in de verlenging. Nu volgt de shoot-out."],
    });
  });
});

// ---------------------------------------------------------------------------
// Who is off
// ---------------------------------------------------------------------------

describe("the penalties in a team's column", () => {
  const marks = (...penalties: readonly Entry[]) => after(5, penalties).marks("home");

  it("are the minutes, the shirt number and the time left; every class of the engine's has its word", () => {
    const seen = Object.fromEntries(icehockeyPadRules.suspensionClassKeys.map((classKey) => [classKey, marks(penalty("home", classKey, 5, at("P1", 0)))]));
    expect(seen).toEqual({
      minor: ["2 min #5 1:55"],
      bench_minor: ["2 min #5 1:55"],
      double_minor: ["4 min #5 3:55"],
      major: ["5 min #5 4:55"],
      misconduct: ["Misc. #5 9:55"],
      game_misconduct: ["Game #5"],
      match: ["Match #5 4:55"],
    });
    expect(marks(penalty("home", "minor", null, at("P1", 0))), "nobody named").toEqual(["2 min 1:55"]);
    expect(marks(["icehockey.suspension.start", { by: "H", class: "minor", person: no("home", 5), minutes: 3, at: at("P1", 0) }]), "the word is the class's, the time the penalty's").toEqual(["2 min #5 2:55"]);
  });

  it("the first to end on top, one for the rest of the match last, and how many more", () => {
    const [game, major, minor, bench] = [penalty("home", "game_misconduct", 3, at("P1", 0)), penalty("home", "major", 4, at("P1", 0)), penalty("home", "minor", 5, at("P1", 0)), penalty("home", "bench_minor", null, at("P1", 0))];
    expect(marks(game, major)).toEqual(["5 min #4 4:55", "Game #3"]);
    expect(marks(game, major, minor)).toEqual(["2 min #5 1:55", "5 min #4 4:55", "+1"]);
    expect(marks(game, major, minor, bench)).toEqual(["2 min #5 1:55", "2 min 1:55", "+2"]);
  });

  it("go the second their time is up, and in a match without a clock have no number", () => {
    const minor = penalty("home", "minor", 5, at("P1", 0));
    expect([after(119, [minor]), after(120, [minor])].map((one) => [one.marks("home"), one.strength])).toEqual([[["2 min #5 0:01"], "4 v 5"], [[], undefined]]);
    expect(new Phone([START, minor]).marks("home")).toEqual(["2 min #5"]);
  });

  it("are read out whole, by the name of the class", () => {
    const said = (classKey: string) => after(5, [penalty("home", classKey, 5, at("P1", 0))]).board.board.columns[0].running!.lines[0]!.says;
    expect([said("misconduct"), said("game_misconduct")]).toEqual(["Misconduct, number 5, 9:55 left", "Game misconduct, #5, Rest of match"]);
  });

  it("each word fits whole beside a number of two figures, the longest time and the +1, in every language on the narrowest phone", () => {
    // 320 px, less 8 at each edge and the 8 between the columns, halved, less 5 at each side of a column. The parts of a line are 6 px apart.
    const room = (320 - 2 * 8 - 8) / 2 - 2 * 5;
    const type = openFace(join(process.cwd(), "assets/fonts/BarlowCondensed-SemiBold.ttf"), "Barlow Condensed");
    let checked = 0;
    for (const dictionary of Object.values(LANGUAGES)) {
      for (const classKey of icehockeyPadRules.suspensionClassKeys) {
        const { minutes } = (IIHF as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions.classes[classKey]!;
        const { word } = icehockeyPhoneFacts.mark(classKey, minutes, spokenIn(dictionary));
        const parts = [`${word} #88`, ...(minutes === null ? [] : [minutes === 10 ? "10:00" : "5:00"]), "+1"];
        const wide = parts.reduce((sum, part) => sum + textWidth(type, part, 16), 6 * (parts.length - 1));
        expect(wide, `${parts.join(" ")}: ${Math.round(wide)} of ${room} px`).toBeLessThanOrEqual(room);
        checked++;
      }
    }
    expect(checked).toBe(28);
  });

  it("a class an organiser added has its own name", () => {
    const { suspensions } = IIHF as { suspensions: { classes: object } };
    const cfg = periodCfg(MODULE, { suspensions: { ...suspensions, classes: { ...suspensions.classes, blue: { minutes: 3, teamShort: true } } } });
    expect(after(5, [["icehockey.suspension.start", { by: "H", class: "blue", person: no("home", 5), at: at("P1", 0) }]], { cfg }).marks("home")).toEqual(["blue #5 2:55"]);
  });

  // The red of a match penalty is too faint for words (design, section 10), so no mark takes the look of a class.
  it("are words in one colour, and no card is drawn beside them", () => {
    const { board } = after(5, icehockeyPadRules.suspensionClassKeys.slice(-2).flatMap((classKey, i) => [penalty("home", classKey, 3 + i, at("P1", 0)), penalty("away", classKey, 3 + i, at("P1", 0))])).board;
    const lines = board.columns.flatMap(({ running }) => running!.lines);
    expect(lines.map((mark) => [mark?.look, mark?.shape])).toEqual(Array.from({ length: 4 }, () => ["plain", undefined]));
    const html = renderToStaticMarkup(createElement(ClockBoard, { board, fit: fitClockBoard(844), clock: null, covered: false, result: null, off: () => false, onPress: () => {}, t }));
    expect(html).toContain("Match");
    expect(html).not.toMatch(/dismissal|data-role="phone-card"/);
  });
});

describe("the strength", () => {
  const minors = (side: Side, ...shirts: number[]) => shirts.map((shirt) => penalty(side, "minor", shirt, at("P1", 0)));
  const strength = (...penalties: readonly Entry[]) => after(5, penalties).strength;

  it("is five skaters less the penalties, never under three, and nothing while nobody is short", () => {
    expect(strength()).toBeUndefined();
    expect(strength(...minors("away", 3))).toBe("5 v 4");
    expect(strength(...minors("away", 3, 4))).toBe("5 v 3");
    expect(strength(...minors("away", 3, 4, 5)), "three penalties").toBe("5 v 3");
    expect(strength(...minors("home", 3), ...minors("away", 3))).toBe("4 v 4");
    expect(strength(penalty("home", "misconduct", 3, at("P1", 0)), penalty("home", "game_misconduct", 4, at("P1", 0))), "a substitute comes on for these").toBeUndefined();
  });

  it("in overtime a penalty gives the other team one more", () => {
    const overtime = (side: Side) => new Phone([...TO_OVERTIME, clock(true, at("OT", 0)), penalty(side, "minor", 3, at("OT", 10))]).strength;
    expect([overtime("away"), overtime("home")]).toEqual(["4 v 3", "3 v 4"]);
  });

  it("each number has its team's colour", () => {
    expect(after(5, minors("away", 3)).board.board.clock.beside).toEqual({ home: "5", away: "4", coloured: true, says: "5 v 4" });
  });
});

// ---------------------------------------------------------------------------
// The keys
// ---------------------------------------------------------------------------

describe("the keys", () => {
  it("a column: Goal, which is sent at its tap, and Penalty", () => {
    const { board, rows } = after(5).board;
    for (const [column, side, team, by] of [[board.columns[0], "home", "Westbrook", "H"], [board.columns[1], "away", "Eastfield", "A"]] as const) {
      expect(column.main).toEqual({ id: `goal-${side}`, label: "Goal", says: `Goal, ${team}`, press: { event: { type: "icehockey.goal", payload: { by } } }, covers: [`goal-${side}`] });
      expect(column.small).toEqual([{ id: `card-${side}`, label: "Penalty", says: `Penalty, ${team}`, press: { sheet: `card:${side}` }, covers: [`suspension-${side}`] }]);
    }
    expect(rows).toEqual([{ height: "action", keys: [{ board: expect.objectContaining({ id: "period-end" }) }, { control: "more" }] }]);
  });

  it("follow the recording level", () => {
    const ids = ([0, 1, 2, 3] as const).map((band) => keysOf(after(5, [], { band }).board).map((key) => key.id));
    const [goals, cards] = [["goal-home", "goal-away", "period-end"], ["goal-home", "card-home", "goal-away", "card-away", "period-end"]];
    const shots = ["penalty-shot-home", "penalty-shot-away"];
    const swaps = ["swap-home", "swap-away", "injured-home", "injured-away"];
    expect(ids).toEqual([goals, cards, [...cards, ...shots, ...swaps], [...cards, ...shots, "shot-home", "shot-away", ...swaps]]);
  });

  it("a team without a line-up keeps its keys and says so; its line change and its injured are nowhere, and the other team's are", () => {
    const cases: [readonly Side[], string[]][] = [
      [[], []],
      [["away"], ["retire-away", "sub-away"]],
      [["home", "away"], ["core.lineup.retirement", "core.lineup.substitution", "retire-away", "retire-home", "sub-away", "sub-home"]],
    ];
    for (const [nobody, hidden] of cases) {
      const match = after(5, [], { lineups: without(...nobody) });
      const { board, more = [], hidden: gone = [] } = match.board;
      expect(board.columns.map(({ side, note }) => (note === null ? [] : [side])).flat()).toEqual(nobody);
      expect([...gone].sort()).toEqual(hidden);
      const entered = (["home", "away"] as const).filter((side) => !nobody.includes(side));
      for (const one of ["swap", "injured"]) expect(more.filter((row) => row.id.startsWith(one)).map((row) => row.id)).toEqual(entered.map((side) => `${one}-${side}`));
      expect(more.filter((row) => row.press === null), "no grey row").toEqual([]);
      const tiles = placeKeys(match.board.rows, skinOf().tiles(match.view).filter((tile) => !gone.includes(tile.id)), coveredBy(match.board)).more;
      expect(tiles, "no tile of the wide pad is left over").toEqual([]);
    }
  });

  it("over: who won and the score, no keys, and nobody is off", () => {
    const match = new Phone([START, goal("H"), penalty("away", "match", 3)]).playOn();
    const { board, rows, result } = match.board;
    expect([result, match.score, rows, keysOf(match.board)]).toEqual(["Westbrook won 1–0", "1–0", [], []]);
    expect([board.clock.shown, board.clock.words, match.marks("away"), match.strength]).toEqual(["Full time", "", [], undefined]);
  });
});

// ---------------------------------------------------------------------------
// The result. After a shoot-out it is on that board (period-phone-shootout.test.ts).
// ---------------------------------------------------------------------------

describe("the result", () => {
  const goals = (sides: string) => [...sides].map((by) => goal(by as "H" | "A"));
  const LEVEL = [START, ...goals("HAHA"), whistle("P2"), whistle("P3"), whistle("FT")];

  it.each<[name: string, entries: readonly Entry[], result: string, score: string]>([
    ["home in regular time", [START, ...goals("HAHAH")], "Westbrook won 3–2", "3–2"],
    ["away in regular time, its goals first", [START, ...goals("HAAHA")], "Eastfield won 3–2", "2–3"],
    ["home in overtime", [...LEVEL, goal("H")], "Westbrook won 3–2 in overtime", "3–2"],
    ["away in overtime", [...LEVEL, goal("A")], "Eastfield won 3–2 in overtime", "2–3"],
    ["home by an own goal in overtime", [...LEVEL, ["icehockey.goal", { by: "A", kind: "og" }]], "Westbrook won 3–2 in overtime", "3–2"],
  ])("%s", (_name, entries, result, score) => {
    const over = new Phone(entries).playOn();
    expect([over.board.result, over.board.resultNote, over.score]).toEqual([result, undefined, score]);
  });

  it("overtime of a period played to its end, won in it", () => {
    const cfg = periodCfg(MODULE, { overtime: { kind: "periods", count: 1, minutes: 10 } });
    expect(new Phone([...LEVEL, goal("A"), goal("A")], { cfg }).playOn().board.result).toBe("Eastfield won 4–2 in overtime");
  });

  it("a goal in overtime taken back: play is on", () => {
    const back = new Phone([...LEVEL, goal("H")]).undo();
    expect([back.board.result, back.score, back.face.words]).toEqual([null, "2–2", "Overtime"]);
  });

  it("nobody won: a recreational draw, and a match that was abandoned, whatever the score", () => {
    const draw = new Phone([START, ...goals("HA")], { cfg: RECREATIONAL }).playOn();
    expect([draw.board.result, draw.board.resultNote, draw.score]).toEqual(["Draw", undefined, "1–1"]);
    const stopped = new Phone([START, goal("H")]).theirs(["core.abandon", { reason: "power cut" }]);
    expect([stopped.board.result, stopped.board.resultNote]).toEqual([expect.stringMatching(/^This match was abandoned\./), undefined]);
  });

  it("in each language, after overtime and after the shoot-out", () => {
    const said = Object.entries(LANGUAGES).map(([language, dictionary]) => {
      const words = withSideWords(spokenIn(dictionary), { home: "Westbrook", away: "Eastfield" });
      const shootout = new Phone([...LEVEL, whistle("FT"), ...["H", "A", "H", "A", "H", "A"].map((by): Entry => ["icehockey.shootout.attempt", { by, scored: by === "A" }])]);
      const { result, note } = { result: icehockeyPhoneFacts.words.result(shootout.view, words)!, note: icehockeyPhoneFacts.words.extraAttempts(words) };
      return [language, [new Phone([...LEVEL, goal("H")], { t: words }).board.result, result.line, result.note, note, icehockeyPhoneFacts.words.hasTaken(words)]];
    });
    expect(Object.fromEntries(said)).toEqual({
      en: ["Westbrook won 3–2 in overtime", "Eastfield won 3–2 after the shoot-out", "Shoot-out 3–0", "Extra attempts", "Has shot"],
      es: ["Westbrook ganó 3–2 en la prórroga", "Eastfield ganó 3–2 tras la tanda de penaltis", "Tanda de penaltis 3–0", "Intentos extra", "Ya ha lanzado"],
      fr: ["Westbrook a gagné 3–2 en prolongation", "Eastfield a gagné 3–2 aux tirs au but", "Tirs au but 3–0", "Tirs en plus", "A déjà tiré"],
      nl: ["Westbrook won 3–2 in de verlenging", "Eastfield won 3–2 na de shoot-out", "Shoot-out 3–0", "Extra pogingen", "Is al geweest"],
    });
  });
});

// The start screen's line about the format is the public one, in the words of the reader's language. The scorer goes from there to the pad.
it("the shoot-out has one word per language: in the start screen's line, before it, over its board and in its result", () => {
  const WORD = { en: "shoot-out", es: "tanda de penaltis", fr: "tirs au but", nl: "shoot-out" } as const;
  const startScreens = { en: publicEn, es: publicEs, fr: publicFr, nl: publicNl };
  const attempts = ["H", "A", "H", "A", "H", "A"].map((by): Entry => ["icehockey.shootout.attempt", { by, scored: by === "A" }]);
  const checked: string[] = [];
  for (const [language, dictionary] of Object.entries(LANGUAGES) as [keyof typeof WORD, unknown][]) {
    const words = withSideWords(spokenIn(dictionary), { home: "Westbrook", away: "Eastfield" });
    const boardOf = (phone: Phone) => skinOf(words).phoneBoard!(phone.view, words)!;
    const noOvertime = periodCfg(MODULE, { overtime: null });
    const begun = new Phone([...TO_OVERTIME, whistle("FT")]);
    const over = boardOf(begun.theirs(...attempts));
    expect(begun.view.state, "premise: the shoot-out is won").toMatchObject({ outcome: { kind: "win", method: "shootout" } });
    const texts = {
      "the start screen": formatLineOf("icehockey", MODULE, IIHF, { kind: "league", config: {} }, IIHF, startScreens[language] as unknown as Dict),
      "the question after the third period": new Phone([START, whistle("P2"), whistle("P3")], { cfg: noOvertime, t: words }).press("period-end").says.at(-1),
      "the question after overtime": new Phone(TO_OVERTIME, { t: words }).press("period-end").says.at(-1),
      "over the board": (over.board as { title?: string }).title,
      "the result": over.result,
      "its score": over.resultNote,
    };
    for (const [where, text] of Object.entries(texts)) {
      expect(text?.toLowerCase(), `${language}, ${where}`).toContain(WORD[language]);
      checked.push(`${language} ${where}`);
    }
  }
  expect(checked).toHaveLength(4 * 6);
});

// ---------------------------------------------------------------------------
// Nothing is lost
// ---------------------------------------------------------------------------

describe("against today's pad", () => {
  /** The tiles and the entries of today's pad that a key or a row does the work of. From the design, not from what the key says it `covers`. */
  const standsFor = (key: string): readonly string[] => {
    const side = key.endsWith("-home") ? "home" : "away";
    const kinds: readonly (readonly [string, readonly string[]])[] = [
      ["goal-", [`goal-${side}`, "icehockey.goal"]],
      ["card-", [`suspension-${side}`, "icehockey.suspension.start"]],
      ["penalty-shot-", ["set-piece", "icehockey.set_piece"]],
      ["shot-", ["icehockey.shot"]],
      ["swap-", [`sub-${side}`, "core.lineup.substitution"]],
      ["injured-", [`retire-${side}`, "core.lineup.retirement"]],
      ["end-", ["release", "icehockey.suspension.end"]],
      ["period-end", ["advance", "icehockey.period.advance"]],
      // Each is for whichever team is next. Before the first shot the names of the teams are in the place of two of them.
      ...["first-", "scored", "missed", "retake"].map((one) => [one, ["attempt-home", "attempt-away", "icehockey.shootout.attempt"]] as const),
    ];
    return kinds.find(([start]) => key.startsWith(start))?.[1] ?? [];
  };

  it("nothing is lost and nothing is twice: every tile and every entry of the engine is a key, or stood for by one, or in More, once", () => {
    const skin = skinOf();
    const NOBODY = without("home", "away");
    const seen = { views: 0, placed: 0, hidden: { "nobody entered": 0, "no penalty to end": 0 }, inMore: new Set<string>(), phases: new Set<string>() };
    const formats: { name: string; cfg: unknown }[] = [
      ...shippedVariantCfgs(MODULE).map(({ variant, cfg }) => ({ name: variant, cfg })),
      { name: "ten minutes of overtime", cfg: KNOCKOUT },
      { name: "no penalties and no penalty shots", cfg: periodCfg(MODULE, { suspensions: null, setPieceKinds: [] }) },
    ];
    for (const { name, cfg } of formats) {
      const padSpec = icehockey.padSpec!(cfg as never);
      const phases = MODULE.playPhases!(cfg).filter((phase) => phase !== "pre");
      const cards = (cfg as { suspensions: unknown }).suspensions !== null;
      for (const lineups of [TEAMS, NOBODY] satisfies LineupPair[]) {
        const carded = (side: Side, classKey: string, shirt: number, time?: ReturnType<typeof at>): Entry => penalty(side, classKey, lineups === NOBODY ? null : shirt, time);
        const matches: Phone[] = [];
        const views: { match: Phone; band: 0 | 1 | 2 | 3 }[] = [];
        for (const band of [0, 1, 2, 3] as const) {
          const made = (entries: readonly Entry[], until?: string) => {
            const match = new Phone(entries, { cfg, lineups, band });
            matches.push(until === undefined ? match : match.playOn(until));
            views.push({ match: matches.at(-1)!, band });
            return matches.at(-1)!;
          };
          made([]);
          for (const phase of phases) {
            made([START], phase);
            if (cards) made([START], phase).theirs(carded("home", "minor", 3), carded("away", "bench_minor", 4));
            if (phase === "SHOOTOUT") made([START], phase).theirs(["icehockey.shootout.attempt", { by: "H", scored: true }]);
          }
          made([START]).playOn();
          // Ten minutes after a minor, with nothing recorded since: its time is up, and the engine has not been told.
          if (cards) made([START, clock(true, at("P1", 0)), carded("home", "minor", 3, at("P1", 0))]).wait(600);
        }
        for (const { match, band } of views) {
          const { view } = match;
          const phase = resolvePhase(view);
          const inPhase = String((view.state as { phase: string }).phase);
          const where = `${name}, ${lineups === NOBODY ? "no line-up" : "line-ups"}, ${inPhase}, ${view.events.length} entries, level ${band}`;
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
          expect(keys.map(({ id }) => id), `${where}: no key and no row is there twice`).toHaveLength(new Set(keys.map(({ id }) => id)).size);
          const inMore = [...placeKeys(spec!.rows, offered, covered).more.map((tile) => tile.id), ...actions.filter((type) => !covered.has(type))];
          const named = [...new Set(keys.flatMap((key) => standsFor(key.id)))];
          for (const one of [...offered.map((tile) => tile.id), ...actions]) {
            const times = [...inMore, ...named].filter((other) => other === one).length;
            if (!hidden.has(one)) {
              expect(times, `${where}: ${one}`).toBe(1);
              seen.placed++;
              if (inMore.includes(one)) seen.inMore.add(one);
              continue;
            }
            expect(times, `${where}: ${one} is hidden, and somewhere as well`).toBe(0);
            if (/^((retire|sub)-(home|away)|core\.lineup\.(retirement|substitution))$/.test(one)) {
              expect(lineups, `${where}: ${one}`).toBe(NOBODY);
              seen.hidden["nobody entered"]++;
            } else {
              expect(one, where).toBe("release");
              seen.hidden["no penalty to end"]++;
            }
          }
          // The other way round: what a key sends, or its sheet, is what it stands for.
          for (const { id: key, press } of keys) {
            if (press === null) continue;
            if ("sheet" in press) expect(standsFor(key), `${where}: ${key}`).toContain(spec!.sheets!(undefined)[press.sheet]?.event);
            else if ("event" in press) expect(standsFor(key), `${where}: ${key}`).toContain(press.event.type);
            else if ("select" in press) expect(press.select.slotId, `${where}: ${key}`).toBe("firstKicker");
            else if ("question" in press) expect(spec!.context!.slots.map((slot) => slot.id), `${where}: ${key}`).toEqual(press.question.slots);
            else throw new Error(`${key} presses something this test does not know`);
          }
          seen.views++;
        }
      }
    }
    console.info(`[icehockey-phone] boards: ${seen.views}; placed once: ${seen.placed}; in More as they are: ${[...seen.inMore].join(" ")}; hidden: ${JSON.stringify(seen.hidden)}; phases: ${[...seen.phases].join(" ")}`);
    expect(seen.views).toBeGreaterThan(100);
    expect([...seen.inMore], "each has a key or a row of this pad's own").toEqual([]);
    expect(Object.entries(seen.hidden).filter(([, times]) => times === 0), "each reason was met").toEqual([]);
    expect([...seen.phases].sort()).toEqual(["OT", "P1", "P2", "P3", "SHOOTOUT", "done", "pre"]);
  });

  it("no board has a field without a value, a text nobody wrote, or a player's id anywhere in it", () => {
    /** The paths of fields that are there and undefined. */
    const empty = (value: unknown, path = ""): string[] =>
      value === undefined ? [path] : value !== null && typeof value === "object" ? Object.entries(value).flatMap(([key, inner]) => empty(inner, `${path}.${key}`)) : [];
    const off = icehockeyPadRules.suspensionClassKeys.map((classKey, i) => penalty(i % 2 === 0 ? "home" : "away", classKey, 2 + i, at("P1", 0)));
    const matches: readonly Entry[][] = [[START], [...RUNNING], [...RUNNING, ...off.slice(0, 2)], [...RUNNING, ...off.slice(2, 4)], [...RUNNING, ...off.slice(4)], [...FIRST_PERIOD], [...TO_OVERTIME]];
    let checked = 0;
    for (const entries of matches) {
      for (const band of [0, 1, 2, 3] as const) {
        const match = new Phone(entries, { band });
        const { board: spec } = match;
        expect(empty(spec)).toEqual([]);
        // A row that ends a penalty has to send the player. What is drawn of it does not name him.
        const everything = JSON.stringify([{ ...spec, more: (spec.more ?? []).map((row) => ({ ...row, press: undefined })) }, spec.board.clock.face(0), spec.board.clock.atFloor(0)]);
        expect(everything).not.toContain("~");
        expect(everything.match(/"(pad|scorepad|fixture)\.[\w.]+"/g), "a key in place of its words").toBeNull();
        checked++;
      }
    }
    expect(checked).toBe(28);
    expect(id("Silva"), "premise: the ids have it").toContain("~");
  });
});

it("the recreational format has two kinds of penalty on the sheet, and the full one seven, in the engine's order", () => {
  const offers = (cfg: unknown) => after(5, [], { cfg }).press("card-home").offers;
  expect(offers(RECREATIONAL)).toEqual(["Minor · 2 min", "Bench minor · 2 min"]);
  expect(offers(IIHF)).toEqual(["Minor · 2 min", "Bench minor · 2 min", "Double minor · 4 min", "Major · 5 min", "Misconduct · 10 min", "Game misconduct · Rest of match", "Match penalty · 5 min"]);
});
