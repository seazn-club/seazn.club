import "server-only";
import { conflictKey, validateAssignments, type Assignment, type Conflict, type SlotConfig, type VerifyConfig } from "@seazn/engine/scheduling";
import { MS_PER_MIN } from "./helpers";

/**
 * The verifier with the "one match between" floor (`noBackToBack`) taken from the LONGER of the two matches. The engine reads one
 * match length for that floor (`config.matchMinutes` plus the gap), so a board whose stages play at different lengths is judged
 * card by card at the card's own length, then, for rest only, against every longer card at that card's length. The write gate
 * (`applySchedule`, `moveFixture`), the board's verifier and the person-merge re-check all ask here, so they cannot disagree about
 * a pair. A card's length is its own span. Without the rule there is nothing to size, and this is the engine's own call.
 */
export function validateByMatchLength(
  cards: readonly Assignment[],
  config: SlotConfig & VerifyConfig,
  existing: readonly Assignment[],
  dependencies: Parameters<typeof validateAssignments>[3],
  includeRoundOrder = true,
): Conflict[] {
  if (config.constraints?.noBackToBack !== true) return validateAssignments(cards, config, existing, dependencies, includeRoundOrder);
  const minutes = (a: Assignment): number => (a.endAt - a.startAt) / MS_PER_MIN;
  const at = (matchMinutes: number) => ({ ...config, matchMinutes });
  const board = [...existing, ...cards];
  const lengthOf = new Map(board.map((a) => [a.fixtureId, minutes(a)]));
  const lengths = [...new Set(board.map(minutes))].sort((a, b) => a - b);
  // Each card at its own length: one engine pass per length, keeping what it says about the cards of that length (and, in the
  // first pass, anything that names no card on this board).
  const out = lengths.flatMap((m, i) =>
    validateAssignments(cards, at(m), existing, dependencies, includeRoundOrder).filter(
      (c) => (lengthOf.get(c.fixtureId) ?? (i === 0 ? m : -1)) === m,
    ),
  );
  // Then each card against every longer one, at that one's length. Rest only: nothing else depends on the length.
  const seen = new Set(out.map(conflictKey));
  for (const card of cards) {
    for (const m of lengths.filter((l) => l > minutes(card))) {
      const longer = board.filter((a) => a !== card && minutes(a) === m);
      for (const c of validateAssignments([card], at(m), longer, [], false)) {
        if (c.reason !== "rest" || seen.has(conflictKey(c))) continue;
        seen.add(conflictKey(c));
        out.push(c);
      }
    }
  }
  return out;
}
