// Football on the phone pad: what each key asks, and the entry that comes of it. Every flow starts at the key of the real board, is answered with the
// real questions' own answers, and its entry is folded by the engine. Entries and words are the approved design's (section 6). Only football: how a
// question is drawn, held and sent is the shared pad's, and has its own tests.
import type { LineupPair } from "@seazn/engine/core";
import { football, type FootballState } from "@seazn/engine/sports/football";
import { describe, expect, it } from "vitest";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import type { PhoneFollowUp } from "../../phone/types";
import type { SwapSlot } from "../../types";
import { buildTiles, footballSkinV3 } from "../football";
import { answered, at, card, clock, goal, keyOf, NO_LINEUP, numbered, sheetOf, sub, t, viewOf, type Entry, type Over } from "./_football-phone";

const NAMES = { "H-p4": "Reid", "H-p8": "Novak", "H-p9": "Silva", "H-p10": "Hughes", "H-b1": "Kaya", "A-p6": "Costa" };
const LEAGUE = footballCfg();
const skin = footballSkinV3(t);

const match = (entries: readonly Entry[], over: Over = {}) => viewOf(entries, { personNames: NAMES, ...over });
const stateOf = (entries: readonly Entry[], over?: Over) => match(entries, over).state as FootballState;
/** Without a line-up for one team. */
const without = (side: "home" | "away", cfg = LEAGUE): LineupPair => ({ ...numbered(lineupsFor(cfg)), [side]: NO_LINEUP[side] });

/** What a key that records at once sends. */
const tapped = (entries: readonly Entry[], id: string, over?: Over): Entry => {
  const view = match(entries, over);
  const { press } = keyOf(view, id);
  const action = press !== null && "event" in press ? press : buildTiles(view).find((tile) => press !== null && "tile" in press && tile.id === press.tile)?.action;
  if (action === undefined || !("event" in action)) throw new Error(`${id} does not record anything by itself`);
  return [action.event.type, action.event.payload];
};
const rowsOf = ({ groups }: PhoneFollowUp) => groups.flatMap(({ rows }) => rows);

/**
 * What the pad asks after this entry, answered in turn: a row by its id, a switch as "switch <id>", or "skip". As the pad does it: the match it asks
 * about has the entry as its key made it, each answer changes the entry, and then it asks again. `open`: the question that is left, null when there is
 * none and the entry goes out.
 */
function asked(entries: readonly Entry[], entry: Entry, answers: readonly string[] = [], over?: Over) {
  const view = match([...entries, entry], over);
  const [type] = entry;
  let payload = entry[1] ?? {};
  const ask = () => skin.phoneFollowUp!(type, view, payload);
  let open = ask();
  const titles: string[] = [];
  for (const answer of answers) {
    if (open === null) throw new Error(`"${answer}" is left, and nothing is asked`);
    if (titles.at(-1) !== open.title) titles.push(open.title);
    if (answer === "skip") {
      open = null;
      continue;
    }
    const given = answer.startsWith("switch ") ? open.switches.find(({ id }) => `switch ${id}` === answer) : rowsOf(open).find(({ id }) => id === answer);
    if (given === undefined) throw new Error(`${answer} is not in "${open.title}"`);
    payload = given.answer(payload);
    open = ask();
  }
  const done: Entry = [type, payload];
  return { payload, titles, open, state: stateOf([...entries, done], over) };
}

