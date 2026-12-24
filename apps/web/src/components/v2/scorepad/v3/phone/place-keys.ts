// Puts a skin's tiles where its phone board asks for them. The keys carry the skin's own `TileSpec` objects, so what a key sends,
// whether it is enabled and which sheet it opens stay the skin's answer. Every tile no row names goes to More, so no action is lost:
// but one that is off for long (`TileSpec.offForLong`) is nowhere.
import { MORE_SHEET_KEY, type TileSpec } from "../types";
import type { PhoneKey, PhoneKeyLook, PhoneRow } from "./types";

export type PlacedKey =
  | { kind: "tile"; tile: TileSpec; look: PhoneKeyLook }
  | { kind: "control"; control: "undo" | "more" };

/** The tile that opens More on today's pad. The phone pad has its own More key, so this one is neither a key nor a row in it.
 *  Found by its sheet, not its id: the skins do not agree on the id. */
function opensMore(tile: TileSpec): boolean {
  return "sheet" in tile.action && tile.action.sheet === MORE_SHEET_KEY;
}

export function placeKeys(
  rows: readonly PhoneRow[],
  tiles: readonly TileSpec[],
): { rows: (Pick<PhoneRow, "height" | "stays"> & { keys: PlacedKey[] })[]; more: TileSpec[] } {
  const offered = tiles.filter((tile) => !opensMore(tile) && tile.offForLong !== true);
  const placed = new Set<TileSpec>();

  const place = (key: PhoneKey): PlacedKey[] => {
    if ("control" in key) return [{ kind: "control", control: key.control }];
    const tile = offered.find((candidate) => candidate.id === key.tile);
    if (tile === undefined) return [];
    placed.add(tile);
    return [{ kind: "tile", tile, look: key.look }];
  };

  const placedRows = rows.map((row) => ({ ...row, keys: row.keys.flatMap(place) }));
  return { rows: placedRows, more: offered.filter((tile) => !placed.has(tile)) };
}
