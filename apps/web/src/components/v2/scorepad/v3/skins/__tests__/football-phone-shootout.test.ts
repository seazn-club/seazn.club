// Football's shoot-out on the phone pad: whose kick it is, who may take it, the marks, how it ends, and what only this phone keeps (who kicks first,
// and who takes the next one). Every match is a strict fold by the engine; what is expected is the design's (football-design.md, section 7) and the
// Laws' (Law 10). A scorer's taps on the real pad are in ../../phone/__tests__/kicks-board.test.tsx.
import { describe, expect, it } from "vitest";
import { footballPadRules } from "@seazn/engine/pad";
import type { FootballState } from "@seazn/engine/sports/football";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import { footballCfg } from "../../__tests__/_football-fold";
import type { PhoneBoardSpec, PhoneKicksBoard, PhoneQuestion } from "../../phone/types";
import type { ContextSlot, PadHostView } from "../../types";
import { buildDock, footballSkinV3, type TFn } from "../football";
import { footballFollowUp } from "../football-phone";
import { answered, BANDS, card, goal, KNOCKOUT, NO_LINEUP, phaseOf, say, sheetOf, specOf, t, undo, viewOf, whistle, type Entry, type Over } from "./_football-phone";

const [HOME, AWAY] = ["Westbrook FC", "Harbour Town"];
/** Level all the way to the last whistle: six entries with the start before them. */
const LEVEL: readonly Entry[] = ["HT", "FT", "ET_HT", "ET_FT"].map(whistle);
/** "H+ A-": the home team scored, then the away team missed. `takers`: by the kick's place in the line. */
const kicks = (line: string, takers: Readonly<Record<number, string>> = {}): Entry[] =>
  line.split(" ").filter((one) => one !== "").map((one, i) => ["football.shootout.kick", { by: one[0], scored: one[1] === "+", ...(takers[i] === undefined ? {} : { person: takers[i] }) }]);
const match = (line: string, picks: Readonly<Record<string, string>> = {}, over: Over = {}): PadHostView => viewOf([...LEVEL, ...kicks(line)], { cfg: KNOCKOUT, contextOverrides: picks, ...over });
const kicksOf = (spec: PhoneBoardSpec): PhoneKicksBoard => {
  if (spec.board.kind !== "kicks") throw new Error(`a ${spec.board.kind} board`);
  return spec.board;
};
const boardOf = (view: PadHostView, tell: TFn = t) => kicksOf(specOf(view, tell));
/** The keys under the board, from the left. */
const bottom = ({ rows }: PhoneBoardSpec) => rows.flatMap(({ keys }) => keys.map((key) => ("board" in key ? key.board.id : "control" in key ? key.control : key.tile)));
/** What the two big keys send. */
const sent = (board: PhoneKicksBoard) => board.keys?.map(({ press }) => (press !== null && "event" in press ? press.event.payload : press));
/** The question about the taker, and the slot it is answered through. */
const askedOf = (view: PadHostView): { question: PhoneQuestion; slot: ContextSlot } => {
  const spec = specOf(view);
  const press = kicksOf(spec).taker?.press;
  if (press === null || press === undefined || !("question" in press)) throw new Error("nobody is asked for");
  const slot = spec.context?.slots.find(({ id }) => id === press.question.slots[0]);
  if (slot === undefined) throw new Error("no slot to answer through");
  return { question: press.question, slot };
};
const drawnMarks = { "+": "scored", "-": "missed", ">": "next", o: "open", "|": "gap" } as const;
/** "++-+o" as the marks of a row. */
const marks = (line: string) => [...line].map((one) => drawnMarks[one as keyof typeof drawnMarks]);