describe("a goal", () => {
  const FLOWS: readonly { name: string; key: "goal-home" | "goal-away"; answers: string[]; titles: string[]; payload: Record<string, unknown>; score: [home: number, away: number] }[] = [
    { name: "its scorer, then who assisted", key: "goal-home", answers: ["H-p9", "H-p10"], titles: ["Who scored?", "Who assisted?"], payload: { by: "H", scorer: "H-p9", assist: "H-p10" }, score: [1, 0] },
    { name: "Don't know, and nothing is asked about an assist", key: "goal-home", answers: ["skip"], titles: ["Who scored?"], payload: { by: "H" }, score: [1, 0] },
    { name: "a scorer and No assist", key: "goal-away", answers: ["A-p6", "skip"], titles: ["Who scored?", "Who assisted?"], payload: { by: "A", scorer: "A-p6" }, score: [0, 1] },
    { name: "a penalty has a scorer and no assist", key: "goal-home", answers: ["switch penalty", "H-p9"], titles: ["Who scored?"], payload: { by: "H", scorer: "H-p9", penalty: true }, score: [1, 0] },
    { name: "a penalty by nobody knows who", key: "goal-home", answers: ["switch penalty", "skip"], titles: ["Who scored?"], payload: { by: "H", penalty: true }, score: [1, 0] },
    { name: "Penalty on and off again is no penalty", key: "goal-home", answers: ["switch penalty", "switch penalty", "H-p9", "H-p10"], titles: ["Who scored?", "Who assisted?"], payload: { by: "H", scorer: "H-p9", assist: "H-p10" }, score: [1, 0] },
    { name: "an own goal is by the other team, and the team tapped keeps it", key: "goal-home", answers: ["own-goal", "A-p6"], titles: ["Who scored?", "Who put it in?"], payload: { by: "A", ownGoal: true, scorer: "A-p6" }, score: [1, 0] },
    { name: "the other way round, by nobody knows who", key: "goal-away", answers: ["own-goal", "skip"], titles: ["Who scored?", "Who put it in?"], payload: { by: "H", ownGoal: true }, score: [0, 1] },
    { name: "an own goal is no penalty", key: "goal-home", answers: ["switch penalty", "own-goal", "A-p6"], titles: ["Who scored?", "Who put it in?"], payload: { by: "A", ownGoal: true, scorer: "A-p6" }, score: [1, 0] },
  ];
  it.each(FLOWS)("$name", ({ key, answers, titles, payload, score }) => {
    const made = asked([], tapped([], key), answers);
    expect(made.titles).toEqual(titles);
    expect(made.payload).toEqual(payload);
    expect(made.open, "nothing is left to ask, so it is sent").toBeNull();
    expect([made.state.goals.home, made.state.goals.away]).toEqual(score);
  });

  it("who scored: the team, that it is recorded, Penalty, then the players on the pitch by number and name, then Own goal; away's list for away", () => {
    const { open } = asked([sub("H-p3", "H-b1")], goal("H"));
    expect(open).toMatchObject({ title: "Who scored?", note: "Westbrook FC. The goal is recorded.", skip: "Don't know" });
    expect(open!.switches.map(({ id, label, on }) => [id, label, on])).toEqual([["penalty", "Penalty", false]]);
    const rows = rowsOf(open!);
    expect(rows.map(({ id }) => id).sort(), "who was taken off is not on it, who came on is").toEqual([...[1, 2, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `H-p${n}`), "H-b1", "own-goal"].sort());
    expect(rows.find(({ id }) => id === "H-p9")).toMatchObject({ lead: "9", label: "Silva" });
    expect(rows.find(({ id }) => id === "H-p9")!.note).toBeUndefined();
    expect([rows.at(-1)!.id, rows.at(-1)!.label, rows.at(-1)!.note]).toEqual(["own-goal", "Own goal", "Harbour Town"]);
    expect(asked([], goal("H"), ["switch penalty"]).open!.switches[0]!.on, "and it shows that it is on").toBe(true);
    const away = asked([], goal("A")).open!;
    expect([away.note, rowsOf(away)[0]!.id, rowsOf(away).at(-1)!.note]).toEqual(["Harbour Town. The goal is recorded.", "A-p1", "Westbrook FC"]);
  });

  it("who assisted: who scored is said, and is not in the list", () => {
    const { open } = asked([], goal("H"), ["H-p9"]);
    expect(open).toMatchObject({ title: "Who assisted?", note: "Silva scored.", switches: [], skip: "No assist" });
    expect(rowsOf(open!).map(({ id }) => id).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10, 11].map((n) => `H-p${n}`).sort());
  });

  it("who put it in: whose goal it is, the other team's players, and no switch", () => {
    const { open } = asked([], goal("H"), ["own-goal"]);
    expect(open).toMatchObject({ title: "Who put it in?", note: "The goal counts for Westbrook FC.", switches: [], skip: "Don't know" });
    expect(rowsOf(open!).map(({ id }) => id).sort()).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `A-p${n}`).sort());
  });

  it("each question is a new one for the guard against a second tap", () => {
    const ids = [[], ["H-p9"], ["own-goal"]].map((answers) => asked([], goal("H"), answers).open!.id);
    expect(new Set(ids).size).toBe(3);
  });

  /** What is behind *Add detail* when no question opens. */
  const detail = (entry: Entry, over?: Over) => skin.dock("football.goal", match([entry], over), entry[1])?.chips.map(({ id }) => id);

  it("below the level that records players nothing is asked, and Add detail has Own goal and Penalty", () => {
    for (const band of [0, 1] as const) {
      expect(asked([], goal("H"), [], { band }).open, `band ${band}`).toBeNull();
      expect(detail(goal("H"), { band }), `band ${band}`).toEqual(["ownGoal", "penalty"]);
    }
  });

  it("a team without a line-up: nothing is asked, and Add detail has the same two; an own goal that team put in is not asked about either", () => {
    const lineups = without("home");
    expect(asked([], goal("H"), [], { lineups }).open).toBeNull();
    expect(detail(goal("H"), { lineups })).toEqual(["ownGoal", "penalty"]);
    const own = asked([], goal("A"), ["own-goal"], { lineups });
    expect([own.payload, own.open, own.state.goals]).toEqual([{ by: "H", ownGoal: true }, null, { home: 0, away: 1 }]);
  });
});

