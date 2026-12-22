// The match detail under the balls on the phone pad (the over before this one, and three figures), and the Change button beside the
// bowler. Every state is a real fold (`_cricket-fold.ts`); every expected figure is counted by hand beside its ledger.
import { foldMatch, initSquads, type LineupPair } from "@seazn/engine/core";
import { cricket, type CricketCfg } from "@seazn/engine/sports/cricket";
import { describe, expect, it } from "vitest";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { ballSeq, cricketEnvelopes, cricketLineups, tiedWithSuperOver, type CricketEventSpec } from "../../__tests__/_cricket-fold";
import type { PhoneInningsBoard } from "../../phone/types";
import type { PadHostView } from "../../types";
import { cricketSkinV3, refusedEventTypes, type TFn } from "../cricket";

const t: TFn = (key, vars) => tRuntime(uiEn as Dict, key as MessageKey, vars);
const T20 = cricket.configSchema.parse({});
const TEST = cricket.configSchema.parse(cricket.variants.test);
const HUNDRED = cricket.configSchema.parse(cricket.variants.hundred);
const ONE_OVER = tiedWithSuperOver();
const NAMES = { "H-2": "Bala Krishnan", "H-3": "Cara Jones", "A-10": "Hugo Marsh", "A-11": "Grace Holt", "H-10": "Isla Reid", "H-11": "Jay Boyd" };

function viewOf(cfg: CricketCfg, specs: readonly CricketEventSpec[], over: Partial<PadHostView> = {}, lineups = cricketLineups()): PadHostView {
  const events = cricketEnvelopes(specs);
  const state = foldMatch(cricket, cfg, lineups, events);
  return {
    cfg, state, summary: cricket.summary(state), phase: "live", band: 3, entitlements: {}, personNames: NAMES, squads: initSquads(lineups), lineups, events,
    contextOverrides: {}, stageKind: null, canOrganise: true, entrantNames: { home: "Riverside", away: "Summit" }, ...over,
  };
}
const board = (view: PadHostView) => cricketSkinV3(t).phoneBoard!(view, t)!.board as PhoneInningsBoard;
const picking = (view: PadHostView, contextOverrides: Record<string, string>): PadHostView => ({ ...view, contextOverrides });
/** The three figures as they read on the board, by their label. */
const facts = (view: PadHostView) => Object.fromEntries(board(view).facts.map(({ label, who, value }) => [label, who === undefined ? value : `${who} ${value}`]));
const NOTHING = { previous: null, facts: [] };

const START: CricketEventSpec = ["core.start"];
const CLOSE: CricketEventSpec = ["cricket.innings.close", { reason: "other" }];
const TOTAL = (runs: number, legalBalls: number): CricketEventSpec => ["cricket.innings.summary", { runs, wickets: 0, legalBalls }];
const PART: CricketEventSpec = ["cricket.innings.summary", { runs: 8, wickets: 1, legalBalls: 6, partial: true }];
const CHANGE = (bowler: string): CricketEventSpec => ["cricket.bowler.change", { bowler, reason: "incapacitated" }];
const SO = "cricket.superover.ball";
const H = { striker: "H-1", nonStriker: "H-2", bowler: "A-11" };
const A = { striker: "A-1", nonStriker: "A-2", bowler: "H-11" };
type Ball = Parameters<ReturnType<typeof ballSeq>>[1];
/** Balls in a row from the first of an innings, by the people given. */
const balls = (people: typeof H, each: readonly Partial<Ball>[], type = "cricket.ball", bpo = 6): CricketEventSpec[] => {
  const ball = ballSeq(bpo);
  return each.map((one) => ball(type, { ...people, ...one }));
};
const dots = (n: number, people: typeof H, type?: string) => balls(people, Array.from({ length: n }, () => ({})), type);
/** Both sides made six in their one over, so a super over is due. Summit batted second and opens it. */
const TIED = [START, TOTAL(6, 6), TOTAL(6, 6)];

/**
 * One over with everything in it, by A-11 (Grace Holt), then a single off A-10 (Hugo Marsh). By hand, after each entry:
 *
 *   entry                                        of the over   score   extras   balls that count
 *   1  a single                                       1         1/0      0        1
 *   2  a wide and a run on it                         2         3/0      2        1
 *   3  a no-ball, two off the bat                     3         6/0      3        1
 *   4  two byes                                       2         8/0      5        2
 *   5  five penalty runs                              5        13/0     10        3
 *   6  a single, H-2 run out, H-3 walks in            1        14/1     10        4
 *   7  a six, taken back by entry 8                   -        14/1     10        4
 *   9  a dot ball                                     0        14/1     10        5
 *  10  H-1 retires hurt: no wicket, no ball           -        14/1     10        5
 *  11  a four                                         4        18/1     10        6
 *  12  the next over: a single                        -        19/1     10        7
 */
