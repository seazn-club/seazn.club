// Cricket on the phone pad: what its board says and where its tiles go. Every state is a real fold (`_cricket-fold.ts`); the
// expected figures are cricket's own arithmetic, worked out by hand beside each ledger.
import { foldMatch, initSquads, type LineupPair } from "@seazn/engine/core";
import type { FidelityBand } from "@seazn/engine/sport";
import { cricketPadRules } from "@seazn/engine/pad";
import { cricket, type CricketCfg } from "@seazn/engine/sports/cricket";
import { describe, expect, it } from "vitest";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { ballSeq, cricketEnvelopes, cricketLineups, tiedWithSuperOver, type CricketEventSpec } from "../../__tests__/_cricket-fold";
import { filterTilesByBand } from "../../pad-host";
import { placeKeys } from "../../phone/place-keys";
import type { PhoneBoardSpec, PhoneInningsBoard } from "../../phone/types";
import { tilesForPhase } from "../../tile-grid";
import { MORE_SHEET_KEY, type PadHostView } from "../../types";
import { buildSheets, buildTiles, cricketSkinV3, resolvePhase, type TFn } from "../cricket";
import { cricketPhoneBoard } from "../cricket-phone";

const t: TFn = (key, vars) => tRuntime(uiEn as Dict, key as MessageKey, vars);
const T20 = cricket.configSchema.parse({});
const TEST = cricket.configSchema.parse(cricket.variants.test);
const ONE_OVER = tiedWithSuperOver();
const BANDS: readonly FidelityBand[] = [0, 1, 2, 3];
const NO_PLAYERS: LineupPair = { home: { entrantId: "H", slots: [] }, away: { entrantId: "A", slots: [] } };

function viewOf(cfg: CricketCfg, specs: readonly CricketEventSpec[], over: Partial<PadHostView> = {}, lineups = cricketLineups()): PadHostView {
  const events = cricketEnvelopes(specs);
  return {
    cfg,
    state: foldMatch(cricket, cfg, lineups, events),
    summary: {},
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: { "H-1": "Arjun Raman", "H-2": "Bala Krishnan", "A-11": "Dev Patel" },
    squads: initSquads(lineups),
    events,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: { home: "Riverside", away: "Summit" },
    ...over,
  };
}
const spec = (view: PadHostView): PhoneBoardSpec => {
  const built = cricketPhoneBoard(view, t);
  expect(built, "a board to draw").not.toBeNull();
  return built!;
};
const board = (view: PadHostView): PhoneInningsBoard => spec(view).board as PhoneInningsBoard;
const question = (view: PadHostView) => {
  const asked = spec(view).question;
  expect(asked, "a question to ask").not.toBeNull();
  return asked!;
};

const START: CricketEventSpec = ["core.start"];
const H = { striker: "H-1", nonStriker: "H-2", bowler: "A-11" };
const H_SWAPPED = { ...H, striker: "H-2", nonStriker: "H-1" };
const A = { striker: "A-1", nonStriker: "A-2", bowler: "H-11" };
const TOTAL = (runs: number, legalBalls: number): CricketEventSpec => ["cricket.innings.summary", { runs, wickets: 0, legalBalls }];
/** `0, 1, 4`: the single brings the second batter on strike, who hits the four. */
function dotOneFour(): CricketEventSpec[] {
  const ball = ballSeq();
  return [ball("cricket.ball", H), ball("cricket.ball", { ...H, bat: 1 }), ball("cricket.ball", { ...H_SWAPPED, bat: 4, boundary: 4 })];
}
/** One over of dots, the chasing side's or the first side's. */
function dots(n: number, people: typeof H, type = "cricket.ball"): CricketEventSpec[] {
  const ball = ballSeq();
  return Array.from({ length: n }, () => ball(type, people));
}

