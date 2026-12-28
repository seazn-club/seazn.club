// What a tap on ice hockey's phone board records, and what is asked after it: a goal that knows by itself whether it was a power play, its assists, an
// own goal, the goal that goes with a scored shot, a penalty and who serves it, and what is in More. Driven as a scorer does it (`_ice-phone.ts`), and folded by the engine after every tap.
//
// The entries and the questions are typed from the phone pad's hockey design (section 6, B14 and B28) and the rulebook (IIHF 16.2: a minor ends when the
// other team scores with more players on the ice; not from a penalty shot, and not while both teams are equally short).
//
// Ice hockey only, because these are its facts. Field hockey's own flows, and what both share, are in `period-phone-flows.test.ts`.
import { describe, expect, it } from "vitest";
import type { LineupPair } from "@seazn/engine/core";
import { icehockeyPadRules } from "@seazn/engine/pad";
import uiEn from "@/dictionaries/en/ui.json";
import uiEs from "@/dictionaries/es/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import uiNl from "@/dictionaries/nl/ui.json";
import type { MessageKey } from "@/lib/messages";
import { icehockey, periodCfg } from "../../__tests__/_period-fold";
import type { Side } from "../period-shared";
import { IIHF, MODULE, Phone, RECREATIONAL, RUNNING, START, TEAMS, TO_OVERTIME, at, called, clock, goal, id, penalty, skinOf, spokenIn, whistle, without, type Entry, type Match } from "./_ice-phone";

const NOW = at("P1", 300);
const minor = (side: Side, shirt: number, elapsed: number) => penalty(side, "minor", shirt, at("P1", elapsed));
/** The clock reads 15:00: five minutes are played, whatever these entries were. */
function atFive(entries: readonly Entry[] = [], match?: Match): Phone {
  const last = Math.max(0, ...entries.map(([, payload]) => (payload?.at as { elapsed: number } | undefined)?.elapsed ?? 0));
  return new Phone([...RUNNING, ...entries], match).wait(300 - last);
}
const list = (side: Side, ...less: number[]) => {
  const team = (shirts: number[]) => shirts.filter((shirt) => !less.includes(shirt)).map((shirt) => `${shirt} ${called(side, shirt)}`);
  return ["[On the ice]", ...team([1, 2, 3, 4, 5, 6]), "[Bench]", ...team([7, 8])];
};

// ---------------------------------------------------------------------------
// A goal
// ---------------------------------------------------------------------------

describe("a goal is recorded at its tap, with its kind from the strength", () => {
  it("the team with more players: a power play, which ends the penalty; then the scorer and both assists", () => {
    const pad = atFive([minor("away", 3, 240)]);
    expect(pad.strength).toBe("5 v 4");
    pad.press("goal-home");
    expect(pad.entry).toEqual({ by: "H", kind: "pp", at: NOW });
    expect([pad.score, pad.held, pad.strength]).toEqual(["1–0", [], undefined]);

    expect(pad.question).toMatchObject({ title: "Who scored?", note: "Westbrook. The goal is recorded.", skip: "Don't know" });
    expect(pad.question!.switches.map(({ label }) => label)).toEqual(["Power play", "Short-handed", "Penalty shot", "Empty net"]);
    expect(pad.on).toEqual(["Power play"]);
    expect(pad.answers).toEqual([...list("home"), "Own goal, by Eastfield"]);

    pad.answer("Silva");
    expect(pad.question).toMatchObject({ title: "First assist?", note: "Silva scored.", switches: [], skip: "No assist" });
    expect(pad.answers, "not the scorer").toEqual(list("home", 3));
    pad.answer("Hughes");
    expect(pad.question).toMatchObject({ title: "Second assist?", note: "Silva scored, first assist Hughes.", switches: [], skip: "No second assist" });
    expect(pad.answers, "nor the first assist").toEqual(list("home", 3, 4));
    pad.answer("Park");
    expect(pad.entry).toEqual({ by: "H", kind: "pp", person: id("Silva"), assists: [id("Hughes"), id("Park")], at: NOW });
    expect([pad.question, pad.silent], "nothing more, so it goes at once").toEqual([null, true]);
    expect([pad.done().score, pad.held]).toEqual(["1–0", []]);
  });

  it("each question has an id of its own, so that a second tap does not answer the next one", () => {
    const pad = atFive().press("goal-home");
    const ids = [pad.question!.id, pad.answer("Silva").question!.id, pad.answer("Hughes").question!.id];
    expect(new Set(ids).size).toBe(3);
  });

  it("the team with fewer: short-handed, and the penalty stays", () => {
    const pad = atFive([minor("away", 3, 240)]).press("goal-away");
    expect(pad.entry).toEqual({ by: "A", kind: "sh", at: NOW });
    expect([pad.on, pad.score, pad.held, pad.strength]).toEqual([["Short-handed"], "0–1", ["away minor"], "5 v 4"]);
  });

  it("with even teams: no kind, and at 4 v 4 both penalties stay", () => {
    const even = atFive().press("goal-home");
    expect([even.entry, even.on]).toEqual([{ by: "H", at: NOW }, []]);
    const four = atFive([minor("away", 3, 240), minor("home", 3, 240)]);
    expect(four.strength).toBe("4 v 4");
    four.press("goal-home");
    expect([four.entry, four.held, four.strength]).toEqual([{ by: "H", at: NOW }, ["away minor", "home minor"], "4 v 4"]);
  });

  it("a substitute on the ice for the penalty: no kind", () => {
    const pad = atFive([penalty("away", "misconduct", 3, at("P1", 240)), penalty("away", "game_misconduct", 5, at("P1", 240))]).press("goal-home");
    expect([pad.entry, pad.held]).toEqual([{ by: "H", at: NOW }, ["away misconduct", "away game_misconduct"]]);
  });

  it("5 v 3: a power play, and one of the two penalties is over", () => {
    const pad = atFive([minor("away", 3, 230), minor("away", 4, 240)]);
    expect(pad.strength).toBe("5 v 3");
    pad.press("goal-home");
    expect([pad.entry.kind, pad.held, pad.strength, pad.marks("away")]).toEqual(["pp", ["away minor"], "5 v 4", ["2 min #4 1:00"]]);
  });

  it("overtime, 4 v 3: the match is over, the questions stand over the result, and Undo brings the board back", () => {
    const pad = new Phone([...TO_OVERTIME, clock(true, at("OT", 0)), penalty("away", "minor", 3, at("OT", 10))]).wait(20);
    expect(pad.strength).toBe("4 v 3");
    pad.press("goal-home");
    expect(pad.entry).toEqual({ by: "H", kind: "pp", at: at("OT", 30) });
    expect([pad.board.result, pad.key("goal-home")]).toEqual(["Westbrook won 1–0 in overtime", null]);
    expect(pad.question?.title).toBe("Who scored?");
    expect(pad.answer("Silva").question?.title).toBe("First assist?");
    expect(pad.skip("No assist").done().entry).toEqual({ by: "H", kind: "pp", person: id("Silva"), at: at("OT", 30) });
    pad.undo();
    expect([pad.board.result, pad.key("goal-home")?.label, pad.strength]).toEqual([null, "Goal", "4 v 3"]);
  });

  it("is judged at the press: in the penalty's last second yes, once its time is up no, though the engine still holds it", () => {
    const kindAt = (seconds: number) => {
      const pad = new Phone([...RUNNING, minor("away", 3, 180)]).wait(seconds - 180);
      expect(pad.held, "premise").toEqual(["away minor"]);
      return pad.press("goal-home").entry;
    };
    expect([kindAt(299), kindAt(300)]).toEqual([{ by: "H", kind: "pp", at: at("P1", 299) }, { by: "H", at: NOW }]);
  });

  // A penalty never ends by itself then, so every later goal of the match would be marked.
  it("nobody reads the clock: no kind by itself, for either team; the switches are there, off, and the strength stays the engine's", () => {
    const offered = ["Power play", "Short-handed", "Penalty shot", "Empty net"];
    const cases: Record<string, { entries: readonly Entry[]; clock: boolean }> = {
      "no clock in the match": { entries: [START, penalty("away", "minor", 3)], clock: false },
      "a clock in the 1st period only": { entries: [...RUNNING, clock(false, at("P1", 1200)), whistle("P2", at("P1", 1200)), goal("H"), penalty("away", "minor", 3)], clock: false },
      "a clock in this period": { entries: [...RUNNING, minor("away", 3, 240)], clock: true },
    };
    for (const [name, { entries, clock: read }] of Object.entries(cases)) {
      const pad = new Phone(entries);
      expect([pad.strength, pad.marks("away")], `${name}: premise`).toEqual(["5 v 4", [read ? "2 min #3 2:00" : "2 min #3"]]);
      for (const [side, kind, word] of [["home", "pp", "Power play"], ["away", "sh", "Short-handed"]] as const) {
        const tapped = new Phone(entries).press(`goal-${side}`);
        expect([tapped.entry.kind, tapped.on, tapped.question!.switches.map(({ label }) => label)], `${name}, ${side}`).toEqual(read ? [kind, [word], offered] : [undefined, [], offered]);
        if (!read) expect([tapped.toggle(word).entry.kind, tapped.on], `${name}, ${side}, said by the scorer`).toEqual([kind, [word]]);
        const shot = new Phone(entries).press(`shot-${side}`).pick("Scored").skip("Don't know").add("Add the goal");
        expect(shot.entry.kind, `${name}, ${side}, after a shot`).toBe(read ? kind : undefined);
      }
    }
  });

  it("in an intermission with a penalty running on: a power play still", () => {
    const pad = new Phone([...RUNNING, minor("away", 3, 1140), whistle("P2", at("P1", 1200))]).press("goal-home");
    expect(pad.entry).toMatchObject({ by: "H", kind: "pp" });
  });

  it("a match that does not record these kinds gets none, and no switches for them", () => {
    const cfg = periodCfg(MODULE, { goalKinds: ["fg", "og"] });
    const pad = atFive([minor("away", 3, 240)], { cfg }).press("goal-home");
    expect([pad.entry, pad.question!.switches.map(({ label }) => label)]).toEqual([{ by: "H", at: NOW }, ["Empty net"]]);
  });
});

