// Groups 1-2 G6 — the clock-and-goal design's MATCH SCREENS (football, hockey, ice hockey): Starting soon, Result, Stream ended and, on the
// compositor only, Reconnecting. The cards are the two designs' shared drawing (`shared/scene-card.tsx`, signed mock `g12m30a1`, R59): what
// is design-specific is where the card may stand — the core's card region beside THIS design's declared safe area (`sceneCardSafeArea`: the
// bug and its lockup, a band from the top edge), so a card always starts below the bug (y 180, `SLOT_TOP`) and never under the match tag, which rides
// the bug's own row. It replaces G4b's interim `OverlayMatchCard`.
import type { ReactNode } from "react";
import { GroupScene } from "../shared/scene-card";
import type { OverlayFrame } from "../types";

export function ClockGoalScene({ frame }: { frame: OverlayFrame }): ReactNode {
  return <GroupScene frame={frame} />;
}
