// Per-sport overlay T6b (slice 1) — the toss card (plan Step 2, mock match-screens v2 "Toss B: strip-anchored"): TOSS, a coin
// that lands on the winner's initial, and the toss moment's own headline ("HARBOUR HAWKS WON THE TOSS AND ELECTED TO BAT").
//
// The headline is the producer's (`tossMoment`), drawn as it came and wrapped — never fitted: it carries two team-sized
// phrases and the card grows upward from its pinned bottom. The coin is the winner's, read from the cricket FACE (R40):
// with no toss on the face the card still airs on its headline, never a coin for nobody.
import type { ReactNode } from "react";
import type { OverlayFrame } from "../types";
import { Kicker, CardShell, momentKeyOf } from "./card-parts";

export function CricketTossCard({ frame }: { frame: OverlayFrame }): ReactNode {
  const { onAir, phase, msg, model } = frame;
  if (onAir?.kind !== "toss") return null;
  const moment = onAir.moment;
  const won = frame.faces.cricket?.cricketToss?.wonBySide;
  const winner = won === undefined ? "" : (model.sides[won]?.name ?? "");
  // `Array.from` splits by code point, so an astral first letter is never cut in half; a blank name has no first letter.
  const initial = Array.from(winner.trim())[0]?.toUpperCase() ?? "";
  return (
    <CardShell key={momentKeyOf(moment)} testId="cricket-toss-card" look="toss" moment={moment} phase={phase}>
      <div className="cx-ch cx-ch--toss">
        {initial !== "" ? (
          <div data-testid="cricket-toss-coin" className="cx-coin" aria-hidden="true">
            {initial}
          </div>
        ) : null}
        <div className="cx-hd">
          <Kicker>{msg("overlay.toss.kicker")}</Kicker>
          <p data-testid="cricket-toss-headline" className="cx-toss-line">
            {moment.headline}
          </p>
        </div>
      </div>
    </CardShell>
  );
}
