// Per-sport overlay group 3 H6 - the TOSS card, carrom only (K4: the toss only chooses the first break - there is no winner and no election): a card RAISED FROM THE
// BOX, the coin carrying the breaker's initial, the kicker and the sentence "{side} breaks first".
//
// G1's generic producer stages it (`tossMoment`, off the REAL wire's `carromToss`): the moment carries `tossSide`, the side the toss names, so this card names that side
// from `frame.model.sides[tossSide]` by `sideName` (R37: initial + surname for a person, each partner for a pair, a masked youth whole, a team in full). NOTHING IS
// PARSED OUT OF THE HEADLINE: the headline carries the team as handed upstream (full, un-initialled), so it is never drawn. The sentence is ONE dictionary phrase
// (`overlay.toss.breaksFirst`), so a locale puts the side where its grammar wants it. A toss moment that names no side, or a side the model does not hold, draws no
// card - a card for nobody is worse than none.
//
// Only a design that declares `toss` in its `draws` reaches this (the core stages only what a design draws); the design passes its own `drawsToss`, so a sport with
// no toss arm draws nothing here even for a toss moment on the frame.
import type { ReactNode } from "react";
import { Fit } from "../cricket/fit";
import { sideName } from "../shared/names";
import type { OverlayFrame } from "../types";

/** The side the toss card names, or null when there is no card to draw. */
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

export function OtherToss({ frame, drawsToss }: { frame: OverlayFrame; drawsToss: boolean }): ReactNode {
  if (!drawsToss) return null;
  const toss = tossOf(frame);
  if (toss === null) return null;
  const { phase, msg } = frame;
  return (
    <div data-testid="ovl-toss-card" data-phase={phase} data-side={toss.side} className={`ot-toss ot-toss--${phase}`}>
      <div data-testid="ot-toss-coin" className="ot-toss-coin" aria-hidden="true">
        {toss.initial}
      </div>
      <div className="ot-toss-body">
        <small data-testid="ot-toss-kicker" className="ot-toss-kicker">
          {msg("overlay.toss.kicker")}
        </small>
        <Fit className="ot-toss-text" testId="ot-toss-text">
          {msg("overlay.toss.breaksFirst", { team: toss.name })}
        </Fit>
      </div>
    </div>
  );
}