describe("who kicks first", () => {
  it("nobody has kicked: the pad asks, and the answer is a pick, which records nothing", () => {
    const view = viewOf([goal("H"), goal("A"), ...LEVEL], { cfg: KNOCKOUT });
    const spec = specOf(view);
    const board = kicksOf(spec);
    expect([board.title, board.count, board.ask, board.taker, board.rest]).toEqual(["Shoot-out · Score 1–1", "Kick 1 of 5", "Who kicks first?", null, false]);
    expect(board.keys!.map(({ label, press }) => [label, press])).toEqual([
      [HOME, { select: { slotId: "firstKicker", value: "home" } }],
      [AWAY, { select: { slotId: "firstKicker", value: "away" } }],
    ]);
    expect(board.rows.map(({ side, name, marks: drawn, score }) => [side, name, drawn, score])).toEqual([["home", HOME, marks("ooooo"), "0"], ["away", AWAY, marks("ooooo"), "0"]]);
    expect([bottom(spec), spec.result]).toEqual([["more"], null]);
  });

  it("a team is picked: its kick is next, and Other team first asks again; what was picked for the other team's taker is dropped, and is there again with that team", () => {
    const home = specOf(match("", { firstKicker: "home", "taker:0": "H-p8" }));
    expect([kicksOf(home).ask, kicksOf(home).rest, bottom(home)]).toEqual([`Next kicker: ${HOME}`, true, ["other-first", "more"]]);
    expect(kicksOf(home).rows.map((row) => row.marks)).toEqual([marks(">oooo"), marks("ooooo")]);
    expect(sent(kicksOf(home))).toEqual([{ by: "H", scored: true, person: "H-p8" }, { by: "H", scored: false, person: "H-p8" }]);
    const [other] = home.rows[0]!.keys;
    expect(other !== undefined && "board" in other && other.board.press).toEqual({ select: { slotId: "firstKicker", value: "" } });

    const cleared = boardOf(match("", { firstKicker: "", "taker:0": "H-p8" }));
    expect([cleared.ask, cleared.taker]).toEqual(["Who kicks first?", null]);
    const away = boardOf(match("", { firstKicker: "away", "taker:0": "H-p8" }));
    expect([away.ask, sent(away), away.taker!.label]).toEqual([`Next kicker: ${AWAY}`, [{ by: "A", scored: true }, { by: "A", scored: false }], "Who is taking it?"]);
  });

  it("the first kick says it from then on, whatever was picked here", () => {
    const spec = specOf(match("A+", { firstKicker: "away" }));
    expect([kicksOf(spec).ask, bottom(spec)]).toEqual([`Next kicker: ${HOME}`, ["more"]]);
    expect(boardOf(match("A+", { firstKicker: "home" })).ask).toBe(`Next kicker: ${HOME}`);
  });
});

