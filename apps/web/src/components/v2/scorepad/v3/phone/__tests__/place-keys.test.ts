// Where each of a skin's tiles goes on the phone pad: a key the skin placed, or the More list. No tile may be lost, because a
// tile that is in neither is an action the scorer cannot record.
//
// Sport-agnostic: placement works on tile ids, so the tiles here are made up and there is no sport sweep.
import { describe, expect, it } from "vitest";
import type { MessageKey } from "@/lib/messages";
import { MORE_SHEET_KEY, type TileSpec } from "../../types";
import { coveredBy, placeKeys } from "../place-keys";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneRow } from "../types";

const K = (key: string): MessageKey => key as MessageKey;

const tile = (id: string, action: TileSpec["action"] = { event: { type: "test.tap", payload: { id } } }): TileSpec => ({
  id,
  label: K(`test.${id}`),
  kind: "standard",
  phases: ["live"],
  action,
});

const ONE = tile("one");
const FOUR = tile("four");
const REVIEW = tile("review", { sheet: "review" });
const SWAP = tile("swap", { swap: "bench" });
const MORE = tile("drawer", { sheet: MORE_SHEET_KEY });
const TILES: readonly TileSpec[] = [ONE, FOUR, REVIEW, SWAP, MORE];

const ROWS: readonly PhoneRow[] = [
  { height: "run", keys: [{ tile: "one", look: "run" }, { tile: "four", look: "boundary" }] },
  { height: "action", keys: [{ control: "undo" }, { control: "more" }] },
];

describe("placeKeys", () => {
  it("places the skin's own tile object, with the look the row gave it, and keeps the row's order and height", () => {
    const { rows } = placeKeys(ROWS, TILES);
    expect(rows.map((row) => row.height)).toEqual(["run", "action"]);
    expect(rows[0]!.keys).toEqual([
      { kind: "tile", tile: ONE, look: "run" },
      { kind: "tile", tile: FOUR, look: "boundary" },
    ]);
    const first = rows[0]!.keys[0]!;
    expect(first.kind === "tile" && first.tile).toBe(ONE);
    expect(rows[1]!.keys).toEqual([
      { kind: "control", control: "undo" },
      { kind: "control", control: "more" },
    ]);
  });

  it("puts every tile it did not place in More, once, in the skin's order", () => {
    expect(placeKeys(ROWS, TILES).more).toEqual([REVIEW, SWAP]);
  });

  it("puts the tile that opens More in neither, even when a row names it", () => {
    const naming: PhoneRow[] = [...ROWS, { height: "extra", keys: [{ tile: MORE.id, look: "plain" }] }];
    for (const rows of [ROWS, naming]) {
      const placed = placeKeys(rows, TILES);
      expect(placed.more).not.toContain(MORE);
      expect(placed.rows.flatMap((row) => row.keys).filter((key) => key.kind === "tile" && key.tile === MORE)).toEqual([]);
    }
  });

  it("a tile the skin withholds is no key, and a row that stays says so when it is left empty", () => {
    const { rows } = placeKeys(
      [
        { height: "extra", keys: [{ tile: "gone", look: "extra" }, { tile: "one", look: "run" }] },
        { height: "action", keys: [{ tile: "also-gone", look: "plain" }], stays: true },
      ],
      TILES,
    );
    expect(rows).toEqual([
      { height: "extra", keys: [{ kind: "tile", tile: ONE, look: "run" }] },
      { height: "action", keys: [], stays: true },
    ]);
  });

  it("loses no tile: placed, in More and the More tile add up to all of them", () => {
    expect(TILES.length, "checked 0 tiles").toBeGreaterThan(0);
    const { rows, more } = placeKeys(ROWS, TILES);
    const placed = rows.flatMap((row) => row.keys).filter((key) => key.kind === "tile");
    expect(placed.length + more.length + 1).toBe(TILES.length);
  });

  it("puts everything in More when the skin places nothing, and nothing anywhere when there are no tiles", () => {
    expect(placeKeys([], TILES)).toEqual({ rows: [], more: [ONE, FOUR, REVIEW, SWAP] });
    expect(placeKeys(ROWS, [])).toEqual({
      rows: [
        { height: "run", keys: [] },
        { height: "action", keys: [{ kind: "control", control: "undo" }, { kind: "control", control: "more" }] },
      ],
      more: [],
    });
  });

  it("a covered tile is neither a key nor in More, whoever names it; one that nothing covers and no row places is in More, once", () => {
    const { rows, more } = placeKeys(ROWS, TILES, new Set([FOUR.id, REVIEW.id, "no.such.tile"]));
    expect(rows[0]!.keys).toEqual([{ kind: "tile", tile: ONE, look: "run" }]);
    expect(more).toEqual([SWAP]);
    expect(placeKeys(ROWS, TILES, new Set())).toEqual(placeKeys(ROWS, TILES));
  });

  it("an empty place stays in its row, and is no key of the board; a tile that is gone still leaves none", () => {
    const { rows, more } = placeKeys([{ height: "action", keys: [{ gap: "first" }, { tile: "gone", look: "plain" }, { gap: "second" }, { control: "more" }] }], TILES);
    expect(rows).toEqual([{ height: "action", keys: [{ kind: "control", control: "gap", id: "first" }, { kind: "control", control: "gap", id: "second" }, { kind: "control", control: "more" }] }]);
    expect(more).toEqual([ONE, FOUR, REVIEW, SWAP]);
  });

  it("a key that is not a tile keeps its place in the row, with the rest of it", () => {
    const board: PhoneBoardKey = { id: "end", label: "End", says: "End the act", press: { sheet: "end" } };
    const { rows, more } = placeKeys([{ height: "action", keys: [{ board }, { tile: "one", look: "plain" }, { control: "more" }] }], TILES);
    expect(rows[0]!.keys).toEqual([{ kind: "board", key: board }, { kind: "tile", tile: ONE, look: "plain" }, { kind: "control", control: "more" }]);
    expect(more).toEqual([FOUR, REVIEW, SWAP]);
  });
});

