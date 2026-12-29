// The two rulebooks written out by hand (`_hockey-rules.ts`, `_icehockey-rules.ts`), against examples worked out by hand. Nothing here is
// compared with the engine or a skin: `hockey-phone-rules.test.ts` and `icehockey-phone-rules.test.ts` do that, with these models.
//
// Every expected value is read off the rule text or worked out from it on paper: FIH Rules of Hockey 2026, Rule 14.1; FIH Outdoor Tournament
// Regulations 2026, articles 3 and 4 and Appendix 12; IIHF Official Rule Book 2024/25, Rules 16 to 23, 26 and 84, and from Appendix IV all 63
// examples of Table 14, Table 15 but for three named below, and Tables 17 and 18. Two sports, because these are two rulebooks: no other sport has a card that ends at a time.
import { describe, expect, it } from "vitest";
import { FIH_OUTDOOR, FIH_SHOOTOUT, FIH_YOUTH, fieldBoard, type FieldFormat, type RuleBoard, type RuleEntry, type RuleMark } from "./_hockey-rules";
import { IIHF, IIHF_KNOCKOUT, RECREATIONAL, iceBoard, type IceFormat } from "./_icehockey-rules";

type Team = "H" | "A";
type Clock = { period: string; elapsed: number } | null;
const checked = { field: 0, table14: 0, goals: 0, table15: 0, ice: 0, asked: 0 };

/** "4:30" is 270. */
const seconds = (text: string): number => {
  const [minutes, rest] = text.split(":");
  return 60 * Number(minutes) + Number(rest);
};
/** "Q2 4:00" is the stamp {Q2, 240}. */
const time = (text: string) => {
  const [period, clock] = text.split(" ");
  return { period: period!, elapsed: seconds(clock!) };
};
const stamped = (at: string | null) => (at === null ? {} : { at: time(at) });
const START: RuleEntry = ["core.start", {}];
const undo = (index: number): RuleEntry => ["core.void", {}, `e-${index}`];
const minutesAndSeconds = (left: number) => `${Math.floor(left / 60)}:${String(left % 60).padStart(2, "0")}`;
const marksOf = (marks: readonly RuleMark[]) =>
  marks.map(({ person, classKey, left }) => [person ?? "?", classKey, left === null ? "-" : minutesAndSeconds(left)].join(" "));
const strengthOf = ({ strength }: RuleBoard) => (strength === null ? null : `${strength.home} v ${strength.away}`);

// ---- Field hockey

const field = {
  goal: (by: Team, at: string | null = null, more: Record<string, unknown> = {}): RuleEntry => ["hockey.goal", { by, kind: "fg", ...stamped(at), ...more }],
  card: (by: Team, classKey: string, at: string | null, person?: string, more: Record<string, unknown> = {}): RuleEntry => [
    "hockey.suspension.start",
    { by, class: classKey, ...(person === undefined ? {} : { person }), ...stamped(at), ...more },
  ],
  end: (by: Team, at: string | null, more: Record<string, unknown> = {}): RuleEntry => ["hockey.suspension.end", { by, ...stamped(at), ...more }],
  whistle: (to: string, at: string | null = null): RuleEntry => ["hockey.period.advance", { to, ...stamped(at) }],
  clock: (running: boolean, at: string): RuleEntry => ["hockey.clock", { running, ...stamped(at) }],
  attempt: (by: Team, scored: boolean): RuleEntry => ["hockey.shootout.attempt", { by, scored }],
  retake: (by: Team): RuleEntry => ["hockey.shootout.attempt", { by, scored: false, void: true }],
};
const TO_Q3 = [START, field.whistle("Q2"), field.whistle("Q3")];
const TO_Q4 = [...TO_Q3, field.whistle("Q4")];

const fieldIs = (name: string, entries: readonly RuleEntry[], clock: Clock, expected: (board: RuleBoard) => void, format: FieldFormat = FIH_OUTDOOR) =>
  it(name, () => {
    expected(fieldBoard(entries, format, clock));
    checked.field += 1;
  });

describe("field hockey: cards (Rule 14.1)", () => {
  const YELLOW = [START, field.card("A", "yellow", "Q1 14:00", "A7")];
  const yellowAt = (name: string, clock: Clock, left: string | null, more: readonly RuleEntry[] = []) =>
    fieldIs(name, [...YELLOW, ...more], clock, (board) => {
      expect(marksOf(board.marks.away)).toEqual(left === null ? [] : [`A7 yellow ${left}`]);
      expect(marksOf(board.marks.home)).toEqual([]);
      expect(strengthOf(board)).toBe(left === null ? null : "11 v 10");
    });
  yellowAt("a yellow at Q1 14:00 has its five minutes", time("Q1 14:00"), "5:00");
  yellowAt("it has 4:00 left when the quarter is played", time("Q1 15:00"), "4:00");
  yellowAt("a clock that runs over the quarter takes nothing off it", time("Q1 15:30"), "4:00");
  yellowAt("the break takes nothing off it (14.3)", null, "4:00", [field.clock(true, "Q1 14:00"), field.whistle("Q2")]);
  yellowAt("one second left at Q2 3:59", time("Q2 3:59"), "0:01", [field.whistle("Q2")]);
  yellowAt("it is over at Q2 4:00", time("Q2 4:00"), null, [field.whistle("Q2")]);

  fieldIs("a green is two minutes, a yellow five: at 2:30 only the yellow is left", [START, field.card("H", "green", "Q1 1:00", "H4"), field.card("H", "yellow", "Q1 1:00", "H5")], time("Q1 3:30"), (board) => {
    expect(marksOf(board.marks.home)).toEqual(["H5 yellow 2:30"]);
    expect(strengthOf(board)).toBe("10 v 11");
  });
  fieldIs("the first to end stands first, a red last and without a time", [START, field.card("H", "red", "Q1 1:00", "H2"), field.card("H", "yellow", "Q1 1:00", "H5"), field.card("H", "green", "Q1 2:00", "H4")], time("Q1 2:30"), (board) => {
    expect(marksOf(board.marks.home)).toEqual(["H4 green 1:30", "H5 yellow 3:30", "H2 red -"]);
    expect(strengthOf(board)).toBe("8 v 11");
  });
  fieldIs("a red is for the rest of the match, also in Q4", [START, field.card("H", "red", "Q1 1:00", "H2"), ...TO_Q4.slice(1)], time("Q4 14:59"), (board) => {
    expect(marksOf(board.marks.home)).toEqual(["H2 red -"]);
    expect(strengthOf(board)).toBe("10 v 11");
  });
  const OVERRUN = [START, field.card("A", "yellow", "Q1 15:30", "A7")];
  for (const [when, left] of [["Q1 15:30", "5:00"], ["Q2 0:00", "5:00"], ["Q2 4:59", "0:01"], ["Q2 5:00", null]] as const)
    fieldIs(`F5: a yellow timed Q1 15:30 has five minutes of playing time from the end of the quarter: ${when}`, when.startsWith("Q1") ? OVERRUN : [...OVERRUN, field.whistle("Q2")], time(when), (board) =>
      expect(marksOf(board.marks.away)).toEqual(left === null ? [] : [`A7 yellow ${left}`]));
  fieldIs("minutes are as entered: a yellow of three, which 14.1 does not know, is three", [START, field.card("A", "yellow", "Q1 1:00", "A7", { minutes: 3 })], time("Q1 3:30"), (board) =>
    expect(marksOf(board.marks.away)).toEqual(["A7 yellow 0:30"]));
  fieldIs("and an umpire's ten are ten", [START, field.card("A", "yellow", "Q1 1:00", "A7", { minutes: 10 })], time("Q1 7:00"), (board) =>
    expect(marksOf(board.marks.away)).toEqual(["A7 yellow 4:00"]));
  fieldIs("a red has no minutes, also when some were entered", [START, field.card("H", "red", "Q1 1:00", "H2", { minutes: 5 })], time("Q1 9:00"), (board) =>
    expect(marksOf(board.marks.home)).toEqual(["H2 red -"]));
  fieldIs("a goal ends no card", [START, field.card("A", "yellow", "Q1 1:00", "A7"), field.goal("H", "Q1 2:00")], time("Q1 2:00"), (board) => {
    expect(marksOf(board.marks.away)).toEqual(["A7 yellow 4:00"]);
    expect(board.score).toEqual({ home: 1, away: 0 });
  });
  for (const [cards, left] of [[1, 10], [4, 7], [5, 7]] as const)
    fieldIs(`${cards} of a side off: ${left} play`, [START, ...["A1", "A2", "A3", "A4", "A5"].slice(0, cards).map((person) => field.card("A", "yellow", "Q1 1:00", person))], time("Q1 1:00"), (board) => {
      expect(strengthOf(board)).toBe(`11 v ${left}`);
      expect(board.marks.away).toHaveLength(cards);
    });
  fieldIs("youth: seven a side, a green of one minute", [START, field.card("A", "green", "Q1 1:00", "A7")], time("Q1 1:59"), (board) => {
    expect(marksOf(board.marks.away)).toEqual(["A7 green 0:01"]);
    expect(strengthOf(board)).toBe("7 v 6");
  }, FIH_YOUTH);
  fieldIs("youth: a yellow of three minutes, over the end of a quarter of ten", [START, field.card("A", "yellow", "Q1 9:00", "A7"), field.whistle("Q2")], time("Q2 0:30"), (board) =>
    expect(marksOf(board.marks.away)).toEqual(["A7 yellow 1:30"]), FIH_YOUTH);
  const TWICE = [START, field.card("A", "green", "Q1 1:00", "A7"), field.card("A", "yellow", "Q1 2:00", "A7")];
  fieldIs("one player, a second card while he is off: served after the first, and one player is short (Reg. 3e)", TWICE, time("Q1 2:00"), (board) => {
    expect(marksOf(board.marks.away)).toEqual(["A7 green 1:00", "A7 yellow 5:00"]);
    expect(strengthOf(board)).toBe("11 v 10");
  });
  fieldIs("so his yellow ends at 8:00 and not at 7:00", TWICE, time("Q1 7:30"), (board) => expect(marksOf(board.marks.away)).toEqual(["A7 yellow 0:30"]));
  fieldIs("a card given in the break starts with the next quarter", [START, field.clock(true, "Q1 0:00"), field.whistle("Q2"), field.card("H", "green", "Q2 0:00", "H4")], null, (board) => {
    expect(marksOf(board.marks.home)).toEqual(["H4 green 2:00"]);
    expect(board.stage).toBe("break");
  });
  // Not in the rulebook: the pad's design, R1. Play is on and nobody has read a clock in this quarter, so nobody knows how much of it is served.
  const UNREAD = [START, field.clock(true, "Q1 0:00"), field.whistle("Q2", "Q1 15:00"), field.card("H", "green", "Q2 0:00", "H4"), field.goal("A")];
  for (const [when, more, clock, left] of [
    ["play goes on without a clock, after a quarter that had one: no time", [], null, "-"],
    ["the goal taken back: the break again, and all of the time", [undo(4)], null, "2:00"],
    ["the clock started: a time again", [field.clock(true, "Q2 0:00")], time("Q2 0:30"), "1:30"],
    ["that start taken back: none", [field.clock(true, "Q2 0:00"), undo(5)], null, "-"],
  ] as const)
    fieldIs(when, [...UNREAD, ...more], clock, (board) => {
      expect(marksOf(board.marks.home)).toEqual([`H4 green ${left}`]);
      expect(strengthOf(board)).toBe("10 v 11");
    });
  fieldIs("a card taken back is gone", [START, field.card("H", "yellow", "Q1 1:00", "H5"), undo(1)], time("Q1 1:10"), (board) => {
    expect(board.marks.home).toEqual([]);
    expect(strengthOf(board)).toBeNull();
  });
  fieldIs("a card ended early is over, and only that one", [START, field.card("H", "yellow", "Q1 1:00", "H5"), field.card("H", "yellow", "Q1 1:00", "H6"), field.end("H", "Q1 2:00", { person: "H5", class: "yellow" })], time("Q1 2:00"), (board) =>
    expect(marksOf(board.marks.home)).toEqual(["H6 yellow 4:00"]));
  fieldIs("an end for a card that has run out already changes nothing", [START, field.card("H", "green", "Q1 1:00", "H4"), field.card("H", "yellow", "Q1 1:00", "H5"), field.goal("H", "Q1 4:00"), field.end("H", "Q1 4:10", { person: "H4" })], time("Q1 4:10"), (board) =>
    expect(marksOf(board.marks.home)).toEqual(["H5 yellow 1:50"]));
  const BEHIND = [START, field.card("H", "yellow", "Q1 1:00"), field.card("H", "yellow", "Q1 5:00"), field.end("H", "Q1 7:00", { class: "yellow" })];
  fieldIs("R4: the first tap takes the unnamed card that has run out, the running one stays", BEHIND, time("Q1 7:00"), (board) =>
    expect(marksOf(board.marks.home)).toEqual(["? yellow 3:00"]));
  fieldIs("R4: the second tap ends it", [...BEHIND, field.end("H", "Q1 7:10", { class: "yellow" })], time("Q1 7:10"), (board) => expect(board.marks.home).toEqual([]));
  fieldIs("a card without a time has no number and stays until it is ended", [START, field.goal("H"), field.card("H", "yellow", null, "H5"), field.whistle("Q2")], time("Q2 9:00"), (board) =>
    expect(marksOf(board.marks.home)).toEqual(["H5 yellow -"]));
  fieldIs("a clock entry without a time tells nobody the time", [START, ["hockey.clock", { running: true }], field.card("H", "yellow", "Q1 0:00", "H5")], null, (board) =>
    expect(marksOf(board.marks.home)).toEqual(["H5 yellow -"]));
  fieldIs("R1: no clock in the match: a card has no number, and it is over at that quarter's whistle", [START, field.card("H", "yellow", "Q1 0:00", "H5")], null, (board) => {
    expect(marksOf(board.marks.home)).toEqual(["H5 yellow -"]);
    expect(marksOf(fieldBoard([START, field.card("H", "yellow", "Q1 0:00", "H5"), field.whistle("Q2")], FIH_OUTDOOR, null).marks.home)).toEqual([]);
  });
});

