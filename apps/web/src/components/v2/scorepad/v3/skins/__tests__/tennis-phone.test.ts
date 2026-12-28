// Tennis on the phone pad: what its two halves say, and where its tiles go. Every state is a strict fold of the entries beside it. What is expected
// comes from the ITF Rules of Tennis 2026 and from the approved design (its mockup's own matches are used where one fits), never from the skin.
import { foldMatch, initSquads, type EventEnvelope, type Lineup, type LineupPair } from "@seazn/engine/core";
import type { FidelityBand, ModuleEvent } from "@seazn/engine/sport";
import { tennis } from "@seazn/engine/sports/tennis";
import { makeEnvelope } from "@seazn/engine/testkit";
import { describe, expect, it } from "vitest";
import uiEn from "@/dictionaries/en/ui.json";
import uiFr from "@/dictionaries/fr/ui.json";
import type { Dict } from "@/lib/i18n-constants";
import { t as tRuntime } from "@/lib/i18n-runtime";
import type { MessageKey } from "@/lib/messages";
import { dedicatedEventTypes, filterTilesByBand, moreActions } from "../../pad-host";
import { boardKeys, coveredBy, placeKeys } from "../../phone/place-keys";
import type { PhoneBoardSpec, PhoneHalf, PhoneHalvesBoard } from "../../phone/types";
import { tilesForPhase } from "../../tile-grid";
import { MORE_SHEET_KEY, type PadHostView } from "../../types";
import { buildScorebug, buildSheets, buildTiles, refusedEventTypes, resolvePhase, tennisSkinV3, type TFn } from "../tennis";
import { tennisPhoneBoard } from "../tennis-phone";
import { pointCalls, serveCourt } from "../tennis-point-call";

const t: TFn = (key, vars) => tRuntime(uiEn as Dict, key as MessageKey, vars);
const tFr: TFn = (key, vars) => tRuntime(uiFr as Dict, key as MessageKey, vars);
const BANDS: readonly FidelityBand[] = [0, 1, 2, 3];
const cfgOf = (variant: string) => tennis.configSchema.parse(tennis.variants[variant]);
const TOUR = cfgOf("tour");
/** No-Ad games, and a match tie-break to 10 in place of the third set. */
const DOUBLES = cfgOf("doubles-noad-mtb10");

const NAMES = { H1: "Mara Lindqvist", H2: "Tola Okafor", A1: "Ines Carvalho", A2: "Petra Moreau" };
const team = (entrantId: string, declared: boolean, ...people: string[]): Lineup => ({
  entrantId,
  slots: people.map((personId, i) => ({ personId, slot: "starting", orderNo: i + 1, ...(declared ? { pairOrder: i + 1 } : {}) })),
});
const SINGLES: LineupPair = { home: team("H", false, "H1"), away: team("A", false, "A1") };
const PAIRS: LineupPair = { home: team("H", true, "H1", "H2"), away: team("A", true, "A1", "A2") };
const UNDECLARED: LineupPair = { home: team("H", false, "H1", "H2"), away: team("A", false, "A1", "A2") };
const NOBODY: LineupPair = { home: team("H", false), away: team("A", false) };

type Entry = readonly [type: string, payload?: Record<string, unknown>, voids?: string];
/** `"HHA"`: three points, the first two to home. */
const points = (winners: string): Entry[] => [...winners].map((by) => ["tennis.point", { by }]);
/** `"HHA"`: three games, each won with four points in a row. */
const games = (winners: string): Entry[] => [...winners].flatMap((by) => points(by.repeat(4)));
const setScore = (home: number, away: number): Entry => ["tennis.set_summary", { home, away }];
const violation = (by: "H" | "A", level: string): Entry => ["tennis.sanction", { by, level }];
/** 6-4 to home, and 6-6 with a tie-break to come. */
const FIRST_SET = "HAHAHAHAHH";
const SIX_ALL = "HAHAHAHAHAHA";

