// Football on the phone pad: what each key asks, and the entry that comes of it. Every flow starts at the key of the real board, is answered with the
// real questions' own answers, and its entry is folded by the engine. Entries and words are the approved design's (section 6). Only football: how a
// question is drawn, held and sent is the shared pad's, and has its own tests.
import type { LineupPair } from "@seazn/engine/core";
import { football, type FootballState } from "@seazn/engine/sports/football";
import { describe, expect, it } from "vitest";
import es from "@/dictionaries/es/ui.json";
import { footballCfg, lineupsFor } from "../../__tests__/_football-fold";
import { isPartialDockAnswer } from "../../pad-host";
import type { PhoneBoardKey, PhoneFollowUp } from "../../phone/types";
import type { GuidedSheetSpec, SwapSlot } from "../../types";
import { buildSheets, buildTiles, footballSkinV3 } from "../football";
import { answered, at, BANDS, card, clock, goal, keyOf, KNOCKOUT, NO_LINEUP, numbered, say, sheetOf, SIDES, specOf, sub, t, viewOf, whistle, type Entry, type Over } from "./_football-phone";

const NAMES = { "H-p4": "Reid", "H-p8": "Novak", "H-p9": "Silva", "H-p10": "Hughes", "H-b1": "Kaya", "A-p6": "Costa" };
const LEAGUE = footballCfg();
const BINS = footballCfg({ sinBinMinutes: 10 });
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

/** The first answer there is at every step of a sheet. */
const first = (sheet: GuidedSheetSpec): string[] =>
  sheet.steps.map((step) => {
    if (step.kind === "person") return (step.groups?.flatMap(({ ids }) => ids) ?? step.candidates ?? [])[0]!;
    if (step.kind === "choice") return step.options[0]!.id;
    throw new Error(`a ${step.kind} step`);
  });
