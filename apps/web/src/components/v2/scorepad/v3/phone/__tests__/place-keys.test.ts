// Where each of a skin's tiles goes on the phone pad: a key the skin placed, or the More list. No tile may be lost, because a
// tile that is in neither is an action the scorer cannot record.
//
// Sport-agnostic: placement works on tile ids, so the tiles here are made up and there is no sport sweep.
import { describe, expect, it } from "vitest";
import type { MessageKey } from "@/lib/messages";
import { MORE_SHEET_KEY, type TileSpec } from "../../types";
import { placeKeys } from "../place-keys";
import type { PhoneRow } from "../types";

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

  it("holds the place of a withheld tile with its stand-in, and drops a withheld tile that has none", () => {
    const { rows } = placeKeys(
      [
        {
          height: "extra",
          keys: [
            { tile: "gone", look: "extra", standIn: { label: K("test.gone"), sublabelText: "+1" } },
            { tile: "also-gone", look: "plain" },
            { tile: "one", look: "run", standIn: { label: K("test.unused") } },
          ],
        },
      ],
      TILES,
    );
    expect(rows[0]!.keys).toEqual([
      { kind: "stand-in", id: "gone", label: K("test.gone"), sublabelText: "+1", look: "extra" },
      { kind: "tile", tile: ONE, look: "run" },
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
});