function viewOf(entries: readonly Entry[] | null, { cfg = TOUR, lineups = SINGLES, ...over }: Partial<PadHostView> & { cfg?: typeof TOUR; lineups?: LineupPair } = {}): PadHostView {
  const all: Entry[] = entries === null ? [] : [["core.start"], ...entries];
  const events: EventEnvelope[] = all.map(([type, payload = {}, voids], seq) => makeEnvelope(seq, { type, payload } as ModuleEvent, voids));
  return {
    cfg,
    state: foldMatch(tennis, cfg, lineups, events, { strictFromSeq: 0 }),
    summary: {},
    phase: "live",
    band: 3,
    entitlements: {},
    personNames: NAMES,
    squads: initSquads(lineups),
    events,
    lineups,
    contextOverrides: {},
    stageKind: null,
    canOrganise: true,
    entrantNames: { home: "Mara Lindqvist", away: "Ines Carvalho" },
    ...over,
  };
}
const spec = (view: PadHostView): PhoneBoardSpec => {
  const built = tennisPhoneBoard(view, t);
  expect(built, "a board to draw").not.toBeNull();
  return built!;
};
const board = (view: PadHostView): PhoneHalvesBoard => spec(view).board as PhoneHalvesBoard;
const each = <T,>(view: PadHostView, read: (half: PhoneHalf) => T): [T, T] => {
  const { halves } = board(view);
  return [read(halves[0]), read(halves[1])];
};
const line = (view: PadHostView) => {
  const { left, middle, right } = board(view);
  return [left, middle, right];
};

// ITF Rule 17: the server stands behind the right half of the court for the first point of a game, then changes half at every point. So the right
// one after an even number of points, the left one after an odd one, and an advantage is one point more. Rule 5(b): a tie-break begins on the right too.
describe("the side of the court the next point is served from", () => {
  it.each([
    ["0-0", "", TOUR, "right"],
    ["15-0", "H", TOUR, "left"],
    ["15-15", "HA", TOUR, "right"],
    ["40-30", "HAHAH", TOUR, "left"],
    ["deuce", "HAHAHA", TOUR, "right"],
    ["advantage", "HAHAHAA", TOUR, "left"],
    ["deuce again", "HAHAHAAH", TOUR, "right"],
    ["40-40 without advantage: the receiver chooses (Appendix VI)", "HAHAHA", DOUBLES, null],
  ] as const)("%s", (_, played, cfg, court) => {
    const { state } = viewOf(points(played), { cfg });
    expect(serveCourt(state, cfg)).toBe(court);
  });

  it("in a tie-break: left after one point, right after six", () => {
    const after = (played: string) => serveCourt(viewOf([...games(SIX_ALL), ...points(played)]).state, TOUR);
    expect([after(""), after("H"), after("HAHAHA")]).toEqual(["right", "left", "right"]);
  });
});

describe("what the next point can decide", () => {
  const calls = (entries: Entry[], over = {}) => pointCalls(viewOf(entries, over));
  const NOTHING = { home: null, away: null };

  // With no toss home serves the first game, and then every odd one.
  it("break point for the receiver, and nothing for the server's own game point", () => {
    expect(calls(points("AHAHA")), "30-40").toEqual({ home: null, away: "break" });
    expect(calls(points("HAHAH")), "40-30").toEqual(NOTHING);
    expect(calls([])).toEqual(NOTHING);
  });

  it("set point: 5-4 and 40-0, for the receiver and for the server; 6-5 in a tie-break", () => {
    expect(calls([...games("HAHAHAHAH"), ...points("HHH")]), "a break as well, and the set is the bigger one").toEqual({ home: "set", away: null });
    expect(calls([...games("HAHAHAHH"), ...points("HHH")]), "5-3, home serving").toEqual({ home: "set", away: null });
    expect(calls([...games(SIX_ALL), ...points("HAHAHAHAHAH")])).toEqual({ home: "set", away: null });
  });

  it("match point: with a set won already", () => {
    expect(calls([...games(FIRST_SET), ...games("HAHAHAHAH"), ...points("HHH")])).toEqual({ home: "match", away: null });
  });

  it("at a deciding point it is break point for the receiver and still nothing for the server", () => {
    expect(calls(points("HAHAHA"), { cfg: DOUBLES })).toEqual({ home: null, away: "break" });
  });

  it("nothing once the match is over, played out or not", () => {
    expect(calls([setScore(6, 4), setScore(6, 4)])).toEqual(NOTHING);
    expect(calls([...points("AHAHA"), ["core.forfeit", { by: "H", reason: "retired" }]])).toEqual(NOTHING);
  });
});

