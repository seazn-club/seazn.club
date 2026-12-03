// Groups 1-2 G4b — MATCH WON (football, hockey, ice hockey): the one slab a sport's own decision raises (`matchWonMoment`, G3; staged only
// for a design that lists `"matchWon"` in `outcomeMoments`, C14). The lime word block, the WINNER named per R37, and the final score at
// the right end where a goal slab draws its minute.
//
// THE CARD'S FACE is the moment's headline plus the frame's ROW fields only (Batch B "Card faces"): the winner is the side the model
// leads (`OverlaySide.led` — the winner once decided, read from `outcome.winner`) and the score is that side's and the other's `big`
// off the summary. Neither reads a fold- or window-sourced field, so the slab keeps its face across a fold fallback.
//
// A match the SHOOT-OUT decided says so (G4b review, owner call 3): the score at the right end is the match's own (`0 – 0`), and the
// winner's column carries a second line with the tally (`3 – 0 PENS`) — from the summary's `detail.shootout`, a ROW field like the
// score, so the face survives a fold fallback too. One dictionary phrase places the three parts, so a locale puts the word first.
import type { ReactNode } from "react";
import type { OverlayMoment } from "@/lib/overlay-moments";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";
import { shootoutTallyOf, shootoutWord } from "./labels";

export function MatchWonView({ frame, moment }: { frame: OverlayFrame; moment: OverlayMoment }): ReactNode {
  const { model, phase, msg } = frame;
  const winner = model.sides.findIndex((s) => s.led);
  const tally = shootoutTallyOf(frame.live);
  const pensWord = shootoutWord(frame.sportKey, msg);
  const pens = tally === null || pensWord === null ? null : msg("overlay.matchWon.pens", { home: tally.home, away: tally.away, word: pensWord });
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
          {pens !== null ? (
            <span data-testid="overlay-moment-pens" className="cg-slab-detail">
              {pens}
            </span>
          ) : null}
        </span>
      ) : null}
      <em data-testid="overlay-moment-time" className="cg-slab-time">
        {model.sides[0].big} – {model.sides[1].big}
      </em>
    </div>
  );
}
