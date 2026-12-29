// What cricket asks on the phone pad, who the Players sheet lists, and what a finished match says. Every state is a real fold
// (`_cricket-fold.ts`); who may bat or bowl next, and every figure, is cricket's own rule, worked out by hand beside its ledger.
import { foldMatch, initSquads, type LineupPair } from "@seazn/engine/core";
import { cricket, type CricketCfg } from "@seazn/engine/sports/cricket";
import { describe, expect, it } from "vitest";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { ballSeq, cricketEnvelopes, cricketLineups, tiedWithSuperOver, type CricketEventSpec } from "../../__tests__/_cricket-fold";
import type { PhoneBoardSpec, PhoneInningsBoard } from "../../phone/types";
import type { PadHostView } from "../../types";
import { buildContext, type TFn } from "../cricket";
import { cricketPhoneBoard } from "../cricket-phone";

const t: TFn = (key, vars) => tRuntime(uiEn as Dict, key as MessageKey, vars);
const T20 = cricket.configSchema.parse({});
const ONE_OVER = tiedWithSuperOver();
const NO_PLAYERS: LineupPair = { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } };

function viewOf(cfg: CricketCfg, specs: readonly CricketEventSpec[], over: Partial<PadHostView> = {}, lineups = cricketLineups()): PadHostView {
  const events = cricketEnvelopes(specs);
  const state = foldMatch(cricket, cfg, lineups, events);
  return {
    cfg, state, summary: cricket.summary(state), phase: "live", band: 3, entitlements: {}, personNames: {}, squads: initSquads(lineups), events,
    contextOverrides: {}, stageKind: null, canOrganise: true, entrantNames: { home: "Riverside", away: "Summit" }, ...over,
  };
}
const spec = (view: PadHostView): PhoneBoardSpec => {
  const built = cricketPhoneBoard(view, t);
  expect(built, "a board to draw").not.toBeNull();
  return built!;
};
const board = (view: PadHostView) => spec(view).board as PhoneInningsBoard;
const question = (view: PadHostView) => spec(view).question;
const picking = (view: PadHostView, contextOverrides: Record<string, string>): PadHostView => ({ ...view, contextOverrides });

const START: CricketEventSpec = ["core.start"];
const TOTAL = (runs: number, legalBalls: number): CricketEventSpec => ["cricket.innings.summary", { runs, wickets: 0, legalBalls }];
const PART: CricketEventSpec = ["cricket.innings.summary", { runs: 8, wickets: 1, legalBalls: 6, partial: true }];
const SO = "cricket.superover.ball";
const H = { striker: "H-1", nonStriker: "H-2", bowler: "A-11" };
const A = { striker: "A-1", nonStriker: "A-2", bowler: "H-11" };
const bowled = (out: string) => ({ wicket: { kind: "bowled", out, bowlerCredited: true } });
function dots(n: number, people: typeof H, type = "cricket.ball"): CricketEventSpec[] {
  const ball = ballSeq();
  return Array.from({ length: n }, () => ball(type, people));
}
/** Both sides make six in their one over: a tie, so a super over. The side that batted second (Summit) bats first in it. */
const TIED = [START, TOTAL(6, 6), TOTAL(6, 6)];
const OPENERS = ["striker", "nonStriker"];