describe("the switches beside Who scored?", () => {
  it("Power play off: the goal has no kind, and the penalty is over all the same", () => {
    const pad = atFive([minor("away", 3, 240)]).press("goal-home").toggle("Power play");
    expect([pad.on, pad.entry]).toEqual([[], { by: "H", at: NOW }]);
    pad.skip("Don't know").done();
    expect([pad.question, pad.entry, pad.held]).toEqual([null, { by: "H", at: NOW }, []]);
  });

  it("Penalty shot on: the other two are off, no assist is asked, and no penalty ends", () => {
    const pad = atFive([minor("away", 3, 240)]).press("goal-home").toggle("Penalty shot");
    expect(pad.on).toEqual(["Penalty shot"]);
    pad.answer("Silva");
    expect([pad.entry, pad.question, pad.silent]).toEqual([{ by: "H", kind: "ps", person: id("Silva"), at: NOW }, null, true]);
    expect([pad.done().held, pad.strength, pad.score]).toEqual([["away minor"], "5 v 4", "1–0"]);
  });

  it("one of the three at a time; Empty net goes with any of them", () => {
    const pad = atFive().press("goal-home");
    const steps: [string, string[]][] = [
      ["Empty net", ["Empty net"]],
      ["Short-handed", ["Short-handed", "Empty net"]],
      ["Power play", ["Power play", "Empty net"]],
      ["Power play", ["Empty net"]],
      ["Empty net", []],
    ];
    for (const [word, on] of steps) expect(pad.toggle(word).on, word).toEqual(on);
    expect(pad.entry).toEqual({ by: "H", at: NOW });
    pad.toggle("Empty net").toggle("Power play").answer("Silva").skip("No assist");
    expect(pad.done().entry).toEqual({ by: "H", emptyNet: true, kind: "pp", person: id("Silva"), at: NOW });
  });
});

