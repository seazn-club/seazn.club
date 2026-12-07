// The ONE sport to design lookup for hall TV screens (hall TV court screens, Task 4; mirrors `components/overlay/designs/index.ts`).
// Every engine sport has a row (`design-lookup.test.ts` sweeps the engine's registry against this table); a key the table does not
// hold, a sport added before its row or junk, draws the generic design, never nothing. No if-chain: a design is ONE row here.
//
// Every row is the generic design until a sport has a design of its own (Task 5: badminton is the first). A row is spelled
// `<sport>: GENERIC_DESIGN,` so the swap to a sport's design is a one-word change.
import { BADMINTON_DESIGN } from "./badminton/badminton-design";
import { GENERIC_DESIGN } from "./generic/generic-design";
import type { TvDesign } from "./types";

export { GENERIC_DESIGN };

export const DESIGN_BY_SPORT: Readonly<Record<string, TvDesign>> = {
  badminton: BADMINTON_DESIGN,
  boardgame: GENERIC_DESIGN,
  carrom: GENERIC_DESIGN,
  cricket: GENERIC_DESIGN,
  football: GENERIC_DESIGN,
  generic: GENERIC_DESIGN,
  hockey: GENERIC_DESIGN,
  icehockey: GENERIC_DESIGN,
  tabletennis: GENERIC_DESIGN,
  tennis: GENERIC_DESIGN,
  volleyball: GENERIC_DESIGN,
};

/** `Object.hasOwn`, not `DESIGN_BY_SPORT[k]`: a key like `toString` would otherwise reach a prototype member. */
export function designFor(sportKey: string): TvDesign {
  return Object.hasOwn(DESIGN_BY_SPORT, sportKey) ? DESIGN_BY_SPORT[sportKey]! : GENERIC_DESIGN;
}
