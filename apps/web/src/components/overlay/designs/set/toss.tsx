// Groups 1-2 G5a — the TOSS card, tennis only (P11: of the seven group 1/2 sports, only tennis records a toss — `tennisToss`, who
// serves first). Mock g12m30a1 "Toss B": a card RAISED FROM THE BOX — the coin carrying the winner's initial, the kicker, the side
// that serves first, and the line "SERVES FIRST".
//
// G1's generic producer stages it (`tossMoment`, P21): the moment carries `tossSide`, the side the toss names, so this card names that
// side from `frame.model.sides[tossSide]` by `sideName` (R37: initial + surname for a person — "N. Okonkwo" — each partner for a pair, a
// masked youth whole — "Arun K." — and a team in full). NOTHING IS PARSED OUT OF THE HEADLINE: the headline carries the side's name as
// handed upstream (full, un-initialled), so it is never drawn. A toss moment that names no side, or a side the model does not hold,
// draws no card — the producer always sets it, and a card for nobody is worse than none.
//
// Only a design that declares `toss` in its `draws` reaches this (the core stages only what a design draws); the design passes its own
// `drawsToss`, so a sport with no toss arm draws nothing here even for a toss moment on the frame.
import type { ReactNode } from "react";
import { Fit } from "../cricket/fit";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";

/** The side the toss card names and the words around it, or null when there is no card to draw. */
export function tossOf(frame: OverlayFrame): { side: 0 | 1; name: string; initial: string } | null {
  const { onAir, model } = frame;
  if (onAir?.kind !== "toss") return null;
  const side = onAir.moment.tossSide;
  if (side !== 0 && side !== 1) return null;
  const target = model.sides[side];
  if (target === undefined) return null;
  const name = sideName(target);
  if (name === "") return null;
  // `Array.from` splits by code point, so an astral first letter is never cut in half.
  return { side, name, initial: (Array.from(name)[0] ?? "").toUpperCase() };
}

export function SetToss({ frame, drawsToss }: { frame: OverlayFrame; drawsToss: boolean }): ReactNode {
  if (!drawsToss) return null;
  const toss = tossOf(frame);
  if (toss === null) return null;
  const { phase, msg } = frame;
  return (
    <div data-testid="ovl-toss-card" data-phase={phase} data-side={toss.side} className={`st-toss st-toss--${phase}`}>
      <div data-testid="st-toss-coin" className="st-toss-coin" aria-hidden="true">
        {toss.initial}
      </div>
      <div className="st-toss-body">
        <small data-testid="st-toss-kicker" className="st-toss-kicker">
          {msg("overlay.toss.kicker")}
        </small>
        <Fit className="st-toss-name" testId="st-toss-name">
          {toss.name}
        </Fit>
        <span data-testid="st-toss-line" className="st-toss-line">
          {msg("overlay.toss.servesFirstLine")}
        </span>
      </div>
    </div>
  );
}