describe("field hockey: quarters, breaks and the result", () => {
  const quarter = (name: string, entries: readonly RuleEntry[], clock: Clock, expected: Partial<RuleBoard>, format?: FieldFormat) =>
    fieldIs(name, entries, clock, (board) => expect(board).toMatchObject(expected), format);
  quarter("the first quarter, clock at 1:05", [START], time("Q1 1:05"), { period: "Q1", stage: "play", endsWith: "Q1", face: 65, winner: null, attempts: null });
  quarter("the face goes on past fifteen minutes", [START], time("Q1 15:30"), { face: 930 });
  quarter("quarter-time", [START, field.whistle("Q2")], null, { period: "Q2", stage: "break", endsWith: "Q2", face: 0 });
  quarter("a card does not end the break", [START, field.whistle("Q2"), field.card("H", "green", "Q2 0:00")], null, { stage: "break" });
  quarter("the clock's start does", [START, field.whistle("Q2"), field.clock(true, "Q2 0:00")], time("Q2 0:00"), { stage: "play" });
  quarter("a corrected clock that stands does not", [START, field.whistle("Q2"), field.clock(false, "Q2 0:00")], time("Q2 0:00"), { stage: "break" });
  quarter("the first goal does", [START, field.whistle("Q2"), field.goal("A")], null, { stage: "play", score: { home: 0, away: 1 } });
  quarter("and that goal taken back is the break again", [START, field.whistle("Q2"), field.goal("A"), undo(2)], null, { stage: "break", score: { home: 0, away: 0 } });
  quarter("the whistle taken back is the first quarter again", [START, field.whistle("Q2"), undo(1)], null, { period: "Q1", stage: "play" });
  // Which quarter an entry is of its own time says, wherever it stands. Without one it is of the quarter it was saved in.
  const PLAYED = [START, field.clock(true, "Q1 0:00"), field.card("A", "yellow", "Q1 14:00", "A7"), field.whistle("Q2", "Q1 15:00")];
  const seen = (board: RuleBoard) => [board.period, board.stage, board.score, marksOf(board.marks.away)];
  fieldIs("a goal of the last second, saved after the whistle: still quarter-time", [...PLAYED, field.goal("H", "Q1 15:00")], null, (board) =>
    expect(seen(board)).toEqual(["Q2", "break", { home: 1, away: 0 }, ["A7 yellow 4:00"]]));
  fieldIs("a goal without a time after it: play is on, and nobody reads a clock", [...PLAYED, field.goal("H")], null, (board) =>
    expect(seen(board)).toEqual(["Q2", "play", { home: 1, away: 0 }, ["A7 yellow -"]]));
  const AGAIN = [undo(3), field.whistle("Q2")];
  fieldIs("the whistle taken back and blown again after a goal of the second quarter: play is on", [...PLAYED, field.goal("H", "Q2 0:05"), ...AGAIN], null, (board) =>
    expect(seen(board)).toEqual(["Q2", "play", { home: 1, away: 0 }, ["A7 yellow -"]]));
  fieldIs("the same after the clock's start: play is on, and its time counts", [...PLAYED, field.clock(true, "Q2 0:00"), ...AGAIN], time("Q2 0:30"), (board) =>
    expect(seen(board)).toEqual(["Q2", "play", { home: 0, away: 0 }, ["A7 yellow 3:30"]]));
  fieldIs("blown again with nothing in between: quarter-time as before", [...PLAYED, ...AGAIN], null, (board) =>
    expect(seen(board)).toEqual(["Q2", "break", { home: 0, away: 0 }, ["A7 yellow 4:00"]]));
  // The start taken back, and no other clock entry of this quarter stands: the design's R1.
  const corner = (at: string): RuleEntry => ["hockey.set_piece", { by: "H", kind: "pc", ...stamped(at) }];
  for (const [at, left] of [["Q2 0:20", "-"], ["Q2 0:00", "4:00"]] as const)
    fieldIs(`the start taken back after a corner at ${at}: quarter-time, and the card's time is ${left}`, [...PLAYED, field.clock(true, "Q2 0:00"), corner(at), undo(4)], null, (board) =>
      expect(seen(board)).toEqual(["Q2", "break", { home: 0, away: 0 }, [`A7 yellow ${left}`]]));
  fieldIs("the start taken back in the first quarter, after a corner: play, and no time", [...PLAYED.slice(0, 3), corner("Q1 14:30"), undo(1)], null, (board) =>
    expect(seen(board)).toEqual(["Q1", "play", { home: 0, away: 0 }, ["A7 yellow -"]]));
  quarter("the last quarter ends with Full time", TO_Q4, null, { period: "Q4", stage: "break", endsWith: "FT" });
  quarter("two halves", [START, ["hockey.period.advance", { to: "H2" }]], null, { period: "H2", endsWith: "FT" }, { ...FIH_OUTDOOR, periods: 2, minutes: 30 });
  quarter("ahead at full time has won, and nobody is off any more", [...TO_Q4, field.goal("A"), field.card("H", "red", null, "H2"), field.whistle("FT")], null, { period: "Q4", stage: "over", endsWith: null, winner: "away", score: { home: 0, away: 1 }, marks: { home: [], away: [] }, strength: null });
  quarter("level without a shoot-out is a draw", [...TO_Q4, field.whistle("FT")], null, { stage: "over", winner: "level", attempts: null });
  quarter("an own goal counts for the other side", [START, field.goal("A", null, { kind: "og" })], null, { score: { home: 1, away: 0 } });
});