const EVERYTHING: CricketEventSpec[] = (() => {
  const ball = ballSeq();
  const type = "cricket.ball";
  const runOut = { kind: "runout", out: "H-2", bowlerCredited: false, incoming: "H-3", fielder: "A-4" };
  const six = ballSeq();
  for (let i = 0; i < 4; i++) six(type, H);
  const pair = { striker: "H-1", nonStriker: "H-3", bowler: "A-11" };
  const after = { striker: "H-4", nonStriker: "H-3" };
  return [
    START,
    ball(type, { ...H, bat: 1 }),
    ball(type, { ...H, striker: "H-2", nonStriker: "H-1", extras: { kind: "wide", runs: 2 } }),
    ball(type, { ...H, bat: 2, extras: { kind: "noball", runs: 1 } }),
    ball(type, { ...H, extras: { kind: "bye", runs: 2 } }),
    ball(type, { ...H, extras: { kind: "penalty", runs: 5 } }),
    ball(type, { ...H, bat: 1, wicket: runOut }),
    six(type, { ...pair, bat: 6, boundary: 6 }),
    ["core.void", {}, "e-7"],
    ball(type, pair),
    ["cricket.retire", { person: "H-1", reason: "hurt" }],
    ball(type, { ...after, bowler: "A-11", bat: 4, boundary: 4 }),
    ball(type, { ...after, bowler: "A-10", bat: 1 }),
  ];
})();

describe("the over before this one", () => {
  it("everything it cost, its balls as the strip drew them, and who bowled it", () => {
    const view = viewOf(T20, EVERYTHING);
    expect(board(view).big, "premise: the ledger is the one counted above").toBe("19/1");
    const { previous } = board(view);
    expect(previous).toMatchObject({ label: "Over 1, Grace Holt", total: "18 runs" });
    // The strip, one ball before the over ended, and that ball.
    const during = board(viewOf(T20, EVERYTHING.slice(0, -2))).strip!;
    expect(during, "premise: seven balls in sight, the one taken back not among them").toMatchObject({ label: "Over 1", chips: { length: 7 } });
    expect(previous!.chips).toEqual([...during.chips, { text: "4", tone: "boundary" }]);
  });

  it("is there from the moment the over ends, not a ball later, and Undo of that ball takes it away again", () => {
    const over = [START, ...dots(5, H), balls(H, [{}, {}, {}, {}, {}, { bat: 1 }]).at(-1)!];
    expect(board(viewOf(T20, over)).previous).toMatchObject({ label: "Over 1, Grace Holt", total: "1 run", chips: { length: 6 } });
    expect(board(viewOf(T20, over)).strip).toMatchObject({ label: "Over 2", chips: [] });
    expect(board(viewOf(T20, [...over, ["core.void", {}, "e-6"]])).previous).toBeNull();
  });

  it("two overs back is not shown, and an over is as long as the format says", () => {
    const ball = ballSeq(5);
    const overs = [START, ...Array.from({ length: 11 }, (_, i) => ball("cricket.ball", { ...H, bowler: i < 5 ? "A-11" : i < 10 ? "A-10" : "A-9", bat: i < 5 ? 2 : 0 }))];
    const drawn = board(viewOf(HUNDRED, overs));
    expect(drawn.strip!.label).toBe("Over 3");
    expect(drawn.previous).toMatchObject({ label: "Over 2, Hugo Marsh", total: "0 runs", chips: { length: 5 } });
  });

  it("after a change in the middle of it, it is in the name of the bowler who finished it", () => {
    const six = dots(6, H);
    const after = six.slice(3).map(([type, payload]) => [type, { ...(payload as object), bowler: "A-10" }] as CricketEventSpec);
    expect(board(viewOf(T20, [START, ...six.slice(0, 3), CHANGE("A-10"), ...after])).previous!.label).toBe("Over 1, Hugo Marsh");
  });

  it("is of the same innings, whoever batted in the one before: a chase, a follow-on, a super over and the next one", () => {
    const whole = [START, ...balls(H, [{ bat: 4 }, {}, {}, {}, {}, {}]), CLOSE];
    const cases: [string, CricketCfg, CricketEventSpec[]][] = [
      ["a chase", T20, [...whole, ...dots(1, A)]],
      ["a follow-on, the same side twice", TEST, [START, TOTAL(300, 300), ...dots(6, A), CLOSE, ["cricket.followon"], ...dots(1, A)]],
      ["a super over", ONE_OVER, [...TIED, ...dots(1, A, SO)]],
      ["a super over after two innings scored ball by ball", ONE_OVER, [START, ...dots(6, H), ...dots(6, A), ...dots(1, A, SO)]],
      ["a second super over, the same side twice", ONE_OVER, [...TIED, ...dots(6, A, SO), ...dots(6, H, SO), ...dots(1, { ...H, bowler: "A-10" }, SO)]],
    ];
    let checked = 0;
    for (const [name, cfg, specs] of cases) {
      const drawn = board(viewOf(cfg, specs));
      expect(drawn.strip!.chips, `${name}: premise, one ball in`).toHaveLength(1);
      expect(drawn.previous, name).toBeNull();
      checked++;
    }
    expect(checked).toBe(5);
    const chase = board(viewOf(T20, [...whole, ...balls(A, [{ bat: 2 }, {}, {}, {}, {}, {}])]));
    expect(chase.previous, "and the chase gets its own").toMatchObject({ label: "Over 1, Jay Boyd", total: "2 runs" });
  });
});