describe("coveredBy", () => {
  const key = (id: string, over: Partial<PhoneBoardKey> = {}): PhoneBoardKey => ({ id, label: id, says: id, press: null, ...over });
  const INNINGS = { kind: "innings" } as PhoneBoardSpec["board"];
  const spec = (over: Partial<PhoneBoardSpec>): PhoneBoardSpec => ({ board: INNINGS, rows: [], undo: "line", question: null, result: null, extraActions: [], players: null, ...over });

  it("what the columns, the bottom row and More's own rows stand for, what they press, and what is hidden", () => {
    const board: PhoneBoardSpec["board"] = {
      kind: "clock",
      clock: { face: String, shown: null, words: "", started: false, button: null, atFloor: String },
      columns: [
        { side: "home", name: "", score: "", marks: [], main: key("m", { press: { tile: "main" } }), small: [key("s", { covers: ["small", "a.type"] }), null], note: null },
        { side: "away", name: "", score: "", marks: [], main: null, small: [], note: null },
      ],
    };
    const covered = coveredBy(spec({ board, rows: [{ height: "action", keys: [{ gap: "empty" }, { board: key("end", { covers: ["whistle"] }) }, { control: "more" }] }], more: [key("row", { press: { tile: "row" }, covers: ["b.type"] })], hidden: ["gone", "c.type"] }));
    expect([...covered].sort()).toEqual(["a.type", "b.type", "c.type", "gone", "main", "row", "small", "whistle"]);
  });

  it("in a shoot-out: what its two big keys and the key of who takes it stand for", () => {
    const row = (side: "home" | "away") => ({ side, name: "", marks: [], score: "", says: "" });
    const board = { kind: "kicks", title: "", count: null, rows: [row("home"), row("away")], ask: "", taker: key("who", { covers: ["who.type"] }), keys: [key("in", { covers: ["shot"] }), key("out", { press: { tile: "wide" } })], rest: true, taken: 0 } satisfies PhoneBoardSpec["board"];
    expect([...coveredBy(spec({ board }))].sort()).toEqual(["shot", "who.type", "wide"]);
    expect([...coveredBy(spec({ board: { ...board, taker: null, keys: null }, hidden: ["gone"] }))]).toEqual(["gone"]);
  });

  it("a board without any of them covers nothing", () => {
    expect(coveredBy(spec({ rows: ROWS })).size).toBe(0);
    expect(coveredBy(null).size).toBe(0);
  });
});