describe("field hockey: the shoot-out (Appendix 12)", () => {
  const TO_SHOOTOUT = [START, field.goal("H"), field.goal("A"), ...TO_Q4.slice(1), field.whistle("FT")];
  /** "HaH": the attempts in the order taken. A capital scores, a small letter misses. */
  const taken = (text: string): RuleEntry[] => [...text].map((letter) => field.attempt(letter.toUpperCase() as Team, letter === letter.toUpperCase()));
  const shootout = (name: string, attempts: readonly RuleEntry[], expected: (board: RuleBoard) => void) =>
    fieldIs(name, [...TO_SHOOTOUT, ...attempts], null, expected, FIH_SHOOTOUT);
  const next = (side: "home" | "away" | null, sudden: boolean) => (board: RuleBoard) => {
    expect(board).toMatchObject({ period: "SHOOTOUT", stage: "shootout", winner: null, score: { home: 1, away: 1 } });
    expect(board.attempts).toMatchObject({ next: side, sudden });
  };
  shootout("nobody has gone: either side may (6)", [], next(null, false));
  shootout("they alternate (11)", taken("H"), next("away", false));
  shootout("a retake is no attempt, and the same side goes again (12g iv)", [field.retake("A")], (board) => {
    next("away", false)(board);
    expect(board.attempts).toMatchObject({ home: [], away: [] });
  });
  shootout("3-0 after three each: over, the other side has two left (14)", taken("HaHaHa"), (board) =>
    expect(board).toMatchObject({ stage: "over", winner: "home", score: { home: 1, away: 1 }, attempts: { home: [true, true, true], away: [false, false, false], next: null, sudden: false } }));
  shootout("2-0 after three each is not over: two left can level it", taken("HaHaha"), next("home", false));
  shootout("a goal down with none left to take is over at once, before the pair is full", taken("hAhahahah"), (board) =>
    expect(board).toMatchObject({ stage: "over", winner: "away" }));
  const LEVEL = "HAHAHAhaha";
  shootout("3-3 after five each: the side that went second opens the next five (20c)", taken(LEVEL), next("away", true));
  shootout("in the second five one goal more counts only when both have gone (20d)", taken(`${LEVEL}A`), next("home", true));
  shootout("then it is over", taken(`${LEVEL}Ah`), (board) => expect(board).toMatchObject({ stage: "over", winner: "away", attempts: { sudden: true } }));
  shootout("the third five are opened by the side that opened the first (21b)", taken(`${LEVEL}ahahahahah`), next("home", true));
  shootout("a green or yellow of the match is over, a red is not (3)", [], (board) => {
    const cards = [field.card("H", "yellow", "Q4 14:00", "H5"), field.card("H", "red", "Q4 14:00", "H2")];
    const withCards = fieldBoard([START, ...TO_Q4.slice(1), ...cards, field.whistle("FT")], FIH_SHOOTOUT, null);
    expect(marksOf(withCards.marks.home)).toEqual(["H2 red -"]);
    expect(board.marks.home).toEqual([]);
  });
  shootout("F4: a green or yellow without a time is over as well: he may take part, finished or not (3)", [], () => {
    const cards = [field.card("H", "yellow", null, "H5"), field.card("H", "green", null, "H4"), field.card("H", "red", null, "H2")];
    expect(marksOf(fieldBoard([START, ...cards, ...TO_Q4.slice(1), field.whistle("FT")], FIH_SHOOTOUT, null).marks.home)).toEqual(["H2 red -"]);
  });
  shootout("a yellow shown now is for the rest of it, a green cannot be (15, 16a)", [field.card("H", "yellow", "SHOOTOUT 0:00", "H5"), field.card("A", "green", "SHOOTOUT 0:00", "A7")], (board) => {
    expect(marksOf(board.marks.home)).toEqual(["H5 yellow -"]);
    expect(board.marks.away).toEqual([]);
  });
});

// ---- Ice hockey

const CLASS: Readonly<Record<string, string>> = { "2": "minor", "2+2": "double_minor", "5": "major", "10": "misconduct", game: "game_misconduct", match: "match", bench: "bench_minor" };
const ice = {
  goal: (by: Team, at: string | null = null, more: Record<string, unknown> = {}): RuleEntry => ["icehockey.goal", { by, ...stamped(at), ...more }],
  card: (by: Team, kind: string, at: string | null, person?: string, more: Record<string, unknown> = {}): RuleEntry => [
    "icehockey.suspension.start",
    { by, class: CLASS[kind]!, ...(person === undefined ? {} : { person }), ...stamped(at), ...more },
  ],
  whistle: (to: string): RuleEntry => ["icehockey.period.advance", { to }],
  clock: (running: boolean, at: string): RuleEntry => ["icehockey.clock", { running, ...stamped(at) }],
  attempt: (by: Team, scored: boolean): RuleEntry => ["icehockey.shootout.attempt", { by, scored }],
};
const SHORT = Object.fromEntries(Object.entries(CLASS).map(([short, classKey]) => [classKey, short]));
/** "A15 2+2 2:00": who, what for, and how long he still has. */
const boxOf = (marks: readonly RuleMark[]) => marksOf(marks.map((mark) => ({ ...mark, classKey: SHORT[mark.classKey]! }))).join(", ");

