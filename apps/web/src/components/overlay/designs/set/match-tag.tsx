// Groups 1-2 G5b — the set design's MATCH TAG (R9; mock g2 `.tag`): the competition's stage and the two sides on ONE line ("CLUB OPEN, SEMI-FINAL · NADIRA
// OKONKWO v ELIN MARSH"), drawn iff the core says it is visible (`frame.matchTag.visible`: with a break card, and for the page's first six seconds). The
// core's `matchTag.text` carries the two side CODES; R22 / R37 want the side NAMES here (a team in full, a person initial + surname, a pair each partner), so
// the design composes the line from the model's own slate label and `sideName`. Only the VISIBILITY is the frame's; the words are read here.
//
// OWNER RULING 2026-12-04 (the compact scorebug): the tag is one 30 px line in a strip as tall as a box row (31), level with it - two lines (a 48 px sides
// line over the label, 102 px of tag) stood taller than the 67 px box and reached the lockup under it. A line too long for the strip's 900 is cut with an
// ellipsis (these are the full names, not the bug's, which never are).
//
// WHERE IT SITS depends on the corner the sport's box leaves free: a TOP box (badminton, volleyball) carries the tag BESIDE it, in flow so the
// tag starts where the box's own width ends and takes what is left up to the watermark; a BOTTOM box (tennis, table tennis) leaves the top
// of the picture free, so the tag takes the top-left corner.
import type { ReactNode } from "react";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";

export interface MatchTagParts {
  /** `HOME v AWAY`, the side names upper-cased as the other design's tag does. */
  sides: string;
  /** The stage's label, else the competition's, upper-cased; "" when the model names none. */
  label: string;
}

export function matchTagPartsOf(frame: OverlayFrame): MatchTagParts {
  const { model, msg } = frame;
  const label = (model.slateMeta?.stage?.trim() || model.slateMeta?.competition?.trim() || "").toUpperCase();
  return { sides: `${sideName(model.sides[0]).toUpperCase()} ${msg("overlay.vs")} ${sideName(model.sides[1]).toUpperCase()}`, label };
}

/** The tag's line: `LABEL · HOME v AWAY`, or the sides alone when the model names no label. */
export function matchTagLineOf(frame: OverlayFrame): string {
  const { sides, label } = matchTagPartsOf(frame);
  return label === "" ? sides : `${label} \u00b7 ${sides}`;
}

export function SetMatchTag({ frame }: { frame: OverlayFrame }): ReactNode {
  if (!frame.matchTag.visible) return null;
  return (
    <div data-testid="ovl-match-tag" className="st-mt">
      <span data-testid="ovl-match-tag-text" className="st-mt-text">
        {matchTagLineOf(frame)}
      </span>
    </div>
  );
}