describe("a ball taken back from an over that is finished: the balls after it move up, as the engine counts them", () => {
  const texts = (chips: readonly { text: string }[] | undefined) => (chips ?? []).map(({ text }) => text).join(" ");
  /** What the board says of the two overs: the one before with its runs, and the one under way. */
  const overs = (view: PadHostView) => {
    const { previous, strip } = board(view);
    return [previous && `${previous.label}: ${texts(previous.chips)} = ${previous.total}`, `${strip!.label}: ${texts(strip!.chips)}`];
  };
  const VOID = (entry: number): CricketEventSpec => ["core.void", {}, `e-${entry}`];
  const bat = (...runs: number[]) => runs.map((one) => ({ bat: one }));

  it("any ball of an innings, one by one: every over has its six and the runs of them", () => {
    const RUNS = [1, 0, 2, 4, 3, 1, 5, 2, 0, 3, 1, 4, 2, 5];
    const each = balls(H, bat(...RUNS));
    const draw = (runs: number[]) => runs.map((one) => (one === 0 ? "·" : String(one))).join(" ");
    let checked = 0;
    for (let bowled = 7; bowled <= RUNS.length; bowled++) {
      for (let back = 1; back <= bowled; back++) {
        const drawn = board(viewOf(T20, [START, ...each.slice(0, bowled), VOID(back)]));
        // Every ball here counts, so by hand it is the row without the one taken back, cut every six.
        const left = RUNS.slice(0, bowled).filter((_, i) => i !== back - 1);
        const done = Math.floor(left.length / 6);
        const before = left.slice((done - 1) * 6, done * 6);
        const where = `ball ${back} of ${bowled}`;
        expect([texts(drawn.previous?.chips), drawn.previous?.total, drawn.strip!.label, texts(drawn.strip!.chips)], where).toEqual([
          draw(before),
          `${before.reduce((sum, one) => sum + one, 0)} runs`,
          `Over ${done + 1}`,
          draw(left.slice(done * 6)),
        ]);
        checked++;
      }
    }
    expect(checked).toBe(84);
  });

  it("with a wide, a penalty, a change of bowler, a shorter over, a super over and a match that is over", () => {
    const wide = { extras: { kind: "wide", runs: 1 } } as const;
    const penalty = { extras: { kind: "penalty", runs: 5 } } as const;
    const by = (bowler: string, specs: CricketEventSpec[]) => specs.map(([type, payload]) => [type, { ...(payload as object), bowler }] as CricketEventSpec);
    const eight = balls(H, bat(1, 0, 2, 4, 3, 1, 6, 2));
    const TWO_OVERS = tiedWithSuperOver({ ballsPerInnings: 12 });
    const CASES: [string, CricketCfg, CricketEventSpec[], (string | null)[]][] = [
      ["the review's own case", T20, [START, ...eight, VOID(3)], ["Over 1, Grace Holt: 1 · 4 3 1 6 = 15 runs", "Over 2: 2"]],
      ["a wide that opened the next over is in this one now", T20, [START, ...balls(H, [...bat(1, 0, 2, 4, 3, 1), wide, ...bat(6)]), VOID(3)], ["Over 1, Grace Holt: 1 · 4 3 1 wd 6 = 16 runs", "Over 2: "]],
      ["a wide taken back moves nothing", T20, [START, ...balls(H, [...bat(1, 0), wide, ...bat(2, 4, 3, 1, 6)]), VOID(3)], ["Over 1, Grace Holt: 1 · 2 4 3 1 = 11 runs", "Over 2: 6"]],
      ["a penalty is on a ball that counts", T20, [START, ...balls(H, [...bat(1), penalty, ...bat(2, 4, 3, 1, 6, 2)]), VOID(3)], ["Over 1, Grace Holt: 1 p5 4 3 1 6 = 20 runs", "Over 2: 2"]],
      ["the penalty's own ball", T20, [START, ...balls(H, [...bat(1), penalty, ...bat(2, 4, 3, 1, 6, 2)]), VOID(2)], ["Over 1, Grace Holt: 1 2 4 3 1 6 = 17 runs", "Over 2: 2"]],
      // Grace Holt was relieved after the third ball, by Hugo Marsh, and A-9 bowled the next over. Only an entry changes a bowler
      // inside an over, so the ball that moved up is Hugo Marsh's.
      ["a change in the middle of it", T20, [START, ...eight.slice(0, 3), CHANGE("A-10"), ...by("A-10", eight.slice(3, 6)), ...by("A-9", eight.slice(6)), VOID(2)], ["Over 1, Hugo Marsh: 1 2 4 3 1 6 = 17 runs", "Over 2: 2"]],
      ["five balls to an over", HUNDRED, [START, ...balls(H, bat(1, 0, 2, 4, 3, 1, 6), "cricket.ball", 5), VOID(3)], ["Over 1, Grace Holt: 1 · 4 3 1 = 9 runs", "Over 2: 6"]],
      ["a super over, after two innings scored ball by ball", ONE_OVER, [START, ...dots(6, H), ...dots(6, A), ...balls(A, [...bat(1), wide, ...bat(2, 0)], SO), VOID(13)], [null, "Over 1: wd 2 ·"]],
      // Twelve balls a side. Summit needs 7 and has them with the second ball of its second over, which is the first once a dot is out.
      ["a match that is over: the over that ended it", TWO_OVERS, [START, ...balls(H, bat(6, 0, 0, 0, 0, 0)), ...by("A-10", dots(6, H)), ...balls(A, bat(1, 0, 1, 1, 1, 1, 0, 2)), VOID(14)], [null, "Over 2: 2"]],
      // Summit needs 7 off its twelve balls and has 5 after the last of them: that over is full, and there is no third one.
      ["a match that ends on the last ball of an over", TWO_OVERS, [START, ...balls(H, bat(6, 0, 0, 0, 0, 0)), ...by("A-10", dots(6, H)), ...balls(A, bat(1, 0, 1, 1, 0, 0, 0, 1, 0, 0, 1, 0))], [null, "Over 2: · 1 · · 1 ·"]],
    ];
    for (const [name, cfg, specs, said] of CASES) expect.soft(overs(viewOf(cfg, specs)), name).toEqual(said);
    expect(CASES).toHaveLength(10);
  });
});