describe("a card", () => {
  const OFFENCE = "What was the offence?";
  /** The offences of the engine's own form for a card. */
  const offences = football.padSpec!(LEAGUE).panels.flatMap(({ actions }) => actions).find(({ type }) => type === "football.card")!.fields.flatMap((field) => (field.kind === "enum" && field.path === "reason" ? field.values : []));

  it("the player saves it, and then the offence is asked for; the entry has both", () => {
    const entry = answered(sheetOf(match([]), "yellow-home", at("H1", 65)), "H-p4");
    const why = asked([], entry).open!;
    expect(why).toMatchObject({ title: OFFENCE, note: "Yellow card, Reid. The card is recorded.", switches: [], skip: "No reason" });
    expect(offences.length).toBeGreaterThan(0);
    expect(rowsOf(why).map(({ id }) => id)).toEqual(offences);
    expect(rowsOf(why)[1]!.label).toBe("Dissent");
    const made = asked([], entry, ["dissent"]);
    expect([made.payload, made.open]).toEqual([{ by: "H", color: "yellow", person: "H-p4", reason: "dissent", at: at("H1", 65) }, null]);
    expect(made.state.cards).toMatchObject([{ side: "home", color: "yellow", person: "H-p4", reason: "dissent" }]);
  });

  it("a second yellow: his row says that he is off with it, and he leaves the pitch", () => {
    const booked = [card("H-p4", "yellow")];
    const sheet = sheetOf(match(booked), "yellow-home");
    const step = sheet.steps[0]!;
    if (step.kind !== "person") throw new Error("not a list of people");
    expect([step.candidateMeta!["H-p4"]!.tag, step.candidateMeta!["H-p9"]!.tag]).toEqual(["Second yellow, sent off", undefined]);
    const made = asked(booked, answered(sheet, "H-p4"), ["skip"]);
    expect(made.payload).toEqual({ by: "H", color: "second_yellow", person: "H-p4" });
    expect(made.state.squads.home.onPitch).toHaveLength(10);
    expect(made.state.squads.home.onPitch).not.toContain("H-p4");
    expect(asked(booked, answered(sheet, "H-p4")).open!.note).toBe("Second yellow, Reid. The card is recorded.");
  });

  it("a red for somebody on the bench, No reason", () => {
    const made = asked([], answered(sheetOf(match([]), "red-home"), "H-b1"), ["skip"]);
    expect([made.titles, made.payload]).toEqual([[OFFENCE], { by: "H", color: "red", person: "H-b1" }]);
    expect(made.state.squads.home.sentOff).toEqual(["H-b1"]);
  });

  it("nobody knows who: the team is said in the place of the name, and the offence is still asked for", () => {
    const made = asked([], answered(sheetOf(match([]), "red-away"), ""), ["spitting"]);
    expect(asked([], answered(sheetOf(match([]), "red-away"), "")).open!.note).toBe("Red card, Harbour Town. The card is recorded.");
    expect(made.payload).toEqual({ by: "A", color: "red", reason: "spitting" });
  });

  it("a team without a line-up: the offence is the only question, No reason is its first answer, and nothing is asked after it", () => {
    const over = { lineups: without("home") };
    const sheet = sheetOf(match([], over), "yellow-home");
    const [step, ...more] = sheet.steps;
    if (step!.kind !== "choice") throw new Error("not a list of offences");
    expect([more, step!.title, step!.options.map(({ label }) => t(label))[0], step!.options.length]).toEqual([[], "pad.football.sheet.card.reason.title", "No reason", offences.length + 1]);
    for (const [answer, payload] of [[step!.options[0]!.id, { by: "H", color: "yellow" }], ["dissent", { by: "H", color: "yellow", reason: "dissent" }]] as const) {
      const made = asked([], answered(sheet, answer), [], over);
      expect([made.payload, made.open, made.state.cards.length]).toEqual([payload, null, 1]);
    }
  });

  it("everybody sent off: one line says that there is nobody, and nothing can be sent; the other team has its list", () => {
    const { home, away } = numbered(lineupsFor(LEAGUE));
    const alone = match([card("H-p1", "red")], { lineups: { home: { ...home, slots: home.slots.slice(0, 1) }, away } });
    for (const id of ["yellow-home", "red-home"]) {
      const [step, ...more] = sheetOf(alone, id).steps;
      if (step!.kind !== "choice") throw new Error("not a line");
      expect([more, step!.options, t(step!.hintKey!)], id).toEqual([[], [], "Nobody is on the pitch to book"]);
    }
    expect(sheetOf(alone, "yellow-away").steps[0]!.kind).toBe("person");
  });
});

