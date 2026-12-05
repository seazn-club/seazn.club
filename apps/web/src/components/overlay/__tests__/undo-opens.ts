// Per-sport overlay groups 1-2 G5c (R60) - the ledgers of "a Correct that OPENS a break the original never did", as DATA (a non-test module, the
// `_ledgers.ts` convention) shared by the page-side rows (`group12-undo-cards.test.tsx`) and the DB-gated assignment rows
// (`server/overlay/__tests__/undo-sponsor-assignments-r60.test.ts`).
//
// One per set sport, each at the engine's own numbers: the last point of a game (tennis: the third game, the first change of ends, ITF 29(a))
// or of a set is recorded to the side that leaves the game or set open, then corrected to the side that closes it. A point the original
// records leaves the break closed; the replacement opens it (and, for the set sports but tennis, raises the SET / GAME slab, C19).
import { AWAY, HOME, moduleOf, type LedgerRig } from "@/server/overlay/__tests__/_ledgers";
import type { FoldEnvelope } from "@/server/engine-db/fold";
import type { SetSport } from "../designs/set/box";
import { game, point, points, startedLedger } from "../designs/set/__tests__/_set-frames";

export const rallyType = (sport: SetSport): string => (sport === "tennis" ? "tennis.point" : `${sport}.rally`);

export type Make = () => LedgerRig;
export interface Opens {
  sport: SetSport;
  kind: string;
  /** The ledger before the page mounts: the last point still to come. */
  make: Make;
  /** The ORIGINAL last point: it raises no break. */
  original(rig: LedgerRig): FoldEnvelope;
  /** What the Correct writes instead: the point that closes the game (tennis) or the set. */
  corrected: { type: string; payload(rig: LedgerRig): Record<string, unknown> };
  /** What the second Correct writes: the original's side again. */
  back: { type: string; payload(rig: LedgerRig): Record<string, unknown> };
}
export const OPENS: Opens[] = [
  {
    // Tennis: game 3 is the first changeover (ITF 29(a)). 40-0 to HOME, the fourth point recorded to AWAY (40-15, no game), corrected to HOME.
    sport: "tennis",
    kind: "changeover",
    make: () => {
      const rig = startedLedger("tennis");
      game(rig, 0);
      game(rig, 1);
      points(rig, "HHH");
      return rig;
    },
    original: (rig) => point(rig, 1),
    corrected: { type: "tennis.point", payload: () => ({ by: HOME }) },
    back: { type: "tennis.point", payload: () => ({ by: AWAY }) },
  },
  ...(["volleyball", "badminton", "tabletennis"] as const).map((sport): Opens => {
    const target = (r: LedgerRig): number => (r.cfg as { setTo: number }).setTo;
    return {
      // One point short of the set (target-1 to target-2); the last point recorded to the trailing side (a tie: no set), corrected to the leader.
      sport,
      kind: moduleOf(sport).naturalBreaks!.kinds.find((k) => k.size === "major")!.kind,
      make: () => {
        const rig = startedLedger(sport);
        points(rig, "HA".repeat(target(rig) - 2) + "H");
        return rig;
      },
      original: (rig) => point(rig, 1),
      corrected: { type: rallyType(sport), payload: () => ({ wonBy: HOME }) },
      back: { type: rallyType(sport), payload: () => ({ wonBy: AWAY }) },
    };
  }),
];

