// Puts a skin's tiles where its phone board asks for them. The keys carry the skin's own `TileSpec` objects, so what a key sends,
// whether it is enabled and which sheet it opens stay the skin's answer. Every tile no row names goes to More, so no action is lost:
// but one that is off for long (`TileSpec.offForLong`) is nowhere, and one that a key of the board stands for is there already.
import { MORE_SHEET_KEY, type TileSpec } from "../types";
import type { PhoneBoardKey, PhoneBoardSpec, PhoneKey, PhoneKeyLook, PhoneRow } from "./types";

export type PlacedKey =
  | { kind: "tile"; tile: TileSpec; look: PhoneKeyLook }
  | { kind: "board"; key: PhoneBoardKey }
  | { kind: "control"; control: "undo" | "more" }
  /** An empty place. */
  | { kind: "control"; control: "gap"; id: string };

/** The tile that opens More on today's pad. The phone pad has its own More key, so this one is neither a key nor a row in it.
 *  Found by its sheet, not its id: the skins do not agree on the id. */
function opensMore(tile: TileSpec): boolean {
  return "sheet" in tile.action && tile.action.sheet === MORE_SHEET_KEY;
}

/** Every key of the board that is not a tile: on it, in the bottom row, and in More. */
export function boardKeys({ board, rows, more = [] }: PhoneBoardSpec): PhoneBoardKey[] {
  const own =
    board.kind === "clock" ? board.columns.flatMap(({ main, small }) => [main, ...small])
    : board.kind === "squares" ? board.columns.flatMap(({ main, small = [] }) => [main, ...small])
    : board.kind === "choices" ? board.choices.map(({ main }) => main)
    : board.kind === "kicks" ? [board.taker, ...(board.keys ?? [])]
    : [];
  const bottom = rows.flatMap(({ keys }) => keys.map((key) => ("board" in key ? key.board : null)));
  return [...own, ...bottom, ...more].filter((key) => key !== null);
}

/** Tile ids and engine event types that need no key and no row of their own: what the board's keys and More's own rows stand for or press, and what
 *  the skin hides. */
export function coveredBy(spec: PhoneBoardSpec | null): ReadonlySet<string> {
  if (spec === null) return new Set();
  const stoodFor = boardKeys(spec).flatMap(({ covers = [], press }) => [...covers, ...(press !== null && "tile" in press ? [press.tile] : [])]);
  return new Set([...stoodFor, ...(spec.hidden ?? [])]);
}

/** `covered` (`coveredBy`): tiles that are neither a key of a row nor in More. */
export function placeKeys(
  rows: readonly PhoneRow[],
  tiles: readonly TileSpec[],
  covered: ReadonlySet<string> = new Set(),
): { rows: (Pick<PhoneRow, "height" | "stays" | "words"> & { keys: PlacedKey[] })[]; more: TileSpec[] } {
  const offered = tiles.filter((tile) => !opensMore(tile) && tile.offForLong !== true && !covered.has(tile.id));
  const placed = new Set<TileSpec>();

  const place = (key: PhoneKey): PlacedKey[] => {
    if ("control" in key) return [{ kind: "control", control: key.control }];
    if ("board" in key) return [{ kind: "board", key: key.board }];
    if ("gap" in key) return [{ kind: "control", control: "gap", id: key.gap }];
    const tile = offered.find((candidate) => candidate.id === key.tile);
    if (tile === undefined) return [];
    placed.add(tile);
    return [{ kind: "tile", tile, look: key.look }];
  };

  const placedRows = rows.map((row) => ({ ...row, keys: row.keys.flatMap(place) }));
  return { rows: placedRows, more: offered.filter((tile) => !placed.has(tile)) };
}