describe("the kicks", () => {
  it.each([
    ["in the middle", "H+ A+ H+ A- H- A+ H+", "++-+o", "+-+>o", ["3", "2"], "Kick 4 of 5", AWAY],
    ["level after five each: the line, and whose kick it is", "H+ A+ H+ A- H- A+ H+ A+ H+ A+", "++-++|>", "+-+++|", ["4", "4"], "Sudden death", HOME],
    ["a kick into sudden death", "H+ A+ H+ A- H- A+ H+ A+ H+ A+ H+", "++-++|+", "+-+++|>", ["5", "4"], "Sudden death", AWAY],
    ["the last two after the line", "H+ A+ H+ A- H- A+ H+ A+ H+ A+ H+ A+ H- A- H+ A+", "++-++|-+>", "+-+++|-+", ["6", "6"], "Sudden death", HOME],
    ["the same two rounds for both, when one has kicked in the last of them", "H+ A+ H+ A- H- A+ H+ A+ H+ A+ H+ A+ H- A- H+", "++-++|-+", "+-+++|->", ["6", "5"], "Sudden death", AWAY],
  ])("%s", (_name, line, home, away, scores, count, next) => {
    const board = boardOf(match(line));
    expect(board.rows.map((row) => row.marks)).toEqual([marks(home), marks(away)]);
    expect([board.rows.map(({ score }) => score), board.count, board.ask]).toEqual([scores, count, `Next kicker: ${next}`]);
  });

  it("the teams take turns through ten kicks and into sudden death, whoever is first: the keys, the dashed mark and the words are of one team", () => {
    let checked = 0;
    for (const [first, second] of [["H", "A"], ["A", "H"]] as const) {
      const line = Array.from({ length: 14 }, (_, i) => `${i % 2 === 0 ? first : second}${i % 4 < 2 ? "+" : "-"}`);
      for (let taken = 1; taken <= line.length; taken++) {
        const by = taken % 2 === 0 ? first : second;
        const board = boardOf(match(line.slice(0, taken).join(" ")));
        const where = `${first} first, ${taken} taken`;
        expect(sent(board), where).toEqual([{ by, scored: true }, { by, scored: false }]);
        expect(board.rows.map((row) => row.marks.filter((mark) => mark === "next").length), where).toEqual(by === "H" ? [1, 0] : [0, 1]);
        expect(board.ask, where).toBe(`Next kicker: ${by === "H" ? HOME : AWAY}`);
        checked++;
      }
    }
    console.info(`[football-phone-shootout] turns checked: ${checked}`);
    expect(checked).toBe(28);
  });

  it("after the line, marks under each other are of the same round, and there are never more than two and the next one", () => {
    let checked = 0;
    for (const [first, second] of [["H", "A"], ["A", "H"]] as const) {
      // Both score in one round and both miss in the next, so a mark says which of two rounds it is of.
      const line = Array.from({ length: 10 + 12 }, (_, i) => `${i % 2 === 0 ? first : second}${i < 10 || Math.floor(i / 2) % 2 === 0 ? "+" : "-"}`);
      for (let taken = 10; taken <= line.length; taken++) {
        const rows = boardOf(match(line.slice(0, taken).join(" "))).rows.map((row) => row.marks.slice(row.marks.indexOf("gap") + 1));
        const where = `${first} first, ${taken} taken`;
        const played = Math.ceil((taken - 10) / 2);
        expect(Math.max(...rows.map((row) => row.filter((mark) => mark !== "next").length)), where).toBe(Math.min(played, 2));
        for (const [i, mark] of rows[0]!.entries()) {
          const under = rows[1]![i];
          if (under === undefined || mark === "next" || under === "next") continue;
          expect(mark, `${where}, place ${i + 1}`).toBe(under);
          checked++;
        }
      }
    }
    console.info(`[football-phone-shootout] pairs of marks checked: ${checked}`);
    // From ten kicks to twenty-two: 0, 0, 1, 1, and then 2 when both have kicked and 1 when one has. For each team that begins.
    expect(checked).toBe(2 * (1 + 1 + 5 * 2 + 4 * 1));
  });

  it("the row under the keys is there from the first question on, also with nothing in it, so they never move", () => {
    let checked = 0;
    for (const band of BANDS) {
      for (const view of [match("", {}, { band }), match("", { firstKicker: "home" }, { band }), match("H+", {}, { band })]) {
        expect(specOf(view).rows.map(({ height, stays }) => [height, stays]), `band ${band}`).toEqual([["action", true]]);
        checked++;
      }
    }
    expect(checked).toBe(12);
    expect(bottom(specOf(match("H+", {}, { band: 0 }))), "rig: there is a level where nothing is in it").toEqual([]);
  });

  it("a match of three kicks each says so", () => {
    const youth = footballCfg({ extraTime: { enabled: true, halfMinutes: 5 }, shootout: true, shootoutAttempts: 3 });
    const board = boardOf(match("H+", {}, { cfg: youth }));
    expect([board.count, board.rows.map((row) => row.marks)]).toEqual(["Kick 1 of 3", [marks("+oo"), marks(">oo")]]);
  });

  it("each row says how many of how many to somebody who cannot see the marks", () => {
    expect(boardOf(match("H+ A- H+")).rows.map(({ says }) => says)).toEqual(["2 scored of 2", "0 scored of 1"]);
  });

  it("the words are there in four languages, whole", () => {
    let checked = 0;
    for (const dict of [uiEs, uiFr, uiNl]) {
      const tell = say(dict);
      for (const view of [match(""), match("", { firstKicker: "home" }), match("H+", { "taker:1": "A-p2" }), match("H+ A- H+ A- H+ A-")]) {
        const spec = specOf(view, tell);
        const { title, count, ask, taker, keys, rows } = kicksOf(spec);
        const words = [title, count, ask, taker?.label, taker?.note, taker?.says, ...(keys ?? []).flatMap(({ label, says }) => [label, says]), ...rows.map(({ says }) => says), spec.result];
        for (const word of words.filter((one) => typeof one === "string")) {
          expect(word).not.toMatch(/[{}]|\bpad\.|\bfixture\./);
          checked++;
        }
      }
    }
    expect(checked).toBeGreaterThan(100);
  });
});

