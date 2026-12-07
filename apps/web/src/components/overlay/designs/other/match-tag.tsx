// Per-sport overlay group 3 H6 - the "other" design's MATCH TAG (R9): the competition's stage and the two sides on ONE line ("HARBOUR CARROM CUP, SEMI-FINAL - PRIYA RAMAN v
// TOBIAH LINDQVIST"), drawn iff the core says it is visible (`frame.matchTag.visible`: for the page's first six seconds). The words are the set design's one line
// (`matchTagLineOf`: R22 / R37 side names, the model's slate label), in this design's corner: the picture's top-left, the box being bottom-left. It stands down while a
// scene's card is up - the card names the same two sides and the stage.
import type { ReactNode } from "react";
import { matchTagLineOf } from "../set/match-tag";
import type { OverlayFrame } from "../types";

export function OtherMatchTag({ frame }: { frame: OverlayFrame }): ReactNode {
  if (!frame.matchTag.visible || frame.scene.card !== null) return null;
  return (
    <div data-testid="ovl-match-tag" className="ot-mt">
      <span data-testid="ovl-match-tag-text" className="ot-mt-text">
        {matchTagLineOf(frame)}
      </span>
    </div>
  );
}