describe("the three figures", () => {
  it("an over with everything in it: counted by hand", () => {
    // Since the wicket at 14, off the fourth ball: a dot, a four and a single. The retirement ends no stand.
    expect(facts(viewOf(T20, EVERYTHING))).toEqual({ Partnership: "5 (3)", "Last wicket": "Bala Krishnan 14/1", Extras: "10" });
  });

  it("step by step: what each entry adds, and what Undo takes back", () => {
    const at = (entries: number) => facts(viewOf(T20, EVERYTHING.slice(0, entries + 1)));
    // An entry's number is its row in the table above. A wide and a no-ball are runs of the stand but not balls of it.
    const steps: [entry: number, partnership: string, wicket: string, extras: string][] = [
      [1, "1 (1)", "None", "0"],
      [2, "3 (1)", "None", "2"],
      [3, "6 (1)", "None", "3"],
      [4, "8 (2)", "None", "5"],
      [5, "13 (3)", "None", "10"],
      [6, "0 (0)", "Bala Krishnan 14/1", "10"],
      [7, "6 (1)", "Bala Krishnan 14/1", "10"],
      [8, "0 (0)", "Bala Krishnan 14/1", "10"],
      [9, "0 (1)", "Bala Krishnan 14/1", "10"],
      [10, "0 (1)", "Bala Krishnan 14/1", "10"],
      [11, "4 (2)", "Bala Krishnan 14/1", "10"],
      [12, "5 (3)", "Bala Krishnan 14/1", "10"],
    ];
    for (const [entry, Partnership, wicket, Extras] of steps) expect(at(entry), `entry ${entry}`).toEqual({ Partnership, "Last wicket": wicket, Extras });
    expect(steps).toHaveLength(EVERYTHING.length - 1);
    const undone = viewOf(T20, [...EVERYTHING.slice(0, 7), ["core.void", {}, "e-6"]]);
    expect(facts(undone), "the wicket itself taken back").toEqual({ Partnership: "13 (3)", "Last wicket": "None", Extras: "10" });
  });

  it("a batter who retires out is a wicket, without a ball", () => {
    const view = viewOf(T20, [...EVERYTHING, ["cricket.retire", { person: "H-3", reason: "out" }]]);
    expect(facts(view)).toEqual({ Partnership: "0 (0)", "Last wicket": "Cara Jones 19/2", Extras: "10" });
  });

  it("are of the innings under way: a chase and a super over start their own", () => {
    const out = { kind: "bowled", out: "H-1", bowlerCredited: true, incoming: "H-3" };
    const first = [START, ...balls(H, [{ extras: { kind: "bye", runs: 1 } }, { wicket: out }]), CLOSE];
    expect(facts(viewOf(T20, [...first, ...balls(A, [{ bat: 1 }])]))).toEqual({ Partnership: "1 (1)", "Last wicket": "None", Extras: "0" });
    const won = { kind: "bowled", out: "A-1", bowlerCredited: true };
    const so = [...TIED, ...balls(A, [{ extras: { kind: "wide", runs: 1 } }, { wicket: won }], SO)];
    expect(facts(viewOf(ONE_OVER, so)), "nobody has walked in, so there is no stand to count").toEqual({ "Last wicket": "A-1 1/1", Extras: "1" });
    const next = [...so, balls({ ...A, striker: "A-3" }, [{}, { bat: 2 }], SO)[1]!];
    expect(facts(viewOf(ONE_OVER, next))).toEqual({ Partnership: "2 (1)", "Last wicket": "A-1 1/1", Extras: "1" });
    const second = [...TIED, ...dots(6, A, SO), ...dots(6, H, SO), ...balls({ ...H, bowler: "A-10" }, [{ bat: 1 }], SO)];
    expect(facts(viewOf(ONE_OVER, second))).toEqual({ Partnership: "1 (1)", "Last wicket": "None", Extras: "0" });
  });
});

