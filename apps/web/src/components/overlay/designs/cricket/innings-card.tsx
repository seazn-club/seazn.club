// Per-sport overlay T6b (slice 1) — the innings card (spec §6.3, mock v4 option A): INNINGS BREAK, the side that batted
// (FULL name, R22), its total `runs-wickets` and overs, and — only where the engine states one — the TARGET for the chase.
//
// Everything is read from the cricket FACE (R40: `frame.faces.cricket`, never `frame.live`, so a read on which the cricket
// source fell back keeps the card on air): the break (`cricketInningsBreak`, its side and its target), and the closed
// innings' total (`cricket.innings[brk.inningsIndex]`). The overs are the model's own line for that side through the design's one
// overs rule (`overs.ts`, `pillOversOf(side.sub)`: a whole over reads N.0, as the strip pill and mock v4/v5 do), never re-derived from a ball count. No break on the face, or nothing to say about it
// (no side and no score) — nothing is drawn. A TARGET the engine did not state (a second innings of a two-innings match,
// a revised break) is a line that is not built: never "TARGET null", never a dash.
import type { ReactNode } from "react";
import type { OverlayFrame } from "../types";
import { Fit } from "./fit";
import { Kicker, CardShell, momentKeyOf } from "./card-parts";
import { pillOversOf } from "./overs";
import { filled } from "./strip";

export function CricketInningsCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, msg, model } = frame;
  if (onAir?.kind !== "innings-card") return null;
  const moment = onAir.moment;
  const face = frame.faces.cricket;
  const brk = face?.cricketInningsBreak ?? null;
  if (brk === null) return null;
  const side = brk.side === undefined ? null : (model.sides[brk.side] ?? null);
  const innings = face?.cricket?.innings[brk.inningsIndex];
  if (side === null && innings === undefined) return null;
  const overs = side === null ? null : pillOversOf(side.sub);

  return (
    <CardShell key={momentKeyOf(moment)} testId="cricket-innings-card" look="innings" moment={moment} phase={phase}>
      <div className="cx-ch">
        <div className="cx-hd">
          <Kicker>{msg("overlay.cricket.inningsBreak")}</Kicker>
          {side !== null ? (
            <Fit className="cx-card-name" testId="cricket-card-name">
              {side.name}
            </Fit>
          ) : null}
        </div>
        <div className="cx-bigs">
          {innings !== undefined ? <b data-testid="cricket-innings-score">{`${innings.runs}-${innings.wickets}`}</b> : null}
          {overs !== null ? <span data-testid="cricket-innings-overs">{`${overs} ${msg("overlay.cricket.ov")}`}</span> : null}
        </div>
      </div>
      {brk.target !== null ? (
        <div data-testid="cricket-innings-target" className="cx-target">
          {filled(msg("overlay.cricket.target"), { target: brk.target })}
        </div>
      ) : null}
    </CardShell>
  );
}
