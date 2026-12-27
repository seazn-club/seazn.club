// Badminton on the phone pad: what its two halves say and where its tiles go. Every state is a real fold. Who serves is read from the
// engine's own ledger reader; the court, the games and the points are worked out by hand from the ledger beside them.
import { foldMatch, initSquads, type EventEnvelope, type Lineup, type LineupPair } from "@seazn/engine/core";
import type { FidelityBand, ModuleEvent } from "@seazn/engine/sport";
import { badmintonPadRules } from "@seazn/engine/pad";
import { badminton, setBasedServeContext, type SetBasedState } from "@seazn/engine/sports/setbased";
import { makeEnvelope } from "@seazn/engine/testkit";
import { describe, expect, it } from "vitest";
import uiEn from "@/dictionaries/en/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { filterTilesByBand } from "../../pad-host";
import { placeKeys } from "../../phone/place-keys";
import type { PhoneBoardSpec, PhoneHalf, PhoneHalvesBoard } from "../../phone/types";
import { tilesForPhase } from "../../tile-grid";
import { MORE_SHEET_KEY, type PadHostView } from "../../types";
import { badmintonSkinV3, buildScorebug, buildSheets, buildTiles, resolvePhase, type TFn } from "../badminton";
import { badmintonPhoneBoard } from "../badminton-phone";

const t: TFn = (key, vars) => tRuntime(uiEn as Dict, key as MessageKey, vars);
const BANDS: readonly FidelityBand[] = [0, 1, 2, 3];
const BWF = badminton.configSchema.parse({});
/** Games to 3, so a whole one can be played out here. */
const SHORT = badminton.configSchema.parse({ setTo: 3, finalSetTo: 3, cap: 5 });
const NO_CARDS = badminton.configSchema.parse({ records: { ...BWF.records, sanctions: false } });

const NAMES = { H1: "Asha Sharma", H2: "Mei Wong", A1: "Lin Chen", A2: "Rosa Fernandez" };
const side = (entrantId: string, ...people: string[]): Lineup => ({ entrantId, slots: people.map((personId, i) => ({ personId, slot: "starting", orderNo: i + 1, pairOrder: i + 1 })) });
const SINGLES: LineupPair = { home: side("H", "H1"), away: side("A", "A1") };
const DOUBLES: LineupPair = { home: side("H", "H1", "H2"), away: side("A", "A1", "A2") };
const NOBODY: LineupPair = { home: side("H"), away: side("A") };

type Entry = readonly [type: string, payload: unknown, voids?: string];
/** `"HHA"`: three rallies, the first two to home. */
const rallies = (winners: string): Entry[] => [...winners].map((wonBy) => ["badminton.rally", { wonBy }]);
const game = (home: number, away: number): Entry => ["badminton.game.summary", { home, away }];
const card = (by: "H" | "A", level: string): Entry => ["badminton.sanction", { by, level }];

function viewOf(entries: readonly Entry[] | null, { cfg = BWF, lineups = SINGLES, ...over }: Partial<PadHostView> & { cfg?: typeof BWF; lineups?: LineupPair } = {}): PadHostView {
  const all: Entry[] = entries === null ? [] : [["core.start", {}], ...entries];
  const events: EventEnvelope[] = all.map(([type, payload, voids], seq) => makeEnvelope(seq, { type, payload } as ModuleEvent, voids));
  return {
    cfg,
    state: foldMatch(badminton, cfg, lineups, events),
    summary: {},
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: NAMES,
    squads: initSquads(lineups),
    events,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: { home: "Sharma", away: "Chen" },
    ...over,
  };
}
const spec = (view: PadHostView): PhoneBoardSpec => {
  const built = badmintonPhoneBoard(view, t);
  expect(built, "a board to draw").not.toBeNull();
  return built!;
};
const board = (view: PadHostView): PhoneHalvesBoard => spec(view).board as PhoneHalvesBoard;
const each = <T,>(view: PadHostView, read: (half: PhoneHalf) => T): [T, T] => {
  const { halves } = board(view);
  return [read(halves[0]), read(halves[1])];
};

