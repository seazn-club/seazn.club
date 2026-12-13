import "server-only";
// What the new-division builder is told about the entrant limit (plan limits PR 2, B3 and its fix round): the limit this competition
// has, and Community's own figure beside it, so the picked card can say whether the limit IS Community's before it names Community
// (`entrantCapFor`), and Pro's figure, which the card quotes as what Pro raises Community's limit to (D8: Pro holds 64, no longer the
// format's maximum). The new-competition page asks for a limit before any competition exists (`competitionId` null). Both reads are a courtesy to the card: a read that fails is logged and answers "unknown", never an error the page
// has to survive, so the builder renders and says the format's maximum alone.
import { getLimit, overrideRow } from "@/lib/entitlements";
import { loadPricingMatrix } from "@/lib/pricing-matrix-server";
import { log } from "@/server/logger";
import { ENTRANT_CAP_KEY } from "./entrant-plan-cap";

export interface BuilderEntrantLimit {
  /** `getLimit` for this competition: a pass on it and a staff override are resolved there. null: no plan limit. */
  cap: number | null;
  /** Community's own `entrants.per_division.max` row (the catalogue's); null when it could not be read or states none. */
  communityFigure: number | null;
  /** Pro's own `entrants.per_division.max` row (the catalogue's); null when it could not be read or states none (then Pro's side of a
   *  line is the format's own maximum). Read only with Community's figure, from the same matrix: a catalogue read that gave Community's
   *  and not Pro's leaves both null, so no line names a plan beside a Pro figure it cannot confirm. */
  proFigure: number | null;
  /** Staff set this organisation's limit (an override in force that carries a figure): then the limit is theirs whatever its number, and
   *  no line may call it the plan's. False for no limit, and when the override could not be read (`communityFigure` is then null too). */
  staffLimit: boolean;
}

/** The limit, Community's figure and whether staff set the limit, or null when the limit itself could not be read (the card then claims
 *  nothing). The override and the catalogue are read only for a limit that is a figure: with no limit there is no plan to name, so neither
 *  is asked. A catalogue or an override that cannot be read leaves `communityFigure` null: the limit is still stated, with no plan's name. */
export async function readBuilderEntrantLimit(orgId: string, competitionId: string | null): Promise<BuilderEntrantLimit | null> {
  let cap: number | null;
  try {
    cap = await getLimit(orgId, ENTRANT_CAP_KEY, competitionId ?? undefined);
  } catch (err) {
    log.error({ err, orgId, competitionId }, "the entrant limit for the division builder could not be read");
    return null;
  }
  if (cap === null) return { cap, communityFigure: null, proFigure: null, staffLimit: false };
  let staffLimit: boolean;
  try {
    // The override resolves field by field (`resolveFromDb`): one that carries no figure is no answer and falls through to the plan.
    staffLimit = ((await overrideRow(orgId, ENTRANT_CAP_KEY))?.int_value ?? null) !== null;
  } catch (err) {
    log.warn({ err, orgId, competitionId }, "the staff limit for the division builder could not be read");
    return { cap, communityFigure: null, proFigure: null, staffLimit: false };
  }
  try {
    const row = (await loadPricingMatrix())[ENTRANT_CAP_KEY];
    // A catalogue that does not state Pro's row cannot say what Pro raises the limit to: neither plan is named from it.
    if (row?.pro === undefined) return { cap, communityFigure: null, proFigure: null, staffLimit };
    return { cap, communityFigure: row.community?.int_value ?? null, proFigure: row.pro.int_value ?? null, staffLimit };
  } catch (err) {
    log.warn({ err, orgId, competitionId }, "the pricing catalogue for the division builder could not be read");
    return { cap, communityFigure: null, proFigure: null, staffLimit };
  }
}
