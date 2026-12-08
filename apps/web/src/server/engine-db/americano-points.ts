import "server-only";
// W7a app PR B Task 4 (X-AM-9, X-AM-10 app side; RB7-S2, S3, S4, S8; FX-G10): THE one reader of an americano/mexicano pair's points.
//
// A counted fixture's two pairs bank what the ENGINE's per-sport points table says they won (`americanoPairPoints`, the sport module's
// own `americano.pointsWon` entry): the smallest unit each side won - badminton rally points, table tennis points, tennis GAMES,
// carrom points, generic `score` the score - summed across every game or set played (ruling 329). It reads the fixture's folded
// `match_states.state`, never `state->'score'` (only generic's score mode carries one, and only its last result) and never an award.
//
// The module is the one the fixture's division PINNED (`resolveModule(sport_key, module_version)`, as `usecases/scoring.ts` resolves
// it), so a stored state is read by the module that folded it. The caller asks only for a COUNTED fixture (decided or finalized, no
// standing walkover, not expunged: `americano.ts`'s loader). A sport without a points entry throws CONFIG_INVALID
// `{ reason: "no_points_unit" }`; the stage writers refuse such a division first (`lib/pair-format-refusal.ts`,
// PAIR_FORMAT_NO_POINTS_UNIT), so meeting one here is a stage stored around that refusal, and it blocks the table loudly.
import { americanoPairPoints } from "@seazn/engine/competition";
import { resolveModule } from "./registry";

/** Each pair's points on one counted fixture: the engine's per-sport points table over the fixture's folded state. */
export function pairPointsOf(sportKey: string, moduleVersion: string, state: unknown): { home: number; away: number } {
  return americanoPairPoints(resolveModule(sportKey, moduleVersion), state);
}