describe("nothing is shown that is not known, and nothing half empty", () => {
  const over = [START, ...dots(7, H)];
  const CASES: [string, PadHostView][] = [
    ["before the first ball", picking(viewOf(T20, [START]), H)],
    ["between innings", viewOf(T20, [START, ...dots(7, H), CLOSE])],
    ["the next innings' people named", picking(viewOf(T20, [START, ...dots(7, H), CLOSE]), A)],
    ["an innings scored in totals", viewOf(T20, [START, PART])],
    ["a recording level without balls", viewOf(T20, over, { band: 1 })],
    ["a match that is over", viewOf(ONE_OVER, [START, ...balls(H, [{}, {}, {}, {}, {}, { bat: 1 }]), ...balls(A, [{ bat: 2 }])])],
    ["an entry the fold has not taken: the score on the screen is the one before it", { ...viewOf(T20, over), events: cricketEnvelopes([START, ...dots(8, H)]) }],
    ["an entry the fold refuses", { ...viewOf(T20, over), events: cricketEnvelopes([...over, ["cricket.ball", { nonsense: true }]]) }],
    ["a view without the lineups the ledger is read against", { ...viewOf(T20, over), lineups: undefined }],
  ];
  it.each(CASES)("%s", (_, view) => {
    expect(board(view)).toMatchObject(NOTHING);
  });
  it("premise: the same over, as it should be, has both", () => {
    const drawn = board(viewOf(T20, over));
    expect(drawn.previous).not.toBeNull();
    expect(drawn.facts).toHaveLength(3);
  });
});