// Appendix IV, Table 14, every example. Team A of the table is away here and Team B, which scores, is home. A penalty is "player kind time".
// After each goal: who is still in A's box and in B's, with the time each still has, worked out by hand. The table's own answer ("A15 returns")
// is the one who is not there any more. Two lists with "or" between them: the captain's choice. A penalty without a time: the table does not
// give enough to work one out. Coincidental penalties are served in full (the table's last line), so those players stay in the lists.
type AfterGoal = readonly [at: string, boxA: string, boxB: string];
type Example = readonly [id: string, penalties: string, afterGoals: readonly AfterGoal[], signalled?: string];
const TABLE_14: readonly Example[] = [
  ["A1", "A15 2+2 3:00", [["4:30", "A15 2+2 2:00", ""]]],
  ["A2", "A15 2+2 3:00", [["5:30", "", ""]]],
  ["B1", "A15 5+2 3:00", [["4:30", "A15 5 3:30, A15 2 2:00", ""]]],
  ["B2", "A15 5+2 3:00", [["8:30", "", ""]]],
  ["C1", "A15 2 3:00, A23 2 4:00", [["4:30", "A23 2 1:30", ""]]],
  ["C2", "A15 2 3:00, A23 5 4:00", [["4:30", "A23 5 4:30", ""]]],
  ["C3", "A15 5 3:00, A23 2 4:00", [["4:30", "A15 5 3:30", ""]]],
  ["C4", "A15 2+2 3:00, A23 2 4:00", [["4:30", "A23 2 1:30, A15 2+2 2:00", ""], ["5:30", "A15 2+2 1:00", ""]]],
  ["C5", "A15 2 3:00", [["4:30", "A23 2+2 4:00", ""]], "A23 2+2 4:30"],
  ["C6", "A15 5+2 3:00, A23 2 4:00", [["4:30", "A15 5 3:30, A15 2 2:00", ""]]],
  ["C7", "A15 5+2 3:00, A23 2 7:30", [["8:30", "A15 2 1:30", ""]]],
  ["C8", "A15 5+2 3:00, A23 2 6:00", [["8:00", "", ""]]],
  ["C9", "A15 5+2 3:00, A23 2 8:00", [["9:00", "A23 2 1:00 or A15 2 1:00", ""]]],
  ["D1", "A15 2 3:00, A23 2 3:30, A6 2 4:00", [["4:30", "A23 2 1:00, A6 2 2:00", ""], ["5:00", "A6 2 1:30", ""], ["5:30", "", ""]]],
  ["D2", "A15 2 3:00, A23 2 3:30", [["4:30", "A23 2 1:00, A6 2 2:00", ""], ["5:00", "A6 2 1:30", ""]], "A6 2 4:30"],
  ["D3", "A15 5 3:00, A23 2 3:30", [["4:30", "A6 2 2:00, A15 5 3:30", ""]], "A6 2 4:30"],
  ["D4", "A15 5 3:00, A23 2 7:30", [["8:00", "A6 2 2:00", ""]], "A6 2 8:00"],
  ["E1", "A15 2 3:00, B12 2 3:30", [["4:30", "A15 2 0:30", "B12 2 1:00"], ["5:00", "", "B12 2 0:30"]]],
  ["E2", "A15 5+2 3:00, B12 2 3:30", [["4:30", "A15 5 3:30, A15 2 2:00", "B12 2 1:00"]]],
  ["E3", "A15 5+2 3:00, B12 2 7:30", [["8:00", "A15 2 2:00", "B12 2 1:30"]]],
  ["E4", "A15 2+2 3:00, B12 2 3:30", [["4:30", "A15 2+2 2:30", "B12 2 1:00"], ["5:00", "A15 2+2 2:00", "B12 2 0:30"], ["5:30", "", ""]]],
  ["E5", "A15 5+2 3:00, B12 2 6:00", [["8:00", "", ""]]],
  // A23's signalled minor is cancelled by the goal, so it is never entered. G12 the same.
  ["E6", "A15 2 3:00, B12 2 3:30", [["4:10", "A15 2 0:50", "B12 2 1:20"]]],
  ["F1", "A15 2 3:00, B12 2 3:30, A23 2 4:00", [["4:30", "A23 2 1:30", "B12 2 1:00"]]],
  ["F2", "A15 2 3:00, B12 2 3:30, A23 2 4:00", [["5:00", "A23 2 1:00", "B12 2 0:30"]]],
  ["F3", "A15 2 3:00, A23 2 3:30, B12 2 4:00", [["4:30", "A23 2 1:00", "B12 2 1:30"]]],
  ["F4", "B12 2 3:00, A15 2 3:30, A23 5 4:00", [["4:30", "A23 5 4:30", "B12 2 0:30"]]],
  ["F5", "B12 2 3:00, A15 2 3:30, A23 2 4:00", [["4:30", "A23 2 1:30", "B12 2 0:30"], ["5:00", "", ""]]],
  ["F6", "A15 5 3:00, B12 5 3:30, A23 2 4:00", [["4:30", "A15 5 3:30", "B12 5 4:00"]]],
  ["F7", "A15 2 3:00, B12 5 3:30, A23 5 4:00", [["4:30", "A23 5 4:30", "B12 5 4:00"]]],
  ["F8", "A15 5 3:00, A23 2 3:30, B12 2 4:00", [["4:30", "A15 5 3:30", "B12 2 1:30"]]],
  ["F9", "A15 5 3:00, B12 2 3:30, A23 2 4:00", [["4:30", "A15 5 3:30", "B12 2 1:00"]]],
  ["F10", "A15 2 3:00, A23 5 3:30, B12 2 4:00", [["4:30", "A23 5 4:00", "B12 2 1:30"]]],
  ["F11", "B12 5 3:00, A15 2 3:30, A23 2 4:00", [["4:30", "A23 2 1:30", "B12 5 3:30"]]],
  ["F12", "A15 2+2 3:00, B12 2 3:30, A23 2 4:00", [["4:30", "A23 2 1:30, A15 2+2 2:00", "B12 2 1:00"]]],
  ["F13", "A15 2 3:00, A23 2 3:15, B12 2 3:30, A6 2 3:45", [["4:00", "A23 2 1:15, A6 2 2:00", "B12 2 1:30"], ["4:30", "A6 2 1:30", "B12 2 1:00"]]],
  ["F14", "A15 2 3:00, B12 2 3:00, A23 2 3:15, A6 2 3:30, B3 2 3:30", [["5:10", "A6 2 0:20", "B3 2 0:20"]]],
  ["F15", "A15 2 3:00, B12 2 3:30, A23 2 4:00", [["4:30", "A23 2 1:30, A6 2 2:00", "B12 2 1:00"]], "A6 2 4:30"],
  ["G1", "A15 5+2 3:00, B12 2+2 3:00", [["4:30", "A15 2, A15 5", "B12 2+2"]]],
  ["G2", "A15 2 3:00, A15 5 3:00, B12 5 3:00", [["4:30", "A15 5 3:30", "B12 5 3:30"]]],
  ["G3", "A15 2 3:00, A23 2 3:30, B12 2 3:30", [["4:30", "A23 2 1:00", "B12 2 1:00"]]],
  ["G4", "A15 2 3:00, B12 2 3:00, A23 2 3:30", [["4:30", "A15 2 0:30", "B12 2 0:30"]]],
  ["G5", "A15 2 3:00, B12 2 3:00, A23 5 3:30", [["4:30", "A15 2 0:30, A23 5 4:00", "B12 2 0:30"]]],
  ["G6", "A15 2 3:00, B12 5 3:00, A23 5 3:30", [["4:30", "A23 5 4:00", "B12 5 3:30"]]],
  ["G7", "A15 2 3:00, A23 2 3:30", [["4:30", "A23 2 1:00", ""]]],
  ["G8", "A15 2 3:00, A23 5 3:30, B12 5 3:30", [["4:30", "A23 5 4:00", "B12 5 4:00"]]],
  ["G9", "A15 5 3:00, A23 2 3:30, B12 2 3:30", [["4:30", "A23 2 1:00, A15 5 3:30", "B12 2 1:00"]]],
  ["G10", "A15 5 3:00, B12 5 3:00, A23 2 3:30", [["4:30", "A15 5 3:30", "B12 5 3:30"]]],
  ["G11", "A15 2+2 3:00, B12 5 3:00, A23 2 3:30", [["4:30", "A23 2 1:00, A15 2+2 2:00", "B12 5 3:30"]]],
  ["G12", "A15 2 3:00, B12 2 3:00, A23 5 3:30", [["4:30", "A15 2 0:30, A23 5 4:00", "B12 2 0:30"]]],
  ["G13", "A15 2 3:00, A23 2 3:30, B12 2 3:30, A26 2 4:00", [["4:30", "A23 2 1:00, A26 2 1:30", "B12 2 1:00"], ["4:45", "A23 2 0:45", "B12 2 0:45"]]],
  ["G14", "A15 2 3:00, A23 2 3:30, B12 2 3:30", [["4:30", "A23 2 1:00, A26 2 2:00", "B12 2 1:00"]], "A26 2 4:30"],
  // The table gives no time for this goal. Who is short before and after it is its own test, below.
  ["G15", "A15 2+2 3:00, B12 2 3:00", [["4:30", "A15 2+2", "B12 2"]]],
  ["H1", "A15 2 3:00, A23 2 3:00, B12 2 3:00", [["4:30", "A23 2 0:30 or A15 2 0:30", "B12 2 0:30"]]],
  ["H2", "A15 2 3:00, A23 5 3:00, B12 2 3:00", [["4:30", "A15 2 0:30, A23 5 3:30", "B12 2 0:30"]]],
  ["H3", "A15 2 3:00, A23 2 3:00, B12 5 3:00", [["3:30", "A23 2 1:30 or A15 2 1:30", "B12 5 4:30"]]],
  ["H4", "A15 2 3:00, A23 5 3:00, B12 5 3:00", [["4:30", "A23 5 3:30", "B12 5 3:30"]]],
  ["H5", "A15 5 3:00, A23 2 3:00, B12 2 3:00", [["4:30", "A23 2 0:30, A15 5 3:30", "B12 2 0:30"]]],
  ["H6", "A15 2+2 3:00, A23 2 3:00, B12 2 3:00", [["4:30", "A23 2 0:30, A15 2+2 2:00 or A15 2+2", "B12 2 0:30"]]],
  ["H7", "A15 2 3:00, A23 2+2 3:00, B12 2 3:00", [["4:30", "A15 2 0:30, A23 2+2 2:00 or A23 2+2", "B12 2 0:30"]]],
  ["H8", "A15 2 3:00, A23 2 3:00, A6 2 3:00, B12 2 3:00", [["4:00", "A15 2 1:00, A23 2 1:00 or A15 2 1:00, A6 2 1:00 or A23 2 1:00, A6 2 1:00", "B12 2 1:00"], ["4:30", "A15 2 0:30 or A23 2 0:30 or A6 2 0:30", "B12 2 0:30"]]],
  ["H9", "A15 5 3:00, A23 2 3:00, A6 2 3:00, B12 2 3:00", [["4:30", "A23 2 0:30, A15 5 3:30 or A6 2 0:30, A15 5 3:30", "B12 2 0:30"]]],
  ["H10", "A15 2 4:00, B12 2 4:00, A23 2+2 4:30", [["5:00", "A15 2 1:00, A23 2+2 2:00", "B12 2 1:00"]]],
];

/** "A15 5+2 3:00" is two entries for one player: a major, and a minor. "2+2" is one, a double minor. */
const given = (text: string, period = "P1"): RuleEntry[] =>
  text.split(", ").flatMap((penalty) => {
    const [player, kind, at] = penalty.split(" ");
    const team: Team = player!.startsWith("A") ? "A" : "H";
    return kind!.replace("2+2", "double").split("+").map((one) => ice.card(team, one === "double" ? "2+2" : one, `${period} ${at}`, player));
  });
/** Drops the time of each penalty the expected list gives none for. */
const asPrecise = (box: string, expected: string) => (/ \d+:\d\d/.test(expected) ? box : box.replaceAll(/ \d+:\d\d/g, ""));

describe("ice hockey: Appendix IV, Table 14, which goal ends which penalty", () => {
  it.each(TABLE_14.map((example) => [example[0], example] as const))("%s", (_id, [, penalties, afterGoals, signalled]) => {
    const entries = [START, ...given(penalties)];
    for (const [i, [at, boxA, boxB]] of afterGoals.entries()) {
      entries.push(ice.goal("H", `P1 ${at}`));
      if (i === 0 && signalled !== undefined) entries.push(...given(signalled));
      const { marks } = iceBoard(entries, IIHF, time(`P1 ${at}`));
      const allowed = boxA.split(" or ");
      expect(allowed.map((one) => asPrecise(boxOf(marks.away), one)).filter((box, n) => box === allowed[n]), `A's box at ${at}: ${boxOf(marks.away)}`).toHaveLength(1);
      expect(asPrecise(boxOf(marks.home), boxB), `B's box at ${at}`).toBe(boxB);
      checked.goals += 1;
    }
    checked.table14 += 1;
  });
});