describe("the assists", () => {
  it("No assist: the scorer alone, and no second question", () => {
    const pad = atFive().press("goal-home").answer("Silva").skip("No assist");
    expect([pad.question, pad.done().entry]).toEqual([null, { by: "H", person: id("Silva"), at: NOW }]);
  });

  it("No second assist: the first alone", () => {
    const pad = atFive().press("goal-home").answer("Silva", "Hughes").skip("No second assist");
    expect([pad.question, pad.done().entry]).toEqual([null, { by: "H", person: id("Silva"), assists: [id("Hughes")], at: NOW }]);
  });

  it("are not asked in a match that does not record them", () => {
    const pad = atFive([], { cfg: periodCfg(MODULE, { assists: false }) }).press("goal-home").answer("Silva");
    expect([pad.question, pad.silent, pad.entry]).toEqual([null, true, { by: "H", person: id("Silva"), at: NOW }]);
  });

  it("are asked while somebody is left to name", () => {
    const squad = (shirts: number) => ({ ...TEAMS, home: { ...TEAMS.home, slots: TEAMS.home.slots.slice(2, 2 + shirts) } });
    const asked = (shirts: number) => {
      const pad = atFive([], { lineups: squad(shirts) }).press("goal-home").answer("Silva");
      const first = pad.question?.title;
      return [first, first === undefined ? undefined : pad.answer("Hughes").question?.title];
    };
    expect([1, 2, 3].map(asked)).toEqual([[undefined, undefined], ["First assist?", undefined], ["First assist?", "Second assist?"]]);
  });

  it("nobody sent off is in any of the lists", () => {
    const pad = atFive([penalty("home", "game_misconduct", 5, at("P1", 200)), penalty("home", "match", 7, at("P1", 200))]).press("goal-home");
    expect(pad.answers).toEqual([...list("home", 5, 7), "Own goal, by Eastfield"]);
    expect(pad.answer("Silva").answers).toEqual(list("home", 3, 5, 7));
    expect(pad.answer("Hughes").answers).toEqual(list("home", 3, 4, 5, 7));
  });
});

// How a goal was scored says nothing of who scored it, so it changes nothing here.
describe("a goal reads Partial while somebody is still to be named", () => {
  const cases: readonly [name: string, entries: readonly Entry[], more: (pad: Phone) => Phone, goal: object][] = [
    ["even strength", [], (pad) => pad, {}],
    ["a power play", [minor("away", 3, 240)], (pad) => pad, { kind: "pp" }],
    ["short-handed", [minor("home", 5, 240)], (pad) => pad, { kind: "sh" }],
    ["into an empty net", [], (pad) => pad.toggle("Empty net"), { emptyNet: true }],
    ["a power play, into an empty net", [minor("away", 3, 240)], (pad) => pad.toggle("Empty net"), { kind: "pp", emptyNet: true }],
  ];
  const reads = ({ partial, partialOnWide }: Phone) => [partial, partialOnWide];
  for (const [name, entries, more, goal] of cases) {
    it(`${name}: with no scorer and with no assist, and not with both`, () => {
      const tapped = (match?: Match) => more(atFive(entries, match).press("goal-home").addDetail());
      const pad = tapped();
      expect(pad.entry).toEqual({ by: "H", ...goal, at: NOW });
      expect(reads(pad), "no scorer").toEqual([true, true]);
      expect(reads(pad.answer("Silva")), "no assist").toEqual([true, true]);
      expect(reads(pad.answer("Hughes")), "one assist").toEqual([false, false]);
      expect(reads(tapped({ band: 1 })), "a match that takes no names").toEqual([false, false]);
      expect(reads(tapped({ lineups: without("home") })), "nobody to name").toEqual([false, false]);
    });
  }

  it("a penalty shot and an own goal: with no name, and never for want of an assist", () => {
    const shot = atFive().press("goal-home").toggle("Penalty shot");
    expect([reads(shot), reads(shot.answer("Silva"))]).toEqual([[true, true], [false, false]]);
    const own = atFive().press("goal-home").answer("Own goal, by Eastfield");
    expect([reads(own), reads(own.answer("Costa"))]).toEqual([[true, true], [false, false]]);
  });
});

describe("an own goal", () => {
  it("stays with the team whose key was tapped, and asks who put it in; kind, empty net and assists are gone from it", () => {
    const pad = atFive([minor("away", 3, 240)]).press("goal-home").toggle("Empty net").answer("Own goal, by Eastfield");
    expect(pad.question).toMatchObject({ title: "Who put it in?", note: "The goal counts for Westbrook.", switches: [], skip: "Don't know" });
    expect(pad.answers).toEqual(list("away"));
    pad.answer("Costa");
    expect([pad.entry, pad.question, pad.silent]).toEqual([{ by: "A", kind: "og", person: id("Costa"), at: NOW }, null, true]);
    expect([pad.done().score, pad.held]).toEqual(["1–0", []]);
  });

  it("nobody known: Don't know is enough", () => {
    const pad = atFive().press("goal-away").answer("Own goal, by Westbrook").skip("Don't know");
    expect([pad.question, pad.done().entry, pad.score]).toEqual([null, { by: "H", kind: "og", at: NOW }, "0–1"]);
  });
});

// B28
describe("nobody to name", () => {
  const cases: [string, Match][] = [["no line-up", { lineups: without("home", "away") }], ["level 0", { band: 0 }], ["level 1", { band: 1 }]];
  for (const [name, match] of cases) {
    it(`${name}: nothing opens by itself, and Add detail has the switches and Own goal`, () => {
      const pad = atFive([], match).press("goal-home");
      expect([pad.entry, pad.question, pad.silent]).toEqual([{ by: "H", at: NOW }, null, false]);
      pad.addDetail();
      expect(pad.question).toMatchObject({ title: "Goal", note: "Westbrook. The goal is recorded.", skip: "Done", onRequest: true });
      expect([pad.question!.switches.map(({ label }) => label), pad.answers]).toEqual([["Power play", "Short-handed", "Penalty shot", "Empty net"], ["Own goal, by Eastfield"]]);
      expect(pad.toggle("Short-handed").on).toEqual(["Short-handed"]);
      pad.answer("Own goal, by Eastfield");
      expect([pad.entry, pad.question, pad.silent, pad.done().score]).toEqual([{ by: "A", kind: "og", at: NOW }, null, true, "1–0"]);
    });
  }

  it("the other team has a line-up: its own goal asks for the player", () => {
    const pad = atFive([], { lineups: without("home") }).press("goal-home").addDetail().answer("Own goal, by Eastfield");
    expect([pad.question?.title, pad.answers]).toEqual(["Who put it in?", list("away")]);
  });
});

// ---------------------------------------------------------------------------
// A penalty shot, and a shot
// ---------------------------------------------------------------------------