describe("Change, beside the bowler", () => {
  const bowlerRow = (view: PadHostView) => board(view).people.find(({ quiet }) => quiet === true);
  const change = (view: PadHostView) => bowlerRow(view)?.action;
  const WORDS = (name: string) => ({ label: "Change", name: `Change bowler, ${name}` });
  /** Sides of this many, so that the bowlers can run out. */
  const few = (n: number): LineupPair => {
    const { home, away } = cricketLineups();
    return { home: { ...home, slots: home.slots.slice(-n) }, away: { ...away, slots: away.slots.slice(-n) } };
  };

  it("before the first ball of an over it asks the pad's own question again", () => {
    const cases: [string, PadHostView, string, string][] = [
      ["the first over", picking(viewOf(T20, [START]), H), "Grace Holt", "Innings 1: who bowls first?"],
      ["the second over", picking(viewOf(T20, [START, ...dots(6, H)]), { bowler: "A-10" }), "Hugo Marsh", "Over 1 done. Who bowls next?"],
      ["a second innings", picking(viewOf(T20, [START, TOTAL(150, 120)]), A), "Jay Boyd", "Innings 2: who bowls first?"],
      ["a super over", picking(viewOf(ONE_OVER, TIED), A), "Jay Boyd", "Super over: who bowls first?"],
      ["a second super over", picking(viewOf(ONE_OVER, [...TIED, ...dots(6, A, SO), ...dots(6, H, SO)]), { ...H, bowler: "A-10" }), "Hugo Marsh", "Super over 2: who bowls first?"],
    ];
    let checked = 0;
    for (const [name, view, bowler, title] of cases) {
      expect(change(view), name).toEqual({ ...WORDS(bowler), open: { question: expect.objectContaining({ title, slots: ["bowler"], preselect: {} }) } });
      checked++;
    }
    expect(checked).toBe(5);
  });

  it("it is the same question the pad asked, so an answer to one is an answer to the other", () => {
    const due = viewOf(T20, [START, ...dots(6, H)]);
    const asked = cricketSkinV3(t).phoneBoard!(due, t)!.question;
    expect(asked, "premise: it is asked by itself").not.toBeNull();
    expect(change(picking(due, { bowler: "A-10" }))!.open).toEqual({ question: asked });
  });

  it("from the first ball of the over it is the bowler change the engine records, wide or not", () => {
    const wide = balls(H, [{ extras: { kind: "wide", runs: 1 } }]);
    for (const specs of [dots(1, H), wide, dots(5, H)]) {
      const view = viewOf(T20, [START, ...specs]);
      expect(change(view)).toEqual({ ...WORDS("Grace Holt"), open: { event: "cricket.bowler.change" } });
      expect(refusedEventTypes(view), "and More offers it").not.toContain("cricket.bowler.change");
    }
    const again = viewOf(T20, [START, ...dots(3, H), CHANGE("A-10")]);
    expect(change(again), "a second change in the same over").toEqual({ ...WORDS("Hugo Marsh"), open: { event: "cricket.bowler.change" } });
  });

  it("is not there when nobody else may bowl, in a super over under way, or with no over to bowl", () => {
    const pairOf = { striker: "H-10", nonStriker: "H-11", bowler: "A-11" };
    const cases: [string, PadHostView, bowlerIsNamed: boolean][] = [
      ["one other bowler, who bowled the last over", picking(viewOf(T20, [START, ...dots(6, pairOf)], {}, few(2)), { bowler: "A-10" }), true],
      ["the only other bowler has bowled in this over", viewOf(T20, [START, ...dots(3, pairOf), CHANGE("A-10")], {}, few(2)), true],
      ["a super over under way", viewOf(ONE_OVER, [...TIED, ...dots(1, A, SO)]), true],
      ["nobody named yet", viewOf(T20, [START, ...dots(6, H)]), false],
      ["scored by the over", viewOf(T20, [START, PART]), false],
      ["a recording level without balls", viewOf(T20, [START, ...dots(3, H)], { band: 1 }), true],
      ["the match is over", viewOf(ONE_OVER, [START, ...balls(H, [{}, {}, {}, {}, {}, { bat: 1 }]), ...balls(A, [{ bat: 2 }])]), true],
    ];
    let checked = 0;
    for (const [name, view, named] of cases) {
      expect(bowlerRow(view) !== undefined, `${name}: is a bowler on the board`).toBe(named);
      expect(change(view), name).toBeUndefined();
      checked++;
    }
    expect(checked).toBe(7);
  });

  it("is the bowler's alone", () => {
    const view = viewOf(T20, [START, ...dots(1, H)]);
    expect(board(view).people.map(({ action }) => action !== undefined)).toEqual([false, false, true]);
  });
});