// Appendix IV, Table 15: what each side was given at one stoppage, and who plays with how many until when, A first, as the table writes it.
// "" is full strength. Two answers with "or" between them: the captain's choice. Where the table only names the first minutes (18 to 22, 32),
// the rest is worked out from the time that is left. Not here: 14, which says nothing about the strength, and 30 and 31, a minor and a
// misconduct for one player, which the model does not answer (see the refusals).
const TABLE_15: readonly (readonly [example: number, penalties: string, strength: string])[] = [
  [1, "A3 2, B10 2+2", "5-4 2:00"],
  [2, "A3 2, A5 2+2, B10 2+2, B12 2", ""],
  [3, "A3 2+2, A5 5, B10 2+2, B12 5", ""],
  [4, "A3 2+5, B10 2, B12 5", ""],
  [5, "A3 2+5, A5 2, B10 2, B12 5", "4-5 2:00"],
  [6, "A3 2+2, A5 5, B10 2+2", "4-5 5:00"],
  [7, "A3 2+2, A5 2, B10 2", "4-5 4:00 or 3-5 2:00"],
  [8, "A9 2, A24 2, B2 2+2, B18 2", "5-4 2:00"],
  [9, "A24 5, B5 5", ""],
  [10, "A3 5, B5 5, B7 5", "5-4 5:00"],
  [11, "A3 5, A4 5, B5 5, B7 5", ""],
  [12, "A3 5+5, B5 5", "4-5 5:00"],
  [13, "A3 5+5, B5 5, B7 5", ""],
  [15, "A3 5+5, A4 5, B5 5, B7 5", "4-5 5:00"],
  [16, "A3 2+5, B7 5", "4-5 2:00"],
  [17, "A3 2+5, B7 2+5", ""],
  [18, "A3 2+5, B5 5, B7 5", "4-4 2:00, 5-4 5:00"],
  [19, "A3 2, B5 5", "4-4 2:00, 5-4 5:00"],
  [20, "A3 2+2, B5 5", "4-4 4:00, 5-4 5:00"],
  [21, "A3 5, B5 2, B7 2", "4-3 2:00, 4-5 5:00"],
  [22, "A3 5, A4 2, B5 2+2, B7 2", "4-4 4:00, 4-5 5:00 or 4-3 2:00, 4-5 5:00"],
  [23, "A3 2+5, B5 2+2+5", "5-4 2:00"],
  [24, "A3 2+5, A4 5, B5 5, B7 5", "4-5 2:00"],
  [25, "A3 2+5, A4 5, B5 2+2+5, B7 5+5", "5-4 7:00 or 5-3 2:00, 5-4 5:00"],
  [26, "A3 2+5+5, B5 2+5, B7 5", ""],
  [27, "A3 2+5, A4 5, B5 5", "4-5 7:00 or 3-5 2:00, 4-5 5:00"],
  [28, "A3 2+5+5, B5 2+5, B7 5", ""],
  [29, "A5 2, A6 5+5, A7 5, B12 5+5, B13 2, B14 5", ""],
  [32, "A3 2, A4 10, B5 5, B7 10", "4-4 2:00, 5-4 5:00"],
];

describe("ice hockey: Appendix IV, Table 15, the strength after coincidental penalties", () => {
  it.each(TABLE_15)("%i: %s", (_example, penalties, strength) => {
    const entries = [START, ...given(penalties.replaceAll(/(?=,)|$/g, " 3:00"))];
    const played: string[] = [];
    let before: string | null = null;
    for (let second = 0; second <= 600; second += 1) {
      const { strength: now } = iceBoard(entries, IIHF, { period: "P1", elapsed: 180 + second });
      const shown = now === null ? null : `${now.away}-${now.home}`;
      if (before !== null && shown !== before) played.push(`${before} ${minutesAndSeconds(second)}`);
      before = shown;
    }
    expect(strength.split(" or ")).toContain(played.join(", "));
    checked.table15 += 1;
  });
});

const iceIs = (name: string, entries: readonly RuleEntry[], clock: Clock, expected: (board: RuleBoard) => void, format: IceFormat = IIHF) =>
  it(name, () => {
    expected(iceBoard(entries, format, clock));
    checked.ice += 1;
  });

describe("ice hockey: short-handed (Rule 16.2), with the players on the ice", () => {
  /** Penalties, then one goal at 2:40. After it: the two boxes and the strength, home first. */
  type Row = readonly [name: string, penalties: readonly RuleEntry[], goal: RuleEntry, home: string, away: string, strength: string | null];
  const at = "P1 2:40";
  const FOUR_V_THREE = [ice.card("H", "2", "P1 1:40", "H3"), ice.card("A", "2", "P1 1:50", "A15"), ice.card("A", "2", "P1 2:10", "A23")];
  const SHARED: readonly Row[] = [
    ["5 v 4: it ends", [ice.card("A", "2", "P1 1:40", "A15")], ice.goal("H", at), "", "", null],
    ["5 v 4, bench minor (17.2): it ends", [ice.card("A", "bench", "P1 1:40")], ice.goal("H", at), "", "", null],
    ["the side with four scores: nothing ends", [ice.card("A", "2", "P1 1:40", "A15")], ice.goal("A", at), "", "A15 2 1:00", "5 v 4"],
    ["4 v 4, home scores: nothing ends", [ice.card("H", "2", "P1 1:40", "H3"), ice.card("A", "2", "P1 1:50", "A15")], ice.goal("H", at), "H3 2 1:00", "A15 2 1:10", "4 v 4"],
    ["4 v 4, away scores: nothing ends", [ice.card("H", "2", "P1 1:40", "H3"), ice.card("A", "2", "P1 1:50", "A15")], ice.goal("A", at), "H3 2 1:00", "A15 2 1:10", "4 v 4"],
  ];
  const ROWS: readonly Row[] = [
    ...SHARED,
    ["5 v 3: only the one with the least time left", [ice.card("A", "2", "P1 1:40", "A15"), ice.card("A", "2", "P1 2:10", "A23")], ice.goal("H", at), "", "A23 2 1:30", "5 v 4"],
    ["5 v 3, the longer one first: still the least time left", [ice.card("A", "2", "P1 1:40", "A15", { minutes: 5 }), ice.card("A", "2", "P1 2:10", "A23")], ice.goal("H", at), "", "A15 2 4:00", "5 v 4"],
    ["4 v 3: it ends", FOUR_V_THREE, ice.goal("H", at), "H3 2 1:00", "A23 2 1:30", "4 v 4"],
    ["4 v 3, the short side scores: nothing ends", FOUR_V_THREE, ice.goal("A", at), "H3 2 1:00", "A15 2 1:10, A23 2 1:30", "4 v 3"],
    ["3 v 3: nothing ends", [...FOUR_V_THREE, ice.card("H", "2", "P1 2:20", "H4")], ice.goal("H", at), "H3 2 1:00, H4 2 1:40", "A15 2 1:10, A23 2 1:30", "3 v 3"],
    // A6 waits for A15 or A23, so his two minutes are whole (26.1).
    ["two against three penalties is 3 v 3 as well: nothing ends", [...FOUR_V_THREE, ice.card("H", "2", "P1 2:20", "H4"), ice.card("A", "2", "P1 2:30", "A6")], ice.goal("H", at), "H3 2 1:00, H4 2 1:40", "A15 2 1:10, A23 2 1:30, A6 2 2:00", "3 v 3"],
    ["a major runs its time (20)", [ice.card("A", "5", "P1 1:40", "A15")], ice.goal("H", at), "", "A15 5 4:00", "5 v 4"],
    ["a match penalty as well", [ice.card("A", "match", "P1 1:40", "A15")], ice.goal("H", at), "", "A15 match 4:00", "5 v 4"],
    ["short by a major and a minor: the minor", [ice.card("A", "5", "P1 1:40", "A15"), ice.card("A", "2", "P1 2:10", "A23")], ice.goal("H", at), "", "A15 5 4:00", "5 v 4"],
    ["a major against a minor is 4 v 4", [ice.card("A", "5", "P1 1:40", "A15"), ice.card("H", "2", "P1 2:10", "H3")], ice.goal("A", at), "H3 2 1:30", "A15 5 4:00", "4 v 4"],
    ["a misconduct leaves its team five", [ice.card("A", "2", "P1 1:40", "A15"), ice.card("H", "10", "P1 1:40", "H3")], ice.goal("H", at), "H3 10 9:00", "", null],
    ["a penalty shot's goal ends nothing", [ice.card("A", "2", "P1 1:40", "A15")], ice.goal("H", at, { kind: "ps" }), "", "A15 2 1:00", "5 v 4"],
    ["an own goal of the side with four is a goal against it", [ice.card("A", "2", "P1 1:40", "A15")], ice.goal("A", at, { kind: "og" }), "", "", null],
    ["an own goal at 4 v 4 ends nothing", SHARED[3]![1], ice.goal("A", at, { kind: "og" }), "H3 2 1:00", "A15 2 1:10", "4 v 4"],
    ["a goal without a time ends nothing", [ice.card("A", "2", "P1 1:40", "A15")], ice.goal("H"), "", "A15 2 1:00", "5 v 4"],
    ["a penalty without a time is not ended", [ice.card("A", "2", null, "A15")], ice.goal("H", at), "", "A15 2 -", "5 v 4"],
    ["a penalty called as the goal is scored is not ended by it", [ice.card("A", "2", at, "A15")], ice.goal("H", at), "", "A15 2 2:00", "5 v 4"],
    ["one minor each at one stoppage is 5 v 5 (19.1), and nothing ends", [ice.card("H", "2", "P1 1:40", "H3"), ice.card("A", "2", "P1 1:40", "A15")], ice.goal("A", at), "H3 2 1:00", "A15 2 1:00", null],
    ["two such pairs and one more minor is 5 v 4, and that minor ends", [
      ice.card("H", "2", "P1 1:40", "H3"), ice.card("A", "2", "P1 1:40", "A15"), ice.card("H", "5", "P1 1:50", "H4"), ice.card("A", "5", "P1 1:50", "A23"), ice.card("A", "2", "P1 2:00", "A6"),
    ], ice.goal("H", at), "H3 2 1:00, H4 5 4:10", "A15 2 1:00, A23 5 4:10", null],
  ];
  const row = (prefix: string, rows: readonly Row[], format: IceFormat) => {
    for (const [name, penalties, goal, home, away, strength] of rows)
      iceIs(`${prefix}${name}`, [START, ...penalties, goal], time(at), (board) => {
        expect([boxOf(board.marks.home), boxOf(board.marks.away), strengthOf(board)]).toEqual([home, away, strength]);
      }, format);
  };
  row("", ROWS, IIHF);
  row("recreational: ", SHARED, RECREATIONAL);
  iceIs("G15: the half that does not cancel makes A short, until the goal ends it", [START, ...given("A15 2+2 3:00, B12 2 3:00")], time("P1 4:30"), (board) => {
    expect(strengthOf(board)).toBe("5 v 4");
    expect(strengthOf(iceBoard([START, ...given("A15 2+2 3:00, B12 2 3:00"), ice.goal("H", "P1 4:30")], IIHF, time("P1 4:30")))).toBeNull();
  });
  iceIs("19.4: a double minor against two minors: all cancel", [START, ...given("A15 2+2 3:00, B12 2 3:00, B3 2 3:00"), ice.goal("A", "P1 4:30")], time("P1 4:30"), (board) => {
    expect(strengthOf(board)).toBeNull();
    expect([boxOf(board.marks.home), boxOf(board.marks.away)]).toEqual(["B12 2 0:30, B3 2 0:30", "A15 2+2 2:30"]);
  });
  iceIs("a major and a minor each, all cancel: under 19.2 the minor is served first (20.1)", [START, ...given("A15 5+2 3:00, B12 5+2 3:00")], time("P1 4:30"), (board) => {
    expect(strengthOf(board)).toBeNull();
    expect(boxOf(board.marks.away)).toBe("A15 2 0:30, A15 5 5:00");
  });
  iceIs("I6: one of two coincidental minors ended by hand: the other side is not short, and a goal does not end its minor", [START, ...given("B12 2 1:40, A15 2 1:40"), ["icehockey.suspension.end", { by: "A", person: "A15", ...stamped("P1 2:00") }], ice.goal("A", "P1 2:40")], time("P1 2:40"), (board) => {
    expect([boxOf(board.marks.home), boxOf(board.marks.away), strengthOf(board)]).toEqual(["B12 2 1:00", "", null]);
  });
  iceIs("26.3: a major and two minors of one stoppage: the minors go first, and the major waits", [START, ...given("A15 5 3:00, A23 2 3:00, A6 2 3:00")], time("P1 4:30"), (board) => {
    expect([boxOf(board.marks.away), strengthOf(board)]).toEqual(["A23 2 0:30, A6 2 0:30, A15 5 5:00", "5 v 3"]);
  });
  iceIs("a minor from the end of the period, a goal at 0:00 of the next: he was in the box, it ends", [START, ...given("A15 2 20:00"), ice.whistle("P2"), ice.goal("H", "P2 0:00")], time("P2 0:00"), (board) => {
    expect([boxOf(board.marks.away), strengthOf(board)]).toEqual(["", null]);
  });
  iceIs("I5: a minor and a goal both timed after the end of the period: one stoppage, and his two minutes are whole", [START, ...given("A15 2 20:10"), ice.goal("H", "P1 20:50"), ice.whistle("P2")], time("P2 0:30"), (board) => {
    expect([boxOf(board.marks.away), strengthOf(board)]).toEqual(["A15 2 1:30", "5 v 4"]);
  });
  iceIs("two minors of one stoppage for one player are served in a row, and he is one player", [START, ...given("A15 2 3:00, A15 2 3:00")], time("P1 4:30"), (board) => {
    expect([boxOf(board.marks.away), strengthOf(board)]).toEqual(["A15 2 0:30, A15 2 2:00", "5 v 4"]);
  });
  iceIs("the end of a period and 0:00 of the next are one stoppage", [START, ice.card("A", "2", "P1 20:00", "A15"), ice.whistle("P2"), ice.card("H", "2", "P2 0:00", "H3")], time("P2 0:30"), (board) => {
    expect([boxOf(board.marks.home), boxOf(board.marks.away), strengthOf(board)]).toEqual(["H3 2 1:30", "A15 2 1:30", null]);
  });
  iceIs("one of two ended by hand: the third begins there", [START, ...given("A15 2 1:40, A23 2 2:10, A6 2 2:30"), ["icehockey.suspension.end", { by: "A", person: "A15", ...stamped("P1 3:00") }]], time("P1 4:00"), (board) =>
    expect(boxOf(board.marks.away)).toBe("A23 2 0:10, A6 2 1:00"));
  iceIs("26.1: with two in the box the third waits, and his time starts at 3:40", [START, ...given("A15 2 1:40, A23 2 2:10, A6 2 2:30")], time("P1 4:00"), (board) => {
    expect(boxOf(board.marks.away)).toBe("A23 2 0:10, A6 2 1:40");
    expect(strengthOf(board)).toBe("5 v 3");
  });
});

