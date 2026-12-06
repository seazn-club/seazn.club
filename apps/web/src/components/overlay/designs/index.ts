// The ONE sport → design lookup (per-sport overlay plan T1). Every engine sport has a row (`design-lookup.test.ts`
// sweeps the engine's registry against this table); a key the table does not hold — a sport added before its row, or
// junk — draws the GENERIC design (group 3 H7, R65: the fallback is a real design, never the temporary legacy bug and never nothing).
// No if-chain: a design is ONE row here.
//
// Cricket draws its own design (T6b Step 5, Sequencing 8): the first switch off the TEMPORARY legacy bug (R65). Football, hockey and
// ice hockey draw the clock-and-goal design (groups 1-2 G4b, the second switch; a row is spelled `<sport>: CONSTANT,` because the
// smoke suite reads it as text). Tennis, badminton, table tennis and volleyball draw the set design (groups 1-2 G5b, the third switch;
// one root, four constants). Carrom and generic draw the "other" design (group 3 H6 and H7, the fourth and fifth switches; chess follows in H8 through the same factory).
// Every other sport (boardgame) stays on the bug until its own switch; group 3's deletion task removes the bug.
import { CLOCK_GOAL_FOOTBALL, CLOCK_GOAL_HOCKEY, CLOCK_GOAL_ICEHOCKEY } from "./clock-goal/clock-goal-design";
import { CRICKET_DESIGN } from "./cricket/cricket-design";
import { LEGACY_BUG_DESIGN } from "./legacy-bug/legacy-bug-design";
import { OTHER_CARROM, OTHER_CHESS, OTHER_GENERIC } from "./other/other-design";
import { SET_BADMINTON, SET_TABLETENNIS, SET_TENNIS, SET_VOLLEYBALL } from "./set/set-design";
import type { SportDesign, SportKey } from "./types";

export { LEGACY_BUG_DESIGN };

export const DESIGN_BY_SPORT: Readonly<Record<SportKey, SportDesign>> = {
  badminton: SET_BADMINTON,
  boardgame: OTHER_CHESS,
  carrom: OTHER_CARROM,
  cricket: CRICKET_DESIGN,
  football: CLOCK_GOAL_FOOTBALL,
  generic: OTHER_GENERIC,
  hockey: CLOCK_GOAL_HOCKEY,
  icehockey: CLOCK_GOAL_ICEHOCKEY,
  tabletennis: SET_TABLETENNIS,
  tennis: SET_TENNIS,
  volleyball: SET_VOLLEYBALL,
};

/** `Object.hasOwn`, not `DESIGN_BY_SPORT[k]`: a key like `toString` would otherwise reach a prototype member. A key the table does not hold answers the
 *  GENERIC design (R65): it draws whatever the frame holds, so a sport added before its row, or a junk key, still gets a real box. */
export function designFor(sportKey: SportKey): SportDesign {
  return Object.hasOwn(DESIGN_BY_SPORT, sportKey) ? DESIGN_BY_SPORT[sportKey]! : OTHER_GENERIC;
}