describe("the halves", () => {
  it("home is on top, and each half has its names and its points in this game", () => {
    const singles = viewOf(rallies("HHA"));
    expect(each(singles, (half) => [half.side, half.names, half.big])).toEqual([
      ["home", ["Asha Sharma"], "2"],
      ["away", ["Lin Chen"], "1"],
    ]);
    expect(each(viewOf([], { lineups: DOUBLES }), (half) => half.names)).toEqual([["Asha Sharma", "Mei Wong"], ["Lin Chen", "Rosa Fernandez"]]);
    expect(each(viewOf([], { lineups: NOBODY }), (half) => half.names), "no players entered").toEqual([["Home"], ["Away"]]);
  });

  it("a tap is the desktop half's own; there is none below the level that records rallies, and none once the match is decided", () => {
    let checked = 0;
    for (const lineups of [SINGLES, DOUBLES]) {
      for (const played of ["", "H", "HA"]) {
        const view = viewOf(rallies(played), { lineups });
        const desktop = buildScorebug(view, t).halves.map((half) => half.tapEvent);
        expect(desktop.every((tap) => tap !== undefined), "the desktop halves can be tapped").toBe(true);
        expect(each(view, (half) => half.tap)).toEqual(desktop);
        expect(each(view, (half) => half.hint !== null)).toEqual([true, true]);
        checked++;
      }
    }
    expect(checked).toBe(6);
    for (const view of [viewOf([], { band: 2 }), viewOf([game(21, 9), game(21, 5)])]) {
      expect(each(view, (half) => [half.tap, half.hint])).toEqual([[null, null], [null, null]]);
    }
  });

  it("counts the rallies a side has won in the match, so a game ending does not look like points taken back", () => {
    expect(each(viewOf(rallies("HHA"), { cfg: SHORT }), (half) => half.won)).toEqual([2, 1]);
    const next = viewOf(rallies("HHAHH"), { cfg: SHORT });
    expect(each(next, (half) => half.big), "3-1 ended the first game; one rally of the second").toEqual(["1", "0"]);
    expect(each(next, (half) => half.won)).toEqual([4, 1]);
  });
});

describe("serving", () => {
  const served = (view: PadHostView) => each(view, (half) => half.serving);
  const RIGHT = "Serving, right";
  const LEFT = "Serving, left";

  // The rally's winner serves next (BWF Law 10.3), from the right court on an even score and the left on an odd one (10.1, 10.2);
  // doubles serves by the side's score in the same way (11.1). The next game starts with the winner of the last (7.6), at 0: right.
  const CASES: readonly [played: string, home: string | null, away: string | null][] = [
    ["", null, null],
    ["H", LEFT, null],
    ["HH", RIGHT, null],
    ["HHA", null, LEFT],
    ["HHAH", RIGHT, null],
    ["HHAA", null, RIGHT],
    ["HHAAAH", LEFT, null],
  ];

  it("the side and its court follow every rally, in singles and in doubles, and the lit half is the engine's serving side", () => {
    let known = 0;
    for (const lineups of [SINGLES, DOUBLES]) {
      for (const [played, home, away] of CASES) {
        const view = viewOf(rallies(played), { lineups, cfg: SHORT });
        const { side: serving } = setBasedServeContext(badminton, view.state as SetBasedState, view.events);
        expect(served(view), played).toEqual([home, away]);
        expect(each(view, (half) => half.lit), played).toEqual([serving === "home", serving === "away"]);
        if (serving !== null) known++;
      }
    }
    expect(known, "all but the two that have no rally yet").toBe(2 * (CASES.length - 1));
  });

  // A Set score records a game with no rally in it, so only 7.6 can say who serves: its winner, from the right at 0 (10.1). After
  // that the rallies decide again.
  it("after a game entered by its score, its winner serves from the right, and then the rallies decide", () => {
    const after = (...entries: Entry[]) => served(viewOf(entries));
    expect(after(game(21, 18))).toEqual([RIGHT, null]);
    expect(after(game(21, 18), game(12, 21))).toEqual([null, RIGHT]);
    expect(after(game(21, 18), ...rallies("H"))).toEqual([LEFT, null]);
    expect(after(game(21, 18), ...rallies("A")), "the receiver won the rally").toEqual([null, LEFT]);
    expect(after(game(21, 18), ...rallies("AA"))).toEqual([null, RIGHT]);
  });

  it("an entry taken back across the end of a game gives the serve to who had it before", () => {
    // Games to 3 here: the fourth rally ends the first game 3-1, and the third was won by away, on 1.
    const over = rallies("HHAH");
    expect(served(viewOf(over, { cfg: SHORT })), "game 2, at 0").toEqual([RIGHT, null]);
    const back = viewOf([...over, ["core.void", {}, "e-4"]], { cfg: SHORT });
    expect(each(back, (half) => half.big), "game 1 again").toEqual(["2", "1"]);
    expect(served(back)).toEqual([null, LEFT]);
    expect(served(viewOf([...over, ...rallies("A"), ["core.void", {}, "e-5"]], { cfg: SHORT })), "the first rally of game 2").toEqual([RIGHT, null]);
    expect(served(viewOf([game(21, 18), game(12, 21), ["core.void", {}, "e-2"]])), "the second Set score").toEqual([RIGHT, null]);
    expect(served(viewOf([game(21, 18), ["core.void", {}, "e-1"]])), "the only one: nobody has served yet").toEqual([null, null]);
  });

  it("a rally taken back gives the serve back; a decided match has none", () => {
    expect(served(viewOf([...rallies("HA"), ["core.void", {}, "e-2"]]))).toEqual([LEFT, null]);
    const won = viewOf(rallies("HHHHHH"), { cfg: SHORT });
    expect(resolvePhase(won)).toBe("post");
    expect(served(won)).toEqual([null, null]);
    expect(each(won, (half) => half.lit)).toEqual([false, false]);
  });
});

