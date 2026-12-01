// Per-sport overlay T6b (slice 1) — the match tag (R9, mock v4 `.tag.left`): top-left, "SEMI-FINAL · HARBOUR HAWKS v
// RIVERSIDE ROYALS", drawn iff the core says it is visible (`frame.matchTag.visible`: with the over and innings cards, and
// for the page's first six seconds). The core's own `matchTag.text` carries the two side CODES; R22 wants the FULL names
// here, so the design composes the line itself from the model's own slate label and side names — the core's rule, in the
// core's order: the stage's label, else the competition's, upper-cased, then the two sides with a lower-case `v`. Only the
// VISIBILITY is the frame's; the words are read here (a later core change can hand the names through the frame).
import type { ReactNode } from "react";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";

export function CricketMatchTag({ frame }: { frame: OverlayFrame }): ReactNode {
  if (!frame.matchTag.visible) return null;
  const { model } = frame;
  const label = (model.slateMeta?.stage?.trim() || model.slateMeta?.competition?.trim() || "").toUpperCase();
  const sides = `${model.sides[0].name.toUpperCase()} v ${model.sides[1].name.toUpperCase()}`;
  return (
    <div data-testid="cricket-match-tag" className="cx-tag">
      <Fit className="cx-tag-text" testId="cricket-match-tag-text">
        {label === "" ? sides : `${label} · ${sides}`}
      </Fit>
    </div>
  );
}