describe("the board", () => {
  it("after 0, 1, 4: five for none, half an over, the balls, and who is on strike", () => {
    const drawn = board(viewOf(T20, [START, ...dotOneFour()]));
    expect(drawn.title).toBe("Riverside");
    expect(drawn.big).toBe("5/0");
    expect(drawn.bigNote).toBe("0.3 overs");
    expect(drawn.strip).toEqual({
      label: "Over 1",
      chips: [
        { text: "·", tone: "dot" },
        { text: "1", tone: "run" },
        { text: "4", tone: "boundary" },
      ],
    });
    // Four off his one ball; one off two. The bowler: three balls, five runs, no wicket.
    expect(drawn.people).toEqual([
      { id: "H-2", name: "Bala Krishnan", figures: "4 (1)", mark: "on" },
      { id: "H-1", name: "Arjun Raman", figures: "1 (2)" },
      { id: "A-11", name: "Dev Patel", figures: "0.3-5-0", quiet: true },
    ]);
    expect(drawn.lines, "no chase in a first innings; five off three balls is ten an over").toEqual(["Innings 1 · RR 10.0"]);
    expect(drawn.notice).toBeNull();
  });

  it("a chase says what is needed and from how many balls, down to the last one", () => {
    // 151 to win off 120; five made off three.
    const chase = (cfg: CricketCfg, first: number, balls: number, specs: CricketEventSpec[]) => board(viewOf(cfg, [START, TOTAL(first, balls), ...specs]));
    const three = dotOneFour().map(([type, p]) => {
      const text = JSON.stringify(p).replace(/"([HA])-/g, (_, side) => `"${side === "H" ? "A" : "H"}-`);
      return [type, JSON.parse(text)] as CricketEventSpec;
    });
    expect(chase(T20, 150, 120, three).lines[0]).toBe("Need 146 from 117 balls");
    expect(chase(ONE_OVER, 6, 6, dots(5, A)).lines[0]).toBe("Need 7 from 1 ball");
  });

  it("a chase in one line, for a short screen, leaves the run rate out; with no chase there is nothing to join", () => {
    const chase = board(viewOf(T20, [START, TOTAL(150, 120), ...dots(1, A)]));
    expect(chase.lines).toEqual(["Need 151 from 119 balls", "Innings 2 · RR 0.0"]);
    expect(chase.joined).toBe("Need 151 from 119 balls · Innings 2");
    const first = board(viewOf(T20, [START, ...dots(1, H)]));
    expect(first.lines, "alone on its line, the rate stays").toEqual(["Innings 1 · RR 0.0"]);
    expect(first.joined).toBeUndefined();
    const dls = cricket.configSchema.parse({ dls: { enabled: true, edition: "standard" } });
    const shorter = board(viewOf(dls, [START, TOTAL(150, 120), ["cricket.revise", { oversPerSide: 10 }], ...dots(1, A)]));
    expect(shorter.lines).toEqual([expect.stringMatching(/^Need \d+ from 59 balls · DLS par \d+$/), "Innings 2 · RR 0.0"]);
    expect(shorter.joined, "the par takes the place of the innings: DLS is for one innings a side, so this is the second").toBe(shorter.lines[0]);
  });

  it("the strip holds this over's balls only: a wide that opens it, no ball taken back, none of the last over, none of the other side's", () => {
    const chips = (cfg: CricketCfg, specs: CricketEventSpec[]) => board(viewOf(cfg, specs)).strip!.chips.map(({ text }) => text);
    const ball = ballSeq();
    const opening: CricketEventSpec[] = [START, ball("cricket.ball", { ...H, extras: { kind: "wide", runs: 1 } }), ball("cricket.ball", H)];
    expect(chips(T20, opening)).toEqual(["wd", "·"]);
    expect(chips(T20, [...opening, ["core.void", {}, "e-2"]])).toEqual(["wd"]);
    expect(chips(T20, [START, ...dots(6, H)]), "the over is done and the next has no ball").toEqual([]);
    expect(chips(ONE_OVER, [START, ...dots(6, H), ...dots(1, A)]), "both innings are in their first over").toEqual(["·"]);
  });

  it("the answers of the no-ball and the wide sheets, on the board as they were given", () => {
    const { wideDefaultRuns: wide, noBallDefaultRuns: noBall } = cricketPadRules;
    const ball = ballSeq();
    const extra = (kind: "wide" | "noball", runs: number, bat = 0) => ball("cricket.ball", { ...H, ...(bat > 0 ? { bat } : {}), extras: { kind, runs } });
    const drawn = board(viewOf(T20, [START, extra("noball", noBall), extra("noball", noBall + 2), extra("noball", noBall, 1), extra("noball", noBall, 6), extra("wide", wide), extra("wide", wide + 2)]));
    expect(drawn.strip!.chips).toEqual(["nb", "nb+2", "nb1", "nb6", "wd", "wd+2"].map((text) => ({ text, tone: "extra" })));
  });

  it("a penalty is not a dot: its runs, in the tone of the other extras", () => {
    const ball = ballSeq();
    const penalty = (runs: number) => ball("cricket.ball", { ...H, extras: { kind: "penalty", runs } });
    const drawn = board(viewOf(T20, [START, ball("cricket.ball", { ...H, bat: 1 }), penalty(5), penalty(10), ball("cricket.ball", H)]));
    expect(drawn.strip!.chips).toEqual([
      { text: "1", tone: "run" },
      { text: "p5", tone: "extra" },
      { text: "p10", tone: "extra" },
      { text: "·", tone: "dot" },
    ]);
  });

  // The side that ends one innings can open the next one, and the last ball of the one and the first of the other can both be
  // the first ball of an over: neither the side nor the ball's number tells the two apart.
  describe("the strip holds the balls of one innings, when the same side bats twice running", () => {
    const chips = (cfg: CricketCfg, specs: CricketEventSpec[]) => board(viewOf(cfg, specs)).strip!.chips.map(({ text }) => text);
    const SO = "cricket.superover.ball";
    const CLOSE: CricketEventSpec = ["cricket.innings.close", { reason: "other" }];
    const first = (type: string, people: typeof H, bat = 0): CricketEventSpec => ballSeq()(type, { ...people, bat, ...(bat === 4 ? { boundary: 4 as const } : {}) });

    it("a chase, then the super over", () => {
      const tied = [START, first("cricket.ball", H, 1), CLOSE, first("cricket.ball", A, 1)];
      expect(chips(ONE_OVER, tied), "premise: one ball in the chase").toEqual(["1"]);
      expect(chips(ONE_OVER, [...tied, CLOSE, first(SO, A, 4)])).toEqual(["4"]);
    });

    it("one super over, then the next", () => {
      const out = (person: string) => ({ kind: "bowled", out: person, bowlerCredited: true });
      const [one, two] = [ballSeq(), ballSeq()];
      const level: CricketEventSpec[] = [
        START,
        ...[TOTAL(6, 6), TOTAL(6, 6)],
        // One run and two out, twice. The second pair of wickets falls on the first ball of the over: one of them off a wide.
        one(SO, { ...A, bat: 1 }),
        one(SO, { ...A, striker: "A-2", nonStriker: "A-1", wicket: out("A-2") }),
        one(SO, { ...A, striker: "A-1", nonStriker: "A-3", wicket: out("A-1") }),
        two(SO, { ...H, extras: { kind: "wide", runs: 1 }, wicket: { ...out("H-1"), kind: "stumped", fielder: "A-2" } }),
        two(SO, { ...H, striker: "H-3", wicket: out("H-3") }),
      ];
      expect(question(viewOf(ONE_OVER, level)).title, "premise: level, and the side that ended it opens the next").toBe("Super over 2: who opens for Riverside?");
      expect(chips(ONE_OVER, [...level, first(SO, { ...H, striker: "H-2", nonStriker: "H-4" }, 4)])).toEqual(["4"]);
    });

    it("an innings, then a follow-on", () => {
      const bat = [START, TOTAL(300, 300), first("cricket.ball", A, 1), CLOSE] as CricketEventSpec[];
      expect(chips(TEST, [...bat, ["cricket.followon"], first("cricket.ball", A, 4)])).toEqual(["4"]);
    });
  });

  it("from the second super over on, the board and the questions number it", () => {
    const SO = "cricket.superover.ball";
    const due = viewOf(ONE_OVER, [START, TOTAL(6, 6), TOTAL(6, 6)]);
    expect(question(due).title).toBe("Super over: who opens for Summit?");
    const one = [START, TOTAL(6, 6), TOTAL(6, 6), ...dots(6, A, SO)] as CricketEventSpec[];
    expect(question(viewOf(ONE_OVER, one)).title, "the first one's other half").toBe("Super over: who opens for Riverside?");
    expect(board(viewOf(ONE_OVER, [...one, ...dots(1, H, SO)])).lines).toEqual(["Need 1 from 5 balls", "Super over · RR 0.0"]);

    // Level: a second one is due, and nobody has been out in the first.
    const level = [...one, ...dots(6, H, SO)];
    const openers = { striker: "H-1", nonStriker: "H-2" };
    expect(question(viewOf(ONE_OVER, level)).title).toBe("Super over 2: who opens for Riverside?");
    expect(question(viewOf(ONE_OVER, level, { contextOverrides: openers })).title).toBe("Super over 2: who bowls first?");
    expect(board(viewOf(ONE_OVER, level, { contextOverrides: openers })).lines).toEqual(["Super over 2"]);
    expect(board(viewOf(ONE_OVER, [...level, ...dots(1, H, SO)])).lines).toEqual(["Super over 2 · RR 0.0"]);
    expect(board(viewOf(ONE_OVER, [...level, ...dots(6, H, SO), ...dots(1, A, SO)])).joined).toBe("Need 1 from 5 balls · Super over 2");

    const third = [...level, ...dots(6, H, SO), ...dots(6, A, SO)];
    expect(question(viewOf(ONE_OVER, third)).title).toBe("Super over 3: who opens for Summit?");
  });

  it("an over ends: the next one is named, its bowler is asked for, and no run can be recorded", () => {
    const view = viewOf(T20, [START, ...dots(6, H)]);
    expect(board(view).strip!.label).toBe("Over 2");
    expect(board(view).notice).toBe("Pick the bowler for over 2");
    const run = keysOf(view).keys.find((key) => key.id === "run1")!;
    expect(run.disabled).toBe(true);
    expect(keysOf({ ...view, contextOverrides: { bowler: "A-10" } }).keys.find((key) => key.id === "run1")!.disabled).toBe(false);
  });

  it("a free hit is announced", () => {
    const ball = ballSeq();
    expect(board(viewOf(T20, [START, ball("cricket.ball", { ...H, extras: { kind: "noball", runs: 1 } })])).notice).toBe("Free hit");
  });

  it("between innings: the finished score until the next side's openers are being picked", () => {
    const view = viewOf(T20, [START, TOTAL(150, 120)]);
    expect(board(view)).toMatchObject({ title: "Riverside", big: "150/0", people: [], strip: null });
    expect(board({ ...view, contextOverrides: { striker: "A-1" } })).toMatchObject({ title: "Summit", big: "0/0" });
  });

  it("before the start there is no board", () => {
    expect(cricketPhoneBoard(viewOf(T20, []), t)).toBeNull();
  });

  it("the skin gives this board to the pad", () => {
    const view = viewOf(T20, [START, ...dotOneFour()]);
    expect(cricketSkinV3(t).phoneBoard!(view, t)).toEqual(cricketPhoneBoard(view, t));
  });
});

/** The keys and the More rows, from the tiles the host would offer at the view's band. */
function keysOf(view: PadHostView) {
  const phase = resolvePhase(view);
  const offered = tilesForPhase(filterTilesByBand(buildTiles(view, t), buildSheets(view, t), [], cricketPadRules.eventBands, view.band), phase).filter(
    ({ action }) => !("sheet" in action && action.sheet === MORE_SHEET_KEY),
  );
  const { rows, more } = placeKeys(cricketPhoneBoard(view, t)?.rows ?? [], offered);
  const keys = rows.flatMap((row) =>
    row.keys.map((key) => (key.kind === "tile" ? { id: key.tile.id, disabled: key.tile.disabled === true } : { id: key.kind === "board" ? key.key.id : key.control, disabled: false })),
  );
  return { phase, offered, keys, more };
}

describe("the keys", () => {
  const SIX_EACH = [TOTAL(6, 6), TOTAL(6, 6)];
  const SO = "cricket.superover.ball";
  const LEDGERS: readonly [name: string, phase: "pre" | "live" | "post", PadHostView][] = [
    ["not started", "pre", viewOf(T20, [])],
    ["started, no ball yet", "live", viewOf(T20, [START])],
    ["three balls in", "live", viewOf(T20, [START, ...dotOneFour()])],
    ["an over just ended", "live", viewOf(T20, [START, ...dots(6, H)])],
    ["scored over by over", "live", viewOf(T20, [START, ["cricket.innings.summary", { runs: 8, wickets: 1, legalBalls: 6, partial: true }]])],
    ["between innings", "live", viewOf(T20, [START, TOTAL(150, 120)])],
    ["two innings a side", "live", viewOf(TEST, [START, ...dotOneFour()])],
    ["a super over due", "live", viewOf(ONE_OVER, [START, ...SIX_EACH])],
    ["a super over under way", "live", viewOf(ONE_OVER, [START, ...SIX_EACH, ...dots(1, A, SO)])],
    ["won", "post", viewOf(T20, [START, TOTAL(150, 120), TOTAL(90, 120)])],
    ["no players entered", "live", viewOf(T20, [START], {}, NO_PLAYERS)],
  ];
  const CASES = LEDGERS.flatMap(([name, phase, view]) => BANDS.map((band) => ({ name: `${name}, level ${band}`, phase, view: { ...view, band } })));

  it("in every phase and at every recording level: no tile is lost but what no super over takes, and none is a key twice", () => {
    const NOT_IN_A_SUPER_OVER = ["inningsClose", "overSummary", "retire", "review"];
    const left = new Set<string>();
    let checked = 0;
    let tiles = 0;
    for (const { name, phase, view } of CASES) {
      const { phase: actual, offered, keys, more } = keysOf(view);
      expect(actual, `${name}: the ledger is in the phase it says`).toBe(phase);
      const ids = keys.map(({ id }) => id);
      expect(ids, `${name}: no key twice`).toEqual([...new Set(ids)]);
      const kept = [...ids.filter((id) => id !== "undo" && id !== "more"), ...more.map(({ id }) => id)];
      const out = name.startsWith("a super over") ? NOT_IN_A_SUPER_OVER : [];
      expect(kept.sort(), `${name}: every tile is a key or in More`).toEqual(offered.map(({ id }) => id).filter((id) => !out.includes(id)).sort());
      for (const { id } of offered) if (out.includes(id)) left.add(id);
      checked++;
      tiles += offered.length;
    }
    expect(checked).toBe(LEDGERS.length * BANDS.length);
    expect(new Set(CASES.map(({ phase }) => phase)).size, "all three phases").toBe(3);
    expect(tiles).toBeGreaterThan(checked);
    expect([...left].sort(), "each of the four was offered and left out").toEqual(NOT_IN_A_SUPER_OVER);
  });

  it("ball by ball: the runs, the extras, then Out, Undo and More", () => {
    const { rows } = spec(viewOf(T20, [START, ...dotOneFour()]));
    expect(rows.map((row) => [row.height, ...row.keys.map((key) => ("control" in key ? key.control : "board" in key ? key.board.id : key.tile))])).toEqual([
      ["run", "run0", "run1", "run2"],
      ["run", "run3", "run4", "run6"],
      ["extra", "wide", "extra-noball", "extra-bye", "extra-legbye"],
      ["action", "wicket", "undo", "more"],
    ]);
    const boundaries = rows.flatMap((row) => row.keys).filter((key) => "look" in key && key.look === "boundary");
    expect(boundaries.map((key) => "tile" in key && key.tile)).toEqual(["run4", "run6"]);
  });

  it("a level without balls, or no players: the over's key, Undo and More", () => {
    const only = ["overSummary", "undo", "more"];
    const ids = (view: PadHostView) => keysOf(view).keys.map(({ id }) => id);
    expect(ids(viewOf(T20, [START], { band: 1 }))).toEqual(only);
    expect(ids(viewOf(T20, [START, ["cricket.innings.summary", { runs: 8, wickets: 1, legalBalls: 6, partial: true }]]))).toEqual(only);
    expect(ids(viewOf(T20, [START], {}, NO_PLAYERS))).toEqual(only);
  });

  it("a super over takes no over total: below the ball level there is no key for one, and the board says why", () => {
    const view = viewOf(ONE_OVER, [START, ...SIX_EACH], { band: 1 });
    expect(keysOf(view).keys.map(({ id }) => id)).toEqual(["undo", "more"]);
    expect(keysOf(view).offered.map(({ id, disabled }) => [id, disabled]), "today's pad greys it").toContainEqual(["overSummary", true]);
    const why = t("pad.cricket.context.superOver.message");
    expect(board(view).notice).toBe(why);
    expect(board({ ...view, band: 3 }).notice, "ball by ball it is scored as ever").not.toBe(why);
  });

  it("a finished match names no key: Undo is on the last-tap line, and the frame adds More while there is something in it", () => {
    expect(keysOf(viewOf(T20, [START, TOTAL(150, 120), TOTAL(90, 120)])).keys).toEqual([]);
  });
});