const squadSize = (cfg: typeof LEAGUE) => lineupsFor(cfg).away.slots.length;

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
    expect(rows.map(({ id }) => id), "who was taken off is not on it, who came on is").toEqual([...[1, 2, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `H-p${n}`), "H-b1", "own-goal"]);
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
    expect(rowsOf(open!).map(({ id }) => id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 10, 11].map((n) => `H-p${n}`));
  });

  it("who put it in: whose goal it is, the other team's players, and no switch", () => {
    const { open } = asked([], goal("H"), ["own-goal"]);
    expect(open).toMatchObject({ title: "Who put it in?", note: "The goal counts for Westbrook FC.", switches: [], skip: "Don't know" });
    expect(rowsOf(open!).map(({ id }) => id)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `A-p${n}`));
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

  it("nobody knows who: the sheet asks for the offence itself, so that Add detail and the history have the names for it and not that question again", () => {
    const sheet = sheetOf(match([]), "red-away", at("H1", 65));
    for (const [answer, reason] of [["spitting", { reason: "spitting" }], [first(sheet)[1]!, {}]] as const) {
      const entry = answered(sheet, "", answer);
      expect(entry).toEqual(["football.card", { by: "A", color: "red", ...reason, at: at("H1", 65) }]);
      expect(asked([], entry).open).toBeNull();
      const names = skin.dock("football.card", match([entry]), entry[1])!.chips.map(({ labelText }) => labelText);
      expect(names, "eleven on the pitch and the bench").toEqual(expect.arrayContaining(["Costa"]));
      expect(names).toHaveLength(squadSize(LEAGUE));
    }
    expect(answered(sheet, "A-p6"), "a named one is asked after it is recorded").toEqual(["football.card", { by: "A", color: "red", person: "A-p6", at: at("H1", 65) }]);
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

describe("More", () => {
  const [HOME, AWAY] = ["Westbrook FC", "Harbour Town"];
  const bin = (person: string | null, time = 600): Entry => ["football.sinbin.start", { by: person?.slice(0, 1) ?? "H", ...(person === null ? {} : { person }), at: at("H1", time) }];
  const moreOf = (entries: readonly Entry[], over?: Over): readonly PhoneBoardKey[] => specOf(match(entries, over)).more ?? [];
  const rows = (entries: readonly Entry[], over?: Over) => moreOf(entries, over).map(({ label, note }) => [label, note]);
  const both = (label: string) => [[label, HOME], [label, AWAY]];

  it("missed penalty, sin bin, back from it, shot, injured, in that order, with whose it is", () => {
    const entries = [bin("H-p8"), bin("A-p6")];
    expect(rows(entries, { cfg: BINS })).toEqual([
      ...both("Missed penalty"), ...both("Sin bin"), ["Back from the sin bin", "#8 Novak"], ["Back from the sin bin", "#6 Costa"], ...both("Shot"), ...both("Injured, no sub"),
    ]);
    expect(moreOf(entries, { cfg: BINS }).map(({ says }) => says).slice(3, 6)).toEqual([`Sin bin, ${AWAY}`, `Back from the sin bin, #8 Novak, ${HOME}`, `Back from the sin bin, #6 Costa, ${AWAY}`]);
  });

  it("no sin bin in a match without one; somebody in it all the same has his way back", () => {
    expect(rows([])).toEqual([...both("Missed penalty"), ...both("Shot"), ...both("Injured, no sub")]);
    expect(specOf(match([])).hidden).toEqual(expect.arrayContaining(["football.sinbin.start", "football.sinbin.end"]));
    expect(rows([bin("H-p8")]).slice(2, 3)).toEqual([["Back from the sin bin", "#8 Novak"]]);
  });

  it("a team without a line-up has no Injured, and the rest", () => {
    expect(rows([], { cfg: BINS, lineups: without("home", BINS) })).toEqual([...both("Missed penalty"), ...both("Sin bin"), ...both("Shot"), ["Injured, no sub", AWAY]]);
  });

  it("each level has its own rows: a shot is the highest, and below the level of cards there are none", () => {
    expect(BANDS.map((band) => rows([], { band, cfg: BINS }).map(([label]) => label))).toEqual([
      [], [], ["Missed penalty", "Missed penalty", "Sin bin", "Sin bin", "Injured, no sub", "Injured, no sub"], ["Missed penalty", "Missed penalty", "Sin bin", "Sin bin", "Shot", "Shot", "Injured, no sub", "Injured, no sub"],
    ]);
  });

  it("only the cards in the shoot-out, where the ball is not in play and the board has no key for them", () => {
    const level = ["HT", "FT", "ET_HT", "ET_FT"].map(whistle);
    expect(stateOf(level, { cfg: KNOCKOUT }).phase).toBe("SHOOTOUT");
    expect(rows(level, { cfg: KNOCKOUT })).toEqual([["Yellow card", HOME], ["Red card", HOME], ["Yellow card", AWAY], ["Red card", AWAY]]);
  });

  it("no row is off, and the engine takes the entry of every one", () => {
    const played: readonly (readonly [entries: Entry[], over: Over])[] = [
      [[], {}], [[bin("H-p8"), bin(null)], { cfg: BINS, clockAt: at("H1", 700) }], [[bin("H-p8", 2400), whistle("HT")], { cfg: BINS }],
      [[], { cfg: BINS, lineups: without("home", BINS) }], [[], { cfg: BINS, lineups: NO_LINEUP }], [[whistle("HT"), whistle("FT")], { cfg: KNOCKOUT }],
    ];
    let checked = 0;
    for (const [entries, over] of played) {
      const view = match(entries, over);
      for (const { id, press } of specOf(view).more!) {
        const entry = ((): Entry => {
          if (press !== null && "event" in press) return tapped(entries, id, over);
          if (press !== null && "sheet" in press) {
            const sheet = sheetOf(view, id, over.clockAt);
            return answered(sheet, ...first(sheet));
          }
          const tile = buildTiles(view).find((one) => press !== null && "tile" in press && one.id === press.tile)!;
          expect(tile?.disabled !== true && tile.offForLong !== true, id).toBe(true);
          const slot = skin.swap!(view).find((one) => "swap" in tile.action && one.id === tile.action.swap)!;
          const { type, payload } = slot.buildEvent(slot.offCandidates![0]!, "");
          return [type, payload];
        })();
        expect(() => match([...entries, entry], over), `${id}: ${JSON.stringify(entry)}`).not.toThrow();
        checked++;
      }
    }
    console.info(`[football-phone-flows] rows of More, each folded: ${checked}`);
    // By hand: two of each kind there is, one Injured where one team has a line-up, and one way back for each player in the bin.
    expect(checked).toBe(6 + (8 + 2) + (8 + 1) + 7 + 6 + 6);
  });

  it("a missed penalty: who took it, the other team's goalkeeper, what happened; then its offence is behind Add detail and not a question", () => {
    const sheet = sheetOf(match([]), keyOf(match([]), "penalty-away").id, at("H1", 65));
    const entry = answered(sheet, "A-p6", "H-p1", "saved");
    expect(entry).toEqual(["football.penalty", { by: "A", taker: "A-p6", goalkeeper: "H-p1", outcome: "saved", at: at("H1", 65) }]);
    expect(asked([], entry).open).toBeNull();
    expect(skin.dock("football.penalty", match([entry]), entry[1])!.chips.map(({ id }) => id)).toContain("offence:tripping");
    expect(answered(sheet, "", "", "missed")[1], "nobody knows who").toEqual({ by: "A", outcome: "missed", at: at("H1", 65) });
  });

  it("a shot: who took it, what happened, and it is no goal", () => {
    const sheet = sheetOf(match([]), "shot-home", at("H1", 65));
    const outcome = sheet.steps.at(-1)!;
    if (outcome.kind !== "choice") throw new Error("not a list");
    expect(outcome.options.map(({ label }) => t(label))).toEqual(["Saved", "Missed", "Blocked", "Scored"]);
    const entry = answered(sheet, "H-p9", "scored");
    expect(entry).toEqual(["football.shot", { by: "H", taker: "H-p9", outcome: "scored", at: at("H1", 65) }]);
    expect(stateOf([entry]).goals.home).toBe(0);
    expect(answered(sheet, "", "blocked")[1]).toEqual({ by: "H", outcome: "blocked", at: at("H1", 65) });
    const bare = sheetOf(match([], { lineups: NO_LINEUP }), "shot-home");
    expect(answered(bare, "saved"), "no line-up: only what happened").toEqual(["football.shot", { by: "H", outcome: "saved" }]);
  });

  it("a sin bin: the player, the offence, and it ends ten minutes after the press; back is one tap, and he is on the pitch again", () => {
    const over = { cfg: BINS };
    const entry = answered(sheetOf(match([], over), "bin-home", at("H1", 600)), "H-p8", "dissent");
    expect(entry).toEqual(["football.sinbin.start", { by: "H", person: "H-p8", reason: "dissent", at: at("H1", 600) }]);
    expect(stateOf([entry], over).squads.home.sinBin).toMatchObject([{ person: "H-p8", expiresAt: at("H1", 1200) }]);
    const back = tapped([entry], "back-H-p8-home", over);
    expect(back).toEqual(["football.sinbin.end", { by: "H", person: "H-p8" }]);
    const { squads } = stateOf([entry, back], over);
    expect([squads.home.sinBin ?? [], squads.home.onPitch.includes("H-p8")]).toEqual([[], true]);
    expect(moreOf([entry, back], over).some(({ id }) => id.startsWith("back-"))).toBe(false);
  });

  it("a sin bin of a player nobody knows: Don't know, and the entry has no name", () => {
    const sheet = sheetOf(match([], { cfg: BINS }), "bin-home");
    expect(sheet.steps[0]).toMatchObject({ kind: "person", optional: true, noneLabel: "pad.phone.ask.dontKnow" });
    const entry = answered(sheet, "", "dissent");
    expect(entry).toEqual(["football.sinbin.start", { by: "H", reason: "dissent" }]);
    expect(moreOf([entry], { cfg: BINS }).filter(({ id }) => id.startsWith("back-")).map(({ note }) => note)).toEqual([HOME]);
  });

  it("a sin bin of a team without a line-up: only the offence, No reason leaves it out, and its way back says whose it is", () => {
    const over = { cfg: BINS, lineups: without("home", BINS) };
    const sheet = sheetOf(match([], over), "bin-home");
    expect(sheet.steps).toHaveLength(1);
    const bare = answered(sheet, ...first(sheet));
    expect(bare).toEqual(["football.sinbin.start", { by: "H" }]);
    const back = moreOf([bare, bare], over).filter(({ id }) => id.startsWith("back-"));
    expect(back.map(({ label, note }) => [label, note]), "one for each").toEqual([["Back from the sin bin", HOME], ["Back from the sin bin", HOME]]);
    expect(back[0]!.id).not.toBe(back[1]!.id);
  });

  it("nobody left on the pitch of a team with a line-up: no sin bin for it, and no list without a name in it", () => {
    const { home, away } = numbered(lineupsFor(BINS));
    const over = { cfg: BINS, lineups: { home: { ...home, slots: home.slots.slice(0, 1) }, away } };
    const off = [card("H-p1", "red")];
    expect(rows(off, over)).toEqual([...both("Missed penalty"), ["Sin bin", AWAY], ...both("Shot"), ["Injured, no sub", AWAY]]);
    expect(answered(sheetOf(match(off, over), "shot-home"), "saved")[1]).toEqual({ by: "H", outcome: "saved" });
  });

  it("the way back has words of its own: in Spanish the last line's say that it is over, and a key does something", () => {
    const back = specOf(match([bin("H-p8")], { cfg: BINS }), say(es)).more!.find(({ id }) => id.startsWith("back-"))!;
    expect(back.label).toBe("Vuelve de la expulsión temporal");
    expect(back.label).not.toBe(es["pad.football.ribbon.sinbin.end"]);
  });

  it("both sides' keys are their own", () => {
    const ids = moreOf([bin("H-p8"), bin("A-p6")], { cfg: BINS }).map(({ id }) => id);
    expect(new Set(ids).size).toBe(ids.length);
    for (const side of SIDES) expect(answered(sheetOf(match([]), `shot-${side}`), "", "saved")[1]!.by).toBe(side === "home" ? "H" : "A");
  });
});

describe("everybody by shirt number", () => {
  // 8 comes back from the sin bin and 12 comes on for 3: the engine puts both at the end of its list.
  const entries: Entry[] = [["football.sinbin.start", { by: "H", person: "H-p8" }], ["football.sinbin.end", { by: "H", person: "H-p8" }], sub("H-p3", "H-b1")];
  const PITCH = [...[1, 2, 4, 5, 6, 7, 8, 9, 10, 11].map((n) => `H-p${n}`), "H-b1"];
  const view = match(entries, { cfg: BINS });

  it("premise: the engine's own order is another one", () => {
    expect((view.state as FootballState).squads.home.onPitch.slice(-2)).toEqual(["H-p8", "H-b1"]);
  });

  it("in every list the board opens", () => {
    let checked = 0;
    for (const id of ["yellow-home", "red-home", "penalty-home", "bin-home", "shot-home"]) {
      const step = sheetOf(view, id).steps[0]!;
      if (step.kind !== "person") throw new Error(`${id} does not start with people`);
      expect(step.groups?.[0]!.ids ?? step.candidates, id).toEqual(PITCH);
      checked++;
    }
    expect(asked(entries, goal("H"), [], { cfg: BINS }).open!.groups[0]!.rows.map(({ id }) => id).slice(0, -1)).toEqual(PITCH);
    expect(checked).toBe(5);
  });
});

describe("Partial in the history, on the phone and on the wide pad", () => {
  /** Whether this entry still reads Partial, once it is in the match. */
  const partial = (entry: Entry, before: readonly Entry[] = [], over?: Over) => isPartialDockAnswer(skin, entry[0], entry[1]!, match([...before, entry], over));

  it("a card with its player and offence is complete; without one of the two it is not", () => {
    const named = answered(sheetOf(match([]), "yellow-home"), "H-p4");
    const complete: Entry = ["football.card", asked([], named, ["dissent"]).payload];
    expect(complete[1]).toEqual({ by: "H", color: "yellow", person: "H-p4", reason: "dissent" });
    const second: Entry = ["football.card", { by: "H", color: "second_yellow", person: "H-p4", reason: "dissent" }];
    const red: Entry = ["football.card", { by: "A", color: "red", person: "A-p6", reason: "spitting" }];
    expect([partial(complete), partial(second, [complete]), partial(red)]).toEqual([false, false, false]);
    expect(partial(named), "no offence").toBe(true);
    const nameless = answered(buildSheets(match([]), t)["card-home"]!, "yellow", "dissent");
    expect(partial(nameless), "the wide pad's, before anybody is named").toBe(true);
    const chip = skin.dock("football.card", match([nameless]), nameless[1])!.chips.find(({ id }) => id === "person:H-p4")!;
    expect(partial(["football.card", chip.mutate(nameless[1]!)]), "and once he is").toBe(false);
  });

  it("a card with a player and no offence has the offences behind its badge", () => {
    const named = answered(sheetOf(match([]), "yellow-home"), "H-p4");
    const list = skin.dock("football.card", match([named]), named[1])!;
    expect(list.title).toBe("What was the offence?");
    expect(partial(["football.card", list.chips.find(({ id }) => id === "reason:dissent")!.mutate(named[1]!)])).toBe(false);
  });

  it("a missed penalty with taker, goalkeeper and result is complete; without a person there was to name it is not", () => {
    const saved = (...who: [taker: string, goalkeeper: string]) => answered(sheetOf(match([]), keyOf(match([]), "penalty-away").id), ...who, "saved");
    expect([partial(saved("A-p6", "H-p1")), partial(saved("", "H-p1")), partial(saved("A-p6", ""))]).toEqual([false, true, true]);
    const over = { lineups: without("home") };
    const bare = answered(sheetOf(match([], over), keyOf(match([], over), "penalty-away").id), "A-p6", "saved");
    expect(partial(bare, [], over), "their goalkeeper's team gave no line-up").toBe(false);
  });

  it("a goal from a penalty has no assist to name", () => {
    expect([partial(goal("H", { scorer: "H-p9", penalty: true })), partial(goal("H", { penalty: true })), partial(goal("H"))]).toEqual([false, true, true]);
  });
});