describe("the match", () => {
  const boxes = (view: PadHostView) => each(view, (half) => half.periods.map(({ value, won }) => (won ? `${value}*` : value)));

  it("the tally is the games won, and each finished game stands in order with its winner's marked", () => {
    const view = viewOf([game(21, 18), game(12, 21), ...rallies("H")]);
    expect(board(view).tally).toBe("1:1");
    expect(boxes(view)).toEqual([["21*", "12"], ["18", "21*"]]);
    expect(board(viewOf([])).tally).toBe("0:0");
    expect(boxes(viewOf([]))).toEqual([[], []]);
  });

  it("says which game it is: the next one as soon as the last is over, and the last one played once the match is", () => {
    const left = (entries: Entry[]) => board(viewOf(entries)).left;
    expect(left([])).toBe("Game 1 of 3");
    expect(left([game(21, 18)])).toBe("Game 2 of 3");
    expect(left([game(21, 18), game(21, 9)])).toBe("Game 2 of 3");
  });

  it("beside it, the interval to come, then the interval, then the end of a level game", () => {
    const right = (played: string) => board(viewOf(rallies(played))).right;
    expect(right("")).toBe("Interval at 11");
    expect(right("H".repeat(11))).toBe("Interval");
    expect(right("H".repeat(12)), "11 has passed, and nothing else is due").toBeNull();
    expect(right("HA".repeat(20)), "20 all: two clear from here").toBe("Setting");
    expect(right("HA".repeat(29)), "29 all: the next point wins").toBe("Golden point");
  });

  it("decided: who won, the last game's points in the halves and not in a box as well, and no key", () => {
    const view = viewOf([game(21, 18), game(12, 21), game(21, 19)]);
    expect(spec(view).result).toBe("Sharma won");
    expect(each(view, (half) => half.big)).toEqual(["21", "19"]);
    expect(boxes(view)).toEqual([["21*", "12"], ["18", "21*"]]);
    expect(board(view).tally).toBe("2:1");
    expect(spec(view).rows).toEqual([]);
    expect(spec(viewOf(rallies("H"))).result, "still being played").toBeNull();
  });

  it("retired in a game: the points it stopped at, and every finished game in its box", () => {
    const view = viewOf([game(21, 18), ...rallies("HHA"), ["core.forfeit", { by: "A", reason: "retired" }]]);
    expect(spec(view).result).toMatch(/^Sharma won/);
    expect(each(view, (half) => half.big)).toEqual(["2", "1"]);
    expect(boxes(view)).toEqual([["21*"], ["18"]]);
  });

  it("abandoned: says so, and what a tap would be refused with, while nothing can be tapped; taken back, the match goes on", () => {
    const abandoned: Entry[] = [game(21, 18), ...rallies("HHA"), ["core.abandon", { reason: "rain" }]];
    const view = viewOf(abandoned);
    expect(spec(view).result).toBe("This match was abandoned. To decide it, settle the match. If it is being replayed, void the abandon first.");
    expect(each(view, (half) => half.tap)).toEqual([null, null]);
    expect(each(view, (half) => half.big), "where it stopped").toEqual(["2", "1"]);
    const struck = viewOf([...rallies("HHA"), ["core.abandon", { reason: "withdrawn", expunge: true }]]);
    expect(spec(struck).result, "a withdrawal took it off the table: nothing to settle").toBe("Match removed from the table");
    const back = viewOf([...abandoned, ["core.void", {}, "e-5"]]);
    expect(spec(back).result).toBeNull();
    expect(each(back, (half) => half.tap !== null)).toEqual([true, true]);
  });

  it("a side's card is its worst so far, on its own half, and goes when it is taken back", () => {
    const cards = (entries: Entry[]) => each(viewOf(entries), (half) => half.card);
    const yellow = { tone: "caution", label: "Warning" };
    const red = { tone: "dismissal", label: expect.any(String) };
    expect(cards(rallies("H"))).toEqual([null, null]);
    expect(cards([card("A", "warning")])).toEqual([null, yellow]);
    expect(cards([card("A", "warning"), card("A", "penalty"), card("H", "warning")])).toEqual([yellow, red]);
    expect(cards([card("A", "penalty"), card("A", "warning")]), "a yellow after a red leaves it red").toEqual([null, red]);
    expect(cards([card("A", "warning"), ["core.void", {}, "e-1"]])).toEqual([null, null]);
  });

  it("before the start there is no board; the skin gives this one to the pad, which asks nothing and keeps Undo on its line", () => {
    expect(badmintonPhoneBoard(viewOf(null), t)).toBeNull();
    const view = viewOf(rallies("HA"));
    const given = badmintonSkinV3(t).phoneBoard?.(view, t);
    expect(given).toEqual(spec(view));
    expect(given).toMatchObject({ undo: "line", question: null, players: null, extraActions: [] });
  });
});

