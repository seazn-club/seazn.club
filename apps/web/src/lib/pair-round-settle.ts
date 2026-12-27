// W7a app PR A Task 9 (G1, from the Task 8 review; RB7-O3, E15): the americano/mexicano ABANDON is terminal-with-credit, never owed a
// settle.
//
// The engine's stage-aware settle offer (`settleOffered`, @seazn/engine/core) reads every kind outside its bracket set as a TABLE stage, and
// a table stage holds an abandon that decided nobody for the organiser's settle (W2c P-7 / X-AB-5: a Swiss board holds the next round). An
// americano or mexicano round is not a table: the rulebook gives an ordinary abandon in game-out mode one credit to each of the four seated
// (RB7-O3) and the round is finished (the pair-round terminal set, `PAIR_ROUND_TERMINAL_STATUSES`). A settle there would make the match
// `decided` and silently turn those four credits into a counted game with a winner. So in a pair-minting stage NOTHING is owed a settle.
//
// ONE predicate for every reader of "owed the organiser's settle": the server's settle guard (engine-db/append-event.ts, which refuses an
// americano settle by name, `SETTLE_REFUSAL_REASON.pairRoundAbandon`), the stored-row reading the desk, the division page, the open count
// (`unsettledCount`, so Finish and auto-advance) and the completion read share (`rowAwaitsSettle`, engine-db/recorded-abandon.ts), and the
// console's held block (`needsDecision`, components/v2/needs-decision.tsx). Every other stage kind but a ladder (below) answers exactly the engine's offer.
// Pure and client-safe: the console reads it.
import { settleOffered } from "@seazn/engine/core";
import { PAIR_MINTING_STAGE_KINDS } from "./chess-individual-only-rule";
import { levelResultKind } from "./level-result-rule";

/** An americano or mexicano stage (mexicano is the same kind, `config.mode: "mexicano"`): the kinds that mint pair entrants per round. */
export function isPairRoundStageKind(stageKind: string | null | undefined): boolean {
  return typeof stageKind === "string" && PAIR_MINTING_STAGE_KINDS.includes(stageKind);
}

type SettleFacts = Parameters<typeof settleOffered>[2];
type SettleModule = Parameters<typeof settleOffered>[0];

/** The engine's settle offer, except that a pair-round stage offers none (RB7-O3: its abandon is a credit, not a held match), and a
 *  ladder is asked as a table (RB7-D31: a level match is a draw and owes nothing; an abandoned one is still the organiser's to decide).
 *  One thing a ladder keeps of a bracket: a drawn chess game whose tie-break is still to play, on a ladder whose organiser asked for
 *  tie-break games. Undecided and not abandoned, that is the only case the engine's bracket reading still offers. */
export function stageSettleOffered(module: SettleModule, stageKind: string | null | undefined, f: SettleFacts): boolean {
  if (isPairRoundStageKind(stageKind)) return false;
  const deciderPending = stageKind === "ladder" && f.outcome === null && !f.abandoned && settleOffered(module, stageKind, f);
  return deciderPending || settleOffered(module, levelResultKind(stageKind), f);
}
