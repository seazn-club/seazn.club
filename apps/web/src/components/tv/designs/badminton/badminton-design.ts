// Badminton as ONE `TvDesign` (a board and a wall cell): the first sport with a design of its own, registered in `designs/index.ts`.
import type { TvDesign } from "../types";
import { BadmintonBoard } from "./board";
import { BadmintonWallCell } from "./wall-cell";

export const BADMINTON_DESIGN: TvDesign = { Board: BadmintonBoard, WallCell: BadmintonWallCell };