// ---------------------------------------------------------------------------------------------------------------------- the keys

/** The pad's own route from the skin's tiles to the keys (phone-pad.tsx, pad-host.tsx). */
function keysOf(view: PadHostView) {
  const phase = resolvePhase(view);
  const offered = tilesForPhase(filterTilesByBand(buildTiles(view), buildSheets(view, t), [], badmintonPadRules.eventBands, view.band), phase).filter(
    ({ action }) => !("sheet" in action && action.sheet === MORE_SHEET_KEY),
  );
  const { rows, more } = placeKeys(badmintonPhoneBoard(view, t)?.rows ?? [], offered);
  return { phase, offered, rows: rows.map(({ height, keys, stays }) => ({ height, keys: keys.map((key) => (key.kind === "control" ? key.control : key.kind === "board" ? key.key.id : key.tile.id)), ...(stays ? { stays } : {}) })), more: more.map(({ id }) => id) };
}

describe("the keys", () => {
  const CARDS = ["sanction-home", "sanction-away"];

  it("one row: a sanction for each side, then Set score, which is not there from the first rally of a game until the next one opens", () => {
    const rows = (view: PadHostView) => keysOf(view).rows;
    expect(rows(viewOf([]))).toEqual([{ height: "action", keys: [...CARDS, "setScore"] }]);
    expect(rows(viewOf(rallies("H")))).toEqual([{ height: "action", keys: CARDS, stays: true }]);
    expect(rows(viewOf([...rallies("H"), ["core.void", {}, "e-1"]])), "taken back").toEqual([{ height: "action", keys: [...CARDS, "setScore"] }]);
    expect(rows(viewOf(rallies("HHH"), { cfg: SHORT })), "the next game has no rally yet").toEqual([{ height: "action", keys: [...CARDS, "setScore"] }]);
  });

  it("a match that records no sanctions has nothing in the row while a game is played, and the row keeps its place for Set score", () => {
    const rows = (entries: Entry[]) => keysOf(viewOf(entries, { cfg: NO_CARDS })).rows;
    expect(rows(rallies("H"))).toEqual([{ height: "action", keys: [], stays: true }]);
    expect(rows([...rallies("H"), ["core.void", {}, "e-1"]])).toEqual([{ height: "action", keys: ["setScore"] }]);
  });

  it("no sanction key where the match records none, or below the level that does", () => {
    for (const view of [viewOf([], { cfg: NO_CARDS }), viewOf([], { band: 0 })]) expect(keysOf(view).rows).toEqual([{ height: "action", keys: ["setScore"] }]);
  });

  it("in every phase and at every recording level: no tile is lost, and none is a key twice", () => {
    const LEDGERS: readonly [name: string, phase: "pre" | "live" | "post", entries: Entry[] | null][] = [
      ["not started", "pre", null],
      ["started, no rally yet", "live", []],
      ["in a game", "live", rallies("HHA")],
      ["between games", "live", [game(21, 18)]],
      ["won", "post", [game(21, 18), game(21, 9)]],
    ];
    let checked = 0;
    let tiles = 0;
    for (const [name, phase, entries] of LEDGERS) {
      for (const band of BANDS) {
        for (const lineups of [SINGLES, DOUBLES]) {
          for (const cfg of [BWF, NO_CARDS]) {
            const seen = keysOf(viewOf(entries, { band, lineups, cfg }));
            expect(seen.phase, `${name}: the ledger is in the phase it says`).toBe(phase);
            const kept = [...seen.rows.flatMap(({ keys }) => keys).filter((id) => !id.startsWith("(")), ...seen.more];
            expect(kept.sort(), `${name}, level ${band}: every tile once, as a key or in More`).toEqual(seen.offered.map(({ id }) => id).sort());
            checked++;
            tiles += seen.offered.length;
          }
        }
      }
    }
    expect(checked).toBe(LEDGERS.length * BANDS.length * 4);
    expect(tiles).toBeGreaterThan(LEDGERS.length);
  });
});