describe("who takes it", () => {
  const people = (view: PadHostView) => {
    const { slot } = askedOf(view);
    return { order: slot.candidates!.map((id) => id.replace(/^\w-p/, "")).join(" "), gone: slot.candidates!.filter((id) => slot.candidateMeta?.[id]?.tag === "Has kicked") };
  };

  it("the key asks, and says the player once he is picked; the pick is of this kick only, and goes out with it", () => {
    const none = boardOf(match("A+")).taker!;
    expect([none.label, none.note, none.lead]).toEqual(["Who is taking it?", "Optional", undefined]);
    const { question, slot } = askedOf(match("A+"));
    expect([question.title, question.of, question.slots, slot.personId]).toEqual(["Who is taking it?", HOME, ["taker:1"], undefined]);

    const picked = match("A+", { "taker:1": "H-p8" });
    expect(boardOf(picked).taker).toMatchObject({ lead: "8", label: "Novak", note: "Change" });
    expect([askedOf(picked).slot.personId, sent(boardOf(picked))]).toEqual(["H-p8", [{ by: "H", scored: true, person: "H-p8" }, { by: "H", scored: false, person: "H-p8" }]]);
    expect(sent(boardOf(match("A+ H+", { "taker:1": "H-p8" }))), "the next kick is without one").toEqual([{ by: "A", scored: true }, { by: "A", scored: false }]);
  });

  it("everybody on the pitch, by shirt number; who has kicked goes last and says so; a kick taken back was none", () => {
    expect(people(match("A+"))).toEqual({ order: "1 2 3 4 5 6 7 8 9 10 11", gone: [] });
    const two = kicks("H+ A+ H- A+", { 0: "H-p7", 1: "A-p2", 2: "H-p3" });
    const after = viewOf([...LEVEL, ...two], { cfg: KNOCKOUT });
    expect(people(after)).toEqual({ order: "1 2 4 5 6 8 9 10 11 3 7", gone: ["H-p3", "H-p7"] });
    expect(boardOf(after).ask).toBe(`Next kicker: ${HOME}`);
    // The start and four whistles come before the kicks.
    const back = viewOf([...LEVEL, ...two, undo(8), undo(7)], { cfg: KNOCKOUT });
    expect(people(back)).toEqual({ order: "1 2 3 4 5 6 8 9 10 11 7", gone: ["H-p7"] });
  });

  it("once each has kicked they are all equal again, also when the pad was not told of one; who was sent off is not among them", () => {
    const each = (skip?: number) => {
      const line = Array.from({ length: 22 }, (_, i) => (i % 2 === 0 ? "H+" : "A+"));
      const takers = Object.fromEntries(line.flatMap((_, i) => (i === skip ? [] : [[i, `${i % 2 === 0 ? "H" : "A"}-p${Math.floor(i / 2) + 1}`]])));
      return { line, takers };
    };
    for (const skip of [undefined, 4]) {
      const { line, takers } = each(skip);
      expect(people(viewOf([...LEVEL, ...kicks(line.slice(0, 20).join(" "), takers)], { cfg: KNOCKOUT })).gone, "one is left").toHaveLength(skip === undefined ? 10 : 9);
      expect(people(viewOf([...LEVEL, ...kicks(line.join(" "), takers)], { cfg: KNOCKOUT }))).toEqual({ order: "1 2 3 4 5 6 7 8 9 10 11", gone: [] });
      expect(people(viewOf([...LEVEL, ...kicks([...line, "H+", "A+"].join(" "), { ...takers, 22: "H-p5" })], { cfg: KNOCKOUT }))).toEqual({ order: "1 2 3 4 6 7 8 9 10 11 5", gone: ["H-p5"] });
    }
    const off = [...LEVEL, ...kicks("H+ A+", { 0: "H-p7" }), card("H-p9", "red")];
    expect(people(viewOf(off, { cfg: KNOCKOUT }))).toEqual({ order: "1 2 3 4 5 6 8 10 11 7", gone: ["H-p7"] });
    expect(boardOf(viewOf(off, { cfg: KNOCKOUT, contextOverrides: { "taker:2": "H-p9" } })).taker!.label, "picked, and then sent off").toBe("Who is taking it?");
    // Ten kicks by ten players, one of them then sent off: ten are left, and one of those has not kicked. His kick is not that one's.
    const { line, takers } = each();
    expect(people(viewOf([...LEVEL, ...kicks(line.slice(0, 20).join(" "), takers), card("H-p1", "red")], { cfg: KNOCKOUT }))).toEqual({ order: "11 2 3 4 5 6 7 8 9 10", gone: Array.from({ length: 9 }, (_, i) => `H-p${i + 2}`) });
  });

  it("nobody is asked for without a line-up, or below the level that records players; the kick is there all the same", () => {
    let checked = 0;
    for (const over of [{ lineups: NO_LINEUP }, ...BANDS.map((band) => ({ band }))] as const) {
      const spec = specOf(match("A+", { "taker:1": "H-p8" }, over));
      const asks = !("lineups" in over) && over.band >= 2;
      expect([kicksOf(spec).taker !== null, (spec.context?.slots ?? []).length], JSON.stringify(over).slice(0, 40)).toEqual([asks, asks ? 1 : 0]);
      expect(sent(kicksOf(spec))![0]).toEqual({ by: "H", scored: true, ...(asks ? { person: "H-p8" } : {}) });
      checked++;
    }
    expect(checked).toBe(5);
  });
});

