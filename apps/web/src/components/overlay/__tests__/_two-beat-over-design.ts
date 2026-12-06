// A test double for the queue-facing declarations of a `SportDesign` (`overCard`, `draws`, `breakOrder`): the shape of a design that draws a TWO-BEAT end-of-over
// card, the slab, the toss and the sponsor, with the contract's full break order. No shipped design declares this any more (the legacy bug that did is deleted), but the queue, sequencer, seam and
// stage-baseline tests use it as their vehicle for "a design with an over card and a sponsor"; the numbers (two beats of `END_OF_OVER_HOLD_MS`) are theirs, so the
// declaration stays a literal here rather than borrowing a shipped design's one-beat card. Not a design: no Component, no boxes - the machinery tests need none.
import { END_OF_OVER_HOLD_MS } from "@/lib/overlay-end-of-over";
import { BREAK_ITEM_KINDS, type SportDesign } from "../designs/types";

export const TWO_BEAT_OVER_DESIGN: Pick<SportDesign, "overCard" | "draws" | "breakOrder"> = {
  overCard: { holdMs: END_OF_OVER_HOLD_MS, beats: 2 },
  draws: ["moment", "toss", "over-card", "sponsor"],
  breakOrder: BREAK_ITEM_KINDS,
};
