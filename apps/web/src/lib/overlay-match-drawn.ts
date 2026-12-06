// Per-sport overlay group 3, H1 — the producer of DRAW: the one moment a sport's own LEVEL result raises, once per decision the
// page did not mount into. `matchWonMoment`'s contract for `outcome.kind === "draw"` (review C1; groups review M14). Pure and
// client-safe. Staged only for a design that lists `"matchDrawn"` in `outcomeMoments` (`stageIncoming`): today carrom's and generic's (the other
// design, `designs/other/other-design.tsx`, which draws the slab); chess lists none, and no group 1-2 design does.
//
// WHAT DECIDES IT: the wire's `outcome.kind` is `"draw"` AND the deciding event is a SPORT's own (its type is no `core.*`).
//   - `sportDecisionSeq` (G3's test, shared with MATCH WON) refuses a departed side, an undecided frame and `core.forfeit`; it does
//     NOT refuse `core.abandon`, because an abandonment settled into a WIN is a decision MATCH WON airs. For a DRAW the organiser's
//     `core.*` decisions are the other way round: an abandon under `abandonPolicy: "share"` (carrom, generic) shares the points and
//     the engine reads it as a draw, but no whistle blew and no result was played — so every `core.*` type refuses DRAW here
//     (P20, C1's third defect). A `core.settle` turns the outcome into a win, so the KIND refuses that one before the type is read.
//   - A draw is no win, a win no draw: the two producers read the same `decidedSeq` and tell the decisions apart by KIND, so for one
//     decision at most one of them answers.
//
// LEDGER-KEYED (guard v3 rule 1, R40): seq = the deciding seq (already a correction ROOT's, R56 — G2's `decidedSeq`), and the id is
// that seq plus the kind (`<seq>:matchDrawn`: a draw names no winner, so no slot). A void never returns that id and a redo is a new
// seq, so no `retractBy`; read off the window source (`decidedSeq` comes from `replayDerived`), so no `source`. Never a mount
// boolean (a page mounted decided, the deciding event voided, decided again airs once) and never `lastSeq`, which every `core.*`
// append moves.
//
// A Correct that changes the KIND (a win corrected into a draw, or the reverse) keeps the root's seq, so the two producers give two
// DIFFERENT ids on it (`<seq>:matchWon:<winner>` / `<seq>:matchDrawn`): the old card is pulled by the queue (its id left the list) and
// the corrected verdict AIRS, as a winner flip does (owner 2026-12-02). Flipping BACK (win -> draw -> win, draw -> win -> draw) airs
// again too: accepting an outcome card forgets the OTHER outcome ids of that decision, across the whole family
// (`withoutSupersededWinners`, `OUTCOME_KINDS_OF_A_DECISION` in `components/overlay/moment-queue.ts`), so the viewer's last card never
// names the wrong verdict. EXTENDING the 12-02 winner-flip ruling to DRAW is the orchestrator's recommendation and is pending the
// owner's word; the plan's R58 text (a kind change never re-airs once finished) says the opposite for this one pair.
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { OverlayMsg } from "@/lib/overlay-model";
import { MATCH_WON_HOLD_MS, sportDecisionSeq, type DecisionFacts } from "@/lib/overlay-match-won";

/** DRAW for a decision made after the page mounted (`baselineSeq` EXCLUSIVE: the stage's mount tip), or null. The dwell is the decisive
 *  card's own (C3). */
export function matchDrawnMoment(a: { live: DecisionFacts; baselineSeq: number; departed: boolean; msg: OverlayMsg }): OverlayMoment | null {
  const seq = sportDecisionSeq(a.live, a.departed);
  if (seq === null || seq <= a.baselineSeq) return null;
  if (a.live.outcome?.kind !== "draw") return null;
  // `sportDecisionSeq` proved the type is present; a `core.*` decision is no sport's (a shared abandon).
  if ((a.live.decidedType ?? "").startsWith("core.")) return null;
  return {
    seq,
    kind: "matchDrawn",
    graphic: "matchDrawn",
    tone: "caution",
    headline: a.msg("overlay.moment.draw"),
    holdMs: MATCH_WON_HOLD_MS,
  };
}