describe("a kick, once it is recorded", () => {
  const view = match("A+");
  const dock = (from: PadHostView, person?: string) => buildDock("football.shootout.kick", from, t, { by: "H", scored: true, ...(person === undefined ? {} : { person }) });

  it("with a taker picked before it nothing is left to ask, so it goes at once, and still nothing once it counts; without him it can take him", () => {
    const picks = { "taker:1": "H-p8" };
    expect([dock(match("A+", picks), "H-p8"), dock(match("A+ H+", picks), "H-p8")]).toEqual([null, null]);
    expect(dock(view)!.chips).toHaveLength(11);
  });

  it("who took it is a question that waits to be opened: by shirt number, those who had kicked last, and none with a name on the kick", () => {
    const [first, , second] = kicks("H+ A+ H+", { 0: "H-p1" }) as [Entry, Entry, Entry];
    const after = viewOf([...LEVEL, first, ...kicks("A+"), second], { cfg: KNOCKOUT });
    const { title, onRequest, note, groups, skip } = footballFollowUp("football.shootout.kick", after, second[1]!, t)!;
    expect([title, onRequest, note, skip]).toEqual(["Who took it?", true, `Scored, ${HOME}`, "Don't know"]);
    expect(groups.flatMap(({ rows }) => rows).map(({ id, lead, note: aside }) => [id, lead, aside])).toEqual([
      ...Array.from({ length: 10 }, (_, i) => [`H-p${i + 2}`, `${i + 2}`, undefined]),
      ["H-p1", "1", "Has kicked"],
    ]);
    expect(groups[0]!.rows[0]!.answer(second[1]!)).toEqual({ by: "H", scored: true, person: "H-p2" });
    expect(footballFollowUp("football.shootout.kick", after, first[1]!, t)).toBeNull();
  });

  it("the last of the eleven: the ten before him have kicked, and he is at the top", () => {
    const eleven = kicks(`${"H+ A+ ".repeat(10)}H+`, Object.fromEntries(Array.from({ length: 10 }, (_, i) => [2 * i, `H-p${i + 1}`])));
    const { groups } = footballFollowUp("football.shootout.kick", viewOf([...LEVEL, ...eleven], { cfg: KNOCKOUT }), eleven.at(-1)![1]!, t)!;
    expect(groups.flatMap(({ rows }) => rows).filter(({ note }) => note === undefined).map(({ id }) => id)).toEqual(["H-p11"]);
  });

  // Every wider pad names him there too, and has no picks.
  it("named on the kick itself the list stays, so a wrong name can be put right; also for somebody who was picked for an earlier kick", () => {
    expect(dock(match("A+ H+"), "H-p8")!.chips).toHaveLength(11);
    expect(dock(match("A+ H+ A+ H+", { "taker:1": "H-p8" }), "H-p8")!.chips).toHaveLength(11);
  });

  it("the picks are kept from kick to kick, over the end of the shoot-out and back, and nowhere else", () => {
    const keeps = footballSkinV3(t).contextOverridesSurvive!;
    const [open, one, won, before, play] = [match(""), match("H+"), match("H+ A- H+ A- H+ A-"), viewOf(LEVEL.slice(0, 3), { cfg: KNOCKOUT }), viewOf([goal("H")], { cfg: KNOCKOUT })].map(({ state }) => state);
    expect([keeps(open, one), keeps(one, open), keeps(one, won), keeps(won, one)]).toEqual([true, true, true, true]);
    expect([keeps(before, open), keeps(open, before), keeps(play, before)]).toEqual([false, false, false]);
  });
});