describe("a substitution", () => {
  const slotOf = (entries: readonly Entry[], over?: Over): SwapSlot => {
    const view = match(entries, over);
    const { press } = keyOf(view, "sub-home");
    return skin.swap!(view).find(({ id }) => press !== null && "tile" in press && id === press.tile)!;
  };

  it("who comes off, who comes on, at the time of the clock", () => {
    const started = [clock("H1", 0, true)];
    const { type, payload } = slotOf(started, { clockAt: at("H1", 1421) }).buildEvent("H-p9", "H-b1");
    expect([type, payload]).toEqual(["football.sub", { by: "H", off: "H-p9", on: "H-b1", at: at("H1", 1421) }]);
    expect(stateOf([...started, [type, payload]]).squads.home.onPitch).toContain("H-b1");
  });

  it("who was taken off stays in the list, and cannot come on; with rolling substitutions he can", () => {
    const used = [sub("H-p9", "H-b1")];
    const { candidates, blocked } = slotOf(used);
    expect([candidates, blocked]).toEqual([["H-b2", "H-p9"], { "H-p9": "Already substituted off" }]);
    const cfg = footballCfg({ rollingSubs: true });
    const rolling = slotOf(used, { cfg });
    expect([rolling.candidates!.includes("H-p9"), rolling.blocked]).toEqual([true, {}]);
    const { type, payload } = rolling.buildEvent("H-b1", "H-p9");
    expect(stateOf([...used, [type, payload]], { cfg }).squads.home.onPitch).toContain("H-p9");
  });
});
