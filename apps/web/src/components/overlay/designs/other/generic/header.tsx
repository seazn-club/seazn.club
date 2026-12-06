// Per-sport overlay group 3 H7 - the generic box's HEADER STRIP: "LIVE" and, where the page has one, the match timer beside it (R25: time since the match started - generic
// has no game clock, so `frame.matchElapsed` is the one time on the strip; null before the first Start and once the match is decided). A decided match reads "FINAL" and
// nothing else; a match that is not in play - scheduled, abandoned, forfeited - says the model's own status word (`header.context`: the start label where the page holds one,
// else NOT STARTED; ABANDONED, FORFEITED, ...), no timer. Every word is the dictionary's, in the org's language (R62) - the strip upper-cases them in CSS, so the words stay
// the dictionary's own.
import type { OtherHead } from "../box-shell";
import type { OverlayFrame } from "../../types";

export function genericHeadOf(frame: OverlayFrame): OtherHead | null {
  const { model, msg } = frame;
  if (model.decided) return { label: msg("overlay.header.final"), timer: null };
  if (!model.live) {
    // Not in play (scheduled, void or held): the model's status word, or the short result of a plain one - no timer (R25).
    const word = model.header.context !== "" ? model.header.context : (model.header.period ?? "");
    return word === "" ? null : { label: word, timer: null };
  }
  return { label: msg("overlay.header.live"), timer: frame.matchElapsed };
}