describe("the halves", () => {
  it("before the first point: everything at nothing, and home serves from the right", () => {
    const view = viewOf([]);
    expect(board(view)).toMatchObject({ kind: "halves", tally: "0:0", periodsLabel: "Sets" });
    expect(line(view)).toEqual(["Set 1 of 3", null, null]);
    const both = { big: "0", won: 0, periods: [], periodsWord: "Sets", count: { label: "Games", value: "0" }, call: null, card: null };
    expect(board(view).halves).toMatchObject([
      { side: "home", names: ["Mara Lindqvist"], serving: "Serving, right", lit: true, ...both },
      { side: "away", names: ["Ines Carvalho"], serving: null, lit: false, ...both },
    ]);
    expect(each(view, (half) => half.server ?? null), "nobody is named in singles").toEqual([null, null]);
  });

  // The mockup's screen "Advantage and break point": 6-4, then 4-3 and advantage on Ines Carvalho's serve. Seven games: the ends have changed.
  it("a game under way in singles", () => {
    const view = viewOf([...games(FIRST_SET), ...games("HAHAHAH"), ...points("HAHAHAH")]);
    expect(line(view)).toEqual(["Set 2 of 3", null, "Ends changed"]);
    expect(board(view).tally).toBe("1:0");
    expect(each(view, ({ big, serving, lit, periods, count, call }) => [big, serving, lit, periods, count?.value, call])).toEqual([
      ["AD", null, false, [{ value: "6", won: false }], "4", "Break point"],
      ["40", "Serving, left", true, [{ value: "4", won: false }], "3", null],
    ]);
  });

  it("a tap is the desktop half's own; there is none below the level that records points", () => {
    const view = viewOf(points("HA"), { lineups: PAIRS });
    const desktop = buildScorebug(view, t).halves.map((half) => half.tapEvent);
    expect(desktop[0]).toMatchObject({ type: "tennis.point", payload: { by: "H" } });
    expect(each(view, (half) => half.tap)).toEqual(desktop);
    expect(each(view, (half) => half.hint)).toEqual(Array(2).fill({ text: "Tap", says: "Tap to award the point" }));
    expect(each(viewOf([], { band: 2 }), (half) => [half.tap, half.hint])).toEqual([[null, null], [null, null]]);
  });

  it("counts the points of the whole match, so a game ending does not look like points taken back", () => {
    expect(each(viewOf(points("HHAH")), (half) => half.won)).toEqual([3, 1]);
    expect(each(viewOf(points("HHAHH")), (half) => half.won), "the game is over").toEqual([4, 1]);
  });

  it("the middle place: deuce, a deciding point, a tie-break, a match tie-break", () => {
    const middle = (entries: Entry[], over = {}) => board(viewOf(entries, over)).middle;
    expect(middle(points("HAHAHA"))).toBe("Deuce");
    expect(middle(points("HAHAHAH")), "at an advantage the half says it").toBeNull();
    expect(middle(points("HAHAHA"), { cfg: DOUBLES })).toBe("Deciding point");
    expect(middle(games(SIX_ALL))).toBe("Tie-break");
    expect(middle([setScore(6, 4), setScore(4, 6)], { cfg: DOUBLES })).toBe("Match tie-break");
  });

  it("at a deciding point the side serves, but not from a side of the court", () => {
    expect(each(viewOf(points("HAHAHA"), { cfg: DOUBLES }), (half) => half.serving)).toEqual(["Serving", null]);
  });

  it("a pair with a declared order: who of them serves, and in a tie-break only which side does", () => {
    const servers = (entries: Entry[], lineups = PAIRS) => each(viewOf(entries, { lineups }), (half) => [half.serving, half.server ?? null]);
    expect(servers([])).toEqual([["Serving, right", "Mara Lindqvist serves"], [null, null]]);
    expect(servers(games("HA")), "the third game is the partner's").toEqual([["Serving, right", "Tola Okafor serves"], [null, null]]);
    expect(servers([...games(SIX_ALL), ...points("H")])).toEqual([[null, null], ["Serving, left", null]]);
    expect(servers([], UNDECLARED)).toEqual([["Serving, right", null], [null, null]]);
  });

  it("without a line-up: the two sides by name, and one of them serves", () => {
    expect(each(viewOf([], { lineups: NOBODY }), (half) => [half.names, half.serving, half.server ?? null])).toEqual([[["Home"], "Serving, right", null], [["Away"], null, null]]);
  });

  // The mockup's screen "Match tie-break": 6-4 4-6, then 9-6.
  it("in a match tie-break there are no games, and the sets stay", () => {
    const view = viewOf([setScore(6, 4), setScore(4, 6), ...points("HAHAHAHAHAHAHHH")], { cfg: DOUBLES, lineups: PAIRS });
    expect(board(view)).toMatchObject({ tally: "1:1", left: "Set 3 of 3" });
    expect(each(view, ({ big, periods, count, call }) => [big, periods.map(({ value }) => value), count, call])).toEqual([
      ["9", ["6", "4"], undefined, "Match point"],
      ["6", ["4", "6"], undefined, null],
    ]);
  });

  it("the heaviest code violation of this set, and it goes with the next one", () => {
    const cards = (entries: Entry[]) => each(viewOf(entries), (half) => half.card);
    const first: Entry[] = [violation("A", "point_penalty"), violation("A", "warning"), violation("H", "warning")];
    expect(cards(first)).toEqual([{ tone: "caution", label: "Warning" }, { tone: "dismissal", label: "Point penalty" }]);
    expect(cards([...first, ...games(FIRST_SET)])).toEqual([null, null]);
    expect(cards([...first, ...games(FIRST_SET), ...points("H"), violation("H", "game_penalty")])).toEqual([{ tone: "dismissal", label: "Game penalty" }, null]);
    expect(cards([violation("A", "warning"), ["core.void", {}, "e-1"]]), "taken back").toEqual([null, null]);
    expect(cards([...games(FIRST_SET), violation("H", "warning"), setScore(6, 2)]), "over: those of the last set").toEqual([{ tone: "caution", label: "Warning" }, null]);
  });

  it("on the final board after a match that stopped between two sets: the violations of the set that was played", () => {
    const retired: Entry = ["core.forfeit", { by: "A", reason: "retired" }];
    const cards = (entries: Entry[]) => each(viewOf([...entries, retired]), (half) => half.card?.label ?? null);
    const first: Entry[] = [violation("A", "warning"), ...games("HHHHHH")];
    expect(cards(first), "a warning, 6-0, retired").toEqual([null, "Warning"]);
    expect(cards([...first, violation("A", "point_penalty")]), "one more before the next set began: that one").toEqual([null, "Point penalty"]);
    expect(cards([...first, ...points("H")]), "the second set was under way").toEqual([null, null]);
  });

  it("Undo of the last point gives the board from before it, inside a game and over the end of a set and of the match", () => {
    let checked = 0;
    for (const before of [points("HA"), [...games("HAHAHAHAH"), ...points("HHH")], [...games(FIRST_SET), ...games("HAHAHAHAH"), ...points("HHH")]]) {
      const after = [...before, ...points("H")];
      expect(spec(viewOf(after)), "the point changed it").not.toEqual(spec(viewOf(before)));
      expect(spec(viewOf([...after, ["core.void", {}, `e-${after.length}`]]))).toEqual(spec(viewOf(before)));
      checked++;
    }
    expect(checked).toBe(3);
  });

  it("before the start there is no board; the skin gives this one to the pad, which asks nothing and keeps Undo on its line", () => {
    expect(tennisPhoneBoard(viewOf(null), t)).toBeNull();
    const view = viewOf(points("HA"));
    const given = tennisSkinV3(t).phoneBoard?.(view, t);
    expect(given).toEqual(spec(view));
    expect(given).toMatchObject({ undo: "line", question: null, players: null, extraActions: [], result: null });
  });
});

