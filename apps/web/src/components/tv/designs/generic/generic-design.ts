// The generic design as ONE `TvDesign` (a board and a wall cell), the fallback every unknown sport gets.
import type { TvDesign } from "../types";
import { GenericBoard } from "./generic-board";
import { GenericWallCell } from "./generic-wall-cell";

export const GENERIC_DESIGN: TvDesign = { Board: GenericBoard, WallCell: GenericWallCell };