describe("the question", () => {
  it("an innings not begun asks for the openers with the first two of the order marked, then for the bowler with nobody marked", () => {
    const view = viewOf(T20, [START]);
    expect(question(view)).toMatchObject({ slots: OPENERS, preselect: { striker: "H-1", nonStriker: "H-2" } });
    const opened = picking(view, { striker: "H-1", nonStriker: "H-2" });
    expect(question(opened)).toMatchObject({ slots: ["bowler"], preselect: {} });
    expect(question(opened)!.id, "a new question, not the old one still up").not.toBe(question(view)!.id);
    expect(question(picking(opened, { ...opened.contextOverrides, bowler: "A-11" })), "all three picked").toBeNull();
  });

  it("an opener already picked is kept, and the other end is marked with the first batter left", () => {
    expect(question(picking(viewOf(T20, [START]), { nonStriker: "H-1" }))!.preselect).toEqual({ striker: "H-2", nonStriker: "H-1" });
  });

  it("an over complete asks who bowls next; the bowler of that over is blocked, with the reason", () => {
    const view = viewOf(T20, [START, ...dots(6, H)]);
    expect(question(view)).toMatchObject({ slots: ["bowler"], preselect: {}, title: "Over 1 done. Who bowls next?" });
    const { candidates, blocked } = buildContext(view, t)!.slots.find(({ id }) => id === "bowler")!;
    expect(candidates).toHaveLength(11);
    expect(blocked).toEqual({ "A-11": "Bowled the last over" });
    expect(question(picking(view, { bowler: "A-10" }))).toBeNull();
    expect(question(picking(view, { bowler: "A-11" })), "one who may not bowl it is no answer").toMatchObject({ slots: ["bowler"] });
  });

  it("asks nothing mid-over, while a wicket's sheet is open, or when nobody may bowl", () => {
    expect(question(viewOf(T20, [START, ...dots(3, H)]))).toBeNull();
    const over = viewOf(T20, [START, ...dots(6, H)]);
    expect(question({ ...over, sheetOpen: true })).toBeNull();
    const oneBowler = cricketLineups();
    const alone = viewOf(T20, [START, ...dots(6, H)], {}, { ...oneBowler, away: { ...oneBowler.away, slots: oneBowler.away.slots.slice(-1) } });
    expect(question(alone), "a sheet of greyed names would have no answer").toBeNull();
    expect(board(alone).notice).toBe("No bowler is eligible to open the next over.");
  });

  it("a second innings and a super over ask the same, and the title says which innings and who bats", () => {
    const cases: [PadHostView, string, string, string][] = [
      [viewOf(T20, [START]), "Innings 1", "Riverside", "H"],
      [viewOf(T20, [START, TOTAL(150, 120)]), "Innings 2", "Summit", "A"],
      [viewOf(ONE_OVER, TIED), "Super over", "Summit", "A"],
    ];
    let checked = 0;
    for (const [view, innings, side, p] of cases) {
      const asked = question(view)!;
      expect(asked).toMatchObject({ slots: OPENERS, preselect: { striker: `${p}-1`, nonStriker: `${p}-2` } });
      expect(asked.title).toContain(innings);
      expect(asked.title).toContain(side);
      const next = question(picking(view, asked.preselect))!;
      expect(next.slots).toEqual(["bowler"]);
      expect(next.title).toContain(innings);
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("a batter out in an earlier super over is not marked for the next: he may not bat again", () => {
    const ball = ballSeq();
    const first = [ball(SO, { ...A, ...bowled("A-1") }), ball(SO, { ...A, striker: "A-3", ...bowled("A-3") })];
    const view = viewOf(ONE_OVER, [...TIED, ...first, ...dots(6, H, SO), ...dots(6, { ...H, bowler: "A-5" }, SO)]);
    expect(question(view)).toMatchObject({ slots: OPENERS, preselect: { striker: "A-2", nonStriker: "A-4" } });
  });

  describe("after a wicket in a super over, whose fold leaves that end empty", () => {
    const walksIn = (out: string, incoming?: string) => ({ wicket: { kind: "bowled", out, bowlerCredited: true, ...(incoming === undefined ? {} : { incoming }) } });

    it("asks who walks in, with the wicket's own answer marked and nobody put in until it is confirmed", () => {
      const view = viewOf(ONE_OVER, [...TIED, ballSeq()(SO, { ...A, ...walksIn("A-1", "A-7") })]);
      expect(question(view)).toMatchObject({ slots: ["striker"], preselect: { striker: "A-7" }, title: "Who walks in?" });
      // He is first, so the mark is in sight on the shortest screen.
      expect(spec(view).candidates).toEqual({ striker: ["A-7", "A-3", "A-4", "A-5", "A-6", "A-8", "A-9", "A-10", "A-11"] });
      expect(board(view).people.map(({ id }) => id), "the next in the order is not in by himself").toEqual(["A-2", "H-11"]);
      const answered = picking(view, { striker: "A-7" });
      expect(question(answered)).toBeNull();
      expect(board(answered).people.map(({ id }) => id)).toEqual(["A-7", "A-2", "H-11"]);
    });

    it("marks nobody when the wicket named nobody, and asks at the end that is empty", () => {
      const runOut = { wicket: { kind: "runout", out: "A-2", bowlerCredited: false } };
      expect(question(viewOf(ONE_OVER, [...TIED, ballSeq()(SO, { ...A, ...runOut })]))).toMatchObject({ slots: ["nonStriker"], preselect: {} });
    });

    it("the same wicket entered again at the other end is a new question, so an open sheet does not keep the old end", () => {
      const runOut = (out: string) => question(viewOf(ONE_OVER, [...TIED, ballSeq()(SO, { ...A, wicket: { kind: "runout", out, bowlerCredited: false } })]))!;
      expect([runOut("A-1").slots, runOut("A-2").slots]).toEqual([["striker"], ["nonStriker"]]);
      expect(runOut("A-1").id).not.toBe(runOut("A-2").id);
      expect(runOut("A-1").id, "and the same question keeps its id from one render to the next").toBe(runOut("A-1").id);
    });

    it("in a second super over nobody out in the first is offered or marked: the engine refuses him", () => {
      const first = ballSeq();
      const last = ballSeq();
      const specs = [
        ...TIED,
        first(SO, { ...A, ...walksIn("A-1") }),
        first(SO, { ...A, striker: "A-3", ...walksIn("A-3") }),
        ...dots(6, H, SO),
        ...dots(6, { ...H, bowler: "A-5" }, SO),
        last(SO, { striker: "A-2", nonStriker: "A-4", bowler: "H-10", ...walksIn("A-2", "A-1") }),
      ];
      const next = (striker: string) => () => viewOf(ONE_OVER, [...specs, last(SO, { striker, nonStriker: "A-4", bowler: "H-10" })]);
      const view = viewOf(ONE_OVER, specs);
      expect(question(view)).toMatchObject({ slots: ["striker"], preselect: {} });
      const offered = spec(view).candidates!.striker!;
      expect(offered).toEqual(["A-5", "A-6", "A-7", "A-8", "A-9", "A-10", "A-11"]);
      for (const out of ["A-1", "A-2", "A-3"]) expect(next(out), out).toThrow(/already dismissed/);
      expect(next(offered[0]!)).not.toThrow();
      expect(question(picking(view, { striker: "A-1" })), "one who may not bat is no answer").not.toBeNull();
    });

    it("the wicket that ends the innings asks nobody in: the other side opens, or the match is decided", () => {
      const ball = ballSeq();
      const ended = [...TIED, ball(SO, { ...A, bat: 1 }), ball(SO, { ...A, striker: "A-2", nonStriker: "A-1", ...walksIn("A-2", "A-3") }), ball(SO, { ...A, striker: "A-3", nonStriker: "A-1", ...walksIn("A-3") })];
      expect(question(viewOf(ONE_OVER, ended))).toMatchObject({ slots: OPENERS, preselect: { striker: "H-1", nonStriker: "H-2" } });
      const chase = ballSeq();
      const lost = viewOf(ONE_OVER, [...ended, chase(SO, { ...H, ...walksIn("H-1", "H-3") }), chase(SO, { ...H, striker: "H-3", ...walksIn("H-3") })]);
      expect(question(lost)).toBeNull();
      expect(spec(lost).result).toContain("Summit won");
    });
  });

  it("a question is another one when the other side bats: a follow-on enforced while it is up", () => {
    const twoEach = cricket.configSchema.parse({ ballsPerInnings: null, inningsPerSide: 2, maxOversPerBowler: undefined, superOver: false, minOversForResult: 0, followOn: { enabled: true, lead: 200 } });
    const allOut = (runs: number): CricketEventSpec => ["cricket.innings.summary", { runs, wickets: 10, legalBalls: 300 }];
    const before = question(viewOf(twoEach, [START, allOut(400), allOut(50)]))!;
    const after = question(viewOf(twoEach, [START, allOut(400), allOut(50), ["cricket.followon"]]))!;
    expect([before.preselect.striker, after.preselect.striker]).toEqual(["H-1", "A-1"]);
    expect(after.id).not.toBe(before.id);
  });

  it("scored over by over, there is nobody to ask for", () => {
    for (const view of [viewOf(T20, [START], { band: 1 }), viewOf(T20, [START, PART]), viewOf(T20, [START], {}, NO_PLAYERS)]) expect(question(view)).toBeNull();
  });
});

describe("swap strike in More", () => {
  const extra = (view: PadHostView) => spec(view).extraActions.flatMap((row) => ("select" in row ? [row] : []));

  it("one row between balls: it puts the non-striker on strike, and a second tap puts him back", () => {
    const view = viewOf(T20, [START, ...dots(1, H)]);
    expect(extra(view)).toEqual([{ id: "swapStrike", label: "Swap strike", means: "swap in1-home", select: { slotId: "striker", personId: "H-2" } }]);
    const swapped = picking(view, { striker: "H-2" });
    expect(board(swapped).people.map(({ id }) => id)).toEqual(["H-2", "H-1", "A-11"]);
    expect(extra(swapped)[0]!.select).toEqual({ slotId: "striker", personId: "H-1" });
  });

  it("no row before the first ball, in a super over, or once the match is decided", () => {
    for (const view of [viewOf(T20, [START]), viewOf(ONE_OVER, [...TIED, ...dots(1, A, SO)]), viewOf(T20, [START, TOTAL(150, 120), TOTAL(90, 120)])]) expect(extra(view)).toEqual([]);
  });
});

describe("the players", () => {
  const groups = (view: PadHostView) => Object.fromEntries((spec(view).players ?? []).map(({ heading, people }) => [heading, people.map(({ id, figures, mark }) => `${id}${mark === "on" ? "*" : ""} ${figures}`.trim())]));

  it("who is in, out and yet to bat, and who has bowled, with their figures", () => {
    const ball = ballSeq();
    // H-1 hits a four and is bowled next ball; H-3 comes in. Two balls, four runs, one wicket to A-11.
    const view = viewOf(T20, [START, ball("cricket.ball", { ...H, bat: 4, boundary: 4 }), ball("cricket.ball", { ...H, ...bowled("H-1") })]);
    expect(groups(view)).toEqual({
      Batting: ["H-3* 0 (0)", "H-2 0 (0)"],
      Out: ["H-1 4 (2)"],
      "Yet to bat": ["H-4", "H-5", "H-6", "H-7", "H-8", "H-9", "H-10", "H-11"],
      Bowling: ["A-11 0.2-4-1"],
    });
  });

  it("a batter who retired hurt has batted and may come back", () => {
    const view = viewOf(T20, [START, ...dots(2, H), ["cricket.retire", { person: "H-1", reason: "hurt" }]]);
    expect(groups(view).Batting).toEqual(["H-3* 0 (0)", "H-2 0 (0)", "H-1 Retired · 0 (2)"]);
    expect(groups(view)["Yet to bat"]).not.toContain("H-1");
    expect(groups(view).Out).toBeUndefined();
  });

  it("nobody to list when the innings is scored over by over", () => {
    expect(spec(viewOf(T20, [START, PART])).players).toBeNull();
    expect(spec(viewOf(T20, [START], {}, NO_PLAYERS)).players).toBeNull();
  });
});

describe("the result", () => {
  it("names the winner with both scores, and leaves no scoring key", () => {
    const won = spec(viewOf(T20, [START, TOTAL(150, 120), TOTAL(90, 120)]));
    expect(won.result).toContain("Riverside won");
    expect(won.result).toContain("150/0");
    expect(won.result).toContain("90/0");
    expect(won.rows).toEqual([]);
    expect(won.question).toBeNull();
  });

  it("a walkover before a ball names the winner and shows no score, because there is none", () => {
    const walkover = viewOf(T20, [["core.forfeit", { by: "A", reason: "walkover" }]]);
    expect(cricket.outcome(walkover.state as never), "premise: the match is decided").not.toBeNull();
    expect(spec(walkover).result).toMatch(/^Riverside won[^\n]*$/);
  });

  it("says a tie is a tie, and says nothing while the match is on", () => {
    const noSuperOver = cricket.configSchema.parse({ ballsPerInnings: 6, minOversForResult: 1 });
    expect(spec(viewOf(noSuperOver, TIED)).result).toMatch(/^Tie/);
    expect(spec(viewOf(T20, [START, ...dots(1, H)])).result).toBeNull();
    expect(spec(viewOf(T20, [START, TOTAL(150, 120)])).result).toBeNull();
  });
});

describe("the board between innings", () => {
  it("scored over by over: it names the next innings and the side that bats, over that side's first over", () => {
    const cases = [viewOf(T20, [START, TOTAL(150, 120)], { band: 1 }), viewOf(T20, [START, TOTAL(150, 120)], {}, NO_PLAYERS)];
    for (const view of cases) {
      const drawn = board(view);
      expect(drawn).toMatchObject({ title: "Summit", big: "0/0", bigNote: "0.0 overs" });
      expect(drawn.lines.at(-1)).toBe("Innings 2");
      expect(spec(view).rows[0]!.keys).toMatchObject([{ tile: "overSummary" }]);
    }
  });

  it("the openers picked and no ball bowled: 151 to win, off 120 balls", () => {
    const view = picking(viewOf(T20, [START, TOTAL(150, 120)]), { striker: "A-1", nonStriker: "A-2" });
    expect(board(view)).toMatchObject({ title: "Summit", big: "0/0", lines: ["Need 151 from 120 balls", "Innings 2"] });
    // A super over is one over, and its second innings chases its first: a dot over leaves one to win.
    const so = viewOf(ONE_OVER, [...TIED, ...dots(6, A, SO)]);
    expect(board(picking(so, { striker: "H-1", nonStriker: "H-2" })).lines[0]).toBe("Need 1 from 6 balls");
  });

  it("nobody chases in a first innings, begun or not", () => {
    expect(board(viewOf(T20, [START])).lines).toEqual(["Innings 1"]);
  });
});

describe("the strip in a second super over", () => {
  it("shows the balls of this one only, though the same side batted the over before it", () => {
    // Summit then Riverside bat the first super over; Riverside, who batted second, open the next.
    const view = viewOf(ONE_OVER, [...TIED, ...dots(6, A, SO), ...dots(6, H, SO), ...dots(1, { ...H, bowler: "A-10" }, SO)]);
    expect(board(view).title).toBe("Riverside");
    expect(board(view).strip!.chips).toHaveLength(1);
  });
});
