// The other design's headline ladder, as arithmetic (`scenes.tsx` `Ladder` reads the boxes and feeds this; the unit test drives it with the widths a face measured).
//
// "Each rung is taken only when the one before does not fit ONE line at the FIT floor" (the same rule as cricket's `pickResultRung`, `result-ladder.ts`, owner ruling 1, 2026-10-19): a rung fits when
// its probe's natural width (measured at the base size) times the floor is within the box. The LAST rung is taken when none fits - and a Result must name its winner, so where the headline
// may WRAP (`wraps`: the credited sentence, which has no facts under it to make room for) and even the last rung is wider than the box at the floor, it is drawn at the floor on as many lines as
// it needs rather than ending in an ellipsis. That is the other design's counterpart of cricket's `yield` rung, kept inside rung 2 (`data-result-rung` stays "1" or "2": the gallery's ladder).

export interface LadderPick {
  /** The index of the rung to draw. */
  rung: number;
  /** The last rung is drawn wrapped, at the floor: only ever true on the last rung, for a headline that may wrap, when it does not fit one line. */
  wrap: boolean;
}

/**
 * @param count   how many rungs the ladder has (at least one)
 * @param room    the headline box's width, in the same painted px as `widthOf` (a scaled preview cancels)
 * @param floor   the Fit floor (`FIT_FLOOR`): the smallest scale a fitted line is drawn at
 * @param widthOf measures rung `i`'s natural unwrapped width at the base size; called in order, and the last rung only when the ones before it do not fit
 * @param wraps   whether the headline may wrap onto more lines when the last rung does not fit at the floor
 */
export function pickLadderRung(count: number, room: number, floor: number, widthOf: (rung: number) => number, wraps: boolean): LadderPick {
  if (!(count >= 1)) throw new RangeError(`pickLadderRung: a ladder has at least one rung, got ${count}`);
  // Guard, not a comment: an unmeasured box reads 0 (or NaN) and "nothing fits" would then wrap a card that has not been laid out. The caller measures only a laid-out box.
  if (!(room > 0) || !Number.isFinite(room)) throw new RangeError(`pickLadderRung: the room must be a positive width, got ${room}`);
  for (let i = 0; i < count - 1; i++) {
    if (widthOf(i) * floor <= room) return { rung: i, wrap: false };
  }
  const last = count - 1;
  return { rung: last, wrap: wraps && widthOf(last) * floor > room };
}
