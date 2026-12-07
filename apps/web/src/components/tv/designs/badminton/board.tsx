// The badminton court board (hall TV Task 5; spec §5.2): the generic court-as-stage composition with badminton's own surface, and the
// serving dot resting in the service court the serving side's score names; its pill lists the games played (Task 6b: `history`). Plates, chrome, the sponsor strip, the scoring QR
// rail and the between-matches screens are the shared parts, not forked: only the court drawing and the dot's place are badminton's.
//
// NOT a `"use client"` module, and hookless (the contract test calls it as a plain function).
import type { ReactElement } from "react";
import { CourtBoard } from "../generic/generic-board";
import type { TvFrame } from "../types";
import { BadmintonCourt } from "./court";
import { serviceSpotOf } from "./serve";

export function BadmintonBoard({ frame }: { frame: TvFrame }): ReactElement {
  return CourtBoard({ frame, Court: BadmintonCourt, dotAt: serviceSpotOf(frame.match), history: true });
}