// -------------------------------------------------------------------------------------------------------------------------- the end

describe("the end", () => {
  // The mockup's screen "Match over", with a tie-break that ends 7-5.
  const TWO_SETS: Entry[] = [...games(FIRST_SET), ...games(SIX_ALL), ...points("HAHAHAHAHAHH")];

  it("after two sets: who won and how, a box for each set and one for the sets won", () => {
    const view = viewOf(TWO_SETS);
    expect(spec(view)).toMatchObject({ result: "Mara Lindqvist won 6–4 7–6(5)", rows: [] });
    expect(tennis.summary(view.state as Parameters<typeof tennis.summary>[0]).headline, "the engine writes the sets the same way").toMatch(/ 6–4 7–6\(5\)$/);
    expect(board(view)).toMatchObject({ tally: "2:0", left: "Final", right: null });
    expect(board(view).middle, "left out: the right place may have the whole line").toBeUndefined();
    expect(each(view, ({ serving, lit, tap, hint, final }) => ({ serving, lit, tap, hint, final }))).toEqual([
      {
        serving: "Won", lit: true, tap: null, hint: null,
        final: { boxes: [{ label: "Set 1", value: "6", won: true }, { label: "Set 2", value: "7", won: true }], total: { label: "Sets", value: "2", won: true } },
      },
      {
        serving: null, lit: false, tap: null, hint: null,
        final: { boxes: [{ label: "Set 1", value: "4", won: false }, { label: "Set 2", value: "6", note: "5", won: false }], total: { label: "Sets", value: "0", won: false } },
      },
    ]);
  });

  it("the top side's games come first, also when the other side won", () => {
    expect(spec(viewOf([setScore(4, 6), ["tennis.set_summary", { home: 6, away: 7, tb: { home: 3, away: 7 } }]])).result).toBe("Ines Carvalho won 4–6 6–7(3)");
  });

  it("after a match tie-break: it is a box of its own, and in square brackets in the result", () => {
    const view = viewOf([setScore(6, 4), setScore(4, 6), ...points("HAHAHAHAHAHAHHHH")], { cfg: DOUBLES, lineups: PAIRS });
    expect(spec(view).result).toBe("Mara Lindqvist won 6–4 4–6 [10–6]");
    expect(each(view, (half) => half.final!.boxes.at(-1))).toEqual([{ label: "MTB", value: "10", won: true }, { label: "MTB", value: "6", won: false }]);
  });

  it("in French the box has the letters of the name the board used during play", () => {
    const french = (played: string) => tennisPhoneBoard(viewOf([setScore(6, 4), setScore(4, 6), ...points(played)], { cfg: DOUBLES }), tFr)!.board as PhoneHalvesBoard;
    expect(french("HA").middle).toBe("Super tie-break");
    expect(french("HHHHHHHHHH").halves[0].final!.boxes.at(-1)!.label).toBe("STB");
  });

  // The mockup's screen "Retired": 6-4, and 2-3 in the second set.
  it("after a retirement: nobody has Won, and the set that was stopped keeps its games", () => {
    const view = viewOf([...games(FIRST_SET), ...games("AHAHA"), ...points("HA"), ["core.forfeit", { by: "A", reason: "retired" }]]);
    expect(spec(view)).toMatchObject({ result: "Mara Lindqvist won (ret.)", rows: [] });
    expect(board(view)).toMatchObject({ tally: "1:0", left: "Final", right: "Retired · Ines Carvalho" });
    expect(each(view, ({ serving, lit, tap }) => [serving, lit, tap])).toEqual([[null, false, null], [null, false, null]]);
    expect(each(view, (half) => half.final)).toEqual([
      { boxes: [{ label: "Set 1", value: "6", won: true }, { label: "Set 2", value: "2", won: false }], total: { label: "Sets", value: "1", won: false } },
      { boxes: [{ label: "Set 1", value: "4", won: false }, { label: "Set 2", value: "3", won: false }], total: { label: "Sets", value: "0", won: false } },
    ]);
  });

  it("ended before a point: no box but the sets", () => {
    const view = viewOf([["core.forfeit", { by: "A", reason: "walkover" }]]);
    expect(board(view).right).toBe("Walkover · Ines Carvalho");
    expect(each(view, (half) => half.final!.boxes)).toEqual([[], []]);
  });

  it("abandoned: the board as it was stopped, without a result and without a tap", () => {
    const view = viewOf([...games(FIRST_SET), ...points("HHA"), ["core.abandon", { reason: "rain" }]]);
    expect(spec(view).result).toMatch(/^This match was abandoned\./);
    expect(spec(view).rows).toEqual([]);
    expect(line(view)).toEqual(["Set 2 of 3", null, null]);
    expect(each(view, ({ big, periods, count, call, serving, lit, tap, final }) => [big, periods.length, count?.value, call, serving, lit, tap, final])).toEqual([
      ["30", 1, "0", null, null, false, null, undefined],
      ["15", 1, "0", null, null, false, null, undefined],
    ]);
  });
});

