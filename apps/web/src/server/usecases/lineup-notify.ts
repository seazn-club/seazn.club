import "server-only";
import { cacheDel, sendAfterDeleteOrBound } from "@/lib/cache";
import { broadcast, fixtureMessage } from "@/lib/realtime";
import { log } from "@/server/logger";
import { publicFixtureCacheKey } from "@/server/public-site/fixture-doc-cache-key";
import { retireCompetitionPlayerMatches } from "@/server/public-site/player-matches-cache-keys";
import { fireScoreRevalidate } from "@/server/public-site/revalidate";

/** An in-play lineup save changes what every open pad folds over (the saved rows are `init`'s input), what the public
 *  match document lists and which matches a player is in, and it writes no event. So it goes out in a score's order
 *  (scoring.ts `invalidatePublicCache`): the page tags, then the public copies that hold a lineup, then the fixture's
 *  push, here with the reason "lineup". A pad that hears it loads its page again, because re-reading events alone finds
 *  nothing new. Never fails the save, which has committed, and never holds it.
 *
 *  Its own module, and it must import no usecase: `usecases/fixtures.ts` calls it, and fixtures.ts must never reach
 *  scoring.ts (external-play/__tests__/no-import-cycle.test.ts). */
export function notifyLineupSaved(fixtureId: string, divisionId: string, competitionId: string): void {
  void fireScoreRevalidate(divisionId, competitionId);
  retireCompetitionPlayerMatches(competitionId, { fixture: fixtureId, reason: "lineup" });
  const deleted = cacheDel(publicFixtureCacheKey(fixtureId)).catch((err: unknown) => {
    log.error({ err, fixture: fixtureId }, "lineup: the public Redis delete failed (the save stands)");
  });
  sendAfterDeleteOrBound(deleted, () => void broadcast([fixtureMessage(fixtureId, "lineup")], `fixture ${fixtureId}`));
}