describe("a penalty shot", () => {
  const taken = (outcome: string, entries: readonly Entry[] = [], match?: Match) => atFive(entries, match).press("penalty-shot-home").pick(outcome);

  it("Scored: who took it, and then the goal, with the time of the shot and nothing more to ask", () => {
    const pad = atFive([minor("away", 3, 240)]).press("penalty-shot-home");
    expect([pad.title, pad.says]).toEqual(["How did it end?", []]);
    pad.pick("Scored");
    expect([pad.type, pad.entry]).toEqual(["icehockey.set_piece", { by: "H", kind: "ps", outcome: "scored", at: NOW }]);
    expect([pad.score, pad.question?.title, pad.answers]).toEqual(["0–0", "Who took it?", list("home")]);
    pad.answer("Silva");
    expect(pad.entry).toEqual({ by: "H", kind: "ps", outcome: "scored", person: id("Silva"), at: NOW });
    expect(pad.question).toMatchObject({ title: "Add the goal too?", note: "A penalty shot adds no goal by itself.", switches: [], groups: [], skip: "Not now" });

    pad.wait(25).add("Add the goal");
    expect([pad.type, pad.entry]).toEqual(["icehockey.goal", { by: "H", kind: "ps", person: id("Silva"), at: NOW }]);
    expect([pad.question, pad.silent]).toEqual([null, true]);
    expect([pad.score, pad.held, pad.strength]).toEqual(["1–0", ["away minor"], "5 v 4"]);
    expect(pad.undo().standing.map(([type]) => type), "the goal first").toEqual(["suspension.start", "set_piece"]);
    expect(pad.undo().standing.map(([type]) => type), "then the shot").toEqual(["suspension.start"]);
  });

  it("Not now: no goal", () => {
    const pad = taken("Scored").answer("Silva").skip("Not now").done();
    expect([pad.question, pad.score, pad.standing.length]).toEqual([null, "0–0", 1]);
  });

  it("Don't know leads to the goal as well, which then asks who scored", () => {
    const pad = taken("Scored").skip("Don't know");
    expect(pad.question?.title).toBe("Add the goal too?");
    pad.wait(25).add("Add the goal");
    expect([pad.entry, pad.question?.title, pad.on]).toEqual([{ by: "H", kind: "ps", at: NOW }, "Who scored?", ["Penalty shot"]]);
    expect([pad.answer("Silva").question, pad.done().score]).toEqual([null, "1–0"]);
  });

  it("in a match that does not record goals from one, the goal has no kind of its own", () => {
    const pad = taken("Scored", [], { cfg: periodCfg(MODULE, { goalKinds: ["fg", "og", "pp", "sh"] }) }).answer("Silva").add("Add the goal");
    expect(pad.entry).toEqual({ by: "H", person: id("Silva"), at: NOW });
  });

  it("no line-up: the goal is offered at once", () => {
    const pad = taken("Scored", [], { lineups: without("home") });
    expect(pad.question?.title).toBe("Add the goal too?");
    expect([pad.add("Add the goal").question, pad.score], "nobody to ask for").toEqual([null, "1–0"]);
  });

  it("saved or missed: who took it, and no goal", () => {
    for (const outcome of ["Saved", "Missed"]) {
      const pad = taken(outcome);
      expect(pad.question?.title, outcome).toBe("Who took it?");
      expect([pad.answer("Silva").question, pad.silent], outcome).toEqual([null, true]);
      expect(taken(outcome).skip("Don't know").question, outcome).toBeNull();
    }
  });
});

describe("a shot", () => {
  it("Scored: the goal's kind is worked out as any goal's, at the time of the shot", () => {
    const pad = atFive([minor("away", 3, 240)]).press("shot-home");
    expect(pad.title).toBe("How did it end?");
    pad.pick("Scored").answer("Silva");
    expect(pad.question).toMatchObject({ title: "Add the goal too?", note: "A shot adds no goal by itself." });
    // The penalty's time is up by now. It was not at the shot.
    pad.wait(100).add("Add the goal");
    expect([pad.entry, pad.held, pad.score]).toEqual([{ by: "H", kind: "pp", person: id("Silva"), at: NOW }, [], "1–0"]);
    expect(pad.standing.map(([type]) => type)).toEqual(["suspension.start", "shot", "goal"]);
    expect(pad.question, "the assists are not asked by themselves").toBeNull();
    expect(pad.addDetail().question?.title, "they are behind Add detail").toBe("First assist?");
  });

  it("by the team with fewer it is short-handed, and with even teams it has no kind", () => {
    const added = (entries: readonly Entry[], side: Side, player: string) => atFive(entries).press(`shot-${side}`).pick("Scored").answer(player).add("Add the goal").entry;
    expect(added([minor("away", 3, 240)], "away", "Costa")).toEqual({ by: "A", kind: "sh", person: id("Costa"), at: NOW });
    expect(added([], "home", "Silva")).toEqual({ by: "H", person: id("Silva"), at: NOW });
  });

  it("saved: no goal", () => {
    const pad = atFive().press("shot-home").pick("Saved").answer("Silva");
    expect([pad.question, pad.silent, pad.done().standing.length]).toEqual([null, true, 1]);
  });

  it("without a time, and the clock started since: the goal has the time of the newest entry, not that of the tap", () => {
    const pad = new Phone([START]).press("shot-home").pick("Scored").answer("Silva");
    expect(pad.entry).toEqual({ by: "H", outcome: "scored", person: id("Silva") });
    pad.theirs(clock(true, at("P1", 0))).wait(40).add("Add the goal");
    expect(pad.entry).toEqual({ by: "H", person: id("Silva"), at: at("P1", 0) });
  });

  it("the same with nobody named, and the clock started after Don't know: the offer is made of the match as it is by then", () => {
    const pad = new Phone([START]).press("shot-home").pick("Scored").skip("Don't know");
    pad.theirs(clock(true, at("P1", 0))).wait(40).add("Add the goal");
    expect(pad.entry).toEqual({ by: "H", at: at("P1", 0) });
  });

  it("in a match without a clock neither has a time", () => {
    const pad = new Phone([START]).press("shot-home").pick("Scored").answer("Silva").add("Add the goal");
    expect(pad.entry).toEqual({ by: "H", person: id("Silva") });
  });

  it("is not offered a goal once the match is over", () => {
    const pad = new Phone([...TO_OVERTIME, clock(true, at("OT", 0))]).wait(20).press("shot-home").pick("Scored").answer("Silva");
    pad.theirs(["icehockey.goal", { by: "A", at: at("OT", 25) }]);
    expect(pad.question).toBeNull();
  });
});

// ---------------------------------------------------------------------------
// A penalty
// ---------------------------------------------------------------------------

