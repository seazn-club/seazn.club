// Per-sport overlay groups 1-2 G3 — the producer of MATCH WON: the one moment a sport's own decision raises, once per
// decision the page did not mount into. Pure and client-safe. Drawn by a group 1/2 design from its frame (the result and
// the score text are the frame's, G4b/G5b — this moment carries none); a design that does not list `"matchWon"` in
// `outcomeMoments` (the legacy bug, cricket) never stages it (`stageIncoming`, C14).
//
// WHAT DECIDES IT (the OUTCOME's kind, never only a seq): the wire's `outcome.kind` must be `"win"`. A draw is no win
// (group 3's matchDrawn reads it through `sportDecisionSeq`, the same test); a `no_result`, `tie`, `double_walkover` or
// `award` is no win either — and an organiser's SETTLE of a level result turns the fold's outcome from `draw` into `win`
// (`outcomeOf`: a settlement outranks the module's own outcome) WITHOUT moving `decidedSeq`, which stays the first
// non-null outcome's seq. So `decidedSeq` alone keyed a settled draw on the FT whistle's seq and a draw would have read as a
// win the moment it settled; the kind is what proves "a winner now exists", and `decidedSeq` is only the id and the baseline.
//   - a plain win: `decidedSeq` is the deciding event's seq;
//   - an abandonment settled into a win: the abandon sets no outcome, so `decidedSeq` is the SETTLE's seq;
//   - a draw settled into a win: `decidedSeq` is the FT whistle's seq (the draw was already an outcome). A page that mounted
//     after the whistle and before the settle holds the whistle at or below its tip, so nothing airs for it — recorded as a
//     known limit: the wire carries no seq of the event that made the CURRENT win, and a field for it would close it
//     (recommended follow-up, not built here).
//   - THE WINNER IS PART OF THE ID (review I-4): `slot` is `matchWon:<winner>`, so the queue's id is `<seq>:matchWon:<winner>`.
//     A settle undone and redone to the OTHER side reuses the whistle's seq but is a different win, so it airs a second MATCH
//     WON; the SAME winner again is the id the queue has already aired (the undo retracted the card, not the id), so it stays
//     quiet. A win that names no winner keeps the bare `<seq>:matchWon`.
//
// WHAT IT IS NOT: a sport decision. `core.forfeit` (a walkover, a retirement, a disqualification, the withdrawal cascade)
// decides no match by play, and the engine writes it as an `award`, so the kind already refuses it; the type is refused as
// well, so a stored shape that reads `win` beside a forfeit still airs nothing (C9). `core.settle` and `core.abandon`
// are the organiser's decision, not a forfeit — a settled win airs. A side that has DEPARTED (withdrawn or disqualified,
// `OverlaySideInput.departed`) airs nothing either.
//
// LEDGER-KEYED (guard v3 rule 1, R40): seq = the deciding seq (already a correction ROOT's, R56 — G2's `decidedSeq`) and the
// id is that seq plus the winner's slot, which a void never returns and a redo never reuses for the same winner, so no `retractBy`; read off the window source (`decidedSeq` comes from
// `replayDerived`), so no `source`. Never a mount boolean: mounted on a decided fixture, the deciding rally voided, decided
// again — a NEW seq, past the tip, so it airs once.
import type { OverlayLiveData } from "@/components/public-site/live-score-data";
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";

/** C3: how long MATCH WON holds. */
export const MATCH_WON_HOLD_MS = 8_000;

/** What a decision test reads off the wire. `decidedSeq` / `decidedType` are ABSENT on an unfolded frame (the row seed, a fold
 *  fallback): absent reads as null, never as 0. */
export type DecisionFacts = Pick<OverlayLiveData, "outcome" | "decidedSeq" | "decidedType">;

/**
 * The seq of a decision a SPORT made, or null: an outcome stands, its deciding event is known and is no `core.forfeit`, and
 * no side has departed. The kind of the outcome is the caller's (`matchWonMoment` wants a win, group 3's matchDrawn a draw).
 */
export function sportDecisionSeq(live: DecisionFacts, departed: boolean): number | null {
  if (departed) return null;
  if (live.outcome === null || live.outcome === undefined) return null;
  const seq = live.decidedSeq ?? null;
  const type = live.decidedType ?? null;
  if (seq === null || type === null) return null;
  if (type === "core.forfeit") return null;
  return seq;
}

/** MATCH WON for a decision made after the page mounted (`baselineSeq` EXCLUSIVE: the stage's mount tip), or null. */
export function matchWonMoment(a: { live: DecisionFacts; baselineSeq: number; departed: boolean; msg: OverlayMsg }): OverlayMoment | null {
  const seq = sportDecisionSeq(a.live, a.departed);
  if (seq === null || seq <= a.baselineSeq) return null;
  if (a.live.outcome?.kind !== "win") return null;
  const winner = a.live.outcome.winner;
  return {
    seq,
    kind: "matchWon",
    graphic: "matchWon",
    tone: "led",
    headline: a.msg("overlay.moment.matchWon"),
    holdMs: MATCH_WON_HOLD_MS,
    ...(typeof winner === "string" && winner !== "" ? { slot: `matchWon:${winner}` } : {}),
  };
}
