// W7b T7 (RB7-D27, owner's option A "the climb"): the line of each open challenge on the public ladder, in the gutter left of the rungs. The
// lines are decoration: every row says the same in words, so where they would tangle nothing is drawn. Pure, no imports.

/** Lines side by side in the gutter. Three fit it at 320 px, and are the most a ladder with the rulebook's limits can need (3 rungs of reach,
 *  one challenge sent and one received each). */
export const MAX_LANES = 3;

/** One rung's piece of a line. */
export interface ClimbPiece {
  /** The line starts on this rung and goes down (`top`), ends on it coming from above (`bottom`), or runs `past` it. */
  at: "top" | "bottom" | "past";
  /** 0 is the inner lane, next to the rungs. */
  lane: number;
  /** What the end wears: the arrow on the player challenged, the dot on the challenger. */
  head: "arrow" | "dot" | null;
}

interface Seat {
  readonly rung: number;
}

/** The pieces on each rung, by rung. Null when there is no challenge, or when the challenges need more than `MAX_LANES` side by side: a ladder
 *  with some of its lines missing would say that the others are not challenged. */
export function climbLines(challenges: readonly { readonly challenger: Seat; readonly opponent: Seat }[]): ReadonlyMap<number, readonly ClimbPiece[]> | null {
  const spans = challenges
    .map(({ challenger: { rung: from }, opponent: { rung: to } }) => ({ top: Math.min(from, to), bottom: Math.max(from, to), upward: to < from }))
    .sort((a, b) => a.top - b.top || a.bottom - b.bottom);
  if (spans.length === 0) return null;

  const pieces = new Map<number, ClimbPiece[]>();
  const add = (rung: number, piece: ClimbPiece) => pieces.set(rung, [...(pieces.get(rung) ?? []), piece]);
  /** Where each lane is free again. Two lines that only meet on a rung share a lane: one ends above the other's start. */
  const freeFrom: number[] = [];
  for (const { top, bottom, upward } of spans) {
    const open = freeFrom.findIndex((rung) => rung <= top);
    const lane = open === -1 ? freeFrom.length : open;
    if (lane === MAX_LANES) return null;
    freeFrom[lane] = bottom;
    add(top, { at: "top", lane, head: upward ? "arrow" : "dot" });
    for (let rung = top + 1; rung < bottom; rung++) add(rung, { at: "past", lane, head: null });
    add(bottom, { at: "bottom", lane, head: upward ? "dot" : "arrow" });
  }
  return pieces;
}
