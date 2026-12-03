// A real-ledger frame with a break's sponsor on air (the core's own on-air shape), shared by the sponsor-facing tests.
//
// Leading underscore = helper, not a suite.
import { sponsorMomentId } from "@/lib/sponsor-moment-id";
import { SPONSOR_STYLE_BY_TIER, type SponsorCard } from "@/lib/sponsor-plan";
import { GALLERY_SPONSOR_CARDS } from "../../../gallery-matrix";
import type { ClockGoalSport } from "../clock-goal-design";
import { group1Frame } from "./_group1-frames";
import { started } from "./_break-frames";

/** `sport`'s started match with a `tier` sponsor on air at `breakKind` (the plan holds the card, as the core guarantees). */
export function sponsorOnFrame(sport: ClockGoalSport, tier: SponsorCard["tier"], breakKind: string, name?: string) {
  const card: SponsorCard = { ...GALLERY_SPONSOR_CARDS[0]!, id: `c-${tier}`, sponsorId: `s-${tier}`, tier, ...(name === undefined ? {} : { name }) };
  const base = group1Frame(started(sport));
  return {
    ...base,
    onAir: { kind: "sponsor" as const, momentId: sponsorMomentId(7, breakKind), card, style: SPONSOR_STYLE_BY_TIER[tier] },
    faces: { ...base.faces, plan: { cards: [card], airings: [] } },
  };
}
