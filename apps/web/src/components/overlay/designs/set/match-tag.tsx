// Groups 1-2 G5b — the set design's MATCH TAG (R9; mock g2 `.tag`): the two sides on one line and the competition's stage under it
// ("NADIRA OKONKWO v ELIN MARSH" / "CLUB OPEN, SEMI-FINAL"), drawn iff the core says it is visible (`frame.matchTag.visible`: with a break
// card, and for the page's first six seconds). The core's `matchTag.text` carries the two side CODES; R22 / R37 want the side NAMES here (a
// team in full, a person initial + surname, a pair each partner), so the design composes the lines from the model's own slate label and
// `sideName`. Only the VISIBILITY is the frame's; the words are read here.
//
// WHERE IT SITS depends on the corner the sport's box leaves free: a TOP box (badminton, volleyball) carries the tag BESIDE it, in flow so the
// tag starts where the box's own width ends and takes what is left up to the watermark; a BOTTOM box (tennis, table tennis) leaves the top
// of the picture free, so the tag takes the top-left corner. FIT (R23): the sides line grows its box, then its text shrinks to 75 %, then an
// ellipsis (cricket's own `Fit`); the label line is the floor size already (30 px: nothing to shrink to), so it ellipsises only.
import type { ReactNode } from "react";
import { Fit } from "../cricket/fit";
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

export function SetMatchTag({ frame }: { frame: OverlayFrame }): ReactNode {
  if (!frame.matchTag.visible) return null;
  const { sides, label } = matchTagPartsOf(frame);
  return (
    <div data-testid="ovl-match-tag" className="st-mt">
      <Fit className="st-mt-sides" testId="ovl-match-tag-text">
        {sides}
      </Fit>
      {label === "" ? null : (
        <small data-testid="ovl-match-tag-label" className="st-mt-label">
          {label}
        </small>
      )}
    </div>
  );
}