const [WHO, SERVES, REASON] = ["Who was penalised?", "Who serves it?", "What for?"];
/** Eastfield has a second goalkeeper, on the bench. A player on the bench has no position in the squad: only the line-up says it (B30). */
const TWO_KEEPERS: LineupPair = { ...TEAMS, away: { ...TEAMS.away, slots: TEAMS.away.slots.map((slot, i) => (i === 7 ? { ...slot, positionKey: "G" } : slot)) } };
const KEEPER = called("away", 1);
const given = (classWords: string, match?: Match, entries?: readonly Entry[]) => atFive(entries, match).press("card-away").pick(classWords);
/** Through the questions: a name or a reason, null for the way out, a number for the minutes. Gives what was asked, in order. */
function through(pad: Phone, taps: readonly (string | number | null)[]): readonly string[] {
  const asked: string[] = [];
  for (const tap of taps) {
    const { title, skip } = pad.question!;
    if (asked.at(-1) !== title) asked.push(title);
    if (tap === null) pad.skip(skip);
    else if (typeof tap === "number") pad.step(tap);
    else pad.answer(tap);
  }
  return asked;
}

describe("a penalty", () => {
  it("counts from its class on, before anybody is named", () => {
    const pad = atFive().press("card-away");
    expect(pad.title).toBe("Which penalty?");
    expect([...pad.offers].sort()).toEqual(["Bench minor · 2 min", "Double minor · 4 min", "Game misconduct · Rest of match", "Major · 5 min", "Match penalty · 5 min", "Minor · 2 min", "Misconduct · 10 min"]);
    pad.wait(10).pick("Minor · 2 min");
    expect([pad.entry, pad.strength, pad.marks("away")]).toEqual([{ by: "A", class: "minor", at: NOW }, "5 v 4", ["2 min 1:50"]]);
    expect(pad.question).toMatchObject({ title: WHO, note: "Minor, Eastfield. The penalty is recorded.", skip: "Don't know", switches: [] });
    expect(pad.answers).toEqual(list("away"));
    expect(pad.answer("Reid").question).toMatchObject({ title: REASON, note: "Minor, Reid. The penalty is recorded.", skip: "No reason" });
    expect(pad.done().marks("away")).toEqual(["2 min #3 1:50"]);
  });

  // The rows of the plan's table, and the ways out of each question.
  const ROWS: readonly { name: string; classWords: string; taps: readonly (string | number | null)[]; asked: readonly string[]; entry: Record<string, unknown> }[] = [
    { name: "a minor", classWords: "Minor · 2 min", taps: ["Reid", "Tripping"], asked: [WHO, REASON], entry: { class: "minor", person: id("Reid"), reason: "tripping" } },
    { name: "a bench minor", classWords: "Bench minor · 2 min", taps: ["Novak", "Too many men"], asked: [SERVES, REASON], entry: { class: "bench_minor", servedBy: id("Novak"), reason: "too_many_men" } },
    { name: "a bench minor, nobody known", classWords: "Bench minor · 2 min", taps: [null, null], asked: [SERVES, REASON], entry: { class: "bench_minor" } },
    { name: "a goalkeeper's minor", classWords: "Minor · 2 min", taps: [KEEPER, "Novak", "Tripping"], asked: [WHO, SERVES, REASON], entry: { class: "minor", person: id(KEEPER), servedBy: id("Novak"), reason: "tripping" } },
    { name: "a goalkeeper's minor, nobody known to serve it", classWords: "Minor · 2 min", taps: [KEEPER, null, null], asked: [WHO, SERVES, REASON], entry: { class: "minor", person: id(KEEPER) } },
    { name: "a minor, nobody known", classWords: "Minor · 2 min", taps: [null, "Novak", "Tripping"], asked: [WHO, SERVES, REASON], entry: { class: "minor", servedBy: id("Novak"), reason: "tripping" } },
    { name: "a minor of three minutes, nobody known at all", classWords: "Minor · 2 min", taps: [null, null, 1, "Tripping"], asked: [WHO, SERVES, REASON], entry: { class: "minor", minutes: 3, reason: "tripping" } },
    { name: "a major of four minutes", classWords: "Major · 5 min", taps: ["Reid", -1, null], asked: [WHO, REASON], entry: { class: "major", person: id("Reid"), minutes: 4 } },
    { name: "a game misconduct", classWords: "Game misconduct · Rest of match", taps: ["Reid", null], asked: [WHO, REASON], entry: { class: "game_misconduct", person: id("Reid") } },
    { name: "a game misconduct, nobody known: there is no time to serve", classWords: "Game misconduct · Rest of match", taps: [null, null], asked: [WHO, REASON], entry: { class: "game_misconduct" } },
    { name: "a goalkeeper's game misconduct: the same", classWords: "Game misconduct · Rest of match", taps: [KEEPER, null], asked: [WHO, REASON], entry: { class: "game_misconduct", person: id(KEEPER) } },
    { name: "a goalkeeper's misconduct", classWords: "Misconduct · 10 min", taps: [KEEPER, "Novak", null], asked: [WHO, SERVES, REASON], entry: { class: "misconduct", person: id(KEEPER), servedBy: id("Novak") } },
  ];
  it.each(ROWS)("$name", ({ classWords, taps, asked, entry }) => {
    const pad = given(classWords);
    expect(through(pad, taps)).toEqual(asked);
    expect([pad.question, pad.done().entry]).toEqual([null, { by: "A", ...entry, at: NOW }]);
  });

  it("a major of four minutes is over at 9:00", () => {
    const pad = given("Major · 5 min").answer("Reid").step(-1).done();
    expect([pad.wait(239).strength, pad.marks("away")]).toEqual(["5 v 4", ["5 min #3 0:01"]]);
    expect([pad.wait(1).strength, pad.marks("away")]).toEqual([undefined, []]);
  });

  it("the minutes: What for? stays open at each tap, and the player is not asked again", () => {
    const pad = given("Minor · 2 min").skip("Don't know").skip("Don't know");
    for (const [by, minutes, usual] of [[1, 3, "Usually 2 min"], [1, 4, "Usually 2 min"], [-2, undefined, "The usual time"]] as const) {
      pad.step(by);
      expect([pad.question?.title, pad.question?.stepper?.usual, pad.entry.minutes]).toEqual([REASON, usual, minutes]);
    }
  });

  it("no goalkeeper serves, nor one from the bench, nor the player himself, nor one sent off", () => {
    expect([TWO_KEEPERS.away.slots[0]!.positionKey, icehockey.positions.groups.find(({ key }) => key === "G")?.name], "premise").toEqual(["G", "Goaltender"]);
    const match = { lineups: TWO_KEEPERS };
    expect(given("Bench minor · 2 min", match).answers).toEqual(list("away", 1, 8));
    expect(given("Minor · 2 min", match).skip("Don't know").answers).toEqual(list("away", 1, 8));
    const benched = given("Minor · 2 min", match).answer(called("away", 8));
    expect([benched.question?.title, benched.answers], "the bench goalkeeper's own").toEqual([SERVES, list("away", 1, 8)]);
    expect(given("Bench minor · 2 min", match, [penalty("away", "match", 5, at("P1", 200))]).answers).toEqual(list("away", 1, 5, 8));
    expect(given("Minor · 2 min").answer(called("away", 8)).question?.title, "without his position in the line-up he is a player as any other").toBe(REASON);
  });

  it("Add detail asks a penalty without its player for him, and does not offer who serves it", () => {
    const pad = given("Minor · 2 min");
    through(pad, [null, "Novak", "Tripping"]);
    expect([pad.done().partial, pad.addDetail().question?.title, pad.answers]).toEqual([true, WHO, list("away", 7)]);
    expect([pad.answer("Reid").question, pad.silent, pad.partial]).toEqual([null, true, false]);
  });

  it("no line-up: what for, at once; below level 2 the minutes alone, and nothing for one without any", () => {
    for (const classWords of ["Minor · 2 min", "Bench minor · 2 min"]) {
      expect(given(classWords, { lineups: without("away") }).question, classWords).toMatchObject({ title: REASON, stepper: { value: 2 } });
      expect(given(classWords, { band: 1 }).question, classWords).toMatchObject({ title: "Minutes", groups: [], stepper: { value: 2 }, skip: "Done" });
    }
    const rest = given("Game misconduct · Rest of match", { band: 1 });
    expect([rest.question, rest.silent]).toEqual([null, true]);
  });

  it("one that ends his match says so", () => {
    const notes = ["Minor · 2 min", "Misconduct · 10 min", "Game misconduct · Rest of match", "Match penalty · 5 min"].map((classWords) => given(classWords).question!.note);
    expect(notes).toEqual([
      "Minor, Eastfield. The penalty is recorded.",
      "Misconduct, Eastfield. The penalty is recorded.",
      "Game misconduct, Eastfield. The penalty is recorded. Off for the rest of the match.",
      "Match penalty, Eastfield. The penalty is recorded. Off for the rest of the match.",
    ]);
  });

  it("a player sent off can get another penalty, and is in no other list", () => {
    for (const classWords of ["Game misconduct · Rest of match", "Match penalty · 5 min"]) {
      const pad = given(classWords).answer("Reid").done();
      const lists: Record<string, readonly string[]> = {
        serves: pad.press("card-away").pick("Bench minor · 2 min").answers,
        scored: pad.press("goal-away").answers.filter((name) => !name.startsWith("Own goal")),
        assists: pad.answer("Costa").answers,
        shot: pad.press("shot-away").pick("Saved").answers,
      };
      expect(lists, classWords).toEqual({ serves: list("away", 1, 3), scored: list("away", 3), assists: list("away", 3, 5), shot: list("away", 3) });
      const onIce = [1, 2, 4, 5, 6].map((shirt) => `${shirt} ${called("away", shirt)}`);
      expect([pad.press("swap-away").offers, pad.press("injured-away").offers], classWords).toEqual([onIce, onIce]);
      expect(pad.press("card-away").pick("Minor · 2 min").answers, classWords).toEqual(list("away"));
    }
  });

  it("whoever a question offers, the pad's own panel has too", () => {
    let checked = 0;
    for (const word of list("away").filter((one) => !one.startsWith("["))) {
      const pad = given("Minor · 2 min").answer(word.replace(/^\d+ /, ""));
      expect(pad.partialOnWide, word).toBe(false);
      checked++;
    }
    expect(checked).toBe(TEAMS.away.slots.length);
  });

  it("in an intermission it starts with the period that comes, and the sheet says so", () => {
    const pad = new Phone([...RUNNING, clock(false, at("P1", 1200)), whistle("P2", at("P1", 1200))]).wait(30).press("card-away");
    expect(pad.says).toEqual(["Its time starts with the 2nd period."]);
    expect(pad.pick("Minor · 2 min").entry).toEqual({ by: "A", class: "minor", at: at("P2", 0) });
    const minute = (elapsed: number) => pad.theirs(clock(true, at("P2", elapsed))).strength;
    expect([minute(0), minute(119), minute(120)]).toEqual(["5 v 4", "5 v 4", undefined]);
    expect(new Phone([...TO_OVERTIME]).press("card-away").says).toEqual(["Its time starts with overtime."]);
    expect(atFive().press("card-away").says, "in play there is nothing to say").toEqual([]);
  });

  it("the minutes of every class of both formats: untouched, another number, and back", () => {
    const seen = { classes: 0, minutes: 0, forGood: 0 };
    for (const [name, cfg] of Object.entries({ IIHF, RECREATIONAL })) {
      const { classes } = (cfg as { suspensions: { classes: Record<string, { minutes: number | null }> } }).suspensions;
      const { min, max } = icehockeyPadRules.suspensionMinutes(cfg);
      for (const [index, [classKey, { minutes: usual }]] of Object.entries(classes).entries()) {
        const pad = atFive([], { cfg }).press("card-away");
        expect(pad.offers.length, name).toBe(Object.keys(classes).length);
        const word = pad.offers.find((one) => atFive([], { cfg }).press("card-away").pick(one).entry.class === classKey)!;
        pad.pick(word);
        while (pad.question!.title !== REASON) pad.skip("Don't know");
        const where = `${name}, ${classKey} (${index})`;
        expect(pad.entry, where).toEqual({ by: "A", class: classKey, at: NOW });
        seen.classes++;
        if (usual === null) {
          expect(pad.question!.stepper, where).toBeUndefined();
          seen.forGood++;
          continue;
        }
        expect(pad.question!.stepper, where).toMatchObject({ value: usual, min, max });
        for (let minutes = min; minutes <= max; minutes++) {
          pad.step(minutes - pad.question!.stepper!.value);
          expect(pad.entry, `${where}, ${minutes}`).toEqual({ by: "A", class: classKey, ...(minutes === usual ? {} : { minutes }), at: NOW });
          seen.minutes++;
        }
        expect(pad.step(usual - max).done().entry, `${where}, back`).toEqual({ by: "A", class: classKey, at: NOW });
      }
    }
    console.info(`[icehockey-phone-flows] minutes: ${JSON.stringify(seen)}`);
    // The pad's rule is up to twice the longest of the match: 20 for the six of the IIHF, 4 for the two of a recreational match.
    expect(seen).toEqual({ classes: 9, minutes: 6 * 20 + 2 * 4, forGood: 1 });
  });
});