// ------------------------------------------------------------------------------------------------------------------------- the keys

/** The pad's own route from the skin's tiles and the engine's actions to the keys (phone-pad.tsx, pad-host.tsx). */
function keysOf(view: PadHostView) {
  const phase = resolvePhase(view);
  const padSpec = tennis.padSpec!(view.cfg as typeof TOUR);
  const sheets = buildSheets(view, t);
  const tiles = filterTilesByBand(buildTiles(view), sheets, [], padSpec.fidelity, view.band);
  const actions = moreActions(padSpec, { state: view.state, summary: {}, phase, band: view.band }, dedicatedEventTypes(tiles, sheets, [], buildScorebug(view, t)), new Set(refusedEventTypes(view)));
  const built = tennisPhoneBoard(view, t);
  const covered = coveredBy(built);
  const offered = tilesForPhase(tiles, phase).filter(({ action }) => !("sheet" in action && action.sheet === MORE_SHEET_KEY));
  const { rows, more } = placeKeys(built?.rows ?? [], offered, covered);
  return {
    offered: [...offered.map(({ id }) => id), ...actions.map(({ type }) => type)],
    more: [...more.map(({ id }) => id), ...actions.map(({ type }) => type).filter((type) => !covered.has(type))],
    rows: rows.map(({ keys, stays }) => ({ keys: keys.map((key) => (key.kind === "tile" ? key.tile.id : key.kind === "board" ? key.key.id : key.control)), ...(stays ? { stays } : {}) })),
  };
}

