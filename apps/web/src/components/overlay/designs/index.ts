// The ONE sport → design lookup (per-sport overlay plan T1). Every engine sport has a row (`design-lookup.test.ts`
// sweeps the engine's registry against this table); a key the table does not hold — a sport added before its row, or
// junk — draws the legacy bug, never nothing. No if-chain: a design is ONE row here.
//
// Cricket draws its own design (T6b Step 5, Sequencing 8): the first switch off the TEMPORARY legacy bug (R65). Every
// other sport stays on the bug until its own switch; group 3's deletion task removes the bug.
import { CRICKET_DESIGN } from "./cricket/cricket-design";
import { LEGACY_BUG_DESIGN } from "./legacy-bug/legacy-bug-design";
import type { SportDesign, SportKey } from "./types";

export { LEGACY_BUG_DESIGN };

export const DESIGN_BY_SPORT: Readonly<Record<SportKey, SportDesign>> = {
  badminton: LEGACY_BUG_DESIGN,
  boardgame: LEGACY_BUG_DESIGN,
  carrom: LEGACY_BUG_DESIGN,
  cricket: CRICKET_DESIGN,
  football: LEGACY_BUG_DESIGN,
  generic: LEGACY_BUG_DESIGN,
  hockey: LEGACY_BUG_DESIGN,
  icehockey: LEGACY_BUG_DESIGN,
  tabletennis: LEGACY_BUG_DESIGN,
  tennis: LEGACY_BUG_DESIGN,
  volleyball: LEGACY_BUG_DESIGN,
};

/** `Object.hasOwn`, not `DESIGN_BY_SPORT[k]`: a key like `toString` would otherwise reach a prototype member. */
export function designFor(sportKey: SportKey): SportDesign {
  return Object.hasOwn(DESIGN_BY_SPORT, sportKey) ? DESIGN_BY_SPORT[sportKey]! : LEGACY_BUG_DESIGN;
}