// ---------------------------------------------------------------------------
// More
// ---------------------------------------------------------------------------

describe("a line change", () => {
  it("who comes off, who goes on, at the time of the first tap", () => {
    const pad = atFive().press("swap-home");
    expect([pad.title, pad.offers]).toEqual(["Coming off", [1, 2, 3, 4, 5, 6].map((shirt) => `${shirt} ${called("home", shirt)}`)]);
    pad.wait(10).pick("3 Silva");
    expect([pad.title, pad.offers]).toEqual(["Going on", ["7 Kaya", `8 ${called("home", 8)}`]]);
    pad.wait(10).pick("7 Kaya");
    expect([pad.type, pad.entry]).toEqual(["core.lineup.substitution", { side: "H", off: id("Silva"), on: { personId: id("Kaya"), slot: "starting", orderNo: 7, positionKey: TEAMS.home.slots[2]!.positionKey }, at: NOW }]);
    expect(pad.question).toBeNull();
    expect(pad.press("goal-home").answers.filter((name) => !name.startsWith("Own goal"))).toEqual(["[On the ice]", ...[1, 2, 4, 5, 6, 7].map((shirt) => `${shirt} ${called("home", shirt)}`), "[Bench]", "3 Silva", `8 ${called("home", 8)}`]);
  });
});