describe("the end", () => {
  const over = (line: string, more: Over = {}) => specOf(match(line, {}, more));
  it.each([
    ["the home team", "H+ A+ H+ A+ H+ A+ H+ A- H- A-", `${HOME} won 4–3 on penalties`],
    ["the away team, and its kicks are first there too", "H+ A+ H+ A+ H+ A+ H- A+ H-", `${AWAY} won 4–3 on penalties`],
    ["before five each, when the other cannot catch up", "H+ A- H+ A- H+ A-", `${HOME} won 3–0 on penalties`],
    ["in sudden death", "H+ A+ H+ A+ H+ A+ H+ A+ H+ A+ H- A+", `${AWAY} won 6–5 on penalties`],
  ])("%s", (_name, line, result) => {
    const spec = over(line);
    const board = kicksOf(spec);
    expect(phaseOf(match(line))).toBe("done");
    expect(spec.result).toBe(result);
    expect([board.count, board.ask, board.taker, board.keys, board.rest, spec.rows, spec.more ?? []]).toEqual([null, "", null, null, false, [], []]);
    expect(board.rows.flatMap((row) => row.marks)).not.toContain("next");
  });

  it("the marks stay: the kicks nobody had to take, and the last two after the line on both sides", () => {
    expect(kicksOf(over("H+ A- H+ A- H+ A-")).rows.map((row) => row.marks)).toEqual([marks("+++oo"), marks("---oo")]);
    expect(kicksOf(over("H+ A+ H+ A+ H+ A+ H+ A+ H+ A+ H- A+")).rows.map((row) => row.marks)).toEqual([marks("+++++|-"), marks("+++++|+")]);
  });

  it("won on penalties and no kicks to count: said without them", () => {
    // The engine has the kicks of every shoot-out it decides, so this one is made by hand.
    const won = match("H+ A- H+ A- H+ A-");
    const spec = specOf({ ...won, state: { ...(won.state as FootballState), shootout: null } });
    expect([spec.board.kind, spec.result]).toEqual(["clock", `${HOME} won on penalties`]);
  });

  it("abandoned in the shoot-out: the kicks, no keys, and no winner", () => {
    const spec = specOf(viewOf([...LEVEL, ...kicks("H+ A-"), ["core.abandon", { reason: "rain" }]], { cfg: KNOCKOUT }));
    expect([kicksOf(spec).keys, kicksOf(spec).rows.map(({ score }) => score)]).toEqual([null, ["1", "0"]]);
    expect(spec.result).not.toMatch(/won/);
  });
});

describe("More in the shoot-out", () => {
  it("yellow and red for each team, and each is an entry the engine takes there", () => {
    const view = match("H+");
    expect(specOf(view).more!.map(({ label, note }) => [label, note])).toEqual([["Yellow card", HOME], ["Red card", HOME], ["Yellow card", AWAY], ["Red card", AWAY]]);
    let checked = 0;
    for (const { id } of specOf(view).more!) {
      const [colour, side] = id.split("-") as ["yellow" | "red", "home" | "away"];
      const [by, person] = side === "home" ? ["H", "H-p5"] : ["A", "A-p5"];
      const entry = answered(sheetOf(view, id), person);
      expect(entry).toEqual(["football.card", { by, color: colour, person }]);
      const after = viewOf([...LEVEL, ...kicks("H+"), entry], { cfg: KNOCKOUT });
      expect([(after.state as FootballState).cards.at(-1), phaseOf(after)]).toEqual([expect.objectContaining({ side, color: colour, person }), "SHOOTOUT"]);
      checked++;
    }
    expect(checked).toBe(4);
  });

  it("nothing below the engine's level of cards", () => {
    const needed = footballPadRules.eventBands["football.card"]!;
    expect(needed).toBeGreaterThan(0);
    expect(BANDS.map((band) => (specOf(match("H+", {}, { band })).more ?? []).length)).toEqual(BANDS.map((band) => (band >= needed ? 4 : 0)));
  });
});