describe("ice hockey: the double minor (Rule 18, Table 14 A)", () => {
  /** A's box after the goals, all by home, at the time of the last one. */
  const double = (name: string, penalties: readonly RuleEntry[], goals: readonly string[], left: string, more: Record<string, unknown> = {}) =>
    iceIs(name, [START, ...(goals[0]!.startsWith("P2") ? [...penalties, ice.whistle("P2")] : penalties), ...goals.map((when) => ice.goal("H", when, more))], time(goals.at(-1)!), (board) =>
      expect(boxOf(board.marks.away)).toBe(left));
  const AT_3 = [ice.card("A", "2+2", "P1 3:00", "A15")];
  double("a goal at 4:30: the second minor starts there and ends at 6:30", AT_3, ["P1 4:30"], "A15 2+2 2:00");
  double("the same with its four minutes entered", [ice.card("A", "2+2", "P1 3:00", "A15", { minutes: 4 })], ["P1 4:30"], "A15 2+2 2:00");
  double("a goal in the second minor ends it", AT_3, ["P1 5:30"], "");
  double("a goal exactly between the two: the second has begun, and ends (E5)", AT_3, ["P1 5:00"], "");
  double("two goals, a second apart: both minors", AT_3, ["P1 4:30", "P1 4:31"], "");
  double("two goals in one second end one minor", AT_3, ["P1 4:30", "P1 4:30"], "A15 2+2 2:00");
  double("over the whistle: a goal in the first minor", [ice.card("A", "2+2", "P1 19:10", "A15")], ["P2 0:30"], "A15 2+2 2:00");
  double("over the whistle: a goal in the second", [ice.card("A", "2+2", "P1 19:10", "A15")], ["P2 1:40"], "");
  double("two minutes only, after a goal in the delay (18.2)", [ice.card("A", "2+2", "P1 1:40", "A15", { minutes: 2 })], ["P1 2:40"], "");
  double("a penalty shot ends neither half", AT_3, ["P1 4:30"], "A15 2+2 2:30", { kind: "ps" });
  double("beside a minor with more time left: the first half ends", [ice.card("A", "2+2", "P1 1:40", "A15"), ice.card("A", "2", "P1 2:30", "A23")], ["P1 3:20"], "A23 2 1:10, A15 2+2 2:00");
  double("beside a minor with less time left: that minor ends", [ice.card("A", "2+2", "P1 1:40", "A15"), ice.card("A", "2", "P1 2:30", "A23")], ["P1 4:10"], "A15 2+2 1:30");
  const SPLIT = [START, ...AT_3, ice.goal("H", "P1 4:30")];
  iceIs("the goal taken back: four minutes from 3:00 again", [...SPLIT, undo(2)], time("P1 4:30"), (board) => expect(boxOf(board.marks.away)).toBe("A15 2+2 2:30"));
  iceIs("the team is short all the way to 6:30", SPLIT, time("P1 6:29"), (board) => {
    expect(boxOf(board.marks.away)).toBe("A15 2+2 0:01");
    expect(strengthOf(board)).toBe("5 v 4");
    expect(strengthOf(iceBoard(SPLIT, IIHF, time("P1 6:30")))).toBeNull();
  });
});

