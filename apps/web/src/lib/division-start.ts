// Whether the division header shows "Start tournament" (v2/launch-actions.tsx). ONE rule, read by the header and by the schedule board:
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
