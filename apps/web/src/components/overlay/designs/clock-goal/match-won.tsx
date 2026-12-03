// Groups 1-2 G4b — MATCH WON (football, hockey, ice hockey): the one slab a sport's own decision raises (`matchWonMoment`, G3; staged only
// for a design that lists `"matchWon"` in `outcomeMoments`, C14). The lime word block, the WINNER named per R37, and the final score at
// the right end where a goal slab draws its minute.
//
// THE CARD'S FACE is the moment's headline plus the frame's ROW fields only (Batch B "Card faces"): the winner is the side the model
// leads (`OverlaySide.led` — the winner once decided, read from `outcome.winner`) and the score is that side's and the other's `big`
// off the summary. Neither reads a fold- or window-sourced field, so the slab keeps its face across a fold fallback.
import type { ReactNode } from "react";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";

export function MatchWonView({ frame, moment }: { frame: OverlayFrame; moment: OverlayMoment }): ReactNode {
  const { model, phase } = frame;
  const winner = model.sides.findIndex((s) => s.led);
  return (
    <div data-testid="overlay-moment" data-kind={moment.kind} data-tone={moment.tone} data-phase={phase} data-seq={moment.seq} className={`cg-slab cg-slab--lime cg-slab--${phase}`}>
      <b data-testid="overlay-moment-word" className="cg-slab-word">
        {moment.headline}
      </b>
      {winner !== -1 ? (
        <span className="cg-slab-text">
          <span data-testid="overlay-moment-side" className="cg-slab-side">
            {sideName(model.sides[winner]!)}
          </span>
        </span>
      ) : null}
      <em data-testid="overlay-moment-time" className="cg-slab-time">
        {model.sides[0].big} – {model.sides[1].big}
      </em>
    </div>
  );
}