describe("ice hockey: the last five minutes and overtime (Rules 19.3 and 84)", () => {
  const TO_P3 = [START, ice.whistle("P2"), ice.whistle("P3")];
  const TO_OT = [...TO_P3, ice.whistle("FT")];
  const MINOR_AND_MAJOR = (at: string) => [ice.card("A", "2", at, "A15"), ice.card("H", "5", at, "H3")];
  iceIs("a minor against a major with four minutes to play: three minutes, served as a major", [...TO_P3, ...MINOR_AND_MAJOR("P3 16:00"), ice.goal("A", "P3 17:00")], time("P3 17:00"), (board) => {
    expect([boxOf(board.marks.home), strengthOf(board)]).toEqual(["H3 5 2:00", "4 v 5"]);
  });
  iceIs("with exactly 5:00 on the clock as well", [...TO_P3, ...MINOR_AND_MAJOR("P3 15:00")], time("P3 15:00"), (board) => {
    expect([boxOf(board.marks.home), strengthOf(board)]).toEqual(["H3 5 3:00", "4 v 5"]);
  });
  iceIs("the rule says major: against a match penalty both run", [...TO_P3, ice.card("A", "2", "P3 16:00", "A15"), ice.card("H", "match", "P3 16:00", "H3")], time("P3 16:00"), (board) => {
    expect([boxOf(board.marks.home), strengthOf(board)]).toEqual(["H3 match 5:00", "4 v 4"]);
  });
  iceIs("the same at 14:59: both run", [...TO_P3, ...MINOR_AND_MAJOR("P3 14:59")], time("P3 14:59"), (board) => {
    expect([boxOf(board.marks.home), strengthOf(board)]).toEqual(["H3 5 5:00", "4 v 4"]);
  });
  iceIs("the same once a major a side has cancelled", [...TO_P3, ...MINOR_AND_MAJOR("P3 16:00"), ice.card("A", "5", "P3 16:00", "A23"), ice.card("H", "5", "P3 16:00", "H4")], time("P3 17:00"), (board) => {
    expect(strengthOf(board)).toBe("4 v 5");
    expect(board.marks.home.map(({ left }) => left).sort()).toEqual([120, 240]);
  });
  iceIs("a double minor against a major in overtime: one minute", [...TO_OT, ice.card("A", "2+2", "OT 1:00", "A15"), ice.card("H", "5", "OT 1:00", "H3")], time("OT 1:00"), (board) => {
    expect([boxOf(board.marks.home), strengthOf(board)]).toEqual(["H3 5 1:00", "3 v 4"]);
  });
  iceIs("overtime is three against three, and nobody is short", TO_OT, null, (board) => expect(strengthOf(board)).toBeNull());
  iceIs("a minor there: the other side has one more, 4 v 3", [...TO_OT, ice.card("A", "2", "OT 0:30", "A15")], time("OT 0:30"), (board) => expect(strengthOf(board)).toBe("4 v 3"));
  iceIs("two: 5 v 3", [...TO_OT, ice.card("A", "2", "OT 0:30", "A15"), ice.card("A", "2", "OT 0:40", "A23")], time("OT 0:40"), (board) => expect(strengthOf(board)).toBe("5 v 3"));
  iceIs("two against one: 4 v 3", [...TO_OT, ice.card("A", "2", "OT 0:30", "A15"), ice.card("A", "2", "OT 0:40", "A23"), ice.card("H", "2", "OT 0:50", "H3")], time("OT 0:50"), (board) => expect(strengthOf(board)).toBe("4 v 3"));
  // Tables 17 and 18, Team A away. The strength the table gives at the end of these penalties.
  for (const [example, inThird, inOvertime, strength] of [
    ["17.1", "A5 2 19:30, B17 2 19:30", "", null],
    ["17.2", "A5 2 19:10, B17 2 19:10, A7 2 19:50", "", "4 v 3"],
    ["17.3", "A5 2 19:10, B17 2 19:25, A7 2 19:40", "", "4 v 3"],
    ["17.4", "A5 2 19:10, B17 2 19:10, A7 2 19:30, B36 2 19:40", "", "3 v 3"],
    ["17.5", "A5 2 19:10, B17 2 19:20, A7 2 19:30, B36 2 19:50", "", "3 v 3"],
    ["84.3, five against three goes on as five against three", "A5 2 19:10, A7 2 19:30", "", "5 v 3"],
    ["18, 0:30", "", "A23 2 0:30", "4 v 3"],
    ["18, 1:00", "", "A23 2 0:30, B17 2 1:00", "3 v 3"],
    ["18, 1:30", "", "A23 2 0:30, B17 2 1:00, A7 2 1:30", "4 v 3"],
  ] as const)
    iceIs(`Table ${example}`, [...TO_P3, ...(inThird === "" ? [] : given(inThird, "P3")), ice.whistle("FT"), ...(inOvertime === "" ? [] : given(inOvertime, "OT"))], null, (board) =>
      expect(strengthOf(board)).toBe(strength));
  iceIs("one each, called apart: 3 v 3", [...TO_OT, ice.card("A", "2", "OT 0:30", "A15"), ice.card("H", "2", "OT 0:50", "H3")], time("OT 0:50"), (board) => expect(strengthOf(board)).toBe("3 v 3"));
  iceIs("a minor at P3 19:10 has 1:10 left in overtime", [...TO_P3, ice.card("A", "2", "P3 19:10", "A15"), ice.whistle("FT")], time("OT 0:00"), (board) => {
    expect([boxOf(board.marks.away), strengthOf(board)]).toEqual(["A15 2 1:10", "4 v 3"]);
  });
  iceIs("the first goal ends the match", [...TO_OT, ice.card("A", "2", "OT 0:30", "A15"), ice.goal("H", "OT 1:00")], time("OT 1:00"), (board) =>
    expect(board).toMatchObject({ period: "OT", stage: "over", winner: "home", score: { home: 1, away: 0 }, strength: null }));
});

describe("ice hockey: periods, the face and the result", () => {
  const period = (name: string, entries: readonly RuleEntry[], clock: Clock, expected: Partial<RuleBoard>, format?: IceFormat) =>
    iceIs(name, entries, clock, (board) => expect(board).toMatchObject(expected), format);
  const TO_P3 = [START, ice.whistle("P2"), ice.whistle("P3")];
  period("twenty minutes to play", [START], null, { period: "P1", stage: "play", endsWith: "P1", face: 1200 });
  period("a second played", [START], time("P1 0:01"), { face: 1199 });
  period("the face stands at 0:00", [START], time("P1 21:30"), { face: 0 });
  period("the intermission shows the next period's time", [START, ice.whistle("P2")], null, { period: "P2", stage: "break", endsWith: "P2", face: 1200 });
  iceIs("a goal of the first period, saved after the whistle: still the intermission, and it ended the minor", [START, ice.card("A", "2", "P1 19:30", "A15"), ice.whistle("P2"), ice.goal("H", "P1 19:50")], null, (board) =>
    expect([board.period, board.stage, board.score, boxOf(board.marks.away), board.face]).toEqual(["P2", "break", { home: 1, away: 0 }, "", 1200]));
  iceIs("the whistle taken back and blown again after a goal of the second period: play is on", [START, ice.whistle("P2"), ice.goal("H", "P2 0:05"), undo(1), ice.whistle("P2")], null, (board) =>
    expect([board.period, board.stage, board.score, board.face]).toEqual(["P2", "play", { home: 1, away: 0 }, 1195]));
  period("the third period ends with Full time", TO_P3, null, { period: "P3", endsWith: "FT" });
  period("level: overtime of five minutes", [...TO_P3, ice.whistle("FT")], null, { period: "OT", stage: "break", endsWith: "OT", face: 300 });
  period("of ten in a knockout", [...TO_P3, ice.whistle("FT")], null, { period: "OT", face: 600 }, IIHF_KNOCKOUT);
  period("ahead after three: no overtime", [START, ice.goal("A"), ...TO_P3.slice(1), ice.whistle("FT")], null, { period: "P3", stage: "over", winner: "away" });
  period("recreational: level is a draw", [...TO_P3, ice.whistle("FT")], null, { period: "P3", stage: "over", winner: "level" }, RECREATIONAL);
});

describe("ice hockey: the shoot-out (Rule 84.4)", () => {
  const TO_SHOOTOUT = [START, ice.goal("H"), ice.goal("A"), ice.goal("H"), ice.goal("A"), ...["P2", "P3", "FT", "FT"].map(ice.whistle)];
  const taken = (text: string): RuleEntry[] => [...text].map((letter) => ice.attempt(letter.toUpperCase() as Team, letter === letter.toUpperCase()));
  const shootout = (name: string, attempts: readonly RuleEntry[], expected: Partial<RuleBoard> | { attempts: Partial<RuleBoard["attempts"]> }) =>
    iceIs(name, [...TO_SHOOTOUT, ...attempts], null, (board) => expect(board).toMatchObject(expected));
  const LEVEL = "HAhahahaha";
  shootout("no goal in overtime", [], { period: "SHOOTOUT", stage: "shootout", endsWith: null, score: { home: 2, away: 2 }, attempts: { home: [], away: [], next: null, sudden: false } });
  shootout("level after five each: the side that shot second opens (IX)", taken(LEVEL), { attempts: { next: "away", sudden: true } });
  shootout("and the pair after that as well", taken(`${LEVEL}ah`), { attempts: { next: "away", sudden: true } });
  shootout("and in the second five pairs still, where field hockey changes", taken(`${LEVEL}ahahahahah`), { attempts: { next: "away", sudden: true } });
  shootout("a win after 2-2 is 3-2: the winner has one goal more (XI)", taken(`${LEVEL}Ah`), { stage: "over", winner: "away", score: { home: 2, away: 3 } });
  shootout("nobody has it before it is decided", taken(`${LEVEL}A`), { stage: "shootout", score: { home: 2, away: 2 } });
  shootout("3-0 after three each is over", taken("HaHaHa"), { stage: "over", winner: "home", score: { home: 3, away: 2 } });
  const TO_OT = [START, ...["P2", "P3", "FT"].map(ice.whistle)];
  const inShootout = (name: string, inOvertime: readonly RuleEntry[], given: readonly RuleEntry[], home: string, away: string) =>
    iceIs(name, [...TO_OT, ...inOvertime, ice.whistle("FT"), ...given], null, (board) =>
      expect([boxOf(board.marks.home), boxOf(board.marks.away), strengthOf(board)]).toEqual([home, away, null]));
  for (const kind of ["2", "bench", "2+2", "5", "match", "10", "game"])
    inShootout(`I4: a penalty of overtime that is not completed keeps him in the box, also the ${CLASS[kind]} (III)`, [ice.card("A", kind, "OT 4:30", "A15")], [], "", `A15 ${kind} -`);
  inShootout("one that is completed does not", [ice.card("A", "2", "OT 2:59", "A15"), ice.card("A", "2", "OT 3:00", "A23")], [], "", "");
  inShootout("by a second", [ice.card("A", "2", "OT 3:01", "A15")], [], "", "A15 2 -");
  inShootout("nor does a coincidental one let him go", [ice.card("A", "2", "OT 4:30", "A15"), ice.card("H", "2", "OT 4:30", "H3")], [], "H3 2 -", "A15 2 -");
  inShootout("a penalty without a time: nobody can say it is completed", [ice.card("A", "2", null, "A15")], [], "", "A15 2 -");
  inShootout("a penalty given now is to the end of it, also for one who is in the box (III)", [ice.card("A", "2", "OT 4:30", "A15")], [ice.card("H", "2", "SHOOTOUT 0:00", "H3"), ice.card("A", "10", "SHOOTOUT 0:00", "A15")], "H3 2 -", "A15 2 -, A15 10 -");
});

