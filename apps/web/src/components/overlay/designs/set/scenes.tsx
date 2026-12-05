// Groups 1-2 G6 — the set design's MATCH SCREENS (tennis, badminton, table tennis, volleyball): Starting soon, Result, Stream ended and, on the
// compositor only, Reconnecting. The cards are the two designs' shared drawing (`shared/scene-card.tsx`, signed mock `g12m30a1`, R59): what is
// design-specific is where the card may stand — the core's card region beside THIS design's declared safe area (`safeAreaOf(corner)`: the box
// and its lockup), which is ABOVE a bottom box (tennis, table tennis) and BELOW a top one (badminton, volleyball). The Toss (tennis only) is
// G5a's `toss.tsx`, a card raised from the box, unchanged by the sign-off. It replaces G5b's interim `OverlayMatchCard`.
import type { ReactNode } from "react";
import { GroupScene } from "../shared/scene-card";
import type { OverlayFrame } from "../types";

export function SetScene({ frame }: { frame: OverlayFrame }): ReactNode {
  return <GroupScene frame={frame} />;
}
