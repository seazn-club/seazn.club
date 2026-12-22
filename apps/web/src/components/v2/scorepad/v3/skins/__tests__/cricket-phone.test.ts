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

  it("the strip holds this over's balls only: a wide that opens it, no ball taken back, none of the last over, none of the other side's", () => {
    const chips = (cfg: CricketCfg, specs: CricketEventSpec[]) => board(viewOf(cfg, specs)).strip!.chips.map(({ text }) => text);
    const ball = ballSeq();
    const opening: CricketEventSpec[] = [START, ball("cricket.ball", { ...H, extras: { kind: "wide", runs: 1 } }), ball("cricket.ball", H)];
    expect(chips(T20, opening)).toEqual(["wd", "·"]);
    expect(chips(T20, [...opening, ["core.void", {}, "e-2"]])).toEqual(["wd"]);
    expect(chips(T20, [START, ...dots(6, H)]), "the over is done and the next has no ball").toEqual([]);
    expect(chips(ONE_OVER, [START, ...dots(6, H), ...dots(1, A)]), "both innings are in their first over").toEqual(["·"]);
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
    row.keys.map((key) => (key.kind === "tile" ? { id: key.tile.id, disabled: key.tile.disabled === true } : { id: key.kind === "control" ? key.control : key.id, disabled: false })),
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

  it("in every phase and at every recording level: no tile is lost, and none is a key twice", () => {
    let checked = 0;
    let tiles = 0;
    for (const { name, phase, view } of CASES) {
      const { phase: actual, offered, keys, more } = keysOf(view);
      expect(actual, `${name}: the ledger is in the phase it says`).toBe(phase);
      const ids = keys.map(({ id }) => id);
      expect(ids, `${name}: no key twice`).toEqual([...new Set(ids)]);
      const kept = [...ids.filter((id) => id !== "undo" && id !== "more"), ...more.map(({ id }) => id)];
      expect(kept.sort(), `${name}: every tile is a key or in More`).toEqual(offered.map(({ id }) => id).sort());
      checked++;
      tiles += offered.length;
    }
    expect(checked).toBe(LEDGERS.length * BANDS.length);
    expect(new Set(CASES.map(({ phase }) => phase)).size, "all three phases").toBe(3);
    expect(tiles).toBeGreaterThan(checked);
  });

  it("ball by ball: the runs, the extras, then Out, Undo and More", () => {
    const { rows } = spec(viewOf(T20, [START, ...dotOneFour()]));
    expect(rows.map((row) => [row.height, ...row.keys.map((key) => ("control" in key ? key.control : key.tile))])).toEqual([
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

  it("a finished match has no key: Undo is on the last-tap line and More in the Match menu", () => {
    expect(keysOf(viewOf(T20, [START, TOTAL(150, 120), TOTAL(90, 120)])).keys).toEqual([]);
  });
});