describe("an injured player", () => {
  it("can go off in a team without a bench, where nobody can come on: Injured, and no Line change", () => {
    const noBench: LineupPair = { ...TEAMS, away: { ...TEAMS.away, slots: TEAMS.away.slots.filter(({ slot }) => slot !== "bench") } };
    const rows = (lineups: LineupPair) => atFive([], { lineups }).board.more!.map(({ id: row }) => row).filter((row) => /^(swap|injured)-/.test(row));
    expect([rows(TEAMS), rows(noBench)]).toEqual([["swap-home", "swap-away", "injured-home", "injured-away"], ["swap-home", "injured-home", "injured-away"]]);
    const thin = atFive([], { lineups: noBench });
    expect([thin.board.hidden, thin.press("injured-away").offers.length], "only the tile of the line change is hidden").toEqual([["sub-away"], 6]);
  });

  it("leaves the ice at the time of the tap, and nobody comes on", () => {
    const pad = atFive().press("injured-away");
    expect([pad.title, pad.offers]).toEqual(["Who is injured and can't be replaced?", [1, 2, 3, 4, 5, 6].map((shirt) => `${shirt} ${called("away", shirt)}`)]);
    pad.wait(20).pick("3 Reid");
    expect([pad.type, pad.entry, pad.question]).toEqual(["core.lineup.retirement", { side: "A", personId: id("Reid"), reason: "injured", at: NOW }, null]);
    expect(pad.press("injured-away").offers).not.toContain("3 Reid");
    expect(pad.undo().press("injured-away").offers, "taken back").toContain("3 Reid");
  });

  it("is the entry today's pad makes", () => {
    const pad = atFive();
    const slot = skinOf().swap!(pad.view).find(({ id: one }) => one === "retire-away")!;
    const { type, payload } = slot.buildEvent(id("Reid"), "");
    pad.press("injured-away").pick("3 Reid");
    expect([pad.type, pad.entry]).toEqual([type, { ...(payload as object), at: NOW }]);
  });
});

describe("More", () => {
  const rows = (pad: Phone) => (pad.board.more ?? []).map(({ id: row, label, note }) => [row.replace(/-\d+$/, ""), label, note]);
  const ended = (pad: Phone) => rows(pad).filter(([row]) => row!.startsWith("end"));
  const end = (pad: Phone, label: string) => {
    const found = pad.board.more!.filter((row) => row.label === label);
    expect(found, label).toHaveLength(1);
    return pad.press(found[0]!.id);
  };

  it("has its rows in this order, each with its team", () => {
    const pad = atFive([minor("home", 4, 230), minor("away", 3, 240)]);
    expect(rows(pad)).toEqual([
      ["penalty-shot-home", "Penalty shot", "Westbrook"], ["penalty-shot-away", "Penalty shot", "Eastfield"],
      ["shot-home", "Shot", "Westbrook"], ["shot-away", "Shot", "Eastfield"],
      ["swap-home", "Line change", "Westbrook"], ["swap-away", "Line change", "Eastfield"],
      ["injured-home", "Injured, no sub", "Westbrook"], ["injured-away", "Injured, no sub", "Eastfield"],
      ["end-home-minor", "End early: #4 Hughes", "Minor, Westbrook"], ["end-away-minor", "End early: #3 Reid", "Minor, Eastfield"],
    ]);
  });

  it("a penalty is ended early at one tap, with the time of it; one for good has no row", () => {
    const pad = atFive([minor("away", 3, 240), penalty("away", "game_misconduct", 5, at("P1", 250))]);
    expect(ended(pad)).toEqual([["end-away-minor", "End early: #3 Reid", "Minor, Eastfield"]]);
    end(pad, "End early: #3 Reid");
    expect([pad.type, pad.entry, pad.strength, ended(pad)]).toEqual(["icehockey.suspension.end", { by: "A", class: "minor", person: id("Reid"), at: NOW }, undefined, []]);
  });

  it("one without a player has its class in the row; behind another minor it waits, and that one's row says so", () => {
    const nameless = penalty("away", "minor", null, at("P1", 260));
    expect(ended(atFive([nameless]))).toEqual([["end-away-minor", "End early: Minor", "Eastfield"]]);
    const pad = atFive([minor("away", 3, 240), nameless]);
    expect(ended(pad)).toEqual([["end-away-minor", "End early: #3 Reid", "Minor, Eastfield. Then: Minor"]]);
    end(pad, "End early: #3 Reid");
    expect([ended(pad), pad.strength]).toEqual([[["end-away-minor", "End early: Minor", "Eastfield"]], "5 v 4"]);
    expect(end(pad, "End early: Minor").strength).toBeUndefined();
  });

  it("one behind a minor whose time is up says that it may need a second tap", () => {
    const pad = atFive([penalty("away", "minor", null, at("P1", 100)), penalty("away", "minor", null, at("P1", 210))]).wait(0);
    expect([pad.held.length, ended(pad)], "premise: the engine still holds the first").toEqual([2, [["end-away-minor", "End early: Minor", "Eastfield. If it stays, end it again"]]]);
    end(pad, "End early: Minor");
    if (pad.strength !== undefined) end(pad, "End early: Minor");
    expect([pad.held, ended(pad)]).toEqual([[], []]);
  });

  it("a double minor and a goal: two minutes are left, and the row stays; the second goal ends it", () => {
    const pad = atFive([penalty("away", "double_minor", 3, at("P1", 240))]).press("goal-home").done();
    expect([pad.entry.kind, pad.marks("away"), ended(pad)]).toEqual(["pp", ["4 min #3 2:00"], [["end-away-double_minor", "End early: #3 Reid", "Double minor, Eastfield"]]]);
    pad.wait(10).press("goal-home").done();
    expect([pad.entry.kind, pad.marks("away"), ended(pad)]).toEqual(["pp", [], []]);
  });
});

