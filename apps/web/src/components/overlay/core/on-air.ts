// The ONE item on air, as the core resolves it for a design (per-sport overlay T1's `onAirOf`, moved here in T3).
import type { OverlayMoment } from "@/lib/overlay-moments";
import type { SponsorPlan } from "@/lib/sponsor-plan";
import { momentIdOf } from "../moment-queue";
import type { OnAirItem } from "../designs/types";

/**
 * The item on air, by the moment's graphic. A sponsor moment draws its card, looked up in `plan`.
 *
 * Round 12 (r9-I1): the core passes `faces.plan` — the sticky LAST GOOD plan (`nextFaces`), never the current read's —
 * so a card kept on air across a read whose plan fell back is still drawn. A card `plan` lacks (pulled by a real undo
 * on a known read, after the fold out), or a sponsor moment without its look, draws NOTHING rather than a blank box. An
 * end-of-over graphic without its payload falls back to the slab, as the stage always drew it.
 */
export function onAirOf(current: OverlayMoment | null, plan: SponsorPlan): OnAirItem | null {
  if (current === null) return null;
  switch (current.graphic) {
    case "toss":
      return { kind: "toss", moment: current };
    case "sponsor": {
      const look = current.sponsor;
      if (look === undefined) return null;
      const card = plan?.cards.find((c) => c.id === look.cardId);
      return card === undefined ? null : { kind: "sponsor", momentId: momentIdOf(current), card, style: look.style };
    }
    case "inningsCard":
      return { kind: "innings-card", moment: current };
    case "batterCard":
      return { kind: "batter-card", moment: current };
    case "breakCard":
      return { kind: "break-card", moment: current };
    case "endOfOver":
      if (current.endOfOver) return { kind: "over-card", moment: current };
      return { kind: "moment", moment: current };
    default:
      return { kind: "moment", moment: current };
  }
}
