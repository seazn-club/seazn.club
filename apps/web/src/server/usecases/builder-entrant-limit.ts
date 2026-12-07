import "server-only";
// What the new-division builder is told about the entrant limit (plan limits PR 2, B3 and its fix round): the limit this competition
// has, and Community's own figure beside it, so the picked card can say whether the limit IS Community's before it names Community
// (`entrantCapFor`). Both reads are a courtesy to the card: a read that fails is logged and answers "unknown", never an error the page
// has to survive, so the builder renders and says the format's maximum alone.
import { getLimit } from "@/lib/entitlements";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import { log } from "@/server/logger";
import { ENTRANT_CAP_KEY } from "./entrant-plan-cap";

export interface BuilderEntrantLimit {
  /** `getLimit` for this competition: a pass on it and a staff override are resolved there. null: no plan limit. */
  cap: number | null;
  /** Community's own `entrants.per_division.max` row (the catalogue's); null when it could not be read or states none. */
  communityFigure: number | null;
}

/** The limit and Community's figure, or null when the limit itself could not be read (the card then claims nothing). The catalogue is read
 *  only for a limit that is a figure: with no limit there is no plan to name, so the table is not asked. A catalogue that cannot be read
 *  leaves `communityFigure` null: the limit is still stated, with no plan's name. */
export async function readBuilderEntrantLimit(orgId: string, competitionId: string): Promise<BuilderEntrantLimit | null> {
  let cap: number | null;
  try {
    cap = await getLimit(orgId, ENTRANT_CAP_KEY, competitionId);
  } catch (err) {
    log.error({ err, orgId, competitionId }, "the entrant limit for the division builder could not be read");
    return null;
  }
  if (cap === null) return { cap, communityFigure: null };
  try {
    const matrix = await loadPricingMatrix();
    return { cap, communityFigure: matrix[ENTRANT_CAP_KEY]?.community?.int_value ?? null };
  } catch (err) {
    log.warn({ err, orgId, competitionId }, "the pricing catalogue for the division builder could not be read");
    return { cap, communityFigure: null };
  }
}