// What `icehockey-phone-rules.test.ts` asks beside the board. Team A is away.
describe("ice hockey: what a goal would be, where the engine is known to differ, and who may not shoot", () => {
  it.each<[name: string, penalties: string, at: string | null, home: "pp" | "sh" | null, inTheBox: string | null]>([
    ["against a side that is short", "A15 2 3:00", "3:30", "pp", "5 v 4"],
    ["by the side that is short", "B12 2 3:00", "3:30", "sh", "4 v 5"],
    ["in the second the penalty was called: it was not there yet (S* in Table 14)", "A15 2 3:00", "3:00", null, "5 v 4"],
    ["one each, called together: a substitute is on the ice for both", "A15 2 3:00, B12 2 3:00", "3:30", null, "4 v 4"],
    ["behind two pairs that cancelled a minor still makes its side short", "A15 5 3:00, B12 5 3:00, A23 5 3:10, B14 5 3:10, A6 2 3:20", "3:30", "pp", "3 v 3"],
    ["the penalty is over", "A15 2 3:00", "5:00", null, null],
    ["a misconduct leaves nobody short", "A15 10 3:00", "3:30", null, null],
    ["nobody reads the clock, so nobody can say whether it is over (the design, not the book)", "A15 2 3:00", null, null, "5 v 4"],
  ])("a goal of home's, %s", (_name, penalties, at, home, inTheBox) => {
    const { goal, boxed } = iceBoard([START, ...given(penalties)], IIHF, at === null ? null : time(`P1 ${at}`));
    expect(goal).toEqual({ home, away: home === "pp" ? "sh" : home === "sh" ? "pp" : null });
    expect(boxed && `${boxed.home} v ${boxed.away}`).toBe(inTheBox);
    checked.asked += 1;
  });

  const TO_P3 = [START, ice.whistle("P2"), ice.whistle("P3")];
  const TWO = [START, ...given("A15 2 3:00, B12 2 3:00"), ["icehockey.suspension.end", { by: "A", person: "A15", ...stamped("P1 3:30") }]] as const;
  it.each<[name: string, entries: readonly RuleEntry[], limits: readonly string[]]>([
    ["nowhere: two minors apart, one a side", [START, ...given("A15 2 3:00, B12 2 3:30"), ice.goal("H", "P1 4:00")], []],
    ["nowhere: two that cancel", [START, ...given("A15 2+2 3:00, B12 2+2 3:00"), ice.goal("H", "P1 4:00")], []],
    ["(a), G15", [START, ...given("A15 2+2 3:00, B12 2 3:00")], ["a"]],
    ["(b), B1", [START, ...given("A15 5+2 3:00")], ["b"]],
    ["(e)", [...TO_P3, ice.card("A", "2", "P3 16:00", "A15"), ice.card("H", "5", "P3 16:00", "H3")], ["e"]],
    ["(f), and (a) from the first of the two minors on", [START, ...given("A15 2+2 3:00, B12 2 3:00, B14 2 3:00")], ["a", "f"]],
    ["I1", [START, ...given("A15 2 1:40, A23 2 2:10, A6 2 2:30")], ["I1"]],
    ["I2", [START, ...given("A15 2 3:00, A15 2 3:00")], ["I2"]],
    ["I3", [START, ice.card("A", "2", "P1 20:00", "A15"), ice.whistle("P2"), ice.card("H", "2", "P2 0:00", "H3")], ["I3"]],
    ["I6 only with a goal: until then the two boxes are the same", TWO, []],
    ["I6", [...TWO, ice.goal("A", "P1 3:45")], ["I6"]],
  ])("a difference: %s", (_name, entries, limits) => {
    expect([...iceBoard(entries, IIHF, null).limits].sort()).toEqual(limits);
    checked.asked += 1;
  });

  const TO_OT = [...TO_P3, ice.whistle("FT")];
  it.each<[name: string, before: readonly RuleEntry[], since: readonly RuleEntry[], players: readonly string[]]>([
    ["nobody without a penalty", [], [], []],
    ["not completed when overtime ended", [ice.card("A", "2", "OT 3:01", "A15"), ice.card("H", "2", "OT 3:01", "H3")], [], ["A15", "H3"]],
    ["completed with its last second", [ice.card("A", "2", "OT 3:00", "A15")], [], []],
    ["whoever serves it as well", [ice.card("A", "2", "OT 4:00", "A1", { servedBy: "A15" }), ice.card("A", "bench", "OT 4:00", undefined, { servedBy: "A23" })], [], ["A1", "A15", "A23"]],
    ["a misconduct, and one given in the shoot-out", [ice.card("A", "10", "OT 0:10", "A15")], [ice.card("H", "2", "SHOOTOUT 0:00", "H3", { servedBy: "H4" })], ["A15", "H3", "H4"]],
    ["nobody can say it of one without a time", [ice.card("A", "2", null, "A15")], [], []],
    ["ended early", [ice.card("A", "2", "OT 4:00", "A15"), ["icehockey.suspension.end", { by: "A", person: "A15", ...stamped("OT 4:10") }]], [], []],
  ])("who may not shoot (84.4 III): %s", (_name, before, since, players) => {
    expect([...iceBoard([...TO_OT, ...before, ice.whistle("FT"), ...since], IIHF, null).mayNotShoot].sort()).toEqual(players);
    checked.asked += 1;
  });
});

describe("what the models will not answer", () => {
  it("say so by name", () => {
    const refusals: readonly [() => unknown, RegExp][] = [
      [() => fieldBoard([], FIH_OUTDOOR, null), /has not started/],
      [() => iceBoard([], IIHF, null), /has not started/],
      [() => fieldBoard([START, ["hockey.goal", { by: "X" }]], FIH_OUTDOOR, null), /by nobody of this match/],
      [() => fieldBoard([START, ["hockey.sing", {}]], FIH_OUTDOOR, null), /hockey\.sing does not belong/],
      [() => fieldBoard([START, field.attempt("H", true)], FIH_OUTDOOR, null), /does not belong in play/],
      [() => fieldBoard([START, field.goal("H", "P1 1:00")], FIH_OUTDOOR, null), /no period P1/],
      [() => fieldBoard([START, field.card("H", "blue", "Q1 1:00")], FIH_OUTDOOR, null), /no card blue/],
      [() => fieldBoard([START, undo(7)], FIH_OUTDOOR, null), /takes back e-7/],
      [() => fieldBoard([START, field.end("H", "Q1 1:00")], FIH_OUTDOOR, null), /no card to end/],
      [() => fieldBoard([START, field.card("H", "red", "Q1 1:00", "H2"), field.end("H", "Q1 2:00", { person: "H2" })], FIH_OUTDOOR, null), /no card to end/],
      [() => fieldBoard([START, field.goal("H", "Q1 2:00"), field.goal("H", "Q1 1:59")], FIH_OUTDOOR, null), /goes back/],
      [() => fieldBoard([START, field.goal("H", "Q1 15:30"), field.goal("H", "Q1 15:20")], FIH_OUTDOOR, null), /goes back/],
      [() => fieldBoard([START, field.whistle("Q2"), field.goal("H", "Q2 0:05"), field.goal("H", "Q1 14:00")], FIH_OUTDOOR, null), /goes back/],
      [() => fieldBoard([START, field.goal("H", "Q2 0:10")], FIH_OUTDOOR, null), /Q2 has not begun/],
      // A whistle after it does not make it right: nobody took one back.
      [() => fieldBoard([START, field.goal("H", "Q2 0:10"), field.whistle("Q2")], FIH_OUTDOOR, null), /Q2 has not begun/],
      [() => fieldBoard([START, field.whistle("Q2"), field.goal("H", "Q2 0:10"), undo(1)], FIH_OUTDOOR, null), /whistle was taken back/],
      [() => fieldBoard([START], FIH_OUTDOOR, time("P2 0:10")), /clock of P2 in Q1/],
      [() => fieldBoard([START, field.whistle("Q2")], FIH_OUTDOOR, time("Q1 15:00")), /clock of Q1 in Q2/],
      // One player: two penalties of one stoppage are answered, and nothing else about him.
      [() => iceBoard([START, ...given("A15 2 3:00, A15 2 3:30")], IIHF, null), /A15 is already in the box/],
      [() => iceBoard([START, ...given("A15 2+10 3:00")], IIHF, null), /A15 is already in the box/],
      [() => iceBoard([START, ice.card("A", "2", null, "A15"), ice.card("A", "2", null, "A15")], IIHF, null), /A15 is already in the box/],
      [() => iceBoard([START, ice.card("A", "5", null, "A15"), ice.card("A", "2", null, "A15")], IIHF, null), /A15 is already in the box/],
      [() => iceBoard([START, ice.card("A", "2", null, "A15"), ice.card("A", "2", "P1 3:00", "A15")], IIHF, null), /A15 is already in the box/],
    ];
    for (const [ask, why] of refusals) expect(ask).toThrow(why);
    expect(refusals).toHaveLength(23);
  });
});

it("every example was checked", () => {
  console.log(`hockey rules by hand, checked: ${JSON.stringify(checked)}`);
  expect(checked).toEqual({ field: 72, table14: 63, goals: 74, table15: 29, ice: 106, asked: 26 });
});
