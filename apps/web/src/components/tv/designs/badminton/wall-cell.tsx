// The badminton wall cell (hall TV Task 5): the same court made small, with the serving dot in its service court. The shared cell
// composition with badminton's surface; it never carries a QR (the wall is the screen that shows every court).
import type { ReactElement } from "react";
import { CourtWallCell } from "../generic/generic-wall-cell";
import type { TvFrame } from "../types";
import { BadmintonCourt } from "./court";
import { serviceSpotOf } from "./serve";

export function BadmintonWallCell({ frame }: { frame: TvFrame }): ReactElement {
  return CourtWallCell({ frame, Court: BadmintonCourt, dotAt: serviceSpotOf(frame.match) });
}
