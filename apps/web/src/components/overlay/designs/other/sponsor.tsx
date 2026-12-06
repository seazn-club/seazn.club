// Per-sport overlay group 3 H6 - a break's SPONSOR in the "other" design's declared slot for its look (R4 S7): T4's shared card (`SponsorCardView`), the slot clipping so
// the card slides out from under its edge. Carrom, generic and chess declare no natural break TODAY (H9 declares carrom's `board_end` / `game_end`, and with them the
// title banner at a major break), so the only sponsor a page of this design airs is one a plan names; the slot is the contract's. Writes nothing, logs nothing: proof of
// play is the core's. A sponsor whose card `frame.faces.plan` does not hold draws NOTHING (the core already hands a design only cards the plan holds; this is the
// design's own guard on that invariant).
import type { ReactNode } from "react";
import { SponsorCardView } from "../../sponsor-card";
import { sponsorSlotVars } from "../../sponsor-slot-vars";
import type { OverlayFrame, SportDesign } from "../types";

export function OtherSponsor({ frame, slots }: { frame: OverlayFrame; slots: SportDesign["sponsorSlots"] }): ReactNode {
  const { onAir, phase } = frame;
  if (onAir?.kind !== "sponsor") return null;
  if (!(frame.faces.plan?.cards.some((c) => c.id === onAir.card.id) ?? false)) return null;
  return (
    <div data-testid="ovl-sponsor-slot" data-slot={onAir.style} className="ovl-sponsor-slot ot-bslot" style={sponsorSlotVars(slots[onAir.style])}>
      <SponsorCardView card={onAir.card} style={onAir.style} phase={phase} />
    </div>
  );
}
