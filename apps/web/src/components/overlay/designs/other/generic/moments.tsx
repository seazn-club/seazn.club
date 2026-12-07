// Per-sport overlay group 3 H7 - the generic SLABS: what each moment the generic rules (`lib/overlay-moments.ts`, H5) and the outcome producers raise is drawn as.
//
//   SCORE      : the lime word, the credited person (initial + surname, else the side that pressed) and `+points` - a press that took points off airs nothing (a correction);
//   MATCH WON  : the big lime slab, the winner, the figures winner first where the engine's lines are scores ("3 – 1"); a `win_loss` result states none (its lines are letters);
//   DRAW       : the big orange slab, the figures home first, NO name (nobody won).
//
// The moment's `line` and `value` are the rule's, composed with the dictionary and the shared names helper; this file draws them as they came. A kind this design has no layout
// for draws its headline alone (`slab.tsx`).
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayFrame } from "../../types";
import { baseKindOf, outcomeSlabOf, type OtherSlab } from "../slab";

/** The figures of a decided match as the engine's lines state them, `first` side first: both lines must be a score (digits); a `win_loss` fixture's letters are no figure. */
const tallyOf = (frame: OverlayFrame, first: 0 | 1): string | null => {
  const [a, b] = frame.model.sides;
  const sides = [a, b] as const;
  const one = sides[first].big;
  const other = sides[first === 0 ? 1 : 0].big;
  return /^\d+$/.test(one) && /^\d+$/.test(other) ? `${one} – ${other}` : null;
};

export function genericSlabOf(frame: OverlayFrame, moment: OverlayMoment): OtherSlab {
  const outcome = outcomeSlabOf(frame, moment, tallyOf);
  if (outcome !== null) return outcome;
  if (baseKindOf(moment) === "score") return { word: moment.headline, colour: "lime", text: moment.line ?? null, value: moment.value ?? null, queen: false, big: false };
  return { word: moment.headline, colour: "lime", text: null, value: null, queen: false, big: false };
}
