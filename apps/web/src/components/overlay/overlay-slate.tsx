// The match / end card layer's state: which of the three states an `OverlayModel` alone drives. The stage's one reader of "is this match warming, ended or live"
// (the compositor's scene choice and the phone's card layer both start from it). The card itself is each design's own (`designs/*/scenes.tsx`); the shared
// `OverlayMatchCard` this file once drew went when the last design stopped using it (group 3 H11).
import type { OverlayModel } from "@/lib/overlay-model";

export type SlateState = "warming" | "ended" | "live";

export function slateStateOf(model: OverlayModel): SlateState {
  if (model.decided || model.voided) return "ended";
  if (!model.live) return "warming";
  return "live";
}
