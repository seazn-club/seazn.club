import "server-only";
// server/division-start-offer.ts — what Start match needs to ask the division's own Start confirmation first (owner rulings
// 2026-12-22), read for one division. Two surfaces offer it and read it the same way: the match page (its console) and Match
// Day's called court card. Undefined when Start match must not ask (`startMatchStartsDivision`): someone who cannot start the
// division, a division already started, or one with a match under way whatever its status says.
import type { AuthCtx } from "@/server/api-v1/auth";
import { listDivisionFixtures } from "@/server/usecases/fixtures";
import { listEntrants } from "@/server/usecases/entrants";
import { listStages } from "@/server/usecases/stages";
import { matchUnderWay, startMatchStartsDivision } from "@/lib/division-start";
import { startEntrantsLine } from "@/lib/open-entry-stages";
import { startPromotesCompetition } from "@/lib/start-promotes-competition";
import { publishWouldList } from "@/lib/competition-listing";
import type { DivisionStartIn } from "@/components/v2/fixture-console";

export async function divisionStartOffer(
  auth: Pick<AuthCtx, "orgId">,
  i: {
    division: { id: string; status: string };
    competition: { status: string; visibility: string };
    /** Role and not billing-frozen: what the division header's Start asks. */
    canStartDivision: boolean;
    /** The competition settings page, linked from the confirmation's unlisted-draft line. */
    settingsHref: string;
  },
): Promise<DivisionStartIn | undefined> {
  // The status first, with no read: a started division, or a reader who cannot start it, never pays for the three below.
  if (!startMatchStartsDivision({ divisionStatus: i.division.status, canStartDivision: i.canStartDivision, anyMatchUnderWay: false })) {
    return undefined;
  }
  // The stages (what starting does to the entrant list), and the division's matches and names, so the publish gate's refusal can
  // name them. The matches also answer the owner's clarification: one under way means no popup, whatever the status says.
  const [stages, board, entrants] = await Promise.all([
    listStages(auth, i.division.id),
    listDivisionFixtures(auth, i.division.id),
    listEntrants(auth, i.division.id),
  ]);
  const anyMatchUnderWay = board.some((f) => matchUnderWay(f.status));
  if (!startMatchStartsDivision({ divisionStatus: i.division.status, canStartDivision: i.canStartDivision, anyMatchUnderWay })) {
    return undefined;
  }
  return {
    divisionId: i.division.id,
    entrantsLine: startEntrantsLine(stages),
    competitionPromotes: startPromotesCompetition(i.competition.status),
    unlistedDraft: publishWouldList({ visibility: i.competition.visibility, status: i.competition.status }),
    settingsHref: i.settingsHref,
    board,
    entrantNames: Object.fromEntries(entrants.map((e) => [e.id, e.display_name])),
  };
}
