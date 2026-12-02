// The on-air ids of a cricket score slab (a wicket's, a four's, a six's), as `data-onair` carries them - pure, so a vitest can pin
// them against the real producer (`momentsFor` + `momentIdOf`) and the e2e kit (`overlay-seam-kit.ts`) re-exports them.
//
// The id is `${seq}:${slot ?? kind}` (`momentIdOf`) and the SLOT is the rule's, not the moment's kind: R58 declares ONE slot, `ball`,
// for a four, a six and a wicket, so a correction that turns a four into a six keeps its id. The id of a wicket slab is therefore
// `${seq}:ball`, never `:wicket` (`wicket` is the moment's KIND, which `data-onair` never carries), and a four's id differs from
// a wicket's only by its `seq`. Each of those events raises a `doubleBeat`: the same slab twice in a row, the second beat's id
// suffixed `.bis` (`momentsFor`). A test that names a slab names the LEDGER SEQ of the event that raised it, so a boundary bowled
// earlier cannot stand in for it.
import { MOMENT_RULES } from "../../src/lib/overlay-moments";

function ballSlot(): string {
  const slot = MOMENT_RULES.cricket?.["cricket.ball"]?.slot;
  if (slot === undefined) throw new Error("the moment rules declare no slot for cricket.ball: the slab ids cannot be named");
  return slot;
}
/** The cricket ball rule's declared slot (R58), read off `MOMENT_RULES`. */
export const BALL_SLOT = ballSlot();
/** The id of the FIRST beat of the slab the event at ledger `seq` raised. */
export const slabIdOf = (seq: number): string => `${seq}:${BALL_SLOT}`;
/** The id of its SECOND beat (the `doubleBeat`'s `.bis`). */
export const slabSecondBeatIdOf = (seq: number): string => `${slabIdOf(seq)}.bis`;
/** Either beat of the slab the event at ledger `seq` raised. */
export const isSlabIdOf =
  (seq: number) =>
  (id: string): boolean =>
    id === slabIdOf(seq) || id === slabSecondBeatIdOf(seq);
/** Any slab's FIRST beat, whichever event raised it (a four, a six, a wicket): for a page whose only ball moment is the one under test. */
export const SLAB_FIRST_BEAT_ID = new RegExp(`:${BALL_SLOT}$`);
