// Groups 1-2 G4b — the clock-and-goal MATCH TAG (R9; mock v2 `.tag.mt.A`): "SEMI-FINAL · HARBOUR HAWKS v RIVERSIDE ROYALS", beside the
// bug, drawn iff the core says it is visible (`frame.matchTag.visible`: with a break card, and for the page's first six seconds).
// The core's `matchTag.text` carries the two side CODES; R22/R37 want the side NAMES here (a team in full, a person initial +
// surname), so the design composes the line from the model's own slate label and `sideName`, in the core's order: the stage's
// label, else the competition's, upper-cased, then the two sides. Only the VISIBILITY is the frame's; the words are read here.
//
// OWNER RULING 2026-12-04 (the compact scorebug): one 30 px line in a strip as tall as the bug's row (31), level with the bug - the 66 px tag of the 40 px
// Fit text stood twice as tall as the 34 px bug and reached the lockup under it. A line too long for the strip is cut with an ellipsis (the full names).
import type { ReactNode } from "react";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";

/** The tag's line: `LABEL · HOME v AWAY`, or the sides alone when the model names no label. */
export function matchTagLineOf(frame: OverlayFrame): string {
  const { model, msg } = frame;
  const label = (model.slateMeta?.stage?.trim() || model.slateMeta?.competition?.trim() || "").toUpperCase();
  const sides = `${sideName(model.sides[0]).toUpperCase()} ${msg("overlay.vs")} ${sideName(model.sides[1]).toUpperCase()}`;
  return label === "" ? sides : `${label} · ${sides}`;
}

export function ClockGoalMatchTag({ frame }: { frame: OverlayFrame }): ReactNode {
  if (!frame.matchTag.visible) return null;
  return (
    <div data-testid="ovl-match-tag" className="cg-mt">
      <span data-testid="ovl-match-tag-text" className="cg-mt-text">
        {matchTagLineOf(frame)}
      </span>
    </div>
  );
}