describe("the time of the first tap", () => {
  /** Every key that asks before it saves. `ends` alone has to say which period it is about, with a clock or without. */
  const FLOWS: readonly { name: string; key: string; picks: readonly string[] }[] = [
    { name: "a penalty", key: "card-away", picks: ["Minor · 2 min"] },
    { name: "a game misconduct", key: "card-away", picks: ["Game misconduct · Rest of match"] },
    { name: "a line change", key: "swap-home", picks: ["3 Silva", "7 Kaya"] },
    { name: "an injured player", key: "injured-away", picks: ["3 Reid"] },
    { name: "a penalty shot", key: "penalty-shot-home", picks: ["Saved"] },
    { name: "a shot", key: "shot-away", picks: ["Saved"] },
  ];
  const answered = (pad: Phone, picks: readonly string[]) => {
    for (const word of picks) pad.wait(20 / picks.length).pick(word);
    return pad.entry.at;
  };
  const shot = (time?: ReturnType<typeof at>): Entry => ["icehockey.shot", { by: "A", outcome: "saved", ...(time === undefined ? {} : { at: time }) }];
  it.each(FLOWS)("$name", ({ key, picks }) => {
    expect(answered(atFive().press(key), picks), "not at an answer").toEqual(NOW);
    expect(answered(atFive().press(key).wait(10).theirs(shot(at("P1", 310))), picks), "never before what another scorer recorded meanwhile").toEqual(at("P1", 310));
    const unread = () => new Phone([START, shot()]).press(key);
    expect(answered(unread(), picks), "nobody reads a clock").toBeUndefined();
    expect(answered(unread().theirs(clock(true, at("P1", 0))), picks), "a clock another scorer starts meanwhile is not the time of the tap").toEqual(at("P1", 0));
  });
});

it("every question has its words in the four languages, and no player's id in it", () => {
  const said: Record<string, string[]> = {};
  for (const [language, dictionary] of Object.entries({ en: uiEn, es: uiEs, fr: uiFr, nl: uiNl })) {
    const words = spokenIn(dictionary);
    const goal = atFive([], { t: words }).press("goal-home");
    const titles = [goal.question!.title, ...goal.question!.groups.flatMap(({ heading }) => heading ?? [])];
    goal.answer("Silva");
    titles.push(goal.question!.title);
    goal.answer("Hughes");
    titles.push(goal.question!.title, goal.question!.note!, goal.question!.skip);
    const shot = atFive([], { t: words }).press("shot-home").pick(words("outcome.scored")).answer("Silva");
    const { title, note, adds, skip } = shot.question!;
    titles.push(title, note!, adds!.label, skip);
    const word = (classKey: string) => words(`pad.icehockey.class.${classKey}` as MessageKey);
    const penalised = (entries: readonly Entry[], classKey: string) => {
      const sheet = new Phone(entries, { t: words }).press("card-away");
      return [sheet.says, sheet.pick(sheet.offers.find((one) => one.startsWith(`${word(classKey)} ·`))!)] as const;
    };
    const [says, inOvertime] = penalised(TO_OVERTIME, "game_misconduct");
    titles.push(...says, inOvertime.question!.note!);
    const [, bench] = penalised(RUNNING, "bench_minor");
    titles.push(bench.question!.title);
    titles.push(...atFive([minor("away", 3, 240)], { t: words }).board.more!.slice(-1).map(({ label }) => label));
    expect(titles.join(" "), language).not.toMatch(/~|pad\.|\{/);
    said[language] = titles;
  }
  expect(new Set(Object.values(said).map((titles) => titles.join())).size, "four languages").toBe(4);
  expect(said.en).toEqual(["Who scored?", "On the ice", "Bench", "First assist?", "Second assist?", "Silva scored, first assist Hughes.", "No second assist", "Add the goal too?", "A shot adds no goal by itself.", "Add the goal", "Not now",
    "Its time starts with overtime.", "Game misconduct, Away. The penalty is recorded. Off for the rest of the match.", "Who serves it?", "End early: #3 Reid"]);
});

it("every pair of penalties, one for each team: the kind goes by which of them leave a team short", () => {
  const { classes } = (IIHF as { suspensions: { classes: Record<string, { teamShort: boolean }> } }).suspensions;
  const short = (classKey: string | null) => (classKey !== null && classes[classKey]!.teamShort ? 1 : 0);
  const every = [null, ...Object.keys(classes)];
  const seen: Record<string, number> = { pp: 0, sh: 0, none: 0 };
  for (const home of every) {
    for (const away of every) {
      const entries = [home === null ? null : penalty("home", home, 3, at("P1", 240)), away === null ? null : penalty("away", away, 3, at("P1", 240))].filter((one) => one !== null);
      const pad = atFive(entries).press("goal-home");
      const more = short(away) - short(home);
      const kind = more > 0 ? "pp" : more < 0 ? "sh" : undefined;
      expect(pad.entry, `${home} against ${away}`).toEqual({ by: "H", ...(kind === undefined ? {} : { kind }), at: NOW });
      seen[kind ?? "none"]!++;
    }
  }
  console.info(`[icehockey-phone-flows] pairs of penalties: ${JSON.stringify(seen)}`);
  // Minor, bench minor, double minor, major and match leave the team short; the two others and none do not.
  expect(seen).toEqual({ pp: 15, sh: 15, none: 34 });
});
