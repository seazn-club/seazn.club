// Groups 1-2 G4a — the clock-and-goal BUG (football, hockey, ice hockey; mock v2 option A, "score strip up"): flush left on the
// canvas, a lime top rule, then each side's colour bar, label and score, and the clock cell at the right end.
//
// R51 / R49: a side's label is `OverlaySide.short` — the name when it fits `BOX_NAME_MAX_CHARS` code points, else the code —
// NEVER `side.name`, and the box is sized for that many condensed capitals. The bug carries the side labels only: the full
// names ride the moment slabs, the break cards and the match tag. The clock cell is `clock-cell.tsx`'s.
// C11: the two side rows carry `ovl-side-home` / `ovl-side-away` (the sponsor and stream specs' "the overlay drew the match" anchors);
// the design's own `cg-*` testids stay on the bug, the label and the score as extras.
import type { ReactNode } from "react";
import type { OverlayFrame } from "../types";
import { ClockCell, clockCellOf } from "./clock-cell";

export function ClockGoalBug({ frame }: { frame: OverlayFrame }): ReactNode {
  const { model, tick } = frame;
  const cell = clockCellOf(frame);
  return (
    <div data-testid="cg-bug" className="cg-bug">
      {model.sides.map((side, i) => (
        <div key={i} data-testid={i === 0 ? "ovl-side-home" : "ovl-side-away"} className="cg-side">
          <span className="cg-bar" style={side.colour === undefined ? undefined : { background: side.colour }} />
          <span data-testid={`cg-code-${i}`} className="cg-code">
            {side.short}
          </span>
          <span data-testid={`cg-score-${i}`} className={`cg-score${tick[i] ? " cg-score--pop" : ""}`}>
            {side.big}
          </span>
        </div>
      ))}
      {cell !== null ? <ClockCell cell={cell} /> : null}
    </div>
  );
}
