// P1 G3 #78 (owner 14 Dec): the ONE place a bye is worded, and the one test of whether a line is read as a bye. A knockout
// kind moves its sitter on ("goes straight to the next round"); every other kind simply has no match for them this round.
// A bye is never worded as a result: nobody won it. Client-safe.
import { BRACKET_STAGE_KINDS } from "@seazn/engine/competition";
import { BYE_SLOT_LABEL } from "./bye-line";
import { isByeAward } from "./fixture-bye";
import { unseatedForfeitLoser } from "./forfeit-tag";

export const BYE_WORD_KEYS = ["schedule.outcome.byeAdvance", "schedule.outcome.byeRound"] as const;
export type ByeWordKey = (typeof BYE_WORD_KEYS)[number];

/** The one word a status chip reads for a bye line, whose stored status is otherwise a result's (`forfeited`). The sentence
 *  beside it says why, by the stage kind. Organiser dictionary only, so it is not one of `BYE_WORD_KEYS`. */
export const BYE_CHIP_KEY = "score.status.bye";

export function byeWordKey(stageKind: string | null | undefined): ByeWordKey {
  return stageKind != null && BRACKET_STAGE_KINDS.has(stageKind) ? "schedule.outcome.byeAdvance" : "schedule.outcome.byeRound";
}

const labelKey = (label: unknown): unknown =>
  label !== null && typeof label === "object" ? (label as { key?: unknown }).key : undefined;

/** The side that sits out a bye line, or null when the line is not one: the side OPPOSITE the empty seat carrying the bye
 *  label (before the award and after it), or, for a stored bye award with no label, the one seated side. A walkover over a
 *  withdrawn winner's dead seat (`unseatedForfeitLoser`) and a void line (both seats labelled) are not byes. */
export function byeSitter(f: {
  outcome: unknown;
  home_entrant_id: string | null;
  away_entrant_id: string | null;
  home_slot_label: unknown;
  away_slot_label: unknown;
}): "home" | "away" | null {
  const phantom = (seat: "home" | "away") =>
    (seat === "home" ? f.home_entrant_id : f.away_entrant_id) === null &&
    labelKey(seat === "home" ? f.home_slot_label : f.away_slot_label) === BYE_SLOT_LABEL.key &&
    unseatedForfeitLoser(f, seat) === null;
  const home = phantom("home");
  const away = phantom("away");
  if (home || away) return home && away ? null : home ? "away" : "home";
  if (!isByeAward(f.outcome) || (f.home_entrant_id === null) === (f.away_entrant_id === null)) return null;
  return f.home_entrant_id !== null ? "home" : "away";
}