describe("the keys", () => {
  const ALL = ["sanction", "interruption", "gameAward"];

  it("one row. Set score is in it until the first point of a set, and is back when the next one starts", () => {
    const rows = (entries: Entry[], over = {}) => keysOf(viewOf(entries, over)).rows;
    expect(rows([])).toEqual([{ keys: [...ALL, "setScore"] }]);
    expect(rows(points("H"))).toEqual([{ keys: ALL, stays: true }]);
    expect(rows([...points("H"), ["core.void", {}, "e-1"]]), "taken back").toEqual([{ keys: [...ALL, "setScore"] }]);
    expect(rows(games(FIRST_SET)), "set 2 has no point yet").toEqual([{ keys: [...ALL, "setScore"] }]);
    expect(rows([...games(FIRST_SET), ...games("H")])).toEqual([{ keys: ALL, stays: true }]);
  });

  it("no game can be awarded in a tie-break of either kind, so its key is gone", () => {
    expect(keysOf(viewOf([...games(SIX_ALL), ...points("H")])).rows).toEqual([{ keys: ["sanction", "interruption"], stays: true }]);
    expect(keysOf(viewOf([setScore(6, 4), setScore(4, 6)], { cfg: DOUBLES })).rows).toEqual([{ keys: ["sanction", "interruption", "setScore"] }]);
  });

  it("a key has short words and says the whole of it", () => {
    const words = boardKeys(spec(viewOf([]))).map(({ label, says }) => [label, says]);
    expect(words).toEqual([["Code violation", "Code violation"], ["Interruption", "Interruption"], ["Award game", "Award game"]]);
  });

  // The one thing a phone does not offer is the level Default of a code violation: it ends the match, which is the organiser's to do. It is a step of
  // the violation's sheet, not a tile or an action, so it is not in this count.
  it("in all five variants, at every recording level: each tile and each engine action is a key or stood for by one, so there is no More", () => {
    const LEDGERS: readonly [name: string, phase: "live" | "post", entries: Entry[]][] = [
      ["no point yet", "live", []],
      ["in a game", "live", points("HHA")],
      ["a game won", "live", games("HAH")],
      ["a new set", "live", [...games("HHHHHH")]],
      ["retired", "post", [...points("HHA"), ["core.forfeit", { by: "A", reason: "retired" }]]],
      ["abandoned", "post", [...points("HHA"), ["core.abandon", { reason: "rain" }]]],
    ];
    const breaker: Entry[] = games(SIX_ALL);
    const seen = { views: 0, offered: 0, keys: new Set<string>() };
    const variants = Object.keys(tennis.variants);
    expect(variants).toHaveLength(5);
    for (const variant of variants) {
      const cfg = cfgOf(variant);
      // Where a set is won with four games, its tie-break comes sooner.
      const toBreaker = breaker.slice(0, 2 * 4 * (cfg.set.tiebreakAt ?? 0));
      const straight: Entry[] = games("H".repeat(cfg.set.gamesTo));
      const ledgers = [...LEDGERS.map(([name, phase, entries]) => [name, phase, name === "a new set" ? straight : entries] as const), ["a tie-break", "live", toBreaker] as const, ["won", "post", Array(Math.ceil(cfg.bestOf / 2)).fill(straight).flat() as Entry[]] as const];
      for (const [name, phase, entries] of ledgers) {
        for (const lineups of [SINGLES, PAIRS, NOBODY]) {
          for (const band of BANDS) {
            const view = viewOf(entries, { cfg, lineups, band });
            const where = `${variant}, ${name}, level ${band}`;
            expect(resolvePhase(view), where).toBe(phase);
            if (name === "a tie-break") expect(board(view).middle, where).toBe("Tie-break");
            const { offered, more, rows } = keysOf(view);
            expect(more, where).toEqual([]);
            const keys = rows.flatMap((row) => row.keys);
            expect(new Set(keys).size, `${where}: no key twice`).toBe(keys.length);
            if (phase === "post") expect(rows, where).toEqual([]);
            else expect(keys.length > 0, `${where}: keys only where something is offered`).toBe(offered.length > 0);
            seen.views++;
            seen.offered += offered.length;
            for (const key of keys) seen.keys.add(key);
          }
        }
      }
    }
    expect(seen.views).toBe(5 * 8 * 3 * 4);
    expect(seen.offered).toBeGreaterThan(seen.views);
    expect([...seen.keys].sort()).toEqual(["gameAward", "interruption", "sanction", "setScore"]);
  });
});
