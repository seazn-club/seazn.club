// Whether the division header shows "Start division" (v2/launch-actions.tsx). ONE rule, read by the header and by the schedule board:
// a division has one Start, the header's, so the board hides its own exactly when the header shows one (owner, 2026-12-15).
import { divisionScoringClosed } from "@/lib/division-phase";

/** P1 G3 (#169): before the first match the stage's own Generate is the one primary button, so Start waits for a match. A ladder
 *  writes none (challenges add them), so Start stays its way in. */
export function startShownInHeader(i: {
  /** Role and not billing-frozen. */
  canEdit: boolean;
  status: string;
  fixturesExist: boolean;
  stages: readonly { kind: string; seq?: number | null }[];
}): boolean {
  const first = [...i.stages].sort((a, b) => (a.seq ?? 0) - (b.seq ?? 0))[0];
  return i.canEdit && divisionScoringClosed(i.status) && (i.fixturesExist || first?.kind === "ladder");
}

/** Owner ruling 2026-12-22: Start match on a match page asks the division's own Start confirmation first when no match in
 *  the division has started, and on confirm starts the division and then the match. "No match started" is the division's
 *  status, not a second read: the scoring door refuses every event while `divisionScoringClosed` (usecases/scoring.ts,
 *  WRONG_PHASE division_not_started), so a division in setup or scheduled holds no started match. Asked only of someone who
 *  can start the division (role and not billing-frozen, the header's `canEdit` above); anyone else keeps today's refusal. */
export function startMatchStartsDivision(i: {
  divisionStatus: string;
  /** Role and not billing-frozen: what the division header's Start asks. */
  canStartDivision: boolean;
}): boolean {
  return i.canStartDivision && divisionScoringClosed(i.divisionStatus);
}
